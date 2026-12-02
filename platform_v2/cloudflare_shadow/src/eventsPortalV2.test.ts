import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import { EVENTS_PORTAL_V2_CSS, PORTAL_CHIPS, dedupePlace, filterPortalItems, handleEventsPortalV2, loadEventsPortalV2 } from "./eventsPortalV2";
import { handleObservationEventPages } from "./programs/pages";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { loadRegionEventShelfV2 } from "./externalAggregation/regionShelf";
import { handleEventFilterRequest } from "./eventSavedFilters";
import type { SavedDatabase } from "./savedItems";

const BRAND_COLORS = new Set(["#143f2e", "#17211b", "#55615a", "#f7f7f3"]);
const jstYmd = (days: number): string => new Date(Date.now() + 9 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const at = (days: number, hm: string): string => `${jstYmd(days)}T${hm}:00+09:00`;

function seedPortal(sqlite: any, opts: { neighbor?: boolean; zukan?: boolean; ongoing?: boolean } = {}) {
  const run = (sql: string, ...v: unknown[]) => sqlite.prepare(sql).run(...v);
  run("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')");
  run("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')");
  run("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22210','city',NULL,'磐田市','t')");
  run("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o1','city','浜松市みどり課','x','x')");
  run("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市オープンデータ（イベント情報）','https://x/','csv',1)");
  run("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES ('zp-1','佐鳴湖公園','佐鳴湖公園','中央区','park','published','浜松市')");
  run("INSERT INTO ext_places (place_id,zukan_place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p-sanaru','zp-1','佐鳴湖公園','22131','22130','x')");
  run("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p-zoo','浜松市動物園','22131','22130','x')");
  run("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p-iwata','竜洋海洋公園','22210','22210','x')");
  const ext = (id: string, title: string, place: string, city: string, starts: string, ends: string | null, raw: Record<string, unknown>) => {
    run("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,'active',?,'x')", id, "o1", place, title, starts, ends, city);
    run("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)", `r-${id}`, "S1", id, `https://src.example/${id}`, "event", JSON.stringify(raw), "h", "2026-11-20", "2026-11-28T01:00:00Z");
    run("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')", id, `r-${id}`);
  };
  ext("xe_free", "佐鳴湖公園 冬の自然かんさつ会", "p-sanaru", "22130", at(3, "09:30"), at(3, "11:30"), { fee_free: true, apply_required: false, kids: true, image_url: "https://ext.example/leak.jpg" });
  ext("xe_zoo", "浜松市動物園 どうぶつガイドの日", "p-zoo", "22130", at(5, "10:00"), at(5, "15:00"), { fee_basic: "入園料のみ", fee_free: false, apply_required: true });
  if (opts.neighbor !== false) ext("xe_iwata", "竜洋の海辺で冬鳥をみる会", "p-iwata", "22210", at(6, "09:30"), at(6, "11:30"), { fee_free: true });
  if (opts.ongoing) {
    ext("xe_long", "冬の写真展", "p-zoo", "22130", at(-10, "09:00"), at(20, "17:00"), { fee_free: true });
    ext("xe_long2", "冬の植物展", "p-zoo", "22130", at(-8, "09:00"), at(12, "17:00"), { fee_free: true });
  }
  if (opts.zukan !== false) {
    run("INSERT INTO observation_event_sessions (session_id,event_code,title,organizer_user_id,started_at,ended_at,field_id,config_json) VALUES (?,?,?,?,?,?,?,?)", "zk-1", "ZK-100", "佐鳴湖の冬鳥をみる会", "u-org", at(4, "09:00"), at(4, "12:00"), "zp-1", JSON.stringify({ organizerName: "佐鳴湖の自然を守る会" }));
    run("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES ('obs-safe','d-safe','u2','2026-11-25T10:00:00+09:00','34.70,137.73','メジロ','public',0)");
    run("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES ('obs-safe','34.70,137.73','2026-11-25T10:00:00+09:00','メジロ',1)");
    run("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES ('a-safe','d-safe','obs-safe','u2','k2','image/jpeg',100,'scrubbed','pub/k2.webp')");
    run("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES ('m-2','obs-safe','zp-1','manual','confirmed','user','place','v1')");
  }
}

const rollouts = (portal: string | null, extra = true) => JSON.stringify({
  ...(portal === null ? {} : { EVENTS_PORTAL_V2_ENABLED: { state: portal } }),
  ...(extra ? { REGION_SURFACE_V1_ENABLED: { state: "all" }, EXT_EVENTS_V2_ENABLED: { state: "all" } } : {}),
});
const envFor = (db: unknown, portal: string | null, extra = true) => ({ ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: rollouts(portal, extra) }) as unknown as Env;
const PAGE = "https://zukan.earth/ja/community/events";
const get = async (env: Env, path = PAGE): Promise<{ status: number; html: string; headers: Headers }> => {
  const res = await worker.fetch(new Request(path), env);
  return { status: res.status, html: await res.text(), headers: res.headers };
};
const direct = async (db: unknown, path = PAGE, deps: { photoLoader?: never } = {}): Promise<string> => (await handleEventsPortalV2({ method: "GET", url: new URL(path), lang: "ja", session: null, db: db as never, deps, extDetail: true, isProduction: false })).text();
const ids = (html: string): (string | undefined)[] => [...html.matchAll(/data-event-id="([^"]+)"/g)].map((m) => m[1]);

test("switch off leaves the events tab byte-identical to the current page", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const direct = await (await handleObservationEventPages(new Request(PAGE), new URL(PAGE), envFor(db, "off")))!.text();
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  for (const portal of ["off", null]) {
    const r = await get(envFor(db, portal));
    assert.equal(r.status, 200);
    assert.equal(hash(r.html), hash(direct));
    assert.doesNotMatch(r.html, /data-events-portal/);
    assert.notEqual(r.headers.get("x-ikimon-cloudflare-native"), "events-portal-v2");
  }
  const nearby = await get(envFor(db, "off"), "https://zukan.earth/ja/events/nearby");
  assert.doesNotMatch(nearby.html, /data-events-portal/);
});

