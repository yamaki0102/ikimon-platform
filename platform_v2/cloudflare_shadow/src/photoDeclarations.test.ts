import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { worker } from "./index";
import { loadPhotoArrival } from "./photoDeclarations";

const OWNER_ID = "user-photo-owner";
const OTHER_ID = "user-photo-other";
const OWNER_TOKEN = "photo-owner-token";
const OTHER_TOKEN = "photo-other-token";
const OBSERVATION_ID = "record-photo-declaration-1";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function photoHash(label: string): string {
  return sha256(`photo-${label}`);
}

function wrapD1(sqlite: DatabaseSync) {
  const statement = (query: string, values: unknown[] = []) => ({
    bind(...bound: unknown[]) {
      return statement(query, bound);
    },
    async first<T>() {
      return (sqlite.prepare(query).get(...(values as SQLInputValue[])) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: sqlite.prepare(query).all(...(values as SQLInputValue[])) as T[] };
    },
    async run() {
      return { meta: { changes: Number(sqlite.prepare(query).run(...(values as SQLInputValue[])).changes) } };
    },
  });
  return {
    prepare: (query: string) => statement(query),
    batch: async (statements: Array<{ run(): Promise<unknown> }>) => Promise.all(statements.map((entry) => entry.run())),
  };
}

function createPhotoDeclarationEnv() {
  const { sqlite: obsSqlite, db: obsDb } = migratedDb();
  const coreSqlite = new DatabaseSync(":memory:");
  coreSqlite.exec(`
    CREATE TABLE auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      display_name TEXT,
      role_name TEXT,
      rank_label TEXT,
      banned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      last_used_at TEXT
    );
  `);
  const insertSession = (token: string, userId: string) => {
    coreSqlite.prepare(
      "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, 'Observer', 0, '2099-01-01T00:00:00.000Z')"
    ).run(sha256(token), userId, userId);
  };
  insertSession(OWNER_TOKEN, OWNER_ID);
  insertSession(OTHER_TOKEN, OTHER_ID);
  const env = {
    ENVIRONMENT: "staging",
    CORE_DB: wrapD1(coreSqlite),
    OBS_DB: obsDb,
    ASSET_BUCKET: {
      async get() { return null; },
      async head() { return null; },
      async put() {},
      async delete() {},
      async list() { return { objects: [], truncated: false }; },
    },
    MEDIA_QUEUE: { async send() {} },
  } as unknown as Env;
  obsSqlite.prepare(
    "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(OBSERVATION_ID, "draft-photo-declaration", OWNER_ID, "2026-12-16T00:00:00.000Z", "35.00,138.00", "private");
  return { env, obsSqlite, coreSqlite };
}

function postDeclaration(
  env: Env,
  observationId: string,
  body: unknown,
  options: { token?: string | null; origin?: string; rawBody?: string } = {}
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.token !== null) headers.cookie = `ikimon_v2_session=${options.token ?? OWNER_TOKEN}`;
  if (options.origin) headers.origin = options.origin;
  return worker.fetch(new Request(
    `https://zukan.earth/api/v1/observations/${encodeURIComponent(observationId)}/photo-declarations`,
    { method: "POST", headers, body: options.rawBody ?? JSON.stringify(body) }
  ), env);
}

function storedDeclarations(obsSqlite: DatabaseSync, observationId = OBSERVATION_ID) {
  return obsSqlite.prepare(
    "SELECT observation_id, owner_user_id, sha256s_json, updated_at FROM observation_photo_declarations WHERE observation_id = ?"
  ).get(observationId) as Record<string, unknown> | undefined;
}

function seedIdempotency(obsSqlite: DatabaseSync, observationId: string, photoHashes: string[]) {
  obsSqlite.prepare(
    `INSERT INTO observation_write_idempotency
       (client_submission_id, user_id, visit_id, request_fingerprint, write_status, source_payload)
     VALUES (?, ?, ?, ?, 'succeeded', ?)`
  ).run(`submission-${observationId}`, OWNER_ID, observationId, "fingerprint", JSON.stringify({ client_photo_sha256s: photoHashes }));
}

function seedIdempotencyRow(
  obsSqlite: DatabaseSync,
  row: {
    submissionId: string;
    observationId: string;
    userId: string;
    writeStatus: string;
    photoHashes: string[];
    createdAt: string;
  }
) {
  obsSqlite.prepare(
    `INSERT INTO observation_write_idempotency
       (client_submission_id, user_id, visit_id, request_fingerprint, write_status, source_payload, created_at)
     VALUES (?, ?, ?, 'fingerprint', ?, ?, ?)`
  ).run(
    row.submissionId,
    row.userId,
    row.observationId,
    row.writeStatus,
    JSON.stringify({ client_photo_sha256s: row.photoHashes }),
    row.createdAt
  );
}

