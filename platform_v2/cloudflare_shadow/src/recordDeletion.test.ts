import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  CASCADE_BY_DUAL_KEYS,
  CASCADE_BY_FOUNDATION_ID,
  CASCADE_BY_OBSERVATION_ID,
  CASCADE_BY_OCCURRENCE_ID,
  CASCADE_BY_RECORD_ID,
  CASCADE_BY_VISIT_ID,
  GUIDE_CHILD_TABLES,
  executeRecordDeletion,
  isRecordTombstoned,
  sweepPendingAssetCleanups,
  previewRecordDeletion,
} from "./recordDeletion";
import { clearPlaceSensitiveFlagRecomputePending, drainPlaceSensitiveFlagRecomputePending, markPlaceSensitiveFlagRecomputePending, type PlaceSensitiveFlagsDb } from "./placeSensitiveFlags";

const OWNER = "user_owner";
const OTHER = "user_other";
const ADMIN = "user_admin";
const REC = "11111111-2222-3333-4444-555555555555";
const VISIT = "visit-imported-1";
const LEGACY = "legacy-obs-1";
const PLACE = "plc_test";
const FOUND = "99999999-8888-4777-8666-555555555555";

function wrapSqlite(db: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        _sql: query,
        _values: () => values,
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
          const info = db.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ _sql: string; _values: () => unknown[] }>) {
      db.exec("BEGIN");
      try {
        for (const st of stmts) {
          db.prepare(st._sql).run(...(st._values() as never[]));
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return stmts.map(() => ({ success: true }));
    },
  } as unknown as Env["OBS_DB"];
}

function makeBucket(failVerify = false) {
  const store = new Map<string, { size: number }>();
  const bucket = {
    store,
    failVerify,
    failDelete: false,
    async delete(key: string) {
      if (bucket.failDelete) throw new Error("simulated_r2_delete_failure");
      if (!bucket.failVerify) store.delete(key);
    },
    async head(key: string) {
      return store.has(key) ? { key, size: store.get(key)?.size ?? 0 } : null;
    },
    async get(key: string) {
      return store.has(key) ? { key, size: store.get(key)?.size ?? 0, body: null } : null;
    },
    async put(key: string) {
      store.set(key, { size: 1 });
    },
  };
  return bucket;
}

function makeEnv(failVerify = false) {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/observations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  db.exec("PRAGMA foreign_keys = ON");
  const bucket = makeBucket(failVerify);
  const env = { OBS_DB: wrapSqlite(db), ASSET_BUCKET: bucket } as unknown as Env;
  return { db, env, bucket };
}

