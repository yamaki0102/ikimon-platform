import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  handleCancelEventParticipation,
  handleConfirmEventParticipation,
  handleEventConfirmOrJoinedRoute,
} from "./zukanEventConfirmAndJoined";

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
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      config_json TEXT
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT,
      display_name TEXT,
      status TEXT NOT NULL DEFAULT 'checked_in',
      checked_in_at TEXT,
      role TEXT NOT NULL DEFAULT 'participant',
      party_size INTEGER NOT NULL DEFAULT 1,
      UNIQUE(session_id, user_id)
    );
    CREATE TABLE observation_event_hosts (
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      consent_status TEXT NOT NULL DEFAULT 'pending'
    );
  `);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at) VALUES (?, ?, ?, ?)").run(
    "evt-1",
    "里山の昆虫観察会",
    "org-1",
    "2026-12-03T10:00:00Z"
  );
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("confirm and joined routes gate unlisted events to organizer, hosts, and non-cancelled participants", async (t) => {
  const { sqlite, db } = setupDb(t);

  // Public event: anonymous visitor still reaches the confirm page.
  const publicAnon = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", null, db);
  assert.equal(publicAnon.status, 200);

  sqlite.prepare("UPDATE observation_event_sessions SET config_json = ? WHERE session_id = 'evt-1'").run(
    JSON.stringify({ public_listed: false })
  );

  // Anonymous and banned visitors always get 404 for an unlisted event, including joined.
  for (const view of ["confirm", "joined"] as const) {
    const anon = await handleEventConfirmOrJoinedRoute("evt-1", view, "ja", null, db);
    assert.equal(anon.status, 404);
    assert.equal(anon.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await anon.text(), /里山の昆虫観察会/);
  }
  const banned = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "org-1", displayName: "主催者", banned: true }, db);
  assert.equal(banned.status, 404);

  // Logged-in non-participant gets 404.
  const stranger = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-9", displayName: "未参加", banned: false }, db);
  assert.equal(stranger.status, 404);
  assert.doesNotMatch(await stranger.text(), /里山の昆虫観察会/);

  // Cancelled participant does not count.
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-cancel', 'evt-1', 'u-cancel', 'キャンセル済み', 'cancelled')").run();
  const cancelled = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-cancel", displayName: "キャンセル済み", banned: false }, db);
  assert.equal(cancelled.status, 404);

  // Invited or registered participant gets 200.
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-invited', 'evt-1', 'u-invited', '招待された人', 'invited')").run();
  const invited = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-invited", displayName: "招待された人", banned: false }, db);
  assert.equal(invited.status, 200);
  assert.match(await invited.text(), /里山の昆虫観察会/);

  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-reg', 'evt-1', 'u-reg', '参加者', 'registered')").run();
  const registered = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-reg", displayName: "参加者", banned: false }, db);
  assert.equal(registered.status, 200);

  // Accepted co-host counts, pending consent does not.
  sqlite.prepare("INSERT INTO observation_event_hosts (session_id, user_id, consent_status) VALUES ('evt-1', 'u-host-ok', 'accepted')").run();
  sqlite.prepare("INSERT INTO observation_event_hosts (session_id, user_id, consent_status) VALUES ('evt-1', 'u-host-pending', 'pending')").run();
  const hostOk = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-host-ok", displayName: "共同主催", banned: false }, db);
  assert.equal(hostOk.status, 200);
  const hostPending = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-host-pending", displayName: "承認待ち", banned: false }, db);
  assert.equal(hostPending.status, 404);

  // Organizer gets 200 (even without a participant row).
  const organizer = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "org-1", displayName: "主催者", banned: false }, db);
  assert.equal(organizer.status, 200);
  assert.match(await organizer.text(), /里山の昆虫観察会/);
});

test("F7 confirm and F8 joined render in zukanShell with field-name privacy notice", async (t) => {
  const { sqlite, db } = setupDb(t);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-1', 'evt-1', 'u-1', 'カワセミ太郎', 'registered')").run();

  const f7 = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  assert.equal(f7.status, 200);
  const f7Html = await f7.text();
  assert.match(f7Html, /class="zt-shell"/);
  assert.match(f7Html, /data-event-view="f7"/);
  assert.match(f7Html, /主催者に伝わるのはフィールドネームまで/);
  assert.match(f7Html, /カワセミ太郎/);

  const f8 = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  assert.equal(f8.status, 200);
  const f8Html = await f8.text();
  assert.match(f8Html, /data-event-view="f8"/);
  assert.match(f8Html, /href="\/ja\/events\/evt-1\/day"/);
});

test("party size stepper starts from the stored size and the joined facts list it", async (t) => {
  const { sqlite, db } = setupDb(t);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status, party_size) VALUES ('p-1', 'evt-1', 'u-1', 'カワセミ太郎', 'registered', 4)").run();

  const f7Html = await (await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db)).text();
  assert.match(f7Html, /data-ev-party/);
  assert.match(f7Html, /<span data-ev-party-value>4<\/span>/);
  assert.match(f7Html, /partySize: size/);

  const f8Html = await (await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db)).text();
  assert.match(f8Html, /<dt>人数<\/dt><dd>4人<\/dd>/);

  const guest = await (await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", null, db)).text();
  assert.doesNotMatch(guest, /class="ze-party"/);
});

test("POST /api/v1/events/:id/confirm enforces 401 and ignores client userId/status", async (t) => {
  const { sqlite, db } = setupDb(t);

  const unauth = await handleConfirmEventParticipation("evt-1", new Request("https://ikimon.life/", { method: "POST" }), null, db);
  assert.equal(unauth.status, 401);

  const okRes = await handleConfirmEventParticipation(
    "evt-1",
    new Request("https://ikimon.life/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "spoof-user", status: "organizer", displayName: "無視される名前" }),
    }),
    { userId: "u-1", displayName: "カワセミ太郎", banned: false },
    db
  );
  assert.equal(okRes.status, 200);
  const jsonBody = await okRes.json() as { ok: boolean; fieldName: string; status: string };
  assert.equal(jsonBody.ok, true);
  assert.equal(jsonBody.fieldName, "カワセミ太郎");
  assert.equal(jsonBody.status, "registered");

  const row = sqlite.prepare("SELECT user_id, display_name, status FROM observation_event_participants WHERE session_id = 'evt-1'").get() as {
    user_id: string;
    display_name: string;
    status: string;
  };
  assert.equal(row.user_id, "u-1");
  assert.equal(row.display_name, "カワセミ太郎");
  assert.equal(row.status, "registered");
});


test("confirm never sets a check-in timestamp and preserves an actual check-in", async (t) => {
  const { sqlite, db } = setupDb(t);
  const session = { userId: "u-1", displayName: "カワセミ太郎", banned: false };
  const request = () => new Request("https://zukan.earth/api/v1/events/evt-1/confirm", { method: "POST" });
  await handleConfirmEventParticipation("evt-1", request(), session, db);
  assert.equal(sqlite.prepare("SELECT checked_in_at FROM observation_event_participants").get()!.checked_in_at, null);
  sqlite.exec("UPDATE observation_event_participants SET status='checked_in'");
  await handleConfirmEventParticipation("evt-1", request(), session, db);
  assert.equal(sqlite.prepare("SELECT status FROM observation_event_participants").get()!.status, "registered");
  sqlite.exec("UPDATE observation_event_participants SET status='checked_in', checked_in_at='2026-12-03 10:00:00'");
  await handleConfirmEventParticipation("evt-1", request(), session, db);
  const row = sqlite.prepare("SELECT status, checked_in_at FROM observation_event_participants").get()!;
  assert.equal(row.status, "checked_in");
  assert.equal(row.checked_in_at, "2026-12-03 10:00:00");
});

test("joined view offers cancel for a registered participant, and explains the checked-in state", async (t) => {
  const { sqlite, db } = setupDb(t);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-1', 'evt-1', 'u-1', 'カワセミ太郎', 'registered')").run();
  const joined = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  const joinedHtml = await joined.text();
  assert.match(joinedHtml, /data-ev-cancel-open/);
  assert.match(joinedHtml, /参加をやめる/);
  assert.match(joinedHtml, /主催の人への参加の申し込みが取り消されます/);
  assert.match(joinedHtml, /cancel-participation/);

  sqlite.prepare("UPDATE observation_event_participants SET status = 'checked_in' WHERE participant_id = 'p-1'").run();
  const checked = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  const checkedHtml = await checked.text();
  assert.match(checkedHtml, /チェックイン済みのため、参加の取り消しはできません/);
  assert.doesNotMatch(checkedHtml, /data-ev-cancel-open/);

  const confirm = await handleEventConfirmOrJoinedRoute("evt-1", "confirm", "ja", { userId: "u-2", displayName: "別の人", banned: false }, db);
  const confirmHtml = await confirm.text();
  assert.doesNotMatch(confirmHtml, /data-ev-cancel-open/);
});

test("cancel removes a registered row and allows confirming again", async (t) => {
  const { sqlite, db } = setupDb(t);
  const session = { userId: "u-1", displayName: "カワセミ太郎", banned: false };
  const request = () => new Request("https://zukan.earth/api/v1/events/evt-1/cancel-participation", { method: "POST" });
  await handleConfirmEventParticipation("evt-1", request(), session, db);
  const res = await handleCancelEventParticipation("evt-1", request(), session, db);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, eventId: "evt-1", status: "cancelled" });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants").get()!.n, 0);
  const again = await handleConfirmEventParticipation("evt-1", request(), session, db);
  assert.equal(again.status, 200);
  assert.equal(sqlite.prepare("SELECT status FROM observation_event_participants WHERE user_id = 'u-1'").get()!.status, "registered");
});

test("cancel after check-in returns 409 and keeps the row", async (t) => {
  const { sqlite, db } = setupDb(t);
  const session = { userId: "u-1", displayName: "カワセミ太郎", banned: false };
  const request = () => new Request("https://zukan.earth/api/v1/events/evt-1/cancel-participation", { method: "POST" });
  await handleConfirmEventParticipation("evt-1", request(), session, db);
  sqlite.exec("UPDATE observation_event_participants SET status='checked_in'");
  const byStatus = await handleCancelEventParticipation("evt-1", request(), session, db);
  assert.equal(byStatus.status, 409);
  assert.deepEqual(await byStatus.json(), { ok: false, error: "already_checked_in" });
  sqlite.exec("UPDATE observation_event_participants SET status='registered', checked_in_at='2026-12-03 10:00:00'");
  const byTimestamp = await handleCancelEventParticipation("evt-1", request(), session, db);
  assert.equal(byTimestamp.status, 409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants").get()!.n, 1);
});

test("cancel without registration is idempotent and never touches other participants", async (t) => {
  const { sqlite, db } = setupDb(t);
  const request = () => new Request("https://zukan.earth/api/v1/events/evt-1/cancel-participation", { method: "POST" });
  await handleConfirmEventParticipation("evt-1", request(), { userId: "u-2", displayName: "ヤマガラ", banned: false }, db);
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES (?, ?, NULL, ?, 'registered')").run(
    "part-guest",
    "evt-1",
    "ゲスト"
  );
  const res = await handleCancelEventParticipation("evt-1", request(), { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, eventId: "evt-1", status: "not_registered" });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants").get()!.n, 2);
});

test("cancel enforces 401 for missing or banned sessions and 404 for unknown events", async (t) => {
  const { sqlite, db } = setupDb(t);
  const request = () => new Request("https://zukan.earth/api/v1/events/evt-1/cancel-participation", { method: "POST" });
  await handleConfirmEventParticipation("evt-1", request(), { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  const unauth = await handleCancelEventParticipation("evt-1", request(), null, db);
  assert.equal(unauth.status, 401);
  assert.deepEqual(await unauth.json(), { ok: false, error: "unauthorized" });
  const banned = await handleCancelEventParticipation("evt-1", request(), { userId: "u-1", banned: true }, db);
  assert.equal(banned.status, 401);
  const missing = await handleCancelEventParticipation("evt-missing", request(), { userId: "u-1", banned: false }, db);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { ok: false, error: "event_not_found" });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants").get()!.n, 1);
});

test("joined view sends a non-participant back to the confirm page", async (t) => {
  const { db } = setupDb(t);
  const guest = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", null, db);
  assert.equal(guest.status, 302);
  assert.equal(guest.headers.get("location"), "/ja/events/evt-1/confirm");
  const stranger = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-9", displayName: "未参加", banned: false }, db);
  assert.equal(stranger.status, 302);
});

test("joined view lists the date, place and what to bring when they are known", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      config_json TEXT
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT,
      display_name TEXT,
      status TEXT NOT NULL DEFAULT 'checked_in',
      checked_in_at TEXT,
      role TEXT NOT NULL DEFAULT 'participant',
      party_size INTEGER NOT NULL DEFAULT 1,
      UNIQUE(session_id, user_id)
    );
  `);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)").run(
    "evt-2", "里山の昆虫観察会", "org-1", "2026-12-10T01:00:00Z",
    JSON.stringify({ placeName: "連理の木の下で", bring: "帽子と水筒" })
  );
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES ('p-1', 'evt-2', 'u-1', 'カワセミ太郎', 'registered')").run();
  const db = sqliteObsDb(sqlite);
  const joined = await handleEventConfirmOrJoinedRoute("evt-2", "joined", "ja", { userId: "u-1", displayName: "カワセミ太郎", banned: false }, db);
  assert.equal(joined.status, 200);
  const html = await joined.text();
  assert.match(html, /参加予定です/);
  assert.match(html, /data-ev-facts/);
  assert.match(html, /連理の木の下で/);
  assert.match(html, /帽子と水筒/);
  assert.doesNotMatch(html, /参加の確認が完了しました/);
});

