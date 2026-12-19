import type { Env } from "./core/env";
import { parsePublicCellCenter } from "./areaLabelBackfill";
import {
  normalizeSafePublicAreaLabelCandidate,
  publicSafetyDecisionForContext,
  resolveSafePublicAreaLabel,
} from "./publicAreaLabel";

export const OWNER_AREA_LABEL_NO_LOCATION = "場所なし";

const CHUNK = 50;

export async function loadOwnerAreaLabels(env: Env, observationIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(observationIds)];
  try {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const marks = part.map((_, k) => `?${k + 1}`).join(",");
      const found = await env.OBS_DB.prepare(
        `SELECT observation_id, label FROM owner_area_label_cache WHERE observation_id IN (${marks})`
      ).bind(...part).all<{ observation_id: string; label: string | null }>();
      for (const row of found.results ?? []) {
        const label = normalizeSafePublicAreaLabelCandidate(row.label);
        if (label) out.set(row.observation_id, label);
      }
    }
  } catch {
    return out;
  }
  return out;
}

export function ownerAreaLabelFromInput(input: { municipality?: unknown; prefecture?: unknown }): string | null {
  return resolveSafePublicAreaLabel(input);
}

export async function clearOwnerAreaLabel(env: Env, observationId: string): Promise<void> {
  try {
    await env.OBS_DB.prepare(
      "DELETE FROM owner_area_label_cache WHERE observation_id = ?"
    ).bind(observationId).run();
  } catch {
    return;
  }
}

export async function saveOwnerAreaLabel(env: Env, observationId: string, label: string | null): Promise<void> {
  if (!label) return;
  try {
    await env.OBS_DB.prepare(
      "INSERT INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) ON CONFLICT(observation_id) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at"
    ).bind(observationId, label).run();
  } catch {
    return;
  }
}

// 候補になった時点で安全条件を満たさない記録を落とす。補完本体の判定と二重に持つのは、
// 候補SQLが将来変わっても外部送信の前に必ず公開可否を確認するため。
const OWNER_AREA_PUBLIC_SAFETY_SQL = `o.visibility = 'public'
  AND COALESCE(o.emergency_hidden, 0) = 0
  AND NOT EXISTS (
    SELECT 1 FROM observation_data_rights d
    WHERE d.visit_id = o.observation_id
      AND d.withdrawal_status IS NOT NULL
      AND d.withdrawal_status <> 'active'
  )
  AND NOT EXISTS (
    SELECT 1 FROM civic_observation_contexts civic
    WHERE civic.visit_id = o.observation_id
      AND (
        (civic.risk_lane IS NOT NULL AND TRIM(civic.risk_lane) NOT IN ('', 'normal'))
        OR (civic.audience_scope IS NOT NULL AND TRIM(civic.audience_scope) NOT IN ('', 'public'))
        OR (civic.public_precision IS NOT NULL AND TRIM(civic.public_precision) NOT IN ('', 'municipality', 'mesh'))
      )
  )`;

export const OWNER_AREA_BACKFILL_SQL = `SELECT o.observation_id, o.public_cell, o.visibility, o.emergency_hidden,
  CASE WHEN EXISTS (
    SELECT 1 FROM observation_data_rights d
    WHERE d.visit_id = o.observation_id
      AND d.withdrawal_status IS NOT NULL
      AND d.withdrawal_status <> 'active'
  ) THEN 1 ELSE 0 END AS withdrawn,
  civic.risk_lane, civic.audience_scope, civic.public_precision
FROM observations o
LEFT JOIN civic_observation_contexts civic ON civic.visit_id = o.observation_id
WHERE (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
  AND o.public_cell IS NOT NULL AND TRIM(o.public_cell) <> ''
  AND ${OWNER_AREA_PUBLIC_SAFETY_SQL}
  AND NOT EXISTS (SELECT 1 FROM owner_area_label_cache c WHERE c.observation_id = o.observation_id)
  AND NOT EXISTS (SELECT 1 FROM area_label_backfill_state s WHERE s.observation_id = o.observation_id AND s.status = 'excluded')
ORDER BY o.observation_id`;

export const OWNER_AREA_COARSE_SQL = `SELECT o.observation_id, o.public_cell, o.visibility, o.emergency_hidden,
  CASE WHEN EXISTS (
    SELECT 1 FROM observation_data_rights d
    WHERE d.visit_id = o.observation_id
      AND d.withdrawal_status IS NOT NULL
      AND d.withdrawal_status <> 'active'
  ) THEN 1 ELSE 0 END AS withdrawn,
  civic.risk_lane, civic.audience_scope, civic.public_precision,
  c.label AS label
FROM owner_area_label_cache c
JOIN observations o ON o.observation_id = c.observation_id
LEFT JOIN civic_observation_contexts civic ON civic.visit_id = o.observation_id
WHERE (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
  AND o.public_cell IS NOT NULL AND TRIM(o.public_cell) <> ''
  AND ${OWNER_AREA_PUBLIC_SAFETY_SQL}
  AND (c.label LIKE '%市' OR c.label LIKE '%区' OR c.label LIKE '%町' OR c.label LIKE '%村')
  AND LENGTH(c.label) <= 6 AND c.label NOT LIKE '%丁目%'
  AND NOT EXISTS (SELECT 1 FROM area_label_backfill_state s WHERE s.observation_id = o.observation_id AND s.status = 'excluded')
ORDER BY o.observation_id`;

