import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { handleEventsPortalV2 } from "./eventsPortalV2";
import { loadRegionEventShelfV2 } from "./externalAggregation/regionShelf";
import { handleEventDayCheckin, isEventWalkinCheckinWindowOpen } from "./eventWalkinCheckin";
import { applyToObservationEvent } from "./programs/pages";
import { checkinObservationEvent } from "./programs/sessions";
import { handleConfirmEventParticipation } from "./zukanEventConfirmAndJoined";
import { eventParticipationBlock, eventState, eventStateLabel, normalizeEventStatus } from "./zukanEventUi";
import { loadEventsV2List, handleEventsV2List } from "./zukanEventsV2";
import { handleNearbyEventsApi, handleNearbyEventsPageRoute } from "./zukanEventsNearbyAndDetails";

function sqliteDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  const prepare = (query: string, values: unknown[] = []) => {
    const statement = {
      bind: (...args: unknown[]) => prepare(query, args),
      first: async <T>() => ((sqlite.prepare(query).get(...(values as SQLInputValue[])) as T | undefined) ?? null),
      all: async <T>() => ({ results: sqlite.prepare(query).all(...(values as SQLInputValue[])) as T[] }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...(values as SQLInputValue[])).changes) } }),
    };
    return statement;
  };
  return {
    prepare: (query: string) => prepare(query),
    batch: async (statements: Array<{ run: () => Promise<unknown> }>) => {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as Env["OBS_DB"];
}

const migration = (name: string) => readFileSync(new URL(`../migrations/observations/${name}`, import.meta.url), "utf8");

function stateTestDb(t: test.TestContext, migrations: string[]): { sqlite: DatabaseSync; db: Env["OBS_DB"] } {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of migrations) sqlite.exec(migration(name));
  return { sqlite, db: sqliteDb(sqlite) };
}

