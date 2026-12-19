import assert from "node:assert/strict";
import test from "node:test";
import { runCanonicalize } from "./canonicalize";
import { migratedDb } from "./sqliteDb.testkit";

const fact = (o: Record<string, unknown> = {}) => ({
  kind: "event", source_id: "E1", external_ref: "a", url: "https://x/a", title: "観察会", starts_at: "2026-12-05T10:00:00+09:00", ends_at: null,
  all_day: false, venue_name: "浜松市動物園", venue_address: "浜松市中央区", lat: 34.7, lng: 137.7, organizer_name: "浜松市動物園", ...o,
});
function add(sqlite: any, id: string, f: any, gone: string | null = null) {
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at,gone_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(id, f.source_id, f.external_ref, f.url, "event", JSON.stringify(f), "h", "2026-11-01", "2026-11-01", gone);
}
const NOW = Date.parse("2026-11-28T00:00:00Z");

test("school venue name is hidden and has no coordinates", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ venue_name: "第一小学校" }));
  await runCanonicalize(db, NOW);
  const p = sqlite.prepare("SELECT name,lat,lng FROM ext_places").get() as any;
  assert.deepEqual([p.name, p.lat, p.lng], ["非公開の会場", null, null]);
});

test("past events expire, gone-only records hide, orgs stay per source", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ starts_at: "2026-10-01T10:00:00+09:00" }));
  add(sqlite, "r2", fact({ external_ref: "g", title: "別の会", starts_at: "2026-12-20" }), "2026-11-20");
  add(sqlite, "r3", fact({ source_id: "E4", external_ref: "z", title: "第三の会", starts_at: "2026-12-21" }));
  await runCanonicalize(db, NOW);
  const st = Object.fromEntries(sqlite.prepare("SELECT title,status FROM ext_events").all().map((r: any) => [r.title, r.status]));
  assert.deepEqual(st, { "観察会": "expired", "別の会": "hidden", "第三の会": "active" });
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_orgs WHERE identity_level != 'registry'").get() as any).n, 2);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_org_keys WHERE key_type='name_locality'").get() as any).n, 2);
});

test("running twice is idempotent", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact());
  add(sqlite, "r2", fact({ source_id: "E4", external_ref: "b" }));
  await runCanonicalize(db, NOW);
  const count = () => ["ext_events", "ext_places", "ext_orgs", "ext_item_sources"].map(t => (sqlite.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n);
  const first = count();
  const again = await runCanonicalize(db, NOW);
  assert.deepEqual(count(), first);
  assert.equal(again.records, 0);
});

test("category is copied and NULL existing rows are backfilled", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ category: "かんきょう" }));
  await runCanonicalize(db, NOW);
  assert.equal((sqlite.prepare("SELECT category c FROM ext_events").get() as any).c, "かんきょう");
  sqlite.prepare("UPDATE ext_events SET category=NULL").run();
  await runCanonicalize(db, NOW);
  assert.equal((sqlite.prepare("SELECT category c FROM ext_events").get() as any).c, "かんきょう");
});

test("town-level or unknown place codes are recomputed to the current ward", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec(`INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t'),('22138','ward','22130','中央区','t')`);
  add(sqlite, "r1", fact({ lat: null, lng: null, venue_address: "浜松市中央区元城町1-1" }));
  await runCanonicalize(db, NOW);
  const ev = sqlite.prepare("SELECT place_id FROM ext_events").get() as any;
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('old','x','221311060','22130','x')").run();
  sqlite.prepare("UPDATE ext_events SET place_id='old'").run();
  await runCanonicalize(db, NOW);
  const p = sqlite.prepare("SELECT p.admin_unit_id a FROM ext_events e JOIN ext_places p ON p.place_id=e.place_id").get() as any;
  assert.equal(p.a, "22138");
  assert.ok(ev.place_id);
});

test("canonicalize populates fee_text and audience and backfills missing rows idempotently", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ external_ref: "f1", fee_basic: "0円", fee_free: true, kids: true }));
  add(sqlite, "r2", fact({ external_ref: "f2", title: "有料観察会", fee_basic: "500円", fee_free: false, kids: false }));
  await runCanonicalize(db, NOW);
  const rows = Object.fromEntries(
    (sqlite.prepare("SELECT fee_text, audience FROM ext_events ORDER BY event_id").all() as any[]).map((r, i) => [i, r]),
  );
  const byFee = sqlite.prepare("SELECT fee_text, audience FROM ext_events").all() as Array<{ fee_text: string | null; audience: string | null }>;
  assert.ok(byFee.some((r) => r.fee_text === "無料" && r.audience === "子ども向け"));
  assert.ok(byFee.some((r) => r.fee_text === "500円" && r.audience === null));
  sqlite.prepare("UPDATE ext_events SET fee_text = NULL, audience = NULL").run();
  await runCanonicalize(db, NOW);
  const backfilled = sqlite.prepare("SELECT fee_text, audience FROM ext_events").all() as Array<{ fee_text: string | null; audience: string | null }>;
  assert.ok(backfilled.some((r) => r.fee_text === "無料" && r.audience === "子ども向け"));
  assert.ok(backfilled.some((r) => r.fee_text === "500円" && r.audience === null));
  assert.deepEqual(rows, Object.fromEntries(backfilled.map((r, i) => [i, r])));
  const again = await runCanonicalize(db, NOW);
  assert.equal(again.records, 0);
});

