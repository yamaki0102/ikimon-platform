import assert from "node:assert/strict";
import test from "node:test";
import worker from "../index";
import type { Env } from "../core/env";
import { EVENT_V2_CSS, renderEventShelfV2, titleUnits, type EventCardV2 } from "./eventCardV2";
import { renderJobCard } from "./jobs";
import { EVENT_DETAIL_V2_CSS } from "./eventDetailPage";
import { EVENT_PURPOSE_FILTERS } from "./eventFacts";
import { loadRegionEventList, renderRegionEventsPage } from "./regionEventsPage";
import { extSeedDay, seedExt } from "./regionShelf.testkit";
import { migratedDb } from "./sqliteDb.testkit";

const SEED_BASE = Date.now();
const day = (offset: number): string => extSeedDay(offset, SEED_BASE);
const NOW = new Date(`${day(-7)}T03:00:00Z`);
const BRAND_COLORS = new Set(["#143f2e", "#17211b", "#55615a", "#f7f7f3"]);

function seedV2(sqlite: any) {
  seedExt(sqlite);
  sqlite.prepare("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES (?,?,?,?,?,?,?)")
    .run("zp-1", "浜松科学館", "浜松科学館", "中央区", "facility", "published", "浜松市");
  sqlite.prepare("INSERT INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run("p-map", "zp-1", "浜松科学館", 34.703, 137.734, "22131", "22130", "x");
  const add = (id: string, title: string, starts: string, raw: Record<string, unknown>) => {
    const bool = (v: unknown) => typeof v === "boolean" ? (v ? 1 : 0) : null;
    sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,status,city_unit_id,updated_at,fee_basic,fee_free,kids,indoor,apply_required,capacity_text) VALUES (?,?,?,?,?,'active','22130','x',?,?,?,?,?,?)")
      .run(id, "o1", "p-map", title, starts, typeof raw.fee_basic === "string" ? raw.fee_basic : null, bool(raw.fee_free), bool(raw.kids), bool(raw.indoor), bool(raw.apply_required), typeof raw.capacity_text === "string" ? raw.capacity_text : null);
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(`r-${id}`, "S1", id, `https://src.example/${id}`, "event", JSON.stringify(raw), "h", "2026-11-20", "2026-11-27T01:00:00Z");
    sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run(id, `r-${id}`);
  };
  add("xe_free", "佐鳴湖の冬鳥をみる会", `${day(0)}T09:00:00+09:00`, { fee_free: true, apply_required: false, kids: true, indoor: true, capacity_text: "20名", image_url: "https://ext.example/leak.jpg", description: "BODYCOPY" });
  add("xe_paid", "有料の講座", `${day(1)}T10:00:00+09:00`, { fee_basic: "800円", fee_free: false, apply_required: true, apply_deadline: day(-2) });
  sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,0)")
    .run("obs-safe", "d-safe", "u2", "2026-11-25T10:00:00+09:00", "34.70,137.73", "メジロ", "public");
  sqlite.prepare("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("a-safe", "d-safe", "obs-safe", "u2", "k2", "image/jpeg", 100, "scrubbed", "pub/k2.webp");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES (?,?,?,?,?,?,?,?)")
    .run("m-2", "obs-safe", "zp-1", "manual", "confirmed", "user", "place", "v1");
}

const rollouts = (v2: string) => JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" }, EXTERNAL_SHELVES_ENABLED: { state: "all" }, EXT_EVENTS_V2_ENABLED: { state: v2 } });
const REGION = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu";
const envFor = (db: unknown, v2: string) => ({ ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: rollouts(v2) }) as unknown as Env;

test("switch off keeps the current shelf and list and 404s the detail path", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedV2(sqlite);
  const env = envFor(db, "off");
  const shelf = await (await worker.fetch(new Request(REGION), env)).text();
  assert.match(shelf, /data-region-shelf="ext-events"/);
  assert.doesNotMatch(shelf, /ev2-|events-v2/);
  const list = await (await worker.fetch(new Request(`${REGION}/events?f=free`), env)).text();
  assert.match(list, /data-region-events-page/);
  assert.doesNotMatch(list, /ev2-/);
  assert.match(list, /自然観察会/);
  assert.match(list, /有料の講座/);
  assert.equal((await worker.fetch(new Request(`${REGION}/events/xe_free`), env)).status, 404);
});