test("portal renders every section from real data shapes", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const r = await get(envFor(db, "all"));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-ikimon-cloudflare-native"), "events-portal-v2");
  assert.match(r.html, /data-events-portal="v2"/);
  const html = await direct(db);
  assert.match(html, /data-events-portal="v2" data-ep-view="top"/);
  assert.match(html, /<h1 class="ep-h1">行事<\/h1>/);
  assert.match(html, /浜松市と近くの市・日付の近い順/);
  assert.match(html, /data-ep-search/);
  assert.match(html, /placeholder="行事の名前・場所・主催者で探す"/);
  assert.match(html, /data-ep-mic hidden/);
  assert.equal((html.match(/class="ep-chip[ "]/g) ?? []).length, 6);
  for (const label of ["今週末", "無料", "有料を除く", "子どもと", "雨でも", "予約なし"]) assert.ok(html.includes(`>${label}</a>`), label);
  assert.doesNotMatch(html, />今日<\/a>/);
  assert.match(html, /<h2 class="ep-h2">近くの行事<\/h2>/);
  const feature = html.match(/<article class="ep-feat"[\s\S]*?<\/article>/)![0];
  assert.match(feature, /data-event-id="xe_free"/);
  assert.match(feature, /佐鳴湖公園（中央区）の記録から/);
  assert.match(feature, /<img src="\/thumb\/400\/a-safe"/);
  assert.deepEqual(ids(html), ["xe_free", "zk-1", "xe_zoo", "xe_iwata"]);
  const zk = html.match(/<article class="ep-row"[^>]*data-event-id="zk-1"[\s\S]*?<\/article>/)![0];
  assert.match(zk.replace(/<[^>]+>/g, ""), /主催 佐鳴湖の自然を守る会/);
  assert.match(zk, /ZUKANの行事・参加できます/);
  assert.match(zk, /href="\/ja\/events\/zk-1\/preview"/);
  assert.match(zk, /class="ep-tile"/);
  assert.match(zk, /<img class="ep-thumb" src="\/thumb\/400\/a-safe"/);
  assert.match(zk, /9:00〜12:00/);
  const zoo = html.match(/<article class="ep-row"[^>]*data-event-id="xe_zoo"[\s\S]*?<\/article>/)![0];
  assert.match(zoo, /出典：<span class="ev2-nw">浜松市オープンデータ（イベント情報）<\/span>/);
  assert.match(zoo, /（11月28日に取得）/);
  assert.match(zoo, /href="https:\/\/src\.example\/xe_zoo" target="_blank" rel="noopener nofollow">元のページへ ›<\/a>/);
  assert.match(zoo, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/events\/xe_zoo"/);
  assert.doesNotMatch(zoo, /<img/);
  const iwata = html.match(/<article class="ep-row"[^>]*data-event-id="xe_iwata"[\s\S]*?<\/article>/)![0];
  assert.match(iwata.replace(/<[^>]+>/g, ""), /竜洋海洋公園（磐田市）/);
  assert.doesNotMatch(html, /車で約|min by car/);
  assert.match(html, /data-ep-regions/);
  assert.match(html, /data-ep-region="磐田市"[^>]*href="\/ja\/regions\/jp\/shizuoka\/iwata"[\s\S]*?行事 1件/);
  assert.doesNotMatch(html, /data-ep-region="袋井市"|data-ep-region="湖西市"|data-ep-region="掛川市"/);
  assert.match(html, /data-ep-prefecture href="\/ja\/regions\/jp\/shizuoka"/);
  assert.match(html, /静岡県の地域一覧/);
  assert.match(html, /外部の行事の申し込みは、それぞれの元のページからお願いします。/);
  assert.doesNotMatch(html, /data-ep-more/);
  assert.doesNotMatch(html, /ext\.example/);
  for (const m of html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)) assert.match(m[1]!, /^\//);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
  assert.ok(scripts.length > 0);
  for (const m of scripts) assert.match(m[1]!, /nonce="/);
  assert.match(r.headers.get("content-security-policy") ?? "", /nonce-/);
  assert.doesNotMatch(html, /<img[^>]*src="(?!\/)/);
});

test("nearby route and language prefix use the portal too, and HEAD has no body", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const env = envFor(db, "all");
  assert.match((await get(env, "https://zukan.earth/ja/events/nearby")).html, /data-events-portal="v2"/);
  assert.match((await get(env, "https://zukan.earth/en/community/events")).html, /Nearby events/);
  const head = await worker.fetch(new Request(PAGE, { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("purpose chips filter on the server with one selection, dimming and an empty state only when truly empty", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const env = envFor(db, "all");
  const free = (await get(env, `${PAGE}?f=free`)).html;
  assert.deepEqual(ids(free), ["xe_free", "xe_iwata"]);
  assert.equal((free.match(/class="ep-chip selected"/g) ?? []).length, 1);
  assert.match(free, /class="ep-chips has-selection"/);
  assert.match(free, /class="ep-chip selected" data-f="free" href="\/ja\/community\/events" aria-current="true"/);
  assert.deepEqual(ids((await get(env, `${PAGE}?f=kids`)).html), ["xe_free"]);
  const both = (await get(env, `${PAGE}?f=free,kids`)).html;
  assert.deepEqual(ids(both), ["xe_free"]);
  assert.equal((both.match(/class="ep-chip selected"/g) ?? []).length, 2);
  assert.match(free, /class="ep-chip" data-f="kids" href="\/ja\/community\/events\?f=free,kids"/);
  assert.deepEqual(ids((await get(env, `${PAGE}?f=free,noreserve`)).html), ["xe_free"]);
  assert.deepEqual(ids((await get(env, `${PAGE}?f=noreserve&view=all`)).html), ["xe_free"]);
  const rain = (await get(env, `${PAGE}?f=rain`)).html;
  assert.match(rain, /data-ep-empty/);
  assert.match(rain, /この条件の行事はありません。/);
  assert.doesNotMatch(rain, /いまのところ/);
  const bogus = (await get(env, `${PAGE}?f=today`)).html;
  assert.equal((bogus.match(/data-ep-item/g) ?? []).length, 4);
});

test("full list view shows counts from real totals and links back", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const env = envFor(db, "all");
  const all = (await get(env, `${PAGE}?view=all`)).html;
  assert.match(all, /data-ep-view="all"/);
  assert.match(all, /近くの行事・全件/);
  assert.match(all, /data-ep-back href="\/ja\/community\/events"/);
  assert.equal((all.match(/class="ep-card"/g) ?? []).length, 4);
  assert.doesNotMatch(all, /data-ep-regions/);
  const filtered = (await get(env, `${PAGE}?view=all&f=free`)).html;
  assert.match(filtered, /「無料」で絞っています/);
  assert.match(filtered, /「無料」の行事は2件です。条件を外すと4件から探せます。/);
});

test("search matches title, place and host, and shows the empty face only when nothing matches", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const env = envFor(db, "all");
  const byTitle = (await get(env, `${PAGE}?q=${encodeURIComponent("佐鳴湖")}`)).html;
  assert.match(byTitle, /data-ep-view="search"/);
  assert.match(byTitle, /「佐鳴湖」の行事/);
  assert.deepEqual(ids(byTitle), ["xe_free", "zk-1"]);
  assert.match(byTitle, /value="佐鳴湖"/);
  assert.deepEqual(ids((await get(env, `${PAGE}?q=${encodeURIComponent("守る会")}`)).html), ["zk-1"]);
  assert.deepEqual(ids((await get(env, `${PAGE}?q=${encodeURIComponent("磐田市")}`)).html), ["xe_iwata"]);
  const miss = (await get(env, `${PAGE}?q=${encodeURIComponent("存在しない行事")}`)).html;
  assert.match(miss, /data-ep-empty/);
  assert.match(miss, /に合う行事は見つかりませんでした/);
  const xss = (await get(env, `${PAGE}?q=${encodeURIComponent("<script>alert(1)</script>")}`)).html;
  assert.doesNotMatch(xss, /<script>alert/);
});

test("zero real events renders the honest empty face and no region rows", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const r = (await get(envFor(db, "all"))).html;
  assert.match(r, /いまのところ、近くに予定されている行事はありません。/);
  assert.doesNotMatch(r, /data-ep-region="/);
  assert.doesNotMatch(r, /data-ep-feature/);
});

test("featured card has no photo band when the place has no record photo", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite, { zukan: false });
  const html = await direct(db);
  const feature = html.match(/<article class="ep-feat"[\s\S]*?<\/article>/)![0];
  assert.doesNotMatch(feature, /ep-ph|<img/);
  assert.match(feature, /data-event-id="xe_free"/);
  assert.doesNotMatch(html, /data-ep-photo|class="ep-thumb"/);
});

