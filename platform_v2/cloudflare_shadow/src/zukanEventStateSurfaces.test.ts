import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleEventDetailsRoute, handleNearbyEventsApi, handleNearbyEventsPageRoute } from "./zukanEventsNearbyAndDetails";
import { handleConfirmEventParticipation } from "./zukanEventConfirmAndJoined";
import { handleEventsV2Detail, handleEventsV2List, loadEventsV2Event, loadEventsV2List } from "./zukanEventsV2";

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
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

const migrations = ["0019_observation_event_core.sql", "0120_event_participant_party_size.sql", "0155_observation_event_states.sql"];
const migration = (name: string) => readFileSync(new URL(`../migrations/observations/${name}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-10T00:00:00Z");
const UPCOMING_START = "2027-01-10T09:00:00+09:00";
const UPCOMING_END = "2027-01-10T12:00:00+09:00";

type EventFixture = {
  id: string;
  title: string;
  code: string;
  startedAt?: string;
  endedAt?: string | null;
  config?: Record<string, unknown>;
  deadline?: string | null;
  status?: string;
  rescheduledStartedAt?: string | null;
  rescheduledEndedAt?: string | null;
};

function insertEvent(sqlite: DatabaseSync, fixture: EventFixture) {
  sqlite.prepare(
    `INSERT INTO observation_event_sessions (
       session_id, event_code, title, organizer_user_id, location_lat, location_lng,
       started_at, ended_at, config_json, registration_deadline_at, event_status,
       rescheduled_started_at, rescheduled_ended_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    fixture.id,
    fixture.code,
    fixture.title,
    "org-1",
    34.7,
    137.7,
    fixture.startedAt ?? UPCOMING_START,
    fixture.endedAt === undefined ? UPCOMING_END : fixture.endedAt,
    JSON.stringify(fixture.config ?? {}),
    fixture.deadline ?? null,
    fixture.status ?? "scheduled",
    fixture.rescheduledStartedAt ?? null,
    fixture.rescheduledEndedAt ?? null
  );
}

function insertParticipant(sqlite: DatabaseSync, id: string, sessionId: string, partySize: number, opts: { role?: string; status?: string } = {}) {
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, role, status, party_size) VALUES (?,?,?,?,?,?)")
    .run(id, sessionId, `user-${id}`, opts.role ?? "participant", opts.status ?? "registered", partySize);
}

