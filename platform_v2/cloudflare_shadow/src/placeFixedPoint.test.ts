import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { loadFixedPointRecords, readPlaceFixedPoints, toFixedPointView, type FixedPointDeps, type FixedPointRecord } from "./placeFixedPoint";

const METERS_PER_LAT_DEGREE = 111_194.9;

const latOffset = (meters: number): number => meters / METERS_PER_LAT_DEGREE;

const FINE_CELL = "cell:35.00,139.00";
const NOW_MS = Date.parse("2030-01-01T00:00:00Z");

const at = (recordId: string, observedAt: string, lat: number, lng: number, publicCell: string | null = FINE_CELL, confirmed = false): FixedPointRecord => ({ recordId, observedAt, lat, lng, publicCell, confirmed });

const depsFor = (records: FixedPointRecord[], photos: Record<string, string | null> = {}): FixedPointDeps => ({
  records: async () => records,
  photoUrls: async (ids) => new Map(ids.map((id) => [id, photos[id] ?? null])),
  nowMs: () => NOW_MS,
});

test("joins points 10 metres apart and keeps a point 100 metres away in its own series", async () => {
  const records = [
    at("x1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("x2", "2026-03-02T09:00:00+09:00", 35 + latOffset(10), 139),
    at("x3", "2026-03-03T09:00:00+09:00", 35 + latOffset(5), 139),
    at("y1", "2026-03-01T09:00:00+09:00", 35 + latOffset(100), 139),
    at("y2", "2026-03-02T09:00:00+09:00", 35 + latOffset(100), 139),
    at("y3", "2026-03-03T09:00:00+09:00", 35 + latOffset(100), 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 2);
  assert.deepEqual(result.series.map((series) => series.recordCount).sort(), [3, 3]);
  const frameGroups = result.series.map((series) => series.frames.map((frame) => frame.recordId).sort().join(",")).sort();
  assert.deepEqual(frameGroups, ["x1,x2,x3", "y1,y2,y3"]);
});

test("single-linkage joins a chain whose endpoints are 24 metres apart", async () => {
  const records = [
    at("a", "2026-03-01T09:00:00+09:00", 35, 139),
    at("b", "2026-03-02T09:00:00+09:00", 35 + latOffset(12), 139),
    at("c", "2026-03-03T09:00:00+09:00", 35 + latOffset(24), 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0]!.recordCount, 3);
  assert.equal(result.series[0]!.dayCount, 3);
});

test("does not qualify three records on two distinct days", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-01T10:00:00+09:00", 35, 139),
    at("r3", "2026-03-02T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.deepEqual(result.series, []);
});

test("qualifies three records on three distinct days", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
    at("r3", "2026-03-03T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0]!.recordCount, 3);
  assert.equal(result.series[0]!.dayCount, 3);
});

test("never qualifies two records", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.deepEqual(result.series, []);
});

test("collapses a day to its earliest record and orders frames by day", async () => {
  const photoCalls: string[][] = [];
  const deps: FixedPointDeps = {
    records: async () => [
      at("late", "2026-03-01T12:00:00+09:00", 35, 139),
      at("early-b", "2026-03-01T08:00:00+09:00", 35, 139),
      at("early-a", "2026-03-01T08:00:00+09:00", 35, 139),
      at("d2", "2026-03-02T20:00:00+09:00", 35, 139),
      at("d3", "2026-03-03T07:00:00+09:00", 35, 139),
    ],
    photoUrls: async (ids) => {
      photoCalls.push([...ids]);
      return new Map([["early-a", "https://cdn.example/early-a.jpg"]]);
    },
    nowMs: () => NOW_MS,
  };
  const result = await readPlaceFixedPoints(deps, "place-1");
  const series = result.series[0]!;
  assert.deepEqual(series.frames.map((frame) => frame.dayKey), ["2026-03-01", "2026-03-02", "2026-03-03"]);
  assert.deepEqual(series.frames.map((frame) => frame.recordId), ["early-a", "d2", "d3"]);
  assert.equal(series.frames[0]!.href, "/ja/observations/early-a");
  assert.equal(series.frames[0]!.thumbnailUrl, "https://cdn.example/early-a.jpg");
  assert.equal(series.frames[1]!.thumbnailUrl, null);
  assert.equal(series.dayCount, 3);
  assert.equal(series.recordCount, 5);
  assert.deepEqual(photoCalls, [["early-a", "d2", "d3"]]);
});

test("orders series by day count, record count, then earliest frame and caps the list at five", async () => {
  const group = (prefix: string, lng: number, days: string[], lat: number): FixedPointRecord[] =>
    days.map((observedAt, index) => at(`${prefix}${index}`, observedAt, lat, lng));
  const records = [
    ...group("a", 139.01, ["2026-04-01T00:00:00+09:00", "2026-04-02T00:00:00+09:00", "2026-04-03T00:00:00+09:00", "2026-04-04T00:00:00+09:00"], 35.1),
    ...group("b", 139.02, ["2026-04-01T00:30:00+09:00", "2026-04-01T06:00:00+09:00", "2026-04-02T00:30:00+09:00", "2026-04-02T06:00:00+09:00", "2026-04-03T00:30:00+09:00"], 35.2),
    at("c0", "2026-04-01T01:00:00+09:00", 35.0000006, 139.03),
    at("c1", "2026-04-02T01:00:00+09:00", 35.0000005, 139.03),
    at("c2", "2026-04-03T01:00:00+09:00", 35.0000005, 139.03),
    ...group("d", 139.04, ["2026-04-01T02:00:00+09:00", "2026-04-02T02:00:00+09:00", "2026-04-03T02:00:00+09:00"], 35.3),
    ...group("e", 139.05, ["2026-04-01T03:00:00+09:00", "2026-04-02T03:00:00+09:00", "2026-04-03T03:00:00+09:00"], 35.4),
    ...group("f", 139.06, ["2026-04-01T04:00:00+09:00", "2026-04-02T04:00:00+09:00", "2026-04-03T04:00:00+09:00"], 35.5),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.placeId, "place-1");
  assert.equal(result.approximate, true);
  assert.equal(result.series.length, 5);
  assert.deepEqual(result.series.map((series) => series.recordCount), [4, 5, 3, 3, 3]);
  assert.deepEqual(result.series.map((series) => series.frames[0]!.recordId), ["a0", "b0", "c0", "d0", "e0"]);
  assert.equal(result.series[0]!.frames.length, 4);
});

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

function createFixedPointDb() {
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
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    CREATE TABLE record_place_memberships (
      record_id TEXT,
      place_id TEXT,
      membership_state TEXT,
      removed_at TEXT,
      public_precision TEXT
    );
    CREATE TABLE places (place_id TEXT PRIMARY KEY, public_profile_status TEXT);
    CREATE TABLE place_boundaries (
      place_id TEXT,
      is_primary INTEGER,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      bbox_west REAL,
      bbox_south REAL,
      bbox_east REAL,
      bbox_north REAL,
      boundary_geojson TEXT
    );
  `);
  return { sqlite, db: wrapSqlite(sqlite) };
}

const addFixedPointObservation = (sqlite: DatabaseSync, id: string, observedAt: string, publicCell = FINE_CELL) => {
  sqlite
    .prepare(
      "INSERT INTO observations (observation_id, exact_lat, exact_lng, observed_at, visibility, emergency_hidden) VALUES (?, ?, ?, ?, 'public', 0)",
    )
    .run(id, 35, 139, observedAt);
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell) VALUES (?, ?)").run(id, publicCell);
};

const addFixedPointRights = (sqlite: DatabaseSync, id: string, consent: string) => {
  sqlite
    .prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', ?)")
    .run(id, consent);
};

const addFixedPointMembership = (sqlite: DatabaseSync, id: string, placeId: string, precision = "place") => {
  sqlite
    .prepare(
      "INSERT INTO record_place_memberships (record_id, place_id, membership_state, removed_at, public_precision) VALUES (?, ?, 'confirmed', NULL, ?)",
    )
    .run(id, placeId, precision);
};

const addFixedPointPlace = (sqlite: DatabaseSync, placeId: string, status: string) => {
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, ?)").run(placeId, status);
};

const addFixedPointBoundary = (sqlite: DatabaseSync, placeId: string) => {
  sqlite
    .prepare(
      "INSERT INTO place_boundaries (place_id, is_primary, valid_to, superseded_by_boundary_id, bbox_west, bbox_south, bbox_east, bbox_north, boundary_geojson) VALUES (?, 1, NULL, NULL, 138, 34, 140, 36, NULL)",
    )
    .run(placeId);
};

test("loadFixedPointRecords keeps public_summary consent and drops private consent", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "place-1", "published");
  addFixedPointObservation(sqlite, "consent-private", "2026-03-02T09:00:00+09:00");
  addFixedPointRights(sqlite, "consent-private", "private");
  addFixedPointMembership(sqlite, "consent-private", "place-1");
  addFixedPointObservation(sqlite, "consent-public", "2026-03-01T09:00:00+09:00");
  addFixedPointRights(sqlite, "consent-public", "public_summary");
  addFixedPointMembership(sqlite, "consent-public", "place-1");
  assert.deepEqual(await loadFixedPointRecords(db, "place-1"), [
    { recordId: "consent-public", observedAt: "2026-03-01T09:00:00+09:00", lat: 35, lng: 139, publicCell: FINE_CELL, confirmed: true },
  ]);
});

test("loadFixedPointRecords drops memberships whose public precision is not place", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "place-1", "published");
  addFixedPointObservation(sqlite, "precision-mesh", "2026-03-02T09:00:00+09:00");
  addFixedPointRights(sqlite, "precision-mesh", "public_summary");
  addFixedPointMembership(sqlite, "precision-mesh", "place-1", "mesh");
  addFixedPointObservation(sqlite, "precision-place", "2026-03-01T09:00:00+09:00");
  addFixedPointRights(sqlite, "precision-place", "public_summary");
  addFixedPointMembership(sqlite, "precision-place", "place-1");
  assert.deepEqual(await loadFixedPointRecords(db, "place-1"), [
    { recordId: "precision-place", observedAt: "2026-03-01T09:00:00+09:00", lat: 35, lng: 139, publicCell: FINE_CELL, confirmed: true },
  ]);
});

test("loadFixedPointRecords drops an unpublished place from both the confirmed and candidates paths", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "hidden-place", "draft");
  addFixedPointBoundary(sqlite, "hidden-place");
  addFixedPointObservation(sqlite, "hidden-record", "2026-03-01T09:00:00+09:00");
  addFixedPointRights(sqlite, "hidden-record", "public_summary");
  addFixedPointMembership(sqlite, "hidden-record", "hidden-place");
  assert.deepEqual(await loadFixedPointRecords(db, "hidden-place"), []);
});

test("loadFixedPointRecords returns a confirmed record and a candidate when every condition is met", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "place-1", "published");
  addFixedPointBoundary(sqlite, "place-1");
  addFixedPointObservation(sqlite, "confirmed-record", "2026-03-01T09:00:00+09:00");
  addFixedPointRights(sqlite, "confirmed-record", "public_summary");
  addFixedPointMembership(sqlite, "confirmed-record", "place-1");
  addFixedPointObservation(sqlite, "candidate-record", "2026-03-02T09:00:00+09:00");
  addFixedPointRights(sqlite, "candidate-record", "external_export");
  const records = await loadFixedPointRecords(db, "place-1");
  assert.deepEqual(records.map((record) => record.recordId).sort(), ["candidate-record", "confirmed-record"]);
});

test("readPlaceFixedPoints drops records inside the 24-hour publication delay", async () => {
  const nowMs = Date.parse("2026-03-03T12:00:00Z");
  const deps: FixedPointDeps = {
    records: async () => [
      at("r1", "2026-03-02T13:00:00Z", 35, 139),
      at("r2", "2026-03-03T01:00:00Z", 35, 139),
      at("r3", "2026-03-03T11:00:00Z", 35, 139),
    ],
    photoUrls: async () => new Map(),
    nowMs: () => nowMs,
  };
  const result = await readPlaceFixedPoints(deps, "place-1");
  assert.deepEqual(result.series, []);
});

test("readPlaceFixedPoints clusters only records eligible for public disclosure", async () => {
  const nowMs = Date.parse("2026-03-10T12:00:00Z");
  const deps: FixedPointDeps = {
    records: async () => [
      at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
      at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
      at("r3", "2026-03-03T09:00:00+09:00", 35, 139),
      at("fresh", "2026-03-10T11:00:00+09:00", 35, 139),
      at("hidden", "2026-03-04T09:00:00+09:00", 35, 139, "hidden"),
    ],
    photoUrls: async () => new Map(),
    nowMs: () => nowMs,
  };
  const result = await readPlaceFixedPoints(deps, "place-1");
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0]!.recordCount, 3);
  assert.equal(result.series[0]!.dayCount, 3);
  assert.deepEqual(result.series[0]!.frames.map((frame) => frame.recordId), ["r1", "r2", "r3"]);
});

test("readPlaceFixedPoints drops a coarse-cell candidate but clusters a coarse-cell confirmed record", async () => {
  const coarseCell = "cell:35.0,139.0";
  const candidateRecords = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
    at("r3", "2026-03-03T09:00:00+09:00", 35, 139, coarseCell, false),
  ];
  const dropped = await readPlaceFixedPoints(depsFor(candidateRecords), "place-1");
  assert.deepEqual(dropped.series, []);

  const confirmedRecords = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
    at("r3", "2026-03-03T09:00:00+09:00", 35, 139, coarseCell, true),
  ];
  const kept = await readPlaceFixedPoints(depsFor(confirmedRecords), "place-1");
  assert.equal(kept.series.length, 1);
  assert.equal(kept.series[0]!.recordCount, 3);
  assert.equal(kept.series[0]!.dayCount, 3);
  assert.deepEqual(kept.series[0]!.frames.map((frame) => frame.recordId), ["r1", "r2", "r3"]);
});

test("loadFixedPointRecords returns each record's public cell", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "place-1", "published");
  addFixedPointBoundary(sqlite, "place-1");
  addFixedPointObservation(sqlite, "confirmed-hidden", "2026-03-01T09:00:00+09:00", "hidden");
  addFixedPointRights(sqlite, "confirmed-hidden", "public_summary");
  addFixedPointMembership(sqlite, "confirmed-hidden", "place-1");
  addFixedPointObservation(sqlite, "candidate-fine", "2026-03-02T09:00:00+09:00", "cell:35.00,139.00");
  addFixedPointRights(sqlite, "candidate-fine", "external_export");
  const records = await loadFixedPointRecords(db, "place-1");
  assert.deepEqual(records.sort((a, b) => a.recordId.localeCompare(b.recordId)), [
    { recordId: "candidate-fine", observedAt: "2026-03-02T09:00:00+09:00", lat: 35, lng: 139, publicCell: "cell:35.00,139.00", confirmed: false },
    { recordId: "confirmed-hidden", observedAt: "2026-03-01T09:00:00+09:00", lat: 35, lng: 139, publicCell: "hidden", confirmed: true },
  ]);
});

test("loadFixedPointRecords marks the confirmed flag for both queries", async () => {
  const { sqlite, db } = createFixedPointDb();
  addFixedPointPlace(sqlite, "place-1", "published");
  addFixedPointBoundary(sqlite, "place-1");
  addFixedPointObservation(sqlite, "candidate-record", "2026-03-02T09:00:00+09:00");
  addFixedPointRights(sqlite, "candidate-record", "external_export");
  addFixedPointObservation(sqlite, "confirmed-record", "2026-03-01T09:00:00+09:00");
  addFixedPointRights(sqlite, "confirmed-record", "public_summary");
  addFixedPointMembership(sqlite, "confirmed-record", "place-1");
  const records = await loadFixedPointRecords(db, "place-1");
  assert.deepEqual(
    records.sort((a, b) => a.recordId.localeCompare(b.recordId)).map((record) => [record.recordId, record.confirmed]),
    [
      ["candidate-record", false],
      ["confirmed-record", true],
    ],
  );
});

const viewFrame = (recordId: string, observedAt: string, thumbnailUrl: string | null): FixedPointFrame => ({
  recordId,
  observedAt,
  dayKey: observedAt.slice(0, 10),
  thumbnailUrl,
  href: `/ja/observations/${recordId}`,
  publicCell: "cell:35.00,139.00",
});

const viewSeries = (frames: FixedPointFrame[]): FixedPointSeries => ({
  recordCount: frames.length,
  dayCount: frames.length,
  frames,
});

test("toFixedPointView uses the first series with at least two photo frames", () => {
  const result: PlaceFixedPoints = {
    placeId: "place-1",
    approximate: true,
    series: [
      viewSeries([
        viewFrame("top-1", "2026-03-01T09:00:00+09:00", "https://cdn.example/top-1.jpg"),
        viewFrame("top-2", "2026-03-02T09:00:00+09:00", "https://cdn.example/top-2.jpg"),
      ]),
      viewSeries([
        viewFrame("second-1", "2026-04-01T09:00:00+09:00", "https://cdn.example/second-1.jpg"),
        viewFrame("second-2", "2026-04-02T09:00:00+09:00", "https://cdn.example/second-2.jpg"),
      ]),
    ],
  };
  assert.deepEqual(toFixedPointView(result), {
    frames: [
      { observedAt: "2026-03-01T09:00:00+09:00", imageUrl: "https://cdn.example/top-1.jpg", href: "/ja/observations/top-1" },
      { observedAt: "2026-03-02T09:00:00+09:00", imageUrl: "https://cdn.example/top-2.jpg", href: "/ja/observations/top-2" },
    ],
  });
});

test("toFixedPointView skips a series without two photo frames and drops frames without a photo", () => {
  const result: PlaceFixedPoints = {
    placeId: "place-1",
    approximate: true,
    series: [
      viewSeries([
        viewFrame("thin-1", "2026-03-01T09:00:00+09:00", "https://cdn.example/thin-1.jpg"),
        viewFrame("thin-2", "2026-03-02T09:00:00+09:00", null),
      ]),
      viewSeries([
        viewFrame("full-1", "2026-04-01T09:00:00+09:00", "https://cdn.example/full-1.jpg"),
        viewFrame("full-2", "2026-04-02T09:00:00+09:00", null),
        viewFrame("full-3", "2026-04-03T09:00:00+09:00", "https://cdn.example/full-3.jpg"),
      ]),
    ],
  };
  assert.deepEqual(toFixedPointView(result), {
    frames: [
      { observedAt: "2026-04-01T09:00:00+09:00", imageUrl: "https://cdn.example/full-1.jpg", href: "/ja/observations/full-1" },
      { observedAt: "2026-04-03T09:00:00+09:00", imageUrl: "https://cdn.example/full-3.jpg", href: "/ja/observations/full-3" },
    ],
  });
});

test("toFixedPointView returns null when no series has two photo frames", () => {
  const result: PlaceFixedPoints = {
    placeId: "place-1",
    approximate: true,
    series: [
      viewSeries([
        viewFrame("only-1", "2026-03-01T09:00:00+09:00", "https://cdn.example/only-1.jpg"),
        viewFrame("only-2", "2026-03-02T09:00:00+09:00", null),
      ]),
    ],
  };
  assert.equal(toFixedPointView(result), null);
});

test("toFixedPointView returns null when there is no series", () => {
  assert.equal(toFixedPointView({ placeId: "place-1", approximate: true, series: [] }), null);
});