const confirmWith = (db: Env["OBS_DB"], userId: string, body?: unknown) =>
  handleConfirmEventParticipation(
    "evt-1",
    new Request("https://zukan.earth/api/v1/events/evt-1/confirm", {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
    { userId, displayName: userId, banned: false },
    db
  );

function setupPartyDb(t: test.TestContext, config: Record<string, unknown>) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const migration of ["0019_observation_event_core.sql", "0120_event_participant_party_size.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/observations/${migration}`, import.meta.url), "utf8"));
  }
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES ('evt-1', '里山の昆虫観察会', 'org-1', '2026-12-13T10:00:00Z', ?)").run(JSON.stringify(config));
  const total = () => sqlite.prepare("SELECT COALESCE(SUM(party_size), 0) AS n FROM observation_event_participants").get()!.n;
  return { sqlite, db: sqliteObsDb(sqlite), total };
}

test("confirm records one person by default and the requested party size otherwise", async (t) => {
  const { sqlite, db, total } = setupPartyDb(t, {});
  assert.equal((await (await confirmWith(db, "u-1")).json() as { partySize: number }).partySize, 1);
  assert.equal((await (await confirmWith(db, "u-2", { partySize: 4 })).json() as { partySize: number }).partySize, 4);
  assert.equal(total(), 5);
  await confirmWith(db, "u-2");
  assert.equal(total(), 5);
  const joined = await handleEventConfirmOrJoinedRoute("evt-1", "joined", "ja", { userId: "u-2", displayName: "u-2", banned: false }, db);
  assert.match(await joined.text(), /data-ev-party-size="4"/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants").get()!.n, 2);
});

test("confirm rejects an invalid party size without recording", async (t) => {
  const { db, total } = setupPartyDb(t, {});
  for (const partySize of [0, -1, 1.5, 21, "2"]) {
    const res = await confirmWith(db, "u-1", { partySize });
    assert.equal(res.status, 400, String(partySize));
    assert.deepEqual(await res.json(), { ok: false, error: "invalid_party_size" });
  }
  const broken = await confirmWith(db, "u-1", "{");
  assert.equal(broken.status, 400);
  assert.deepEqual(await broken.json(), { ok: false, error: "invalid_json" });
  assert.equal(total(), 0);
});

test("confirm refuses a party that would exceed capacity, and cancelling frees the whole party", async (t) => {
  for (const config of [{ capacity: 5 }, { public_page: { capacity: 5 } }]) {
    const { sqlite, db, total } = setupPartyDb(t, config);
    sqlite.exec("INSERT INTO observation_event_participants (participant_id, session_id, user_id, role, party_size) VALUES ('p-org', 'evt-1', 'org-1', 'organizer', 1)");
    assert.equal((await confirmWith(db, "u-1", { partySize: 3 })).status, 200);
    const over = await confirmWith(db, "u-2", { partySize: 3 });
    assert.equal(over.status, 409);
    assert.deepEqual(await over.json(), { ok: false, error: "event_capacity_full", capacity: 5, remaining: 2 });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_participants WHERE user_id = 'u-2'").get()!.n, 0);
    assert.equal((await confirmWith(db, "u-2", { partySize: 2 })).status, 200);
    assert.equal((await confirmWith(db, "u-1", { partySize: 4 })).status, 409);
    assert.equal((await confirmWith(db, "u-1", { partySize: 3 })).status, 200);
    assert.equal(total(), 6);
    await handleCancelEventParticipation("evt-1", new Request("https://zukan.earth/", { method: "POST" }), { userId: "u-1", banned: false }, db);
    assert.equal(total(), 3);
    assert.equal((await confirmWith(db, "u-3", { partySize: 3 })).status, 200);
  }
});
