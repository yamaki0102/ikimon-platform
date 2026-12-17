import type { Env } from "./core/env";
import { incrementPlaceV4PublicEpoch } from "./placeV4Snapshot";

type Db = Env["OBS_DB"];

export type RecordDeleteActor = {
  userId: string;
  isAdmin: boolean;
};

export type RecordDeleteReasonCategory = "user_request" | "personal_info" | "rights" | "safety";

export type ResolvedRecord = {
  recordId: string;
  kind: "native" | "imported";
  ownerUserId: string | null;
  sourceKey: string | null;
};

export type RecordDeletionImpact = {
  recordId: string;
  kind: "native" | "imported";
  photoCount: number;
  placeCount: number;
  publiclyVisible: boolean;
  nonce: string;
  expiresAt: string;
};

const ADMIN_REASONS: ReadonlyArray<RecordDeleteReasonCategory> = ["personal_info", "rights", "safety"];
const PREVIEW_TTL_MS = 10 * 60_000;

const CASCADE_BY_OBSERVATION_ID: readonly string[] = [
  "area_label_backfill_state",
  "asset_ledger",
  "candidate_action_requests",
  "field_notebook_observation_links",
  "guest_event_observation_shares",
  "identification_queue_entries",
  "management_candidate_confirmations",
  "observation_admin_assignment",
  "observation_ai_suggestions",
  "observation_detail_edit_events",
  "observation_identification_claims",
  "observation_lifecycle_events",
  "observation_photo_declarations",
  "observation_place_facts",
  "observation_place_sensitive_pairs",
  "observation_reassessment_requests",
  "occurrence_projection_versions",
  "owner_area_label_cache",
  "public_safety_gate_marks",
  "readmodel_public_observations",
  "record_observation_media",
  "record_observation_source_map",
  "record_title_index",
  "shop_photo_perks",
  "video_upload_requests",
];

const CASCADE_BY_RECORD_ID: readonly string[] = [
  "biosecurity_photo_hint_attempts",
  "biosecurity_record_contexts",
  "biosecurity_shares",
  "ext_item_sources",
  "ext_source_records",
  "gbif_consent_events",
  "observation_environment_records",
  "place_area_record_memberships",
  "place_estimate_cell_records",
  "record_ai_notes",
  "record_media_order",
  "record_observation_policies",
  "record_place_memberships",
  "record_theme_assertions",
];

const CASCADE_BY_VISIT_ID: readonly string[] = [
  "civic_observation_contexts",
  "fieldscan_audio_segments",
  "observation_data_rights",
  "observation_write_idempotency",
  "passive_audio_ingest_events",
  "place_memory_entries",
  "production_import_evidence_assets",
  "production_import_occurrences",
  "production_import_public_readmodel",
  "public_map_snapshot_records_v1",
  "record_reading_cards",
  "track_points",
  "track_sessions",
  "water_record_extensions",
];

const CASCADE_BY_DUAL_KEYS: ReadonlyArray<{ table: string; keys: readonly [string, string] }> = [
  { table: "environment_assessments", keys: ["observation_id", "record_id"] },
  { table: "legacy_asset_import_ledger", keys: ["observation_id", "visit_id"] },
  { table: "legacy_stream_inventory", keys: ["observation_id", "visit_id"] },
  { table: "record_observation_consistency_ledger", keys: ["observation_id", "record_id"] },
  { table: "record_observations", keys: ["observation_id", "record_id"] },
  { table: "record_reading_items", keys: ["observation_id", "record_id"] },
];

const CASCADE_BY_OCCURRENCE_ID: readonly string[] = [
  "guide_records",
  "observation_identification_disputes",
  "observation_identification_workbench_holds",
  "observation_identifications",
];

