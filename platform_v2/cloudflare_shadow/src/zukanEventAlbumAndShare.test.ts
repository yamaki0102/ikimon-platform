import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleEventAlbumOrShareRoute } from "./zukanEventAlbumAndShare";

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
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

test("F9 album gallery and F10 share sheet render in zukanShell", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'registered'
    );
    CREATE TABLE observation_event_hosts (
      host_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      consent_status TEXT NOT NULL
    );
  `);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, started_at) VALUES (?, ?, ?)").run(
    "evt-1",
    "冬の湿地観察会",
    "2026-12-05T09:00:00Z"
  );
  const db = sqliteObsDb(sqlite);

  const missing = await handleEventAlbumOrShareRoute("missing", "gallery", "https://ikimon.life", "ja", null, db);
  assert.equal(missing.status, 404);

  const f9 = await handleEventAlbumOrShareRoute("evt-1", "gallery", "https://ikimon.life", "ja", null, db);
  assert.equal(f9.status, 200);
  const f9Html = await f9.text();
  assert.match(f9Html, /class="zt-shell"/);
  assert.match(f9Html, /data-event-view="f9"/);
  assert.match(f9Html, /冬の湿地観察会/);
  assert.match(f9Html, /href="\/ja\/events\/evt-1\/share"/);

  const f10 = await handleEventAlbumOrShareRoute("evt-1", "share", "https://ikimon.life", "ja", null, db);
  assert.equal(f10.status, 200);
  const f10Html = await f10.text();
  assert.match(f10Html, /data-event-view="f10"/);
  assert.match(f10Html, /data-event-share-sheet="1"/);
  assert.match(f10Html, /https:\/\/ikimon\.life\/ja\/events\/evt-1\/preview/);
});

test("unlisted event share and gallery are gated to organizer, accepted host and active participants", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'registered'
    );
    CREATE TABLE observation_event_hosts (
      host_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      consent_status TEXT NOT NULL
    );
  `);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)").run(
    "evt-unlisted",
    "非公開の下見会",
    "org-1",
    "2026-12-06T09:00:00Z",
    JSON.stringify({ public_listed: false })
  );
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?, ?, ?, ?)").run(
    "part-reg",
    "evt-unlisted",
    "user-reg",
    "registered"
  );
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?, ?, ?, ?)").run(
    "part-cancel",
    "evt-unlisted",
    "user-cancel",
    "cancelled"
  );
  sqlite.prepare("INSERT INTO observation_event_hosts (host_id, session_id, user_id, consent_status) VALUES (?, ?, ?, ?)").run(
    "host-accepted",
    "evt-unlisted",
    "user-host",
    "accepted"
  );
  const db = sqliteObsDb(sqlite);

  const anonShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", null, db);
  assert.equal(anonShare.status, 404);
  assert.equal(anonShare.headers.get("cache-control"), "no-store");
  assert.equal((await handleEventAlbumOrShareRoute("evt-unlisted", "gallery", "https://zukan.earth", "ja", null, db)).status, 404);

  const outsiderShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "outsider", banned: false }, db);
  assert.equal(outsiderShare.status, 404);
  const cancelledShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "user-cancel", banned: false }, db);
  assert.equal(cancelledShare.status, 404);
  const bannedOrganizer = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "org-1", banned: true }, db);
  assert.equal(bannedOrganizer.status, 404);

  const organizerShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "org-1", banned: false }, db);
  assert.equal(organizerShare.status, 200);
  const participantShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "user-reg", banned: false }, db);
  assert.equal(participantShare.status, 200);
  const hostShare = await handleEventAlbumOrShareRoute("evt-unlisted", "share", "https://zukan.earth", "ja", { userId: "user-host", banned: false }, db);
  assert.equal(hostShare.status, 200);
  const participantGallery = await handleEventAlbumOrShareRoute("evt-unlisted", "gallery", "https://zukan.earth", "ja", { userId: "user-reg", banned: false }, db);
  assert.equal(participantGallery.status, 200);
});
