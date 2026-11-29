import type { GeminiMergedObservation } from "./geminiObservationBatch";
import { recordReadingInputs } from "./recordReadingInputs";
import { buildFeaturePlaceMutations, type ReadingSqlMutation } from "./recordReading";

export const READING_BACKFILL_VERSION = "reading-backfill/v2";
export const READING_BACKFILL_VERSION_PREFIX = "reading-backfill/";
export const READING_BACKFILL_SOURCE = "cloudflare_observation_reassessment_request_ledger";
export const READING_BACKFILL_MAX_PER_TICK = 10;
export const READING_BACKFILL_MAX_SCAN_PER_TICK = 60;

export const readingBackfillEnabled = (env: { READING_BACKFILL_ENABLED?: string }): boolean =>
  ["1", "true", "on"].includes(String(env.READING_BACKFILL_ENABLED ?? "").trim().toLowerCase());

export function isPublicOnlyReassessmentPayload(sourcePayloadJson: string, qualityBacklogVersion: string): boolean {
  try {
    const parsed = JSON.parse(sourcePayloadJson) as Record<string, unknown> | null;
    return Boolean(parsed) && (parsed!.qualityBacklogVersion === qualityBacklogVersion || String(parsed!.readingBackfillVersion ?? "").startsWith(READING_BACKFILL_VERSION_PREFIX));
  } catch {
    return false;
  }
}

export function isReadingOnlyPayload(sourcePayloadJson: string): boolean {
  try {
    const parsed: unknown = JSON.parse(sourcePayloadJson);
    return Boolean(parsed) && typeof parsed === "object" && (parsed as Record<string, unknown>).readingOnly === true;
  } catch {
    return false;
  }
}

export type ReadingBackfillTargetRow = {
  request_id: string | null;
  observation_id: string;
  owner_user_id: string;
  request_state: string | null;
  source_payload_json: string | null;
};

const ELIGIBLE_SQL = `o.visibility = 'public'
     AND o.emergency_hidden = 0
     AND o.processing_state IN ('accepted', 'auto_accepted')
     AND rights.withdrawal_status = 'active'
     AND rights.record_consent IN ('public_summary', 'external_export')
     AND NOT EXISTS (
       SELECT 1 FROM civic_observation_contexts civic
        WHERE civic.visit_id = o.observation_id
          AND (COALESCE(NULLIF(trim(civic.risk_lane), ''), 'normal') <> 'normal'
            OR (NULLIF(trim(civic.audience_scope), '') IS NOT NULL
              AND trim(civic.audience_scope) <> 'public')
            OR trim(COALESCE(civic.public_precision, '')) IN ('hidden', 'exact_private')
            OR (NULLIF(trim(civic.public_precision), '') IS NOT NULL
              AND trim(civic.public_precision) NOT IN ('municipality', 'mesh')))
     )
     AND NOT EXISTS (
       SELECT 1 FROM record_observations ro
        WHERE ro.record_runtime = 'cloudflare_d1' AND ro.record_id = o.observation_id
          AND ro.lifecycle_status <> 'active'
     )
     AND EXISTS (
       SELECT 1 FROM asset_ledger asset
        WHERE asset.observation_id = o.observation_id
          AND asset.processing_state = 'uploaded' AND asset.mime LIKE 'image/%'
          AND asset.public_derivative_key IS NOT NULL
          AND asset.public_derivative_sha256 IS NOT NULL
          AND asset.public_derivative_verified_at IS NOT NULL
          AND asset.public_derivative_metadata_json IS NOT NULL
          AND asset.public_derivative_metadata_json NOT LIKE '%"scannedContainer":"svg+xml"%'
          AND asset.public_derivative_metadata_json NOT LIKE '%"contentType":"image/svg%'
          AND asset.public_ready_at IS NOT NULL
          AND asset.exif_scrub_state = 'scrubbed'
          AND NOT (COALESCE(asset.width, 0) = 320 AND COALESCE(asset.height, 0) = 240
            AND COALESCE(asset.bytes, 0) > 0 AND asset.bytes <= 12000)
          AND NOT (COALESCE(asset.width, 0) = 1 AND COALESCE(asset.height, 0) = 1)
     )`;

