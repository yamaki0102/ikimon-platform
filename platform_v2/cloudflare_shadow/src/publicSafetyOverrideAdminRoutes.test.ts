import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { queryPublicMapRows, refreshPublicReadmodel, worker } from "./index";

const ORIGIN = "https://zukan.earth";
const BASE = `${ORIGIN}/api/v1/admin/public-safety-overrides`;

function createAdminRouteEnv() {
  const coreSqlite = new DatabaseSync(":memory:");
  coreSqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
  `);

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, draft_id TEXT, owner_user_id TEXT, observed_at TEXT, partition_month TEXT,
      taxon_label TEXT, note TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT,
      visibility TEXT, emergency_hidden INTEGER DEFAULT 0, processing_state TEXT DEFAULT 'accepted',
      public_area_label TEXT, updated_at TEXT, created_at TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_derivative_key TEXT,
      exif_scrub_state TEXT, public_ready_at TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0, partition_month TEXT, public_area_label TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE observation_data_rights (
      visit_id TEXT PRIMARY KEY, occurrence_id TEXT, record_consent TEXT NOT NULL DEFAULT 'public',
      withdrawal_status TEXT NOT NULL DEFAULT 'active', source_payload_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, audience_scope TEXT, public_precision TEXT, risk_lane TEXT);
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    CREATE TABLE observation_identifications (
      identification_id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, actor_user_id TEXT NOT NULL,
      proposed_name TEXT, stance TEXT, is_current INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT);
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
  `);
  sqlite.exec(readFileSync(new URL("../migrations/observations/0097_public_safety_collection_risk_overrides.sql", import.meta.url), "utf8"));

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };
  const wrapD1 = (db: DatabaseSync) => ({
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          return (db.prepare(sql).get(...(binds as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: db.prepare(sql).all(...(binds as never[])) as T[] };
        },
        async run() {
          const res = db.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
    async batch(statements: WrappedStmt[]) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  });

  const env = {
    ENVIRONMENT: "test",
    CORE_DB: wrapD1(coreSqlite),
    OBS_DB: wrapD1(sqlite),
  } as unknown as Parameters<typeof worker.fetch>[1];

  const issueSession = (userId: string, roleName: string): string => {
    const token = `session-${userId}`;
    coreSqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run(userId);
    coreSqlite.prepare(
      "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, rank_label, banned, expires_at, last_used_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)"
    ).run(
      createHash("sha256").update(token).digest("hex"),
      userId,
      userId,
      roleName,
      new Date(Date.now() + 3_600_000).toISOString(),
      new Date().toISOString()
    );
    return `ikimon_v2_session=${token}`;
  };

  const seed = async (id: string, taxonLabel: string, placeId: string | null = "plc-1") => {
    sqlite.prepare(
      `INSERT INTO observations (observation_id, owner_user_id, observed_at, partition_month, taxon_label, public_cell, visibility, emergency_hidden, public_area_label, exact_lat, exact_lng, created_at)
       VALUES (?, 'user-1', '2026-06-01T10:00:00Z', '2026-06', ?, '35.68,139.77', 'public', 0, '渋谷区', 35.6812, 139.7671, '2026-06-01T00:00:00Z')`
    ).run(id, taxonLabel);
    sqlite.prepare(
      `INSERT INTO asset_ledger (asset_id, observation_id, mime, processing_state, public_derivative_key, exif_scrub_state, public_ready_at, public_derivative_verified_at, public_derivative_metadata_json)
       VALUES (?, ?, 'image/webp', 'uploaded', ?, 'scrubbed', '2026-06-01T10:00:00Z', '2026-06-01T10:00:00Z', '{"facePrivacy":"no_faces"}')`
    ).run(`asset-${id}`, id, `derived/${id}.webp`);
    sqlite.prepare(
      "INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, withdrawal_status, source_payload_json) VALUES (?, ?, 'public', 'active', '{}')"
    ).run(id, `occ:${id}:0`);
    if (placeId) sqlite.prepare("INSERT INTO record_place_memberships VALUES (?, ?, 'confirmed', 'place', NULL)").run(id, placeId);
    await refreshPublicReadmodel(id, env);
  };

  const isPublic = (id: string) =>
    sqlite.prepare("SELECT 1 AS present FROM readmodel_public_observations WHERE observation_id = ?").get(id) !== undefined;
  const overrideRows = () =>
    sqlite.prepare("SELECT id, target_type, target_key, reason, created_by, lifted_at, lifted_by FROM public_safety_overrides ORDER BY created_at, id").all() as Array<{
      id: string; target_type: string; target_key: string; reason: string; created_by: string; lifted_at: number | null; lifted_by: string | null;
    }>;

  const post = (path: string, body: unknown, cookie?: string, extraHeaders: Record<string, string> = {}) =>
    worker.fetch(new Request(`${BASE}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...(cookie ? { cookie } : {}), ...extraHeaders },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }), env);

  return { sqlite, env, issueSession, seed, isPublic, overrideRows, post };
}

type OverrideResponse = {
  ok?: boolean;
  error?: string;
  source?: string;
  override?: { id?: string; targetType?: string; targetKey?: string; active?: boolean; created?: boolean; lifted?: number };
  reevaluation?: { processed?: number; remaining?: number; nextCursor?: string | null };
};

test("public safety override admin routes reject missing sessions, non-admin roles and cross-origin posts without touching data", async () => {
  const { issueSession, seed, isPublic, overrideRows, post, sqlite } = createAdminRouteEnv();
  await seed("obs-a", "スズメ");
  sqlite.prepare(
    "INSERT INTO public_safety_overrides (id, target_type, target_key, effect, reason, created_by, created_at) VALUES ('pso-existing', 'place', 'plc-9', 'withhold', 'seed', 'admin-0', 1780000000)"
  ).run();
  const addBody = { target_type: "name_key", target_key: "スズメ", reason: "採取の報告" };

  for (const path of ["", "/pso-existing/lift", "/pso-existing/reevaluate"]) {
    const unauth = await post(path, addBody);
    assert.equal(unauth.status, 401, path);
    assert.equal((await unauth.json() as OverrideResponse).error, "session_required");
  }

  const observerCookie = issueSession("observer-user", "Observer");
  for (const path of ["", "/pso-existing/lift", "/pso-existing/reevaluate"]) {
    const forbidden = await post(path, addBody, observerCookie);
    assert.equal(forbidden.status, 403, path);
    assert.equal((await forbidden.json() as OverrideResponse).error, "admin_required");
  }

  const adminCookie = issueSession("admin-user", "Admin");
  const crossOrigin = await post("", addBody, adminCookie, { origin: "https://evil.example" });
  assert.equal(crossOrigin.status, 403);
  assert.equal((await crossOrigin.json() as OverrideResponse).error, "same_origin_required");

  assert.equal(isPublic("obs-a"), true);
  const rows = overrideRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.lifted_at, null);
});

test("an admin adds a name_key override over the route, the matching public records disappear, and lifting brings them back", async () => {
  const { env, issueSession, seed, isPublic, overrideRows, post } = createAdminRouteEnv();
  await seed("obs-target-a", "スズメ");
  await seed("obs-target-b", "スズメ", null);
  await seed("obs-other", "ヒヨドリ");
  const adminCookie = issueSession("admin-user", "Admin");
  const publicMapIds = async () => (await queryPublicMapRows(env)).map((r) => r.observation_id).sort();
  assert.deepEqual(await publicMapIds(), ["obs-other", "obs-target-a", "obs-target-b"]);

  const added = await post("", { target_type: "name_key", target_key: " スズメ ", reason: "採取の報告", created_by: "spoofed-user" }, adminCookie);
  const addedBody = await added.json() as OverrideResponse;
  assert.equal(added.status, 200);
  assert.equal(added.headers.get("cache-control"), "no-store");
  assert.equal(addedBody.ok, true);
  assert.equal(addedBody.override?.created, true);
  assert.equal(addedBody.override?.active, true);
  assert.equal(addedBody.override?.targetType, "name_key");
  assert.equal(addedBody.override?.targetKey, "スズメ");
  assert.deepEqual(addedBody.reevaluation, { processed: 2, remaining: 0, nextCursor: null });
  const overrideId = addedBody.override?.id ?? "";
  assert.ok(overrideId);
  assert.equal(isPublic("obs-target-a"), false);
  assert.equal(isPublic("obs-target-b"), false);
  assert.equal(isPublic("obs-other"), true);
  assert.deepEqual(await publicMapIds(), ["obs-other"]);
  assert.deepEqual(overrideRows().map((r) => ({ ...r })), [
    { id: overrideId, target_type: "name_key", target_key: "スズメ", reason: "採取の報告", created_by: "admin-user", lifted_at: null, lifted_by: null },
  ]);

  const again = await post("", { targetType: "name_key", targetKey: "スズメ", reason: "重複" }, adminCookie);
  const againBody = await again.json() as OverrideResponse;
  assert.equal(again.status, 200);
  assert.equal(againBody.override?.created, false);
  assert.equal(againBody.override?.id, overrideId);
  assert.equal(overrideRows().length, 1);

  const lifterCookie = issueSession("admin-two", "Admin");
  const lifted = await post(`/${encodeURIComponent(overrideId)}/lift`, { lifted_by: "spoofed-user" }, lifterCookie);
  const liftedBody = await lifted.json() as OverrideResponse;
  assert.equal(lifted.status, 200);
  assert.equal(liftedBody.override?.id, overrideId);
  assert.equal(liftedBody.override?.active, false);
  assert.equal(liftedBody.override?.lifted, 1);
  assert.deepEqual(liftedBody.reevaluation, { processed: 2, remaining: 0, nextCursor: null });
  assert.equal(isPublic("obs-target-a"), true);
  assert.equal(isPublic("obs-target-b"), true);
  assert.deepEqual(await publicMapIds(), ["obs-other", "obs-target-a", "obs-target-b"]);
  const liftedRow = overrideRows()[0];
  assert.ok(liftedRow?.lifted_at);
  assert.equal(liftedRow?.lifted_by, "admin-two");
  assert.equal(liftedRow?.created_by, "admin-user");

  const liftAgain = await post(`/${encodeURIComponent(overrideId)}/lift`, "", adminCookie);
  const liftAgainBody = await liftAgain.json() as OverrideResponse;
  assert.equal(liftAgain.status, 200);
  assert.equal(liftAgainBody.override?.lifted, 0);
  assert.equal(overrideRows()[0]?.lifted_by, "admin-two");
});

test("a place override over the route is bounded by limit and the reevaluate route continues from nextCursor, also after lifting", async () => {
  const { issueSession, seed, isPublic, overrideRows, post } = createAdminRouteEnv();
  await seed("obs-p1-a", "スズメ", "plc-1");
  await seed("obs-p1-b", "ヒヨドリ", "plc-1");
  await seed("obs-p1-c", "メジロ", "plc-1");
  await seed("obs-p2", "スズメ", "plc-2");
  const adminCookie = issueSession("admin-user", "Admin");

  const added = await post("", { target_type: "place", target_key: "plc-1", reason: "盗掘の報告", limit: 2 }, adminCookie);
  const addedBody = await added.json() as OverrideResponse;
  assert.equal(added.status, 200);
  assert.deepEqual(addedBody.reevaluation, { processed: 2, remaining: 1, nextCursor: "obs-p1-b" });
  const overrideId = addedBody.override?.id ?? "";
  assert.equal(isPublic("obs-p1-a"), false);
  assert.equal(isPublic("obs-p1-b"), false);
  assert.equal(isPublic("obs-p1-c"), false);

  const rest = await post(`/${overrideId}/reevaluate`, { limit: 2, cursor: addedBody.reevaluation?.nextCursor }, adminCookie);
  const restBody = await rest.json() as OverrideResponse;
  assert.equal(rest.status, 200);
  assert.equal(restBody.override?.id, overrideId);
  assert.equal(restBody.override?.active, true);
  assert.deepEqual(restBody.reevaluation, { processed: 1, remaining: 0, nextCursor: null });
  assert.equal(isPublic("obs-p1-c"), false);
  assert.equal(isPublic("obs-p2"), true);
  assert.equal(overrideRows().length, 1);

  const lifted = await post(`/${overrideId}/lift`, { limit: 1 }, adminCookie);
  const liftedBody = await lifted.json() as OverrideResponse;
  assert.equal(lifted.status, 200);
  assert.deepEqual(liftedBody.reevaluation, { processed: 1, remaining: 2, nextCursor: "obs-p1-a" });
  assert.equal(isPublic("obs-p1-a"), true);
  assert.equal(isPublic("obs-p1-b"), false);

  const afterLift = await post(`/${overrideId}/reevaluate`, { next_cursor: liftedBody.reevaluation?.nextCursor }, adminCookie);
  const afterLiftBody = await afterLift.json() as OverrideResponse;
  assert.equal(afterLift.status, 200);
  assert.equal(afterLiftBody.override?.active, false);
  assert.deepEqual(afterLiftBody.reevaluation, { processed: 2, remaining: 0, nextCursor: null });
  for (const id of ["obs-p1-a", "obs-p1-b", "obs-p1-c", "obs-p2"]) assert.equal(isPublic(id), true, id);
  assert.equal(overrideRows().length, 1);
});

test("public safety override admin routes answer 400 for invalid input and 404 for unknown override ids", async () => {
  const { issueSession, seed, isPublic, overrideRows, post } = createAdminRouteEnv();
  await seed("obs-a", "スズメ");
  const adminCookie = issueSession("admin-user", "Admin");
  const valid = { target_type: "name_key", target_key: "スズメ", reason: "採取の報告" };

  const invalidCases: Array<[unknown, string]> = [
    [{ ...valid, target_type: "taxon" }, "target_type_invalid"],
    [{ target_key: "スズメ", reason: "x" }, "target_type_invalid"],
    [{ ...valid, target_key: "   " }, "target_key_required"],
    [{ ...valid, target_key: 42 }, "target_key_required"],
    [{ ...valid, target_key: "あ".repeat(201) }, "target_key_invalid"],
    [{ ...valid, reason: " " }, "reason_required"],
    [{ target_type: "name_key", target_key: "スズメ" }, "reason_required"],
    [{ ...valid, limit: 0 }, "limit_invalid"],
    [{ ...valid, limit: "10" }, "limit_invalid"],
    [{ ...valid, cursor: 5 }, "cursor_invalid"],
    ["{not json", "invalid_json"],
    ["", "invalid_json"],
    [[valid], "invalid_json"],
  ];
  for (const [body, expected] of invalidCases) {
    const res = await post("", body, adminCookie);
    assert.equal(res.status, 400, expected);
    assert.equal((await res.json() as OverrideResponse).error, expected);
  }
  assert.equal(overrideRows().length, 0);
  assert.equal(isPublic("obs-a"), true);

  for (const path of ["/pso-missing/lift", "/pso-missing/reevaluate", "/%E0%A4%A/lift"]) {
    const res = await post(path, {}, adminCookie);
    assert.equal(res.status, 404, path);
    assert.equal((await res.json() as OverrideResponse).error, "public_safety_override_not_found");
  }

  const added = await post("", valid, adminCookie);
  const overrideId = (await added.json() as OverrideResponse).override?.id ?? "";
  const badLimit = await post(`/${overrideId}/reevaluate`, { limit: 501 }, adminCookie);
  assert.equal(badLimit.status, 400);
  assert.equal((await badLimit.json() as OverrideResponse).error, "limit_invalid");
  const badLiftBody = await post(`/${overrideId}/lift`, "{broken", adminCookie);
  assert.equal(badLiftBody.status, 400);
  assert.equal(overrideRows()[0]?.lifted_at, null);
  assert.equal(isPublic("obs-a"), false);
});

test("public safety override admin routes answer 503 instead of failing open when migration 0097 is not applied", async () => {
  const { sqlite, issueSession, seed, isPublic, post } = createAdminRouteEnv();
  await seed("obs-a", "スズメ");
  sqlite.exec("DROP TABLE public_safety_overrides");
  const adminCookie = issueSession("admin-user", "Admin");

  const added = await post("", { target_type: "name_key", target_key: "スズメ", reason: "採取の報告" }, adminCookie);
  assert.equal(added.status, 503);
  assert.equal((await added.json() as OverrideResponse).error, "public_safety_overrides_unavailable");
  const lifted = await post("/pso-any/lift", {}, adminCookie);
  assert.equal(lifted.status, 503);
  assert.equal(isPublic("obs-a"), true);
});