export type OwnerAreaBackfillRow = {
  observation_id: string;
  public_cell: string | null;
  visibility?: string | null;
  emergency_hidden?: number | null;
  withdrawn?: number | null;
  withdrawal_status?: string | null;
  risk_lane?: string | null;
  audience_scope?: string | null;
  public_precision?: string | null;
};

const ownerAreaRowIsPublicSafe = (row: OwnerAreaBackfillRow): boolean => {
  if (row.visibility !== undefined && row.visibility !== null && row.visibility !== "public") return false;
  if (row.emergency_hidden !== undefined && row.emergency_hidden !== null && Number(row.emergency_hidden) !== 0) return false;
  if (row.withdrawn !== undefined && row.withdrawn !== null && Number(row.withdrawn) !== 0) return false;
  if (row.withdrawal_status !== undefined && row.withdrawal_status !== null) {
    const status = row.withdrawal_status.trim().toLowerCase();
    if (status !== "" && status !== "active") return false;
  }
  const hasContext = (row.risk_lane !== undefined && row.risk_lane !== null)
    || (row.audience_scope !== undefined && row.audience_scope !== null)
    || (row.public_precision !== undefined && row.public_precision !== null);
  if (!hasContext) return true;
  return !publicSafetyDecisionForContext({
    risk_lane: row.risk_lane ?? null,
    audience_scope: row.audience_scope ?? null,
    public_precision: row.public_precision ?? null,
  }).blocked;
};

/**
 * 公開セルだけをキーにする。内部座標（exact_lat/exact_lng）へは絶対にフォールバックしない。
 * 公開セルが読めない行は null になり、外部送信も補完もされない。
 */
export function ownerAreaCellKey(row: OwnerAreaBackfillRow): string | null {
  const m = /^(?:cell:)?(-?\d{1,3}\.\d{1,2}),(-?\d{1,3}\.\d{1,2})$/u.exec((row.public_cell ?? "").trim());
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`;

export function buildOwnerAreaBackfillSql(entries: ReadonlyArray<{ observationId: string; label: string }>): { updates: string; rollback: string } {
  const up = entries.map((e) => `INSERT OR IGNORE INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (${sqlText(e.observationId)}, ${sqlText(e.label)}, CURRENT_TIMESTAMP);`);
  const down = entries.map((e) => `DELETE FROM owner_area_label_cache WHERE observation_id = ${sqlText(e.observationId)} AND label = ${sqlText(e.label)};`);
  return { updates: up.join("\n") + (up.length ? "\n" : ""), rollback: down.join("\n") + (down.length ? "\n" : "") };
}

export function ownerAreaLabelFromNominatim(response: unknown): string | null {
  const address = (response as { address?: Record<string, string | undefined> } | null)?.address;
  if (!address || typeof address !== "object" || String(address.country_code ?? "").toLowerCase() !== "jp") return null;
  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const v = String(address[k] ?? "").trim();
      if (v) return v;
    }
    return "";
  };
  const city = pick("city", "town", "village", "municipality", "county");
  const ward = pick("city_district", "borough", "district", "ward");
  const fine = pick("neighbourhood", "quarter", "suburb", "hamlet", "city_block");
  const wardPart = /区$/u.test(ward) ? ward : "";
  const finePart = fine && fine !== city && fine !== ward ? fine : "";
  const label = finePart ? (wardPart && !finePart.startsWith(wardPart) ? wardPart + finePart : finePart) : "";
  const composed = label ? label : wardPart && /市$/u.test(city) && !wardPart.startsWith(city) ? city + wardPart : "";
  if (!composed) return null;
  return resolveSafePublicAreaLabel({ municipality: composed, prefecture: address.state });
}

export async function resolveAreaLabelByCoordinates(
  latitude: unknown,
  longitude: unknown,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500
): Promise<string | null> {
  if (latitude === null || latitude === undefined || latitude === "" || longitude === null || longitude === undefined || longitude === "") return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  // 公開セル（blurLocation）と同じ丸めで小数2桁に揃える。
  const latCell = Math.round(lat * 100) / 100;
  const lngCell = Math.round(lng * 100) / 100;
  try {
    const response = await fetchImpl(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=16&accept-language=ja&lat=${latCell.toFixed(2)}&lon=${lngCell.toFixed(2)}`,
      { headers: { "user-agent": "zukan-area-label/1.0" }, signal: AbortSignal.timeout(timeoutMs) }
    );
    if (!response.ok) return null;
    return ownerAreaLabelFromNominatim(await response.json());
  } catch {
    return null;
  }
}

