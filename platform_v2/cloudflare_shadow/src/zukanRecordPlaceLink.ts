import {
  bboxAreaHa,
  decideRecordPlaceMembership,
  type MembershipBoundary,
  type PlaceGeometry,
} from "../../src/services/placeDomain";

type D1DatabaseLike = {
  prepare: (sql: string) => {
    bind: (...values: Array<string | number | null>) => {
      first: <T>() => Promise<T | null>;
      all: <T>() => Promise<{ results: T[] }>;
    };
  };
};

export type RecordPlaceLink = {
  placeId: string;
  name: string;
};

type BoundaryRow = {
  place_id: string;
  boundary_geojson: string | null;
  confidence: number | null;
  precision_kind: string | null;
  bbox_west: number | null;
  bbox_south: number | null;
  bbox_east: number | null;
  bbox_north: number | null;
  canonical_name: string | null;
};

function parseGeometry(value: string | null): PlaceGeometry | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { type?: unknown; coordinates?: unknown };
    if ((parsed.type !== "Polygon" && parsed.type !== "MultiPolygon") || !Array.isArray(parsed.coordinates)) {
      return null;
    }
    return { type: parsed.type, coordinates: parsed.coordinates };
  } catch {
    return null;
  }
}

function toBoundary(row: BoundaryRow): MembershipBoundary | null {
  const geometry = parseGeometry(row.boundary_geojson);
  if (!geometry) return null;
  const box = [row.bbox_west, row.bbox_south, row.bbox_east, row.bbox_north].every(
    (value) => typeof value === "number" && Number.isFinite(value),
  )
    ? { west: row.bbox_west!, south: row.bbox_south!, east: row.bbox_east!, north: row.bbox_north! }
    : null;
  return {
    placeId: row.place_id,
    geometry,
    confidence: typeof row.confidence === "number" && Number.isFinite(row.confidence) ? row.confidence : 0.5,
    precision: row.precision_kind === "exact" ? "exact" : "approximate",
    areaHa: box ? bboxAreaHa(box) : null,
  };
}

export async function resolveRecordPlaceLink(
  db: D1DatabaseLike,
  recordId: string,
): Promise<RecordPlaceLink | null> {
  try {
    const coords = await db
      .prepare("SELECT exact_lat, exact_lng FROM observations WHERE observation_id = ?1 LIMIT 1")
      .bind(recordId)
      .first<{ exact_lat: number | null; exact_lng: number | null }>();
    const lat = coords?.exact_lat;
    const lng = coords?.exact_lng;
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }
    const candidates = await db
      .prepare(
        `SELECT b.place_id, b.boundary_geojson, b.confidence, b.precision_kind,
                b.bbox_west, b.bbox_south, b.bbox_east, b.bbox_north, p.canonical_name
           FROM place_boundaries b
           JOIN places p ON p.place_id = b.place_id
          WHERE b.is_primary = 1
            AND b.valid_to IS NULL
            AND b.superseded_by_boundary_id IS NULL
            AND b.validation_state IN ('valid', 'verified')
            AND p.public_profile_status = 'published'
            AND p.superseded_by_place_id IS NULL
            AND b.bbox_west <= ?2 AND b.bbox_east >= ?2
            AND b.bbox_south <= ?1 AND b.bbox_north >= ?1`,
      )
      .bind(lat, lng)
      .all<BoundaryRow>();
    const boundaries = candidates.results
      .map(toBoundary)
      .filter((boundary): boundary is MembershipBoundary => boundary !== null);
    if (boundaries.length === 0) return null;
    const decisions = decideRecordPlaceMembership({
      point: { lat, lng },
      uncertaintyM: null,
      boundaries,
    });
    const winner = decisions.find((decision) => decision.primary && decision.state === "confirmed");
    if (!winner) return null;
    const row = candidates.results.find((candidate) => candidate.place_id === winner.placeId);
    const name = row?.canonical_name?.trim();
    if (!name) return null;
    return { placeId: winner.placeId, name };
  } catch {
    return null;
  }
}