test("external cards link straight to the source when the external detail pages are off for the viewer", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const html = (await get(envFor(db, "all", false))).html;
  assert.match(html, /<a class="ep-link" href="https:\/\/src\.example\/xe_zoo">/);
  assert.doesNotMatch(html, /\/events\/xe_zoo"/);
});

test("ongoing events sort by today, show an until-date, and never crowd the order by an old start", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite, { ongoing: true });
  const data = await loadEventsPortalV2(db as never, new Date());
  assert.equal(data.items[0]!.id, "xe_long");
  const html = (await get(envFor(db, "all"))).html;
  assert.match(html, /\d+月\d+日（[日月火水木金土]）〜\d+月\d+日（[日月火水木金土]）/);
  assert.match(html, /開催中/);
  assert.match(html, /<span class="ep-w">[日月火水木金土]まで<\/span>/);
  assert.deepEqual(ids(html).slice(0, 2), ["xe_long", "xe_long2"]);
  assert.equal(filterPortalItems(data.items, ["free"], "").some((i) => i.id === "xe_long"), true);
});

test("candidate limit and portal options leave the default shelf path unchanged", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const a = await loadRegionEventShelfV2(db as never, "浜松市", new Date());
  const b = await loadRegionEventShelfV2(db as never, "浜松市", new Date(), { candidateLimit: 40 });
  assert.deepEqual(a.items, b.items);
  assert.ok(a.items.every((i) => !("fetched_at" in i)));
  const p = await loadRegionEventShelfV2(db as never, "浜松市", new Date(), { portal: true });
  assert.ok(p.items.filter((i) => i.kind === "ext_event").every((i) => typeof i.fetched_at === "string"));
  assert.ok(p.items.every((i) => i.photo_url === null));
});

