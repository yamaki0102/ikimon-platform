import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { GbifDb, GbifRow } from "./gbifDb.js";
import { buildGbifEdition, loadActiveSensitiveList } from "./gbifDwcaExport.js";
import { storeTaxonMatch, type RawGbifMatch } from "./gbifTaxonMatch.js";
import { refreshPublicReadmodel, worker } from "./index";
import { PUBLIC_SAFETY_GATE_VERSION, publicLocationPolicyVersion } from "./publicSafetyGate";
import { disclosePublicLocation, formatPublicLocationPolicyVersion, publicDateJst, publicRadiusM, radiusLabelJa } from "./recordPublicLocation";

const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");
const NOW = Date.parse("2026-12-20T00:00:00Z");
const OLD_STABLE = "2026-11-09T15:30:00.000Z";
const CLAIM_TIME = "2026-11-15T00:00:00.000Z";
const LIST_VERSION = "v-stage3";
const EXPECTED_POLICY_VERSION = publicLocationPolicyVersion(LIST_VERSION);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const CROW_MATCH: RawGbifMatch = {
  usageKey: 2482468,
  canonicalName: "Corvus macrorhynchos",
  rank: "SPECIES",
  status: "ACCEPTED",
  matchType: "EXACT",
  kingdom: "Animalia",
  phylum: "Chordata",
  class: "Aves",
  order: "Passeriformes",
  family: "Corvidae",
  genus: "Corvus",
  species: "Corvus macrorhynchos",
};

const SPARROW_MATCH: RawGbifMatch = {
  ...CROW_MATCH,
  usageKey: 5231190,
  canonicalName: "Passer montanus",
  genus: "Passer",
  family: "Passeridae",
  species: "Passer montanus",
};

const CRANE_MATCH: RawGbifMatch = {
  ...CROW_MATCH,
  usageKey: 2474953,
  canonicalName: "Grus japonensis",
  order: "Gruiformes",
  family: "Gruidae",
  genus: "Grus",
  species: "Grus japonensis",
};

