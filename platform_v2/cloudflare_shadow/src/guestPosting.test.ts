import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import {
  GUEST_DESTINATION_DAILY_LIMIT,
  GUEST_GLOBAL_ISSUE_HOURLY_LIMIT,
  GUEST_ISSUE_WINDOW_MS,
  GUEST_PASS_COOKIE_NAME,
  GUEST_PASS_DAILY_LIMIT,
  GUEST_PASS_TTL_MS,
  GUEST_SOURCE_ISSUE_DAILY_LIMIT,
  GUEST_SOURCE_ISSUE_HOURLY_LIMIT,
  GuestIssueRateLimitError,
  commitGuestReservation,
  consumeGuestIssueSourceSlot,
  extractGuestIssueSourceHash,
  guestAdmit,
  isGuestPostingEnabled,
  issueGuestPass,
  releaseGuestReservation,
  removeGuestDestination,
  revokeGuestPass,
  setDestinationQrStopped,
  utcDayString,
} from "./guestPosting";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

test("guest posting feature flag is OFF by default", () => {
  assert.equal(isGuestPostingEnabled({} as Env), false);
  assert.equal(isGuestPostingEnabled({ GUEST_POSTING_ENABLED: "false" } as Env), false);
  assert.equal(isGuestPostingEnabled({ GUEST_POSTING_ENABLED: "true" } as Env), true);
});

