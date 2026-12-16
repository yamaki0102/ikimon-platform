import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  loadChronicleCandidates,
  loadChronicleConfirmed,
  loadRecordTitleIndex,
  readPlaceChronicle,
  toChronicleViewItems,
  writeRecordTitleIndexCustomTitle,
  writeRecordTitleIndexSignboardTitle,
  type ChronicleDeps,
  type ChronicleItem,
} from "./placeChronicle";
import { NEUTRAL_TAXON_FALLBACK_JA } from "./taxonNameResolver";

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

function createChronicleDb() {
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

const addObservation = (sqlite: DatabaseSync, id: string, observedAt: string, lat = 35, lng = 139, publicCell = FINE_CELL) => {
  sqlite
    .prepare(
      "INSERT INTO observations (observation_id, exact_lat, exact_lng, observed_at, visibility, emergency_hidden) VALUES (?, ?, ?, ?, 'public', 0)",
    )
    .run(id, lat, lng, observedAt);
  sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell) VALUES (?, ?)").run(id, publicCell);
};

const addRights = (sqlite: DatabaseSync, id: string, consent: string) => {
  sqlite
    .prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, 'active', ?)")
    .run(id, consent);
};

const addMembership = (sqlite: DatabaseSync, id: string, placeId: string, precision = "place") => {
  sqlite
    .prepare(
      "INSERT INTO record_place_memberships (record_id, place_id, membership_state, removed_at, public_precision) VALUES (?, ?, 'confirmed', NULL, ?)",
    )
    .run(id, placeId, precision);
};

const addPlace = (sqlite: DatabaseSync, placeId: string, status: string) => {
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, ?)").run(placeId, status);
};

const addBoundary = (sqlite: DatabaseSync, placeId: string) => {
  sqlite
    .prepare(
      "INSERT INTO place_boundaries (place_id, is_primary, valid_to, superseded_by_boundary_id, bbox_west, bbox_south, bbox_east, bbox_north, boundary_geojson) VALUES (?, 1, NULL, NULL, 138, 34, 140, 36, NULL)",
    )
    .run(placeId);
};

type Row = { id: string; observedAt: string; publicCell?: string | null };
type Name = { effectiveTaxonLabel: string | null; displayName: string; isAwaitingId: boolean };

const FINE_CELL = "cell:35.00,139.00";
const NOW_MS = Date.parse("2030-01-01T00:00:00Z");

const withPublicCell = (rows: Row[]) => rows.map((row) => ({ publicCell: FINE_CELL, ...row }));

function makeDeps(candidates: Row[], confirmed: Row[], overrides: Partial<ChronicleDeps> = {}): ChronicleDeps {
  return {
    candidates: async () => withPublicCell(candidates),
    confirmed: async () => withPublicCell(confirmed),
    names: async () => new Map<string, Name>(),
    photoUrls: async () => new Map<string, string | null>(),
    recordTitles: async () => ({ customTitle: null, signboardTitle: null }),
    nowMs: () => NOW_MS,
    ...overrides,
  };
}

test("unions candidates and confirmed, dedupes by id, orders newest first, and counts before limiting", async () => {
  const namesCalls: string[][] = [];
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-03T09:00:00+09:00" },
    ],
    [
      { id: "r2", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-02T09:00:00+09:00" },
    ],
    {
      names: async (items) => {
        namesCalls.push(items.map((item) => item.observationId));
        return new Map<string, Name>();
      },
      photoUrls: async () => new Map([["r2", "https://cdn.example/r2.jpg"]]),
    },
  );
  const limited = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(limited.placeId, "place-1");
  assert.equal(limited.count, 3);
  assert.deepEqual(limited.items.map((item) => item.recordId), ["r2", "r3", "r1"]);
  assert.deepEqual(namesCalls, [["r2", "r3", "r1"]]);
  assert.equal(limited.items[0]!.thumbnailUrl, "https://cdn.example/r2.jpg");
  assert.equal(limited.items[1]!.thumbnailUrl, null);

  const full = await readPlaceChronicle(deps, "place-1");
  assert.equal(full.count, 3);
  assert.deepEqual(full.items.map((item) => item.recordId), ["r2", "r3", "r1"]);
  assert.deepEqual(full.items.map((item) => item.dayKey), ["2026-03-03", "2026-03-02", "2026-03-01"]);
  assert.equal(full.items[0]!.href, "/ja/observations/r2");
});

test("classifies organism, unidentified, and record kinds", async () => {
  const deps = makeDeps(
    [
      { id: "organism", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "awaiting", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "record", observedAt: "2026-03-01T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["organism", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["awaiting", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["record", { effectiveTaxonLabel: null, displayName: "ヒヨドリ", isAwaitingId: false }],
        ]),
    },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    result.items.map((item) => [item.recordId, item.kind]),
    [
      ["organism", "organism"],
      ["awaiting", "unidentified"],
      ["record", "record"],
    ],
  );
});