function seedNative(db: DatabaseSync, bucket: ReturnType<typeof makeBucket>) {
  db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, 'd1', ?, '2026-11-01T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(REC, OWNER);
  db.prepare(`INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, public_derivative_key) VALUES ('a1', 'd1', ?, ?, 'photos/1.jpg', 'image/jpeg', 10, 'public', 'photos/1_t.jpg')`).run(REC, OWNER);
  bucket.store.set("photos/1.jpg", { size: 10 });
  bucket.store.set("photos/1_t.jpg", { size: 4 });
  db.prepare(`INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, updated_at) VALUES (?, 'cell', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z')`).run(REC);
  db.prepare(`INSERT INTO record_place_memberships (record_id, place_id, membership_type, derivation_source, calculation_version) VALUES (?, ?, 'direct', 'gps', 'v1')`).run(REC, PLACE);
  db.prepare(`INSERT INTO record_title_index (observation_id, updated_at) VALUES (?, '2026-12-01T00:00:00Z')`).run(REC);
  db.prepare(`INSERT INTO gbif_occurrence_ids (occurrence_id, observation_id, issued_at) VALUES ('urn:uuid:' || ?, ?, '2026-12-01T00:00:00Z')`).run(REC, REC);
  db.prepare(`INSERT INTO place_estimate_ground_state (place_id, ground_updated_at) VALUES (?, '2026-12-01T00:00:00Z')`).run(PLACE);
  db.prepare(`INSERT INTO place_estimate_cell_records (cell_id, record_id, counted_at) VALUES (?, ?, '2026-12-01T00:00:00Z')`).run(PLACE + ":1", REC);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, confirmed_at) VALUES (?, ?, 'masked', '2026-12-01T00:00:00Z')`).run(REC, PLACE);
  const occ0 = "occ:" + REC + ":0";
  const occ1 = "occ:" + REC + ":1";
  db.prepare(`INSERT INTO observation_reactions (reaction_id, occurrence_id, user_id, reaction_type) VALUES ('or-1', ?, ?, 'like')`).run(occ0, OWNER);
  db.prepare(`INSERT INTO observation_ai_review_targets (occurrence_id) VALUES (?)`).run(occ0);
  db.prepare(`INSERT INTO observation_record_ai_reviews (review_id, occurrence_id, actor_user_id, review_state) VALUES ('rev-1', ?, 'user_admin', 'done')`).run(occ1);
  db.prepare(`INSERT INTO observation_specialist_reviews (review_id, occurrence_id, actor_user_id, lane, decision, review_class) VALUES ('sr-1', ?, 'user_admin', 'default', 'approve', 'specialist_review')`).run(occ0);
  db.prepare(`INSERT INTO reference_sources (source_id, title) VALUES ('src-1', 'ref')`).run();
  db.prepare(`INSERT INTO reference_identification_selections (selection_id, occurrence_id, source_id, selected_by_user_id) VALUES ('ris-1', ?, 'src-1', 'user_owner')`).run(occ0);
  db.prepare(`INSERT INTO guide_records (guide_record_id, session_id, occurrence_id, lat, lng) VALUES ('gr-1', 'gs-1', ?, 34.7, 137.7)`).run(occ0);
  db.prepare(`INSERT INTO guide_interactions (guide_record_id, interaction_type) VALUES ('gr-1', 'tap')`).run();
  db.prepare(`INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type) VALUES (?, 'cloudflare_d1', ?, ?, 'sk-1', 'owner', 'organism')`).run(FOUND, REC, OWNER);
  db.prepare(`INSERT INTO observation_identification_claims (identification_id, observation_id, actor_kind, proposed_name, source_key, claim_status, actor_id, decided_by_actor_kind, decided_by_actor_id, decided_at) VALUES ('11111111-aaaa-4bbb-8ccc-dddddddddddd', ?, 'owner', 'sp', 'sk-1', 'accepted', 'user_owner', 'owner', 'user_owner', '2026-12-01T00:00:00Z')`).run(FOUND);
  db.prepare(`INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type, lifecycle_status, superseded_by_observation_id) VALUES ('88888888-9999-4aaa-8bbb-cccccccccccc', 'cloudflare_d1', ?, ?, 'sk-1-old', 'owner', 'organism', 'superseded', ?)`).run(REC, OWNER, FOUND);
  db.prepare(`INSERT INTO observation_identification_claims (identification_id, observation_id, actor_kind, proposed_name, source_key, claim_status, actor_id, supersedes_identification_id) VALUES ('44444444-dddd-4eee-8fff-000000000000', ?, 'owner', 'sp2', 'sk-2', 'candidate', 'user_owner', '11111111-aaaa-4bbb-8ccc-dddddddddddd')`).run(FOUND);
  db.prepare(`UPDATE record_observations SET accepted_identification_id = '11111111-aaaa-4bbb-8ccc-dddddddddddd', reviewed_by_actor_kind = 'owner', reviewed_by_actor_id = 'user_owner', reviewed_at = '2026-12-01T00:00:00Z', assertion_status = 'human_asserted', lifecycle_status = 'active', verification_status = 'verified' WHERE observation_id = ?`).run(FOUND);
  db.prepare(`INSERT INTO observation_lifecycle_events (event_id, observation_id, event_kind, actor_kind, source_key, actor_id) VALUES ('22222222-bbbb-4ccc-8ddd-eeeeeeeeeeee', ?, 'created', 'owner', 'sk-1', 'user_owner')`).run(FOUND);
  db.prepare(`INSERT INTO occurrence_projection_versions (projection_id, observation_id, projection_version, basis_of_record, occurrence_status, projection_rule_version, source_digest, consent_event_id, projection_state, accepted_identification_id, human_provenance_actor_kind, human_provenance_actor_id, activated_at, rights_decision_json, privacy_decision_json, quality_decision_json) VALUES ('33333333-cccc-4ddd-8eee-ffffffffffff', ?, 1, 'obs', 'present', 'v1', 'dg', '22222222-bbbb-4ccc-8ddd-eeeeeeeeeeee', 'active', '11111111-aaaa-4bbb-8ccc-dddddddddddd', 'owner', 'user_owner', '2026-12-01T00:00:00Z', '{"decision":"allow","rule_version":"v1"}', '{"decision":"generalized","rule_version":"v1"}', '{"decision":"eligible","rule_version":"v1"}')`).run(FOUND);
  db.prepare(`INSERT INTO occurrence_projection_versions (projection_id, observation_id, projection_version, basis_of_record, occurrence_status, projection_rule_version, source_digest, supersedes_projection_id) VALUES ('55555555-eeee-4fff-8000-111111111111', ?, 2, 'obs', 'present', 'v1', 'dg2', '33333333-cccc-4ddd-8eee-ffffffffffff')`).run(FOUND);
  db.prepare(`INSERT INTO observation_environment_records (record_id, occurrence_id, lat, lng, structured_json) VALUES ('envrec_x', ?, 34.7, 137.7, '{}')`).run("occ:" + REC + ":0");
  db.prepare(`INSERT INTO observation_environment_records (record_id, occurrence_id, lat, lng, structured_json) VALUES ('envrec_ai_y', ?, 34.7, 137.7, '{}')`).run(REC);
  db.prepare(`INSERT INTO environment_assessments (assessment_id, observation_id, record_id, record_runtime, source_kind, assessment_kind, source_key) VALUES ('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', ?, ?, 'cloudflare_d1', 'ai', 'scene', 'sk-1')`).run(FOUND, REC);
  db.prepare(`INSERT INTO environment_assessment_media (link_id, assessment_id, media_source_runtime, media_id, source_key) VALUES ('bbbbbbbb-cccc-dddd-eeee-ffffffffffff', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'obs', 'm-1', 'sk-1')`).run();
  db.prepare(`INSERT INTO record_reading_items (item_id, record_id, kind, slot, source_key, observation_id) VALUES ('cccccccc-dddd-eeee-ffff-000000000000', ?, 'organism', 'organism', 'sk-1', ?)`).run(REC, FOUND);
  db.prepare(`INSERT INTO record_reading_revisions (revision_id, item_id, seq, action, actor_kind, actor_id, request_id) VALUES ('dddddddd-eeee-ffff-0000-111111111111', 'cccccccc-dddd-eeee-ffff-000000000000', 1, 'set', 'owner', 'user_owner', 'rq-1')`).run();
  db.prepare(`INSERT INTO record_reading_revision_voids (revision_id, item_id, reason) VALUES ('dddddddd-eeee-ffff-0000-111111111111', 'cccccccc-dddd-eeee-ffff-000000000000', 'operator')`).run();
  db.prepare(`INSERT INTO biosecurity_guest_sessions (owner_hash, expires_at, created_at) VALUES ('h', '2027-01-01T00:00:00Z', '2026-12-01T00:00:00Z')`).run();
  db.prepare(`INSERT INTO biosecurity_record_contexts (record_id, draft_id, owner_hash, profile_id, profile_version, signal, is_minor, idempotency_key, request_digest, reserved_bytes, selected_count, persistence, created_at, expires_at) VALUES (?, 'd1', 'h', 'p1', 1, 'sig', 0, 'ik-1', 'rd-1', 0, 1, 'saved', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')`).run(REC);
  db.prepare(`INSERT INTO biosecurity_shares (share_id, record_id, municipality_code, purpose, fields_json, guardian_consent, owner_hash, idempotency_key, request_digest, status, created_at) VALUES ('bs-1', ?, 'm1', 'invasive_response', '{}', 0, 'h', 'ik-1', 'rd-1', 'available', '2026-12-01T00:00:00Z')`).run(REC);
  db.prepare(`INSERT INTO biosecurity_share_events (event_id, share_id, event_type, actor_id, version, created_at) VALUES ('bse-1', 'bs-1', 'consented', 'user_owner', 1, '2026-12-01T00:00:00Z')`).run();
  db.prepare(`INSERT INTO fieldscan_audio_segments (segment_id, session_id, visit_id, recorded_at) VALUES ('fs-1', 'sess-1', ?, '2026-11-01T00:00:00Z')`).run(REC);
  db.prepare(`INSERT INTO fieldscan_audio_detections (detection_id, segment_id, detected_taxon) VALUES ('fad-1', 'fs-1', 'bird')`).run();
  db.prepare(`INSERT INTO place_memory_entries (entry_id, visit_id, occurrence_id, user_id, cell_id) VALUES ('pm-1', ?, ?, ?, 'cell')`).run(REC, occ0, OWNER);
  db.prepare(`INSERT INTO place_memory_likes (entry_id, user_id) VALUES ('pm-1', ?)`).run(OWNER);
  db.prepare(`INSERT INTO asset_display_rotation (asset_id, updated_at) VALUES ('a1', '2026-12-01T00:00:00Z')`).run();
  db.prepare(`INSERT INTO record_reading_revisions (revision_id, item_id, seq, action, actor_kind, actor_id, request_id, base_revision_id) VALUES ('eeeeeeee-ffff-0000-1111-222222222222', 'cccccccc-dddd-eeee-ffff-000000000000', 2, 'set', 'owner', 'user_owner', 'rq-2', 'dddddddd-eeee-ffff-0000-111111111111')`).run();
  db.prepare(`INSERT INTO guide_record_corrections (guide_record_id, correction_kind) VALUES ('gr-1', 'note')`).run();
  db.prepare(`INSERT INTO guide_record_latency_states (guide_record_id) VALUES ('gr-1')`).run();
  db.prepare(`INSERT INTO guide_record_promotion_requests (guide_record_id, actor_user_id) VALUES ('gr-1', ?)`).run(OWNER);
  db.prepare(`INSERT INTO mobile_field_scene_receipts (install_id, client_scene_id, session_id, guide_record_id) VALUES ('in-1', 'cs-1', 'gs-1', 'gr-1')`).run();
  db.prepare(`INSERT INTO guide_session_public_summary (summary_id, user_id, session_id, representative_guide_record_id) VALUES ('gsum-1', ?, 'gs-1', 'gr-1')`).run(OWNER);
  db.prepare(`INSERT INTO guide_unlocks (user_id, guide_spot_id, source_visit_id, source_occurrence_id) VALUES (?, 'spot-1', ?, ?)`).run(OWNER, REC, "occ:" + REC + ":0");
  db.prepare(`INSERT INTO stewardship_actions (action_id, place_id, occurred_at, action_kind, actor_user_id, linked_visit_id) VALUES ('sa-1', ?, '2026-12-01T00:00:00Z', 'check', ?, ?)`).run(PLACE, OWNER, REC);
  db.prepare(`INSERT INTO place_content_items (place_content_id, place_id, content_kind, title, user_memory_entry_id) VALUES ('pci-1', ?, 'note', 't', 'pm-1')`).run(PLACE);
  db.prepare(`INSERT INTO legacy_r2_import_ledger (asset_id, asset_role, import_run_id, source_archive, source_member, r2_bucket, r2_object_key, expected_sha256, expected_bytes, uploaded_sha256, uploaded_bytes, import_status, checked_at, evidence_source) VALUES ('a1', 'original', 'run-1', 'a.zip', 'm', 'bkt', 'photos/1.jpg', 'x', 1, 'x', 1, 'uploaded_verified', '2026-12-01T00:00:00Z', 'test')`).run();
  db.prepare(`INSERT INTO place_memory_hidden_entries (entry_id, user_id) VALUES ('pm-1', ?)`).run(OWNER);
  db.prepare(`INSERT INTO place_memory_reports (report_id, entry_id, user_id, reason_code) VALUES ('pmr-1', 'pm-1', ?, 'spam')`).run(OWNER);
  db.prepare(`INSERT INTO gbif_consent_events (consent_id, record_id, scope, decision, license_uri, notice_version, actor_id, request_id, asset_id, attribution_alias) VALUES ('66666666-ffff-4000-8111-222222222222', ?, 'data', 'on', 'https://creativecommons.org/publicdomain/zero/1.0/', 'v1', 'user_owner', 'rq-c1', '', 'tester')`).run(REC);
  db.prepare(`INSERT INTO gbif_consent_events (consent_id, record_id, scope, decision, license_uri, notice_version, actor_id, request_id, supersedes_id, asset_id, attribution_alias) VALUES ('77777777-0000-4111-8222-333333333333', ?, 'data', 'on', 'https://creativecommons.org/publicdomain/zero/1.0/', 'v1', 'user_owner', 'rq-c2', '66666666-ffff-4000-8111-222222222222', '', 'tester')`).run(REC);
}

