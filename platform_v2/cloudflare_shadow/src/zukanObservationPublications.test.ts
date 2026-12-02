import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import {
  backfillObservationPublicationPlaceIds,
  buildObservationPublicationPlaceBackfillSql,
} from "./zukanObservationPublicationPlaceBackfill";

const MIGRATION_0027 = readFileSync(
  new URL("../migrations/core/0027_zukan_observation_place_publications.sql", import.meta.url),
  "utf8",
);

test("0027 applies cleanly on empty DB (0 rows) and backfills existing zukan_book_publications rows", (t) => {
  // 1. Empty DB (0 rows)
  const emptyDb = new DatabaseSync(":memory:");
  t.after(() => emptyDb.close());
  emptyDb.exec(MIGRATION_0027);
  emptyDb.exec(MIGRATION_0027);
  const emptyCount = emptyDb.prepare("SELECT COUNT(*) AS n FROM zukan_observation_publications").get() as { n: number };
  assert.equal(emptyCount.n, 0);

  // 2. Existing DB with legacy zukan_book_publications rows
  const existingDb = new DatabaseSync(":memory:");
  t.after(() => existingDb.close());
  existingDb.exec(`
    CREATE TABLE zukan_book_publications (
      group_key TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      place_name TEXT NOT NULL,
      observation_ids_json TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO zukan_book_publications (group_key, user_id, place_name, observation_ids_json, published, updated_at)
    VALUES ('2026-11-24__常磐公園', 'user-a', '常磐公園', '["obs-1","obs-2"]', 1, 1795400000000);
  `);
  existingDb.exec(MIGRATION_0027);
  existingDb.exec(MIGRATION_0027);

  const rows = existingDb.prepare(
    "SELECT user_id, observation_id, place_id, legacy_group_key, published FROM zukan_observation_publications ORDER BY observation_id",
  ).all() as Array<Record<string, unknown>>;
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { user_id: "user-a", observation_id: "obs-1", place_id: null, legacy_group_key: "2026-11-24__常磐公園", published: 1 },
    { user_id: "user-a", observation_id: "obs-2", place_id: null, legacy_group_key: "2026-11-24__常磐公園", published: 1 },
  ]);
});

function d1Wrap(sqlite: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          const info = sqlite.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        },
      };
      return stmt;
    },
  };
}

