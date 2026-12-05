import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import { extSeedDay, seedExt } from "./externalAggregation/regionShelf.testkit";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { loadCityTownShelf, loadTownPageData, loadTownRef, renderTownPage, townFaceName, townPageHasContent } from "./regionTownPage";

const SEED_BASE = Date.now();
const day = (offset: number): string => extSeedDay(offset, SEED_BASE);
const NOW = new Date(`${day(-5)}T03:00:00Z`);
const TOWN = "221350010";
const CITY_URL = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu";
const TOWN_URL = `${CITY_URL}/town/${TOWN}`;
const rollouts = (page: string) => JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" }, EXTERNAL_SHELVES_ENABLED: { state: "all" }, EXT_JOBS_V1_ENABLED: { state: "all" }, REGION_PAGE_V1_ENABLED: { state: page } });
const envFor = (db: unknown, page: string) => ({ ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: rollouts(page) }) as unknown as Env;
const stripNonce = (html: string): string => html.replace(/nonce="[^"]*"/g, 'nonce=""');

function seedAdmin(sqlite: any) {
  sqlite.prepare("INSERT OR IGNORE INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22','pref',NULL,'静岡県','t')").run();
  sqlite.prepare("UPDATE admin_units SET parent_code='22' WHERE code='22130'").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22139','ward','22130','浜名区','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES (?,'town','22139','都田町','t')").run(TOWN);
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('221350020','town','22139','別町','t')").run();
}

function seedRecord(sqlite: any, id: string, label: string | null, o: { town?: string; level?: string; visibility?: string; at?: string; assets?: number } = {}) {
  const at = o.at ?? "2026-11-20T01:00:00Z";
  sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,taxon_label,public_cell,visibility) VALUES (?,?,?,?,?,?,?)").run(id, `d-${id}`, "u1", at, label, "c1", o.visibility ?? "public");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES (?,?,?,?,?)").run(id, "c1", at, label, o.assets ?? 1);
  sqlite.prepare("INSERT INTO observation_admin_assignment (observation_id,town_code,published_level,boundary_version,assigned_at) VALUES (?,?,?,'t','x')").run(id, o.town ?? TOWN, o.level ?? "town");
}

function seedPlace(sqlite: any, id: string, name: string, o: { town?: string | null; status?: string; category?: string; superseded?: string } = {}) {
  sqlite.prepare("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,superseded_by_place_id) VALUES (?,?,?,?,?,?,?)").run(id, name, name, "静岡県浜松市浜名区都田町", "park", o.status ?? "published", o.superseded ?? null);
  if (o.town !== null) sqlite.prepare("INSERT INTO place_admin_assignment (place_id,town_code,boundary_version,assigned_at) VALUES (?,?,'t','x')").run(id, o.town ?? TOWN);
  if (o.category) sqlite.prepare("INSERT INTO place_category_assignments (place_id,primary_category,status,source,decided_at) VALUES (?,?,'confirmed','rule','x')").run(id, o.category);
}

function seedTownExt(sqlite: any, opts: { jobs?: boolean } = {}) {
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('pt','都田公民館','221350010','22130','x')").run();
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,status,city_unit_id,updated_at) VALUES ('e-town','o1','pt','都田の朝市',?,'active','22130','x')").run(`${day(9)}T09:30:00+09:00`);
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES ('r-et','S1','e-town','https://src.example/e-town','event',?,'h','2026-11-20','2026-11-27T01:00:00Z')").run(JSON.stringify({ image_url: "https://ext.example/leak.jpg" }));
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event','e-town','r-et','official')").run();
  if (opts.jobs) {
    sqlite.prepare("INSERT INTO ext_jobs (job_id,org_id,place_id,title,category,deadline_at,status,city_unit_id,updated_at) VALUES ('xj_t','o1','pt','都田の手伝い','job',?,'active','22130','x')").run(day(15));
    for (const s of ["S1", "S2"]) {
      sqlite.prepare("INSERT OR IGNORE INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S2','求人サイトの募集ページ','https://y/','csv',1)").run();
      sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,'job',?,'h','2026-11-20','2026-11-28T01:00:00Z')").run(`r-xj-${s}`, s, `xj-${s}`, `https://src.example/xj/${s}`, JSON.stringify({ image_url: "https://ext.example/job.jpg" }));
      sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('job','xj_t',?,'official')").run(`r-xj-${s}`);
    }
  }
}

