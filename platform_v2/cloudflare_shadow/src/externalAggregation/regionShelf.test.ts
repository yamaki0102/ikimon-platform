import assert from "node:assert/strict";
import test from "node:test";
import { loadRegionEventShelfV2, loadRegionExternalEvents, renderRegionExternalShelf } from "./regionShelf";
import { extSeedDay, seedExt } from "./regionShelf.testkit";
import { migratedDb } from "./sqliteDb.testkit";

const SEED_BASE = Date.parse("2026-12-05T03:00:00Z");
const day = (offset: number): string => extSeedDay(offset, SEED_BASE);
const fetchedDay = day(-8);
const fetchedMd = `${Number(fetchedDay.slice(5, 7))}月${Number(fetchedDay.slice(8, 10))}日`;
const NOW = new Date("2026-11-28T03:00:00Z");

test("shelf loads only sourced, current, active events of the area", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  const r = await loadRegionExternalEvents(db, "浜松市", NOW);
  assert.deepEqual(r.items.map((i) => i.event_id), ["e-ok"]);
  assert.equal(r.total, 1);
  assert.equal(r.items[0]!.venue_name, "市民会館（中央区）");
  assert.equal(r.items[0]!.organizer_name, "浜松市みどり課");
  assert.equal(r.items[0]!.fetched_at, `${fetchedDay}T01:00:00Z`);
  const html = renderRegionExternalShelf("ja", r);
  assert.match(html, /data-region-shelf="ext-events"/);
  assert.match(html, /まちの行事/);
  assert.match(html, /rel="noopener nofollow"/);
  assert.match(html, /市や施設のページから集めた行事です/);
  assert.ok(html.includes(`出典：浜松市オープンデータ（イベント情報）<span class="rs-nb">（${fetchedMd}に取得）</span>`));
  assert.match(html, /<a href="https?:\/\/[^"]+" target="_blank" rel="noopener nofollow">元のページへ ›<\/a>/);
  assert.match(html, /申し込みは、それぞれの元のページからお願いします。/);
  assert.equal(html.match(/data-region-ext-source/g)?.length, 1);
  assert.doesNotMatch(html, /もっと見る/);
  assert.doesNotMatch(html, /出典なし|過去の行事|非表示|他市/);
  assert.doesNotMatch(html, /<img/);
  const en = renderRegionExternalShelf("en", r);
  assert.match(en, /Events in town/);
  assert.match(en, new RegExp(`Source: .*retrieved ${fetchedDay}`));
  assert.match(en, /Original page ›/);
  assert.match(en, /Apply on the original page\./);
});

test("more than the limit shows the remainder count", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { n: 6, base: SEED_BASE });
  const r = await loadRegionExternalEvents(db, "浜松市", NOW);
  assert.equal(r.items.length, 5);
  assert.equal(r.total, 7);
  assert.ok(renderRegionExternalShelf("ja", r, "/ja/regions/jp/shizuoka/hamamatsu/events").includes("href=\"/ja/regions/jp/shizuoka/hamamatsu/events\">すべて見る（7件）"));
  assert.match(renderRegionExternalShelf("ja", r), /もっと見る（あと 2件）/);
});

test("missing tables or empty data give empty output", async () => {
  const empty = await loadRegionExternalEvents({ prepare: () => ({ bind: () => ({ all: async () => { throw new Error("no table"); }, first: async () => { throw new Error("no table"); } }) }) }, "浜松市", NOW);
  assert.deepEqual(empty, { items: [], total: 0 });
  assert.equal(renderRegionExternalShelf("ja", empty), "");
  const { db } = migratedDb();
  assert.equal((await loadRegionExternalEvents(db, "浜松市", NOW)).total, 0);
});