test("resolves title precedence with fallback-literal normalization and date-form last resort", async () => {
  const deps = makeDeps(
    [
      { id: "custom", observedAt: "2026-04-06T09:00:00+09:00" },
      { id: "effective", observedAt: "2026-04-05T09:00:00+09:00" },
      { id: "signboard", observedAt: "2026-04-04T09:00:00+09:00" },
      { id: "display", observedAt: "2026-04-03T09:00:00+09:00" },
      { id: "date", observedAt: "2026-04-02T09:00:00+09:00" },
      { id: "empty", observedAt: "2026-04-01T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["custom", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["effective", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["signboard", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["display", { effectiveTaxonLabel: null, displayName: "ヒヨドリ", isAwaitingId: false }],
          ["date", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["empty", { effectiveTaxonLabel: null, displayName: "", isAwaitingId: true }],
        ]),
      recordTitles: async (recordId) => {
        if (recordId === "custom") return { customTitle: "カスタム題名", signboardTitle: "看板の題" };
        if (recordId === "signboard") return { customTitle: null, signboardTitle: "看板の題" };
        return { customTitle: null, signboardTitle: null };
      },
    },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  const titles = new Map(result.items.map((item) => [item.recordId, item.title]));
  assert.equal(titles.get("custom"), "カスタム題名");
  assert.equal(titles.get("effective"), "アオサギ");
  assert.equal(titles.get("signboard"), "看板の題");
  assert.equal(titles.get("display"), "ヒヨドリ");
  assert.equal(titles.get("date"), "4月2日の記録");
  assert.equal(titles.get("empty"), "4月1日の記録");
});

test("flags only the earliest record of the full set as first discovery", async () => {
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-03T09:00:00+09:00" },
    ],
    [],
  );
  const full = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    full.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["r3", false],
      ["r2", false],
      ["r1", true],
    ],
  );
  const page = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(page.count, 3);
  assert.equal(page.items.length, 3);
  assert.deepEqual(
    page.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["r3", false],
      ["r2", false],
      ["r1", true],
    ],
  );
});

test("appends the first-discovery record at the end when the page cuts it", async () => {
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "r4", observedAt: "2026-03-04T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["r1", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
        ]),
      photoUrls: async () => new Map([["r1", "https://cdn.example/r1.jpg"]]),
    },
  );
  const page = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(page.count, 4);
  assert.equal(page.items.length, 3);
  assert.deepEqual(page.items.map((item) => item.recordId), ["r4", "r3", "r1"]);
  const appended = page.items.at(-1)!;
  assert.equal(appended.firstDiscovery, true);
  assert.equal(appended.title, "アオサギ");
  assert.equal(appended.href, "/ja/observations/r1");
  assert.equal(appended.thumbnailUrl, "https://cdn.example/r1.jpg");
  assert.equal(page.items[0]!.firstDiscovery, false);
  assert.equal(page.items[1]!.firstDiscovery, false);

  const covered = await readPlaceChronicle(deps, "place-1", 10);
  assert.equal(covered.items.length, 4);
  assert.deepEqual(covered.items.map((item) => item.recordId), ["r4", "r3", "r2", "r1"]);
  assert.deepEqual(covered.items.map((item) => item.firstDiscovery), [false, false, false, true]);
});

test("breaks the earliest tie by smallest record id", async () => {
  const deps = makeDeps(
    [
      { id: "b", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "a", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "c", observedAt: "2026-03-02T09:00:00+09:00" },
    ],
    [],
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    result.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["c", false],
      ["a", true],
      ["b", false],
    ],
  );
});

function makeChronicleItem(overrides: Partial<ChronicleItem> = {}): ChronicleItem {
  return {
    recordId: "r1",
    observedAt: "2026-03-01T09:00:00+09:00",
    dayKey: "2026-03-01",
    title: "アオサギ",
    kind: "organism",
    thumbnailUrl: null,
    href: "/ja/observations/r1",
    firstDiscovery: false,
    ...overrides,
  };
}

test("maps every chronicle kind to the view kind, with record becoming null", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "r1", kind: "organism" }),
    makeChronicleItem({ recordId: "r2", kind: "unidentified" }),
    makeChronicleItem({ recordId: "r3", kind: "record" }),
  ]);
  assert.deepEqual(
    view.map((item) => item.kind),
    ["organism", "unidentified", null],
  );
});

test("maps firstDiscovery to the discovery tag and otherwise emits no tags", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "r1", firstDiscovery: true }),
    makeChronicleItem({ recordId: "r2", firstDiscovery: false }),
  ]);
  assert.deepEqual(view[0]!.tags, ["第一発見"]);
  assert.deepEqual(view[1]!.tags, []);
});

test("renames thumbnailUrl to thumbUrl and passes the remaining fields through", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({
      observedAt: "2026-04-06T09:00:00+09:00",
      title: "カスタム題名",
      href: "/ja/observations/r9",
      thumbnailUrl: "https://cdn.example/r9.jpg",
    }),
  ]);
  assert.deepEqual(view, [
    {
      observedAt: "2026-04-06T09:00:00+09:00",
      title: "カスタム題名",
      href: "/ja/observations/r9",
      thumbUrl: "https://cdn.example/r9.jpg",
      kind: "organism",
      tags: [],
    },
  ]);
});

test("maps an empty chronicle to an empty view list", () => {
  assert.deepEqual(toChronicleViewItems([]), []);
});

test("collapses same-day unidentified records into one row at the latest member's position", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "org1", observedAt: "2026-03-02T11:00:00+09:00", dayKey: "2026-03-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "u3", observedAt: "2026-03-02T10:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u3", thumbnailUrl: "https://cdn.example/u3.jpg" }),
    makeChronicleItem({ recordId: "u2", observedAt: "2026-03-02T09:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u2", thumbnailUrl: "https://cdn.example/u2.jpg" }),
    makeChronicleItem({ recordId: "u1", observedAt: "2026-03-02T08:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u1", thumbnailUrl: "https://cdn.example/u1.jpg" }),
    makeChronicleItem({ recordId: "u4", observedAt: "2026-03-01T10:00:00+09:00", dayKey: "2026-03-01", kind: "unidentified", title: "未同定", href: "/ja/observations/u4", thumbnailUrl: "https://cdn.example/u4.jpg", firstDiscovery: true }),
  ]);
  assert.equal(view.length, 3);
  assert.equal(view[0]!.kind, "organism");
  assert.equal(view[0]!.title, "アオサギ");
  assert.deepEqual(view[1], {
    observedAt: "2026-03-02T10:00:00+09:00",
    title: "未同定の記録（この日3件）",
    href: "/ja/observations/u3",
    thumbUrl: "https://cdn.example/u3.jpg",
    kind: "unidentified",
    tags: [],
  });
  assert.ok(!view.some((item) => item.href === "/ja/observations/u2" || item.href === "/ja/observations/u1"));
  assert.equal(view[2]!.kind, "unidentified");
  assert.equal(view[2]!.title, "未同定");
  assert.equal(view[2]!.href, "/ja/observations/u4");
  assert.deepEqual(view[2]!.tags, ["第一発見"]);
});

