import type { GeminiMergedObservation } from "./geminiObservationBatch";
import { buildReadingOnlyMutations } from "./readingBackfill";

export const READING_REPLAY_SELECT_SQL = `
  SELECT o.observation_id, art.ai_run_id,
         json_extract(art.source_payload_json, '$.recordClass') AS record_class,
         json_extract(art.source_payload_json, '$.environment') AS environment_json,
         json_extract(art.source_payload_json, '$.assetIds') AS asset_ids_json,
         json_extract(art.source_payload_json, '$.providerMode') AS provider_mode,
         json_extract(art.source_payload_json, '$.promptVersion') AS prompt_version,
         json_extract(art.source_payload_json, '$.models.environment') AS environment_model
    FROM observations o
    JOIN observation_ai_review_targets art ON art.occurrence_id = 'occ:' || o.observation_id || ':0'
    JOIN observation_reassessment_requests rr
      ON rr.observation_id = o.observation_id AND rr.request_kind = 'standard' AND rr.request_state = 'completed'
   WHERE art.ai_assessment_status IN ('ai_judgement', 'completed_not_assessable', 'completed_no_candidate')
     AND json_valid(art.source_payload_json)
     AND NOT EXISTS (SELECT 1 FROM record_reading_items ri WHERE ri.record_runtime = 'cloudflare_d1' AND ri.record_id = o.observation_id)
     AND NOT EXISTS (SELECT 1 FROM record_observations ro WHERE ro.record_runtime = 'cloudflare_d1' AND ro.record_id = o.observation_id AND ro.lifecycle_status <> 'active')
   GROUP BY o.observation_id
   ORDER BY o.observation_id`;

export type ReadingReplayRow = {
  observation_id: string;
  ai_run_id: string | null;
  record_class: string | null;
  environment_json: string | null;
  asset_ids_json: string | null;
  provider_mode: string | null;
  prompt_version: string | null;
  environment_model: string | null;
};

export type ReadingReplayResult =
  | { ok: true; observationId: string; statements: string[] }
  | { ok: false; observationId: string; reason: string };

const literal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/gu, "''")}'`;

export function inlineSql(sql: string, values: Array<string | number | null>): string {
  let index = 0;
  const out = sql.replace(/\?/gu, () => {
    if (index >= values.length) throw new Error("replay_sql_placeholder_mismatch");
    return literal(values[index++]!);
  });
  if (index !== values.length) throw new Error("replay_sql_placeholder_mismatch");
  return out;
}

const parseJson = (text: string | null): unknown => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export async function buildReadingReplay(row: ReadingReplayRow, currentAssetIds: readonly string[]): Promise<ReadingReplayResult> {
  const fail = (reason: string): ReadingReplayResult => ({ ok: false, observationId: row.observation_id, reason });
  const environment = parseJson(row.environment_json) as GeminiMergedObservation["environment"] | null;
  if (!environment || typeof environment !== "object" || Array.isArray(environment)) return fail("no_stored_environment");
  const storedIds = parseJson(row.asset_ids_json);
  if (!Array.isArray(storedIds) || storedIds.length === 0 || storedIds.some((id) => typeof id !== "string")) return fail("no_stored_assets");
  const current = new Set(currentAssetIds);
  if (!(storedIds as string[]).every((id) => current.has(id))) return fail("stored_asset_missing");
  const aiRunId = row.ai_run_id ?? `replay:${row.observation_id}`;
  let mutations: Awaited<ReturnType<typeof buildReadingOnlyMutations>>;
  try {
    mutations = await buildReadingOnlyMutations({
    recordId: row.observation_id,
    requestId: `replay:${aiRunId}`,
    aiRunId,
    mediaIds: storedIds as string[],
    merged: {
      recordClass: (row.record_class ?? "unknown") as GeminiMergedObservation["recordClass"],
      environment: { ...environment, cues: Array.isArray(environment.cues) ? environment.cues : [], fields: environment.fields ?? {} },
    },
    cueIndexUnknown: row.provider_mode === "card_v1",
    model: row.environment_model ?? "stored",
    promptVersion: row.prompt_version ?? "stored",
    });
  } catch (error) {
    return fail(`build_error:${error instanceof Error ? error.message : String(error)}`.slice(0, 80));
  }
  const statements = mutations
    .filter((mutation) => /^\s*INSERT\s/iu.test(mutation.sql))
    .map((mutation) => inlineSql(
      mutation.sql.replace(/\sDO UPDATE SET[\s\S]*$/u, " DO NOTHING"),
      mutation.values,
    ).replace(/\s+/gu, " ").trim() + ";");
  return { ok: true, observationId: row.observation_id, statements };
}

export function replayTableCounts(statements: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const statement of statements) {
    const table = /^INSERT\s+INTO\s+(\w+)/iu.exec(statement)?.[1] ?? "other";
    counts[table] = (counts[table] ?? 0) + 1;
  }
  return counts;
}