test("portal CSS uses only the four brand colors, 44px targets and never breaks mid-word", () => {
  assert.doesNotMatch(EVENTS_PORTAL_V2_CSS, /overflow-wrap:\s*anywhere|word-break:\s*break-all|word-break:\s*break-word|rgba?\(|hsla?\(/);
  const hex = EVENTS_PORTAL_V2_CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.ok(hex.length > 0);
  for (const h of hex) assert.ok(BRAND_COLORS.has(h.toLowerCase()), h);
  assert.match(EVENTS_PORTAL_V2_CSS, /\.ep-chip\{[^}]*min-height:44px/);
  assert.match(EVENTS_PORTAL_V2_CSS, /\.ep-chips\.has-selection \.ep-chip\{opacity:\.55\}/);
  assert.match(EVENTS_PORTAL_V2_CSS, /transition:opacity \.25s/);
  assert.match(EVENTS_PORTAL_V2_CSS, /\.ep-mic\{[^}]*width:44px;height:44px/);
  assert.match(EVENTS_PORTAL_V2_CSS, /\.ep-go\{[^}]*min-height:44px/);
  assert.deepEqual([...PORTAL_CHIPS], ["weekend", "free", "nopaid", "kids", "rain", "noreserve"]);
});

function coreDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/core/0019_private_saved_items.sql", import.meta.url), "utf8"));
  const db = { prepare(sql: string) { return { bind(...args: unknown[]) { return {
    async first() { return sqlite.prepare(sql).get(...args as never[]) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...args as never[]) }; },
    async run() { const r = sqlite.prepare(sql).run(...args as never[]); return { success: true, meta: { changes: Number(r.changes) } }; },
  }; } }; } } as unknown as SavedDatabase;
  return { db, sqlite };
}
const savedPost = (action: "save" | "remove", body: unknown) => new Request(`https://zukan.earth/api/v1/me/event-filters/${action}`, {
  method: "POST", headers: { origin: "https://zukan.earth", "content-type": "application/json" }, body: JSON.stringify(body) });

