import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  generatePlaceCells,
  recomputeEstimate,
  recomputePlaceEstimates,
  refreshPlaceEstimateGround,
  runScheduledPlaceEstimateGroundRefresh,
  runScheduledPlaceEstimateRecompute,
} from "./placeEstimateCells";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import {
  parsePlaceAtlasGeometry,
  pointInPlaceAtlasGeometry,
} from "./placeAtlasProfileNative";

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

function createEstimateDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      exact_lat REAL,
      exact_lng REAL,
      observed_at TEXT,
      visibility TEXT,
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_cell TEXT,
      updated_at TEXT
    );
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, public_profile_status TEXT, updated_at TEXT);
    CREATE TABLE place_boundaries (
      boundary_id TEXT,
      place_id TEXT,
      is_primary INTEGER,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      boundary_version INTEGER,
      bbox_west REAL,
      bbox_south REAL,
      bbox_east REAL,
      bbox_north REAL,
      boundary_geojson TEXT,
      updated_at TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT,
      mime TEXT,
      processing_state TEXT
    );
    CREATE TABLE place_estimate_cells (
      cell_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      cell_row INTEGER NOT NULL,
      cell_col INTEGER NOT NULL,
      center_lat REAL NOT NULL,
      center_lng REAL NOT NULL,
      sat_veg_fraction REAL,
      sat_canopy_fraction REAL,
      sat_ndvi_mean REAL,
      sat_winter_ndvi_mean REAL,
      sat_updated_at TEXT,
      sat_source TEXT,
      ground_record_count INTEGER NOT NULL DEFAULT 0,
      ground_photo_count INTEGER NOT NULL DEFAULT 0,
      ground_last_record_at TEXT,
      ground_updated_at TEXT,
      est_veg_fraction REAL,
      est_confidence REAL,
      est_updated_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX idx_place_estimate_cells_sat ON place_estimate_cells(sat_updated_at);
    CREATE INDEX idx_readmodel_public_observations_updated ON readmodel_public_observations(updated_at);
    CREATE TABLE place_estimate_cell_records (
      cell_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      counted_at TEXT NOT NULL,
      PRIMARY KEY (cell_id, record_id)
    );
    CREATE TABLE place_estimate_ground_state (
      place_id TEXT PRIMARY KEY,
      ground_updated_at TEXT NOT NULL
    );
    CREATE TABLE backfill_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  return { sqlite, db: wrapSqlite(sqlite) };
}

const FINE_CELL = "cell:35.60,139.70";
const NOW_MS = Date.parse("2026-06-01T00:00:00Z");
const NOW_ISO = new Date(NOW_MS).toISOString();
const DAY_MS = 86_400_000;
const BBOX = { west: 139.7, south: 35.6, east: 139.703, north: 35.603 };
const L_SHAPE_BBOX = { west: 139.7, south: 35.6, east: 139.703, north: 35.603 };
const TRIANGLE_BBOX = { west: 139.7, south: 35.6, east: 139.702, north: 35.602 };

const rectanglePolygon = (bbox: { west: number; south: number; east: number; north: number }): string =>
  JSON.stringify({
    type: "Polygon",
    coordinates: [[
      [bbox.west, bbox.south],
      [bbox.east, bbox.south],
      [bbox.east, bbox.north],
      [bbox.west, bbox.north],
      [bbox.west, bbox.south],
    ]],
  });

const lShapePolygon = (bbox: { west: number; south: number; east: number; north: number }): string => {
  const midLat = (bbox.south + bbox.north) / 2;
  const midLng = (bbox.west + bbox.east) / 2;
  return JSON.stringify({
    type: "Polygon",
    coordinates: [[
      [bbox.west, bbox.south],
      [bbox.east, bbox.south],
      [bbox.east, midLat],
      [midLng, midLat],
      [midLng, bbox.north],
      [bbox.west, bbox.north],
      [bbox.west, bbox.south],
    ]],
  });
};

const trianglePolygon = (bbox: { west: number; south: number; east: number; north: number }): string =>
  JSON.stringify({
    type: "Polygon",
    coordinates: [[
      [bbox.west, bbox.south],
      [bbox.east, bbox.south],
      [bbox.west, bbox.north],
      [bbox.west, bbox.south],
    ]],
  });

const coverageSamplePolygon = (
  bbox: { west: number; south: number; east: number; north: number },
  row: number,
  col: number,
): string => {
  const lngStep = 0.00027 / Math.cos((((bbox.south + bbox.north) / 2) * Math.PI) / 180);
  const point = (latFraction: number, lngFraction: number): [number, number] => [
    bbox.west + (col + lngFraction) * lngStep,
    bbox.south + (row + latFraction) * 0.00027,
  ];
  const rectangle = (westFraction: number, southFraction: number, eastFraction: number, northFraction: number) => [
    point(southFraction, westFraction),
    point(southFraction, eastFraction),
    point(northFraction, eastFraction),
    point(northFraction, westFraction),
    point(southFraction, westFraction),
  ];
  return JSON.stringify({
    type: "MultiPolygon",
    coordinates: [
      [rectangle(0.17, 0, 0.49, 1)],
      [rectangle(0.9, 0.9, 1, 1)],
    ],
  });
};

const sampledInsideCount = (
  geometry: NonNullable<ReturnType<typeof parsePlaceAtlasGeometry>>,
  bbox: { west: number; south: number; east: number; north: number },
  row: number,
  col: number,
  grid: number,
): number => {
  const lngStep = 0.00027 / Math.cos((((bbox.south + bbox.north) / 2) * Math.PI) / 180);
  let inside = 0;
  for (let subRow = 0; subRow < grid; subRow += 1) {
    const lat = bbox.south + (row + (2 * subRow + 1) / (2 * grid)) * 0.00027;
    for (let subCol = 0; subCol < grid; subCol += 1) {
      const lng = bbox.west + (col + (2 * subCol + 1) / (2 * grid)) * lngStep;
      if (pointInPlaceAtlasGeometry(lng, lat, geometry)) inside += 1;
    }
  }
  return inside;
};

