import assert from "node:assert/strict";
import test from "node:test";
import { listMonitoringSites, loadMonitoringSiteByPlaceId, resolveMonitoringPlaceId, type MonitoringSiteDb } from "./monitoringSiteStore";

type Row = Record<string, unknown>;

function fake(seed: {
  place?: Row | null;
  settings?: Row | null;
  settingsPlaces?: string[];
  areas?: Row[];
  points?: Record<string, Row[]>;
  legacy?: Row[];
}): MonitoringSiteDb {
  return {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              if (sql.includes("FROM place_monitoring_settings s")) results = seed.place && seed.settings && binds[0] === seed.place.place_id ? [{ ...seed.place, ...seed.settings }] : [];
              else if (sql.includes("FROM place_monitoring_settings")) results = (seed.settingsPlaces ?? []).filter((id) => binds.length === 0 || binds[0] === id).map((place_id) => ({ place_id }));
              else if (sql.includes("FROM place_areas")) results = seed.areas ?? [];
              else if (sql.includes("FROM monitoring_points")) results = seed.points?.[String(binds[0])] ?? [];
              else if (sql.includes("FROM monitoring_legacy_site_map")) results = (seed.legacy ?? []).filter((row) => row.legacy_site_id === binds[0]);
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
}

const point = (point_id: string, label: string, over: Row = {}) => ({
  point_id,
  label,
  lat: null,
  lng: null,
  heading_deg: null,
  shot_types_json: '["overview"]',
  reference_observation_ids_json: "{}",
  ...over,
});

test("assembles a site from settings, active areas in seq order, and flat point seq", async () => {
  const db = fake({
    place: { place_id: "plc_renri", canonical_name: "連理" },
    settings: { allow_baseline_from_first_shot: 0 },
    areas: [{ area_id: "pla_1" }, { area_id: "pla_2" }],
    points: {
      pla_1: [point("mpt_1", "連理の木", { lat: 34.81, lng: 137.73, heading_deg: 90, shot_types_json: '["overview","ground"]', reference_observation_ids_json: '{"overview":"obs-1"}' })],
      pla_2: [point("mpt_2", "畑の縁"), point("mpt_3", "林の奥", { lat: 34.82, lng: 137.74 })],
    },
  });
  const site = await loadMonitoringSiteByPlaceId(db, "plc_renri");
  assert.ok(site);
  assert.equal(site.siteId, "plc_renri");
  assert.equal(site.label, "連理");
  assert.equal(site.allowBaselineFromFirstShot, false);
  assert.deepEqual(site.points.map((p) => [p.id, p.seq, p.label]), [
    ["mpt_1", 1, "連理の木"],
    ["mpt_2", 2, "畑の縁"],
    ["mpt_3", 3, "林の奥"],
  ]);
  assert.equal(site.points[0]!.headingDeg, 90);
  assert.deepEqual(site.points[0]!.shotTypes, ["overview", "ground"]);
  assert.deepEqual(site.points[0]!.referenceObservationIds, { overview: "obs-1" });
  assert.equal(site.points[1]!.lat, null);
});

test("baseline setting 1 becomes true", async () => {
  const db = fake({
    place: { place_id: "plc_maehara", canonical_name: "前原" },
    settings: { allow_baseline_from_first_shot: 1 },
    areas: [],
  });
  const site = await loadMonitoringSiteByPlaceId(db, "plc_maehara");
  assert.equal(site?.allowBaselineFromFirstShot, true);
});

test("no settings, no place, or a DB error gives null", async () => {
  assert.equal(await loadMonitoringSiteByPlaceId(fake({ place: { place_id: "plc_x", canonical_name: "x" }, settings: null }), "plc_x"), null);
  assert.equal(await loadMonitoringSiteByPlaceId(fake({ place: null, settings: { allow_baseline_from_first_shot: 0 } }), "plc_x"), null);
  const broken: MonitoringSiteDb = { prepare() { throw new Error("no such table"); } };
  assert.equal(await loadMonitoringSiteByPlaceId(broken, "plc_x"), null);
});

test("list returns every settings place and skips broken rows", async () => {
  const db = fake({
    place: { place_id: "plc_a", canonical_name: "A" },
    settings: { allow_baseline_from_first_shot: 0 },
    settingsPlaces: ["plc_a", "plc_missing"],
    areas: [],
  });
  const sites = await listMonitoringSites(db);
  assert.deepEqual(sites.map((s) => s.siteId), ["plc_a"]);
  assert.deepEqual(sites.map((s) => s.label), ["A"]);
  assert.deepEqual(await listMonitoringSites(null), []);
  const broken: MonitoringSiteDb = { prepare() { throw new Error("no such table"); } };
  assert.deepEqual(await listMonitoringSites(broken), []);
});

test("resolve accepts a settings place id, then falls back to the legacy site map", async () => {
  const db = fake({
    settingsPlaces: ["plc_renri"],
    legacy: [{ legacy_site_id: "7cb246a5-388b-4acb-b701-2bfd698fac13", place_id: "plc_renri" }],
  });
  assert.equal(await resolveMonitoringPlaceId(db, "plc_renri"), "plc_renri");
  assert.equal(await resolveMonitoringPlaceId(db, "7cb246a5-388b-4acb-b701-2bfd698fac13"), "plc_renri");
  assert.equal(await resolveMonitoringPlaceId(db, "unknown"), null);
  assert.equal(await resolveMonitoringPlaceId(null, "plc_renri"), null);
});
