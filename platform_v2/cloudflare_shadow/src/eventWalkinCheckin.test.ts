import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env, D1PreparedStatement } from "./core/env";
import {
  CHECKIN_CODE_ALPHABET, generateCheckinCode, normalizeCheckinCode, hashCheckinCode,
  isEventWalkinCheckinWindowOpen, handleEventDayCheckin, handleEventCheckinReissueCode,
  handleClaimEventCheckin, handleWalkinStop,
} from "./eventWalkinCheckin";
import { loadUserLibraryV2Data } from "./zukanLibraryV2";

function database(sqlite: DatabaseSync): Env["OBS_DB"] {
  const run = (sql: string, values: Array<string | number | null>) => ({
    meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) },
  });
  const operations = new WeakMap<D1PreparedStatement, () => unknown>();
  return {
    prepare(sql) {
      let values: Array<string | number | null> = [];
      const stmt: D1PreparedStatement = {
        bind(...args) { values = args; return stmt; },
        async run() { return run(sql, values); },
        async first<T>() { return (sqlite.prepare(sql).get(...values) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(sql).all(...values) as T[] }; },
      };
      operations.set(stmt, () => run(sql, values));
      return stmt;
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => operations.get(s)!());
        sqlite.exec("COMMIT");
        return results;
      } catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
  };
}