const addPlace = (sqlite: DatabaseSync, placeId: string, status = "published"): void => {
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, ?)").run(placeId, status);
};

const addBoundary = (
  sqlite: DatabaseSync,
  placeId: string,
  bbox: { west: number; south: number; east: number; north: number },
  geometry: string,
): void => {
  sqlite
    .prepare(
      `INSERT INTO place_boundaries
         (boundary_id, place_id, is_primary, valid_to, superseded_by_boundary_id, boundary_version,
          bbox_west, bbox_south, bbox_east, bbox_north, boundary_geojson)
       VALUES (?, ?, 1, NULL, NULL, 1, ?, ?, ?, ?, ?)`,
    )
    .run(`bnd_${placeId}`, placeId, bbox.west, bbox.south, bbox.east, bbox.north, geometry);
};

const updateBoundary = (
  sqlite: DatabaseSync,
  placeId: string,
  bbox: { west: number; south: number; east: number; north: number },
  geometry: string,
): void => {
  sqlite
    .prepare(
      `UPDATE place_boundaries
          SET bbox_west = ?, bbox_south = ?, bbox_east = ?, bbox_north = ?, boundary_geojson = ?
        WHERE place_id = ? AND is_primary = 1`,
    )
    .run(bbox.west, bbox.south, bbox.east, bbox.north, geometry, placeId);
};

const addRights = (sqlite: DatabaseSync, id: string, consent: string): void => {
  sqlite
    .prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', ?)")
    .run(id, consent);
};

const addObservation = (
  sqlite: DatabaseSync,
  id: string,
  lat: number,
  lng: number,
  observedAt: string,
  publicCell = FINE_CELL,
): void => {
  sqlite
    .prepare(
      "INSERT INTO observations (observation_id, exact_lat, exact_lng, observed_at, visibility, emergency_hidden) VALUES (?, ?, ?, ?, 'public', 0)",
    )
    .run(id, lat, lng, observedAt);
  sqlite
    .prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, updated_at) VALUES (?, ?, ?)")
    .run(id, publicCell, observedAt);
};

const addPhoto = (sqlite: DatabaseSync, assetId: string, observationId: string, mime = "image/jpeg", state = "uploaded"): void => {
  sqlite
    .prepare("INSERT INTO asset_ledger (asset_id, observation_id, mime, processing_state) VALUES (?, ?, ?, ?)")
    .run(assetId, observationId, mime, state);
};

const cellsFor = (sqlite: DatabaseSync, placeId: string) =>
  sqlite
    .prepare("SELECT * FROM place_estimate_cells WHERE place_id = ? ORDER BY cell_row, cell_col")
    .all(placeId) as Array<Record<string, unknown>>;

const cellById = (sqlite: DatabaseSync, cellId: string) =>
  sqlite.prepare("SELECT * FROM place_estimate_cells WHERE cell_id = ?").get(cellId) as Record<string, unknown> | undefined;

const storedFingerprint = (sqlite: DatabaseSync, key: string): string | undefined =>
  (sqlite.prepare("SELECT value FROM backfill_state WHERE key = ?").get(key) as { value: string } | undefined)?.value;

const expireRecomputeEvaluation = (sqlite: DatabaseSync): void => {
  sqlite
    .prepare(
      "INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .run("place_estimate_recompute_evaluated_at", "2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.000Z");
};

async function addStaleSatellitePlace(
  sqlite: DatabaseSync,
  db: Env["OBS_DB"],
  placeId: string,
): Promise<void> {
  const now = Date.now();
  addPlace(sqlite, placeId);
  addBoundary(sqlite, placeId, BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, `r-${placeId}`, 35.6001, 139.7001, new Date(now - DAY_MS).toISOString());
  addRights(sqlite, `r-${placeId}`, "public_summary");
  await refreshPlaceEstimateGround(db, placeId, now);
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.5, sat_ndvi_mean = 0.6, sat_updated_at = ?, sat_source = 'sentinel-2',
              est_updated_at = ?
        WHERE place_id = ?`,
    )
    .run(new Date(now - 60_000).toISOString(), new Date(now - 120_000).toISOString(), placeId);
}

function withForcedPlaceFailure(db: Env["OBS_DB"], placeId: string): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      const statement = db.prepare(query);
      return {
        bind(...args: unknown[]) {
          if (query.includes("FROM place_estimate_cells") && String(args[0]) === placeId) {
            throw new Error(`forced failure for ${placeId}`);
          }
          return statement.bind(...(args as never[]));
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
  } as unknown as Env["OBS_DB"];
}

async function createStaleSatelliteGuardDb() {
  const { sqlite, db } = createEstimateDb();
  const liveNow = Date.now();
  addPlace(sqlite, "place-satellite-guard");
  addBoundary(sqlite, "place-satellite-guard", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-satellite-guard", 35.6001, 139.7001, new Date(liveNow - DAY_MS).toISOString());
  addRights(sqlite, "r-satellite-guard", "public_summary");
  await refreshPlaceEstimateGround(db, "place-satellite-guard", liveNow);
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.5, sat_ndvi_mean = 0.6, sat_updated_at = ?, sat_source = 'sentinel-2'
        WHERE place_id = ?`,
    )
    .run(new Date(liveNow + 1000).toISOString(), "place-satellite-guard");
  return { sqlite, db };
}