function count(db: DatabaseSync, sql: string, ...args: unknown[]): number {
  const row = db.prepare(sql).get(...(args as never[])) as { n: number };
  return Number(row.n);
}

test("owner deletes own record end to end", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  assert.equal(preview.photoCount, 1);
  assert.equal(preview.publiclyVisible, true);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM readmodel_public_observations WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_place_memberships WHERE record_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_title_index WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_estimate_cell_records WHERE record_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_place_sensitive_pairs WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_estimate_ground_state WHERE place_id = ?`, PLACE), 0);
  assert.equal(bucket.store.has("photos/1.jpg"), false);
  assert.equal(bucket.store.has("photos/1_t.jpg"), false);
  const gbif = db.prepare(`SELECT retired_at FROM gbif_occurrence_ids WHERE observation_id = ?`).get(REC) as { retired_at: string | null };
  assert.ok(gbif.retired_at);
  const tomb = db.prepare(`SELECT source_key, actor_kind, reason_category FROM record_tombstones WHERE record_id = ?`).get(REC) as { source_key: string | null; actor_kind: string; reason_category: string };
  assert.equal(tomb.source_key, null);
  assert.equal(tomb.actor_kind, "owner");
  assert.equal(tomb.reason_category, "user_request");
  const epoch = db.prepare(`SELECT value FROM backfill_state WHERE key = 'place_v4_public_epoch'`).get() as { value: string };
  assert.equal(epoch.value, "1");
  for (const table of [
    "observation_reactions", "observation_ai_review_targets", "observation_record_ai_reviews",
    "observation_specialist_reviews", "reference_identification_selections", "guide_records",
    "guide_interactions", "guide_record_corrections", "guide_record_latency_states",
    "guide_record_promotion_requests", "mobile_field_scene_receipts", "guide_session_public_summary",
    "guide_unlocks", "stewardship_actions", "place_content_items", "legacy_r2_import_ledger",
    "observation_identification_claims", "observation_lifecycle_events", "occurrence_projection_versions", "gbif_consent_events",
    "observation_environment_records", "record_observations",
    "environment_assessments", "environment_assessment_media",
    "record_reading_items", "record_reading_revisions", "record_reading_revision_voids",
    "biosecurity_record_contexts", "biosecurity_shares", "biosecurity_share_events",
    "fieldscan_audio_segments", "fieldscan_audio_detections", "place_memory_entries",
    "place_memory_likes", "place_memory_hidden_entries", "place_memory_reports",
    "asset_display_rotation", "asset_ledger",
  ]) {
    assert.equal(count(db, `SELECT COUNT(*) AS n FROM ${table}`), 0, table);
  }
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_delete_previews WHERE record_id = ?`, REC), 0);
  assert.equal(await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null), null);
});

