import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";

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

function buildEnv(obs: DatabaseSync): Env {
  const core = new DatabaseSync(":memory:");
  core.exec(`
    CREATE TABLE auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role_name TEXT NOT NULL,
      rank_label TEXT,
      banned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      last_used_at TEXT
    );
  `);
  return {
    ENVIRONMENT: "production",
    CORE_DB: wrapSqlite(core),
    OBS_DB: wrapSqlite(obs),
  } as unknown as Env;
}

function createFieldDetailSchema(obs: DatabaseSync) {
  obs.exec(`
    CREATE TABLE production_import_field_detail_readmodel (
      field_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      admin_level TEXT,
      name TEXT NOT NULL,
      name_kana TEXT,
      summary TEXT,
      prefecture TEXT,
      city TEXT,
      public_cell TEXT NOT NULL,
      public_lat REAL,
      public_lng REAL,
      radius_m INTEGER,
      area_ha REAL,
      has_polygon INTEGER NOT NULL DEFAULT 0,
      has_simplified_geometry INTEGER NOT NULL DEFAULT 0,
      certification_id TEXT,
      certification_url TEXT,
      official_url TEXT,
      owner_url TEXT,
      story_url TEXT,
      verification_level TEXT,
      verification_method TEXT,
      verification_label TEXT,
      source_confidence REAL,
      valid_from TEXT,
      valid_to TEXT,
      entity_key TEXT,
      updated_at TEXT
    );
  `);
}

const AREA_BBOX = "137.0,34.0,137.1,34.1";

function insertFieldDetail(
  obs: DatabaseSync,
  fieldId: string,
  lat: number | null,
  lng: number | null,
  areaHa: number,
  source = "school"
) {
  obs.prepare(`
    INSERT INTO production_import_field_detail_readmodel (
      field_id, source, name, public_cell, public_lat, public_lng, radius_m, area_ha,
      has_polygon, has_simplified_geometry, verification_level, verification_label, source_confidence
    ) VALUES (?, ?, ?, 'cell:test', ?, ?, 80, ?, 1, 1, 'registry_matched', '確認済み', 0.9)
  `).run(fieldId, source, `地点-${fieldId}`, lat, lng, areaHa);
}

function featuresFieldIds(payload: unknown): string[] {
  const body = payload as { features?: Array<{ properties?: { field_id?: string } }> };
  return (body.features ?? []).map((feature) => feature.properties?.field_id ?? "");
}

test("field detail bbox query: RTREE join and legacy query return the same rows", async () => {
  const obs = new DatabaseSync(":memory:");
  createFieldDetailSchema(obs);
  // Boundary-inclusive rows plus rows just outside and coordinate-less rows.
  insertFieldDetail(obs, "fd-in", 34.05, 137.05, 1);
  insertFieldDetail(obs, "fd-edge-min", 34.0, 137.0, 2);
  insertFieldDetail(obs, "fd-edge-max", 34.1, 137.1, 3);
  insertFieldDetail(obs, "fd-just-out", 34.1, 137.1000001, 4);
  insertFieldDetail(obs, "fd-out", 34.2, 137.2, 5);
  insertFieldDetail(obs, "fd-null", null, null, 6);
  obs.exec(`CREATE VIRTUAL TABLE production_import_field_point_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat)`);
  obs.exec(`
    INSERT INTO production_import_field_point_rtree (id, min_lng, max_lng, min_lat, max_lat)
    SELECT rowid, public_lng, public_lng, public_lat, public_lat
      FROM production_import_field_detail_readmodel
     WHERE public_lat IS NOT NULL AND public_lng IS NOT NULL
  `);

  const env = buildEnv(obs);
  const url = `https://shadow.test/api/v1/map/area-polygons?bbox=${AREA_BBOX}&sources=school`;
  const rtreeBody = await (await worker.fetch(new Request(url), env)).json();
  assert.deepEqual(featuresFieldIds(rtreeBody), ["fd-in", "fd-edge-min", "fd-edge-max"]);

  // Without the RTREE table the same request must fall back to the legacy query.
  obs.exec("DROP TABLE production_import_field_point_rtree");
  const legacyBody = await (await worker.fetch(new Request(url), env)).json();
  assert.deepEqual(legacyBody, rtreeBody);
});

