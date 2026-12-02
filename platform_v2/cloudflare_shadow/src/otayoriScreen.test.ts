import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { D1Database, D1PreparedStatement, Env } from "./core/env";
import { SESSION_COOKIE_NAME } from "./core/shared";
import { OTAYORI_INBOX_STATUS_LABELS, OTAYORI_INBOX_STATUSES } from "./otayoriInbox";
import {
  OTAYORI_SCREEN_CLIENT_SCRIPT,
  OTAYORI_SCREEN_STYLES,
  otayoriErrorMessage,
  renderOtayoriScreenPage,
  resolveOtayoriFromContext,
} from "./otayoriScreen";

const MIGRATION_0029 = readFileSync(
  path.join(process.cwd(), "migrations", "core", "0029_otayori.sql"),
  "utf8",
);

function wrapSqliteD1(db: DatabaseSync): D1Database {
  const mkStmt = (query: string, values: unknown[] = []): D1PreparedStatement & { _sql: string; _values: unknown[] } => {
    let bound = values;
    const stmt = {
      _sql: query,
      _values: bound,
      bind(...args: unknown[]) {
        bound = args;
        stmt._values = args;
        return stmt;
      },
      async first<T>() {
        return (db.prepare(query).get(...(bound as never[])) as T | undefined) ?? null;
      },
      async all<T>() {
        return { results: db.prepare(query).all(...(bound as never[])) as T[] };
      },
      async run() {
        return { meta: { changes: Number(db.prepare(query).run(...(bound as never[])).changes) } };
      },
    };
    return stmt;
  };
  return {
    prepare(query: string) {
      return mkStmt(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      db.exec("BEGIN");
      try {
        const out: unknown[] = [];
        for (const s of statements as Array<D1PreparedStatement & { _sql: string; _values: unknown[] }>) {
          out.push({ meta: { changes: Number(db.prepare(s._sql).run(...(s._values as never[])).changes) } });
        }
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createOtayoriScreenEnv() {
  const core = new DatabaseSync(":memory:");
  core.exec("PRAGMA foreign_keys = ON;");
  core.exec(`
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
  `);
  core.exec(MIGRATION_0029);

  const obs = new DatabaseSync(":memory:");
  obs.exec(`
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      canonical_name TEXT NOT NULL,
      locality_label TEXT,
      public_profile_status TEXT NOT NULL DEFAULT 'public',
      superseded_by_place_id TEXT
    );
    CREATE TABLE place_policies (
      place_id TEXT NOT NULL,
      place_visibility TEXT NOT NULL,
      public_location_mode TEXT,
      valid_to TEXT,
      created_at TEXT NOT NULL
    );
  `);
  obs.prepare(
    "INSERT INTO places (place_id, canonical_name, locality_label, public_profile_status, superseded_by_place_id) VALUES (?, ?, ?, ?, NULL)",
  ).run("plc_pub", "浜名湖ガーデンパーク", "浜松市中央区村櫛町5475-1", "public");
  obs.prepare(
    "INSERT INTO places (place_id, canonical_name, locality_label, public_profile_status, superseded_by_place_id) VALUES (?, ?, ?, ?, NULL)",
  ).run("plc_priv", "秘密の調査地", "非公開住所999", "private");
  obs.prepare(
    "INSERT INTO places (place_id, canonical_name, locality_label, public_profile_status, superseded_by_place_id) VALUES (?, ?, ?, ?, NULL)",
  ).run("plc_hidden_policy", "制限付きの場所", "非公開住所888", "public");
  obs.prepare(
    "INSERT INTO place_policies (place_id, place_visibility, public_location_mode, valid_to, created_at) VALUES (?, 'hidden', 'hidden', NULL, '2026-12-01T00:00:00.000Z')",
  ).run("plc_hidden_policy");

  const hash = (token: string) => createHash("sha256").update(token).digest("hex");
  const ownerToken = "otayori-screen-owner-token";
  const otherToken = "otayori-screen-other-token";
  const adminToken = "otayori-screen-admin-token";
  const insertSession = core.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, 0, '2099-01-01T00:00:00.000Z')",
  );
  insertSession.run(hash(ownerToken), "user-screen-1", "利用者さくら", "Observer");
  insertSession.run(hash(otherToken), "user-screen-2", "別ユーザー", "Observer");
  insertSession.run(hash(adminToken), "user-screen-admin", "運営担当", "Administrator");

  const env = {
    ENVIRONMENT: "production",
    CORE_DB: wrapSqliteD1(core),
    OBS_DB: wrapSqliteD1(obs),
  } as unknown as Env;

  return {
    core,
    obs,
    env,
    ownerCookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
    otherCookie: `${SESSION_COOKIE_NAME}=${otherToken}`,
    adminCookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
  };
}

function jsonReq(url: string, method: string, options: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {
    origin: "https://zukan.earth",
    "sec-fetch-site": "same-origin",
  };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(url, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

test("guest view shows login notice, preserves from place context, and hides send form", async (t) => {
  const { core, obs, env } = createOtayoriScreenEnv();
  t.after(() => {
    core.close();
    obs.close();
  });

  const res = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori?from=%2Fja%2Fplaces%2Fplc_pub%3Fsecret%3D1"),
    env,
  );
  assert.equal(res.status, 200);
  const html = await res.text();

  assert.match(html, /data-otayori-guest-notice="1"/);
  assert.match(html, /ログインしておたよりを送る/);
  assert.match(html, /data-otayori-login-cta="1"/);
  assert.match(html, /href="\/ja\/login\?redirect=%2Fja%2Fotayori%3Ffrom%3D%252Fja%252Fplaces%252Fplc_pub"/);
  assert.match(html, /data-otayori-from-context="1"/);
  assert.match(html, /浜名湖ガーデンパーク（場所ページ）/);
  assert.doesNotMatch(html, /data-otayori-send-form="1"/);
  assert.doesNotMatch(html, /secret=1/);
  assert.doesNotMatch(html, /村櫛町5475-1/);
});

test("from context surfaces public place name without leaking private places, locality, or unsafe URLs", async (t) => {
  const { core, obs, env } = createOtayoriScreenEnv();
  t.after(() => {
    core.close();
    obs.close();
  });

  const pub = await resolveOtayoriFromContext("/ja/places/plc_pub?token=xyz#h", env.OBS_DB, "ja");
  assert.ok(pub);
  assert.equal(pub.kind, "place");
  assert.equal(pub.path, "/ja/places/plc_pub");
  assert.equal(pub.placeName, "浜名湖ガーデンパーク");
  assert.equal(pub.suggestedScreenName, "浜名湖ガーデンパーク（場所ページ）");

  const priv = await resolveOtayoriFromContext("/ja/places/plc_priv", env.OBS_DB, "ja");
  assert.ok(priv);
  assert.equal(priv.placeName, null);
  assert.doesNotMatch(priv.label, /秘密の調査地/);
  assert.doesNotMatch(priv.suggestedScreenName, /秘密の調査地/);

  const hidden = await resolveOtayoriFromContext("/ja/places/plc_hidden_policy", env.OBS_DB, "ja");
  assert.ok(hidden);
  assert.equal(hidden.placeName, null);
  assert.doesNotMatch(hidden.label, /制限付きの場所/);

  const evil = await resolveOtayoriFromContext("//evil.example/phish", env.OBS_DB, "ja");
  assert.equal(evil, null);

  const selfRef = await resolveOtayoriFromContext("/ja/otayori?from=foo", env.OBS_DB, "ja");
  assert.equal(selfRef, null);
});

test("CSP nonce, zero inline handlers or style attrs, canonical palette, no FAB, and valid inline script syntax", async (t) => {
  const { core, obs, env, ownerCookie } = createOtayoriScreenEnv();
  t.after(() => {
    core.close();
    obs.close();
  });

  for (const [url, cookie] of [
    ["https://zukan.earth/ja/otayori", undefined],
    ["https://zukan.earth/ja/otayori?from=%2Fja%2Fplaces%2Fplc_pub", ownerCookie],
    ["https://zukan.earth/ja/otayori?view=list", ownerCookie],
  ] as const) {
    const headers = cookie ? { cookie } : undefined;
    const res = await worker.fetch(new Request(url, { headers }), env);
    assert.equal(res.status, 200);
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    assert.ok(nonceMatch?.[1], `expected CSP nonce header for ${url}`);
    const nonce = nonceMatch[1];
    const html = await res.text();

    const scriptTags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    assert.ok(scriptTags.length >= 2, `expected config and behavior scripts for ${url}`);
    for (const tag of scriptTags) {
      assert.ok(tag.includes(`nonce="${nonce}"`), `script tag missing CSP nonce: ${tag}`);
    }

    const stripped = html
      .replace(/<script\b[\s\S]*?<\/script>/g, "")
      .replace(/<style\b[\s\S]*?<\/style>/g, "");
    assert.doesNotMatch(stripped, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(stripped, /javascript:/i);
    assert.doesNotMatch(stripped, /\sstyle="/i);
    assert.doesNotMatch(stripped, /data-otayori-fab|data-zukan-otayori-fab/);
  }

  const headRes = await worker.fetch(new Request("https://zukan.earth/ja/otayori", { method: "HEAD" }), env);
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), "");
  assert.match(headRes.headers.get("content-security-policy") ?? "", /'nonce-[^']+'/);

  // Canonical DESIGN.md §5.1 palette only
  const allowedColors = new Set([
    "#143F2E",
    "#0F3023",
    "#0A241A",
    "#17211B",
    "#55615A",
    "#FFFFFF",
    "#F7F7F3",
    "#68746C",
    "#DDE2DC",
    "#0055AD",
    "#146C43",
    "#8A4B00",
    "#B42318",
  ]);
  const usedColors = [...OTAYORI_SCREEN_STYLES.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0].toUpperCase());
  assert.deepEqual([...new Set(usedColors)].filter((c) => !allowedColors.has(c)), []);

  // Client inline script must parse cleanly
  assert.doesNotThrow(() => new Function(OTAYORI_SCREEN_CLIENT_SCRIPT));
});

test("all 7 canonical status labels render identically to server and never mix legacy labels when legacy letters are absent", () => {
  const threads = OTAYORI_INBOX_STATUSES.map((status, index) => ({
    threadId: `othr_${index}`,
    status,
    statusLabel: OTAYORI_INBOX_STATUS_LABELS[status],
    screenName: `画面${index}`,
    createdAt: "2026-12-03T01:00:00.000Z",
    lastActivityAt: "2026-12-03T01:00:00.000Z",
  }));

  const html = renderOtayoriScreenPage({
    lang: "ja",
    authenticated: true,
    displayName: "利用者さくら",
    fromContext: null,
    initialView: "list",
    threads,
    selectedThread: null,
  });

  for (const status of OTAYORI_INBOX_STATUSES) {
    assert.ok(
      html.includes(`data-otayori-status="${status}">${OTAYORI_INBOX_STATUS_LABELS[status]}</span>`),
      `missing exact label for ${status}: ${OTAYORI_INBOX_STATUS_LABELS[status]}`,
    );
  }
  // Legacy-only labels must not appear on threads list
  for (const legacyOnly of ["受け付けました", "対応します", "検討中", "対応しました"]) {
    assert.equal(html.includes(legacyOnly), false, `unexpected legacy label ${legacyOnly}`);
  }
  assert.doesNotMatch(html, /data-otayori-legacy-letters/);
});

test("full roundtrip: empty state -> create -> list -> detail -> staff reply -> fixed + stillTroubled -> declined reason -> delete", async (t) => {
  const { core, obs, env, ownerCookie, otherCookie, adminCookie } = createOtayoriScreenEnv();
  t.after(() => {
    core.close();
    obs.close();
  });

  // 1. Empty state (0 threads) on list view
  const emptyListRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori?view=list", { headers: { cookie: ownerCookie } }),
    env,
  );
  assert.equal(emptyListRes.status, 200);
  const emptyHtml = await emptyListRes.text();
  assert.match(emptyHtml, /data-otayori-empty="1"/);
  assert.match(emptyHtml, /まだ送ったおたよりはありません。/);
  assert.match(emptyHtml, /data-otayori-empty-send="1"/);
  assert.doesNotMatch(emptyHtml, /data-otayori-thread-item="/);

  // 2. Send screen from place-v4 ownerless card surfaces context & pre-fills screenName
  const sendPageRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori?from=%2Fja%2Fplaces%2Fplc_pub", { headers: { cookie: ownerCookie } }),
    env,
  );
  assert.equal(sendPageRes.status, 200);
  const sendHtml = await sendPageRes.text();
  assert.match(sendHtml, /data-otayori-from-context="1"/);
  assert.match(sendHtml, /浜名湖ガーデンパーク（場所ページ）/);
  assert.match(sendHtml, /name="screenName"[^>]*value="浜名湖ガーデンパーク（場所ページ）"/);

  // 3. Create thread via shipped threads API (allowed keys: body, screenName)
  const createRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: {
        body: "この場所の持ち主として登録したいです。",
        screenName: "浜名湖ガーデンパーク（場所ページ）",
      },
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json() as {
    ok: boolean;
    thread: { threadId: string; status: string; statusLabel: string };
  };
  assert.equal(created.ok, true);
  assert.equal(created.thread.status, "received");
  assert.equal(created.thread.statusLabel, "届きました");
  const tid = created.thread.threadId;

  // 4. Appears in list page with exact status label
  const listPageRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori?view=list", { headers: { cookie: ownerCookie } }),
    env,
  );
  assert.equal(listPageRes.status, 200);
  const listHtml = await listPageRes.text();
  assert.match(listHtml, new RegExp(`data-otayori-thread-item="${tid}"`));
  assert.match(listHtml, /data-otayori-status="received">届きました<\/span>/);
  assert.match(listHtml, /浜名湖ガーデンパーク（場所ページ）/);

  // 5. Another user cannot open this thread on the page (shows not found, leaks nothing)
  const otherDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/otayori?thread=${encodeURIComponent(tid)}`, { headers: { cookie: otherCookie } }),
    env,
  );
  assert.equal(otherDetailRes.status, 200);
  const otherDetailHtml = await otherDetailRes.text();
  assert.match(otherDetailHtml, /data-otayori-detail-missing="1">/);
  assert.doesNotMatch(otherDetailHtml, /この場所の持ち主として登録したいです。/);

  // 6. Staff replies -> thread detail shows お返事しました + both user and staff messages
  const replyRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/reply`, "POST", {
      cookie: adminCookie,
      body: { body: "ご連絡ありがとうございます。確認手順をお送りします。" },
    }),
    env,
  );
  assert.equal(replyRes.status, 200);

  const repliedDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/otayori?thread=${encodeURIComponent(tid)}`, { headers: { cookie: ownerCookie } }),
    env,
  );
  const repliedHtml = await repliedDetailRes.text();
  assert.match(repliedHtml, /data-otayori-thread-status="replied">お返事しました<\/span>/);
  assert.match(repliedHtml, /この場所の持ち主として登録したいです。/);
  assert.match(repliedHtml, /ご連絡ありがとうございます。確認手順をお送りします。/);
  assert.match(repliedHtml, /data-otayori-still-troubled-wrap="1" hidden/);

  // 7. Staff marks fixed -> detail shows 直りました and exposes stillTroubled path
  const fixedRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "fixed" },
    }),
    env,
  );
  assert.equal(fixedRes.status, 200);

  const fixedDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/otayori?thread=${encodeURIComponent(tid)}`, { headers: { cookie: ownerCookie } }),
    env,
  );
  const fixedHtml = await fixedDetailRes.text();
  assert.match(fixedHtml, /data-otayori-thread-status="fixed">直りました<\/span>/);
  assert.match(fixedHtml, /data-otayori-fixed-notice="1">/);
  assert.match(fixedHtml, /data-otayori-still-troubled-cta="1">まだ困っています<\/button>/);
  assert.match(fixedHtml, /data-otayori-still-troubled-wrap="1">/);

  // 8. User sends follow-up with stillTroubled: true -> returns to needs_info (もう少し教えてください)
  const stillRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", {
      cookie: ownerCookie,
      body: { body: "画面上でまだ反映されていません。", stillTroubled: true },
    }),
    env,
  );
  assert.equal(stillRes.status, 201);
  assert.equal(((await stillRes.json()) as { thread: { status: string } }).thread.status, "needs_info");

  const needsInfoDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/otayori?thread=${encodeURIComponent(tid)}`, { headers: { cookie: ownerCookie } }),
    env,
  );
  const needsInfoHtml = await needsInfoDetailRes.text();
  assert.match(needsInfoHtml, /data-otayori-thread-status="needs_info">もう少し教えてください<\/span>/);
  assert.match(needsInfoHtml, /画面上でまだ反映されていません。/);

  // 9. Staff declines with reason -> detail visibly renders 今回は見送ります + 見送りの理由 + reason body
  const declineRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "declined", body: "確認資料が不足しているため、今回は見送ります。" },
    }),
    env,
  );
  assert.equal(declineRes.status, 200);

  const declinedDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/otayori?thread=${encodeURIComponent(tid)}`, { headers: { cookie: ownerCookie } }),
    env,
  );
  const declinedHtml = await declinedDetailRes.text();
  assert.match(declinedHtml, /data-otayori-thread-status="declined">今回は見送ります<\/span>/);
  assert.match(declinedHtml, /data-otayori-decline-reason="1">/);
  assert.match(declinedHtml, /見送りの理由/);
  assert.match(declinedHtml, /確認資料が不足しているため、今回は見送ります。/);

  // 10. Delete thread -> returns to empty state on list view
  const delRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}`, "DELETE", { cookie: ownerCookie }),
    env,
  );
  assert.equal(delRes.status, 200);

  const afterDelListRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori?view=list", { headers: { cookie: ownerCookie } }),
    env,
  );
  const afterDelHtml = await afterDelListRes.text();
  assert.match(afterDelHtml, /data-otayori-empty="1">/);
  assert.doesNotMatch(afterDelHtml, new RegExp(`data-otayori-thread-item="${tid}"`));
});

test("legacy zukan_otayori_letters rows remain readable read-only when present, and hidden when absent", async (t) => {
  const { core, obs, env, ownerCookie } = createOtayoriScreenEnv();
  t.after(() => {
    core.close();
    obs.close();
  });

  // Without legacy table/rows -> no legacy section
  const cleanRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori", { headers: { cookie: ownerCookie } }),
    env,
  );
  assert.doesNotMatch(await cleanRes.text(), /data-otayori-legacy-letters/);

  // When legacy table has an existing row for this user -> read-only archive preserves read access
  core.exec(`
    CREATE TABLE zukan_otayori_letters (
      letter_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      page_path TEXT NOT NULL,
      status TEXT NOT NULL,
      reply_text TEXT,
      replied_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  core.prepare(
    "INSERT INTO zukan_otayori_letters (letter_id, user_id, sender_name, body, page_path, status, reply_text, replied_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "legacy_1",
    "user-screen-1",
    "利用者さくら",
    "旧形式の相談です",
    "/ja/",
    "replied",
    "旧形式の返事です",
    "2026-11-28T00:00:00.000Z",
    "2026-11-27T00:00:00.000Z",
    "2026-11-28T00:00:00.000Z",
  );

  const withLegacyRes = await worker.fetch(
    new Request("https://zukan.earth/ja/otayori", { headers: { cookie: ownerCookie } }),
    env,
  );
  const withLegacyHtml = await withLegacyRes.text();
  assert.match(withLegacyHtml, /data-otayori-legacy-letters="1"/);
  assert.match(withLegacyHtml, /旧形式の相談です/);
  assert.match(withLegacyHtml, /旧形式の返事です/);
});

test("error messages map 400 invalid_field, 400 invalid_body, 401, 429, and network errors to concise plain Japanese", () => {
  assert.equal(otayoriErrorMessage(400, "invalid_field", "ja"), "入力項目を確認してください。送れない項目が含まれています。");
  assert.equal(otayoriErrorMessage(400, "invalid_body", "ja"), "内容を入力してください（2000文字以内）。");
  assert.equal(otayoriErrorMessage(401, "login_required", "ja"), "ログインが必要です。ログインしてからもう一度お試しください。");
  assert.equal(otayoriErrorMessage(429, "rate_limited", "ja"), "短時間に続けて送られています。しばらく時間をおいてからお試しください。");
  assert.equal(otayoriErrorMessage(500, "internal", "ja"), "送信できませんでした。通信状態を確認して、もう一度お試しください。");
});