test("other user cannot preview or delete", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  assert.equal(await previewRecordDeletion(env, REC, { userId: OTHER, isAdmin: false }), null);
  const ownerPreview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(ownerPreview);
  assert.equal(await executeRecordDeletion(env, REC, { userId: OTHER, isAdmin: false }, ownerPreview.nonce, null), null);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 1);
});

test("admin needs a reason category and tombstone stays minimal", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const preview = await previewRecordDeletion(env, REC, { userId: ADMIN, isAdmin: true });
  assert.ok(preview);
  assert.equal(await executeRecordDeletion(env, REC, { userId: ADMIN, isAdmin: true }, preview.nonce, null), null);
  const preview2 = await previewRecordDeletion(env, REC, { userId: ADMIN, isAdmin: true });
  assert.ok(preview2);
  const result = await executeRecordDeletion(env, REC, { userId: ADMIN, isAdmin: true }, preview2.nonce, "rights");
  assert.ok(result);
  const tomb = db.prepare(`SELECT actor_kind, reason_category FROM record_tombstones WHERE record_id = ?`).get(REC) as { actor_kind: string; reason_category: string };
  assert.equal(tomb.actor_kind, "admin");
  assert.equal(tomb.reason_category, "rights");
});

test("imported record is admin only and tombstone carries the source key", async () => {
  const { db, env } = makeEnv();
  db.prepare(`INSERT INTO production_import_visits (visit_id, legacy_observation_id, user_id, public_visibility) VALUES (?, ?, ?, 'public')`).run(VISIT, LEGACY, OWNER);
  db.prepare(`INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', 'public_summary')`).run(VISIT);
  assert.equal(await previewRecordDeletion(env, VISIT, { userId: OWNER, isAdmin: false }), null);
  const preview = await previewRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true }, preview.nonce, "personal_info");
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM production_import_visits WHERE visit_id = ?`, VISIT), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_data_rights WHERE visit_id = ?`, VISIT), 0);
  assert.equal(await isRecordTombstoned(env.OBS_DB, LEGACY), true);
  assert.equal(await isRecordTombstoned(env.OBS_DB, "legacy-other"), false);
});

