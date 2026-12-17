import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  executeRecordDeletion,
  isRecordTombstoned,
  previewRecordDeletion,
} from "./recordDeletion";

const OWNER = "user_owner";
const OTHER = "user_other";
const ADMIN = "user_admin";
const REC = "11111111-2222-3333-4444-555555555555";
const VISIT = "visit-imported-1";
const LEGACY = "legacy-obs-1";
const PLACE = "plc_test";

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
          const info = db.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
      return stmt;
    },
  } as unknown as Env["OBS_DB"];
}

function makeBucket(failVerify = false) {
  const store = new Map<string, { size: number }>();
  return {
    store,
    async delete(key: string) {
      if (!failVerify) store.delete(key);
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
  db.prepare(`INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type) VALUES (?, 'cloudflare_d1', ?, ?, 'sk-1', 'owner', 'organism')`).run(REC, REC, OWNER);
  db.prepare(`INSERT INTO environment_assessments (assessment_id, observation_id, record_id, record_runtime, source_kind, assessment_kind, source_key) VALUES ('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', ?, ?, 'cloudflare_d1', 'ai', 'scene', 'sk-1')`).run(REC, REC);
  db.prepare(`INSERT INTO environment_assessment_media (link_id, assessment_id, media_source_runtime, media_id, source_key) VALUES ('bbbbbbbb-cccc-dddd-eeee-ffffffffffff', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'obs', 'm-1', 'sk-1')`).run();
  db.prepare(`INSERT INTO record_reading_items (item_id, record_id, kind, slot, source_key, observation_id) VALUES ('cccccccc-dddd-eeee-ffff-000000000000', ?, 'organism', 'organism', 'sk-1', ?)`).run(REC, REC);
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
    "guide_interactions", "environment_assessments", "environment_assessment_media",
    "record_reading_items", "record_reading_revisions", "record_reading_revision_voids",
    "biosecurity_record_contexts", "biosecurity_shares", "biosecurity_share_events",
    "fieldscan_audio_segments", "fieldscan_audio_detections", "place_memory_entries",
    "place_memory_likes", "asset_display_rotation", "asset_ledger",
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

test("asset verification failure aborts before database changes", async () => {
  const { db, env, bucket } = makeEnv(true);
  seedNative(db, bucket);
  const preview = await previewRecordDeletion(env, REC, { userId: OWNER, isAdmin: false });
  assert.ok(preview);
  await assert.rejects(() => executeRecordDeletion(env, REC, { userId: OWNER, isAdmin: false }, preview.nonce, null));
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM observations WHERE observation_id = ?`, REC), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM record_tombstones WHERE record_id = ?`, REC), 0);
});