function insertSession(sqlite: DatabaseSync, event: {
  id: string; code: string; status?: string; startedAt?: string; endedAt?: string | null; deadline?: string | null;
  rescheduledStartedAt?: string | null; rescheduledEndedAt?: string | null; config?: Record<string, unknown>;
}) {
  const now = Date.now();
  sqlite.prepare(
    `INSERT INTO observation_event_sessions (
       session_id, event_code, title, organizer_user_id, plan, started_at, ended_at, config_json,
       registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    event.id,
    event.code,
    `行事 ${event.id}`,
    "org-1",
    "public",
    event.startedAt ?? new Date(now - 3600_000).toISOString(),
    event.endedAt === undefined ? new Date(now + 3600_000).toISOString() : event.endedAt,
    JSON.stringify(event.config ?? {}),
    event.deadline ?? null,
    event.status ?? "scheduled",
    event.rescheduledStartedAt ?? null,
    event.rescheduledEndedAt ?? null
  );
}

function participantCount(sqlite: DatabaseSync, sessionId: string): number {
  return Number((sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants WHERE session_id = ?").get(sessionId) as { n: number }).n);
}

test("F3: deadlines are interpreted as JST dates independent of runtime timezone, invalid values fail closed", () => {
  const startedAt = "2027-01-10T09:00:00+09:00";
  const endedAt = "2027-01-10T12:00:00+09:00";
  const at = (iso: string) => new Date(iso);

  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20" }, at("2026-12-20T00:00:00Z")), "open");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20" }, at("2026-12-20T14:59:59Z")), "open");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20" }, at("2026-12-20T15:00:00Z")), "deadline");

  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20T23:59:00" }, at("2026-12-20T14:58:00Z")), "open");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20T23:59:00" }, at("2026-12-20T14:59:00Z")), "deadline");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20 23:59:00" }, at("2026-12-20T14:59:00Z")), "deadline");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-21T00:00:00+09:00" }, at("2026-12-20T14:59:59Z")), "open");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-21T00:00:00+09:00" }, at("2026-12-20T15:00:00Z")), "deadline");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20T15:00:00Z" }, at("2026-12-20T14:59:59Z")), "open");
  assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: "2026-12-20T15:00:00Z" }, at("2026-12-20T15:00:00Z")), "deadline");

  for (const invalid of ["not-a-date", "2026-02-30", "2026-13-01", "2026-12-20T25:00:00", " "]) {
    assert.equal(eventState({ startedAt, endedAt, registrationDeadlineAt: invalid }, at("2026-12-01T00:00:00Z")), "deadline", invalid);
  }
});

test("F4: unexpected event_status values are normalized and fail closed, legacy config cancellation is respected", async (t) => {
  assert.equal(normalizeEventStatus(" CANCELLED "), "cancelled");
  assert.equal(normalizeEventStatus(" Postponed "), "postponed");
  assert.equal(normalizeEventStatus("Scheduled"), "scheduled");
  assert.equal(normalizeEventStatus("unexpected"), "unknown");

  const now = new Date("2026-12-10T00:00:00Z");
  const startedAt = "2027-01-10T09:00:00+09:00";
  const endedAt = "2027-01-10T12:00:00+09:00";
  assert.equal(eventState({ startedAt, endedAt, eventStatus: "unexpected" }, now), "unavailable");
  assert.notEqual(eventState({ startedAt, endedAt, eventStatus: "unexpected" }, now), "open");
  assert.equal(eventParticipationBlock({ startedAt, endedAt, eventStatus: "unexpected" }, now), "event_unavailable");
  assert.equal(eventStateLabel("unavailable", "ja"), "受付停止");
  assert.equal(eventState({ startedAt, endedAt, eventStatus: "scheduled", config: { cancelled: true } }, now), "cancelled");
  assert.equal(eventState({ startedAt, endedAt, eventStatus: "scheduled", config: { state: "CANCELLED " } }, now), "cancelled");
  assert.equal(eventState({ startedAt, endedAt, eventStatus: "scheduled", config: { cancelled: true } }, now), "cancelled");

  const { sqlite, db } = stateTestDb(t, ["0019_observation_event_core.sql", "0108_event_walkin_checkin.sql", "0120_event_participant_party_size.sql", "0155_observation_event_states.sql"]);
  const env = { OBS_DB: db, CORE_DB: db, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "true" } as unknown as Env;
  insertSession(sqlite, { id: "ev-unknown", code: "FIX-UNKNOWN", status: "unexpected" });
  insertSession(sqlite, { id: "ev-legacy-cancel", code: "FIX-LEGACY", status: "scheduled", config: { cancelled: true } });
  const confirm = (id: string, userId: string) => handleConfirmEventParticipation(
    id,
    new Request(`https://zukan.earth/api/v1/events/${id}/confirm`, { method: "POST" }),
    { userId, displayName: userId, banned: false },
    db
  );
  const unknown = await confirm("ev-unknown", "u-unknown");
  assert.equal(unknown.status, 409);
  assert.deepEqual(await unknown.json(), { ok: false, error: "event_unavailable" });
  const legacy = await confirm("ev-legacy-cancel", "u-legacy");
  assert.equal(legacy.status, 409);
  assert.deepEqual(await legacy.json(), { ok: false, error: "event_cancelled" });
  assert.equal(participantCount(sqlite, "ev-unknown"), 0);
  assert.equal(participantCount(sqlite, "ev-legacy-cancel"), 0);
});