test("wrong or expired nonce blocks deletion", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  assert.equal(await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, "wrong-nonce", null), null);
  db.prepare(`UPDATE record_delete_previews SET expires_at = '2000-01-01T00:00:00Z' WHERE record_id = ?`).run(REC);
  assert.equal(await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null), null);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 1);
});

test("asset cleanup failure surfaces after the database commit, tombstone in place", async () => {
  const { db, env, bucket } = makeEnv(true);
  seedNative(db, bucket);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  await assert.rejects(
    () => executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null),
    /record_delete_asset_cleanup_failed/,
  );
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_tombstones WHERE record_id = ?`, REC), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_delete_pending_assets WHERE record_id = ?`, REC), 2);
  bucket.failVerify = false;
  const cleared = await sweepPendingAssetCleanups(env, 50);
  assert.equal(cleared, 2);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_delete_pending_assets WHERE record_id = ?`, REC), 0);
});

test("photo findings and pii flags for the record are deleted, other records kept", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  db.prepare(`INSERT INTO photo_finding_runs (run_id, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, started_at) VALUES ('run-t', 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')`).run();
  const sha = "e".repeat(64);
  db.prepare(`INSERT INTO photo_findings (run_id, sha256, asset_id, record_id, question_id, status, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, created_at) VALUES ('run-t', ?, 'a1', ?, 'Q02', 'positive', ?, 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')`).run(sha, sha, REC);
  db.prepare(`INSERT INTO photo_findings (run_id, sha256, asset_id, record_id, question_id, status, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, created_at) VALUES ('run-t', ?, 'a9', 'record-other', 'Q02', 'positive', ?, 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')`).run("f".repeat(64), "f".repeat(64));
  db.prepare(`INSERT INTO photo_pii_flags (flag_id, sha256, asset_id, record_id, run_id, p, queue, status, created_at) VALUES ('pii-t', ?, 'a1', ?, 'run-t', 0.9, 'priority', 'pending', '2026-12-18T00:00:00Z')`).run(sha, REC);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM photo_findings WHERE record_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM photo_pii_flags WHERE record_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM photo_findings WHERE record_id = 'record-other'`), 1);
});

test("r2 delete rejection still surfaces the cleanup sentinel, pending rows kept", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  bucket.failDelete = true;
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  await assert.rejects(
    () => executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null),
    /record_delete_asset_cleanup_failed/,
  );
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_tombstones WHERE record_id = ?`, REC), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_delete_pending_assets WHERE record_id = ?`, REC), 2);
  bucket.failDelete = false;
  const cleared = await sweepPendingAssetCleanups(env, 50);
  assert.equal(cleared, 2);
});

test("batch failure leaves database and bucket untouched", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  db.exec(`CREATE TRIGGER fail_tombstone BEFORE INSERT ON record_tombstones BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  await assert.rejects(() => executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_reading_revisions WHERE item_id = 'cccccccc-dddd-eeee-ffff-000000000000'`), 2);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_tombstones WHERE record_id = ?`, REC), 0);
  assert.equal(bucket.store.has("photos/1.jpg"), true);
  assert.equal(bucket.store.has("photos/1_t.jpg"), true);
});