test("guest pass issuance, 90-day TTL, revocation, and guestAdmit quotas/QR stop work across 6 additive tables", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const migrationSql = await readFile(
    new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url),
    "utf8"
  );
  const migration0106 = await readFile(
    new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url),
    "utf8"
  );
  sqlite.exec(migrationSql);
  sqlite.exec(migration0106);
  const db = sqliteObsDb(sqlite);

  const t0 = 1_700_000_000_000;
  const issued = await issueGuestPass(db, {
    destination: { kind: "place", id: "place-sanaru" },
    now: t0,
  });
  assert.equal(issued.rawToken.length, 64);
  assert.equal(issued.expiresAt, t0 + GUEST_PASS_TTL_MS);

  // Raw token is never stored in DB
  const stored = sqlite.prepare("SELECT token_hash, status FROM guest_passes WHERE pass_id = ?").get(issued.passId) as {
    token_hash: string;
    status: string;
  };
  assert.notEqual(stored.token_hash, issued.rawToken);
  assert.equal(stored.status, "active");

  // Missing cookie -> 401
  const noCookie = await guestAdmit(db, new Request("https://ikimon.life/"), { kind: "place", id: "place-sanaru" }, { now: t0 + 1000 });
  assert.deepEqual(noCookie, { admitted: false, status: 401, error: "guest_pass_required" });

  // Valid cookie -> admitted & refreshes sliding 90d expiry, supports multiple destinations
  const reqWithCookie = new Request("https://ikimon.life/", {
    headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${issued.rawToken}` },
  });
  const admit1 = await guestAdmit(db, reqWithCookie, { kind: "place", id: "place-sanaru" }, { now: t0 + 5000, destinationDailyLimit: 2 });
  assert.equal(admit1.admitted, true);
  if (admit1.admitted) {
    assert.equal(admit1.ownerKey, `guest:${issued.passId}`);
  }

  const admit2 = await guestAdmit(db, reqWithCookie, { kind: "place", id: "place-sanaru" }, { now: t0 + 6000, destinationDailyLimit: 2 });
  assert.equal(admit2.admitted, true);

  // 3rd attempt exceeds destinationDailyLimit=2 -> 429
  const admit3 = await guestAdmit(db, reqWithCookie, { kind: "place", id: "place-sanaru" }, { now: t0 + 7000, destinationDailyLimit: 2 });
  assert.deepEqual(admit3, { admitted: false, status: 429, error: "destination_daily_limit_exceeded" });

  // Same pass can still join another event destination
  const admitEvent = await guestAdmit(db, reqWithCookie, { kind: "event", id: "evt-1" }, { now: t0 + 8000 });
  assert.equal(admitEvent.admitted, true);

  // QR stop -> 403
  await setDestinationQrStopped(db, { kind: "event", id: "evt-1" }, true, 50, t0 + 9000);
  const stoppedAdmit = await guestAdmit(db, reqWithCookie, { kind: "event", id: "evt-1" }, { now: t0 + 10_000 });
  assert.deepEqual(stoppedAdmit, { admitted: false, status: 403, error: "qr_stopped" });

  // Revoking pass -> 401
  const revoked = await revokeGuestPass(db, issued.passId, "user_discarded", "guest", t0 + 11_000);
  assert.equal(revoked, true);
  const afterRevoke = await guestAdmit(db, reqWithCookie, { kind: "place", id: "place-sanaru" }, { now: t0 + 12_000 });
  assert.deepEqual(afterRevoke, { admitted: false, status: 401, error: "guest_pass_required" });
});

test("guestAdmit enforces 20/day pass limit, 300/day destination limit, 100/day source limit, release rollback, and destination removal", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8"));
  sqlite.exec(await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8"));
  const db = sqliteObsDb(sqlite);

  const t0 = Date.UTC(2026, 11, 3, 1, 0, 0);
  const day0 = utcDayString(t0);
  const passA = await issueGuestPass(db, { destination: { kind: "place", id: "place-a" }, sourceHash: "src-hash-1", now: t0 });
  const reqA = new Request("https://ikimon.life/", {
    headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${passA.rawToken}` },
  });

  const reservedIds: string[] = [];
  for (let i = 0; i < GUEST_PASS_DAILY_LIMIT; i++) {
    const res = await guestAdmit(db, reqA, { kind: "place", id: `place-${i % 3}` }, { now: t0 + i * 100 });
    assert.equal(res.admitted, true);
    if (res.admitted) reservedIds.push(res.reservationId);
  }
  const pass21 = await guestAdmit(db, reqA, { kind: "place", id: "place-0" }, { now: t0 + 5000 });
  assert.deepEqual(pass21, { admitted: false, status: 429, error: "pass_daily_limit_exceeded" });

  assert.equal(await commitGuestReservation(db, reservedIds[0]!), true);
  const countBeforeRelease = sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'pass_day' AND scope_key = ? AND day = ?"
  ).get(passA.passId, day0) as { count: number };
  assert.equal(countBeforeRelease.count, GUEST_PASS_DAILY_LIMIT);

  assert.equal(await releaseGuestReservation(db, reservedIds[1]!, "place:place-1", t0 + 6000), true);
  const countAfterRelease = sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'pass_day' AND scope_key = ? AND day = ?"
  ).get(passA.passId, day0) as { count: number };
  assert.equal(countAfterRelease.count, GUEST_PASS_DAILY_LIMIT - 1);

  const admittedAfterRelease = await guestAdmit(db, reqA, { kind: "place", id: "place-1" }, { now: t0 + 7000 });
  assert.equal(admittedAfterRelease.admitted, true);

  const nextDay = t0 + 24 * 60 * 60 * 1000;
  const nextDayAdmit = await guestAdmit(db, reqA, { kind: "place", id: "place-0" }, { now: nextDay });
  assert.equal(nextDayAdmit.admitted, true);

  sqlite.prepare(
    "INSERT INTO guest_admit_counters (scope_kind, scope_key, day, count) VALUES ('destination_day', 'event:evt-300', ?, ?)"
  ).run(day0, GUEST_DESTINATION_DAILY_LIMIT - 1);
  const passB = await issueGuestPass(db, { destination: { kind: "event", id: "evt-300" }, now: t0 });
  const reqB = new Request("https://ikimon.life/", {
    headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${passB.rawToken}` },
  });
  const dest300 = await guestAdmit(db, reqB, { kind: "event", id: "evt-300" }, { now: t0 + 8000 });
  assert.equal(dest300.admitted, true);
  const dest301 = await guestAdmit(db, reqB, { kind: "event", id: "evt-300" }, { now: t0 + 9000 });
  assert.deepEqual(dest301, { admitted: false, status: 429, error: "destination_daily_limit_exceeded" });

  sqlite.prepare(
    "INSERT INTO guest_admit_counters (scope_kind, scope_key, day, count) VALUES ('source_day', 'src-100', ?, ?)"
  ).run(day0, GUEST_SOURCE_ISSUE_DAILY_LIMIT - 1);
  assert.equal(await consumeGuestIssueSourceSlot(db, "src-100", { now: t0 }), true);
  assert.equal(await consumeGuestIssueSourceSlot(db, "src-100", { now: t0 }), false);

  await removeGuestDestination(db, passB.passId, { kind: "place", id: "place-removed" }, "admin-1", t0 + 10_000);
  const removedAdmit = await guestAdmit(db, reqB, { kind: "place", id: "place-removed" }, { now: t0 + 11_000 });
  assert.deepEqual(removedAdmit, { admitted: false, status: 403, error: "destination_removed" });
  const destRow = sqlite.prepare(
    "SELECT removed_at, removed_by FROM guest_pass_destinations WHERE pass_id = ? AND destination_kind = 'place' AND destination_id = 'place-removed'"
  ).get(passB.passId) as { removed_at: number | null; removed_by: string | null };
  assert.equal(destRow.removed_at, t0 + 10_000);
  assert.equal(destRow.removed_by, "admin-1");
});

test("admin guest pass revoke route enforces gates, revokes only active passes, and writes the audit event", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8"));
  sqlite.exec(await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8"));
  sqlite.exec(`CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT,
    banned INTEGER, expires_at TEXT, last_used_at TEXT
  )`);
  const db = sqliteObsDb(sqlite);
  const env = { OBS_DB: db, CORE_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;

  const session = (token: string, roleName: string, banned = 0) => {
    sqlite.prepare(
      "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, rank_label, banned, expires_at) VALUES (?, ?, ?, ?, NULL, ?, '2099-01-01T00:00:00.000Z')"
    ).run(createHash("sha256").update(token).digest("hex"), token, token, roleName, banned);
    return `ikimon_v2_session=${token}`;
  };
  const adminCookie = session("revoke-admin", "admin");
  const memberCookie = session("revoke-member", "Observer");
  const bannedCookie = session("revoke-banned", "admin", 1);

  const revoke = async (passId: string, cookie?: string, options: { origin?: string; env?: Env } = {}) => {
    const response = await worker.fetch(new Request(`https://ikimon.life/api/v1/admin/guest-passes/${passId}/revoke`, {
      method: "POST",
      headers: { origin: options.origin ?? "https://ikimon.life", ...(cookie ? { cookie } : {}) },
    }), options.env ?? env);
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const passRow = (passId: string) => ({ ...(sqlite.prepare(
    "SELECT status, revoked_reason FROM guest_passes WHERE pass_id = ?"
  ).get(passId) as { status: string; revoked_reason: string | null }) });
  const audits = (passId: string) => (sqlite.prepare(
    "SELECT actor_type, detail_json FROM guest_pass_audit_events WHERE pass_id = ? AND event_type = 'pass_revoked'"
  ).all(passId) as Array<{ actor_type: string; detail_json: string }>).map((row) => ({ ...row }));

  const target = await issueGuestPass(db);

  const flagOff = await revoke(target.passId, adminCookie, { env: { ...env, GUEST_POSTING_ENABLED: "false" } as Env });
  assert.deepEqual(flagOff, { status: 404, body: { ok: false, error: "guest_posting_disabled" } });
  assert.equal((await revoke(target.passId, adminCookie, { origin: "https://other.invalid" })).status, 403);
  assert.deepEqual(await revoke(target.passId), { status: 401, body: { ok: false, error: "login_required" } });
  assert.equal((await revoke(target.passId, bannedCookie)).status, 401);
  assert.deepEqual(await revoke(target.passId, memberCookie), { status: 403, body: { ok: false, error: "forbidden" } });
  assert.equal(passRow(target.passId).status, "active");
  assert.equal(audits(target.passId).length, 0);

  assert.deepEqual(await revoke("gp_missing", adminCookie), { status: 404, body: { ok: false, error: "pass_not_found" } });

  assert.deepEqual(await revoke(target.passId, adminCookie), { status: 200, body: { ok: true, passId: target.passId, status: "revoked" } });
  assert.deepEqual(passRow(target.passId), { status: "revoked", revoked_reason: "admin_stopped" });
  assert.deepEqual(audits(target.passId), [{ actor_type: "admin", detail_json: JSON.stringify({ reason: "admin_stopped" }) }]);

  assert.deepEqual(await revoke(target.passId, adminCookie), { status: 409, body: { ok: false, error: "pass_not_active", status: "revoked" } });
  assert.equal(audits(target.passId).length, 1);

  const claimed = await issueGuestPass(db);
  await revokeGuestPass(db, claimed.passId, "claimed", "guest");
  assert.equal((await revoke(claimed.passId, adminCookie)).status, 409);
  assert.equal(passRow(claimed.passId).revoked_reason, "claimed");

  const expired = await issueGuestPass(db, { now: Date.now() - GUEST_PASS_TTL_MS - 1000 });
  assert.deepEqual(await revoke(expired.passId, adminCookie), { status: 409, body: { ok: false, error: "pass_not_active", status: "expired" } });
  assert.equal(passRow(expired.passId).status, "active");
  assert.equal(audits(expired.passId).length, 0);
});

