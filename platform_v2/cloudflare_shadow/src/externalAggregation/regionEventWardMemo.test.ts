import assert from "node:assert/strict";
import test from "node:test";
import { loadRegionEventList } from "./regionEventsPage";
import { migratedDb } from "./sqliteDb.testkit";

const NOW = new Date("2099-01-01T00:00:00Z");
const STARTS = "2099-01-02T10:00:00+09:00";

function seedWardEvent(sqlite: any, options: { event?: boolean } = {}) {
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  if (options.event === false) return;
  sqlite.prepare("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o1','city','浜松市','x','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,status,city_unit_id,updated_at) VALUES ('e1','o1','p1','秋まつり',?,'active','22130','x')").run(STARTS);
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES ('r-e1','S1','e1','https://x/e1','event','{}','h','2098-12-01','2099-01-01T01:00:00Z')").run();
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event','e1','r-e1','official')").run();
}

function countingDb() {
  const { db, sqlite } = migratedDb();
  let wardQueries = 0;
  const prepare = db.prepare.bind(db);
  (db as unknown as { prepare: (query: string) => unknown }).prepare = (query: string) => {
    if (/SELECT DISTINCT w\.code/u.test(query)) wardQueries += 1;
    return prepare(query);
  };
  return { db, sqlite, wardQueries: () => wardQueries };
}

test("ward DISTINCT scan is memoized for the same city/day/active shape", async (t) => {
  const { db, sqlite, wardQueries } = countingDb();
  t.after(() => sqlite.close());
  seedWardEvent(sqlite);

  const first = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true });
  const second = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true });
  assert.deepEqual(first.wards.map((ward) => ({ code: ward.code, name: ward.name })), [{ code: "22131", name: "中央区" }]);
  assert.deepEqual(second.wards.map((ward) => ({ code: ward.code, name: ward.name })), [{ code: "22131", name: "中央区" }]);
  assert.deepEqual(second.items.map((item) => item.event_id), ["e1"]);
  assert.equal(wardQueries(), 1);

  // v1 and v2 use a different active-time predicate, so they keep separate entries.
  await loadRegionEventList(db, "浜松市", NOW, {});
  assert.equal(wardQueries(), 2);
});

test("ward memo is scoped per db object and does not memoize empty results", async (t) => {
  const first = countingDb();
  const second = countingDb();
  const empty = countingDb();
  t.after(() => { first.sqlite.close(); second.sqlite.close(); empty.sqlite.close(); });
  seedWardEvent(first.sqlite);
  seedWardEvent(second.sqlite);
  seedWardEvent(empty.sqlite, { event: false });

  await loadRegionEventList(first.db, "浜松市", NOW, { extEventsV2: true });
  assert.equal(first.wardQueries(), 1);
  // A different db object gets its own entry instead of reusing the first one.
  await loadRegionEventList(second.db, "浜松市", NOW, { extEventsV2: true });
  assert.equal(second.wardQueries(), 1);
  assert.equal(first.wardQueries(), 1);

  const a = await loadRegionEventList(empty.db, "浜松市", NOW, { extEventsV2: true });
  const b = await loadRegionEventList(empty.db, "浜松市", NOW, { extEventsV2: true });
  assert.deepEqual(a.wards, []);
  assert.deepEqual(b.wards, []);
  assert.equal(empty.wardQueries(), 2);
});
