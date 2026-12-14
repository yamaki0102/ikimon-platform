import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { SavedDatabase } from "./savedItems";
import { loadRegionEventList, renderRegionEventsPage, type RegionEventList } from "./externalAggregation/regionEventsPage";
import { seedExt } from "./externalAggregation/regionShelf.testkit";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { buildSavedFilterView, filterObjectId, filterQuery, filterTitle, handleEventFilterRequest, listSavedFilters, normalizeFilterParams, renameSavedFilter, type SavedFilterCounter } from "./eventSavedFilters";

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

const rowOf = (sqlite: DatabaseSync, id?: string) => sqlite.prepare(`SELECT * FROM user_saved_items${id ? " WHERE object_id=?" : ""} ORDER BY saved_at`).all(...(id ? [id] : [])) as Array<Record<string, any>>;
const area = (lang: "ja" | "en" = "ja") => ({ lang, area: "浜松市", nonce: "n" });

test("q: trimmed, whitespace collapsed, max 40, in id and title; v1 ids unchanged when q is absent", async () => {
  assert.deepEqual(normalizeFilterParams((k) => (k === "q" ? "  冬鳥   観察 " : null)), { q: "冬鳥 観察" });
  assert.deepEqual(normalizeFilterParams((k) => (k === "q" ? "あ".repeat(41) : null)), {});
  assert.deepEqual(normalizeFilterParams((k) => (k === "q" ? "あ".repeat(40) : null)), { q: "あ".repeat(40) });
  assert.deepEqual(normalizeFilterParams((k) => (k === "q" ? "   " : null)), {});
  const area0 = "/regions/jp/shizuoka/hamamatsu";
  const v1 = await filterObjectId(area0, { f: "free" });
  assert.equal(v1, await filterObjectId(area0, { f: "free", q: undefined }));
  assert.notEqual(v1, await filterObjectId(area0, { f: "free", q: "冬鳥" }));
  assert.equal(filterQuery({ f: "free", q: "冬鳥" }), `f=free&q=${encodeURIComponent("冬鳥")}`);
  assert.equal(filterTitle("ja", "浜松市", { f: "free", q: "冬鳥" }, null), "浜松市・無料・「冬鳥」");
  assert.ok(filterTitle("ja", "浜松市", { f: "free", q: "あ".repeat(40) }, null).length <= 40);
  const { db, sqlite } = database();
  assert.equal((await call(db, "save", `q=${encodeURIComponent("冬鳥")}`)).status, 200);
  const rows = await listSavedFilters(db, "user-a");
  assert.equal(rows[0]!.title, "浜松市・「冬鳥」");
  assert.equal(rows[0]!.path, `/ja/regions/jp/shizuoka/hamamatsu/events?q=${encodeURIComponent("冬鳥")}`);
  sqlite.close();
});

test("list is ordered by saved_at newest first, not by last-viewed time", async () => {
  const { db, sqlite } = database();
  for (const [i, t] of ["2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z", "2026-11-03T00:00:00Z"].entries()) {
    sqlite.prepare("INSERT INTO user_saved_items VALUES ('user-a','event_filter',?,?,?,'saved',1,'c','d',?,?)").run(`ef${i}`.padEnd(34, "0"), `/ja/regions/jp/shizuoka/hamamatsu/events?topic=t${i}`, `t${i}`, t, i === 0 ? "2026-12-01T00:00:00Z" : t);
  }
  assert.deepEqual((await listSavedFilters(db, "user-a")).map((r) => r.title), ["t2", "t1", "t0"]);
  sqlite.close();
});

