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

type FingerprintInputs = Record<string, { c: number; m: string | null }>;

type FakeDbOptions = {
  rows?: FingerprintInputs;
  state?: Map<string, string>;
  missingTables?: readonly string[];
  prepareThrows?: boolean;
  readThrows?: boolean;
  writeThrows?: boolean;
};

function fakeDb(options: FakeDbOptions = {}) {
  const rows = options.rows ?? {};
  const state = options.state ?? new Map<string, string>();
  const queries: string[] = [];
  const db: BackfillGuardDb = {
    prepare(query: string) {
      if (options.prepareThrows) throw new Error("no such table: backfill_state");
      queries.push(query);
      let values: unknown[] = [];
      const statement: BackfillGuardStatement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async first<T = unknown>(): Promise<T | null> {
          if (query.includes("FROM backfill_state")) {
            if (options.readThrows) throw new Error("no such table: backfill_state");
            const key = String(values[0] ?? "");
            const value = state.get(key);
            return (value === undefined ? null : { value }) as unknown as T;
          }
          const table = /FROM ([A-Za-z0-9_]+)/.exec(query)?.[1] ?? "";
          if (options.missingTables?.includes(table)) throw new Error(`no such column: updated_at on ${table}`);
          const row = rows[table];
          if (!row) throw new Error(`no such table: ${table}`);
          return { c: row.c, m: row.m } as unknown as T;
        },
        async all<T = unknown>(): Promise<{ results?: T[] }> {
          return { results: [] };
        },
        async run(): Promise<unknown> {
          if (options.writeThrows) throw new Error("no such table: backfill_state");
          state.set(String(values[0] ?? ""), String(values[1] ?? ""));
          return {};
        },
      };
      return statement;
    },
  };
  return { db, state, queries };
}

const TABLES = ["alpha_observations", "beta_places"] as const;
const INPUT_ROWS: FingerprintInputs = {
  alpha_observations: { c: 3, m: "2026-01-02T03:04:05Z" },
  beta_places: { c: 0, m: null },
};

test("input fingerprint is stable for unchanged inputs and changes with COUNT or MAX(updated_at)", async () => {
  const first = await computeInputFingerprint(fakeDb({ rows: INPUT_ROWS }).db, TABLES);
  const second = await computeInputFingerprint(fakeDb({ rows: INPUT_ROWS }).db, TABLES);
  assert.equal(first, second);
  assert.equal(first, "alpha_observations:3:2026-01-02T03:04:05Z|beta_places:0:");

  const countChanged = await computeInputFingerprint(
    fakeDb({ rows: { ...INPUT_ROWS, alpha_observations: { c: 4, m: "2026-01-02T03:04:05Z" } } }).db,
    TABLES,
  );
  assert.notEqual(countChanged, first);

  const maxChanged = await computeInputFingerprint(
    fakeDb({ rows: { ...INPUT_ROWS, alpha_observations: { c: 3, m: "2026-02-02T03:04:05Z" } } }).db,
    TABLES,
  );
  assert.notEqual(maxChanged, first);
});

test("backfillShouldRun runs only when no stored fingerprint matches", async () => {
  const key = "example_backfill";
  const fingerprint = await computeInputFingerprint(fakeDb({ rows: INPUT_ROWS }).db, TABLES);

  const matching = fakeDb({ rows: INPUT_ROWS, state: new Map([[key, fingerprint]]) });
  assert.deepEqual(await backfillShouldRun(matching.db, key, TABLES), { run: false, fingerprint });

  const different = fakeDb({ rows: INPUT_ROWS, state: new Map([[key, "stale-value"]]) });
  assert.deepEqual(await backfillShouldRun(different.db, key, TABLES), { run: true, fingerprint });

  const unset = fakeDb({ rows: INPUT_ROWS });
  assert.deepEqual(await backfillShouldRun(unset.db, key, TABLES), { run: true, fingerprint });
});

test("backfillShouldRun falls back to running when the fingerprint cannot be computed", async () => {
  const key = "example_backfill";
  const failing = fakeDb({ rows: INPUT_ROWS, missingTables: ["alpha_observations"] });
  assert.deepEqual(await backfillShouldRun(failing.db, key, TABLES), { run: true, fingerprint: "" });
  assert.equal(failing.queries.some((query) => query.includes("backfill_state")), false);
});

test("fingerprint state reads and writes do not throw when backfill_state is absent", async () => {
  const absentPrepare = fakeDb({ prepareThrows: true }).db;
  assert.equal(await readBackfillFingerprint(absentPrepare, "example_backfill"), null);
  await assert.doesNotReject(() =>
    writeBackfillFingerprint(absentPrepare, "example_backfill", "value", "2026-01-01T00:00:00Z"),
  );

  const brokenRead = fakeDb({ rows: INPUT_ROWS, readThrows: true }).db;
  assert.equal(await readBackfillFingerprint(brokenRead, "example_backfill"), null);

  const brokenWrite = fakeDb({ writeThrows: true });
  await assert.doesNotReject(() =>
    writeBackfillFingerprint(brokenWrite.db, "example_backfill", "value", "2026-01-01T00:00:00Z"),
  );
  assert.equal(brokenWrite.state.size, 0);
});

test("fingerprint state writes round-trip through readBackfillFingerprint", async () => {
  const { db, state } = fakeDb();
  await writeBackfillFingerprint(db, "example_backfill", "abc123", "2026-01-01T00:00:00Z");
  assert.equal(state.get("example_backfill"), "abc123");
  assert.equal(await readBackfillFingerprint(db, "example_backfill"), "abc123");
  assert.equal(await readBackfillFingerprint(db, "missing"), null);
});
