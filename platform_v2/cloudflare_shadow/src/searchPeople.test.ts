import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import type { Env } from "./core/env";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { listSearchPeople } from "./searchPeople";

type Db = Env["CORE_DB"];

const NOW = "2026-02-01T00:00:00.000Z";
const CORE_MIGRATIONS = [
  "../migrations/core/0001_core.sql",
  "../migrations/core/0003_auth_user_accounts.sql",
  "../migrations/core/0034_personal_pages.sql",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));

function wrapDb(sqlite: DatabaseSync): Db {
  return {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...bound: unknown[]) {
          values = bound;
          return statement;
        },
        async first<T = Record<string, unknown>>() {
          return (sqlite.prepare(sql).get(...(values as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: sqlite.prepare(sql).all(...(values as never[])) as T[] };
        },
        async run() {
          const result = sqlite.prepare(sql).run(...(values as never[]));
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      for (const statement of statements) await statement.run();
      return [];
    },
  } as unknown as Db;
}

function faultingDb(db: Db, shouldFail: (sql: string) => boolean): Db {
  return {
    prepare(sql: string) {
      if (!shouldFail(sql)) return db.prepare(sql);
      const failing = {
        bind() {
          return failing;
        },
        async first() {
          throw new Error("d1 read failed");
        },
        async all() {
          throw new Error("d1 read failed");
        },
        async run() {
          throw new Error("d1 read failed");
        },
      };
      return failing;
    },
  } as unknown as Db;
}

function countingDb(db: Db): { db: Db; prepares: () => number } {
  let prepares = 0;
  return {
    prepares: () => prepares,
    db: {
      prepare(sql: string) {
        prepares += 1;
        return db.prepare(sql);
      },
      batch(statements: Parameters<Db["batch"]>[0]) {
        return db.batch(statements);
      },
    } as Db,
  };
}

function fixture(t: TestContext) {
  const { sqlite: obsSqlite, db: obsExtDb } = migratedDb();
  t.after(() => obsSqlite.close());
  obsSqlite.exec(`
    CREATE TABLE IF NOT EXISTS zukan_profile_visibility (
      user_id TEXT PRIMARY KEY,
      is_public INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    )
  `);

  const coreSqlite = new DatabaseSync(":memory:");
  for (const migration of CORE_MIGRATIONS) coreSqlite.exec(migration);
  t.after(() => coreSqlite.close());

  const obsDb = obsExtDb as unknown as Db;
  const coreDb = wrapDb(coreSqlite);
  const env = { OBS_DB: obsDb, CORE_DB: coreDb } as unknown as Env;
  return { obsSqlite, coreSqlite, obsDb, coreDb, env };
}

type PersonSeed = {
  userId: string;
  displayName: string;
  auth?: boolean;
  pagePublished?: number | null;
  documentJson?: string;
  isPublic?: number | null;
};

function seedPerson(
  parts: { obsSqlite: DatabaseSync; coreSqlite: DatabaseSync },
  person: PersonSeed,
): void {
  if (person.auth !== false) {
    parts.coreSqlite
      .prepare("INSERT INTO auth_users (user_id, email, display_name) VALUES (?, ?, ?)")
      .run(person.userId, `${person.userId}@example.test`, person.displayName);
  }
  if (person.pagePublished !== null) {
    parts.coreSqlite
      .prepare(
        "INSERT INTO personal_pages (slug, owner_user_id, document_json, published, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
      )
      .run(
        `page-${person.userId}`,
        person.userId,
        person.documentJson ?? JSON.stringify({ name: person.displayName }),
        person.pagePublished ?? 1,
        NOW,
        NOW,
      );
  }
  if (person.isPublic !== null) {
    parts.obsSqlite
      .prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES (?, ?)")
      .run(person.userId, person.isPublic ?? 1);
  }
}

test("returns only people meeting all three conditions, including profile visibility", async (t) => {
  const parts = fixture(t);

  seedPerson(parts, { userId: "u-alice", displayName: "Alice" });
  seedPerson(parts, { userId: "u-hidden-visibility", displayName: "Bob", isPublic: 0 });
  seedPerson(parts, { userId: "u-no-visibility-row", displayName: "Carol", isPublic: null });
  seedPerson(parts, { userId: "u-draft-page", displayName: "Dave", pagePublished: 0 });
  seedPerson(parts, { userId: "u-no-page", displayName: "Eve", pagePublished: null });
  seedPerson(parts, { userId: "u-no-auth", displayName: "Frank", auth: false });
  seedPerson(parts, { userId: "u-broken-page", displayName: "Grace", documentJson: "{not-json" });
  seedPerson(parts, { userId: "u-null-document", displayName: "Heidi", documentJson: "null" });
  seedPerson(parts, { userId: "u-grace", displayName: "Grace" });

  // Duplicate published pages for the same owner must not duplicate the person.
  parts.coreSqlite
    .prepare(
      "INSERT INTO personal_pages (slug, owner_user_id, document_json, published, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
    )
    .run("page-u-grace-second", "u-grace", JSON.stringify({ name: "Grace" }), 1, NOW, NOW);

  assert.deepEqual(await listSearchPeople(parts.env), [
    { userId: "u-alice", displayName: "Alice" },
    { userId: "u-grace", displayName: "Grace" },
  ]);
});

test("nameFilter matches a case-insensitive substring", async (t) => {
  const parts = fixture(t);

  seedPerson(parts, { userId: "u-yamaki", displayName: "Yamaki Taro" });
  seedPerson(parts, { userId: "u-yamaki-lower", displayName: "yamaki hanako" });
  seedPerson(parts, { userId: "u-taro", displayName: "TARO" });
  seedPerson(parts, { userId: "u-alice", displayName: "アリス" });
  seedPerson(parts, { userId: "u-percent", displayName: "100% Pure" });

  assert.deepEqual(await listSearchPeople(parts.env, "YAMA"), [
    { userId: "u-yamaki", displayName: "Yamaki Taro" },
    { userId: "u-yamaki-lower", displayName: "yamaki hanako" },
  ]);
  assert.deepEqual(await listSearchPeople(parts.env, "tArO"), [
    { userId: "u-taro", displayName: "TARO" },
    { userId: "u-yamaki", displayName: "Yamaki Taro" },
  ]);
  assert.deepEqual(await listSearchPeople(parts.env, "リ"), [
    { userId: "u-alice", displayName: "アリス" },
  ]);
  assert.deepEqual(await listSearchPeople(parts.env, "%"), [
    { userId: "u-percent", displayName: "100% Pure" },
  ]);
  assert.deepEqual(await listSearchPeople(parts.env, "not-found"), []);
});

test("returns the first 50 people in display-name order and reads each DB once", async (t) => {
  const parts = fixture(t);
  for (let i = 55; i >= 1; i -= 1) {
    const padded = String(i).padStart(2, "0");
    seedPerson(parts, { userId: `u-${padded}`, displayName: `Member ${padded}` });
  }

  const obs = countingDb(parts.obsDb);
  const core = countingDb(parts.coreDb);
  const env = { OBS_DB: obs.db, CORE_DB: core.db } as unknown as Env;

  const results = await listSearchPeople(env);
  assert.equal(results.length, 50);
  assert.deepEqual(
    results.map((person) => person.displayName),
    Array.from({ length: 50 }, (_, index) => `Member ${String(index + 1).padStart(2, "0")}`),
  );
  assert.equal(results[0]?.userId, "u-01");
  assert.equal(results[49]?.userId, "u-50");
  assert.equal(obs.prepares(), 1);
  assert.equal(core.prepares(), 1);

  const filtered = await listSearchPeople(env, "Member 5");
  assert.deepEqual(
    filtered.map((person) => person.displayName),
    ["Member 50", "Member 51", "Member 52", "Member 53", "Member 54", "Member 55"],
  );
});

test("returns an empty array when either database read fails", async (t) => {
  const parts = fixture(t);
  seedPerson(parts, { userId: "u-alice", displayName: "Alice" });

  const obsFailure = { OBS_DB: faultingDb(parts.obsDb, () => true), CORE_DB: parts.coreDb } as unknown as Env;
  assert.deepEqual(await listSearchPeople(obsFailure), []);

  const coreFailure = {
    OBS_DB: parts.obsDb,
    CORE_DB: faultingDb(parts.coreDb, (sql) => sql.includes("auth_users") || sql.includes("personal_pages")),
  } as unknown as Env;
  assert.deepEqual(await listSearchPeople(coreFailure), []);

  const missingVisibilityTable = migratedDb();
  t.after(() => missingVisibilityTable.sqlite.close());
  const missingTableEnv = {
    OBS_DB: missingVisibilityTable.db,
    CORE_DB: parts.coreDb,
  } as unknown as Env;
  assert.deepEqual(await listSearchPeople(missingTableEnv), []);
});
