import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { SavedDatabase } from "./savedItems";
import { renderRegionEventsPage, type RegionEventList } from "./externalAggregation/regionEventsPage";
import { buildSavedFilterView, filterObjectId, filterQuery, handleEventFilterRequest, listSavedFilters, normalizeFilterParams } from "./eventSavedFilters";

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/core/0019_private_saved_items.sql", import.meta.url), "utf8"));
  const db = { prepare(sql: string) { return { bind(...args: unknown[]) { return {
    async first() { return sqlite.prepare(sql).get(...args as never[]) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...args as never[]) }; },
    async run() { const r = sqlite.prepare(sql).run(...args as never[]); return { success: true, meta: { changes: Number(r.changes) } }; },
  }; } }; } } as unknown as SavedDatabase;
  return { db, sqlite };
}
const AREA = "/ja/regions/jp/shizuoka/hamamatsu/events";
const post = (action: "save" | "remove", body: unknown, headers: Record<string, string> = {}) => new Request(`https://zukan.earth/api/v1/me/event-filters/${action}`, {
  method: "POST", headers: { origin: "https://zukan.earth", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const user = { userId: "user-a", banned: false };
const call = (db: SavedDatabase, action: "save" | "remove", query: string, session: { userId: string; banned: boolean } | null = user, path = AREA) =>
  handleEventFilterRequest(post(action, { path, query }), db, undefined, session, action);
const emptyList: RegionEventList = { items: [], total: 0, page: 1, pages: 1, cat: null, ward: null, wards: [], sources: [], fetched: "" };
const render = (extra: Record<string, unknown> = {}) => renderRegionEventsPage({ list: emptyList, area: "浜松市", lang: "ja", authenticated: true, cspNonce: "n", ...extra });

test("object id is stable across param order, ignores unknown and invalid params, differs per region/filter", async () => {
  const a = normalizeFilterParams((k) => new URLSearchParams("f=free&cat=こそだて&page=3&x=1").get(k));
  const b = normalizeFilterParams((k) => new URLSearchParams("x=1&cat=こそだて&f=free").get(k));
  assert.deepEqual(a, b);
  assert.equal(filterQuery(a), `cat=${encodeURIComponent("こそだて")}&f=free`);
  const area = "/regions/jp/shizuoka/hamamatsu";
  assert.equal(await filterObjectId(area, a), await filterObjectId(area, b));
  assert.notEqual(await filterObjectId(area, a), await filterObjectId("/regions/jp/shizuoka/iwata", a));
  assert.notEqual(await filterObjectId(area, a), await filterObjectId(area, { f: "free" }));
  assert.deepEqual(normalizeFilterParams((k) => new URLSearchParams("cat=bogus&f=nope&ward=a%20b&topic=a%26b").get(k)), {});
  assert.match(await filterObjectId(area, a), /^ef[0-9a-f]{32}$/);
});

test("save, list, remove, re-save roundtrip on one row; replay is idempotent; users are isolated", async () => {
  const { db, sqlite } = database();
  const r1 = await call(db, "save", "f=free&cat=こそだて");
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { ok: true, saved: true, count: 1 });
  assert.equal((await call(db, "save", "cat=こそだて&f=free")).status, 200);
  const rows = await listSavedFilters(db, "user-a");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.path, `/ja/regions/jp/shizuoka/hamamatsu/events?cat=${encodeURIComponent("こそだて")}&f=free`);
  assert.equal(rows[0]!.title, "浜松市・こそだて・無料");
  assert.deepEqual(await listSavedFilters(db, "user-b"), []);
  assert.deepEqual(await (await call(db, "remove", "f=free&cat=こそだて")).json(), { ok: true, saved: false, count: 0 });
  assert.equal((await listSavedFilters(db, "user-a")).length, 0);
  assert.equal((await call(db, "remove", "f=free&cat=こそだて")).status, 200);
  assert.equal((await call(db, "save", "f=free&cat=こそだて")).status, 200);
  assert.equal((sqlite.prepare("SELECT count(*) AS n FROM user_saved_items").get() as { n: number }).n, 1);
  assert.equal((sqlite.prepare("SELECT revision AS r FROM user_saved_items").get() as { r: number }).r, 3);
  sqlite.close();
});

test("11th filter is rejected with event_filter_limit; removing one frees a slot; re-saving a saved one still works", async () => {
  const { db, sqlite } = database();
  for (let i = 0; i < 10; i++) assert.equal((await call(db, "save", `topic=t${i}`)).status, 200);
  const over = await call(db, "save", "topic=t10");
  assert.equal(over.status, 409);
  assert.deepEqual(await over.json(), { error: "event_filter_limit" });
  assert.equal((await call(db, "save", "topic=t3")).status, 200);
  assert.equal((await listSavedFilters(db, "user-a")).length, 10);
  assert.equal((await call(db, "remove", "topic=t0")).status, 200);
  assert.equal((await call(db, "save", "topic=t10")).status, 200);
  assert.equal((await call(db, "save", "topic=t0")).status, 409);
  assert.equal((sqlite.prepare("SELECT count(*) AS n FROM user_saved_items WHERE state='saved'").get() as { n: number }).n, 10);
  sqlite.close();
});

test("guards: guest, banned, cross-origin, wrong content type, empty filter, bad region, extra keys", async () => {
  const { db, sqlite } = database();
  assert.equal((await call(db, "save", "f=free", null)).status, 401);
  assert.equal((await call(db, "save", "f=free", { userId: "u", banned: true })).status, 401);
  assert.equal((await handleEventFilterRequest(post("save", { path: AREA, query: "f=free" }, { origin: "https://evil.example" }), db, undefined, user, "save")).status, 403);
  assert.equal((await handleEventFilterRequest(post("save", { path: AREA, query: "f=free" }, { "content-type": "text/plain" }), db, undefined, user, "save")).status, 415);
  assert.equal((await call(db, "save", "page=2&cat=bogus")).status, 400);
  assert.equal((await call(db, "save", "f=free", user, "/ja/regions/jp/shizuoka/nowhere/events")).status, 400);
  assert.equal((await call(db, "save", "f=free", user, "/ja/regions/jp/shizuoka/events")).status, 400);
  assert.equal((await handleEventFilterRequest(post("save", { path: AREA, query: "f=free", userId: "x" }), db, undefined, user, "save")).status, 400);
  assert.equal((await handleEventFilterRequest(new Request("https://zukan.earth/api/v1/me/event-filters/save"), db, undefined, user, "save")).status, 405);
  assert.equal((sqlite.prepare("SELECT count(*) AS n FROM user_saved_items").get() as { n: number }).n, 0);
  sqlite.close();
});

test("storage outage is 503, never a silent success", async () => {
  const broken = { prepare() { throw new Error("no table"); } } as unknown as SavedDatabase;
  assert.equal((await call(broken, "save", "f=free")).status, 503);
  assert.equal(await buildSavedFilterView(broken, user, { lang: "ja", area: "浜松市", nonce: "n", params: { f: "free" } }), undefined);
});

test("flag off or guest: page output is byte-identical and carries no saved-filter markup", async () => {
  const plain = render();
  assert.equal(render({ savedFilters: undefined }), plain);
  assert.doesNotMatch(plain, /data-ef-|data-saved-filters|re-saved-l/);
  const { db, sqlite } = database();
  assert.equal(await buildSavedFilterView(db, null, { lang: "ja", area: "浜松市", nonce: "n", params: { f: "free" } }), undefined);
  sqlite.close();
});

test("logged-in view: button only with an active filter, toggles to 保存済み, saved row lists links", async () => {
  const { db, sqlite } = database();
  const none = await buildSavedFilterView(db, user, { lang: "ja", area: "浜松市", nonce: "n", params: {} });
  assert.equal(none, undefined);
  const first = await buildSavedFilterView(db, user, { lang: "ja", area: "浜松市", nonce: "n", params: { f: "free" } });
  assert.ok(first);
  assert.match(first.action, /data-ef-save="1" data-ef-saved="0"/);
  assert.match(first.action, />この条件を保存</);
  assert.equal(first.top, "");
  assert.match(first.css, /min-height:44px/);
  await call(db, "save", "f=free");
  await call(db, "save", "topic=a");
  const on = await buildSavedFilterView(db, user, { lang: "ja", area: "浜松市", nonce: "n", params: { f: "free" } });
  assert.ok(on);
  assert.match(on.action, /data-ef-saved="1"/);
  assert.match(on.action, />保存済み</);
  assert.equal((on.top.match(/class="rs-chip"/g) ?? []).length, 2);
  assert.match(on.top, /aria-label="保存した条件"/);
  const topOnly = await buildSavedFilterView(db, user, { lang: "ja", area: "浜松市", nonce: "n", params: {} });
  assert.ok(topOnly && topOnly.action === "" && topOnly.top !== "");
  const html = render({ savedFilters: on });
  assert.ok(html.includes(on.top) && html.includes(on.action) && html.includes(".re-saved-l"));
  assert.ok(html.indexOf("data-saved-filters") < html.indexOf('class="iv-title"'));
  assert.ok(html.indexOf("data-ef-save") > html.indexOf("data-region-events-cats"));
  sqlite.close();
});

test("saved filter title shows topic label, not key", async () => {
  const { filterTitle } = await import("./eventSavedFilters");
  const t = filterTitle("ja", "浜松市", { topic: "nature", f: "free" }, null);
  assert.ok(t.includes("自然・生きもの") && !t.includes("nature"), t);
});
