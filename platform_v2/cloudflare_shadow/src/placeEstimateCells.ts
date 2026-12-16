import { backfillShouldRun, writeBackfillFingerprint } from "./backfillGuard";
import { loadChronicleCandidates } from "./placeChronicle";
import {
  parsePlaceAtlasGeometry,
  placeAtlasGeometryWithinRuntimeBudget,
  pointInPlaceAtlasGeometry,
} from "./placeAtlasProfileNative";
import { cellGridDeg, disclosePublicLocation } from "./recordPublicLocation";

type DbValue = string | number | null;

export interface PlaceEstimatePreparedStatement {
  bind(...values: DbValue[]): PlaceEstimatePreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface PlaceEstimateDb {
  prepare(query: string): PlaceEstimatePreparedStatement;
}

export type RecomputeEstimateInput = {
  satVegFraction: number | null;
  satAgreement: boolean | null;
  groundRecordCount: number;
  groundPhotoCount: number;
  groundLastRecordAt: string | null;
  nowMs: number;
};

export type RecomputeEstimateOutput = {
  estVegFraction: number | null;
  estConfidence: number;
};

export type RefreshPlaceEstimateGroundResult = {
  cells: number;
  records: number;
};

const LAT_STEP = 0.00027;
const COVERAGE_GRID = 10;
const COVERAGE_MIN_POINTS = 30;
const RECENT_DAYS = 120;
const DAY_MS = 86_400_000;
const MAX_CELLS = 250_000;
const MAX_QUERY_BINDINGS = 80;

const toFiniteNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const isRecentOrMany = (lastRecordAt: string | null, photoCount: number, nowMs: number): boolean => {
  if (photoCount >= 5) return true;
  if (lastRecordAt === null) return false;
  const ms = Date.parse(lastRecordAt);
  if (!Number.isFinite(ms)) return false;
  const age = nowMs - ms;
  return age >= 0 && age <= RECENT_DAYS * DAY_MS;
};

export function recomputeEstimate(input: RecomputeEstimateInput): RecomputeEstimateOutput {
  const recentOrMany = isRecentOrMany(input.groundLastRecordAt, input.groundPhotoCount, input.nowMs);
  if (input.satVegFraction === null) {
    const estConfidence = (input.groundRecordCount > 0 ? 0.25 : 0) + (recentOrMany ? 0.2 : 0);
    return { estVegFraction: null, estConfidence };
  }
  const agreement = input.satAgreement === true ? 0.25 : 0.05;
  const estConfidence = Math.min(
    1,
    0.3 + agreement + (input.groundRecordCount > 0 ? 0.25 : 0) + (recentOrMany ? 0.2 : 0),
  );
  return { estVegFraction: input.satVegFraction, estConfidence };
}

type GeneratedCell = {
  cellId: string;
  row: number;
  col: number;
  centerLat: number;
  centerLng: number;
};

type PlaceGrid = {
  minLat: number;
  minLng: number;
  latStep: number;
  lngStep: number;
  cells: GeneratedCell[];
};

type BoundaryRow = {
  bbox_west: number | null;
  bbox_south: number | null;
  bbox_east: number | null;
  bbox_north: number | null;
  boundary_geojson: string | null;
};

type CoordinateBounds = {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
};

const roundCenter = (value: number): number => Number(value.toFixed(6));

const geometryCoordinateBounds = (coordinates: unknown): CoordinateBounds | null => {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  const stack: unknown[] = [coordinates];
  while (stack.length > 0) {
    const value = stack.pop();
    if (!Array.isArray(value)) continue;
    if (
      value.length >= 2
      && typeof value[0] === "number"
      && typeof value[1] === "number"
      && Number.isFinite(value[0])
      && Number.isFinite(value[1])
    ) {
      const lng = value[0];
      const lat = value[1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      continue;
    }
    for (const entry of value) stack.push(entry);
  }
  if (!Number.isFinite(minLat) || !Number.isFinite(maxLat) || !Number.isFinite(minLng) || !Number.isFinite(maxLng)) {
    return null;
  }
  return { minLat, maxLat, minLng, maxLng };
};

const buildGrid = (boundary: BoundaryRow, placeId: string): PlaceGrid => {
  const emptyGrid: PlaceGrid = { minLat: 0, minLng: 0, latStep: LAT_STEP, lngStep: LAT_STEP, cells: [] };
  const minLat = toFiniteNumber(boundary.bbox_south);
  const maxLat = toFiniteNumber(boundary.bbox_north);
  const minLng = toFiniteNumber(boundary.bbox_west);
  const maxLng = toFiniteNumber(boundary.bbox_east);
  if (minLat === null || maxLat === null || minLng === null || maxLng === null) return emptyGrid;
  const geometry = parsePlaceAtlasGeometry(boundary.boundary_geojson);
  if (!geometry || !placeAtlasGeometryWithinRuntimeBudget(geometry)) return emptyGrid;
  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;
  if (!(latSpan > 0) || !(lngSpan > 0)) return emptyGrid;
  const centerLat = (minLat + maxLat) / 2;
  const cosCenterLat = Math.cos((centerLat * Math.PI) / 180);
  if (!(cosCenterLat > 0) || !Number.isFinite(cosCenterLat)) return emptyGrid;
  const lngStep = LAT_STEP / cosCenterLat;
  const polygonBounds = geometryCoordinateBounds(geometry.coordinates);
  if (!polygonBounds) return emptyGrid;
  const maxRow = Math.floor(latSpan / LAT_STEP);
  const maxCol = Math.floor(lngSpan / lngStep);
  const startRow = Math.max(0, Math.floor((polygonBounds.minLat - minLat) / LAT_STEP));
  const startCol = Math.max(0, Math.floor((polygonBounds.minLng - minLng) / lngStep));
  const endRow = Math.min(maxRow, Math.floor((polygonBounds.maxLat - minLat) / LAT_STEP));
  const endCol = Math.min(maxCol, Math.floor((polygonBounds.maxLng - minLng) / lngStep));
  if (endRow < startRow || endCol < startCol) return emptyGrid;
  const total = (endRow - startRow + 1) * (endCol - startCol + 1);
  if (total > MAX_CELLS) return emptyGrid;
  const cells: GeneratedCell[] = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const lat = minLat + (row + 0.5) * LAT_STEP;
    for (let col = startCol; col <= endCol; col += 1) {
      const lng = minLng + (col + 0.5) * lngStep;
      let covered = 0;
      for (let subRow = 0; subRow < COVERAGE_GRID && covered < COVERAGE_MIN_POINTS; subRow += 1) {
        const subLat = minLat + (row + (2 * subRow + 1) / (2 * COVERAGE_GRID)) * LAT_STEP;
        for (let subCol = 0; subCol < COVERAGE_GRID; subCol += 1) {
          const subLng = minLng + (col + (2 * subCol + 1) / (2 * COVERAGE_GRID)) * lngStep;
          if (pointInPlaceAtlasGeometry(subLng, subLat, geometry)) covered += 1;
        }
      }
      if (covered < COVERAGE_MIN_POINTS) continue;
      cells.push({
        cellId: `pec_${placeId}_${row}_${col}`,
        row,
        col,
        centerLat: roundCenter(lat),
        centerLng: roundCenter(lng),
      });
    }
  }
  return { minLat, minLng, latStep: LAT_STEP, lngStep, cells };
};

const reconcileCells = async (db: PlaceEstimateDb, placeId: string, cells: GeneratedCell[]): Promise<void> => {
  const storedRows = (await db.prepare("SELECT cell_id FROM place_estimate_cells WHERE place_id = ?").bind(placeId).all<{ cell_id: string }>()).results ?? [];
  const storedIds = new Set(storedRows.map((row) => String(row.cell_id)));
  const generatedIds = new Set(cells.map((cell) => cell.cellId));
  let same = storedIds.size === generatedIds.size;
  if (same) {
    for (const cellId of generatedIds) {
      if (!storedIds.has(cellId)) {
        same = false;
        break;
      }
    }
  }
  if (same) return;
  await db
    .prepare("DELETE FROM place_estimate_cell_records WHERE cell_id IN (SELECT cell_id FROM place_estimate_cells WHERE place_id = ?)")
    .bind(placeId)
    .run();
  await db.prepare("DELETE FROM place_estimate_cells WHERE place_id = ?").bind(placeId).run();
  const nowIso = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO place_estimate_cells
       (cell_id, place_id, cell_row, cell_col, center_lat, center_lng, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const cell of cells) {
    await insert
      .bind(cell.cellId, placeId, cell.row, cell.col, cell.centerLat, cell.centerLng, nowIso, nowIso)
      .run();
  }
};

const ensurePlaceGrid = async (db: PlaceEstimateDb, placeId: string): Promise<PlaceGrid> => {
  const boundary = await db
    .prepare(
      `SELECT bbox_west, bbox_south, bbox_east, bbox_north, boundary_geojson
         FROM place_boundaries
        WHERE place_id = ?
          AND is_primary = 1
          AND valid_to IS NULL
          AND superseded_by_boundary_id IS NULL
        LIMIT 1`,
    )
    .bind(placeId)
    .first<BoundaryRow>();
  const grid = boundary
    ? buildGrid(boundary, placeId)
    : { minLat: 0, minLng: 0, latStep: LAT_STEP, lngStep: LAT_STEP, cells: [] };
  await reconcileCells(db, placeId, grid.cells);
  return grid;
};

export async function generatePlaceCells(db: PlaceEstimateDb, placeId: string): Promise<number> {
  const grid = await ensurePlaceGrid(db, placeId);
  return grid.cells.length;
}

type EligibleRecord = { id: string; observedAt: string; publicCell: string | null };
type CoordinateRow = { observation_id: string; exact_lat: number | null; exact_lng: number | null };

const loadCoordinates = async (db: PlaceEstimateDb, ids: string[]): Promise<Map<string, { lat: number; lng: number }>> => {
  const out = new Map<string, { lat: number; lng: number }>();
  for (let start = 0; start < ids.length; start += MAX_QUERY_BINDINGS) {
    const chunk = ids.slice(start, start + MAX_QUERY_BINDINGS);
    if (chunk.length === 0) continue;
    const rows = (
      await db
        .prepare(
          `SELECT observation_id, exact_lat, exact_lng
             FROM observations
            WHERE observation_id IN (${chunk.map(() => "?").join(", ")})`,
        )
        .bind(...chunk)
        .all<CoordinateRow>()
    ).results ?? [];
    for (const row of rows) {
      const lat = toFiniteNumber(row.exact_lat);
      const lng = toFiniteNumber(row.exact_lng);
      if (lat === null || lng === null) continue;
      out.set(String(row.observation_id), { lat, lng });
    }
  }
  return out;
};

const loadPhotoCounts = async (db: PlaceEstimateDb, ids: string[]): Promise<Map<string, number>> => {
  const out = new Map<string, number>();
  try {
    for (let start = 0; start < ids.length; start += MAX_QUERY_BINDINGS) {
      const chunk = ids.slice(start, start + MAX_QUERY_BINDINGS);
      if (chunk.length === 0) continue;
      const rows = (
        await db
          .prepare(
            `SELECT observation_id, COUNT(*) AS photo_count
               FROM asset_ledger
              WHERE observation_id IN (${chunk.map(() => "?").join(", ")})
                AND mime LIKE 'image/%'
                AND processing_state = 'uploaded'
              GROUP BY observation_id`,
          )
          .bind(...chunk)
          .all<{ observation_id: string; photo_count: number }>()
      ).results ?? [];
      for (const row of rows) {
        const count = toFiniteNumber(row.photo_count);
        if (count === null) continue;
        out.set(String(row.observation_id), count);
      }
    }
  } catch {
    return out;
  }
  return out;
};

const loadEligibleRecords = async (db: PlaceEstimateDb, placeId: string, nowMs: number): Promise<EligibleRecord[]> => {
  const chronicleDb = db as unknown as Parameters<typeof loadChronicleCandidates>[0];
  const candidates = await loadChronicleCandidates(chronicleDb, placeId);
  const out: EligibleRecord[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) continue;
    const publicCell = candidate.publicCell;
    if (disclosePublicLocation({ publicCell, observedAt: candidate.observedAt, nowMs }).status === "withheld") continue;
    if (cellGridDeg(publicCell ?? "") !== 0.01) continue;
    seen.add(candidate.id);
    out.push({ id: candidate.id, observedAt: candidate.observedAt, publicCell });
  }
  return out;
};