export async function backfillOwnerAreaLabels(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  options: { rowLimit?: number; cellLimit?: number } = {}
): Promise<{ scanned: number; inserted: number; replaced: number }> {
  const rowLimit = options.rowLimit ?? 60;
  const cellLimit = options.cellLimit ?? 4;
  try {
    const found = await env.OBS_DB.prepare(`${OWNER_AREA_BACKFILL_SQL} LIMIT ?1`).bind(rowLimit).all<OwnerAreaBackfillRow>();
    const rows = found.results ?? [];
    const byCell = new Map<string, OwnerAreaBackfillRow[]>();
    for (const row of rows) {
      if (!ownerAreaRowIsPublicSafe(row)) continue;
      const key = ownerAreaCellKey(row);
      if (!key) continue;
      const list = byCell.get(key) ?? [];
      list.push(row);
      byCell.set(key, list);
    }
    let inserted = 0;
    let looked = 0;
    for (const [key, list] of byCell) {
      if (looked >= cellLimit) break;
      looked += 1;
      const [lat, lng] = key.split(",");
      const label = await resolveAreaLabelByCoordinates(lat, lng, fetchImpl);
      if (!label) continue;
      for (const row of list) {
        await env.OBS_DB.prepare(
          "INSERT OR IGNORE INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)"
        ).bind(row.observation_id, label).run();
        inserted += 1;
      }
    }
    let replaced = 0;
    const coarse = await env.OBS_DB.prepare(`${OWNER_AREA_COARSE_SQL} LIMIT ?1`).bind(rowLimit).all<OwnerAreaBackfillRow & { label: string }>();
    const coarseByCell = new Map<string, Array<OwnerAreaBackfillRow & { label: string }>>();
    for (const row of coarse.results ?? []) {
      if (!ownerAreaRowIsPublicSafe(row)) continue;
      const key = ownerAreaCellKey(row);
      if (!key) continue;
      const list = coarseByCell.get(key) ?? [];
      list.push(row);
      coarseByCell.set(key, list);
    }
    for (const [key, list] of coarseByCell) {
      if (looked >= cellLimit * 2) break;
      looked += 1;
      const [lat, lng] = key.split(",");
      const label = await resolveAreaLabelByCoordinates(lat, lng, fetchImpl);
      if (!label) continue;
      for (const row of list) {
        await env.OBS_DB.prepare(
          "UPDATE owner_area_label_cache SET label = ?2, updated_at = CURRENT_TIMESTAMP WHERE observation_id = ?1 AND label = ?3"
        ).bind(row.observation_id, label, row.label).run();
        replaced += 1;
      }
    }
    return { scanned: rows.length, inserted, replaced };
  } catch {
    return { scanned: 0, inserted: 0, replaced: 0 };
  }
}

export type OwnerAreaLabelSaveContext = boolean | string | {
  isPublic?: boolean;
  visibility?: string | null;
  publicCell?: string | null;
};

const ownerAreaSaveIsPublic = (
  input: { visibility?: unknown },
  context: OwnerAreaLabelSaveContext | undefined
): boolean => {
  if (typeof context === "boolean") return context;
  if (typeof context === "string") return context === "public";
  if (context && typeof context === "object") {
    if (typeof context.isPublic === "boolean") return context.isPublic;
    if (typeof context.visibility === "string") return context.visibility === "public";
  }
  // 呼び出し側が公開可否を渡し忘れた場合は送信しない（fail-closed）。
  return input.visibility === "public";
};

/**
 * 保存時のラベル。入力由来の市区町村ラベルを優先し、座標での外部解決は
 * 保存される記録が公開になるときだけ行う。非公開レコードは外部送信しない。
 * 第2引数は従来どおり fetch だが、公開可否だけを渡す短縮形も受け付ける。
 */
export async function ownerAreaLabelForSave(
  input: { municipality?: unknown; prefecture?: unknown; latitude?: unknown; longitude?: unknown; visibility?: unknown },
  fetchOrContext: typeof fetch | OwnerAreaLabelSaveContext = fetch,
  maybeContext?: OwnerAreaLabelSaveContext
): Promise<string | null> {
  const fetchImpl: typeof fetch = typeof fetchOrContext === "function" ? fetchOrContext : fetch;
  const context = typeof fetchOrContext === "function" ? maybeContext : fetchOrContext;
  const fromInput = ownerAreaLabelFromInput(input);
  if (fromInput) return fromInput;
  if (!ownerAreaSaveIsPublic(input, context)) return null;
  const cellText = context && typeof context === "object" ? context.publicCell : null;
  const cell = parsePublicCellCenter(cellText);
  if (!cell) return null;
  return await resolveAreaLabelByCoordinates(cell.lat, cell.lng, fetchImpl);
}