function createAreaPolygonSchema(obs: DatabaseSync) {
  obs.exec(`
    CREATE TABLE production_import_area_polygon_readmodel (
      field_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      admin_level TEXT,
      name TEXT NOT NULL,
      prefecture TEXT,
      city TEXT,
      center_lat REAL NOT NULL,
      center_lng REAL NOT NULL,
      bbox_min_lat REAL NOT NULL,
      bbox_max_lat REAL NOT NULL,
      bbox_min_lng REAL NOT NULL,
      bbox_max_lng REAL NOT NULL,
      area_ha REAL,
      geometry_json TEXT NOT NULL,
      approximate_boundary INTEGER NOT NULL DEFAULT 0,
      boundary_approximation TEXT,
      source_confidence REAL,
      verification_level TEXT,
      verification_label TEXT,
      official_url TEXT,
      owner_url TEXT,
      story_url TEXT,
      certification_url TEXT,
      entity_key TEXT,
      updated_at TEXT
    );
    CREATE TABLE production_import_boundary_provenance_readmodel (
      evidence_id TEXT PRIMARY KEY,
      field_id TEXT NOT NULL,
      source TEXT,
      admin_level TEXT,
      entity_key TEXT,
      license_code TEXT,
      attribution TEXT,
      verification_level TEXT,
      verification_method TEXT,
      verification_label TEXT,
      source_confidence REAL,
      geometry_json TEXT,
      center_lat REAL,
      center_lng REAL,
      bbox_min_lat REAL,
      bbox_max_lat REAL,
      bbox_min_lng REAL,
      bbox_max_lng REAL,
      approximate_boundary INTEGER,
      boundary_approximation TEXT,
      official_url TEXT
    );
  `);
}

function insertAreaPolygon(
  obs: DatabaseSync,
  fieldId: string,
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  areaHa: number,
  source = "school"
) {
  const geometry = JSON.stringify({
    type: "Polygon",
    coordinates: [[[minLng, minLat], [maxLng, minLat], [maxLng, maxLat], [minLng, minLat]]],
  });
  obs.prepare(`
    INSERT INTO production_import_area_polygon_readmodel (
      field_id, source, name, center_lat, center_lng,
      bbox_min_lat, bbox_max_lat, bbox_min_lng, bbox_max_lng,
      area_ha, geometry_json, approximate_boundary, source_confidence,
      verification_level, verification_label
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.9, 'registry_matched', '確認済み')
  `).run(
    fieldId,
    source,
    `区域-${fieldId}`,
    (minLat + maxLat) / 2,
    (minLng + maxLng) / 2,
    minLat,
    maxLat,
    minLng,
    maxLng,
    areaHa,
    geometry
  );
}

test("native area polygon bbox query: RTREE join and legacy query return the same rows", async () => {
  const obs = new DatabaseSync(":memory:");
  createAreaPolygonSchema(obs);
  insertAreaPolygon(obs, "na-in", 137.02, 34.02, 137.08, 34.08, 1);
  // Touching the query edges from inside.
  insertAreaPolygon(obs, "na-edge-min", 137.0, 34.0, 137.01, 34.01, 2);
  insertAreaPolygon(obs, "na-edge-max", 137.09, 34.09, 137.1, 34.1, 3);
  // Just outside the exact predicate but still an RTREE candidate due to float32 rounding.
  insertAreaPolygon(obs, "na-just-out", 137.1000001, 34.05, 137.11, 34.06, 4);
  insertAreaPolygon(obs, "na-out", 137.2, 34.2, 137.3, 34.3, 5);
  // Filtered by the sources clause, not by geometry.
  insertAreaPolygon(obs, "na-other-source", 137.03, 34.03, 137.04, 34.04, 0.5, "osm_park");
  obs.exec(`CREATE VIRTUAL TABLE production_import_area_polygon_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat)`);
  obs.exec(`
    INSERT INTO production_import_area_polygon_rtree (id, min_lng, max_lng, min_lat, max_lat)
    SELECT rowid, bbox_min_lng, bbox_max_lng, bbox_min_lat, bbox_max_lat
      FROM production_import_area_polygon_readmodel
  `);

  const env = buildEnv(obs);
  const url = `https://shadow.test/api/v1/map/area-polygons?bbox=${AREA_BBOX}&sources=school`;
  const rtreeBody = await (await worker.fetch(new Request(url), env)).json();
  assert.deepEqual(featuresFieldIds(rtreeBody), ["na-in", "na-edge-min", "na-edge-max"]);

  obs.exec("DROP TABLE production_import_area_polygon_rtree");
  const legacyBody = await (await worker.fetch(new Request(url), env)).json();
  assert.deepEqual(legacyBody, rtreeBody);
});
