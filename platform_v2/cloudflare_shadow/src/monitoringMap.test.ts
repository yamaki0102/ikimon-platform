import assert from "node:assert/strict";
import test from "node:test";
import { MONITORING_GUIDE_CLIENT_JS } from "../../src/monitoringGuideClient";
import { renderMapExplorerV2Document } from "../../src/ui/mapExplorerV2";
import { handleMonitoringMapApi, MONITORING_MAP_API_PATH } from "./monitoringMapApi";
import type { MonitoringDb } from "./monitoringSiteData";
import { loadMonitoringSiteByPlaceId } from "./monitoringSiteStore";

const PLACE = "plc_98aaae2aa4bd02fa";
const OWNER = "user_69bc926c2eca4";
const NOW = new Date("2026-11-30T00:00:00Z");
const geometry = { type: "Polygon", coordinates: [[[137.730, 34.812], [137.735, 34.812], [137.730, 34.816], [137.730, 34.812]]] };
const rollout = (state: string, allow: string[]) => JSON.stringify({ MONITORING_V1_ENABLED: { state, allowlist: allow, expiresOn: "2026-12-31", removeBy: "2027-01-07" } });
const rec = (lng: number, lat: number, label: string | null) => ({ taxon_label: label, exact_lat: lat, exact_lng: lng });

const storeRows = (sql: string, binds: unknown[]): unknown[] | null => {
  if (sql.includes("FROM place_monitoring_settings s")) return binds[0] === PLACE ? [{ place_id: PLACE, canonical_name: "連理", allow_baseline_from_first_shot: 0 }] : [];
  if (sql.includes("FROM place_monitoring_settings")) return binds.length === 0 || binds[0] === PLACE ? [{ place_id: PLACE }] : [];
  if (sql.includes("FROM place_areas")) return [{ area_id: "pla_1" }];
  if (sql.includes("FROM monitoring_points")) return [
    { point_id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
    { point_id: "p2", label: "畑の縁", lat: null, lng: null, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
  ];
  return null;
};

const storeDb = (): MonitoringDb => ({
  prepare(sql: string) {
    return { bind(...binds: unknown[]) { return { async all<T>() { return { results: (storeRows(sql, binds) ?? []) as T[] }; } }; } };
  },
}) as unknown as MonitoringDb;

const SITE = (await loadMonitoringSiteByPlaceId(storeDb(), PLACE))!;

function fake(records: unknown[], sensitive: string[] = [], withBoundary = true): MonitoringDb {
  return {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              const store = storeRows(sql, binds);
              if (store) results = store;
              else if (sql.includes("production_import_area_polygon_readmodel")) results = withBoundary ? [{ field_id: PLACE, entity_key: null, geometry_json: JSON.stringify(geometry) }] : [];
              else if (sql.includes("readmodel_public_observations")) results = records;
              else if (sql.includes("gbif_sensitive_taxa")) results = sensitive.map((name_key) => ({ name_key }));
              return { results: results as T[] };
            },
          };
        },
      };
    },
  } as MonitoringDb;
}

const call = (userId: string | null, state = "allowlist", db: MonitoringDb | null = fake([]), method = "GET") =>
  handleMonitoringMapApi(new Request(`https://example.invalid${MONITORING_MAP_API_PATH}`, { method }), MONITORING_MAP_API_PATH, {
    env: { ZUKAN_FEATURE_ROLLOUTS: rollout(state, [OWNER]) },
    readSession: async () => (userId ? { userId } : null),
    obsDb: db,
    now: NOW,
  });

test("api: switch off, outsider and anonymous get 404", async () => {
  assert.equal((await call(OWNER, "off"))?.status, 404);
  assert.equal((await call("user_other"))?.status, 404);
  assert.equal((await call(null))?.status, 404);
});

test("api: other path or method is not handled", async () => {
  assert.equal(await handleMonitoringMapApi(new Request("https://example.invalid/x"), "/x", { env: {}, readSession: async () => null }), null);
  assert.equal(await call(OWNER, "allowlist", fake([]), "POST"), null);
});

test("api: owner gets boundary, only positioned points, in-range record count only (no coordinates), sensitive dropped", async () => {
  const db = fake(
    [rec(137.7311234, 34.8125678, "アジサイ"), rec(137.7311239, 34.8125671, "アジサイ"), rec(137.7345, 34.8155, "外"), rec(137.7312, 34.8128, "希少種"), rec(137.7315, 34.8131, null)],
    ["希少種"],
  );
  const res = await call(OWNER, "allowlist", db);
  assert.equal(res?.status, 200);
  const text = await res!.text();
  const body = JSON.parse(text) as { sites: { siteId: string; boundary: unknown; points: { id: string; lat: number }[]; recordCount: number; recordsCapped: boolean; records?: unknown }[] };
  assert.equal(body.sites.length, 1);
  const s = body.sites[0]!;
  assert.equal(s.siteId, SITE.siteId);
  assert.ok(s.boundary);
  assert.deepEqual(s.points.map((p) => p.id), ["p1"]);
  assert.equal(s.recordCount, 3);
  assert.equal(s.recordsCapped, false);
  assert.equal(s.records, undefined);
  assert.ok(!text.includes("34.8125678") && !text.includes("137.7311"));
});

test("api: missing boundary still yields a point-only site, and no db yields 404", async () => {
  const res = await call(OWNER, "allowlist", fake([], [], false));
  const body = (await res!.json()) as { sites: { boundary: unknown; points: unknown[]; recordCount: number }[] };
  assert.equal(body.sites[0]!.boundary, null);
  assert.equal(body.sites[0]!.points.length, 1);
  assert.equal(body.sites[0]!.recordCount, 0);
  assert.equal((await call(OWNER, "allowlist", null))?.status, 404);
});

