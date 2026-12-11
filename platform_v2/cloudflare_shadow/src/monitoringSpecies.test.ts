import assert from "node:assert/strict";
import test from "node:test";
import { type MonitoringDb } from "./monitoringSiteData";
import { loadSpeciesPage, renderSpeciesPage } from "./monitoringSpeciesPage";
import { handleMonitoringRoute } from "./monitoringRoutes";
import { loadMonitoringSiteByPlaceId, type MonitoringSiteDb } from "./monitoringSiteStore";

const PLACE = "plc_98aaae2aa4bd02fa";
const NOW = new Date("2026-11-30T00:00:00Z");
const geometry = { type: "Polygon", coordinates: [[[137.730, 34.812], [137.735, 34.812], [137.730, 34.816], [137.730, 34.812]]] };
const rec = (id: string, at: string, lng: number, lat: number, label: string, key: string | null = null) => ({ observation_id: id, observed_at: at, taxon_label: label, exact_lat: lat, exact_lng: lng, public_area_label: "林の入り口", derivative_key: key });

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

const storeDb: MonitoringSiteDb = {
  prepare(sql: string) {
    return { bind(...binds: unknown[]) { return { async all<T>() { return { results: (storeRows(sql, binds) ?? []) as T[] }; } }; } };
  },
};

const SITE = (await loadMonitoringSiteByPlaceId(storeDb, PLACE))!;