test("publish and unpublish with identical groupKey across two users never 403 and never write legacy zukan_book_publications", async (t) => {
  const core = new DatabaseSync(":memory:");
  const obs = new DatabaseSync(":memory:");
  t.after(() => {
    core.close();
    obs.close();
  });
  core.exec(`
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE zukan_book_publications (group_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, place_name TEXT NOT NULL, observation_ids_json TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
  `);
  core.exec(MIGRATION_0027);
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, valid_to TEXT, superseded_by_place_id TEXT);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
  `);
  const tokenA = "pub-user-a-token";
  const tokenB = "pub-user-b-token";
  core.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,?)").run(
    createHash("sha256").update(tokenA).digest("hex"), "user-a", "A", "Observer", null, 0, "2099-01-01T00:00:00.000Z", null,
  );
  core.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,?)").run(
    createHash("sha256").update(tokenB).digest("hex"), "user-b", "B", "Observer", null, 0, "2099-01-01T00:00:00.000Z", null,
  );
  obs.prepare("INSERT INTO observations VALUES (?,?,?)").run("obs-a1", "user-a", "2026-11-24T09:00:00.000Z");
  obs.prepare("INSERT INTO observations VALUES (?,?,?)").run("obs-b1", "user-b", "2026-11-24T09:30:00.000Z");
  obs.prepare("INSERT INTO places VALUES (?,?,?,?)").run("plc_shared", "常磐公園", null, null);
  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("obs-a1", "plc_shared");

  const env = {
    CORE_DB: d1Wrap(core),
    OBS_DB: d1Wrap(obs),
  } as unknown as Env;

  const sharedGroupKey = "2026-11-24__身近な場所";
  const req = (path: string, token: string, body: unknown) =>
    new Request(`https://zukan.earth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://zukan.earth",
        cookie: `ikimon_v2_session=${token}`,
      },
      body: JSON.stringify(body),
    });

  const pubA = await worker.fetch(req("/api/v1/zukan-top/publish", tokenA, {
    groupKey: sharedGroupKey,
    placeName: "身近な場所",
    observationIds: ["obs-a1"],
  }), env);
  assert.equal(pubA.status, 200);

  const pubB = await worker.fetch(req("/api/v1/zukan-top/publish", tokenB, {
    groupKey: sharedGroupKey,
    placeName: "身近な場所",
    observationIds: ["obs-b1"],
  }), env);
  assert.equal(pubB.status, 200);

  assert.equal((core.prepare("SELECT COUNT(*) AS n FROM zukan_book_publications").get() as { n: number }).n, 0);
  const pubRows = core.prepare(
    "SELECT user_id, observation_id, place_id, published FROM zukan_observation_publications ORDER BY user_id",
  ).all() as Array<Record<string, unknown>>;
  assert.deepEqual(pubRows.map((r) => ({ ...r })), [
    { user_id: "user-a", observation_id: "obs-a1", place_id: "plc_shared", published: 1 },
    { user_id: "user-b", observation_id: "obs-b1", place_id: null, published: 1 },
  ]);

  const forbiddenCrossObs = await worker.fetch(req("/api/v1/zukan-top/publish", tokenB, {
    groupKey: sharedGroupKey,
    observationIds: ["obs-a1"],
  }), env);
  assert.equal(forbiddenCrossObs.status, 403);

  const unpubB = await worker.fetch(req("/api/v1/zukan-top/unpublish", tokenB, {
    groupKey: sharedGroupKey,
    observationIds: ["obs-b1"],
  }), env);
  assert.equal(unpubB.status, 200);

  const afterUnpubB = core.prepare(
    "SELECT user_id, observation_id, published FROM zukan_observation_publications ORDER BY user_id",
  ).all() as Array<Record<string, unknown>>;
  assert.deepEqual(afterUnpubB.map((r) => ({ ...r })), [
    { user_id: "user-a", observation_id: "obs-a1", published: 1 },
    { user_id: "user-b", observation_id: "obs-b1", published: 0 },
  ]);
  assert.equal((core.prepare("SELECT COUNT(*) AS n FROM zukan_book_publications").get() as { n: number }).n, 0);
});

