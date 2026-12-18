import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  buildPlaceV4Bundle,
  deletePlaceV4Snapshot,
  incrementPlaceV4PublicEpoch,
  readPlaceV4Bundle,
} from "./placeV4Snapshot";

const RENRI = "plc_98aaae2aa4bd02fa";
const SQUARE = JSON.stringify({ type: "Polygon", coordinates: [[[137.73, 34.81], [137.74, 34.81], [137.74, 34.82], [137.73, 34.82], [137.73, 34.81]]] });
const MIGRATIONS = [
  "0001_observation_write_contract",
  "0004_public_derivative_gate",
  "0009_production_canonical_import",
  "0011_logical_partition_month",
  "0012_public_derivative_binary_verification",
  "0030_observation_data_rights",
  "0047_place_memory_runtime",
  "0068_universal_place_atlas",
  "0093_place_categories",
  "0132_place_estimate_cells",
  "0133_place_areas",
  "0135_backfill_state",
  "0142_record_title_index",
  "0144_place_sensitive_flags",
  "0145_estimate_candidate_indexes",
  "0146_place_v4_snapshots",
];
const migration = (name: string) => readFileSync(new URL(`../migrations/observations/${name}.sql`, import.meta.url), "utf8");

function wrapSqlite(db: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (db.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: db.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          return { meta: { changes: Number(db.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of MIGRATIONS) sqlite.exec(migration(name));
  return { sqlite, db: wrapSqlite(sqlite) };
}

const envOf = (db: Env["OBS_DB"]) => ({ OBS_DB: db } as unknown as Env);

function addPlace(sqlite: DatabaseSync, id: string, name = "連理の木の下で") {
  sqlite.prepare(
    "INSERT INTO places (place_id, canonical_name, canonical_name_normalized, place_kind, locality_label, public_profile_status) VALUES (?, ?, ?, 'other_named_area', '静岡県浜松市', 'published')",
  ).run(id, name, name);
  sqlite.prepare(
    "INSERT INTO place_policies (place_policy_id, place_id, recording_policy, public_location_mode) VALUES (?, ?, 'check_rules', 'place')",
  ).run(`pp_${id}`, id);
  sqlite.prepare(
    "INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?, ?, 'owner_registered', ?, 'verified')",
  ).run(`sr_${id}`, id, id);
  sqlite.prepare(
    "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_reference_id, source_type, validation_state, is_primary, bbox_west, bbox_south, bbox_east, bbox_north) VALUES (?, ?, 'Polygon', ?, ?, 'owner_registered', 'verified', 1, 137.73, 34.81, 137.74, 34.82)",
  ).run(`pb_${id}`, id, SQUARE, `sr_${id}`);
}

function addObservation(sqlite: DatabaseSync, id: string, placeId: string, observedAt: string) {
  sqlite.prepare(
    "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, exact_lat, exact_lng, public_cell, visibility, emergency_hidden, taxon_label) VALUES (?, ?, 'u1', ?, 34.815, 137.735, 'cell:34.82,137.74', 'public', 0, 'test')",
  ).run(id, `d_${id}`, observedAt);
  sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at) VALUES (?, 'cell:34.82,137.74', ?)",
  ).run(id, observedAt);
  sqlite.prepare(
    "INSERT INTO observation_data_rights (visit_id, record_consent, withdrawal_status) VALUES (?, 'public_summary', 'active')",
  ).run(id);
  sqlite.prepare(
    "INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, membership_state, derivation_source, public_precision, calculation_version) VALUES (?, ?, ?, 'within', 'confirmed', 'test', 'place', 'v1')",
  ).run(`m_${id}`, id, placeId);
}

const bundleFixture = {
  data: {
    counts: null,
    category: null,
    children: [],
    facilities: [],
    parking: [],
    fixedPoints: [],
    siteHref: null,
    externalMap: null,
    access: null,
  },
  chronicle: [],
  fixedPoint: null,
  estimateMap: null,
};

function insertSnapshot(sqlite: DatabaseSync, placeId: string, payload: unknown, updatedAt: string) {
  sqlite.prepare(
    "INSERT INTO place_v4_snapshots (place_id, payload, watermark, updated_at) VALUES (?, ?, ?, ?)",
  ).run(placeId, JSON.stringify(payload), "", updatedAt);
}

function epochValue(sqlite: DatabaseSync): string | null {
  const row = sqlite.prepare("SELECT value FROM backfill_state WHERE key = 'place_v4_public_epoch'").get() as { value?: string } | undefined;
  return row?.value ?? null;
}

test("place v4 snapshot: matching epoch within one hour returns the saved bundle", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  insertSnapshot(sqlite, RENRI, { bundle: bundleFixture, epoch: 0 }, new Date().toISOString());
  assert.deepEqual(await readPlaceV4Bundle(envOf(db), RENRI), bundleFixture);
});