async function guestRateLimitFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8"));
  sqlite.exec(await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8"));
  const count = (table: string) => Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  const limitAudits = () => (sqlite.prepare(
    "SELECT pass_id, actor_type, detail_json, created_at FROM guest_pass_audit_events WHERE event_type = 'pass_issue_rate_limited' ORDER BY rowid"
  ).all() as Array<{ pass_id: string; actor_type: string; detail_json: string; created_at: number }>).map((row) => ({
    ...row,
    detail_json: JSON.parse(row.detail_json) as unknown,
  }));
  return { sqlite, db: sqliteObsDb(sqlite), count, limitAudits };
}

const rejectsWith = (code: string) => (error: unknown) => error instanceof GuestIssueRateLimitError && error.code === code;

test("guest pass issuance is capped per source over a sliding hour and audited", async (t) => {
  const { sqlite, db, count, limitAudits } = await guestRateLimitFixture();
  t.after(() => sqlite.close());
  assert.equal(GUEST_SOURCE_ISSUE_HOURLY_LIMIT, 60);

  const t0 = Date.UTC(2026, 11, 5, 3, 0, 0);
  const issue = (sourceHash: string, now: number) => issueGuestPass(db, {
    destination: { kind: "event", id: "evt-1" }, sourceHash, now, hourlyLimits: {},
  });

  for (let i = 0; i < GUEST_SOURCE_ISSUE_HOURLY_LIMIT; i++) await issue("src-a", t0 + i);
  assert.equal(count("guest_passes"), GUEST_SOURCE_ISSUE_HOURLY_LIMIT);
  assert.equal(limitAudits().length, 0);

  const blockedAt = t0 + GUEST_ISSUE_WINDOW_MS - 1;
  await assert.rejects(issue("src-a", blockedAt), rejectsWith("source_hourly_limit_exceeded"));
  assert.equal(count("guest_passes"), GUEST_SOURCE_ISSUE_HOURLY_LIMIT);
  assert.equal(count("guest_pass_destinations"), GUEST_SOURCE_ISSUE_HOURLY_LIMIT);
  assert.deepEqual(limitAudits(), [{
    pass_id: "unissued",
    actor_type: "system",
    detail_json: { reason: "source_hourly_limit_exceeded", limit: 60, sourceHash: "src-a", destination: "event:evt-1" },
    created_at: blockedAt,
  }]);

  await issue("src-b", blockedAt);

  await issue("src-a", t0 + GUEST_ISSUE_WINDOW_MS);
  await assert.rejects(issue("src-a", t0 + GUEST_ISSUE_WINDOW_MS), rejectsWith("source_hourly_limit_exceeded"));
});