function setupFixture(t: test.TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of migrations) sqlite.exec(migration(name));
  insertEvent(sqlite, { id: "open-1", code: "ES-001", title: "定員に満たない観察会", config: { capacity: 3 } });
  insertEvent(sqlite, { id: "full-1", code: "ES-002", title: "定員ちょうどの観察会", config: { public_page: { capacity: 2 } } });
  insertEvent(sqlite, { id: "cap-none", code: "ES-003", title: "定員のない観察会" });
  insertEvent(sqlite, { id: "deadline-before", code: "ES-004", title: "締切前の観察会", deadline: "2026-12-15T00:00:00Z" });
  insertEvent(sqlite, { id: "deadline-after", code: "ES-005", title: "締切後の観察会", deadline: "2026-12-05T00:00:00Z" });
  insertEvent(sqlite, { id: "cancelled-1", code: "ES-006", title: "中止になった観察会", status: "cancelled", config: { capacity: 1 }, deadline: "2026-12-05T00:00:00Z" });
  insertEvent(sqlite, {
    id: "postponed-1",
    code: "ES-007",
    title: "延期になった観察会",
    status: "postponed",
    deadline: "2026-12-05T00:00:00Z",
    rescheduledStartedAt: "2027-02-14T09:00:00+09:00",
    rescheduledEndedAt: "2027-02-14T12:00:00+09:00",
  });
  insertEvent(sqlite, {
    id: "ended-1",
    code: "ES-008",
    title: "終わった観察会",
    startedAt: "2026-12-01T09:00:00+09:00",
    endedAt: "2026-12-01T12:00:00+09:00",
  });
  insertParticipant(sqlite, "open-p1", "open-1", 1);
  insertParticipant(sqlite, "open-p2", "open-1", 1);
  insertParticipant(sqlite, "open-org", "open-1", 5, { role: "organizer" });
  insertParticipant(sqlite, "open-cancel", "open-1", 5, { status: "cancelled" });
  insertParticipant(sqlite, "full-p1", "full-1", 1);
  insertParticipant(sqlite, "full-p2", "full-1", 1);
  insertParticipant(sqlite, "none-p1", "cap-none", 2);
  insertParticipant(sqlite, "none-p2", "cap-none", 2);
  insertParticipant(sqlite, "cancel-p1", "cancelled-1", 3);
  insertParticipant(sqlite, "postpone-p1", "postponed-1", 1);
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("event state is available on list and detail data with the required boundaries", async (t) => {
  const { db } = setupFixture(t);
  const list = await loadEventsV2List(db, { lat: null, lng: null, viewerUserId: null, lang: "ja", now: NOW });
  const byId = new Map([...list.upcoming, ...list.recent].map((item) => [item.sessionId, item]));
  assert.equal(byId.get("open-1")?.state, "open");
  assert.equal(byId.get("full-1")?.state, "full");
  assert.equal(byId.get("cap-none")?.state, "open");
  assert.equal(byId.get("deadline-before")?.state, "open");
  assert.equal(byId.get("deadline-after")?.state, "deadline");
  assert.equal(byId.get("cancelled-1")?.state, "cancelled");
  assert.equal(byId.get("postponed-1")?.state, "postponed");
  assert.equal(byId.get("ended-1")?.state, "ended");
  assert.equal(byId.get("open-1")?.participants, 2);
  assert.equal(byId.get("full-1")?.participants, 2);
  assert.equal(byId.get("full-1")?.capacity, 2);
  assert.equal(byId.get("cap-none")?.capacity, null);

  for (const [id, state] of [
    ["open-1", "open"],
    ["full-1", "full"],
    ["cap-none", "open"],
    ["deadline-before", "open"],
    ["deadline-after", "deadline"],
    ["cancelled-1", "cancelled"],
    ["postponed-1", "postponed"],
    ["ended-1", "ended"],
  ] as const) {
    assert.equal((await loadEventsV2Event(db, id, NOW))?.state, state, id);
  }
});

