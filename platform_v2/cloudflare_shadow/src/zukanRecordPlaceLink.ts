import {
  bboxAreaHa,
  distanceToPlaceBoundaryMeters,
  pointInPlaceGeometry,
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

// Same inclusion rule as the place page body (placeAtlasProfileNative):
// a record belongs to a place when its point is inside the place's
// registered boundary or within this distance of it.
const PLACE_ATLAS_GEOMETRY_BUFFER_M = 30;
const BBOX_PREFILTER_DEG = 0.0005;

type BoundaryRow = {
  place_id: string;
  boundary_geojson: string | null;
  confidence: number | null;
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

function geometryBox(geometry: PlaceGeometry): { west: number; south: number; east: number; north: number } | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (node.length >= 2 && typeof node[0] === "number" && typeof node[1] === "number") {
      west = Math.min(west, node[0]);
      east = Math.max(east, node[0]);
      south = Math.min(south, node[1]);
      north = Math.max(north, node[1]);
      return;
    }
    for (const child of node) visit(child);
  };
  visit(geometry.coordinates);
  if (!Number.isFinite(west) || !Number.isFinite(south)) return null;
  return { west, south, east, north };
}

type Candidate = {
  placeId: string;
  name: string;
  inside: boolean;
  edgeDistanceM: number;
  areaHa: number | null;
  confidence: number;
};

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
    // One boundary per place, chosen the same way the place atlas chooses
    // (primary, current, validated, newest version first). Rows without a
    // stored bbox stay candidates: the geometry itself decides.
    const rows = await db
      .prepare(
        `SELECT b.place_id, b.boundary_geojson, b.confidence,
                b.bbox_west, b.bbox_south, b.bbox_east, b.bbox_north, p.canonical_name
           FROM place_boundaries b
           JOIN places p ON p.place_id = b.place_id
          WHERE b.is_primary = 1
            AND b.valid_to IS NULL
            AND b.superseded_by_boundary_id IS NULL
            AND b.validation_state IN ('valid', 'verified')
            AND p.public_profile_status = 'published'
            AND p.superseded_by_place_id IS NULL
            AND (b.bbox_west IS NULL
                 OR (b.bbox_west <= ?2 + ${BBOX_PREFILTER_DEG} AND b.bbox_east >= ?2 - ${BBOX_PREFILTER_DEG}
                     AND b.bbox_south <= ?1 + ${BBOX_PREFILTER_DEG} AND b.bbox_north >= ?1 - ${BBOX_PREFILTER_DEG}))
          ORDER BY b.place_id, b.boundary_version DESC, b.confidence DESC`,
      )
      .bind(lat, lng)
      .all<BoundaryRow>();
    const seenPlaces = new Set<string>();
    const candidates: Candidate[] = [];
    for (const row of rows.results) {
      if (seenPlaces.has(row.place_id)) continue;
      seenPlaces.add(row.place_id);
      const name = row.canonical_name?.trim();
      if (!name) continue;
      const geometry = parseGeometry(row.boundary_geojson);
      if (!geometry) continue;
      const point = { lat, lng };
      const inside = pointInPlaceGeometry(point, geometry);
      const edgeDistanceM = distanceToPlaceBoundaryMeters(point, geometry);
      if (!inside && !(Number.isFinite(edgeDistanceM) && edgeDistanceM <= PLACE_ATLAS_GEOMETRY_BUFFER_M)) {
        continue;
      }
      const box = [row.bbox_west, row.bbox_south, row.bbox_east, row.bbox_north].every(
        (value) => typeof value === "number" && Number.isFinite(value),
      )
        ? { west: row.bbox_west!, south: row.bbox_south!, east: row.bbox_east!, north: row.bbox_north! }
        : geometryBox(geometry);
      candidates.push({
        placeId: row.place_id,
        name,
        inside,
        edgeDistanceM: Number.isFinite(edgeDistanceM) ? edgeDistanceM : Infinity,
        areaHa: box ? bboxAreaHa(box) : null,
        confidence: typeof row.confidence === "number" && Number.isFinite(row.confidence) ? row.confidence : 0.5,
      });
    }
    if (candidates.length === 0) return null;
    candidates.sort((left, right) => {
      if (left.inside !== right.inside) return left.inside ? -1 : 1;
      const leftArea = left.areaHa ?? Number.POSITIVE_INFINITY;
      const rightArea = right.areaHa ?? Number.POSITIVE_INFINITY;
      if (leftArea !== rightArea) return leftArea - rightArea;
      if (left.edgeDistanceM !== right.edgeDistanceM) return left.edgeDistanceM - right.edgeDistanceM;
      return right.confidence - left.confidence;
    });
    const winner = candidates[0]!;
    return { placeId: winner.placeId, name: winner.name };
  } catch {
    return null;
  }
}
