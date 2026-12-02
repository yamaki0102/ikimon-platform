import { loadLegacyImportNames, type LegacyImportName } from "./legacyImportNames";

const WEAK_TAXON_LABELS = new Set([
  "unidentified",
  "unknown",
  "unknown_subject",
  "unknown subject",
  "unknown-subject",
  "unclassified",
  "unspecified",
  "unresolved",
  "awaiting id",
  "同定待ち",
  "名前待ち",
  "名前なし",
  "未同定",
  "不明",
]);

export const NEUTRAL_TAXON_FALLBACK_JA = "自然の記録";

export function isWeakTaxonLabel(label: string | null | undefined): boolean {
  const text = (label ?? "").trim().toLowerCase();
  return !text || WEAK_TAXON_LABELS.has(text);
}

export interface UnifiedTaxonNameInput {
  readmodelTaxonLabel?: string | null;
  observationTaxonLabel?: string | null;
  proposedName?: string | null;
  vernacularName?: string | null;
  scientificName?: string | null;
  aiCandidateLabel?: string | null;
  fallbackLabel?: string;
}

export interface UnifiedTaxonNameResult {
  effectiveTaxonLabel: string | null;
  displayName: string;
  isAwaitingId: boolean;
}

/**
 * Single source of truth for resolving an observation's display taxon name across
 * the Map API, Observation Detail Page, and Records List.
 * Never emits "名前待ち" as a user-facing fallback.
 */
export function resolveUnifiedTaxonName(input: UnifiedTaxonNameInput): UnifiedTaxonNameResult {
  const confirmedCandidates = [
    input.readmodelTaxonLabel,
    input.observationTaxonLabel,
    input.proposedName,
    input.vernacularName,
    input.scientificName,
  ];
  let effectiveTaxonLabel: string | null = null;
  for (const candidate of confirmedCandidates) {
    if (!isWeakTaxonLabel(candidate)) {
      effectiveTaxonLabel = candidate!.trim();
      break;
    }
  }
  const isAwaitingId = isWeakTaxonLabel(effectiveTaxonLabel);
  const aiLabel = !isWeakTaxonLabel(input.aiCandidateLabel) ? input.aiCandidateLabel!.trim() : null;
  const fallback = !isWeakTaxonLabel(input.fallbackLabel)
    ? input.fallbackLabel!.trim()
    : NEUTRAL_TAXON_FALLBACK_JA;
  const displayName = !isAwaitingId
    ? effectiveTaxonLabel!
    : aiLabel ?? fallback;
  return {
    effectiveTaxonLabel,
    displayName,
    isAwaitingId,
  };
}

export function publicTaxonDisplayName(
  label: string | null | undefined,
  aiCandidateLabel?: string | null,
  fallbackLabel = NEUTRAL_TAXON_FALLBACK_JA
): string {
  return resolveUnifiedTaxonName({
    readmodelTaxonLabel: label,
    aiCandidateLabel,
    fallbackLabel,
  }).displayName;
}

type ResolverDb = {
  prepare(query: string): {
    bind(...values: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
};

export interface BatchTaxonNameItem {
  observationId: string;
  readmodelTaxonLabel?: string | null;
  observationTaxonLabel?: string | null;
  aiCandidateLabel?: string | null;
}

export interface BatchTaxonNameOptions {
  includeAiCandidate?: boolean;
  fallbackLabel?: string;
}

const RESOLVER_CHUNK = 45;

async function safeQueryAll<T>(db: ResolverDb, sql: string, binds: readonly unknown[]): Promise<T[]> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return [];
  }
}