test("switch on renders the v2 shelf with seven chips, filter tags, nonce scripts and no inline handlers", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedV2(sqlite);
  const res = await worker.fetch(new Request(REGION), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-region-shelf="events-v2"/);
  assert.doesNotMatch(html, /data-region-shelf="ext-events"/);
  assert.equal((html.match(/class="ev2-chip[ "]/g) ?? []).length, 7);
  for (const label of ["今日", "今週末", "無料", "有料を除く", "子どもと", "雨でも", "予約なし"]) assert.ok(html.includes(`>${label}</a>`), label);
  assert.match(html, /data-event-id="xe_free"[^>]*data-tags="[^"]*free[^"]*"/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/events\/xe_free"/);
  assert.doesNotMatch(html, /<img class="ev2-thumb"[^>]*src="https?:/);
  assert.doesNotMatch(html, /ext\.example/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1]!, /nonce="/);
  assert.match(html, /data-ev2-more[^>]*href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/events"/);
  assert.match(html, /この条件の行事はありません/);
});

test("each chip filters the full list on the server and keeps single selection", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedV2(sqlite);
  const all = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true });
  assert.ok(all.items.length >= 3);
  for (const f of EVENT_PURPOSE_FILTERS) {
    const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f });
    const expected = all.items.filter((i) => i.tags?.includes(f)).map((i) => i.event_id);
    assert.deepEqual(list.items.map((i) => i.event_id), expected, f);
    const html = renderRegionEventsPage({ list, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: true });
    assert.equal((html.match(/class="ev2-chip selected"/g) ?? []).length, 1, f);
    assert.equal((html.match(/data-ev2-item/g) ?? []).length, expected.length, f);
    assert.match(html, new RegExp(`class="ev2-chip selected" data-f="${f}" href="[^"]*/events" aria-current="true"`));
  }
  const free = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f: "free" });
  assert.deepEqual(free.items.map((i) => i.event_id), ["xe_free"]);
  const none = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f: "today" });
  assert.match(renderRegionEventsPage({ list: none, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: true }), /この条件の行事はありません/);
  const body = await (await worker.fetch(new Request(`${REGION}/events?f=free`), envFor(db, "all"))).text();
  assert.equal((body.match(/data-ev2-item/g) ?? []).length, 1);
  assert.match(body, /xe_free/);
  assert.doesNotMatch(body, /xe_paid/);
});

