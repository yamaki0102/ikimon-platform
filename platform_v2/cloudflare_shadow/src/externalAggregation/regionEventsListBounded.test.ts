import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runCanonicalize } from "./canonicalize";
import { loadRegionEventList } from "./regionEventsPage";
import { migratedDb } from "./sqliteDb.testkit";

const NOW = new Date("2026-11-28T03:00:00Z");
const NOW_MS = NOW.getTime();

type FixtureOpts = {
  count: number;
  rareKids?: boolean;
  uniqueFirstSeen?: boolean;
  allSameTopic?: boolean;
  todayWindow?: boolean;
};

function seedCity(sqlite: DatabaseSync, opts: FixtureOpts) {
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o1','city','浜松市','x','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  sqlite.exec("BEGIN");
  for (let i = 0; i < opts.count; i++) {
    const id = `e${i}`;
    const kind = i % 3;
    const title = opts.allSameTopic || opts.rareKids || opts.todayWindow
      ? (opts.allSameTopic ? `野鳥観察会${i}` : kind === 0 ? `野鳥観察会${i}` : `地域まつり${i}`)
      : kind === 0 ? `野鳥観察会${i}` : kind === 1 ? `親子工作教室${i}` : `地域まつり${i}`;
    const cat = opts.rareKids || opts.todayWindow
      ? (kind === 0 ? "かんきょう" : "イベント")
      : kind === 0 ? "かんきょう" : kind === 1 ? "こそだて" : "イベント";
    const starts = opts.todayWindow
      ? "2026-11-28T20:00:00+09:00"
      : new Date(Date.UTC(2026, 11, 1, 0, 0) + i * 60000).toISOString();
    const kidsRaw = opts.rareKids || opts.todayWindow ? i === opts.count - 1 : i % 4 === 0;
    const feeFree = i % 5 === 0;
    const firstSeen = opts.uniqueFirstSeen
      ? `2026-11-20T${String(Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor((i % 3600) / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`
      : "2026-11-20T00:00:00.000Z";
    ev.run(id, "o1", "p1", title, cat, starts, "active", "22130");
    const raw = JSON.stringify({
      kind: "event", source_id: "S1", external_ref: id, url: `https://x/${id}`, title, starts_at: starts,
      ends_at: null, all_day: false, venue_name: "市民会館", category: cat,
      fee_basic: feeFree ? "0円" : null, fee_free: feeFree, kids: kidsRaw, indoor: true,
      apply_required: i % 2 === 0, capacity_text: i % 7 === 0 ? "20名" : null,
    });
    rec.run(`r-${id}`, "S1", id, `https://x/${id}`, "event", raw, "h", firstSeen, "2026-11-27T01:00:00Z");
    item.run(id, `r-${id}`);
  }
  sqlite.exec("COMMIT");
}