function seedAsset(obsSqlite: DatabaseSync, observationId: string, hash: string) {
  obsSqlite.prepare(
    `INSERT INTO asset_ledger
       (asset_id, draft_id, observation_id, owner_user_id, object_key, sha256, mime, bytes)
     VALUES (?, ?, ?, ?, ?, ?, 'image/jpeg', 1024)`
  ).run(`asset-${observationId}-${hash}`, `draft-${observationId}`, observationId, OWNER_ID, `original/${observationId}/${hash}`, hash);
}

test("owner declaration is saved deduplicated and a resubmission replaces it", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const a = photoHash("a");
  const b = photoHash("b");
  const c = photoHash("c");

  const first = await postDeclaration(env, OBSERVATION_ID, { client_photo_sha256s: [a, b, a] });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true, observationId: OBSERVATION_ID, declared: 2 });
  const firstRow = storedDeclarations(obsSqlite);
  assert.equal(firstRow?.owner_user_id, OWNER_ID);
  assert.deepEqual(JSON.parse(String(firstRow?.sha256s_json)), [a, b]);
  assert.equal(typeof firstRow?.updated_at, "string");
  assert.notEqual(String(firstRow?.updated_at), "");

  const second = await postDeclaration(env, OBSERVATION_ID, { client_photo_sha256s: [c] });
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, observationId: OBSERVATION_ID, declared: 1 });
  assert.deepEqual(JSON.parse(String(storedDeclarations(obsSqlite)?.sha256s_json)), [c]);

  const empty = await postDeclaration(env, OBSERVATION_ID, { client_photo_sha256s: [] });
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { ok: true, observationId: OBSERVATION_ID, declared: 0 });
  assert.deepEqual(JSON.parse(String(storedDeclarations(obsSqlite)?.sha256s_json)), []);

  const hundred = Array.from({ length: 100 }, (_, index) => photoHash(`bulk-${index}`));
  const boundary = await postDeclaration(env, OBSERVATION_ID, { client_photo_sha256s: hundred });
  assert.equal(boundary.status, 200);
  assert.equal((await boundary.json() as { declared: number }).declared, 100);
  assert.deepEqual(JSON.parse(String(storedDeclarations(obsSqlite)?.sha256s_json)), hundred);
});

test("other user, missing session, missing record, and cross-origin requests store nothing", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const a = photoHash("a");
  const body = { client_photo_sha256s: [a] };

  const other = await postDeclaration(env, OBSERVATION_ID, body, { token: OTHER_TOKEN });
  assert.equal(other.status, 404);

  const anonymous = await postDeclaration(env, OBSERVATION_ID, body, { token: null });
  assert.equal(anonymous.status, 404);

  const missingRecord = await postDeclaration(env, "record-does-not-exist", body);
  assert.equal(missingRecord.status, 404);

  const crossOrigin = await postDeclaration(env, OBSERVATION_ID, body, { origin: "https://evil.example" });
  assert.equal(crossOrigin.status, 403);

  assert.equal(storedDeclarations(obsSqlite), undefined);
});

test("malformed declarations return 400 without storing", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const valid = photoHash("valid");

  const cases: Array<{ body: unknown; rawBody?: string }> = [
    { body: {} },
    { body: { client_photo_sha256s: "not-an-array" } },
    { body: { client_photo_sha256s: [valid, 123] } },
    { body: { client_photo_sha256s: [valid.toUpperCase()] } },
    { body: { client_photo_sha256s: ["abc123"] } },
    { body: { client_photo_sha256s: [valid.slice(0, 63)] } },
    { body: { client_photo_sha256s: Array.from({ length: 101 }, (_, index) => photoHash(`over-${index}`)) } },
    { body: null, rawBody: "{" },
  ];
  for (const entry of cases) {
    const response = await postDeclaration(env, OBSERVATION_ID, entry.body, { rawBody: entry.rawBody });
    assert.equal(response.status, 400, `expected 400 for ${entry.rawBody ?? JSON.stringify(entry.body)}`);
  }
  assert.equal(storedDeclarations(obsSqlite), undefined);
});

test("loadPhotoArrival reports declared photos that have not arrived", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const a = photoHash("arrived-a");
  const b = photoHash("missing-b");
  const c = photoHash("arrived-c");
  seedIdempotency(obsSqlite, OBSERVATION_ID, [a, b, c]);
  seedAsset(obsSqlite, OBSERVATION_ID, a);
  seedAsset(obsSqlite, OBSERVATION_ID, c);
  seedAsset(obsSqlite, "record-other", b);

  const result = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(result.declared, [a, b, c]);
  assert.deepEqual(result.arrived, [a, c].sort());
  assert.deepEqual(result.missing, [b]);
});