test("guest pass issuance is capped globally over a sliding hour, counting passes without a source hash", async (t) => {
  const { sqlite, db, count, limitAudits } = await guestRateLimitFixture();
  t.after(() => sqlite.close());
  assert.equal(GUEST_GLOBAL_ISSUE_HOURLY_LIMIT, 600);

  const t0 = Date.UTC(2026, 11, 5, 3, 0, 0);
  for (let i = 0; i < GUEST_GLOBAL_ISSUE_HOURLY_LIMIT - 1; i++) await issueGuestPass(db, { now: t0 });
  await issueGuestPass(db, { sourceHash: "src-a", now: t0, hourlyLimits: {} });
  assert.equal(count("guest_passes"), GUEST_GLOBAL_ISSUE_HOURLY_LIMIT);

  await assert.rejects(
    issueGuestPass(db, { sourceHash: "src-new", now: t0 + 1, hourlyLimits: {} }),
    rejectsWith("global_hourly_limit_exceeded")
  );
  await assert.rejects(issueGuestPass(db, { now: t0 + 1, hourlyLimits: {} }), rejectsWith("global_hourly_limit_exceeded"));
  assert.equal(count("guest_passes"), GUEST_GLOBAL_ISSUE_HOURLY_LIMIT);
  assert.deepEqual(limitAudits().map((row) => row.detail_json), [
    { reason: "global_hourly_limit_exceeded", limit: 600, sourceHash: "src-new", destination: null },
    { reason: "global_hourly_limit_exceeded", limit: 600, sourceHash: null, destination: null },
  ]);

  await issueGuestPass(db, { sourceHash: "src-new", now: t0 + GUEST_ISSUE_WINDOW_MS, hourlyLimits: {} });
  assert.equal(count("guest_passes"), GUEST_GLOBAL_ISSUE_HOURLY_LIMIT + 1);
});

