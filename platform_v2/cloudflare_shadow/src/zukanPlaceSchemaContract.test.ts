import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { loadPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";
import { loadPlaceFixedPointFrames } from "./zukanPlaceShareAndTimeline";
import { handlePlaceSeasonsApi } from "./zukanPlaceAboutAndSeasons";

// Production D1 schema (ikimon_prod_observations_2026_06): observations has no place_id / vernacular_name.
function prodLikeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, draft_id TEXT NOT NULL UNIQUE, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, note TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT NOT NULL, visibility TEXT NOT NULL, emergency_hidden INTEGER NOT NULL DEFAULT 0, processing_state TEXT NOT NULL DEFAULT 'accepted', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, partition_month TEXT, organism_origin TEXT, public_area_label TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_area_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id, public_area_label) VALUES (NEW.observation_id, NEW.public_area_label); END;
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, observation_id TEXT, owner_user_id TEXT NOT NULL, object_key TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL, width INTEGER, height INTEGER, visibility TEXT NOT NULL DEFAULT 'private', processing_state TEXT NOT NULL DEFAULT 'uploaded', exif_scrub_state TEXT NOT NULL DEFAULT 'not_started', public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, public_ready_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, locality_label TEXT, place_kind TEXT, verification_status TEXT, official_status TEXT, public_summary TEXT, public_profile_status TEXT NOT NULL DEFAULT 'draft', superseded_by_place_id TEXT);
    CREATE TABLE place_boundaries (place_id TEXT, is_primary INTEGER, valid_to TEXT, superseded_by_boundary_id TEXT, bbox_south REAL, bbox_north REAL, bbox_west REAL, bbox_east REAL, boundary_geojson TEXT, confidence REAL, precision_kind TEXT, validation_state TEXT, boundary_version INTEGER);
    CREATE TABLE place_policies (place_policy_id TEXT, place_id TEXT, valid_to TEXT, last_checked_at TEXT, updated_at TEXT, recording_policy TEXT, public_location_mode TEXT, contribution_cta_mode TEXT, official_rule_url TEXT, verification_status TEXT);
    CREATE TABLE place_aliases (place_id TEXT, alias TEXT, language_code TEXT, valid_to TEXT, confidence REAL);
    CREATE TABLE place_source_references (source_reference_id TEXT, place_id TEXT, source_type TEXT, source_id TEXT, source_url TEXT, source_confidence REAL, verification_status TEXT, last_checked_at TEXT, valid_to TEXT, superseded_by_source_reference_id TEXT, precedence_rank INTEGER);
    CREATE TABLE place_facilities (place_id TEXT, facility_kind TEXT, label TEXT, availability_status TEXT, confidence REAL, last_checked_at TEXT, source_reference_id TEXT, valid_to TEXT);
    CREATE TABLE place_content_items (place_id TEXT, content_kind TEXT, title TEXT, body TEXT, starts_at TEXT, ends_at TEXT, last_checked_at TEXT, source_reference_id TEXT, content_status TEXT, created_at TEXT);
    CREATE TABLE record_place_memberships (membership_id TEXT PRIMARY KEY, record_id TEXT NOT NULL, place_id TEXT NOT NULL, membership_type TEXT NOT NULL, membership_state TEXT NOT NULL DEFAULT 'candidate', public_precision TEXT NOT NULL DEFAULT 'place', removed_at TEXT, calculation_version TEXT NOT NULL, reviewed_state TEXT);
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY, place_id TEXT, user_id TEXT, exact_lat REAL, exact_lng REAL, public_visibility TEXT, observed_at TEXT);
    CREATE TABLE production_import_occurrences (visit_id TEXT, occurrence_id TEXT, vernacular_name TEXT, scientific_name TEXT, created_at TEXT, taxon_rank TEXT, quality_grade TEXT);
    CREATE TABLE production_import_evidence_assets (visit_id TEXT, asset_role TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
  `);
  sqlite.exec(`INSERT INTO places (place_id, canonical_name, locality_label, place_kind, verification_status, official_status, public_profile_status) VALUES ('plc_1','常磐公園','静岡県静岡市','park','verified','official','published')`);
  sqlite.exec(`INSERT INTO place_boundaries (place_id, is_primary, bbox_south, bbox_north, bbox_west, bbox_east, boundary_geojson, confidence, precision_kind, validation_state, boundary_version) VALUES ('plc_1', 1, 34.89, 34.91, 138.29, 138.31, '{"type":"Polygon","coordinates":[[[138.29,34.89],[138.31,34.89],[138.31,34.91],[138.29,34.91],[138.29,34.89]]]}', 0.9, 'exact', 'valid', 1)`);
  sqlite.exec(`INSERT INTO production_import_visits (visit_id, place_id, user_id, public_visibility, observed_at) VALUES ('o1','plc_1','u1','public','2026-11-20T09:00:00Z')`);
  sqlite.exec(`INSERT INTO production_import_occurrences (visit_id, occurrence_id, vernacular_name, scientific_name, created_at, taxon_rank, quality_grade) VALUES ('o1','occ:o1','カワセミ','Megaceryle lugubris','2026-11-20T09:00:00Z','species','verified')`);
  sqlite.exec(`INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES ('o1','active','public_summary')`);
  sqlite.exec(`INSERT INTO production_import_evidence_assets (visit_id, asset_role) VALUES ('o1','observation_photo')`);
  const obs = (id: string, at: string, vis: string, hidden = 0) =>
    sqlite.exec(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden) VALUES ('${id}','d_${id}','u1','${at}','カワセミ','34.9,138.3','${vis}',${hidden})`);
  obs("o1", "2026-11-20T09:00:00Z", "public");
  obs("o2", "2026-11-21T09:00:00Z", "private");
  obs("o3", "2025-10-01T09:00:00Z", "public");
  obs("o4", "2026-11-22T09:00:00Z", "public", 1);
  sqlite.exec(`INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, exif_scrub_state, processing_state, public_derivative_key, public_derivative_verified_at, public_derivative_metadata_json, public_ready_at) VALUES ('a1','d_o1','o1','u1','k','image/jpeg',1,'public','scrubbed','uploaded','derived/a1.webp','2026-11-20T09:00:00Z','{}','2026-11-20T09:00:00Z')`);
  const member = (id: string, rec: string, state = "confirmed", removed: string | null = null) =>
    sqlite.exec(`INSERT INTO record_place_memberships VALUES ('m_${id}','${rec}','plc_1','containment','${state}','place',${removed ? `'${removed}'` : "NULL"},'v1',NULL)`);
  member("1", "o1"); member("2", "o2"); member("3", "o3", "candidate"); member("4", "o4");
  return {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...values: unknown[]) {
          return {
            async first() { return (stmt.get(...(values as never[])) as never) ?? null; },
            async all() { return { results: stmt.all(...(values as never[])) as never[] }; },
          };
        },
      };
    },
  };
}

test("place records, photos, timeline and seasons run against the production observation schema", async () => {
  const db = prodLikeDb();
  const data = await loadPlacePublicRecordsAndPhotos(db as never, "plc_1", { limit: 40 });
  assert.deepEqual(data.records.map((r) => r.observationId), ["occ:o1"]);
  assert.equal(data.records[0]?.taxonName, "カワセミ");
  assert.deepEqual(data.photos.map((p) => p.photoUrl), ["/derived/a1.webp"]);

  const frames = await loadPlaceFixedPointFrames("plc_1", db as never);
  assert.deepEqual(frames?.frames.map((f) => f.observationId), ["o1"]);

  const response = await handlePlaceSeasonsApi("plc_1", db as never);
  assert.equal(response.status, 200);
  const body = (await response.json()) as { ok: boolean; seasons: Array<{ thisYearCount: number; lastYearCount: number }> };
  assert.equal(body.ok, true);
  assert.equal(body.seasons.reduce((n, s) => n + s.thisYearCount + s.lastYearCount, 0), 1);
});
