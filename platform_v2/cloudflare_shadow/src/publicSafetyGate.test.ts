import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { addPublicSafetyOverrideAndReevaluate, liftPublicSafetyOverrideAndReevaluate, queryPublicMapRows, refreshPublicReadmodel, runScheduledPublicSafetyGateBackfill, updateCompatibleOccurrenceLocation } from "./index";
import {
  PUBLIC_MEDIA_WITHHELD_ASSET_COUNT,
  PUBLIC_SAFETY_GATE_VERSION,
  applyCoarsenedPublicCell,
  buildCoarseGeneralization,
  evaluatePublicSafetyGate,
  generalizationForPublishedCell,
  reevaluatePublicSafetyOverrideTarget,
  resolvePublicSafetyGateForObservation,
  type PublicSafetyGateDb,
} from "./publicSafetyGate";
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
    { action: "withhold", coarsen: "none", generalization: null, reason: "sensitive_species:withhold", mediaWithheld: false }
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
    { action: "publish", coarsen: "none", generalization: null, reason: null, mediaWithheld: false }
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

test("face unavailable holds public row, then publishes once resolved", async () => {
  const { sqlite, env } = createTestEnv();
  const db = (env as unknown as { OBS_DB: PublicSafetyGateDb }).OBS_DB;
  seedObservation(sqlite, { id: "obs-face-unavailable", taxonLabel: "スズメ", facePrivacy: "unavailable" });

  await refreshPublicReadmodel("obs-face-unavailable", env);
  assert.equal(
    sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-face-unavailable"),
    undefined
  );

  const held = await resolvePublicSafetyGateForObservation(db, "obs-face-unavailable");
  assert.equal(held.action, "hold");
  assert.equal(held.reason, "face_privacy:unavailable");

  sqlite.prepare(
    "UPDATE asset_ledger SET public_derivative_metadata_json = ? WHERE observation_id = ?"
  ).run(JSON.stringify({ facePrivacy: "no_faces" }), "obs-face-unavailable");

  await refreshPublicReadmodel("obs-face-unavailable", env);
  const row = sqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("obs-face-unavailable") as {
    observation_id: string;
  } | undefined;
  assert.ok(row);
});

test("face unavailable holds with its own reason and pending wins when both are present", () => {
  const held = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "none",
    hasPendingFacePrivacy: false,
    hasUnavailableFacePrivacy: true,
  });
  assert.equal(held.action, "hold");
  assert.equal(held.reason, "face_privacy:unavailable");

  const pendingWins = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "none",
    hasPendingFacePrivacy: true,
    hasUnavailableFacePrivacy: true,
  });
  assert.equal(pendingWins.action, "hold");
  assert.equal(pendingWins.reason, "face_privacy:pending");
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
  assert.deepEqual(JSON.parse(rights.source_payload_json), { publicSafetyGateVersion: PUBLIC_SAFETY_GATE_VERSION });
});

function installPlaceRegistry(sqlite: DatabaseSync) {
  sqlite.exec(observationsMigration("0017_public_map_snapshot_records.sql"));
  sqlite.exec(`
    ALTER TABLE asset_ledger ADD COLUMN width INTEGER;
    ALTER TABLE asset_ledger ADD COLUMN height INTEGER;
    ALTER TABLE asset_ledger ADD COLUMN bytes INTEGER;
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT, superseded_by_place_id TEXT, locality_label TEXT, municipality TEXT, prefecture TEXT, metadata_json TEXT, place_kind TEXT, verification_status TEXT, official_status TEXT, public_summary TEXT);
    CREATE TABLE place_boundaries (place_id TEXT, is_primary INTEGER, valid_to TEXT, superseded_by_boundary_id TEXT, bbox_south REAL, bbox_north REAL, bbox_west REAL, bbox_east REAL, boundary_geojson TEXT, confidence REAL, precision_kind TEXT, validation_state TEXT, boundary_version INTEGER);
    CREATE TABLE place_policies (place_policy_id TEXT, place_id TEXT, valid_to TEXT, last_checked_at TEXT, updated_at TEXT, recording_policy TEXT, public_location_mode TEXT, contribution_cta_mode TEXT, official_rule_url TEXT, verification_status TEXT);
    CREATE TABLE place_aliases (place_id TEXT, alias TEXT, language_code TEXT, valid_to TEXT, confidence REAL);
    CREATE TABLE place_source_references (source_reference_id TEXT, place_id TEXT, source_type TEXT, source_id TEXT, source_url TEXT, source_confidence REAL, verification_status TEXT, last_checked_at TEXT, valid_to TEXT, superseded_by_source_reference_id TEXT, precedence_rank INTEGER);
    CREATE TABLE place_facilities (place_id TEXT, facility_kind TEXT, label TEXT, availability_status TEXT, confidence REAL, last_checked_at TEXT, source_reference_id TEXT, valid_to TEXT);
    CREATE TABLE production_import_evidence_assets (visit_id TEXT, asset_role TEXT);
    CREATE TABLE place_content_items (place_id TEXT, content_kind TEXT, title TEXT, body TEXT, starts_at TEXT, ends_at TEXT, last_checked_at TEXT, source_reference_id TEXT, content_status TEXT, created_at TEXT);
  `);
  sqlite.prepare(
    "INSERT INTO places (place_id, canonical_name, public_profile_status, locality_label, municipality, prefecture, place_kind, verification_status, official_status) VALUES ('plc-1', '代々木公園', 'published', '東京都渋谷区', '渋谷区', '東京都', 'park', 'verified', 'official')"
  ).run();
  sqlite.prepare(
    "INSERT INTO place_boundaries (place_id, is_primary, bbox_south, bbox_north, bbox_west, bbox_east, boundary_geojson, confidence, precision_kind, validation_state, boundary_version) VALUES ('plc-1', 1, 35.66, 35.70, 139.74, 139.80, ?, 0.9, 'exact', 'valid', 1)"
  ).run(
    JSON.stringify({ type: "Polygon", coordinates: [[[139.74, 35.66], [139.80, 35.66], [139.80, 35.70], [139.74, 35.70], [139.74, 35.66]]] })
  );
}

test("public safety gate enforced across search, place, species, map/place summary, region counts while owner view keeps own records", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec(`
    ALTER TABLE observations ADD COLUMN created_at TEXT;
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT, reviewed_state TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT, started_at TEXT);
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY, place_id TEXT, user_id TEXT, exact_lat REAL, exact_lng REAL, public_visibility TEXT, observed_at TEXT);
    CREATE TABLE production_import_occurrences (visit_id TEXT, vernacular_name TEXT, scientific_name TEXT, created_at TEXT, occurrence_id TEXT, taxon_rank TEXT, quality_grade TEXT);
  `);
  installPlaceRegistry(sqlite);

  seedObservation(sqlite, { id: "obs-withheld", taxonLabel: "ミゾゴイ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  seedObservation(sqlite, { id: "obs-face", taxonLabel: "ヒヨドリ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "pending" });
  seedObservation(sqlite, { id: "obs-coarse", taxonLabel: "タンチョウ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "no_faces" });
  seedObservation(sqlite, { id: "obs-ok", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区", facePrivacy: "no_faces" });

  for (const id of ["obs-withheld", "obs-face", "obs-coarse", "obs-ok"]) {
    sqlite.prepare("UPDATE observations SET exact_lat = 35.6812, exact_lng = 139.7671, created_at = '2026-06-01T00:00:00Z' WHERE observation_id = ?").run(id);
    sqlite.prepare("UPDATE observation_data_rights SET record_consent = 'public_summary' WHERE visit_id = ?").run(id);
    sqlite.prepare("INSERT INTO record_place_memberships VALUES (?, 'plc-1', 'confirmed', 'place', NULL, NULL)").run(id);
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
  assert.deepEqual(placeIds.sort(), ["occ:obs-ok:0"]);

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
  assert.ok(regionCounts);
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
  assert.equal(JSON.parse(rights.source_payload_json).publicSafetyGateVersion, PUBLIC_SAFETY_GATE_VERSION);

  const tick2 = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.equal(tick2.processed, 0);
});

const BLOCKED_CONTEXT = { audience_scope: "private", public_precision: "hidden", risk_lane: "normal" };

test("blocked context fixture is actually blocked by the context rule", () => {
  const decision = evaluatePublicSafetyGate({ context: BLOCKED_CONTEXT, speciesTier: "none", hasPendingFacePrivacy: false });
  assert.equal(decision.action, "withhold");
  assert.ok(decision.reason);
  assert.doesNotMatch(decision.reason, /override|sensitive_species|face_privacy/);
});

test("buildCoarseGeneralization distinguishes 100m from 10km", () => {
  const fine = buildCoarseGeneralization("35.68,139.77", "100m");
  assert.match(fine.dataGeneralizations, /100 m/);
  assert.doesNotMatch(fine.dataGeneralizations, /10 km/);
  assert.equal(fine.coordinateUncertaintyInMeters, 100);
  assert.equal(buildCoarseGeneralization(null, "100m").coordinateUncertaintyInMeters, 100);

  const coarseDefault = buildCoarseGeneralization("35.68,139.77");
  const coarseExplicit = buildCoarseGeneralization("35.68,139.77", "10km");
  assert.deepEqual(coarseDefault, coarseExplicit);
  assert.match(coarseDefault.dataGeneralizations, /10 km/);
  assert.ok(coarseDefault.coordinateUncertaintyInMeters >= 5000);
  assert.equal(buildCoarseGeneralization().coordinateUncertaintyInMeters, 10000);
});

test("fine species tier publishes with 100m coarsening and a 100m generalization", () => {
  const decision = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "fine",
    hasPendingFacePrivacy: false,
    publicCell: "35.68,139.77",
  });
  assert.equal(decision.action, "publish");
  assert.equal(decision.coarsen, "100m");
  assert.equal(decision.reason, "sensitive_species:fine");
  assert.equal(decision.mediaWithheld, false);
  assert.ok(decision.generalization);
  assert.match(decision.generalization.dataGeneralizations, /100 m/);
  assert.equal(decision.generalization.coordinateUncertaintyInMeters, 100);
});

test("fine species tier with pending face holds and keeps 100m coarsening", () => {
  const decision = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "fine",
    hasPendingFacePrivacy: true,
    publicCell: "35.68,139.77",
  });
  assert.equal(decision.action, "hold");
  assert.equal(decision.coarsen, "100m");
  assert.equal(decision.reason, "face_privacy:pending");
  assert.equal(decision.mediaWithheld, false);
  assert.ok(decision.generalization);
  assert.match(decision.generalization.dataGeneralizations, /100 m/);

  const coarseHeld = evaluatePublicSafetyGate({ context: null, speciesTier: "coarse", hasPendingFacePrivacy: true });
  assert.equal(coarseHeld.action, "hold");
  assert.equal(coarseHeld.coarsen, "10km");
});

