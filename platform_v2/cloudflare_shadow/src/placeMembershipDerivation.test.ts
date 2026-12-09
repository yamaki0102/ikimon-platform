import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { refreshPublicReadmodel, runScheduledMembershipAutoConfirm } from "./index";
import {
  AUTO_CONFIRM_REVIEWER_ID,
  PLACE_MEMBERSHIP_CALCULATION_VERSION,
  autoConfirmEligibleMemberships,
  deriveRecordPlaceMemberships,
  promoteDerivedMembership,
  type PlaceMembershipDb,
} from "./placeMembershipDerivation";

function createTestEnv() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      draft_id TEXT,
      owner_user_id TEXT,
      observed_at TEXT,
      partition_month TEXT,
      taxon_label TEXT,
      note TEXT,
      exact_lat REAL,
      exact_lng REAL,
      location_accuracy_m REAL,
      public_cell TEXT,
      visibility TEXT,
      emergency_hidden INTEGER DEFAULT 0,
      processing_state TEXT DEFAULT 'accepted',
      public_area_label TEXT,
      updated_at TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT,
      mime TEXT,
      processing_state TEXT,
      public_derivative_key TEXT,
      exif_scrub_state TEXT,
      public_ready_at TEXT,
      public_derivative_verified_at TEXT,
      public_derivative_metadata_json TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_cell TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0,
      partition_month TEXT,
      public_area_label TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE public_map_snapshot_records_v1 (
      snapshot_key TEXT NOT NULL,
      occurrence_id TEXT NOT NULL,
      visit_id TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      observed_year INTEGER NOT NULL,
      taxon_group TEXT NOT NULL,
      display_name TEXT NOT NULL,
      is_ai_candidate INTEGER NOT NULL DEFAULT 0,
      is_awaiting_id INTEGER NOT NULL DEFAULT 0,
      locality_label TEXT NOT NULL DEFAULT '位置をぼかしています',
      locality_scope TEXT NOT NULL DEFAULT 'blurred',
      cell_1000 TEXT NOT NULL,
      cell_3000 TEXT NOT NULL,
      cell_10000 TEXT NOT NULL,
      asset_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (snapshot_key, occurrence_id)
    );
    CREATE TABLE public_map_snapshot_meta (
      snapshot_key TEXT PRIMARY KEY,
      generated_at TEXT NOT NULL,
      source_sample_size INTEGER NOT NULL DEFAULT 0,
      public_record_count INTEGER NOT NULL DEFAULT 0,
      refreshed_by TEXT,
      policy_json TEXT NOT NULL
    );
    CREATE TABLE observation_data_rights (
      visit_id TEXT PRIMARY KEY,
      occurrence_id TEXT,
      record_consent TEXT NOT NULL DEFAULT 'public',
      withdrawal_status TEXT NOT NULL DEFAULT 'active',
      source_payload_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    CREATE TABLE place_boundaries (
      boundary_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      boundary_kind TEXT NOT NULL DEFAULT 'primary',
      geometry_kind TEXT NOT NULL,
      boundary_geojson TEXT NOT NULL,
      source_type TEXT NOT NULL,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      bbox_west REAL,
      bbox_south REAL,
      bbox_east REAL,
      bbox_north REAL
    );
    CREATE TABLE record_place_memberships (
      membership_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      membership_type TEXT NOT NULL,
      membership_state TEXT NOT NULL DEFAULT 'candidate',
      derivation_source TEXT NOT NULL,
      derivation_details_json TEXT NOT NULL DEFAULT '{}',
      confidence REAL NOT NULL DEFAULT 0.5,
      internal_precision TEXT NOT NULL DEFAULT 'exact_point',
      public_precision TEXT NOT NULL DEFAULT 'place',
      is_primary INTEGER NOT NULL DEFAULT 0,
      reviewed_state TEXT NOT NULL DEFAULT 'unreviewed',
      calculation_version TEXT NOT NULL,
      removed_at TEXT,
      corrected_by_membership_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(record_id, place_id, calculation_version)
    );
  `);

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };
  const db = {
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          return (sqlite.prepare(sql).get(...(binds as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: sqlite.prepare(sql).all(...(binds as never[])) as T[] };
        },
        async run() {
          const res = sqlite.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
  };
  return {
    sqlite,
    db: db as unknown as PlaceMembershipDb,
    env: { OBS_DB: db } as unknown as Parameters<typeof refreshPublicReadmodel>[1],
  };
}

type Sqlite = ReturnType<typeof createTestEnv>["sqlite"];

function square(west: number, south: number, east: number, north: number) {
  return { type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] };
}

function addBoundary(sqlite: Sqlite, boundaryId: string, placeId: string, box: [number, number, number, number], geometry: unknown = square(...box)) {
  sqlite.prepare(
    `INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, is_primary, bbox_west, bbox_south, bbox_east, bbox_north)
     VALUES (?, ?, 'polygon', ?, 'test', 1, ?, ?, ?, ?)`
  ).run(boundaryId, placeId, JSON.stringify(geometry), ...box);
}

function addObservation(sqlite: Sqlite, id: string, lat: number | null, lng: number | null, visibility = "public") {
  sqlite.prepare(
    `INSERT INTO observations (observation_id, observed_at, partition_month, taxon_label, exact_lat, exact_lng, public_cell, visibility)
     VALUES (?, '2026-05-01T00:00:00Z', '2026-05', 'スズメ', ?, ?, 'cell-1', ?)`
  ).run(id, lat, lng, visibility);
}

function addAsset(sqlite: Sqlite, assetId: string, observationId: string, ready: boolean) {
  sqlite.prepare(
    `INSERT INTO asset_ledger (asset_id, observation_id, mime, processing_state, public_derivative_key, exif_scrub_state, public_ready_at, public_derivative_verified_at, public_derivative_metadata_json)
     VALUES (?, ?, 'image/jpeg', 'uploaded', ?, ?, ?, ?, ?)`
  ).run(
    assetId,
    observationId,
    ready ? `pub/${assetId}.webp` : null,
    ready ? "scrubbed" : null,
    ready ? "2026-05-01T00:00:00Z" : null,
    ready ? "2026-05-01T00:00:00Z" : null,
    ready ? "{}" : null
  );
}

function memberships(sqlite: Sqlite, recordId: string) {
  return sqlite.prepare(
    "SELECT * FROM record_place_memberships WHERE record_id = ? ORDER BY place_id"
  ).all(recordId) as Array<Record<string, string | number | null>>;
}

function active(sqlite: Sqlite, recordId: string) {
  return memberships(sqlite, recordId).filter((row) => row.removed_at === null);
}

function insertMembership(sqlite: Sqlite, row: { id: string; record: string; place: string; state?: string; source?: string; reviewed?: string }) {
  sqlite.prepare(
    `INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, membership_state, derivation_source, reviewed_state, calculation_version)
     VALUES (?, ?, ?, 'within', ?, ?, ?, ?)`
  ).run(row.id, row.record, row.place, row.state ?? "candidate", row.source ?? "readmodel_refresh", row.reviewed ?? "unreviewed", PLACE_MEMBERSHIP_CALCULATION_VERSION);
}

test("public record inside overlapping shapes gets candidates for every hit place and is marked ambiguous", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-b", "plc-b", [137.4, 34.4, 137.6, 34.6]);
  addBoundary(sqlite, "b-c", "plc-c", [139, 36, 140, 37]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);

  assert.ok(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get());
  const rows = active(sqlite, "obs-1");
  assert.deepEqual(rows.map((row) => row.place_id), ["plc-a", "plc-b"]);
  for (const row of rows) {
    assert.equal(row.membership_state, "candidate");
    assert.equal(row.derivation_source, "readmodel_refresh");
    assert.equal(row.calculation_version, "refresh-derive-v1");
    assert.equal(row.reviewed_state, "unreviewed");
    assert.deepEqual(JSON.parse(String(row.derivation_details_json)), { basis: "boundary_containment", ambiguous: true, candidatePlaceCount: 2 });
  }

  await refreshPublicReadmodel("obs-1", env);
  assert.equal(memberships(sqlite, "obs-1").length, 2);
});

test("single hit is not ambiguous; outside records and records without coordinates get nothing", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-hole", "plc-hole", [137, 34, 138, 35], {
    type: "MultiPolygon",
    coordinates: [[
      [[137, 34], [138, 34], [138, 35], [137, 35], [137, 34]],
      [[137.4, 34.4], [137.6, 34.4], [137.6, 34.6], [137.4, 34.6], [137.4, 34.4]],
    ]],
  });
  addObservation(sqlite, "obs-in", 34.5, 137.5);
  addObservation(sqlite, "obs-out", 36.5, 139.5);
  addObservation(sqlite, "obs-nocoord", null, null);
  for (const id of ["obs-in", "obs-out", "obs-nocoord"]) await refreshPublicReadmodel(id, env);

  const rows = active(sqlite, "obs-in");
  assert.deepEqual(rows.map((row) => row.place_id), ["plc-a"]);
  assert.deepEqual(JSON.parse(String(rows[0]?.derivation_details_json)), { basis: "boundary_containment", ambiguous: false, candidatePlaceCount: 1 });
  assert.equal(memberships(sqlite, "obs-out").length, 0);
  assert.equal(memberships(sqlite, "obs-nocoord").length, 0);
  assert.ok(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-nocoord'").get());
});

test("only the primary, current, unsuperseded boundary is used", async () => {
  const { sqlite, db } = createTestEnv();
  addBoundary(sqlite, "b-old", "plc-old", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-sup", "plc-sup", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-sec", "plc-sec", [137, 34, 138, 35]);
  sqlite.exec("UPDATE place_boundaries SET valid_to = '2026-01-01' WHERE boundary_id = 'b-old'");
  sqlite.exec("UPDATE place_boundaries SET superseded_by_boundary_id = 'b-x' WHERE boundary_id = 'b-sup'");
  sqlite.exec("UPDATE place_boundaries SET is_primary = 0 WHERE boundary_id = 'b-sec'");
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  const result = await deriveRecordPlaceMemberships(db, "obs-1");
  assert.deepEqual(result.placeIds, []);
  assert.equal(memberships(sqlite, "obs-1").length, 0);
});

test("leaving the public side retracts derived candidates but keeps reviewed rows", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-b", "plc-b", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);
  sqlite.exec("UPDATE record_place_memberships SET reviewed_state = 'rejected' WHERE place_id = 'plc-b'");

  sqlite.exec("UPDATE observations SET emergency_hidden = 1 WHERE observation_id = 'obs-1'");
  await refreshPublicReadmodel("obs-1", env);

  assert.equal(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get(), undefined);
  const rows = memberships(sqlite, "obs-1");
  assert.notEqual(rows.find((row) => row.place_id === "plc-a")?.removed_at, null);
  assert.equal(rows.find((row) => row.place_id === "plc-b")?.removed_at, null);

  sqlite.exec("UPDATE observations SET emergency_hidden = 0 WHERE observation_id = 'obs-1'");
  await refreshPublicReadmodel("obs-1", env);
  assert.deepEqual(active(sqlite, "obs-1").map((row) => row.place_id), ["plc-a", "plc-b"]);
  assert.equal(memberships(sqlite, "obs-1").length, 2);
});

test("safety gate withhold retracts derived candidates", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'ミゾゴイ', 'withhold')");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);
  assert.equal(active(sqlite, "obs-1").length, 1);

  sqlite.exec("UPDATE observations SET taxon_label = 'ミゾゴイ' WHERE observation_id = 'obs-1'");
  await refreshPublicReadmodel("obs-1", env);
  assert.equal(active(sqlite, "obs-1").length, 0);
});

test("shape change retracts stale candidates and never touches confirmed, reviewed or foreign rows", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-conf", "plc-conf", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-appr", "plc-appr", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-other", "plc-other", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  insertMembership(sqlite, { id: "m-conf", record: "obs-1", place: "plc-conf", state: "confirmed" });
  insertMembership(sqlite, { id: "m-appr", record: "obs-1", place: "plc-appr", reviewed: "approved" });
  insertMembership(sqlite, { id: "m-other", record: "obs-1", place: "plc-other", source: "manual" });
  const before = Object.fromEntries(memberships(sqlite, "obs-1").map((row) => [row.membership_id, JSON.stringify(row)]));
  await refreshPublicReadmodel("obs-1", env);
  assert.equal(active(sqlite, "obs-1").length, 4);

  sqlite.exec("UPDATE place_boundaries SET boundary_geojson = json('" + JSON.stringify(square(139, 36, 140, 37)) + "'), bbox_west = 139, bbox_south = 36, bbox_east = 140, bbox_north = 37");
  await refreshPublicReadmodel("obs-1", env);

  const rows = memberships(sqlite, "obs-1");
  assert.notEqual(rows.find((row) => row.place_id === "plc-a")?.removed_at, null);
  for (const id of ["m-conf", "m-appr", "m-other"]) {
    assert.equal(JSON.stringify(rows.find((row) => row.membership_id === id)), before[id]);
  }
});

test("promotion confirms the candidate and lowers the other derived candidates of the record", async () => {
  const { sqlite, env, db } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-b", "plc-b", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-c", "plc-c", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  addObservation(sqlite, "obs-2", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);
  await refreshPublicReadmodel("obs-2", env);
  sqlite.exec("UPDATE record_place_memberships SET reviewed_state = 'rejected' WHERE record_id = 'obs-1' AND place_id = 'plc-c'");
  const target = memberships(sqlite, "obs-1").find((row) => row.place_id === "plc-a")!;

  assert.deepEqual(await promoteDerivedMembership(db, String(target.membership_id), "reviewer-1"), { promoted: true });

  const rows = memberships(sqlite, "obs-1");
  const promoted = rows.find((row) => row.place_id === "plc-a")!;
  assert.equal(promoted.membership_state, "confirmed");
  assert.equal(promoted.reviewed_state, "approved");
  assert.equal(promoted.removed_at, null);
  assert.equal(JSON.parse(String(promoted.derivation_details_json)).reviewedBy, "reviewer-1");
  const lowered = rows.find((row) => row.place_id === "plc-b")!;
  assert.notEqual(lowered.removed_at, null);
  assert.equal(lowered.corrected_by_membership_id, target.membership_id);
  const rejected = rows.find((row) => row.place_id === "plc-c")!;
  assert.equal(rejected.removed_at, null);
  assert.equal(rejected.corrected_by_membership_id, null);
  assert.equal(active(sqlite, "obs-2").length, 3);

  await refreshPublicReadmodel("obs-1", env);
  const after = memberships(sqlite, "obs-1");
  assert.equal(after.find((row) => row.place_id === "plc-a")?.membership_state, "confirmed");
  assert.notEqual(after.find((row) => row.place_id === "plc-b")?.removed_at, null);

  assert.deepEqual(await promoteDerivedMembership(db, String(target.membership_id), "reviewer-1"), { promoted: false });
  assert.deepEqual(await promoteDerivedMembership(db, String(lowered.membership_id), "reviewer-1"), { promoted: false });
});

test("derivation failure does not fail the readmodel refresh", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec("DROP TABLE place_boundaries; DROP TABLE record_place_memberships;");
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);
  assert.ok(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get());

  sqlite.exec("UPDATE observations SET visibility = 'private' WHERE observation_id = 'obs-1'");
  await refreshPublicReadmodel("obs-1", env);
  assert.equal(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get(), undefined);
});

test("unready public assets retract the readmodel row, map snapshot and derived memberships", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);
  assert.ok(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get());
  assert.ok(sqlite.prepare("SELECT 1 FROM public_map_snapshot_records_v1 WHERE occurrence_id = 'occ:obs-1:0'").get());
  assert.deepEqual(active(sqlite, "obs-1").map((row) => row.place_id), ["plc-a"]);

  addAsset(sqlite, "asset-1", "obs-1", false);
  await refreshPublicReadmodel("obs-1", env);

  assert.equal(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get(), undefined);
  assert.equal(sqlite.prepare("SELECT 1 FROM public_map_snapshot_records_v1 WHERE occurrence_id = 'occ:obs-1:0'").get(), undefined);
  assert.equal(active(sqlite, "obs-1").length, 0);

  sqlite.exec("UPDATE asset_ledger SET public_derivative_key = 'pub/asset-1.webp', exif_scrub_state = 'scrubbed', public_ready_at = '2026-05-01T00:00:00Z', public_derivative_verified_at = '2026-05-01T00:00:00Z', public_derivative_metadata_json = '{}' WHERE asset_id = 'asset-1'");
  await refreshPublicReadmodel("obs-1", env);

  assert.ok(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get());
  assert.equal((sqlite.prepare("SELECT asset_count FROM readmodel_public_observations WHERE observation_id = 'obs-1'").get() as { asset_count: number } | undefined)?.asset_count, 1);
  assert.ok(sqlite.prepare("SELECT 1 FROM public_map_snapshot_records_v1 WHERE occurrence_id = 'occ:obs-1:0'").get());
  assert.deepEqual(active(sqlite, "obs-1").map((row) => row.place_id), ["plc-a"]);
});

test("a new record with unready public assets never gets a readmodel row", async () => {
  const { sqlite, env } = createTestEnv();
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-new", 34.5, 137.5);
  addAsset(sqlite, "asset-new", "obs-new", false);
  await refreshPublicReadmodel("obs-new", env);

  assert.equal(sqlite.prepare("SELECT 1 FROM readmodel_public_observations WHERE observation_id = 'obs-new'").get(), undefined);
  assert.equal(sqlite.prepare("SELECT 1 FROM public_map_snapshot_records_v1 WHERE occurrence_id = 'occ:obs-new:0'").get(), undefined);
  assert.equal(memberships(sqlite, "obs-new").length, 0);
});

function addAutoConfirmTables(sqlite: Sqlite) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS places (
      place_id TEXT PRIMARY KEY,
      public_profile_status TEXT
    );
    CREATE TABLE IF NOT EXISTS production_import_visits (
      visit_id TEXT PRIMARY KEY
    );
  `);
}

