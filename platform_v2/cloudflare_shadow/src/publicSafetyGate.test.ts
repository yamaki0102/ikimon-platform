import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { queryPublicMapRows, refreshPublicReadmodel, runScheduledPublicSafetyGateBackfill } from "./index";
import { evaluatePublicSafetyGate } from "./publicSafetyGate";
import { loadRegionCounts } from "./regionCounts";
import { loadSpeciesSurfaceData } from "./speciesSurfaceV1";
import { loadNewCandidates } from "./zukanMapPlaceSummary";
import { handleMyRecordsApi } from "./zukanMyRecordsList";
import { loadPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";
import { querySearchV2Results } from "./zukanSearchV2";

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
    CREATE TABLE observation_data_rights (
      visit_id TEXT PRIMARY KEY,
      occurrence_id TEXT,
      record_consent TEXT NOT NULL DEFAULT 'public',
      withdrawal_status TEXT NOT NULL DEFAULT 'active',
      source_payload_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE civic_observation_contexts (
      visit_id TEXT PRIMARY KEY,
      audience_scope TEXT,
      public_precision TEXT,
      risk_lane TEXT
    );
    CREATE TABLE gbif_sensitive_list_versions (
      list_version TEXT PRIMARY KEY,
      status TEXT NOT NULL
    );
    CREATE TABLE gbif_sensitive_taxa (
      list_version TEXT NOT NULL,
      name_key TEXT NOT NULL,
      tier TEXT NOT NULL
    );
    CREATE TABLE observation_identifications (
      identification_id TEXT PRIMARY KEY,
      occurrence_id TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      proposed_name TEXT,
      stance TEXT,
      is_current INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES
      ('v1', 'gorsachius goisagi', 'withhold'),
      ('v1', 'ミゾゴイ', 'withhold'),
      ('v1', 'grus japonensis', 'coarse'),
      ('v1', 'タンチョウ', 'coarse');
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
          const row = sqlite.prepare(sql).get(...(binds as never[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const results = sqlite.prepare(sql).all(...(binds as never[])) as T[];
          return { results };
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
    env: { OBS_DB: db } as unknown as Parameters<typeof refreshPublicReadmodel>[1],
  };
}

function seedObservation(
  sqlite: DatabaseSync,
  opts: {
    id: string;
    taxonLabel: string | null;
    publicCell?: string;
    publicAreaLabel?: string | null;
    facePrivacy?: string;
  }
) {
  sqlite.prepare(
    `INSERT INTO observations (observation_id, owner_user_id, observed_at, partition_month, taxon_label, public_cell, visibility, emergency_hidden, public_area_label)
     VALUES (?, 'user-1', '2026-06-01T10:00:00Z', '2026-06', ?, ?, 'public', 0, ?)`
  ).run(opts.id, opts.taxonLabel, opts.publicCell ?? "35.68,139.77", opts.publicAreaLabel ?? "渋谷区");

  sqlite.prepare(
    `INSERT INTO asset_ledger (asset_id, observation_id, mime, processing_state, public_derivative_key, exif_scrub_state, public_ready_at, public_derivative_verified_at, public_derivative_metadata_json)
     VALUES (?, ?, 'image/webp', 'uploaded', ?, 'scrubbed', '2026-06-01T10:00:00Z', '2026-06-01T10:00:00Z', ?)`
  ).run(
    `asset-${opts.id}`,
    opts.id,
    `derived/${opts.id}.webp`,
    JSON.stringify({ facePrivacy: opts.facePrivacy ?? "no_faces" })
  );

  sqlite.prepare(
    `INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, withdrawal_status, source_payload_json)
     VALUES (?, ?, 'public', 'active', '{}')`
  ).run(opts.id, `occ:${opts.id}:0`);
}

test("evaluatePublicSafetyGate handles withhold, coarse, pending face, and ordinary records", () => {
  assert.deepEqual(
    evaluatePublicSafetyGate({ context: null, speciesTier: "withhold", hasPendingFacePrivacy: false }),
    { action: "withhold", coarsen: "none", generalization: null, reason: "sensitive_species:withhold" }
  );

  const coarse = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "coarse",
    hasPendingFacePrivacy: false,
    publicCell: "35.68,139.77",
  });
  assert.equal(coarse.action, "publish");
  assert.equal(coarse.coarsen, "10km");
  assert.ok(coarse.generalization);
  assert.match(coarse.generalization.dataGeneralizations, /10 km/);
  assert.ok(coarse.generalization.coordinateUncertaintyInMeters >= 5000);

  const held = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "none",
    hasPendingFacePrivacy: true,
  });
  assert.equal(held.action, "hold");
  assert.equal(held.reason, "face_privacy:pending");

  assert.deepEqual(
    evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: false }),
    { action: "publish", coarsen: "none", generalization: null, reason: null }
  );
});

