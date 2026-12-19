import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import worker from "./index";
import type { Env } from "./core/env";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";
import { isHigherRankName, renderRegionSpeciesListPage, renderRegionSurfacePage, splitByRank, type RegionSurfaceData } from "./regionSurfaceV1";
import { loadSpeciesSurfaceData, renderSpeciesSurfacePage, resolveSpeciesKey, type SpeciesSurfaceData } from "./speciesSurfaceV1";

const region = (): RegionSurfaceData => ({
  area: "テスト市",
  recordTotal: 9,
  species: [
    { name: "植物界", group: "plant", records: 4, lastObservationId: "c1", photoUrl: "/p/c.webp", invasiveSlug: null },
    { name: "カワセミ", group: "bird", records: 3, lastObservationId: "o1", photoUrl: "/p/1.webp", invasiveSlug: null },
    { name: "アリ科", group: "insect", records: 2, lastObservationId: "c2", photoUrl: "/p/1.webp", invasiveSlug: null },
    { name: "クモ", group: "other", records: 1, lastObservationId: "c3", photoUrl: null, invasiveSlug: null },
  ],
  places: [], placeTotal: 0, events: [], eventTotal: 0,
});

const species = (over: Partial<SpeciesSurfaceData> = {}): SpeciesSurfaceData => ({
  name: "カワセミ", group: "bird", total: 3,
  areas: [{ area: "テスト市", count: 3 }],
  cells: [{ cell: "34.70,137.70", count: 3 }],
  recent: [
    { id: "o1", observedAt: "2026-11-02T01:00:00Z", area: "テスト市", photoUrl: null },
    { id: "o2", observedAt: "2026-11-01T01:00:00Z", area: "テスト市", photoUrl: "/p/2.webp" },
  ],
  firstObservedAt: "2026-10-01T01:00:00Z", lastObservedAt: "2026-11-02T01:00:00Z",
  heroUrl: "/p/1.webp", invasiveSlug: null, scientificName: null, higherRank: false,
  ...over,
});

test("flag definition", () => {
  assert.ok(PROTOTYPE_FLAGS.some((f) => f.flag === "SPECIES_SURFACE_V1_ENABLED"));
});

test("rank grouping separates higher ranks from species", () => {
  for (const n of ["植物界", "アリ科", "ハチ目", "脊索動物門", "鳥綱", "クモ", "Formicidae"]) assert.equal(isHigherRankName(n), true, n);
  for (const n of ["カワセミ", "アオサギ", "ナガエツルノゲイトウ", "Alternanthera philoxeroides", "ヒメアカタテハ"]) assert.equal(isHigherRankName(n), false, n);
  const { fine, coarse } = splitByRank(region().species);
  assert.deepEqual(fine.map((s) => s.name), ["カワセミ"]);
  assert.equal(coarse.length, 3);
});

