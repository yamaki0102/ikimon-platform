import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import worker from "./index";
import { SESSION_COOKIE_NAME } from "./core/shared";
import type { Env } from "./core/env";
import { checkFieldNameAvailability, getWaitlistStatusForEmail, isAutoAssignedFieldName, renderZukanEntryScreen } from "./zukanEntryScreens";

function sqliteD1(sqlite: DatabaseSync): Env["CORE_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          if (query.trim().startsWith("CREATE TABLE")) {
            sqlite.exec(query);
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
      };
      return stmt as unknown as ReturnType<Env["CORE_DB"]["prepare"]>;
    },
  } as unknown as Env["CORE_DB"];
}

test("entry screens render login, field-name register without real-name input, and waitlist", () => {
  const login = renderZukanEntryScreen({ mode: "login", lang: "ja" });
  const register = renderZukanEntryScreen({ mode: "register", lang: "ja" });
  const waitlist = renderZukanEntryScreen({ mode: "waitlist", lang: "ja" });

  assert.match(login, /data-entry-login-form/);
  assert.doesNotMatch(login, /\/waitlist/);
  assert.doesNotMatch(login, /data-field-name-mic|data-terms-agree/);
  assert.match(register, /data-entry-register-form/);
  assert.doesNotMatch(register, /\/waitlist/);
  assert.match(register, /name="fieldName"/);
  assert.doesNotMatch(register, /name="(?:fullName|realName|name)"|autocomplete="name"/i);
  assert.match(register, /本名は使いません/);
  assert.match(waitlist, /data-entry-waitlist-form/);
  assert.doesNotMatch(waitlist, /data-field-name-mic|data-terms-agree/);
});