type StoredSatRow = {
  cell_id: string;
  sat_veg_fraction: number | null;
  sat_ndvi_mean: number | null;
};

type CellAggregate = {
  recordCount: number;
  photoCount: number;
  lastRecordAt: string | null;
};

const laterObservedAt = (current: string | null, candidate: string): string => {
  if (current === null) return candidate;
  const currentMs = Date.parse(current);
  const candidateMs = Date.parse(candidate);
  if (Number.isFinite(currentMs) && Number.isFinite(candidateMs)) {
    if (candidateMs > currentMs) return candidate;
    if (candidateMs < currentMs) return current;
  }
  return candidate.localeCompare(current) > 0 ? candidate : current;
};

export async function refreshPlaceEstimateGround(
  db: PlaceEstimateDb,
  placeId: string,
  nowMs: number,
): Promise<RefreshPlaceEstimateGroundResult> {
  const grid = await ensurePlaceGrid(db, placeId);
  const nowIso = new Date(nowMs).toISOString();
  const records = await loadEligibleRecords(db, placeId, nowMs);
  const coordinates = await loadCoordinates(db, records.map((record) => record.id));
  const cellByKey = new Map<string, GeneratedCell>();
  for (const cell of grid.cells) cellByKey.set(`${cell.row}_${cell.col}`, cell);
  const aggregateByCell = new Map<string, CellAggregate>();
  for (const cell of grid.cells) aggregateByCell.set(cell.cellId, { recordCount: 0, photoCount: 0, lastRecordAt: null });
  const assignments: Array<{ cellId: string; recordId: string; observedAt: string }> = [];
  if (grid.cells.length > 0) {
    for (const record of records) {
      const position = coordinates.get(record.id);
      if (!position) continue;
      const row = Math.floor((position.lat - grid.minLat) / grid.latStep);
      const col = Math.floor((position.lng - grid.minLng) / grid.lngStep);
      const cell = cellByKey.get(`${row}_${col}`);
      if (!cell) continue;
      assignments.push({ cellId: cell.cellId, recordId: record.id, observedAt: record.observedAt });
    }
  }
  const photoCounts = await loadPhotoCounts(db, assignments.map((assignment) => assignment.recordId));
  for (const assignment of assignments) {
    const aggregate = aggregateByCell.get(assignment.cellId);
    if (!aggregate) continue;
    aggregate.recordCount += 1;
    aggregate.photoCount += photoCounts.get(assignment.recordId) ?? 0;
    aggregate.lastRecordAt = laterObservedAt(aggregate.lastRecordAt, assignment.observedAt);
  }
  const satRows = (
    await db
      .prepare("SELECT cell_id, sat_veg_fraction, sat_ndvi_mean FROM place_estimate_cells WHERE place_id = ?")
      .bind(placeId)
      .all<StoredSatRow>()
  ).results ?? [];
  const satByCell = new Map<string, StoredSatRow>();
  for (const row of satRows) satByCell.set(String(row.cell_id), row);
  await db
    .prepare("DELETE FROM place_estimate_cell_records WHERE cell_id IN (SELECT cell_id FROM place_estimate_cells WHERE place_id = ?)")
    .bind(placeId)
    .run();
  const insertRecord = db.prepare(
    "INSERT INTO place_estimate_cell_records (cell_id, record_id, counted_at) VALUES (?, ?, ?)",
  );
  for (const assignment of assignments) {
    await insertRecord.bind(assignment.cellId, assignment.recordId, nowIso).run();
  }
  const updateCell = db.prepare(
    `UPDATE place_estimate_cells
        SET ground_record_count = ?,
            ground_photo_count = ?,
            ground_last_record_at = ?,
            ground_updated_at = ?,
            est_veg_fraction = ?,
            est_confidence = ?,
            est_updated_at = ?,
            updated_at = ?
      WHERE cell_id = ?`,
  );
  for (const cell of grid.cells) {
    const aggregate = aggregateByCell.get(cell.cellId) ?? { recordCount: 0, photoCount: 0, lastRecordAt: null };
    const sat = satByCell.get(cell.cellId);
    const satVegFraction = sat ? toFiniteNumber(sat.sat_veg_fraction) : null;
    const satNdviMean = sat ? toFiniteNumber(sat.sat_ndvi_mean) : null;
    const satAgreement = satVegFraction !== null && satNdviMean !== null
      ? (satVegFraction >= 0.3) === (satNdviMean >= 0.3)
      : null;
    const estimate = recomputeEstimate({
      satVegFraction,
      satAgreement,
      groundRecordCount: aggregate.recordCount,
      groundPhotoCount: aggregate.photoCount,
      groundLastRecordAt: aggregate.lastRecordAt,
      nowMs,
    });
    await updateCell
      .bind(
        aggregate.recordCount,
        aggregate.photoCount,
        aggregate.lastRecordAt,
        nowIso,
        estimate.estVegFraction,
        estimate.estConfidence,
        nowIso,
        nowIso,
        cell.cellId,
      )
      .run();
  }
  await db
    .prepare(
      `INSERT INTO place_estimate_ground_state (place_id, ground_updated_at)
       VALUES (?, ?)
       ON CONFLICT(place_id) DO UPDATE SET ground_updated_at = excluded.ground_updated_at`,
    )
    .bind(placeId, nowIso)
    .run();
  return { cells: grid.cells.length, records: assignments.length };
}