test("place v4 snapshot: legacy payload without epoch is invalid", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  insertSnapshot(sqlite, RENRI, bundleFixture, new Date().toISOString());
  assert.equal(await readPlaceV4Bundle(envOf(db), RENRI), null);
});

test("place v4 snapshot: epoch advance makes the saved bundle invalid", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  insertSnapshot(sqlite, RENRI, { bundle: bundleFixture, epoch: 0 }, new Date().toISOString());
  assert.ok(await readPlaceV4Bundle(envOf(db), RENRI));
  await incrementPlaceV4PublicEpoch(db);
  assert.equal(epochValue(sqlite), "1");
  assert.equal(await readPlaceV4Bundle(envOf(db), RENRI), null);
  insertSnapshot(sqlite, "plc_other", { bundle: bundleFixture, epoch: 0 }, new Date().toISOString());
  assert.equal(await readPlaceV4Bundle(envOf(db), "plc_other"), null);
});

test("place v4 snapshot: saved bundle older than one hour is invalid", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  insertSnapshot(sqlite, RENRI, { bundle: bundleFixture, epoch: 0 }, new Date(Date.now() - 60 * 60 * 1000 - 1000).toISOString());
  assert.equal(await readPlaceV4Bundle(envOf(db), RENRI), null);
  sqlite.prepare("UPDATE place_v4_snapshots SET updated_at = ? WHERE place_id = ?")
    .run(new Date(Date.now() - 59 * 60 * 1000).toISOString(), RENRI);
  assert.deepEqual(await readPlaceV4Bundle(envOf(db), RENRI), bundleFixture);
});

test("place v4 snapshot: epoch increment creates the state row and increments atomically per call", async () => {
  const { sqlite, db } = makeDb();
  assert.equal(epochValue(sqlite), null);
  await incrementPlaceV4PublicEpoch(db);
  assert.equal(epochValue(sqlite), "1");
  await incrementPlaceV4PublicEpoch(db);
  assert.equal(epochValue(sqlite), "2");
  sqlite.prepare("UPDATE backfill_state SET value = '5' WHERE key = 'place_v4_public_epoch'").run();
  await incrementPlaceV4PublicEpoch(db);
  assert.equal(epochValue(sqlite), "6");
});