test("recomputeEstimate covers the sat-absent and sat-present confidence branches", () => {
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: null,
      satAgreement: null,
      groundRecordCount: 0,
      groundPhotoCount: 0,
      groundLastRecordAt: null,
      nowMs: NOW_MS,
    }),
    { estVegFraction: null, estConfidence: 0 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: null,
      satAgreement: null,
      groundRecordCount: 2,
      groundPhotoCount: 0,
      groundLastRecordAt: null,
      nowMs: NOW_MS,
    }),
    { estVegFraction: null, estConfidence: 0.25 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: null,
      satAgreement: null,
      groundRecordCount: 1,
      groundPhotoCount: 0,
      groundLastRecordAt: "2026-05-01T00:00:00Z",
      nowMs: NOW_MS,
    }),
    { estVegFraction: null, estConfidence: 0.45 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: null,
      satAgreement: null,
      groundRecordCount: 1,
      groundPhotoCount: 5,
      groundLastRecordAt: "2024-01-01T00:00:00Z",
      nowMs: NOW_MS,
    }),
    { estVegFraction: null, estConfidence: 0.45 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: 0.4,
      satAgreement: true,
      groundRecordCount: 0,
      groundPhotoCount: 0,
      groundLastRecordAt: null,
      nowMs: NOW_MS,
    }),
    { estVegFraction: 0.4, estConfidence: 0.55 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: 0.4,
      satAgreement: false,
      groundRecordCount: 0,
      groundPhotoCount: 0,
      groundLastRecordAt: null,
      nowMs: NOW_MS,
    }),
    { estVegFraction: 0.4, estConfidence: 0.35 },
  );
  assert.deepEqual(
    recomputeEstimate({
      satVegFraction: 0.4,
      satAgreement: true,
      groundRecordCount: 1,
      groundPhotoCount: 0,
      groundLastRecordAt: "2026-05-01T00:00:00Z",
      nowMs: NOW_MS,
    }),
    { estVegFraction: 0.4, estConfidence: 1 },
  );
});

test("generatePlaceCells builds in-polygon centers and omits a bbox cell outside the polygon", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-grid");
  addBoundary(sqlite, "place-grid", L_SHAPE_BBOX, lShapePolygon(L_SHAPE_BBOX));
  const count = await generatePlaceCells(db, "place-grid");
  const rows = cellsFor(sqlite, "place-grid");
  assert.equal(count, rows.length);
  assert.equal(count, 79);
  assert.ok(rows.every((row) => row.place_id === "place-grid"));
  const ids = rows.map((row) => String(row.cell_id));
  assert.ok(ids.indexOf("pec_place-grid_0_0") >= 0);
  assert.ok(ids.indexOf("pec_place-grid_0_8") >= 0);
  assert.ok(ids.indexOf("pec_place-grid_10_0") >= 0);
  assert.ok(ids.indexOf("pec_place-grid_10_8") < 0);
  const lngStep = 0.00027 / Math.cos((((L_SHAPE_BBOX.south + L_SHAPE_BBOX.north) / 2) * Math.PI) / 180);
  const corner = cellById(sqlite, "pec_place-grid_0_0");
  assert.equal(corner?.cell_row, 0);
  assert.equal(corner?.cell_col, 0);
  assert.equal(corner?.center_lat, Number((L_SHAPE_BBOX.south + 0.5 * 0.00027).toFixed(6)));
  assert.equal(corner?.center_lng, Number((L_SHAPE_BBOX.west + 0.5 * lngStep).toFixed(6)));
});

test("generatePlaceCells includes a cell whose center is outside the polygon when its coverage reaches 30 percent", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-coverage-in");
  addBoundary(sqlite, "place-coverage-in", TRIANGLE_BBOX, trianglePolygon(TRIANGLE_BBOX));
  const count = await generatePlaceCells(db, "place-coverage-in");
  assert.equal(count, 24);
  const cell = cellById(sqlite, "pec_place-coverage-in_4_2");
  assert.ok(cell);
  const geometry = parsePlaceAtlasGeometry(trianglePolygon(TRIANGLE_BBOX));
  assert.ok(geometry);
  assert.equal(pointInPlaceAtlasGeometry(Number(cell?.center_lng), Number(cell?.center_lat), geometry), false);
});

test("generatePlaceCells excludes a boundary cell whose coverage stays below 30 percent", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-coverage-out");
  addBoundary(sqlite, "place-coverage-out", TRIANGLE_BBOX, trianglePolygon(TRIANGLE_BBOX));
  const count = await generatePlaceCells(db, "place-coverage-out");
  assert.equal(count, 24);
  assert.ok(cellById(sqlite, "pec_place-coverage-out_2_3"));
  assert.equal(cellById(sqlite, "pec_place-coverage-out_3_3"), undefined);
});

test("generatePlaceCells includes a cell above 30 percent coverage that the 3x3 sample missed", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-coverage-refined");
  const boundaryGeometry = coverageSamplePolygon(TRIANGLE_BBOX, 2, 2);
  addBoundary(sqlite, "place-coverage-refined", TRIANGLE_BBOX, boundaryGeometry);
  const geometry = parsePlaceAtlasGeometry(boundaryGeometry);
  assert.ok(geometry);
  assert.ok(sampledInsideCount(geometry, TRIANGLE_BBOX, 2, 2, 3) < 3);
  assert.ok(sampledInsideCount(geometry, TRIANGLE_BBOX, 2, 2, 10) >= 30);
  const count = await generatePlaceCells(db, "place-coverage-refined");
  assert.ok(count >= 1);
  assert.ok(cellById(sqlite, "pec_place-coverage-refined_2_2"));
});

test("refreshPlaceEstimateGround counts a boundary record in a cell the center rule omits", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-coverage-record");
  addBoundary(sqlite, "place-coverage-record", TRIANGLE_BBOX, trianglePolygon(TRIANGLE_BBOX));
  addObservation(sqlite, "edge-1", 35.6011, 139.7007, "2026-05-20T09:00:00Z");
  addRights(sqlite, "edge-1", "public_summary");
  const result = await refreshPlaceEstimateGround(db, "place-coverage-record", NOW_MS);
  assert.deepEqual(result, { cells: 24, records: 1 });
  assert.equal(cellById(sqlite, "pec_place-coverage-record_4_2")?.ground_record_count, 1);
  const pairs = sqlite
    .prepare("SELECT cell_id, record_id FROM place_estimate_cell_records ORDER BY cell_id, record_id")
    .all() as Array<Record<string, unknown>>;
  assert.deepEqual(
    pairs.map((row) => [row.cell_id, row.record_id]),
    [["pec_place-coverage-record_4_2", "edge-1"]],
  );
});