type StoredEstimateCellRow = {
  cell_id: string;
  sat_veg_fraction: number | null;
  sat_ndvi_mean: number | null;
  ground_record_count: number | null;
  ground_photo_count: number | null;
  ground_last_record_at: string | null;
  est_veg_fraction: number | null;
  est_confidence: number | null;
};

export async function recomputePlaceEstimates(
  db: PlaceEstimateDb,
  placeId: string,
  nowMs: number,
): Promise<number> {
  const rows = (
    await db
      .prepare(
        `SELECT cell_id, sat_veg_fraction, sat_ndvi_mean, ground_record_count, ground_photo_count,
                ground_last_record_at, est_veg_fraction, est_confidence
           FROM place_estimate_cells
          WHERE place_id = ?`,
      )
      .bind(placeId)
      .all<StoredEstimateCellRow>()
  ).results ?? [];
  const nowIso = new Date(nowMs).toISOString();
  const update = db.prepare(
    `UPDATE place_estimate_cells
        SET est_veg_fraction = ?,
            est_confidence = ?,
            est_updated_at = ?
      WHERE cell_id = ?`,
  );
  let updated = 0;
  for (const row of rows) {
    const satVegFraction = toFiniteNumber(row.sat_veg_fraction);
    const satNdviMean = toFiniteNumber(row.sat_ndvi_mean);
    const satAgreement = satVegFraction !== null && satNdviMean !== null
      ? (satVegFraction >= 0.3) === (satNdviMean >= 0.3)
      : null;
    const estimate = recomputeEstimate({
      satVegFraction,
      satAgreement,
      groundRecordCount: toFiniteNumber(row.ground_record_count) ?? 0,
      groundPhotoCount: toFiniteNumber(row.ground_photo_count) ?? 0,
      groundLastRecordAt: row.ground_last_record_at === null ? null : String(row.ground_last_record_at),
      nowMs,
    });
    const storedVegFraction = toFiniteNumber(row.est_veg_fraction);
    const storedConfidence = toFiniteNumber(row.est_confidence);
    if (storedVegFraction === estimate.estVegFraction && storedConfidence === estimate.estConfidence) {
      continue;
    }
    await update.bind(estimate.estVegFraction, estimate.estConfidence, nowIso, String(row.cell_id)).run();
    updated += 1;
  }
  return updated;
}

