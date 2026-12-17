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