test("colon-bearing record ids do not collide on occurrence prefix", async () => {
  const { db, env, bucket } = makeEnv();
  const short = "abc";
  const long = "abc:def";
  let seq = 0;
  for (const id of [short, long]) {
    seq += 1;
    db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, ?, ?, '2026-11-01T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(id, "draft-c" + seq, OWNER);
    db.prepare(`INSERT INTO observation_reactions (reaction_id, occurrence_id, user_id, reaction_type) VALUES (?, ?, ?, 'like')`).run("or-c" + seq, "occ:" + id + ":0", OWNER);
  }
  const preview = await previewRecordDeletion(env, short, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  assert.ok(await executeRecordDeletion(env, short, { userId: OWNER, isAdmin: false }, preview.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, long), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_reactions WHERE occurrence_id = ?`, "occ:" + long + ":0"), 1);
});

test("occurrence matching never touches other records (wildcard and case safety)", async () => {
  const { db, env, bucket } = makeEnv();
  const victim = "obs_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const victimUpper = "OBS_AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
  const attacker = "_".repeat(40);
  let draftSeq = 0;
  for (const id of [victim, victimUpper, attacker]) {
    draftSeq += 1;
    db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, ?, ?, '2026-11-01T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(id, "draft-x" + draftSeq, OWNER);
    db.prepare(`INSERT INTO observation_reactions (reaction_id, occurrence_id, user_id, reaction_type) VALUES (?, ?, ?, 'like')`).run("or-" + id.length + "-" + (id === victimUpper ? "u" : id === victim ? "v" : "a"), "occ:" + id + ":0", OWNER);
  }
  const previewAttacker = await previewRecordDeletion(env, attacker, { userId: OWNER, isAdmin: false });
  assert.ok(previewAttacker);
  assert.ok(await executeRecordDeletion(env, attacker, { userId: OWNER, isAdmin: false }, previewAttacker.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, victim), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_reactions WHERE occurrence_id = ?`, "occ:" + victim + ":0"), 1);
  const previewVictim = await previewRecordDeletion(env, victim, { userId: OWNER, isAdmin: false });
  assert.ok(previewVictim);
  assert.ok(await executeRecordDeletion(env, victim, { userId: OWNER, isAdmin: false }, previewVictim.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, victimUpper), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_reactions WHERE occurrence_id = ?`, "occ:" + victimUpper + ":0"), 1);
});

const EXPLICIT_HANDLED = [
  "environment_assessment_media", "record_reading_revisions", "record_reading_revision_voids",
  "biosecurity_share_events", "fieldscan_audio_detections", "place_memory_likes",
  "place_memory_hidden_entries", "place_memory_reports", "place_content_items",
  "asset_display_rotation", "legacy_r2_import_ledger", "guide_session_public_summary",
  "guide_unlocks", "stewardship_actions", "occurrence_projection_versions",
  "observation_identification_claims", "observation_environment_records",
  "gbif_occurrence_ids", "record_tombstones", "record_delete_previews", "record_delete_pending_assets",
  "place_estimate_ground_state", "observations", "production_import_visits",
];

const GUARD_EXCLUDED: Record<string, string> = {
  reference_capture_items: "item_id is the reference-capture batch's own item id, not record_reading_items",
  area_sketch_assessments: "assessment_id is its own field-sketch id, not environment_assessments",
  field_notebook_entries: "independent notebook source artifact; the observation bridge (field_notebook_observation_links) is cascaded",
  field_notebook_pages: "notebook page assets keyed by notebook entry, not by observation",
  field_notebook_audit: "notebook audit trail keyed by notebook entry, not by observation",
  gbif_edition_members: "immutable edition membership referencing the retained parent row (gbif_occurrence_ids is retired, never deleted, by design)",
  regional_hypotheses: "aggregate cache with record ids embedded in JSON; rebuilt from remaining records, holds no per-record content",
  guide_environment_mesh_cells: "aggregate mesh cache with record ids embedded in JSON; rebuilt from remaining records, holds no per-record content",
  monitoring_points: "place master data whose reference_observation_ids_json is a pointer list, not record content",
  field_public_profile_readmodel: "readmodel rebuilt from source records; source_records_json is provenance, not record content",
  observation_event_discoveries: "entry_id is the event journal's own id, keyed by journal/session, not by observation",
};

test("schema completeness guard: every record-referencing table is handled or excluded with a reason", () => {
  const { db } = makeEnv();
  const handled = new Set<string>([
    ...CASCADE_BY_OBSERVATION_ID, ...CASCADE_BY_FOUNDATION_ID, ...CASCADE_BY_RECORD_ID, ...CASCADE_BY_VISIT_ID,
    ...CASCADE_BY_DUAL_KEYS.map((d) => d.table), ...CASCADE_BY_OCCURRENCE_ID,
    ...GUIDE_CHILD_TABLES, ...EXPLICIT_HANDLED,
  ]);
  const refCols = new Set([
    "observation_id", "record_id", "visit_id", "occurrence_id", "guide_record_id",
    "asset_id", "entry_id", "item_id", "share_id", "segment_id", "assessment_id",
    "linked_visit_id", "source_visit_id", "source_occurrence_id", "user_memory_entry_id",
    "representative_guide_record_id",
    "supporting_observation_ids_json", "supporting_guide_record_ids_json",
    "sample_record_ids_json", "reference_observation_ids_json", "source_records_json",
  ]);
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as Array<{ name: string }>;
  const missing: string[] = [];
  for (const { name } of tables) {
    if (handled.has(name) || name in GUARD_EXCLUDED) continue;
    const cols = db.prepare(`SELECT name FROM pragma_table_info(?)`).all(name) as Array<{ name: string }>;
    if (cols.some((c) => refCols.has(c.name))) missing.push(name);
  }
  assert.deepEqual(missing, []);
});

test("foundation id colliding with another record's legacy id does not over-delete", async () => {
  const { db, env, bucket } = makeEnv();
  const A = "aaaaaaaa-0000-4000-8000-000000000001";
  const FA = "bbbbbbbb-0000-4000-8000-000000000002";
  const FB = "cccccccc-0000-4000-8000-000000000003";
  const seed = (legacy: string, foundation: string, draft: string) => {
    db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, ?, ?, '2026-11-01T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(legacy, draft, OWNER);
    db.prepare(`INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type) VALUES (?, 'cloudflare_d1', ?, ?, 'sk-x', 'owner', 'organism')`).run(foundation, legacy, OWNER);
    db.prepare(`INSERT INTO observation_identification_claims (identification_id, observation_id, actor_kind, proposed_name, source_key, claim_status, actor_id) VALUES (?, ?, 'owner', 'sp', 'sk-x', 'candidate', 'user_owner')`).run(crypto.randomUUID(), foundation);
  };
  seed(A, FA, "dA");
  seed(FA, FB, "dB");
  const preview = await previewRecordDeletion(env, FA, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, FA, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, FA), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_observations WHERE record_id = ?`, FA), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, A), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_observations WHERE record_id = ?`, A), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_identification_claims WHERE observation_id = ?`, FA), 1);
  void bucket;
});