function createStage3Env() {
  const obsSqlite = new DatabaseSync(":memory:");
  obsSqlite.exec("PRAGMA foreign_keys = ON;");
  for (const file of [
    "0001_observation_write_contract.sql",
    "0004_public_derivative_gate.sql",
    "0009_production_canonical_import.sql",
    "0011_logical_partition_month.sql",
    "0012_public_derivative_binary_verification.sql",
    "0017_public_map_snapshot_records.sql",
    "0023_observation_identification_disputes.sql",
    "0030_observation_data_rights.sql",
    "0043_civic_observation_contexts.sql",
    "0052_public_area_label_readmodel.sql",
    "0053_observation_public_area_label.sql",
    "0067_record_observation_foundation.sql",
    "0085_gbif_export.sql",
    "0097_public_safety_collection_risk_overrides.sql",
  ]) {
    obsSqlite.exec(migration(file));
  }
  obsSqlite.exec(`
    CREATE TABLE IF NOT EXISTS observation_identifications (
      identification_id TEXT PRIMARY KEY,
      occurrence_id TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      proposed_name TEXT,
      stance TEXT,
      is_current INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS observation_ai_review_targets (
      occurrence_id TEXT PRIMARY KEY,
      scientific_name TEXT,
      vernacular_name TEXT,
      ai_assessment_status TEXT,
      candidate_vernacular_name TEXT,
      candidate_scientific_name TEXT,
      ai_recommended_taxon_name TEXT,
      candidate_taxon_rank TEXT,
      ai_recommended_rank TEXT,
      source_payload_json TEXT
    );
    CREATE TABLE IF NOT EXISTS observation_reassessment_requests (
      request_id TEXT,
      observation_id TEXT,
      request_kind TEXT,
      actor_user_id TEXT,
      request_state TEXT,
      source_payload_json TEXT,
      created_at TEXT,
      updated_at TEXT,
      PRIMARY KEY (observation_id, request_kind, actor_user_id)
    );
    CREATE TABLE IF NOT EXISTS record_place_memberships (
      record_id TEXT,
      place_id TEXT,
      membership_state TEXT,
      public_precision TEXT,
      removed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS public_safety_gate_marks (
      observation_id TEXT PRIMARY KEY,
      gate_version INTEGER NOT NULL,
      evaluated_at TEXT NOT NULL
    );
    INSERT INTO gbif_sensitive_list_versions (list_version, status, activated_at) VALUES ('${LIST_VERSION}', 'active', '2026-11-01');
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier, collection_risk) VALUES
      ('${LIST_VERSION}', 'grus japonensis', 'coarse', 0),
      ('${LIST_VERSION}', 'タンチョウ', 'coarse', 0),
      ('${LIST_VERSION}', 'gorsachius goisagi', 'withhold', 0),
      ('${LIST_VERSION}', 'ミゾゴイ', 'withhold', 0);
  `);

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };

  const wrapD1 = (db: DatabaseSync) => ({
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = db.prepare(sql).get(...(binds as never[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const results = db.prepare(sql).all(...(binds as never[])) as T[];
          return { results };
        },
        async run() {
          const res = db.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
    async batch(statements: WrappedStmt[]) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  });

  const gbifDb: GbifDb = {
    query: async (sql, values) => obsSqlite.prepare(sql).all(...(values as Array<string | number | null>)) as GbifRow[],
    run: async (sql, values) => ({ changes: Number(obsSqlite.prepare(sql).run(...(values as Array<string | number | null>)).changes) }),
    batch: async (statements) => {
      obsSqlite.exec("BEGIN");
      try {
        for (const statement of statements) obsSqlite.prepare(statement.sql).run(...(statement.values as Array<string | number | null>));
        obsSqlite.exec("COMMIT");
      } catch (error) {
        obsSqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };

  const env = {
    ENVIRONMENT: "test",
    OBS_DB: wrapD1(obsSqlite),
    CORE_DB: wrapD1(new DatabaseSync(":memory:")),
  } as unknown as Parameters<typeof refreshPublicReadmodel>[1] & Parameters<typeof worker.fetch>[1];

  return { obsSqlite, gbifDb, env };
}

let seq = 500;

function seedRecord(
  db: DatabaseSync,
  opts: {
    recordId: string;
    owner: string;
    exactLat: number;
    exactLng: number;
    publicCell: string;
    taxonLabel: string;
    publicAreaLabel: string | null;
    observedAt?: string;
    exportConsent?: boolean;
  }
) {
  const observedAt = opts.observedAt ?? OLD_STABLE;
  db.prepare(
    `INSERT INTO observations (
      observation_id, draft_id, owner_user_id, observed_at, partition_month, taxon_label,
      exact_lat, exact_lng, public_cell, visibility, emergency_hidden, processing_state, public_area_label
    ) VALUES (?, ?, ?, ?, '2026-11', ?, ?, ?, ?, 'public', 0, 'accepted', ?)`
  ).run(
    opts.recordId,
    `draft-${opts.recordId}`,
    opts.owner,
    observedAt,
    opts.taxonLabel,
    opts.exactLat,
    opts.exactLng,
    opts.publicCell,
    opts.publicAreaLabel
  );
  db.prepare(
    `INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, withdrawal_status, source_payload_json)
     VALUES (?, ?, 'public', 'active', '{}')`
  ).run(opts.recordId, `occ:${opts.recordId}:0`);
  if (opts.exportConsent) {
    db.prepare(
      `INSERT INTO gbif_consent_events (consent_id, record_id, scope, asset_id, decision, license_uri, attribution_alias, notice_version, actor_id, request_id)
       VALUES (?, ?, 'data', '', 'on', 'https://creativecommons.org/publicdomain/zero/1.0/', 'tester', 'n1', ?, ?)`
    ).run(uuid(++seq), opts.recordId, opts.owner, `req-${opts.recordId}`);
  }
}

function addChildObservation(db: DatabaseSync, childId: string, recordId: string, owner: string) {
  db.prepare(
    `INSERT INTO record_observations (
      observation_id, record_runtime, record_id, owner_user_id, source_key, origin,
      subject_type, captive_context, count_mode, updated_at
    ) VALUES (?, 'cloudflare_d1', ?, ?, ?, 'owner', 'organism', 'wild', 'unknown', ?)`
  ).run(childId, recordId, owner, `src-${childId}`, CLAIM_TIME);
}

function addConsensusClaims(
  db: DatabaseSync,
  childId: string,
  owner: string,
  vernacular: string,
  scientific: string
) {
  for (const [actor, kind] of [[owner, "owner"], ["reviewer-1", "community_member"]] as const) {
    const id = uuid(++seq);
    db.prepare(
      `INSERT INTO observation_identification_claims (
        identification_id, observation_id, actor_id, actor_kind, claim_status,
        proposed_name, proposed_scientific_name, proposed_rank, stance, source_key,
        source_payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'candidate', ?, ?, 'species', 'support', ?, '{}', ?, ?)`
    ).run(id, childId, actor, kind, vernacular, scientific, `claim-${id}`, CLAIM_TIME, CLAIM_TIME);
  }
}

test("PublicLocationDisclosure unifies center, radius, dateJst, placeName, and policyVersion", () => {
  const policyVersion = formatPublicLocationPolicyVersion(PUBLIC_SAFETY_GATE_VERSION, LIST_VERSION);
  assert.equal(policyVersion, `gate-v${PUBLIC_SAFETY_GATE_VERSION}/${LIST_VERSION}`);

  const fine = disclosePublicLocation({
    publicCell: "35.68,139.77",
    observedAt: OLD_STABLE,
    nowMs: NOW,
    placeName: "渋谷区",
    policyVersion,
  });
  assert.deepEqual(fine, {
    status: "point",
    cell: "cell:35.68,139.77",
    gridDeg: 0.01,
    gridMeters: 1000,
    centerLat: 35.68,
    centerLng: 139.77,
    radiusM: 800,
    radiusLabelJa: "およそ半径0.8km",
    coarsenedByProtection: false,
    dateJst: "2026-11-10",
    placeName: "渋谷区",
    policyVersion,
  });
  assert.equal(fine.radiusM, publicRadiusM(35.68, 139.77, 0.01));
  assert.equal(fine.radiusLabelJa, radiusLabelJa(fine.radiusM));
  assert.equal(fine.dateJst, publicDateJst(OLD_STABLE));

  const coarseMunicipality = disclosePublicLocation({
    publicCell: "43.06,144.35",
    observedAt: OLD_STABLE,
    nowMs: NOW,
    protection: "coarse",
    placeName: "釧路市",
    policyVersion,
  });
  assert.deepEqual(coarseMunicipality, {
    status: "point",
    cell: "cell:43.1,144.4",
    gridDeg: 0.1,
    gridMeters: 10000,
    centerLat: 43.1,
    centerLng: 144.4,
    radiusM: 8000,
    radiusLabelJa: "およそ半径8km",
    coarsenedByProtection: true,
    dateJst: "2026-11-10",
    placeName: null,
    policyVersion,
  });

  const coarsePref = disclosePublicLocation({
    publicCell: "43.06,144.35",
    observedAt: OLD_STABLE,
    nowMs: NOW,
    protection: "coarse",
    placeName: "北海道",
    policyVersion,
  });
  assert.equal(coarsePref.status, "point");
  if (coarsePref.status === "point") {
    assert.equal(coarsePref.placeName, "北海道");
  }

  const withheld = disclosePublicLocation({
    publicCell: "35.68,139.77",
    observedAt: OLD_STABLE,
    nowMs: NOW,
    protection: "withhold",
    placeName: "渋谷区",
    policyVersion,
  });
  assert.deepEqual(withheld, {
    status: "withheld",
    reason: "protected_withhold",
    dateJst: "2026-11-10",
    placeName: null,
    policyVersion,
  });
});

test("4 public paths (detail, map, relatedObservations, GBIF export) share disclosure values, never leak fine coordinates, and fail closed when sensitive list is missing", async () => {
  const { obsSqlite, gbifDb, env } = createStage3Env();
  await storeTaxonMatch(gbifDb, { name: "Corvus macrorhynchos", rank: "species", raw: CROW_MATCH, matchedAtIso: "2026-11-20T00:00:00Z" });
  await storeTaxonMatch(gbifDb, { name: "Passer montanus", rank: "species", raw: SPARROW_MATCH, matchedAtIso: "2026-11-20T00:00:00Z" });
  await storeTaxonMatch(gbifDb, { name: "Grus japonensis", rank: "species", raw: CRANE_MATCH, matchedAtIso: "2026-11-20T00:00:00Z" });

  seedRecord(obsSqlite, {
    recordId: "rec-ord-1",
    owner: "owner-a",
    exactLat: 35.681234,
    exactLng: 139.767891,
    publicCell: "35.68,139.77",
    taxonLabel: "ハシブトガラス",
    publicAreaLabel: "渋谷区",
    exportConsent: true,
  });
  const ordChild1 = uuid(1);
  addChildObservation(obsSqlite, ordChild1, "rec-ord-1", "owner-a");
  addConsensusClaims(obsSqlite, ordChild1, "owner-a", "ハシブトガラス", "Corvus macrorhynchos");

  seedRecord(obsSqlite, {
    recordId: "rec-ord-2",
    owner: "owner-b",
    exactLat: 35.684567,
    exactLng: 139.768912,
    publicCell: "35.68,139.77",
    taxonLabel: "スズメ",
    publicAreaLabel: "渋谷区",
    exportConsent: true,
  });
  const ordChild2 = uuid(2);
  addChildObservation(obsSqlite, ordChild2, "rec-ord-2", "owner-b");
  addConsensusClaims(obsSqlite, ordChild2, "owner-b", "スズメ", "Passer montanus");

  seedRecord(obsSqlite, {
    recordId: "rec-ord-3",
    owner: "owner-c",
    exactLat: 35.683333,
    exactLng: 139.766666,
    publicCell: "35.68,139.77",
    taxonLabel: "スズメ",
    publicAreaLabel: "渋谷区",
  });

  seedRecord(obsSqlite, {
    recordId: "rec-coarse-1",
    owner: "owner-d",
    exactLat: 43.072345,
    exactLng: 144.374321,
    publicCell: "43.07,144.37",
    taxonLabel: "ハシブトガラス",
    publicAreaLabel: "釧路市",
    exportConsent: true,
  });
  const coarseChildA = uuid(10);
  const coarseChildB = uuid(11);
  addChildObservation(obsSqlite, coarseChildA, "rec-coarse-1", "owner-d");
  addChildObservation(obsSqlite, coarseChildB, "rec-coarse-1", "owner-d");
  addConsensusClaims(obsSqlite, coarseChildA, "owner-d", "ハシブトガラス", "Corvus macrorhynchos");
  addConsensusClaims(obsSqlite, coarseChildB, "owner-d", "タンチョウ", "Grus japonensis");

  seedRecord(obsSqlite, {
    recordId: "rec-coarse-neighbor",
    owner: "owner-e",
    exactLat: 43.079876,
    exactLng: 144.379876,
    publicCell: "43.07,144.37",
    taxonLabel: "タンチョウ",
    publicAreaLabel: "釧路市",
  });

  seedRecord(obsSqlite, {
    recordId: "rec-withhold-1",
    owner: "owner-f",
    exactLat: 34.712345,
    exactLng: 137.812345,
    publicCell: "34.71,137.81",
    taxonLabel: "ハシブトガラス",
    publicAreaLabel: "浜松市",
    exportConsent: true,
  });
  const withholdChildA = uuid(20);
  const withholdChildB = uuid(21);
  addChildObservation(obsSqlite, withholdChildA, "rec-withhold-1", "owner-f");
  addChildObservation(obsSqlite, withholdChildB, "rec-withhold-1", "owner-f");
  addConsensusClaims(obsSqlite, withholdChildA, "owner-f", "ハシブトガラス", "Corvus macrorhynchos");
  obsSqlite.prepare(
    `INSERT INTO observation_ai_suggestions (
      suggestion_id, observation_id, candidate_key, source_key, proposed_name, proposed_scientific_name,
      model_provider, model_name, model_version, prompt_version, rule_version, input_digest
    ) VALUES (?, ?, 'c1', 's1', 'ミゾゴイ', 'Gorsachius goisagi', 'g', 'm', '1', 'p', 'r', 'd')`
  ).run(uuid(22), withholdChildB);

  const allRecordIds = ["rec-ord-1", "rec-ord-2", "rec-ord-3", "rec-coarse-1", "rec-coarse-neighbor", "rec-withhold-1"];
  for (const id of allRecordIds) {
    await refreshPublicReadmodel(id, env);
  }

  const ordDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/rec-ord-1/public-detail"), env);
  assert.equal(ordDetailRes.status, 200);
  const ordDetail = await ordDetailRes.json() as any;

  const coarseDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/rec-coarse-1/public-detail"), env);
  assert.equal(coarseDetailRes.status, 200);
  const coarseDetail = await coarseDetailRes.json() as any;

  const withholdDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/rec-withhold-1/public-detail"), env);
  assert.equal(withholdDetailRes.status, 404);

  const mapCellsRes = await worker.fetch(new Request("https://zukan.earth/api/v1/map/cells"), env);
  assert.equal(mapCellsRes.status, 200);
  const mapCells = await mapCellsRes.json() as any;

  const mapObsRes = await worker.fetch(new Request("https://zukan.earth/api/v1/areas/observations?bbox=120,20,150,46"), env);
  assert.equal(mapObsRes.status, 200);
  const mapObs = await mapObsRes.json() as any;

  const sensitive = await loadActiveSensitiveList(gbifDb);
  assert.ok(sensitive);
  const edition = await buildGbifEdition({ db: gbifDb, nowMs: NOW, sensitive });

  const ordMapFeature = mapCells.features.find((f: any) => f.properties.cellId === "cell:35.68,139.77");
  assert.ok(ordMapFeature);
  const ordExportRow = edition.rows.find((r) => r.recordId === "rec-ord-1");
  assert.ok(ordExportRow);
  const ordRelated = ordDetail.observation.relatedObservations.find((r: any) => r.visitId === "rec-ord-2");
  assert.ok(ordRelated);

  assert.equal(ordDetail.observation.publicLocation.centerLat, 35.68);
  assert.equal(ordDetail.observation.publicLocation.centerLng, 139.77);
  assert.equal(ordDetail.observation.publicLocation.radiusM, 800);
  assert.equal(ordDetail.observation.publicLocation.radiusLabelJa, "およそ半径0.8km");
  assert.equal(ordDetail.observation.publicLocation.dateJst, "2026-11-10");
  assert.equal(ordDetail.observation.publicLocation.placeName, "渋谷区");
  assert.equal(ordDetail.observation.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);

  assert.equal(ordMapFeature.properties.centroidLat, 35.68);
  assert.equal(ordMapFeature.properties.centroidLng, 139.77);
  assert.equal(ordMapFeature.properties.radiusM, ordDetail.observation.publicLocation.radiusM);
  assert.equal(ordMapFeature.properties.radiusLabelJa, ordDetail.observation.publicLocation.radiusLabelJa);
  assert.equal(ordMapFeature.properties.scaleLabel, ordDetail.observation.publicLocation.radiusLabelJa);
  assert.equal(ordMapFeature.properties.dateJst, "2026-11-10");
  assert.equal(ordMapFeature.properties.placeName, "渋谷区");
  assert.equal(ordMapFeature.properties.policyVersion, EXPECTED_POLICY_VERSION);

  assert.equal(ordRelated.publicLocation.centerLat, 35.68);
  assert.equal(ordRelated.publicLocation.centerLng, 139.77);
  assert.equal(ordRelated.publicLocation.radiusM, 800);
  assert.equal(ordRelated.publicLocation.radiusLabelJa, "およそ半径0.8km");
  assert.equal(ordRelated.publicLocation.dateJst, "2026-11-10");
  assert.equal(ordRelated.publicLocation.placeName, "渋谷区");
  assert.equal(ordRelated.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);

  assert.equal(ordExportRow.values.decimalLatitude, "35.68");
  assert.equal(ordExportRow.values.decimalLongitude, "139.77");
  assert.equal(ordExportRow.values.coordinateUncertaintyInMeters, String(ordDetail.observation.publicLocation.radiusM));
  assert.equal(ordExportRow.values.coordinateUncertaintyInMeters, String(ordMapFeature.properties.radiusM));
  assert.equal(ordExportRow.publicLocation.radiusM, 800);
  assert.equal(ordExportRow.publicLocation.dateJst, "2026-11-10");
  assert.equal(ordExportRow.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);

  const coarseMapFeature = mapCells.features.find((f: any) => f.properties.cellId === "cell:43.1,144.4");
  assert.ok(coarseMapFeature);
  const coarseExportRows = edition.rows.filter((r) => r.recordId === "rec-coarse-1");
  assert.equal(coarseExportRows.length, 2);
  const coarseRelated = coarseDetail.observation.relatedObservations.find((r: any) => r.visitId === "rec-coarse-neighbor");
  assert.ok(coarseRelated);

  assert.equal(coarseDetail.observation.publicLocation.centerLat, 43.1);
  assert.equal(coarseDetail.observation.publicLocation.centerLng, 144.4);
  assert.equal(coarseDetail.observation.publicLocation.radiusM, 8000);
  assert.equal(coarseDetail.observation.publicLocation.radiusLabelJa, "およそ半径8km");
  assert.equal(coarseDetail.observation.publicLocation.placeName, null);
  assert.equal(coarseDetail.observation.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);

  assert.equal(coarseMapFeature.properties.centroidLat, 43.1);
  assert.equal(coarseMapFeature.properties.centroidLng, 144.4);
  assert.equal(coarseMapFeature.properties.radiusM, 8000);
  assert.equal(coarseMapFeature.properties.radiusLabelJa, "およそ半径8km");
  assert.equal(coarseMapFeature.properties.placeName, null);
  assert.equal(coarseMapFeature.properties.policyVersion, EXPECTED_POLICY_VERSION);

  assert.equal(coarseRelated.publicLocation.centerLat, 43.1);
  assert.equal(coarseRelated.publicLocation.centerLng, 144.4);
  assert.equal(coarseRelated.publicLocation.radiusM, 8000);
  assert.equal(coarseRelated.publicLocation.placeName, null);
  assert.equal(coarseRelated.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);

  for (const row of coarseExportRows) {
    assert.equal(row.values.decimalLatitude, "43.1");
    assert.equal(row.values.decimalLongitude, "144.4");
    assert.equal(row.values.coordinateUncertaintyInMeters, String(coarseDetail.observation.publicLocation.radiusM));
    assert.equal(row.values.coordinateUncertaintyInMeters, String(coarseMapFeature.properties.radiusM));
    assert.equal(row.publicLocation.radiusM, 8000);
    assert.equal(row.publicLocation.policyVersion, EXPECTED_POLICY_VERSION);
  }

  assert.equal(edition.rows.some((r) => r.recordId === "rec-withhold-1"), false);
  assert.equal(mapObs.items.some((item: any) => item.visitId === "rec-withhold-1"), false);

  const fineLeakPatterns = [
    "35.681234",
    "139.767891",
    "35.684567",
    "139.768912",
    "35.683333",
    "139.766666",
    "43.072345",
    "144.374321",
    "43.079876",
    "144.379876",
    "43.07",
    "144.37",
    "釧路市",
    "34.712345",
    "137.812345",
    "34.71",
    "137.81",
    "浜松市",
    "rec-withhold-1",
  ];
  const fourSurfaces = [
    ["detail-ord", JSON.stringify(ordDetail)],
    ["detail-coarse", JSON.stringify(coarseDetail)],
    ["map-cells", JSON.stringify(mapCells)],
    ["map-obs", JSON.stringify(mapObs)],
    ["related-ord", JSON.stringify(ordDetail.observation.relatedObservations)],
    ["related-coarse", JSON.stringify(coarseDetail.observation.relatedObservations)],
    ["gbif-occurrence", edition.files["occurrence.txt"]],
  ] as const;

  for (const [surfaceName, serialized] of fourSurfaces) {
    for (const needle of fineLeakPatterns) {
      assert.equal(serialized.includes(needle), false, `${surfaceName} leaked ${needle}`);
    }
  }

  obsSqlite.exec(`UPDATE gbif_sensitive_list_versions SET status = 'retired' WHERE list_version = '${LIST_VERSION}';`);
  for (const id of allRecordIds) {
    await refreshPublicReadmodel(id, env);
  }

  const closedDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/rec-ord-1/public-detail"), env);
  assert.equal(closedDetailRes.status, 404);
  const closedMapRes = await worker.fetch(new Request("https://zukan.earth/api/v1/map/cells"), env);
  const closedMap = await closedMapRes.json() as any;
  assert.equal(closedMap.features.length, 0);
  const closedMapObsRes = await worker.fetch(new Request("https://zukan.earth/api/v1/areas/observations?bbox=120,20,150,46"), env);
  const closedMapObs = await closedMapObsRes.json() as any;
  assert.equal(closedMapObs.items.length, 0);
  const closedSensitive = await loadActiveSensitiveList(gbifDb);
  assert.equal(closedSensitive, null);
  const closedEdition = await buildGbifEdition({ db: gbifDb, nowMs: NOW, sensitive: closedSensitive });
  assert.equal(closedEdition.rows.length, 0);
  const closedByObs = new Map(closedEdition.held.map((h) => [h.observationId, h.reason]));
  assert.equal(closedByObs.get(ordChild1), "sensitive_list_unavailable");
  assert.equal(closedByObs.get(ordChild2), "sensitive_list_unavailable");
  assert.equal(closedByObs.get(coarseChildA), "sensitive_list_unavailable");
  assert.equal(closedByObs.get(coarseChildB), "sensitive_list_unavailable");

  obsSqlite.exec(`UPDATE gbif_sensitive_list_versions SET status = 'active' WHERE list_version = '${LIST_VERSION}';`);
  await refreshPublicReadmodel("rec-ord-1", env);
  const restoredDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/rec-ord-1/public-detail"), env);
  assert.equal(restoredDetailRes.status, 200);
});