function setup(t: test.TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const migration of ["0019_observation_event_core.sql", "0108_event_walkin_checkin.sql"]) {
    sql.exec(readFileSync(new URL(`../migrations/observations/${migration}`, import.meta.url), "utf8"));
  }
  sql.exec(`CREATE TABLE auth_sessions(token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT,
    role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE places(place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT);
    CREATE TABLE observations(observation_id TEXT, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT,
      note TEXT, exact_lat REAL, exact_lng REAL, public_area_label TEXT, visibility TEXT, emergency_hidden INTEGER);
    CREATE TABLE asset_ledger(observation_id TEXT, mime TEXT, duration_ms INTEGER, public_derivative_key TEXT,
      processing_state TEXT, uploaded_at TEXT, asset_id TEXT);
    INSERT INTO places VALUES('p1', '里山の公園', 'published');`);
  const now = Date.now();
  const start = new Date(now - 3600_000).toISOString();
  const end = new Date(now + 3600_000).toISOString();
  sql.prepare(`INSERT INTO observation_event_sessions(session_id,title,organizer_user_id,started_at,ended_at,field_id)
    VALUES('ev1','里山を歩く会','organizer',?,?, 'p1')`).run(start, end);
  const env = { OBS_DB: database(sql), CORE_DB: database(sql), EVENTS_V2_WALKIN_CHECKIN_ENABLED: "true" } as Env;
  const login = (userId = "member", banned = 0, role = "user") => {
    const token = `test-session-${userId}`;
    sql.prepare("INSERT OR REPLACE INTO auth_sessions VALUES(?,?,?,?,?,?,?,NULL)")
      .run(createHash("sha256").update(token).digest("hex"), userId, "フィールドネーム", role, null, banned, new Date(now + 86400_000).toISOString());
    return `ikimon_v2_session=${token}`;
  };
  const request = (body: unknown = {}, cookie = "", ip = "192.0.2.1", method = "POST") => new Request("https://zukan.earth/api/v1/test", {
    method, headers: { origin: "https://zukan.earth", "content-type": "application/json", cookie, "cf-connecting-ip": ip },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
  const issue = async (ip = "192.0.2.1") => {
    const response = await handleEventDayCheckin(request({}, "", ip), env, "ev1");
    assert.equal(response.status, 201);
    return { data: await response.json() as { participantId: string; claimCode: string }, cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  };
  return { sql, env, login, request, issue };
}

test("window: exact opening/end, JST fallback, late starts, cancellation and stop", () => {
  const event = { startedAt: "2026-12-03T01:00:00Z", endedAt: "2026-12-03T06:00:00Z" };
  const open = Date.parse(event.startedAt) - 3600_000;
  const end = Date.parse(event.endedAt);
  assert.equal(isEventWalkinCheckinWindowOpen(event, open - 1), false);
  assert.equal(isEventWalkinCheckinWindowOpen(event, open), true);
  assert.equal(isEventWalkinCheckinWindowOpen(event, end), true);
  assert.equal(isEventWalkinCheckinWindowOpen(event, end + 1), false);
  for (const config of [{ cancelled: true }, { status: "cancelled" }, { state: "cancelled" }])
    assert.equal(isEventWalkinCheckinWindowOpen({ ...event, config }, open), false);
  assert.equal(isEventWalkinCheckinWindowOpen({ ...event, walkinStopped: true }, open), false);
  assert.equal(isEventWalkinCheckinWindowOpen({ ...event, startedAt: "invalid" }, open), false);
  const noEnd = { ...event, endedAt: null };
  assert.equal(isEventWalkinCheckinWindowOpen(noEnd, Date.parse("2026-12-03T14:59:59Z")), true);
  assert.equal(isEventWalkinCheckinWindowOpen(noEnd, Date.parse("2026-12-03T14:59:59.001Z")), false);
  const late = { startedAt: "2026-12-03T14:00:00Z", endedAt: null };
  assert.equal(isEventWalkinCheckinWindowOpen(late, Date.parse("2026-12-03T20:00:00Z")), true);
  assert.equal(isEventWalkinCheckinWindowOpen(late, Date.parse("2026-12-03T20:00:00.001Z")), false);
});

test("codes: agreed alphabet, normalization, domain-separated hash and optional HMAC", async () => {
  assert.equal(CHECKIN_CODE_ALPHABET.length, 32);
  for (let i = 0; i < 30; i++) assert.match(generateCheckinCode(), /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
  assert.equal(normalizeCheckinCode(" ａｂｃｄ－２３４５ "), "ABCD2345");
  assert.equal(normalizeCheckinCode("0000-OOOO"), null);
  assert.equal(normalizeCheckinCode("ABC"), null);
  const hash = await hashCheckinCode({}, "ABCD2345");
  assert.equal(hash, createHash("sha256").update("event-checkin-v1:ABCD2345").digest("hex"));
  assert.notEqual(await hashCheckinCode({ EVENT_CHECKIN_CODE_PEPPER: "fixture-pepper" }, "ABCD2345"), hash);
});

test("guest POST issues once, stores hashes only, cookie retry is idempotent; GET/origin/flag fail closed", async (t) => {
  const { env, sql, request, issue } = setup(t);
  assert.equal((await handleEventDayCheckin(request({}, "", "192.0.2.1", "GET"), env, "ev1")).status, 405);
  assert.equal((await handleEventDayCheckin(new Request("https://zukan.earth/", { method: "POST" }), env, "ev1")).status, 403);
  assert.equal((await handleEventDayCheckin(request(), { ...env, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "false" }, "ev1")).status, 404);
  const { data, cookie } = await issue();
  const stored = sql.prepare("SELECT code_hash FROM event_checkin_claim_codes").get()!;
  assert.equal(stored.code_hash, await hashCheckinCode(env, normalizeCheckinCode(data.claimCode)!));
  const guest = sql.prepare("SELECT * FROM observation_event_participants").get()!;
  assert.equal(guest.user_id, null);
  assert.notEqual(guest.guest_token, cookie.split("=")[1]);
  assert.equal(guest.status, "checked_in");
  assert.ok(guest.checked_in_at);
  const retry = await handleEventDayCheckin(request({}, cookie), env, "ev1");
  assert.equal(retry.status, 200);
  const result = await retry.json() as Record<string, unknown>;
  assert.equal(result.alreadyCheckedIn, true);
  assert.equal(result.claimCode, undefined);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM observation_event_participants").get()!.n, 1);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM event_checkin_claim_codes").get()!.n, 1);
});

test("member check-in works with/without registration, never issues a code; banned and private events denied", async (t) => {
  const { env, sql, request, login } = setup(t);
  const cookie = login();
  for (let i = 0; i < 2; i++) {
    const res = await handleEventDayCheckin(request({}, cookie), env, "ev1");
    assert.equal(res.status, 200);
    assert.equal((await res.json() as Record<string, unknown>).mode, "member");
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM observation_event_participants").get()!.n, 1);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM event_checkin_claim_codes").get()!.n, 0);
  assert.equal((await handleEventDayCheckin(request({}, login("banned", 1)), env, "ev1")).status, 403);
  sql.prepare("UPDATE observation_event_sessions SET started_at = ?").run(new Date(Date.now() + 7200_000).toISOString());
  assert.equal((await handleEventDayCheckin(request({}, cookie), env, "ev1")).status, 409);
});