test("refreshPlaceEstimateGround counts eligible records, rewrites cell records, preserves sat, and rebuilds on boundary change", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-refresh");
  addBoundary(sqlite, "place-refresh", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r1", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addObservation(sqlite, "r2", 35.6002, 139.7002, "2026-05-21T09:00:00Z");
  addObservation(sqlite, "r3", 35.601, 139.701, "2026-05-19T09:00:00Z");
  addObservation(sqlite, "r-private", 35.6003, 139.7003, "2026-05-20T09:00:00Z");
  addObservation(sqlite, "r-coarse", 35.6003, 139.7003, "2026-05-20T09:00:00Z", "cell:35.6,139.7");
  addObservation(sqlite, "r-fresh", 35.6003, 139.7003, "2026-05-31T23:00:00Z");
  addRights(sqlite, "r1", "public_summary");
  addRights(sqlite, "r2", "external_export");
  addRights(sqlite, "r3", "public_summary");
  addRights(sqlite, "r-private", "private");
  addRights(sqlite, "r-coarse", "public_summary");
  addRights(sqlite, "r-fresh", "public_summary");
  addPhoto(sqlite, "a1", "r1", "image/jpeg", "uploaded");
  addPhoto(sqlite, "a2", "r1", "image/png", "uploaded");
  addPhoto(sqlite, "a3", "r1", "application/pdf", "uploaded");
  addPhoto(sqlite, "a4", "r1", "image/jpeg", "awaiting_upload");
  addPhoto(sqlite, "a5", "r2", "image/jpeg", "failed");
  const first = await refreshPlaceEstimateGround(db, "place-refresh", NOW_MS);
  assert.deepEqual(first, { cells: 99, records: 3 });
  const firstCell = cellById(sqlite, "pec_place-refresh_0_0");
  assert.equal(firstCell?.ground_record_count, 2);
  assert.equal(firstCell?.ground_photo_count, 2);
  assert.equal(firstCell?.ground_last_record_at, "2026-05-21T09:00:00Z");
  assert.equal(firstCell?.ground_updated_at, NOW_ISO);
  assert.equal(firstCell?.est_veg_fraction, null);
  assert.equal(firstCell?.est_confidence, 0.45);
  assert.equal(firstCell?.sat_veg_fraction, null);
  const secondCell = cellById(sqlite, "pec_place-refresh_3_3");
  assert.equal(secondCell?.ground_record_count, 1);
  assert.equal(secondCell?.ground_photo_count, 0);
  assert.equal(secondCell?.ground_last_record_at, "2026-05-19T09:00:00Z");
  const emptyCell = cellById(sqlite, "pec_place-refresh_1_1");
  assert.equal(emptyCell?.ground_record_count, 0);
  assert.equal(emptyCell?.ground_photo_count, 0);
  assert.equal(emptyCell?.ground_last_record_at, null);
  assert.equal(emptyCell?.est_confidence, 0);
  const pairs = sqlite
    .prepare("SELECT cell_id, record_id, counted_at FROM place_estimate_cell_records ORDER BY cell_id, record_id")
    .all() as Array<Record<string, unknown>>;
  assert.deepEqual(
    pairs.map((row) => [row.cell_id, row.record_id, row.counted_at]),
    [
      ["pec_place-refresh_0_0", "r1", NOW_ISO],
      ["pec_place-refresh_0_0", "r2", NOW_ISO],
      ["pec_place-refresh_3_3", "r3", NOW_ISO],
    ],
  );
  assert.ok(!pairs.some((row) => row.record_id === "r-private" || row.record_id === "r-coarse" || row.record_id === "r-fresh"));
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.5, sat_canopy_fraction = 0.4, sat_ndvi_mean = 0.6,
              sat_winter_ndvi_mean = 0.2, sat_updated_at = '2026-05-01T00:00:00Z', sat_source = 'sentinel-2'
        WHERE cell_id = 'pec_place-refresh_0_0'`,
    )
    .run();
  const second = await refreshPlaceEstimateGround(db, "place-refresh", NOW_MS);
  assert.deepEqual(second, { cells: 99, records: 3 });
  const preserved = cellById(sqlite, "pec_place-refresh_0_0");
  assert.equal(preserved?.sat_veg_fraction, 0.5);
  assert.equal(preserved?.sat_canopy_fraction, 0.4);
  assert.equal(preserved?.sat_ndvi_mean, 0.6);
  assert.equal(preserved?.sat_winter_ndvi_mean, 0.2);
  assert.equal(preserved?.sat_updated_at, "2026-05-01T00:00:00Z");
  assert.equal(preserved?.sat_source, "sentinel-2");
  assert.equal(preserved?.est_veg_fraction, 0.5);
  assert.equal(preserved?.est_confidence, 1);
  assert.equal(cellById(sqlite, "pec_place-refresh_3_3")?.sat_veg_fraction, null);
  const smaller = { west: 139.7, south: 35.6, east: 139.702, north: 35.602 };
  updateBoundary(sqlite, "place-refresh", smaller, rectanglePolygon(smaller));
  const rebuilt = await refreshPlaceEstimateGround(db, "place-refresh", NOW_MS);
  assert.deepEqual(rebuilt, { cells: 48, records: 3 });
  assert.equal(cellById(sqlite, "pec_place-refresh_0_8"), undefined);
  assert.equal(cellById(sqlite, "pec_place-refresh_10_8"), undefined);
  assert.equal(cellById(sqlite, "pec_place-refresh_0_0")?.sat_veg_fraction, null);
  const rebuiltPairs = sqlite
    .prepare("SELECT cell_id, record_id FROM place_estimate_cell_records ORDER BY cell_id, record_id")
    .all() as Array<Record<string, unknown>>;
  assert.equal(rebuiltPairs.length, 3);
  assert.ok(rebuiltPairs.every((row) => String(row.cell_id).indexOf("pec_place-refresh_") === 0));
});

test("runScheduledPlaceEstimateGroundRefresh refreshes only the stale places within the limit", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-a");
  addBoundary(sqlite, "place-a", BBOX, rectanglePolygon(BBOX));
  addPlace(sqlite, "place-b");
  addBoundary(sqlite, "place-b", BBOX, rectanglePolygon(BBOX));
  addPlace(sqlite, "place-hidden", "draft");
  addBoundary(sqlite, "place-hidden", BBOX, rectanglePolygon(BBOX));
  const refreshed = await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 1);
  assert.equal(refreshed, 1);
  assert.ok(cellsFor(sqlite, "place-a").length > 0);
  assert.equal(cellsFor(sqlite, "place-b").length, 0);
  assert.equal(cellsFor(sqlite, "place-hidden").length, 0);
});

test("runScheduledPlaceEstimateGroundRefresh reselects a place after a counted record readmodel row is deleted", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-withdrawn");
  addBoundary(sqlite, "place-withdrawn", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-withdrawn", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-withdrawn", "public_summary");
  addPhoto(sqlite, "a-withdrawn", "r-withdrawn");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cellId = "pec_place-withdrawn_0_0";
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  assert.equal(cellById(sqlite, cellId)?.ground_photo_count, 1);
  assert.equal(cellById(sqlite, cellId)?.ground_last_record_at, "2026-05-20T09:00:00Z");
  sqlite.prepare("DELETE FROM readmodel_public_observations WHERE observation_id = ?").run("r-withdrawn");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cleared = cellById(sqlite, cellId);
  assert.equal(cleared?.ground_record_count, 0);
  assert.equal(cleared?.ground_photo_count, 0);
  assert.equal(cleared?.ground_last_record_at, null);
  assert.equal(cleared?.est_confidence, 0);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS total FROM place_estimate_cell_records").get() as { total: number }).total), 0);
});

test("runScheduledPlaceEstimateGroundRefresh refreshes a hide-affected place before a place with no cells", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-b-withdrawn");
  addBoundary(sqlite, "place-b-withdrawn", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-b-withdrawn", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-b-withdrawn", "public_summary");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cellId = "pec_place-b-withdrawn_0_0";
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  sqlite.prepare("DELETE FROM readmodel_public_observations WHERE observation_id = ?").run("r-b-withdrawn");
  addPlace(sqlite, "place-a-bootstrap");
  addBoundary(sqlite, "place-a-bootstrap", BBOX, rectanglePolygon(BBOX));
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 1), 1);
  const cleared = cellById(sqlite, cellId);
  assert.equal(cleared?.ground_record_count, 0);
  assert.equal(cleared?.ground_photo_count, 0);
  assert.equal(cleared?.ground_last_record_at, null);
  assert.equal(cellsFor(sqlite, "place-a-bootstrap").length, 0);
});

test("runScheduledPlaceEstimateGroundRefresh reselects a place after a counted record is emergency hidden and its readmodel row is removed", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-emergency-hidden");
  addBoundary(sqlite, "place-emergency-hidden", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-emergency-hidden", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-emergency-hidden", "public_summary");
  addPhoto(sqlite, "a-emergency-hidden", "r-emergency-hidden");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cellId = "pec_place-emergency-hidden_0_0";
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  assert.equal(cellById(sqlite, cellId)?.ground_photo_count, 1);
  sqlite.prepare("UPDATE observations SET emergency_hidden = 1 WHERE observation_id = ?").run("r-emergency-hidden");
  sqlite.prepare("DELETE FROM readmodel_public_observations WHERE observation_id = ?").run("r-emergency-hidden");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cleared = cellById(sqlite, cellId);
  assert.equal(cleared?.ground_record_count, 0);
  assert.equal(cleared?.ground_photo_count, 0);
  assert.equal(cleared?.ground_last_record_at, null);
  assert.equal(cleared?.est_confidence, 0);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS total FROM place_estimate_cell_records").get() as { total: number }).total), 0);
});

test("runScheduledPlaceEstimateGroundRefresh reselects a place after a counted record observation is emergency hidden", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-hidden-observation");
  addBoundary(sqlite, "place-hidden-observation", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-hidden-observation", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-hidden-observation", "public_summary");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cellId = "pec_place-hidden-observation_0_0";
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  sqlite.prepare("UPDATE observations SET emergency_hidden = 1 WHERE observation_id = ?").run("r-hidden-observation");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 0);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS total FROM place_estimate_cell_records").get() as { total: number }).total), 0);
});

test("runScheduledPlaceEstimateGroundRefresh does not reselect a place whose counted records stay eligible", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-current");
  addBoundary(sqlite, "place-current", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-current", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-current", "public_summary");
  addPhoto(sqlite, "a-current", "r-current");
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  const cellId = "pec_place-current_0_0";
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 0);
  assert.equal(cellById(sqlite, cellId)?.ground_record_count, 1);
  assert.equal(cellById(sqlite, cellId)?.ground_photo_count, 1);
  assert.equal(Number((sqlite.prepare("SELECT COUNT(*) AS total FROM place_estimate_cell_records").get() as { total: number }).total), 1);
});

test("runScheduledPlaceEstimateRecompute folds satellite values that landed after the last estimate into est", async () => {
  const { sqlite, db } = createEstimateDb();
  const liveNow = Date.now();
  addPlace(sqlite, "place-sat-landed");
  addBoundary(sqlite, "place-sat-landed", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-sat", 35.6001, 139.7001, new Date(liveNow - DAY_MS).toISOString());
  addRights(sqlite, "r-sat", "public_summary");
  const cellId = "pec_place-sat-landed_0_0";
  await refreshPlaceEstimateGround(db, "place-sat-landed", liveNow);
  assert.equal(cellById(sqlite, cellId)?.est_veg_fraction, null);
  assert.equal(cellById(sqlite, cellId)?.est_confidence, 0.45);
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.5, sat_canopy_fraction = 0.4, sat_ndvi_mean = 0.6,
              sat_winter_ndvi_mean = 0.2, sat_updated_at = ?, sat_source = 'sentinel-2'
        WHERE cell_id = ?`,
    )
    .run(new Date(liveNow + 1000).toISOString(), cellId);
  const before = cellById(sqlite, cellId);
  assert.ok(before);
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 1);
  const after = cellById(sqlite, cellId);
  assert.ok(after);
  assert.equal(after.est_veg_fraction, 0.5);
  assert.equal(after.est_confidence, 1);
  assert.equal(typeof after.est_updated_at, "string");
  for (const column of [
    "sat_veg_fraction",
    "sat_canopy_fraction",
    "sat_ndvi_mean",
    "sat_winter_ndvi_mean",
    "sat_updated_at",
    "sat_source",
    "ground_record_count",
    "ground_photo_count",
    "ground_last_record_at",
    "ground_updated_at",
  ]) {
    assert.equal(after[column], before[column], column);
  }
  assert.equal(await recomputePlaceEstimates(db, "place-sat-landed", liveNow + 2000), 0);
});