export async function resolveTaxonNamesForObservations(
  db: ResolverDb,
  items: ReadonlyArray<BatchTaxonNameItem>,
  options: BatchTaxonNameOptions = {}
): Promise<Map<string, UnifiedTaxonNameResult>> {
  const out = new Map<string, UnifiedTaxonNameResult>();
  if (items.length === 0) return out;

  const includeAiCandidate = options.includeAiCandidate !== false;
  const fallbackLabel = options.fallbackLabel ?? NEUTRAL_TAXON_FALLBACK_JA;
  const weakIds: string[] = [];
  const seenWeak = new Set<string>();

  for (const item of items) {
    if (isWeakTaxonLabel(item.readmodelTaxonLabel) && isWeakTaxonLabel(item.observationTaxonLabel)) {
      if (item.observationId && !seenWeak.has(item.observationId)) {
        seenWeak.add(item.observationId);
        weakIds.push(item.observationId);
      }
    }
  }

  const obsLabels = new Map<string, string>();
  const proposedNames = new Map<string, string>();
  const aiLabels = new Map<string, string>();
  let importNames = new Map<string, LegacyImportName>();

  if (weakIds.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < weakIds.length; i += RESOLVER_CHUNK) {
      chunks.push(weakIds.slice(i, i + RESOLVER_CHUNK));
    }

    const [obsRows, idRows, aiRows, loadedImports] = await Promise.all([
      Promise.all(
        chunks.map((chunk) =>
          safeQueryAll<{ observation_id: string; taxon_label: string | null }>(
            db,
            `SELECT observation_id, taxon_label
               FROM observations
              WHERE observation_id IN (${chunk.map(() => "?").join(",")})`,
            chunk
          )
        )
      ),
      Promise.all(
        chunks.map((chunk) => {
          const occBinds = chunk.flatMap((id) => [`occ:${id}:0`, id]);
          return safeQueryAll<{ occurrence_id: string; proposed_name: string | null }>(
            db,
            `SELECT occurrence_id, proposed_name
               FROM observation_identifications
              WHERE occurrence_id IN (${occBinds.map(() => "?").join(",")})
                AND is_current = 1
                AND COALESCE(stance, 'propose') <> 'disagree'
              ORDER BY updated_at DESC, created_at DESC`,
            occBinds
          );
        })
      ),
      includeAiCandidate
        ? Promise.all(
            chunks.map((chunk) => {
              const occIds = chunk.map((id) => `occ:${id}:0`);
              return safeQueryAll<{ occurrence_id: string; ai_label: string | null }>(
                db,
                `SELECT occurrence_id, COALESCE(candidate_vernacular_name, candidate_scientific_name, ai_recommended_taxon_name) AS ai_label
                   FROM observation_ai_review_targets
                  WHERE occurrence_id IN (${occIds.map(() => "?").join(",")})`,
                occIds
              );
            })
          )
        : Promise.resolve([] as Array<Array<{ occurrence_id: string; ai_label: string | null }>>),
      loadLegacyImportNames(db, weakIds).catch(() => new Map<string, LegacyImportName>()),
    ]);

    for (const row of obsRows.flat()) {
      if (row?.observation_id && !isWeakTaxonLabel(row.taxon_label) && !obsLabels.has(row.observation_id)) {
        obsLabels.set(row.observation_id, row.taxon_label!.trim());
      }
    }
    for (const row of idRows.flat()) {
      const obsId = row?.occurrence_id?.replace(/^occ:/, "").replace(/:0$/, "");
      if (obsId && !isWeakTaxonLabel(row.proposed_name) && !proposedNames.has(obsId)) {
        proposedNames.set(obsId, row.proposed_name!.trim());
      }
    }
    for (const row of aiRows.flat()) {
      const obsId = row?.occurrence_id?.replace(/^occ:/, "").replace(/:0$/, "");
      if (obsId && !isWeakTaxonLabel(row.ai_label) && !aiLabels.has(obsId)) {
        aiLabels.set(obsId, row.ai_label!.trim());
      }
    }
    importNames = loadedImports;
  }

  for (const item of items) {
    const legacy = importNames.get(item.observationId);
    const resolved = resolveUnifiedTaxonName({
      readmodelTaxonLabel: item.readmodelTaxonLabel,
      observationTaxonLabel: item.observationTaxonLabel ?? obsLabels.get(item.observationId),
      proposedName: proposedNames.get(item.observationId),
      vernacularName: legacy?.vernacularName,
      scientificName: legacy?.scientificName,
      aiCandidateLabel: !isWeakTaxonLabel(item.aiCandidateLabel)
        ? item.aiCandidateLabel
        : aiLabels.get(item.observationId),
      fallbackLabel,
    });
    out.set(item.observationId, resolved);
  }
  return out;
}