test("reissue invalidates old codes, has atomic two-reissue cap and requires same device/unclaimed participant", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  const { data, cookie } = await issue();
  assert.equal((await handleEventCheckinReissueCode(request(), env, "ev1")).status, 404);
  const results = await Promise.all(Array.from({ length: 3 }, () => handleEventCheckinReissueCode(request({}, cookie), env, "ev1")));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 409]);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM event_checkin_claim_codes WHERE status='active'").get()!.n, 1);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM event_checkin_claim_codes WHERE status='superseded'").get()!.n, 2);
  assert.equal((await handleClaimEventCheckin(request({ code: data.claimCode }, login()), env)).status, 404);
  const issued = await issue("192.0.2.2");
  assert.equal((await handleClaimEventCheckin(request({ code: issued.data.claimCode }, login()), env)).status, 200);
  assert.equal((await handleEventCheckinReissueCode(request({}, issued.cookie), env, "ev1")).status, 404);
});

test("claim remains available with check-in off, unless the claim kill switch is on", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  const { data } = await issue();
  const cookie = login();
  const participant = sql.prepare("SELECT user_id FROM observation_event_participants WHERE participant_id=?");
  const disabled = { ...env, EVENTS_V2_WALKIN_CLAIM_DISABLED: "true" };
  const denied = await handleClaimEventCheckin(request({ code: data.claimCode }, cookie), disabled);
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { ok: false, error: "not_found" });
  assert.equal(participant.get(data.participantId)!.user_id, null);

  const off = { ...env, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "false" };
  const claimed = await handleClaimEventCheckin(request({ code: data.claimCode }, cookie), off);
  assert.equal(claimed.status, 200);
  assert.equal(participant.get(data.participantId)!.user_id, "member");
});

test("claim: first user wins, reuse/expired/revoked/missing uniformly denied; no unrelated event or private-photo transfer", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  const { data, cookie } = await issue();
  sql.prepare("INSERT INTO observation_event_participants(participant_id,session_id,guest_token) VALUES('other','other-event',?)")
    .run(sql.prepare("SELECT guest_token FROM observation_event_participants WHERE participant_id=?").get(data.participantId)!.guest_token as string);
  const [a, b] = await Promise.all([
    handleClaimEventCheckin(request({ code: data.claimCode }, login("alice") + "; " + cookie), env),
    handleClaimEventCheckin(request({ code: data.claimCode }, login("bob")), env),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 404]);
  const winner = a.status === 200 ? "alice" : "bob";
  const result = await (a.status === 200 ? a : b).json() as Record<string, unknown>;
  assert.equal(result.sessionId, "ev1");
  assert.equal(result.eventHref, "/ja/events/ev1/preview");
  assert.equal(sql.prepare("SELECT user_id FROM observation_event_participants WHERE participant_id=?").get(data.participantId)!.user_id, winner);
  assert.equal(sql.prepare("SELECT user_id FROM observation_event_participants WHERE participant_id='other'").get()!.user_id, null);
  for (const code of [data.claimCode, "ABCD2345", "invalid"]) {
    const res = await handleClaimEventCheckin(request({ code }, login("retry")), env);
    assert.equal(res.status, 404);
    assert.equal((await res.json() as Record<string, unknown>).error, "invalid_or_unavailable_checkin_code");
  }
  for (const status of ["expired", "revoked"]) {
    const issued = await issue("192.0.2.2");
    sql.prepare("UPDATE event_checkin_claim_codes SET status=? WHERE participant_id=?").run(status, issued.data.participantId);
    assert.equal((await handleClaimEventCheckin(request({ code: issued.data.claimCode }, login("expiry")), env)).status, 404);
  }
  const { visits } = await loadUserLibraryV2Data(env, winner);
  assert.equal(visits.length, 1);
  assert.equal(visits[0]!.eventParticipation?.sessionId, "ev1");
  assert.deepEqual(visits[0]!.observationIds, []);
  assert.equal(visits[0]!.isPublic, false);
});