test("runScheduledPlaceEstimateRecompute picks up satellite writes at or before the previous satellite maximum", async () => {
  const { sqlite, db } = createEstimateDb();
  const liveNow = Date.now();
  const placeIds = ["place-sat-max", "place-sat-same", "place-sat-past"];
  for (const placeId of placeIds) {
    addPlace(sqlite, placeId);
    addBoundary(sqlite, placeId, BBOX, rectanglePolygon(BBOX));
    addObservation(sqlite, `r-${placeId}`, 35.6001, 139.7001, new Date(liveNow - DAY_MS).toISOString());
    addRights(sqlite, `r-${placeId}`, "public_summary");
    await refreshPlaceEstimateGround(db, placeId, liveNow - 600_000);
  }
  const maxSatAt = new Date(liveNow - 60_000).toISOString();
  const cellId = (placeId: string) => `pec_${placeId}_0_0`;
  const writeSat = (cell: string, vegFraction: number, ndviMean: number, satUpdatedAt: string) => {
    sqlite
      .prepare(
        `UPDATE place_estimate_cells
            SET sat_veg_fraction = ?, sat_ndvi_mean = ?, sat_updated_at = ?, sat_source = 'sentinel-2'
          WHERE cell_id = ?`,
      )
      .run(vegFraction, ndviMean, satUpdatedAt, cell);
  };

  writeSat(cellId("place-sat-max"), 0.5, 0.6, maxSatAt);
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 1);
  assert.equal(cellById(sqlite, cellId("place-sat-max"))?.est_veg_fraction, 0.5);

  writeSat(cellId("place-sat-same"), 0.4, 0.5, maxSatAt);
  writeSat(cellId("place-sat-past"), 0.3, 0.2, new Date(liveNow - 120_000).toISOString());
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 2);
  assert.equal(cellById(sqlite, cellId("place-sat-same"))?.est_veg_fraction, 0.4);
  assert.equal(cellById(sqlite, cellId("place-sat-past"))?.est_veg_fraction, 0.3);
  assert.equal(cellById(sqlite, cellId("place-sat-max"))?.est_veg_fraction, 0.5);
});

