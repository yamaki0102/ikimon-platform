import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  loadPlaceUsageRows,
  loadPublicEligibleRecordIds,
  loadRecordEstimateUses,
  loadRecordGbifEditions,
  readPlaceUsage,
  readRecordUsage,
  type PlaceUsageDeps,
  type RecordUsageDeps,
} from "./recordUsage";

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

function createUsageDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      observed_at TEXT,
      visibility TEXT,
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT);
    CREATE TABLE place_estimate_cells (cell_id TEXT PRIMARY KEY, place_id TEXT NOT NULL);
    CREATE TABLE place_estimate_cell_records (
      cell_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      counted_at TEXT NOT NULL,
      PRIMARY KEY (cell_id, record_id)
    );
    CREATE TABLE gbif_editions (edition_id TEXT PRIMARY KEY, built_at TEXT NOT NULL);
    CREATE TABLE gbif_edition_members (
      edition_id TEXT NOT NULL,
      occurrence_id TEXT NOT NULL,
      PRIMARY KEY (edition_id, occurrence_id)
    );
  `);
  return { sqlite, db: wrapSqlite(sqlite) };
}

const addObservation = (
  sqlite: DatabaseSync,
  id: string,
  options: { observedAt?: string; hidden?: boolean; readmodel?: boolean; visibility?: string } = {},
) => {
  sqlite
    .prepare(
      "INSERT INTO observations (observation_id, observed_at, visibility, emergency_hidden) VALUES (?, ?, ?, ?)",
    )
    .run(id, options.observedAt ?? "2026-05-01T09:00:00+09:00", options.visibility ?? "public", options.hidden ? 1 : 0);
  if (options.readmodel !== false) {
    sqlite
      .prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell) VALUES (?, ?)")
      .run(id, "cell:35.00,139.00");
  }
};

const addPlace = (sqlite: DatabaseSync, placeId: string, name: string | null) => {
  sqlite
    .prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'published')")
    .run(placeId, name);
};

const addCell = (sqlite: DatabaseSync, cellId: string, placeId: string) => {
  sqlite.prepare("INSERT INTO place_estimate_cells (cell_id, place_id) VALUES (?, ?)").run(cellId, placeId);
};

const addCount = (sqlite: DatabaseSync, cellId: string, recordId: string, countedAt: string) => {
  sqlite
    .prepare("INSERT INTO place_estimate_cell_records (cell_id, record_id, counted_at) VALUES (?, ?, ?)")
    .run(cellId, recordId, countedAt);
};

const addEdition = (sqlite: DatabaseSync, editionId: string, builtAt: string) => {
  sqlite.prepare("INSERT INTO gbif_editions (edition_id, built_at) VALUES (?, ?)").run(editionId, builtAt);
};

const addEditionMember = (sqlite: DatabaseSync, editionId: string, occurrenceId: string) => {
  sqlite
    .prepare("INSERT INTO gbif_edition_members (edition_id, occurrence_id) VALUES (?, ?)")
    .run(editionId, occurrenceId);
};

const recordUsageDeps = (db: Env["OBS_DB"], overrides: Partial<RecordUsageDeps> = {}): RecordUsageDeps => ({
  eligible: (ids) => loadPublicEligibleRecordIds(db, ids),
  estimateUses: (id) => loadRecordEstimateUses(db, id),
  gbifEditions: (id) => loadRecordGbifEditions(db, id),
  ...overrides,
});

const placeUsageDeps = (db: Env["OBS_DB"], overrides: Partial<PlaceUsageDeps> = {}): PlaceUsageDeps => ({
  eligible: (ids) => loadPublicEligibleRecordIds(db, ids),
  rows: (id) => loadPlaceUsageRows(db, id),
  names: async () => new Map(),
  photoUrls: async () => new Map(),
  recordTitles: async () => ({ customTitle: null, signboardTitle: null }),
  ...overrides,
});

test("a counted public record returns its estimate uses with place name and counted_at", async () => {
  const { sqlite, db } = createUsageDb();
  addObservation(sqlite, "r1");
  addPlace(sqlite, "place-1", "浅瀬の森");
  addPlace(sqlite, "place-2", "別の里");
  addCell(sqlite, "cell-a", "place-1");
  addCell(sqlite, "cell-b", "place-1");
  addCell(sqlite, "cell-c", "place-2");
  addCount(sqlite, "cell-a", "r1", "2026-06-01T00:00:00.000Z");
  addCount(sqlite, "cell-b", "r1", "2026-06-03T00:00:00.000Z");
  addCount(sqlite, "cell-c", "r1", "2026-06-02T00:00:00.000Z");

  const usage = await readRecordUsage(recordUsageDeps(db), "r1");
  assert.equal(usage.recordId, "r1");
  assert.deepEqual(usage.estimateUses, [
    { placeId: "place-1", placeName: "浅瀬の森", cellId: "cell-b", countedAt: "2026-06-03T00:00:00.000Z" },
    { placeId: "place-2", placeName: "別の里", cellId: "cell-c", countedAt: "2026-06-02T00:00:00.000Z" },
    { placeId: "place-1", placeName: "浅瀬の森", cellId: "cell-a", countedAt: "2026-06-01T00:00:00.000Z" },
  ]);
  assert.deepEqual(usage.gbifEditions, []);
});

test("a record counted but no longer public-eligible returns empty lists", async () => {
  const { sqlite, db } = createUsageDb();
  addObservation(sqlite, "hidden-record", { hidden: true });
  addObservation(sqlite, "no-readmodel-record", { readmodel: false });
  addPlace(sqlite, "place-1", "浅瀬の森");
  addCell(sqlite, "cell-a", "place-1");
  addCount(sqlite, "cell-a", "hidden-record", "2026-06-01T00:00:00.000Z");
  addCount(sqlite, "cell-a", "no-readmodel-record", "2026-06-02T00:00:00.000Z");
  addEdition(sqlite, "edition-1", "2026-06-10T00:00:00.000Z");
  addEditionMember(sqlite, "edition-1", "occ:hidden-record:0");

  assert.deepEqual(await readRecordUsage(recordUsageDeps(db), "hidden-record"), {
    recordId: "hidden-record",
    estimateUses: [],
    gbifEditions: [],
  });
  assert.deepEqual(await readRecordUsage(recordUsageDeps(db), "no-readmodel-record"), {
    recordId: "no-readmodel-record",
    estimateUses: [],
    gbifEditions: [],
  });
});

test("a GBIF edition member returns the edition and a non-member returns an empty list", async () => {
  const { sqlite, db } = createUsageDb();
  addObservation(sqlite, "r1");
  addObservation(sqlite, "other");
  addEdition(sqlite, "edition-old", "2026-05-01T00:00:00.000Z");
  addEdition(sqlite, "edition-new", "2026-06-01T00:00:00.000Z");
  addEditionMember(sqlite, "edition-old", "occ:r1:0");
  addEditionMember(sqlite, "edition-new", "occ:r1:0");
  addEditionMember(sqlite, "edition-new", "occ:other:0");

  const usage = await readRecordUsage(recordUsageDeps(db), "r1");
  assert.deepEqual(usage.gbifEditions, [
    { editionId: "edition-new", builtAt: "2026-06-01T00:00:00.000Z" },
    { editionId: "edition-old", builtAt: "2026-05-01T00:00:00.000Z" },
  ]);
  assert.deepEqual(await loadRecordGbifEditions(db, "missing"), []);
});

test("place usage orders recent records, aggregates cells, excludes hidden records, and applies the limit", async () => {
  const { sqlite, db } = createUsageDb();
  addPlace(sqlite, "place-1", "浅瀬の森");
  addObservation(sqlite, "r0", { observedAt: "2026-05-01T09:00:00+09:00" });
  addObservation(sqlite, "r1", { observedAt: "2026-05-01T09:00:00+09:00" });
  addObservation(sqlite, "r2", { observedAt: "2026-05-01T09:00:00+09:00" });
  addObservation(sqlite, "r4", { observedAt: "2026-05-01T09:00:00+09:00" });
  addObservation(sqlite, "r3-hidden", { hidden: true });
  addCell(sqlite, "cell-a", "place-1");
  addCell(sqlite, "cell-b", "place-1");
  addCount(sqlite, "cell-a", "r1", "2026-06-01T00:00:00.000Z");
  addCount(sqlite, "cell-b", "r1", "2026-06-04T00:00:00.000Z");
  addCount(sqlite, "cell-a", "r2", "2026-06-03T00:00:00.000Z");
  addCount(sqlite, "cell-b", "r3-hidden", "2026-06-05T00:00:00.000Z");
  addCount(sqlite, "cell-a", "r4", "2026-06-06T00:00:00.000Z");
  addCount(sqlite, "cell-a", "r0", "2026-06-06T00:00:00.000Z");

  const usage = await readPlaceUsage(
    placeUsageDeps(db, {
      names: async () =>
        new Map([
          ["r4", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
        ]),
      photoUrls: async () => new Map([["r4", "https://cdn.example/r4.jpg"]]),
    }),
    "place-1",
  );
  assert.equal(usage.placeId, "place-1");
  assert.deepEqual(usage.uses.map((item) => [item.recordId, item.countedAt, item.cellCount]), [
    ["r0", "2026-06-06T00:00:00.000Z", 1],
    ["r4", "2026-06-06T00:00:00.000Z", 1],
    ["r1", "2026-06-04T00:00:00.000Z", 2],
    ["r2", "2026-06-03T00:00:00.000Z", 1],
  ]);
  const recent = usage.uses.find((item) => item.recordId === "r4")!;
  assert.equal(recent.title, "アオサギ");
  assert.equal(recent.thumbnailUrl, "https://cdn.example/r4.jpg");
  assert.equal(recent.href, "/ja/observations/r4");
  const fallback = usage.uses.find((item) => item.recordId === "r1")!;
  assert.equal(fallback.title, "5月1日の記録");
  assert.equal(fallback.thumbnailUrl, null);

  const limited = await readPlaceUsage(placeUsageDeps(db), "place-1", 2);
  assert.deepEqual(limited.uses.map((item) => item.recordId), ["r0", "r4"]);
  assert.ok(!limited.uses.some((item) => item.recordId === "r3-hidden"));
});
