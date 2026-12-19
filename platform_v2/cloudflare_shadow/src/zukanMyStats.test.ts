import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleMyStatsApi } from "./zukanMyStats";

function sqliteDb(sqlite: DatabaseSync, observedQueries?: string[]): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      observedQueries?.push(query);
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

function setupDb(t: test.TestContext, observedQueries?: string[]) {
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
    CREATE TABLE record_observations (
      observation_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      assertion_status TEXT NOT NULL DEFAULT 'provisional',
      verification_status TEXT NOT NULL DEFAULT 'unreviewed',
      lifecycle_status TEXT NOT NULL DEFAULT 'active',
      accepted_identification_id TEXT
    );
    CREATE TABLE observation_identification_claims (
      identification_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      proposed_name TEXT NOT NULL,
      accepted_name TEXT,
      claim_status TEXT NOT NULL DEFAULT 'candidate',
      decided_by_actor_kind TEXT,
      decided_by_actor_id TEXT,
      decided_at TEXT
    );
    CREATE TABLE owner_area_label_cache (
      observation_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const insert = sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const add = (id: string, owner: string, label: string | null, at: string, visibility: string, area: string | null) =>
    insert.run(id, owner, label, at, visibility, 0, area, "cell-a");

  add("obs-u1-pub1", "user-1", "カワセミ", "2026-11-10T09:00:00Z", "public", "浜松市");
  add("obs-u1-pub2", "user-1", "カワセミ", "2026-11-15T09:00:00Z", "public", "浜松市");
  add("obs-u1-priv1", "user-1", "アオサギ", "2026-10-05T09:00:00Z", "private", null);
  add("obs-u1-priv2", "user-1", "候補カモ", "2026-10-06T09:00:00Z", "private", null);
  add("obs-u1-priv3", "user-1", "同定待ち", "2026-09-01T09:00:00Z", "private", null);
  add("obs-u2-pub1", "user-2", "秘密の種", "2026-11-01T09:00:00Z", "public", "他人の市");
  add("obs-u2-priv1", "user-2", "秘密の種", "2026-10-01T09:00:00Z", "private", "他人の市");
  const addOwnerArea = sqlite.prepare(
    "INSERT INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)"
  );
  addOwnerArea.run("obs-u1-priv1", "浜松市");
  addOwnerArea.run("obs-u1-priv2", "湖西市");
  addOwnerArea.run("obs-u1-priv3", "湖西市");

  const addRecord = sqlite.prepare(
    `INSERT INTO record_observations
      (observation_id, record_id, owner_user_id, assertion_status, verification_status, lifecycle_status, accepted_identification_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const addClaim = sqlite.prepare(
    `INSERT INTO observation_identification_claims
      (identification_id, observation_id, proposed_name, accepted_name, claim_status, decided_by_actor_kind, decided_by_actor_id, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  addRecord.run("ro-u1-pub1", "obs-u1-pub1", "user-1", "human_asserted", "owner_confirmed", "active", "claim-u1-pub1");
  addClaim.run("claim-u1-pub1", "ro-u1-pub1", "カワセミ", "カワセミ", "accepted", "owner", "user-1", "2026-11-10T09:05:00Z");
  addRecord.run("ro-u1-pub2", "obs-u1-pub2", "user-1", "human_asserted", "owner_confirmed", "active", "claim-u1-pub2");
  addClaim.run("claim-u1-pub2", "ro-u1-pub2", "カワセミ", "カワセミ", "accepted", "owner", "user-1", "2026-11-15T09:05:00Z");
  addRecord.run("ro-u1-priv1", "obs-u1-priv1", "user-1", "human_asserted", "owner_confirmed", "active", "claim-u1-priv1");
  addClaim.run("claim-u1-priv1", "ro-u1-priv1", "アオサギ", "アオサギ", "accepted", "owner", "user-1", "2026-10-05T09:05:00Z");
  addRecord.run("ro-u1-priv2", "obs-u1-priv2", "user-1", "provisional", "unreviewed", "active", null);
  addClaim.run("claim-u1-priv2", "ro-u1-priv2", "候補カモ", null, "candidate", null, null, null);
  addRecord.run("ro-u1-priv3", "obs-u1-priv3", "user-1", "provisional", "unreviewed", "active", null);
  addClaim.run("claim-u1-priv3", "ro-u1-priv3", "同定待ち", null, "candidate", null, null, null);
  addRecord.run("ro-u2-pub1", "obs-u2-pub1", "user-2", "human_asserted", "owner_confirmed", "active", "claim-u2-pub1");
  addClaim.run("claim-u2-pub1", "ro-u2-pub1", "秘密の種", "秘密の種", "accepted", "owner", "user-2", "2026-11-01T09:05:00Z");

  return { sqlite, db: sqliteDb(sqlite, observedQueries) };
}

test("GET /api/v1/profile/my-stats requires own session and counts private records, confirmed species only, places and months", async (t) => {
  const { db } = setupDb(t);
  const url = new URL("https://zukan.earth/api/v1/profile/my-stats?userId=user-2");

  const unauthorized = await handleMyStatsApi(url, null, db);
  assert.equal(unauthorized.status, 401);

  const res = await handleMyStatsApi(url, { userId: "user-1", displayName: "ユイ" }, db, {
    now: new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    totalRecords: number;
    speciesCount: number;
    placesCount: number;
    monthlyLast12: Array<{ month: string; count: number }>;
    monthlyAll: Array<{ month: string; count: number }>;
    topPlaces: Array<{ place: string; count: number }>;
  };

  assert.equal(body.ok, true);
  assert.equal(body.totalRecords, 5);
  assert.equal(body.speciesCount, 2);
  assert.equal(body.placesCount, 2);
  assert.deepEqual(body.topPlaces, [
    { place: "浜松市", count: 3 },
    { place: "湖西市", count: 2 },
  ]);
  assert.deepEqual(body.monthlyAll, [
    { month: "2026-09", count: 1 },
    { month: "2026-10", count: 2 },
    { month: "2026-11", count: 2 },
  ]);
  assert.equal(body.monthlyLast12.length, 12);
  assert.deepEqual(body.monthlyLast12[0], { month: "2025-12", count: 0 });
  assert.deepEqual(body.monthlyLast12.at(-1), { month: "2026-11", count: 2 });
  assert.ok(!JSON.stringify(body).includes("秘密の種"));
  assert.ok(!JSON.stringify(body).includes("他人の市"));
});

test("my-stats counts human-accepted identification claims including AI provisional records and ignores candidate labels", async (t) => {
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
    CREATE TABLE record_observations (
      observation_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      assertion_status TEXT NOT NULL DEFAULT 'provisional',
      verification_status TEXT NOT NULL DEFAULT 'unreviewed',
      lifecycle_status TEXT NOT NULL DEFAULT 'active',
      accepted_identification_id TEXT
    );
    CREATE TABLE observation_identification_claims (
      identification_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      proposed_name TEXT NOT NULL,
      accepted_name TEXT,
      claim_status TEXT NOT NULL DEFAULT 'candidate',
      decided_by_actor_kind TEXT,
      decided_by_actor_id TEXT,
      decided_at TEXT
    );
    CREATE TABLE owner_area_label_cache (
      observation_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("obs-1", "user-9", "仮入力ラベル", "2026-11-01T09:00:00Z", "private", 0, null, "cell-a");
  sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("obs-2", "user-9", "候補カモ", "2026-11-02T09:00:00Z", "private", 0, null, "cell-a");
  sqlite.prepare(
    `INSERT INTO record_observations
      (observation_id, record_id, owner_user_id, assertion_status, verification_status, lifecycle_status, accepted_identification_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run("ro-confirmed", "obs-1", "user-9", "human_asserted", "owner_confirmed", "active", "claim-accepted");
  sqlite.prepare(
    `INSERT INTO observation_identification_claims
      (identification_id, observation_id, proposed_name, accepted_name, claim_status, decided_by_actor_kind, decided_by_actor_id, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("claim-accepted", "ro-confirmed", "アオサギ", null, "accepted", "owner", "user-9", "2026-11-01T09:05:00Z");
  sqlite.prepare(
    `INSERT INTO record_observations
      (observation_id, record_id, owner_user_id, assertion_status, verification_status, lifecycle_status, accepted_identification_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run("ro-candidate", "obs-2", "user-9", "provisional", "unreviewed", "active", null);
  sqlite.prepare(
    `INSERT INTO observation_identification_claims
      (identification_id, observation_id, proposed_name, accepted_name, claim_status, decided_by_actor_kind, decided_by_actor_id, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("claim-candidate", "ro-candidate", "候補カモ", null, "candidate", null, null, null);
  sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("obs-ai", "user-10", "AI候補", "2026-11-03T09:00:00Z", "private", 0, null, "cell-a");
  sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("obs-ai-cand", "user-10", "候補カモ", "2026-11-04T09:00:00Z", "private", 0, null, "cell-a");
  sqlite.prepare(
    `INSERT INTO record_observations
      (observation_id, record_id, owner_user_id, assertion_status, verification_status, lifecycle_status, accepted_identification_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run("ro-ai", "obs-ai", "user-10", "provisional", "owner_confirmed", "active", "claim-ai");
  sqlite.prepare(
    `INSERT INTO observation_identification_claims
      (identification_id, observation_id, proposed_name, accepted_name, claim_status, decided_by_actor_kind, decided_by_actor_id, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("claim-ai", "ro-ai", "カルガモ", "カルガモ", "accepted", "owner", "user-10", "2026-11-03T09:05:00Z");
  sqlite.prepare(
    `INSERT INTO record_observations
      (observation_id, record_id, owner_user_id, assertion_status, verification_status, lifecycle_status, accepted_identification_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run("ro-ai-cand", "obs-ai-cand", "user-10", "provisional", "unreviewed", "active", null);
  sqlite.prepare(
    `INSERT INTO observation_identification_claims
      (identification_id, observation_id, proposed_name, accepted_name, claim_status, decided_by_actor_kind, decided_by_actor_id, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("claim-ai-cand", "ro-ai-cand", "候補カモ", null, "candidate", null, null, null);

  const res = await handleMyStatsApi(new URL("https://zukan.earth/api/v1/profile/my-stats"), { userId: "user-9" }, sqliteDb(sqlite), {
    now: new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { totalRecords: number; speciesCount: number };
  assert.equal(body.totalRecords, 2);
  assert.equal(body.speciesCount, 1);

  const aiRes = await handleMyStatsApi(new URL("https://zukan.earth/api/v1/profile/my-stats"), { userId: "user-10" }, sqliteDb(sqlite), {
    now: new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(aiRes.status, 200);
  const aiBody = (await aiRes.json()) as { totalRecords: number; speciesCount: number };
  assert.equal(aiBody.totalRecords, 2);
  assert.equal(aiBody.speciesCount, 1);
});

test("my-stats keeps private-only record places from the owner area label cache", async (t) => {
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
    CREATE TABLE record_observations (
      observation_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      assertion_status TEXT NOT NULL DEFAULT 'provisional',
      verification_status TEXT NOT NULL DEFAULT 'unreviewed',
      lifecycle_status TEXT NOT NULL DEFAULT 'active',
      accepted_identification_id TEXT
    );
    CREATE TABLE observation_identification_claims (
      identification_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      proposed_name TEXT NOT NULL,
      accepted_name TEXT,
      claim_status TEXT NOT NULL DEFAULT 'candidate',
      decided_by_actor_kind TEXT,
      decided_by_actor_id TEXT,
      decided_at TEXT
    );
    CREATE TABLE owner_area_label_cache (
      observation_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  sqlite.prepare(
    `INSERT INTO observations
      (observation_id, owner_user_id, taxon_label, observed_at, visibility, emergency_hidden, public_area_label, public_cell)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run("obs-private", "user-8", "アオサギ", "2026-11-01T09:00:00Z", "private", 0, null, "cell-a");
  sqlite.prepare(
    "INSERT INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)"
  ).run("obs-private", "秘境市");

  const res = await handleMyStatsApi(new URL("https://zukan.earth/api/v1/profile/my-stats"), { userId: "user-8" }, sqliteDb(sqlite), {
    now: new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    totalRecords: number;
    placesCount: number;
    topPlaces: Array<{ place: string; count: number }>;
  };
  assert.equal(body.totalRecords, 1);
  assert.equal(body.placesCount, 1);
  assert.deepEqual(body.topPlaces, [{ place: "秘境市", count: 1 }]);
});

test("my-stats aggregation uses grouped SQL bounded to the owner index instead of loading all records", async (t) => {
  const queries: string[] = [];
  const { db } = setupDb(t, queries);
  const res = await handleMyStatsApi(new URL("https://zukan.earth/api/v1/profile/my-stats"), { userId: "user-1" }, db, {
    now: new Date("2026-11-20T00:00:00Z"),
  });
  assert.equal(res.status, 200);
  assert.ok(queries.length > 0);
  for (const query of queries) {
    assert.match(query, /owner_user_id = \?/);
    assert.doesNotMatch(query, /SELECT \*\s+FROM observations/i);
  }
  assert.ok(queries.some((query) => /GROUP BY month/.test(query)));
  assert.ok(queries.some((query) => /GROUP BY place/.test(query)));
  assert.ok(queries.some((query) => /LIMIT \?/.test(query)));
});
