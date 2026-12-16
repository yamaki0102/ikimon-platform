import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  estimateFadeAlpha,
  loadEstimateMapCells,
  readPlaceEstimateMap,
  toEstimateMapView,
  type EstimateMapCells,
  type EstimateMapDeps,
} from "./placeEstimateMap";

function wrapSqlite(db: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (db.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: db.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          return { meta: { changes: Number(db.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function createEstimateMapDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      public_profile_status TEXT
    );
    CREATE TABLE place_boundaries (
      boundary_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      bbox_west REAL,
      bbox_south REAL,
      bbox_east REAL,
      bbox_north REAL
    );
    CREATE TABLE place_estimate_cells (
      cell_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      cell_row INTEGER NOT NULL,
      cell_col INTEGER NOT NULL,
      est_veg_fraction REAL,
      est_confidence REAL,
      ground_record_count INTEGER NOT NULL DEFAULT 0,
      ground_last_record_at TEXT
    );
  `);
  return { sqlite, db: wrapSqlite(sqlite) };
}

const DAY_MS = 86_400_000;
const NOW_MS = Date.parse("2026-06-01T00:00:00.000Z");

const addPlace = (sqlite: DatabaseSync, placeId: string, status: string) => {
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, ?)").run(placeId, status);
};

const addBoundary = (
  sqlite: DatabaseSync,
  placeId: string,
  bbox: { west: number; south: number; east: number; north: number },
  options: { isPrimary?: number; validTo?: string | null; supersededBy?: string | null } = {},
) => {
  sqlite
    .prepare(
      `INSERT INTO place_boundaries
         (boundary_id, place_id, is_primary, valid_to, superseded_by_boundary_id, bbox_west, bbox_south, bbox_east, bbox_north)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `bnd_${placeId}`,
      placeId,
      options.isPrimary ?? 1,
      options.validTo ?? null,
      options.supersededBy ?? null,
      bbox.west,
      bbox.south,
      bbox.east,
      bbox.north,
    );
};

const addCell = (
  sqlite: DatabaseSync,
  placeId: string,
  row: number,
  col: number,
  cell: {
    veg?: number | null;
    confidence?: number | null;
    groundRecordCount?: number;
    groundLastRecordAt?: string | null;
  } = {},
) => {
  sqlite
    .prepare(
      `INSERT INTO place_estimate_cells
         (cell_id, place_id, cell_row, cell_col, est_veg_fraction, est_confidence, ground_record_count, ground_last_record_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `pec_${placeId}_${row}_${col}`,
      placeId,
      row,
      col,
      cell.veg ?? null,
      cell.confidence ?? null,
      cell.groundRecordCount ?? 0,
      cell.groundLastRecordAt ?? null,
    );
};

const depsFor = (db: Env["OBS_DB"], nowMs = () => NOW_MS): EstimateMapDeps => ({
  cells: (placeId) => loadEstimateMapCells(db, placeId),
  nowMs,
});

const stubDeps = (loaded: EstimateMapCells | null, nowMs = () => NOW_MS): EstimateMapDeps => ({
  cells: async () => loaded,
  nowMs,
});

const BBOX = { west: 137.7, south: 34.8, east: 137.7002, north: 34.8002 };

test("estimateFadeAlpha follows the 540 day fade window", () => {
  assert.equal(estimateFadeAlpha(new Date(NOW_MS).toISOString(), NOW_MS), 1);
  assert.equal(estimateFadeAlpha(new Date(NOW_MS - 270 * DAY_MS).toISOString(), NOW_MS), 0.5);
  assert.equal(estimateFadeAlpha(new Date(NOW_MS - 540 * DAY_MS).toISOString(), NOW_MS), 0.3);
  assert.equal(estimateFadeAlpha(new Date(NOW_MS - 900 * DAY_MS).toISOString(), NOW_MS), 0.3);
  assert.equal(estimateFadeAlpha(null, NOW_MS), 0.3);
  assert.equal(estimateFadeAlpha("not-a-date", NOW_MS), 0.3);
});

test("readPlaceEstimateMap returns null for an unpublished place", async () => {
  const map = await readPlaceEstimateMap(stubDeps(null), "plc_hidden");
  assert.equal(map, null);
});

test("readPlaceEstimateMap returns null when the published place has no cells", async () => {
  const map = await readPlaceEstimateMap(stubDeps({ bbox: BBOX, cells: [] }), "plc_empty");
  assert.equal(map, null);
});

test("readPlaceEstimateMap builds the grid and summary from stored cells", async () => {
  const map = await readPlaceEstimateMap(
    stubDeps({
      bbox: BBOX,
      cells: [
        {
          row: 1,
          col: 2,
          veg: 0.4,
          confidence: 0.9,
          groundRecordCount: 0,
          groundLastRecordAt: null,
        },
        {
          row: 1,
          col: 1,
          veg: 0.8,
          confidence: 0.7,
          groundRecordCount: 1,
          groundLastRecordAt: new Date(NOW_MS - 270 * DAY_MS).toISOString(),
        },
        {
          row: 0,
          col: 0,
          veg: null,
          confidence: 0.25,
          groundRecordCount: 2,
          groundLastRecordAt: new Date(NOW_MS).toISOString(),
        },
      ],
    }),
    "plc_renri",
  );
  assert.ok(map);
  assert.equal(map.placeId, "plc_renri");
  assert.deepEqual(map.grid, {
    originLat: BBOX.south,
    originLng: BBOX.west,
    latStep: 0.00027,
    lngStep: 0.00027 / Math.cos((((BBOX.south + BBOX.north) / 2) * Math.PI) / 180),
  });
  assert.deepEqual(map.cells, [
    { row: 0, col: 0, vegFraction: null, confidence: 0.25, fadeAlpha: 1 },
    { row: 1, col: 1, vegFraction: 0.8, confidence: 0.7, fadeAlpha: 0.5 },
    { row: 1, col: 2, vegFraction: 0.4, confidence: 0.9, fadeAlpha: 0.3 },
  ]);
  assert.deepEqual(map.summary, {
    cellCount: 3,
    vegetationFraction: 0.6,
    groundCellCount: 2,
    groundVegetationCellCount: 1,
  });
  assert.equal(map.cells.some((cell) => "recordId" in cell || "lat" in cell || "lng" in cell), false);
});

test("readPlaceEstimateMap reports a null vegetation mean when every veg value is null", async () => {
  const map = await readPlaceEstimateMap(
    stubDeps({
      bbox: BBOX,
      cells: [
        { row: 0, col: 0, veg: null, confidence: 0, groundRecordCount: 0, groundLastRecordAt: null },
      ],
    }),
    "plc_dry",
  );
  assert.ok(map);
  assert.deepEqual(map.summary, {
    cellCount: 1,
    vegetationFraction: null,
    groundCellCount: 0,
    groundVegetationCellCount: 0,
  });
});

test("loadEstimateMapCells returns the bbox and cells for a published place", async () => {
  const { sqlite, db } = createEstimateMapDb();
  addPlace(sqlite, "plc_pub", "published");
  addBoundary(sqlite, "plc_pub", BBOX);
  addCell(sqlite, "plc_pub", 2, 3, {
    veg: 0.55,
    confidence: 0.8,
    groundRecordCount: 4,
    groundLastRecordAt: "2026-05-01T00:00:00.000Z",
  });
  addCell(sqlite, "plc_pub", 0, 1, { veg: null, confidence: 0.2 });
  const loaded = await loadEstimateMapCells(db, "plc_pub");
  assert.ok(loaded);
  assert.deepEqual(loaded.bbox, BBOX);
  assert.deepEqual(loaded.cells, [
    { row: 0, col: 1, veg: null, confidence: 0.2, groundRecordCount: 0, groundLastRecordAt: null },
    {
      row: 2,
      col: 3,
      veg: 0.55,
      confidence: 0.8,
      groundRecordCount: 4,
      groundLastRecordAt: "2026-05-01T00:00:00.000Z",
    },
  ]);
});

test("loadEstimateMapCells enforces the published condition", async () => {
  const { sqlite, db } = createEstimateMapDb();
  addPlace(sqlite, "plc_draft", "draft");
  addBoundary(sqlite, "plc_draft", BBOX);
  addCell(sqlite, "plc_draft", 0, 0, { veg: 0.5, confidence: 0.5, groundRecordCount: 1 });
  assert.equal(await loadEstimateMapCells(db, "plc_draft"), null);
  const map = await readPlaceEstimateMap(depsFor(db), "plc_draft");
  assert.equal(map, null);
});

test("loadEstimateMapCells returns no cells when a published place has none", async () => {
  const { sqlite, db } = createEstimateMapDb();
  addPlace(sqlite, "plc_empty", "published");
  addBoundary(sqlite, "plc_empty", BBOX);
  const loaded = await loadEstimateMapCells(db, "plc_empty");
  assert.ok(loaded);
  assert.deepEqual(loaded, { bbox: BBOX, cells: [] });
});

test("loadEstimateMapCells ignores a non-current primary boundary", async () => {
  const { sqlite, db } = createEstimateMapDb();
  addPlace(sqlite, "plc_old", "published");
  addBoundary(sqlite, "plc_old", BBOX, { validTo: "2025-01-01T00:00:00.000Z" });
  addCell(sqlite, "plc_old", 0, 0, { veg: 0.5, confidence: 0.5 });
  assert.equal(await loadEstimateMapCells(db, "plc_old"), null);
});

test("toEstimateMapView converts fractions and alpha into the screen contract", async () => {
  const map = await readPlaceEstimateMap(
    stubDeps({
      bbox: BBOX,
      cells: [
        { row: 0, col: 0, veg: 0.3, confidence: 0.8, groundRecordCount: 1, groundLastRecordAt: new Date(NOW_MS).toISOString() },
        { row: 0, col: 1, veg: 0.29, confidence: null, groundRecordCount: 0, groundLastRecordAt: null },
        { row: 0, col: 2, veg: null, confidence: 0.4, groundRecordCount: 0, groundLastRecordAt: null },
        { row: 0, col: 3, veg: 0.1, confidence: 0.4, groundRecordCount: 2, groundLastRecordAt: new Date(NOW_MS).toISOString() },
      ],
    }),
    "plc_view",
  );
  assert.ok(map);
  const view = toEstimateMapView(map);
  assert.deepEqual(view.cells, [
    { row: 0, col: 0, veg: true, hasEstimate: true, confidence: 0.8, fade: 0 },
    { row: 0, col: 1, veg: false, hasEstimate: true, confidence: 0, fade: 0.7 },
    { row: 0, col: 2, veg: false, hasEstimate: false, confidence: 0.4, fade: 0.7 },
    { row: 0, col: 3, veg: false, hasEstimate: true, confidence: 0.4, fade: 0 },
  ]);
  assert.equal(view.summary.estimatedCellCount, 3);
  assert.equal(map.summary.groundCellCount, 2);
  assert.equal(map.summary.groundVegetationCellCount, 1);
  assert.equal(view.summary.cellCount, 4);
  assert.equal(view.summary.groundCellCount, 1);
  assert.equal(typeof view.summary.vegetationFraction, "number");
});
