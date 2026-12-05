import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  handleAdminQualificationReview,
  handleEventDisplayPrefsGet,
  handleEventDisplayPrefsPost,
  handleEventHostAdd,
  handleEventHostAvatarGet,
  handleEventHostRemove,
  handleEventHostRespond,
  handleQualificationCreate,
  handleQualificationUpdate,
  isQualificationUnexpired,
  loadEventPublicHosts,
} from "./eventHostProfiles";
import { handleSaveAccountSettingsDetail } from "./zukanAccountSettingsDetail";

type Db = Env["CORE_DB"];

function d1(sqlite: DatabaseSync): Db {
  const make = (query: string, values: unknown[] = []) => {
    const stmt = {
      bind(...args: unknown[]) {
        return make(query, args);
      },
      async first<T>() {
        return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
      },
      async all<T>() {
        return { results: sqlite.prepare(query).all(...(values as never[])) as T[], success: true };
      },
      async run() {
        const r = sqlite.prepare(query).run(...(values as never[]));
        return { success: true, meta: { changes: Number(r.changes) } };
      },
      __exec() {
        const r = sqlite.prepare(query).run(...(values as never[]));
        return { success: true, meta: { changes: Number(r.changes) } };
      },
    };
    return stmt;
  };
  return {
    prepare: (q: string) => make(q),
    async batch(stmts: Array<{ __exec: () => unknown }>) {
      sqlite.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.__exec());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as Db;
}

function readMigration(path: string): string {
  return readFileSync(new URL(`../migrations/${path}`, import.meta.url), "utf8");
}

function setup(t: test.TestContext) {
  const coreSqlite = new DatabaseSync(":memory:");
  const obsSqlite = new DatabaseSync(":memory:");
  t.after(() => {
    coreSqlite.close();
    obsSqlite.close();
  });
  coreSqlite.exec(`
    CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
    CREATE TABLE auth_sessions (user_id TEXT, display_name TEXT);
    CREATE TABLE user_profiles (
      user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, profile_bio TEXT NOT NULL DEFAULT '', expertise TEXT NOT NULL DEFAULT '',
      avatar_object_key TEXT, avatar_mime TEXT, avatar_bytes INTEGER, avatar_sha256 TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  coreSqlite.exec(readMigration("core/0030_event_host_profiles_and_qualifications.sql"));
  obsSqlite.exec(`
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, organizer_user_id TEXT NOT NULL, config_json TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
    CREATE TABLE user_account_settings (
      user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '',
      notify_comments INTEGER NOT NULL DEFAULT 1, notify_events INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
    );
  `);
  obsSqlite.exec(readMigration("observations/0107_event_hosts.sql"));
  obsSqlite
    .prepare("INSERT INTO observation_event_sessions (session_id, organizer_user_id, config_json) VALUES ('ev1', 'org', ?)")
    .run(JSON.stringify({ public_page: { organizer_name: "みどりの会" } }));
  const core = d1(coreSqlite);
  const obs = d1(obsSqlite);
  const addUser = (id: string, name: string, opts: { banned?: number; profileName?: string; bio?: string; avatar?: boolean } = {}) => {
    coreSqlite.prepare("INSERT INTO auth_users (user_id, display_name, banned) VALUES (?, ?, ?)").run(id, name, opts.banned ?? 0);
    coreSqlite
      .prepare("INSERT INTO user_profiles (user_id, display_name, profile_bio, avatar_object_key, avatar_sha256) VALUES (?, ?, ?, ?, ?)")
      .run(id, opts.profileName ?? name, opts.bio ?? "", opts.avatar ? `profiles/${id}.png` : null, opts.avatar ? "abcdef0123456789" : null);
  };
  const setPrefs = (id: string, a: number, b: number, q: number) =>
    coreSqlite
      .prepare("INSERT INTO user_public_profile_prefs (user_id, show_avatar_on_events, show_bio_on_events, show_qualifications_on_events) VALUES (?, ?, ?, ?)")
      .run(id, a, b, q);
  const addHost = (hostId: string, userId: string, role: "organizer" | "guide", consent: string, sort = 0) =>
    obsSqlite
      .prepare(
        "INSERT INTO observation_event_hosts (host_id, session_id, user_id, host_role, consent_status, sort_order, added_by_user_id) VALUES (?, 'ev1', ?, ?, ?, ?, 'org')"
      )
      .run(hostId, userId, role, consent, sort);
  const addQual = (
    id: string,
    userId: string,
    o: { title?: string; status?: string; show?: number; expires?: string | null } = {}
  ) =>
    coreSqlite
      .prepare(
        "INSERT INTO user_qualifications (qualification_id, user_id, title, issuer_name, verification_status, show_on_events, expires_at) VALUES (?, ?, ?, '協会', ?, ?, ?)"
      )
      .run(id, userId, o.title ?? "自然観察指導員", o.status ?? "verified", o.show ?? 1, o.expires ?? null);
  return { core, obs, coreSqlite, obsSqlite, addUser, setPrefs, addHost, addQual };
}

function post(body: unknown, method = "POST") {
  return new Request("https://zukan.earth/api/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

const ME = { userId: "u1", displayName: "ユイ" };
const NOW = new Date("2026-06-01T00:00:00.000Z");

// ---------------------------------------------------------------------------
// migrations are additive only

test("migrations 0030/0107 are additive only (no DROP/DELETE/UPDATE) and create the designed tables", () => {
  const core = readMigration("core/0030_event_host_profiles_and_qualifications.sql");
  const obs = readMigration("observations/0107_event_hosts.sql");
  for (const sql of [core, obs]) {
    // Audit action literals (including 'delete') are data, not SQL statements.
    const statements = sql.replace(/--[^\n]*|'(?:''|[^'])*'/g, " ");
    assert.doesNotMatch(statements, /\b(DROP|DELETE|UPDATE|ALTER)\b/i);
  }
  for (const table of ["user_public_profile_prefs", "user_qualifications", "user_qualification_audit"]) {
    assert.match(core, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
  }
  assert.match(obs, /CREATE TABLE IF NOT EXISTS observation_event_hosts\b/);
  assert.match(core, /show_avatar_on_events INTEGER NOT NULL DEFAULT 0/);
  assert.match(core, /show_bio_on_events INTEGER NOT NULL DEFAULT 0/);
  assert.match(core, /show_qualifications_on_events INTEGER NOT NULL DEFAULT 0/);
});

// ---------------------------------------------------------------------------
// prefs

test("event-display-prefs: defaults are all OFF, own-only, partial update keeps the rest, non-boolean rejected", async (t) => {
  const { core, addUser, coreSqlite } = setup(t);
  addUser("u1", "ユイ");
  assert.equal((await handleEventDisplayPrefsGet(null, core)).status, 401);
  assert.equal((await handleEventDisplayPrefsGet({ ...ME, banned: true }, core)).status, 403);

  const first = (await (await handleEventDisplayPrefsGet(ME, core)).json()) as { prefs: Record<string, boolean>; qualifications: unknown[] };
  assert.deepEqual(first.prefs, { showAvatarOnEvents: false, showBioOnEvents: false, showQualificationsOnEvents: false });
  assert.deepEqual(first.qualifications, []);

  assert.equal((await handleEventDisplayPrefsPost(post({ showBioOnEvents: "yes" }), ME, core)).status, 400);
  assert.equal((await handleEventDisplayPrefsPost(post({ showBioOnEvents: true }), null, core)).status, 401);

  const res = await handleEventDisplayPrefsPost(post({ showBioOnEvents: true, userId: "someone-else" }), ME, core);
  assert.equal(res.status, 200);
  const next = (await (await handleEventDisplayPrefsPost(post({ showAvatarOnEvents: true }), ME, core)).json()) as { prefs: Record<string, boolean> };
  assert.deepEqual(next.prefs, { showAvatarOnEvents: true, showBioOnEvents: true, showQualificationsOnEvents: false });
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_public_profile_prefs").get()?.n, 1);
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_public_profile_prefs WHERE user_id = 'someone-else'").get()?.n, 0);
});

// ---------------------------------------------------------------------------
// qualifications lifecycle

test("qualification: registration is always pending and audited; client cannot self-verify", async (t) => {
  const { core, coreSqlite } = setup(t);
  assert.equal((await handleQualificationCreate(post({ title: "x" }), null, core)).status, 401);
  assert.equal((await handleQualificationCreate(post({ title: "  " }), ME, core)).status, 400);
  assert.equal((await handleQualificationCreate(post({ title: "x", expiresAt: "not-a-date" }), ME, core)).status, 400);

  const res = await handleQualificationCreate(
    post({ title: "自然観察指導員", issuerName: "協会", verificationStatus: "verified", verified: true }),
    ME,
    core
  );
  assert.equal(res.status, 201);
  const { qualification } = (await res.json()) as { qualification: { qualificationId: string; verificationStatus: string } };
  assert.equal(qualification.verificationStatus, "pending");
  const row = coreSqlite.prepare("SELECT verification_status, verified_by_user_id, verified_at FROM user_qualifications").get() as Record<string, unknown>;
  assert.deepEqual({ ...row }, { verification_status: "pending", verified_by_user_id: null, verified_at: null });
  const audit = coreSqlite.prepare("SELECT action, actor_user_id, user_id FROM user_qualification_audit").all();
  assert.deepEqual(audit.map((a) => ({ ...a })), [{ action: "submit", actor_user_id: "u1", user_id: "u1" }]);
});

test("qualification: renaming title or issuer sends a verified qualification back to pending (and audits it)", async (t) => {
  const { core, coreSqlite, addQual } = setup(t);
  addQual("q1", "u1", { status: "verified" });
  coreSqlite.prepare("UPDATE user_qualifications SET verified_by_user_id = 'admin', verified_at = '2026-01-01T00:00:00.000Z' WHERE qualification_id = 'q1'").run();

  const res = await handleQualificationUpdate(post({ title: "自然観察指導員（上級）" }, "PATCH"), ME, core, "q1");
  assert.equal(res.status, 200);
  const row = coreSqlite.prepare("SELECT title, verification_status, verified_by_user_id, verified_at FROM user_qualifications WHERE qualification_id = 'q1'").get() as Record<string, unknown>;
  assert.equal(row.title, "自然観察指導員（上級）");
  assert.equal(row.verification_status, "pending");
  assert.equal(row.verified_by_user_id, null);
  assert.equal(row.verified_at, null);
  assert.deepEqual(coreSqlite.prepare("SELECT action FROM user_qualification_audit WHERE qualification_id = 'q1'").all().map((a) => a.action), ["edit"]);

  // issuer rename also resets
  coreSqlite.prepare("UPDATE user_qualifications SET verification_status = 'verified' WHERE qualification_id = 'q1'").run();
  await handleQualificationUpdate(post({ issuerName: "別の協会" }, "PATCH"), ME, core, "q1");
  assert.equal(coreSqlite.prepare("SELECT verification_status AS s FROM user_qualifications WHERE qualification_id = 'q1'").get()?.s, "pending");

  // an expiry change also resets (a user must not extend a verified expiry on their own)
  coreSqlite.prepare("UPDATE user_qualifications SET verification_status = 'verified' WHERE qualification_id = 'q1'").run();
  await handleQualificationUpdate(post({ expiresAt: "2099-01-01T00:00:00Z" }, "PATCH"), ME, core, "q1");
  assert.equal(coreSqlite.prepare("SELECT verification_status AS s FROM user_qualifications WHERE qualification_id = 'q1'").get()?.s, "pending");
});

test("qualification: per-item show toggle keeps verified status and is audited; unchanged values are no-ops; others' rows are 404", async (t) => {
  const { core, coreSqlite, addQual } = setup(t);
  addQual("q1", "u1", { status: "verified" });
  addQual("q2", "someone", { status: "verified" });

  assert.equal((await handleQualificationUpdate(post({ showOnEvents: false }, "PATCH"), ME, core, "q2")).status, 404);
  assert.equal((await handleQualificationUpdate(post({ showOnEvents: "no" }, "PATCH"), ME, core, "q1")).status, 400);
  assert.equal((await handleQualificationUpdate(post({ showOnEvents: false }, "PATCH"), null, core, "q1")).status, 401);

  assert.equal((await handleQualificationUpdate(post({ showOnEvents: false }, "PATCH"), ME, core, "q1")).status, 200);
  const row = coreSqlite.prepare("SELECT verification_status AS s, show_on_events AS v FROM user_qualifications WHERE qualification_id = 'q1'").get() as { s: string; v: number };
  assert.deepEqual({ ...row }, { s: "verified", v: 0 });
  assert.deepEqual(coreSqlite.prepare("SELECT action FROM user_qualification_audit WHERE qualification_id = 'q1'").all().map((a) => a.action), ["toggle_show"]);

  // same title, same flag: nothing written
  await handleQualificationUpdate(post({ title: "自然観察指導員", showOnEvents: false }, "PATCH"), ME, core, "q1");
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_qualification_audit WHERE qualification_id = 'q1'").get()?.n, 1);
  // the other user's row is untouched
  assert.equal(coreSqlite.prepare("SELECT show_on_events AS v FROM user_qualifications WHERE qualification_id = 'q2'").get()?.v, 1);
});

test("admin review: only admins, audit row on every decision, no self-review, bad decision rejected", async (t) => {
  const { core, coreSqlite, addQual } = setup(t);
  addQual("q1", "u1", { status: "pending" });
  const ADMIN = { userId: "admin", displayName: "運営" };

  assert.equal((await handleAdminQualificationReview(post({ decision: "verified" }), null, true, core, "q1")).status, 401);
  assert.equal((await handleAdminQualificationReview(post({ decision: "verified" }), ADMIN, false, core, "q1")).status, 403);
  assert.equal((await handleAdminQualificationReview(post({ decision: "approved" }), ADMIN, true, core, "q1")).status, 400);
  assert.equal((await handleAdminQualificationReview(post({ decision: "verified" }), ADMIN, true, core, "missing")).status, 404);
  assert.equal((await handleAdminQualificationReview(post({ decision: "verified" }), ME, true, core, "q1")).status, 403, "self review");
  assert.equal(coreSqlite.prepare("SELECT verification_status AS s FROM user_qualifications").get()?.s, "pending");
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_qualification_audit").get()?.n, 0);

  const ok = await handleAdminQualificationReview(post({ decision: "verified", note: "証書を確認", expiresAt: "2099-03-31" }), ADMIN, true, core, "q1");
  assert.equal(ok.status, 200);
  let row = coreSqlite.prepare("SELECT verification_status, verified_by_user_id, verified_at, expires_at, verification_note FROM user_qualifications").get() as Record<string, unknown>;
  assert.equal(row.verification_status, "verified");
  assert.equal(row.verified_by_user_id, "admin");
  assert.ok(row.verified_at);
  assert.equal(row.expires_at, "2099-03-31T00:00:00.000Z");
  assert.equal(row.verification_note, "証書を確認");

  await handleAdminQualificationReview(post({ decision: "revoked", note: "失効" }), ADMIN, true, core, "q1");
  row = coreSqlite.prepare("SELECT verification_status, verified_by_user_id, verified_at FROM user_qualifications").get() as Record<string, unknown>;
  assert.deepEqual({ ...row }, { verification_status: "revoked", verified_by_user_id: null, verified_at: null });

  await handleAdminQualificationReview(post({ decision: "rejected" }), ADMIN, true, core, "q1");
  const audit = coreSqlite.prepare("SELECT action, actor_user_id, user_id, detail_json FROM user_qualification_audit ORDER BY rowid").all();
  assert.deepEqual(audit.map((a) => a.action), ["verify", "revoke", "reject"]);
  assert.ok(audit.every((a) => a.actor_user_id === "admin" && a.user_id === "u1"));
  assert.equal(JSON.parse(String(audit[0]?.detail_json)).from, "pending");
});

// ---------------------------------------------------------------------------
// hosts: registration + consent

test("review fails closed when the owner edits the qualification before the review batch", async (t) => {
  const { core, coreSqlite, addQual } = setup(t);
  for (const column of ["title", "issuer_name", "expires_at"] as const) {
    addQual(column, "u1", { status: "pending" });
    const racingCore: Db = {
      ...core,
      async batch(statements) {
        coreSqlite.prepare(`UPDATE user_qualifications SET ${column} = ? WHERE qualification_id = ?`)
          .run(column === "expires_at" ? "2099-01-01" : "変更後", column);
        return core.batch(statements);
      },
    };
    const response = await handleAdminQualificationReview(post({ decision: "verified" }), { userId: "admin" }, true, racingCore, column);
    assert.equal(response.status, 409, column);
    assert.equal(coreSqlite.prepare("SELECT verification_status FROM user_qualifications WHERE qualification_id = ?").get(column)?.verification_status, "pending");
  }
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_qualification_audit").get()?.n, 0);
});

test("qualification writes roll back when the audit insert fails", async (t) => {
  const { core, coreSqlite, addQual } = setup(t);
  addQual("q1", "u1", { status: "pending" });
  coreSqlite.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON user_qualification_audit BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;");
  assert.equal((await handleQualificationCreate(post({ title: "新規" }), ME, core)).status, 503);
  assert.equal(coreSqlite.prepare("SELECT COUNT(*) AS n FROM user_qualifications").get()?.n, 1);
  assert.equal((await handleAdminQualificationReview(post({ decision: "verified" }), { userId: "admin" }, true, core, "q1")).status, 503);
  assert.equal(coreSqlite.prepare("SELECT verification_status FROM user_qualifications WHERE qualification_id = 'q1'").get()?.verification_status, "pending");
});

test("hosts: self registration is accepted; inviting another person stays invited until that person accepts; only organizer can add", async (t) => {
  const { core, obs, obsSqlite, addUser } = setup(t);
  addUser("org", "かわせみ");
  addUser("guide1", "ガイドA");
  addUser("banned", "停止", { banned: 1 });
  const ORG = { userId: "org", displayName: "かわせみ" };

  assert.equal((await handleEventHostAdd(post({ hostRole: "organizer" }), null, obs, core, "ev1")).status, 401);
  assert.equal((await handleEventHostAdd(post({ hostRole: "organizer" }), ME, obs, core, "ev1")).status, 403, "non organizer");
  assert.equal((await handleEventHostAdd(post({ hostRole: "organizer" }), ORG, obs, core, "nope")).status, 404);
  assert.equal((await handleEventHostAdd(post({ hostRole: "boss" }), ORG, obs, core, "ev1")).status, 400);

  const self = (await (await handleEventHostAdd(post({ hostRole: "organizer", roleLabel: "代表" }), ORG, obs, core, "ev1")).json()) as { consentStatus: string };
  assert.equal(self.consentStatus, "accepted");

  assert.equal((await handleEventHostAdd(post({ hostRole: "guide", userId: "ghost" }), ORG, obs, core, "ev1")).status, 404);
  assert.equal((await handleEventHostAdd(post({ hostRole: "guide", userId: "banned" }), ORG, obs, core, "ev1")).status, 404);

  const invite = await handleEventHostAdd(post({ hostRole: "guide", userId: "guide1", roleLabel: "鳥の案内" }), ORG, obs, core, "ev1");
  assert.equal(invite.status, 201);
  const { hostId, consentStatus } = (await invite.json()) as { hostId: string; consentStatus: string };
  assert.equal(consentStatus, "invited");
  assert.equal((await handleEventHostAdd(post({ hostRole: "guide", userId: "guide1" }), ORG, obs, core, "ev1")).status, 409, "duplicate");

  // not visible before accepting
  assert.equal((await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).guides.length, 0);

  // nobody else (not even the organizer) can answer for the invited person
  assert.equal((await handleEventHostRespond(post({ decision: "accepted" }), ORG, obs, "ev1", hostId)).status, 404);
  assert.equal((await handleEventHostRespond(post({ decision: "accepted" }), null, obs, "ev1", hostId)).status, 401);
  assert.equal(obsSqlite.prepare("SELECT consent_status AS s FROM observation_event_hosts WHERE host_id = ?").get(hostId)?.s, "invited");

  const G = { userId: "guide1", displayName: "ガイドA" };
  assert.equal((await handleEventHostRespond(post({ decision: "maybe" }), G, obs, "ev1", hostId)).status, 400);
  assert.equal((await handleEventHostRespond(post({ decision: "accepted" }), G, obs, "ev1", hostId)).status, 200);
  assert.equal((await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).guides.length, 1);

  // decline = immediately hidden
  assert.equal((await handleEventHostRespond(post({ decision: "declined" }), G, obs, "ev1", hostId)).status, 200);
  assert.equal((await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).guides.length, 0);
});

test("host remove: only the event organizer can remove; the removed host loses accepted access and cannot re-accept", async (t) => {
  const { core, obs, obsSqlite, addUser, addHost, setPrefs } = setup(t);
  addUser("a", "ガイドA", { avatar: true });
  addUser("b", "共同主催B");
  setPrefs("a", 1, 0, 0);
  addHost("h-a", "a", "guide", "accepted");
  addHost("h-b", "b", "organizer", "accepted");
  const ORG = { userId: "org", displayName: "かわせみ" };
  const A = { userId: "a", displayName: "ガイドA" };
  const B = { userId: "b", displayName: "共同主催B" };
  const bucket = bucketWith({ "profiles/a.png": "PNGDATA" });
  const avatar = () => handleEventHostAvatarGet(new Request("https://zukan.earth/x"), obs, core, bucket, "ev1", "h-a");
  const hostIds = () => obsSqlite.prepare("SELECT host_id FROM observation_event_hosts ORDER BY host_id").all().map((r) => r.host_id);
  assert.equal((await avatar()).status, 200);

  assert.equal((await handleEventHostRemove(null, obs, "ev1", "h-a")).status, 401);
  assert.equal((await handleEventHostRemove({ ...ORG, banned: true }, obs, "ev1", "h-a")).status, 403);
  for (const actor of [ME, A, B]) {
    assert.equal((await handleEventHostRemove(actor, obs, "ev1", "h-a")).status, 403, actor.userId);
  }
  assert.equal((await handleEventHostRemove(ME, obs, "ev1", "h-unknown")).status, 403, "non organizer cannot probe host ids");
  assert.deepEqual(hostIds(), ["h-a", "h-b"]);

  const res = await handleEventHostRemove(ORG, obs, "ev1", "h-a");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, hostId: "h-a", removed: true });
  assert.deepEqual(hostIds(), ["h-b"]);
  assert.equal((await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).guides.length, 0);
  assert.equal((await avatar()).status, 404);
  assert.equal((await handleEventHostRespond(post({ decision: "accepted" }), A, obs, "ev1", "h-a")).status, 404);
  assert.deepEqual(hostIds(), ["h-b"]);
  assert.equal((await handleEventHostRemove(ORG, obs, "ev1", "h-a")).status, 404, "already removed");

  const again = await handleEventHostAdd(post({ hostRole: "guide", userId: "a" }), ORG, obs, core, "ev1");
  assert.equal(again.status, 201);
  assert.equal(((await again.json()) as { consentStatus: string }).consentStatus, "invited");
});

test("host remove: unknown event, unknown host and a host of another event are not removed; other organizers get 403", async (t) => {
  const { obs, obsSqlite, addHost } = setup(t);
  obsSqlite.prepare("INSERT INTO observation_event_sessions (session_id, organizer_user_id) VALUES ('ev2', 'org2')").run();
  addHost("h-a", "a", "guide", "invited");
  const ORG = { userId: "org" };
  const ORG2 = { userId: "org2" };
  assert.equal((await handleEventHostRemove(ORG, obs, "nope", "h-a")).status, 404);
  assert.equal((await handleEventHostRemove(ORG, obs, "ev1", "h-unknown")).status, 404);
  assert.equal((await handleEventHostRemove(ORG2, obs, "ev2", "h-a")).status, 404, "host belongs to ev1");
  assert.equal((await handleEventHostRemove(ORG2, obs, "ev1", "h-a")).status, 403, "other organizer");
  assert.equal(obsSqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_hosts").get()?.n, 1);
  assert.equal((await handleEventHostRemove(ORG, obs, "ev1", "h-a")).status, 200, "pending invitation can be withdrawn");
  assert.equal(obsSqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_hosts").get()?.n, 0);
});

// ---------------------------------------------------------------------------
// public read: fail-closed

test("loadEventPublicHosts: no host rows => empty (organizerName from config still resolves) and CORE_DB is not queried", async (t) => {
  const { obs } = setup(t);
  let coreCalls = 0;
  const spyCore = { prepare: () => { coreCalls += 1; throw new Error("must not query CORE_DB"); } } as unknown as Db;
  const section = await loadEventPublicHosts(obs, spyCore, "ev1", "ja", NOW);
  assert.deepEqual(section, { organizerName: "みどりの会", organizers: [], guides: [] });
  assert.equal(coreCalls, 0);
  assert.deepEqual((await loadEventPublicHosts(obs, null, "ev1", "ja", NOW)).organizers, []);
});

test("loadEventPublicHosts: invited/declined/banned/missing users are never shown; only field name (no real name), no user_id in output", async (t) => {
  const { core, obs, addUser, addHost } = setup(t);
  addUser("a", "フィールド名A", { profileName: "かわせみ" });
  addUser("b", "招待中B");
  addUser("c", "辞退C");
  addUser("d", "停止D", { banned: 1 });
  addHost("h-a", "a", "organizer", "accepted");
  addHost("h-b", "b", "guide", "invited");
  addHost("h-c", "c", "guide", "declined");
  addHost("h-d", "d", "guide", "accepted");
  addHost("h-x", "ghost-user", "guide", "accepted");

  const section = await loadEventPublicHosts(obs, core, "ev1", "ja", NOW);
  assert.equal(section.organizers.length, 1);
  assert.equal(section.guides.length, 0);
  const person = section.organizers[0]!;
  assert.equal(person.fieldName, "かわせみ");
  assert.equal(person.hostId, "h-a");
  assert.equal(person.avatarUrl, null);
  assert.equal(person.bio, null);
  assert.deepEqual(person.qualifications, []);
  assert.equal(person.publicProfileHref, null);
  const dump = JSON.stringify(section);
  for (const leaked of ["\"a\"", "user_id", "userId", "停止D", "招待中B", "辞退C"]) assert.ok(!dump.includes(leaked), `leaked ${leaked}`);
});

test("loadEventPublicHosts: defaults OFF hide avatar/bio/qualifications; each flag opens only its own item", async (t) => {
  const { core, obs, addUser, addHost, addQual, setPrefs } = setup(t);
  addUser("a", "ユイ", { bio: "鳥が好きです。\n毎週歩いています。", avatar: true });
  addHost("h-a", "a", "organizer", "accepted");
  addQual("q1", "a");

  let p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.deepEqual([p.avatarUrl, p.bio, p.qualifications.length], [null, null, 0], "no prefs row");

  setPrefs("a", 0, 0, 0);
  p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.deepEqual([p.avatarUrl, p.bio, p.qualifications.length], [null, null, 0], "all OFF");

  core.prepare("UPDATE user_public_profile_prefs SET show_bio_on_events = 1").run();
  p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.deepEqual([p.avatarUrl, p.bio, p.qualifications.length], [null, "鳥が好きです。 毎週歩いています。", 0]);

  core.prepare("UPDATE user_public_profile_prefs SET show_bio_on_events = 0, show_avatar_on_events = 1").run();
  p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.equal(p.bio, null);
  assert.equal(p.avatarUrl, "/api/v1/events/ev1/hosts/h-a/avatar?v=abcdef01");
  assert.ok(!p.avatarUrl!.includes("a/avatar") || p.avatarUrl!.includes("hosts/h-a"), "host_id based URL");

  core.prepare("UPDATE user_public_profile_prefs SET show_avatar_on_events = 0, show_qualifications_on_events = 1").run();
  p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.equal(p.avatarUrl, null);
  assert.deepEqual(p.qualifications, [{ title: "自然観察指導員", issuerName: "協会", verified: true }]);
});

test("loadEventPublicHosts: avatar flag ON but no stored image => no avatarUrl; bio capped at 120 chars", async (t) => {
  const { core, obs, addUser, addHost, setPrefs } = setup(t);
  addUser("a", "ユイ", { bio: "あ".repeat(300), avatar: false });
  addHost("h-a", "a", "organizer", "accepted");
  setPrefs("a", 1, 1, 1);
  const p = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
  assert.equal(p.avatarUrl, null);
  assert.equal(Array.from(p.bio!).length, 120);
});

test("qualification public rule is a strict AND of 3 flags x verification status x expiry", async (t) => {
  const { core, obs, addUser, addHost, addQual, coreSqlite } = setup(t);
  addUser("a", "ユイ", { bio: "ひとこと", avatar: true });
  addHost("h-a", "a", "organizer", "accepted");
  const statuses = ["pending", "verified", "rejected", "revoked"] as const;
  const expiries: Array<[string, string | null, boolean]> = [
    ["none", null, true],
    ["future", "2027-01-01T00:00:00.000Z", true],
    ["past", "2025-01-01T00:00:00.000Z", false],
    ["garbage", "not-a-date", false],
    ["empty", "", false],
    ["boundary", NOW.toISOString(), false],
  ];
  let n = 0;
  for (const avatarFlag of [0, 1]) for (const bioFlag of [0, 1]) for (const parentFlag of [0, 1]) {
    for (const itemFlag of [0, 1]) {
      for (const status of statuses) {
        for (const [, expires, unexpired] of expiries) {
          coreSqlite.exec("DELETE FROM user_qualifications; DELETE FROM user_public_profile_prefs;");
          coreSqlite.prepare("INSERT INTO user_public_profile_prefs (user_id, show_avatar_on_events, show_bio_on_events, show_qualifications_on_events) VALUES ('a', ?, ?, ?)").run(avatarFlag, bioFlag, parentFlag);
          addQual(`q${n++}`, "a", { status, show: itemFlag, expires });
          const person = (await loadEventPublicHosts(obs, core, "ev1", "ja", NOW)).organizers[0]!;
          assert.equal(Boolean(person.avatarUrl), avatarFlag === 1);
          assert.equal(Boolean(person.bio), bioFlag === 1);
          const shown = person.qualifications.length;
          const expected = parentFlag === 1 && itemFlag === 1 && status === "verified" && unexpired ? 1 : 0;
          assert.equal(shown, expected, `parent=${parentFlag} item=${itemFlag} status=${status} expires=${expires}`);
        }
      }
    }
  }
  assert.equal(isQualificationUnexpired("2026-05-31 23:59:59", NOW), false);
  assert.equal(isQualificationUnexpired("2026-06-01 00:00:01", NOW), true);
});

test("loadEventPublicHosts: failing CORE_DB fails closed (no persons), organizer name stays", async (t) => {
  const { obs, addHost } = setup(t);
  addHost("h-a", "a", "organizer", "accepted");
  const brokenCore = { prepare: () => { throw new Error("D1 down"); } } as unknown as Db;
  assert.deepEqual(await loadEventPublicHosts(obs, brokenCore, "ev1", "ja", NOW), { organizerName: "みどりの会", organizers: [], guides: [] });
});

test("loadEventPublicHosts: profile link only for opted-in public profiles; organizers precede guides in sort order", async (t) => {
  const { core, obs, obsSqlite, addUser, addHost } = setup(t);
  addUser("a", "A");
  addUser("b", "B");
  addUser("c", "C");
  addHost("h-g2", "c", "guide", "accepted", 2);
  addHost("h-g1", "b", "guide", "accepted", 1);
  addHost("h-o", "a", "organizer", "accepted", 5);
  obsSqlite.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('b', 1), ('c', 0)").run();
  const section = await loadEventPublicHosts(obs, core, "ev1", "en", NOW);
  assert.deepEqual(section.guides.map((g) => g.hostId), ["h-g1", "h-g2"]);
  assert.equal(section.guides[0]!.publicProfileHref, "/en/u/b");
  assert.equal(section.guides[1]!.publicProfileHref, null);
  assert.equal(section.organizers[0]!.publicProfileHref, null);
});

// ---------------------------------------------------------------------------
// avatar delivery

function bucketWith(keys: Record<string, string>) {
  return { get: async (key: string) => (key in keys ? ({ body: keys[key] } as never) : null) };
}

test("host avatar: served only when host accepted + avatar flag ON + not banned + image present; otherwise 404", async (t) => {
  const { core, obs, obsSqlite, coreSqlite, addUser, addHost, setPrefs } = setup(t);
  addUser("a", "ユイ", { avatar: true });
  addHost("h-a", "a", "organizer", "accepted");
  const bucket = bucketWith({ "profiles/a.png": "PNGDATA" });
  const get = (hostId = "h-a", sessionId = "ev1") =>
    handleEventHostAvatarGet(new Request("https://zukan.earth/x"), obs, core, bucket, sessionId, hostId);

  assert.equal((await get()).status, 404, "no prefs row");
  setPrefs("a", 0, 0, 0);
  assert.equal((await get()).status, 404, "flag OFF");
  coreSqlite.prepare("UPDATE user_public_profile_prefs SET show_avatar_on_events = 1").run();
  const ok = await get();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/png");
  assert.match(ok.headers.get("cache-control") ?? "", /public/);
  assert.equal(await ok.text(), "PNGDATA");

  const etag = ok.headers.get("etag")!;
  const notModified = await handleEventHostAvatarGet(new Request("https://zukan.earth/x", { headers: { "if-none-match": etag } }), obs, core, bucket, "ev1", "h-a");
  assert.equal(notModified.status, 304);

  assert.equal((await get("h-unknown")).status, 404, "unknown host");
  assert.equal((await get("h-a", "other-event")).status, 404, "wrong event");

  coreSqlite.prepare("UPDATE auth_users SET banned = 1").run();
  assert.equal((await get()).status, 404, "banned");
  coreSqlite.prepare("UPDATE auth_users SET banned = 0").run();
  obsSqlite.prepare("UPDATE observation_event_hosts SET consent_status = 'declined'").run();
  assert.equal((await get()).status, 404, "declined");
  obsSqlite.prepare("UPDATE observation_event_hosts SET consent_status = 'invited'").run();
  assert.equal((await get()).status, 404, "invited");
  obsSqlite.prepare("UPDATE observation_event_hosts SET consent_status = 'accepted'").run();
  coreSqlite.prepare("UPDATE user_profiles SET avatar_object_key = NULL").run();
  assert.equal((await get()).status, 404, "no image");
  coreSqlite.prepare("UPDATE user_profiles SET avatar_object_key = 'profiles/missing.png'").run();
  assert.equal((await get()).status, 404, "object missing in R2");
});

// ---------------------------------------------------------------------------
// bio single-sourcing

test("settings-detail: saving bio also writes CORE_DB.user_profiles.profile_bio (insert or update); notifications section does not", async (t) => {
  const { core, obs, coreSqlite } = setup(t);
  const save = (body: Record<string, unknown>) =>
    handleSaveAccountSettingsDetail(
      new Request("https://zukan.earth/api/v1/profile/settings-detail", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      ME,
      obs as never,
      core
    );

  // no user_profiles row yet: created
  assert.equal((await save({ section: "profile", displayName: "ユイ", bio: "はじめまして" })).status, 200);
  assert.equal(coreSqlite.prepare("SELECT profile_bio AS b FROM user_profiles WHERE user_id = 'u1'").get()?.b, "はじめまして");
  assert.equal(coreSqlite.prepare("SELECT display_name AS d FROM user_profiles WHERE user_id = 'u1'").get()?.d, "ユイ");

  // existing row (with avatar): bio updated, avatar columns preserved
  coreSqlite.prepare("UPDATE user_profiles SET avatar_object_key = 'k.png' WHERE user_id = 'u1'").run();
  await save({ section: "profile", bio: "更新しました" });
  const row = coreSqlite.prepare("SELECT profile_bio AS b, avatar_object_key AS k FROM user_profiles WHERE user_id = 'u1'").get() as { b: string; k: string };
  assert.deepEqual({ ...row }, { b: "更新しました", k: "k.png" });

  // clearing the bio clears it in CORE_DB too
  await save({ section: "profile", bio: "" });
  assert.equal(coreSqlite.prepare("SELECT profile_bio AS b FROM user_profiles WHERE user_id = 'u1'").get()?.b, "");

  // notifications-only save never touches the profile bio
  await save({ section: "profile", bio: "残す" });
  await save({ section: "notifications", notifyComments: false, bio: "ignored" });
  assert.equal(coreSqlite.prepare("SELECT profile_bio AS b FROM user_profiles WHERE user_id = 'u1'").get()?.b, "残す");
});