test("mediaWithheld is true only when the record publishes with collection risk", () => {
  for (const speciesTier of ["none", "fine", "coarse"] as const) {
    const risky = evaluatePublicSafetyGate({ context: null, speciesTier, hasPendingFacePrivacy: false, collectionRisk: true });
    assert.equal(risky.action, "publish");
    assert.equal(risky.mediaWithheld, true);

    const safe = evaluatePublicSafetyGate({ context: null, speciesTier, hasPendingFacePrivacy: false, collectionRisk: false });
    assert.equal(safe.action, "publish");
    assert.equal(safe.mediaWithheld, false);

    const unspecified = evaluatePublicSafetyGate({ context: null, speciesTier, hasPendingFacePrivacy: false });
    assert.equal(unspecified.mediaWithheld, false);
  }

  const riskyOrdinary = evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: false, collectionRisk: true });
  assert.deepEqual(riskyOrdinary, { action: "publish", coarsen: "none", generalization: null, reason: null, mediaWithheld: true });

  const held = evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: true, collectionRisk: true });
  assert.equal(held.action, "hold");
  assert.equal(held.mediaWithheld, false);

  const speciesWithheld = evaluatePublicSafetyGate({ context: null, speciesTier: "withhold", hasPendingFacePrivacy: false, collectionRisk: true });
  assert.equal(speciesWithheld.action, "withhold");
  assert.equal(speciesWithheld.mediaWithheld, false);

  const overridden = evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: false, collectionRisk: true, overrideWithhold: true });
  assert.equal(overridden.action, "withhold");
  assert.equal(overridden.mediaWithheld, false);

  const contextBlocked = evaluatePublicSafetyGate({ context: BLOCKED_CONTEXT, speciesTier: "none", hasPendingFacePrivacy: false, collectionRisk: true });
  assert.equal(contextBlocked.action, "withhold");
  assert.equal(contextBlocked.mediaWithheld, false);
});

test("overrideWithhold withholds an otherwise publishable record with an override reason", () => {
  assert.deepEqual(
    evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: false, overrideWithhold: true }),
    { action: "withhold", coarsen: "none", generalization: null, reason: "override:withhold", mediaWithheld: false }
  );
  assert.equal(
    evaluatePublicSafetyGate({ context: null, speciesTier: "none", hasPendingFacePrivacy: false, overrideWithhold: false }).action,
    "publish"
  );
});

test("gate priority is context block > override > species withhold > face hold > publish", () => {
  const contextOnly = evaluatePublicSafetyGate({ context: BLOCKED_CONTEXT, speciesTier: "none", hasPendingFacePrivacy: false });

  const everything = evaluatePublicSafetyGate({
    context: BLOCKED_CONTEXT,
    speciesTier: "withhold",
    hasPendingFacePrivacy: true,
    overrideWithhold: true,
    collectionRisk: true,
  });
  assert.equal(everything.action, "withhold");
  assert.equal(everything.reason, contextOnly.reason);

  const overrideOverSpeciesAndFace = evaluatePublicSafetyGate({
    context: null,
    speciesTier: "withhold",
    hasPendingFacePrivacy: true,
    overrideWithhold: true,
  });
  assert.equal(overrideOverSpeciesAndFace.action, "withhold");
  assert.equal(overrideOverSpeciesAndFace.reason, "override:withhold");

  for (const speciesTier of ["fine", "coarse"] as const) {
    const overrideOverCoarsen = evaluatePublicSafetyGate({
      context: null,
      speciesTier,
      hasPendingFacePrivacy: true,
      overrideWithhold: true,
      publicCell: "35.68,139.77",
    });
    assert.equal(overrideOverCoarsen.action, "withhold");
    assert.equal(overrideOverCoarsen.reason, "override:withhold");
    assert.equal(overrideOverCoarsen.coarsen, "none");
    assert.equal(overrideOverCoarsen.generalization, null);
  }

  const speciesOverFace = evaluatePublicSafetyGate({ context: null, speciesTier: "withhold", hasPendingFacePrivacy: true });
  assert.equal(speciesOverFace.action, "withhold");
  assert.equal(speciesOverFace.reason, "sensitive_species:withhold");

  const faceOverPublish = evaluatePublicSafetyGate({ context: null, speciesTier: "coarse", hasPendingFacePrivacy: true });
  assert.equal(faceOverPublish.action, "hold");
  assert.equal(faceOverPublish.reason, "face_privacy:pending");

  const publish = evaluatePublicSafetyGate({ context: null, speciesTier: "coarse", hasPendingFacePrivacy: false });
  assert.equal(publish.action, "publish");
  assert.equal(publish.reason, "sensitive_species:coarse");
});

test("sensitive list tier string fine resolves to 100m while other tiers keep their meaning and the strictest wins", async () => {
  const { sqlite, env } = createTestEnv();
  const db = (env as unknown as { OBS_DB: PublicSafetyGateDb }).OBS_DB;
  sqlite.exec(`
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES
      ('v1', 'ギフチョウ', 'fine'),
      ('v1', 'luehdorfia japonica', 'fine'),
      ('v1', 'ナゾノイキモノ', 'unexpected_tier');
  `);

  seedObservation(sqlite, { id: "obs-fine", taxonLabel: "ギフチョウ" });
  const fine = await resolvePublicSafetyGateForObservation(db, "obs-fine", { taxonLabel: "ギフチョウ", publicCell: "35.68,139.77" });
  assert.equal(fine.action, "publish");
  assert.equal(fine.coarsen, "100m");
  assert.equal(fine.reason, "sensitive_species:fine");
  assert.equal(fine.mediaWithheld, false);
  assert.match(fine.generalization?.dataGeneralizations ?? "", /100 m/);

  seedObservation(sqlite, { id: "obs-coarse-db", taxonLabel: "タンチョウ" });
  const coarse = await resolvePublicSafetyGateForObservation(db, "obs-coarse-db", { taxonLabel: "タンチョウ" });
  assert.equal(coarse.coarsen, "10km");

  seedObservation(sqlite, { id: "obs-unknown-tier", taxonLabel: "ナゾノイキモノ" });
  const unknownTier = await resolvePublicSafetyGateForObservation(db, "obs-unknown-tier", { taxonLabel: "ナゾノイキモノ" });
  assert.equal(unknownTier.action, "publish");
  assert.equal(unknownTier.coarsen, "10km");

  seedObservation(sqlite, { id: "obs-fine-and-coarse", taxonLabel: "ギフチョウ" });
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-fc', 'occ:obs-fine-and-coarse:0', 'expert-1', 'Grus japonensis', 'support', 1)"
  ).run();
  const fineAndCoarse = await resolvePublicSafetyGateForObservation(db, "obs-fine-and-coarse", { taxonLabel: "ギフチョウ" });
  assert.equal(fineAndCoarse.coarsen, "10km");

  seedObservation(sqlite, { id: "obs-fine-and-withhold", taxonLabel: "ギフチョウ" });
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-fw', 'occ:obs-fine-and-withhold:0', 'expert-1', 'Gorsachius goisagi', 'support', 1)"
  ).run();
  const fineAndWithhold = await resolvePublicSafetyGateForObservation(db, "obs-fine-and-withhold", { taxonLabel: "ギフチョウ" });
  assert.equal(fineAndWithhold.action, "withhold");
  assert.equal(fineAndWithhold.reason, "sensitive_species:withhold");

  seedObservation(sqlite, { id: "obs-fine-face", taxonLabel: "ギフチョウ", facePrivacy: "pending" });
  const fineFace = await resolvePublicSafetyGateForObservation(db, "obs-fine-face", { taxonLabel: "ギフチョウ" });
  assert.equal(fineFace.action, "hold");
  assert.equal(fineFace.coarsen, "100m");
});

const observationsMigration = (name: string) =>
  readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");

function createStep2TestEnv() {
  const base = createTestEnv();
  base.sqlite.exec(observationsMigration("0097_public_safety_collection_risk_overrides.sql"));
  base.sqlite.exec(
    "CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT, reviewed_state TEXT);"
  );
  const db = (base.env as unknown as { OBS_DB: PublicSafetyGateDb }).OBS_DB;
  return { ...base, db };
}

const insertOverride = (
  sqlite: DatabaseSync,
  row: { id: string; targetType: string; targetKey: string; liftedAt?: number | null }
) => {
  sqlite.prepare(
    `INSERT INTO public_safety_overrides (id, target_type, target_key, effect, reason, created_by, created_at, lifted_at, lifted_by)
     VALUES (?, ?, ?, 'withhold', 'test', 'admin-1', 1780000000, ?, ?)`
  ).run(row.id, row.targetType, row.targetKey, row.liftedAt ?? null, row.liftedAt ? "admin-2" : null);
};

test("migration 0097 is additive on the real sensitive list schema and keeps existing rows at collection_risk 0", () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(observationsMigration("0085_gbif_export.sql"));
  sqlite.exec(`
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'タンチョウ', 'coarse'), ('v1', 'ミゾゴイ', 'withhold');
  `);
  sqlite.exec(observationsMigration("0097_public_safety_collection_risk_overrides.sql"));

  const rows = sqlite.prepare(
    "SELECT name_key, tier, collection_risk, collection_risk_source FROM gbif_sensitive_taxa ORDER BY tier"
  ).all() as Array<{ name_key: string; tier: string; collection_risk: number; collection_risk_source: string | null }>;
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { name_key: "タンチョウ", tier: "coarse", collection_risk: 0, collection_risk_source: null },
    { name_key: "ミゾゴイ", tier: "withhold", collection_risk: 0, collection_risk_source: null },
  ]);

  insertOverride(sqlite, { id: "ovr-1", targetType: "name_key", targetKey: "タンチョウ" });
  assert.throws(() => insertOverride(sqlite, { id: "ovr-2", targetType: "taxon", targetKey: "タンチョウ" }));
  assert.throws(() =>
    sqlite.prepare(
      "INSERT INTO public_safety_overrides (id, target_type, target_key, effect, reason, created_by, created_at) VALUES ('ovr-3', 'place', 'plc-1', 'coarse', 'r', 'a', 1)"
    ).run()
  );
  const plan = sqlite.prepare(
    "EXPLAIN QUERY PLAN SELECT 1 FROM public_safety_overrides WHERE lifted_at IS NULL AND effect = 'withhold' AND target_type = 'place' AND target_key IN ('plc-1')"
  ).all() as Array<{ detail: string }>;
  assert.ok(plan.some((step) => step.detail.includes("idx_public_safety_overrides_active_target")));
});

test("collection risk mark on a matching sensitive row reaches the decision as publish without media", async () => {
  const { sqlite, db } = createStep2TestEnv();
  sqlite.exec(`
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier, collection_risk, collection_risk_source) VALUES
      ('v1', 'エビネ', 'coarse', 1, 'moe-collection-pressure'),
      ('v1', 'calanthe discolor', 'coarse', 0, NULL);
  `);

  seedObservation(sqlite, { id: "obs-risk", taxonLabel: "エビネ" });
  const risk = await resolvePublicSafetyGateForObservation(db, "obs-risk", { taxonLabel: "エビネ", publicCell: "35.68,139.77" });
  assert.equal(risk.action, "publish");
  assert.equal(risk.coarsen, "10km");
  assert.equal(risk.mediaWithheld, true);

  seedObservation(sqlite, { id: "obs-risk-ident", taxonLabel: "Calanthe discolor" });
  const unmarked = await resolvePublicSafetyGateForObservation(db, "obs-risk-ident", { taxonLabel: "Calanthe discolor" });
  assert.equal(unmarked.action, "publish");
  assert.equal(unmarked.mediaWithheld, false);

  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-risk', 'occ:obs-risk-ident:0', 'expert-1', 'エビネ', 'support', 1)"
  ).run();
  const oneOfMany = await resolvePublicSafetyGateForObservation(db, "obs-risk-ident", { taxonLabel: "Calanthe discolor" });
  assert.equal(oneOfMany.mediaWithheld, true);

  seedObservation(sqlite, { id: "obs-no-risk", taxonLabel: "タンチョウ" });
  const coarseOnly = await resolvePublicSafetyGateForObservation(db, "obs-no-risk", { taxonLabel: "タンチョウ" });
  assert.equal(coarseOnly.action, "publish");
  assert.equal(coarseOnly.mediaWithheld, false);

  seedObservation(sqlite, { id: "obs-risk-face", taxonLabel: "エビネ", facePrivacy: "pending" });
  const held = await resolvePublicSafetyGateForObservation(db, "obs-risk-face", { taxonLabel: "エビネ" });
  assert.equal(held.action, "hold");
  assert.equal(held.mediaWithheld, false);
});