const PLACE_ESTIMATE_BACKFILL_KEY = "place_estimate_recompute";
const PLACE_ESTIMATE_RECOMPUTE_EVALUATED_AT_KEY = "place_estimate_recompute_evaluated_at";
const PLACE_ESTIMATE_RECOMPUTE_MIN_INTERVAL_MS = 30 * 60_000;
const PLACE_ESTIMATE_INPUT_TABLES = [
  "place_boundaries",
  "places",
  "readmodel_public_observations",
  "observations",
  "place_estimate_cells",
  "place_estimate_cell_records",
] as const;

const STALE_SAT_PLACE_SQL = `SELECT b.place_id AS place_id
   FROM place_boundaries b
   JOIN places p
     ON p.place_id = b.place_id
    AND p.public_profile_status = 'published'
   JOIN place_estimate_cells c
     ON c.place_id = b.place_id
  WHERE b.is_primary = 1
    AND b.valid_to IS NULL
    AND b.superseded_by_boundary_id IS NULL
  GROUP BY b.place_id
 HAVING MAX(c.sat_updated_at) IS NOT NULL
    AND MAX(c.sat_updated_at) > COALESCE(MAX(c.est_updated_at), '')
  ORDER BY b.place_id
  LIMIT ?`;

export async function runScheduledPlaceEstimateRecompute(
  env: { OBS_DB: unknown },
  limit = 3,
): Promise<number> {
  const db = env.OBS_DB as PlaceEstimateDb;
  const nowMs = Date.now();
  let lastEvaluatedMs: number | null = null;
  try {
    const row = await db
      .prepare("SELECT value FROM backfill_state WHERE key = ?")
      .bind(PLACE_ESTIMATE_RECOMPUTE_EVALUATED_AT_KEY)
      .first<{ value: string }>();
    const parsed = Date.parse(String(row?.value ?? ""));
    lastEvaluatedMs = Number.isFinite(parsed) ? parsed : null;
  } catch {
    lastEvaluatedMs = null;
  }
  if (lastEvaluatedMs !== null && nowMs - lastEvaluatedMs < PLACE_ESTIMATE_RECOMPUTE_MIN_INTERVAL_MS) {
    return 0;
  }
  try {
    await db
      .prepare(
        "INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .bind(
        PLACE_ESTIMATE_RECOMPUTE_EVALUATED_AT_KEY,
        new Date(nowMs).toISOString(),
        new Date(nowMs).toISOString(),
      )
      .run();
  } catch {}
  const guard = await backfillShouldRun(db, PLACE_ESTIMATE_BACKFILL_KEY, PLACE_ESTIMATE_INPUT_TABLES);
  if (!guard.run) return 0;
  const rows = (await db.prepare(STALE_SAT_PLACE_SQL).bind(limit).all<{ place_id: string }>()).results ?? [];
  let processed = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await recomputePlaceEstimates(db, String(row.place_id), Date.now());
      processed += 1;
    } catch {
      failed += 1;
      continue;
    }
  }
  // A failed place, or a full batch that may leave more places behind, is
  // retried next time: only store the fingerprint of a complete settled pass.
  if (failed === 0 && rows.length < limit && guard.fingerprint) {
    await writeBackfillFingerprint(db, PLACE_ESTIMATE_BACKFILL_KEY, guard.fingerprint, new Date().toISOString());
  }
  return processed;
}

