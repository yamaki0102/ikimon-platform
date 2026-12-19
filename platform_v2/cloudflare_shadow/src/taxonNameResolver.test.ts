import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { isWeakTaxonLabel, NEUTRAL_TAXON_FALLBACK_JA, publicTaxonDisplayName, resolveTaxonNamesForObservations, resolveUnifiedTaxonName } from "./taxonNameResolver";
import { handleMyRecordsApi } from "./zukanMyRecordsList";
import { handleSearchResultsApi } from "./zukanSearchResults";
import { querySearchV2Results } from "./zukanSearchV2";

test("taxonNameResolver uses one canonical priority chain and never emits 名前待ち", () => {
  for (const weak of ["", "  ", "名前待ち", "同定待ち", "unidentified", "Unknown", "未同定", "不明"]) {
    assert.equal(isWeakTaxonLabel(weak), true);
    assert.equal(publicTaxonDisplayName(weak), NEUTRAL_TAXON_FALLBACK_JA);
    assert.doesNotMatch(publicTaxonDisplayName(weak), /名前待ち/);
  }

  assert.deepEqual(
    resolveUnifiedTaxonName({
      readmodelTaxonLabel: "名前待ち",
      observationTaxonLabel: "カワセミ",
      proposedName: "アオサギ",
      aiCandidateLabel: "スズメ",
    }),
    { effectiveTaxonLabel: "カワセミ", displayName: "カワセミ", isAwaitingId: false }
  );

  assert.deepEqual(
    resolveUnifiedTaxonName({
      readmodelTaxonLabel: "unidentified",
      proposedName: "メジロ",
      aiCandidateLabel: "ウグイス",
    }),
    { effectiveTaxonLabel: "メジロ", displayName: "メジロ", isAwaitingId: false }
  );

  assert.deepEqual(
    resolveUnifiedTaxonName({
      readmodelTaxonLabel: "unknown",
      aiCandidateLabel: "キジバト",
    }),
    { effectiveTaxonLabel: null, displayName: "キジバト", isAwaitingId: true }
  );

  assert.deepEqual(
    resolveUnifiedTaxonName({
      readmodelTaxonLabel: "名前待ち",
    }),
    { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }
  );
});

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

