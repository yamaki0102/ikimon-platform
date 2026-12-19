import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runCanonicalize } from "./canonicalize";
import { EVENT_PURPOSE_FILTERS } from "./eventFacts";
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
  distinctCategories?: boolean;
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
    const cat = opts.distinctCategories
      ? `cat-${i}`
      : opts.rareKids || opts.todayWindow
        ? (kind === 0 ? "かんきょう" : opts.todayWindow && kind === 1 ? "講座・教室" : "イベント")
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

async function backfillAll(db: any, nowMs = NOW_MS) {
  for (let i = 0; i < 20; i++) {
    await runCanonicalize(db, nowMs, 10000);
    const row = (await db.prepare("SELECT 1 AS ok FROM ext_event_city_ready WHERE city_unit_id='22130'").first()) as { ok?: number } | null;
    if (row?.ok) return;
  }
  throw new Error("city was not marked ready");
}

type ScanRecord = { sql: string; table: string; index: string; scanned: number; range: number; shape: string; limit: number | null; order: string; orderGuaranteed: boolean };

const SQL_KEYWORDS = new Set(["where", "on", "group", "order", "limit", "left", "join", "using", "and", "inner", "cross", "from", "union", "having", "offset", "indexed", "by", "as", "set", "values"]);

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function substituteBinds(sql: string, binds: unknown[]): string {
  let cursor = 0;
  return sql.replace(/\?(\d+)?/g, (_m, num?: string) => {
    if (num !== undefined) return sqlLiteral(binds[Number(num) - 1]);
    const value = binds[cursor++];
    return sqlLiteral(value);
  });
}

function stripOuterParens(text: string): string {
  let out = text.trim();
  for (;;) {
    if (!(out.startsWith("(") && out.endsWith(")"))) return out;
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < out.length; i++) {
      const ch = out[i]!;
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (depth === 0 && i < out.length - 1) { wraps = false; break; }
      if (depth < 0) { wraps = false; break; }
    }
    if (!wraps) return out;
    out = out.slice(1, -1).trim();
  }
}