test("guest pass issue route returns 429 at the hourly source cap, releases the daily slot, and recovers after the window", async (t) => {
  const { sqlite, db, count, limitAudits } = await guestRateLimitFixture();
  t.after(() => sqlite.close());
  const env = { OBS_DB: db, CORE_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const t0 = Date.UTC(2026, 11, 5, 3, 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now: t0 });

  const request = (ip: string) => new Request("https://ikimon.life/api/v1/guest/pass/issue", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://ikimon.life", "cf-connecting-ip": ip },
    body: "{}",
  });
  const sourceHash = await extractGuestIssueSourceHash(request("192.0.2.1"));
  for (let i = 0; i < GUEST_SOURCE_ISSUE_HOURLY_LIMIT - 1; i++) await issueGuestPass(db, { sourceHash, now: t0 });

  assert.equal((await worker.fetch(request("192.0.2.1"), env)).status, 201);

  const blocked = await worker.fetch(request("192.0.2.1"), env);
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { ok: false, error: "source_hourly_limit_exceeded" });
  assert.equal(blocked.headers.get("set-cookie"), null);
  assert.equal(count("guest_passes"), GUEST_SOURCE_ISSUE_HOURLY_LIMIT);
  assert.equal(limitAudits().length, 1);
  assert.equal((sqlite.prepare(
    "SELECT count FROM guest_admit_counters WHERE scope_kind = 'source_day' AND scope_key = ?"
  ).get(sourceHash) as { count: number }).count, 1);

  assert.equal((await worker.fetch(request("192.0.2.2"), env)).status, 201);

  t.mock.timers.setTime(t0 + GUEST_ISSUE_WINDOW_MS);
  assert.equal((await worker.fetch(request("192.0.2.1"), env)).status, 201);
});

test("guest pass issue route refuses unlisted event destinations and keeps public events and places", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8"));
  sqlite.exec(await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8"));
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      config_json TEXT
    );
  `);
  sqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)"
  ).run("evt-unlisted", "秘密の観察会", "org-1", "2026-12-01T10:00:00Z", JSON.stringify({ public_listed: false }));
  sqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)"
  ).run("evt-public", "公開の観察会", "org-1", "2026-12-02T10:00:00Z", JSON.stringify({}));
  const db = sqliteObsDb(sqlite);
  const env = { OBS_DB: db, CORE_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const issue = (body: unknown, ip: string) => worker.fetch(new Request("https://ikimon.life/api/v1/guest/pass/issue", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://ikimon.life", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  }), env);

  const unlisted = await issue({ destinationKind: "event", destinationId: "evt-unlisted" }, "192.0.2.10");
  assert.equal(unlisted.status, 404);
  const unlistedBody = await unlisted.json() as { ok: boolean; error?: string };
  assert.equal(unlistedBody.ok, false);
  assert.equal(typeof unlistedBody.error, "string");
  assert.equal(unlisted.headers.get("set-cookie"), null);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM guest_passes").get() as { n: number }).n, 0);

  const publicEvent = await issue({ destinationKind: "event", destinationId: "evt-public" }, "192.0.2.11");
  assert.equal(publicEvent.status, 201);

  const place = await issue({ destinationKind: "place", destinationId: "place-1" }, "192.0.2.12");
  assert.equal(place.status, 201);
});