test("portal saved row: shown for a logged-in viewer with the flag, with count, new badge, rename/delete, and its own save button; guest and flag-off show nothing", async (t) => {
  const { db, sqlite } = migratedDb();
  const core = coreDb();
  t.after(() => { sqlite.close(); core.sqlite.close(); });
  seedPortal(sqlite);
  const session = { userId: "user-a", banned: false };
  const portal = (path: string, who: typeof session | null, withSaved = true) => handleEventsPortalV2({ method: "GET", url: new URL(path), lang: "ja", session: who, db: db as never, deps: {}, extDetail: true, isProduction: false, ...(withSaved ? { saved: { db: core.db } } : {}) }).then((r) => r.text());
  const plain = await portal(PAGE, session, false);
  assert.doesNotMatch(plain, /data-ef-|data-saved-filters|class="ef-row"/);
  const nn = (h: string): string => h.replace(/nonce="[^"]*"/g, "");
  const noScript = (h: string): string => nn(h).replace(/<script >\(function\(\)\{if\(window\.__efB\)[\s\S]*?<\/script>/, "");
  const bodyOf = (h: string): string => h.slice(h.indexOf("<div class=\"ep\"")).replace(/<script >[\s\S]*?<\/script>/g, "");
  assert.equal(bodyOf(noScript(await portal(PAGE, session))), bodyOf(nn(plain)));
  assert.doesNotMatch(await portal(PAGE, null), /data-ef-|data-saved-filters|class="ef-row"/);
  assert.doesNotMatch(await portal(PAGE, { userId: "user-a", banned: true } as never), /data-ef-|data-saved-filters|class="ef-row"/);
  const none = await portal(PAGE, session);
  assert.doesNotMatch(bodyOf(nn(none)), /data-saved-filters/);
  assert.doesNotMatch(bodyOf(nn(none)), /data-ef-save/);
  const withF = await portal(`${PAGE}?f=free`, session);
  assert.match(withF, /data-ef-save="1" data-ef-saved="0"/);
  assert.match(withF, /data-ef-path="\/ja\/community\/events" data-ef-query="f=free"/);
  assert.match(withF, />この条件を保存</);
  assert.ok(withF.indexOf("data-ep-chips") < withF.indexOf("data-ef-save=\"1\""));
  assert.ok(withF.indexOf("data-ep-swap") < withF.indexOf("data-ef-save=\"1\""));
  const searchView = await portal(`${PAGE}?q=${encodeURIComponent("冬鳥")}`, session);
  assert.match(searchView, new RegExp(`data-ef-query="q=${encodeURIComponent("冬鳥")}"`));
  assert.doesNotMatch(await portal(`${PAGE}?q=${encodeURIComponent("あ".repeat(41))}`, session), /data-ef-save="1"/);

  assert.equal((await handleEventFilterRequest(savedPost("save", { path: "/ja/community/events", query: "f=free" }), core.db, undefined, session, "save")).status, 200);
  core.sqlite.prepare("UPDATE user_saved_items SET updated_at='2026-11-25T00:00:00.000Z'").run();
  const data = await loadEventsPortalV2(db as never, new Date());
  const expected = filterPortalItems(data.items, ["free"], "").length;
  assert.ok(expected >= 2);
  const row = await portal(PAGE, session);
  assert.match(row, /data-saved-filters="1"/);
  assert.match(row, new RegExp(`ef-n">${expected}件<`));
  assert.doesNotMatch(row, /class="ef-new"/);
  assert.match(row, /href="\/ja\/community\/events\?f=free"/);
  assert.match(row, /data-ef-rename/);
  assert.match(row, /data-ef-del/);
  assert.ok(row.indexOf("data-saved-filters") < row.indexOf("data-ep-chips"));
  assert.equal((row.match(/window.__efB=1/g) ?? []).length, 1);
  assert.match(row, /<script nonce="[^"]+">\(function\(\)\{if\(window\.__efB\)/);
  assert.equal((core.sqlite.prepare("SELECT updated_at AS u FROM user_saved_items").get() as { u: string }).u, "2026-11-25T00:00:00.000Z");

  sqlite.prepare("UPDATE ext_source_records SET first_seen_at='2026-11-26T00:00:00.000Z' WHERE record_id='r-xe_free'").run();
  const fresh = await portal(PAGE, session);
  assert.match(fresh, /ef-new">新着 1</);
  const open = await portal(`${PAGE}?f=free`, session);
  assert.doesNotMatch(open, /class="ef-new"/);
  assert.match(open, /data-ef-saved="1"/);
  assert.match(open, /aria-current="true" href="\/ja\/community\/events\?f=free"|href="\/ja\/community\/events\?f=free" aria-current="true"/);
  const bumped = (core.sqlite.prepare("SELECT updated_at AS u FROM user_saved_items").get() as { u: string }).u;
  assert.ok(bumped > "2026-11-25T00:00:00.000Z");
  const again = await portal(PAGE, session);
  assert.doesNotMatch(again, /class="ef-new"/);
  assert.match(again, new RegExp(`ef-n">${expected}件<`));
  assert.match(open, /\.ep \.rs-chip\{[^}]*min-height:44px/);
});

test("portal route: a guest never gets saved-filter markup even with the saved-filter switch on", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const env = { ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ EVENTS_PORTAL_V2_ENABLED: { state: "all" }, EVENTS_SAVED_FILTERS_V1_ENABLED: { state: "all" }, REGION_SURFACE_V1_ENABLED: { state: "all" }, EXT_EVENTS_V2_ENABLED: { state: "all" } }) } as unknown as Env;
  const r = await get(env, `${PAGE}?f=free`);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.html, /data-ef-|data-saved-filters|class="ef-row"/);
});

