import assert from "node:assert/strict";
import test from "node:test";
import { HAMAMATSU_ODPF_URL } from "./extractHamamatsuOdpf";
import { SAMPLE } from "./extractHamamatsuOdpf.test";
import { migratedDb } from "./sqliteDb.testkit";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { FACILITY_MIN_REFETCH_MS, MAX_FACILITY_SOURCES_PER_TICK, MAX_SOURCES_PER_TICK, runExternalAggregationTick } from "./tick";
import { loadRegionEventList } from "./regionEventsPage";
import type { ExtractedFact } from "./types";

test("tick does nothing while the flag is off and never throws", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=1");
  let called = 0;
  const fetchImpl = async () => { called++; return new Response("", { status: 200 }); };
  for (const flag of [undefined, "off", "true"]) {
    await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: flag, OBS_DB: db }, undefined, { fetchImpl });
  }
  assert.equal(called, 0);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_fetch_state").get() as any).n, 0);
  const broken: any = { EXTERNAL_FETCH_ENABLED: "on", OBS_DB: { prepare() { throw new Error("db down"); } } };
  await assert.doesNotReject(runExternalAggregationTick(broken, undefined, { fetchImpl }));
});

test("a throwing fetch is recorded as error and does not stop the tick", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=1 WHERE source_id='E1'");
  await assert.doesNotReject(runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, {
    fetchImpl: async () => { throw new Error("net"); },
  }));
  const row = sqlite.prepare("SELECT last_status FROM ext_fetch_state WHERE source_id='E1'").get() as any;
  assert.ok(String(row.last_status).startsWith("error"));
});

test("E1 uses the hamamatsu adapter and reaches ext_events", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E1'");
  const urls: string[] = [];
  const fetchImpl = async (u: string) => {
    urls.push(u);
    return u.endsWith("robots.txt") ? new Response("", { status: 404 }) : new Response(JSON.stringify(SAMPLE), { status: 200 });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: Date.parse("2026-11-28T00:00:00Z") });
  assert.ok(urls.includes(HAMAMATSU_ODPF_URL));
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_source_records WHERE source_id='E1'").get() as any).n, 4);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_events WHERE status='active'").get() as any).n, 4);
});

test("adapter source with legacy raw_json bypasses 6h cooldown and 304 cache once to refresh fee_free/apply_required/kids for chips", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')");
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E1'");
  sqlite.exec("UPDATE ext_sources SET enabled=0 WHERE source_id IN ('J3','J5','J8') OR source_id LIKE 'J2-%' OR source_id LIKE 'J9-%' OR source_id LIKE 'J10-%'");
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const legacyFeed = [
    ["NO", "イベント名", "開始日", "終了日", "開始時間", "終了時間", "場所名称", "住所", "緯度", "経度", "URL", "カテゴリー", "参加申込方法", "料金(基本)", "料金(詳細)"],
    ["1", "無料かつ予約なし観察会", "2026/12/05(土)", "", "09:30", "11:30", "佐鳴湖公園", "浜松市中央区", "34.70", "137.70", "https://ex.jp/1", "かんきょう", "申込不要", "0円", ""],
    ["2", "子ども工作教室", "2026/12/06(日)", "", "10:00", "12:00", "浜松科学館", "浜松市中央区", "34.70", "137.73", "https://ex.jp/2", "こそだて", "申込必要", "500円", ""],
  ];
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id, last_fetched_at, etag, last_modified, last_status) VALUES ('E1', ?, '\"v1\"', 'Mon, 30 Nov 2026 05:47:06 GMT', 'ok')")
    .run(new Date(t0 - 10 * 60_000).toISOString());
  const legacyRaw = JSON.stringify({
    kind: "event", source_id: "E1", external_ref: "1", url: "https://ex.jp/1", title: "無料かつ予約なし観察会",
    starts_at: "2026-12-05T09:30:00+09:00", ends_at: "2026-12-05T11:30:00+09:00", all_day: false,
    venue_name: "佐鳴湖公園", venue_address: "浜松市中央区", lat: 34.7, lng: 137.7, organizer_name: null, category: "かんきょう",
  });
  sqlite.prepare("INSERT INTO ext_source_records (record_id, source_id, external_ref, url, kind, raw_json, content_hash, first_seen_at, last_seen_at, gone_at) VALUES ('xr_old1','E1','1','https://ex.jp/1','event',?,'h1','2026-11-28T00:00:00Z','2026-11-30T00:00:00Z',NULL)")
    .run(legacyRaw);
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,ends_at,all_day,fee_text,audience,status,city_unit_id,updated_at) VALUES ('xe_old1',NULL,NULL,'無料かつ予約なし観察会','かんきょう','2026-12-05T09:30:00+09:00','2026-12-05T11:30:00+09:00',0,NULL,NULL,'active','22130','2026-11-28T00:00:00Z')")
    .run();
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind, item_id, record_id, role) VALUES ('event','xe_old1','xr_old1','official')").run();

  const seenIfNoneMatch: Array<string | undefined> = [];
  let dataFetches = 0;
  const fetchImpl = async (u: string, init?: RequestInit) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    dataFetches++;
    const h = (init?.headers ?? {}) as Record<string, string>;
    seenIfNoneMatch.push(h["if-none-match"]);
    return new Response(JSON.stringify(legacyFeed), { status: 200, headers: { etag: '"v1"', "last-modified": "Mon, 30 Nov 2026 05:47:06 GMT" } });
  };

  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(dataFetches, 1);
  assert.equal(seenIfNoneMatch[0], undefined);

  const nowDate = new Date(t0);
  const all = await loadRegionEventList(db as never, "浜松市", nowDate, { extEventsV2: true });
  const free = await loadRegionEventList(db as never, "浜松市", nowDate, { extEventsV2: true, f: "free" });
  const nores = await loadRegionEventList(db as never, "浜松市", nowDate, { extEventsV2: true, f: "noreserve" });
  const kids = await loadRegionEventList(db as never, "浜松市", nowDate, { extEventsV2: true, f: "kids" });
  assert.equal(all.total, 2);
  assert.equal(free.total, 1);
  assert.equal(nores.total, 1);
  assert.equal(kids.total, 1);

  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 + 10 * 60_000 });
  assert.equal(dataFetches, 1);
});