function fake(opts: { records: unknown[]; votes?: Record<string, string[]>; disputes?: string[]; sensitive?: string[] }) {
  const sqls: string[] = [];
  const db: MonitoringDb = {
    prepare(sql: string) {
      sqls.push(sql);
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              const store = storeRows(sql, binds);
              if (store) results = store;
              else if (sql.includes("FROM place_boundaries")) results = [];
              else if (sql.includes("production_import_area_polygon_readmodel")) results = [{ field_id: SITE.siteId, entity_key: null, geometry_json: JSON.stringify(geometry) }];
              else if (sql.includes("readmodel_public_observations")) results = opts.records;
              else if (sql.includes("FROM observation_identifications")) results = Object.entries(opts.votes ?? {}).filter(([id]) => binds.includes(id)).flatMap(([id, names]) => names.map((n, i) => ({ occurrence_id: id, actor_user_id: `u${i}`, proposed_name: n })));
              else if (sql.includes("observation_identification_disputes")) results = (opts.disputes ?? []).filter((id) => binds.includes(id)).map((id) => ({ occurrence_id: id }));
              else if (sql.includes("gbif_sensitive_taxa")) results = (opts.sensitive ?? []).map((name_key) => ({ name_key }));
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
  return { db, sqls };
}
const two = (n: string) => [n, n];

test("evidence lists only in-range confirmed records of that taxon, newest first, same photo once", async () => {
  const { db, sqls } = fake({
    records: [
      rec("a1", "2026-09-30T00:00:00Z", 137.731, 34.8125, "シジュウカラ", "derived/a.jpg"),
      rec("a22", "2026-11-21T00:00:00Z", 137.7312, 34.8126, "シジュウカラ", "derived/a.jpg"),
      rec("a333", "2026-10-18T00:00:00Z", 137.7345, 34.8155, "シジュウカラ", "derived/c.jpg"),
      rec("a4444", "2026-10-01T00:00:00Z", 137.731, 34.813, "シジュウカラ", "derived/d.jpg"),
      rec("a55555", "2026-10-02T00:00:00Z", 137.731, 34.8128, "シジュウカラ", "derived/e.jpg"),
      rec("b6", "2026-10-03T00:00:00Z", 137.731, 34.8127, "ヒヨドリ", "derived/f.jpg"),
    ],
    votes: { a1: two("シジュウカラ"), a22: two("シジュウカラ"), a333: two("シジュウカラ"), a4444: two("シジュウカラ"), a55555: ["シジュウカラ"], b6: two("ヒヨドリ") },
    disputes: ["a4444"],
  });
  const data = await loadSpeciesPage(db, SITE, "シジュウカラ", NOW);
  assert.ok(data);
  assert.deepEqual(data!.evidence.map((e) => e.observationId), ["a22", "a1"]);
  const photos = data!.evidence.map((e) => e.photo).filter(Boolean);
  assert.equal(new Set(photos).size, photos.length);
  assert.equal(photos.length, 1);
  const q = sqls.find((s) => s.includes("readmodel_public_observations"))!;
  assert.match(q, /visibility = 'public'/);
  assert.match(q, /risk_lane <> 'normal'/);
  assert.match(q, /withdrawal_status/);
  const html = renderSpeciesPage({ site: SITE, taxonKey: "シジュウカラ", data, lang: "ja", authenticated: true });
  assert.match(html, /根拠の記録は2件あります/);
  assert.match(html, /2026年9月30日/);
  assert.match(html, /2026年11月21日/);
  assert.match(html, /林の入り口/);
  assert.ok(!html.includes("34.8125") && !html.includes("137.731"));
  assert.ok(!html.includes("ヒヨドリ"));
  const srcs = [...html.matchAll(/<div class="ms-evimg"><img src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(srcs).size, srcs.length);
});

test("rare species shows name and dates but no area label, location or photo", async () => {
  const { db } = fake({ records: [rec("r1", "2026-10-05T00:00:00Z", 137.7311, 34.8127, "ヤマトサンショウウオ", "derived/r.jpg")], votes: { r1: two("ヤマトサンショウウオ") }, sensitive: ["ヤマトサンショウウオ"] });
  const data = await loadSpeciesPage(db, SITE, "ヤマトサンショウウオ", NOW);
  assert.equal(data!.locationHidden, true);
  const html = renderSpeciesPage({ site: SITE, taxonKey: "ヤマトサンショウウオ", data, lang: "ja", authenticated: true });
  assert.match(html, /ヤマトサンショウウオ/);
  assert.match(html, /場所は表示しません/);
  assert.ok(!html.includes("林の入り口") && !html.includes("derived/r.jpg") && !html.includes("34.8127") && !html.includes("137.7311"));
});

test("unknown or unconfirmed taxon renders an empty state without invented counts", async () => {
  const { db } = fake({ records: [rec("u1", "2026-10-05T00:00:00Z", 137.731, 34.8127, "ヒノキ")], votes: { u1: ["ヒノキ"] } });
  const data = await loadSpeciesPage(db, SITE, "ヒノキ", NOW);
  assert.equal(data, null);
  const html = renderSpeciesPage({ site: SITE, taxonKey: "ヒノキ", data, lang: "ja", authenticated: false });
  assert.match(html, /data-ms-empty="evidence"/);
  assert.ok(!/根拠の記録は\d+件/.test(html));
  assert.equal(await loadSpeciesPage(null, SITE, "ヒノキ", NOW), null);
});

test("route: allowlisted viewer gets 200 at 375-safe markup, others get 404", async () => {
  const { db } = fake({ records: [rec("a1", "2026-09-30T00:00:00Z", 137.731, 34.8125, "シジュウカラ")], votes: { a1: two("シジュウカラ") } });
  const env = { ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ MONITORING_V1_ENABLED: { state: "allowlist", allowlist: ["user_69bc926c2eca4"], expiresOn: "2026-12-31", removeBy: "2027-01-07" } }) };
  const path = `/ja/sites/${SITE.siteId}/species/${encodeURIComponent("シジュウカラ")}`;
  const call = (userId: string | null) => handleMonitoringRoute(new Request(`https://zukan.earth${path}`), `/sites/${SITE.siteId}/species/${encodeURIComponent("シジュウカラ")}`, {
    env, now: NOW, obsDb: db, headers: () => ({}), readSession: async () => (userId ? { userId, roleName: "member" } : null),
  });
  const ok = await call("user_69bc926c2eca4");
  assert.equal(ok!.status, 200);
  const html = await ok!.text();
  assert.match(html, /data-monitoring-species="シジュウカラ"/);
  assert.equal((await call("someone_else"))!.status, 404);
  assert.equal((await call(null))!.status, 404);
});
