import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";
import * as regionFlag from "./flags/REGION_SURFACE_V1_ENABLED";
import { renderRegionInvasivePage } from "./invasiveMapV1";
import { renderPlaceV3 } from "./placeDetailV3";
import { loadPlaceRegionArea, loadRegionSurfaceData, regionKeyFromLabel, regionSurfaceHasContent, renderRegionSpeciesListPage, renderRegionSurfacePage, type RegionSurfaceData } from "./regionSurfaceV1";

const sample = (over: Partial<RegionSurfaceData> = {}): RegionSurfaceData => ({
  area: "テスト市",
  recordTotal: 6,
  species: [
    { name: "カワセミ", group: "bird", records: 3, lastObservationId: "o1", photoUrl: "/p/1.webp", invasiveSlug: null },
    { name: "アオサギ", group: "bird", records: 2, lastObservationId: "o2", photoUrl: "/p/1.webp", invasiveSlug: null },
    { name: "ナガエツルノゲイトウ", group: "plant", records: 1, lastObservationId: "o3", photoUrl: null, invasiveSlug: "alternanthera-philoxeroides" },
  ],
  places: [],
  placeTotal: 0,
  events: [],
  eventTotal: 0,
  ...over,
});

test("region page shows a recent-records photo strip and photo backgrounds on purpose cards when photos exist", () => {
  const html = renderRegionSurfacePage({
    data: sample({
      recentPhotos: [
        { id: "o9", photoUrl: "/p/9.webp", label: "カワセミ" },
        { id: "o8", photoUrl: "/p/8.webp", label: null },
      ],
      categories: { total: 3, primaryTotal: 3, pending: 0, entries: [{ id: "nature", count: 2 }, { id: "play", count: 1 }] },
    }),
    lang: "ja",
    authenticated: false,
  });
  assert.match(html, /data-region-recent-photos="1"/);
  assert.match(html, /\/ja\/observations\/o9/);
  assert.match(html, /\/p\/9\.webp/);
  assert.match(html, /class="pc-feat pc-feat-photo"/);
  assert.match(html, /class="pc-cat pc-cat-photo"/);
});

test("region page omits the photo strip and keeps plain purpose cards when no photos exist", () => {
  const html = renderRegionSurfacePage({
    data: sample({ species: [], categories: { total: 1, pending: 0, entries: [{ id: "nature", count: 1 }] } as never }),
    lang: "ja",
    authenticated: false,
  });
  assert.doesNotMatch(html, /data-region-recent-photos="1"/);
  assert.doesNotMatch(html, /class="[^"]*pc-feat-photo/);
  assert.doesNotMatch(html, /class="[^"]*pc-cat-photo/);
});

test("flag definition", () => {
  assert.equal(regionFlag.flag, "REGION_SURFACE_V1_ENABLED");
  assert.ok(PROTOTYPE_FLAGS.some((f) => f.flag === "REGION_SURFACE_V1_ENABLED"));
});

test("region page shows only shelves with content, omits species/absence/invasive, and links to species list at the end", () => {
  const html = renderRegionSurfacePage({ data: sample(), lang: "ja", authenticated: true, invasiveAvailable: true });
  assert.doesNotMatch(html, /data-region-shelf="bio"/);
  assert.doesNotMatch(html, /data-region-shelf="places"/);
  assert.doesNotMatch(html, /記録がない場所は、その種がいないことを示しません。/);
  assert.doesNotMatch(html, /data-absence-note/);
  assert.doesNotMatch(html, /data-region-shelf="events"/);
  assert.doesNotMatch(html, /data-region-invasive/);
  assert.doesNotMatch(html, /この地域の記録|記録された種/);
  assert.match(html, /data-region-guide="1"/);
  assert.match(html, /data-region-species-link="1" href="\/ja\/regions\/%E3%83%86%E3%82%B9%E3%83%88%E5%B8%82\/species"/);
  assert.match(html, /この地域で記録された生きもの（3種）/);
  assert.doesNotMatch(html, /店<|人<small/);
});

