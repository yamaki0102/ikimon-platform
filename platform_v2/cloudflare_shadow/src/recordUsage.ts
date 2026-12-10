import type { Env } from "./core/env";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { NEUTRAL_TAXON_FALLBACK_JA } from "./taxonNameResolver";

export type RecordEstimateUse = {
  placeId: string;
  placeName: string | null;
  cellId: string;
  countedAt: string;
};

export type RecordGbifEdition = {
  editionId: string;
  builtAt: string;
};

export type RecordUsage = {
  recordId: string;
  estimateUses: RecordEstimateUse[];
  gbifEditions: RecordGbifEdition[];
};

export type RecordUsageDeps = {
  eligible: (recordIds: string[]) => Promise<Set<string>>;
  estimateUses: (recordId: string) => Promise<RecordEstimateUse[]>;
  gbifEditions: (recordId: string) => Promise<RecordGbifEdition[]>;
};

export type PlaceUsageRow = {
  recordId: string;
  countedAt: string;
  cellCount: number;
  observedAt: string;
};

export type PlaceUsageItem = {
  recordId: string;
  countedAt: string;
  cellCount: number;
  title: string;
  thumbnailUrl: string | null;
  href: string;
};

export type PlaceUsage = {
  placeId: string;
  uses: PlaceUsageItem[];
};

export type PlaceUsageDeps = {
  eligible: (recordIds: string[]) => Promise<Set<string>>;
  rows: (placeId: string) => Promise<PlaceUsageRow[]>;
  names: (
    items: Array<{ observationId: string }>,
  ) => Promise<Map<string, { effectiveTaxonLabel: string | null; displayName: string; isAwaitingId: boolean }>>;
  photoUrls: (ids: string[]) => Promise<Map<string, string | null>>;
  recordTitles: (recordId: string) => Promise<{ customTitle: string | null; signboardTitle: string | null }>;
};

export const PLACE_USAGE_DEFAULT_LIMIT = 20;

const MAX_QUERY_BINDINGS = 80;

const orderPlaceUsageRows = (a: PlaceUsageRow, b: PlaceUsageRow): number =>
  b.countedAt.localeCompare(a.countedAt) || a.recordId.localeCompare(b.recordId);

const normalizeDisplayName = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return !trimmed || trimmed === NEUTRAL_TAXON_FALLBACK_JA ? null : trimmed;
};

const dateFormTitle = (observedAt: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(observedAt);
  return match ? `${Number(match[2])}月${Number(match[3])}日の記録` : "記録";
};

export async function readRecordUsage(deps: RecordUsageDeps, recordId: string): Promise<RecordUsage> {
  const eligible = await deps.eligible([recordId]);
  if (!eligible.has(recordId)) return { recordId, estimateUses: [], gbifEditions: [] };
  const [estimateUses, gbifEditions] = await Promise.all([
    deps.estimateUses(recordId),
    deps.gbifEditions(recordId),
  ]);
  return { recordId, estimateUses, gbifEditions };
}

export async function readPlaceUsage(
  deps: PlaceUsageDeps,
  placeId: string,
  limit: number = PLACE_USAGE_DEFAULT_LIMIT,
): Promise<PlaceUsage> {
  const rows = (await deps.rows(placeId)).sort(orderPlaceUsageRows);
  if (rows.length === 0) return { placeId, uses: [] };
  const eligible = await deps.eligible(rows.map((row) => row.recordId));
  const page = rows.filter((row) => eligible.has(row.recordId)).slice(0, limit);
  if (page.length === 0) return { placeId, uses: [] };
  const ids = page.map((row) => row.recordId);
  const [nameMap, photoMap, titlePairs] = await Promise.all([
    deps.names(page.map((row) => ({ observationId: row.recordId }))),
    deps.photoUrls(ids),
    Promise.all(page.map(async (row) => [row.recordId, await deps.recordTitles(row.recordId)] as const)),
  ]);
  const titleMap = new Map(titlePairs);
  const uses = page.map((row): PlaceUsageItem => {
    const name = nameMap.get(row.recordId);
    const titles = titleMap.get(row.recordId);
    const customTitle = (titles?.customTitle ?? "").trim() || null;
    const effectiveTaxonLabel = name?.effectiveTaxonLabel ?? null;
    const signboardTitle = (titles?.signboardTitle ?? "").trim() || null;
    const displayName = normalizeDisplayName(name?.displayName);
    const title = customTitle ?? effectiveTaxonLabel ?? signboardTitle ?? displayName ?? dateFormTitle(row.observedAt);
    return {
      recordId: row.recordId,
      countedAt: row.countedAt,
      cellCount: row.cellCount,
      title,
      thumbnailUrl: photoMap.get(row.recordId) ?? null,
      href: `/ja/observations/${row.recordId}`,
    };
  });
  return { placeId, uses };
}