function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("register screen contains the sample A3 field-name, mic, terms, and post-register guidance in Japanese", () => {
  const html = renderZukanEntryScreen({ mode: "register", lang: "ja" });
  const text = visibleText(html);

  assert.match(html, /<h1>新規登録<\/h1>/);
  assert.match(text, /ZUKAN で使う名前を決めます。本名は使いません。/);
  assert.match(text, /フィールドネーム/);
  assert.match(html, /placeholder="例：やまけん"/);
  assert.match(text, /この名前が、記録やプロフィールに出ます。あとから変えられます。/);
  assert.match(html, /data-field-name-mic/);
  assert.match(html, /data-field-name-status/);
  assert.match(html, /data-register-status/);
  assert.match(html, /data-terms-agree/);
  assert.match(html, /href="\/ja\/terms"/);
  assert.match(html, /href="\/ja\/privacy"/);
  assert.match(html, /利用規約<\/a>と<a href="\/ja\/privacy">プライバシーポリシー<\/a>に同意します/);
  assert.match(html, /placeholder="8文字以上"/);
  assert.match(html, /minlength="8"/);
  assert.match(html, />登録する<\/button>/);
  assert.match(text, /登録したらそのまま使えます。料金はかかりません。/);
  assert.doesNotMatch(text, /確認メール|confirmation email/i);

  assert.match(html, /SpeechRecognition/);
  assert.match(html, /webkitSpeechRecognition/);
  assert.match(html, /"ja-JP"/);
  assert.match(html, /"en-US"/);
  assert.match(html, /setTimeout\(checkName,300\)/);
  assert.match(html, /\/api\/v1\/auth\/field-name\/check\?name=/);
  assert.match(html, /\/api\/v1\/auth\/register/);
  assert.match(html, /content-type":"application\/json/);
  assert.match(html, /const payload=\{fieldName:/);
  assert.match(html, /location\.assign\(result\.redirect\|\|"\/record"\)/);
  for (const copy of [
    "使えます",
    "この名前は使われています",
    "この名前は使えません",
    "利用規約とプライバシーポリシーへの同意が必要です",
    "このメールアドレスはすでに登録されています",
    "パスワードは8文字以上にしてください",
    "少し時間をおいてからもう一度どうぞ",
    "メールアドレスの形式を確認してください",
    "名前を確認してください",
  ]) {
    assert.ok(html.includes(copy), `missing Japanese copy: ${copy}`);
  }
  assert.doesNotMatch(html, /setStatus\((?:result|response)\.error/);
});

test("register screen localizes the sample A3 elements and errors in English", () => {
  const html = renderZukanEntryScreen({ mode: "register", lang: "en" });
  const text = visibleText(html);

  assert.match(html, /<h1>Create account<\/h1>/);
  assert.match(text, /Decide the name you'll use on ZUKAN\. Don't use your real name\./);
  assert.match(text, /Field name/);
  assert.match(html, /placeholder="e\.g\. yamakens"/);
  assert.match(text, /This name appears on your records and profile\. You can change it later\./);
  assert.match(html, /href="\/en\/terms"/);
  assert.match(html, /href="\/en\/privacy"/);
  assert.match(text, /I agree to the Terms of Use and Privacy Policy/);
  assert.match(html, /placeholder="8 characters or more"/);
  assert.match(html, /minlength="8"/);
  assert.match(html, />Register<\/button>/);
  assert.match(text, /You can use it right after registering\. It's free\./);
  assert.doesNotMatch(text, /確認メール/);

  for (const copy of [
    "Available",
    "This name is taken",
    "This name can't be used",
    "Please agree to the Terms of Use and Privacy Policy",
    "This email address is already registered",
    "Password must be 8 characters or more",
    "Please wait a moment and try again",
    "Check the email address format",
    "Check your name",
  ]) {
    assert.ok(html.includes(copy), `missing English copy: ${copy}`);
  }
});

test("GET /ja/register and /en/register serve the native zukan register screen", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const env = {
    CORE_DB: sqliteD1(sqlite),
    ENVIRONMENT: "staging",
    ASSET_BUCKET: { get: async () => null },
  } as unknown as Env;

  for (const [path, heading, lang] of [
    ["/ja/register", "新規登録", "ja"],
    ["/en/register", "Create account", "en"],
  ] as const) {
    const res = await worker.fetch(new Request(`https://zukan.earth${path}`), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-ikimon-cloudflare-native"), "zukan-entry-register");
    assert.match(res.headers.get("content-security-policy") ?? "", /script-src[^;]*'nonce-[^']+'/);
    const body = await res.text();
    assert.match(body, /data-zukan-entry="register"/);
    assert.match(body, new RegExp(`<html lang="${lang}">`));
    assert.match(body, /data-field-name-mic/);
    assert.ok(visibleText(body).includes(heading));
  }

  const head = await worker.fetch(new Request("https://zukan.earth/ja/register", { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("register screen carries the redirect through the login link and the submit payload", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const env = {
    CORE_DB: sqliteD1(sqlite),
    ENVIRONMENT: "staging",
    ASSET_BUCKET: { get: async () => null },
  } as unknown as Env;

  const res = await worker.fetch(
    new Request("https://zukan.earth/ja/register?redirect=%2Fja%2Fevents%2Fev1"),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /href="\/ja\/login\?redirect=%2Fja%2Fevents%2Fev1"/);
  assert.match(body, /URLSearchParams\(location\.search\)\.get\("redirect"\)/);
  assert.match(body, /payload\.redirect=redirectParam/);

  const plain = await worker.fetch(new Request("https://zukan.earth/ja/register"), env);
  const plainBody = await plain.text();
  assert.match(plainBody, /href="\/ja\/login"/);
  assert.doesNotMatch(plainBody, /\/ja\/login\?redirect=/);
});

test("field name duplicate check inspects auth_users when users table has no display_name column", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE auth_users (
      user_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      display_name TEXT NOT NULL,
      role_name TEXT NOT NULL DEFAULT 'Observer',
      rank_label TEXT,
      banned INTEGER NOT NULL DEFAULT 0
    );
  `);
  sqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run("u-auth-1");
  sqlite.prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name) VALUES (?, ?, ?, ?)").run(
    "u-auth-1",
    "aosagi@example.com",
    null,
    "アオサギ太郎"
  );
  const db = sqliteD1(sqlite);

  assert.deepEqual(await checkFieldNameAvailability(db, " アオサギ太郎 "), {
    ok: true,
    available: false,
    normalizedName: "アオサギ太郎"
  });
  assert.deepEqual(await checkFieldNameAvailability(db, "カワセミ花子"), {
    ok: true,
    available: true,
    normalizedName: "カワセミ花子"
  });
});

test("auto-assigned observer field name pattern is recognized without matching user-chosen names", () => {
  for (const name of [
    "observer-0123abcd",
    "observer-0123456789ab",
    "observer-0123456789abcdef",
    "observer-0123456789abcdef0123456789abcdef",
    "observer-0123abcd-2",
    "observer-0123456789abcdef-17",
    "observer-ABCDEF12"
  ]) {
    assert.equal(isAutoAssignedFieldName(name), true, name);
  }
  for (const name of [
    "やまけん",
    "かわせみ",
    "observer",
    "observer-0123abc",
    "observer-0123456789abcdef0",
    "observer-0123abcg",
    "observer-0123abcd-",
    "observer-0123abcd-x",
    "observer-0123abcd-2-3",
    "my-observer-0123abcd",
    "observer_0123abcd"
  ]) {
    assert.equal(isAutoAssignedFieldName(name), false, name);
  }
});

test("auto-assigned observer field name pattern enforces hex length and numbered suffix boundaries", () => {
  assert.equal(isAutoAssignedFieldName("observer-0123abc"), false);
  assert.equal(isAutoAssignedFieldName("observer-012345678"), false);
  assert.equal(isAutoAssignedFieldName("observer-0123abcd-1"), false);
  assert.equal(isAutoAssignedFieldName("observer-0123abcd-2"), true);
  assert.equal(isAutoAssignedFieldName("observer-0123abcd-101"), true);
  assert.equal(isAutoAssignedFieldName("observer-0123abcd-102"), false);
  assert.equal(isAutoAssignedFieldName("observer-0123456789abcdef0123456789abcdef"), true);
});

test("user-chosen field names cannot take the auto-assigned observer namespace while internal resolution can", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT); CREATE TABLE users (user_id TEXT PRIMARY KEY)");
  const db = sqliteD1(sqlite);

  for (const name of [
    "observer-0123abcd",
    " observer-0123456789abcd ",
    "observer-0123456789abcdef",
    "observer-0123abcd-2",
    "OBSERVER-ABCDEF12"
  ]) {
    assert.deepEqual(await checkFieldNameAvailability(db, name), {
      ok: false,
      available: false,
      error: "invalid_field_name"
    });
    const internal = await checkFieldNameAvailability(db, name, { allowAutoAssigned: true });
    assert.equal(internal.ok, true, name);
    assert.equal(internal.ok && internal.available, true, name);
  }
  assert.deepEqual(await checkFieldNameAvailability(db, "かわせみ"), {
    ok: true,
    available: true,
    normalizedName: "かわせみ"
  });
});

test("field name duplicate check and waitlist status retrieval enforce validation and lookup", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE users (user_id TEXT PRIMARY KEY, display_name TEXT)");
  sqlite.prepare("INSERT INTO users (user_id, display_name) VALUES (?, ?)").run("u-1", "アオサギ太郎");
  const db = sqliteD1(sqlite);

  const invalid = await checkFieldNameAvailability(db, "   ");
  assert.equal(invalid.ok, false);

  const taken = await checkFieldNameAvailability(db, " アオサギ太郎 ");
  assert.deepEqual(taken, { ok: true, available: false, normalizedName: "アオサギ太郎" });

  const free = await checkFieldNameAvailability(db, "カワセミ花子");
  assert.deepEqual(free, { ok: true, available: true, normalizedName: "カワセミ花子" });

  const badEmail = await getWaitlistStatusForEmail(db, "not-an-email");
  assert.equal(badEmail.ok, false);

  const missing = await getWaitlistStatusForEmail(db, "new@example.com");
  assert.deepEqual(missing, { ok: true, registered: false, status: "not_registered", registeredAt: null });

  sqlite.prepare("INSERT INTO zukan_waitlist (id, email, locale, source_path, created_at) VALUES (?, ?, ?, ?, ?)").run(
    "wl_1",
    "waiting@example.com",
    "ja",
    "/ja/waitlist",
    1700000000000
  );
  const waiting = await getWaitlistStatusForEmail(db, "waiting@example.com");
  assert.deepEqual(waiting, { ok: true, registered: true, status: "waiting", registeredAt: 1700000000000 });
});

test("GET /api/v1/waitlist/status rejects unauthenticated/banned requests with 401 and blocks non-admin lookups with 403", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY, email TEXT, display_name TEXT);
    CREATE TABLE auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role_name TEXT NOT NULL,
      rank_label TEXT,
      banned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE TABLE zukan_waitlist (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, locale TEXT NOT NULL, source_path TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const memberToken = "member-secret-token";
  const adminToken = "admin-secret-token";
  const bannedAdminToken = "banned-admin-token";
  sqlite.prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha(memberToken), "u-member", "一般", "member", 0, expiresAt
  );
  sqlite.prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha(adminToken), "u-admin", "管理", "admin", 0, expiresAt
  );
  sqlite.prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha(bannedAdminToken), "u-banned", "停止管理", "admin", 1, expiresAt
  );
  sqlite.prepare("INSERT INTO zukan_waitlist (id, email, locale, source_path, created_at) VALUES (?, ?, ?, ?, ?)").run(
    "wl_1",
    "waiting@example.com",
    "ja",
    "/ja/waitlist",
    1700000000000,
  );
  const env = { CORE_DB: sqliteD1(sqlite), ENVIRONMENT: "staging" } as unknown as Env;

  // 1) Unauthenticated -> 401 regardless of whether email exists or not (no enumeration)
  for (const email of ["waiting@example.com", "unknown@example.com", ""]) {
    const res = await worker.fetch(new Request(`https://zukan.earth/api/v1/waitlist/status?email=${encodeURIComponent(email)}`), env);
    assert.equal(res.status, 401);
    const body = (await res.json()) as { ok: boolean; error: string; registered?: unknown; status?: unknown };
    assert.equal(body.ok, false);
    assert.equal(body.registered, undefined);
    assert.equal(body.status, undefined);
  }

  // 2) Logged-in non-admin member (even querying own email) -> 403
  const otherRes = await worker.fetch(
    new Request("https://zukan.earth/api/v1/waitlist/status?email=waiting%40example.com", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
    }),
    env,
  );
  assert.equal(otherRes.status, 403);

  const selfRes = await worker.fetch(
    new Request("https://zukan.earth/api/v1/waitlist/status?email=self%40example.com", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${memberToken}` },
    }),
    env,
  );
  assert.equal(selfRes.status, 403);

  // 3) Banned admin -> 401
  const bannedRes = await worker.fetch(
    new Request("https://zukan.earth/api/v1/waitlist/status?email=waiting%40example.com", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${bannedAdminToken}` },
    }),
    env,
  );
  assert.equal(bannedRes.status, 401);

  // 4) Admin -> 200
  const adminRes = await worker.fetch(
    new Request("https://zukan.earth/api/v1/waitlist/status?email=waiting%40example.com", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
    }),
    env,
  );
  assert.equal(adminRes.status, 200);
  assert.equal(((await adminRes.json()) as { status: string }).status, "waiting");
});