test("backfillObservationPublicationPlaceIds fills only deterministic place links, skips ambiguous/unresolved, and is idempotent", async (t) => {
  const core = new DatabaseSync(":memory:");
  const obs = new DatabaseSync(":memory:");
  t.after(() => {
    core.close();
    obs.close();
  });
  core.exec(MIGRATION_0027);
  obs.exec(`
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, valid_to TEXT, superseded_by_place_id TEXT);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
    CREATE TABLE record_place_memberships (
      membership_id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      membership_state TEXT NOT NULL,
      is_primary INTEGER NOT NULL,
      removed_at TEXT
    );
  `);

  const env = {
    CORE_DB: d1Wrap(core),
    OBS_DB: d1Wrap(obs),
  } as unknown as Pick<Env, "CORE_DB" | "OBS_DB">;

  const emptyRun = await backfillObservationPublicationPlaceIds(env, { nowMs: 1_795_500_000_000 });
  assert.deepEqual(emptyRun.summary, { scanned: 0, filled: 0, skippedAmbiguous: 0, skippedUnresolved: 0 });
  assert.equal(emptyRun.updated, 0);
  assert.equal(emptyRun.sql, "");

  obs.prepare("INSERT INTO places VALUES (?,?,?,?)").run("plc_civic", "常磐公園", null, null);
  obs.prepare("INSERT INTO places VALUES (?,?,?,?)").run("plc_mem", "佐鳴湖", null, null);
  obs.prepare("INSERT INTO places VALUES (?,?,?,?)").run("plc_old", "旧公園", null, "plc_civic");

  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("obs-civic", "plc_civic");
  obs.prepare("INSERT INTO record_place_memberships VALUES (?,?,?,?,?,?)").run("m1", "obs-mem", "plc_mem", "confirmed", 1, null);
  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("obs-both-agree", "plc_civic");
  obs.prepare("INSERT INTO record_place_memberships VALUES (?,?,?,?,?,?)").run("m2", "obs-both-agree", "plc_civic", "confirmed", 1, null);
  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("obs-conflict", "plc_civic");
  obs.prepare("INSERT INTO record_place_memberships VALUES (?,?,?,?,?,?)").run("m3", "obs-conflict", "plc_mem", "confirmed", 1, null);
  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("obs-superseded", "plc_old");
  obs.prepare("INSERT INTO record_place_memberships VALUES (?,?,?,?,?,?)").run("m4", "obs-candidate-only", "plc_mem", "candidate", 1, null);

  const insPub = core.prepare(
    "INSERT INTO zukan_observation_publications (user_id, observation_id, place_id, legacy_group_key, published, updated_at) VALUES (?,?,?,?,?,?)",
  );
  insPub.run("u1", "obs-civic", null, "2026-11-24__常磐公園", 1, 100);
  insPub.run("u1", "obs-mem", null, "2026-11-24__佐鳴湖", 1, 101);
  insPub.run("u1", "obs-both-agree", null, "2026-11-24__常磐公園", 1, 102);
  insPub.run("u1", "obs-conflict", null, "2026-11-24__常磐公園", 1, 103);
  insPub.run("u1", "obs-superseded", null, "2026-11-24__旧公園", 1, 104);
  insPub.run("u1", "obs-candidate-only", null, "2026-11-24__佐鳴湖", 1, 105);
  insPub.run("u1", "obs-name-only", null, "2026-11-24__常磐公園", 1, 106);
  insPub.run("u1", "obs-existing", "plc_keep", "2026-11-24__常磐公園", 1, 107);

  const dryRun = await backfillObservationPublicationPlaceIds(env, { dryRun: true, nowMs: 1_795_500_000_000 });
  assert.deepEqual(dryRun.summary, { scanned: 7, filled: 3, skippedAmbiguous: 1, skippedUnresolved: 3 });
  assert.equal(dryRun.updated, 0);
  assert.match(dryRun.sql, /AND place_id IS NULL;/);
  assert.equal(
    (core.prepare("SELECT place_id FROM zukan_observation_publications WHERE observation_id = 'obs-civic'").get() as { place_id: string | null }).place_id,
    null,
  );

  const applied = await backfillObservationPublicationPlaceIds(env, { nowMs: 1_795_500_000_000 });
  assert.deepEqual(applied.summary, { scanned: 7, filled: 3, skippedAmbiguous: 1, skippedUnresolved: 3 });
  assert.equal(applied.updated, 3);
  assert.equal(buildObservationPublicationPlaceBackfillSql(applied.decisions, 1_795_500_000_000), applied.sql);

  const rows = core.prepare(
    "SELECT observation_id, place_id FROM zukan_observation_publications ORDER BY observation_id",
  ).all() as Array<{ observation_id: string; place_id: string | null }>;
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { observation_id: "obs-both-agree", place_id: "plc_civic" },
    { observation_id: "obs-candidate-only", place_id: null },
    { observation_id: "obs-civic", place_id: "plc_civic" },
    { observation_id: "obs-conflict", place_id: null },
    { observation_id: "obs-existing", place_id: "plc_keep" },
    { observation_id: "obs-mem", place_id: "plc_mem" },
    { observation_id: "obs-name-only", place_id: null },
    { observation_id: "obs-superseded", place_id: null },
  ]);

  const second = await backfillObservationPublicationPlaceIds(env, { nowMs: 1_795_600_000_000 });
  assert.deepEqual(second.summary, { scanned: 4, filled: 0, skippedAmbiguous: 1, skippedUnresolved: 3 });
  assert.equal(second.updated, 0);
});