test("groups same-day unidentified records even when an organism sits between them", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "u1", observedAt: "2026-05-02T10:00:00+09:00", dayKey: "2026-05-02", kind: "unidentified", href: "/ja/observations/u1", thumbnailUrl: "https://cdn.example/u1.jpg" }),
    makeChronicleItem({ recordId: "org", observedAt: "2026-05-02T09:00:00+09:00", dayKey: "2026-05-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "u2", observedAt: "2026-05-02T08:00:00+09:00", dayKey: "2026-05-02", kind: "unidentified", href: "/ja/observations/u2" }),
  ]);
  assert.equal(view.length, 2);
  assert.equal(view[0]!.title, "未同定の記録（この日2件）");
  assert.equal(view[0]!.href, "/ja/observations/u1");
  assert.equal(view[0]!.thumbUrl, "https://cdn.example/u1.jpg");
  assert.equal(view[1]!.kind, "organism");
  assert.equal(view[1]!.title, "アオサギ");
});

test("never groups organism or kindless records sharing a day", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "o1", observedAt: "2026-06-02T10:00:00+09:00", dayKey: "2026-06-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "o2", observedAt: "2026-06-02T09:00:00+09:00", dayKey: "2026-06-02", kind: "organism", title: "ヒヨドリ" }),
    makeChronicleItem({ recordId: "r1", observedAt: "2026-06-02T08:00:00+09:00", dayKey: "2026-06-02", kind: "record", title: "6月2日の記録" }),
    makeChronicleItem({ recordId: "r2", observedAt: "2026-06-02T07:00:00+09:00", dayKey: "2026-06-02", kind: "record", title: "6月2日の記録" }),
  ]);
  assert.deepEqual(view.map((item) => item.kind), ["organism", "organism", null, null]);
  assert.deepEqual(view.map((item) => item.title), ["アオサギ", "ヒヨドリ", "6月2日の記録", "6月2日の記録"]);
});

test("loadChronicleConfirmed keeps public_summary consent and drops private consent", async () => {
  const { sqlite, db } = createChronicleDb();
  addPlace(sqlite, "place-1", "published");
  addObservation(sqlite, "consent-private", "2026-03-02T09:00:00+09:00");
  addRights(sqlite, "consent-private", "private");
  addMembership(sqlite, "consent-private", "place-1");
  addObservation(sqlite, "consent-public", "2026-03-01T09:00:00+09:00");
  addRights(sqlite, "consent-public", "public_summary");
  addMembership(sqlite, "consent-public", "place-1");
  assert.deepEqual(await loadChronicleConfirmed(db, "place-1"), [
    { id: "consent-public", observedAt: "2026-03-01T09:00:00+09:00", publicCell: FINE_CELL },
  ]);
});

test("loadChronicleConfirmed drops memberships whose public precision is not place", async () => {
  const { sqlite, db } = createChronicleDb();
  addPlace(sqlite, "place-1", "published");
  addObservation(sqlite, "precision-mesh", "2026-03-02T09:00:00+09:00");
  addRights(sqlite, "precision-mesh", "public_summary");
  addMembership(sqlite, "precision-mesh", "place-1", "mesh");
  addObservation(sqlite, "precision-place", "2026-03-01T09:00:00+09:00");
  addRights(sqlite, "precision-place", "public_summary");
  addMembership(sqlite, "precision-place", "place-1");
  assert.deepEqual(await loadChronicleConfirmed(db, "place-1"), [
    { id: "precision-place", observedAt: "2026-03-01T09:00:00+09:00", publicCell: FINE_CELL },
  ]);
});

test("chronicle drops an unpublished place from both the confirmed and candidates paths", async () => {
  const { sqlite, db } = createChronicleDb();
  addPlace(sqlite, "hidden-place", "draft");
  addBoundary(sqlite, "hidden-place");
  addObservation(sqlite, "hidden-record", "2026-03-01T09:00:00+09:00");
  addRights(sqlite, "hidden-record", "public_summary");
  addMembership(sqlite, "hidden-record", "hidden-place");
  assert.deepEqual(await loadChronicleConfirmed(db, "hidden-place"), []);
  assert.deepEqual(await loadChronicleCandidates(db, "hidden-place"), []);
});

test("chronicle returns a confirmed record and a candidate when every condition is met", async () => {
  const { sqlite, db } = createChronicleDb();
  addPlace(sqlite, "place-1", "published");
  addBoundary(sqlite, "place-1");
  addObservation(sqlite, "confirmed-record", "2026-03-01T09:00:00+09:00", 10, 10);
  addRights(sqlite, "confirmed-record", "public_summary");
  addMembership(sqlite, "confirmed-record", "place-1");
  addObservation(sqlite, "candidate-record", "2026-03-02T09:00:00+09:00");
  addRights(sqlite, "candidate-record", "external_export");
  assert.deepEqual(await loadChronicleConfirmed(db, "place-1"), [
    { id: "confirmed-record", observedAt: "2026-03-01T09:00:00+09:00", publicCell: FINE_CELL },
  ]);
  assert.deepEqual(await loadChronicleCandidates(db, "place-1"), [
    { id: "candidate-record", observedAt: "2026-03-02T09:00:00+09:00", publicCell: FINE_CELL },
  ]);
});

