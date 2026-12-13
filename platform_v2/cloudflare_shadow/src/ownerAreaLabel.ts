import type { Env } from "./core/env";
import { normalizeSafePublicAreaLabelCandidate, resolveSafePublicAreaLabel } from "./publicAreaLabel";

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

export const OWNER_AREA_BACKFILL_SQL = `SELECT o.observation_id, o.public_cell, ROUND(o.exact_lat, 2) AS lat2, ROUND(o.exact_lng, 2) AS lng2
FROM observations o
WHERE (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
  AND o.exact_lat IS NOT NULL AND o.exact_lng IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM owner_area_label_cache c WHERE c.observation_id = o.observation_id)
  AND NOT EXISTS (SELECT 1 FROM area_label_backfill_state s WHERE s.observation_id = o.observation_id AND s.status = 'excluded')
ORDER BY o.observation_id`;

export const OWNER_AREA_COARSE_SQL = `SELECT o.observation_id, o.public_cell, ROUND(o.exact_lat, 2) AS lat2, ROUND(o.exact_lng, 2) AS lng2, c.label AS label
FROM owner_area_label_cache c
JOIN observations o ON o.observation_id = c.observation_id
WHERE (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
  AND o.exact_lat IS NOT NULL AND o.exact_lng IS NOT NULL
  AND (c.label LIKE '%市' OR c.label LIKE '%区' OR c.label LIKE '%町' OR c.label LIKE '%村')
  AND LENGTH(c.label) <= 6 AND c.label NOT LIKE '%丁目%'
  AND NOT EXISTS (SELECT 1 FROM area_label_backfill_state s WHERE s.observation_id = o.observation_id AND s.status = 'excluded')
ORDER BY o.observation_id`;

export type OwnerAreaBackfillRow = { observation_id: string; public_cell: string | null; lat2: number | null; lng2: number | null };

export function ownerAreaCellKey(row: OwnerAreaBackfillRow): string | null {
  const m = /^(?:cell:)?(-?\d{1,3}\.\d{1,2}),(-?\d{1,3}\.\d{1,2})$/u.exec((row.public_cell ?? "").trim());
  if (m) return `${Number(m[1]).toFixed(2)},${Number(m[2]).toFixed(2)}`;
  if (row.lat2 !== null && row.lng2 !== null && Number.isFinite(row.lat2) && Number.isFinite(row.lng2)) return `${row.lat2.toFixed(2)},${row.lng2.toFixed(2)}`;
  return null;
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
  try {
    const response = await fetchImpl(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=16&accept-language=ja&lat=${lat.toFixed(3)}&lon=${lng.toFixed(3)}`,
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

export async function ownerAreaLabelForSave(
  input: { municipality?: unknown; prefecture?: unknown; latitude?: unknown; longitude?: unknown },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  return ownerAreaLabelFromInput(input) ?? (await resolveAreaLabelByCoordinates(input.latitude, input.longitude, fetchImpl));
}
