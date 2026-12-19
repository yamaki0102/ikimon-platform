import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handlePublicProfileApi } from "./zukanPublicProfile";

function sqliteDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      taxon_label TEXT,
      observed_at TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private',
      emergency_hidden INTEGER NOT NULL DEFAULT 0,
      public_area_label TEXT,
      public_cell TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY,
      public_cell TEXT,
      public_area_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT,
      exif_scrub_state TEXT
    );
    CREATE TABLE zukan_profile_visibility (
      user_id TEXT PRIMARY KEY,
      is_public INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const insertObs = sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const addPublic = sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, public_area_label, asset_count) VALUES (?, ?, ?, ?)"
  );
  const addObs = (
    id: string,
    owner: string,
    label: string | null,
    at: string,
    visibility: string,
    area: string | null,
    hidden = 0,
    readmodelArea: string | null = area,
    assetCount = 0
  ) => {
    insertObs.run(id, owner, label, at, visibility, hidden, area, "cell-a");
    if (visibility === "public" && hidden === 0) addPublic.run(id, "cell-a", readmodelArea, assetCount);
  };

  addObs("obs-u1-pub1", "user-1", "カワセミ", "2026-11-10T09:00:00Z", "public", "浜松市", 0, "浜松市", 1);
  addObs("obs-u1-pub2", "user-1", "カワセミ", "2026-11-15T09:00:00Z", "public", "浜松市");
  addObs("obs-u1-priv1", "user-1", "アオサギ", "2026-10-05T09:00:00Z", "private", null);
  addObs("obs-u1-priv2", "user-1", "unidentified", "2026-10-06T09:00:00Z", "private", null);
  addObs("obs-u1-priv3", "user-1", "同定待ち", "2026-09-01T09:00:00Z", "private", null);
  addObs("obs-u2-pub1", "user-2", "秘密の種", "2026-11-01T09:00:00Z", "private", "他人の市");
  addObs("obs-u2-priv1", "user-2", "秘密の種", "2026-10-01T09:00:00Z", "private", "他人の市");
  addObs("obs-u3-pub1", "user-3", "カモ", "2026-11-02T09:00:00Z", "public", "非公開市");
  addObs("obs-u4-a", "user-4", "ヤンバルクイナ", "2026-11-04T09:00:00Z", "public", "名護市", 0, null, -1);
  addObs("obs-u4-b", "user-4", "リュウキュウキジバト", "2026-11-03T09:00:00Z", "public", "名護市", 0, "沖縄県", 1);

  sqlite.prepare("INSERT INTO asset_ledger (asset_id, observation_id, exif_scrub_state) VALUES (?, ?, ?)").run(
    "asset-1",
    "obs-u1-pub1",
    "scrubbed"
  );
  sqlite.prepare("INSERT INTO asset_ledger (asset_id, observation_id, exif_scrub_state) VALUES (?, ?, ?)").run(
    "asset-withheld",
    "obs-u4-a",
    "scrubbed"
  );
  sqlite.prepare("INSERT INTO asset_ledger (asset_id, observation_id, exif_scrub_state) VALUES (?, ?, ?)").run(
    "asset-u4-ok",
    "obs-u4-b",
    "scrubbed"
  );
  sqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at) VALUES (?, 1, CURRENT_TIMESTAMP)").run("user-1");
  sqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at) VALUES (?, 1, CURRENT_TIMESTAMP)").run("user-2");
  sqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at) VALUES (?, 0, CURRENT_TIMESTAMP)").run("user-3");
  sqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at) VALUES (?, 1, CURRENT_TIMESTAMP)").run("user-4");

  return { sqlite, db: sqliteDb(sqlite) };
}

function setupCoreDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE user_profiles (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      profile_bio TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE auth_users (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL
    );
  `);
  sqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES (?, ?)").run("user-1", "はまっこ");
  sqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES (?, ?)").run("user-2", "からっぽ");
  sqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES (?, ?)").run("user-3", "ひみつ");
  sqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES (?, ?)").run("user-4", "みずほ");
  return sqliteDb(sqlite) as unknown as Env["CORE_DB"];
}

test("public profile read by userId or field name returns only public records, top places and monthly counts", async (t) => {
  const { db } = setupDb(t);
  const coreDb = setupCoreDb(t);
  const url = new URL("https://zukan.earth/api/v1/public-profile?userId=user-1");

  const byId = await handlePublicProfileApi(url, { userId: "user-1" }, db, coreDb);
  assert.equal(byId.status, 200);
  const body = (await byId.json()) as {
    ok: boolean;
    displayName: string | null;
    publicRecordCount: number;
    publicRecords: Array<{ observationId: string; taxonDisplayName: string; observedAt: string; areaLabel: string | null; assetId: string | null }>;
    topPlaces: Array<{ place: string; count: number }>;
    monthlyCounts: Array<{ month: string; count: number }>;
  };
  assert.equal(body.ok, true);
  assert.equal(body.displayName, "はまっこ");
  assert.equal(body.publicRecordCount, 2);
  assert.deepEqual(body.publicRecords.map((record) => record.observationId), ["obs-u1-pub2", "obs-u1-pub1"]);
  assert.deepEqual(body.publicRecords.map((record) => record.observedAt), ["2026-11-15", "2026-11-10"]);
  assert.deepEqual(body.publicRecords.map((record) => record.taxonDisplayName), ["カワセミ", "カワセミ"]);
  assert.deepEqual(body.publicRecords.map((record) => record.areaLabel), ["浜松市", "浜松市"]);
  assert.deepEqual(body.publicRecords.map((record) => record.assetId), [null, "asset-1"]);
  assert.deepEqual(body.topPlaces, [{ place: "浜松市", count: 2 }]);
  assert.deepEqual(body.monthlyCounts, [{ month: "2026-11", count: 2 }]);
  const serialized = JSON.stringify(body);
  assert.doesNotMatch(serialized, /アオサギ|湖西市|obs-u1-priv/);
  assert.doesNotMatch(serialized, /userId|owner_user_id|email/i);

  const byName = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?name=x"), { name: "はまっこ" }, db, coreDb);
  assert.equal(byName.status, 200);
  const byNameBody = (await byName.json()) as { displayName: string; publicRecordCount: number };
  assert.equal(byNameBody.displayName, "はまっこ");
  assert.equal(byNameBody.publicRecordCount, 2);

  const byKey = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/u/x"), { key: "はまっこ" }, db, coreDb);
  assert.equal(byKey.status, 200);
  const byKeyBody = (await byKey.json()) as { displayName: string; publicRecordCount: number };
  assert.equal(byKeyBody.displayName, "はまっこ");
  assert.equal(byKeyBody.publicRecordCount, 2);

  const missingLookup = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile"), {}, db, coreDb);
  assert.equal(missingLookup.status, 400);
});

test("public profile observedAt rounds to a JST date and falls back like the detail view", async (t) => {
  const { sqlite, db } = setupDb(t);
  const coreDb = setupCoreDb(t);
  const insertObs = sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const addPublic = sqlite.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, public_area_label, asset_count) VALUES (?, ?, ?, ?)"
  );
  insertObs.run("obs-u5-jst", "user-5", "カワセミ", "2026-11-09T15:30:00Z", "public", 0, "浜松市", "cell-a");
  addPublic.run("obs-u5-jst", "cell-a", "浜松市", 0);
  insertObs.run("obs-u5-bad", "user-5", "カワセミ", "not-a-date", "public", 0, "浜松市", "cell-a");
  addPublic.run("obs-u5-bad", "cell-a", "浜松市", 0);
  sqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at) VALUES (?, 1, CURRENT_TIMESTAMP)").run("user-5");

  const res = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?userId=user-5"), { userId: "user-5" }, db, coreDb);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { publicRecords: Array<{ observationId: string; observedAt: string }> };
  assert.deepEqual(body.publicRecords.map((record) => record.observationId), ["obs-u5-bad", "obs-u5-jst"]);
  assert.deepEqual(body.publicRecords.map((record) => record.observedAt), ["not-a-date", "2026-11-10"]);
});

test("public profile serves only coarsened readmodel place labels and withholds non-public media", async (t) => {
  const { db } = setupDb(t);
  const coreDb = setupCoreDb(t);
  const res = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?userId=user-4"), { userId: "user-4" }, db, coreDb);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    displayName: string | null;
    publicRecordCount: number;
    publicRecords: Array<{ observationId: string; areaLabel: string | null; assetId: string | null }>;
    topPlaces: Array<{ place: string; count: number }>;
    monthlyCounts: Array<{ month: string; count: number }>;
  };
  assert.equal(body.ok, true);
  assert.equal(body.displayName, "みずほ");
  assert.equal(body.publicRecordCount, 2);
  assert.deepEqual(body.publicRecords.map((record) => record.observationId), ["obs-u4-a", "obs-u4-b"]);
  assert.deepEqual(body.publicRecords.map((record) => record.areaLabel), [null, "沖縄県"]);
  assert.deepEqual(body.publicRecords.map((record) => record.assetId), [null, "asset-u4-ok"]);
  assert.deepEqual(body.topPlaces, [{ place: "沖縄県", count: 1 }]);
  assert.deepEqual(body.monthlyCounts, [{ month: "2026-11", count: 2 }]);
  const serialized = JSON.stringify(body);
  assert.doesNotMatch(serialized, /名護市|asset-withheld/);
});

test("public profile read returns an empty surface for zero public records, nonexistent users and private profiles", async (t) => {
  const { db } = setupDb(t);
  const coreDb = setupCoreDb(t);

  const zero = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?userId=user-2"), { userId: "user-2" }, db, coreDb);
  assert.equal(zero.status, 200);
  const zeroBody = (await zero.json()) as {
    displayName: string | null;
    publicRecordCount: number;
    publicRecords: unknown[];
    topPlaces: unknown[];
    monthlyCounts: unknown[];
  };
  assert.equal(zeroBody.displayName, "からっぽ");
  assert.equal(zeroBody.publicRecordCount, 0);
  assert.deepEqual(zeroBody.publicRecords, []);
  assert.deepEqual(zeroBody.topPlaces, []);
  assert.deepEqual(zeroBody.monthlyCounts, []);
  assert.doesNotMatch(JSON.stringify(zeroBody), /秘密の種|他人の市|obs-u2/);

  const ghost = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?userId=ghost"), { userId: "ghost" }, db, coreDb);
  assert.equal(ghost.status, 200);
  const ghostBody = (await ghost.json()) as {
    displayName: string | null;
    publicRecordCount: number;
    publicRecords: unknown[];
    topPlaces: unknown[];
    monthlyCounts: unknown[];
  };
  assert.equal(ghostBody.displayName, null);
  assert.equal(ghostBody.publicRecordCount, 0);
  assert.deepEqual(ghostBody.publicRecords, []);
  assert.deepEqual(ghostBody.topPlaces, []);
  assert.deepEqual(ghostBody.monthlyCounts, []);

  const ghostName = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?name=ghost"), { name: "存在しない名前" }, db, coreDb);
  assert.equal(ghostName.status, 200);
  assert.equal(((await ghostName.json()) as { publicRecordCount: number }).publicRecordCount, 0);

  const privateProfile = await handlePublicProfileApi(new URL("https://zukan.earth/api/v1/public-profile?userId=user-3"), { userId: "user-3" }, db, coreDb);
  assert.equal(privateProfile.status, 200);
  const privateBody = (await privateProfile.json()) as {
    displayName: string | null;
    publicRecordCount: number;
    publicRecords: unknown[];
    topPlaces: unknown[];
    monthlyCounts: unknown[];
  };
  assert.equal(privateBody.displayName, null);
  assert.equal(privateBody.publicRecordCount, 0);
  assert.deepEqual(privateBody.publicRecords, []);
  assert.deepEqual(privateBody.topPlaces, []);
  assert.deepEqual(privateBody.monthlyCounts, []);
  assert.doesNotMatch(JSON.stringify(privateBody), /ひみつ|カモ|非公開市|obs-u3/);
});