function seedAll(sqlite: any, o: { jobs?: boolean } = {}) {
  seedExt(sqlite);
  seedAdmin(sqlite);
  seedRecord(sqlite, "o1", "カワセミ", { at: "2026-11-25T01:00:00Z" });
  seedRecord(sqlite, "o2", "カワセミ", { at: "2026-11-24T01:00:00Z" });
  seedRecord(sqlite, "o3", "アオサギ", { at: "2026-11-23T01:00:00Z" });
  seedRecord(sqlite, "o4", "ツバメ", { at: "2026-11-22T01:00:00Z" });
  seedRecord(sqlite, "o5", "ハチ", { at: "2026-11-21T01:00:00Z" });
  seedRecord(sqlite, "o6", null, { at: "2026-11-20T01:00:00Z" });
  seedRecord(sqlite, "o7", "シジュウカラ", { town: "221350020" });
  seedRecord(sqlite, "o8", "ヒヨドリ", { level: "hidden" });
  seedRecord(sqlite, "o9", "メジロ", { visibility: "private" });
  seedPlace(sqlite, "pl1", "連理の木の下で", { category: "nature" });
  seedPlace(sqlite, "pl2", "れんり農園", { category: "buy" });
  seedPlace(sqlite, "pl3", "非公開の場所", { category: "_hidden" });
  seedPlace(sqlite, "pl4", "下書きの場所", { status: "draft" });
  seedPlace(sqlite, "pl5", "他の町の場所", { town: "221350020" });
  seedPlace(sqlite, "pl6", "統合済みの場所", { superseded: "pl1" });
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id,event_code,title,organizer_user_id,started_at,field_id) VALUES ('s1','C1','冬の観察会','u1',?,'pl1')").run(`${day(16)}T01:00:00Z`);
  seedTownExt(sqlite, o);
}

const photos = (map: Record<string, string>) => async (ids: readonly string[]) => new Map(ids.filter((i) => map[i]).map((i) => [i, map[i]!] as [string, string]));

async function load(sqlite: any, db: any, deps: Partial<Parameters<typeof loadTownPageData>[2]> = {}) {
  const ref = await loadTownRef(db, TOWN);
  assert.ok(ref);
  return loadTownPageData(db, ref, { photoLoader: photos({}), jobHrefBase: "/ja/regions/jp/shizuoka/hamamatsu", now: NOW, ...deps });
}

test("town definition: counts use admin town assignment only (records, species, places)", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedAll(sqlite);
  const d = await load(sqlite, db);
  assert.deepEqual(d.ref, { code: TOWN, name: "都田町", wardName: "浜名区", cityName: "浜松市", prefName: "静岡県" });
  assert.equal(d.recordTotal, 6);
  assert.equal(d.speciesTotal, 3);
  assert.equal(d.placeTotal, 2);
  assert.deepEqual(d.places.map((p) => p.id).sort(), ["pl1", "pl2"]);
  assert.equal(d.eventTotal, 1);
  assert.equal(d.extEvents.total, 1);
  assert.equal(await loadTownRef(db, "221350099"), null);
  assert.equal(await loadTownRef(db, "22139"), null);
  assert.equal(townFaceName("都田町"), "都田");
  assert.equal(townFaceName("二俣町二俣笹岡"), "二俣町二俣笹岡");
  assert.equal(townFaceName("本町"), "本町");
});

test("place count: city shelf == town page == listed places; non-public policy and hidden excluded", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedAll(sqlite);
  seedPlace(sqlite, "pl7", "方針で非公開", { category: "eat" });
  sqlite.prepare("INSERT INTO place_policies (place_id, place_visibility) VALUES ('pl7', 'hidden')").run();
  seedPlace(sqlite, "pl8", "期限切れの場所", { category: "eat" });
  sqlite.prepare("UPDATE places SET valid_to = '2026-01-01' WHERE place_id = 'pl8'").run();
  const d = await load(sqlite, db);
  const shelf = await loadCityTownShelf(db, "浜松市");
  const row = shelf?.items.find((i) => i.code === TOWN);
  assert.equal(d.placeTotal, 2);
  assert.equal(row?.places, d.placeTotal);
  assert.equal(row?.records, d.recordTotal);
  assert.equal(d.places.length, d.placeTotal);
  const cityHtml = await (await worker.fetch(new Request(CITY_URL), envFor(db, "all"))).text();
  const townHtml = await (await worker.fetch(new Request(TOWN_URL), envFor(db, "all"))).text();
  assert.match(cityHtml, /場所 2か所/);
  assert.match(townHtml, /data-town-stat="places"><b>2<\/b>/);
  assert.match(townHtml, /<small>2か所<\/small>/);
});