test("an active name_key override withholds the record and a lifted one does not", async () => {
  const { sqlite, db } = createStep2TestEnv();
  seedObservation(sqlite, { id: "obs-ovr", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-ovr-other", taxonLabel: "ハシブトガラス" });

  const before = await resolvePublicSafetyGateForObservation(db, "obs-ovr", { taxonLabel: "スズメ" });
  assert.equal(before.action, "publish");

  insertOverride(sqlite, { id: "ovr-lifted", targetType: "name_key", targetKey: "スズメ", liftedAt: 1780000500 });
  const lifted = await resolvePublicSafetyGateForObservation(db, "obs-ovr", { taxonLabel: "スズメ" });
  assert.equal(lifted.action, "publish");
  assert.equal(lifted.reason, null);

  insertOverride(sqlite, { id: "ovr-active", targetType: "name_key", targetKey: "スズメ" });
  const active = await resolvePublicSafetyGateForObservation(db, "obs-ovr", { taxonLabel: "スズメ" });
  assert.equal(active.action, "withhold");
  assert.equal(active.reason, "override:withhold");
  assert.equal(active.mediaWithheld, false);

  const other = await resolvePublicSafetyGateForObservation(db, "obs-ovr-other", { taxonLabel: "ハシブトガラス" });
  assert.equal(other.action, "publish");

  sqlite.prepare("UPDATE public_safety_overrides SET lifted_at = 1780000900, lifted_by = 'admin-2' WHERE id = 'ovr-active'").run();
  const afterLift = await resolvePublicSafetyGateForObservation(db, "obs-ovr", { taxonLabel: "スズメ" });
  assert.equal(afterLift.action, "publish");

  seedObservation(sqlite, { id: "obs-ovr-ident", taxonLabel: "ハシブトガラス" });
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-ovr', 'occ:obs-ovr-ident:0', 'expert-1', 'ムクドリ', 'support', 1)"
  ).run();
  insertOverride(sqlite, { id: "ovr-ident", targetType: "name_key", targetKey: "ムクドリ" });
  const viaIdent = await resolvePublicSafetyGateForObservation(db, "obs-ovr-ident", { taxonLabel: "ハシブトガラス" });
  assert.equal(viaIdent.action, "withhold");
  assert.equal(viaIdent.reason, "override:withhold");
});

test("a place override withholds records of that place only and never matches a record without a place", async () => {
  const { sqlite, db } = createStep2TestEnv();
  seedObservation(sqlite, { id: "obs-in-place", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-other-place", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-no-place", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-removed-place", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-named-like-place", taxonLabel: "plc-1" });
  sqlite.exec(`
    INSERT INTO record_place_memberships VALUES ('obs-in-place', 'plc-1', 'confirmed', 'place', NULL, NULL);
    INSERT INTO record_place_memberships VALUES ('obs-other-place', 'plc-2', 'confirmed', 'place', NULL, NULL);
    INSERT INTO record_place_memberships VALUES ('obs-removed-place', 'plc-1', 'confirmed', 'place', '2026-06-02T00:00:00Z', NULL);
  `);
  insertOverride(sqlite, { id: "ovr-place", targetType: "place", targetKey: "plc-1" });

  const inPlace = await resolvePublicSafetyGateForObservation(db, "obs-in-place", { taxonLabel: "スズメ" });
  assert.equal(inPlace.action, "withhold");
  assert.equal(inPlace.reason, "override:withhold");

  for (const id of ["obs-other-place", "obs-no-place", "obs-removed-place"]) {
    const decision = await resolvePublicSafetyGateForObservation(db, id, { taxonLabel: "スズメ" });
    assert.equal(decision.action, "publish", id);
  }

  const nameCollision = await resolvePublicSafetyGateForObservation(db, "obs-named-like-place", { taxonLabel: "plc-1" });
  assert.equal(nameCollision.action, "publish");

  sqlite.prepare("UPDATE public_safety_overrides SET lifted_at = 1780000900 WHERE id = 'ovr-place'").run();
  const lifted = await resolvePublicSafetyGateForObservation(db, "obs-in-place", { taxonLabel: "スズメ" });
  assert.equal(lifted.action, "publish");
});

test("environments without the overrides table or the collection_risk column keep the previous decisions", async () => {
  const { sqlite, env } = createTestEnv();
  const db = (env as unknown as { OBS_DB: PublicSafetyGateDb }).OBS_DB;
  assert.throws(() => sqlite.prepare("SELECT 1 FROM public_safety_overrides").get(), /no such table/);
  assert.throws(() => sqlite.prepare("SELECT collection_risk FROM gbif_sensitive_taxa").get(), /no such column/);

  seedObservation(sqlite, { id: "obs-pre-plain", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-pre-coarse", taxonLabel: "タンチョウ" });
  seedObservation(sqlite, { id: "obs-pre-withhold", taxonLabel: "ミゾゴイ" });

  assert.deepEqual(
    await resolvePublicSafetyGateForObservation(db, "obs-pre-plain", { taxonLabel: "スズメ" }),
    { action: "publish", coarsen: "none", generalization: null, reason: null, mediaWithheld: false }
  );
  const coarse = await resolvePublicSafetyGateForObservation(db, "obs-pre-coarse", { taxonLabel: "タンチョウ" });
  assert.equal(coarse.action, "publish");
  assert.equal(coarse.coarsen, "10km");
  assert.equal(coarse.mediaWithheld, false);
  const withhold = await resolvePublicSafetyGateForObservation(db, "obs-pre-withhold", { taxonLabel: "ミゾゴイ" });
  assert.equal(withhold.action, "withhold");
  assert.equal(withhold.reason, "sensitive_species:withhold");

  await refreshPublicReadmodel("obs-pre-plain", env);
  assert.ok(sqlite.prepare("SELECT * FROM readmodel_public_observations WHERE observation_id = ?").get("obs-pre-plain"));

  sqlite.exec(observationsMigration("0097_public_safety_collection_risk_overrides.sql"));
  insertOverride(sqlite, { id: "ovr-no-memberships", targetType: "name_key", targetKey: "スズメ" });
  assert.throws(() => sqlite.prepare("SELECT 1 FROM record_place_memberships").get(), /no such table/);
  const withoutMemberships = await resolvePublicSafetyGateForObservation(db, "obs-pre-plain", { taxonLabel: "スズメ" });
  assert.equal(withoutMemberships.action, "withhold");
  assert.equal(withoutMemberships.reason, "override:withhold");
});

const readmodelRow = (sqlite: DatabaseSync, id: string) =>
  sqlite.prepare(
    "SELECT public_cell, public_area_label, asset_count FROM readmodel_public_observations WHERE observation_id = ?"
  ).get(id) as { public_cell: string; public_area_label: string | null; asset_count: number } | undefined;

const rightsPayload = (sqlite: DatabaseSync, id: string) =>
  JSON.parse(
    (sqlite.prepare("SELECT source_payload_json FROM observation_data_rights WHERE visit_id = ?").get(id) as { source_payload_json: string })
      .source_payload_json
  ) as { dataGeneralizations?: string; coordinateUncertaintyInMeters?: number; publicSafetyGateVersion?: number };

test("applyCoarsenedPublicCell snaps to a 100m grid, never refines a coarser cell, and keeps 10km behavior", () => {
  assert.equal(applyCoarsenedPublicCell("35.68123,139.76789", "100m"), "35.681,139.768");
  assert.equal(applyCoarsenedPublicCell("cell:35.681249,139.767891", "100m"), "cell:35.681,139.768");
  assert.equal(applyCoarsenedPublicCell("35.681,139.768", "100m"), "35.681,139.768");
  assert.equal(applyCoarsenedPublicCell("35.68,139.77", "100m"), "35.68,139.77");
  assert.equal(applyCoarsenedPublicCell("35.7,139.8", "100m"), "35.7,139.8");
  assert.equal(applyCoarsenedPublicCell("hidden", "100m"), "hidden");
  assert.equal(applyCoarsenedPublicCell("unknown", "100m"), "unknown");
  assert.equal(applyCoarsenedPublicCell("35.68,139.77", "10km"), "35.7,139.8");
  assert.equal(applyCoarsenedPublicCell("35.68,139.77", "none"), "35.68,139.77");
  assert.equal(applyCoarsenedPublicCell("35.68123,139.76789", "none"), "35.68123,139.76789");

  const fine = evaluatePublicSafetyGate({ context: null, speciesTier: "fine", hasPendingFacePrivacy: false });
  assert.equal(generalizationForPublishedCell(fine, "35.681,139.768")?.coordinateUncertaintyInMeters, 100);
  assert.equal(generalizationForPublishedCell(fine, "35.68,139.77"), null);
  const coarse = evaluatePublicSafetyGate({ context: null, speciesTier: "coarse", hasPendingFacePrivacy: false });
  assert.deepEqual(generalizationForPublishedCell(coarse, "35.7,139.8"), coarse.generalization);
});

test("fine tier through refreshPublicReadmodel publishes a 100m cell with matching 100m metadata and never the precise cell", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'ギフチョウ', 'fine')");

  seedObservation(sqlite, { id: "obs-fine-precise", taxonLabel: "ギフチョウ", publicCell: "35.681249,139.767891", publicAreaLabel: "渋谷区" });
  await refreshPublicReadmodel("obs-fine-precise", env);
  const precise = readmodelRow(sqlite, "obs-fine-precise");
  assert.ok(precise);
  assert.equal(precise.public_cell, "35.681,139.768");
  assert.equal(precise.public_area_label, "渋谷区");
  const precisePayload = rightsPayload(sqlite, "obs-fine-precise");
  assert.match(precisePayload.dataGeneralizations ?? "", /100 m/);
  assert.equal(precisePayload.coordinateUncertaintyInMeters, 100);

  seedObservation(sqlite, { id: "obs-fine-standard", taxonLabel: "ギフチョウ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare("UPDATE observations SET exact_lat = 35.681249, exact_lng = 139.767891 WHERE observation_id = 'obs-fine-standard'").run();
  await refreshPublicReadmodel("obs-fine-standard", env);
  const standard = readmodelRow(sqlite, "obs-fine-standard");
  assert.ok(standard);
  assert.equal(standard.public_cell, "35.68,139.77");
  assert.equal(standard.public_area_label, "渋谷区");
  const standardPayload = rightsPayload(sqlite, "obs-fine-standard");
  assert.equal(standardPayload.dataGeneralizations, undefined);
  assert.equal(standardPayload.coordinateUncertaintyInMeters, undefined);

  seedObservation(sqlite, { id: "obs-coarse-still", taxonLabel: "タンチョウ", publicCell: "43.06,144.35", publicAreaLabel: "釧路市" });
  await refreshPublicReadmodel("obs-coarse-still", env);
  assert.equal(readmodelRow(sqlite, "obs-coarse-still")?.public_cell, "43.1,144.4");
  assert.equal(readmodelRow(sqlite, "obs-coarse-still")?.public_area_label, null);
  assert.match(rightsPayload(sqlite, "obs-coarse-still").dataGeneralizations ?? "", /10 km/);
});

function createStep3SurfaceEnv() {
  const base = createStep2TestEnv();
  installPlaceRegistry(base.sqlite);
  base.sqlite.exec(`
    ALTER TABLE observations ADD COLUMN created_at TEXT;
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT, started_at TEXT);
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY, place_id TEXT, user_id TEXT, exact_lat REAL, exact_lng REAL, public_visibility TEXT, observed_at TEXT);
    CREATE TABLE production_import_occurrences (visit_id TEXT, vernacular_name TEXT, scientific_name TEXT, created_at TEXT, occurrence_id TEXT, taxon_rank TEXT, quality_grade TEXT);
    INSERT INTO places (place_id, canonical_name, public_profile_status, locality_label, municipality, prefecture, place_kind) VALUES ('plc-2', '井の頭公園', 'published', '東京都武蔵野市', '武蔵野市', '東京都', 'park');
  `);
  const seedPlaced = (id: string, taxonLabel: string, placeId: string | null = "plc-1") => {
    seedObservation(base.sqlite, { id, taxonLabel, publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
    base.sqlite.prepare("UPDATE observations SET exact_lat = 35.6812, exact_lng = 139.7671, created_at = '2026-06-01T00:00:00Z' WHERE observation_id = ?").run(id);
    base.sqlite.prepare("UPDATE observation_data_rights SET record_consent = 'public_summary' WHERE visit_id = ?").run(id);
    if (placeId) base.sqlite.prepare("INSERT INTO record_place_memberships VALUES (?, ?, 'confirmed', 'place', NULL, NULL)").run(id, placeId);
  };
  return { ...base, seedPlaced };
}

test("mediaWithheld records are public without photos on public surfaces while other records keep theirs", async () => {
  const { sqlite, env, seedPlaced } = createStep3SurfaceEnv();
  sqlite.exec(`
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier, collection_risk, collection_risk_source) VALUES
      ('v1', 'エビネ', 'coarse', 1, 'test'),
      ('v1', 'サギソウ', 'coarse', 0, NULL);
  `);
  seedPlaced("obs-risk", "エビネ");
  seedPlaced("obs-plain-sensitive", "サギソウ");
  seedPlaced("obs-ordinary", "スズメ");
  seedPlaced("obs-stale-count", "メジロ");
  for (const id of ["obs-risk", "obs-plain-sensitive", "obs-ordinary", "obs-stale-count"]) await refreshPublicReadmodel(id, env);
  sqlite.exec("UPDATE readmodel_public_observations SET asset_count = 0 WHERE observation_id = 'obs-stale-count'");

  assert.equal(readmodelRow(sqlite, "obs-risk")?.asset_count, PUBLIC_MEDIA_WITHHELD_ASSET_COUNT);
  assert.equal(readmodelRow(sqlite, "obs-risk")?.public_cell, "35.7,139.8");
  assert.equal(readmodelRow(sqlite, "obs-plain-sensitive")?.asset_count, 1);
  assert.equal(readmodelRow(sqlite, "obs-ordinary")?.asset_count, 1);

  const mapRows = await queryPublicMapRows(env);
  assert.equal(mapRows.find((r) => r.observation_id === "obs-risk")?.asset_count, 0);
  assert.equal(mapRows.find((r) => r.observation_id === "obs-ordinary")?.asset_count, 1);

  const place = await loadPlacePublicRecordsAndPhotos(env.OBS_DB as never, "plc-1");
  const placeRecord = (id: string) => place.records.find((r) => r.observationId === `occ:${id}:0`);
  assert.equal(placeRecord("obs-risk"), undefined);
  assert.equal(place.photos.some((photo) => photo.photoUrl?.includes("obs-risk")), false);
  assert.equal(placeRecord("obs-ordinary")?.photoUrl, "/derived/obs-ordinary.webp");
  assert.equal(placeRecord("obs-ordinary")?.observedAt, "2026-06-01T10:00:00Z");
  assert.equal(placeRecord("obs-stale-count")?.photoUrl, "/derived/obs-stale-count.webp");
  assert.equal(place.counts.records, place.records.length);
  assert.equal(place.counts.photos, place.photos.length);
  assert.ok(place.photos.every((photo) => photo.photoUrl));

  const search = await querySearchV2Results("夏", "records", env.OBS_DB as never);
  const searchRecord = (id: string) => search.records.find((r) => r.observationId === id);
  assert.ok(searchRecord("obs-risk"));
  assert.equal(searchRecord("obs-risk")?.assetId, null);
  assert.equal(searchRecord("obs-ordinary")?.assetId, "asset-obs-ordinary");

  const mine = await handleMyRecordsApi(new URL("https://zukan.earth/api/v1/my/records"), { userId: "user-1" }, env.OBS_DB as never);
  const mineJson = (await mine.json()) as { records: Array<{ observationId: string; [key: string]: unknown }> };
  const ownRisk = mineJson.records.find((r) => r.observationId === "obs-risk");
  assert.ok(ownRisk);
  assert.match(JSON.stringify(ownRisk), /asset-obs-risk/);

  sqlite.exec("UPDATE gbif_sensitive_taxa SET collection_risk = 0 WHERE name_key = 'エビネ'");
  await refreshPublicReadmodel("obs-risk", env);
  assert.equal(readmodelRow(sqlite, "obs-risk")?.asset_count, 1);
  const placeAfter = await loadPlacePublicRecordsAndPhotos(env.OBS_DB as never, "plc-1");
  assert.equal(placeAfter.photos.some((photo) => photo.photoUrl?.includes("obs-risk") && photo.observationId !== "occ:obs-risk:0"), false);
});

test("adding a name_key override removes published records at once, lifting restores them, and other records do not move", async () => {
  const { sqlite, env, seedPlaced } = createStep3SurfaceEnv();
  seedPlaced("obs-target-a", "スズメ");
  seedPlaced("obs-target-b", "ハシブトガラス");
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-b', 'occ:obs-target-b:0', 'expert-1', 'スズメ', 'support', 1)"
  ).run();
  seedPlaced("obs-other", "ヒヨドリ");
  seedPlaced("obs-target-withheld-species", "ミゾゴイ");
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-w', 'occ:obs-target-withheld-species:0', 'expert-1', 'スズメ', 'support', 1)"
  ).run();
  for (const id of ["obs-target-a", "obs-target-b", "obs-other", "obs-target-withheld-species"]) await refreshPublicReadmodel(id, env);
  assert.ok(readmodelRow(sqlite, "obs-target-a"));
  assert.ok(readmodelRow(sqlite, "obs-target-b"));
  assert.ok(readmodelRow(sqlite, "obs-other"));
  assert.equal(readmodelRow(sqlite, "obs-target-withheld-species"), undefined);
  const otherUpdatedAt = () =>
    (sqlite.prepare("SELECT updated_at FROM readmodel_public_observations WHERE observation_id = 'obs-other'").get() as { updated_at: string }).updated_at;
  sqlite.exec("UPDATE readmodel_public_observations SET updated_at = '2000-01-01 00:00:00' WHERE observation_id = 'obs-other'");

  const added = await addPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: " スズメ ", reason: "採取の報告", createdBy: "admin-1" });
  assert.equal(added.created, true);
  assert.equal(added.processed, 3);
  assert.equal(added.remaining, 0);
  assert.equal(added.nextCursor, null);
  assert.equal(readmodelRow(sqlite, "obs-target-a"), undefined);
  assert.equal(readmodelRow(sqlite, "obs-target-b"), undefined);
  assert.ok(readmodelRow(sqlite, "obs-other"));
  assert.equal(otherUpdatedAt(), "2000-01-01 00:00:00");
  const place = await loadPlacePublicRecordsAndPhotos(env.OBS_DB as never, "plc-1");
  assert.deepEqual(place.records.map((r) => r.observationId), ["occ:obs-other:0"]);
  assert.deepEqual((await queryPublicMapRows(env)).map((r) => r.observation_id), ["obs-other"]);
  const stored = sqlite.prepare("SELECT target_type, target_key, effect, reason, created_by, lifted_at FROM public_safety_overrides WHERE id = ?").get(added.overrideId) as Record<string, unknown>;
  assert.deepEqual({ ...stored }, { target_type: "name_key", target_key: "スズメ", effect: "withhold", reason: "採取の報告", created_by: "admin-1", lifted_at: null });

  const again = await addPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "スズメ", reason: "重複", createdBy: "admin-2" });
  assert.equal(again.created, false);
  assert.equal(again.overrideId, added.overrideId);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM public_safety_overrides").get() as { n: number }).n, 1);

  const lifted = await liftPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "スズメ", liftedBy: "admin-2" });
  assert.equal(lifted.lifted, 1);
  assert.equal(lifted.processed, 3);
  assert.equal(lifted.remaining, 0);
  assert.ok(readmodelRow(sqlite, "obs-target-a"));
  assert.ok(readmodelRow(sqlite, "obs-target-b"));
  assert.equal(readmodelRow(sqlite, "obs-target-withheld-species"), undefined);
  assert.equal(otherUpdatedAt(), "2000-01-01 00:00:00");
  const liftedRow = sqlite.prepare("SELECT lifted_at, lifted_by FROM public_safety_overrides WHERE id = ?").get(added.overrideId) as { lifted_at: number | null; lifted_by: string | null };
  assert.ok(liftedRow.lifted_at);
  assert.equal(liftedRow.lifted_by, "admin-2");

  const liftAgain = await liftPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "スズメ", liftedBy: "admin-2" });
  assert.equal(liftAgain.lifted, 0);

  await assert.rejects(() => addPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "  ", reason: "x", createdBy: "admin-1" }));
  await assert.rejects(() => addPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "スズメ", reason: " ", createdBy: "admin-1" }));
});