const GUIDE_CHILD_TABLES: readonly string[] = [
  "guide_interactions",
  "guide_record_corrections",
  "guide_record_latency_states",
  "guide_record_promotion_requests",
  "mobile_field_scene_receipts",
];

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function resolveRecord(db: Db, recordId: string): Promise<ResolvedRecord | null> {
  const native = await db.prepare(
    `SELECT observation_id, owner_user_id FROM observations WHERE observation_id = ?`,
  ).bind(recordId).first<{ observation_id: string; owner_user_id: string | null }>();
  if (native) {
    return { recordId, kind: "native", ownerUserId: native.owner_user_id ?? null, sourceKey: null };
  }
  const imported = await db.prepare(
    `SELECT visit_id, legacy_observation_id, user_id FROM production_import_visits WHERE visit_id = ?`,
  ).bind(recordId).first<{ visit_id: string; legacy_observation_id: string | null; user_id: string | null }>();
  if (imported) {
    return { recordId, kind: "imported", ownerUserId: imported.user_id ?? null, sourceKey: imported.legacy_observation_id ?? null };
  }
  return null;
}

function canDelete(resolved: ResolvedRecord, actor: RecordDeleteActor): boolean {
  if (resolved.kind === "imported") return actor.isAdmin;
  return actor.isAdmin || (resolved.ownerUserId !== null && resolved.ownerUserId === actor.userId);
}

export async function previewRecordDeletion(
  env: Env,
  recordId: string,
  actor: RecordDeleteActor,
): Promise<RecordDeletionImpact | null> {
  const db = env.OBS_DB;
  const resolved = await resolveRecord(db, recordId);
  if (!resolved || !canDelete(resolved, actor)) return null;
  const [photos, places, readmodelRow, visitRow] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM asset_ledger WHERE observation_id = ?`).bind(recordId).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM record_place_memberships WHERE record_id = ?`).bind(recordId).first<{ n: number }>(),
    db.prepare(`SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?`).bind(recordId).first<{ observation_id: string }>(),
    resolved.kind === "imported"
      ? db.prepare(`SELECT public_visibility FROM production_import_visits WHERE visit_id = ?`).bind(recordId).first<{ public_visibility: string | null }>()
      : Promise.resolve(null),
  ]);
  const nonce = crypto.randomUUID() + crypto.randomUUID();
  const expiresAt = new Date(Date.now() + PREVIEW_TTL_MS).toISOString();
  await db.prepare(
    `INSERT INTO record_delete_previews (record_id, actor_user_id, nonce_hash, expires_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(record_id, actor_user_id) DO UPDATE SET nonce_hash = excluded.nonce_hash, expires_at = excluded.expires_at`,
  ).bind(recordId, actor.userId, await sha256Hex(nonce), expiresAt).run();
  return {
    recordId,
    kind: resolved.kind,
    photoCount: Number(photos?.n ?? 0),
    placeCount: Number(places?.n ?? 0),
    publiclyVisible: Boolean(readmodelRow) || visitRow?.public_visibility === "public",
    nonce,
    expiresAt,
  };
}