function addPlace(sqlite: Sqlite, placeId: string, status = "published") {
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, ?)").run(placeId, status);
}

function addReadmodelRow(sqlite: Sqlite, recordId: string) {
  sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at) VALUES (?, 'cell-1', '2026-05-01T00:00:00Z')"
  ).run(recordId);
}

test("auto-confirm promotes a single candidate at a published place when the record is public and native", async () => {
  const { sqlite, db } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  addReadmodelRow(sqlite, "obs-1");
  insertMembership(sqlite, { id: "m-1", record: "obs-1", place: "plc-a" });

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 1 });
  const rows = memberships(sqlite, "obs-1");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.membership_state, "confirmed");
  assert.equal(rows[0]?.reviewed_state, "approved");
  assert.equal(JSON.parse(String(rows[0]?.derivation_details_json)).reviewedBy, AUTO_CONFIRM_REVIEWER_ID);

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 0 });
});

test("auto-confirm leaves candidates when the record is not in the public readmodel", async () => {
  const { sqlite, db } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  insertMembership(sqlite, { id: "m-1", record: "obs-1", place: "plc-a" });

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 0 });
  assert.equal(active(sqlite, "obs-1")[0]?.membership_state, "candidate");
});

test("auto-confirm leaves candidates for imported visits", async () => {
  const { sqlite, db } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  addReadmodelRow(sqlite, "obs-1");
  sqlite.prepare("INSERT INTO production_import_visits (visit_id) VALUES ('obs-1')").run();
  insertMembership(sqlite, { id: "m-1", record: "obs-1", place: "plc-a" });

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 0 });
  assert.equal(active(sqlite, "obs-1")[0]?.membership_state, "candidate");
});

