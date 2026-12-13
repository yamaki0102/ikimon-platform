import type { Env } from "./core/env";
import { nameKeyOf } from "./gbifTaxonMatch";
import {
  AREA_BACKFILL_ACTIVE_LIST_VERSION_SQL,
  buildAreaBackfillSql,
  cellLocalityFromNominatim,
  decideAreaLabel,
  precheckAreaLabelRow,
  type AreaBackfillRow,
  type AreaDecision,
  type CellLocality,
  type SensitiveTier,
} from "./areaLabelBackfill";

export const AREA_LABEL_WRITER_ROW_LIMIT = 40;
export const AREA_LABEL_WRITER_CELL_LIMIT = 5;

const SENSITIVE_KEY_CHUNK = 50;
const NOMINATIM_USER_AGENT = "zukan-area-label/1.0";
const NOMINATIM_TIMEOUT_MS = 2500;

export const AREA_LABEL_WRITER_CANDIDATE_SQL = `SELECT o.observation_id, o.public_cell, o.visibility, o.emergency_hidden, o.taxon_label, o.exact_lat, o.exact_lng,
  COALESCE((SELECT group_concat(i.proposed_name, '|') FROM observation_identifications i
    WHERE i.is_current = 1 AND i.occurrence_id IN ('occ:' || o.observation_id || ':0', o.observation_id)), '')
  || '|' || COALESCE((SELECT group_concat(COALESCE(k.proposed_name, '') || '|' || COALESCE(k.proposed_scientific_name, '') || '|' || COALESCE(k.accepted_name, ''), '|')
    FROM observation_identification_claims k WHERE k.observation_id = o.observation_id), '')
  || '|' || COALESCE((SELECT group_concat(COALESCE(a.scientific_name, '') || '|' || COALESCE(a.vernacular_name, '') || '|' || COALESCE(a.candidate_scientific_name, '') || '|' || COALESCE(a.candidate_vernacular_name, '') || '|' || COALESCE(a.ai_recommended_taxon_name, ''), '|')
    FROM observation_ai_review_targets a WHERE a.occurrence_id IN ('occ:' || o.observation_id || ':0', o.observation_id)), '') AS names,
  o.public_area_label AS obs_label,
  CASE WHEN r.observation_id IS NULL THEN 0 ELSE 1 END AS rm_exists,
  r.public_area_label AS rm_label,
  c.risk_lane, c.audience_scope, c.public_precision,
  CASE WHEN EXISTS (SELECT 1 FROM observation_data_rights d WHERE d.visit_id = o.observation_id AND d.withdrawal_status IS NOT NULL AND d.withdrawal_status <> 'active') THEN 1 ELSE 0 END AS withdrawn
FROM observations o
LEFT JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
WHERE (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
  AND o.visibility = 'public'
  AND COALESCE(o.emergency_hidden, 0) = 0
  AND NOT EXISTS (SELECT 1 FROM observation_data_rights d WHERE d.visit_id = o.observation_id AND d.withdrawal_status IS NOT NULL AND d.withdrawal_status <> 'active')
  AND (c.risk_lane IS NULL OR TRIM(c.risk_lane) = '' OR TRIM(c.risk_lane) = 'normal')
  AND (c.audience_scope IS NULL OR TRIM(c.audience_scope) = '' OR TRIM(c.audience_scope) = 'public')
  AND (c.public_precision IS NULL OR TRIM(c.public_precision) = '' OR TRIM(c.public_precision) IN ('municipality', 'mesh'))
  AND NOT EXISTS (SELECT 1 FROM area_label_backfill_state s WHERE s.observation_id = o.observation_id AND s.status = 'excluded')
ORDER BY o.observation_id
LIMIT 40`;

export type AreaLabelWriterRow = AreaBackfillRow & { exact_lat: number | null; exact_lng: number | null };

export type AreaLabelWriterResult = {
  scanned: number;
  labeled: number;
  excluded: number;
  cellsResolved: number;
};

type ReverseGeocodeOutcome = { kind: "failed" } | { kind: "response"; locality: CellLocality | null };

