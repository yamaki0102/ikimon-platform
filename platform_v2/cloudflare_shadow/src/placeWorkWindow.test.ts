import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import { parseWorkWindow, readPlaceWorkWindow, type PlaceWorkWindowDb } from "./placeWorkWindow";

const PLACE_ID = "plc_work_window";
const STARTED_AT = "2026-05-15T00:00:00.000Z";
const ENDED_AT = "2026-05-20T00:00:00.000Z";

type RecordOptions = {
  membershipState?: string;
  removedAt?: string | null;
  visibility?: string;
  emergencyHidden?: number;
  taxonLabel?: string | null;
  placeId?: string;
  recordConsent?: string;
  withdrawalStatus?: string;
  omitRights?: boolean;
  publicPrecision?: string;
  omitReadmodel?: boolean;
};

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      public_profile_status TEXT NOT NULL
    );
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      observed_at TEXT NOT NULL,
      taxon_label TEXT,
      visibility TEXT NOT NULL,
      emergency_hidden INTEGER NOT NULL
    );
    CREATE TABLE record_place_memberships (
      membership_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      membership_state TEXT NOT NULL,
      removed_at TEXT,
      public_precision TEXT NOT NULL DEFAULT 'place'
    );
    CREATE TABLE observation_data_rights (
      visit_id TEXT PRIMARY KEY,
      withdrawal_status TEXT NOT NULL,
      record_consent TEXT NOT NULL
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY
    );
  `);
  sqlite.prepare("INSERT INTO places (place_id, public_profile_status) VALUES (?, 'published')").run(PLACE_ID);
  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...next: unknown[]) {
          values = next;
          return stmt;
        },
        async all<T>() {
          return { results: sqlite.prepare(sql).all(...(values as never[])) as T[] };
        },
      };
      return stmt;
    },
  } as PlaceWorkWindowDb;
  return { sqlite, db };
}

function addRecord(sqlite: DatabaseSync, id: string, observedAt: string, options: RecordOptions = {}) {
  sqlite.prepare(
    "INSERT INTO observations (observation_id, observed_at, taxon_label, visibility, emergency_hidden) VALUES (?, ?, ?, ?, ?)",
  ).run(id, observedAt, options.taxonLabel === undefined ? null : options.taxonLabel, options.visibility ?? "public", options.emergencyHidden ?? 0);
  sqlite.prepare(
    "INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_state, removed_at, public_precision) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    `membership-${id}`,
    id,
    options.placeId ?? PLACE_ID,
    options.membershipState ?? "confirmed",
    options.removedAt ?? null,
    options.publicPrecision ?? "place",
  );
  if (!options.omitRights) {
    sqlite.prepare(
      "INSERT INTO observation_data_rights (visit_id, withdrawal_status, record_consent) VALUES (?, ?, ?)",
    ).run(id, options.withdrawalStatus ?? "active", options.recordConsent ?? "public_summary");
  }
  if (!options.omitReadmodel) {
    sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id) VALUES (?)").run(id);
  }
}

function windowFor(startedAt = STARTED_AT, endedAt = ENDED_AT) {
  const window = parseWorkWindow(startedAt, endedAt);
  assert.ok(window);
  return window;
}

test("after is [endedAt, endedAt + 14 days) and before is [startedAt - 14 days, startedAt)", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "after-at-ended-at", ENDED_AT);
  addRecord(sqlite, "after-middle", "2026-05-21T12:00:00.000Z");
  addRecord(sqlite, "after-at-limit", "2026-06-03T00:00:00.000Z");
  addRecord(sqlite, "before-at-started-at", STARTED_AT);
  addRecord(sqlite, "before-middle", "2026-05-10T12:00:00.000Z");
  addRecord(sqlite, "before-at-limit", "2026-05-01T00:00:00.000Z");
  addRecord(sqlite, "before-before-limit", "2026-04-30T23:59:59.999Z");

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after.map((row) => row.recordId), ["after-at-ended-at", "after-middle"]);
  assert.deepEqual(read.before.map((row) => row.recordId), ["before-at-limit", "before-middle"]);
});

test("confirmed and candidate memberships are labelled and public records only", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "confirmed", "2026-05-20T01:00:00.000Z", { taxonLabel: "ツバメ" });
  addRecord(sqlite, "candidate", "2026-05-20T02:00:00.000Z", { membershipState: "candidate", taxonLabel: null });
  addRecord(sqlite, "private", "2026-05-20T03:00:00.000Z", { visibility: "private" });
  addRecord(sqlite, "hidden", "2026-05-20T04:00:00.000Z", { emergencyHidden: 1 });
  addRecord(sqlite, "removed", "2026-05-20T05:00:00.000Z", { removedAt: "2026-05-21T00:00:00.000Z" });
  addRecord(sqlite, "other-place", "2026-05-20T06:00:00.000Z", { placeId: "plc_other" });

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after, [
    { recordId: "confirmed", observedAt: "2026-05-20T01:00:00.000Z", taxonLabel: "ツバメ", membershipState: "confirmed" },
    { recordId: "candidate", observedAt: "2026-05-20T02:00:00.000Z", taxonLabel: null, membershipState: "candidate" },
  ]);
});

test("records without an active public rights row are excluded", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "qualifying", "2026-05-20T01:00:00.000Z", { taxonLabel: "アオサギ" });
  addRecord(sqlite, "withdrawn-rights", "2026-05-20T02:00:00.000Z", { withdrawalStatus: "withdrawn" });
  addRecord(sqlite, "private-consent", "2026-05-20T03:00:00.000Z", { recordConsent: "private" });
  addRecord(sqlite, "no-rights-row", "2026-05-20T04:00:00.000Z", { omitRights: true });

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after, [
    { recordId: "qualifying", observedAt: "2026-05-20T01:00:00.000Z", taxonLabel: "アオサギ", membershipState: "confirmed" },
  ]);
});

test("memberships without place public_precision are excluded", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "confirmed-place", "2026-05-20T01:00:00.000Z", { taxonLabel: "ツバメ" });
  addRecord(sqlite, "candidate-place", "2026-05-20T02:00:00.000Z", { membershipState: "candidate", taxonLabel: "スズメ" });
  addRecord(sqlite, "confirmed-municipality", "2026-05-20T03:00:00.000Z", { publicPrecision: "municipality" });
  addRecord(sqlite, "candidate-municipality", "2026-05-20T04:00:00.000Z", {
    membershipState: "candidate",
    publicPrecision: "municipality",
  });
  addRecord(sqlite, "confirmed-coarse", "2026-05-20T05:00:00.000Z", { publicPrecision: "region" });

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after, [
    { recordId: "confirmed-place", observedAt: "2026-05-20T01:00:00.000Z", taxonLabel: "ツバメ", membershipState: "confirmed" },
    { recordId: "candidate-place", observedAt: "2026-05-20T02:00:00.000Z", taxonLabel: "スズメ", membershipState: "candidate" },
  ]);
});

test("records missing from the public readmodel are excluded", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "confirmed-readmodel", "2026-05-20T01:00:00.000Z", { taxonLabel: "カワセミ" });
  addRecord(sqlite, "candidate-readmodel", "2026-05-20T02:00:00.000Z", { membershipState: "candidate" });
  addRecord(sqlite, "confirmed-no-readmodel", "2026-05-20T03:00:00.000Z", { omitReadmodel: true });
  addRecord(sqlite, "candidate-no-readmodel", "2026-05-20T04:00:00.000Z", {
    membershipState: "candidate",
    omitReadmodel: true,
  });

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after, [
    { recordId: "confirmed-readmodel", observedAt: "2026-05-20T01:00:00.000Z", taxonLabel: "カワセミ", membershipState: "confirmed" },
    { recordId: "candidate-readmodel", observedAt: "2026-05-20T02:00:00.000Z", taxonLabel: null, membershipState: "candidate" },
  ]);
});

test("confirmed and candidate rows satisfying both guards keep their membershipState labels", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "confirmed-after", "2026-05-21T00:00:00.000Z", { taxonLabel: "アオサギ" });
  addRecord(sqlite, "candidate-before", "2026-05-10T00:00:00.000Z", { membershipState: "candidate" });
  addRecord(sqlite, "municipality-after", "2026-05-21T01:00:00.000Z", { publicPrecision: "municipality" });
  addRecord(sqlite, "no-readmodel-after", "2026-05-21T02:00:00.000Z", { omitReadmodel: true });

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.deepEqual(read.after, [
    { recordId: "confirmed-after", observedAt: "2026-05-21T00:00:00.000Z", taxonLabel: "アオサギ", membershipState: "confirmed" },
  ]);
  assert.deepEqual(read.before, [
    { recordId: "candidate-before", observedAt: "2026-05-10T00:00:00.000Z", taxonLabel: null, membershipState: "candidate" },
  ]);
});

test("GET work-window returns labelled records split by window", async () => {
  const { sqlite, db } = makeDb();
  addRecord(sqlite, "after", "2026-05-21T00:00:00.000Z", { taxonLabel: "カワセミ" });
  addRecord(sqlite, "before", "2026-05-10T00:00:00.000Z", { membershipState: "candidate" });
  const response = await worker.fetch(
    new Request(`https://shadow.test/api/v1/places/${PLACE_ID}/work-window?startedAt=${STARTED_AT}&endedAt=${ENDED_AT}`),
    { OBS_DB: db } as never,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    placeId: PLACE_ID,
    startedAt: STARTED_AT,
    endedAt: ENDED_AT,
    after: [{ recordId: "after", observedAt: "2026-05-21T00:00:00.000Z", taxonLabel: "カワセミ", membershipState: "confirmed" }],
    before: [{ recordId: "before", observedAt: "2026-05-10T00:00:00.000Z", taxonLabel: null, membershipState: "candidate" }],
  });
});