function splitTopLevelAnd(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "'") {
      if (inQuote && text[i + 1] === "'") { i++; continue; }
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /\s/.test(ch)) {
      const rest = text.slice(i);
      const m = /^\s+AND\s+/i.exec(rest);
      if (m) {
        parts.push(text.slice(start, i).trim());
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

type WhereConstraint = { col: string; op: string; text: string };

function parseWhereConstraints(whereText: string): WhereConstraint[] {
  const out: WhereConstraint[] = [];
  if (!whereText.trim()) return out;
  for (const rawPart of splitTopLevelAnd(whereText)) {
    const part = rawPart.trim();
    const inner = stripOuterParens(part);
    const m = /^(?:([A-Za-z_][A-Za-z0-9_]*)\.)?([A-Za-z_][A-Za-z0-9_]*)\s*(=|>=|<=|>|<|IN)\s*(.+)$/i.exec(inner);
    if (!m) continue;
    const op = m[3]!.toUpperCase();
    out.push({ col: m[2]!.toLowerCase(), op, text: inner });
  }
  return out;
}

function parseFrom(sql: string): { table: string; alias: string } {
  const m = /\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/i.exec(sql);
  if (!m) throw new Error(`uncountable statement without FROM: ${sql}`);
  const table = m[1]!;
  const next = m[2]?.toLowerCase();
  const alias = next && !SQL_KEYWORDS.has(next) ? m[2]! : table;
  return { table, alias };
}

function extractWhere(sql: string): string {
  const m = /\bWHERE\b([\s\S]*?)(?:\bORDER\s+BY\b|\bGROUP\s+BY\b|\bLIMIT\b|\bOFFSET\b|$)/i.exec(sql);
  return m ? m[1]!.trim() : "";
}

function extractOrderBy(sql: string): string {
  const m = /\bORDER\s+BY\b([\s\S]*?)(?:\bLIMIT\b|\bOFFSET\b|$)/i.exec(sql);
  return m ? m[1]!.trim() : "";
}

type OrderTerm = { col: string; dir: "ASC" | "DESC" };

function parseOrderTerms(orderText: string): OrderTerm[] | null {
  if (!orderText) return [];
  const out: OrderTerm[] = [];
  for (const raw of orderText.split(",")) {
    const term = raw.trim();
    if (!term) continue;
    const m = /^(?:([A-Za-z_][A-Za-z0-9_]*)\.)?([A-Za-z_][A-Za-z0-9_]*|rowid)(?:\s+(ASC|DESC))?$/i.exec(term);
    if (!m) return null;
    out.push({ col: m[2]!.toLowerCase(), dir: (m[3]?.toUpperCase() as "ASC" | "DESC") ?? "ASC" });
  }
  return out;
}

function createCountingDb(sqlite: DatabaseSync) {
  const records: ScanRecord[] = [];
  const measure = (sql: string, binds: unknown[]): number => {
    const rawPlan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(binds as never[])) as Array<{ detail: string }>;
    const plan = rawPlan.map((r) => r.detail ?? "");
    let fullScan = false;
    for (const detail of plan) {
      if (/TEMP B-TREE/i.test(detail)) fullScan = true;
      if (/SUBQUERY|CO-ROUTINE|MATERIALIZE|COMPOUND|UNION/i.test(detail)) {
        throw new Error(`read statement requires non-indexed work: ${sql} :: ${detail}`);
      }
    }
    const planNodes = plan.map((detail) => {
      const m = /^(SCAN|SEARCH)\s+(\S+)(?:\s+USING\s+(?:(?:COVERING|AUTOMATIC)\s+)?(?:INDEX\s+)?(\S+))?/i.exec(detail);
      return m ? { kind: m[1]!.toUpperCase(), token: m[2]!, index: m[3] ?? "" } : { kind: "", token: "", index: "", detail };
    }).filter((n) => n.kind !== "" || !/^(?:USE TEMP|SCAN CONSTANT|SEARCH CONSTANT)/i.test(n.detail ?? ""));
    const tableNodes = planNodes.filter((n) => n.kind === "SCAN" || n.kind === "SEARCH");
    if (tableNodes.length !== 1) {
      throw new Error(`uncountable statement (expected one indexed table node): ${sql} :: ${plan.join(" | ")}`);
    }
    const node = tableNodes[0]!;
    const { table, alias } = parseFrom(sql);
    const indexName = node.index;
    let cols: string[];
    if (!indexName) {
      cols = ["rowid"];
    } else {
      cols = (sqlite.prepare(`PRAGMA index_info('${indexName.replace(/'/g, "''")}')`).all() as Array<{ name: string | null }>)
        .map((r) => r.name ?? "");
      if (cols.some((c) => !c)) throw new Error(`uncountable expression index: ${sql} :: ${indexName}`);
      if (cols.length === 0) cols = ["rowid"];
    }
    const whereText = substituteBinds(extractWhere(sql), binds).trim();
    const constraints = parseWhereConstraints(whereText);
    const rangeParts: string[] = [];
    let rangeCountBound = 0;
    let equalityCount = 0;
    for (const col of cols) {
      const found = constraints.find((c) => c.col === col.toLowerCase());
      if (!found) break;
      if (found.op === "=" || found.op === "IN") {
        rangeParts.push(found.text);
        rangeCountBound++;
        equalityCount++;
        continue;
      }
      rangeParts.push(found.text);
      rangeCountBound++;
      break;
    }
    const indexOrderCols = [...cols, ...(cols.map((c) => c.toLowerCase()).includes("rowid") ? [] : ["rowid"])];
    const orderTerms = parseOrderTerms(extractOrderBy(sql));
    const remainingIndexOrder = indexOrderCols.slice(equalityCount).map((c) => c.toLowerCase());
    let orderGuaranteed = true;
    let scanForward = true;
    if (orderTerms === null) {
      orderGuaranteed = false;
    } else if (orderTerms.length > 0) {
      const dirs = new Set(orderTerms.map((t) => t.dir));
      const matchesIndex = orderTerms.length <= remainingIndexOrder.length
        && orderTerms.every((t, i) => t.col === remainingIndexOrder[i]);
      if (matchesIndex && dirs.size === 1) {
        scanForward = orderTerms[0]!.dir === "ASC";
      } else {
        orderGuaranteed = false;
        scanForward = dirs.size === 1 && orderTerms[0]!.dir === "DESC";
      }
    }
    const rangeWhere = rangeParts.length ? `WHERE ${rangeParts.join(" AND ")}` : "";
    const whereExpr = whereText || "1";
    const direction = scanForward ? "ASC" : "DESC";
    const probeSql = `SELECT CASE WHEN (${whereExpr}) THEN 1 ELSE 0 END AS matched FROM ${table} AS ${alias} ${rangeWhere} ORDER BY ${indexOrderCols.map((c) => `${c} ${direction}`).join(",")}`;
    const limitMatch = /\bLIMIT\s+(\d+)(?:\s+OFFSET\s+(\d+))?/i.exec(sql);
    const isAggregate = /^\s*SELECT\s+(?:DISTINCT\s+)?(?:COUNT|MIN|MAX|SUM|AVG|TOTAL)\s*\(/i.test(sql);
    const limit = limitMatch ? Number(limitMatch[1]) : null;
    const offset = limitMatch ? Number(limitMatch[2] ?? 0) : 0;
    const canStopAtLimit = limit !== null && !isAggregate && !fullScan && orderGuaranteed;
    const needMatches = canStopAtLimit ? limit + offset : Infinity;
    let scanned = 0;
    let matched = 0;
    const probeStmt: any = sqlite.prepare(probeSql);
    const iter = probeStmt.iterate();
    for (const row of iter as Iterable<{ matched: number }>) {
      scanned++;
      if (Number(row.matched)) {
        matched++;
        if (matched >= needMatches) break;
      }
    }
    const rangeTotal = scanned;
    records.push({
      sql: sql.replace(/\s+/g, " ").trim(),
      table,
      index: indexName || "rowid",
      scanned,
      range: rangeTotal,
      shape: `${cols.slice(0, rangeCountBound).join("=")}+${limit !== null ? `LIMIT ${limit}${offset ? ` OFFSET ${offset}` : ""}` : "ALL"}`,
      limit,
      order: direction,
      orderGuaranteed,
    });
    return scanned;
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
  assert.equal(list.truncated, true);
  assert.equal(list.listableTotal, 300);
  assert.deepEqual(list.topics && list.topics.map((x) => x.key), ["nature"]);
  assert.equal(list.topics && list.topics.reduce((n, x) => n + x.count, 0), 7000);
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
  assert.equal(list.items.length, 30);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-today", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const kids = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today,kids" });
  assert.equal(kids.total, 1);
  assert.deepEqual(kids.items.map((i) => i.event_id), ["e6999"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-kids", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const weekendKids = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "weekend,kids" });
  assert.equal(weekendKids.total, 1);
  assert.deepEqual(weekendKids.items.map((i) => i.event_id), ["e6999"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-weekend-kids", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const combo = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today,weekend" });
  assert.equal(combo.total, 7000);
  assert.equal(combo.items.length, 30);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-today-weekend", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const comboKids = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today,weekend,kids" });
  assert.equal(comboKids.total, 1);
  assert.deepEqual(comboKids.items.map((i) => i.event_id), ["e6999"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-today-weekend-kids", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const deep = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, page: 12 });
  assert.equal(deep.total, 7000);
  assert.equal(deep.truncated, true);
  assert.equal(deep.listableTotal, 300);
  assert.equal(deep.page, 12);
  assert.equal(deep.items.length, 0);
  assert.ok(counter.total() <= 300, `page12 scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-page12-normal", counter.total(), JSON.stringify(counter.records()));
  counter.reset();
  const deepToday = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today", page: 12 });
  assert.equal(deepToday.total, 7000);
  assert.equal(deepToday.truncated, true);
  assert.equal(deepToday.items.length, 0);
  assert.ok(counter.total() <= 300, `page12 today scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN today-window-page12-today", counter.total(), JSON.stringify(counter.records()));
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

test("date purpose ordering and totals match legacy for spanning events", async (t) => {
  const { sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  const specs = [
    { id: "oA", title: "野鳥観察会A", cat: "かんきょう", starts: "2026-11-28T08:00:00+09:00", ends: "2026-11-29T18:00:00+09:00", kids: false },
    { id: "oB", title: "地域まつりB", cat: "イベント", starts: "2026-11-28T09:00:00+09:00", ends: "2026-11-28T18:00:00+09:00", kids: true },
  ];
  sqlite.exec("BEGIN");
  for (const sp of specs) {
    ev.run(sp.id, "p1", sp.title, sp.cat, sp.starts, sp.ends, "active", "22130");
    const raw = JSON.stringify({
      kind: "event", source_id: "S1", external_ref: sp.id, url: `https://x/${sp.id}`, title: sp.title,
      starts_at: sp.starts, ends_at: sp.ends, all_day: false, venue_name: "市民会館", category: sp.cat,
      fee_basic: null, fee_free: false, kids: sp.kids, indoor: true, apply_required: true, capacity_text: null,
    });
    rec.run(`r-${sp.id}`, "S1", sp.id, `https://x/${sp.id}`, "event", raw, "h", "2026-11-20T00:00:00.000Z", "2026-11-27T01:00:00Z");
    item.run(sp.id, `r-${sp.id}`);
  }
  sqlite.exec("COMMIT");
  const legacyDb = wrapSqlite(sqlite);
  const cases = [
    { extEventsV2: true, topicsV1: true, f: "today" },
    { extEventsV2: true, topicsV1: true, f: "today,kids" },
    { extEventsV2: true, topicsV1: true, f: "weekend" },
    { extEventsV2: true, topicsV1: true, f: "weekend,kids" },
    { extEventsV2: true, topicsV1: true, f: "today", topic: "nature" },
    { extEventsV2: true, f: "today", cat: "かんきょう" },
  ];
  const before = [];
  for (const opts of cases) before.push(await loadRegionEventList(legacyDb, "浜松市", NOW, opts));
  assert.deepEqual(before[0]!.items.map((i) => i.event_id), ["oA", "oB"]);
  await backfillAll(legacyDb);
  for (let i = 0; i < cases.length; i++) {
    const bounded = await loadRegionEventList(legacyDb, "浜松市", NOW, cases[i]);
    assert.deepEqual(bounded, before[i], JSON.stringify(cases[i]));
  }
  const counter = createCountingDb(sqlite);
  counter.reset();
  const bounded = await loadRegionEventList(counter.db, "浜松市", NOW, cases[0]);
  assert.deepEqual(bounded.items.map((i) => i.event_id), ["oA", "oB"]);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN spanning-today", counter.total(), JSON.stringify(counter.records()));
});

test("same-day endings and weekend boundary rows match legacy after day-based expiry", async (t) => {
  const specs = [
    { id: "oA", title: "野鳥観察会A", cat: "かんきょう", starts: "2026-11-28T08:00:00+09:00", ends: "2026-11-29T18:00:00+09:00", fee_basic: null, fee_free: false, kids: false },
    { id: "oB", title: "地域まつりB", cat: "イベント", starts: "2026-11-28T09:00:00+09:00", ends: "2026-11-28T18:00:00+09:00", fee_basic: "0円", fee_free: true, kids: true },
    { id: "oC", title: "親子工作教室C", cat: "こそだて", starts: "2026-11-29T09:00:00+09:00", ends: "2026-11-29T11:00:00+09:00", fee_basic: "500円", fee_free: false, kids: true },
    { id: "oD", title: "地域まつりD", cat: "イベント", starts: "2026-11-27T09:00:00+09:00", ends: "2026-11-28T11:00:00+09:00", fee_basic: null, fee_free: false, kids: false },
    { id: "oE", title: "野鳥観察会E", cat: "かんきょう", starts: "2026-11-28T07:00:00+09:00", ends: "2026-11-30T10:00:00+09:00", fee_basic: "300円", fee_free: false, kids: false },
    { id: "e33", title: "野鳥観察会33", cat: "かんきょう", starts: "2026-11-28T00:00:00Z", ends: null, fee_basic: null, fee_free: false, kids: false },
    { id: "e34", title: "親子工作教室34", cat: "こそだて", starts: "2026-11-28T01:00:00Z", ends: null, fee_basic: null, fee_free: false, kids: false },
    { id: "w1", title: "地域まつりW", cat: "イベント", starts: "2026-11-28T06:00:00+09:00", ends: "2026-11-28T11:00:00+09:00", fee_basic: null, fee_free: false, kids: false },
  ];
  const seed = (sqlite: DatabaseSync) => {
    sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
    sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
    sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
    sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
    const ev = sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')");
    const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
    const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
    sqlite.exec("BEGIN");
    for (const sp of specs) {
      ev.run(sp.id, "p1", sp.title, sp.cat, sp.starts, sp.ends, "active", "22130");
      const raw = JSON.stringify({
        kind: "event", source_id: "S1", external_ref: sp.id, url: `https://x/${sp.id}`, title: sp.title,
        starts_at: sp.starts, ends_at: sp.ends, all_day: false, venue_name: "市民会館", category: sp.cat,
        fee_basic: sp.fee_basic, fee_free: sp.fee_free, kids: sp.kids, indoor: true, apply_required: true, capacity_text: null,
      });
      rec.run(`r-${sp.id}`, "S1", sp.id, `https://x/${sp.id}`, "event", raw, "h", "2026-11-20T00:00:00.000Z", "2026-11-27T01:00:00Z");
      item.run(sp.id, `r-${sp.id}`);
    }
    sqlite.exec("COMMIT");
  };
  const cases = [
    { extEventsV2: true, topicsV1: true },
    { extEventsV2: true, topicsV1: true, f: "today" },
    { extEventsV2: true, topicsV1: true, f: "weekend" },
    { extEventsV2: true, topicsV1: true, f: "free" },
    { extEventsV2: true, topicsV1: true, f: "today,kids" },
    { extEventsV2: true, topicsV1: true, f: "weekend,free" },
    { extEventsV2: true, topicsV1: true, f: "today,weekend" },
    { extEventsV2: true, topicsV1: true, f: "today,weekend,free" },
  ];
  for (const [label, now] of [["sat", NOW], ["sun", new Date("2026-11-29T03:00:00Z")]] as const) {
    const { sqlite } = migratedDb();
    t.after(() => sqlite.close());
    seed(sqlite);
    const legacyDb = wrapSqlite(sqlite);
    const before = [];
    for (const opts of cases) before.push(await loadRegionEventList(legacyDb, "浜松市", now, opts));
    await backfillAll(legacyDb, now.getTime());
    for (let i = 0; i < cases.length; i++) {
      const bounded = await loadRegionEventList(legacyDb, "浜松市", now, cases[i]);
      assert.deepEqual(bounded, before[i], `${label} ${JSON.stringify(cases[i])}`);
    }
    const statuses = sqlite.prepare("SELECT event_id,status FROM ext_events WHERE event_id IN ('e33','e34','w1','oC','oD') ORDER BY event_id").all() as { event_id: string; status: string }[];
    const byId = new Map(statuses.map((r) => [r.event_id, r.status]));
    if (label === "sat") {
      for (const id of ["e33", "e34", "w1", "oC"]) assert.equal(byId.get(id), "active", id);
      assert.equal(byId.get("oD"), "active");
    } else {
      assert.equal(byId.get("oD"), "expired");
      assert.equal(byId.get("oC"), "active");
    }
  }
});

test("today,weekend weekday union matches legacy counts topics feeUnknown and newCount", async (t) => {
  const nowMon = new Date("2026-11-30T03:00:00Z");
  const specs = [
    { id: "a", title: "地域まつりA", cat: "イベント", starts: "2026-12-05T09:00:00+09:00", ends: "2026-12-06T17:00:00+09:00", fee_basic: null, fee_free: false, kids: false, firstSeen: "2026-11-30T01:00:00.000Z" },
    { id: "b", title: "野鳥観察会B", cat: "かんきょう", starts: "2026-12-06T10:00:00+09:00", ends: "2026-12-06T12:00:00+09:00", fee_basic: "0円", fee_free: true, kids: false, firstSeen: "2026-11-29T01:00:00.000Z" },
    { id: "c", title: "親子工作教室C", cat: "こそだて", starts: "2026-12-02T09:00:00+09:00", ends: "2026-12-05T17:00:00+09:00", fee_basic: "500円", fee_free: false, kids: true, firstSeen: "2026-11-29T02:00:00.000Z" },
    { id: "d", title: "野鳥観察会D", cat: "かんきょう", starts: "2026-11-30T09:00:00+09:00", ends: "2026-12-06T10:00:00+09:00", fee_basic: null, fee_free: false, kids: false, firstSeen: "2026-11-30T02:00:00.000Z" },
    { id: "e", title: "地域まつりE", cat: "イベント", starts: "2026-11-27T09:00:00+09:00", ends: "2026-11-28T18:00:00+09:00", fee_basic: null, fee_free: false, kids: false, firstSeen: "2026-11-20T01:00:00.000Z" },
    { id: "f", title: "地域まつりF", cat: "イベント", starts: "2026-12-01T09:00:00+09:00", ends: "2026-12-01T18:00:00+09:00", fee_basic: null, fee_free: false, kids: false, firstSeen: "2026-11-20T01:00:00.000Z" },
    { id: "g", title: "親子工作教室G", cat: "こそだて", starts: "2026-11-30T13:00:00+09:00", ends: "2026-11-30T15:00:00+09:00", fee_basic: "300円", fee_free: false, kids: true, firstSeen: "2026-11-30T03:00:00.000Z" },
  ];
  const { sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  sqlite.exec("BEGIN");
  for (const sp of specs) {
    ev.run(sp.id, "p1", sp.title, sp.cat, sp.starts, sp.ends, "active", "22130");
    const raw = JSON.stringify({
      kind: "event", source_id: "S1", external_ref: sp.id, url: `https://x/${sp.id}`, title: sp.title,
      starts_at: sp.starts, ends_at: sp.ends, all_day: false, venue_name: "市民会館", category: sp.cat,
      fee_basic: sp.fee_basic, fee_free: sp.fee_free, kids: sp.kids, indoor: true, apply_required: true, capacity_text: null,
    });
    rec.run(`r-${sp.id}`, "S1", sp.id, `https://x/${sp.id}`, "event", raw, "h", sp.firstSeen, "2026-11-29T01:00:00Z");
    item.run(sp.id, `r-${sp.id}`);
  }
  sqlite.exec("COMMIT");
  const legacyDb = wrapSqlite(sqlite);
  const cases = [
    { extEventsV2: true, topicsV1: true, f: "today,weekend" },
    { extEventsV2: true, topicsV1: true, f: "today,weekend,free" },
    { extEventsV2: true, topicsV1: true, f: "today,weekend,kids" },
    { extEventsV2: true, topicsV1: true, f: "today,weekend", count: { since: "2026-11-29T00:00:00.000Z" } },
    { extEventsV2: true, topicsV1: true, f: "today,weekend", topic: "nature" },
  ];
  const before = [];
  for (const opts of cases) before.push(await loadRegionEventList(legacyDb, "浜松市", nowMon, opts));
  await backfillAll(legacyDb, nowMon.getTime());
  for (let i = 0; i < cases.length; i++) {
    const bounded = await loadRegionEventList(legacyDb, "浜松市", nowMon, cases[i]);
    assert.deepEqual(bounded, before[i], JSON.stringify(cases[i]));
  }
  assert.equal(before[0]!.total, 5);
});

test("bounded path propagates errors from uncountable statements instead of returning an empty list", async (t) => {
  const { sqlite, counter } = await withFixture({ count: 200, todayWindow: true });
  t.after(() => sqlite.close());
  const injected = {
    prepare(query: string) {
      if (/FROM ext_event_days INDEXED BY/.test(query)) {
        const stmt = (): any => ({
          bind: () => stmt(),
          all: async () => counter.db.prepare(
            "SELECT e.event_id FROM ext_events e JOIN ext_places p ON p.place_id=e.place_id WHERE e.city_unit_id=?1 LIMIT 30",
          ).bind("22130").all(),
          first: async () => null,
          run: async () => ({ meta: { changes: 0 } }),
        });
        return stmt();
      }
      return counter.db.prepare(query);
    },
  };
  await assert.rejects(
    () => loadRegionEventList(injected, "浜松市", NOW, { extEventsV2: true, topicsV1: true, f: "today" }),
    /uncountable/,
  );
});

test("aggregate key design keeps row count bounded and total exact for 1001 distinct categories", async (t) => {
  const { sqlite, db, counter } = await withFixture({ count: 1001, distinctCategories: true, allSameTopic: true });
  t.after(() => sqlite.close());
  counter.reset();
  const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 1001);
  assert.equal(list.items.length, 30);
  assert.equal(list.topics?.reduce((sum, x) => sum + x.count, 0), 1001);
  assert.ok(list.topics?.some((x) => x.key === "nature" && x.count === 1001));
  const baseRows = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n);
  const dayRows = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_day_counts WHERE city_unit_id='22130'").get() as { n: number }).n);
  const categoryRows = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_category_counts WHERE city_unit_id='22130'").get() as { n: number }).n);
  assert.ok(baseRows <= 300, `base aggregate rows=${baseRows}`);
  assert.ok(dayRows <= 300, `day aggregate rows=${dayRows}`);
  assert.ok(categoryRows <= 300, `category aggregate rows=${categoryRows}`);
  const storedTotal = Number((sqlite.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n);
  assert.equal(storedTotal, 1001);
  assert.ok(counter.total() <= 300, `scanned=${counter.total()} :: ${JSON.stringify(counter.records())}`);
  console.log("SCAN aggregate-1001", counter.total(), `baseRows=${baseRows} dayRows=${dayRows} catRows=${categoryRows} total=${storedTotal}`);
});

test("ready flag is written last and concurrent reads during the transition never see total 0", async (t) => {
  const { sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedCity(sqlite, { count: 500 });
  const plain = wrapSqlite(sqlite);
  const base = wrapSqlite(sqlite);
  let preTotal = -1;
  let preAgg = -1;
  let postTotal = -1;
  let postReady = -1;
  const guarded = {
    prepare: (query: string) => {
      const baseStmt = base.prepare(query);
      if (!/INSERT INTO ext_event_city_ready/i.test(query)) return baseStmt;
      const chained = (values: unknown[] = []): any => ({
        bind: (...v: unknown[]) => chained(v),
        first: async () => baseStmt.bind(...values).first(),
        all: async () => baseStmt.bind(...values).all(),
        run: async () => {
          const before = await loadRegionEventList(plain, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
          preTotal = before.total;
          preAgg = Number((sqlite.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n);
          const res = await baseStmt.bind(...values).run();
          const after = await loadRegionEventList(plain, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
          postTotal = after.total;
          postReady = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_city_ready WHERE city_unit_id='22130'").get() as { n: number }).n);
          return res;
        },
      });
      return chained();
    },
    batch: base.batch,
  };
  await backfillAll(guarded);
  assert.equal(preTotal, 500);
  assert.equal(preAgg, 500);
  assert.equal(postTotal, 500);
  assert.equal(postReady, 1);

  const { sqlite: sqlite2 } = migratedDb();
  t.after(() => sqlite2.close());
  seedCity(sqlite2, { count: 200 });
  const plain2 = wrapSqlite(sqlite2);
  const base2 = wrapSqlite(sqlite2);
  const failing = {
    prepare: (query: string) => {
      const st = base2.prepare(query);
      if (!/INSERT INTO ext_event_day_counts/i.test(query)) return st;
      const chained = (values: unknown[] = []): any => ({
        bind: (...v: unknown[]) => chained(v),
        first: async () => st.bind(...values).first(),
        all: async () => st.bind(...values).all(),
        run: async () => { throw new Error("forced aggregate rebuild failure"); },
      });
      return chained();
    },
    batch: base2.batch,
  };
  await assert.rejects(async () => {
    for (let i = 0; i < 20; i++) await runCanonicalize(failing, NOW_MS, 10000);
  });
  const readyCount = Number((sqlite2.prepare("SELECT COUNT(*) AS n FROM ext_event_city_ready WHERE city_unit_id='22130'").get() as { n: number }).n);
  assert.equal(readyCount, 0);
  const fallback = await loadRegionEventList(plain2, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(fallback.total, 200);
});

test("counting harness counts predicate rejections without min(range, limit) and rejects uncountable statements", async (t) => {
  const { sqlite, counter } = await withFixture({ count: 7000, rareKids: true });
  t.after(() => sqlite.close());
  counter.reset();
  await counter.db.prepare(
    "SELECT e.event_id FROM ext_events e WHERE e.city_unit_id=?1 AND e.status='active' AND e.sourced=1 AND e.all_day=1 AND e.starts_at>=?2 ORDER BY e.starts_at ASC, e.event_id ASC LIMIT 30",
  ).bind("22130", "").all();
  const rows = counter.records();
  assert.equal(rows.length, 1);
  assert.ok(rows[0]!.scanned > 2000, `harness should count non-matching index entries: ${rows[0]!.scanned}`);
  await assert.rejects(() => counter.db.prepare(
    "SELECT e.event_id FROM ext_events e JOIN ext_places p ON p.place_id=e.place_id WHERE e.city_unit_id=?1 LIMIT 1",
  ).bind("22130").all());
});

test("recanonicalizing migrated venue rows without coordinates succeeds and updates aggregates and expiry", async (t) => {
  const { sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p1','市民会館','22131','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S1','浜松市','https://x/','csv',1)").run();
  const ev = sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'x')");
  const rec = sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const item = sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')");
  const baseRaw = (id: string, title: string, cat: string, starts: string, ends: string, fee_basic: string | null, kids: boolean) => JSON.stringify({
    kind: "event", source_id: "S1", external_ref: id, url: `https://x/${id}`, title,
    starts_at: starts, ends_at: ends, all_day: false, venue_name: "市民会館", venue_address: "浜松市中央区",
    category: cat, fee_basic, fee_free: fee_basic === "0円", kids, indoor: true, apply_required: true, capacity_text: null,
  });
  sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at,topic_ready) VALUES ('ev1','p1','野鳥観察会1','かんきょう','2026-11-28T13:00:00+09:00','2026-11-28T15:00:00+09:00','active','22130','x',0)").run();
  sqlite.prepare("INSERT INTO ext_events (event_id,place_id,title,category,starts_at,ends_at,status,city_unit_id,updated_at,topic_ready) VALUES ('ev2','p1','地域まつり2','イベント','2026-11-28T08:00:00+09:00','2026-11-28T10:00:00+09:00','active','22130','x',0)").run();
  rec.run("r-ev1", "S1", "ev1", "https://x/ev1", "event", baseRaw("ev1", "野鳥観察会1", "かんきょう", "2026-11-28T13:00:00+09:00", "2026-11-28T15:00:00+09:00", "500円", true), "h1", "2026-11-20T00:00:00.000Z", "2026-11-27T01:00:00Z");
  rec.run("r-ev2", "S1", "ev2", "https://x/ev2", "event", baseRaw("ev2", "地域まつり2", "イベント", "2026-11-28T08:00:00+09:00", "2026-11-28T10:00:00+09:00", null, false), "h2", "2026-11-20T00:00:00.000Z", "2026-11-27T01:00:00Z");
  item.run("ev1", "r-ev1");
  item.run("ev2", "r-ev2");
  const db = wrapSqlite(sqlite);
  await runCanonicalize(db, NOW_MS, 10000);
  const ev1 = sqlite.prepare("SELECT fee_text,audience,topic_ready FROM ext_events WHERE event_id='ev1'").get() as { fee_text: string | null; audience: string | null; topic_ready: number };
  assert.equal(ev1.fee_text, "500円");
  assert.equal(ev1.audience, "子ども向け");
  assert.equal(Number(ev1.topic_ready), 1);
  assert.equal(Number((sqlite.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n), 2);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_days WHERE city_unit_id='22130' AND scope_key=''").get() as { n: number }).n), 2);
  const ev3Raw = baseRaw("ev3", "親子工作教室3", "こそだて", "2026-11-28T13:00:00+09:00", "2026-11-28T14:00:00+09:00", "0円", false);
  rec.run("r-ev3", "S1", "ev3", "https://x/ev3", "event", ev3Raw, "h3", "2026-11-25T00:00:00.000Z", "2026-11-27T01:00:00Z");
  await runCanonicalize(db, NOW_MS, 10000);
  const ev3 = sqlite.prepare("SELECT event_id,status,topic_ready,place_id FROM ext_events WHERE title='親子工作教室3'").get() as { event_id: string; status: string; topic_ready: number; place_id: string };
  assert.equal(ev3.status, "active");
  assert.equal(Number(ev3.topic_ready), 1);
  const place = sqlite.prepare("SELECT lat,lng FROM ext_places WHERE place_id=?").get(ev3.place_id) as { lat: number | null; lng: number | null };
  assert.equal(place.lat, null);
  assert.equal(place.lng, null);
  assert.equal(Number((sqlite.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n), 3);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_days WHERE city_unit_id='22130' AND scope_key=''").get() as { n: number }).n), 3);
  await runCanonicalize(db, NOW_MS + 86_400_000, 10000);
  const statuses = sqlite.prepare("SELECT status FROM ext_events WHERE city_unit_id='22130' ORDER BY event_id").all() as { status: string }[];
  assert.deepEqual(statuses.map((r) => r.status), ["expired", "expired", "expired"]);
  assert.equal(Number((sqlite.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_counts WHERE city_unit_id='22130'").get() as { n: number }).n), 0);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS n FROM ext_event_days WHERE city_unit_id='22130'").get() as { n: number }).n), 0);
});

test("counting harness follows ORDER BY direction and counts DESC index scans against the budget", async (t) => {
  const { sqlite, counter } = await withFixture({ count: 7000, rareKids: true });
  t.after(() => sqlite.close());
  counter.reset();
  await counter.db.prepare(
    "SELECT e.event_id FROM ext_events e WHERE e.city_unit_id=?1 AND e.status='active' AND e.sourced=1 AND e.title LIKE '野鳥観察会%' AND CAST(substr(e.event_id,2) AS INTEGER) < 200 ORDER BY e.starts_at DESC, e.event_id DESC LIMIT 30",
  ).bind("22130").all();
  const desc = counter.records();
  assert.equal(desc.length, 1);
  assert.equal(desc[0]!.order, "DESC");
  assert.equal(desc[0]!.orderGuaranteed, true);
  assert.equal(desc[0]!.scanned, 6889);
  assert.ok(desc[0]!.scanned > 300, `DESC query must exceed the 300-row budget: ${desc[0]!.scanned}`);
  counter.reset();
  await counter.db.prepare(
    "SELECT e.event_id FROM ext_events e WHERE e.city_unit_id=?1 AND e.status='active' AND e.sourced=1 ORDER BY e.starts_at ASC, e.event_id DESC LIMIT 30",
  ).bind("22130").all();
  const mixed = counter.records();
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0]!.orderGuaranteed, false);
  assert.equal(mixed[0]!.scanned, 7000);
  console.log("SCAN desc-order", desc[0]!.scanned, "mixed-order", mixed[0]!.scanned);
});

test("window truncation flag and listableTotal report exact totals over 300", async (t) => {
  const over = await withFixture({ count: 301 });
  t.after(() => over.sqlite.close());
  over.counter.reset();
  const list = await loadRegionEventList(over.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(list.total, 301);
  assert.equal(list.items.length, 30);
  assert.equal(list.pages, 11);
  assert.equal(list.truncated, true);
  assert.equal(list.listableTotal, 300);
  assert.equal(list.topics && list.topics.reduce((n, x) => n + x.count, 0), 301);
  const counted = await loadRegionEventList(over.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, count: { since: "2026-11-19T00:00:00.000Z" } });
  assert.equal(counted.total, 301);
  assert.equal(counted.truncated, true);
  assert.equal(counted.listableTotal, 300);
  assert.equal(counted.newCount, 301);
  const page10 = await loadRegionEventList(over.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, page: 10 });
  assert.equal(page10.items.length, 30);
  assert.equal(page10.truncated, true);
  const page11 = await loadRegionEventList(over.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true, page: 11 });
  assert.equal(page11.items.length, 0);
  assert.equal(page11.total, 301);
  assert.equal(page11.truncated, true);
  assert.ok(over.counter.total() <= 300 * 4, `scanned=${over.counter.total()}`);

  const under = await withFixture({ count: 300 });
  t.after(() => under.sqlite.close());
  const exact = await loadRegionEventList(under.db, "浜松市", NOW, { extEventsV2: true, topicsV1: true });
  assert.equal(exact.total, 300);
  assert.equal(exact.items.length, 30);
  assert.equal(exact.pages, 10);
  assert.equal(exact.truncated, false);
  assert.equal(exact.listableTotal, 300);
  assert.equal(exact.topics && exact.topics.reduce((n, x) => n + x.count, 0), 300);
  console.log("WINDOW over300", JSON.stringify({ total: list.total, truncated: list.truncated, listableTotal: list.listableTotal, topics: list.topics }), "at300", JSON.stringify({ total: exact.total, truncated: exact.truncated, listableTotal: exact.listableTotal }));
});

test("all filter, purpose, topic and page combinations stay within 300 scanned rows", async (t) => {
  const { sqlite, db, counter } = await withFixture({ count: 400, todayWindow: true });
  t.after(() => sqlite.close());
  const purposeCombos: (string | null)[] = [];
  for (let mask = 0; mask < (1 << EVENT_PURPOSE_FILTERS.length); mask++) {
    const chosen = EVENT_PURPOSE_FILTERS.filter((_, i) => (mask & (1 << i)) !== 0);
    purposeCombos.push(chosen.length ? chosen.join(",") : null);
  }
  const pages = [1, 2, 12];
  const topicChoices: (string | null)[] = [null, "nature", "festival"];
  const catChoices: (string | null)[] = [null, "かんきょう", "イベント", "講座", "スポーツ"];
  const wardChoices: (string | null)[] = [null, "22131"];
  let checks = 0;
  let worst = 0;
  const check = async (opts: Record<string, unknown>, label: string) => {
    counter.reset();
    const list = await loadRegionEventList(db, "浜松市", NOW, { extEventsV2: true, ...opts });
    const scanned = counter.total();
    assert.ok(scanned <= 300, `${label} scanned=${scanned} :: ${JSON.stringify(counter.records())}`);
    assert.equal(list.truncated, list.total > 300, `${label} truncated`);
    assert.equal(list.listableTotal, Math.min(list.total, 300), `${label} listableTotal`);
    if (scanned > worst) worst = scanned;
    checks++;
  };
  for (const f of purposeCombos) {
    for (const topic of topicChoices) {
      for (const ward of wardChoices) {
        for (const page of pages) {
          await check({ topicsV1: true, f, topic, ward, page }, `topics f=${f} topic=${topic} ward=${ward} page=${page}`);
        }
      }
    }
  }
  for (const f of purposeCombos) {
    for (const cat of catChoices) {
      for (const ward of wardChoices) {
        for (const page of pages) {
          await check({ cat, ward, f, page }, `cat f=${f} cat=${cat} ward=${ward} page=${page}`);
        }
      }
    }
  }
  console.log("SCAN all-combinations", JSON.stringify({ checks, worst }));
});
