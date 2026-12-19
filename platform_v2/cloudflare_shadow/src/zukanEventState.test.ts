import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { eventCapacity, eventState, eventStateLabel, eventTiming, loadEventCore, normalizeEventStatus } from "./zukanEventUi";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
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
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

const migration = (name: string) => readFileSync(new URL(`../migrations/observations/${name}`, import.meta.url), "utf8");

test("eventState applies cancelled > postponed > deadline > full > open/ended priority", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const base = { startedAt: "2026-12-20T09:00:00+09:00", endedAt: "2026-12-20T12:00:00+09:00", participants: 10, capacity: 10, registrationDeadlineAt: "2026-12-09T00:00:00Z" };
  assert.equal(eventState({ ...base, eventStatus: "cancelled" }, now), "cancelled");
  assert.equal(eventState({ ...base, eventStatus: "postponed" }, now), "postponed");
  assert.equal(eventState({ ...base, eventStatus: "cancelled", startedAt: "2026-01-01T09:00:00+09:00" }, now), "cancelled");
  assert.equal(eventState({ ...base, eventStatus: "postponed", startedAt: "2026-01-01T09:00:00+09:00" }, now), "postponed");
  assert.equal(eventState({ ...base, eventStatus: "scheduled" }, now), "deadline");
  assert.equal(eventState({ ...base, registrationDeadlineAt: "2026-12-11T00:00:00Z" }, now), "full");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, eventStatus: "scheduled" }, now), "full");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, participants: 9 }, now), "open");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, capacity: null, participants: 999 }, now), "open");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, capacity: 10, participants: null }, now), "open");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, startedAt: "2026-12-01T09:00:00+09:00", endedAt: "2026-12-01T12:00:00+09:00", participants: 0 }, now), "ended");
  assert.equal(eventState({ ...base, registrationDeadlineAt: null, startedAt: "2026-12-01T09:00:00+09:00", endedAt: "2026-12-01T12:00:00+09:00", participants: 10 }, now), "full");
  assert.equal(eventState({ ...base, registrationDeadlineAt: "2026-12-10T00:00:00Z" }, now), "deadline");
});

test("eventState treats a missing deadline as open until the event starts", () => {
  const now = new Date("2026-12-10T03:00:00Z");
  assert.equal(eventState({ startedAt: "2026-12-10T08:00:00+09:00", endedAt: null, registrationDeadlineAt: null }, now), "open");
  assert.equal(eventState({ startedAt: "2026-12-12T08:00:00+09:00", endedAt: null, registrationDeadlineAt: null }, now), "open");
  assert.equal(eventState({ startedAt: "2026-12-10T08:00:00+09:00", endedAt: "2026-12-10T12:00:00+09:00", registrationDeadlineAt: "2026-12-10T02:00:00Z" }, now), "deadline");
  assert.equal(eventState({ startedAt: "2026-12-10T08:00:00+09:00", endedAt: "2026-12-10T12:00:00+09:00", registrationDeadlineAt: "2026-12-11T02:00:00Z" }, now), "open");
  assert.equal(eventTiming({ startedAt: "2026-12-10T08:00:00+09:00", endedAt: null }, "ja", now).phase, "today");
});

test("event state helpers normalize stored values, capacity and labels", () => {
  assert.equal(normalizeEventStatus(undefined), "scheduled");
  assert.equal(normalizeEventStatus("normal"), "scheduled");
  assert.equal(normalizeEventStatus("cancelled"), "cancelled");
  assert.equal(normalizeEventStatus("postponed"), "postponed");
  assert.equal(normalizeEventStatus("中止"), "cancelled");
  assert.equal(normalizeEventStatus("延期"), "postponed");
  assert.equal(eventCapacity({ capacity: 12 }), 12);
  assert.equal(eventCapacity({ public_page: { capacity: 8 }, capacity: 12 }), 8);
  assert.equal(eventCapacity({ capacity: 0 }), null);
  assert.equal(eventCapacity({ capacity: 1.5 }), null);
  assert.equal(eventCapacity({}), null);
  assert.equal(eventStateLabel("cancelled", "ja"), "中止");
  assert.equal(eventStateLabel("postponed", "ja"), "延期");
  assert.equal(eventStateLabel("deadline", "ja"), "締切");
  assert.equal(eventStateLabel("full", "ja"), "定員到達");
  assert.equal(eventStateLabel("open", "ja"), "募集中");
  assert.equal(eventStateLabel("ended", "ja"), "終了");
  assert.equal(eventStateLabel("cancelled", "en"), "Cancelled");
  assert.equal(eventStateLabel("full", "en"), "Full");
});

