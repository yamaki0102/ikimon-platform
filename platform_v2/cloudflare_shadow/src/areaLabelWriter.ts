import type { Env } from "./core/env";
import { nameKeyOf } from "./gbifTaxonMatch";
import {
  AREA_BACKFILL_ACTIVE_LIST_VERSION_SQL,
  buildAreaBackfillSql,
  cellLocalityFromNominatim,
  decideAreaLabel,
  parsePublicCellCenter,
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

const cellForRow = (row: AreaLabelWriterRow): { lat: number; lng: number; key: string } | null => {
  const parsed = parsePublicCellCenter(row.public_cell);
  if (parsed) return parsed;
  if (row.exact_lat === null || row.exact_lat === undefined || row.exact_lng === null || row.exact_lng === undefined) return null;
  const lat = Number(row.exact_lat);
  const lng = Number(row.exact_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, key: `${lat.toFixed(2)},${lng.toFixed(2)}` };
};

const reverseGeocode = async (
  lat: number,
  lng: number,
  fetchImpl: typeof fetch
): Promise<ReverseGeocodeOutcome> => {
  try {
    const response = await fetchImpl(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=16&accept-language=ja&lat=${lat.toFixed(3)}&lon=${lng.toFixed(3)}`,
      { headers: { "user-agent": NOMINATIM_USER_AGENT }, signal: AbortSignal.timeout(NOMINATIM_TIMEOUT_MS) }
    );
    if (!response.ok) return { kind: "failed" };
    return { kind: "response", locality: cellLocalityFromNominatim(await response.json()) };
  } catch {
    return { kind: "failed" };
  }
};

const loadSensitiveTiers = async (env: Env, rows: readonly AreaLabelWriterRow[]): Promise<Map<string, SensitiveTier>> => {
  const tiers = new Map<string, SensitiveTier>();
  const keys = new Set<string>();
  for (const row of rows) {
    for (const candidate of [row.taxon_label, ...String(row.names ?? "").split("|")]) {
      const key = nameKeyOf(candidate);
      if (key) keys.add(key);
    }
  }
  if (keys.size === 0) return tiers;
  try {
    const versions = await env.OBS_DB.prepare(AREA_BACKFILL_ACTIVE_LIST_VERSION_SQL).all<{ list_version: string }>();
    const listVersion = versions.results?.[0]?.list_version;
    if (!listVersion) return tiers;
    const allKeys = [...keys];
    for (let i = 0; i < allKeys.length; i += SENSITIVE_KEY_CHUNK) {
      const part = allKeys.slice(i, i + SENSITIVE_KEY_CHUNK);
      const marks = part.map(() => "?").join(",");
      const found = await env.OBS_DB.prepare(
        `SELECT name_key, tier FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${marks})`
      ).bind(listVersion, ...part).all<{ name_key: string; tier: string }>();
      for (const row of found.results ?? []) {
        const tier = row.tier === "withhold" ? "withhold" : row.tier === "fine" ? "fine" : "coarse";
        tiers.set(String(row.name_key), tier);
      }
    }
  } catch {
    return tiers;
  }
  return tiers;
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

    const tiers = await loadSensitiveTiers(env, rows);
    const byCell = new Map<string, CellBucket>();
    for (const row of rows) {
      const cell = cellForRow(row);
      if (!cell) {
        excluded += await markExcluded(env, [row], "no_location");
        continue;
      }
      const bucket = byCell.get(cell.key) ?? { lat: cell.lat, lng: cell.lng, rows: [] };
      bucket.rows.push(row);
      byCell.set(cell.key, bucket);
    }

    let fetchedCells = 0;
    for (const [key, bucket] of byCell) {
      try {
        if (bucket.lat === 0 && bucket.lng === 0) {
          excluded += await markExcluded(env, bucket.rows, "no_location");
          continue;
        }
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
            const decisionRow = parsePublicCellCenter(row.public_cell) ? row : { ...row, public_cell: key };
            const decision = decideAreaLabel(decisionRow, localities, tiers);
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