const guide = new Function(`${MONITORING_GUIDE_CLIENT_JS}; return MZG;`)() as {
  dist(a: number, b: number, c: number, d: number): number;
  bearing(a: number, b: number, c: number, d: number): number;
  rel(b: number, h: number | null): number | null;
  fmt(m: number): string;
  minutes(m: number): number;
  dirWord(r: number | null): string;
};

test("guide: distance, bearing, relative direction", () => {
  const d = guide.dist(34.8, 137.7, 34.8, 137.7 + 0.0027);
  assert.ok(d > 240 && d < 260, String(d));
  assert.ok(Math.abs(guide.bearing(34.8, 137.7, 34.81, 137.7)) < 0.01);
  assert.ok(Math.abs(guide.bearing(34.8, 137.7, 34.8, 137.71) - 90) < 0.5);
  assert.equal(guide.rel(10, 350), 20);
  assert.equal(guide.rel(350, 10), -20);
  assert.equal(guide.rel(90, null), null);
});

test("guide: no heading means distance only, wording", () => {
  assert.equal(guide.dirWord(null), "");
  assert.equal(guide.dirWord(0), "正面");
  assert.equal(guide.dirWord(45), "右前");
  assert.equal(guide.dirWord(-90), "左");
  assert.equal(guide.dirWord(180), "後ろ");
  assert.equal(guide.fmt(240), "240m");
  assert.equal(guide.fmt(1500), "1.5km");
  assert.equal(guide.minutes(240), 3);
  assert.equal(guide.minutes(5), 1);
});

test("guide: iPhone permission asked from a tap, absolute-heading only, no escaped quotes", () => {
  assert.match(MONITORING_GUIDE_CLIENT_JS, /requestPermission/);
  assert.match(MONITORING_GUIDE_CLIENT_JS, /webkitCompassHeading/);
  assert.match(MONITORING_GUIDE_CLIENT_JS, /e\.absolute === true/);
  assert.doesNotMatch(MONITORING_GUIDE_CLIENT_JS, /\\'/);
});

const base = { lang: "ja" as const, authenticated: true, basePath: "" };

test("map page: layer is off by default and wired only when api is given", () => {
  const off = renderMapExplorerV2Document(base);
  assert.match(off, /"monitoringMapApi":null/);
  assert.match(off, /id="zv2-mz-chips"[^>]*hidden/);
  assert.match(off, /id="zv2-mz-card"[^>]*hidden/);
  const on = renderMapExplorerV2Document({ ...base, monitoringMapApi: MONITORING_MAP_API_PATH });
  assert.match(on, /"monitoringMapApi":"\/api\/v1\/monitoring\/map-sites"/);
  for (const needle of ["zv2-mz-range-line", "zv2-mz-pt", "data-zv2-mz", "範囲", "重なりポイント", "ここへ行く", "向きが分からない", "zv2-bnd-line"]) assert.ok(on.includes(needle), needle);
  assert.match(on, /if \(!CFG\.monitoringMapApi \|\| MZ\.loaded\) return;/);
  assert.match(on, /if \(!d \|\| !Array\.isArray\(d\.sites\) \|\| d\.sites\.length === 0\) return;/);
});

test("map page: unset points never reach the client (api filters, page has no coordinates)", () => {
  const on = renderMapExplorerV2Document({ ...base, monitoringMapApi: MONITORING_MAP_API_PATH });
  assert.ok(!on.includes(SITE.siteId));
  assert.ok(!on.includes("畑の縁"));
  assert.ok(!on.includes("小川の橋"));
});

test("map page: site chips sit above topbar, outside mapwrap, and show only when a site is in view", () => {
  const on = renderMapExplorerV2Document({ ...base, monitoringMapApi: MONITORING_MAP_API_PATH });
  assert.match(on, /\.zv2-mz-chips\{[^}]*z-index:22[^}]*pointer-events:auto/);
  assert.ok(on.indexOf('id="zv2-mz-chips"') > on.indexOf('id="zv2-mz-card"'));
  assert.match(on, /id="zv2-mz-card"[^>]*><\/div>\s*<\/div>\s*<div class="zv2-mz-chips"/);
  assert.match(on, /function mzVisibleSite\(\)/);
  assert.match(on, /map\.on\('moveend', function \(\) \{\s*mzRenderChips\(\);/);
  assert.match(on, /zv2-mz-site/);
  assert.match(on, /vis\.label/);
});

test("map page: no grid-snapped record dots or record chip; count goes into the site label; points drawn on top", () => {
  const on = renderMapExplorerV2Document({ ...base, monitoringMapApi: MONITORING_MAP_API_PATH });
  for (const gone of ["zv2-mz-rec", "records: true", "'Records'"]) assert.ok(!on.includes(gone), gone);
  assert.match(on, /vis\.recordCount/);
  assert.match(on, /記録' \+ rcN/);
  assert.match(on, /m\.moveLayer\(id\)/);
});

test("place boundary: the verified higher-confidence polygon wins over an approximate import circle", async () => {
  const { loadPlaceBoundaries } = await import("./placeBoundary");
  let sql = "";
  const db = { prepare(q: string) { sql ||= q; return { bind() { return { async all() { return { results: [] }; } }; } }; } };
  await loadPlaceBoundaries(db as never, ["plc_x"]);
  assert.match(sql, /ORDER BY is_primary DESC, COALESCE\(confidence, 0\) DESC, boundary_version DESC/);
});