test("region page shelves for places and events appear with real rows", () => {
  const html = renderRegionSurfacePage({
    data: sample({ places: [{ id: "pl1", name: "浅畑川", locality: null, kind: "river" }], placeTotal: 1, events: [{ id: "e1", title: "観察会", startedAt: "2026-12-07T09:00:00Z" }], eventTotal: 1 }),
    lang: "ja", authenticated: false, invasiveAvailable: false,
  });
  assert.match(html, /data-region-shelf="places"/);
  assert.match(html, /data-region-shelf="events"/);
  assert.match(html, /\/ja\/places\/pl1/);
  assert.match(html, /\/ja\/events\/e1\/preview/);
  assert.doesNotMatch(html, /data-region-invasive/);
});

test("species list filters by group and shows the empty state", () => {
  const all = renderRegionSpeciesListPage({ data: sample(), group: null, lang: "ja", authenticated: false });
  assert.match(all, /data-region-chips="1"/);
  assert.equal((all.match(/記録がない場所は、その種がいないことを示しません。/g) ?? []).length, 1);
  assert.match(all, /カワセミ/);
  const plants = renderRegionSpeciesListPage({ data: sample(), group: "plant", lang: "ja", authenticated: false });
  assert.doesNotMatch(plants, /カワセミ/);
  assert.match(plants, /ナガエツルノゲイトウ/);
  const empty = renderRegionSpeciesListPage({ data: sample({ species: [] }), group: null, lang: "ja", authenticated: false });
  assert.match(empty, /data-region-empty="1"/);
  assert.doesNotMatch(empty, /data-absence-note/);
  assert.doesNotMatch(empty, /data-region-chips/);
  assert.equal(regionSurfaceHasContent(sample({ species: [], recordTotal: 0 })), false);
  assert.equal(regionSurfaceHasContent(sample({ species: [], recordTotal: 0, recentPhotos: [{ id: "r1", photoUrl: "https://x/p", label: null }] })), true);
  assert.equal(regionSurfaceHasContent(sample({ species: [], recordTotal: 0, cells: [{ cell: "c1", count: 2 }] })), true);
});

test("worker routes regions only when REGION_SURFACE_V1_ENABLED is on; unknown areas 404", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT, asset_count INTEGER DEFAULT 0, public_area_label TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, taxon_label TEXT, note TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, locality_label TEXT, place_kind TEXT, public_profile_status TEXT, superseded_by_place_id TEXT, municipality TEXT, prefecture TEXT, metadata_json TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT, event_code TEXT, started_at TEXT, field_id TEXT);
  `);
  const ins = sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, public_area_label) VALUES (?,?,?,?,?)");
  const own = sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id) VALUES (?,?)");
  ins.run("w-1", "34.70,137.70", "2026-11-01T01:00:00Z", "カワセミ", "テスト市");
  own.run("w-1", "u1");
  ins.run("w-2", "34.70,137.70", "2026-11-02T01:00:00Z", "不明", "テスト市");
  own.run("w-2", "u1");
  sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?,?,?,?)").run("pl-1", "テスト公園", null, "park", "published", null, "場所だけの市", null, "{}");
  sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?,?,?,?)").run("pl-2", "下書き", null, "park", "draft", null, "場所だけの市", null, "{}");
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
  const on = { ...base, ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" } }) } as unknown as Env;
  const get = (path: string, env: Env) => worker.fetch(new Request("https://zukan.earth" + path), env);
  const enc = encodeURIComponent;

  const off = await get(`/ja/regions/${enc("テスト市")}`, base);
  assert.notEqual(off.headers.get("x-ikimon-cloudflare-native"), "region-surface-v1");

  const page = await get(`/ja/regions/${enc("テスト市")}`, on);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-ikimon-cloudflare-native"), "region-surface-v1");
  const html = await page.text();
  assert.doesNotMatch(html, /data-region-shelf="bio"/);
  assert.match(html, /data-region-species-link="1"/);
  assert.doesNotMatch(html, /data-region-shelf="places"/);

  const list = await get(`/ja/regions/${enc("テスト市")}/species?group=bird`, on);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("x-ikimon-cloudflare-native"), "region-species-v1");

  const placesOnly = await get(`/ja/regions/${enc("場所だけの市")}`, on);
  assert.equal(placesOnly.status, 200);
  const placesHtml = await placesOnly.text();
  assert.match(placesHtml, /data-region-shelf="places"/);
  assert.doesNotMatch(placesHtml, /data-region-shelf="bio"/);
  assert.match(placesHtml, /テスト公園/);
  assert.doesNotMatch(placesHtml, /下書き/);

  const none = await get(`/ja/regions/${enc("記録のない村")}`, on);
  assert.equal(none.status, 404);
});

test("loader tolerates missing places and events tables", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE readmodel_public_observations (observation_id TEXT, observed_at TEXT, taxon_label TEXT, public_area_label TEXT);
    CREATE TABLE observations (observation_id TEXT, visibility TEXT, emergency_hidden INTEGER);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT);
  `);
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...a: unknown[]) { values = a; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt;
    },
  };
  const data = await loadRegionSurfaceData(db, "どこか", async () => new Map());
  assert.equal(regionSurfaceHasContent(data), false);
  sqlite.close();
});

