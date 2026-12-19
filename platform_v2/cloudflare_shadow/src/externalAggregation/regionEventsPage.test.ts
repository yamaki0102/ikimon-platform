import assert from "node:assert/strict";
import test from "node:test";
import { loadRegionEventList, renderRegionEventsPage } from "./regionEventsPage";
import { extSeedDay, seedExt } from "./regionShelf.testkit";
import { migratedDb } from "./sqliteDb.testkit";

const SEED_BASE = Date.parse("2026-12-05T03:00:00Z");
const day = (offset: number): string => extSeedDay(offset, SEED_BASE);
const okDay = day(0);
const okLabel = `${Number(okDay.slice(5, 7))}月${Number(okDay.slice(8, 10))}日（${["日", "月", "火", "水", "木", "金", "土"][new Date(`${okDay}T12:00:00Z`).getUTCDay()]}）`;
const fetchedDay = day(-8);
const NOW = new Date("2026-11-28T03:00:00Z");

function seedMore(sqlite: any, n: number) {
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22132','ward','22130','浜名区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p2','浜名公民館','22132','22130','x')").run();
  for (let i = 0; i < n; i++) {
    const id = `m${String(i).padStart(2, "0")}`;
    const day = String(1 + Math.floor(i / 3)).padStart(2, "0");
    const cat = i % 2 === 0 ? "かんきょう" : "講座・教室";
    sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')")
      .run(id, "o1", i % 3 === 0 ? "p2" : "p1", `行事${id}`, cat, `2026-12-${day}T1${i % 10}:00:00+09:00`, "active", "22130");
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(`r-${id}`, "S1", id, `https://x/${id}`, "event", i === 5 ? JSON.stringify({ category: "かんきょう" }) : "{}", "h", "2026-11-20", "2026-11-27T01:00:00Z");
    sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run(id, `r-${id}`);
  }
}

test("list groups by day, hides past and sourceless, no images", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  const list = await loadRegionEventList(db, "浜松市", NOW, {});
  assert.deepEqual(list.items.map((i) => i.event_id), ["e-ok"]);
  const html = renderRegionEventsPage({ list, area: "浜松市", lang: "ja", authenticated: false });
  assert.ok(html.includes(`<h2 class="re-day">${okLabel}</h2>`));
  assert.match(html, /浜松市のまちの行事 \| ZUKAN/);
  assert.ok(html.includes(`出典：浜松市オープンデータ（イベント情報）／取得日 ${fetchedDay}`));
  assert.match(html, /target="_blank" rel="noopener nofollow"/);
  assert.doesNotMatch(html, /出典なし|過去の行事|非表示|他市/);
  assert.doesNotMatch(html.slice(html.indexOf("data-region-events-page")), /<img/);
  assert.match(html, /浜松市のページへ戻る/);
});

test("30 per page with next link", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  seedMore(sqlite, 40);
  const p1 = await loadRegionEventList(db, "浜松市", NOW, { page: 1 });
  assert.equal(p1.items.length, 30);
  assert.equal(p1.total, 41);
  assert.equal(p1.pages, 2);
  const h1 = renderRegionEventsPage({ list: p1, area: "浜松市", lang: "ja", authenticated: false });
  assert.match(h1, /rel="next" href="[^"]*page=2"/);
  assert.equal((h1.match(/data-region-ext-event=/g) ?? []).length, 30);
  const p2 = await loadRegionEventList(db, "浜松市", NOW, { page: 2 });
  assert.equal(p2.items.length, 11);
  assert.match(renderRegionEventsPage({ list: p2, area: "浜松市", lang: "ja", authenticated: false }), /rel="prev"/);
});