test("migration 0155 adds state columns without touching existing rows", () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(migration("0019_observation_event_core.sql"));
    sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at) VALUES (?,?,?,?)")
      .run("legacy-1", "以前の行事", "org", "2026-12-20T09:00:00+09:00");
    sqlite.exec(migration("0155_observation_event_states.sql"));
    const row = sqlite.prepare("SELECT registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at FROM observation_event_sessions WHERE session_id = 'legacy-1'").get() as Record<string, unknown>;
    assert.deepEqual({ ...row }, { registration_deadline_at: null, event_status: "scheduled", rescheduled_started_at: null, rescheduled_ended_at: null });
  } finally {
    sqlite.close();
  }
});

test("loadEventCore reads state columns, defaults for legacy schemas and party-size participants", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(migration("0019_observation_event_core.sql"));
  sqlite.exec(migration("0120_event_participant_party_size.sql"));
  sqlite.exec(migration("0155_observation_event_states.sql"));
  sqlite.exec(`
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT);
    CREATE TABLE user_observation_fields (field_id TEXT PRIMARY KEY, name TEXT, deleted_at TEXT);
  `);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, ended_at, config_json, registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run("state-1", "締切付き観察会", "org", "2099-01-01T09:00:00+09:00", "2099-01-01T12:00:00+09:00", JSON.stringify({ capacity: 4 }), "2020-01-01T00:00:00Z", "postponed", "2099-02-01T09:00:00+09:00", "2099-02-01T12:00:00+09:00");
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, ended_at, config_json, registration_deadline_at, event_status) VALUES (?,?,?,?,?,?,?,?)")
    .run("state-2", "定員ちょうど", "org", "2099-01-01T09:00:00+09:00", null, JSON.stringify({ public_page: { capacity: 3 } }), null, "scheduled");
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, role, status, party_size) VALUES (?,?,?,?,?)")
    .run("p1", "state-2", "participant", "registered", 1);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, role, status, party_size) VALUES (?,?,?,?,?)")
    .run("p2", "state-2", "participant", "registered", 2);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, role, status, party_size) VALUES (?,?,?,?,?)")
    .run("p3", "state-2", "organizer", "registered", 5);
  const db = sqliteObsDb(sqlite);
  const postponed = await loadEventCore(db, "state-1");
  assert.equal(postponed?.eventStatus, "postponed");
  assert.equal(postponed?.registrationDeadlineAt, "2020-01-01T00:00:00Z");
  assert.equal(postponed?.rescheduledStartedAt, "2099-02-01T09:00:00+09:00");
  assert.equal(postponed?.rescheduledEndedAt, "2099-02-01T12:00:00+09:00");
  assert.equal(postponed?.capacity, 4);
  assert.equal(postponed?.state, "postponed");
  const full = await loadEventCore(db, "state-2");
  assert.equal(full?.participants, 3);
  assert.equal(full?.state, "full");

  const legacy = new DatabaseSync(":memory:");
  t.after(() => legacy.close());
  legacy.exec(`
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT, organizer_user_id TEXT, started_at TEXT, ended_at TEXT, config_json TEXT);
    CREATE TABLE observation_event_participants (participant_id TEXT PRIMARY KEY, session_id TEXT, role TEXT, status TEXT, party_size INTEGER DEFAULT 1);
  `);
  legacy.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?)")
    .run("legacy-2", "旧表行事", "org", "2099-01-01T09:00:00+09:00", "{}");
  const legacyCore = await loadEventCore(sqliteObsDb(legacy), "legacy-2");
  assert.equal(legacyCore?.eventStatus, "scheduled");
  assert.equal(legacyCore?.registrationDeadlineAt, null);
  assert.equal(legacyCore?.state, "open");
});