test("recording an override clears the whole scope from the map surfaces before the batch finishes", async () => {
  const { sqlite, env, seedPlaced } = createStep3SurfaceEnv();
  seedPlaced("obs-m1", "スズメ");
  seedPlaced("obs-m2", "スズメ");
  seedPlaced("obs-m3", "スズメ");
  seedPlaced("obs-keep", "ヒヨドリ");
  for (const id of ["obs-m1", "obs-m2", "obs-m3", "obs-keep"]) await refreshPublicReadmodel(id, env);
  const snapshotCount = (id: string) =>
    (sqlite.prepare("SELECT COUNT(*) AS n FROM public_map_snapshot_records_v1 WHERE visit_id = ?").get(id) as { n: number }).n;
  for (const id of ["obs-m1", "obs-m2", "obs-m3", "obs-keep"]) assert.equal(snapshotCount(id), 1);

  const added = await addPublicSafetyOverrideAndReevaluate(env, { targetType: "name_key", targetKey: "スズメ", reason: "採取の報告", createdBy: "admin-1" }, { limit: 1 });
  assert.equal(added.processed, 1);
  assert.equal(added.remaining, 2);
  for (const id of ["obs-m1", "obs-m2", "obs-m3"]) {
    assert.equal(readmodelRow(sqlite, id), undefined);
    assert.equal(snapshotCount(id), 0);
  }
  assert.ok(readmodelRow(sqlite, "obs-keep"));
  assert.equal(snapshotCount("obs-keep"), 1);
  assert.deepEqual((await queryPublicMapRows(env)).map((r) => r.observation_id), ["obs-keep"]);
});