test("event list and detail show cancelled, postponed, deadline and full states", async (t) => {
  const { db } = setupFixture(t);
  const listHtml = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", null, db)).text();
  for (const [id, state, label] of [
    ["cancelled-1", "cancelled", "中止"],
    ["postponed-1", "postponed", "延期"],
    ["deadline-after", "deadline", "締切"],
    ["full-1", "full", "定員到達"],
  ] as const) {
    const row = listHtml.match(new RegExp(`<a class="ze-row"[^>]*data-event-row="${id}"[^>]*>[\\s\\S]*?</a>`))?.[0] ?? "";
    assert.ok(row, id);
    assert.match(row, new RegExp(`data-event-state="${state}"`));
    assert.match(row, new RegExp(`data-event-state-chip="${state}"[^>]*>${label}`));
  }
  assert.match(listHtml, /延期後の日程 2月14日/);

  const openDetail = await (await handleEventsV2Detail("open-1", "ja", null, db)).text();
  assert.match(openDetail, /data-event-state="open"/);
  assert.match(openDetail, /参加を受け付けています/);
  assert.match(openDetail, /data-event-cta="join"/);
  assert.doesNotMatch(openDetail, /data-event-state-chip|data-event-state-note/);

  const deadlineBeforeDetail = await (await handleEventsV2Detail("deadline-before", "ja", null, db)).text();
  assert.match(deadlineBeforeDetail, /data-event-state="open"/);
  assert.match(deadlineBeforeDetail, /申込締切/);
  assert.match(deadlineBeforeDetail, /12月15日/);
  assert.match(deadlineBeforeDetail, /data-event-cta="join"/);

  const deadlineAfterDetail = await (await handleEventsV2Detail("deadline-after", "ja", null, db)).text();
  assert.match(deadlineAfterDetail, /data-event-state="deadline"/);
  assert.match(deadlineAfterDetail, /data-event-state-note="deadline">締切/);
  assert.match(deadlineAfterDetail, /<span class="ze-chip">締切<\/span>/);
  assert.doesNotMatch(deadlineAfterDetail, /data-event-cta="join"/);

  const cancelledDetail = await (await handleEventsV2Detail("cancelled-1", "ja", null, db)).text();
  assert.match(cancelledDetail, /data-event-state="cancelled"/);
  assert.match(cancelledDetail, /data-event-state-note="cancelled">中止/);
  assert.match(cancelledDetail, /<span class="ze-chip">中止<\/span>/);
  assert.doesNotMatch(cancelledDetail, /data-event-cta="join"/);

  const postponedDetail = await (await handleEventsV2Detail("postponed-1", "ja", null, db)).text();
  assert.match(postponedDetail, /data-event-state="postponed"/);
  assert.match(postponedDetail, /data-event-state-note="postponed">延期/);
  assert.match(postponedDetail, /<span class="ze-chip">延期<\/span>/);
  assert.match(postponedDetail, /延期後の日時/);
  assert.match(postponedDetail, /2月14日/);
  assert.doesNotMatch(postponedDetail, /data-event-cta="join"/);

  const fullDetail = await (await handleEventsV2Detail("full-1", "ja", null, db)).text();
  assert.match(fullDetail, /data-event-state="full"/);
  assert.match(fullDetail, /data-event-state-note="full">定員到達/);
  assert.match(fullDetail, /<span class="ze-chip">定員到達<\/span>/);
  assert.match(fullDetail, /2人が参加します（定員2人）/);
  assert.doesNotMatch(fullDetail, /data-event-cta="join"/);

  const english = await (await handleEventsV2Detail("cancelled-1", "en", null, db)).text();
  assert.match(english, /<span class="ze-chip">Cancelled<\/span>/);
  assert.match(english, /data-event-state-note="cancelled">Cancelled/);
  assert.doesNotMatch(english, /data-event-state-note="cancelled">中止/);
});

test("events with no stored state keep the existing open and ended display", async (t) => {
  const { db } = setupFixture(t);
  const detailOpen = await (await handleEventsV2Detail("open-1", "ja", null, db)).text();
  assert.match(detailOpen, /<span class="ze-chip">参加を受け付けています<\/span>/);
  assert.match(detailOpen, /data-event-cta="join"[^>]*>参加する/);
  for (const label of ["中止", "延期", "締切", "定員到達"]) assert.doesNotMatch(detailOpen, new RegExp(`>${label}<`));

  const detailEnded = await (await handleEventsV2Detail("ended-1", "ja", null, db)).text();
  assert.match(detailEnded, /data-event-state="ended"/);
  assert.match(detailEnded, /<span class="ze-chip">終わりました 12月1日（火）<\/span>/);
  assert.doesNotMatch(detailEnded, /data-event-state-chip|data-event-state-note/);

  const listHtml = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", null, db)).text();
  const openRow = listHtml.match(/<a class="ze-row"[^>]*data-event-row="open-1"[\s\S]*?<\/a>/)?.[0] ?? "";
  assert.match(openRow, /data-event-state="open"/);
  assert.doesNotMatch(openRow, /data-event-state-chip|中止|延期|締切|定員到達/);
  const endedRow = listHtml.match(/<a class="ze-row"[^>]*data-event-row="ended-1"[\s\S]*?<\/a>/)?.[0] ?? "";
  assert.match(endedRow, /data-event-state="ended"/);
  assert.doesNotMatch(endedRow, /data-event-state-chip|中止|延期|締切|定員到達/);
});