test("chronicle loaders return each record's public cell", async () => {
  const { sqlite, db } = createChronicleDb();
  addPlace(sqlite, "place-1", "published");
  addBoundary(sqlite, "place-1");
  addObservation(sqlite, "confirmed-hidden", "2026-03-01T09:00:00+09:00", 10, 10, "hidden");
  addRights(sqlite, "confirmed-hidden", "public_summary");
  addMembership(sqlite, "confirmed-hidden", "place-1");
  addObservation(sqlite, "candidate-fine", "2026-03-02T09:00:00+09:00", 35, 139, "cell:35.00,139.00");
  addRights(sqlite, "candidate-fine", "external_export");
  assert.deepEqual(await loadChronicleConfirmed(db, "place-1"), [
    { id: "confirmed-hidden", observedAt: "2026-03-01T09:00:00+09:00", publicCell: "hidden" },
  ]);
  assert.deepEqual(await loadChronicleCandidates(db, "place-1"), [
    { id: "candidate-fine", observedAt: "2026-03-02T09:00:00+09:00", publicCell: "cell:35.00,139.00" },
  ]);
});

test("readPlaceChronicle drops a record observed within 24 hours and a record whose public cell is hidden", async () => {
  const nowMs = Date.parse("2026-03-10T12:00:00Z");
  const deps = makeDeps(
    [
      { id: "fresh", observedAt: "2026-03-10T11:00:00Z", publicCell: "cell:35.00,139.00" },
      { id: "hidden", observedAt: "2026-03-02T09:00:00+09:00", publicCell: "hidden" },
      { id: "fine", observedAt: "2026-03-01T09:00:00+09:00", publicCell: "cell:35.00,139.00" },
    ],
    [],
    { nowMs: () => nowMs },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.equal(result.count, 1);
  assert.deepEqual(result.items.map((item) => item.recordId), ["fine"]);
});

test("candidate path drops a coarse-cell record while the confirmed path keeps it and a fine candidate stays", async () => {
  const coarseCell = "cell:35.0,139.0";
  const coarseAt = "2026-03-01T09:00:00+09:00";
  const candidatesOnly = await readPlaceChronicle(
    makeDeps(
      [
        { id: "coarse-candidate", observedAt: coarseAt, publicCell: coarseCell },
        { id: "fine-candidate", observedAt: "2026-03-02T09:00:00+09:00", publicCell: FINE_CELL },
      ],
      [],
    ),
    "place-1",
  );
  assert.equal(candidatesOnly.count, 1);
  assert.deepEqual(candidatesOnly.items.map((item) => item.recordId), ["fine-candidate"]);

  const confirmedOnly = await readPlaceChronicle(
    makeDeps([], [{ id: "coarse-candidate", observedAt: coarseAt, publicCell: coarseCell }]),
    "place-1",
  );
  assert.equal(confirmedOnly.count, 1);
  assert.deepEqual(confirmedOnly.items.map((item) => item.recordId), ["coarse-candidate"]);

  const bothPaths = await readPlaceChronicle(
    makeDeps(
      [{ id: "coarse-candidate", observedAt: coarseAt, publicCell: coarseCell }],
      [{ id: "coarse-candidate", observedAt: coarseAt, publicCell: coarseCell }],
    ),
    "place-1",
  );
  assert.equal(bothPaths.count, 1);
  assert.deepEqual(bothPaths.items.map((item) => item.recordId), ["coarse-candidate"]);
});

test("first discovery skips a withheld earlier record and lands on the next eligible record", async () => {
  const nowMs = Date.parse("2026-03-10T12:00:00Z");
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00", publicCell: "hidden" },
      { id: "r2", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-03T09:00:00+09:00" },
    ],
    [],
    { nowMs: () => nowMs },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.equal(result.count, 2);
  assert.deepEqual(
    result.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["r3", false],
      ["r2", true],
    ],
  );
});