// Priority 0: places whose counted record disappeared from the public readmodel
// or became emergency hidden. CROSS JOIN fixes the driving order so the scan
// starts from the small place_estimate_cell_records set.
const STALE_RECORD_PLACE_SQL = `SELECT DISTINCT c.place_id AS place_id
   FROM place_estimate_cell_records cr
   CROSS JOIN place_estimate_cells c
   CROSS JOIN place_boundaries b
   CROSS JOIN places p
  WHERE c.cell_id = cr.cell_id
    AND b.place_id = c.place_id
    AND b.is_primary = 1
    AND b.valid_to IS NULL
    AND b.superseded_by_boundary_id IS NULL
    AND p.place_id = c.place_id
    AND p.public_profile_status = 'published'
    AND (
      NOT EXISTS (
        SELECT 1
          FROM readmodel_public_observations rm
         WHERE rm.observation_id = cr.record_id
      )
      OR EXISTS (
        SELECT 1
          FROM observations o
         WHERE o.observation_id = cr.record_id
           AND COALESCE(o.emergency_hidden, 0) <> 0
      )
    )`;

// Priority 1: published places that have a primary boundary but no cells yet.
const MISSING_CELL_PLACE_SQL = `SELECT DISTINCT b.place_id AS place_id
   FROM place_boundaries b
   CROSS JOIN places p
  WHERE p.place_id = b.place_id
    AND p.public_profile_status = 'published'
    AND b.is_primary = 1
    AND b.valid_to IS NULL
    AND b.superseded_by_boundary_id IS NULL
    AND NOT EXISTS (
      SELECT 1
        FROM place_estimate_cells c
       WHERE c.place_id = b.place_id
    )`;

