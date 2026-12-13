import assert from "node:assert/strict";
import test from "node:test";
import {
  backfillShouldRun,
  computeInputFingerprint,
  readBackfillFingerprint,
  writeBackfillFingerprint,
  type BackfillGuardDb,
  type BackfillGuardStatement,
} from "./backfillGuard";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";

function addObservation(sqlite: ReturnType<typeof migratedDb>["sqlite"], id: string): void {
  sqlite
    .prepare(
      `INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, `d-${id}`, "u1", "2026-01-01T00:00:00Z", "c1", "public");
}

function addReadmodel(
  sqlite: ReturnType<typeof migratedDb>["sqlite"],
  id: string,
  updatedAt: string,
): void {
  sqlite
    .prepare(
      "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, updated_at) VALUES (?, ?, ?, ?)",
    )
    .run(id, "c1", "2026-01-01T00:00:00Z", updatedAt);
}

const throwingDb = (queries: string[]): BackfillGuardDb => ({
  prepare(query: string) {
    queries.push(query);
    throw new Error("D1 is unreachable");
  },
});

test("fingerprint uses MAX(updated_at) where the column exists and MAX(rowid) where it does not", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  addObservation(sqlite, "o1");
  addReadmodel(sqlite, "o1", "2026-01-01T00:00:00Z");

  const queries: string[] = [];
  const recording = {
    prepare(query: string) {
      queries.push(query);
      return db.prepare(query);
    },
  };
  const tables = ["observations", "readmodel_public_observations"] as const;
  const first = await computeInputFingerprint(recording, tables);
  assert.match(first, /(^|\|)observations:rowid:1:\d+/u);
  assert.match(first, /\|readmodel_public_observations:updated_at:1:2026-01-01T00:00:00Z$/u);
  assert.ok(queries.includes("PRAGMA table_info(observations)"));
  assert.ok(
    queries.some((query) => /SELECT COUNT\(\*\) AS c, MAX\(rowid\) AS m FROM observations/u.test(query)),
  );
  assert.ok(
    queries.every((query) => !/MAX\(updated_at\) AS m FROM observations/u.test(query)),
    "observations has no updated_at column, so it must not be queried",
  );

  assert.equal(await computeInputFingerprint(db, tables), first);

  addObservation(sqlite, "o2");
  const countChanged = await computeInputFingerprint(db, tables);
  assert.notEqual(countChanged, first);

  sqlite
    .prepare("UPDATE readmodel_public_observations SET updated_at = ? WHERE observation_id = ?")
    .run("2026-02-02T03:04:05Z", "o1");
  const maxChanged = await computeInputFingerprint(db, tables);
  assert.notEqual(maxChanged, countChanged);
});

test("a table-level failure drops only that table's component and keeps the rest", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  addObservation(sqlite, "o1");
  const alone = await computeInputFingerprint(db, ["observations"]);
  const withMissing = await computeInputFingerprint(db, ["observations", "missing_input_table"]);
  assert.equal(withMissing, alone);
  assert.match(withMissing, /^observations:rowid:/u);
});

test("the fingerprint falls back to column probing when PRAGMA is unavailable", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  addObservation(sqlite, "o1");
  addReadmodel(sqlite, "o1", "2026-01-01T00:00:00Z");
  const tables = ["observations", "readmodel_public_observations"] as const;
  const expected = await computeInputFingerprint(db, tables);

  const noPragma = {
    prepare(query: string) {
      if (query.startsWith("PRAGMA")) throw new Error("PRAGMA is not supported");
      return db.prepare(query);
    },
  };
  assert.equal(await computeInputFingerprint(noPragma, tables), expected);
});

test("a table without rowid contributes COUNT only", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE settings_no_rowid (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID");
  sqlite.prepare("INSERT INTO settings_no_rowid (key, value) VALUES (?, ?)").run("a", "1");
  assert.equal(await computeInputFingerprint(db, ["settings_no_rowid"]), "settings_no_rowid:count:1");
  sqlite.prepare("INSERT INTO settings_no_rowid (key, value) VALUES (?, ?)").run("b", "2");
  assert.equal(await computeInputFingerprint(db, ["settings_no_rowid"]), "settings_no_rowid:count:2");
});

test("backfillShouldRun runs only when no stored fingerprint matches", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  addObservation(sqlite, "o1");
  const key = "example_backfill";
  const tables = ["observations"] as const;
  const fingerprint = await computeInputFingerprint(db, tables);
  const store = (value: string) =>
    sqlite
      .prepare("INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?)")
      .run(key, value, "2026-01-01T00:00:00Z");

  store(fingerprint);
  assert.deepEqual(await backfillShouldRun(db, key, tables), { run: false, fingerprint });

  sqlite.prepare("UPDATE backfill_state SET value = ? WHERE key = ?").run("stale-value", key);
  assert.deepEqual(await backfillShouldRun(db, key, tables), { run: true, fingerprint });

  sqlite.prepare("DELETE FROM backfill_state WHERE key = ?").run(key);
  assert.deepEqual(await backfillShouldRun(db, key, tables), { run: true, fingerprint });
});

test("backfillShouldRun fails open without touching state when the database is unreachable", async () => {
  const queries: string[] = [];
  assert.deepEqual(await backfillShouldRun(throwingDb(queries), "example_backfill", ["observations"]), {
    run: true,
    fingerprint: "",
  });
  assert.equal(queries.some((query) => query.includes("backfill_state")), false);
  await assert.rejects(() => computeInputFingerprint(throwingDb([]), ["observations"]));
});

test("fingerprint state reads and writes do not throw when backfill_state is absent", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  assert.equal(await readBackfillFingerprint(db, "missing"), null);

  const brokenRead: BackfillGuardDb = {
    prepare() {
      throw new Error("no such table: backfill_state");
    },
  };
  assert.equal(await readBackfillFingerprint(brokenRead, "example_backfill"), null);

  const statement: BackfillGuardStatement = {
    bind: () => statement,
    first: async () => null,
    all: async () => ({ results: [] }),
    run: async () => {
      throw new Error("no such table: backfill_state");
    },
  };
  const brokenWrite: BackfillGuardDb = { prepare: () => statement };
  await assert.doesNotReject(() =>
    writeBackfillFingerprint(brokenWrite, "example_backfill", "value", "2026-01-01T00:00:00Z"),
  );
});

test("fingerprint state writes round-trip through readBackfillFingerprint", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  await writeBackfillFingerprint(db, "example_backfill", "abc123", "2026-01-01T00:00:00Z");
  assert.equal(await readBackfillFingerprint(db, "example_backfill"), "abc123");
  await writeBackfillFingerprint(db, "example_backfill", "def456", "2026-01-02T00:00:00Z");
  assert.equal(await readBackfillFingerprint(db, "example_backfill"), "def456");
});