test("withhold species produces no public row and is excluded from map query", async () => {
  const { sqlite, env } = createTestEnv();
  seedObservation(sqlite, { id: "obs-withhold", taxonLabel: "ミゾゴイ" });

  await refreshPublicReadmodel("obs-withhold", env);

  const row = sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-withhold");
  assert.equal(row, undefined);
  const mapRows = await queryPublicMapRows(env);
  assert.equal(mapRows.some((r) => r.observation_id === "obs-withhold"), false);
});

test("coarse species rounds public coordinates to ~10km and stores generalization", async () => {
  const { sqlite, env } = createTestEnv();
  seedObservation(sqlite, {
    id: "obs-coarse",
    taxonLabel: "Grus japonensis",
    publicCell: "43.06,144.35",
    publicAreaLabel: "釧路市",
  });

  await refreshPublicReadmodel("obs-coarse", env);

  const row = sqlite.prepare(
    "SELECT public_cell, public_area_label FROM readmodel_public_observations WHERE observation_id = ?"
  ).get("obs-coarse") as { public_cell: string; public_area_label: string | null } | undefined;
  assert.ok(row);
  assert.equal(row.public_cell, "43.1,144.4");
  assert.equal(row.public_area_label, null);

  const rights = sqlite.prepare(
    "SELECT source_payload_json FROM observation_data_rights WHERE visit_id = ?"
  ).get("obs-coarse") as { source_payload_json: string };
  const payload = JSON.parse(rights.source_payload_json) as {
    dataGeneralizations?: string;
    coordinateUncertaintyInMeters?: number;
  };
  assert.match(payload.dataGeneralizations ?? "", /10 km/);
  assert.ok((payload.coordinateUncertaintyInMeters ?? 0) >= 5000);
});

test("face pending holds public row, then publishes once resolved", async () => {
  const { sqlite, env } = createTestEnv();
  seedObservation(sqlite, { id: "obs-face", taxonLabel: "スズメ", facePrivacy: "pending" });

  await refreshPublicReadmodel("obs-face", env);
  assert.equal(
    sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-face"),
    undefined
  );

  sqlite.prepare(
    "UPDATE asset_ledger SET public_derivative_metadata_json = ? WHERE observation_id = ?"
  ).run(JSON.stringify({ facePrivacy: "redacted" }), "obs-face");

  await refreshPublicReadmodel("obs-face", env);
  const row = sqlite.prepare("SELECT observation_id, public_cell FROM readmodel_public_observations WHERE observation_id = ?").get("obs-face") as {
    observation_id: string;
    public_cell: string;
  } | undefined;
  assert.ok(row);
  assert.equal(row.public_cell, "35.68,139.77");
});

test("taxon set later from unknown to withheld species removes public row", async () => {
  const { sqlite, env } = createTestEnv();
  seedObservation(sqlite, { id: "obs-later", taxonLabel: null });

  await refreshPublicReadmodel("obs-later", env);
  assert.ok(sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-later"));

  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-1', 'occ:obs-later:0', 'expert-1', 'Gorsachius goisagi', 'support', 1)"
  ).run();

  await refreshPublicReadmodel("obs-later", env);
  assert.equal(
    sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-later"),
    undefined
  );
  const mapRows = await queryPublicMapRows(env);
  assert.equal(mapRows.some((r) => r.observation_id === "obs-later"), false);
});