test("claim merges a prior member registration and atomically rolls back on dependent-write failure", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  const { data } = await issue();
  const guest = sql.prepare("SELECT * FROM observation_event_participants WHERE participant_id=?").get(data.participantId)!;
  sql.prepare("INSERT INTO observation_event_participants(participant_id,session_id,user_id,status) VALUES('registered','ev1','member','registered')").run();
  sql.prepare("INSERT INTO observation_event_live_events(live_event_id,session_id,type,actor_guest_token) VALUES('live','ev1','note',?)").run(guest.guest_token as string);
  sql.exec("CREATE TRIGGER fail_transfer BEFORE UPDATE ON observation_event_live_events BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;");
  await assert.rejects(() => handleClaimEventCheckin(request({ code: data.claimCode }, login()), env), /fixture failure/);
  assert.equal(sql.prepare("SELECT status FROM event_checkin_claim_codes").get()!.status, "active");
  assert.equal(sql.prepare("SELECT checked_in_at FROM observation_event_participants WHERE participant_id='registered'").get()!.checked_in_at, null);
  sql.exec("DROP TRIGGER fail_transfer");
  assert.equal((await handleClaimEventCheckin(request({ code: data.claimCode }, login()), env)).status, 200);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM observation_event_participants").get()!.n, 1);
  assert.equal(sql.prepare("SELECT checked_in_at FROM observation_event_participants").get()!.checked_in_at, guest.checked_in_at);
  assert.equal(sql.prepare("SELECT actor_user_id FROM observation_event_live_events").get()!.actor_user_id, "member");
});

test("claim failure limits: member 5/hour, 10/day; source 10/hour, 20/day; authentication required", async (t) => {
  const { env, sql, request, login } = setup(t);
  assert.equal((await handleClaimEventCheckin(request({ code: "ABCD2345" }), env)).status, 401);
  const cookie = login();
  for (let i = 0; i < 5; i++) assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, cookie), env)).status, 404);
  assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, cookie), env)).status, 429);
  sql.prepare("UPDATE event_checkin_rate_counters SET count=0 WHERE scope_kind LIKE '%hour'").run();
  for (let i = 0; i < 5; i++) assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, cookie), env)).status, 404);
  sql.prepare("UPDATE event_checkin_rate_counters SET count=0 WHERE scope_kind LIKE '%hour'").run();
  assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, cookie), env)).status, 429);
  sql.exec("DELETE FROM event_checkin_rate_counters");
  for (let i = 0; i < 10; i++) assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, login(`source-${i}`)), env)).status, 404);
  assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, login("extra")), env)).status, 429);
  sql.prepare("UPDATE event_checkin_rate_counters SET count=0 WHERE scope_kind LIKE '%hour'").run();
  for (let i = 10; i < 20; i++) assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, login(`source-${i}`)), env)).status, 404);
  sql.prepare("UPDATE event_checkin_rate_counters SET count=0 WHERE scope_kind LIKE '%hour'").run();
  assert.equal((await handleClaimEventCheckin(request({ code: "missing" }, login("day-extra")), env)).status, 429);
});