test("category filter uses column or record json; ward filter narrows", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  seedMore(sqlite, 12);
  const nature = await loadRegionEventList(db, "浜松市", NOW, { cat: "かんきょう" });
  assert.equal(nature.items.length, 6);
  const course = await loadRegionEventList(db, "浜松市", NOW, { cat: "講座" });
  assert.equal(course.items.length, 6);
  const ward = await loadRegionEventList(db, "浜松市", NOW, { ward: "22132" });
  assert.deepEqual(ward.items.map((i) => i.event_id), ["m00", "m03", "m06", "m09"]);
  assert.deepEqual(ward.wards.map((w) => w.code), ["22131", "22132"]);
  const html = renderRegionEventsPage({ list: nature, area: "浜松市", lang: "ja", authenticated: false });
  assert.match(html, /aria-current="true"[^>]*>自然・かんきょう/);
  assert.match(html, /data-region-events-wards="1"/);
  const none = await loadRegionEventList(db, "浜松市", NOW, { cat: "スポーツ" });
  assert.match(renderRegionEventsPage({ list: none, area: "浜松市", lang: "ja", authenticated: false }), /この条件の行事はありません/);
});

test("ward filter follows the place's current ward", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  seedMore(sqlite, 12);
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22138','ward','22130','中央区','t')").run();
  sqlite.prepare("UPDATE ext_places SET admin_unit_id='22138' WHERE place_id='p1'").run();
  const w38 = await loadRegionEventList(db, "浜松市", NOW, { ward: "22138" });
  assert.ok(w38.items.length > 0 && w38.items.every((i) => !i.venue_name?.includes("浜名")));
  assert.equal(w38.total, 9);
});

test("english heading and missing tables render empty page", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  const list = await loadRegionEventList(db, "浜松市", NOW, {});
  assert.match(renderRegionEventsPage({ list, area: "浜松市", lang: "en", authenticated: false }), /Events in 浜松市/);
  const broken = await loadRegionEventList({ prepare: () => ({ bind: () => ({ all: async () => { throw new Error("no table"); }, first: async () => { throw new Error("no table"); } }) }) }, "浜松市", NOW, {});
  assert.equal(broken.items.length, 0);
  assert.match(renderRegionEventsPage({ list: broken, area: "浜松市", lang: "ja", authenticated: false }), /この条件の行事はありません/);
});

test("B2 loadRegionEventList supports ?f= purpose filters only when extEventsV2 is enabled", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at,fee_free,kids,indoor,apply_required) VALUES (?,?,?,?,?,?,?,?,'x',1,1,1,0)")
    .run("e-v2", "o1", "p1", "屋内無料子ども行事", "こそだて", "2026-11-28T10:00:00+09:00", "active", "22130");
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("r-v2", "S1", "v2", "https://x/v2", "event", JSON.stringify({
      fee_free: true, kids: true, indoor: true, apply_required: false,
    }), "h", "2026-11-20", "2026-11-27T01:00:00Z");
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run("e-v2", "r-v2");

  // Flag OFF: ?f is ignored and existing behavior is unchanged
  const off = await loadRegionEventList(db, "浜松市", NOW, { f: "free" });
  assert.deepEqual(off.items.map((i) => i.event_id), ["e-v2", "e-ok"]);
  assert.equal(off.f ?? null, null);

  for (const chip of ["today", "weekend", "free", "kids", "rain", "noreserve"] as const) {
    const filtered = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f: chip });
    assert.equal(filtered.f, chip);
    // p1 ("市民会館") is itself an indoor venue, so e-ok also matches "rain" alongside e-v2.
    assert.deepEqual(filtered.items.map((i) => i.event_id), chip === "rain" ? ["e-v2", "e-ok"] : ["e-v2"], `chip=${chip}`);
  }
});

