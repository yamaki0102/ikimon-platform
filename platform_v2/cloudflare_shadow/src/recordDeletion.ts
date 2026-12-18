import type { Env } from "./core/env";
import { incrementPlaceV4PublicEpoch } from "./placeV4Snapshot";
import {
  drainPlaceSensitiveFlagRecomputePending,
  listSensitivePairPlaceIds,
  recomputePlaceSensitiveFlagsForPlaces,
  type PlaceSensitiveFlagsDb,
} from "./placeSensitiveFlags";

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

export const CASCADE_BY_OBSERVATION_ID: readonly string[] = [
  "area_label_backfill_state",
  "asset_ledger",
  "candidate_action_requests",
  "field_notebook_observation_links",
  "guest_event_observation_shares",
  "management_candidate_confirmations",
  "observation_admin_assignment",
  "observation_detail_edit_events",
  "observation_photo_declarations",
  "observation_place_facts",
  "observation_place_sensitive_pairs",
  "observation_reassessment_requests",
  "owner_area_label_cache",
  "public_safety_gate_marks",
  "readmodel_public_observations",
  "record_title_index",
  "shop_photo_perks",
  "video_upload_requests",
];

export const CASCADE_BY_FOUNDATION_ID: readonly string[] = [
  "identification_queue_entries",
  "observation_ai_suggestions",
  "observation_lifecycle_events",
  "record_observation_media",
  "record_observation_source_map",
];

export const CASCADE_BY_RECORD_ID: readonly string[] = [
  "biosecurity_photo_hint_attempts",
  "biosecurity_shares",
  "biosecurity_record_contexts",
  "ext_item_sources",
  "ext_source_records",
  "gbif_consent_events",
  "photo_findings",
  "photo_pii_flags",
  "place_area_record_memberships",
  "place_estimate_cell_records",
  "record_ai_notes",
  "record_media_order",
  "record_observation_policies",
  "record_place_memberships",
  "record_theme_assertions",
];