test("F1: checkin, application, day-checkin and confirm all reject new cancelled/postponed/deadline states without creating rows", async (t) => {
  const { sqlite, db } = stateTestDb(t, ["0019_observation_event_core.sql", "0108_event_walkin_checkin.sql", "0120_event_participant_party_size.sql", "0155_observation_event_states.sql"]);
  const env = { OBS_DB: db, CORE_DB: db, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "true", OBSERVATION_EVENT_APPLICATION_CODES: "FIX-CANCELLED,FIX-POSTPONED,FIX-DEADLINE" } as unknown as Env;
  const events = [
    { id: "ev-cancelled", code: "FIX-CANCELLED", status: "cancelled", deadline: null },
    { id: "ev-postponed", code: "FIX-POSTPONED", status: "postponed", deadline: null },
    { id: "ev-deadline", code: "FIX-DEADLINE", status: "scheduled", deadline: "2020-01-01T00:00:00Z" },
  ];
  for (const event of events) insertSession(sqlite, event);
  const sameOrigin = (url: string) => new Request(url, { method: "POST", headers: { origin: "https://zukan.earth", "content-type": "application/json" }, body: "{}" });

  for (const event of events) {
    const checkin = await checkinObservationEvent(sameOrigin(`https://zukan.earth/api/v1/observation-events/${event.id}/checkin`), env, event.id);
    assert.equal(checkin.status, 409, `checkin ${event.id}`);
    const application = await applyToObservationEvent(sameOrigin(`https://zukan.earth/api/v1/observation-events/${event.id}/application`), env, event.id);
    assert.equal(application.status, 409, `application ${event.id}`);
    const day = await handleEventDayCheckin(sameOrigin(`https://zukan.earth/api/v1/events/${event.id}/day-checkin`), env, event.id);
    assert.equal(day.status, 409, `day-checkin ${event.id}`);
    const confirm = await handleConfirmEventParticipation(event.id, sameOrigin(`https://zukan.earth/api/v1/events/${event.id}/confirm`), { userId: "u-blocked", displayName: "u", banned: false }, db);
    assert.equal(confirm.status, 409, `confirm ${event.id}`);
    assert.equal(participantCount(sqlite, event.id), 0, `no participant row ${event.id}`);
  }
  assert.equal(isEventWalkinCheckinWindowOpen({
    startedAt: new Date(Date.now() - 3600_000).toISOString(),
    endedAt: new Date(Date.now() + 3600_000).toISOString(),
    eventStatus: "CANCELLED",
    config: {},
  }), false);
});