function seedTopicEvents(sqlite: any) {
  const rows: [string, string, string][] = [
    ["t1", "野鳥観察会", "イベント"], ["t2", "里山体験教室「森の不思議探検隊」", "イベント"], ["t3", "親子でクリスマスケーキを作ろう", "講座・教室"],
    ["t4", "リラックスヨガ", "スポーツ"], ["t5", "リラックスヨガ(木曜)", "スポーツ"], ["t6", "天竜二俣駅前マルシェ", "イベント"],
  ];
  sqlite.prepare("UPDATE ext_events SET topic='nature' WHERE event_id='e-ok'").run();
  rows.forEach(([id, title, cat], i) => {
    const topic = title.includes("野鳥") || title.includes("里山") ? "nature" : title.includes("親子") ? "kids" : title.includes("ヨガ") ? "sports" : "festival";
    sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at,topic,topic_ready) VALUES (?,?,?,?,?,?,?,?,'x',?,1)")
      .run(id, "o1", "p1", title, cat, `2026-12-1${i}T10:00:00+09:00`, "active", "22130", topic);
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(`r-${id}`, "S1", id, `https://x/${id}`, "event", "{}", "h", "2026-11-20", "2026-11-27T01:00:00Z");
    sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run(id, `r-${id}`);
  });
}

test("topics v1: flag off keeps category chips and omits topic data", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  seedTopicEvents(sqlite);
  for (const opts of [{ extEventsV2: true }, { extEventsV2: true, topic: "nature" }, { topicsV1: true, topic: "nature" }, { topicsV1: false, extEventsV2: true }]) {
    const list = await loadRegionEventList(db, "浜松市", NOW, opts);
    assert.equal("topics" in list, false);
    assert.equal("topic" in list, false);
    const html = renderRegionEventsPage({ list, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: opts.extEventsV2 === true });
    assert.match(html, /data-region-events-cats="1"/);
    assert.doesNotMatch(html, /data-region-events-topics|topic=/);
  }
  const catList = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, cat: "スポーツ" });
  assert.equal(catList.cat, null);
});

test("topics v1: chips use topic param with counts, nature first, filter narrows", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  seedTopicEvents(sqlite);
  const all = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(all.total, 7);
  assert.equal(all.topic, null);
  assert.equal(all.topics![0]!.key, "nature");
  assert.equal(all.topics![0]!.count, 3);
  assert.equal(all.topics!.reduce((n, t) => n + t.count, 0), 7);
  const html = renderRegionEventsPage({ list: all, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: true });
  assert.match(html, /data-region-events-topics="1"/);
  assert.doesNotMatch(html, /data-region-events-cats/);
  assert.match(html, /aria-current="true"[^>]*>すべて 7</);
  assert.match(html, /topic=nature"[^>]*>自然・生きもの 3</);
  assert.ok(html.indexOf("自然・生きもの 3") < html.indexOf("スポーツ・運動 2"));
  const nature = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, topic: "nature" });
  assert.equal(nature.total, 3);
  assert.deepEqual(nature.items.map((i) => i.event_id).sort(), ["e-ok", "t1", "t2"]);
  assert.equal(nature.topics!.reduce((n, t) => n + t.count, 0), 7);
  const natureHtml = renderRegionEventsPage({ list: nature, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: true });
  assert.match(natureHtml, /aria-current="true"[^>]*>自然・生きもの 3</);
  assert.match(natureHtml, /topic=nature/);
  const sports = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, topic: "sports" });
  assert.equal(sports.total, 2);
  const bad = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, topic: "nope" });
  assert.equal(bad.total, 7);
  assert.equal(bad.topic, null);
});

test("free filter reports events excluded only because the fee is unstated", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f: "free" });
  assert.equal(list.total, 0);
  assert.equal(list.feeUnknown, 1);
  const html = renderRegionEventsPage({ list, area: "浜松市", lang: "ja", authenticated: false, extEventsV2: true });
  assert.match(html, /data-region-events-fee-note="1"/);
  assert.match(html, /料金の記載がない行事 1件は含めていません/);
  assert.match(html, /f=nopaid/);
  const included = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, f: "nopaid" });
  assert.deepEqual(included.items.map((i) => i.event_id), ["e-ok"]);
});