test("B2 loadRegionEventShelfV2 merges ext_events and ZUKAN sessions, computes 7 purpose chips, and attaches non-protected place photos", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  // 2026-11-28 (Sat) 12:00 JST
  const satNow = new Date("2026-11-28T03:00:00Z");
  sqlite.prepare("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES (?,?,?,?,?,?,?)")
    .run("zp-public", "佐鳴湖公園", "佐鳴湖公園", "中央区", "park", "published", "浜松市");
  sqlite.prepare("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES (?,?,?,?,?,?,?)")
    .run("zp-protected", "秘匿湿地", "秘匿湿地", "中央区", "forest", "published", "浜松市");
  sqlite.prepare("INSERT INTO ext_places (place_id,zukan_place_id,name,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?)")
    .run("p-hall", "zp-public", "浜松科学館", "22131", "22130", "x");
  sqlite.prepare("INSERT INTO ext_places (place_id,zukan_place_id,name,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?)")
    .run("p-prot", "zp-protected", "秘匿湿地", "22131", "22130", "x");

  const addExt = (id: string, placeId: string, starts: string, ends: string | null, raw: Record<string, unknown>, category: string | null = null) => {
    sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'x')")
      .run(id, "o1", placeId, `Title-${id}`, category, starts, ends, "active", "22130");
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(`r-${id}`, "S1", id, `https://x/${id}`, "event", JSON.stringify(raw), "h", "2026-11-20", "2026-11-27T01:00:00Z");
    sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run(id, `r-${id}`);
  };

  addExt("e-span", "p-hall", "2026-11-26", "2026-11-30", {
    fee_free: true, apply_required: false, kids: true, indoor: true, capacity_text: "30名",
  }, "こそだて");
  addExt("e-paid-rain", "p-prot", "2026-11-29T10:00:00+09:00", null, {
    fee_basic: "500円", fee_free: false, apply_required: true, kids: false, indoor: true,
  });

  // ZUKAN observation sessions: 1 upcoming valid, 1 past (excluded), 1 missing event_code (excluded)
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id,event_code,title,organizer_user_id,started_at,ended_at,field_id) VALUES (?,?,?,?,?,?,?)")
    .run("zk-1", "ZK-100", "朝の探鳥会", "u-org", "2026-11-29T08:00:00+09:00", null, "zp-public");
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id,event_code,title,organizer_user_id,started_at,ended_at,field_id) VALUES (?,?,?,?,?,?,?)")
    .run("zk-past", "ZK-099", "過去の観察会", "u-org", "2026-11-20T08:00:00+09:00", null, "zp-public");
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id,event_code,title,organizer_user_id,started_at,ended_at,field_id) VALUES (?,?,?,?,?,?,?)")
    .run("zk-nocode", null, "下書き", "u-org", "2026-12-01T08:00:00+09:00", null, "zp-public");

  // Photos at zp-public: newest is protected via civic_observation_contexts, older is safe scrubbed
  sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,0)")
    .run("obs-prot-ctx", "d-prot-ctx", "u1", "2026-11-27T10:00:00+09:00", "34.70,137.73", "スズメ", "public");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES (?,?,?,?,1)")
    .run("obs-prot-ctx", "34.70,137.73", "2026-11-27T10:00:00+09:00", "スズメ");
  sqlite.prepare("INSERT INTO civic_observation_contexts (context_id,visit_id,audience_scope,public_precision,risk_lane) VALUES (?,?,?,?,?)")
    .run("ctx-1", "obs-prot-ctx", "public", "municipality", "sensitive");
  sqlite.prepare("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("a-prot", "d-prot-ctx", "obs-prot-ctx", "u1", "k1", "image/jpeg", 100, "scrubbed", "pub/k1.webp");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES (?,?,?,?,?,?,?,?)")
    .run("m-1", "obs-prot-ctx", "zp-public", "manual", "confirmed", "user", "place", "v1");

  sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,0)")
    .run("obs-safe", "d-safe", "u2", "2026-11-25T10:00:00+09:00", "34.70,137.73", "メジロ", "public");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES (?,?,?,?,1)")
    .run("obs-safe", "34.70,137.73", "2026-11-25T10:00:00+09:00", "メジロ");
  sqlite.prepare("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("a-safe", "d-safe", "obs-safe", "u2", "k2", "image/jpeg", 100, "scrubbed", "pub/k2.webp");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES (?,?,?,?,?,?,?,?)")
    .run("m-2", "obs-safe", "zp-public", "manual", "confirmed", "user", "place", "v1");

  // Photo at zp-protected: ONLY a MOE-redlist protected species (no safe photo)
  sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,0)")
    .run("obs-redlist", "d-redlist", "u3", "2026-11-27T11:00:00+09:00", "34.70,137.73", "caretta caretta", "public");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES (?,?,?,?,1)")
    .run("obs-redlist", "34.70,137.73", "2026-11-27T11:00:00+09:00", "caretta caretta");
  sqlite.prepare("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("a-redlist", "d-redlist", "obs-redlist", "u3", "k3", "image/jpeg", 100, "scrubbed", "pub/k3.webp");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES (?,?,?,?,?,?,?,?)")
    .run("m-3", "obs-redlist", "zp-protected", "manual", "confirmed", "user", "place", "v1");

  const all = await loadRegionEventShelfV2(db, "浜松市", satNow);
  assert.deepEqual(all.items.map((i) => i.id), ["e-span", "zk-1", "e-paid-rain", "e-ok"]);
  assert.equal(all.zukanTotal, 1);

  const span = all.items[0]!;
  assert.equal(span.kind, "ext_event");
  assert.deepEqual(span.tags, ["today", "weekend", "free", "nopaid", "kids", "rain", "noreserve"]);
  assert.equal(span.zukan_place_id, "zp-public");
  assert.equal(span.photo_url, "/thumb/400/a-safe");

  const zukan = all.items[1]!;
  assert.equal(zukan.kind, "zukan_event");
  assert.equal(zukan.zukan_place_id, "zp-public");
  assert.equal(zukan.photo_url, "/thumb/400/a-safe");
  assert.deepEqual(zukan.tags, ["weekend", "nopaid"]);

  const prot = all.items[2]!;
  assert.equal(prot.photo_url, null); // protected species excluded!

  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "today" })).items.map((i) => i.id), ["e-span"]);
  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "weekend" })).items.map((i) => i.id), ["e-span", "zk-1", "e-paid-rain"]);
  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "free" })).items.map((i) => i.id), ["e-span"]);
  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "kids" })).items.map((i) => i.id), ["e-span"]);
  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "rain" })).items.map((i) => i.id), ["e-span", "e-paid-rain", "e-ok"]);
  assert.deepEqual((await loadRegionEventShelfV2(db, "浜松市", satNow, { filter: "noreserve" })).items.map((i) => i.id), ["e-span"]);
});

