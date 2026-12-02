import { classifyInvasive } from "./mapInvasive";
import { pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";
import { loadPlaceBoundaries, placeBoundaryPolygons, type PlaceBoundaryGeometry } from "./placeBoundary";
import { isWeakTaxonLabel, resolveUnifiedTaxonName } from "./taxonNameResolver";
import { publicReadmodelGateSql } from "./publicSafetyGate";

export const DEFAULT_GREEN_TARGET_SIZE = 64;
export const DEFAULT_EXG_THRESHOLD = 20;
const JST_OFFSET_MS = 9 * 3600 * 1000;
const SPATIAL_CANDIDATE_LIMIT = 800;
const CHUNK_SIZE = 80;

export type RgbaImageLike = {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array | readonly number[];
};

export type GreenRatioResult = {
  greenRatio: number | null;
  greenPixels: number;
  sampledPixels: number;
  downscaledWidth: number;
  downscaledHeight: number;
};

/**
 * Downscales an RGBA image and computes the ratio of pixels matching green vegetation via Excess Green (2G - R - B).
 */
export function computeGreenPixelRatio(
  image: RgbaImageLike,
  options?: { targetSize?: number; exgThreshold?: number; minAlpha?: number },
): GreenRatioResult {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { greenRatio: null, greenPixels: 0, sampledPixels: 0, downscaledWidth: 0, downscaledHeight: 0 };
  }
  const targetSize = Math.max(1, Math.floor(options?.targetSize ?? DEFAULT_GREEN_TARGET_SIZE));
  const exgThreshold = options?.exgThreshold ?? DEFAULT_EXG_THRESHOLD;
  const minAlpha = options?.minAlpha ?? 128;

  const maxDim = Math.max(width, height);
  const scale = maxDim > targetSize ? targetSize / maxDim : 1;
  const downscaledWidth = Math.max(1, Math.round(width * scale));
  const downscaledHeight = Math.max(1, Math.round(height * scale));

  let greenPixels = 0;
  let sampledPixels = 0;

  for (let y = 0; y < downscaledHeight; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / downscaledHeight));
    for (let x = 0; x < downscaledWidth; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / downscaledWidth));
      const idx = (sy * width + sx) * 4;
      const r = data[idx] ?? 0;
      const g = data[idx + 1] ?? 0;
      const b = data[idx + 2] ?? 0;
      const a = data[idx + 3] ?? 0;
      if (a < minAlpha) continue;
      sampledPixels += 1;
      const exg = 2 * g - r - b;
      if (g > r && g > b && exg >= exgThreshold) {
        greenPixels += 1;
      }
    }
  }

  return {
    greenRatio: sampledPixels > 0 ? Math.round((greenPixels / sampledPixels) * 10000) / 10000 : null,
    greenPixels,
    sampledPixels,
    downscaledWidth,
    downscaledHeight,
  };
}

export type SpeciesOrigin = "native" | "invasive" | "unknown";

/**
 * Classifies a taxon name using existing invasive lists and optional explicit origin facts; returns "unknown" when uncatalogued.
 */
export function classifySpeciesOrigin(
  taxonName: string,
  knownOrigins?: ReadonlyMap<string, "native" | "invasive">,
  invasiveNames?: ReadonlySet<string>,
): SpeciesOrigin {
  const normalized = taxonName.normalize("NFKC").trim();
  if (!normalized) return "unknown";
  const direct = knownOrigins?.get(normalized);
  if (direct === "native" || direct === "invasive") return direct;
  if (classifyInvasive(normalized) !== null || invasiveNames?.has(normalized)) return "invasive";
  return "unknown";
}