test("a place override re-evaluates only that place in bounded batches and reports what remains", async () => {
  const { sqlite, env, db, seedPlaced } = createStep3SurfaceEnv();
  seedPlaced("obs-p1-a", "スズメ", "plc-1");
  seedPlaced("obs-p1-b", "ヒヨドリ", "plc-1");
  seedPlaced("obs-p1-c", "メジロ", "plc-1");
  seedPlaced("obs-p2", "スズメ", "plc-2");
  seedPlaced("obs-noplace", "スズメ", null);
  for (const id of ["obs-p1-a", "obs-p1-b", "obs-p1-c", "obs-p2", "obs-noplace"]) await refreshPublicReadmodel(id, env);

  const first = await addPublicSafetyOverrideAndReevaluate(env, { targetType: "place", targetKey: "plc-1", reason: "盗掘の報告", createdBy: "admin-1" }, { limit: 2 });
  assert.equal(first.processed, 2);
  assert.equal(first.remaining, 1);
  assert.equal(first.nextCursor, "obs-p1-b");
  assert.equal(readmodelRow(sqlite, "obs-p1-a"), undefined);
  assert.equal(readmodelRow(sqlite, "obs-p1-b"), undefined);
  assert.equal(readmodelRow(sqlite, "obs-p1-c"), undefined);

  const refresh = (id: string) => refreshPublicReadmodel(id, env);
  const second = await reevaluatePublicSafetyOverrideTarget(db, { targetType: "place", targetKey: "plc-1" }, refresh, { limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second, { processed: 1, remaining: 0, nextCursor: null });
  assert.equal(readmodelRow(sqlite, "obs-p1-c"), undefined);
  assert.ok(readmodelRow(sqlite, "obs-p2"));
  assert.ok(readmodelRow(sqlite, "obs-noplace"));
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM public_safety_overrides").get() as { n: number }).n, 1);

  const lifted = await liftPublicSafetyOverrideAndReevaluate(env, { targetType: "place", targetKey: "plc-1", liftedBy: "admin-1" }, { limit: 500 });
  assert.equal(lifted.processed, 3);
  for (const id of ["obs-p1-a", "obs-p1-b", "obs-p1-c"]) assert.ok(readmodelRow(sqlite, id));
});

test("raising the gate version makes every published record with a rights row due for backfill again", async () => {
  assert.equal(PUBLIC_SAFETY_GATE_VERSION, 3);
  const { sqlite, env } = createStep2TestEnv();
  const ids = ["obs-v1-a", "obs-v1-b", "obs-v1-c"];
  seedObservation(sqlite, { id: "obs-v1-a", taxonLabel: "スズメ" });
  seedObservation(sqlite, { id: "obs-v1-b", taxonLabel: "ヒヨドリ" });
  seedObservation(sqlite, { id: "obs-v1-c", taxonLabel: "メジロ" });
  for (const id of ids) {
    sqlite.prepare(
      "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES (?, '35.68,139.77', '2026-06-01T10:00:00Z', 'x', 1, '2026-06', '渋谷区')"
    ).run(id);
    sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = ? WHERE visit_id = ?").run(JSON.stringify({ publicSafetyGateVersion: PUBLIC_SAFETY_GATE_VERSION - 1 }), id);
  }
  insertOverride(sqlite, { id: "ovr-v2", targetType: "name_key", targetKey: "ヒヨドリ" });
  seedObservation(sqlite, { id: "obs-current", taxonLabel: "ツバメ" });
  sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = ? WHERE visit_id = 'obs-current'").run(JSON.stringify({ publicSafetyGateVersion: PUBLIC_SAFETY_GATE_VERSION }));
  seedObservation(sqlite, { id: "obs-no-rights", taxonLabel: "カワセミ" });
  sqlite.exec("DELETE FROM observation_data_rights WHERE visit_id = 'obs-no-rights'");

  const tick1 = await runScheduledPublicSafetyGateBackfill(env, 2);
  assert.deepEqual(tick1, { processed: 2, remaining: 1 });
  const tick2 = await runScheduledPublicSafetyGateBackfill(env, 2);
  assert.deepEqual(tick2, { processed: 1, remaining: 0 });
  const tick3 = await runScheduledPublicSafetyGateBackfill(env, 2);
  assert.deepEqual(tick3, { processed: 0, remaining: 0 });

  for (const id of ids) assert.equal(rightsPayload(sqlite, id).publicSafetyGateVersion, PUBLIC_SAFETY_GATE_VERSION);
  assert.ok(readmodelRow(sqlite, "obs-v1-a"));
  assert.equal(readmodelRow(sqlite, "obs-v1-b"), undefined);
  assert.ok(readmodelRow(sqlite, "obs-v1-c"));
  assert.equal(readmodelRow(sqlite, "obs-current"), undefined);
  assert.equal(readmodelRow(sqlite, "obs-no-rights"), undefined);
});

function createMarksTestEnv() {
  const base = createStep2TestEnv();
  base.sqlite.exec(observationsMigration("0098_public_safety_gate_marks.sql"));
  return base;
}

const seedObservationWithoutRights = (sqlite: DatabaseSync, id: string, taxonLabel: string) => {
  seedObservation(sqlite, { id, taxonLabel });
  sqlite.prepare("DELETE FROM observation_data_rights WHERE visit_id = ?").run(id);
};

const seedStaleReadmodelRow = (sqlite: DatabaseSync, id: string) => {
  sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES (?, '35.68123,139.77123', '2026-06-01T10:00:00Z', 'x', 1, '2026-06', '渋谷区')"
  ).run(id);
};

const gateMark = (sqlite: DatabaseSync, id: string) =>
  sqlite.prepare("SELECT gate_version, evaluated_at FROM public_safety_gate_marks WHERE observation_id = ?").get(id) as
    | { gate_version: number; evaluated_at: string }
    | undefined;

const rightsRowCount = (sqlite: DatabaseSync, id: string) =>
  (sqlite.prepare("SELECT COUNT(*) AS n FROM observation_data_rights WHERE visit_id = ?").get(id) as { n: number }).n;

test("backfill re-evaluates a published record without a rights row, marks it outside the rights table, and never creates a rights row", async () => {
  const { sqlite, env } = createMarksTestEnv();
  seedObservationWithoutRights(sqlite, "obs-nr-withheld", "ミゾゴイ");
  seedStaleReadmodelRow(sqlite, "obs-nr-withheld");
  seedObservationWithoutRights(sqlite, "obs-nr-ordinary", "スズメ");
  seedStaleReadmodelRow(sqlite, "obs-nr-ordinary");

  const tick1 = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.deepEqual(tick1, { processed: 2, remaining: 0 });
  assert.equal(readmodelRow(sqlite, "obs-nr-withheld"), undefined);
  assert.equal((readmodelRow(sqlite, "obs-nr-ordinary") as { public_cell: string }).public_cell, "35.68,139.77");
  for (const id of ["obs-nr-withheld", "obs-nr-ordinary"]) {
    assert.equal(gateMark(sqlite, id)?.gate_version, PUBLIC_SAFETY_GATE_VERSION);
    assert.ok(gateMark(sqlite, id)?.evaluated_at);
    assert.equal(rightsRowCount(sqlite, id), 0);
  }

  const tick2 = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.deepEqual(tick2, { processed: 0, remaining: 0 });
});

test("a record without a rights row is due for backfill again only while its mark is older than the gate version", async () => {
  const { sqlite, env } = createMarksTestEnv();
  seedObservationWithoutRights(sqlite, "obs-nr-old", "スズメ");
  seedStaleReadmodelRow(sqlite, "obs-nr-old");
  sqlite.prepare("INSERT INTO public_safety_gate_marks (observation_id, gate_version, evaluated_at) VALUES ('obs-nr-old', ?, '2026-01-01 00:00:00')").run(PUBLIC_SAFETY_GATE_VERSION - 1);
  seedObservationWithoutRights(sqlite, "obs-nr-current", "ミゾゴイ");
  seedStaleReadmodelRow(sqlite, "obs-nr-current");
  sqlite.prepare("INSERT INTO public_safety_gate_marks (observation_id, gate_version, evaluated_at) VALUES ('obs-nr-current', ?, '2026-01-01 00:00:00')").run(PUBLIC_SAFETY_GATE_VERSION);

  const tick = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.deepEqual(tick, { processed: 1, remaining: 0 });
  assert.equal(gateMark(sqlite, "obs-nr-old")?.gate_version, PUBLIC_SAFETY_GATE_VERSION);
  assert.notEqual(gateMark(sqlite, "obs-nr-old")?.evaluated_at, "2026-01-01 00:00:00");
  assert.equal(gateMark(sqlite, "obs-nr-current")?.evaluated_at, "2026-01-01 00:00:00");
  assert.ok(readmodelRow(sqlite, "obs-nr-current"));
});

test("records with a rights row keep their mark in the rights payload when the marks table exists", async () => {
  const { sqlite, env } = createMarksTestEnv();
  seedObservation(sqlite, { id: "obs-r-v1", taxonLabel: "ミゾゴイ" });
  seedStaleReadmodelRow(sqlite, "obs-r-v1");
  sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = '{\"publicSafetyGateVersion\":1,\"keep\":\"me\"}' WHERE visit_id = 'obs-r-v1'").run();
  seedObservation(sqlite, { id: "obs-r-current", taxonLabel: "ミゾゴイ" });
  seedStaleReadmodelRow(sqlite, "obs-r-current");
  sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = ? WHERE visit_id = 'obs-r-current'").run(JSON.stringify({ publicSafetyGateVersion: PUBLIC_SAFETY_GATE_VERSION }));

  const tick = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.deepEqual(tick, { processed: 1, remaining: 0 });
  assert.deepEqual(rightsPayload(sqlite, "obs-r-v1"), { publicSafetyGateVersion: PUBLIC_SAFETY_GATE_VERSION, keep: "me" });
  assert.equal(readmodelRow(sqlite, "obs-r-v1"), undefined);
  assert.ok(readmodelRow(sqlite, "obs-r-current"));
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM public_safety_gate_marks").get() as { n: number }).n, 0);
});

test("saving a record without a rights row marks it at write time, and without the marks table the save still succeeds", async () => {
  const marked = createMarksTestEnv();
  seedObservationWithoutRights(marked.sqlite, "obs-nr-save", "スズメ");
  await refreshPublicReadmodel("obs-nr-save", marked.env);
  assert.ok(readmodelRow(marked.sqlite, "obs-nr-save"));
  assert.equal(gateMark(marked.sqlite, "obs-nr-save")?.gate_version, PUBLIC_SAFETY_GATE_VERSION);
  assert.equal(rightsRowCount(marked.sqlite, "obs-nr-save"), 0);
  assert.deepEqual(await runScheduledPublicSafetyGateBackfill(marked.env, 200), { processed: 0, remaining: 0 });

  const legacy = createStep2TestEnv();
  seedObservationWithoutRights(legacy.sqlite, "obs-nr-save", "スズメ");
  await refreshPublicReadmodel("obs-nr-save", legacy.env);
  assert.ok(readmodelRow(legacy.sqlite, "obs-nr-save"));
  assert.equal(rightsRowCount(legacy.sqlite, "obs-nr-save"), 0);
  assert.deepEqual(await runScheduledPublicSafetyGateBackfill(legacy.env, 200), { processed: 0, remaining: 0 });
});

test("publishing a sensitive record without a rights row generalizes the public row and never creates a rights row", async () => {
  for (const createEnv of [createMarksTestEnv, createStep2TestEnv]) {
    const { sqlite, env } = createEnv();
    sqlite.exec("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'ギフチョウ', 'fine')");
    seedObservation(sqlite, { id: "obs-nr-coarse", taxonLabel: "タンチョウ", publicCell: "43.06,144.35", publicAreaLabel: "釧路市" });
    seedObservation(sqlite, { id: "obs-nr-fine", taxonLabel: "ギフチョウ", publicCell: "35.681249,139.767891", publicAreaLabel: "渋谷区" });
    for (const id of ["obs-nr-coarse", "obs-nr-fine"]) {
      sqlite.prepare("DELETE FROM observation_data_rights WHERE visit_id = ?").run(id);
      seedStaleReadmodelRow(sqlite, id);
    }

    await refreshPublicReadmodel("obs-nr-coarse", env);
    await refreshPublicReadmodel("obs-nr-fine", env);
    await runScheduledPublicSafetyGateBackfill(env, 200);

    assert.equal(readmodelRow(sqlite, "obs-nr-coarse")?.public_cell, "43.1,144.4");
    assert.equal(readmodelRow(sqlite, "obs-nr-coarse")?.public_area_label, null);
    assert.equal(readmodelRow(sqlite, "obs-nr-fine")?.public_cell, "35.681,139.768");
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM observation_data_rights").get() as { n: number }).n, 0);

    const coarse = await resolvePublicSafetyGateForObservation(env.OBS_DB as unknown as PublicSafetyGateDb, "obs-nr-coarse", { taxonLabel: "タンチョウ", publicCell: "43.06,144.35" });
    assert.match(generalizationForPublishedCell(coarse, "43.1,144.4")?.dataGeneralizations ?? "", /10 km/);
    assert.ok((generalizationForPublishedCell(coarse, "43.1,144.4")?.coordinateUncertaintyInMeters ?? 0) >= 5000);
  }
});