// Priority 1: places with a readmodel observation inside their primary boundary
// that updated after the place's last ground refresh. The state table is read in
// full, changed readmodel rows after its minimum timestamp are read once, and the
// published primary bbox set is matched in code so the bbox index is never driven
// from the change side.
const GROUND_STATE_SQL = `SELECT place_id, ground_updated_at
   FROM place_estimate_ground_state`;

const CHANGED_READMODEL_RECORD_SQL = `SELECT rm.observation_id AS observation_id,
        rm.updated_at AS updated_at,
        o.exact_lat AS exact_lat,
        o.exact_lng AS exact_lng
   FROM readmodel_public_observations rm
   JOIN observations o
     ON o.observation_id = rm.observation_id
  WHERE rm.updated_at > ?`;

const PUBLISHED_PRIMARY_BBOX_SQL = `SELECT b.place_id AS place_id,
        b.bbox_west AS bbox_west,
        b.bbox_south AS bbox_south,
        b.bbox_east AS bbox_east,
        b.bbox_north AS bbox_north
   FROM place_boundaries b
   JOIN places p
     ON p.place_id = b.place_id
    AND p.public_profile_status = 'published'
  WHERE b.is_primary = 1
    AND b.valid_to IS NULL
    AND b.superseded_by_boundary_id IS NULL`;

