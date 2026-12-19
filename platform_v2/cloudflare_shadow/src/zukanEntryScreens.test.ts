import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import worker from "./index";
import { SESSION_COOKIE_NAME } from "./core/shared";
import type { Env } from "./core/env";
import { checkFieldNameAvailability, getWaitlistStatusForEmail, isAutoAssignedFieldName, renderZukanEntryScreen, signSignupInvite, verifySignupInvite } from "./zukanEntryScreens";
import { consumeLoginLink } from "./zukanLoginLinks";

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

test("entry screens render login, invite signup without real-name input, no-invite waitlist, and waitlist done", () => {
  const login = renderZukanEntryScreen({ mode: "login", lang: "ja" });
  const signup = renderZukanEntryScreen({ mode: "register", lang: "ja", state: "signup", inviteEmail: "yamayo@gmail.com" });
  const noinvite = renderZukanEntryScreen({ mode: "register", lang: "ja" });
  const waitlist = renderZukanEntryScreen({ mode: "waitlist", lang: "ja" });

  assert.match(login, /data-entry-login-form/);
  assert.doesNotMatch(login, /\/waitlist/);
  assert.doesNotMatch(login, /data-field-name-mic|data-terms-agree/);
  assert.match(login, /パスワードは使いません。届いたリンクからログインできます。/);
  assert.match(login, /ログイン用のリンクを送る/);
  assert.match(signup, /data-entry-register-form/);
  assert.doesNotMatch(signup, /name="(?:fullName|realName|name)"|autocomplete="name"/i);
  assert.match(signup, /name="fieldName"/);
  assert.match(signup, /本名でなくて構いません/);
  assert.match(signup, /招待を確認しました。/);
  assert.match(noinvite, /data-entry-waitlist-form/);
  assert.match(noinvite, /ZUKANの登録は、いまは招待制です。/);
  assert.match(noinvite, /ウェイティングリストに登録する/);
  assert.match(waitlist, /ウェイティングリストに登録しました/);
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

test("signup screen carries the confirmed invite, field-name rules, radiogroup, license and post-register guidance in Japanese", () => {
  const html = renderZukanEntryScreen({ mode: "register", lang: "ja", state: "signup", inviteEmail: "yamayo@gmail.com", inviteToken: "v1.token.sig" });
  const text = visibleText(html);

  assert.match(html, /<h1 class="zk-place-title">アカウントを作る<\/h1>/);
  assert.match(text, /招待を確認しました。あと少しで記録をはじめられます。/);
  assert.match(text, /招待は、メールアドレス（y•••@gmail\.com）宛てに届いています。/);
  assert.match(html, /フィールドネーム（公開される名前・必須）/);
  assert.match(html, /placeholder="例：まっきー"/);
  assert.match(text, /本名でなくて構いません。/);
  assert.match(text, /使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。すでに使われている名前のときも、ここでお知らせします。/);
  assert.match(html, /data-field-name-mic/);
  assert.match(html, /data-field-name-status/);
  assert.match(html, /data-register-status/);
  assert.match(html, /href="\/ja\/terms"/);
  assert.match(html, /href="\/ja\/privacy"/);
  assert.match(html, /href="\/ja\/about"/);
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /role="radio" aria-checked="true"/);
  assert.match(html, /role="radio" aria-checked="false"/);
  assert.match(text, /記録の公開の既定/);
  assert.match(text, /公開する/);
  assert.match(text, /自分だけ/);
  assert.match(text, /記録ごとに変えられます。くわしい位置は公開されません。/);
  assert.match(text, /投稿した記録（データ）は CC0 で公開されます。写真は CC BY で公開され、撮影した人のフィールドネームが添えられます。「自分だけ」の記録は公開されません。/);
  assert.match(html, />はじめる<\/button>/);
  assert.match(text, /すでにアカウントがある方は/);
  assert.match(text, /報告・リクエスト/);
  assert.doesNotMatch(text, /確認メール|confirmation email/i);

  assert.match(html, /SpeechRecognition/);
  assert.match(html, /webkitSpeechRecognition/);
  assert.match(html, /"ja-JP"/);
  assert.match(html, /"en-US"/);
  assert.match(html, /setTimeout\(checkName,300\)/);
  assert.match(html, /\/api\/v1\/auth\/field-name\/check\?name=/);
  assert.match(html, /\/api\/v1\/auth\/register/);
  assert.match(html, /content-type":"application\/json/);
  assert.match(html, /const payload=\{fieldName/);
  assert.match(html, /location\.assign\(result\.redirect\|\|"\/record"\)/);
  for (const copy of [
    "使えます",
    "この名前は使われています",
    "この名前は使えません",
    "フィールドネームに使えない文字が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。",
    "このメールアドレスはすでに登録されています",
    "パスワードは8文字以上にしてください",
    "少し時間をおいてからもう一度どうぞ",
    "メールアドレスの形が正しくないようです。確認してください。",
  ]) {
    assert.ok(html.includes(copy), `missing Japanese copy: ${copy}`);
  }
  assert.doesNotMatch(html, /setStatus\((?:result|response)\.error/);
});

test("signup screen renders field-name error state with the same shell and English license", () => {
  const errorHtml = renderZukanEntryScreen({ mode: "register", lang: "ja", state: "signup-fnerror", fieldName: "まっきー！", inviteEmail: "yamayo@gmail.com" });
  assert.match(errorHtml, /data-state-panel="signup-fnerror"/);
  assert.match(errorHtml, /aria-invalid="true"/);
  assert.match(errorHtml, /フィールドネームに使えない文字（！）が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。/);
  assert.match(errorHtml, /value="まっきー！"/);
  assert.match(errorHtml, /class="zk-header"/);
  assert.match(errorHtml, /class="zk-footer"/);

  const en = renderZukanEntryScreen({ mode: "register", lang: "en", state: "signup", inviteEmail: "yamayo@gmail.com" });
  assert.match(en, /<h1 class="zk-place-title">Create account<\/h1>/);
  assert.match(en, /Field name \(public name, required\)/);
  assert.match(en, /Entries in the field name|You can use hiragana, katakana, kanji/);
  assert.match(en, /Published records \(data\) are released under CC0/);
  assert.match(en, /Only me/);
});

test("no-invite, expired, login error, login sent and signup failed states keep the same header and footer and one active panel", () => {
  const states = [
    ["noinvite", /招待制です/],
    ["noinvite-error", /メールアドレスの形が正しくないようです。確認してください。/],
    ["expired", /招待リンクの期限が切れています/],
    ["login", /パスワードは使いません/],
    ["login-error", /メールアドレスの形が正しくないようです。確認してください。/],
    ["login-sent", /有効期限は30分です。/],
    ["login-expired", /ログイン用リンクの期限が切れています/],
    ["signup-failed", /登録できませんでした/],
  ] as const;
  for (const [state, expected] of states) {
    const mode = state.startsWith("login") ? "login" : state === "expired" ? "register" : "register";
    const html = renderZukanEntryScreen({ mode, lang: "ja", state, initialEmail: "yamaki@", errorMessage: state === "noinvite-error" || state === "login-error" ? "メールアドレスの形が正しくないようです。確認してください。" : undefined });
    assert.match(html, expected, state);
    assert.match(html, /class="zk-header"/, state);
    assert.match(html, /class="zk-footer"/, state);
    assert.equal((html.match(/class="au-panel is-active"/g) ?? []).length, 1, state);
  }
  const expired = renderZukanEntryScreen({ mode: "register", lang: "ja", state: "expired" });
  assert.match(expired, /href="\/ja\/register"[^>]*>ウェイティングリストの案内へ</);
  assert.match(expired, /href="\/ja\/login"[^>]*>ログインへ</);
});

test("GET /ja/register serves the no-invite waiting list screen and a signed invite serves the signup screen", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const secret = "test-signup-invite-secret";
  const env = {
    CORE_DB: sqliteD1(sqlite),
    ENVIRONMENT: "staging",
    V2_OAUTH_STATE_SECRET: secret,
    ASSET_BUCKET: { get: async () => null },
  } as unknown as Env;

  const plainRes = await worker.fetch(new Request("https://zukan.earth/ja/register"), env);
  assert.equal(plainRes.status, 200);
  assert.equal(plainRes.headers.get("x-ikimon-cloudflare-native"), "zukan-entry-register");
  assert.match(plainRes.headers.get("content-security-policy") ?? "", /script-src[^;]*'nonce-[^']+'/);
  const plainBody = await plainRes.text();
  assert.match(plainBody, /data-zukan-entry="register"/);
  assert.match(plainBody, /data-state-panel="noinvite"/);
  assert.match(plainBody, /data-entry-waitlist-form/);
  assert.match(visibleText(plainBody), /アカウントを作る/);

  const token = await signSignupInvite({ email: "invited@example.com", secret });
  const signupRes = await worker.fetch(new Request(`https://zukan.earth/en/register?invite=${encodeURIComponent(token)}`), env);
  assert.equal(signupRes.status, 200);
  const signupBody = await signupRes.text();
  assert.match(signupBody, /<html lang="en">/);
  assert.match(signupBody, /data-state-panel="signup"/);
  assert.match(signupBody, /invited@example\.com/);
  assert.match(signupBody, /role="radiogroup"/);

  const expiredRes = await worker.fetch(new Request("https://zukan.earth/ja/register?invite=expired-token"), env);
  const expiredBody = await expiredRes.text();
  assert.match(expiredBody, /招待リンクの期限が切れています/);
  assert.match(expiredBody, /ウェイティングリストの案内へ/);

  const head = await worker.fetch(new Request("https://zukan.earth/ja/register", { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("register screen carries the redirect through the signup login link and submit payload", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const secret = "test-signup-invite-secret";
  const token = await signSignupInvite({ email: "invited@example.com", secret });
  const env = {
    CORE_DB: sqliteD1(sqlite),
    ENVIRONMENT: "staging",
    V2_OAUTH_STATE_SECRET: secret,
    ASSET_BUCKET: { get: async () => null },
  } as unknown as Env;

  const res = await worker.fetch(
    new Request(`https://zukan.earth/ja/register?invite=${encodeURIComponent(token)}&redirect=%2Fja%2Fevents%2Fev1`),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /href="\/ja\/login\?redirect=%2Fja%2Fevents%2Fev1"/);
  assert.match(body, /URLSearchParams\(location\.search\)\.get\("redirect"\)/);
  assert.match(body, /payload\.redirect=redirectParam/);
});

test("GET /ja/login serves the native email-link screen when no materialized login page exists", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const env = {
    CORE_DB: sqliteD1(sqlite),
    ENVIRONMENT: "staging",
    ASSET_BUCKET: { get: async () => null },
  } as unknown as Env;
  const res = await worker.fetch(new Request("https://zukan.earth/ja/login"), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-ikimon-cloudflare-native"), "zukan-entry-login");
  const body = await res.text();
  assert.match(body, /ログイン用のリンクを送る/);
  assert.match(body, /パスワードは使いません/);
  assert.doesNotMatch(body, /name="password"/);
});

test("signup invite token verifies email and rejects expired or tampered tokens", async () => {
  const secret = "test-signup-invite-secret";
  const token = await signSignupInvite({ email: "a@example.com", secret, nowMs: 1000, ttlMs: 1000 });
  assert.equal((await verifySignupInvite(token, secret, 1500)).ok, true);
  assert.deepEqual(await verifySignupInvite(token, secret, 2500), { ok: false, reason: "expired" });
  assert.deepEqual(await verifySignupInvite(`${token}x`, secret, 1500), { ok: false, reason: "invalid" });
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

test("field names accept Japanese, Latin letters and numbers with only the three symbols ・ - _", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec("CREATE TABLE users (user_id TEXT PRIMARY KEY, display_name TEXT); CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT)");
  const db = sqliteD1(sqlite);
  for (const valid of ["まっきー", "カワセミ花子", "Field-Name_1", "山・川"]) {
    const result = await checkFieldNameAvailability(db, valid);
    assert.equal(result.ok, true, valid);
  }
  for (const invalid of ["まっきー！", "name@example", "a/b", "a!b"]) {
    assert.deepEqual(await checkFieldNameAvailability(db, invalid), { ok: false, available: false, error: "invalid_field_name" }, invalid);
  }
});

test("POST /api/v1/waitlist stores the email and redirects to the waitlist done page", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const env = { CORE_DB: sqliteD1(sqlite), ENVIRONMENT: "staging" } as unknown as Env;

  const invalid = await worker.fetch(new Request("https://zukan.earth/api/v1/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "not-an-email", locale: "ja" }),
  }), env);
  assert.equal(invalid.status, 400);
  assert.equal(((await invalid.json()) as { error: string }).error, "invalid_email");

  const first = await worker.fetch(new Request("https://zukan.earth/api/v1/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "Waiting@Example.com", locale: "ja", sourcePath: "/ja/register" }),
  }), env);
  assert.equal(first.status, 200);
  const firstBody = await first.json() as { ok: boolean; alreadyRegistered: boolean; redirect: string };
  assert.equal(firstBody.ok, true);
  assert.equal(firstBody.alreadyRegistered, false);
  assert.equal(firstBody.redirect, "/ja/waitlist");
  assert.match(first.headers.get("set-cookie") ?? "", /zk_waiting_email=waiting%40example\.com/);
  const stored = sqlite.prepare("SELECT email, locale, source_path FROM zukan_waitlist WHERE email = ?").get("waiting@example.com") as { email: string; locale: string; source_path: string };
  assert.equal(stored.email, "waiting@example.com");
  assert.equal(stored.locale, "ja");
  assert.equal(stored.source_path, "/ja/register");

  const second = await worker.fetch(new Request("https://zukan.earth/api/v1/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "waiting@example.com", locale: "en" }),
  }), env);
  assert.equal(second.status, 200);
  const secondBody = await second.json() as { alreadyRegistered: boolean; redirect: string };
  assert.equal(secondBody.alreadyRegistered, true);
  assert.equal(secondBody.redirect, "/en/waitlist");

  const done = await worker.fetch(new Request("https://zukan.earth/ja/waitlist", {
    headers: { cookie: (first.headers.get("set-cookie") ?? "").split(";")[0] ?? "" },
  }), env);
  const doneHtml = await done.text();
  assert.match(doneHtml, /ウェイティングリストに登録しました/);
  assert.match(doneHtml, /招待の準備ができたら、登録したメールアドレスへ連絡します。/);
  assert.match(doneHtml, /waiting@example\.com/);
});

test("login link request responds uniformly, rejects malformed tokens through the expired state, and keeps tokens one-time", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT, display_name TEXT NOT NULL, role_name TEXT, rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE account_waitlist (user_id TEXT PRIMARY KEY, email TEXT, display_name TEXT, created_at TEXT, released_at TEXT, released_by TEXT);
    CREATE TABLE password_reset_tokens (token_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL, request_source_hash TEXT NOT NULL);
    CREATE TABLE password_reset_request_usage (window_start INTEGER NOT NULL, scope TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (window_start, scope));
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, display_name TEXT NOT NULL, role_name TEXT NOT NULL, rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, ip_address TEXT, user_agent TEXT, last_used_at TEXT);
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
  `);
  sqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run("u1");
  sqlite.prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, rank_label, banned) VALUES (?, ?, ?, ?, ?, ?, 0)").run("u1", "user@example.com", null, "フィールド", "Observer", "観察者");
  const env = { CORE_DB: sqliteD1(sqlite), ENVIRONMENT: "staging", USER_MAIL: { send: async () => ({}) } } as unknown as Env;

  const unknown = await worker.fetch(new Request("https://zukan.earth/api/v1/auth/login-link/request", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "nobody@example.com" }),
  }), env);
  assert.equal(unknown.status, 200);
  assert.deepEqual(await unknown.json(), { ok: true });
  const invalidFormat = await worker.fetch(new Request("https://zukan.earth/api/v1/auth/login-link/request", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "not-an-email" }),
  }), env);
  assert.equal(invalidFormat.status, 200);
  assert.deepEqual(await invalidFormat.json(), { ok: true });

  const expired = await worker.fetch(new Request("https://zukan.earth/ja/auth/login-link?token=invalid"), env);
  assert.equal(expired.status, 200);
  const expiredHtml = await expired.text();
  assert.match(expiredHtml, /ログイン用リンクの期限が切れています/);
  assert.match(expiredHtml, /href="\/ja\/login"[^>]*>もう一度送る</);
  assert.equal(await consumeLoginLink(env, "invalid"), null);

  const consumed = await worker.fetch(new Request("https://zukan.earth/api/v1/auth/login-link/request", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ email: "user@example.com", redirect: "/ja/profile" }),
  }), env);
  assert.equal(consumed.status, 200);
  assert.deepEqual(await consumed.json(), { ok: true });
});