test("a sensitive record with a rights row keeps its generalization statement in the rights payload and drops it when no longer generalized", async () => {
  const { sqlite, env } = createMarksTestEnv();
  seedObservation(sqlite, { id: "obs-r-coarse", taxonLabel: "タンチョウ", publicCell: "43.06,144.35", publicAreaLabel: "釧路市" });
  sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = '{\"keep\":\"me\"}' WHERE visit_id = 'obs-r-coarse'").run();

  await refreshPublicReadmodel("obs-r-coarse", env);
  const payload = rightsPayload(sqlite, "obs-r-coarse") as ReturnType<typeof rightsPayload> & { keep?: string };
  assert.match(payload.dataGeneralizations ?? "", /10 km/);
  assert.ok((payload.coordinateUncertaintyInMeters ?? 0) >= 5000);
  assert.equal(payload.keep, "me");
  assert.equal(payload.publicSafetyGateVersion, PUBLIC_SAFETY_GATE_VERSION);
  assert.equal(readmodelRow(sqlite, "obs-r-coarse")?.public_cell, "43.1,144.4");
  assert.equal(rightsRowCount(sqlite, "obs-r-coarse"), 1);
  assert.equal(gateMark(sqlite, "obs-r-coarse"), undefined);

  sqlite.prepare("UPDATE observations SET taxon_label = 'スズメ' WHERE observation_id = 'obs-r-coarse'").run();
  await refreshPublicReadmodel("obs-r-coarse", env);
  const cleared = rightsPayload(sqlite, "obs-r-coarse") as ReturnType<typeof rightsPayload> & { keep?: string };
  assert.equal(cleared.dataGeneralizations, undefined);
  assert.equal(cleared.coordinateUncertaintyInMeters, undefined);
  assert.equal(cleared.keep, "me");
});