type GroundStateRow = { place_id: string; ground_updated_at: string | null };
type ChangedReadmodelRow = {
  observation_id: string;
  updated_at: string | null;
  exact_lat: number | null;
  exact_lng: number | null;
};
type PublishedPrimaryBboxRow = {
  place_id: string;
  bbox_west: number | null;
  bbox_south: number | null;
  bbox_east: number | null;
  bbox_north: number | null;
};

const loadChangedPlaceIds = async (db: PlaceEstimateDb): Promise<Set<string>> => {
  const changed = new Set<string>();
  const stateRows = (await db.prepare(GROUND_STATE_SQL).all<GroundStateRow>()).results ?? [];
  const groundUpdatedByPlace = new Map<string, string>();
  let minGroundUpdatedAt: string | null = null;
  for (const row of stateRows) {
    if (row.ground_updated_at === null || row.ground_updated_at === undefined) continue;
    const groundUpdatedAt = String(row.ground_updated_at);
    if (groundUpdatedAt === "") continue;
    groundUpdatedByPlace.set(String(row.place_id), groundUpdatedAt);
    if (minGroundUpdatedAt === null || groundUpdatedAt < minGroundUpdatedAt) {
      minGroundUpdatedAt = groundUpdatedAt;
    }
  }
  if (groundUpdatedByPlace.size === 0 || minGroundUpdatedAt === null) return changed;
  const bboxRows = (await db.prepare(PUBLISHED_PRIMARY_BBOX_SQL).all<PublishedPrimaryBboxRow>()).results ?? [];
  const places: Array<{ placeId: string; west: number; south: number; east: number; north: number }> = [];
  for (const row of bboxRows) {
    const west = toFiniteNumber(row.bbox_west);
    const south = toFiniteNumber(row.bbox_south);
    const east = toFiniteNumber(row.bbox_east);
    const north = toFiniteNumber(row.bbox_north);
    if (west === null || south === null || east === null || north === null) continue;
    places.push({ placeId: String(row.place_id), west, south, east, north });
  }
  if (places.length === 0) return changed;
  const recordRows = (
    await db.prepare(CHANGED_READMODEL_RECORD_SQL).bind(minGroundUpdatedAt).all<ChangedReadmodelRow>()
  ).results ?? [];
  for (const row of recordRows) {
    if (row.updated_at === null || row.updated_at === undefined) continue;
    const updatedAt = String(row.updated_at);
    const lat = toFiniteNumber(row.exact_lat);
    const lng = toFiniteNumber(row.exact_lng);
    if (lat === null || lng === null) continue;
    for (const place of places) {
      if (lat < place.south || lat > place.north) continue;
      if (lng < place.west || lng > place.east) continue;
      const groundUpdatedAt = groundUpdatedByPlace.get(place.placeId) ?? "";
      if (updatedAt > groundUpdatedAt) changed.add(place.placeId);
    }
  }
  return changed;
};