export function toJstMonthKey(observedAt: string): string | null {
  const ms = Date.parse(observedAt);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + JST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export type PlaceNatureObservationInput = {
  observationId: string;
  observedAt: string;
  taxonName: string | null;
  greenRatio?: number | null;
};

export type MonthlyNatureMetrics = {
  month: string;
  observationCount: number;
  speciesCount: number;
  nativeSpeciesCount: number;
  invasiveSpeciesCount: number;
  unknownOriginSpeciesCount: number;
  nativeRatio: number | null;
  greenSampleCount: number;
  greenRatioAvg: number | null;
  greenRatioMin: number | null;
  greenRatioMax: number | null;
};

/**
 * Aggregates unique species counts, native species ratio (excluding unknown origin from denominator), and monitoring green ratios per JST month.
 */
export function summarizeMonthlyPlaceNatureMetrics(
  rows: readonly PlaceNatureObservationInput[],
  options?: { knownOrigins?: ReadonlyMap<string, "native" | "invasive">; invasiveNames?: ReadonlySet<string> },
): MonthlyNatureMetrics[] {
  const byMonth = new Map<string, { obsIds: Set<string>; taxa: Set<string>; greens: number[] }>();
  for (const row of rows) {
    const month = toJstMonthKey(row.observedAt);
    if (!month) continue;
    let bucket = byMonth.get(month);
    if (!bucket) {
      bucket = { obsIds: new Set(), taxa: new Set(), greens: [] };
      byMonth.set(month, bucket);
    }
    bucket.obsIds.add(row.observationId);
    if (!isWeakTaxonLabel(row.taxonName)) {
      bucket.taxa.add(row.taxonName!.normalize("NFKC").trim());
    }
    if (typeof row.greenRatio === "number" && Number.isFinite(row.greenRatio) && row.greenRatio >= 0 && row.greenRatio <= 1) {
      bucket.greens.push(row.greenRatio);
    }
  }

  return [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([month, bucket]) => {
      let nativeSpeciesCount = 0;
      let invasiveSpeciesCount = 0;
      let unknownOriginSpeciesCount = 0;
      for (const name of bucket.taxa) {
        const origin = classifySpeciesOrigin(name, options?.knownOrigins, options?.invasiveNames);
        if (origin === "native") nativeSpeciesCount += 1;
        else if (origin === "invasive") invasiveSpeciesCount += 1;
        else unknownOriginSpeciesCount += 1;
      }
      const knownOriginTotal = nativeSpeciesCount + invasiveSpeciesCount;
      const nativeRatio = knownOriginTotal > 0 ? Math.round((nativeSpeciesCount / knownOriginTotal) * 10000) / 10000 : null;
      const greenSampleCount = bucket.greens.length;
      const greenSum = bucket.greens.reduce((acc, v) => acc + v, 0);
      const greenRatioAvg = greenSampleCount > 0 ? Math.round((greenSum / greenSampleCount) * 10000) / 10000 : null;
      const greenRatioMin = greenSampleCount > 0 ? Math.min(...bucket.greens) : null;
      const greenRatioMax = greenSampleCount > 0 ? Math.max(...bucket.greens) : null;
      return {
        month,
        observationCount: bucket.obsIds.size,
        speciesCount: bucket.taxa.size,
        nativeSpeciesCount,
        invasiveSpeciesCount,
        unknownOriginSpeciesCount,
        nativeRatio,
        greenSampleCount,
        greenRatioAvg,
        greenRatioMin,
        greenRatioMax,
      };
    });
}

type ReadStmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } };
export type NatureMetricsDb = { prepare(sql: string): ReadStmt };

type ObsMetricsRow = {
  observation_id: string;
  observed_at: string;
  taxon_label: string | null;
  exact_lat?: number | null;
  exact_lng?: number | null;
  green_ratio?: number | null;
};