test("auto-confirm leaves candidates at places that are not published", async () => {
  const { sqlite, db } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a", "draft");
  addReadmodelRow(sqlite, "obs-1");
  insertMembership(sqlite, { id: "m-1", record: "obs-1", place: "plc-a" });

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 0 });
  assert.equal(active(sqlite, "obs-1")[0]?.membership_state, "candidate");
});

test("auto-confirm leaves ambiguous records with several candidates to review", async () => {
  const { sqlite, db } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  addPlace(sqlite, "plc-b");
  addReadmodelRow(sqlite, "obs-1");
  insertMembership(sqlite, { id: "m-1", record: "obs-1", place: "plc-a" });
  insertMembership(sqlite, { id: "m-2", record: "obs-1", place: "plc-b" });

  assert.deepEqual(await autoConfirmEligibleMemberships(db, "obs-1"), { confirmed: 0 });
  assert.deepEqual(active(sqlite, "obs-1").map((row) => row.membership_state), ["candidate", "candidate"]);
});

test("a fresh public record at a published place is auto-confirmed during the readmodel refresh", async () => {
  const { sqlite, env } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5);
  await refreshPublicReadmodel("obs-1", env);

  const rows = active(sqlite, "obs-1");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.place_id, "plc-a");
  assert.equal(rows[0]?.membership_state, "confirmed");
  assert.equal(rows[0]?.reviewed_state, "approved");
});

