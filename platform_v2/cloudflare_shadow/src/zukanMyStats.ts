import type { Env } from "./core/env";
import { json } from "./core/http";
import { isWeakTaxonLabel } from "./taxonNameResolver";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

type MonthCount = { month: string; count: number };
type PlaceCount = { place: string; count: number };

type OwnStatsTotalsRow = {
  total_records?: number | null;
  places_count?: number | null;
};

type MonthRow = { month?: string | null; record_count?: number | null };
type PlaceRow = { place?: string | null; record_count?: number | null };

const TOP_PLACES_LIMIT = 5;

function toCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function monthLabelUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function lastTwelveMonthLabels(now: Date): string[] {
  const labels: string[] = [];
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth();
  for (let offset = 11; offset >= 0; offset -= 1) {
    labels.push(monthLabelUtc(new Date(Date.UTC(year, monthIndex - offset, 1))));
  }
  return labels;
}

function normalizeMonthRows(rows: ReadonlyArray<MonthRow>): MonthCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const month = typeof row.month === "string" ? row.month.trim() : "";
    if (!month) continue;
    counts.set(month, toCount(row.record_count));
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, count]) => ({ month, count }));
}

function normalizePlaceRows(rows: ReadonlyArray<PlaceRow>): PlaceCount[] {
  const out: PlaceCount[] = [];
  for (const row of rows) {
    const place = typeof row.place === "string" ? row.place.trim() : "";
    if (!place) continue;
    out.push({ place, count: toCount(row.record_count) });
  }
  return out;
}

async function queryOwnStats(userId: string, db: Env["OBS_DB"], now: Date) {
  const totalsPromise = db
    .prepare(
      `SELECT COUNT(*) AS total_records,
              COUNT(DISTINCT CASE
                WHEN TRIM(COALESCE(NULLIF(TRIM(o.public_area_label), ''), NULLIF(TRIM(c.label), ''))) <> ''
                THEN TRIM(COALESCE(NULLIF(TRIM(o.public_area_label), ''), NULLIF(TRIM(c.label), '')))
              END) AS places_count
         FROM observations o
         LEFT JOIN owner_area_label_cache c ON c.observation_id = o.observation_id
        WHERE o.owner_user_id = ?`
    )
    .bind(userId)
    .first<OwnStatsTotalsRow>();

  const speciesPromise = db
    .prepare(
      `SELECT DISTINCT TRIM(COALESCE(NULLIF(TRIM(c.accepted_name), ''), c.proposed_name)) AS name
         FROM record_observations ro
         JOIN observation_identification_claims c
           ON c.observation_id = ro.observation_id
          AND c.identification_id = ro.accepted_identification_id
        WHERE ro.owner_user_id = ?
          AND ro.lifecycle_status = 'active'
          AND ro.accepted_identification_id IS NOT NULL
          AND (ro.assertion_status = 'human_asserted' OR ro.verification_status = 'owner_confirmed')
          AND c.claim_status = 'accepted'
          AND c.decided_by_actor_kind IN ('owner', 'community_member', 'curator')
          AND c.decided_by_actor_id IS NOT NULL
          AND c.decided_at IS NOT NULL
          AND COALESCE(NULLIF(TRIM(c.accepted_name), ''), TRIM(c.proposed_name)) <> ''`
    )
    .bind(userId)
    .all<{ name?: string | null }>();

  const monthlyPromise = db
    .prepare(
      `SELECT substr(observed_at, 1, 7) AS month, COUNT(*) AS record_count
         FROM observations
        WHERE owner_user_id = ?
          AND length(COALESCE(observed_at, '')) >= 7
        GROUP BY month
        ORDER BY month ASC`
    )
    .bind(userId)
    .all<MonthRow>();

  const topPlacesPromise = db
    .prepare(
      `SELECT TRIM(COALESCE(NULLIF(TRIM(o.public_area_label), ''), NULLIF(TRIM(c.label), ''))) AS place,
              COUNT(*) AS record_count
         FROM observations o
         LEFT JOIN owner_area_label_cache c ON c.observation_id = o.observation_id
        WHERE o.owner_user_id = ?
          AND COALESCE(NULLIF(TRIM(o.public_area_label), ''), NULLIF(TRIM(c.label), '')) IS NOT NULL
        GROUP BY place
        ORDER BY record_count DESC, place ASC
        LIMIT ?`
    )
    .bind(userId, TOP_PLACES_LIMIT)
    .all<PlaceRow>();

  const [totals, speciesRows, monthlyRows, placeRows] = await Promise.all([
    totalsPromise,
    speciesPromise,
    monthlyPromise,
    topPlacesPromise,
  ]);

  const species = new Set<string>();
  for (const row of speciesRows.results ?? []) {
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (name && !isWeakTaxonLabel(name)) species.add(name);
  }

  const monthlyAll = normalizeMonthRows(monthlyRows.results ?? []);
  const monthlyMap = new Map(monthlyAll.map((item) => [item.month, item.count]));
  const monthlyLast12 = lastTwelveMonthLabels(now).map((month) => ({
    month,
    count: monthlyMap.get(month) ?? 0,
  }));

  return {
    totalRecords: toCount(totals?.total_records),
    speciesCount: species.size,
    placesCount: toCount(totals?.places_count),
    monthlyLast12,
    monthlyAll,
    topPlaces: normalizePlaceRows(placeRows.results ?? []),
  };
}

export async function handleMyStatsApi(
  _url: URL,
  session: SessionLike,
  db: Env["OBS_DB"],
  options?: { now?: Date }
): Promise<Response> {
  if (!session?.userId) {
    return json({ ok: false, error: "unauthorized" }, 401, { "cache-control": "no-store" });
  }
  const stats = await queryOwnStats(session.userId, db, options?.now ?? new Date());
  return json({ ok: true, ...stats }, 200, { "cache-control": "no-store" });
}