function wrapSqlite(sqlite: DatabaseSync) {
  const stmt = (query: string, values: unknown[] = []): any => ({
    bind: (...v: unknown[]) => stmt(query, v),
    first: async <T>() => ((sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null),
    all: async <T>() => ({ results: sqlite.prepare(query).all(...(values as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } }),
  });
  return { prepare: (q: string) => stmt(q), batch: async (list: any[]) => { for (const st of list) await st.run(); return []; } };
}

async function backfillAll(db: any) {
  for (let i = 0; i < 20; i++) {
    await runCanonicalize(db, NOW_MS, 10000);
    const row = (await db.prepare("SELECT 1 AS ok FROM ext_event_city_ready WHERE city_unit_id='22130'").first()) as { ok?: number } | null;
    if (row?.ok) return;
  }
  throw new Error("city was not marked ready");
}

function aliasMap(sql: string): Map<string, string> {
  const map = new Map<string, string>();
  const keywords = new Set(["where", "on", "group", "order", "limit", "left", "join", "using", "and", "inner", "cross", "from", "union", "having", "offset", "indexed", "by"]);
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

type ScanRecord = { sql: string; table: string; index: string; scanned: number; range: number; shape: string };

function createCountingDb(sqlite: DatabaseSync) {
  const records: ScanRecord[] = [];
  const resolveValue = (token: string, binds: unknown[], cursor: { next: number }): unknown => {
    const t = token.trim();
    if (/^\?\d+$/.test(t)) return binds[Number(t.slice(1)) - 1];
    if (t === "?") return binds[cursor.next++];
    if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
    if (/^NULL$/i.test(t)) return null;
    return t;
  };
  const measure = (sql: string, binds: unknown[]): number => {
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(binds as never[])) as Array<{ detail: string }>;
    const aliases = aliasMap(sql);
    const whereMatch = /\bWHERE\b([\s\S]*?)(?:\bORDER\s+BY\b|\bGROUP\s+BY\b|\bLIMIT\b|$)/i.exec(sql);
    const whereText = whereMatch ? whereMatch[1]!.trim() : "";
    const parts = whereText ? whereText.split(/\s+AND\s+/i) : [];
    const limitMatch = /\bLIMIT\s+(\d+)(?:\s+OFFSET\s+(\d+))?/i.exec(sql);
    const isCount = /^\s*SELECT\s+COUNT\(\*\)/i.test(sql);
    let scannedTotal = 0;
    for (const node of plan) {
      const detail = node.detail;
      const pm = /^(SCAN|SEARCH)\s+(\S+)(?:\s+USING\s+(?:COVERING\s+)?(?:INDEX\s+)?(\S+))?/i.exec(detail);
      if (!pm) continue;
      const kind = pm[1]!.toUpperCase();
      const token = pm[2]!;
      const table = aliases.get(token.toLowerCase()) ?? token;
      if (table !== "ext_events" && table !== "ext_event_counts") {
        const cost = kind === "SCAN" ? Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n) : 1;
        scannedTotal += cost;
        records.push({ sql: sql.replace(/\s+/g, " ").trim(), table, index: pm[3] ?? "", scanned: cost, range: 0, shape: "control" });
        continue;
      }
      if (kind !== "SEARCH" || !pm[3]) throw new Error(`read statement is not an index search: ${sql} :: ${detail}`);
      const index = pm[3];
      const cols = (sqlite.prepare(`PRAGMA index_info(${index})`).all() as Array<{ name: string }>).map((r) => r.name);
      const eq = new Map<string, unknown[]>();
      const range = new Map<string, { op: string; value: unknown }>();
      const cursor = { next: 0 };
      for (let part of parts) {
        part = part.trim();
        while (part.startsWith("(") && part.endsWith(")")) part = part.slice(1, -1).trim();
        const m2 = /^(?:([A-Za-z_][A-Za-z0-9_]*)\.)?([A-Za-z_][A-Za-z0-9_]*)\s*(=|>=|<=|>|<|IN)\s*(.+)$/i.exec(part);
        if (!m2) continue;
        const alias = m2[1];
        if (alias && aliases.get(alias.toLowerCase()) !== table) continue;
        const col = m2[2]!;
        const op = m2[3]!.toUpperCase();
        const rhs = m2[4]!.trim();
        if (op === "IN") {
          const inner = rhs.replace(/^\(/, "").replace(/\)$/, "");
          const vals = inner.split(",").map((v) => resolveValue(v, binds, cursor));
          eq.set(col, vals);
        } else if (op === "=") {
          eq.set(col, [resolveValue(rhs, binds, cursor)]);
        } else {
          const val = resolveValue(rhs, binds, cursor);
          range.set(col, { op, value: val });
        }
      }
      let idx = 0;
      const prefixCols: string[] = [];
      while (idx < cols.length && eq.has(cols[idx]!)) { prefixCols.push(cols[idx]!); idx++; }
      const rangeCol = cols[idx];
      if (!rangeCol || !range.has(rangeCol)) throw new Error(`statement does not have an index prefix followed by a range column: ${sql} :: index=${index} cols=${cols.join(",")}`);
      for (const key of eq.keys()) if (!prefixCols.includes(key)) throw new Error(`equality filter is not in the chosen index prefix: ${key} :: ${sql} :: index=${index}`);
      for (const key of range.keys()) if (key !== rangeCol) throw new Error(`extra range filter outside the index range column: ${key} :: ${sql} :: index=${index}`);
      if (!limitMatch) throw new Error(`read statement is missing LIMIT: ${sql}`);
      const countSqlParts: string[] = [];
      const countBinds: unknown[] = [];
      for (const col of prefixCols) {
        const vals = eq.get(col)!;
        if (vals.length === 1) { countSqlParts.push(`${col}=?`); countBinds.push(vals[0]); }
        else { countSqlParts.push(`${col} IN (${vals.map(() => "?").join(",")})`); countBinds.push(...vals); }
      }
      const r = range.get(rangeCol)!;
      countSqlParts.push(`${rangeCol} ${r.op} ?`);
      countBinds.push(r.value);
      const rangeCount = Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${countSqlParts.join(" AND ")}`).get(...(countBinds as never[])) as { n: number }).n);
      const limit = Number(limitMatch[1]);
      const offset = Number(limitMatch[2] ?? 0);
      const scanned = isCount ? rangeCount : Math.min(rangeCount, limit + offset);
      scannedTotal += scanned;
      records.push({
        sql: sql.replace(/\s+/g, " ").trim(),
        table,
        index,
        scanned,
        range: rangeCount,
        shape: `${prefixCols.join("=")}+${rangeCol}${r.op}+LIMIT`,
      });
    }
    return scannedTotal;
  };
  const statement = (query: string, values: unknown[] = []): any => ({
    bind: (...v: unknown[]) => statement(query, v),
    first: async <T>() => {
      if (/^\s*SELECT/i.test(query)) measure(query, values);
      return ((sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null);
    },
    all: async <T>() => {
      if (/^\s*SELECT/i.test(query)) measure(query, values);
      return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
    },
    run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } }),
  });
  const db = {
    prepare: (q: string) => statement(q),
    batch: async (list: any[]) => { for (const st of list) await st.run(); return []; },
  };
  return {
    db,
    reset: () => { records.length = 0; },
    total: () => records.reduce((sum, r) => sum + r.scanned, 0),
    records: () => records.slice(),
  };
}

async function withFixture(opts: FixtureOpts) {
  const { sqlite } = migratedDb();
  seedCity(sqlite, opts);
  const plain = wrapSqlite(sqlite);
  await backfillAll(plain);
  const counter = createCountingDb(sqlite);
  return { sqlite, db: counter.db, counter };
}

test("bounded list stays within 300 scanned rows: rare match at the end of the index range", async (t) => {
  const { sqlite, db, counter } = await withFixture({ count: 7000, rareKids: true });
  t.after(() => sqlite.close());
  counter.reset();
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "kids" });
  assert.equal(list.total, 1);
  assert.deepEqual(list.items.map((i) => i.event_id), ["e6999"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN rare-kids", counter.total(), JSON.stringify(counter.records()));
});

test("aggregate row count does not grow with distinct first_seen_at values", async (t) => {
  const { sqlite, db, counter } = await withFixture({ count: 7000, uniqueFirstSeen: true, allSameTopic: true });
  t.after(() => sqlite.close());
  const aggRows = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_counts").get() as { n: number }).n);
  assert.ok(aggRows < 100, `aggregate rows=${aggRows}`);
  counter.reset();
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 7000);
  assert.equal(list.items.length, 30);
  assert.equal(list.pages, 234);
  assert.deepEqual(list.topics && list.topics.map((x) => x.key), ["nature"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN unique-first list", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const counted = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, topic: "nature", count: { since: "2026-11-25T00:00:00.000Z" } });
  assert.equal(counted.total, 7000);
  assert.equal(counted.newCount, 0);
  assert.equal(counted.items.length, 0);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN unique-first count", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const allNew = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, count: { since: "2026-11-19T00:00:00.000Z" } });
  assert.equal(allNew.newCount, 7000);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()}`);
  counter.reset();
  const partial = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, count: { since: "2026-11-20T01:56:35.500Z" } });
  assert.equal(partial.newCount, 4);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN unique-first partial-count", counter.total(), JSON.stringify(counter.records()));
});

