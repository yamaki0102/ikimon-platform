import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { queryPublicMapRows, refreshPublicReadmodel } from "./index";
import { evaluatePublicSafetyGate } from "./publicSafetyGate";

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
  assert.equal(rights.source_payload_json, "{}");
});