function insertMembershipAt(sqlite: Sqlite, row: { id: string; record: string; place: string; createdAt: string }) {
  sqlite.prepare(
    `INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, membership_state, derivation_source, reviewed_state, calculation_version, created_at, updated_at)
     VALUES (?, ?, ?, 'within', 'candidate', 'readmodel_refresh', 'unreviewed', ?, ?, ?)`
  ).run(row.id, row.record, row.place, PLACE_MEMBERSHIP_CALCULATION_VERSION, row.createdAt, row.createdAt);
}

test("the scheduled sweep reaches eligible records behind permanently ineligible ones", async () => {
  const { sqlite, env } = createTestEnv();
  addAutoConfirmTables(sqlite);
  addPlace(sqlite, "plc-a");
  addReadmodelRow(sqlite, "obs-import");
  addReadmodelRow(sqlite, "obs-native");
  sqlite.prepare("INSERT INTO production_import_visits (visit_id) VALUES ('obs-import')").run();
  insertMembershipAt(sqlite, { id: "m-old", record: "obs-import", place: "plc-a", createdAt: "2026-01-01T00:00:00Z" });
  insertMembershipAt(sqlite, { id: "m-new", record: "obs-native", place: "plc-a", createdAt: "2026-06-01T00:00:00Z" });

  assert.equal(await runScheduledMembershipAutoConfirm(env, 1), 1);
  assert.equal(active(sqlite, "obs-native")[0]?.membership_state, "confirmed");
  assert.equal(active(sqlite, "obs-import")[0]?.membership_state, "candidate");
});