test("nearby API, nearby page and details page expose the composed state", async (t) => {
  const { db } = setupFixture(t);
  const api = await handleNearbyEventsApi(new URL("https://zukan.earth/api/v1/events/nearby?lat=34.7&lng=137.7"), db);
  assert.equal(api.status, 200);
  const body = await api.json() as { events: Array<{ sessionId: string; state: string; participants: number; capacity: number | null }> };
  const byId = new Map(body.events.map((event) => [event.sessionId, event]));
  assert.equal(byId.get("open-1")?.state, "open");
  assert.equal(byId.get("full-1")?.state, "full");
  assert.equal(byId.get("deadline-after")?.state, "deadline");
  assert.equal(byId.get("cancelled-1")?.state, "cancelled");
  assert.equal(byId.get("postponed-1")?.state, "postponed");
  assert.equal(byId.get("ended-1")?.state, "ended");

  const page = await (await handleNearbyEventsPageRoute(new URL("https://zukan.earth/ja/events/nearby"), "ja", null, db)).text();
  for (const [id, state, label] of [
    ["cancelled-1", "cancelled", "中止"],
    ["postponed-1", "postponed", "延期"],
    ["deadline-after", "deadline", "締切"],
    ["full-1", "full", "定員到達"],
  ] as const) {
    const row = page.match(new RegExp(`<a class="ze-row"[^>]*data-event-row="${id}"[\\s\\S]*?</a>`))?.[0] ?? "";
    assert.match(row, new RegExp(`data-event-state="${state}"`), id);
    assert.match(row, new RegExp(`data-event-state-chip="${state}"[^>]*>${label}`), id);
  }
  assert.match(page, /延期後の日程 2月14日/);

  const cancelled = await (await handleEventDetailsRoute("cancelled-1", "ja", null, db)).text();
  assert.match(cancelled, /data-event-state="cancelled"/);
  assert.match(cancelled, /data-event-state-note="cancelled">中止/);
  assert.doesNotMatch(cancelled, /\/events\/cancelled-1\/confirm/);

  const full = await (await handleEventDetailsRoute("full-1", "ja", null, db)).text();
  assert.match(full, /data-event-state="full"/);
  assert.match(full, /data-event-state-note="full">定員到達/);
  assert.doesNotMatch(full, /\/events\/full-1\/confirm/);

  const open = await (await handleEventDetailsRoute("open-1", "ja", null, db)).text();
  assert.match(open, /data-event-state="open"/);
  assert.match(open, /\/events\/open-1\/confirm/);
  assert.doesNotMatch(open, /除data-event-state-note/);
});

test("confirm API refuses cancelled, postponed and deadline states while capacity exact boundary stays enforced", async (t) => {
  const { sqlite, db } = setupFixture(t);
  const confirm = (id: string, userId: string, body?: unknown) =>
    handleConfirmEventParticipation(
      id,
      new Request(`https://zukan.earth/api/v1/events/${id}/confirm`, {
        method: "POST",
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      }),
      { userId, displayName: userId, banned: false },
      db
    );

  const cancelled = await confirm("cancelled-1", "new-user-1");
  assert.equal(cancelled.status, 409);
  assert.deepEqual(await cancelled.json(), { ok: false, error: "event_cancelled" });
  const postponed = await confirm("postponed-1", "new-user-2");
  assert.equal(postponed.status, 409);
  assert.deepEqual(await postponed.json(), { ok: false, error: "event_postponed" });
  const deadline = await confirm("deadline-after", "new-user-3");
  assert.equal(deadline.status, 409);
  assert.deepEqual(await deadline.json(), { ok: false, error: "event_registration_closed" });

  const open = await confirm("open-1", "new-user-4", { partySize: 1 });
  assert.equal(open.status, 200);
  const full = await confirm("open-1", "new-user-5", { partySize: 1 });
  assert.equal(full.status, 409);
  assert.deepEqual(await full.json(), { ok: false, error: "event_capacity_full", capacity: 3, remaining: 0 });
  assert.equal((await confirm("cap-none", "new-user-6", { partySize: 1 })).status, 200);
  assert.equal(sqlite.prepare("SELECT COALESCE(SUM(party_size), 0) AS n FROM observation_event_participants WHERE session_id = 'open-1' AND role <> 'organizer' AND status <> 'cancelled'").get()!.n, 3);
});
