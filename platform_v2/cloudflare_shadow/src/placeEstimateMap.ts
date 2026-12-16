import type { Env } from "./core/env";

export type EstimateMapCellRow = {
  row: number;
  col: number;
  veg: number | null;
  confidence: number | null;
  groundRecordCount: number;
  groundLastRecordAt: string | null;
};

export type EstimateMapBbox = { west: number; south: number; east: number; north: number };

export type EstimateMapCells = { bbox: EstimateMapBbox; cells: EstimateMapCellRow[] };

export type EstimateMapDeps = {
  cells: (placeId: string) => Promise<EstimateMapCells | null>;
  nowMs: () => number;
};

export type PlaceEstimateMapCell = {
  row: number;
  col: number;
  vegFraction: number | null;
  confidence: number | null;
  fadeAlpha: number;
};

export type PlaceEstimateMapViewCell = {
  row: number;
  col: number;
  veg: boolean;
  hasEstimate: boolean;
  confidence: number;
  fade: number;
};

export type PlaceEstimateMapView = {
  cells: PlaceEstimateMapViewCell[];
  summary: { cellCount: number; estimatedCellCount: number; vegetationFraction: number; groundCellCount: number };
};

export const ESTIMATE_MAP_VEG_THRESHOLD = 0.3;

export function toEstimateMapView(map: PlaceEstimateMap): PlaceEstimateMapView {
  return {
    cells: map.cells.map((cell) => ({
      row: cell.row,
      col: cell.col,
      veg: cell.vegFraction !== null && cell.vegFraction >= ESTIMATE_MAP_VEG_THRESHOLD,
      hasEstimate: cell.vegFraction !== null,
      confidence: cell.confidence ?? 0,
      fade: round3(1 - cell.fadeAlpha),
    })),
    summary: {
      cellCount: map.summary.cellCount,
      estimatedCellCount: map.cells.filter((cell) => cell.vegFraction !== null).length,
      vegetationFraction: map.summary.vegetationFraction ?? 0,
      groundCellCount: map.summary.groundVegetationCellCount,
    },
  };
}

export type PlaceEstimateMap = {
  placeId: string;
  grid: { originLat: number; originLng: number; latStep: number; lngStep: number };
  cells: PlaceEstimateMapCell[];
  summary: {
    cellCount: number;
    vegetationFraction: number | null;
    groundCellCount: number;
    groundVegetationCellCount: number;
  };
};

const LAT_STEP = 0.00027;
const DAY_MS = 86_400_000;
const FADE_MIN_ALPHA = 0.3;
const FADE_WINDOW_DAYS = 540;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

const toFiniteNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function estimateFadeAlpha(groundLastRecordAt: string | null, nowMs: number): number {
  if (groundLastRecordAt === null) return FADE_MIN_ALPHA;
  const lastMs = Date.parse(groundLastRecordAt);
  if (!Number.isFinite(lastMs)) return FADE_MIN_ALPHA;
  const days = (nowMs - lastMs) / DAY_MS;
  return round3(Math.max(FADE_MIN_ALPHA, 1 - days / FADE_WINDOW_DAYS));
}

export async function readPlaceEstimateMap(
  deps: EstimateMapDeps,
  placeId: string,
): Promise<PlaceEstimateMap | null> {
  const loaded = await deps.cells(placeId);
  if (loaded === null || loaded.cells.length === 0) return null;
  const nowMs = deps.nowMs();
  const cells = [...loaded.cells]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map(
      (row): PlaceEstimateMapCell => ({
        row: row.row,
        col: row.col,
        vegFraction: row.veg,
        confidence: row.confidence,
        fadeAlpha: estimateFadeAlpha(row.groundLastRecordAt, nowMs),
      }),
    );
  const vegValues = loaded.cells
    .map((row) => row.veg)
    .filter((value): value is number => value !== null);
  const vegetationFraction =
    vegValues.length === 0
      ? null
      : round3(vegValues.reduce((sum, value) => sum + value, 0) / vegValues.length);
  const groundCellCount = loaded.cells.filter((row) => row.groundRecordCount > 0).length;
  const groundVegetationCellCount = loaded.cells.filter(
    (row) =>
      row.veg !== null &&
      row.veg >= ESTIMATE_MAP_VEG_THRESHOLD &&
      row.groundRecordCount > 0,
  ).length;
  const centerLat = (loaded.bbox.south + loaded.bbox.north) / 2;
  const cosCenterLat = Math.cos((centerLat * Math.PI) / 180);
  const lngStep = LAT_STEP / cosCenterLat;
  return {
    placeId,
    grid: {
      originLat: loaded.bbox.south,
      originLng: loaded.bbox.west,
      latStep: LAT_STEP,
      lngStep,
    },
    cells,
    summary: {
      cellCount: cells.length,
      vegetationFraction,
      groundCellCount,
      groundVegetationCellCount,
    },
  };
}

type EstimateMapQueryRow = {
  bbox_west: number | null;
  bbox_south: number | null;
  bbox_east: number | null;
  bbox_north: number | null;
  cell_row: number | null;
  cell_col: number | null;
  est_veg_fraction: number | null;
  est_confidence: number | null;
  ground_record_count: number | null;
  ground_last_record_at: string | null;
};

export async function loadEstimateMapCells(
  db: Env["OBS_DB"],
  placeId: string,
): Promise<EstimateMapCells | null> {
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT b.bbox_west AS bbox_west, b.bbox_south AS bbox_south,
                    b.bbox_east AS bbox_east, b.bbox_north AS bbox_north,
                    c.cell_row AS cell_row, c.cell_col AS cell_col,
                    c.est_veg_fraction AS est_veg_fraction, c.est_confidence AS est_confidence,
                    c.ground_record_count AS ground_record_count,
                    c.ground_last_record_at AS ground_last_record_at
               FROM places p
               JOIN place_boundaries b
                 ON b.place_id = p.place_id
                AND b.is_primary = 1
                AND b.valid_to IS NULL
                AND b.superseded_by_boundary_id IS NULL
               LEFT JOIN place_estimate_cells c ON c.place_id = p.place_id
              WHERE p.place_id = ?
                AND p.public_profile_status = 'published'
              ORDER BY c.cell_row ASC, c.cell_col ASC`,
          )
          .bind(placeId)
          .all<EstimateMapQueryRow>()
      ).results ?? [];
    const first = rows[0];
    if (!first) return null;
    const west = toFiniteNumber(first.bbox_west);
    const south = toFiniteNumber(first.bbox_south);
    const east = toFiniteNumber(first.bbox_east);
    const north = toFiniteNumber(first.bbox_north);
    if (west === null || south === null || east === null || north === null) return null;
    const cells: EstimateMapCellRow[] = [];
    for (const row of rows) {
      const cellRow = toFiniteNumber(row.cell_row);
      const cellCol = toFiniteNumber(row.cell_col);
      if (cellRow === null || cellCol === null) continue;
      cells.push({
        row: cellRow,
        col: cellCol,
        veg: toFiniteNumber(row.est_veg_fraction),
        confidence: toFiniteNumber(row.est_confidence),
        groundRecordCount: toFiniteNumber(row.ground_record_count) ?? 0,
        groundLastRecordAt:
          row.ground_last_record_at === null || row.ground_last_record_at === undefined
            ? null
            : String(row.ground_last_record_at),
      });
    }
    return { bbox: { west, south, east, north }, cells };
  } catch {
    return null;
  }
}