test("declarations table takes priority over the creation-time declaration", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const created = photoHash("created-at-write");
  const a = photoHash("declared-a");
  const b = photoHash("declared-b");
  const c = photoHash("declared-c");
  seedIdempotency(obsSqlite, OBSERVATION_ID, [created]);
  seedAsset(obsSqlite, OBSERVATION_ID, a);
  seedAsset(obsSqlite, OBSERVATION_ID, b);
  obsSqlite.prepare(
    "INSERT INTO observation_photo_declarations (observation_id, owner_user_id, sha256s_json, updated_at) VALUES (?, ?, ?, ?)"
  ).run(OBSERVATION_ID, OWNER_ID, JSON.stringify([a, b, c]), "2026-12-16T01:00:00.000Z");

  const result = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(result.declared, [a, b, c]);
  assert.deepEqual(result.arrived, [a, b].sort());
  assert.deepEqual(result.missing, [c]);

  obsSqlite.prepare(
    "UPDATE observation_photo_declarations SET sha256s_json = ? WHERE observation_id = ?"
  ).run("[]", OBSERVATION_ID);
  const emptied = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(emptied.declared, []);
  assert.deepEqual(emptied.missing, []);
});

test("loadPhotoArrival without any declaration has no missing photos", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const arrived = photoHash("arrived-without-declaration");
  seedAsset(obsSqlite, OBSERVATION_ID, arrived);

  const withAsset = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(withAsset.declared, []);
  assert.deepEqual(withAsset.arrived, [arrived]);
  assert.deepEqual(withAsset.missing, []);

  const nothing = await loadPhotoArrival(env, "record-without-declaration");
  assert.deepEqual(nothing, { declared: [], arrived: [], missing: [] });
});

test("loadPhotoArrival fallback only adopts the latest succeeded row for the current owner", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const older = photoHash("fallback-older");
  const newer = photoHash("fallback-newer");
  const inProgress = photoHash("fallback-in-progress");
  const otherOwner = photoHash("fallback-other-owner");
  seedIdempotencyRow(obsSqlite, {
    submissionId: "submission-newer",
    observationId: OBSERVATION_ID,
    userId: OWNER_ID,
    writeStatus: "succeeded",
    photoHashes: [newer],
    createdAt: "2026-12-16T02:00:00.000Z",
  });
  seedIdempotencyRow(obsSqlite, {
    submissionId: "submission-older",
    observationId: OBSERVATION_ID,
    userId: OWNER_ID,
    writeStatus: "succeeded",
    photoHashes: [older],
    createdAt: "2026-12-16T00:00:00.000Z",
  });
  seedIdempotencyRow(obsSqlite, {
    submissionId: "submission-in-progress",
    observationId: OBSERVATION_ID,
    userId: OWNER_ID,
    writeStatus: "in_progress",
    photoHashes: [inProgress],
    createdAt: "2026-12-16T04:00:00.000Z",
  });
  seedIdempotencyRow(obsSqlite, {
    submissionId: "submission-other-owner",
    observationId: OBSERVATION_ID,
    userId: OTHER_ID,
    writeStatus: "succeeded",
    photoHashes: [otherOwner],
    createdAt: "2026-12-16T05:00:00.000Z",
  });
  seedAsset(obsSqlite, OBSERVATION_ID, newer);

  const result = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(result.declared, [newer]);
  assert.deepEqual(result.arrived, [newer]);
  assert.deepEqual(result.missing, []);
});

test("loadPhotoArrival ignores a dedicated declaration owned by a different user", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  const fallback = photoHash("owner-fallback");
  const formerOwner = photoHash("former-owner-declaration");
  seedIdempotency(obsSqlite, OBSERVATION_ID, [fallback]);
  obsSqlite.prepare(
    "INSERT INTO observation_photo_declarations (observation_id, owner_user_id, sha256s_json, updated_at) VALUES (?, ?, ?, ?)"
  ).run(OBSERVATION_ID, OTHER_ID, JSON.stringify([formerOwner]), "2026-12-16T01:00:00.000Z");

  const withFallback = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(withFallback.declared, [fallback]);
  assert.deepEqual(withFallback.missing, [fallback]);

  obsSqlite.prepare("DELETE FROM observation_write_idempotency WHERE visit_id = ?").run(OBSERVATION_ID);
  const withoutFallback = await loadPhotoArrival(env, OBSERVATION_ID);
  assert.deepEqual(withoutFallback.declared, []);
  assert.deepEqual(withoutFallback.missing, []);
});

test("malformed percent-encoded observation id returns 404 without storing", async (t) => {
  const { env, obsSqlite } = createPhotoDeclarationEnv();
  t.after(() => obsSqlite.close());
  for (const rawId of ["%", "%E0%A4%A"]) {
    const response = await worker.fetch(new Request(
      `https://zukan.earth/api/v1/observations/${rawId}/photo-declarations`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `ikimon_v2_session=${OWNER_TOKEN}`,
        },
        body: JSON.stringify({ client_photo_sha256s: [photoHash("malformed-id")] }),
      }
    ), env);
    assert.equal(response.status, 404, `expected 404 for ${rawId}`);
    assert.deepEqual(await response.json(), { ok: false, error: "not_found" });
  }
  const count = obsSqlite.prepare(
    "SELECT COUNT(*) AS count FROM observation_photo_declarations"
  ).get() as { count: number };
  assert.equal(count.count, 0);
});