test("photo band: newest first, same photo never twice, protected records skipped, no external images", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedAll(sqlite, { jobs: true });
  const loader = photos({ o1: "/media/a.jpg", o2: "/media/a.jpg", o3: "/media/b.jpg", o4: "/media/c.jpg", o5: "/media/d.jpg" });
  const d = await load(sqlite, db, { photoLoader: loader, isProtected: async (id) => id === "o3" });
  assert.deepEqual(d.band.map((b) => b.observationId), ["o1", "o4", "o5"]);
  assert.equal(new Set(d.band.map((b) => b.url)).size, d.band.length);
  const html = renderTownPage({ data: d, lang: "ja", authenticated: false });
  const srcs = [...html.matchAll(/data-town-photo="[^"]+"><img src="([^"]+)"/g)].map((m) => m[1]!);
  assert.equal(srcs.length, 3);
  assert.equal(new Set(srcs).size, srcs.length);
  for (const s of srcs) assert.ok(s.startsWith("/media/"), s);
  assert.doesNotMatch(html, /ext\.example|leak\.jpg|job\.jpg/);
  assert.match(html, /data-town-shelf="band"/);
  assert.ok(html.indexOf('data-town-shelf="band"') < html.indexOf('data-town-shelf="places"'));
});

test("sections render: facts, places with category chip, zukan events, town events as citations, jobs merged", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedAll(sqlite, { jobs: true });
  const d = await load(sqlite, db, { photoLoader: photos({ o1: "/media/a.jpg" }) });
  const html = renderTownPage({ data: d, lang: "ja", authenticated: false });
  assert.match(html, /<h1[^>]*>都田<\/h1>/);
  assert.match(html, /浜松市浜名区都田町と、その周辺/);
  assert.match(html, /都田で集まった場所と行事、募集をまとめています。/);
  assert.match(html, /data-town-stat="records"><b>6<\/b>/);
  assert.match(html, /data-town-stat="species"><b>3<\/b>/);
  assert.match(html, /data-town-stat="places"><b>2<\/b>/);
  assert.match(html, /data-town-city-link="1" href="\/ja\/regions\/jp\/shizuoka\/hamamatsu"/);
  assert.match(html, /<span class="rt-cat">自然を歩く<\/span>/);
  assert.doesNotMatch(html, /非公開の場所|下書きの場所|他の町の場所|統合済みの場所/);
  assert.match(html, /data-town-event="s1"[^>]*>.*冬の観察会/s);
  assert.match(html, /data-region-ext-event="e-town"/);
  assert.match(html, /出典：浜松市オープンデータ（イベント情報）/);
  assert.match(html, /href="https:\/\/src\.example\/e-town"/);
  assert.equal((html.match(/data-job-id=/g) ?? []).length, 1);
  assert.match(html, /data-job-sources="2"/);
  assert.match(html, /\/ja\/regions\/jp\/shizuoka\/hamamatsu\/jobs\/xj_t/);
});

test("zero state: no events or jobs hides those shelves and the intro follows", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedAdmin(sqlite);
  seedRecord(sqlite, "o1", "カワセミ");
  const d = await load(sqlite, db, { photoLoader: photos({ o1: "/media/a.jpg" }) });
  assert.equal(townPageHasContent(d), true);
  const html = renderTownPage({ data: d, lang: "ja", authenticated: false });
  assert.match(html, /都田で集まった記録をまとめています。/);
  assert.match(html, /data-town-shelf="band"/);
  assert.doesNotMatch(html, /data-town-shelf="(places|events)"|data-region-shelf="(ext-events|jobs)"|募集|まちの行事/);
  const empty = migratedDb();
  t.after(() => empty.sqlite.close());
  seedExt(empty.sqlite);
  seedAdmin(empty.sqlite);
  assert.equal(townPageHasContent(await load(empty.sqlite, empty.db)), false);
});

test("jobs shelf is hidden at 0 and appears with listings", async (t) => {
  const a = migratedDb();
  const b = migratedDb();
  t.after(() => { a.sqlite.close(); b.sqlite.close(); });
  seedAll(a.sqlite);
  seedAll(b.sqlite, { jobs: true });
  const without = renderTownPage({ data: await load(a.sqlite, a.db), lang: "ja", authenticated: false });
  const withJobs = renderTownPage({ data: await load(b.sqlite, b.db), lang: "ja", authenticated: false });
  assert.doesNotMatch(without, /data-region-shelf="jobs"/);
  assert.doesNotMatch(without, /募集/);
  assert.match(withJobs, /data-region-shelf="jobs"/);
});