test("consecutive_errors=3 source refetches after 24 hours but not 12", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E2'");
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,etag,last_modified,last_status,consecutive_errors) VALUES ('E2',?,NULL,NULL,'error:503',3)")
    .run(new Date(t0 - 12 * 3600_000).toISOString());
  let hits = 0;
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    hits++;
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 0);
  sqlite.prepare("UPDATE ext_fetch_state SET last_fetched_at=?, consecutive_errors=3 WHERE source_id='E2'")
    .run(new Date(t0 - 25 * 3600_000).toISOString());
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 1);
});

test("consecutive_errors=6 source refetches after 168 hours but not 100", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E2'");
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,etag,last_modified,last_status,consecutive_errors) VALUES ('E2',?,NULL,NULL,'error:503',6)")
    .run(new Date(t0 - 100 * 3600_000).toISOString());
  let hits = 0;
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    hits++;
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 0);
  sqlite.prepare("UPDATE ext_fetch_state SET last_fetched_at=?, consecutive_errors=6 WHERE source_id='E2'")
    .run(new Date(t0 - 169 * 3600_000).toISOString());
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 1);
});

test("error responses increase consecutive_errors and ok resets it", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E2'");
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  let succeed = false;
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    if (!succeed) return new Response("", { status: 503 });
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  let row = sqlite.prepare("SELECT last_status,consecutive_errors FROM ext_fetch_state WHERE source_id='E2'").get() as any;
  assert.ok(String(row.last_status).startsWith("error"));
  assert.equal(row.consecutive_errors, 1);
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 + 7 * 3600_000 });
  row = sqlite.prepare("SELECT last_status,consecutive_errors FROM ext_fetch_state WHERE source_id='E2'").get() as any;
  assert.equal(row.consecutive_errors, 2);
  succeed = true;
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 + 14 * 3600_000 });
  row = sqlite.prepare("SELECT last_status,consecutive_errors FROM ext_fetch_state WHERE source_id='E2'").get() as any;
  assert.equal(row.last_status, "ok");
  assert.equal(row.consecutive_errors, 0);
});

test("last_success_at is set on ok and not_modified and kept on errors", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E1'");
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const read = () => sqlite.prepare("SELECT last_status,last_success_at FROM ext_fetch_state WHERE source_id='E1'").get() as any;
  const okFetch = async (u: string) => (u.endsWith("robots.txt") ? new Response("", { status: 404 }) : new Response(JSON.stringify(SAMPLE), { status: 200 }));
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl: okFetch, now: t0 });
  assert.equal(read().last_success_at, new Date(t0).toISOString());
  const t1 = t0 + 3 * 24 * 60 * 60 * 1000;
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl: async () => { throw new Error("net"); }, now: t1 });
  assert.ok(String(read().last_status).startsWith("error"));
  assert.equal(read().last_success_at, new Date(t0).toISOString());
});

test("tick selects 2 standard and 18 facility sources when all are due", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  const insert = sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,terms_status,enabled,cadence_class) VALUES (?,?,?,'jsonld','allowed',1,?)");
  for (let i = 1; i <= 3; i++) insert.run(`S${i}`, `S${i}`, `https://s${i}.example/list`, "standard");
  for (let i = 1; i <= 20; i++) insert.run(`F${i}`, `F${i}`, `https://f${i}.example/list`, "facility");
  const hits: string[] = [];
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    hits.push(new URL(u).hostname);
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: Date.parse("2026-12-05T00:00:00Z") });
  assert.equal(hits.filter(h => h.startsWith("s")).length, MAX_SOURCES_PER_TICK);
  assert.equal(hits.filter(h => h.startsWith("f")).length, MAX_FACILITY_SOURCES_PER_TICK);
  assert.equal(hits.length, MAX_SOURCES_PER_TICK + MAX_FACILITY_SOURCES_PER_TICK);
});