function geometryBbox(geometry: PlaceBoundaryGeometry): { south: number; north: number; west: number; east: number } | null {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const poly of placeBoundaryPolygons(geometry)) {
    for (const ring of poly) {
      for (const p of ring) {
        const lng = Number(p[0]);
        const lat = Number(p[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        south = Math.min(south, lat);
        north = Math.max(north, lat);
        west = Math.min(west, lng);
        east = Math.max(east, lng);
      }
    }
  }
  return Number.isFinite(south) ? { south, north, west, east } : null;
}

async function readRows<T>(db: NatureMetricsDb, sql: string, ...binds: unknown[]): Promise<T[]> {
  try {
    return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[];
  } catch {
    return [];
  }
}

function resolveClaimTaxonName(claim: {
  claim_status: string | null;
  accepted_name: string | null;
  proposed_name: string | null;
  proposed_scientific_name: string | null;
}): string | null {
  const candidates = claim.claim_status === "accepted"
    ? [claim.accepted_name, claim.proposed_name, claim.proposed_scientific_name]
    : [claim.proposed_name, claim.proposed_scientific_name];
  for (const name of candidates) {
    if (!isWeakTaxonLabel(name)) return name!.trim();
  }
  return null;
}

/**
 * Loads monthly nature change metrics (species counts, native ratio, and green coverage) for an authorized place.
 */
export async function loadPlaceNatureChangeMetrics(
  db: NatureMetricsDb,
  placeId: string,
  viewerUserId: string,
): Promise<MonthlyNatureMetrics[]> {
  const [contextRows, invasiveRows, boundaries] = await Promise.all([
    readRows<ObsMetricsRow>(
      db,
      `SELECT o.observation_id, o.observed_at, o.taxon_label,
              json_extract(c.source_payload_json, '$.monitoring.greenRatio') AS green_ratio
         FROM civic_observation_contexts c
         JOIN observations o ON o.observation_id = c.visit_id
        WHERE c.field_id = ?1
          AND COALESCE(o.emergency_hidden, 0) = 0
          AND COALESCE(c.risk_lane, 'normal') = 'normal'
          AND (o.owner_user_id = ?2 OR (${publicReadmodelGateSql("o")} AND COALESCE(c.audience_scope, 'public') = 'public'))
          AND NOT EXISTS (
            SELECT 1 FROM observation_data_rights rights
             WHERE rights.visit_id = o.observation_id
               AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active'
          )
        ORDER BY o.observed_at ASC LIMIT ${SPATIAL_CANDIDATE_LIMIT}`,
      placeId,
      viewerUserId,
    ),
    readRows<{ canonical_name: string }>(
      db,
      `SELECT canonical_name FROM species_reader_layers WHERE invasive_category IS NOT NULL AND TRIM(invasive_category) <> ''`,
    ),
    loadPlaceBoundaries(db as never, [placeId]).catch(() => new Map<string, PlaceBoundaryGeometry>()),
  ]);

  const byObs = new Map<string, ObsMetricsRow>();
  for (const r of contextRows) {
    if (!byObs.has(r.observation_id)) byObs.set(r.observation_id, r);
  }

  const boundary = boundaries.get(placeId);
  const box = boundary ? geometryBbox(boundary) : null;
  if (boundary && box) {
    const spatialRows = await readRows<ObsMetricsRow>(
      db,
      `SELECT o.observation_id, o.observed_at, o.taxon_label, o.exact_lat, o.exact_lng
         FROM observations o
        WHERE COALESCE(o.emergency_hidden, 0) = 0
          AND o.exact_lat BETWEEN ?1 AND ?2 AND o.exact_lng BETWEEN ?3 AND ?4
          AND (
            o.owner_user_id = ?5
            OR (${publicReadmodelGateSql("o")} AND NOT EXISTS (
              SELECT 1 FROM civic_observation_contexts c
               WHERE c.visit_id = o.observation_id
                 AND (c.risk_lane <> 'normal' OR c.audience_scope <> 'public')
            ))
          )
          AND NOT EXISTS (
            SELECT 1 FROM observation_data_rights rights
             WHERE rights.visit_id = o.observation_id
               AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active'
          )
        ORDER BY o.observed_at ASC LIMIT ${SPATIAL_CANDIDATE_LIMIT}`,
      box.south,
      box.north,
      box.west,
      box.east,
      viewerUserId,
    );
    for (const r of spatialRows) {
      if (byObs.has(r.observation_id)) continue;
      if (typeof r.exact_lat !== "number" || typeof r.exact_lng !== "number") continue;
      if (!pointInPlaceAtlasGeometry(r.exact_lng, r.exact_lat, boundary)) continue;
      byObs.set(r.observation_id, r);
    }
  }

  const obsIds = [...byObs.keys()];
  const proposedByObs = new Map<string, string>();
  const disputedObs = new Set<string>();
  const idChunkSize = Math.max(1, Math.floor(CHUNK_SIZE / 2));
  for (let i = 0; i < obsIds.length; i += idChunkSize) {
    const part = obsIds.slice(i, i + idChunkSize);
    const keyToObsId = new Map<string, string>();
    const occKeys: string[] = [];
    for (const obsId of part) {
      const occKey = `occ:${obsId}:0`;
      keyToObsId.set(obsId, obsId);
      keyToObsId.set(occKey, obsId);
      occKeys.push(obsId, occKey);
    }
    const obsMarks = part.map(() => "?").join(",");
    const occMarks = occKeys.map(() => "?").join(",");
    const [identRows, disputeRows, claimRows] = await Promise.all([
      readRows<{ occurrence_id: string; proposed_name: string }>(
        db,
        `SELECT occurrence_id, proposed_name FROM observation_identifications WHERE occurrence_id IN (${occMarks}) AND is_current = 1`,
        ...occKeys,
      ),
      readRows<{ occurrence_id: string }>(
        db,
        `SELECT occurrence_id FROM observation_identification_disputes WHERE occurrence_id IN (${occMarks}) AND status = 'open'`,
        ...occKeys,
      ),
      readRows<{
        observation_id: string;
        claim_status: string | null;
        accepted_name: string | null;
        proposed_name: string | null;
        proposed_scientific_name: string | null;
      }>(
        db,
        `SELECT observation_id, claim_status, accepted_name, proposed_name, proposed_scientific_name
           FROM observation_identification_claims
          WHERE observation_id IN (${obsMarks})
            AND claim_status IN ('accepted', 'candidate')
            AND COALESCE(stance, 'support') IN ('support', 'alternative')
          ORDER BY CASE WHEN claim_status = 'accepted' THEN 0 ELSE 1 END, updated_at DESC, created_at DESC`,
        ...part,
      ),
    ]);
    for (const d of disputeRows) {
      disputedObs.add(keyToObsId.get(d.occurrence_id) ?? d.occurrence_id);
    }
    for (const id of identRows) {
      const obsId = keyToObsId.get(id.occurrence_id) ?? id.occurrence_id;
      if (!proposedByObs.has(obsId) && !isWeakTaxonLabel(id.proposed_name)) {
        proposedByObs.set(obsId, id.proposed_name);
      }
    }
    for (const claim of claimRows) {
      if (proposedByObs.has(claim.observation_id)) continue;
      const candidate = resolveClaimTaxonName(claim);
      if (candidate) {
        proposedByObs.set(claim.observation_id, candidate);
      }
    }
  }

  const invasiveNames = new Set(invasiveRows.map((r) => String(r.canonical_name).normalize("NFKC").trim()).filter(Boolean));
  const inputs: PlaceNatureObservationInput[] = [];
  for (const row of byObs.values()) {
    const proposedName = disputedObs.has(row.observation_id) ? null : (proposedByObs.get(row.observation_id) ?? null);
    const resolved = resolveUnifiedTaxonName({
      observationTaxonLabel: row.taxon_label,
      proposedName,
    });
    const rawGreen = typeof row.green_ratio === "number" ? row.green_ratio : Number(row.green_ratio);
    const greenRatio = row.green_ratio != null && Number.isFinite(rawGreen) && rawGreen >= 0 && rawGreen <= 1 ? rawGreen : null;
    inputs.push({
      observationId: row.observation_id,
      observedAt: row.observed_at,
      taxonName: resolved.effectiveTaxonLabel,
      greenRatio,
    });
  }

  return summarizeMonthlyPlaceNatureMetrics(inputs, { invasiveNames });
}