test("detail page has one primary button, real map data, no quote frame, no external images", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedV2(sqlite);
  const env = envFor(db, "all");
  const res = await worker.fetch(new Request(`${REGION}/events/xe_free`), env);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal((html.match(/class="evd-btn-main"/g) ?? []).length, 1);
  assert.match(html, /class="evd-btn-main" data-evd-primary="1" href="https:\/\/src\.example\/xe_free" target="_blank" rel="noopener nofollow">詳細・申込みは出典元へ</);
  assert.match(html, /data-evd-map data-lat="34\.703" data-lng="137\.734"/);
  assert.match(html, /class="evd-maplinks"><a href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=34\.703%2C137\.734" target="_blank" rel="noopener noreferrer">Googleマップで開く<\/a><a href="https:\/\/maps\.apple\.com\/\?q=34\.703%2C137\.734" target="_blank" rel="noopener noreferrer">Appleマップで開く<\/a>/);
  assert.match(html, /data-js="\/assets\/vendor\/maplibre-gl-4\.7\.1\.[a-f0-9]{12}\.js"/);
  assert.doesNotMatch(html, /data-evd-quote|BODYCOPY|ext\.example/);
  assert.match(html, /出典：浜松市オープンデータ（イベント情報）（主催：浜松市みどり課）/);
  assert.match(html, /class="evd-avatar" aria-hidden="true">浜</);
  assert.match(html, /この場所の記録を見る/);
  for (const m of html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)) assert.match(m[1]!, /^\//);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1]!, /nonce="/);
  assert.equal((await worker.fetch(new Request(`${REGION}/events/xe_missing`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${REGION}/events/xe_free`), envFor(db, "off"))).status, 404);
});

test("title units stay short enough to wrap on a phone screen", () => {
  const title = "【週30時間勤務】浜松市会計年度任用職員（保育士、看護教員、歯科衛生士、心理相談）の募集";
  const units = titleUnits(title);
  assert.equal(units.join(""), title);
  assert.ok(units.every((u) => [...u].length <= 10), units.join(" | "));
});

test("fact values longer than a chip stay wrappable instead of nowrap", () => {
  const longPay = "高卒／月給205,000～255,000円 大卒／月給235,000～255,000円";
  const card = renderJobCard("ja", { job_id: "j1", title: "職員募集", organizer_name: "浜松市", place_label: null, employment_type: "正職員", pay_text: longPay, deadline_at: null, source_names: ["浜松市"], conflicts: [], href: "https://example.test/j1" });
  assert.match(card, /<span class="jb-f">高卒／月給205,000～255,000円/);
  assert.match(card, /<span class="jb-f ev2-nw">正職員<\/span>/);
});

test("title units never split inside a word and rebuild the title", () => {
  for (const title of ["蜆塚公園の落ち葉プール作り", "雨の日の室内プラネタリウム特別投影", "佐鳴湖の冬鳥をみる会", "Winter Bird Watching 2026 in 浜松"]) {
    const units = titleUnits(title);
    assert.equal(units.join(""), title);
    assert.ok(units.every((u) => u.length > 0));
  }
  assert.ok(titleUnits("蜆塚公園の落ち葉プール作り").length >= 3);
  const card: EventCardV2 = { id: "x", kind: "ext_event", title: "蜆塚公園の落ち葉プール作り", starts_at: "2026-12-06T09:30:00+09:00", ends_at: null, all_day: false, venue_name: "蜆塚公園（中央区）", source_name: "市の行事案内", fee_text: "無料", apply_required: false, capacity_text: null, tags: ["free"], photo_url: null, href: "/e" };
  const html = renderEventShelfV2({ lang: "ja", base: "/ja/regions/jp/shizuoka/hamamatsu", items: [card], total: 1 });
  assert.ok((html.match(/class="ev2-nw"/g) ?? []).length >= 3);
  assert.match(html, /<div class="ev2-m">12月<\/div><div class="ev2-d">6<\/div><div class="ev2-w">日曜<\/div><div class="ev2-t">9:30から<\/div>/);
  assert.doesNotMatch(html, /<img/);
});

test("period events show their start month and day, their end, and a now-on mark while running", () => {
  const base: EventCardV2 = { id: "y", kind: "ext_event", title: "季節の企画展示", starts_at: "2026-11-15T09:00:00+09:00", ends_at: "2027-03-30T17:00:00+09:00", all_day: false, venue_name: "浜松市楽器博物館（中央区）", source_name: "市の行事案内", fee_text: "無料", apply_required: false, capacity_text: null, tags: [], photo_url: null, href: "/e" };
  const html = renderEventShelfV2({ lang: "ja", base: "/ja/regions/jp/shizuoka/hamamatsu", items: [base], total: 1 });
  assert.match(html, /<div class="ev2-m">11月<\/div><div class="ev2-d">15<\/div>/);
  assert.match(html, /<div class="ev2-t">〜3月30日<\/div>/);
  const future = renderEventShelfV2({ lang: "ja", base: "/ja/regions/jp/shizuoka/hamamatsu", items: [{ ...base, starts_at: "2027-01-10T09:00:00+09:00", ends_at: "2027-01-12T17:00:00+09:00" }], total: 1 });
  assert.match(future, /<div class="ev2-m">1月<\/div><div class="ev2-d">10<\/div>/);
  assert.match(future, /<div class="ev2-t">〜1月12日<\/div>/);
  const jst = (d: Date): string => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(d);
  const dayMs = 24 * 60 * 60 * 1000;
  const running = renderEventShelfV2({ lang: "ja", base: "/ja/regions/jp/shizuoka/hamamatsu", items: [{ ...base, starts_at: `${jst(new Date(Date.now() - dayMs))}T09:00:00+09:00`, ends_at: `${jst(new Date(Date.now() + 6 * dayMs))}T17:00:00+09:00` }], total: 1 });
  assert.match(running, /<span class="ev2-now">開催中<\/span>/);
  const upcoming = renderEventShelfV2({ lang: "ja", base: "/ja/regions/jp/shizuoka/hamamatsu", items: [{ ...base, starts_at: `${jst(new Date(Date.now() + dayMs))}T09:00:00+09:00`, ends_at: `${jst(new Date(Date.now() + 3 * dayMs))}T17:00:00+09:00` }], total: 1 });
  assert.doesNotMatch(upcoming, /ev2-now/);
});

test("new CSS never breaks mid-word and uses only the four brand colors", () => {
  for (const css of [EVENT_V2_CSS, EVENT_DETAIL_V2_CSS]) {
    assert.doesNotMatch(css, /overflow-wrap:\s*anywhere|word-break:\s*break-all|word-break:\s*break-word/);
    assert.match(css, /\.ev2-nw\{white-space:nowrap\}/);
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    assert.ok(hex.length > 0);
    for (const h of hex) assert.ok(BRAND_COLORS.has(h.toLowerCase()), h);
    assert.doesNotMatch(css, /rgba?\(|hsla?\(/);
  }
  assert.match(EVENT_V2_CSS, /\.ev2-chips\.has-selection \.ev2-chip\{opacity:\.55\}/);
  assert.match(EVENT_V2_CSS, /transition:opacity \.25s/);
  assert.match(EVENT_V2_CSS, /\.ev2-chip\{[^}]*min-height:44px/);
});

test("primary source buttons keep white text after visit (a:visited override)", async () => {
  const fs = await import("node:fs/promises");
  const ev = await fs.readFile(new URL("./eventDetailPage.ts", import.meta.url), "utf8");
  const jb = await fs.readFile(new URL("./jobDetailPage.ts", import.meta.url), "utf8");
  assert.match(ev, /\.evd-btn-main,\.evd-btn-main:visited\{/);
  assert.match(jb, /\.jbd-btn-main,\.jbd-btn-main:visited\{/);
});

test("detail page renders the save control and script when provided", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedV2(sqlite);
  const { loadExtEventDetail } = await import("./eventDetail");
  const { renderExtEventDetailPage } = await import("./eventDetailPage");
  const { renderSavedControl, savedItemsScriptBody } = await import("../quietHome");
  const detail = await loadExtEventDetail(db, "xe_free", NOW, {});
  assert.ok(detail);
  const control = renderSavedControl({ kind: "event", objectId: "xe_free", path: "/regions/jp/shizuoka/hamamatsu/events/xe_free", title: detail.title }, "ja", null);
  const html = renderExtEventDetailPage({ detail, area: "浜松市", lang: "ja", authenticated: true, saveHtml: control, saveScript: savedItemsScriptBody("ja") });
  assert.match(html, /class="evd-save"><button type="button" class="zs-control" data-zukan-save/);
  assert.match(html, /&quot;kind&quot;:&quot;event&quot;,&quot;objectId&quot;:&quot;xe_free&quot;,&quot;path&quot;:&quot;\/regions\/jp\/shizuoka\/hamamatsu\/events\/xe_free&quot;/);
  assert.match(html, /\/api\/v1\/me\/saved/);
  const bare = renderExtEventDetailPage({ detail, area: "浜松市", lang: "ja", authenticated: false });
  assert.doesNotMatch(bare, /data-zukan-save/);
});