test("facility sources keep 24h spacing while standard sources refetch after 6h", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  const insert = sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,terms_status,enabled,cadence_class) VALUES (?,?,?,'jsonld','allowed',1,?)");
  insert.run("S1", "S1", "https://s1.example/list", "standard");
  insert.run("F1", "F1", "https://f1.example/list", "facility");
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  const lastFetchedAt = new Date(t0 - FACILITY_MIN_REFETCH_MS / 2).toISOString();
  const state = sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,last_status,consecutive_errors) VALUES (?,?,'ok',0)");
  state.run("S1", lastFetchedAt);
  state.run("F1", lastFetchedAt);
  const hits: string[] = [];
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    hits.push(new URL(u).hostname);
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.deepEqual(hits, ["s1.example"]);
  const facility = sqlite.prepare("SELECT last_fetched_at FROM ext_fetch_state WHERE source_id='F1'").get() as any;
  assert.equal(facility.last_fetched_at, lastFetchedAt);
});

test("facility source in error backoff is not selected even after class spacing passed", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.exec("INSERT INTO ext_sources (source_id,name,listing_url,method,terms_status,enabled,cadence_class) VALUES ('F1','F1','https://f1.example/list','jsonld','allowed',1,'facility')");
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,etag,last_modified,last_status,consecutive_errors) VALUES ('F1',?,NULL,NULL,'error:503',6)")
    .run(new Date(t0 - 2 * FACILITY_MIN_REFETCH_MS).toISOString());
  let hits = 0;
  const fetchImpl = async (u: string) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    hits++;
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 0);
  sqlite.prepare("UPDATE ext_fetch_state SET last_fetched_at=?, consecutive_errors=6 WHERE source_id='F1'")
    .run(new Date(t0 - 169 * 3600_000).toISOString());
  await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
  assert.equal(hits, 1);
});

test("ok fetch whose extraction throws keeps previous validators so the next tick refetches and ingests", async () => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("UPDATE ext_sources SET enabled=0");
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,terms_status,enabled) VALUES ('T1','T1','https://t1.example/list','jsonld','allowed',1)").run();
  const t0 = Date.parse("2026-12-05T00:00:00Z");
  const oldEtag = '"old-validator"';
  const oldLastModified = "Mon, 01 Dec 2026 00:00:00 GMT";
  const newEtag = '"new-validator"';
  const newLastModified = "Tue, 02 Dec 2026 00:00:00 GMT";
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,etag,last_modified,last_status) VALUES ('T1',NULL,?,?,'ok')")
    .run(oldEtag, oldLastModified);
  const fact: ExtractedFact = {
    kind: "event", source_id: "T1", external_ref: "t-1", url: "https://t1.example/1",
    title: "検証用イベント", starts_at: "2026-12-06T09:00:00+09:00", ends_at: null, all_day: false,
    venue_name: null, venue_address: null, lat: null, lng: null, organizer_name: null,
    fetched_at: new Date(t0).toISOString(),
  };
  const url = "https://t1.example/list";
  const fetchImpl = async (u: string, init?: RequestInit) => {
    if (u.endsWith("robots.txt")) return new Response("", { status: 404 });
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers["if-none-match"] === newEtag) return new Response("", { status: 304 });
    return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html", etag: newEtag, "last-modified": newLastModified } });
  };
  SOURCE_ADAPTERS.T1 = { url, extract: async () => { throw new Error("extract boom"); } };
  try {
    await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 });
    const afterFailure = sqlite.prepare("SELECT etag,last_modified,last_status FROM ext_fetch_state WHERE source_id='T1'").get() as any;
    assert.equal(afterFailure.etag, oldEtag);
    assert.equal(afterFailure.last_modified, oldLastModified);
    assert.equal(afterFailure.last_status, "error:exception");
    assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_source_records WHERE source_id='T1'").get() as any).n, 0);

    SOURCE_ADAPTERS.T1 = { url, extract: async () => [fact] };
    await runExternalAggregationTick({ EXTERNAL_FETCH_ENABLED: "on", OBS_DB: db }, undefined, { fetchImpl, now: t0 + 7 * 3600_000 });
    assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_source_records WHERE source_id='T1'").get() as any).n, 1);
    const afterRecovery = sqlite.prepare("SELECT etag,last_modified,last_status FROM ext_fetch_state WHERE source_id='T1'").get() as any;
    assert.equal(afterRecovery.etag, newEtag);
    assert.equal(afterRecovery.last_modified, newLastModified);
    assert.equal(afterRecovery.last_status, "ok");
  } finally {
    delete SOURCE_ADAPTERS.T1;
  }
});