test("a location edit keeps the readmodel cell at the gate's 10km rounding before the queued refresh runs", async () => {
  const { sqlite, env } = createTestEnv();
  sqlite.exec(`
    CREATE TABLE observation_detail_edit_events (
      edit_id TEXT PRIMARY KEY,
      observation_id TEXT,
      actor_user_id TEXT,
      edit_kind TEXT,
      payload_json TEXT
    );
    CREATE TABLE outbox (
      outbox_id TEXT PRIMARY KEY,
      topic TEXT,
      target_id TEXT,
      payload_json TEXT,
      partition_month TEXT
    );
    CREATE TABLE owner_area_label_cache (
      observation_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const obsDb = (env as unknown as { OBS_DB: { batch?: (statements: Array<{ run(): Promise<unknown> }>) => Promise<unknown[]> } }).OBS_DB;
  obsDb.batch = async (statements) => {
    const results: unknown[] = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  };
  const cellOf = (table: string, id: string) =>
    sqlite.prepare(`SELECT public_cell, public_area_label FROM ${table} WHERE observation_id = ?`).get(id) as
      { public_cell: string; public_area_label: string | null } | undefined;

  seedObservation(sqlite, { id: "obs-edit-coarse", taxonLabel: "タンチョウ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  seedObservation(sqlite, { id: "obs-edit-plain", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  seedObservation(sqlite, { id: "obs-edit-ident", taxonLabel: null, publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare(
    "INSERT INTO owner_area_label_cache (observation_id, label, updated_at) VALUES ('obs-edit-coarse', '渋谷区', CURRENT_TIMESTAMP), ('obs-edit-plain', '渋谷区', CURRENT_TIMESTAMP)"
  ).run();
  sqlite.prepare(
    "INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, stance, is_current) VALUES ('id-edit', 'occ:obs-edit-ident:0', 'user-2', 'タンチョウ', 'support', 1)"
  ).run();
  for (const id of ["obs-edit-coarse", "obs-edit-plain", "obs-edit-ident"]) await refreshPublicReadmodel(id, env);
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-coarse")?.public_cell, "35.7,139.8");

  for (const id of ["obs-edit-coarse", "obs-edit-plain", "obs-edit-ident"]) {
    const response = await updateCompatibleOccurrenceLocation(id, { userId: "user-1" }, { latitude: 43.0621, longitude: 141.3644 }, env);
    assert.equal(response.status, 200);
    assert.equal(cellOf("observations", id)?.public_cell, "43.06,141.36");
    assert.equal(cellOf("observations", id)?.public_area_label, null);
    assert.equal(cellOf("readmodel_public_observations", id)?.public_area_label, null);
  }
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS n FROM owner_area_label_cache WHERE observation_id = 'obs-edit-coarse'").get() as { n: number }).n,
    0
  );
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS n FROM owner_area_label_cache WHERE observation_id = 'obs-edit-plain'").get() as { n: number }).n,
    0
  );
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-coarse")?.public_cell, "43.1,141.4");
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-ident")?.public_cell, "43.1,141.4");
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-plain")?.public_cell, "43.06,141.36");
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'readmodel.refresh'").get() as { n: number }).n,
    3
  );

  for (const id of ["obs-edit-coarse", "obs-edit-plain", "obs-edit-ident"]) await refreshPublicReadmodel(id, env);
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-coarse")?.public_cell, "43.1,141.4");
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-ident")?.public_cell, "43.1,141.4");
  assert.equal(cellOf("readmodel_public_observations", "obs-edit-plain")?.public_cell, "43.06,141.36");
});

test("version 3 backfill re-evaluates records marked at version 2 after 0099 adds missing redlist groups", async () => {
  const { sqlite, env } = createMarksTestEnv();
  sqlite.exec("UPDATE gbif_sensitive_list_versions SET status = 'retired' WHERE list_version = 'v1';");
  sqlite.exec("INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('moe-redlist-2020-v1', 'active');");
  sqlite.exec(observationsMigration("0099_sensitive_redlist_missing_groups.sql"));
  seedObservation(sqlite, { id: "obs-kawa-rights", taxonLabel: "カワシンジュガイ" });
  seedStaleReadmodelRow(sqlite, "obs-kawa-rights");
  sqlite.prepare("UPDATE observation_data_rights SET source_payload_json = '{\"publicSafetyGateVersion\":2}' WHERE visit_id = 'obs-kawa-rights'").run();

  seedObservationWithoutRights(sqlite, "obs-kawa-mark", "ホソバワカメ");
  seedStaleReadmodelRow(sqlite, "obs-kawa-mark");
  sqlite.prepare("INSERT INTO public_safety_gate_marks (observation_id, gate_version, evaluated_at) VALUES ('obs-kawa-mark', 2, '2026-01-01 00:00:00')").run();

  const tick = await runScheduledPublicSafetyGateBackfill(env, 200);
  assert.deepEqual(tick, { processed: 2, remaining: 0 });
  assert.equal(readmodelRow(sqlite, "obs-kawa-rights"), undefined);
  assert.equal(rightsPayload(sqlite, "obs-kawa-rights").publicSafetyGateVersion, 3);
  assert.equal((readmodelRow(sqlite, "obs-kawa-mark") as { public_cell: string }).public_cell, "35.7,139.8");
  assert.equal(gateMark(sqlite, "obs-kawa-mark")?.gate_version, 3);
});

test("migration 0100 sets collection_risk=1 and sources for the 102 accepted taxa on the real seed", () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of [
    "0085_gbif_export.sql",
    "0095_sensitive_redlist_moe2020.sql",
    "0097_public_safety_collection_risk_overrides.sql",
    "0099_sensitive_redlist_missing_groups.sql",
    "0100_public_safety_collection_risk_values.sql",
  ]) {
    sqlite.exec(observationsMigration(file));
  }

  const j1Keys = [
    "キキョウ", "platycodon grandiflorus",
    "クマガイソウ", "cypripedium japonicum",
    "ガンゼキラン", "phaius flavus",
    "サルメンエビネ", "calanthe tricarinata",
    "キンラン", "cephalanthera falcata",
    "ナツエビネ", "calanthe puberula var. puberula",
    "キンセイラン", "calanthe nipponica",
    "ベニバナヤマシャクヤク", "paeonia obovata",
    "ウチョウラン", "orchis graminifolia var. graminifolia",
    "ムラサキツリガネツツジ", "menziesia lasiophylla",
    "フウラン", "neofinetia falcata",
    "フガクスズムシソウ", "liparis fujisanensis",
    "ユウシュンラン", "cephalanthera erecta var. subaphylla",
    "ナギラン", "cymbidium nagifolium",
    "ヒメウラジロ", "cheilanthes argentea",
    "ヒナチドリ", "orchis chidori",
    "キバナノアツモリソウ", "cypripedium yatabeanum",
    "ヤクシマアカシュスラン", "hetaeria yakusimensis",
    "クゲヌマラン", "cephalanthera longifolia",
    "モミラン", "gastrochilus toramanus",
    "アツモリソウ", "cypripedium macranthos var. speciosum",
    "クモイコザクラ", "primula reinii var. kitadakensis",
    "シシンラン", "lysionotus pauciflorus",
    "ムカデラン", "cleisostoma scolopendrifolium",
    "フジノカンアオイ", "asarum fudsinoi",
    "トケンラン", "cremastra unguiculata",
    "エヒメアヤメ", "iris rossii",
    "オオタニワタリ", "asplenium antiquum",
    "ツルラン", "calanthe triplicata",
    "イワギリソウ", "opithandra primuloides",
    "オキナワチドリ", "amitostigma lepidum",
    "カクチョウラン", "phaius tankervilleae",
    "ダルマエビネ", "calanthe alismifolia",
    "ヒメトケンラン", "tainia laxiflora",
    "ヒュウガトウキ", "angelica tenuisecta var. furcijuga",
    "エゾムラサキツツジ", "rhododendron dauricum",
    "キイジョウロウホトトギス", "tricyrtis macranthopsis",
    "キバナノホトトギス", "tricyrtis flava subsp. flava",
    "キビヒトリシズカ", "chloranthus fortunei",
    "コアニチドリ", "amitostigma kinoshitae",
    "アサヒエビネ", "calanthe hattorii",
    "アツイタ", "elaphoglossum yoshinagae",
    "オナガエビネ", "calanthe masuca",
    "カワリバアマクサシダ", "pteris cadieri",
    "シナヤブコウジ", "ardisia chinensis",
    "ナベクラザゼンソウ", "symplocarpus nabekuraensis",
    "ナンカイアオイ", "asarum nipponicum var. nankaiense",
    "ヒメキセワタ", "lamium tuberiferum",
    "ヒメノボタン", "osbeckia chinensis",
    "ユキモチソウ", "arisaema sikokianum",
    "アカバシュスラン", "cheirostylis liukiuensis",
    "エッチュウミセバヤ", "hylotelephium sieboldii var. ettyuense",
    "オサラン", "eria japonica",
    "ケラマツツジ", "rhododendron scabrum",
    "シマシュスラン", "goodyera viridiflora",
    "タジマタムラソウ", "salvia omerocalyx",
    "ハマカキラン", "epipactis papillosa var. sayekiana",
    "レンギョウエビネ", "calanthe lyroglossa",
    "イシガキキヌラン", "zeuxine gracilis var. sakagutii",
    "イワギク", "chrysanthemum zawadskii var. zawadskii",
    "オキナワソケイ", "jasminum sinense",
    "キイイトラッキョウ", "allium kiiense",
    "キクシノブ", "humata repens",
    "キタノコギリソウ", "achillea alpina subsp. japonica",
    "キバナサバノオ", "dichocarpum pterigionocaudatum",
    "タカネトンボ", "platanthera chorisiana",
    "チケイラン", "liparis bootanensis",
    "ヒモヅル", "lycopodium casuarinoides",
    "ヤマコンニャク", "amorphophallus kiusianus",
    "アサカミキリ", "thyestilla gebleri",
    "ギフチョウ", "luehdorfia japonica",
    "ゲンゴロウ", "cybister chinensis",
    "コガタノゲンゴロウ", "cybister tripunctatus lateralis",
    "マルガタゲンゴロウ", "graphoderus adamsii",
    "アカムネハナカミキリ", "macropidonia ruficollis",
    "アサヒナキマダラセセリ", "ochlodes subhyalinus asahinai",
    "アマミマルバネクワガタ", "neolucanus protogenetivus protogenetivus",
    "オオクワガタ", "dorcus hopei binodulosus",
    "オキナワスジゲンゴロウ", "prodaticus vittatus",
    "オキナワマルバネクワガタ", "neolucanus okinawanus",
    "ダイトウヒラタクワガタ", "dorcus titanus daitoensis",
    "チョウセンアカシジミ", "coreana raphaelis yamamotoi",
    "トダセスジゲンゴロウ", "copelatus nakamurai",
    "ドウキョウオサムシ", "carabus uenoi",
    "ハチジョウヒラタクワガタ", "dorcus titanus hachijoensis",
    "ハラビロハンミョウ", "lophyridia sumatrensis niponensis",
    "ヒメフチトリゲンゴロウ", "cybister rugosus",
    "マルダイコクコガネ", "copris brachypterus",
    "ミチノクケマダラカミキリ", "agapanthia sakaii",
    "ヤクシマエンマコガネ", "onthophagus yakuinsulanus",
    "ヨドシロヘリハンミョウ", "callytron inspecularis",
    "カスミサンショウウオ", "hynobius nebulosus",
    "トウキョウサンショウウオ", "hynobius tokyoensis",
    "クロイワトカゲモドキ", "goniurosaurus kuroiwae kuroiwae",
    "ヤエヤマセマルハコガメ", "cuora flavomarginata evelynae",
    "ヨナグニキノボリトカゲ", "diploderma polygonatum donan",
    "リュウキュウヤマガメ", "geoemyda japonica",
    "ゴギ", "salvelinus leucomaenis imbrius",
    "チュウガタスジシマドジョウ", "cobitis striata striata",
    "ヤマトシマドジョウ", "cobitis matsubarae",
  ];
  const j2Keys = [
    "タガメ", "kirkaldyia deyrolli",
    "ヒガシヒダサンショウウオ", "hynobius fossigenus",
  ];

  const lookup = sqlite.prepare(
    "SELECT collection_risk, collection_risk_source FROM gbif_sensitive_taxa WHERE name_key = ?"
  );

  for (const key of j1Keys) {
    const row = lookup.get(key) as { collection_risk: number; collection_risk_source: string | null } | undefined;
    assert.ok(row, `missing J1 row for ${key}`);
    assert.equal(row.collection_risk, 1, `expected collection_risk=1 for ${key}`);
    assert.equal(row.collection_risk_source, "moe-rdb-2014", `expected moe-rdb-2014 for ${key}`);
  }

  for (const key of j2Keys) {
    const row = lookup.get(key) as { collection_risk: number; collection_risk_source: string | null } | undefined;
    assert.ok(row, `missing J2 row for ${key}`);
    assert.equal(row.collection_risk, 1, `expected collection_risk=1 for ${key}`);
    assert.equal(row.collection_risk_source, "種の保存法 特定第二種", `expected 種の保存法 特定第二種 for ${key}`);
  }

  for (const excludedKey of ["オオアジサシ", "sterna bergii cristata"]) {
    const row = lookup.get(excludedKey) as { collection_risk: number; collection_risk_source: string | null } | undefined;
    assert.ok(row, `missing excluded row for ${excludedKey}`);
    assert.equal(row.collection_risk, 0, `expected collection_risk=0 for excluded ${excludedKey}`);
    assert.equal(row.collection_risk_source, null);
  }

  for (const untouchedCoarseKey of ["タンチョウ", "grus japonensis"]) {
    const row = lookup.get(untouchedCoarseKey) as { collection_risk: number; collection_risk_source: string | null } | undefined;
    assert.ok(row, `missing untouched coarse row for ${untouchedCoarseKey}`);
    assert.equal(row.collection_risk, 0, `expected collection_risk=0 for untouched ${untouchedCoarseKey}`);
    assert.equal(row.collection_risk_source, null);
  }

  const totalRiskRows = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }
  ).n;
  assert.equal(totalRiskRows, j1Keys.length + j2Keys.length);
  assert.equal(totalRiskRows, 204);
});

test("migration 0101 widens tier CHECK to include fine, updates the 8 target species, and preserves collection_risk and idempotency", () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of [
    "0085_gbif_export.sql",
    "0095_sensitive_redlist_moe2020.sql",
    "0097_public_safety_collection_risk_overrides.sql",
    "0099_sensitive_redlist_missing_groups.sql",
    "0100_public_safety_collection_risk_values.sql",
  ]) {
    sqlite.exec(observationsMigration(file));
  }

  const beforeCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }
  ).n;
  const beforeRiskCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }
  ).n;
  assert.equal(beforeRiskCount, 204);

  const fineKeys = [
    "ミズオオバコ", "ottelia alismoides",
    "ミズマツバ", "rotala mexicana",
    "イヌノフグリ", "veronica polita subsp. lilacina",
    "イヌセンブリ", "swertia tosaensis",
    "マルバノサワトウガラシ", "deinostema adenocaulum",
    "コギシギシ", "rumex dentatus subsp. nipponicus",
    "ホソバツルリンドウ", "pterygocalyx volubilis",
    "スブタ", "blyxa echinosperma",
  ];

  const sql0101 = observationsMigration("0101_gbif_sensitive_taxa_fine_tier.sql");
  sqlite.exec(sql0101);

  const afterCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }
  ).n;
  const afterRiskCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }
  ).n;
  assert.equal(afterCount, beforeCount);
  assert.equal(afterRiskCount, beforeRiskCount);

  const fineRows = sqlite.prepare(
    "SELECT name_key, tier FROM gbif_sensitive_taxa WHERE tier = 'fine' ORDER BY name_key"
  ).all() as Array<{ name_key: string; tier: string }>;
  assert.deepEqual(
    fineRows.map((r) => r.name_key),
    [...fineKeys].sort()
  );

  const leftovers = sqlite.prepare(
    "SELECT name FROM sqlite_schema WHERE name LIKE '%fine_0101%'"
  ).all();
  assert.equal(leftovers.length, 0);

  sqlite.exec(sql0101);
  const afterSecondFineCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE tier = 'fine'").get() as { n: number }
  ).n;
  assert.equal(afterSecondFineCount, fineKeys.length);
});

test("migration 0102 sets collection_risk=1 for the 76 accepted coarse taxa, preserves tier/excluded/existing rows, and is idempotent", () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of [
    "0085_gbif_export.sql",
    "0095_sensitive_redlist_moe2020.sql",
    "0097_public_safety_collection_risk_overrides.sql",
    "0099_sensitive_redlist_missing_groups.sql",
    "0100_public_safety_collection_risk_values.sql",
    "0101_gbif_sensitive_taxa_fine_tier.sql",
  ]) {
    sqlite.exec(observationsMigration(file));
  }

  const acceptedKeys = [
    "ミズトンボ", "habenaria sagittifera",
    "ミシマサイコ", "bupleurum scorzonerifolium var. stenophyllum",
    "マツラン", "gastrochilus matsuran",
    "スギラン", "lycopodium cryptomerinum",
    "オニイノデ", "polystichum rigens",
    "マヤラン", "cymbidium macrorhizon",
    "イワレンゲ", "orostachys malacophylla var. iwarenge",
    "オオハクウンラン", "kuhlhasseltia nakaiana var. fissa",
    "コウリンカ", "tephroseris flammea subsp. glabrifolia",
    "ソナレセンブリ", "swertia noguchiana",
    "ソナレマツムシソウ", "scabiosa japonica var. lasiophylla",
    "テンリュウヌリトラノオ", "asplenium shimurae",
    "ハコネコメツツジ", "rhododendron tsusiophyllum",
    "ハルザキヤツシロラン", "gastrodia nipponica",
    "フキヤミツバ", "sanicula tuberculata",
    "ミヤマハナシノブ", "polemonium caeruleum subsp. yezoense var. nipponicum",
    "ムシャリンドウ", "dracocephalum argunense",
    "オキナグサ", "pulsatilla cernua",
    "ヒロハアツイタ", "elaphoglossum tosaense",
    "オクタマシダ", "asplenium pseudowilfordii",
    "サイコクイカリソウ", "epimedium diphyllum subsp. kitamuranum",
    "イソマツ", "limonium wrightii var. wrightii",
    "オキナワマツバボタン", "portulaca okinawensis",
    "トクノシマカンアオイ", "asarum simile",
    "ミズキンバイ", "ludwigia peploides subsp. stipulacea",
    "ワタナベソウ", "peltoboykinia watanabei",
    "アマミトンボ", "platanthera mandarinorum subsp. hachijoensis var. amamiana",
    "オオヤマカタバミ", "oxalis obtriangulata",
    "コジマエンレイソウ", "trillium smallii",
    "ミチノクサイシン", "asarum fauriei var. fauriei",
    "アオモリマンテマ", "silene aomorensis",
    "イイデリンドウ", "gentiana jamesii var. robusta",
    "イシダテクサタチバナ", "vincetoxicum calcareum",
    "イズモコバイモ", "fritillaria ayakoana",
    "エチゼンダイモンジソウ", "saxifraga acerifolia",
    "オオシロショウジョウバカマ", "helonias leucantha",
    "オオヒラウスユキソウ", "leontopodium miyabeanum",
    "キナンカンアオイ", "asarum fauriei var. austrokiiensis",
    "サンイントラノオ", "veronica ogurae",
    "シコクカッコソウ", "primula kisoana var. shikokiana",
    "シマゴショウ", "peperomia boninsimensis",
    "ジングウツツジ", "rhododendron sanctum var. sanctum",
    "ソラチコザクラ", "primula sorachiana",
    "チトセカズラ", "gardneria multiflora",
    "ツガルミセバヤ", "hylotelephium ussuriense var. tsugaruense",
    "ツクシクガイソウ", "veronicastrum sibiricum var. zuccarinii",
    "トサコバイモ", "fritillaria shikokiana",
    "ハガクレカナワラビ", "arachniodes yasu-inouei var. yasu-inouei",
    "ハマサワヒヨドリ", "eupatorium lindleyanum var. yasushii",
    "ヒロハトンボソウ", "platanthera fuscescens",
    "ホソバノシバナ", "triglochin palustris",
    "マツモトセンノウ", "silene sieboldii",
    "ミチノクコザクラ", "primula cuneifolia var. heterodonta",
    "リシリリンドウ", "gentiana jamesii var. jamesii",
    "ロクオンソウ", "vincetoxicum amplexicaule",
    "アズマシライトソウ", "chionographis hisauchiana subsp. hisauchiana",
    "アポイタチツボスミレ", "viola sacchalinensis f. alpina",
    "アワコバイモ", "fritillaria muraiana",
    "オゼソウ", "japonolirion osense",
    "キビノクロウメモドキ", "rhamnus yoshinoi",
    "ハナビスゲ", "carex cruciata",
    "ヒダカミセバヤ", "hylotelephium cauticola f. cauticola",
    "メアカンキンバイ", "potentilla miyabei",
    "リシリオウギ", "astragalus frigidus subsp. parviflorus",
    "ルリトラノオ", "veronica subsessilis",
    "ジャアナヒラタゴミムシ", "jujiroa ana",
    "オオイタサンショウウオ", "hynobius dunni",
    "オオダイガハラサンショウウオ", "hynobius boulengeri",
    "オキサンショウウオ", "hynobius okiensis",
    "ベッコウサンショウウオ", "hynobius ikioi",
    "オキナワキノボリトカゲ", "diploderma polygonatum polygonatum",
    "コモチカナヘビ", "zootoca vivipara",
    "イシドンコ", "odontobutis hikimius",
    "ホシマダラハゼ", "ophiocara porocephala",
    "ルリボウズハゼ", "sicyopterus lagocephalus",
    "アカヒゲ", "luscinia komadori komadori",
  ];
  assert.equal(acceptedKeys.length, 152);
  assert.equal(new Set(acceptedKeys).size, 152);

  const beforeTotalRows = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }
  ).n;
  assert.equal(beforeTotalRows, 8120);

  const tierDistributionQuery = sqlite.prepare(
    "SELECT list_version, tier, COUNT(*) AS n FROM gbif_sensitive_taxa GROUP BY list_version, tier ORDER BY list_version, tier"
  );
  const beforeTierDistribution = tierDistributionQuery.all();

  const beforeRiskCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }
  ).n;
  assert.equal(beforeRiskCount, 204);

  const lookup = sqlite.prepare(
    "SELECT list_version, tier, collection_risk, collection_risk_source FROM gbif_sensitive_taxa WHERE name_key = ?"
  );

  for (const key of acceptedKeys) {
    const row = lookup.get(key) as
      | { list_version: string; tier: string; collection_risk: number; collection_risk_source: string | null }
      | undefined;
    assert.ok(row, `missing row for ${key}`);
    assert.equal(row.list_version, "moe-redlist-2020-v1", `unexpected list_version for ${key}`);
    assert.equal(row.tier, "coarse", `expected coarse tier before 0102 for ${key}`);
    assert.equal(row.collection_risk, 0, `expected collection_risk=0 before 0102 for ${key}`);
    assert.equal(row.collection_risk_source, null, `expected null source before 0102 for ${key}`);
  }

  const sql0102 = observationsMigration("0102_public_safety_collection_risk_values_2.sql");
  sqlite.exec(sql0102);

  const afterTotalRows = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }
  ).n;
  assert.equal(afterTotalRows, beforeTotalRows);
  assert.deepEqual(tierDistributionQuery.all(), beforeTierDistribution);

  const afterRiskCount = (
    sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }
  ).n;
  assert.equal(afterRiskCount, 356);

  for (const key of acceptedKeys) {
    const row = lookup.get(key) as
      | { list_version: string; tier: string; collection_risk: number; collection_risk_source: string | null }
      | undefined;
    assert.ok(row, `missing row after 0102 for ${key}`);
    assert.equal(row.tier, "coarse", `expected coarse tier unchanged for ${key}`);
    assert.equal(row.collection_risk, 1, `expected collection_risk=1 after 0102 for ${key}`);
    assert.equal(row.collection_risk_source, "moe-rdb-2014", `expected moe-rdb-2014 after 0102 for ${key}`);
  }

  const excludedKeys = [
    "アサマシジミ本州高地亜種",
    "plebejus subsolanus yarigadakeanus",
    "ゴマシジミ中部高地帯亜種",
    "phengaris teleius hosonoi",
  ];
  for (const excludedKey of excludedKeys) {
    const row = lookup.get(excludedKey) as
      | { list_version: string; tier: string; collection_risk: number; collection_risk_source: string | null }
      | undefined;
    assert.ok(row, `missing excluded row for ${excludedKey}`);
    assert.equal(row.collection_risk, 0, `expected collection_risk=0 for excluded ${excludedKey}`);
    assert.equal(row.collection_risk_source, null, `expected null source for excluded ${excludedKey}`);
  }

  const sourceCounts = (
    sqlite.prepare(
      "SELECT collection_risk_source, COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1 GROUP BY collection_risk_source ORDER BY collection_risk_source"
    ).all() as Array<{ collection_risk_source: string | null; n: number }>
  ).map((r) => ({ ...r }));
  assert.deepEqual(sourceCounts, [
    { collection_risk_source: "moe-rdb-2014", n: 352 },
    { collection_risk_source: "種の保存法 特定第二種", n: 4 },
  ]);

  sqlite.exec(sql0102);

  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }).n,
    beforeTotalRows
  );
  assert.deepEqual(tierDistributionQuery.all(), beforeTierDistribution);
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1").get() as { n: number }).n,
    356
  );
  assert.deepEqual(
    (
      sqlite.prepare(
        "SELECT collection_risk_source, COUNT(*) AS n FROM gbif_sensitive_taxa WHERE collection_risk = 1 GROUP BY collection_risk_source ORDER BY collection_risk_source"
      ).all() as Array<{ collection_risk_source: string | null; n: number }>
    ).map((r) => ({ ...r })),
    sourceCounts
  );
});

test("resolveSensitiveSpecies fails closed when active sensitive list is absent or tables are missing", async () => {
  const { sqlite, env } = createTestEnv();
  const db = env.OBS_DB as unknown as PublicSafetyGateDb;
  seedObservation(sqlite, { id: "obs-ordinary", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  seedObservation(sqlite, { id: "obs-unnamed", taxonLabel: null, publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });

  await refreshPublicReadmodel("obs-ordinary", env);
  assert.ok(readmodelRow(sqlite, "obs-ordinary"));

  sqlite.exec("UPDATE gbif_sensitive_list_versions SET status = 'retired' WHERE list_version = 'v1';");
  const noActiveDecision = await resolvePublicSafetyGateForObservation(db, "obs-ordinary", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(noActiveDecision.action, "hold");
  assert.equal(noActiveDecision.reason, "sensitive_list_unavailable");

  const unnamedDecision = await resolvePublicSafetyGateForObservation(db, "obs-unnamed", { taxonLabel: null, publicCell: "35.68,139.77" });
  assert.equal(unnamedDecision.action, "hold");
  assert.equal(unnamedDecision.reason, "sensitive_list_unavailable");

  await refreshPublicReadmodel("obs-ordinary", env);
  assert.equal(readmodelRow(sqlite, "obs-ordinary"), undefined);
  assert.equal((await queryPublicMapRows(env)).some((r) => r.observation_id === "obs-ordinary"), false);

  sqlite.exec("UPDATE gbif_sensitive_list_versions SET status = 'active' WHERE list_version = 'v1';");
  await refreshPublicReadmodel("obs-ordinary", env);
  assert.equal(readmodelRow(sqlite, "obs-ordinary")?.public_cell, "35.68,139.77");

  sqlite.exec("DROP TABLE gbif_sensitive_taxa;");
  const missingTaxa = await resolvePublicSafetyGateForObservation(db, "obs-ordinary", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(missingTaxa.action, "hold");
  assert.equal(missingTaxa.reason, "sensitive_list_unavailable");
  await refreshPublicReadmodel("obs-ordinary", env);
  assert.equal(readmodelRow(sqlite, "obs-ordinary"), undefined);

  sqlite.exec("DROP TABLE gbif_sensitive_list_versions;");
  const missingVersions = await resolvePublicSafetyGateForObservation(db, "obs-ordinary", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(missingVersions.action, "hold");
  assert.equal(missingVersions.reason, "sensitive_list_unavailable");
});

test("public safety gate aggregates claims and AI suggestions across all active sibling record_observations", async () => {
  const { sqlite, env } = createTestEnv();
  const db = env.OBS_DB as unknown as PublicSafetyGateDb;
  sqlite.exec(`
    CREATE TABLE record_observations (
      observation_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      lifecycle_status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE observation_identification_claims (
      identification_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      proposed_name TEXT,
      proposed_scientific_name TEXT,
      accepted_name TEXT
    );
    CREATE TABLE observation_ai_suggestions (
      suggestion_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      proposed_name TEXT,
      proposed_scientific_name TEXT,
      suggestion_status TEXT NOT NULL DEFAULT 'active'
    );
  `);

  seedObservation(sqlite, { id: "rec-sib-claim", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare("INSERT INTO record_observations (observation_id, record_id, lifecycle_status) VALUES (?, ?, 'active')").run("child-1", "rec-sib-claim");
  sqlite.prepare("INSERT INTO record_observations (observation_id, record_id, lifecycle_status) VALUES (?, ?, 'active')").run("child-2", "rec-sib-claim");
  sqlite.prepare("INSERT INTO observation_identification_claims (identification_id, observation_id, proposed_name, proposed_scientific_name, accepted_name) VALUES ('cl-1', 'child-1', 'スズメ', 'Passer montanus', NULL)").run();
  sqlite.prepare("INSERT INTO observation_identification_claims (identification_id, observation_id, proposed_name, proposed_scientific_name, accepted_name) VALUES ('cl-2', 'child-2', 'タンチョウ', 'Grus japonensis', NULL)").run();

  const coarseViaSiblingClaim = await resolvePublicSafetyGateForObservation(db, "rec-sib-claim", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(coarseViaSiblingClaim.action, "publish");
  assert.equal(coarseViaSiblingClaim.coarsen, "10km");
  await refreshPublicReadmodel("rec-sib-claim", env);
  assert.equal(readmodelRow(sqlite, "rec-sib-claim")?.public_cell, "35.7,139.8");
  assert.equal(readmodelRow(sqlite, "rec-sib-claim")?.public_area_label, null);

  seedObservation(sqlite, { id: "rec-sib-ai", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare("INSERT INTO record_observations (observation_id, record_id, lifecycle_status) VALUES (?, ?, 'active')").run("child-3", "rec-sib-ai");
  sqlite.prepare("INSERT INTO record_observations (observation_id, record_id, lifecycle_status) VALUES (?, ?, 'active')").run("child-4", "rec-sib-ai");
  sqlite.prepare("INSERT INTO observation_ai_suggestions (suggestion_id, observation_id, proposed_name, proposed_scientific_name, suggestion_status) VALUES ('ai-1', 'child-4', 'ミゾゴイ', 'Gorsachius goisagi', 'active')").run();

  const withholdViaSiblingAi = await resolvePublicSafetyGateForObservation(db, "rec-sib-ai", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(withholdViaSiblingAi.action, "withhold");
  assert.equal(withholdViaSiblingAi.reason, "sensitive_species:withhold");
  await refreshPublicReadmodel("rec-sib-ai", env);
  assert.equal(readmodelRow(sqlite, "rec-sib-ai"), undefined);

  seedObservation(sqlite, { id: "rec-sib-excluded", taxonLabel: "スズメ", publicCell: "35.68,139.77", publicAreaLabel: "渋谷区" });
  sqlite.prepare("INSERT INTO record_observations (observation_id, record_id, lifecycle_status) VALUES (?, ?, 'excluded')").run("child-5", "rec-sib-excluded");
  sqlite.prepare("INSERT INTO observation_ai_suggestions (suggestion_id, observation_id, proposed_name, proposed_scientific_name, suggestion_status) VALUES ('ai-2', 'child-5', 'ミゾゴイ', 'Gorsachius goisagi', 'active')").run();
  const excludedIgnored = await resolvePublicSafetyGateForObservation(db, "rec-sib-excluded", { taxonLabel: "スズメ", publicCell: "35.68,139.77" });
  assert.equal(excludedIgnored.action, "publish");
  assert.equal(excludedIgnored.coarsen, "none");
});
