import assert from "node:assert/strict";
import test from "node:test";
import { loadRegionEventList } from "./regionEventsPage";
import { migratedDb } from "./sqliteDb.testkit";

const NOW = new Date("2026-11-28T03:00:00Z");

function seedEvents(sqlite: any, count: number) {
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o1','city','浜松市','x','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at,fee_free,kids,indoor,apply_required,topic) VALUES (?,?,?,?,?,?,?,?,'x',?,?,?,?,?)");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  sqlite.exec("BEGIN");
  for (let i = 0; i < count; i++) {
    const id = `e${i}`;
    const day = String(1 + (i % 28)).padStart(2, "0");
    const title = i % 3 === 0 ? `野鳥観察会${i}` : i % 3 === 1 ? `親子工作教室${i}` : `地域の催し${i}`;
    const cat = i % 4 === 0 ? "かんきょう" : i % 4 === 1 ? "こそだて" : "イベント";
    const topic = i % 3 === 0 ? "nature" : i % 3 === 1 ? "kids" : "festival";
    ev.run(id, "o1", "p1", title, cat, `2026-12-${day}T10:00:00+09:00`, "active", "22130", i % 5 === 0 ? 1 : 0, i % 4 === 0 ? 1 : 0, 1, i % 2 === 0 ? 1 : 0, topic);
    rec.run(`r-${id}`, "S1", id, `https://x/${id}`, "event", JSON.stringify({ fee_free: i % 5 === 0, kids: i % 4 === 0, indoor: true, apply_required: i % 2 === 0 }), "h", "2026-11-20", "2026-11-27T01:00:00Z");
    item.run(id, `r-${id}`);
  }
  sqlite.exec("COMMIT");
}

function countingDb() {
  const { db, sqlite } = migratedDb();
  let rows = 0;
  const prepare = db.prepare.bind(db);
  (db as unknown as { prepare: (query: string) => unknown }).prepare = (query: string) => {
    const stmt = prepare(query);
    return {
      bind: (...values: unknown[]) => {
        const bound = stmt.bind(...values);
        return {
          all: async <T>() => {
            const result = await bound.all<T>();
            rows += (result.results ?? []).length;
            return result;
          },
          first: async <T>() => {
            const result = await bound.first<T>();
            if (result !== null && result !== undefined) rows += 1;
            return result;
          },
          run: () => bound.run(),
        };
      },
    };
  };
  return { db, sqlite, rows: () => rows, reset: () => { rows = 0; } };
}

test("v2 list reads at most 300 rows for 7,000 active events", async (t) => {
  const { db, sqlite, rows, reset } = countingDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite, 7000);
  reset();
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 7000);
  assert.equal(list.items.length, 30);
  assert.equal(list.pages, 234);
  assert.equal(list.topics!.reduce((n, x) => n + x.count, 0), 7000);
  assert.deepEqual(list.topics!.map((x) => x.key).sort(), ["festival", "kids", "nature"]);
  assert.ok(rows() <= 300, `rows=${rows()}`);
});

test("v2 filtered, counted and paged reads stay bounded", async (t) => {
  const { db, sqlite, rows, reset } = countingDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite, 7000);
  reset();
  const counted = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, topic: "nature", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.equal(counted.items.length, 0);
  assert.equal(counted.total > 0, true);
  assert.equal(typeof counted.newCount, "number");
  assert.ok(rows() <= 300, `count rows=${rows()}`);
  reset();
  const paged = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "free", q: "野鳥", page: 2 });
  assert.equal(paged.page <= paged.pages, true);
  assert.ok(rows() <= 300, `page rows=${rows()}`);
});