test("issuance limits and organizer/admin immediate stop", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  for (let i = 0; i < 20; i++) await issue();
  assert.equal((await handleEventDayCheckin(request(), env, "ev1")).status, 429);
  assert.equal((await handleWalkinStop(request({}, login()), env, "ev1")).status, 403);
  assert.equal((await handleWalkinStop(request({}, login("organizer")), env, "ev1")).status, 200);
  assert.equal((await handleEventDayCheckin(request({}, "", "192.0.2.99"), env, "ev1")).status, 403);
  assert.equal((await handleWalkinStop(request({ stopped: false, maxCount: 20 }, login("admin", 0, "admin")), env, "ev1")).status, 200);
  assert.equal((await handleEventDayCheckin(request({}, "", "192.0.2.99"), env, "ev1")).status, 429);
  sql.exec("DELETE FROM event_checkin_rate_counters; DELETE FROM event_checkin_controls;");
  // Exercise the all-events source cap independently of the per-event cap.
  sql.prepare("INSERT INTO event_checkin_rate_counters VALUES('issue_source_day',?,?,50)")
    .run(createHash("sha256").update("guest-issue-source:192.0.2.1").digest("hex"), new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10));
  assert.equal((await handleEventDayCheckin(request(), env, "ev1")).status, 429);
  sql.exec("DELETE FROM event_checkin_rate_counters");
  sql.prepare("INSERT INTO event_checkin_rate_counters VALUES('issue_event_day','ev1',?,300)")
    .run(new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10));
  assert.equal((await handleEventDayCheckin(request({}, "", "192.0.2.99"), env, "ev1")).status, 429);
});


test("library uses only checked-in participation, JST day and place; merges without an extra visit", async (t) => {
  const { env, sql, request, issue, login } = setup(t);
  const { data } = await issue();
  assert.equal((await handleClaimEventCheckin(request({ code: data.claimCode }, login()), env)).status, 200);
  sql.exec(`UPDATE observation_event_sessions SET started_at='2026-12-02T16:00:00Z', ended_at='2026-12-02T18:00:00Z';
    INSERT INTO observations VALUES('obs1','member','2026-12-02T16:30:00Z',NULL,'歩いた記録',NULL,NULL,'里山','private',0);
    CREATE TABLE civic_observation_contexts(visit_id TEXT, field_id TEXT);
    INSERT INTO civic_observation_contexts VALUES('obs1','p1');`);
  const merged = await loadUserLibraryV2Data(env, "member");
  assert.equal(merged.visits.length, 1);
  assert.equal(merged.visits[0]!.dateDay, "2026-12-03");
  assert.equal(merged.visits[0]!.eventParticipation?.sessionId, "ev1");
  assert.deepEqual(merged.visits[0]!.observationIds, ["obs1"]);
  sql.exec("UPDATE observation_event_participants SET checked_in_at=NULL, status='checked_in'; DELETE FROM observations;");
  assert.deepEqual((await loadUserLibraryV2Data(env, "member")).visits, []);
});

test("active Worker routes day check-in, reissue, claim and organizer stop", async (t) => {
  const { env, login } = setup(t);
  const { default: worker } = await import("./index");
  const call = (path: string, body: unknown = {}, cookie = "", method = "POST") => worker.fetch(new Request(`https://zukan.earth${path}`, {
    method, headers: { origin: "https://zukan.earth", "content-type": "application/json", cookie },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  }), env);
  assert.equal((await call("/api/v1/events/ev1/day-checkin", {}, "", "GET")).status, 405);
  const issued = await call("/api/v1/events/ev1/day-checkin");
  assert.equal(issued.status, 201);
  const cookie = issued.headers.get("set-cookie")!.split(";")[0]!;
  const reissued = await call("/api/v1/events/ev1/day-checkin/reissue-code", {}, cookie);
  assert.equal(reissued.status, 201);
  const { claimCode } = await reissued.json() as { claimCode: string };
  assert.equal((await call("/api/v1/event-checkins/claim", { code: claimCode }, login())).status, 200);
  assert.equal((await call("/api/v1/observation-events/ev1/walkin-stop", {}, login("organizer"))).status, 200);
});