test("place v4 snapshot: build stores bundle with epoch and delete invalidates it", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  addObservation(sqlite, "obs1", RENRI, "2026-04-01T00:00:00Z");
  sqlite.prepare(
    "INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES ('obs1', '題名', NULL, ?)",
  ).run("2026-12-02T00:00:00.000Z");
  sqlite.prepare(
    "INSERT INTO place_estimate_cells (cell_id, place_id, cell_row, cell_col, center_lat, center_lng, ground_record_count, ground_last_record_at, ground_updated_at, est_veg_fraction, est_confidence, est_updated_at, created_at, updated_at) VALUES ('cell1', ?, 0, 0, 34.815, 137.735, 1, ?, ?, 0.5, 0.8, ?, ?, ?)",
  ).run(RENRI, "2026-04-01T00:00:00Z", "2026-12-04T00:00:00.000Z", "2026-12-04T00:00:00.000Z", "2026-12-04T00:00:00.000Z", "2026-12-04T00:00:00.000Z");
  const env = envOf(db);
  const built = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(built);
  assert.equal(built.data.membershipReviewCount, null);
  assert.equal("proposalEntry" in built, false);
  assert.equal("savedItem" in built, false);
  assert.equal("ownerRecords" in built, false);
  assert.ok(Array.isArray(built.chronicle));
  assert.ok(built.estimateMap !== null);
  const stored = JSON.parse(
    (sqlite.prepare("SELECT payload FROM place_v4_snapshots WHERE place_id = ?").get(RENRI) as { payload: string }).payload,
  ) as { bundle: unknown; epoch: unknown };
  assert.equal(stored.epoch, 0);
  assert.deepEqual(stored.bundle, built);
  const read = await readPlaceV4Bundle(env, RENRI);
  assert.deepEqual(read, built);
  await incrementPlaceV4PublicEpoch(db);
  assert.equal(await readPlaceV4Bundle(env, RENRI), null);
  const rebuilt = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(rebuilt);
  const rebuiltStored = JSON.parse(
    (sqlite.prepare("SELECT payload FROM place_v4_snapshots WHERE place_id = ?").get(RENRI) as { payload: string }).payload,
  ) as { epoch: unknown };
  assert.equal(rebuiltStored.epoch, 1);
  assert.deepEqual(await readPlaceV4Bundle(env, RENRI), rebuilt);
  await deletePlaceV4Snapshot(db, RENRI);
  assert.equal(await readPlaceV4Bundle(env, RENRI), null);
  sqlite.prepare("UPDATE places SET updated_at = ? WHERE place_id = ?").run("2026-12-09T00:00:00.000Z", RENRI);
  const rebuiltAfterEdit = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(rebuiltAfterEdit);
  assert.deepEqual(await readPlaceV4Bundle(env, RENRI), rebuiltAfterEdit);
});

test("place v4 snapshot: a place without a policy row does not expose its location", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  addObservation(sqlite, "obs1", RENRI, "2026-04-01T00:00:00Z");
  const env = envOf(db);
  const withPolicy = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(withPolicy);
  assert.ok(withPolicy.data.externalMap !== null);
  sqlite.prepare("DELETE FROM place_policies WHERE place_id = ?").run(RENRI);
  const withoutPolicy = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(withoutPolicy);
  assert.equal(withoutPolicy.data.externalMap, null);
});

test("place v4 snapshot: a location-bearing bundle is not adopted when location must not be exposed", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  addObservation(sqlite, "obs1", RENRI, "2026-04-01T00:00:00Z");
  const env = envOf(db);
  const built = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(built);
  assert.ok(built.data.externalMap !== null);
  assert.deepEqual(await readPlaceV4Bundle(env, RENRI), built);
  assert.equal(await readPlaceV4Bundle(env, RENRI, { allowLocation: false }), null);
});

test("place v4 snapshot: a location-free bundle stays adoptable when location must not be exposed", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  addObservation(sqlite, "obs1", RENRI, "2026-04-01T00:00:00Z");
  sqlite.prepare("DELETE FROM place_policies WHERE place_id = ?").run(RENRI);
  const env = envOf(db);
  const built = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(built);
  assert.equal(built.data.externalMap, null);
  assert.deepEqual(await readPlaceV4Bundle(env, RENRI, { allowLocation: false }), built);
});

test("place v4 snapshot: build and read round-trip when epoch row is absent", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  addObservation(sqlite, "obs1", RENRI, "2026-04-01T00:00:00Z");
  assert.equal(epochValue(sqlite), null);
  const env = envOf(db);
  const built = await buildPlaceV4Bundle(env, RENRI);
  assert.ok(built);
  assert.equal(epochValue(sqlite), null);
  const stored = JSON.parse(
    (sqlite.prepare("SELECT payload FROM place_v4_snapshots WHERE place_id = ?").get(RENRI) as { payload: string }).payload,
  ) as { bundle: unknown; epoch: unknown };
  assert.equal(stored.epoch, 0);
  assert.deepEqual(stored.bundle, built);
  assert.deepEqual(await readPlaceV4Bundle(env, RENRI), built);
});

test("place v4 snapshot: build failure logs placeId and error and returns null", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI);
  sqlite.exec("DROP TABLE place_v4_snapshots");
  const logged: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    assert.equal(await buildPlaceV4Bundle(envOf(db), RENRI), null);
  } finally {
    console.error = originalError;
  }
  assert.equal(logged.length, 1);
  const line = logged[0] ?? "";
  assert.ok(line.includes(RENRI));
  assert.match(line, /no such table: place_v4_snapshots/i);
});