export const CASCADE_BY_VISIT_ID: readonly string[] = [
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

export const CASCADE_BY_DUAL_KEYS: ReadonlyArray<{ table: string; keys: readonly [string, string] }> = [
  { table: "environment_assessments", keys: ["observation_id", "record_id"] },
  { table: "legacy_asset_import_ledger", keys: ["observation_id", "visit_id"] },
  { table: "legacy_stream_inventory", keys: ["observation_id", "visit_id"] },
  { table: "record_observation_consistency_ledger", keys: ["observation_id", "record_id"] },
  { table: "record_reading_items", keys: ["observation_id", "record_id"] },
  { table: "record_observations", keys: ["observation_id", "record_id"] },
];

export const CASCADE_BY_OCCURRENCE_ID: readonly string[] = [
  "guide_records",
  "observation_ai_review_targets",
  "observation_identification_disputes",
  "observation_identification_workbench_holds",
  "observation_identifications",
  "observation_reactions",
  "observation_record_ai_reviews",
  "observation_specialist_reviews",
  "reference_identification_selections",
];

const OCCURRENCE_MATCH = "(occurrence_id = ? OR (substr(occurrence_id, 1, length(?) + 5) = 'occ:' || ? || ':' AND substr(occurrence_id, length(?) + 6) <> '' AND substr(occurrence_id, length(?) + 6) NOT GLOB '*[^0-9]*'))";

const OCCURRENCE_BINDS = 5;

function occurrenceBinds(recordId: string): string[] {
  return Array.from({ length: OCCURRENCE_BINDS }, () => recordId);
}

export const GUIDE_CHILD_TABLES: readonly string[] = [
  "guide_interactions",
  "guide_record_corrections",
  "guide_record_latency_states",
  "guide_record_promotion_requests",
  "mobile_field_scene_receipts",
];

type DeleteStmt = { sql: string; binds: Array<string | null> };

async function runDeleteBatch(db: Db, stmts: DeleteStmt[]): Promise<void> {
  if (stmts.length === 0) return;
  const batchFn = (db as unknown as { batch?: (prepared: unknown[]) => Promise<unknown> }).batch;
  if (typeof batchFn !== "function") throw new Error("record_delete_batch_unavailable");
  await batchFn.call(db, stmts.map((s) => db.prepare(s.sql).bind(...s.binds)));
}

async function foundationIds(db: Db, recordId: string): Promise<string[]> {
  const rows = await db.prepare(
    `SELECT observation_id FROM record_observations WHERE record_id = ?`,
  ).bind(recordId).all<{ observation_id: string }>();
  return (rows.results ?? []).map((r) => String(r.observation_id)).filter((id) => id !== recordId);
}

function inList(ids: string[]): string {
  return ids.map(() => "?").join(", ");
}

function chainDeletionOrder(rows: Array<{ id: string; supersedes: string | null }>): string[] {
  const remaining = new Map(rows.map((r) => [r.id, r.supersedes]));
  const order: string[] = [];
  while (remaining.size > 0) {
    const targets = new Set(Array.from(remaining.values()).filter((v): v is string => v !== null && remaining.has(v)));
    let progressed = false;
    for (const id of Array.from(remaining.keys())) {
      if (!targets.has(id)) {
        order.push(id);
        remaining.delete(id);
        progressed = true;
      }
    }
    if (!progressed) {
      for (const id of Array.from(remaining.keys())) {
        order.push(id);
        remaining.delete(id);
      }
    }
  }
  return order;
}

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

  try {
    await sweepPendingAssetCleanups(env, 50);
  } catch {
  }
  try {
    await drainPlaceSensitiveFlagRecomputePending(db as unknown as PlaceSensitiveFlagsDb, 50);
  } catch {
  }

  const legacyKeys = [recordId];
  const foundationKeys = await foundationIds(db, recordId);
  const fndOrNone = foundationKeys.length > 0 ? foundationKeys : [""];
  const placeRows = await db.prepare(
    `SELECT DISTINCT place_id FROM record_place_memberships WHERE record_id = ?`,
  ).bind(recordId).all<{ place_id: string }>();
  const placeIds = (placeRows.results ?? []).map((r) => String(r.place_id));
  const pairKeys = Array.from(new Set([recordId, ...foundationKeys, ...(resolved.sourceKey ? [resolved.sourceKey] : [])]));
  const pairAliasKeys: string[] = [];
  for (const key of pairKeys) {
    if (key === recordId) continue;
    const inObservations = await db.prepare(`SELECT observation_id FROM observations WHERE observation_id = ?`).bind(key).first<{ observation_id: string }>();
    if (inObservations) continue;
    const inVisits = await db.prepare(`SELECT visit_id FROM production_import_visits WHERE visit_id = ?`).bind(key).first<{ visit_id: string }>();
    if (inVisits) continue;
    pairAliasKeys.push(key);
  }
  const sensitivePlaceIds = Array.from(new Set((await Promise.all([recordId, ...pairAliasKeys].map((key) => listSensitivePairPlaceIds(db as unknown as PlaceSensitiveFlagsDb, key)))).flat()));
  const guideRows = await db.prepare(
    `SELECT guide_record_id FROM guide_records WHERE ${OCCURRENCE_MATCH}`,
  ).bind(...occurrenceBinds(recordId)).all<{ guide_record_id: string }>();
  const guideRecordIds = (guideRows.results ?? []).map((r) => String(r.guide_record_id));
  const assetRows = await db.prepare(
    `SELECT asset_id, object_key, public_derivative_key FROM asset_ledger WHERE observation_id = ?`,
  ).bind(recordId).all<{ asset_id: string; object_key: string | null; public_derivative_key: string | null }>();
  const assetIds = (assetRows.results ?? []).map((r) => String(r.asset_id));
  const objectKeys = Array.from(new Set(
    (assetRows.results ?? []).flatMap((r) => [r.object_key, r.public_derivative_key]).filter((k): k is string => typeof k === "string" && k.length > 0),
  ));
  const assessmentRows = await db.prepare(
    `SELECT assessment_id FROM environment_assessments WHERE observation_id IN (${inList(fndOrNone)}) OR record_id = ?`,
  ).bind(...fndOrNone, recordId).all<{ assessment_id: string }>();
  const assessmentIds = (assessmentRows.results ?? []).map((r) => String(r.assessment_id));
  const readingRows = await db.prepare(
    `SELECT item_id FROM record_reading_items WHERE observation_id IN (${inList(fndOrNone)}) OR record_id = ?`,
  ).bind(...fndOrNone, recordId).all<{ item_id: string }>();
  const readingItemIds = (readingRows.results ?? []).map((r) => String(r.item_id));
  const shareRows = await db.prepare(
    `SELECT share_id FROM biosecurity_shares WHERE record_id = ?`,
  ).bind(recordId).all<{ share_id: string }>();
  const shareIds = (shareRows.results ?? []).map((r) => String(r.share_id));
  const segmentRows = await db.prepare(
    `SELECT segment_id FROM fieldscan_audio_segments WHERE visit_id = ?`,
  ).bind(recordId).all<{ segment_id: string }>();
  const segmentIds = (segmentRows.results ?? []).map((r) => String(r.segment_id));
  const memoryRows = await db.prepare(
    `SELECT entry_id FROM place_memory_entries WHERE visit_id = ? OR ${OCCURRENCE_MATCH}`,
  ).bind(recordId, ...occurrenceBinds(recordId)).all<{ entry_id: string }>();
  const memoryEntryIds = (memoryRows.results ?? []).map((r) => String(r.entry_id));
  const revisionIdsByItem = new Map<string, string[]>();
  for (const itemId of readingItemIds) {
    const revisionRows = await db.prepare(
      `SELECT revision_id FROM record_reading_revisions WHERE item_id = ? ORDER BY seq DESC`,
    ).bind(itemId).all<{ revision_id: string }>();
    revisionIdsByItem.set(itemId, (revisionRows.results ?? []).map((r) => String(r.revision_id)));
  }
  const claimRows = await db.prepare(
    `SELECT identification_id, supersedes_identification_id FROM observation_identification_claims WHERE observation_id IN (${inList(foundationKeys)})`,
  ).bind(...foundationKeys).all<{ identification_id: string; supersedes_identification_id: string | null }>();
  const claimOrder = chainDeletionOrder(
    (claimRows.results ?? []).map((r) => ({ id: String(r.identification_id), supersedes: r.supersedes_identification_id ?? null })),
  );
  const projectionRows = await db.prepare(
    `SELECT projection_id, supersedes_projection_id FROM occurrence_projection_versions WHERE observation_id IN (${inList(foundationKeys)})`,
  ).bind(...foundationKeys).all<{ projection_id: string; supersedes_projection_id: string | null }>();
  const projectionOrder = chainDeletionOrder(
    (projectionRows.results ?? []).map((r) => ({ id: String(r.projection_id), supersedes: r.supersedes_projection_id ?? null })),
  );
  const consentRows = await db.prepare(
    `SELECT consent_id, supersedes_id FROM gbif_consent_events WHERE record_id = ?`,
  ).bind(recordId).all<{ consent_id: string; supersedes_id: string | null }>();
  const consentOrder = chainDeletionOrder(
    (consentRows.results ?? []).map((r) => ({ id: String(r.consent_id), supersedes: r.supersedes_id ?? null })),
  );
  const foundationRowRows = await db.prepare(
    `SELECT observation_id, superseded_by_observation_id FROM record_observations WHERE record_id = ?`,
  ).bind(recordId).all<{ observation_id: string; superseded_by_observation_id: string | null }>();
  const foundationRowOrder = chainDeletionOrder(
    (foundationRowRows.results ?? []).map((r) => ({ id: String(r.observation_id), supersedes: r.superseded_by_observation_id ?? null })),
  );

  const stmts: DeleteStmt[] = [];
  const del = (sql: string, ...binds: Array<string | null>) => {
    stmts.push({ sql, binds });
  };
  for (const assessmentId of assessmentIds) {
    del(`DELETE FROM environment_assessment_media WHERE assessment_id = ?`, assessmentId);
  }
  for (const shareId of shareIds) {
    del(`DELETE FROM biosecurity_share_events WHERE share_id = ?`, shareId);
  }
  for (const segmentId of segmentIds) {
    del(`DELETE FROM fieldscan_audio_detections WHERE segment_id = ?`, segmentId);
  }
  for (const entryId of memoryEntryIds) {
    del(`DELETE FROM place_memory_likes WHERE entry_id = ?`, entryId);
    del(`DELETE FROM place_memory_hidden_entries WHERE entry_id = ?`, entryId);
    del(`DELETE FROM place_memory_reports WHERE entry_id = ?`, entryId);
    del(`DELETE FROM place_content_items WHERE user_memory_entry_id = ?`, entryId);
  }
  for (const assetId of assetIds) {
    del(`DELETE FROM asset_display_rotation WHERE asset_id = ?`, assetId);
    del(`DELETE FROM legacy_r2_import_ledger WHERE asset_id = ?`, assetId);
  }
  for (const guideRecordId of guideRecordIds) {
    for (const table of GUIDE_CHILD_TABLES) {
      del(`DELETE FROM ${table} WHERE guide_record_id = ?`, guideRecordId);
    }
    del(`DELETE FROM guide_session_public_summary WHERE representative_guide_record_id = ?`, guideRecordId);
  }
  del(
    `DELETE FROM guide_unlocks WHERE source_visit_id = ? OR source_occurrence_id = ? OR (substr(source_occurrence_id, 1, length(?) + 5) = 'occ:' || ? || ':' AND substr(source_occurrence_id, length(?) + 6) <> '' AND substr(source_occurrence_id, length(?) + 6) NOT GLOB '*[^0-9]*')`,
    recordId, recordId, recordId, recordId, recordId, recordId,
  );
  del(`DELETE FROM stewardship_actions WHERE linked_visit_id = ?`, recordId);
  for (const key of objectKeys) {
    del(`INSERT OR IGNORE INTO record_delete_pending_assets (record_id, object_key, created_at) VALUES (?, ?, ?)`, recordId, key, new Date().toISOString());
  }
  if (claimOrder.length > 0) {
    del(`UPDATE observation_identification_claims SET supersedes_identification_id = NULL WHERE identification_id IN (${inList(claimOrder)})`, ...claimOrder);
  }
  if (projectionOrder.length > 0) {
    del(`UPDATE occurrence_projection_versions SET supersedes_projection_id = NULL WHERE projection_id IN (${inList(projectionOrder)})`, ...projectionOrder);
  }
  for (const projectionId of projectionOrder) {
    del(`DELETE FROM occurrence_projection_versions WHERE projection_id = ?`, projectionId);
  }
  if (foundationKeys.length > 0) {
    del(`UPDATE record_observations SET accepted_identification_id = NULL WHERE observation_id IN (${inList(foundationKeys)}) AND accepted_identification_id IS NOT NULL`, ...foundationKeys);
  }
  for (const claimId of claimOrder) {
    del(`DELETE FROM observation_identification_claims WHERE identification_id = ?`, claimId);
  }
  for (const consentId of consentOrder) {
    del(`DELETE FROM gbif_consent_events WHERE consent_id = ?`, consentId);
  }
  if (foundationKeys.length > 0) {
    for (const table of CASCADE_BY_FOUNDATION_ID) {
      del(`DELETE FROM ${table} WHERE observation_id IN (${inList(foundationKeys)})`, ...foundationKeys);
    }
  }
  for (const table of CASCADE_BY_OBSERVATION_ID) {
    del(`DELETE FROM ${table} WHERE observation_id = ?`, recordId);
  }
  for (const pairKey of pairAliasKeys) {
    del(`DELETE FROM observation_place_sensitive_pairs WHERE observation_id = ?`, pairKey);
  }
  for (const table of CASCADE_BY_RECORD_ID) {
    if (table === "gbif_consent_events") continue;
    del(`DELETE FROM ${table} WHERE record_id = ?`, recordId);
  }
  for (const table of CASCADE_BY_VISIT_ID) {
    if (table === "place_memory_entries") continue;
    del(`DELETE FROM ${table} WHERE visit_id = ?`, recordId);
  }
  del(`DELETE FROM place_memory_entries WHERE visit_id = ?`, recordId);
  for (const itemId of readingItemIds) {
    del(`DELETE FROM record_reading_revision_voids WHERE item_id = ?`, itemId);
    for (const revisionId of revisionIdsByItem.get(itemId) ?? []) {
      del(`DELETE FROM record_reading_revisions WHERE revision_id = ?`, revisionId);
    }
  }
  for (const { table, keys } of CASCADE_BY_DUAL_KEYS) {
    if (table === "record_observations") continue;
    const firstKeys = keys[0] === "observation_id" && table !== "legacy_asset_import_ledger" && table !== "legacy_stream_inventory" ? foundationKeys : legacyKeys;
    if (firstKeys.length === 0) {
      del(`DELETE FROM ${table} WHERE ${keys[1]} = ?`, recordId);
    } else {
      del(`DELETE FROM ${table} WHERE ${keys[0]} IN (${inList(firstKeys)}) OR ${keys[1]} = ?`, ...firstKeys, recordId);
    }
  }
  if (foundationRowOrder.length > 0) {
    del(`UPDATE record_observations SET lifecycle_status = 'excluded', excluded_reason = 'record_delete', superseded_by_observation_id = NULL WHERE observation_id IN (${inList(foundationRowOrder)}) AND superseded_by_observation_id IS NOT NULL`, ...foundationRowOrder);
    for (const foundationId of foundationRowOrder) {
      del(`DELETE FROM record_observations WHERE observation_id = ?`, foundationId);
    }
  }
  for (const table of CASCADE_BY_OCCURRENCE_ID) {
    del(`DELETE FROM ${table} WHERE ${OCCURRENCE_MATCH}`, ...occurrenceBinds(recordId));
  }
  del(`DELETE FROM place_memory_entries WHERE ${OCCURRENCE_MATCH}`, ...occurrenceBinds(recordId));
  del(`DELETE FROM observation_environment_records WHERE ${OCCURRENCE_MATCH}`, ...occurrenceBinds(recordId));
  del(
    `UPDATE gbif_occurrence_ids SET retired_at = ? WHERE observation_id = ? AND retired_at IS NULL`,
    new Date().toISOString(), recordId,
  );
  if (resolved.kind === "native") {
    del(`DELETE FROM observations WHERE observation_id = ?`, recordId);
  } else {
    del(`DELETE FROM production_import_visits WHERE visit_id = ?`, recordId);
  }
  del(
    `INSERT OR IGNORE INTO record_tombstones (record_id, source_key, deleted_at, actor_kind, reason_category)
     VALUES (?, ?, ?, ?, ?)`,
    recordId, resolved.sourceKey, new Date().toISOString(), isOwner && resolved.kind === "native" ? "owner" : "admin", reason,
  );
  del(`DELETE FROM record_delete_previews WHERE record_id = ?`, recordId);
  const recomputeGeneration = crypto.randomUUID();
  const recomputeMarkedAt = new Date().toISOString();
  for (const placeId of sensitivePlaceIds) {
    del(
      `INSERT INTO place_sensitive_flag_recompute_pending (place_id, created_at, generation) VALUES (?, ?, ?) ON CONFLICT(place_id) DO UPDATE SET created_at = excluded.created_at, generation = excluded.generation`,
      placeId,
      recomputeMarkedAt,
      recomputeGeneration
    );
  }
  for (const placeId of placeIds) {
    del(`DELETE FROM place_estimate_ground_state WHERE place_id = ?`, placeId);
  }
  await runDeleteBatch(db, stmts);
  await incrementPlaceV4PublicEpoch(db);
  await recomputePlaceSensitiveFlagsForPlaces(db as unknown as PlaceSensitiveFlagsDb, sensitivePlaceIds);
  if (sensitivePlaceIds.length > 0) {
    await db
      .prepare(`DELETE FROM place_sensitive_flag_recompute_pending WHERE generation = ? AND place_id IN (${sensitivePlaceIds.map(() => "?").join(", ")})`)
      .bind(recomputeGeneration, ...sensitivePlaceIds)
      .run();
  }

  const bucket = env.ASSET_BUCKET;
  if (bucket && objectKeys.length > 0) {
    try {
      for (const key of objectKeys) await bucket.delete(key);
      for (const key of objectKeys) {
        const head = await bucket.head(key);
        if (head !== null) throw new Error("record_delete_asset_cleanup_failed");
      }
    } catch {
      throw new Error("record_delete_asset_cleanup_failed");
    }
    await db.prepare(`DELETE FROM record_delete_pending_assets WHERE record_id = ?`).bind(recordId).run();
  }
  return { recordId, photoCount: objectKeys.length, placeCount: placeIds.length };
}

export async function sweepPendingAssetCleanups(env: Env, limit: number): Promise<number> {
  const db = env.OBS_DB;
  const bucket = env.ASSET_BUCKET;
  if (!bucket) return 0;
  const rows = await db.prepare(
    `SELECT record_id, object_key FROM record_delete_pending_assets ORDER BY created_at ASC LIMIT ?`,
  ).bind(limit).all<{ record_id: string; object_key: string }>();
  let cleared = 0;
  for (const row of rows.results ?? []) {
    try {
      await bucket.delete(row.object_key);
    } catch {
      continue;
    }
    let head: unknown;
    try {
      head = await bucket.head(row.object_key);
    } catch {
      continue;
    }
    if (head === null) {
      await db.prepare(`DELETE FROM record_delete_pending_assets WHERE record_id = ? AND object_key = ?`).bind(row.record_id, row.object_key).run();
      cleared += 1;
    }
  }
  return cleared;
}

export async function isRecordTombstoned(db: Db, sourceKey: string): Promise<boolean> {
  if (!sourceKey) return false;
  const row = await db.prepare(
    `SELECT record_id FROM record_tombstones WHERE source_key = ?`,
  ).bind(sourceKey).first<{ record_id: string }>();
  return row !== null;
}