test("F2: rescheduled dates drive regional shelf, portal, list classification/sort/display and nearby sort", async (t) => {
  const now = new Date("2026-12-10T03:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const rescheduledStart = "2027-02-14T09:00:00+09:00";
  const rescheduledEnd = "2027-02-14T12:00:00+09:00";

  {
    const { db, sqlite } = migratedDb();
    t.after(() => sqlite.close());
    sqlite.exec("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES ('zp-1','佐鳴湖公園','佐鳴湖公園','中央区','park','published','浜松市')");
    sqlite.prepare(
      `INSERT INTO observation_event_sessions (
         session_id, event_code, title, organizer_user_id, started_at, ended_at, field_id, config_json,
         registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run("zk-moved", "ZK-MOVED", "延期の観察会", "org", "2026-12-01T09:00:00+09:00", "2026-12-01T12:00:00+09:00", "zp-1", "{}", null, "postponed", rescheduledStart, rescheduledEnd);
    const shelf = await loadRegionEventShelfV2(db, "浜松市", now);
    const moved = shelf.items.find((item) => item.id === "zk-moved");
    assert.ok(moved, "postponed event remains on the shelf after the original date");
    assert.equal(moved.starts_at, rescheduledStart);
    assert.equal(moved.ends_at, rescheduledEnd);
    assert.equal(moved.event_state, "postponed");

    const portal = await handleEventsPortalV2({
      method: "GET",
      url: new URL("https://zukan.earth/ja/community/events?view=all"),
      lang: "ja",
      session: null,
      db,
      deps: {},
      extDetail: false,
      isProduction: false,
      now,
    });
    assert.equal(portal.status, 200);
    const html = await portal.text();
    const article = html.match(/<article class="ep-card"[^>]*data-event-id="zk-moved"[\s\S]*?<\/article>/)?.[0] ?? "";
    assert.ok(article, "postponed event appears in the portal");
    assert.match(article, /2月14日/);
    assert.doesNotMatch(article, /12月1日/);
  }

  {
    const { sqlite, db } = stateTestDb(t, ["0019_observation_event_core.sql", "0108_event_walkin_checkin.sql", "0120_event_participant_party_size.sql", "0155_observation_event_states.sql"]);
    sqlite.prepare(
      `INSERT INTO observation_event_sessions (
         session_id, event_code, title, organizer_user_id, started_at, ended_at, config_json,
         registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run("list-moved", "LIST-MOVED", "延期の行事", "org", "2026-12-01T09:00:00+09:00", "2026-12-01T12:00:00+09:00", "{}", null, "postponed", rescheduledStart, rescheduledEnd);
    sqlite.prepare(
      `INSERT INTO observation_event_sessions (
         session_id, event_code, title, organizer_user_id, started_at, ended_at, config_json,
         registration_deadline_at, event_status, rescheduled_started_at, rescheduled_ended_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run("list-normal", "LIST-NORMAL", "通常の行事", "org", "2027-01-05T09:00:00+09:00", "2027-01-05T12:00:00+09:00", "{}", null, "scheduled", null, null);

    const list = await loadEventsV2List(db, { lat: null, lng: null, viewerUserId: null, lang: "ja", now });
    assert.equal(list.recent.some((item) => item.sessionId === "list-moved"), false);
    assert.deepEqual(list.upcoming.map((item) => item.sessionId), ["list-normal", "list-moved"]);
    assert.equal(list.upcoming.find((item) => item.sessionId === "list-moved")?.phase, "upcoming");
    const html = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", null, db)).text();
    const row = html.match(/<a class="ze-row"[^>]*data-event-row="list-moved"[\s\S]*?<\/a>/)?.[0] ?? "";
    assert.ok(row);
    assert.match(row, /data-event-state="postponed"/);
    assert.match(row, /<small>2月<\/small><b>14<\/b>/);
    assert.match(row, /延期後の日程 2月14日/);

    const nearby = await handleNearbyEventsApi(new URL("https://zukan.earth/api/v1/events/nearby"), db);
    const body = await nearby.json() as { events: Array<{ sessionId: string; startedAt: string }> };
    const ids = body.events.map((event) => event.sessionId);
    assert.ok(ids.indexOf("list-moved") < ids.indexOf("list-normal"), `nearby sorts by rescheduled date: ${ids.join(",")}`);
    const page = await (await handleNearbyEventsPageRoute(new URL("https://zukan.earth/ja/events/nearby"), "ja", null, db)).text();
    const nearbyRow = page.match(/<a class="ze-row"[^>]*data-event-row="list-moved"[\s\S]*?<\/a>/)?.[0] ?? "";
    assert.match(nearbyRow, /2月14日/);
    assert.match(nearbyRow, /延期後の日程/);
  }
});

test("F7: regional shelf participant counts stay under the D1 bind limit and fail closed when the count query fails", async (t) => {
  const now = new Date("2026-12-10T03:00:00Z");
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.exec("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES ('zp-1','佐鳴湖公園','佐鳴湖公園','中央区','park','published','浜松市')");
  const insert = sqlite.prepare(
    `INSERT INTO observation_event_sessions (
       session_id, event_code, title, organizer_user_id, started_at, ended_at, field_id, config_json
     ) VALUES (?,?,?,?,?,?,?,?)`
  );
  for (let i = 0; i < 120; i++) {
    insert.run(`bulk-${i}`, `BULK-${i}`, `行事${i}`, "org", "2027-01-10T09:00:00+09:00", "2027-01-10T12:00:00+09:00", "zp-1", JSON.stringify(i === 0 ? { capacity: 1 } : {}));
  }
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, role, status, party_size) VALUES (?,?,?,?,?,?)")
    .run("bulk-p1", "bulk-0", "u1", "participant", "registered", 1);
  const limited = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          if (values.length > 100) throw new Error("D1 max 100 bound parameters exceeded");
          return db.prepare(sql).bind(...values);
        },
      };
    },
  } as unknown as Parameters<typeof loadRegionEventShelfV2>[0];
  const shelf = await loadRegionEventShelfV2(limited, "浜松市", now, { candidateLimit: 300 });
  assert.equal(shelf.items.length, 120);
  assert.equal(shelf.items.find((item) => item.id === "bulk-0")?.event_state, "full");

  const failing = {
    prepare(sql: string) {
      if (/FROM observation_event_participants/u.test(sql)) throw new Error("participant query failed");
      return db.prepare(sql);
    },
  } as unknown as Parameters<typeof loadRegionEventShelfV2>[0];
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at, field_id, config_json) VALUES (?,?,?,?,?,?,?,?)")
    .run("cap-safe", "CAP-SAFE", "定員あり", "org", "2027-02-10T09:00:00+09:00", "2027-02-10T12:00:00+09:00", "zp-1", JSON.stringify({ capacity: 5 }));
  const failedShelf = await loadRegionEventShelfV2(failing, "浜松市", now, { candidateLimit: 300 });
  const safe = failedShelf.items.find((item) => item.id === "cap-safe");
  assert.equal(safe?.event_state, "full", "participant count failure is treated as capacity reached");
  assert.equal(failedShelf.items.find((item) => item.id === "bulk-1")?.event_state, "open", "events without capacity are not marked full");
});