test("GET work-window returns 404 for a non-public place", async () => {
  const { sqlite, db } = makeDb();
  sqlite.prepare("UPDATE places SET public_profile_status = 'private' WHERE place_id = ?").run(PLACE_ID);
  const response = await worker.fetch(
    new Request(`https://shadow.test/api/v1/places/${PLACE_ID}/work-window?startedAt=${STARTED_AT}&endedAt=${ENDED_AT}`),
    { OBS_DB: db } as never,
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: false });
});

test("each list keeps only the earliest 200 records", async () => {
  const { sqlite, db } = makeDb();
  const base = Date.parse(ENDED_AT);
  for (let i = 0; i < 205; i += 1) addRecord(sqlite, `record-${i}`, new Date(base + i * 1000).toISOString());

  const read = await readPlaceWorkWindow({ db }, PLACE_ID, windowFor());
  assert.ok(read);
  assert.equal(read.after.length, 200);
  assert.equal(read.after[0]?.recordId, "record-0");
  assert.equal(read.after[199]?.recordId, "record-199");
});

test("parseWorkWindow requires two parseable dates with endedAt after startedAt", () => {
  assert.deepEqual(parseWorkWindow(STARTED_AT, ENDED_AT), {
    startedAt: STARTED_AT,
    endedAt: ENDED_AT,
    startedAtMs: Date.parse(STARTED_AT),
    endedAtMs: Date.parse(ENDED_AT),
  });
  assert.equal(parseWorkWindow(null, ENDED_AT), null);
  assert.equal(parseWorkWindow(STARTED_AT, null), null);
  assert.equal(parseWorkWindow("not-a-date", ENDED_AT), null);
  assert.equal(parseWorkWindow(STARTED_AT, "not-a-date"), null);
  assert.equal(parseWorkWindow(ENDED_AT, ENDED_AT), null);
  assert.equal(parseWorkWindow(ENDED_AT, STARTED_AT), null);
});