test("ordinary record is published unchanged", async () => {
  const { sqlite, env } = createTestEnv();
  seedObservation(sqlite, {
    id: "obs-normal",
    taxonLabel: "ヒヨドリ",
    publicCell: "35.68,139.77",
    publicAreaLabel: "渋谷区",
    facePrivacy: "no_faces",
  });

  await refreshPublicReadmodel("obs-normal", env);

  const row = sqlite.prepare(
    "SELECT public_cell, public_area_label, taxon_label FROM readmodel_public_observations WHERE observation_id = ?"
  ).get("obs-normal") as { public_cell: string; public_area_label: string | null; taxon_label: string | null } | undefined;
  assert.ok(row);
  assert.equal(row.public_cell, "35.68,139.77");
  assert.equal(row.public_area_label, "渋谷区");
  assert.equal(row.taxon_label, "ヒヨドリ");

  const rights = sqlite.prepare(
    "SELECT source_payload_json FROM observation_data_rights WHERE visit_id = ?"
  ).get("obs-normal") as { source_payload_json: string };
  assert.deepEqual(JSON.parse(rights.source_payload_json), { publicSafetyGateVersion: 1 });
});

test("public safety gate enforced across search, place, species, map/place summary, region counts while owner view keeps own records", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec(`
    ALTER TABLE observations ADD COLUMN created_at TEXT;
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT, superseded_by_place_id TEXT, locality_label TEXT, municipality TEXT, prefecture TEXT, metadata_json TEXT);
    CREATE TABLE place_boundaries (place_id TEXT, is_primary INTEGER, valid_to TEXT, superseded_by_boundary_id TEXT, bbox_south REAL, bbox_north REAL, bbox_west REAL, bbox_east REAL, boundary_geojson TEXT);
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT, started_at TEXT);
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY);
    CREATE TABLE production_import_occurrences (visit_id TEXT, vernacular_name TEXT, scientific_name TEXT, created_at TEXT);
  `);
  sqlite.prepare("INSERT INTO places VALUES ('plc-1', '代々木公園', 'published', NULL, '東京都渋谷区', '渋谷区', '東京都', NULL)").run();
  sqlite.prepare("INSERT INTO place_boundaries VALUES ('plc-1', 1, NULL, NULL, 35.60, 35.75, 139.65, 139.85, NULL)").run();

  seedObservation(sqlite, { id: "obs-withheld", taxonLabel: "ミゾゴイ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  seedObservation(sqlite, { id: "obs-face", taxonLabel: "ヒヨドリ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "pending" });
  seedObservation(sqlite, { id: "obs-coarse", taxonLabel: "タンチョウ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "no_faces" });
  seedObservation(sqlite, { id: "obs-ok", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "no_faces" });

  for (const id of ["obs-withheld", "obs-face", "obs-coarse", "obs-ok"]) {
    sqlite.prepare("UPDATE observations SET exact_lat = 35.6812, exact_lng = 139.7671, created_at = '2026-06-01T00:00:00Z' WHERE observation_id = ?").run(id);
    sqlite.prepare("UPDATE observation_data_rights SET record_consent = 'public_summary' WHERE visit_id = ?").run(id);
    sqlite.prepare("INSERT INTO record_place_memberships VALUES (?, 'plc-1', 'confirmed', 'place', NULL)").run(id);
    await refreshPublicReadmodel(id, env);
  }

  // 1. Search
  const searchAll = await querySearchV2Results("夏", "records", env.OBS_DB as never);
  const searchIds = searchAll.records.map((r) => r.observationId);
  assert.equal(searchIds.includes("obs-withheld"), false);
  assert.equal(searchIds.includes("obs-face"), false);
  assert.equal(searchIds.includes("obs-coarse"), true);
  assert.equal(searchIds.includes("obs-ok"), true);
  assert.equal(searchAll.records.find((r) => r.observationId === "obs-coarse")?.areaLabel, null);
  assert.equal(searchAll.records.find((r) => r.observationId === "obs-ok")?.areaLabel, "渋谷区");

  // 2. Place records/photos
  const placeData = await loadPlacePublicRecordsAndPhotos(env.OBS_DB as never, "plc-1");
  const placeIds = placeData.records.map((r) => r.observationId);
  assert.deepEqual(placeIds.sort(), ["obs-coarse", "obs-ok"]);

  // 3. Species surface
  assert.equal(await loadSpeciesSurfaceData(env.OBS_DB as never, "ミゾゴイ", async () => new Map()), null);
  const hiyodori = await loadSpeciesSurfaceData(env.OBS_DB as never, "ヒヨドリ", async () => new Map());
  assert.equal(hiyodori, null);
  const tancho = await loadSpeciesSurfaceData(env.OBS_DB as never, "タンチョウ", async () => new Map());
  assert.ok(tancho);
  assert.equal(tancho.total, 1);
  assert.equal(tancho.cells[0]?.cell, "35.7,139.8");
  assert.equal(tancho.areas.length, 0);

  // 4. Map view & place summary
  const mapRows = await queryPublicMapRows(env);
  const mapIds = mapRows.map((r) => r.observation_id);
  assert.equal(mapIds.includes("obs-withheld"), false);
  assert.equal(mapIds.includes("obs-face"), false);
  assert.equal(mapRows.find((r) => r.observation_id === "obs-coarse")?.public_cell, "35.7,139.8");

  const placeCands = await loadNewCandidates(env.OBS_DB as never, "plc-1");
  const candIds = placeCands.map((c) => c.id);
  assert.equal(candIds.includes("obs-withheld"), false);
  assert.equal(candIds.includes("obs-face"), false);
  assert.equal(candIds.includes("obs-coarse"), true);
  assert.equal(candIds.includes("obs-ok"), true);

  // 5. Region counts
  const regionCounts = await loadRegionCounts(env.OBS_DB as never, "渋谷区");
  assert.equal(regionCounts.records, 1);
  assert.equal(regionCounts.species, 1);

  // 6. Owner view still shows own withheld & face-pending records
  const myRes = await handleMyRecordsApi(new URL("https://zukan.earth/api/v1/my/records"), { userId: "user-1" }, env.OBS_DB as never);
  assert.equal(myRes.status, 200);
  const myJson = (await myRes.json()) as { records: Array<{ observationId: string }> };
  const myIds = myJson.records.map((r) => r.observationId);
  assert.deepEqual(myIds.sort(), ["obs-coarse", "obs-face", "obs-ok", "obs-withheld"]);
});

test("scheduled backfill re-evaluates un-evaluated public withheld record and removes readmodel row after one tick", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS public_map_snapshot_records_v1 (
      snapshot_key TEXT,
      occurrence_id TEXT,
      visit_id TEXT,
      observed_at TEXT,
      observed_year INTEGER,
      taxon_group TEXT,
      display_name TEXT,
      is_ai_candidate INTEGER,
      is_awaiting_id INTEGER,
      locality_label TEXT,
      locality_scope TEXT,
      cell_1000 TEXT,
      cell_3000 TEXT,
      cell_10000 TEXT,
      asset_count INTEGER,
      PRIMARY KEY (snapshot_key, occurrence_id)
    );
    CREATE TABLE IF NOT EXISTS public_map_snapshot_meta (
      snapshot_key TEXT PRIMARY KEY,
      generated_at TEXT,
      source_sample_size INTEGER,
      public_record_count INTEGER,
      refreshed_by TEXT,
      policy_json TEXT
    );
  `);
  seedObservation(sqlite, { id: "obs-legacy-withheld", taxonLabel: "ミゾゴイ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES ('obs-legacy-withheld', '35.68,139.77', '2026-06-01T00:00:00Z', 'ミゾゴイ', 0, '2026-06', '渋谷区')"
  ).run();
  sqlite.prepare(
    "INSERT INTO public_map_snapshot_records_v1 (snapshot_key, occurrence_id, visit_id, observed_at, observed_year, taxon_group, display_name, is_ai_candidate, is_awaiting_id, locality_label, locality_scope, cell_1000, cell_3000, cell_10000, asset_count) VALUES ('public-map:v1:global', 'occ:obs-legacy-withheld:0', 'obs-legacy-withheld', '2026-06-01T00:00:00Z', 2026, 'bird', 'ミゾゴイ', 0, 0, '渋谷区', 'blurred', '35.68,139.77', '35.68,139.77', '35.68,139.77', 0)"
  ).run();

  const tick1 = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.equal(tick1.processed, 1);
  assert.equal(sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-legacy-withheld"), undefined);
  assert.equal(sqlite.prepare("SELECT * FROM public_map_snapshot_records_v1 WHERE visit_id = ?").get("obs-legacy-withheld"), undefined);
  const rights = sqlite.prepare("SELECT source_payload_json FROM observation_data_rights WHERE visit_id = ?").get("obs-legacy-withheld") as { source_payload_json: string };
  assert.equal(JSON.parse(rights.source_payload_json).publicSafetyGateVersion, 1);

  const tick2 = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.equal(tick2.processed, 0);
});