test("region surface reports a counts read failure instead of showing zero counts", async () => {
  const db = {
    prepare(query: string) {
      const stmt = {
        bind() { return stmt; },
        async first<T>(): Promise<T | null> {
          if (query.includes("FROM places WHERE")) throw new Error("forced count failure");
          return null;
        },
        async all<T>() {
          if (query.includes("taxon_label AS label, COUNT(*)")) throw new Error("forced count failure");
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
  };
  const data = await loadRegionSurfaceData(db as never, "テスト市", async () => new Map<string, string>());
  assert.equal(data.countsFailed, true);
  const html = renderRegionSurfacePage({ data, lang: "ja", authenticated: false });
  assert.match(html, /data-region-counts-failed="1"/);
  assert.match(html, /件数を読み込めませんでした/);
  assert.doesNotMatch(html, /<b>0<\/b>/);
  assert.doesNotMatch(html, /0件/);
});

test("region map card only when cells exist", () => {
  const withCells = renderRegionSurfacePage({ data: sample({ cells: [{ cell: "34.70,137.70", count: 3 }, { cell: "34.71,137.72", count: 1 }] }), lang: "ja", authenticated: false });
  assert.match(withCells, /data-region-map="1"/);
  assert.match(withCells, /class="iv-col rs-col rs-wide"/);
  const without = renderRegionSurfacePage({ data: sample(), lang: "ja", authenticated: false });
  assert.doesNotMatch(without, /data-region-map|class="iv-col rs-col rs-wide"/);
});

test("species list links back to the region", () => {
  const html = renderRegionSpeciesListPage({ data: sample(), group: null, lang: "ja", authenticated: false });
  assert.match(html, /href="\/ja\/regions\/%E3%83%86%E3%82%B9%E3%83%88%E5%B8%82"/);
});

test("invasive region page links to region only when regionHref given", () => {
  const on = renderRegionInvasivePage({ area: "テスト市", records: [], lang: "ja", authenticated: false, regionHref: "/ja/regions/x" });
  assert.match(on, /data-region-back="1" href="\/ja\/regions\/x"/);
  const off = renderRegionInvasivePage({ area: "テスト市", records: [], lang: "ja", authenticated: false });
  assert.doesNotMatch(off, /data-region-back/);
});

test("region key normalization and place fallback from locality/metadata", async () => {
  assert.equal(regionKeyFromLabel("静岡県浜松市"), "浜松市");
  assert.equal(regionKeyFromLabel("浜松市中央区"), "浜松市");
  assert.equal(regionKeyFromLabel("静岡県浜松市中央区"), "浜松市");
  assert.equal(regionKeyFromLabel("北海道札幌市"), "札幌市");
  assert.equal(regionKeyFromLabel("東京都千代田区"), "千代田区");
  assert.equal(regionKeyFromLabel("静岡県"), "静岡県");
  assert.equal(regionKeyFromLabel("  "), null);
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE places (place_id TEXT, public_profile_status TEXT, superseded_by_place_id TEXT, municipality TEXT, prefecture TEXT, locality_label TEXT, metadata_json TEXT, canonical_name TEXT, place_kind TEXT)");
  sqlite.exec("CREATE TABLE readmodel_public_observations (observation_id TEXT, public_area_label TEXT, taxon_label TEXT)");
  sqlite.exec("CREATE TABLE observations (observation_id TEXT, visibility TEXT, emergency_hidden INTEGER)");
  sqlite.exec("CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT)");
  const ins = sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?,?,?,?)");
  ins.run("p1", "published", null, null, null, "静岡県浜松市", "{}", "a", "park");
  ins.run("p2", "published", null, null, null, null, '{"municipality":"浜松市"}', "b", "park");
  ins.run("p3", "published", null, null, null, "静岡県浜松市中央区", "not json", "c", "park");
  ins.run("p4", "published", null, null, null, "静岡県静岡市", "{}", "d", "park");
  ins.run("p5", "draft", null, null, null, "静岡県浜松市", "{}", "e", "park");
  const db = { prepare(q: string) { let v: unknown[] = []; const st = { bind(...a: unknown[]) { v = a; return st; }, async first<T>() { return (sqlite.prepare(q).get(...(v as never[])) as T | undefined) ?? null; }, async all<T>() { return { results: sqlite.prepare(q).all(...(v as never[])) as T[] }; } }; return st; } };
  const norm = (x: string) => x;
  assert.equal(await loadPlaceRegionArea(db as never, "p1", norm), "浜松市");
  assert.equal(await loadPlaceRegionArea(db as never, "p2", norm), "浜松市");
  assert.equal(await loadPlaceRegionArea(db as never, "p3", norm), "浜松市");
  assert.equal(await loadPlaceRegionArea(db as never, "p5", norm), null);
  const data = await loadRegionSurfaceData(db, "浜松市", async () => new Map());
  assert.equal(data.placeTotal, 3);
  assert.deepEqual(data.places.map((p) => p.id).sort(), ["p1", "p2", "p3"]);
  sqlite.close();
});

test("place region lookup: published only, empty municipality yields null; place v3 link by input", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE places (place_id TEXT, public_profile_status TEXT, superseded_by_place_id TEXT, municipality TEXT, locality_label TEXT, metadata_json TEXT)");
  sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?)").run("a", "published", null, "テスト市", null, "{}");
  sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?)").run("b", "draft", null, "テスト市", null, "{}");
  sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,?,?)").run("c", "published", null, "", null, "{}");
  const db = { prepare(q: string) { let v: unknown[] = []; const st = { bind(...a: unknown[]) { v = a; return st; }, async first<T>() { return (sqlite.prepare(q).get(...(v as never[])) as T | undefined) ?? null; }, async all<T>() { return { results: [] as T[] }; } }; return st; } };
  const norm = (x: string) => x;
  assert.equal(await loadPlaceRegionArea(db as never, "a", norm), "テスト市");
  assert.equal(await loadPlaceRegionArea(db as never, "b", norm), null);
  assert.equal(await loadPlaceRegionArea(db as never, "c", norm), null);
  assert.equal(await loadPlaceRegionArea(db as never, "zz", norm), null);
  const base = { lang: "ja", prefix: "/ja", canonicalPlaceId: "a", name: "n", localName: null, locality: "", hasRecords: false, suppressed: false, shownCount: 0, startYear: "", latestLabel: null, records: [], photoUrls: [], recordHref: "/r", allRecordsHref: "/a", backHref: "/b", backLabel: "b", shareLabel: "s", copiedLabel: "c", shareTitle: "t", saveHtml: "", moreLabel: "m", moreHref: "#", mapHref: "/ja/map", externalMapHref: "", externalMapLabel: "", stewardIntro: null, events: [], steward: null, nearby: [], now: new Date() };
  assert.match(renderPlaceV3({ ...base, regionLink: { href: "/ja/regions/x", label: "xの地域ページ" } }), /data-pv3-region href="\/ja\/regions\/x"/);
  assert.doesNotMatch(renderPlaceV3(base), /data-pv3-region/);
});

