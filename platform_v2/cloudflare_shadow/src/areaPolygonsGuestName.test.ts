import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import { SESSION_COOKIE_NAME } from "./core/shared";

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

function buildTestEnv() {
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
  const token = "guest-area-test-token";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  core.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(tokenHash, "user-1", "確認用", "Observer", 0, "2099-01-01T00:00:00.000Z");

  const obs = new DatabaseSync(":memory:");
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
  const farmGeom = JSON.stringify({
    type: "Polygon",
    coordinates: [[[137.68, 34.68], [137.69, 34.68], [137.69, 34.69], [137.68, 34.68]]],
  });
  const schoolGeom = JSON.stringify({
    type: "Polygon",
    coordinates: [[[137.72, 34.72], [137.73, 34.72], [137.73, 34.73], [137.72, 34.72]]],
  });
  const insert = obs.prepare(`
    INSERT INTO production_import_area_polygon_readmodel (
      field_id, source, admin_level, name, prefecture, city,
      center_lat, center_lng, bbox_min_lat, bbox_max_lat, bbox_min_lng, bbox_max_lng,
      area_ha, geometry_json, approximate_boundary, source_confidence,
      verification_level, verification_label, official_url, owner_url, story_url, entity_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0.9, 'registry_matched', '確認済み', ?, ?, ?, ?)
  `);
  insert.run(
    "farm-1",
    "user_defined",
    null,
    "山田さんの茶畑",
    "静岡県",
    "浜松市",
    34.685,
    137.685,
    34.68,
    34.69,
    137.68,
    137.69,
    1.5,
    farmGeom,
    "https://example.test/official",
    "https://example.test/owner",
    "https://example.test/story",
    "field:farm-1"
  );
  insert.run(
    "school-1",
    "school",
    "school",
    "浜松テスト小学校",
    "静岡県",
    "浜松市",
    34.725,
    137.725,
    34.72,
    34.73,
    137.72,
    137.73,
    2.1,
    schoolGeom,
    "https://example.test/school",
    null,
    null,
    "field:school-1"
  );

  const env = {
    ENVIRONMENT: "production",
    CORE_DB: wrapSqlite(core),
    OBS_DB: wrapSqlite(obs),
  } as unknown as Env;

  return { env, token };
}

test("GET /api/v1/map/area-polygons hides user_defined field name and owner URLs for guests while keeping signed-in intact", async () => {
  const { env, token } = buildTestEnv();
  const url = "https://zukan.earth/api/v1/map/area-polygons?bbox=137.65,34.65,137.75,34.75&zoom=14";

  const guestRes = await worker.fetch(new Request(url), env);
  assert.equal(guestRes.status, 200);
  assert.match(guestRes.headers.get("vary") ?? "", /\bcookie\b/i);
  assert.equal(guestRes.headers.get("cache-control"), "public, max-age=60");
  const guestBody = await guestRes.json() as {
    features: Array<{ geometry: { coordinates: unknown }; properties: Record<string, unknown> }>;
  };

  const guestFarm = guestBody.features.find((f) => f.properties.field_id === "farm-1");
  assert.ok(guestFarm);
  assert.equal(guestFarm.properties.name, "");
  assert.equal("owner_url" in guestFarm.properties, false);
  assert.equal("official_url" in guestFarm.properties, false);
  assert.equal("story_url" in guestFarm.properties, false);
  assert.equal(guestFarm.properties.source, "user_defined");
  assert.equal(guestFarm.properties.area_ha, 1.5);
  assert.ok(Array.isArray(guestFarm.geometry.coordinates));

  const guestSchool = guestBody.features.find((f) => f.properties.field_id === "school-1");
  assert.ok(guestSchool);
  assert.equal(guestSchool.properties.name, "浜松テスト小学校");

  const signedInRes = await worker.fetch(
    new Request(url, { headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` } }),
    env
  );
  assert.equal(signedInRes.status, 200);
  assert.match(signedInRes.headers.get("vary") ?? "", /\bcookie\b/i);
  assert.equal(signedInRes.headers.get("cache-control"), "private, max-age=60");
  const signedInBody = await signedInRes.json() as {
    features: Array<{ properties: Record<string, unknown> }>;
  };
  const signedInFarm = signedInBody.features.find((f) => f.properties.field_id === "farm-1");
  assert.ok(signedInFarm);
  assert.equal(signedInFarm.properties.name, "山田さんの茶畑");
  assert.equal(signedInFarm.properties.owner_url, "https://example.test/owner");
  assert.equal(signedInFarm.properties.official_url, "https://example.test/official");
  assert.equal(signedInFarm.properties.story_url, "https://example.test/story");
});