export const READING_BACKFILL_SELECT_SQL = `
  SELECT rr.request_id, o.observation_id, o.owner_user_id, rr.request_state, rr.source_payload_json
    FROM observations o
    JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
    LEFT JOIN observation_reassessment_requests rr
      ON rr.observation_id = o.observation_id
     AND rr.request_kind = 'standard'
     AND rr.actor_user_id = o.owner_user_id
   WHERE ${ELIGIBLE_SQL}
     AND (
       ((rr.request_id IS NULL
         OR (rr.request_state = 'completed'
           AND CASE WHEN json_valid(rr.source_payload_json)
                 THEN COALESCE(json_extract(rr.source_payload_json, '$.readingOnly'), 0) ELSE 0 END <> 1))
         AND NOT EXISTS (
           SELECT 1 FROM record_reading_items ri
            WHERE ri.record_runtime = 'cloudflare_d1' AND ri.record_id = o.observation_id
         ))
       OR (rr.request_state = 'completed'
         AND CASE WHEN json_valid(rr.source_payload_json)
               THEN COALESCE(json_extract(rr.source_payload_json, '$.readingOnly'), 0) ELSE 0 END = 1
         AND CASE WHEN json_valid(rr.source_payload_json)
               THEN COALESCE(json_extract(rr.source_payload_json, '$.readingBackfillVersion'), '') ELSE '' END <> '${READING_BACKFILL_VERSION}'
         AND NOT EXISTS (
           SELECT 1 FROM record_observations ro2
            WHERE ro2.record_runtime = 'cloudflare_d1' AND ro2.record_id = o.observation_id
              AND ro2.lifecycle_status = 'active'
         ))
     )
   ORDER BY o.observed_at DESC, o.observation_id ASC
   LIMIT ?`;

export const READING_BACKFILL_REVALIDATE_SQL = `
  SELECT 1 AS eligible
    FROM observations o
    JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
   WHERE o.observation_id = ? AND ${ELIGIBLE_SQL}
   LIMIT 1`;

export function buildReadingBackfillPayload(previousPayload: string | null, requestedAt: string): string {
  let previous: Record<string, unknown> = {};
  try {
    const parsed: unknown = previousPayload ? JSON.parse(previousPayload) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) previous = parsed as Record<string, unknown>;
  } catch {
    previous = {};
  }
  for (const key of ["batchExecution", "lastSubmitError", "errorCode", "failedAt", "qualityBacklogVersion", "qualityBacklogRevision"]) delete previous[key];
  return JSON.stringify({
    ...previous,
    source: READING_BACKFILL_SOURCE,
    readingOnly: true,
    readingBackfillVersion: READING_BACKFILL_VERSION,
    executionStatus: "pending",
    attemptCount: 0,
    requestedAt,
  });
}

export async function buildReadingOnlyMutations(input: {
  recordId: string;
  requestId: string;
  aiRunId: string;
  mediaIds: string[];
  merged: Pick<GeminiMergedObservation, "recordClass" | "environment" | "featureKinds">;
  cueIndexUnknown: boolean;
  model: string;
  promptVersion: string;
}): Promise<ReadingSqlMutation[]> {
  const photo = recordReadingInputs(input.merged as GeminiMergedObservation, input.mediaIds.length, input.cueIndexUnknown);
  return buildFeaturePlaceMutations({
    recordId: input.recordId,
    requestId: input.requestId,
    aiRunId: input.aiRunId,
    mediaIds: input.mediaIds,
    model: input.model,
    promptVersion: input.promptVersion,
    organismCount: 0,
    features: photo.features,
    place: photo.place,
  });
}