test("chronicle title resolution uses the index only and treats missing ids as untitled without calling R2", async () => {
  const r2Calls: string[] = [];
  let saveCalls = 0;
  const names = new Map<string, Name>([
    ["withCustom", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
    ["withoutTitle", { effectiveTaxonLabel: null, displayName: "ヒヨドリ", isAwaitingId: false }],
    ["missingFromIndex", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
  ]);
  const rows = [
    { id: "withCustom", observedAt: "2026-04-04T09:00:00+09:00" },
    { id: "withoutTitle", observedAt: "2026-04-03T09:00:00+09:00" },
    { id: "missingFromIndex", observedAt: "2026-04-02T09:00:00+09:00" },
  ];
  const r2: Record<string, { customTitle: string | null; signboardTitle: string | null }> = {
    withCustom: { customTitle: "R2の題名", signboardTitle: null },
    withoutTitle: { customTitle: null, signboardTitle: null },
    missingFromIndex: { customTitle: "R2の題名", signboardTitle: null },
  };
  const deps = makeDeps(rows, [], {
      names: async () => names,
      recordTitles: async (id) => {
        r2Calls.push(id);
        return r2[id] ?? { customTitle: null, signboardTitle: null };
      },
      titleIndex: async () =>
        new Map([
          ["withCustom", { customTitle: "索引の題名", signboardTitle: null }],
          ["withoutTitle", { customTitle: null, signboardTitle: null }],
        ]),
  });
  (deps as ChronicleDeps & { saveTitleIndex?: (entries: Map<string, unknown>) => Promise<void> }).saveTitleIndex = async () => {
    saveCalls += 1;
  };
  const indexed = await readPlaceChronicle(deps, "place-1");
  const indexedTitles = new Map(indexed.items.map((item) => [item.recordId, item.title]));
  assert.equal(indexedTitles.get("withCustom"), "索引の題名");
  assert.equal(indexedTitles.get("withoutTitle"), "ヒヨドリ");
  assert.equal(indexedTitles.get("missingFromIndex"), "4月2日の記録");
  assert.deepEqual(r2Calls, []);
  assert.equal(saveCalls, 0);
});

test("chronicle falls back to R2 for display when the index read throws and never writes the index", async () => {
  const r2Calls: string[] = [];
  let saveCalls = 0;
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-04-02T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-04-01T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["r1", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["r2", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
        ]),
      titleIndex: async () => {
        throw new Error("d1 unavailable");
      },
      recordTitles: async (id) => {
        r2Calls.push(id);
        return { customTitle: `R2題名${id}`, signboardTitle: null };
      },
    },
  );
  (deps as ChronicleDeps & { saveTitleIndex?: (entries: Map<string, unknown>) => Promise<void> }).saveTitleIndex = async () => {
    saveCalls += 1;
  };
  const result = await readPlaceChronicle(deps, "place-1");
  const titles = new Map(result.items.map((item) => [item.recordId, item.title]));
  assert.equal(titles.get("r1"), "R2題名r1");
  assert.equal(titles.get("r2"), "R2題名r2");
  assert.deepEqual(r2Calls, ["r1", "r2"]);
  assert.equal(saveCalls, 0);
});

test("chronicle resolves titles for many candidates with one indexed D1 query and no write-back", async () => {
  const { sqlite } = createChronicleDb();
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const baseDb = wrapSqlite(sqlite);
  let indexSelects = 0;
  const countedDb = {
    prepare(query: string) {
      if (/^\s*SELECT\b/i.test(query) && /FROM record_title_index/i.test(query)) indexSelects += 1;
      return baseDb.prepare(query);
    },
  } as unknown as Env["OBS_DB"];
  const insertIndex = sqlite.prepare(
    "INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)",
  );
  const rows: Row[] = [];
  for (let i = 0; i < 120; i += 1) {
    const id = `r${String(i).padStart(3, "0")}`;
    rows.push({ id, observedAt: `2026-03-${String((i % 28) + 1).padStart(2, "0")}T09:00:00+09:00` });
    if (i < 110) insertIndex.run(id, i % 2 === 0 ? `題名${i}` : null, null, "2026-01-01T00:00:00.000Z");
  }
  const r2Calls: string[] = [];
  const deps = makeDeps(rows, [], {
    recordTitles: async (id) => {
      r2Calls.push(id);
      return { customTitle: `R2題名${id}`, signboardTitle: null };
    },
    titleIndex: (ids) => loadRecordTitleIndex(countedDb, ids),
  });
  const first = await readPlaceChronicle(deps, "place-1", 200);
  assert.equal(first.items.length, 120);
  assert.equal(indexSelects, 1);
  assert.equal(r2Calls.length, 0);
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM record_title_index").get() as { n: number };
  assert.equal(stored.n, 110);
  const missingRow = sqlite.prepare("SELECT custom_title FROM record_title_index WHERE observation_id = ?").get("r119") as
    | { custom_title: string | null }
    | undefined;
  assert.equal(missingRow, undefined);
  const titles = new Map(first.items.map((item) => [item.recordId, item.title]));
  assert.equal(titles.get("r000"), "題名0");
  assert.equal(titles.get("r119"), "3月8日の記録");
  const second = await readPlaceChronicle(deps, "place-1", 200);
  assert.equal(second.items.length, 120);
  assert.equal(indexSelects, 2);
  assert.equal(r2Calls.length, 0);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM record_title_index").get() as { n: number }).n, 110);
  assert.deepEqual(new Map(second.items.map((item) => [item.recordId, item.title])), titles);
});

test("title index write-through updates only the target column and preserves the other", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  sqlite
    .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
    .run("r1", "旧題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  const read = (id: string) => {
    const row = sqlite
      .prepare("SELECT custom_title, signboard_title, updated_at FROM record_title_index WHERE observation_id = ?")
      .get(id) as { custom_title: string | null; signboard_title: string | null; updated_at: string } | undefined;
    return row
      ? { custom_title: row.custom_title, signboard_title: row.signboard_title, updated_at: row.updated_at }
      : undefined;
  };
  await writeRecordTitleIndexCustomTitle(db, "r1", "新題名", null, "2026-02-01T00:00:00.000Z");
  assert.deepEqual(read("r1"), {
    custom_title: "新題名",
    signboard_title: "既存の看板",
    updated_at: "2026-02-01T00:00:00.000Z",
  });
  await writeRecordTitleIndexCustomTitle(db, "r1", null, null, "2026-03-01T00:00:00.000Z");
  assert.deepEqual(read("r1"), {
    custom_title: null,
    signboard_title: "既存の看板",
    updated_at: "2026-03-01T00:00:00.000Z",
  });
  await writeRecordTitleIndexSignboardTitle(db, "r1", "新しい看板", null, "2026-04-01T00:00:00.000Z");
  assert.deepEqual(read("r1"), {
    custom_title: null,
    signboard_title: "新しい看板",
    updated_at: "2026-04-01T00:00:00.000Z",
  });
  await writeRecordTitleIndexSignboardTitle(db, "r2", "看板だけ", "R2の題名", "2026-05-01T00:00:00.000Z");
  assert.deepEqual(read("r2"), {
    custom_title: "R2の題名",
    signboard_title: "看板だけ",
    updated_at: "2026-05-01T00:00:00.000Z",
  });
  await writeRecordTitleIndexCustomTitle(db, "r3", "題名だけ", "看板側", "2026-06-01T00:00:00.000Z");
  assert.deepEqual(read("r3"), {
    custom_title: "題名だけ",
    signboard_title: "看板側",
    updated_at: "2026-06-01T00:00:00.000Z",
  });
});

