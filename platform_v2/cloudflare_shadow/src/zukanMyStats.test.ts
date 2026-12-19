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
  add("obs-u1-priv1", "user-1", "アオサギ", "2026-10-05T09:00:00Z", "private", "浜松市");
  add("obs-u1-priv2", "user-1", "unidentified", "2026-10-06T09:00:00Z", "private", "湖西市");
  add("obs-u1-priv3", "user-1", "同定待ち", "2026-09-01T09:00:00Z", "private", "湖西市");
  add("obs-u2-pub1", "user-2", "秘密の種", "2026-11-01T09:00:00Z", "public", "他人の市");
  add("obs-u2-priv1", "user-2", "秘密の種", "2026-10-01T09:00:00Z", "private", "他人の市");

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
