import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  syncPlaceSensitiveFlagsForObservation,
  type PlaceSensitiveFlagsDb,
} from "./placeSensitiveFlags";

function createTestEnv() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      taxon_label TEXT,
      exact_lat REAL,
      exact_lng REAL
    );
    CREATE TABLE gbif_sensitive_list_versions (
      list_version TEXT PRIMARY KEY,
      status TEXT NOT NULL
    );
    CREATE TABLE gbif_sensitive_taxa (
      list_version TEXT NOT NULL,
      name_key TEXT NOT NULL,
      tier TEXT NOT NULL
    );
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    CREATE TABLE place_boundaries (
      boundary_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      geometry_kind TEXT NOT NULL,
      boundary_geojson TEXT NOT NULL,
      source_type TEXT NOT NULL,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      bbox_west REAL,
      bbox_south REAL,
      bbox_east REAL,
      bbox_north REAL
    );
  `);
  sqlite.exec(
    readFileSync(new URL("../migrations/observations/0144_place_sensitive_flags.sql", import.meta.url), "utf8")
  );

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };
  const db = {
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          return (sqlite.prepare(sql).get(...(binds as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: sqlite.prepare(sql).all(...(binds as never[])) as T[] };
        },
        async run() {
          const res = sqlite.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
  };
  return { sqlite, db: db as unknown as PlaceSensitiveFlagsDb };
}

type Sqlite = ReturnType<typeof createTestEnv>["sqlite"];

function square(west: number, south: number, east: number, north: number) {
  return {
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  };
}

function addBoundary(
  sqlite: Sqlite,
  boundaryId: string,
  placeId: string,
  box: [number, number, number, number],
  geometry: unknown = square(...box)
) {
  sqlite.prepare(
    `INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, is_primary, bbox_west, bbox_south, bbox_east, bbox_north)
     VALUES (?, ?, 'polygon', ?, 'test', 1, ?, ?, ?, ?)`
  ).run(boundaryId, placeId, JSON.stringify(geometry), ...box);
}

function addObservation(sqlite: Sqlite, id: string, lat: number | null, lng: number | null, taxonLabel: string) {
  sqlite.prepare(
    "INSERT INTO observations (observation_id, taxon_label, exact_lat, exact_lng) VALUES (?, ?, ?, ?)"
  ).run(id, taxonLabel, lat, lng);
}

function addSensitiveTaxon(sqlite: Sqlite, tier: "withhold" | "coarse" | "fine", name: string, listVersion = "v1") {
  sqlite.prepare(
    "INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES (?, ?, ?)"
  ).run(listVersion, name, tier);
}

function pairRows(sqlite: Sqlite, observationId?: string) {
  if (observationId) {
    return sqlite.prepare(
      "SELECT * FROM observation_place_sensitive_pairs WHERE observation_id = ? ORDER BY place_id"
    ).all(observationId) as Array<Record<string, string | number | null>>;
  }
  return sqlite.prepare(
    "SELECT * FROM observation_place_sensitive_pairs ORDER BY observation_id, place_id"
  ).all() as Array<Record<string, string | number | null>>;
}

function flagRow(sqlite: Sqlite, placeId: string) {
  return sqlite.prepare(
    "SELECT * FROM place_sensitive_flags WHERE place_id = ?"
  ).get(placeId) as Record<string, string | number | null> | undefined;
}

test("a withhold species inside a boundary creates a pair and flags the place", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");

  const pairs = pairRows(sqlite, "obs-1");
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.place_id, "plc-a");
  assert.equal(pairs[0]?.tier, "withhold");
  assert.equal(pairs[0]?.list_version, "v1");
  assert.ok(pairs[0]?.confirmed_at);

  const flag = flagRow(sqlite, "plc-a");
  assert.ok(flag);
  assert.equal(flag.has_sensitive_taxon, 1);
  assert.equal(flag.sensitive_observation_count, 1);
  assert.equal(flag.latest_confirmed_at, pairs[0]?.confirmed_at);
  assert.equal(flag.list_version, "v1");
  assert.ok(flag.updated_at);
});

test("coarse species sets the flag while fine and unmatched taxa create no pair", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "coarse", "オオサンショウウオ");
  addSensitiveTaxon(sqlite, "fine", "ハヤブサ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-fine", 34.5, 137.5, "ハヤブサ");
  addObservation(sqlite, "obs-none", 34.5, 137.5, "スズメ");
  addObservation(sqlite, "obs-coarse", 34.5, 137.5, "オオサンショウウオ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-fine");
  await syncPlaceSensitiveFlagsForObservation(db, "obs-none");
  assert.equal(pairRows(sqlite).length, 0);
  assert.equal(Number(flagRow(sqlite, "plc-a")?.has_sensitive_taxon ?? 0), 0);

  await syncPlaceSensitiveFlagsForObservation(db, "obs-coarse");
  const pairs = pairRows(sqlite, "obs-coarse");
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.place_id, "plc-a");
  assert.equal(pairs[0]?.tier, "coarse");
  const flag = flagRow(sqlite, "plc-a");
  assert.equal(flag?.has_sensitive_taxon, 1);
  assert.equal(flag?.sensitive_observation_count, 1);
});

test("resyncing the same record does not double count", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");
  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");

  assert.equal(pairRows(sqlite, "obs-1").length, 1);
  const flag = flagRow(sqlite, "plc-a");
  assert.equal(flag?.has_sensitive_taxon, 1);
  assert.equal(flag?.sensitive_observation_count, 1);
});

test("resyncing a record after the species match is gone clears the pair and resets the flag", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");
  assert.equal(pairRows(sqlite, "obs-1").length, 1);

  sqlite.exec("UPDATE observations SET taxon_label = 'スズメ' WHERE observation_id = 'obs-1'");
  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");

  assert.equal(pairRows(sqlite, "obs-1").length, 0);
  const flag = flagRow(sqlite, "plc-a");
  assert.ok(flag);
  assert.equal(flag.has_sensitive_taxon, 0);
  assert.equal(flag.sensitive_observation_count, 0);
  assert.equal(flag.latest_confirmed_at, null);
  assert.equal(flag.list_version, null);
});

test("records outside the bbox or outside the polygon create no pair", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-small", "plc-small", [137, 34, 138, 35], square(137, 34, 137.2, 34.2));
  addObservation(sqlite, "obs-outside-bbox", 34.5, 139.5, "ミゾゴイ");
  addObservation(sqlite, "obs-inside-bbox-outside-polygon", 34.8, 137.8, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-outside-bbox");
  await syncPlaceSensitiveFlagsForObservation(db, "obs-inside-bbox-outside-polygon");

  assert.equal(pairRows(sqlite).length, 0);
  assert.equal(Number(flagRow(sqlite, "plc-small")?.has_sensitive_taxon ?? 0), 0);
});

test("an unavailable sensitive list leaves existing pairs and flags unchanged", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addObservation(sqlite, "obs-1", 34.5, 137.5, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");
  const pairBefore = pairRows(sqlite, "obs-1")[0];
  const flagBefore = { ...flagRow(sqlite, "plc-a") };
  assert.ok(pairBefore);
  assert.equal(flagBefore.has_sensitive_taxon, 1);

  sqlite.exec("DROP TABLE gbif_sensitive_list_versions");
  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");

  assert.deepEqual(pairRows(sqlite, "obs-1"), [pairBefore]);
  assert.deepEqual({ ...flagRow(sqlite, "plc-a") }, flagBefore);
});

test("a record spanning two places creates pairs and flags for both", async () => {
  const { sqlite, db } = createTestEnv();
  addSensitiveTaxon(sqlite, "withhold", "ミゾゴイ");
  addBoundary(sqlite, "b-a", "plc-a", [137, 34, 138, 35]);
  addBoundary(sqlite, "b-b", "plc-b", [137.4, 34.4, 137.6, 34.6]);
  addObservation(sqlite, "obs-1", 34.5, 137.5, "ミゾゴイ");

  await syncPlaceSensitiveFlagsForObservation(db, "obs-1");

  const pairs = pairRows(sqlite, "obs-1");
  assert.deepEqual(pairs.map((row) => row.place_id), ["plc-a", "plc-b"]);
  for (const pair of pairs) assert.equal(pair.tier, "withhold");
  for (const placeId of ["plc-a", "plc-b"]) {
    const flag = flagRow(sqlite, placeId);
    assert.equal(flag?.has_sensitive_taxon, 1);
    assert.equal(flag?.sensitive_observation_count, 1);
    assert.equal(flag?.list_version, "v1");
  }
});