test("region pages carry SEO head tags", () => {
  const d = sample({ placeTotal: 2 });
  const ja = renderRegionSurfacePage({ data: d, lang: "ja", authenticated: false, origin: "https://zukan.earth" });
  assert.match(ja, /<title>テスト市の場所 \| ZUKAN<\/title>/);
  assert.match(ja, /<meta name="description" content="テスト市の地域ページ。場所2か所/);
  assert.match(ja, /<link rel="canonical" href="https:\/\/zukan\.earth\/ja\/regions\/%E3%83%86%E3%82%B9%E3%83%88%E5%B8%82" \/>/);
  assert.match(ja, /hreflang="en" href="https:\/\/zukan\.earth\/en\/regions\//);
  assert.match(ja, /hreflang="x-default" href="https:\/\/zukan\.earth\/ja\/regions\//);
  assert.match(ja, /property="og:image" content="https:\/\/zukan\.earth\/p\/1\.webp"/);
  assert.match(ja, /property="og:url"/);
  const en = renderRegionSurfacePage({ data: d, lang: "en", authenticated: false });
  assert.match(en, /<title>Places in テスト市 \| ZUKAN<\/title>/);
  assert.match(en, /rel="canonical" href="https:\/\/zukan\.earth\/en\/regions\//);
  const noImg = renderRegionSurfacePage({ data: sample({ species: sample().species.map((x) => ({ ...x, photoUrl: null })) }), lang: "ja", authenticated: false });
  assert.doesNotMatch(noImg, /og:image/);
  const list = renderRegionSpeciesListPage({ data: d, group: "bird", lang: "ja", authenticated: false });
  assert.match(list, /<title>テスト市の生きもの一覧 \| ZUKAN<\/title>/);
  assert.match(list, /rel="canonical" href="https:\/\/zukan\.earth\/ja\/regions\/[^"?]+\/species"/);
  const iv = renderRegionInvasivePage({ area: "テスト市", records: [], lang: "ja", authenticated: false });
  assert.match(iv, /<title>テスト市の外来種 \| ZUKAN<\/title>/);
  assert.match(iv, /name="description"/);
  assert.match(iv, /rel="canonical" href="https:\/\/zukan\.earth\/ja\/regions\/[^"]+\/invasive"/);
});

test("invasive species page has SEO head", async () => {
  const { renderInvasiveSpeciesPage } = await import("./invasiveMapV1");
  const { INVASIVE_SEED_ROWS } = await import("./mapInvasive");
  const slug = INVASIVE_SEED_ROWS[0]![2];
  const html = renderInvasiveSpeciesPage({ slug, records: [], lang: "ja", authenticated: false })!;
  assert.match(html, /\(外来種） \| ZUKAN<\/title>|（外来種） \| ZUKAN<\/title>/);
  assert.match(html, new RegExp(`rel="canonical" href="https://zukan\.earth/ja/invasive/${slug}"`));
  assert.match(html, /hreflang="x-default"/);
});

test("external shelf appears only when EXTERNAL_SHELVES_ENABLED is on; ext-only area returns 200", async (t) => {
  const { migratedDb } = await import("./externalAggregation/sqliteDb.testkit");
  const { seedExt } = await import("./externalAggregation/regionShelf.testkit");
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  const base = { ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db } as unknown as Env;
  const rollouts = (extState: string) => JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" }, EXTERNAL_SHELVES_ENABLED: { state: extState } });
  const get = (env: Env) => worker.fetch(new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu"), env);
  const off = await get({ ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts("off") } as unknown as Env);
  assert.equal(off.status, 404);
  const on = await get({ ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts("all") } as unknown as Env);
  assert.equal(on.status, 200);
  const html = await on.text();
  assert.match(html, /data-region-shelf="ext-events"/);
  assert.match(html, /自然観察会/);
  assert.match(html, /市や施設の公開情報/);
  const legacy = await worker.fetch(new Request("https://zukan.earth/ja/regions/" + encodeURIComponent("浜松市") + "/species?group=bird"), { ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts("all") } as unknown as Env, undefined as never);
  assert.equal(legacy.status, 301);
  assert.equal(legacy.headers.get("location"), "/ja/regions/jp/shizuoka/hamamatsu/species?group=bird");
  const oldWard = await worker.fetch(new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/kita"), { ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts("all") } as unknown as Env, undefined as never);
  assert.equal(oldWard.status, 301);
  assert.equal(oldWard.headers.get("location"), "/ja/regions/jp/shizuoka/hamamatsu");
  const otherPref = await worker.fetch(new Request("https://zukan.earth/ja/regions/" + encodeURIComponent("札幌市")), { ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts("all") } as unknown as Env, undefined as never);
  assert.equal(otherPref.status, 404);
});

test("render without ext data has no ext shelf", () => {
  const html = renderRegionSurfacePage({ data: sample(), lang: "ja", authenticated: false });
  assert.doesNotMatch(html, /data-region-shelf="ext-events"/);
  assert.match(html, /記録や場所から集まったものだけ/);
  assert.equal(regionSurfaceHasContent(sample({ species: [], recordTotal: 0, extEvents: [{ event_id: "e", title: "t", starts_at: "2026-12-05T10:00:00+09:00", ends_at: null, all_day: false, venue_name: null, organizer_name: null, url: "https://x/e", source_name: "S", fetched_at: "2026-11-27" }] })), true);
});

test("region page quick nav links to the shelves that exist on the page", () => {
  const html = renderRegionSurfacePage({
    data: sample({
      places: [{ id: "plc_1", name: "あい公園", kind: "park", locality: "静岡県浜松市" }],
      placeTotal: 1,
      jobShelf: { items: [{ job_id: "xj_1", title: "保育士", organizer_name: "浜松市", place_label: "中央区", employment_type: "正職員", pay_text: null, deadline_at: "2026-12-18", source_names: ["S1"], conflicts: [], href: "/ja/regions/jp/shizuoka/hamamatsu/jobs/xj_1" }], total: 1 },
    }),
    lang: "ja",
    authenticated: false,
  });
  assert.match(html, /data-region-quicknav="1"/);
  assert.match(html, /<a class="rs-qchip" href="#rs-jobs">募集 <b>1件<\/b><\/a>/);
  assert.match(html, /<a class="rs-qchip" href="#rs-places">場所 <b>1か所<\/b><\/a>/);
  assert.doesNotMatch(html, /href="#rs-bio"/);
  assert.match(html, /<section data-region-shelf="jobs" id="rs-jobs"/);
  assert.match(html, /<section data-region-shelf="places" id="rs-places"/);
  assert.doesNotMatch(html, /<section data-region-shelf="bio"/);
  assert.match(html, /data-region-species-link="1"/);
  assert.doesNotMatch(html, /href="#rs-events"/);
});

test("city page redesign: title, stats, section order, empty states, and long names", () => {
  const full = renderRegionSurfacePage({
    data: sample({
      area: "浜松市",
      places: [{ id: "p1", name: "佐鳴湖公園", kind: "park", locality: null }],
      placeTotal: 518,
      events: [{ id: "e1", title: "観察会", startedAt: "2026-12-07T09:00:00Z" }],
      eventTotal: 1118,
      jobShelf: { items: [{ job_id: "j1", title: "募集1", organizer_name: "浜松市", place_label: null, employment_type: null, pay_text: null, deadline_at: null, source_names: ["S1"], conflicts: [], href: "/ja/regions/jp/shizuoka/hamamatsu/jobs/j1" }], total: 7 },
      categories: { entries: [{ id: "nature", count: 12 }], total: 12, primaryTotal: 12, pending: 0 },
      townShelf: { items: [{ code: "221350010", name: "中区", records: 10, places: 5 }] },
      season: { month: 12, cards: [], monthCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3] },
    }),
    lang: "ja",
    authenticated: false,
    invasiveAvailable: true,
  });
  assert.match(full, /<title>浜松市の場所・行事・募集 \| ZUKAN<\/title>/);
  assert.doesNotMatch(full, /この地域の記録|記録された種/);
  assert.match(full, /<b>518<\/b><span>この地域の場所<\/span>/);
  assert.match(full, /<b>1118<\/b><span>行事<\/span>/);
  assert.match(full, /<b>7<\/b><span>募集<\/span>/);
  assert.match(full, /<b>1<\/b><span>町<\/span>/);
  assert.doesNotMatch(full, /data-region-shelf="calendar"|data-region-shelf="season"|data-region-shelf="bio"|data-region-invasive/);
  const order = [
    full.indexOf('data-region-shelf="categories"'),
    full.indexOf('data-region-shelf="towns"'),
    full.indexOf('data-region-shelf="events"'),
    full.indexOf('data-region-shelf="jobs"'),
    full.indexOf('data-region-shelf="places"'),
    full.indexOf('data-region-species-link="1"'),
  ];
  assert.ok(order.every((i) => i > 0), `all sections present: ${JSON.stringify(order)}`);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1]! < order[i]!, `order ${i - 1} < ${i}`);

  const empty = renderRegionSurfacePage({
    data: { area: "とても長い名前の市町村テスト地域", recordTotal: 0, species: [], places: [], placeTotal: 0, events: [], eventTotal: 0 },
    lang: "ja",
    authenticated: false,
  });
  assert.match(empty, /<title>とても長い名前の市町村テスト地域 \| ZUKAN<\/title>/);
  assert.match(empty, /data-region-first-step="1"/);
  assert.match(empty, /overflow-wrap:anywhere/);
  assert.doesNotMatch(empty, /data-region-shelf=/);
  assert.doesNotMatch(empty, /data-region-species-link/);
});

test("region page bottom nav highlights regions and offers no profile tab", () => {
  const html = renderRegionSurfacePage({ data: sample(), lang: "ja", authenticated: true, displayName: "確認用" });
  assert.match(html, /<a class="zt-nav-item" href="\/ja\/regions" aria-current="page">/);
  assert.doesNotMatch(html, /<a class="zt-nav-item" href="\/ja\/profile">/);
  assert.match(html, /<a class="zt-me" href="\/ja\/profile"><span class="zt-avatar" aria-hidden="true">確<\/span>/);
});

test("region loader orders places by kana reading, keeps public summary, and uses only the place's own record photo", async (t) => {
  const { migratedDb } = await import("./externalAggregation/sqliteDb.testkit");
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const place = sqlite.prepare(
    "INSERT INTO places (place_id, canonical_name, canonical_name_normalized, locality_label, place_kind, public_profile_status, superseded_by_place_id, public_summary, municipality) VALUES (?,?,?,?,?,?,?,?,?)",
  );
  place.run("p-renri", "連理の木の下で", "れんりのきのしたで", "静岡県浜松市浜名区都田町", "park", "published", null, "農園とレストランと洋菓子店と認可保育園が、ひとつの敷地に集まった場所です。", "浜松市");
  place.run("p-miyako", "都田川", "みやこだがわ", "静岡県浜松市", "river", "published", null, null, "浜松市");
  place.run("p-sanaru", "佐鳴湖公園", "さなるここうえん", "静岡県浜松市", "park", "published", null, "湖のまわりを歩ける公園です。", "浜松市");
  place.run("p-ryuyo", "竜洋昆虫自然観察公園", "りゅうようこんちゅうしぜんかんさつこうえん", "静岡県浜松市", "park", "published", null, "昆虫の展示と、野外の観察池がある公園です。", "浜松市");
  place.run("p-hama", "浜松城公園", "はままつじょうこうえん", "静岡県浜松市", "park", "published", null, "浜松城のある公園です。", "浜松市");
  sqlite.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, public_cell, visibility) VALUES (?,?,?,?,?,?,?)")
    .run("o-renri", "d-renri", "u1", "2026-12-19T01:00:00Z", "カエデ", "c1", "public");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, public_area_label) VALUES (?,?,?,?,?,?)")
    .run("o-renri", "c1", "2026-12-19T01:00:00Z", "カエデ", 1, "浜松市");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, membership_state, derivation_source, public_precision, calculation_version) VALUES (?,?,?,?,?,?,?,?)")
    .run("m-renri", "o-renri", "p-renri", "observation", "confirmed", "manual", "place", "v1");
  const data = await loadRegionSurfaceData(db, "浜松市", async (ids) => new Map(ids.filter((id) => id === "o-renri").map((id) => [id, "/media/renri.webp"])));
  assert.deepEqual(data.places.map((p) => p.name), ["佐鳴湖公園", "浜松城公園", "都田川", "竜洋昆虫自然観察公園", "連理の木の下で"]);
  assert.equal(data.places.find((p) => p.id === "p-renri")?.summary, "農園とレストランと洋菓子店と認可保育園が、ひとつの敷地に集まった場所です。");
  assert.equal(data.places.find((p) => p.id === "p-renri")?.photoUrl, "/media/renri.webp");
  assert.equal(data.places.find((p) => p.id === "p-miyako")?.photoUrl, null);
});