test("derived fact columns and topic are written and NULL existing rows are backfilled", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ external_ref: "d1", category: "かんきょう", fee_basic: "0円", fee_free: true, kids: true, indoor: true, apply_required: false, capacity_text: "20名" }));
  await runCanonicalize(db, NOW);
  const row = sqlite.prepare("SELECT fee_basic, fee_free, kids, indoor, apply_required, capacity_text, topic FROM ext_events").get() as any;
  assert.deepEqual({ ...row }, { fee_basic: "0円", fee_free: 1, kids: 1, indoor: 1, apply_required: 0, capacity_text: "20名", topic: "nature" });
  sqlite.prepare("UPDATE ext_events SET fee_basic=NULL, fee_free=NULL, kids=NULL, indoor=NULL, apply_required=NULL, capacity_text=NULL, topic='other', topic_ready=0, derived_pending=1").run();
  await runCanonicalize(db, NOW);
  const backfilled = sqlite.prepare("SELECT fee_basic, fee_free, kids, indoor, apply_required, capacity_text, topic FROM ext_events").get() as any;
  assert.deepEqual({ ...backfilled }, { fee_basic: "0円", fee_free: 1, kids: 1, indoor: 1, apply_required: 0, capacity_text: "20名", topic: "nature" });
});

test("canonicalize picks the official record like the listing REP rule", async () => {
  const { db, sqlite } = migratedDb();
  const listing = fact({
    source_id: "E4", external_ref: "listing", url: "https://listing.example/a",
    fee_basic: "500円", fee_free: false, kids: false, indoor: false, apply_required: true, capacity_text: "なし",
  });
  const official = fact({
    source_id: "E1", external_ref: "official", url: "https://official.example/a",
    fee_basic: "0円", fee_free: true, kids: true, indoor: true, apply_required: false, capacity_text: "20名",
  });
  add(sqlite, "xr_a_listing", listing);
  add(sqlite, "xr_z_official", official);
  await runCanonicalize(db, NOW);
  const row = sqlite.prepare("SELECT fee_basic, fee_free, kids, indoor, apply_required, capacity_text, topic FROM ext_events").get() as any;
  assert.deepEqual({ ...row }, {
    fee_basic: "0円", fee_free: 1, kids: 1, indoor: 1, apply_required: 0, capacity_text: "20名", topic: "kids",
  });
  const roles = sqlite.prepare("SELECT record_id, role FROM ext_item_sources ORDER BY record_id").all() as Array<{ record_id: string; role: string }>;
  assert.deepEqual(roles.map((r) => [r.record_id, r.role]), [["xr_a_listing", "listing"], ["xr_z_official", "official"]]);
});

test("updating raw_json is reflected in derived columns and topic on the next canonicalize", async () => {
  const { db, sqlite } = migratedDb();
  add(sqlite, "r1", fact({ external_ref: "u1", title: "観察会", fee_basic: "500円", fee_free: false, kids: false, indoor: false, apply_required: true, capacity_text: "なし" }));
  await runCanonicalize(db, NOW);
  const before = sqlite.prepare("SELECT event_id, fee_basic, fee_free, kids, indoor, apply_required, capacity_text, topic FROM ext_events").get() as any;
  assert.deepEqual({ ...before }, { event_id: before.event_id, fee_basic: "500円", fee_free: 0, kids: 0, indoor: 0, apply_required: 1, capacity_text: "なし", topic: "other" });
  sqlite.prepare("UPDATE ext_source_records SET raw_json=?, content_hash='h2' WHERE record_id='r1'").run(JSON.stringify(fact({
    external_ref: "u1", title: "里山の野鳥観察会", category: "かんきょう",
    fee_basic: "0円", fee_free: true, kids: true, indoor: true, apply_required: false, capacity_text: "20名",
  })));
  assert.equal((sqlite.prepare("SELECT derived_pending AS p FROM ext_events").get() as any).p, 1);
  const again = await runCanonicalize(db, NOW);
  assert.equal(again.events, 1);
  const after = sqlite.prepare("SELECT fee_basic, fee_free, kids, indoor, apply_required, capacity_text, topic, topic_ready, derived_pending FROM ext_events").get() as any;
  assert.deepEqual({ ...after }, {
    fee_basic: "0円", fee_free: 1, kids: 1, indoor: 1, apply_required: 0, capacity_text: "20名", topic: "nature", topic_ready: 1, derived_pending: 0,
  });
  const stat = sqlite.prepare("SELECT fee_state, kids_flag, rain_flag, noreserve_flag, n FROM ext_event_stats").get() as any;
  assert.deepEqual({ ...stat }, { fee_state: "free", kids_flag: 1, rain_flag: 1, noreserve_flag: 1, n: 1 });
});