type CellBucket = { lat: number; lng: number; rows: AreaLabelWriterRow[] };

/**
 * 外部送信に使える座標は公開セル（public_cell）の中心だけ。
 * exact_lat / exact_lng は「座標が本当に無い行」を no_location と区別するためだけに読み、
 * 外部送信・ラベル合成には一切使わない。
 */
const hasUsableExactCoordinates = (row: AreaLabelWriterRow): boolean => {
  if (row.exact_lat === null || row.exact_lat === undefined || row.exact_lng === null || row.exact_lng === undefined) return false;
  const lat = Number(row.exact_lat);
  const lng = Number(row.exact_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  // 0,0 は既存の no_location と同じ「座標なし」の扱い。
  return !(lat === 0 && lng === 0);
};

const reverseGeocode = async (
  lat: number,
  lng: number,
  fetchImpl: typeof fetch
): Promise<ReverseGeocodeOutcome> => {
  try {
    const response = await fetchImpl(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=16&accept-language=ja&lat=${lat.toFixed(2)}&lon=${lng.toFixed(2)}`,
      { headers: { "user-agent": NOMINATIM_USER_AGENT }, signal: AbortSignal.timeout(NOMINATIM_TIMEOUT_MS) }
    );
    if (!response.ok) return { kind: "failed" };
    return { kind: "response", locality: cellLocalityFromNominatim(await response.json()) };
  } catch {
    return { kind: "failed" };
  }
};

type SensitiveTierLookup =
  | { ok: true; tiers: Map<string, SensitiveTier> }
  | { ok: false; reason: string };

const loadSensitiveTiers = async (env: Env, rows: readonly AreaLabelWriterRow[]): Promise<SensitiveTierLookup> => {
  const tiers = new Map<string, SensitiveTier>();
  const keys = new Set<string>();
  for (const row of rows) {
    for (const candidate of [row.taxon_label, ...String(row.names ?? "").split("|")]) {
      const key = nameKeyOf(candidate);
      if (key) keys.add(key);
    }
  }
  if (keys.size === 0) return { ok: true, tiers };
  try {
    const versions = await env.OBS_DB.prepare(AREA_BACKFILL_ACTIVE_LIST_VERSION_SQL).all<{ list_version: string }>();
    if (!Array.isArray(versions.results)) return { ok: false, reason: "sensitive_list_unavailable" };
    const listVersion = versions.results[0]?.list_version;
    if (!listVersion) return { ok: false, reason: "sensitive_list_unavailable" };
    const allKeys = [...keys];
    for (let i = 0; i < allKeys.length; i += SENSITIVE_KEY_CHUNK) {
      const part = allKeys.slice(i, i + SENSITIVE_KEY_CHUNK);
      const marks = part.map(() => "?").join(",");
      const found = await env.OBS_DB.prepare(
        `SELECT name_key, tier FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${marks})`
      ).bind(listVersion, ...part).all<{ name_key: string; tier: string }>();
      if (!Array.isArray(found.results)) return { ok: false, reason: "sensitive_lookup_failed" };
      for (const row of found.results) {
        const tier = row.tier === "withhold" ? "withhold" : row.tier === "fine" ? "fine" : "coarse";
        tiers.set(String(row.name_key), tier);
      }
    }
  } catch {
    // 照合が完結しなかった部分結果を「照合済み」として使わない（fail-closed）。
    // 呼び出し側はこの実行自体を外部呼び出し前に打ち切る。
    return { ok: false, reason: "sensitive_lookup_failed" };
  }
  return { ok: true, tiers };
};

const markExcluded = async (env: Env, rows: readonly AreaLabelWriterRow[], reason: string): Promise<number> => {
  let marked = 0;
  for (const row of rows) {
    try {
      await env.OBS_DB.prepare(
        "INSERT INTO area_label_backfill_state (observation_id, status, reason, updated_at) VALUES (?1, 'excluded', ?2, CURRENT_TIMESTAMP) ON CONFLICT(observation_id) DO UPDATE SET status = excluded.status, reason = excluded.reason, updated_at = excluded.updated_at"
      ).bind(row.observation_id, reason).run();
      marked += 1;
    } catch {
      continue;
    }
  }
  return marked;
};

const writeDecision = async (env: Env, decision: AreaDecision): Promise<void> => {
  if (!decision.label) return;
  const statements = buildAreaBackfillSql([decision]).updates.split("\n");
  for (const statement of statements) {
    if (statement.trim()) await env.OBS_DB.prepare(statement).run();
  }
  await env.OBS_DB.prepare(
    "INSERT OR IGNORE INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)"
  ).bind(decision.observationId, decision.label).run();
};

export async function runScheduledAreaLabelBackfill(
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<AreaLabelWriterResult> {
  let scanned = 0;
  let labeled = 0;
  let excluded = 0;
  let cellsResolved = 0;
  try {
    const found = await env.OBS_DB.prepare(AREA_LABEL_WRITER_CANDIDATE_SQL).all<AreaLabelWriterRow>();
    const rows = (found.results ?? []).slice(0, AREA_LABEL_WRITER_ROW_LIMIT);
    scanned = rows.length;
    if (rows.length === 0) return { scanned, labeled, excluded, cellsResolved };

    const lookup = await loadSensitiveTiers(env, rows);
    if (!lookup.ok) {
      console.warn(`[area-label-writer] aborted: ${lookup.reason}`);
      return { scanned, labeled, excluded, cellsResolved };
    }
    const tiers = lookup.tiers;

    const byCell = new Map<string, CellBucket>();
    for (const row of rows) {
      // 外部呼び出しより前に安全判定を済ませる。通らない行はセルへ一切含めない。
      const precheck = precheckAreaLabelRow(row, tiers);
      if (!precheck.ok) {
        if (precheck.reason === "sensitive_withhold") {
          excluded += await markExcluded(env, [row], "sensitive_withhold");
        } else if (precheck.reason === "no_public_cell") {
          excluded += await markExcluded(env, [row], hasUsableExactCoordinates(row) ? "no_public_cell" : "no_location");
        }
        // not_public / emergency_hidden / withdrawn / safety_blocked は候補SQLで除外済み。
        // 取得後に状態が変わった場合も外部送信せず、次回の候補で再評価する（除外印は付けない）。
        continue;
      }
      if (precheck.cell.lat === 0 && precheck.cell.lng === 0) {
        excluded += await markExcluded(env, [row], "no_location");
        continue;
      }
      const bucket = byCell.get(precheck.cell.key) ?? { lat: precheck.cell.lat, lng: precheck.cell.lng, rows: [] };
      bucket.rows.push(row);
      byCell.set(precheck.cell.key, bucket);
    }

    let fetchedCells = 0;
    for (const [key, bucket] of byCell) {
      try {
        if (fetchedCells >= AREA_LABEL_WRITER_CELL_LIMIT) continue;
        fetchedCells += 1;
        const outcome = await reverseGeocode(bucket.lat, bucket.lng, fetchImpl);
        if (outcome.kind === "failed") continue;
        if (!outcome.locality) {
          excluded += await markExcluded(env, bucket.rows, "no_locality");
          continue;
        }
        if (outcome.locality.countryCode !== "jp") {
          excluded += await markExcluded(env, bucket.rows, "non_jp");
          continue;
        }
        if (!outcome.locality.prefecture && !outcome.locality.municipality) {
          excluded += await markExcluded(env, bucket.rows, "no_locality");
          continue;
        }
        cellsResolved += 1;
        const localities = new Map<string, CellLocality>([[key, outcome.locality]]);
        for (const row of bucket.rows) {
          try {
            const decision = decideAreaLabel(row, localities, tiers);
            if (decision.reason === "sensitive_withhold") {
              excluded += await markExcluded(env, [row], "sensitive_withhold");
              continue;
            }
            if (!decision.label) continue;
            await writeDecision(env, { ...decision, fillReadmodel: true });
            labeled += 1;
          } catch {
            continue;
          }
        }
      } catch {
        continue;
      }
    }
  } catch {
    return { scanned, labeled, excluded, cellsResolved };
  }
  return { scanned, labeled, excluded, cellsResolved };
}