export async function executeRecordDeletion(
  env: Env,
  recordId: string,
  actor: RecordDeleteActor,
  nonce: string,
  reasonCategory: RecordDeleteReasonCategory | null,
): Promise<{ recordId: string; photoCount: number; placeCount: number } | null> {
  const db = env.OBS_DB;
  const resolved = await resolveRecord(db, recordId);
  if (!resolved || !canDelete(resolved, actor)) return null;
  const isOwner = resolved.ownerUserId !== null && resolved.ownerUserId === actor.userId;
  let reason: RecordDeleteReasonCategory;
  if (isOwner && resolved.kind === "native") {
    reason = "user_request";
  } else {
    if (!actor.isAdmin || reasonCategory === null || !ADMIN_REASONS.includes(reasonCategory)) return null;
    reason = reasonCategory;
  }
  const preview = await db.prepare(
    `SELECT nonce_hash, expires_at FROM record_delete_previews WHERE record_id = ? AND actor_user_id = ?`,
  ).bind(recordId, actor.userId).first<{ nonce_hash: string; expires_at: string }>();
  if (!preview) return null;
  if (Date.parse(preview.expires_at) <= Date.now()) return null;
  if (preview.nonce_hash !== (await sha256Hex(nonce))) return null;

  const placeRows = await db.prepare(
    `SELECT DISTINCT place_id FROM record_place_memberships WHERE record_id = ?`,
  ).bind(recordId).all<{ place_id: string }>();
  const placeIds = (placeRows.results ?? []).map((r) => String(r.place_id));
  const guideRows = await db.prepare(
    `SELECT guide_record_id FROM guide_records WHERE occurrence_id = ?`,
  ).bind(recordId).all<{ guide_record_id: string }>();
  const guideRecordIds = (guideRows.results ?? []).map((r) => String(r.guide_record_id));
  const assetRows = await db.prepare(
    `SELECT object_key, public_derivative_key FROM asset_ledger WHERE observation_id = ?`,
  ).bind(recordId).all<{ object_key: string | null; public_derivative_key: string | null }>();
  const objectKeys = Array.from(new Set(
    (assetRows.results ?? []).flatMap((r) => [r.object_key, r.public_derivative_key]).filter((k): k is string => typeof k === "string" && k.length > 0),
  ));

  const bucket = env.ASSET_BUCKET;
  if (bucket && objectKeys.length > 0) {
    for (const key of objectKeys) await bucket.delete(key);
    for (const key of objectKeys) {
      const head = await bucket.head(key);
      if (head !== null) throw new Error("record_delete_asset_verify_failed");
    }
  }

  for (const guideRecordId of guideRecordIds) {
    for (const table of GUIDE_CHILD_TABLES) {
      await db.prepare(`DELETE FROM ${table} WHERE guide_record_id = ?`).bind(guideRecordId).run();
    }
  }
  for (const table of CASCADE_BY_OBSERVATION_ID) {
    await db.prepare(`DELETE FROM ${table} WHERE observation_id = ?`).bind(recordId).run();
  }
  for (const table of CASCADE_BY_RECORD_ID) {
    await db.prepare(`DELETE FROM ${table} WHERE record_id = ?`).bind(recordId).run();
  }
  for (const table of CASCADE_BY_VISIT_ID) {
    await db.prepare(`DELETE FROM ${table} WHERE visit_id = ?`).bind(recordId).run();
  }
  for (const { table, keys } of CASCADE_BY_DUAL_KEYS) {
    await db.prepare(`DELETE FROM ${table} WHERE ${keys[0]} = ? OR ${keys[1]} = ?`).bind(recordId, recordId).run();
  }
  for (const table of CASCADE_BY_OCCURRENCE_ID) {
    await db.prepare(`DELETE FROM ${table} WHERE occurrence_id = ?`).bind(recordId).run();
  }
  await db.prepare(
    `UPDATE gbif_occurrence_ids SET retired_at = ? WHERE observation_id = ? AND retired_at IS NULL`,
  ).bind(new Date().toISOString(), recordId).run();
  if (resolved.kind === "native") {
    await db.prepare(`DELETE FROM observations WHERE observation_id = ?`).bind(recordId).run();
  } else {
    await db.prepare(`DELETE FROM production_import_visits WHERE visit_id = ?`).bind(recordId).run();
  }
  await db.prepare(
    `INSERT OR IGNORE INTO record_tombstones (record_id, source_key, deleted_at, actor_kind, reason_category)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(recordId, resolved.sourceKey, new Date().toISOString(), isOwner && resolved.kind === "native" ? "owner" : "admin", reason).run();
  await db.prepare(`DELETE FROM record_delete_previews WHERE record_id = ?`).bind(recordId).run();
  for (const placeId of placeIds) {
    await db.prepare(`DELETE FROM place_estimate_ground_state WHERE place_id = ?`).bind(placeId).run();
  }
  await incrementPlaceV4PublicEpoch(db);
  return { recordId, photoCount: objectKeys.length, placeCount: placeIds.length };
}

export async function isRecordTombstoned(db: Db, sourceKey: string): Promise<boolean> {
  if (!sourceKey) return false;
  const row = await db.prepare(
    `SELECT record_id FROM record_tombstones WHERE source_key = ?`,
  ).bind(sourceKey).first<{ record_id: string }>();
  return row !== null;
}