type PrefixCounts = { target: number; applied: number; skipped: number; failed: number };

const loadTitleIndexBackfill = async () => {
  const url = new URL("../scripts/backfill-record-title-index.mjs", import.meta.url).href;
  return (await import(url)) as {
    backfillRecordTitleIndex: (options: {
      objects?: Array<{ key: string; raw: string }>;
      listObjects?: (prefix: string) => Promise<string[]> | string[];
      getObjectText?: (key: string) => Promise<string | null> | string | null;
      db?: Env["OBS_DB"];
      apply?: boolean;
      updatedAt?: string;
    }) => Promise<{
      applied: boolean;
      statements: number;
      errors: Array<{ key: string; reason: string }>;
      prefixes: Record<string, PrefixCounts>;
    }>;
    createCloudflareR2Reader: (options: {
      token: string;
      accountId: string;
      bucket: string;
      fetchImpl?: typeof fetch;
    }) => {
      listObjects: (prefix: string) => Promise<string[]>;
      getObjectText: (key: string) => Promise<string | null>;
    };
  };
};

const readTitleIndexRows = (sqlite: DatabaseSync) => {
  const rows = sqlite
    .prepare("SELECT observation_id, custom_title, signboard_title FROM record_title_index ORDER BY observation_id")
    .all() as Array<{
    observation_id: string;
    custom_title: string | null;
    signboard_title: string | null;
  }>;
  return Object.fromEntries(
    rows.map((row) => [row.observation_id, { custom_title: row.custom_title, signboard_title: row.signboard_title }]),
  );
};

test("title index backfill fills each column from its own source and is rerunnable", async () => {
  const backfill = await loadTitleIndexBackfill();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  const objects = [
    { key: "record-title/custom-only.json", raw: JSON.stringify({ title: "記録の題名" }) },
    { key: "signboard-title/signboard-only.json", raw: JSON.stringify({ title: "看板の題名", status: "ready" }) },
    { key: "record-title/both.json", raw: JSON.stringify({ title: "両方の記録" }) },
    { key: "signboard-title/both.json", raw: JSON.stringify({ title: "両方の看板", status: "ready" }) },
    { key: "signboard-title/not-ready.json", raw: JSON.stringify({ title: "未完了の看板", status: "failed" }) },
    { key: "record-title/invalid.json", raw: "{broken" },
  ];
  const first = await backfill.backfillRecordTitleIndex({ objects, db, updatedAt: "2026-07-01T00:00:00.000Z" });
  assert.equal(first.applied, true);
  assert.ok(first.errors.some((error) => error.key === "record-title/invalid.json" && error.reason === "invalid_json"));
  const firstRows = readTitleIndexRows(sqlite);
  assert.deepEqual(firstRows["custom-only"], { custom_title: "記録の題名", signboard_title: null });
  assert.deepEqual(firstRows["signboard-only"], { custom_title: null, signboard_title: "看板の題名" });
  assert.deepEqual(firstRows["both"], { custom_title: "両方の記録", signboard_title: "両方の看板" });
  assert.equal(firstRows["not-ready"], undefined);
  assert.equal(firstRows["invalid"], undefined);
  assert.deepEqual(first.prefixes["record-title/"], { target: 3, applied: 2, skipped: 0, failed: 1 });
  assert.deepEqual(first.prefixes["signboard-title/"], { target: 3, applied: 2, skipped: 1, failed: 0 });
  const second = await backfill.backfillRecordTitleIndex({ objects, db, updatedAt: "2026-07-02T00:00:00.000Z" });
  assert.equal(second.applied, true);
  assert.equal(second.statements, first.statements);
  assert.deepEqual(second.prefixes, first.prefixes);
  assert.deepEqual(readTitleIndexRows(sqlite), firstRows);
});

