import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import bcrypt from "bcryptjs";
import type { D1PreparedStatement, D1Value, Env, SendEmailBinding } from "./core/env";
import worker from "./index";

const ORIGIN = "https://staging.zukan.earth";
const REQUEST = "/api/v1/auth/password-reset/request";
const COMPLETE = "/api/v1/auth/password-reset/complete";
const EMAIL = "owner@example.test";
const OLD_PASSWORD = "previous password";
const NEW_PASSWORD = "renewed password";
const ACCEPTED = { status: 200, body: { ok: true } };
const INVALID_TOKEN = { status: 400, body: { ok: false, error: "invalid_reset_token" } };

async function fixture(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of [
    "0001_core.sql", "0002_auth_session_contract.sql", "0003_auth_user_accounts.sql",
    "0031_password_reset_tokens.sql",
  ]) {
    db.exec(readFileSync(new URL(`../migrations/core/${file}`, import.meta.url), "utf8"));
  }
  const passwordHash = await bcrypt.hash(OLD_PASSWORD, 4);
  const addUser = db.prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name) VALUES (?, ?, ?, ?)");
  addUser.run("user-owner", EMAIL, passwordHash, "Owner");
  addUser.run("user-other", "other@example.test", passwordHash, "Other");

  function prepare(query: string, values: D1Value[] = []) {
    return {
      bind: (...params: D1Value[]) => prepare(query, params),
      first: async <T>() => (db.prepare(query).get(...values) as T | undefined) ?? null,
      all: async <T>() => ({ results: db.prepare(query).all(...values) as T[] }),
      execute: () => ({ meta: { changes: Number(db.prepare(query).run(...values).changes) } }),
      run: async () => prepare(query, values).execute(),
    };
  }

  const mail: Parameters<SendEmailBinding["send"]>[0][] = [];
  const env = {
    ENVIRONMENT: "staging",
    PASSWORD_RESET_ENABLED: "true",
    CORE_DB: {
      prepare,
      async batch(statements: D1PreparedStatement[]) {
        db.exec("BEGIN");
        try {
          const result = (statements as ReturnType<typeof prepare>[]).map(statement => statement.execute());
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
    USER_MAIL: { async send(message) { mail.push(message); } },
  } satisfies Partial<Env>;

  async function fetch(path: string, input?: object, headers?: HeadersInit): Promise<Response> {
    const tasks: Promise<unknown>[] = [];
    const response = await worker.fetch(new Request(ORIGIN + path, {
      method: input ? "POST" : "GET",
      headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.1", ...headers },
      body: input && JSON.stringify(input),
    }), env as unknown as Env, { waitUntil: promise => tasks.push(promise) });
    await Promise.all(tasks);
    return response;
  }

  async function post(path: string, input: object, headers?: HeadersInit) {
    const response = await fetch(path, input, headers);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() };
  }

  function link(index = 0): URL {
    const text = mail[index]?.text ?? "";
    const linkText = text.split("\n")[1];
    assert.ok(linkText);
    return new URL(linkText);
  }

  function token(index = 0): string {
    const value = link(index).searchParams.get("token");
    assert.ok(value);
    return value;
  }

  async function login(email: string, password: string) {
    const response = await fetch("/api/v1/auth/login", { email, password });
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    return cookie;
  }

  return { db, env, mail, fetch, post, link, token, login };
}

test("request returns one response for existing, missing and failed delivery", async t => {
  const { db, env, post, mail } = await fixture(t);
  assert.deepEqual(await post(REQUEST, { email: EMAIL }), ACCEPTED);
  assert.deepEqual(await post(REQUEST, { email: "missing@example.test" }), ACCEPTED);
  assert.equal(mail.length, 1);
  env.USER_MAIL.send = async () => { throw new Error("delivery failed"); };
  assert.deepEqual(await post(REQUEST, { email: EMAIL }), ACCEPTED);
  assert.equal(db.prepare("SELECT count(*) AS count FROM password_reset_tokens").get()?.count, 2);
});

test("request applies independent email and source counters to existing and missing addresses", async t => {
  const { post, mail } = await fixture(t);
  for (let index = 1; index <= 5; index++) {
    assert.deepEqual(await post(REQUEST, { email: EMAIL }, { "cf-connecting-ip": `192.0.2.${index}` }), ACCEPTED);
  }
  assert.deepEqual(await post(REQUEST, { email: ` ${EMAIL.toUpperCase()} ` }, { "cf-connecting-ip": "192.0.2.6" }), ACCEPTED);
  assert.equal(mail.length, 5);

  const source = { "cf-connecting-ip": "198.51.100.1" };
  for (let index = 0; index < 20; index++) {
    assert.deepEqual(await post(REQUEST, { email: `missing-${index}@example.test` }, source), ACCEPTED);
  }
  assert.deepEqual(await post(REQUEST, { email: "other@example.test" }, source), ACCEPTED);
  assert.equal(mail.length, 5);
  assert.deepEqual(await post(REQUEST, { email: "other@example.test" }), ACCEPTED);
  assert.equal(mail.length, 6);
});

test("request stores only the token hash and revokes previous unused tokens", async t => {
  const { db, post, token, link, mail } = await fixture(t);
  await post(REQUEST, { email: EMAIL });
  const raw = token();
  assert.match(raw, /^[a-f0-9]{64}$/);
  assert.equal(link().origin, ORIGIN);
  assert.equal(link().pathname, "/ja/auth/password-reset");
  assert.equal(mail[0]?.subject, "ZUKANのパスワード再設定");
  assert.match(mail[0]?.text ?? "", /60分.*\n心当たりがなければ/);
  const first = db.prepare("SELECT * FROM password_reset_tokens").get()!;
  assert.equal(first.token_hash, createHash("sha256").update(raw).digest("hex"));
  assert.equal(JSON.stringify(first).includes(raw), false);
  assert.match(String(first.request_source_hash), /^[a-f0-9]{64}$/);
  assert.equal(Date.parse(String(first.expires_at)) - Date.parse(String(first.created_at)), 60 * 60 * 1000);
  assert.equal(first.used_at, null);
  await post(REQUEST, { email: EMAIL });
  assert.notEqual(token(1), raw);
  assert.ok(db.prepare("SELECT used_at FROM password_reset_tokens WHERE token_id = ?").get(first.token_id!)?.used_at);
  assert.equal(db.prepare("SELECT count(*) AS count FROM password_reset_tokens WHERE used_at IS NULL").get()?.count, 1);
  assert.deepEqual(await post(COMPLETE, { token: raw, newPassword: NEW_PASSWORD }), INVALID_TOKEN);
});

test("request tolerates the missing USER_MAIL binding", async t => {
  const { env, db, post } = await fixture(t);
  Object.assign(env, { USER_MAIL: undefined });
  assert.deepEqual(await post(REQUEST, { email: EMAIL }), ACCEPTED);
  assert.equal(db.prepare("SELECT count(*) AS count FROM password_reset_tokens").get()?.count, 1);
});

test("complete permits the new password, revokes every old session and preserves other users", async t => {
  const { db, post, token, login, fetch } = await fixture(t);
  const ownerCookies = await Promise.all([login(EMAIL, OLD_PASSWORD), login(EMAIL, OLD_PASSWORD)]);
  const otherCookie = await login("other@example.test", OLD_PASSWORD);
  await post(REQUEST, { email: EMAIL });
  assert.deepEqual(await post(COMPLETE, { token: token(), newPassword: "1234567" }), {
    status: 400, body: { ok: false, error: "password_too_short" },
  });
  assert.deepEqual(await post(COMPLETE, { token: token(), newPassword: NEW_PASSWORD }), ACCEPTED);
  assert.match(String(db.prepare("SELECT password_hash FROM auth_users WHERE user_id = 'user-owner'").get()?.password_hash), /^\$2b\$12\$/);
  for (const cookie of ownerCookies) {
    assert.equal((await fetch("/api/v1/auth/session", undefined, { cookie })).status, 401);
  }
  assert.equal((await fetch("/api/v1/auth/session", undefined, { cookie: otherCookie })).status, 200);
  assert.equal((await fetch("/api/v1/auth/login", { email: EMAIL, password: OLD_PASSWORD })).status, 401);
  await login(EMAIL, NEW_PASSWORD);
});

test("complete rejects expired, consumed and unknown tokens alike, including a concurrent replay", async t => {
  const { db, post, token } = await fixture(t);
  await post(REQUEST, { email: EMAIL });
  db.exec("UPDATE password_reset_tokens SET expires_at = '2000-01-01T00:00:00.000Z'");
  assert.deepEqual(await post(COMPLETE, { token: token(), newPassword: NEW_PASSWORD }), INVALID_TOKEN);
  assert.deepEqual(await post(COMPLETE, { token: "0".repeat(64), newPassword: NEW_PASSWORD }), INVALID_TOKEN);

  await post(REQUEST, { email: EMAIL });
  const input = { token: token(1), newPassword: NEW_PASSWORD };
  const responses = await Promise.all([post(COMPLETE, input), post(COMPLETE, input)]);
  assert.equal(responses.filter(response => response.status === 200).length, 1);
  assert.deepEqual(responses.find(response => response.status !== 200), INVALID_TOKEN);
  assert.deepEqual(await post(COMPLETE, input), INVALID_TOKEN);
  assert.deepEqual(await post(COMPLETE, { ...input, token: token() }), INVALID_TOKEN);
});

test("a failed session deletion rolls back password and token changes", async t => {
  const { db, post, token, login } = await fixture(t);
  await login(EMAIL, OLD_PASSWORD);
  await post(REQUEST, { email: EMAIL });
  db.exec("CREATE TRIGGER fail_revoke BEFORE DELETE ON auth_sessions BEGIN SELECT RAISE(ABORT, 'revoke_failed'); END");
  assert.equal((await post(COMPLETE, { token: token(), newPassword: NEW_PASSWORD })).status, 503);
  assert.equal(db.prepare("SELECT used_at FROM password_reset_tokens").get()?.used_at, null);
  await login(EMAIL, OLD_PASSWORD);
});

test("both endpoints return 404 while the flag is off or absent", async t => {
  const { db, env, post } = await fixture(t);
  for (const value of [undefined, "false"]) {
    Object.assign(env, { PASSWORD_RESET_ENABLED: value });
    assert.deepEqual(await post(REQUEST, { email: EMAIL }), { status: 404, body: { ok: false, error: "not_found" } });
    assert.deepEqual(await post(COMPLETE, { token: "0".repeat(64), newPassword: NEW_PASSWORD }), { status: 404, body: { ok: false, error: "not_found" } });
  }
  assert.equal(db.prepare("SELECT count(*) AS count FROM password_reset_request_usage").get()?.count, 0);
});