test("supersedes cycle still deletes", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const X = "12121212-3434-4565-8787-909090909090";
  const Y = "34343434-5656-4787-9090-121212121212";
  db.prepare(`INSERT INTO observation_identification_claims (identification_id, observation_id, actor_kind, proposed_name, source_key, claim_status, actor_id) VALUES (?, ?, 'owner', 'cx', 'sk-cx', 'candidate', 'user_owner')`).run(X, FOUND);
  db.prepare(`INSERT INTO observation_identification_claims (identification_id, observation_id, actor_kind, proposed_name, source_key, claim_status, actor_id, supersedes_identification_id) VALUES (?, ?, 'owner', 'cy', 'sk-cy', 'candidate', 'user_owner', ?)`).run(Y, FOUND, X);
  db.prepare(`UPDATE observation_identification_claims SET supersedes_identification_id = ? WHERE identification_id = ?`).run(Y, X);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_identification_claims WHERE observation_id = ?`, FOUND), 0);
});

test("deleting an imported record clears its legacy-keyed sensitive pair and recomputes the flag", async () => {
  const { db, env } = makeEnv();
  db.prepare(`INSERT INTO production_import_visits (visit_id, legacy_observation_id, user_id, public_visibility) VALUES (?, ?, ?, 'public')`).run(VISIT, LEGACY, OWNER);
  db.prepare(`INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', 'public_summary')`).run(VISIT);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'withhold', 'v1', '2026-12-02T00:00:00Z')`).run(LEGACY, PLACE);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-02T00:00:00Z', 'v1', '2026-12-02T00:00:00Z')`).run(PLACE);
  const preview = await previewRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true }, preview.nonce, "personal_info");
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_place_sensitive_pairs WHERE observation_id = ?`, LEGACY), 0);
  const flag = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count FROM place_sensitive_flags WHERE place_id = ?`).get(PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number };
  assert.equal(flag.has_sensitive_taxon, 0);
  assert.equal(flag.sensitive_observation_count, 0);
});

test("deleting an imported record does not touch pairs of a live record whose id collides with its legacy id", async () => {
  const { db, env, bucket } = makeEnv();
  const VICTIM = "33333333-4444-5555-6666-777777777777";
  const VICTIM_PLACE = "plc_victim";
  db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, 'dv', ?, '2026-11-03T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(VICTIM, OWNER);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'withhold', 'v1', '2026-12-02T00:00:00Z')`).run(VICTIM, VICTIM_PLACE);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-02T00:00:00Z', 'v1', '2026-12-02T00:00:00Z')`).run(VICTIM_PLACE);
  db.prepare(`INSERT INTO production_import_visits (visit_id, legacy_observation_id, user_id, public_visibility) VALUES (?, ?, ?, 'public')`).run(VISIT, VICTIM, OWNER);
  db.prepare(`INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', 'public_summary')`).run(VISIT);
  const preview = await previewRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, VISIT, { userId: ADMIN, isAdmin: true }, preview.nonce, "personal_info");
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_place_sensitive_pairs WHERE observation_id = ?`, VICTIM), 1);
  const flag = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count, updated_at FROM place_sensitive_flags WHERE place_id = ?`).get(VICTIM_PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number; updated_at: string };
  assert.equal(flag.has_sensitive_taxon, 1);
  assert.equal(flag.sensitive_observation_count, 1);
  assert.equal(flag.updated_at, "2026-12-02T00:00:00Z");
  assert.ok(bucket);
});