test("title index backfill updates only its own column on existing rows and preserves the other", async () => {
  const backfill = await loadTitleIndexBackfill();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  sqlite
    .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
    .run("existing", "既存の題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  const customObject = [{ key: "record-title/existing.json", raw: JSON.stringify({ title: "更新した題名" }) }];
  await backfill.backfillRecordTitleIndex({ objects: customObject, db, updatedAt: "2026-07-01T00:00:00.000Z" });
  assert.deepEqual(readTitleIndexRows(sqlite)["existing"], {
    custom_title: "更新した題名",
    signboard_title: "既存の看板",
  });
  await backfill.backfillRecordTitleIndex({ objects: customObject, db, updatedAt: "2026-07-02T00:00:00.000Z" });
  assert.deepEqual(readTitleIndexRows(sqlite)["existing"], {
    custom_title: "更新した題名",
    signboard_title: "既存の看板",
  });
  await backfill.backfillRecordTitleIndex({
    objects: [{ key: "signboard-title/existing.json", raw: JSON.stringify({ title: "更新した看板", status: "ready" }) }],
    db,
    updatedAt: "2026-07-03T00:00:00.000Z",
  });
  assert.deepEqual(readTitleIndexRows(sqlite)["existing"], {
    custom_title: "更新した題名",
    signboard_title: "更新した看板",
  });
  await backfill.backfillRecordTitleIndex({
    objects: [{ key: "signboard-title/existing.json", raw: JSON.stringify({ title: "無効", status: "unreadable" }) }],
    db,
    updatedAt: "2026-07-04T00:00:00.000Z",
  });
  assert.deepEqual(readTitleIndexRows(sqlite)["existing"], {
    custom_title: "更新した題名",
    signboard_title: "更新した看板",
  });
});

test("title index backfill never writes unconfirmed title fields or signboard statuses", async () => {
  const backfill = await loadTitleIndexBackfill();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  const seed = sqlite.prepare(
    "INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)",
  );
  for (const id of [
    "no-title",
    "non-string-title",
    "blank-title",
    "failed-board",
    "unreadable-board",
    "pending-board",
    "ready-no-title",
    "ready-non-string-title",
    "ready-blank-title",
  ]) {
    seed.run(id, "既存の題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  }
  const result = await backfill.backfillRecordTitleIndex({
    objects: [
      { key: "record-title/no-title.json", raw: JSON.stringify({}) },
      { key: "record-title/non-string-title.json", raw: JSON.stringify({ title: 42 }) },
      { key: "record-title/blank-title.json", raw: JSON.stringify({ title: "   \t " }) },
      { key: "signboard-title/failed-board.json", raw: JSON.stringify({ title: "失敗", status: "failed" }) },
      { key: "signboard-title/unreadable-board.json", raw: JSON.stringify({ title: "読めない", status: "unreadable" }) },
      { key: "signboard-title/pending-board.json", raw: JSON.stringify({ title: "未完了" }) },
      { key: "signboard-title/ready-no-title.json", raw: JSON.stringify({ status: "ready" }) },
      { key: "signboard-title/ready-non-string-title.json", raw: JSON.stringify({ title: 42, status: "ready" }) },
      { key: "signboard-title/ready-blank-title.json", raw: JSON.stringify({ title: "   ", status: "ready" }) },
    ],
    db,
    updatedAt: "2026-07-01T00:00:00.000Z",
  });
  assert.equal(result.applied, true);
  assert.equal(result.statements, 0);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.prefixes["record-title/"], { target: 3, applied: 0, skipped: 3, failed: 0 });
  assert.deepEqual(result.prefixes["signboard-title/"], { target: 6, applied: 0, skipped: 6, failed: 0 });
  const rows = readTitleIndexRows(sqlite);
  for (const id of [
    "no-title",
    "non-string-title",
    "blank-title",
    "failed-board",
    "unreadable-board",
    "pending-board",
    "ready-no-title",
    "ready-non-string-title",
    "ready-blank-title",
  ]) {
    assert.deepEqual(rows[id], { custom_title: "既存の題名", signboard_title: "既存の看板" });
  }
});

test("title index backfill trims surrounding whitespace from confirmed titles", async () => {
  const backfill = await loadTitleIndexBackfill();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  const result = await backfill.backfillRecordTitleIndex({
    objects: [
      { key: "record-title/trimmed.json", raw: JSON.stringify({ title: "  前後に空白の題名  " }) },
      { key: "signboard-title/trimmed-board.json", raw: JSON.stringify({ title: "\n 空白付き看板 \t", status: "ready" }) },
    ],
    db,
    updatedAt: "2026-07-01T00:00:00.000Z",
  });
  assert.equal(result.applied, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.prefixes["record-title/"], { target: 1, applied: 1, skipped: 0, failed: 0 });
  assert.deepEqual(result.prefixes["signboard-title/"], { target: 1, applied: 1, skipped: 0, failed: 0 });
  const rows = readTitleIndexRows(sqlite);
  assert.deepEqual(rows["trimmed"], { custom_title: "前後に空白の題名", signboard_title: null });
  assert.deepEqual(rows["trimmed-board"], { custom_title: null, signboard_title: "空白付き看板" });
});

test("title index backfill remote path lists R2 through Cloudflare REST per_page pagination", async () => {
  const backfill = await loadTitleIndexBackfill();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/observations/0142_record_title_index.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(sqlite);
  sqlite
    .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
    .run("existing", "既存の題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  sqlite
    .prepare("INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at) VALUES (?, ?, ?, ?)")
    .run("failed-board", "既存の題名", "既存の看板", "2026-01-01T00:00:00.000Z");
  const bodies = new Map<string, string>([
    ["record-title/a.json", JSON.stringify({ title: "題名A" })],
    ["record-title/b.json", JSON.stringify({})],
    ["record-title/existing.json", JSON.stringify({ title: "更新した題名" })],
    ["signboard-title/ready-board.json", JSON.stringify({ title: "確定した看板", status: "ready" })],
    ["signboard-title/failed-board.json", JSON.stringify({ title: "失敗した看板", status: "failed" })],
  ]);
  const listCalls: Array<{ prefix: string | null; cursor: string | null; perPage: string | null; limit: string | null }> = [];
  const authHeaders: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (headers.has("authorization")) authHeaders.push(headers.get("authorization") ?? "");
    if (url.pathname.endsWith("/objects")) {
      const prefix = url.searchParams.get("prefix");
      const cursor = url.searchParams.get("cursor");
      listCalls.push({
        prefix,
        cursor,
        perPage: url.searchParams.get("per_page"),
        limit: url.searchParams.get("limit"),
      });
      const page = (result: unknown[], isTruncated: boolean, nextCursor?: string) =>
        new Response(
          JSON.stringify({
            success: true,
            errors: [],
            messages: [],
            result,
            result_info: { is_truncated: isTruncated, cursor: nextCursor ?? "" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      if (prefix === "record-title/") {
        if (!cursor) {
          return page([{ key: "record-title/a.json" }, { key: "record-title/b.json" }], true, "page-2");
        }
        return page([{ key: "record-title/existing.json" }], false);
      }
      return page([{ key: "signboard-title/ready-board.json" }, { key: "signboard-title/failed-board.json" }], false);
    }
    const key = decodeURIComponent(url.pathname.slice(url.pathname.indexOf("/objects/") + "/objects/".length));
    const body = bodies.get(key);
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  const reader = backfill.createCloudflareR2Reader({
    token: "env-token",
    accountId: "acct-1",
    bucket: "bucket-1",
    fetchImpl,
  });
  const first = await backfill.backfillRecordTitleIndex({
    listObjects: reader.listObjects,
    getObjectText: reader.getObjectText,
    db,
    apply: true,
    updatedAt: "2026-07-01T00:00:00.000Z",
  });
  assert.equal(first.errors.length, 0);
  assert.deepEqual(
    listCalls.map((call) => [call.prefix, call.cursor, call.perPage, call.limit]),
    [
      ["record-title/", null, "1000", null],
      ["record-title/", "page-2", "1000", null],
      ["signboard-title/", null, "1000", null],
    ],
  );
  assert.ok(authHeaders.length > 0);
  assert.ok(authHeaders.every((header) => header === "Bearer env-token"));
  assert.deepEqual(first.prefixes["record-title/"], { target: 3, applied: 2, skipped: 1, failed: 0 });
  assert.deepEqual(first.prefixes["signboard-title/"], { target: 2, applied: 1, skipped: 1, failed: 0 });
  const rows = readTitleIndexRows(sqlite);
  assert.deepEqual(rows["a"], { custom_title: "題名A", signboard_title: null });
  assert.equal(rows["b"], undefined);
  assert.deepEqual(rows["existing"], { custom_title: "更新した題名", signboard_title: "既存の看板" });
  assert.deepEqual(rows["ready-board"], { custom_title: null, signboard_title: "確定した看板" });
  assert.deepEqual(rows["failed-board"], { custom_title: "既存の題名", signboard_title: "既存の看板" });
});

test("title index backfill remote path rejects unexpected Cloudflare list responses instead of treating them as empty", async () => {
  const backfill = await loadTitleIndexBackfill();
  const shape = { success: true, errors: [], messages: [], result: { objects: [{ key: "record-title/a.json" }] }, result_info: { is_truncated: false } };
  const shapedReader = backfill.createCloudflareR2Reader({
    token: "t",
    accountId: "acct",
    bucket: "bucket",
    fetchImpl: (async () => new Response(JSON.stringify(shape), { status: 200 })) as typeof fetch,
  });
  await assert.rejects(
    () => backfill.backfillRecordTitleIndex({ listObjects: shapedReader.listObjects, getObjectText: shapedReader.getObjectText }),
    /r2_list_result_invalid/,
  );
  const missingInfo = { success: true, errors: [], messages: [], result: [{ key: "record-title/a.json" }] };
  const infoReader = backfill.createCloudflareR2Reader({
    token: "t",
    accountId: "acct",
    bucket: "bucket",
    fetchImpl: (async () => new Response(JSON.stringify(missingInfo), { status: 200 })) as typeof fetch,
  });
  await assert.rejects(() => infoReader.listObjects("record-title/"), /r2_list_result_info_invalid/);
  const missingCursor = {
    success: true,
    errors: [],
    messages: [],
    result: [{ key: "record-title/a.json" }],
    result_info: { is_truncated: true },
  };
  const cursorReader = backfill.createCloudflareR2Reader({
    token: "t",
    accountId: "acct",
    bucket: "bucket",
    fetchImpl: (async () => new Response(JSON.stringify(missingCursor), { status: 200 })) as typeof fetch,
  });
  await assert.rejects(() => cursorReader.listObjects("record-title/"), /r2_list_cursor_invalid/);
});

test("title index backfill CLI reports per-prefix counts and exits non-zero on any failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "record-title-backfill-"));
  try {
    const script = new URL("../scripts/backfill-record-title-index.mjs", import.meta.url);
    const okFile = join(dir, "ok.json");
    writeFileSync(
      okFile,
      JSON.stringify({
        "record-title/ok.json": JSON.stringify({ title: "確定題名" }),
        "signboard-title/pending.json": JSON.stringify({ title: "未確定", status: "failed" }),
      }),
      "utf8",
    );
    const okRun = spawnSync(process.execPath, [script.pathname, "--objects", okFile, "--dry-run"], { encoding: "utf8" });
    assert.equal(okRun.status, 0, okRun.stderr);
    const okResult = JSON.parse(okRun.stdout.trim()) as {
      applied: boolean;
      prefixes: Record<string, PrefixCounts>;
      errors: unknown[];
    };
    assert.equal(okResult.applied, false);
    assert.deepEqual(okResult.errors, []);
    assert.deepEqual(okResult.prefixes["record-title/"], { target: 1, applied: 1, skipped: 0, failed: 0 });
    assert.deepEqual(okResult.prefixes["signboard-title/"], { target: 1, applied: 0, skipped: 1, failed: 0 });
    const badFile = join(dir, "bad.json");
    writeFileSync(badFile, JSON.stringify({ "record-title/bad.json": "{broken" }), "utf8");
    const badRun = spawnSync(process.execPath, [script.pathname, "--objects", badFile, "--dry-run"], { encoding: "utf8" });
    assert.notEqual(badRun.status, 0);
    const badResult = JSON.parse(badRun.stdout.trim()) as {
      prefixes: Record<string, PrefixCounts>;
      errors: Array<{ key: string; reason: string }>;
    };
    assert.deepEqual(badResult.prefixes["record-title/"], { target: 1, applied: 0, skipped: 0, failed: 1 });
    assert.equal(badResult.errors.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