test("GET work-window returns 400 invalid_window for missing or invalid bounds", async () => {
  const { db } = makeDb();
  const env = { OBS_DB: db } as never;
  const paths = [
    "",
    "?startedAt=2026-05-15T00:00:00Z",
    "?endedAt=2026-05-20T00:00:00Z",
    "?startedAt=not-a-date&endedAt=2026-05-20T00:00:00Z",
    "?startedAt=2026-05-20T00:00:00Z&endedAt=2026-05-20T00:00:00Z",
    "?startedAt=2026-05-20T00:00:00Z&endedAt=2026-05-15T00:00:00Z",
  ];
  for (const query of paths) {
    const response = await worker.fetch(
      new Request(`https://shadow.test/api/v1/places/${PLACE_ID}/work-window${query}`),
      env,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { ok: false, error: "invalid_window" });
  }
});

test("GET work-window returns 404 for an unknown place", async () => {
  const statement = {
    bind() { return statement; },
    all: async () => ({ results: [] }),
    first: async () => null,
  };
  const env = { OBS_DB: { prepare: () => statement } } as never;
  const response = await worker.fetch(
    new Request(`https://shadow.test/api/v1/places/missing_place/work-window?startedAt=${STARTED_AT}&endedAt=${ENDED_AT}`),
    env,
  );
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { ok: false });
});
