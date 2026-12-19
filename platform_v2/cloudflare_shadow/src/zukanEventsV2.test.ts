import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleEventsV2Detail, handleEventsV2List, parseEventsV2Schedule } from "./zukanEventsV2";
import { loadEventCore } from "./zukanEventUi";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";

import type { SessionSnapshot } from "./core/shared";

function memberSession(userId: string): SessionSnapshot {
  return { userId, tokenHash: "fixture", displayName: "", roleName: "user", rankLabel: null, banned: false, expiresAt: "2027-01-01T00:00:00Z" };
}

function sqliteD1(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

const day = (offsetDays: number, hour = 9) => {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(d);
  return `${ymd}T${String(hour).padStart(2, "0")}:00:00+09:00`;
};

function fixture(t: test.TestContext, empty = false) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T14:00:00+09:00") });
  const sqlite = new DatabaseSync(":memory:");
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => {
    sqlite.close();
    coreSqlite.close();
  });
  sqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY, legacy_event_id TEXT, event_code TEXT UNIQUE, title TEXT NOT NULL DEFAULT '',
      organizer_user_id TEXT NOT NULL, corporation_id TEXT, plan TEXT NOT NULL DEFAULT 'community',
      primary_mode TEXT NOT NULL DEFAULT 'discovery', active_modes_json TEXT NOT NULL DEFAULT '[]',
      location_lat REAL, location_lng REAL, location_radius_m INTEGER NOT NULL DEFAULT 1000,
      started_at TEXT NOT NULL, ended_at TEXT, target_species_json TEXT NOT NULL DEFAULT '[]',
      config_json TEXT NOT NULL DEFAULT '{}', field_id TEXT, template_source_session_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE observation_event_participants (participant_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT, display_name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'participant', status TEXT NOT NULL DEFAULT 'registered', party_size INTEGER NOT NULL DEFAULT 1, checked_in_at TEXT);
    CREATE TABLE observation_event_live_events (live_event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'all', actor_user_id TEXT, actor_guest_token TEXT, team_id TEXT, payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, processing_state TEXT, uploaded_at TEXT, mime TEXT, public_derivative_key TEXT);
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0);
    INSERT INTO places VALUES ('pl1', 'みなと通り');
  `);
  sqlite.exec(readFileSync(new URL("../migrations/observations/0107_event_hosts.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../migrations/observations/0108_event_walkin_checkin.sql", import.meta.url), "utf8"));
  coreSqlite.exec(`
    CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, profile_bio TEXT, avatar_object_key TEXT, avatar_sha256 TEXT);
  `);
  coreSqlite.exec(readFileSync(new URL("../migrations/core/0030_event_host_profiles_and_qualifications.sql", import.meta.url), "utf8"));
  const stores = { db: sqliteD1(sqlite), coreDb: sqliteD1(coreSqlite), sqlite, coreSqlite };
  const env = { OBS_DB: stores.db, CORE_DB: stores.coreDb, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "false" } as Env;
  if (empty) return { ...stores, env };
  const ev = sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, location_lat, location_lng, started_at, ended_at, config_json, field_id) VALUES (?,?,?,?,?,?,?,?,?,?)");
  const cfg = JSON.stringify({ meetingPoint: "北口 7:50", reception: "公園入口の受付テント", bring: "買い物袋・飲み物", nearestStation: "浜松駅", parking: "公園の駐車場（無料）", cautions: "足元に注意", capacity: 15, eventKind: "観察会", schedule: ["8:00 集合", { time: "8:30", title: "朝市を歩く" }] });
  ev.run("up2", "c-up2", "二つ目の朝市", "org", 35.0, 139.0, day(10), day(10, 11), cfg, "pl1");
  ev.run("up1", "c-up1", "一つ目のクリーン作戦", "org", 35.1, 139.1, day(3), day(3, 11), "{}", null);
  ev.run("td", "c-td", "本日の観察会", "org", 35.0, 139.0, day(0, 0), day(0, 23), cfg, "pl1");
  ev.run("pa", "c-pa", "先月の朝市", "org", 35.0, 139.0, day(-20), day(-20, 11), cfg, "pl1");
  ev.run("qa", "qa-1", "テスト観察会", "org", 35.0, 139.0, day(4), day(4, 11), "{}", null);
  const part = sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id) VALUES (?,?,?)");
  part.run("p1", "up2", "u1"); part.run("p2", "up2", "u2"); part.run("p3", "td", "u1"); part.run("p4", "pa", "u1"); part.run("p5", "pa", "u2");
  const live = sqlite.prepare("INSERT INTO observation_event_live_events (live_event_id, session_id, type, actor_user_id, payload_json) VALUES (?,?, 'observation_added', ?, ?)");
  live.run("l1", "td", "u1", JSON.stringify({ observation_id: "o1", taxon_name: "アオサギ", observed_at: day(0, 9) }));
  live.run("l2", "td", "u2", JSON.stringify({ observation_id: "o2", taxon_name: "カワセミ", observed_at: day(0, 9), visibility: "private" }));
  live.run("l3", "td", "u2", JSON.stringify({ observation_id: "o3", taxon_name: "ツバメ", observed_at: day(0, 9) }));
  live.run("l4", "pa", "u1", JSON.stringify({ observation_id: "o4", taxon_name: "アオサギ", observed_at: day(-20, 9), visibility: "public" }));
  live.run("l5", "pa", "u2", JSON.stringify({ observation_id: "o5", taxon_name: "ツバメ", observed_at: day(-20, 9), visibility: "public" }));
  live.run("l6", "pa", "u2", JSON.stringify({ observation_id: "o6", taxon_name: "シラサギ", observed_at: day(-20, 9), visibility: "public", red_list_rank: "VU" }));
  const obs = sqlite.prepare("INSERT INTO observations VALUES (?,?,?,0)");
  obs.run("o1", "u1", "public"); obs.run("o4", "u1", "public"); obs.run("o5", "u2", "public");
  const asset = sqlite.prepare("INSERT INTO asset_ledger VALUES (?,?, 'uploaded', '2026-01-01', 'image/jpeg', ?)");
  asset.run("a1", "o1", "derivatives/o1.jpg"); asset.run("a4", "o4", "derivatives/o4.jpg"); asset.run("a5", "o5", "derivatives/o4.jpg");
  return { ...stores, env };
}

function hostFixture(t: test.TestContext, show: 0 | 1) {
  const stores = fixture(t);
  const { sqlite, coreSqlite } = stores;
  sqlite.exec(`
    UPDATE observation_event_sessions SET config_json = json_set(config_json, '$.organizerName', 'みどりの会') WHERE session_id IN ('up2', 'td', 'pa');
    INSERT INTO observation_event_hosts (host_id, session_id, user_id, host_role, role_label, consent_status, added_by_user_id) VALUES
      ('host-org', 'up2', 'org', 'organizer', '', 'accepted', 'org'),
      ('host-guide', 'up2', 'guide', 'guide', '野鳥担当', 'accepted', 'org'),
      ('host-invited', 'up2', 'invited', 'guide', '', 'invited', 'org');
    INSERT INTO zukan_profile_visibility VALUES ('guide', ${show});
  `);
  coreSqlite.exec(`
    INSERT INTO auth_users (user_id, display_name) VALUES ('org', 'もり'), ('guide', '別の表示名'), ('invited', '未同意の案内人');
    INSERT INTO user_profiles VALUES ('guide', 'カワセミ', '川辺の野鳥を紹介します', 'avatars/guide.png', 'abcdef0123456789');
    INSERT INTO user_public_profile_prefs (user_id, show_avatar_on_events, show_bio_on_events, show_qualifications_on_events) VALUES ('guide', ${show}, ${show}, ${show});
    INSERT INTO user_qualifications (qualification_id, user_id, title, issuer_name, verification_status, show_on_events) VALUES
      ('q-verified', 'guide', '自然観察指導員', '自然観察協会', 'verified', 1),
      ('q-pending', 'guide', '未確認の資格', '自然観察協会', 'pending', 1);
  `);
  return stores;
}

test("detail hosts: public guide details follow facts and precede participation", async (t) => {
  const { db, coreDb, env } = hostFixture(t, 1);
  const html = await (await handleEventsV2Detail("up2", "ja", null, db, coreDb, env)).text();
  assert.match(html, /data-event-facts="1"[\s\S]*?<\/section><section[^>]*data-event-hosts="1"/);
  assert.match(html, /<h2>主催：みどりの会<\/h2>[\s\S]*?<strong>もり<\/strong>[\s\S]*?<h2 class="zev-host-guides">案内する人<\/h2>/);
  assert.match(html, /<img[^>]+src="\/api\/v1\/events\/up2\/hosts\/host-guide\/avatar\?v=abcdef01"/);
  assert.match(html, /<a href="\/ja\/u\/guide">カワセミ<\/a>[\s\S]*?野鳥担当/);
  assert.match(html, /✓<\/span> 自然観察指導員<\/strong><small[^>]*>自然観察協会 ・ 確認済み<\/small>/);
  assert.match(html, /川辺の野鳥を紹介します/);
  assert.doesNotMatch(html, /<dt>主催<\/dt>|未同意の案内人|別の表示名|未確認の資格/);
  assert.ok(html.indexOf('data-event-hosts="1"') < html.indexOf('data-event-cta="join"'));

  const english = await (await handleEventsV2Detail("up2", "en", null, db, coreDb, env)).text();
  assert.match(english, /Organizer: みどりの会[\s\S]*?<h2 class="zev-host-guides">Guides<\/h2>[\s\S]*?href="\/en\/u\/guide"[\s\S]*?自然観察協会 · Verified/);
  for (const id of ["td", "pa"]) {
    const otherPhase = await (await handleEventsV2Detail(id, "ja", null, db, coreDb, env)).text();
    assert.match(otherPhase, /data-event-facts="1"[\s\S]*?<\/section><section[^>]*data-event-hosts="1">\s*<h2>主催：みどりの会<\/h2>/);
    assert.doesNotMatch(otherPhase, /<dt>主催<\/dt>|zev-host-guides">/);
  }
});

test("detail hosts: disabled profile fields do not appear", async (t) => {
  const { db, coreDb, env } = hostFixture(t, 0);
  const html = await (await handleEventsV2Detail("up2", "ja", null, db, coreDb, env)).text();
  assert.match(html, /<span class="zev-host-avatar" aria-hidden="true">カ<\/span>/);
  assert.match(html, /<strong>カワセミ<\/strong>/);
  assert.doesNotMatch(html, /<img class="zev-host-avatar"|\/u\/guide|自然観察指導員|確認済み|川辺の野鳥を紹介します/);
});

test("detail hosts: empty results preserve the legacy organizer fact", async (t) => {
  const { db, coreDb, sqlite, env } = fixture(t);
  const empty = await (await handleEventsV2Detail("up2", "ja", null, db, coreDb, env)).text();
  assert.doesNotMatch(empty, /data-event-hosts="1"|<span class="ev-label">主催<\/span>/);

  sqlite.exec(`UPDATE observation_event_sessions SET config_json = '{"organizerName":"従来の主催者"}' WHERE session_id = 'up2'`);
  const withoutHostResult: Env["OBS_DB"] = {
    ...db,
    prepare(query) {
      // The detail query still reads the legacy label while the independent hosts read is unavailable.
      if (query.startsWith("SELECT config_json FROM observation_event_sessions")) throw new Error("hosts config unavailable");
      return db.prepare(query);
    },
  };
  const legacy = await (await handleEventsV2Detail("up2", "ja", null, withoutHostResult, coreDb, env)).text();
  assert.match(legacy, /<span class="ev-label">主催<\/span><span class="ev-value">従来の主催者<\/span>/);
  assert.doesNotMatch(legacy, /data-event-hosts="1"/);
});

test("flag EVENTS_V2_ENABLED is registered", () => {
  assert.ok(PROTOTYPE_FLAGS.find((x) => x.flag === "EVENTS_V2_ENABLED"));
});

test("schedule parser accepts strings and objects", () => {
  assert.deepEqual(parseEventsV2Schedule({ schedule: ["8:00 集合", { time: "9:00", title: "歩く" }, "解散"] }), [
    { time: "8:00", title: "集合" }, { time: "9:00", title: "歩く" }, { time: "", title: "解散" },
  ]);
});

test("list: date order, place, participants, distance, QA hidden", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const html = await (await handleEventsV2List(new URL("https://x.test/ja/community/events?lat=35.0&lng=139.0"), "ja", null, db)).text();
  assert.ok(!html.includes("テスト観察会"));
  const order = ["本日の観察会", "一つ目のクリーン作戦", "二つ目の朝市"].map((n) => html.indexOf(n));
  assert.ok(order.every((i) => i > 0) && order[0]! < order[1]! && order[1]! < order[2]!);
  assert.match(html, /みなと通り/);
  assert.match(html, /2人が参加します（定員15人）/);
  assert.match(html, /約\d+(\.\d)?km/);
  assert.match(html, /data-events-recent/);
  assert.match(html, /<h3 class="zev-day">/);
  assert.match(html, /参加はまだいません。最初の一人として参加できます/);
  assert.match(html, /data-events-search/);
  const found = await (await handleEventsV2List(new URL("https://x.test/ja/community/events?q=%E6%9C%9D%E5%B8%82"), "ja", null, db)).text();
  assert.match(found, /二つ目の朝市/);
  assert.ok(!found.includes("一つ目のクリーン作戦"));
  assert.match(html, /先月の朝市/);
});

test("participant counts sum party_size excluding the organizer and cancelled rows", async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite.exec(`
    UPDATE observation_event_participants SET party_size = 2 WHERE participant_id = 'p1';
    INSERT INTO observation_event_participants (participant_id, session_id, user_id, role, status, party_size) VALUES
      ('p-org', 'up2', 'org', 'organizer', 'registered', 5),
      ('p-cancel', 'up2', 'u3', 'participant', 'cancelled', 3);
  `);
  const html = await (await handleEventsV2List(new URL("https://x.test/ja/community/events?lat=35.0&lng=139.0"), "ja", null, db)).text();
  assert.match(html, /3人が参加します（定員15人）/);
  assert.match(html, /1人が参加します（定員15人）/);
  assert.doesNotMatch(html, /10人が参加します/);
  const detail = await (await handleEventsV2Detail("up2", "ja", null, db)).text();
  assert.match(detail, /3人が参加します（定員15人）/);
  assert.equal((await loadEventCore(db, "up2"))?.participants, 3);
});

test("detail: program_receiver_private rows are hidden from anonymous viewers", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("recv1", "c-recv1", "受け口の非公開行", "org", day(5), JSON.stringify({ program_receiver_private: 1 }));
  const anon = await handleEventsV2Detail("recv1", "ja", null, db, coreDb, env);
  assert.equal(anon.status, 404);
  assert.equal(await anon.text(), "Not found");
  assert.equal(anon.headers.get("cache-control"), "no-store");
  const owner = await handleEventsV2Detail("recv1", "ja", memberSession("org"), db, coreDb, env);
  assert.equal(owner.status, 200);
  assert.match(await owner.text(), /受け口の非公開行/);
});

test("detail: cancelled participant cannot read a program_receiver_private event", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("recv-cancel", "c-recv-cancel", "受け口の非公開行（取消）", "org", day(5), JSON.stringify({ program_receiver_private: 1 }));
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?,?,?,?)")
    .run("p-recv-cancel", "recv-cancel", "u1", "cancelled");
  const cancelled = await handleEventsV2Detail("recv-cancel", "ja", memberSession("u1"), db, coreDb, env);
  assert.equal(cancelled.status, 404);
  assert.equal(await cancelled.text(), "Not found");
  assert.equal(cancelled.headers.get("cache-control"), "no-store");
});

test("detail: registered participant can read a program_receiver_private event", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("recv-reg", "c-recv-reg", "受け口の非公開行（登録）", "org", day(5), JSON.stringify({ program_receiver_private: 1 }));
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?,?,?,?)")
    .run("p-recv-reg", "recv-reg", "u1", "registered");
  const registered = await handleEventsV2Detail("recv-reg", "ja", memberSession("u1"), db, coreDb, env);
  assert.equal(registered.status, 200);
  assert.match(await registered.text(), /受け口の非公開行（登録）/);
});

test("detail: checked-in participant can read a program_receiver_private event", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("recv-checkin", "c-recv-checkin", "受け口の非公開行（チェックイン）", "org", day(5), JSON.stringify({ program_receiver_private: 1 }));
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?,?,?,?)")
    .run("p-recv-checkin", "recv-checkin", "u1", "checked_in");
  const checkedIn = await handleEventsV2Detail("recv-checkin", "ja", memberSession("u1"), db, coreDb, env);
  assert.equal(checkedIn.status, 200);
  assert.match(await checkedIn.text(), /受け口の非公開行（チェックイン）/);
});

test("detail: hidden public_list rows are hidden from anonymous viewers", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("hidden1", "c-hidden1", "非公開の下見", "org", day(5), JSON.stringify({ public_list_visibility: "hidden", public_listed: false }));
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id) VALUES (?,?,?)")
    .run("p-hidden", "hidden1", "u1");
  const anon = await handleEventsV2Detail("hidden1", "ja", null, db, coreDb, env);
  assert.equal(anon.status, 404);
  assert.equal(await anon.text(), "Not found");
  const participant = await handleEventsV2Detail("hidden1", "ja", memberSession("u1"), db, coreDb, env);
  assert.equal(participant.status, 200);
  assert.match(await participant.text(), /非公開の下見/);
});

test("detail: unmarked public rows stay readable to anonymous viewers", async (t) => {
  const { db, coreDb, env, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("open1", "c-open1", "公開の下見案内", "org", day(5), "{}");
  const anon = await handleEventsV2Detail("open1", "ja", null, db, coreDb, env);
  assert.equal(anon.status, 200);
  assert.match(await anon.text(), /公開の下見案内/);
});

test("list: program_receiver_private rows stay out of the anonymous list", async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, config_json) VALUES (?,?,?,?,?,?)")
    .run("recv2", "c-recv2", "受け口の一覧外行", "org", day(5), JSON.stringify({ program_receiver_private: "1" }));
  const anon = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", null, db)).text();
  assert.ok(!anon.includes("受け口の一覧外行"));
  const owner = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", memberSession("org"), db)).text();
  assert.match(owner, /受け口の一覧外行/);
});

test("detail upcoming: meeting point, bring, flow, join button", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const html = await (await handleEventsV2Detail("up2", "ja", memberSession("u9"), db, coreDb, env)).text();
  assert.match(html, /集合場所/);
  assert.match(html, /北口 7:50/);
  assert.match(html, /受付場所/);
  assert.match(html, /公園入口の受付テント/);
  assert.match(html, /買い物袋・飲み物/);
  assert.match(html, /最寄り駅/);
  assert.match(html, /浜松駅/);
  assert.match(html, /公園の駐車場/);
  assert.match(html, /足元に注意/);
  assert.match(html, /当日の流れ/);
  assert.match(html, /朝市を歩く/);
  assert.match(html, /data-event-cta="join"[^>]*>参加する/);
  assert.match(html, /\/ja\/events\/up2\/confirm/);
  const bare = await (await handleEventsV2Detail("up1", "ja", memberSession("u9"), db, coreDb, env)).text();
  assert.equal((bare.match(/まだ決まっていません。決まりしだい、このページで知らせます/g) ?? []).length, 6);
  const joined = await (await handleEventsV2Detail("up2", "ja", memberSession("u1"), db, coreDb, env)).text();
  assert.match(joined, /参加予定です/);
  assert.ok(!joined.includes('data-event-cta="join"'));
  const guest = await (await handleEventsV2Detail("up2", "ja", null, db, coreDb, env)).text();
  assert.match(guest, /\/ja\/login\?redirect=/);
});

test("detail day-of: permitted records only, no duplicate photos", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const html = await (await handleEventsV2Detail("td", "ja", memberSession("u1"), db, coreDb, env)).text();
  assert.match(html, /data-event-day/);
  assert.match(html, /アオサギ/);
  assert.match(html, /ツバメ/);
  assert.ok(!html.includes("カワセミ"));
  assert.match(html, /記録 2件・2種/);
  assert.match(html, /data-event-meet/);
  assert.match(html, /data-event-checkin="open"/);
  assert.match(html, /data-event-cta="checkin"[^>]*>チェックインする/);
  assert.match(html, /\/api\/v1\/observation-events\/td\/checkin/);
  assert.equal((html.match(/derivatives\/o1\.jpg/g) ?? []).length, 1);
  const outsider = await (await handleEventsV2Detail("td", "ja", memberSession("u9"), db, coreDb, env)).text();
  assert.ok(!outsider.includes("アオサギ"));
  assert.match(outsider, /data-event-cta="join"/);
});

test("walk-in section requires the flag, an open window, and an unregistered viewer", async (t) => {
  const { db, coreDb, sqlite, env } = fixture(t);
  const enabled = { ...env, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "true" };
  const page = async (session: SessionSnapshot | null, flags: Env, lang: "ja" | "en" = "ja") =>
    (await handleEventsV2Detail("td", lang, session, db, coreDb, flags)).text();

  for (const session of [null, memberSession("u9")]) {
    const off = await page(session, env);
    assert.doesNotMatch(off, /data-event-walkin|\/day-checkin/);
    assert.match(off, /data-event-cta="join"/);

    const on = await page(session, enabled);
    assert.match(on, /data-event-walkin="checkin"/);
    assert.match(on, /申し込んでいない人も、ここでチェックインできます。登録していなくても大丈夫です。/);
    assert.match(on, /\/api\/v1\/events\/td\/day-checkin"/);
    assert.match(on, /data-walkin-view="slip" hidden[\s\S]*?参加の控え/);
    assert.match(on, /\/api\/v1\/events\/td\/day-checkin\/reissue-code/);
    assert.match(on, /href="\/ja\/event-checkins\/claim"/);
    const script = on.match(/<script>\(\(\) => \{\s*const section = document.currentScript.previousElementSibling;[\s\S]*?<\/script>/)?.[0];
    assert.ok(script);
    assert.doesNotThrow(() => new Function(script.slice(8, -9)));
  }

  const english = await page(null, enabled, "en");
  assert.match(english, /<h2>Check in<\/h2>/);
  assert.match(english, /href="\/en\/event-checkins\/claim"/);
  assert.match(english, /Your participation slip/);

  const joined = memberSession("u1");
  const legacy = await page(joined, enabled);
  assert.equal(legacy, await page(joined, env));
  assert.match(legacy, /data-event-checkin="open"/);
  assert.match(legacy, /\/api\/v1\/observation-events\/td\/checkin/);
  assert.doesNotMatch(legacy, /data-event-walkin/);
  sqlite.exec("UPDATE observation_event_participants SET checked_in_at = CURRENT_TIMESTAMP WHERE participant_id = 'p3'");
  assert.match(await page(joined, enabled), /data-event-checkin="done"/);

  sqlite.exec("INSERT INTO event_checkin_controls (session_id, walkin_stopped) VALUES ('td', 1)");
  assert.equal(await page(null, enabled), await page(null, env));
  assert.doesNotMatch(await page(null, enabled), /data-event-walkin/);
  sqlite.exec("DELETE FROM event_checkin_controls WHERE session_id = 'td'");
  sqlite.prepare("UPDATE observation_event_sessions SET started_at = ? WHERE session_id = 'td'").run(day(0, 17));
  const early = await page(null, enabled);
  assert.match(early, /data-event-phase="today"/);
  assert.doesNotMatch(early, /data-event-walkin/);
  assert.equal(early, await page(null, env));
});

test("detail after: summary counts, place link, rare hidden from outsiders, photo once", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const html = await (await handleEventsV2Detail("pa", "ja", memberSession("u9"), db, coreDb, env)).text();
  assert.match(html, /data-event-after/);
  assert.match(html, /公開された記録 2件 ・ 見つかった生きもの 2種/);
  assert.ok(!html.includes("シラサギ"));
  assert.match(html, /\/ja\/places\/pl1/);
  assert.equal((html.match(/derivatives\/o4\.jpg/g) ?? []).length, 1);
  const member = await (await handleEventsV2Detail("pa", "ja", memberSession("u2"), db, coreDb, env)).text();
  assert.match(member, /シラサギ/);
  assert.match(member, /図鑑に載せる/);
  assert.equal((await handleEventsV2Detail("nope", "ja", null, db, coreDb, env)).status, 404);
});

test("detail past: an event-visibility record from another user needs an active participation status", async (t) => {
  const { db, coreDb, sqlite, env } = fixture(t);
  sqlite.prepare("INSERT INTO observation_event_live_events (live_event_id, session_id, type, actor_user_id, payload_json) VALUES (?,?, 'observation_added', ?, ?)")
    .run("l7", "pa", "u2", JSON.stringify({ observation_id: "o7", taxon_name: "カイツブリ", observed_at: day(-20, 10), visibility: "event" }));
  const page = async () => (await handleEventsV2Detail("pa", "ja", memberSession("u1"), db, coreDb, env)).text();

  // u1's row for `pa` (p4) is 'registered', so the other user's event record is visible.
  const registered = await page();
  assert.match(registered, /カイツブリ/);
  assert.match(registered, /公開された記録 4件 ・ 見つかった生きもの 4種/);

  // 'cancelled' keeps the row but must not grant event-record visibility.
  sqlite.exec("UPDATE observation_event_participants SET status = 'cancelled' WHERE participant_id = 'p4'");
  const cancelled = await page();
  assert.ok(!cancelled.includes("カイツブリ"));
  assert.ok(!cancelled.includes("シラサギ"));
  assert.match(cancelled, /公開された記録 2件 ・ 見つかった生きもの 2種/);
});

test("upcoming detail: the previous-event album respects active participation status", async (t) => {
  const { db, coreDb, sqlite, env } = fixture(t);
  // The previous session for `up2` is `td`. Make every `td` record event-only so
  // the album row depends solely on the viewer's participation status.
  sqlite.exec("UPDATE observation_event_live_events SET payload_json = json_set(payload_json, '$.visibility', 'event') WHERE session_id = 'td'");
  sqlite.prepare("INSERT INTO observation_event_participants (participant_id, session_id, user_id, status) VALUES (?,?,?,?)")
    .run("p-viewer", "td", "u9", "cancelled");
  const page = async () => (await handleEventsV2Detail("up2", "ja", memberSession("u9"), db, coreDb, env)).text();

  // A cancelled former participant has no visible record, so no album row.
  assert.doesNotMatch(await page(), /data-event-previous="1"/);

  sqlite.exec("UPDATE observation_event_participants SET status = 'registered' WHERE participant_id = 'p-viewer'");
  const registered = await page();
  assert.match(registered, /data-event-previous="1"/);
  assert.match(registered, /href="\/ja\/events\/td\/album"/);
});

test("detail en/es/pt-br chrome has no Japanese labels and scripts parse", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const cases: Array<[string, SessionSnapshot | null]> = [["up2", null], ["up2", memberSession("u1")], ["td", memberSession("u1")], ["td", memberSession("u9")], ["pa", memberSession("u2")], ["pa", memberSession("u9")]];
  for (const lang of ["en", "es", "pt-br"] as const) {
    for (const [id, who] of cases) {
      const html = await (await handleEventsV2Detail(id, lang, who, db, coreDb, env)).text();
      assert.doesNotMatch(html.replace(/<style[\s\S]*?<\/style>/g, ""), /参加する|当日の|チェックイン|共有する|イベント一覧|あなたの記録|みんなの記録|この日に集まった|図鑑に載せる|集合場所|最寄り駅|参加予定|企画の記録/, `${lang}/${id}`);
      for (const m of html.matchAll(/<script\b(?![^>]*\btype=["'](?:speculationrules|application\/json)["'])[^>]*>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1] ?? ""), `${lang}/${id}`);
    }
  }
  const ja = await (await handleEventsV2Detail("td", "ja", memberSession("u1"), db, coreDb, env)).text();
  assert.match(ja, /チェックインする/);
});

test("events list empty state points to everyone's public records, not the personal library", async (t) => {
  const { db } = fixture(t, true);
  const html = await (await handleEventsV2List(new URL("https://x.test/ja/community/events"), "ja", null, db)).text();
  assert.match(html, /data-events-empty="1"/);
  assert.match(html, /href="\/ja\/records\?view=public"[^>]*>みんなの記録を見る</);
  assert.doesNotMatch(html, /href="\/ja\/library"[^>]*>みんなの記録を見る</);
});

test("detail accepts omitted 5th argument and deps object without regression", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const noDeps = await handleEventsV2Detail("pa", "ja", null, db);
  assert.equal(noDeps.status, 200);
  const noDepsHtml = await noDeps.text();
  assert.match(noDepsHtml, /先月の朝市/);
  assert.match(noDepsHtml, /data-event-after="1"/);
  assert.doesNotMatch(noDepsHtml, /data-event-notebooks="1"/);

  const withDeps = await handleEventsV2Detail("up2", "ja", memberSession("u9"), db, { coreDb, env });
  assert.equal(withDeps.status, 200);
  assert.match(await withDeps.text(), /二つ目の朝市/);
});

test("upcoming detail shows the previous event's album row when the same host ran one at the same place", async (t) => {
  const { db, coreDb, env } = fixture(t);
  const html = await (await handleEventsV2Detail("up2", "ja", memberSession("u1"), db, coreDb, env)).text();
  assert.match(html, /data-event-previous="1"/);
  assert.match(html, /前回のアルバム/);
  assert.match(html, /本日の観察会/);
  assert.match(html, /写真 1枚/);
  assert.match(html, /参加 1人/);
  assert.ok(html.includes('href="/ja/events/td/album"'));

  const noPrev = await (await handleEventsV2Detail("up1", "ja", null, db, coreDb, env)).text();
  assert.doesNotMatch(noPrev, /data-event-previous="1"/);

  const guest = await (await handleEventsV2Detail("up2", "ja", null, db, coreDb, env)).text();
  assert.doesNotMatch(guest, /data-event-previous="1"/);
});


const MOCK_EVENT_CONFIG = {
  placeName: "連理の木の下で",
  cost: "無料",
  sourceNote: "主催の案内（2026.12.19に確認）",
  public_page: {
    audience: "どなたでも（子どもは保護者と一緒に）",
    capacity: 20,
    belongings: "歩きやすい靴・飲み物",
    rain_rule: "小雨でも行います。大雨のときは中止し、主催が前日の18時までに参加者へ連絡します",
    organizer_name: "はままつネイチャークラブ",
    meeting_point: "連理の木の下で 門の前（9:50まで）",
  },
};

function insertStateEvent(
  stores: ReturnType<typeof fixture>,
  id: string,
  config: Record<string, unknown>,
  startedAt: string,
  endedAt: string | null,
  options: { participants?: number } = {},
) {
  stores.sqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, location_lat, location_lng, started_at, ended_at, config_json, field_id) VALUES (?,?,?,?,?,?,?,?,?,?)"
  ).run(id, `c-${id}`, "冬の観察会", "org", 35.0, 139.0, startedAt, endedAt, JSON.stringify(config), "pl1");
  const part = stores.sqlite.prepare(
    "INSERT INTO observation_event_participants (participant_id, session_id, user_id, party_size) VALUES (?,?,?,?)"
  );
  for (let i = 0; i < (options.participants ?? 0); i += 1) part.run(`${id}-p${i}`, id, `${id}-u${i}`, 1);
}

function factLabels(html: string): string[] {
  return [...html.matchAll(/<span class="ev-label">([^<]+)<\/span>/g)].map((m) => m[1] ?? "");
}

test("detail states: open facts follow the mock order and keep the external-link marker", async (t) => {
  const stores = fixture(t);
  const config = { ...MOCK_EVENT_CONFIG, applicationDeadline: day(5).slice(0, 10), public_page: { ...MOCK_EVENT_CONFIG.public_page, capacity: 20 }, applyUrl: "https://example.com/apply" };
  insertStateEvent(stores, "openmock", config, day(10), day(10, 12));
  const html = await (await handleEventsV2Detail("openmock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(html, /data-event-state="open"/);
  assert.deepEqual(factLabels(html), ["日時", "申し込み締切", "場所", "集合", "雨天時", "対象", "定員", "主催", "費用", "持ち物", "出典"]);
  assert.match(html, /20名（先着順）/);
  assert.match(html, /申し込みは、主催のはままつネイチャークラブのページで受け付けています。ボタンを押すと、外部のサイトへ移ります。/);
  assert.match(html, /data-event-cta="external-signup"[^>]*href="https:\/\/example\.com\/apply"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(html, /はままつネイチャークラブのページで申し込む/);
  assert.match(html, /（外部サイト）/);
  assert.match(html, /主催が前日の18時までに参加者へ連絡します/);
  assert.match(html, /<p class="zk-closing"[^>]*>この行事の案内はここまで<\/p>/);
  assert.ok(!html.includes('data-event-cta="join"'));
});

test("detail states: full is derived from capacity and suppresses signup, keeping the unified quiet link", async (t) => {
  const stores = fixture(t);
  const config = { ...MOCK_EVENT_CONFIG, applicationDeadline: day(5).slice(0, 10), public_page: { ...MOCK_EVENT_CONFIG.public_page, capacity: 2 } };
  insertStateEvent(stores, "fullmock", config, day(10), day(10, 12), { participants: 2 });
  const html = await (await handleEventsV2Detail("fullmock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(html, /data-event-state="full"/);
  assert.match(html, /定員に達したため、申し込みは締め切りました。/);
  assert.doesNotMatch(html, /data-event-cta="join"|data-event-cta="external-signup"|\/events\/fullmock\/confirm/);
  assert.match(html, /data-event-place-records="1"><a class="zk-link" href="\/ja\/places\/pl1">連理の木の下での記録を見る<\/a>/);
  assert.deepEqual(factLabels(html), ["日時", "申し込み締切", "場所", "集合", "雨天時", "対象", "定員", "主催", "費用", "持ち物", "出典"]);
});

test("detail states: after deadline suppresses signup and keeps the quiet link", async (t) => {
  const stores = fixture(t);
  const config = { ...MOCK_EVENT_CONFIG, applicationDeadline: day(-1).slice(0, 10) };
  insertStateEvent(stores, "deadmock", config, day(10), day(10, 12));
  const html = await (await handleEventsV2Detail("deadmock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(html, /data-event-state="afterdeadline"/);
  assert.match(html, /申し込みは締め切りました。行事は予定どおり開催します。/);
  assert.doesNotMatch(html, /data-event-cta="join"|data-event-cta="external-signup"|\/events\/deadmock\/confirm/);
  assert.match(html, /data-event-place-records="1"/);
  assert.match(html, /連理の木の下での記録を見る/);
});

test("detail states: cancelled and postponed use the same ev-mark and --ev-danger token, no signup, quiet link", async (t) => {
  const stores = fixture(t);
  insertStateEvent(stores, "cancelmock", { ...MOCK_EVENT_CONFIG, cancelled: true }, day(10), day(10, 12));
  insertStateEvent(stores, "postponemock", { ...MOCK_EVENT_CONFIG, postponed: true }, day(10), day(10, 12));
  const cancelled = await (await handleEventsV2Detail("cancelmock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  const postponed = await (await handleEventsV2Detail("postponemock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(cancelled, /data-event-state="cancelled"/);
  assert.match(cancelled, /この行事は中止になりました。/);
  assert.match(cancelled, /<span class="ev-mark" data-event-mark="cancelled">中止<\/span>/);
  assert.match(postponed, /data-event-state="postponed"/);
  assert.match(postponed, /開催を延期します。新しい日時は、決まり次第、主催から連絡があります。/);
  assert.match(postponed, /<span class="ev-mark" data-event-mark="postponed">延期<\/span><s>/);
  for (const html of [cancelled, postponed]) {
    assert.match(html, /--ev-danger:#a32920/);
    assert.match(html, /\.ev-mark\{[^}]*background:var\(--ev-danger/);
    assert.doesNotMatch(html, /data-event-cta="join"|data-event-cta="external-signup"|\/confirm"/);
    assert.match(html, /data-event-place-records="1"/);
    assert.deepEqual(factLabels(html), ["日時", "場所", "集合", "主催", "出典"]);
  }
});

test("detail states: closed shows day records without meeting row, and closed with no record shows only the empty note and quiet link", async (t) => {
  const stores = fixture(t);
  insertStateEvent(stores, "closedmock", MOCK_EVENT_CONFIG, day(-20), day(-20, 12));
  insertStateEvent(stores, "closednorec", MOCK_EVENT_CONFIG, day(-20), day(-20, 12));
  stores.sqlite.prepare("INSERT INTO observation_event_live_events (live_event_id, session_id, type, actor_user_id, payload_json) VALUES (?,?, 'observation_added', ?, ?)")
    .run("closed-live", "closedmock", "u1", JSON.stringify({ observation_id: "o1", taxon_name: "アオサギ", observed_at: day(-20, 9), visibility: "public" }));
  const closed = await (await handleEventsV2Detail("closedmock", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(closed, /data-event-state="closed"/);
  assert.match(closed, /この行事は終わりました（/);
  assert.match(closed, /当日の記録/);
  assert.match(closed, /アオサギ/);
  assert.doesNotMatch(closed, /data-event-cta="join"|data-event-cta="external-signup"/);
  assert.deepEqual(factLabels(closed), ["日時", "場所", "主催", "出典"]);
  assert.doesNotMatch(closed, /<span class="ev-label">集合<\/span>/);

  const noRec = await (await handleEventsV2Detail("closednorec", "ja", null, stores.db, stores.coreDb, stores.env)).text();
  assert.match(noRec, /data-event-state="closed"/);
  assert.match(noRec, /data-event-day-record-empty="1">当日の記録はありません。/);
  assert.match(noRec, /data-event-place-records="1"/);
});

test("detail states: all non-open states have no join CTA and all labels stay localized", async (t) => {
  const stores = fixture(t);
  insertStateEvent(stores, "cancelmock", { ...MOCK_EVENT_CONFIG, cancelled: true }, day(10), day(10, 12));
  insertStateEvent(stores, "postponemock", { ...MOCK_EVENT_CONFIG, postponed: true }, day(10), day(10, 12));
  insertStateEvent(stores, "deadmock", { ...MOCK_EVENT_CONFIG, applicationDeadline: day(-1).slice(0, 10) }, day(10), day(10, 12));
  insertStateEvent(stores, "fullmock", { ...MOCK_EVENT_CONFIG, public_page: { ...MOCK_EVENT_CONFIG.public_page, capacity: 1 } }, day(10), day(10, 12), { participants: 1 });
  for (const id of ["cancelmock", "postponemock", "deadmock", "fullmock", "up2", "td", "pa"]) {
    for (const lang of ["en", "es", "pt-br"] as const) {
      const html = await (await handleEventsV2Detail(id, lang, null, stores.db, stores.coreDb, stores.env)).text();
      assert.doesNotMatch(html.replace(/<style[\s\S]*?<\/style>/g, ""), /参加する|申し込み|当日の記録|定員に達した|この行事は|連理の木の下ででの記録|雨天時|申し込み締切/, `${lang}/${id}`);
      for (const m of html.matchAll(/<script\b(?![^>]*\btype=["'](?:speculationrules|application\/json)["'])[^>]*>([\s\S]*?)<\/script>/g)) {
        assert.doesNotThrow(() => new Function(m[1] ?? ""), `${lang}/${id}`);
      }
    }
  }
});
