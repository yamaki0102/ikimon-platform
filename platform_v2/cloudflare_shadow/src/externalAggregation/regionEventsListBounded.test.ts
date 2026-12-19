import assert from "node:assert/strict";
import test from "node:test";
import { runCanonicalize } from "./canonicalize";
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

function aliasMap(sql: string): Map<string, string> {
  const map = new Map<string, string>();
  const keywords = new Set(["where", "on", "group", "order", "limit", "left", "join", "using", "and", "inner", "cross", "from", "union", "having", "offset"]);
  const re = /(?:from|join)\s+([A-Za-z_][A-Za-z0-9_]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    const table = m[1]!;
    const tail = sql.slice(m.index + m[0].length);
    const am = /^\s+(?:as\s+)?([A-Za-z_][A-Za-z0-9_]*)/i.exec(tail);
    const next = am?.[1]?.toLowerCase();
    const alias = next && !keywords.has(next) ? am![1]! : table;
    map.set(alias.toLowerCase(), table);
    map.set(table.toLowerCase(), table);
  }
  return map;
}

function scanCounter(sqlite: any) {
  const scanEvents: string[] = [];
  let rows = 0;
  const tableRows = (table: string): number => {
    if (table === "ext_event_search") return 0;
    const r = sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    return Number(r.n);
  };
  const indexUnique = (table: string, index: string): { unique: boolean; cols: number } => {
    if (table === "ext_event_search") return { unique: false, cols: 1 };
    const list = sqlite.prepare(`PRAGMA index_list(${table})`).all() as Array<{ name: string; unique: number; origin: string }>;
    const hit = list.find((i) => i.name === index);
    if (!hit) return { unique: false, cols: 1 };
    const info = sqlite.prepare(`PRAGMA index_info(${index})`).all() as Array<unknown>;
    return { unique: hit.unique === 1 || hit.origin === "pk", cols: info.length };
  };
  const addQuery = (sql: string, values: unknown[]): boolean => {
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as Array<{ detail: string }>;
    const aliases = aliasMap(sql);
    const limitMatch = /\bLIMIT\s+(\d+)(?:\s+OFFSET\s+(\d+))?/i.exec(sql);
    const limitCap = limitMatch && !/\bGROUP\s+BY\b/i.test(sql) ? Number(limitMatch[1]) + Number(limitMatch[2] ?? 0) : null;
    let usesFts = false;
    for (const p of plan) {
      const detail = p.detail;
      if (!/^(SCAN|SEARCH)\s+/i.test(detail)) continue;
      if (/VIRTUAL TABLE/i.test(detail)) {
        if (/ext_event_search/i.test(detail) || /ext_event_search/i.test(sql)) usesFts = true;
        continue;
      }
      const m = /^(SCAN|SEARCH)\s+(\S+)(?:.*?USING\s+(?:COVERING\s+)?(?:INDEX\s+)?(\S+))?/i.exec(detail);
      if (!m) continue;
      const kind = m[1]!.toUpperCase();
      const token = m[2]!;
      const table = aliases.get(token.toLowerCase()) ?? token;
      if (table === "ext_event_search") { usesFts = true; continue; }
      if (kind === "SEARCH" && /INTEGER PRIMARY KEY/i.test(detail)) {
        rows += 1;
        scanEvents.push(`${detail} => 1`);
        continue;
      }
      if (kind === "SEARCH") {
        const idx = m[3];
        const pred = /\(([^)]*)\)/.exec(detail)?.[1] ?? "";
        const eqCount = (pred.match(/[A-Za-z_][A-Za-z0-9_]*\s*=\s*\?/g) ?? []).length;
        if (idx && !idx.startsWith("sqlite_autoindex") || idx) {
          const u = indexUnique(table, idx ?? "");
          if (u.unique && eqCount >= u.cols) { rows += 1; scanEvents.push(`${detail} => 1`); continue; }
        }
      }
      let cost = tableRows(table);
      if (limitCap !== null && table === "ext_events") cost = Math.min(cost, limitCap);
      rows += cost;
      scanEvents.push(`${detail} => ${cost}`);
    }
    return usesFts;
  };
  let lastFts = false;
  const statement = (query: string, values: unknown[]) => ({
    all: async <T>() => {
      const fts = addQuery(query, values);
      const result = (sqlite.prepare(query).all(...values) as T[]);
      if (fts) rows += result.length;
      return { results: result };
    },
    first: async <T>() => {
      const fts = addQuery(query, values);
      const result = (sqlite.prepare(query).get(...values) as T | undefined) ?? null;
      if (fts && result) rows += 1;
      return result;
    },
    run: async () => {
      const result = sqlite.prepare(query).run(...values);
      return { meta: { changes: Number(result.changes) } };
    },
  });
  const prepare = (query: string) => {
    const base = statement(query, []);
    return {
      ...base,
      bind: (...values: unknown[]) => statement(query, values),
    };
  };
  return {
    db: { prepare, batch: async () => [] },
    reset: () => { rows = 0; scanEvents.length = 0; lastFts = false; },
    rows: () => rows,
    events: () => scanEvents.slice(),
    setLastFts: (v: boolean) => { lastFts = v; },
  };
}