test("deleting a record clears pairs keyed only by its foundation id", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'coarse', 'v1', '2026-12-04T00:00:00Z')`).run(FOUND, PLACE);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observation_place_sensitive_pairs WHERE observation_id = ?`, FOUND), 0);
  const flag = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count FROM place_sensitive_flags WHERE place_id = ?`).get(PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number } | undefined;
  assert.ok(flag === undefined || (flag.has_sensitive_taxon === 0 && flag.sensitive_observation_count === 0));
});

test("deleting a record recomputes the sensitive flag of its places only", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const OTHER_PLACE = "plc_other";
  const OTHER_REC = "22222222-3333-4444-5555-666666666666";
  db.prepare(`INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, emergency_hidden) VALUES (?, 'd2', ?, '2026-11-02T00:00:00Z', 'cell', 'public', 'accepted', 0)`).run(OTHER_REC, OWNER);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'withhold', 'v1', '2026-12-02T00:00:00Z')`).run(OTHER_REC, OTHER_PLACE);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-01T00:00:00Z', 'v1', '2026-12-01T00:00:00Z')`).run(PLACE);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-02T00:00:00Z', 'v1', '2026-12-02T00:00:00Z')`).run(OTHER_PLACE);
  const SHARED_PLACE = "plc_shared";
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'withhold', 'v1', '2026-12-03T00:00:00Z')`).run(REC, SHARED_PLACE);
  db.prepare(`INSERT INTO observation_place_sensitive_pairs (observation_id, place_id, tier, list_version, confirmed_at) VALUES (?, ?, 'coarse', 'v1', '2026-12-02T00:00:00Z')`).run(OTHER_REC, SHARED_PLACE);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 2, '2026-12-03T00:00:00Z', 'v1', '2026-12-03T00:00:00Z')`).run(SHARED_PLACE);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  const flag = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version FROM place_sensitive_flags WHERE place_id = ?`).get(PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number; latest_confirmed_at: string | null; list_version: string | null };
  assert.equal(flag.has_sensitive_taxon, 0);
  assert.equal(flag.sensitive_observation_count, 0);
  assert.equal(flag.latest_confirmed_at, null);
  assert.equal(flag.list_version, null);
  const other = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, updated_at FROM place_sensitive_flags WHERE place_id = ?`).get(OTHER_PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number; latest_confirmed_at: string | null; updated_at: string };
  assert.equal(other.has_sensitive_taxon, 1);
  assert.equal(other.sensitive_observation_count, 1);
  assert.equal(other.latest_confirmed_at, "2026-12-02T00:00:00Z");
  assert.equal(other.updated_at, "2026-12-02T00:00:00Z");
  const shared = db.prepare(`SELECT has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version FROM place_sensitive_flags WHERE place_id = ?`).get(SHARED_PLACE) as { has_sensitive_taxon: number; sensitive_observation_count: number; latest_confirmed_at: string | null; list_version: string | null };
  assert.equal(shared.has_sensitive_taxon, 1);
  assert.equal(shared.sensitive_observation_count, 1);
  assert.equal(shared.latest_confirmed_at, "2026-12-02T00:00:00Z");
  assert.equal(shared.list_version, "v1");
});

test("deletion clears its own sensitive-flag recompute pending entry", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-01T00:00:00Z', 'v1', '2026-12-01T00:00:00Z')`).run(PLACE);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  const result = await executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null);
  assert.ok(result);
  const flag = db.prepare(`SELECT sensitive_observation_count FROM place_sensitive_flags WHERE place_id = ?`).get(PLACE) as { sensitive_observation_count: number };
  assert.equal(flag.sensitive_observation_count, 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_sensitive_flag_recompute_pending`), 0);
});

test("failed recompute leaves a pending entry that a later drain completes", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  db.prepare(`INSERT INTO place_sensitive_flags (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at) VALUES (?, 1, 1, '2026-12-01T00:00:00Z', 'v1', '2026-12-01T00:00:00Z')`).run(PLACE);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  db.exec("ALTER TABLE place_sensitive_flags RENAME TO place_sensitive_flags_down");
  await assert.rejects(() => executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_tombstones WHERE record_id = ?`, REC), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_sensitive_flag_recompute_pending WHERE place_id = ?`, PLACE), 1);
  db.exec("ALTER TABLE place_sensitive_flags_down RENAME TO place_sensitive_flags");
  const drained = await drainPlaceSensitiveFlagRecomputePending(env.OBS_DB as unknown as PlaceSensitiveFlagsDb, 50);
  assert.equal(drained, 1);
  const flag = db.prepare(`SELECT sensitive_observation_count FROM place_sensitive_flags WHERE place_id = ?`).get(PLACE) as { sensitive_observation_count: number };
  assert.equal(flag.sensitive_observation_count, 0);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_sensitive_flag_recompute_pending`), 0);
});

test("a newer pending generation survives an older generation's clear and is drained later", async () => {
  const { db, env, bucket } = makeEnv();
  seedNative(db, bucket);
  const flagsDb = env.OBS_DB as unknown as PlaceSensitiveFlagsDb;
  await markPlaceSensitiveFlagRecomputePending(flagsDb, PLACE, "gen-old", "2026-12-19T00:00:00.000Z");
  await markPlaceSensitiveFlagRecomputePending(flagsDb, PLACE, "gen-new", "2026-12-19T00:01:00.000Z");
  await clearPlaceSensitiveFlagRecomputePending(flagsDb, PLACE, "gen-old");
  const surviving = db.prepare(`SELECT generation FROM place_sensitive_flag_recompute_pending WHERE place_id = ?`).get(PLACE) as { generation: string } | undefined;
  assert.equal(surviving?.generation, "gen-new");
  const drained = await drainPlaceSensitiveFlagRecomputePending(flagsDb, 50);
  assert.equal(drained, 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM place_sensitive_flag_recompute_pending`), 0);
});