test("viewing a saved filter's own list bumps only that row's updated_at; other rows and revisions are untouched", async () => {
  const { db, sqlite } = database();
  await call(db, "save", "f=free");
  await call(db, "save", "topic=a");
  const idFree = await filterObjectId("/regions/jp/shizuoka/hamamatsu", { f: "free" });
  const idA = await filterObjectId("/regions/jp/shizuoka/hamamatsu", { topic: "a" });
  sqlite.prepare("UPDATE user_saved_items SET updated_at='2026-11-01T00:00:00.000Z'").run();
  const before = rowOf(sqlite);
  const seenBy: Record<string, string | null> = {};
  const count: SavedFilterCounter = async (_ref, params, since) => { seenBy[params.f ?? params.topic ?? ""] = since; return { total: 3, newCount: 1 }; };
  const now = new Date("2026-12-01T09:00:00.000Z");
  const view = await buildSavedFilterView(db, user, { ...area(), params: { f: "free" }, now, count });
  assert.ok(view);
  assert.equal(seenBy.free, null);
  assert.equal(seenBy.a, "2026-11-01T00:00:00.000Z");
  assert.equal(rowOf(sqlite, idFree)[0]!.updated_at, now.toISOString());
  assert.equal(rowOf(sqlite, idA)[0]!.updated_at, "2026-11-01T00:00:00.000Z");
  for (const r of rowOf(sqlite)) {
    const b = before.find((x) => x.object_id === r.object_id)!;
    assert.equal(r.revision, b.revision);
    assert.equal(r.last_command_id, b.last_command_id);
    assert.equal(r.saved_at, b.saved_at);
  }
  await buildSavedFilterView(db, user, { ...area(), params: { f: "kids" }, now: new Date("2026-12-02T00:00:00.000Z"), count });
  assert.equal(rowOf(sqlite, idFree)[0]!.updated_at, now.toISOString());
  await buildSavedFilterView(db, user, { ...area(), params: { f: "free" }, now: new Date("2026-12-03T00:00:00.000Z") });
  assert.equal(rowOf(sqlite, idFree)[0]!.updated_at, "2026-12-03T00:00:00.000Z");
  sqlite.close();
});