test("flag off: city page byte-identical and the town path is unrouted; flag on serves it", async (t) => {
  const withTown = migratedDb();
  const without = migratedDb();
  t.after(() => { withTown.sqlite.close(); without.sqlite.close(); });
  seedExt(withTown.sqlite);
  seedExt(without.sqlite);
  seedAdmin(withTown.sqlite);
  seedRecord(withTown.sqlite, "o1", "カワセミ");
  seedPlace(withTown.sqlite, "pl1", "連理の木の下で", { category: "nature" });
  seedTownExt(withTown.sqlite);
  const cityA = stripNonce(await (await worker.fetch(new Request(CITY_URL), envFor(withTown.db, "off"))).text());
  const cityB = stripNonce(await (await worker.fetch(new Request(CITY_URL), envFor(without.db, "off"))).text());
  const cityOn = stripNonce(await (await worker.fetch(new Request(CITY_URL), envFor(without.db, "all"))).text());
  assert.equal(cityB, cityOn);
  assert.doesNotMatch(cityA, /data-region-town|\/town\//);
  const off = await worker.fetch(new Request(TOWN_URL), envFor(withTown.db, "off"));
  assert.notEqual(off.status, 200);
  const on = await worker.fetch(new Request(TOWN_URL), envFor(withTown.db, "all"));
  assert.equal(on.status, 200);
  assert.equal(on.headers.get("x-ikimon-cloudflare-native"), "region-town-v1");
  const html = await on.text();
  assert.match(html, /data-region-town="221350010"/);
  assert.match(html, /<h1[^>]*>都田<\/h1>/);
  const other = await worker.fetch(new Request(`${CITY_URL}/town/221350020`), envFor(withTown.db, "all"));
  assert.equal(other.status, 404);
  const wrongCity = await worker.fetch(new Request("https://zukan.earth/ja/regions/jp/shizuoka/shizuoka/town/221350010"), envFor(withTown.db, "all"));
  assert.equal(wrongCity.status, 404);
  const missing = await worker.fetch(new Request(`${CITY_URL}/town/999999999`), envFor(withTown.db, "all"));
  assert.equal(missing.status, 404);
});

test("city town shelf: zero-count towns hidden, ordered by records, 12 shown, rest folded, flag off identical", async (t) => {
  const on = migratedDb();
  const off = migratedDb();
  t.after(() => { on.sqlite.close(); off.sqlite.close(); });
  for (const x of [on, off]) {
    seedExt(x.sqlite);
    seedAdmin(x.sqlite);
    seedRecord(x.sqlite, "c1", "カワセミ", { town: "221350020" });
    seedRecord(x.sqlite, "c2", "ツバメ", { town: "221350020" });
    seedRecord(x.sqlite, "c3", "ハチ", { town: TOWN });
    seedRecord(x.sqlite, "c4", "メジロ", { town: "221350020", level: "hidden" });
    x.sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('221350030','town','22139','空町','t')").run();
    for (let i = 0; i < 13; i++) {
      const code = `2213510${String(i).padStart(2, "0")}`;
      x.sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES (?,'town','22130',?,'t')").run(code, `町${i}`);
      seedPlace(x.sqlite, `pp${i}`, `場所${i}`, { town: code });
    }
  }
  const html = await (await worker.fetch(new Request(CITY_URL), envFor(on.db, "all"))).text();
  assert.match(html, /町から探す/);
  const codes = [...html.matchAll(/data-region-town-link="(\d{9})"/g)].map((m) => m[1]!);
  assert.equal(codes.length, 15);
  assert.deepEqual(codes.slice(0, 2), ["221350020", TOWN]);
  assert.ok(!codes.includes("221350030"));
  const [shown, folded] = html.split('data-region-towns-all="1"');
  assert.equal((shown!.match(/data-region-town-link=/g) ?? []).length, 12);
  assert.equal((folded!.match(/data-region-town-link=/g) ?? []).length, 3);
  assert.match(html, /すべての町/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/town\/221350020"/);
  assert.match(html, /記録 2件/);
  const offHtml = await (await worker.fetch(new Request(CITY_URL), envFor(off.db, "off"))).text();
  assert.doesNotMatch(offHtml, /町から探す|data-region-town-link/);
  const base = migratedDb();
  t.after(() => base.sqlite.close());
  seedExt(base.sqlite);
  seedAdmin(base.sqlite);
  const baseOff = stripNonce(await (await worker.fetch(new Request(CITY_URL), envFor(base.db, "off"))).text());
  const baseOn = stripNonce(await (await worker.fetch(new Request(CITY_URL), envFor(base.db, "all"))).text());
  assert.equal(baseOff, baseOn);
});