export async function loadPublicEligibleRecordIds(
  db: Env["OBS_DB"],
  recordIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (recordIds.length === 0) return out;
  try {
    for (let start = 0; start < recordIds.length; start += MAX_QUERY_BINDINGS) {
      const chunk = recordIds.slice(start, start + MAX_QUERY_BINDINGS);
      const rows =
        (
          await db
            .prepare(
              `SELECT o.observation_id AS record_id
                 FROM observations o
                WHERE o.observation_id IN (${chunk.map(() => "?").join(", ")})
                  AND ${publicReadmodelGateSql("o")}
                  AND COALESCE(o.emergency_hidden, 0) = 0`,
            )
            .bind(...chunk)
            .all<{ record_id: string }>()
        ).results ?? [];
      for (const row of rows) out.add(String(row.record_id));
    }
  } catch {
    return out;
  }
  return out;
}

export async function loadRecordEstimateUses(
  db: Env["OBS_DB"],
  recordId: string,
): Promise<RecordEstimateUse[]> {
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT c.place_id AS place_id, p.canonical_name AS place_name,
                    r.cell_id AS cell_id, r.counted_at AS counted_at
               FROM place_estimate_cell_records r
               JOIN place_estimate_cells c ON c.cell_id = r.cell_id
               JOIN places p ON p.place_id = c.place_id
              WHERE r.record_id = ?
              ORDER BY r.counted_at DESC, r.cell_id ASC`,
          )
          .bind(recordId)
          .all<{ place_id: string; place_name: string | null; cell_id: string; counted_at: string }>()
      ).results ?? [];
    return rows.map((row) => ({
      placeId: String(row.place_id),
      placeName: row.place_name === null || row.place_name === undefined ? null : String(row.place_name),
      cellId: String(row.cell_id),
      countedAt: String(row.counted_at ?? ""),
    }));
  } catch {
    return [];
  }
}

export async function loadRecordGbifEditions(
  db: Env["OBS_DB"],
  recordId: string,
): Promise<RecordGbifEdition[]> {
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT e.edition_id AS edition_id, e.built_at AS built_at
               FROM gbif_edition_members m
               JOIN gbif_editions e ON e.edition_id = m.edition_id
              WHERE m.occurrence_id = ?
              ORDER BY e.built_at DESC, e.edition_id ASC`,
          )
          .bind(`occ:${recordId}:0`)
          .all<{ edition_id: string; built_at: string }>()
      ).results ?? [];
    return rows.map((row) => ({
      editionId: String(row.edition_id),
      builtAt: String(row.built_at ?? ""),
    }));
  } catch {
    return [];
  }
}

export async function loadPlaceUsageRows(db: Env["OBS_DB"], placeId: string): Promise<PlaceUsageRow[]> {
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT rec.record_id AS record_id,
                    MAX(rec.counted_at) AS counted_at,
                    COUNT(DISTINCT rec.cell_id) AS cell_count,
                    MAX(o.observed_at) AS observed_at
               FROM place_estimate_cell_records rec
               JOIN place_estimate_cells c ON c.cell_id = rec.cell_id
               LEFT JOIN observations o ON o.observation_id = rec.record_id
              WHERE c.place_id = ?
              GROUP BY rec.record_id
              ORDER BY counted_at DESC, rec.record_id ASC`,
          )
          .bind(placeId)
          .all<{ record_id: string; counted_at: string; cell_count: number; observed_at: string | null }>()
      ).results ?? [];
    return rows.map((row) => ({
      recordId: String(row.record_id),
      countedAt: String(row.counted_at ?? ""),
      cellCount: Number(row.cell_count ?? 0),
      observedAt: String(row.observed_at ?? ""),
    }));
  } catch {
    return [];
  }
}