test("row shows count and 新着 badge from the counter; the open row and zero or failed counts show no badge; a counter failure never breaks the view", async () => {
  const { db, sqlite } = database();
  await call(db, "save", "f=free");
  await call(db, "save", "topic=a");
  await call(db, "save", "topic=b");
  const count: SavedFilterCounter = async (_ref, params) => {
    if (params.topic === "b") throw new Error("boom");
    return { total: params.f ? 12 : 5, newCount: params.f ? 4 : 0 };
  };
  const view = await buildSavedFilterView(db, user, { ...area(), params: { f: "free" }, count });
  assert.ok(view);
  assert.match(view.top, /ef-n">12件</);
  assert.match(view.top, /ef-n">5件</);
  assert.doesNotMatch(view.top, /新着/);
  const other = await buildSavedFilterView(db, user, { ...area(), params: { topic: "a" }, count });
  assert.match(other!.top, /ef-new">新着 4</);
  assert.equal((other!.top.match(/ef-new/g) ?? []).length, 1);
  assert.equal((other!.top.match(/class="ef-row"/g) ?? []).length, 3);
  assert.match(other!.top, /data-ef-del/);
  assert.match(other!.top, /data-ef-rename/);
  assert.match(other!.top, />名前を変える</);
  assert.match(other!.top, />削除</);
  const en = await buildSavedFilterView(db, user, { ...area("en"), params: { topic: "a" }, count });
  assert.match(en!.top, /ef-new">4 new</);
  const none = await buildSavedFilterView(db, user, { ...area(), params: { topic: "a" } });
  assert.doesNotMatch(none!.top, /ef-n"|ef-new/);
  sqlite.close();
});

test("new-count math: only events whose first-seen is after the last view count; filters, q and topic apply the same way as the list", async () => {
  const { db, sqlite } = migratedDb();
  const NOW = new Date("2026-11-28T03:00:00Z");
  seedExt(sqlite, { n: 3, base: NOW.getTime() });
  sqlite.prepare("UPDATE ext_source_records SET first_seen_at='2026-11-29T00:00:00.000Z' WHERE record_id IN ('r-e-x1','r-e-x2')").run();
  const opts = { extEventsV2: true } as const;
  const all = await loadRegionEventList(db, "浜松市", NOW, { ...opts, count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.equal(all.total, 4);
  assert.equal(all.newCount, 2);
  assert.equal(all.items.length, 0);
  assert.equal((await loadRegionEventList(db, "浜松市", NOW, { ...opts, count: { since: null } })).newCount, 0);
  assert.equal((await loadRegionEventList(db, "浜松市", NOW, { ...opts, count: { since: "2026-11-29T00:00:00.000Z" } })).newCount, 0);
  assert.equal((await loadRegionEventList(db, "浜松市", NOW, { ...opts, count: { since: "2026-11-28T00:00:00.000Z" } })).newCount, 2);
  const q = await loadRegionEventList(db, "浜松市", NOW, { ...opts, q: "追加1", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.deepEqual([q.total, q.newCount], [1, 1]);
  const q2 = await loadRegionEventList(db, "浜松市", NOW, { ...opts, q: "自然", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.deepEqual([q2.total, q2.newCount], [1, 0]);
  const page = await loadRegionEventList(db, "浜松市", NOW, { ...opts, q: "追加" });
  assert.equal(page.total, 3);
  assert.equal(page.q, "追加");
  assert.equal(page.items.length, 3);
  assert.equal((await loadRegionEventList(db, "浜松市", NOW, { ...opts })).q, undefined);
  const wired = await loadRegionEventList(db, "浜松市", NOW, { ...opts, topicsV1: true, topic: "nature", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.equal(typeof wired.newCount, "number");
  sqlite.close();
});

test("rename: trims, enforces 1-40 chars, bumps revision, keeps last-viewed time, only the owner's saved row", async () => {
  const { db, sqlite } = database();
  await call(db, "save", "f=free");
  const id = await filterObjectId("/regions/jp/shizuoka/hamamatsu", { f: "free" });
  sqlite.prepare("UPDATE user_saved_items SET updated_at='2026-11-01T00:00:00.000Z'").run();
  const rename = (title: unknown, who: { userId: string; banned: boolean } | null = user, extra: Record<string, unknown> = {}, rid: string = id) =>
    handleEventFilterRequest(post("remove" as never, { id: rid, title, ...extra }), db, undefined, who, "rename");
  const ok = await rename("  わが家の 無料　行事 ");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, title: "わが家の 無料 行事" });
  const row = rowOf(sqlite, id)[0]!;
  assert.equal(row.display_title, "わが家の 無料 行事");
  assert.equal(row.revision, 2);
  assert.equal(row.updated_at, "2026-11-01T00:00:00.000Z");
  assert.equal((await listSavedFilters(db, "user-a"))[0]!.title, "わが家の 無料 行事");
  assert.equal((await rename("あ".repeat(40))).status, 200);
  assert.equal((await rename("あ".repeat(41))).status, 400);
  assert.equal((await rename("   ")).status, 400);
  assert.equal((await rename("")).status, 400);
  assert.equal((await rename(5)).status, 400);
  assert.equal((await rename("x", user, { path: "/x" })).status, 400);
  assert.equal((await rename("x", user, {}, "nope")).status, 400);
  assert.equal((await rename("x", user, {}, `ef${"0".repeat(32)}`)).status, 404);
  assert.equal((await rename("x", { userId: "user-b", banned: false })).status, 404);
  assert.equal((await rename("x", null)).status, 401);
  assert.equal((await rename("x", { userId: "user-a", banned: true })).status, 401);
  assert.equal(rowOf(sqlite, id)[0]!.display_title, "あ".repeat(40));
  assert.equal((await handleEventFilterRequest(post("save", { id, title: "x" }, { origin: "https://evil.example" }), db, undefined, user, "rename")).status, 403);
  assert.equal((await handleEventFilterRequest(post("save", { id, title: "x" }, { "content-type": "text/plain" }), db, undefined, user, "rename")).status, 415);
  await call(db, "remove", "f=free");
  assert.equal((await rename("x")).status, 404);
  await assert.rejects(() => renameSavedFilter(db, "user-a", id, "x"), /event_filter_not_found/);
  sqlite.close();
});

test("rename survives re-view: counts and badge keep working after a rename, and delete still removes by path+query from the row", async () => {
  const { db, sqlite } = database();
  await call(db, "save", "f=free");
  const id = await filterObjectId("/regions/jp/shizuoka/hamamatsu", { f: "free" });
  await handleEventFilterRequest(post("save", { id, title: "うちの条件" }), db, undefined, user, "rename");
  const view = await buildSavedFilterView(db, user, { ...area(), params: { topic: "zz" }, count: async () => ({ total: 2, newCount: 2 }) });
  assert.match(view!.top, /ef-t">うちの条件</);
  assert.match(view!.top, new RegExp(`data-ef-row="${id}" data-ef-path="/ja/regions/jp/shizuoka/hamamatsu/events" data-ef-query="f=free"`));
  const del = await call(db, "remove", "f=free");
  assert.deepEqual(await del.json(), { ok: true, saved: false, count: 0 });
  sqlite.close();
});

test("portal-kind and region-kind rows stay on their own surface; portal save accepts only f and q on the portal path", async () => {
  const { db, sqlite } = database();
  await call(db, "save", "f=free");
  const p = await handleEventFilterRequest(post("save", { path: "/ja/community/events", query: `f=free&q=${encodeURIComponent("冬鳥")}&cat=${encodeURIComponent("こそだて")}&topic=a&ward=22131` }), db, undefined, user, "save");
  assert.equal(p.status, 200);
  const rows = await listSavedFilters(db, "user-a");
  const portalRow = rows.find((r) => r.path.includes("/community/events"))!;
  assert.equal(portalRow.path, `/ja/community/events?f=free&q=${encodeURIComponent("冬鳥")}`);
  assert.equal(portalRow.title, "浜松市周辺・無料・「冬鳥」");
  assert.equal(portalRow.id, await filterObjectId("/community/events", { f: "free", q: "冬鳥" }));
  assert.equal((await handleEventFilterRequest(post("save", { path: "/ja/community/events", query: "cat=bogus" }), db, undefined, user, "save")).status, 400);
  const region = await buildSavedFilterView(db, user, { ...area(), params: {} });
  assert.equal((region!.top.match(/class="ef-row"/g) ?? []).length, 1);
  assert.doesNotMatch(region!.top, /community\/events/);
  const portal = await buildSavedFilterView(db, user, { ...area(), params: { f: "free" }, portal: true, count: async (ref) => ({ total: ref.portal ? 7 : 0, newCount: 0 }) });
  assert.equal((portal!.top.match(/class="ef-row"/g) ?? []).length, 1);
  assert.match(portal!.top, /community\/events\?f=free&amp;q=/);
  assert.match(portal!.top, /ef-n">7件</);
  assert.match(portal!.action, /data-ef-path="\/ja\/community\/events"/);
  assert.match(portal!.action, /data-ef-saved="0"/);
  sqlite.close();
});

test("region page keeps q in chip and pager links and the q filter reaches the list", async () => {
  const html = renderRegionEventsPage({ list: { ...emptyList, q: "冬鳥", pages: 2, total: 60, items: [{ event_id: "e1", title: "t", starts_at: "2026-12-05T10:00:00+09:00", ends_at: null, all_day: false, venue_name: null, organizer_name: null, url: "https://x/1", source_name: "S", fetched_at: "2026-11-27" }] }, area: "浜松市", lang: "ja", authenticated: true, cspNonce: "n", extEventsV2: true });
  assert.match(html, new RegExp(`rel="next" href="[^"]*q=${encodeURIComponent("冬鳥")}`));
  assert.match(html, new RegExp(`href="[^"]*[?&]f=free[^"]*q=${encodeURIComponent("冬鳥")}`));
  assert.doesNotMatch(render({ extEventsV2: true }), /[?&]q=/);
});