test("portal: save script is outside the swapped region so it survives chip swaps, and the saved strip is one scrollable row", async (t) => {
  const { db, sqlite } = migratedDb();
  const core = coreDb();
  t.after(() => { sqlite.close(); core.sqlite.close(); });
  seedPortal(sqlite);
  const session = { userId: "user-a", banned: false };
  const portal = (path: string) => handleEventsPortalV2({ method: "GET", url: new URL(path), lang: "ja", session, db: db as never, deps: {}, extDetail: true, isProduction: false, saved: { db: core.db } }).then((r) => r.text());
  for (const path of [PAGE, `${PAGE}?f=free`, `${PAGE}?q=${encodeURIComponent("冬鳥")}`]) {
    const html = await portal(path);
    assert.equal((html.match(/window\.__efB=1/g) ?? []).length, 1);
    assert.ok(html.indexOf("window.__efB=1") < html.indexOf("data-ep-swap>"), path);
    const swapped = html.slice(html.indexOf("<div data-ep-swap>"));
    assert.doesNotMatch(swapped.slice(0, swapped.indexOf("</div>")), /window\.__efB/);
  }
  assert.equal((await handleEventFilterRequest(savedPost("save", { path: "/ja/community/events", query: "f=free" }), core.db, undefined, session, "save")).status, 200);
  const html = await portal(`${PAGE}?f=free`);
  assert.match(html, /<span class="ef-pill"><a class="rs-chip"[^>]*>[\s\S]*?<\/a><button type="button" class="rs-chip ef-b" data-ef-menu="1"[^>]*>…<\/button><\/span>/);
  assert.match(html, /\.re-chips\[data-saved-filters\]\{display:flex;flex-wrap:nowrap;[^}]*overflow-x:auto/);
  assert.match(html, /\.ef-pill>button\.ef-b\{position:absolute;[^}]*width:44px;[^}]*height:44px/);
  assert.match(html, /\.ef-pill>a\.rs-chip\{height:44px/);
});