test("period window packed with non-matching rows still stays bounded through the indexed filter", async (t) => {
  const { sqlite, db, counter } = await withFixture({ count: 7000, todayWindow: true });
  t.after(() => sqlite.close());
  counter.reset();
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today" });
  assert.equal(list.total, 7000);
  counter.reset();
  const kids = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today,kids" });
  assert.equal(kids.total, 1);
  assert.deepEqual(kids.items.map((i) => i.event_id), ["e6999"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-kids", counter.total(), JSON.stringify(counter.records()));
});

test("0153 applies to a populated 0152 database and the image matches the legacy path before and after backfill", async (t) => {
  const dir = new URL("../../migrations/observations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const file of files.filter((f) => f < "0153")) sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  seedCity(sqlite, { count: 7000 });
  const legacyDb = wrapSqlite(sqlite);
  const before = await loadRegionEventList(legacyDb, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  const migration = readFileSync(new URL("0153_ext_events_derived_columns.sql", dir), "utf8");
  sqlite.exec(migration);
  const immediate = await loadRegionEventList(legacyDb, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.deepEqual(immediate, before);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_city_ready").get() as { n: number }).n), 0);
  await backfillAll(legacyDb);
  const ready = await loadRegionEventList(legacyDb, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.deepEqual(ready, before);
  const counter = createCountingDb(sqlite);
  counter.reset();
  const bounded = await loadRegionEventList(counter.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.deepEqual(bounded, before);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN migration-populated", counter.total(), JSON.stringify(counter.records()));
});

test("bounded list matches legacy for topics, purposes, counts and topic filters", async (t) => {
  const { sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedCity(sqlite, { count: 120 });
  const legacyDb = wrapSqlite(sqlite);
  const cases = [
    { extEventsV2: true, topicsV1: true },
    { extEventsV2: true, topicsV1: true, f: "free" },
    { extEventsV2: true, topicsV1: true, f: "kids" },
    { extEventsV2: true, topicsV1: true, f: "rain" },
    { extEventsV2: true, topicsV1: true, f: "noreserve" },
    { extEventsV2: true, topicsV1: true, f: "today" },
    { extEventsV2: true, topicsV1: true, topic: "nature" },
    { extEventsV2: true, topicsV1: true, f: "free", topic: "nature" },
    { extEventsV2: true, topicsV1: true, page: 2 },
    { extEventsV2: true, topicsV1: true, count: { since: "2026-11-25T00:00:00.000Z" } },
    { extEventsV2: true, topicsV1: true, count: { since: "2026-11-19T00:00:00.000Z" } },
    { extEventsV2: true, topicsV1: true, f: "today" },
    { extEventsV2: true, topicsV1: true, f: "weekend" },
  ];
  const legacyResults = [];
  for (const opts of cases) legacyResults.push(await loadRegionEventList(legacyDb, "浜松市", NOW, opts));
  await backfillAll(legacyDb);
  for (let i = 0; i < cases.length; i++) {
    const bounded = await loadRegionEventList(legacyDb, "浜松市", NOW, cases[i]);
    assert.deepEqual(bounded, legacyResults[i], JSON.stringify(cases[i]));
  }
});