test("runScheduledPlaceEstimateRecompute skips a place whose estimate is newer than its satellite values", async () => {
  const { sqlite, db } = createEstimateDb();
  const liveNow = Date.now();
  addPlace(sqlite, "place-est-newer");
  addBoundary(sqlite, "place-est-newer", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-est-newer", 35.6001, 139.7001, new Date(liveNow - DAY_MS).toISOString());
  addRights(sqlite, "r-est-newer", "public_summary");
  const cellId = "pec_place-est-newer_0_0";
  await refreshPlaceEstimateGround(db, "place-est-newer", liveNow);
  const estimateBefore = cellById(sqlite, cellId);
  assert.ok(estimateBefore);
  assert.equal(estimateBefore.est_confidence, 0.45);
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.7, sat_ndvi_mean = 0.8, sat_updated_at = ?, sat_source = 'sentinel-2'
        WHERE cell_id = ?`,
    )
    .run(new Date(liveNow - 1000).toISOString(), cellId);
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 0);
  const after = cellById(sqlite, cellId);
  assert.ok(after);
  assert.equal(after.est_veg_fraction, null);
  assert.equal(after.est_confidence, 0.45);
  assert.equal(after.est_updated_at, estimateBefore.est_updated_at);
  assert.equal(after.sat_veg_fraction, 0.7);
});

test("recomputePlaceEstimates leaves a place without satellite values unchanged", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-no-sat");
  addBoundary(sqlite, "place-no-sat", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-no-sat", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-no-sat", "public_summary");
  await refreshPlaceEstimateGround(db, "place-no-sat", NOW_MS);
  const before = cellsFor(sqlite, "place-no-sat");
  assert.ok(before.length > 0);
  assert.equal(await recomputePlaceEstimates(db, "place-no-sat", NOW_MS), 0);
  assert.deepEqual(cellsFor(sqlite, "place-no-sat"), before);
});

test("runScheduledPlaceEstimateRecompute runs the stale satellite scan even when a legacy stored watermark matches the satellite maximum", async () => {
  const guarded = await createStaleSatelliteGuardDb();
  const maxSat = (guarded.sqlite.prepare("SELECT MAX(sat_updated_at) AS m FROM place_estimate_cells").get() as { m: string }).m;
  guarded.sqlite
    .prepare("INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?)")
    .run("place_estimate_sat_watermark", maxSat, NOW_ISO);
  const queries: string[] = [];
  const recording = {
    prepare(sql: string) {
      queries.push(sql);
      return guarded.db.prepare(sql);
    },
  };

  expireRecomputeEvaluation(guarded.sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: recording as never }, 5), 1);
  assert.equal(queries.some((query) => query.includes("MAX(sat_updated_at)")), false);
  assert.equal(queries.some((query) => query.includes("COALESCE(c.est_updated_at")), true);
  assert.equal(cellById(guarded.sqlite, "pec_place-satellite-guard_0_0")?.est_veg_fraction, 0.5);
});

test("runScheduledPlaceEstimateRecompute rescans on every evaluation on the migration-applied schema where observations has no updated_at", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const columns = (sqlite.prepare("PRAGMA table_info(observations)").all() as Array<{ name: string }>)
    .map((column) => column.name);
  assert.equal(columns.includes("updated_at"), false);

  const now = Date.now();
  const observedAt = new Date(now - DAY_MS).toISOString();
  const placeId = "place-guard-prod";
  const recordId = "r-guard-prod";
  sqlite
    .prepare(
      `INSERT INTO places (place_id, canonical_name, canonical_name_normalized, place_kind, public_profile_status, municipality, prefecture)
       VALUES (?, ?, ?, 'park', 'published', '浜松市', '静岡県')`,
    )
    .run(placeId, "検証公園", "検証公園");
  sqlite
    .prepare(
      `INSERT INTO place_boundaries
         (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, is_primary,
          bbox_west, bbox_south, bbox_east, bbox_north)
       VALUES (?, ?, 'polygon', ?, 'test', 1, ?, ?, ?, ?)`,
    )
    .run(`b-${placeId}`, placeId, rectanglePolygon(BBOX), BBOX.west, BBOX.south, BBOX.east, BBOX.north);
  sqlite
    .prepare(
      `INSERT INTO observations
         (observation_id, draft_id, owner_user_id, observed_at, exact_lat, exact_lng, public_cell, visibility)
       VALUES (?, ?, 'u1', ?, ?, ?, ?, 'public')`,
    )
    .run(recordId, `d-${recordId}`, observedAt, 35.6001, 139.7001, FINE_CELL);
  sqlite
    .prepare(
      "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, updated_at) VALUES (?, ?, ?, ?)",
    )
    .run(recordId, FINE_CELL, observedAt, observedAt);
  sqlite
    .prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', 'public_summary')")
    .run(recordId);

  await refreshPlaceEstimateGround(db as never, placeId, now);
  sqlite
    .prepare(
      `UPDATE place_estimate_cells
          SET sat_veg_fraction = 0.5, sat_ndvi_mean = 0.6, sat_updated_at = ?, sat_source = 'sentinel-2',
              est_updated_at = ?
        WHERE place_id = ?`,
    )
    .run(new Date(now - 60_000).toISOString(), new Date(now - 120_000).toISOString(), placeId);

  const queries: string[] = [];
  const recording = {
    prepare(query: string) {
      queries.push(query);
      return db.prepare(query);
    },
  };

  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: recording as never }, 5), 1);
  assert.equal(queries.some((query) => query.includes("COALESCE(c.est_updated_at")), true);
  assert.equal(storedFingerprint(sqlite, "place_estimate_sat_watermark"), undefined);

  queries.length = 0;
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: recording as never }, 5), 0);
  assert.equal(queries.some((query) => query.includes("COALESCE(c.est_updated_at")), true);

  sqlite
    .prepare("UPDATE place_estimate_cells SET sat_updated_at = ? WHERE place_id = ?")
    .run(new Date(now + 60_000).toISOString(), placeId);
  queries.length = 0;
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: recording as never }, 5), 1);
  assert.equal(queries.some((query) => query.includes("COALESCE(c.est_updated_at")), true);
});

test("runScheduledPlaceEstimateRecompute leaves the remainder after a full limit batch and processes it on the next run", async () => {
  const { sqlite, db } = createEstimateDb();
  for (const placeId of ["place-limit-a", "place-limit-b", "place-limit-c"]) {
    await addStaleSatellitePlace(sqlite, db, placeId);
  }

  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 2), 2);

  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 2), 1);
  assert.equal(storedFingerprint(sqlite, "place_estimate_sat_watermark"), undefined);
  assert.equal(
    Number(
      (sqlite
        .prepare("SELECT COUNT(*) AS total FROM place_estimate_cells WHERE sat_updated_at IS NOT NULL AND est_veg_fraction = 0.5")
        .get() as { total: number }).total,
    ),
    3 * 99,
  );
});

test("runScheduledPlaceEstimateRecompute retries a failed place on the next run without recording a watermark", async () => {
  const { sqlite, db } = createEstimateDb();
  await addStaleSatellitePlace(sqlite, db, "place-fail-a");
  await addStaleSatellitePlace(sqlite, db, "place-fail-b");
  const failedCellId = "pec_place-fail-a_0_0";
  const failedEstimateBefore = cellById(sqlite, failedCellId)?.est_updated_at;
  assert.ok(failedEstimateBefore);

  const failing = withForcedPlaceFailure(db, "place-fail-a");
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: failing }, 5), 1);
  assert.equal(storedFingerprint(sqlite, "place_estimate_sat_watermark"), undefined);
  assert.equal(cellById(sqlite, failedCellId)?.est_updated_at, failedEstimateBefore);

  // The failed place still has an estimate older than its satellite values and
  // is the only stale place, so the next run retries exactly it.
  expireRecomputeEvaluation(sqlite);
  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 1);
  assert.notEqual(cellById(sqlite, failedCellId)?.est_updated_at, failedEstimateBefore);
  assert.equal(storedFingerprint(sqlite, "place_estimate_sat_watermark"), undefined);
});

test("runScheduledPlaceEstimateRecompute skips the stale satellite scan and recompute within 30 minutes of the last evaluation", async () => {
  const { sqlite, db } = await createStaleSatelliteGuardDb();
  const evaluatedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  sqlite
    .prepare("INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?)")
    .run("place_estimate_recompute_evaluated_at", evaluatedAt, evaluatedAt);
  const queries: string[] = [];
  const recording = {
    prepare(query: string) {
      queries.push(query);
      return db.prepare(query);
    },
  };

  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: recording as never }, 5), 0);
  assert.equal(queries.some((query) => query.includes("COALESCE(c.est_updated_at")), false);
  assert.equal(queries.some((query) => query.includes("COUNT(*)")), false);
  assert.equal(storedFingerprint(sqlite, "place_estimate_recompute_evaluated_at"), evaluatedAt);
  assert.equal(cellById(sqlite, "pec_place-satellite-guard_0_0")?.est_veg_fraction, null);
});

test("runScheduledPlaceEstimateRecompute evaluates and updates the evaluation timestamp after 30 minutes", async () => {
  const { sqlite, db } = await createStaleSatelliteGuardDb();
  const oldEvaluatedAt = new Date(Date.now() - 31 * 60_000).toISOString();
  sqlite
    .prepare("INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?)")
    .run("place_estimate_recompute_evaluated_at", oldEvaluatedAt, oldEvaluatedAt);

  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: db }, 5), 1);
  const updated = storedFingerprint(sqlite, "place_estimate_recompute_evaluated_at");
  assert.equal(typeof updated, "string");
  assert.notEqual(updated, oldEvaluatedAt);
  assert.ok(Date.parse(String(updated)) >= Date.now() - 5_000);
  assert.equal(cellById(sqlite, "pec_place-satellite-guard_0_0")?.est_veg_fraction, 0.5);
});

test("runScheduledPlaceEstimateRecompute proceeds when the evaluation state read fails", async () => {
  const { sqlite, db } = createEstimateDb();
  await addStaleSatellitePlace(sqlite, db, "place-state-read-fail");
  const failing = {
    prepare(query: string) {
      const statement = db.prepare(query);
      return {
        bind(...args: unknown[]) {
          if (query.includes("SELECT value FROM backfill_state") && args[0] === "place_estimate_recompute_evaluated_at") {
            throw new Error("forced state read failure");
          }
          return statement.bind(...(args as never[]));
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
  } as unknown as Env["OBS_DB"];

  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: failing }, 5), 1);
  assert.equal(cellById(sqlite, "pec_place-state-read-fail_0_0")?.est_veg_fraction, 0.5);
});

test("runScheduledPlaceEstimateRecompute proceeds when the evaluation state write fails", async () => {
  const { sqlite, db } = createEstimateDb();
  await addStaleSatellitePlace(sqlite, db, "place-state-write-fail");
  const failing = {
    prepare(query: string) {
      const statement = db.prepare(query);
      return {
        bind(...args: unknown[]) {
          const bound = statement.bind(...(args as never[]));
          return {
            bind: (...next: unknown[]) => bound.bind(...(next as never[])),
            first: () => bound.first(),
            all: () => bound.all(),
            run: async () => {
              if (query.includes("INSERT INTO backfill_state") && args[0] === "place_estimate_recompute_evaluated_at") {
                throw new Error("forced state write failure");
              }
              return bound.run();
            },
          };
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
  } as unknown as Env["OBS_DB"];

  assert.equal(await runScheduledPlaceEstimateRecompute({ OBS_DB: failing }, 5), 1);
  assert.equal(cellById(sqlite, "pec_place-state-write-fail_0_0")?.est_veg_fraction, 0.5);
});

test("refreshPlaceEstimateGround upserts the place ground state timestamp", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-ground-state");
  addBoundary(sqlite, "place-ground-state", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-ground-state", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-ground-state", "public_summary");
  const stateRow = () =>
    sqlite
      .prepare("SELECT place_id, ground_updated_at FROM place_estimate_ground_state WHERE place_id = ?")
      .get("place-ground-state") as { place_id: string; ground_updated_at: string } | undefined;

  const first = await refreshPlaceEstimateGround(db, "place-ground-state", NOW_MS);
  assert.deepEqual(first, { cells: 99, records: 1 });
  assert.equal(stateRow()?.place_id, "place-ground-state");
  assert.equal(stateRow()?.ground_updated_at, NOW_ISO);

  const laterIso = new Date(NOW_MS + 60_000).toISOString();
  const second = await refreshPlaceEstimateGround(db, "place-ground-state", NOW_MS + 60_000);
  assert.deepEqual(second, { cells: 99, records: 1 });
  assert.equal(stateRow()?.ground_updated_at, laterIso);
  assert.equal(
    Number(
      (sqlite
        .prepare("SELECT COUNT(*) AS total FROM place_estimate_ground_state WHERE place_id = ?")
        .get("place-ground-state") as { total: number }).total,
    ),
    1,
  );
});

test("runScheduledPlaceEstimateGroundRefresh selects a place whose changed record falls inside its published primary bbox", async () => {
  const { sqlite, db } = createEstimateDb();
  addPlace(sqlite, "place-changed");
  addBoundary(sqlite, "place-changed", BBOX, rectanglePolygon(BBOX));
  addObservation(sqlite, "r-changed-base", 35.6001, 139.7001, "2026-05-20T09:00:00Z");
  addRights(sqlite, "r-changed-base", "public_summary");
  assert.deepEqual(await refreshPlaceEstimateGround(db, "place-changed", NOW_MS), { cells: 99, records: 1 });
  addObservation(sqlite, "r-changed-new", 35.6002, 139.7002, new Date(NOW_MS + 60_000).toISOString());
  addRights(sqlite, "r-changed-new", "public_summary");

  const farBbox = { west: 139.8, south: 35.6, east: 139.803, north: 35.603 };
  addPlace(sqlite, "place-far");
  addBoundary(sqlite, "place-far", farBbox, rectanglePolygon(farBbox));
  await refreshPlaceEstimateGround(db, "place-far", NOW_MS + 120_000);
  addObservation(sqlite, "r-far-new", 35.6002, 139.9002, new Date(NOW_MS + 180_000).toISOString());
  addRights(sqlite, "r-far-new", "public_summary");

  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 1);
  assert.equal(cellById(sqlite, "pec_place-changed_0_0")?.ground_record_count, 2);
  assert.equal(cellById(sqlite, "pec_place-far_0_0")?.ground_record_count, 0);
  assert.equal(await runScheduledPlaceEstimateGroundRefresh({ OBS_DB: db }, 5), 0);
});