test("portal place line: venue with appended ward and a variant-kanji organizer for the same building collapse to one name", () => {
  const venue = "浜松市旧浜松銀行協会(木下恵介記念館)（中央区）";
  const organizer = "木下惠介記念館(旧浜松銀行協会)";
  assert.deepEqual(dedupePlace(venue, organizer), { venue, organizer: "" });
  assert.equal(dedupePlace(venue, "浜松市みどり課").organizer, "浜松市みどり課");
  assert.equal(dedupePlace("佐鳴湖公園", "佐鳴湖の自然を守る会").organizer, "佐鳴湖の自然を守る会");
});

test("nopaid chip, fee tags and the unstated-fee note", async (t) => {
  const { computeEventTags } = await import("./externalAggregation/eventFacts");
  const now = new Date();
  const tagsOf = (fee_text: string | null, fee_free?: boolean) => computeEventTags({ starts_at: at(1, "10:00"), ends_at: null, fee_text, fee_free }, now);
  assert.deepEqual(tagsOf("無料").filter((x) => x === "free" || x === "nopaid"), ["free", "nopaid"]);
  assert.deepEqual(tagsOf("500円").filter((x) => x === "free" || x === "nopaid"), []);
  assert.deepEqual(tagsOf(null).filter((x) => x === "free" || x === "nopaid"), ["nopaid"]);
  assert.deepEqual(tagsOf("大人1,000円 子ども無料").filter((x) => x === "free" || x === "nopaid"), []);
  assert.deepEqual(tagsOf(null, true).filter((x) => x === "free" || x === "nopaid"), ["free", "nopaid"]);

  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedPortal(sqlite);
  const run = (sql: string, ...v: unknown[]) => sqlite.prepare(sql).run(...(v as import("node:sqlite").SQLInputValue[]));
  run("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,ends_at,status,city_unit_id,updated_at) VALUES ('xe_kidsnofee','o1','p-zoo','こども工作の日',?,?,'active','22130','x')", at(4, "10:00"), at(4, "12:00"));
  run("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES ('r-xe_kidsnofee','S1','xe_kidsnofee','https://src.example/xe_kidsnofee','event',?,'h','2026-11-20','2026-11-28T01:00:00Z')", JSON.stringify({ kids: true }));
  run("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event','xe_kidsnofee','r-xe_kidsnofee','official')");
  const env = envFor(db, "all");
  const both = (await get(env, `${PAGE}?f=free,kids`)).html;
  assert.deepEqual(ids(both), ["xe_free"]);
  assert.match(both, /data-ep-fee-note/);
  assert.match(both, /料金の記載がない行事 1件は含めていません/);
  assert.match(both, /href="\/ja\/community\/events\?f=nopaid,kids"/);
  const nopaid = (await get(env, `${PAGE}?f=nopaid,kids`)).html;
  assert.deepEqual(ids(nopaid).sort(), ["xe_free", "xe_kidsnofee"]);
  assert.match(nopaid, /class="ep-chip selected" data-f="nopaid"/);
  assert.match(nopaid, /有料を除く/);
});