test("region species list puts coarse names in a quiet group and links species to the surface", () => {
  const html = renderRegionSpeciesListPage({ data: region(), group: null, lang: "ja", authenticated: false, speciesSurface: true });
  assert.match(html, /data-region-coarse="1"/);
  assert.match(html, /名前が大まかな記録/);
  assert.match(html, /\/ja\/species\/%E3%82%AB%E3%83%AF%E3%82%BB%E3%83%9F/);
  assert.doesNotMatch(html, /\/ja\/species\/%E6%A4%8D%E7%89%A9%E7%95%8C/);
  assert.match(html, /\/ja\/observations\/c1/);
  const list = html.split('data-region-species-list="1"')[1]!.split("</div>")[0]!;
  assert.doesNotMatch(list, /植物界|アリ科/);
  assert.equal((html.split(/<body\b[^>]*>/)[1]!.match(/\/p\/1\.webp/g) ?? []).length, 1);
  assert.match(html, /種 1種/);
  const off = renderRegionSpeciesListPage({ data: region(), group: null, lang: "ja", authenticated: false });
  assert.doesNotMatch(off, /\/ja\/species\//);
  assert.match(off, /\/ja\/observations\/o1/);
  const en = renderRegionSpeciesListPage({ data: region(), group: null, lang: "en", authenticated: false, speciesSurface: true });
  assert.match(en, /Records with broad names/);
  const page = renderRegionSurfacePage({ data: region(), lang: "ja", authenticated: false, speciesSurface: true });
  assert.doesNotMatch(page, /記録された種<\/span>/);
  assert.match(page, /data-region-species-link="1"[^>]*><span>この地域で記録された生きもの（1種）<\/span>/);
});

test("species surface has the four parts, one hero and no duplicate photos", () => {
  const html = renderSpeciesSurfacePage({ data: species(), lang: "ja", authenticated: false, regionAvailable: true });
  for (const part of ["basic", "records", "tips", "sources"]) assert.match(html, new RegExp(`data-species-part="${part}"`));
  assert.equal((html.match(/記録がない場所は、その種がいないことを示しません。/g) ?? []).length, 1);
  assert.match(html, /data-species-part="records">[\s\S]*data-absence-note="1"[\s\S]*data-species-part="tips"/);
  assert.match(html, /data-species-area="テスト市"/);
  assert.match(html, /\/ja\/regions\/%E3%83%86%E3%82%B9%E3%83%88%E5%B8%82/);
  assert.match(html, /data-region-map="1"/);
  assert.match(html, /rel="canonical"|canonical/);
  for (const url of ["/p/1.webp", "/p/2.webp"]) assert.equal((html.split(/<body\b[^>]*>/)[1]!.match(new RegExp(url.replace(/\./g, "\\."), "g")) ?? []).length, 1, url);
  assert.doesNotMatch(html, /data-species-invasive/);
  const en = renderSpeciesSurfacePage({ data: species({ invasiveSlug: "alternanthera-philoxeroides", scientificName: "Alternanthera philoxeroides" }), lang: "en", authenticated: false, invasiveAvailable: true });
  assert.match(en, /data-species-part="basic"/);
  assert.match(en, /data-species-invasive="1"/);
  assert.match(en, /\/en\/invasive\/alternanthera-philoxeroides/);
  assert.doesNotMatch(en, /data-species-area[^>]*href/);
});

test("species surface inline script parses", () => {
  const html = renderSpeciesSurfacePage({ data: species(), lang: "ja", authenticated: true, cspNonce: "n" });
  const bodies = [...html.matchAll(/<script\b(?![^>]*\btype=["'](?:speculationrules|application\/json)["'])[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  assert.ok(bodies.length > 0);
  for (const b of bodies) new vm.Script(`(function(){\n${b}\n})`);
});

test("key resolution picks one canonical form", () => {
  assert.deepEqual(resolveSpeciesKey(encodeURIComponent("カワセミ")), { kind: "ok", name: "カワセミ" });
  assert.deepEqual(resolveSpeciesKey("カワセミ"), { kind: "redirect", name: "カワセミ" });
  assert.deepEqual(resolveSpeciesKey(encodeURIComponent("ｶﾜｾﾐ")), { kind: "redirect", name: "カワセミ" });
  assert.equal(resolveSpeciesKey("%E0%A4%A").kind, "invalid");
  assert.equal(resolveSpeciesKey(encodeURIComponent("不明")).kind, "invalid");
  const r = resolveSpeciesKey("alternanthera-philoxeroides");
  assert.equal(r.kind, "redirect");
});

test("worker route: flag gate, 404 without public records, redirects, 200 with records", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT, asset_count INTEGER DEFAULT 0, public_area_label TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, taxon_label TEXT, note TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT);
  `);
  const ins = sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, public_area_label) VALUES (?,?,?,?,?)");
  const own = sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, visibility) VALUES (?,?,?)");
  ins.run("s-1", "34.70,137.70", "2026-11-01T01:00:00Z", "カワセミ", "テスト市"); own.run("s-1", "u1", "public");
  ins.run("s-2", "34.71,137.71", "2026-11-02T01:00:00Z", "カワセミ", "テスト市"); own.run("s-2", "u1", "public");
  ins.run("s-3", "34.70,137.70", "2026-11-03T01:00:00Z", "ヒミツ", "テスト市"); own.run("s-3", "u1", "private");
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async run() { return { meta: { changes: 0 } }; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt;
    },
  } as unknown as Env["OBS_DB"];
  const base = { ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db } as unknown as Env;
  const on = { ...base, ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ SPECIES_SURFACE_V1_ENABLED: { state: "all" } }) } as unknown as Env;
  const get = (path: string, env: Env) => worker.fetch(new Request("https://zukan.earth" + path, { redirect: "manual" }), env);
  const enc = encodeURIComponent;

  const off = await get(`/ja/species/${enc("カワセミ")}`, base);
  assert.notEqual(off.headers.get("x-ikimon-cloudflare-native"), "species-surface-v1");

  const ok = await get(`/ja/species/${enc("カワセミ")}`, on);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-ikimon-cloudflare-native"), "species-surface-v1");
  const html = await ok.text();
  assert.match(html, /data-species-surface="カワセミ"/);
  assert.match(html, /記録 <span class="iv-nb">2件/);

  assert.equal((await get(`/ja/species/${enc("ヒミツ")}`, on)).status, 404);
  assert.equal((await get(`/ja/species/${enc("いない種")}`, on)).status, 404);
  assert.equal((await get(`/ja/species/${enc("不明")}`, on)).status, 404);

  const redirect = await get(`/ja/species/${enc("ｶﾜｾﾐ")}`, on);
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), `/ja/species/${enc("カワセミ")}`);

  const en = await get(`/en/species/${enc("カワセミ")}`, on);
  assert.equal(en.status, 200);
  assert.match(await en.text(), /data-species-part="basic"/);

  const loaded = await loadSpeciesSurfaceData(db as never, "カワセミ", async () => new Map([["s-1", "/p/a.webp"], ["s-2", "/p/a.webp"]]));
  assert.equal(loaded?.total, 2);
  assert.equal(loaded?.heroUrl, "/p/a.webp");
  assert.equal(loaded?.recent.filter((r) => r.photoUrl).length, 0);
  assert.equal(await loadSpeciesSurfaceData(db as never, "ヒミツ", async () => new Map()), null);
});


test("species surface applies mock structure, dedupes representative/recent, and keeps municipality precision", () => {
  const data = species({
    name: "カタバミ",
    total: 3,
    areas: [{ area: "浜松市", count: 2, photoUrl: "/p/a.webp" }, { area: "磐田市", count: 1, photoUrl: null }],
    recent: [
      { id: "r2", observedAt: "2026-12-18T01:00:00Z", publishedAt: "2026-12-19T01:00:00Z", area: "浜松市", photoUrl: "/p/a.webp", title: "鉢の脇にカタバミの葉が広がっている", mediaKind: "photo" },
      { id: "r3", observedAt: "2026-12-10T01:00:00Z", publishedAt: "2026-12-11T01:00:00Z", area: "浜松市", photoUrl: null, title: "トンネルの入口の足元に黄色い花", mediaKind: "photo" },
    ],
    representative: { id: "r1", observedAt: "2026-12-18T01:00:00Z", publishedAt: "2026-12-19T01:00:00Z", area: "浜松市", photoUrl: "/p/rep.webp", title: "代表の記録", mediaKind: "photo" },
    firstObservedAt: "2026-03-13T01:00:00Z",
    lastObservedAt: "2026-12-18T01:00:00Z",
    family: "カタバミ科",
  });
  const html = renderSpeciesSurfacePage({ data, lang: "ja", authenticated: false, regionAvailable: true });
  assert.match(html, /この種の記録はここまで/);
  assert.match(html, /代表の記録/);
  assert.match(html, /この記録を見る/);
  assert.match(html, /data-species-map="municipality"/);
  assert.match(html, /記録がある範囲（大まか）/);
  assert.match(html, /分布は市区町村の範囲までで表示しています。図も市区町村の単位で描いていて、図の地名は記録がある市区町村です。正確な場所は載せていません。/);
  assert.match(html, /根拠と出典：公開記録から集計しています。件数は、名前が確認できた記録の数です。/);
  assert.match(html, /写真なし/);
  assert.match(html, /カタバミ科/);
  assert.equal((html.match(/data-species-record="r1"/g) ?? []).length, 0);
  assert.equal((html.match(/data-species-record="r2"/g) ?? []).length, 1);
  assert.ok(html.indexOf("この種の記録はここまで") < html.indexOf("data-signup-band"));
  assert.match(html, /記録を残すには、アカウントが必要です/);
  const mapBlock = html.match(/<div class="zk-map"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(mapBlock, /<polygon/);
  assert.doesNotMatch(mapBlock, /<rect/);
});

test("species surface shows only the single record and keeps the absence note in the one-record state", () => {
  const data = species({
    name: "カタバミ",
    total: 1,
    areas: [{ area: "浜松市", count: 1, photoUrl: null }],
    recent: [{ id: "r1", observedAt: "2026-03-13T01:00:00Z", publishedAt: "2026-03-14T01:00:00Z", area: "浜松市", photoUrl: null, title: "株のまわりに葉が広がっている", mediaKind: "photo" }],
    representative: null,
    firstObservedAt: "2026-03-13T00:00:00Z",
    heroUrl: null,
  });
  const html = renderSpeciesSurfacePage({ data, lang: "ja", authenticated: true, regionAvailable: true });
  assert.doesNotMatch(html, /代表の記録/);
  assert.equal((html.match(/data-species-record=/g) ?? []).length, 1);
  assert.match(html, /記録がない場所は、その種がいないことを示しません。/);
  assert.match(html, /この種の記録はここまで/);
  assert.doesNotMatch(html, /data-signup-band/);
});

test("species surface hides the species/place names, distribution and photos for a collection-risk species", () => {
  const secretName = "ヒミツ種";
  const data = species({
    name: secretName,
    total: 3,
    hidden: true,
    areas: [{ area: "浜松市", count: 3, photoUrl: "/p/secret.webp" }],
    recent: [
      { id: "r1", observedAt: "2026-05-02T01:00:00Z", publishedAt: "2026-05-03T01:00:00Z", area: "浜松市", photoUrl: "/p/secret.webp", title: "ヒミツ種の花", mediaKind: "photo" },
      { id: "r2", observedAt: "2026-04-18T01:00:00Z", publishedAt: "2026-04-19T01:00:00Z", area: null, photoUrl: null, title: "つぼみの株の記録", mediaKind: "photo" },
    ],
    representative: null,
    firstObservedAt: "2026-03-30T00:00:00Z",
    heroUrl: null,
  });
  const html = renderSpeciesSurfacePage({ data, lang: "ja", authenticated: false, regionAvailable: true });
  assert.match(html, /この種は、採集のおそれがあるため、記録がある地域と分布は表示していません/);
  assert.match(html, /写真は、種の保護のため公開していません/);
  assert.match(html, /この種の記録はここまで/);
  assert.match(html, /根拠と出典：公開記録から集計しています。件数は、名前が確認できた記録の数です。/);
  assert.doesNotMatch(html, /ヒミツ種/);
  assert.doesNotMatch(html, /浜松市/);
  assert.doesNotMatch(html, /\/p\/secret\.webp/);
  assert.doesNotMatch(html, /data-region-map="1"/);
  assert.doesNotMatch(html, /記録がある地域<\/h2>/);
  assert.doesNotMatch(html, /data-species-area/);
});

test("species surface renders the zero-record state with absence wording and the 案内 closing", () => {
  const data = species({
    name: "ウスベニカタバミ",
    total: 0,
    areas: [],
    cells: [],
    recent: [],
    representative: null,
    firstObservedAt: null,
    lastObservedAt: null,
    heroUrl: null,
    knownTaxon: true,
    guide: "ピンク色の小さな花が目印です。",
  });
  const html = renderSpeciesSurfacePage({ data, lang: "ja", authenticated: false });
  assert.match(html, /この種の、名前が確認できた記録はまだありません（記録 0件）。/);
  assert.match(html, /記録がないことは、その種がいないことを示しません。/);
  assert.match(html, /分類から探す/);
  assert.match(html, /場所から探す/);
  assert.match(html, /この種の案内はここまで/);
  assert.doesNotMatch(html, /この種の記録はここまで/);
  assert.doesNotMatch(html, /data-region-map="1"/);
  assert.ok(html.indexOf("この種の案内はここまで") < html.indexOf("data-signup-band"));
});

test("species loader marks collection-risk records hidden and sanitizes titles without photos or areas", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT, asset_count INTEGER DEFAULT 0, public_area_label TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, taxon_label TEXT, note TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_ready_at TEXT);
    CREATE TABLE record_title_index (observation_id TEXT PRIMARY KEY, custom_title TEXT, signboard_title TEXT, updated_at TEXT);
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL, collection_risk INTEGER DEFAULT 0);
  `);
  sqlite.prepare("INSERT INTO gbif_sensitive_list_versions VALUES ('v1','active')").run();
  sqlite.prepare("INSERT INTO gbif_sensitive_taxa VALUES ('v1', ?, 'coarse', 1)").run("ヒミツ種");
  sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, visibility, taxon_label, note) VALUES ('h1','u1','public','ヒミツ種','ヒミツ種の花')").run();
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, public_area_label) VALUES ('h1','hidden','2026-05-02T01:00:00Z','ヒミツ種',-1,NULL)").run();
  sqlite.prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES ('h1','ヒミツ種の花',NULL,'2026-05-03T00:00:00Z')").run();
  sqlite.prepare("INSERT INTO asset_ledger (asset_id, observation_id, mime, processing_state) VALUES ('a1','h1','image/jpeg','uploaded')").run();
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt;
    },
  } as never;
  const loaded = await loadSpeciesSurfaceData(db, "ヒミツ種", async () => new Map([["h1", "/p/secret.webp"]]));
  assert.equal(loaded?.hidden, true);
  assert.equal(loaded?.heroUrl, null);
  assert.deepEqual(loaded?.areas, []);
  assert.equal(loaded?.recent[0]?.photoUrl, null);
  assert.equal(loaded?.recent[0]?.area, null);
  assert.equal(loaded?.recent[0]?.title, null);
});

test("species loader keeps known zero-record species and rejects unknown names", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT, asset_count INTEGER DEFAULT 0, public_area_label TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, taxon_label TEXT, note TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE species_reader_layers (species_key TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, scientific_name TEXT, taxon_group TEXT, child_text TEXT, parent_text TEXT, teacher_text TEXT, review_status TEXT);
  `);
  sqlite.prepare("INSERT INTO species_reader_layers (species_key, canonical_name, scientific_name, taxon_group, child_text, parent_text, teacher_text, review_status) VALUES ('ウスベニカタバミ','ウスベニカタバミ','Oxalis corymbosa','plant','ピンク色の小さな花が目印です。','p','t','approved')").run();
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt;
    },
  } as never;
  const loaded = await loadSpeciesSurfaceData(db, "ウスベニカタバミ", async () => new Map());
  assert.equal(loaded?.total, 0);
  assert.equal(loaded?.knownTaxon, true);
  assert.equal(loaded?.guide, "ピンク色の小さな花が目印です。");
  assert.equal(await loadSpeciesSurfaceData(db, "いない種", async () => new Map()), null);
});