test("deep fetch: purpose filtering sees past the candidate cap", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite, { base: SEED_BASE });
  const ins = (id: string, starts: string, fee: string | null, audience: string | null) => {
    sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,ends_at,all_day,category,fee_text,audience,status,city_unit_id,updated_at) VALUES (?,?, 'p1', ?, ?, NULL, 0, NULL, ?, ?, 'active', '22130', 'x')").run(id, "o1", `行事${id}`, starts, fee, audience);
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?, 'event', '{}', 'h', '2026-11-20', '2026-11-27T01:00:00Z')").run(`r-${id}`, "S1", id, `https://x/${id}`);
    sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run(id, `r-${id}`);
  };
  for (let i = 0; i < 130; i++) ins(`p-${i}`, `2026-12-01T${String(i % 24).padStart(2, "0")}:00:00+09:00`, "500円", null);
  ins("t-1", "2027-02-01T10:00:00+09:00", "無料", "子どもと保護者");
  ins("t-2", "2027-02-02T10:00:00+09:00", "無料", "子どもと保護者");

  const shallow = await loadRegionEventShelfV2(db, "浜松市", NOW, { candidateLimit: 120, portal: true });
  assert.equal(shallow.items.some((i) => i.id.startsWith("t-")), false);
  const deep = await loadRegionEventShelfV2(db, "浜松市", NOW, { candidateLimit: 120, portal: true, deepFetch: true });
  assert.deepEqual(deep.items.filter((i) => i.id.startsWith("t-")).map((i) => i.id), ["t-1", "t-2"]);
  const filtered = await loadRegionEventShelfV2(db, "浜松市", NOW, { filter: "free" });
  assert.deepEqual(filtered.items.map((i) => i.id), ["t-1", "t-2"]);
  assert.equal(filtered.total, 2);
});
