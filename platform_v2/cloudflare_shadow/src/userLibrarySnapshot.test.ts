import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "./core/env";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { getLibraryDataForHome, storeUserLibrarySnapshot, type LibraryV2Data } from "./userLibrarySnapshot";

const NOW = Date.parse("2026-12-16T00:00:00.000Z");

function makeLive(result: LibraryV2Data) {
  let calls = 0;
  const live = async (): Promise<LibraryV2Data> => {
    calls += 1;
    return result;
  };
  return { live, calls: () => calls };
}

const sampleData: LibraryV2Data = {
  visits: [
    {
      visitKey: "v1",
      observationIds: ["obs-1"],
      photos: [],
      videos: [],
      audios: [],
      report: null,
      eventParticipation: null,
      isPublic: true,
      zukanPublished: true,
      matchedByCandidate: false,
    } as LibraryV2Data["visits"][number],
  ],
  nextCursor: null,
  loadError: false,
};

test("snapshot miss builds from live, stores, and the next call hits without the live loader", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  const first = await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  assert.equal(calls(), 1);
  assert.equal(first.visits.length, 1);
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM user_library_snapshots WHERE user_id = 'user-a'").get() as { n: number };
  assert.equal(stored.n, 1);

  const second = await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW + 60_000 }, live);
  assert.equal(calls(), 1);
  assert.equal(second.visits.length, 1);
  assert.equal(second.visits[0]?.visitKey, "v1");
});

test("watermark mismatch rebuilds from live", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  assert.equal(calls(), 1);
  sqlite.prepare("UPDATE user_library_snapshots SET watermark = 'changed' WHERE user_id = 'user-a'").run();
  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW + 60_000 }, live);
  assert.equal(calls(), 2);
});

test("snapshot older than the TTL rebuilds from live", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW + 11 * 60_000 }, live);
  assert.equal(calls(), 2);
});

test("corrupt snapshot payload falls back to live", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  sqlite.prepare("UPDATE user_library_snapshots SET payload_json = 'not-json' WHERE user_id = 'user-a'").run();
  const result = await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW + 60_000 }, live);
  assert.equal(calls(), 2);
  assert.equal(result.visits.length, 1);
});

test("search query, non-default sort, and cursor requests always go live and never store", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "ねこ", { sort: "new", nowMs: NOW }, live);
  await getLibraryDataForHome(env, "user-a", "", { sort: "old", nowMs: NOW }, live);
  await getLibraryDataForHome(env, "user-a", "", { sort: "new", before: "cursor-1", nowMs: NOW }, live);
  assert.equal(calls(), 3);
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM user_library_snapshots").get() as { n: number };
  assert.equal(stored.n, 0);
});

test("store is skipped when the watermark moved during the live load", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;

  await storeUserLibrarySnapshot(env, "user-a", sampleData, NOW, "some-other-watermark");
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM user_library_snapshots").get() as { n: number };
  assert.equal(stored.n, 0);
});

test("a non-default limit goes live and never stores", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "", { sort: "new", limit: 200, nowMs: NOW }, live);
  assert.equal(calls(), 1);
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM user_library_snapshots").get() as { n: number };
  assert.equal(stored.n, 0);
});

test("a malformed visit element in the payload falls back to live", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive(sampleData);

  await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  sqlite
    .prepare("UPDATE user_library_snapshots SET payload_json = ? WHERE user_id = 'user-a'")
    .run(JSON.stringify({ visits: [{ visitKey: "broken" }], nextCursor: null }));
  const result = await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW + 60_000 }, live);
  assert.equal(calls(), 2);
  assert.equal(result.visits[0]?.visitKey, "v1");
});

test("loadError results are returned but never stored", async (t) => {
  const { sqlite, db } = migratedDb();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db } as unknown as Env;
  const { live, calls } = makeLive({ visits: [], nextCursor: null, loadError: true });

  const result = await getLibraryDataForHome(env, "user-a", "", { sort: "new", nowMs: NOW }, live);
  assert.equal(result.loadError, true);
  assert.equal(calls(), 1);
  const stored = sqlite.prepare("SELECT COUNT(*) AS n FROM user_library_snapshots").get() as { n: number };
  assert.equal(stored.n, 0);
});
