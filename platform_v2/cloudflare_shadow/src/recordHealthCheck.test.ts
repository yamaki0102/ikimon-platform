import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  backfillRecordHealthGaps,
  listRecordHealthHistory,
  normalizeMunicipalityLabel,
  runRecordHealthCheck
} from "./recordHealthCheck";
import type { Env } from "./core/env";

function makeFakeDb(sqlite: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first() {
          return sqlite.prepare(query).get(...(values as never[])) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(query).all(...(values as never[])) };
        },
        async run() {
          const info = sqlite.prepare(query).run(...(values as never[]));
          return { meta: { changes: Number(info.changes) } };
        }
      };
      return stmt;
    }
  };
}

test("recordHealthCheck counts missing area, missing taxon, and mismatch awaiting, and backfills additively", async () => {
  const obsDb = new DatabaseSync(":memory:");
  const coreDb = new DatabaseSync(":memory:");
  obsDb.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      owner_user_id TEXT,
      observed_at TEXT,
      taxon_label TEXT,
      exact_lat REAL,
      exact_lng REAL,
      public_cell TEXT,
      visibility TEXT,
      emergency_hidden INTEGER DEFAULT 0,
      public_area_label TEXT,
      updated_at TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_cell TEXT,
      observed_at TEXT,
      taxon_label TEXT,
      asset_count INTEGER,
      public_area_label TEXT,
      updated_at TEXT
    );
    CREATE TABLE observation_identifications (
      identification_id TEXT PRIMARY KEY,
      occurrence_id TEXT,
      proposed_name TEXT,
      stance TEXT,
      is_current INTEGER,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE observation_ai_review_targets (
      occurrence_id TEXT PRIMARY KEY,
      candidate_vernacular_name TEXT,
      candidate_scientific_name TEXT,
      ai_recommended_taxon_name TEXT
    );
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    INSERT INTO gbif_sensitive_list_versions VALUES ('v1', 'active');
  `);

  // 1) Mismatch: readmodel is '同定待ち', observations has 'リュウキュウメジロ', missing area
  obsDb.prepare(
    "INSERT INTO observations VALUES ('rec-1', 'u1', '2026-05-21T01:00:00Z', 'リュウキュウメジロ', 26.21, 127.68, '26.21,127.68', 'public', 0, NULL, NULL)"
  ).run();
  obsDb.prepare(
    "INSERT INTO readmodel_public_observations VALUES ('rec-1', '26.21,127.68', '2026-05-21T01:00:00Z', '同定待ち', 1, NULL, NULL)"
  ).run();

  // 2) Missing taxon everywhere, has area
  obsDb.prepare(
    "INSERT INTO observations VALUES ('rec-2', 'u1', '2026-05-22T01:00:00Z', NULL, 26.22, 127.69, '26.22,127.69', 'public', 0, '沖縄県浦添市', NULL)"
  ).run();
  obsDb.prepare(
    "INSERT INTO readmodel_public_observations VALUES ('rec-2', '26.22,127.69', '2026-05-22T01:00:00Z', NULL, 1, '沖縄県浦添市', NULL)"
  ).run();

  // 3) Mismatch via observation_identifications, missing area
  obsDb.prepare(
    "INSERT INTO observations VALUES ('rec-3', 'u1', '2026-05-23T01:00:00Z', NULL, 26.23, 127.70, '26.23,127.70', 'public', 0, NULL, NULL)"
  ).run();
  obsDb.prepare(
    "INSERT INTO readmodel_public_observations VALUES ('rec-3', '26.23,127.70', '2026-05-23T01:00:00Z', '名前待ち', 1, NULL, NULL)"
  ).run();
  obsDb.prepare(
    "INSERT INTO observation_identifications VALUES ('id-3', 'occ:rec-3:0', 'オキナワキノボリトカゲ', 'propose', 1, '2026-05-23T02:00:00Z', '2026-05-23T02:00:00Z')"
  ).run();

  const env = { OBS_DB: makeFakeDb(obsDb), CORE_DB: makeFakeDb(coreDb) } as unknown as Env;
  const before = await runRecordHealthCheck(env, new Date("2026-11-24T00:00:00Z"));
  assert.equal(before.totalPublic, 3);
  assert.equal(before.missingAreaLabel, 2);
  assert.equal(before.taxonMismatchAwaiting, 2);
  assert.equal(before.missingTaxonEverywhere, 1);

  assert.equal(normalizeMunicipalityLabel("沖縄県那覇市1-2-3"), null);
  assert.equal(normalizeMunicipalityLabel("沖縄県那覇市"), "沖縄県那覇市");

  const bf = await backfillRecordHealthGaps(env, {
    limit: 50,
    resolveMunicipality: async (cell) => {
      assert.ok(!cell.includes("exact"));
      return "沖縄県那覇市";
    }
  });
  assert.equal(bf.backfilledTaxon, 2);
  assert.equal(bf.backfilledArea, 2);

  const after = await runRecordHealthCheck(env, new Date("2026-11-24T01:00:00Z"));
  assert.equal(after.missingAreaLabel, 0);
  assert.equal(after.taxonMismatchAwaiting, 0);
  assert.equal(after.missingTaxonEverywhere, 1);

  // Existing area label on rec-2 was preserved, not overwritten
  const rec2 = obsDb.prepare("SELECT public_area_label FROM readmodel_public_observations WHERE observation_id = 'rec-2'").get() as { public_area_label: string };
  assert.equal(rec2.public_area_label, "沖縄県浦添市");

  const history = await listRecordHealthHistory(env, 10);
  assert.equal(history.length, 1);
  assert.equal(history[0]!.snapshot_date, "2026-11-24");
});

test("area backfill does not put a municipality back on a record the safety gate rounds to 10km", async () => {
  const obsDb = new DatabaseSync(":memory:");
  obsDb.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      observed_at TEXT,
      taxon_label TEXT,
      public_cell TEXT,
      visibility TEXT,
      emergency_hidden INTEGER DEFAULT 0,
      public_area_label TEXT,
      updated_at TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_cell TEXT,
      observed_at TEXT,
      taxon_label TEXT,
      asset_count INTEGER,
      public_area_label TEXT,
      updated_at TEXT
    );
    CREATE TABLE observation_identifications (
      identification_id TEXT PRIMARY KEY,
      occurrence_id TEXT,
      proposed_name TEXT,
      stance TEXT,
      is_current INTEGER,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      public_cell TEXT,
      prefecture TEXT,
      municipality TEXT,
      locality_label TEXT,
      superseded_by_place_id TEXT,
      updated_at TEXT
    );
    INSERT INTO gbif_sensitive_list_versions VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa VALUES ('v1', 'タンチョウ', 'coarse'), ('v1', 'ヒメボタル', 'fine');
    INSERT INTO places VALUES ('place-coarse', '43.1,144.4', '北海道', '釧路市', NULL, NULL, '2026-06-01');
    INSERT INTO places VALUES ('place-plain', '35.68,139.77', '東京都', '渋谷区', NULL, NULL, '2026-06-01');

    INSERT INTO observations VALUES ('rec-coarse', '2026-06-01T01:00:00Z', 'タンチョウ', '43.06,144.35', 'public', 0, NULL, NULL);
    INSERT INTO readmodel_public_observations VALUES ('rec-coarse', '43.1,144.4', '2026-06-01T01:00:00Z', 'タンチョウ', 1, NULL, NULL);

    INSERT INTO observations VALUES ('rec-coarse-ident', '2026-06-02T01:00:00Z', NULL, '43.06,144.35', 'public', 0, NULL, NULL);
    INSERT INTO readmodel_public_observations VALUES ('rec-coarse-ident', '43.1,144.4', '2026-06-02T01:00:00Z', NULL, 1, NULL, NULL);
    INSERT INTO observation_identifications VALUES ('id-c', 'occ:rec-coarse-ident:0', 'タンチョウ', 'support', 1, '2026-06-02T02:00:00Z', '2026-06-02T02:00:00Z');

    INSERT INTO observations VALUES ('rec-fine', '2026-06-03T01:00:00Z', 'ヒメボタル', '35.68,139.77', 'public', 0, NULL, NULL);
    INSERT INTO readmodel_public_observations VALUES ('rec-fine', '35.68,139.77', '2026-06-03T01:00:00Z', 'ヒメボタル', 1, NULL, NULL);

    INSERT INTO observations VALUES ('rec-plain', '2026-06-04T01:00:00Z', 'スズメ', '35.68,139.77', 'public', 0, NULL, NULL);
    INSERT INTO readmodel_public_observations VALUES ('rec-plain', '35.68,139.77', '2026-06-04T01:00:00Z', 'スズメ', 1, NULL, NULL);
  `);
  const env = { OBS_DB: makeFakeDb(obsDb), CORE_DB: makeFakeDb(new DatabaseSync(":memory:")) } as unknown as Env;
  const labels = (id: string) => ({
    obs: (obsDb.prepare("SELECT public_area_label AS l FROM observations WHERE observation_id = ?").get(id) as { l: string | null }).l,
    rm: (obsDb.prepare("SELECT public_area_label AS l FROM readmodel_public_observations WHERE observation_id = ?").get(id) as { l: string | null }).l
  });

  const internal = await backfillRecordHealthGaps(env, { limit: 50, includeArea: true });
  assert.equal(internal.backfilledArea, 2);
  assert.deepEqual(labels("rec-coarse"), { obs: null, rm: null });
  assert.deepEqual(labels("rec-coarse-ident"), { obs: null, rm: null });
  assert.deepEqual(labels("rec-fine"), { obs: "東京都渋谷区", rm: "東京都渋谷区" });
  assert.deepEqual(labels("rec-plain"), { obs: "東京都渋谷区", rm: "東京都渋谷区" });

  const external = await backfillRecordHealthGaps(env, { limit: 50, resolveMunicipality: async () => "北海道釧路市" });
  assert.equal(external.backfilledArea, 0);
  assert.deepEqual(labels("rec-coarse"), { obs: null, rm: null });

  const prefectureOnly = await backfillRecordHealthGaps(env, { limit: 50, resolveMunicipality: async () => "北海道" });
  assert.equal(prefectureOnly.backfilledArea, 2);
  assert.deepEqual(labels("rec-coarse"), { obs: "北海道", rm: "北海道" });
  assert.deepEqual(labels("rec-coarse-ident"), { obs: "北海道", rm: "北海道" });
});