export async function runScheduledPlaceEstimateGroundRefresh(
  env: { OBS_DB: unknown },
  limit = 3,
): Promise<number> {
  const db = env.OBS_DB as PlaceEstimateDb;
  const priorityZero = new Set<string>();
  const priorityOne = new Set<string>();
  const recordRows = (await db.prepare(STALE_RECORD_PLACE_SQL).all<{ place_id: string }>()).results ?? [];
  for (const row of recordRows) priorityZero.add(String(row.place_id));
  const missingRows = (await db.prepare(MISSING_CELL_PLACE_SQL).all<{ place_id: string }>()).results ?? [];
  const changedPlaceIds = await loadChangedPlaceIds(db);
  for (const row of missingRows) {
    const placeId = String(row.place_id);
    if (!priorityZero.has(placeId)) priorityOne.add(placeId);
  }
  for (const placeId of changedPlaceIds) {
    if (!priorityZero.has(placeId)) priorityOne.add(placeId);
  }
  const byPlaceId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const orderedIds = [
    ...[...priorityZero].sort(byPlaceId),
    ...[...priorityOne].sort(byPlaceId),
  ].slice(0, limit);
  let refreshed = 0;
  for (const placeId of orderedIds) {
    try {
      await refreshPlaceEstimateGround(db, placeId, Date.now());
      refreshed += 1;
    } catch {
      continue;
    }
  }
  return refreshed;
}