function countingDb() {
  const { db, sqlite } = migratedDb();
  const counter = scanCounter(sqlite);
  return { db: counter.db, sqlite, rows: counter.rows, reset: counter.reset, events: counter.events };
}

test("v2 list scans at most 300 rows for 7,000 active events", async (t) => {
  const { db, sqlite, rows, reset, events } = countingDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite, 7000);
  reset();
  const list = await loadRegionEventList(db, "浜松市" as any, NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 7000);
  assert.equal(list.items.length, 30);
  assert.equal(list.pages, 234);
  assert.equal(list.topics!.reduce((n, x) => n + x.count, 0), 7000);
  assert.deepEqual(list.topics!.map((x) => x.key).sort(), ["festival", "kids", "nature"]);
  assert.ok(rows() <= 300, `scanned=${rows()} :: ${events().join(" | ")}`);
});

test("v2 filtered, counted and paged reads stay bounded", async (t) => {
  const { db, sqlite, rows, reset, events } = countingDb();
  t.after(() => sqlite.close());
  seedEvents(sqlite, 7000);
  reset();
  const counted = await loadRegionEventList(db, "浜松市" as any, NOW, { extEventsV2: true, topicsV1: true, topic: "nature", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.equal(counted.items.length, 0);
  assert.equal(counted.total, 2334);
  assert.equal(counted.newCount, 0);
  assert.ok(rows() <= 300, `count scanned=${rows()} :: ${events().join(" | ")}`);
  reset();
  const paged = await loadRegionEventList(db, "浜松市" as any, NOW, { extEventsV2: true, topicsV1: true, f: "free", page: 2 });
  assert.equal(paged.page, 2);
  assert.equal(paged.items.length, 30);
  assert.ok(rows() <= 300, `page scanned=${rows()} :: ${events().join(" | ")}`);
  reset();
  const searched = await loadRegionEventList(db, "浜松市" as any, NOW, { extEventsV2: true, topicsV1: true, f: "free", q: "野鳥観察会6900" });
  assert.equal(searched.total, 1);
  assert.deepEqual(searched.items.map((i) => i.event_id), ["e6900"]);
  assert.ok(rows() <= 300, `search scanned=${rows()} :: ${events().join(" | ")}`);
});

test("broken raw_json and unclassified rows stay in the bounded city listing", async (t) => {
  const { db, sqlite, rows, reset } = countingDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o1','city','浜松市','x','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at,topic,topic_ready,derived_pending) VALUES (?,?,?,?,?,?,?,?,'x',?,?,?)");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  ev.run("e-broken", "o1", "p1", "自然観察会", "かんきょう", "2026-12-05T10:00:00+09:00", "active", "22130", "other", 0, 1);
  rec.run("r-broken", "S1", "broken", "https://x/broken", "event", "{broken", "h", "2026-11-20", "2026-11-27T01:00:00Z");
  item.run("e-broken", "r-broken");
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at,topic_ready,derived_pending) VALUES (?,?,?,?,?,?,?,?,'x',1,0)")
    .run("e-unclassified", "o1", "p1", "地域の催し", null, "2026-12-06T10:00:00+09:00", "active", "22130");
  assert.equal((sqlite.prepare("SELECT topic FROM ext_events WHERE event_id='e-unclassified'").get() as any).topic, "other");
  assert.equal((sqlite.prepare("SELECT \"notnull\" AS nn FROM pragma_table_info('ext_events') WHERE name='topic'").get() as any).nn, 1);
  rec.run("r-unclassified", "S1", "unclassified", "https://x/unclassified", "event", "{}", "h", "2026-11-20", "2026-11-27T01:00:00Z");
  item.run("e-unclassified", "r-unclassified");
  ev.run("e-normal", "o1", "p1", "親子工作教室", "こそだて", "2026-12-07T10:00:00+09:00", "active", "22130", "kids", 1, 0);
  rec.run("r-normal", "S1", "normal", "https://x/normal", "event", "{}", "h", "2026-11-20", "2026-11-27T01:00:00Z");
  item.run("e-normal", "r-normal");
  await runCanonicalize(db as any, NOW.getTime());
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_events WHERE topic IS NULL").get() as any).n, 0);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_events").get() as any).n, 3);
  reset();
  const list = await loadRegionEventList(db as any, "浜松市" as any, NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 3);
  assert.equal(list.items.length, 3);
  assert.deepEqual(list.items.map((i) => i.event_id).sort(), ["e-broken", "e-normal", "e-unclassified"]);
  assert.equal(list.topics!.reduce((n, x) => n + x.count, 0), 3);
  assert.ok(list.topics!.some((x) => x.key === "other" && x.count === 1));
  assert.ok(rows() <= 120, `scanned=${rows()}`);
});