test("resolveTaxonNamesForObservations and my-records keep the canonical priority chain; search returns confirmed names only and never uses weak or AI candidates", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'u1',
      taxon_label TEXT,
      observed_at TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      emergency_hidden INTEGER NOT NULL DEFAULT 0,
      public_area_label TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_area_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE observation_identifications (
      occurrence_id TEXT NOT NULL,
      proposed_name TEXT,
      stance TEXT DEFAULT 'propose',
      is_current INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT,
      created_at TEXT
    );
    CREATE TABLE production_import_occurrences (
      occurrence_id TEXT PRIMARY KEY,
      visit_id TEXT NOT NULL,
      vernacular_name TEXT,
      scientific_name TEXT,
      taxon_rank TEXT,
      confidence_score REAL,
      quality_grade TEXT,
      created_at TEXT
    );
    CREATE TABLE observation_ai_review_targets (
      occurrence_id TEXT PRIMARY KEY,
      candidate_vernacular_name TEXT,
      candidate_scientific_name TEXT,
      ai_recommended_taxon_name TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      exif_scrub_state TEXT NOT NULL DEFAULT 'scrubbed'
    );
  `);

  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, public_area_label) VALUES (?, ?, ?, ?)").run("obs-id", "名前待ち", "2026-06-01T01:00:00Z", "浜松市");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_area_label) VALUES (?, ?)").run("obs-id", "浜松市");
  sqlite.prepare("INSERT INTO observation_identifications (occurrence_id, proposed_name) VALUES (?, ?)").run("occ:obs-id:0", "メジロ");

  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, public_area_label) VALUES (?, ?, ?, ?)").run("obs-imp", "unidentified", "2026-06-02T01:00:00Z", "浜松市");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_area_label) VALUES (?, ?)").run("obs-imp", "浜松市");
  sqlite.prepare("INSERT INTO production_import_occurrences (occurrence_id, visit_id, vernacular_name, scientific_name) VALUES (?, ?, ?, ?)").run("occ:obs-imp:0", "obs-imp", "カワセミ", "Alcedo atthis");

  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, public_area_label) VALUES (?, ?, ?, ?)").run("obs-ai", "名前待ち", "2026-06-03T01:00:00Z", "浜松市");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_area_label) VALUES (?, ?)").run("obs-ai", "浜松市");
  sqlite.prepare("INSERT INTO observation_ai_review_targets (occurrence_id, candidate_vernacular_name) VALUES (?, ?)").run("occ:obs-ai:0", "ツバメ");

  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, public_area_label) VALUES (?, ?, ?, ?)").run("obs-none", "名前待ち", "2026-06-04T01:00:00Z", "浜松市");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_area_label) VALUES (?, ?)").run("obs-none", "浜松市");

  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, public_area_label) VALUES (?, ?, ?, ?)").run("obs-ok", "アオサギ", "2026-06-05T01:00:00Z", "浜松市");
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_area_label) VALUES (?, ?)").run("obs-ok", "浜松市");

  const db = sqliteObsDb(sqlite);
  const resolved = await resolveTaxonNamesForObservations(db, [
    { observationId: "obs-id", readmodelTaxonLabel: "名前待ち" },
    { observationId: "obs-imp", readmodelTaxonLabel: "unidentified" },
    { observationId: "obs-ai", readmodelTaxonLabel: "名前待ち" },
    { observationId: "obs-none", readmodelTaxonLabel: "名前待ち" },
  ]);

  assert.equal(resolved.get("obs-id")?.displayName, "メジロ");
  assert.equal(resolved.get("obs-imp")?.displayName, "カワセミ");
  assert.equal(resolved.get("obs-ai")?.displayName, "ツバメ");
  assert.equal(resolved.get("obs-none")?.displayName, NEUTRAL_TAXON_FALLBACK_JA);

  const myRes = await handleMyRecordsApi(new URL("https://zukan.earth/api/v1/profile/my-records"), { userId: "u1" }, db);
  const myRecords = (await myRes.json()) as { records: Array<{ observationId: string; taxonDisplayName: string }> };
  const myById = new Map(myRecords.records.map((r) => [r.observationId, r.taxonDisplayName]));
  assert.equal(myById.get("obs-id"), "メジロ");
  assert.equal(myById.get("obs-imp"), "カワセミ");
  assert.equal(myById.get("obs-ai"), "ツバメ");
  assert.equal(myById.get("obs-none"), "");

  const searchApiRes = await handleSearchResultsApi(new URL("https://zukan.earth/api/v1/search/results?q=%E3%82%A2%E3%82%AA%E3%82%B5%E3%82%AE&type=records"), db);
  const searchRes = (await searchApiRes.json()) as { records: Array<{ observationId: string; taxonDisplayName: string }> };
  const searchById = new Map(searchRes.records.map((r) => [r.observationId, r.taxonDisplayName]));
  assert.equal(searchById.get("obs-ok"), "アオサギ");
  for (const weakId of ["obs-id", "obs-imp", "obs-ai", "obs-none"]) assert.equal(searchById.has(weakId), false);
  const searchJson = JSON.stringify(searchRes);
  assert.doesNotMatch(searchJson, /名前待ち|メジロ|カワセミ|ツバメ/);

  const blankSearch = (await (await handleSearchResultsApi(new URL("https://zukan.earth/api/v1/search/results?q=&type=records"), db)).json()) as { records: unknown[] };
  assert.deepEqual(blankSearch.records, []);

  const searchV2Res = await querySearchV2Results("アオサギ", "records", db);
  const searchV2ById = new Map(searchV2Res.records.map((r) => [r.observationId, r.label]));
  assert.equal(searchV2ById.get("obs-ok"), "アオサギ");
  for (const weakId of ["obs-id", "obs-imp", "obs-ai", "obs-none"]) assert.equal(searchV2ById.has(weakId), false);
});
