import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { D1Database, D1PreparedStatement, Env, ExecutionContext, ScheduledController } from "./core/env";
import { SESSION_COOKIE_NAME } from "./core/shared";
import {
  OTAYORI_INBOX_STATUS_LABELS,
  OTAYORI_INBOX_STATUSES,
  OTAYORI_THREAD_RATE_LIMIT_PER_HOUR,
  purgeExpiredOtayoriThreads,
  runScheduledOtayoriPurge,
  shouldRunDailyOtayoriPurgeSchedule,
} from "./otayoriInbox";

const MIGRATION_0029 = readFileSync(
  path.join(process.cwd(), "migrations", "core", "0029_otayori.sql"),
  "utf8"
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

function createOtayoriTestEnv(withMigration = true) {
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
  if (withMigration) {
    core.exec(MIGRATION_0029);
  }
  const hash = (t: string) => createHash("sha256").update(t).digest("hex");
  const ownerToken = "otayori-owner-token";
  const otherToken = "otayori-other-token";
  const adminToken = "otayori-admin-token";
  const insertSession = core.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, 0, '2099-01-01T00:00:00.000Z')"
  );
  insertSession.run(hash(ownerToken), "user-1", "利用者1", "Observer");
  insertSession.run(hash(otherToken), "user-2", "利用者2", "Observer");
  insertSession.run(hash(adminToken), "user-admin", "運営担当", "Administrator");

  const noopDb: D1Database = {
    prepare() {
      const stmt: D1PreparedStatement = {
        bind() { return stmt; },
        async first() { return null; },
        async all() { return { results: [] }; },
        async run() { return { meta: { changes: 0 } }; },
      };
      return stmt;
    },
    async batch() { return []; },
  };

  const env = {
    ENVIRONMENT: "production",
    CORE_DB: wrapSqliteD1(core),
    OBS_DB: noopDb,
  } as unknown as Env;

  return {
    core,
    env,
    ownerCookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
    otherCookie: `${SESSION_COOKIE_NAME}=${otherToken}`,
    adminCookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
  };
}

function jsonReq(url: string, method: string, options: { cookie?: string; body?: unknown; origin?: string; secFetchSite?: string } = {}) {
  const headers: Record<string, string> = {
    origin: options.origin ?? "https://zukan.earth",
    "sec-fetch-site": options.secFetchSite ?? "same-origin",
  };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(url, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

test("otayori inbox defines the 7 canonical statuses and labels in one map", () => {
  assert.deepEqual(OTAYORI_INBOX_STATUSES, [
    "received",
    "read",
    "needs_info",
    "in_progress",
    "fixed",
    "replied",
    "declined",
  ]);
  assert.deepEqual(OTAYORI_INBOX_STATUS_LABELS, {
    received: "届きました",
    read: "読みました",
    needs_info: "もう少し教えてください",
    in_progress: "直しています",
    fixed: "直りました",
    replied: "お返事しました",
    declined: "今回は見送ります",
  });
});

test("migration 0029 applies idempotently with required tables, constraints, and indexes", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(MIGRATION_0029);
  db.exec(MIGRATION_0029);

  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>)
    .map((r) => r.name);
  assert.ok(tables.includes("otayori_threads"));
  assert.ok(tables.includes("otayori_messages"));

  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_otayori_%' ORDER BY name").all() as Array<{ name: string }>)
    .map((r) => r.name);
  assert.ok(indexes.includes("idx_otayori_threads_user_id"));
  assert.ok(indexes.includes("idx_otayori_threads_last_activity_at"));
  assert.ok(indexes.includes("idx_otayori_messages_thread_id"));

  assert.throws(() => {
    db.prepare(
      "INSERT INTO otayori_threads (thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at) VALUES ('t1', 'u1', 'invalid', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')"
    ).run();
  });
});

test("authz enforces 401 unauthenticated, 403 cross-user thread access, and 403 non-admin or cross-origin admin endpoints", async (t) => {
  const { core, env, ownerCookie, otherCookie, adminCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  assert.equal(
    (await worker.fetch(jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", { body: { body: "未ログイン" } }), env)).status,
    401
  );
  assert.equal(
    (await worker.fetch(new Request("https://zukan.earth/api/v1/otayori/threads"), env)).status,
    401
  );
  assert.equal(
    (await worker.fetch(jsonReq("https://zukan.earth/api/v1/admin/otayori/threads", "GET"), env)).status,
    401
  );

  const createdRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: { body: "地図のピンが見づらいです" },
    }),
    env
  );
  assert.equal(createdRes.status, 201);
  const created = await createdRes.json() as { thread: { threadId: string; screenName: string | null } };
  assert.equal(created.thread.screenName, null);
  const tid = created.thread.threadId;

  assert.equal(
    (await worker.fetch(new Request(`https://zukan.earth/api/v1/otayori/threads/${tid}`, { headers: { cookie: otherCookie } }), env)).status,
    403
  );
  assert.equal(
    (await worker.fetch(jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", { cookie: otherCookie, body: { body: "他人の追記" } }), env)).status,
    403
  );
  assert.equal(
    (await worker.fetch(jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}`, "DELETE", { cookie: otherCookie }), env)).status,
    403
  );

  assert.equal(
    (await worker.fetch(jsonReq("https://zukan.earth/api/v1/admin/otayori/threads", "GET", { cookie: ownerCookie }), env)).status,
    403
  );
  assert.equal(
    (await worker.fetch(jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}`, "GET", { cookie: ownerCookie }), env)).status,
    403
  );
  assert.equal(
    (await worker.fetch(jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/reply`, "POST", { cookie: ownerCookie, body: { body: "勝手な返事" } }), env)).status,
    403
  );
  assert.equal(
    (await worker.fetch(jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", { cookie: ownerCookie, body: { status: "read" } }), env)).status,
    403
  );

  assert.equal(
    (await worker.fetch(jsonReq("https://zukan.earth/api/v1/admin/otayori/threads", "GET", {
      cookie: adminCookie,
      origin: "https://evil.example",
      secFetchSite: "cross-site",
    }), env)).status,
    403
  );
});

test("roundtrip flow: create -> own history/detail -> admin read/reply -> replied, without exposing view time or read count", async (t) => {
  const { core, env, ownerCookie, otherCookie, adminCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  const createRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: { body: "検索で鳥の名前が出にくいです", screenName: "図鑑検索" },
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json() as {
    ok: boolean;
    thread: Record<string, unknown>;
    message: { authorKind: string; body: string };
  };
  assert.equal(created.ok, true);
  assert.equal(created.thread.status, "received");
  assert.equal(created.thread.statusLabel, "届きました");
  assert.equal(created.thread.screenName, "図鑑検索");
  assert.equal(created.message.authorKind, "user");
  const tid = String(created.thread.threadId);
  const initialActivityAt = String(created.thread.lastActivityAt);

  const otherListRes = await worker.fetch(new Request("https://zukan.earth/api/v1/otayori/threads", { headers: { cookie: otherCookie } }), env);
  assert.equal(otherListRes.status, 200);
  const otherList = await otherListRes.json() as { threads: unknown[] };
  assert.equal(otherList.threads.length, 0);

  const ownerListRes = await worker.fetch(new Request("https://zukan.earth/api/v1/otayori/threads", { headers: { cookie: ownerCookie } }), env);
  assert.equal(ownerListRes.status, 200);
  const ownerList = await ownerListRes.json() as { threads: Array<Record<string, unknown>> };
  assert.equal(ownerList.threads.length, 1);
  assert.equal(ownerList.threads[0]!.threadId, tid);
  assert.equal(ownerList.threads[0]!.statusLabel, "届きました");

  const adminListRes = await worker.fetch(jsonReq("https://zukan.earth/api/v1/admin/otayori/threads", "GET", { cookie: adminCookie }), env);
  assert.equal(adminListRes.status, 200);
  const adminList = await adminListRes.json() as { threads: Array<{ threadId: string; userId: string }> };
  assert.equal(adminList.threads.length, 1);
  assert.equal(adminList.threads[0]!.userId, "user-1");

  const adminDetailRes = await worker.fetch(jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}`, "GET", { cookie: adminCookie }), env);
  assert.equal(adminDetailRes.status, 200);

  const readStatusRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "read" },
    }),
    env
  );
  assert.equal(readStatusRes.status, 200);

  const ownerDetailBeforeReplyRes = await worker.fetch(
    new Request(`https://zukan.earth/api/v1/otayori/threads/${tid}`, { headers: { cookie: ownerCookie } }),
    env
  );
  assert.equal(ownerDetailBeforeReplyRes.status, 200);
  const ownerDetailBeforeReply = await ownerDetailBeforeReplyRes.json() as { thread: Record<string, unknown> };
  assert.equal(ownerDetailBeforeReply.thread.status, "read");
  assert.equal(ownerDetailBeforeReply.thread.statusLabel, "読みました");
  assert.equal(ownerDetailBeforeReply.thread.lastActivityAt, initialActivityAt);
  for (const forbiddenKey of ["readAt", "read_at", "readCount", "read_count", "viewedAt", "viewed_at", "viewCount", "view_count", "updatedAt", "updated_at"]) {
    assert.equal(forbiddenKey in ownerDetailBeforeReply.thread, false);
  }

  const replyRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/reply`, "POST", {
      cookie: adminCookie,
      body: { body: "お知らせありがとうございます。検索語を見直しました。" },
    }),
    env
  );
  assert.equal(replyRes.status, 200);
  const replied = await replyRes.json() as { thread: { status: string; statusLabel: string }; message: { authorKind: string; body: string } };
  assert.equal(replied.thread.status, "replied");
  assert.equal(replied.thread.statusLabel, "お返事しました");
  assert.equal(replied.message.authorKind, "staff");

  const ownerDetailRes = await worker.fetch(
    new Request(`https://zukan.earth/api/v1/otayori/threads/${tid}`, { headers: { cookie: ownerCookie } }),
    env
  );
  assert.equal(ownerDetailRes.status, 200);
  const ownerDetail = await ownerDetailRes.json() as {
    thread: { status: string; statusLabel: string; messages: Array<{ authorKind: string; body: string }> };
  };
  assert.equal(ownerDetail.thread.status, "replied");
  assert.equal(ownerDetail.thread.statusLabel, "お返事しました");
  assert.equal(ownerDetail.thread.messages.length, 2);
  assert.equal(ownerDetail.thread.messages[0]!.authorKind, "user");
  assert.equal(ownerDetail.thread.messages[1]!.authorKind, "staff");
  assert.equal(ownerDetail.thread.messages[1]!.body, "お知らせありがとうございます。検索語を見直しました。");
});

test("status transitions: declined requires reason body; stillTroubled after fixed returns to needs_info", async (t) => {
  const { core, env, ownerCookie, adminCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  const createRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: { body: "ボタンが押しにくいです" },
    }),
    env
  );
  const tid = ((await createRes.json()) as { thread: { threadId: string } }).thread.threadId;

  const declineNoReason = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "declined" },
    }),
    env
  );
  assert.equal(declineNoReason.status, 400);
  assert.equal(((await declineNoReason.json()) as { error: string }).error, "decline_reason_required");

  const declineBlankReason = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "declined", body: "   " },
    }),
    env
  );
  assert.equal(declineBlankReason.status, 400);

  const inProgressRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "in_progress" },
    }),
    env
  );
  assert.equal(inProgressRes.status, 200);

  const normalFollowUp = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", {
      cookie: ownerCookie,
      body: { body: "補足です", stillTroubled: true },
    }),
    env
  );
  assert.equal(normalFollowUp.status, 201);
  assert.equal(((await normalFollowUp.json()) as { thread: { status: string } }).thread.status, "in_progress");

  const fixedRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "fixed" },
    }),
    env
  );
  assert.equal(fixedRes.status, 200);

  const followUpWithoutFlag = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", {
      cookie: ownerCookie,
      body: { body: "ありがとうございます" },
    }),
    env
  );
  assert.equal(followUpWithoutFlag.status, 201);
  assert.equal(((await followUpWithoutFlag.json()) as { thread: { status: string } }).thread.status, "fixed");

  const stillTroubledRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", {
      cookie: ownerCookie,
      body: { body: "まだ押せない画面があります", stillTroubled: true },
    }),
    env
  );
  assert.equal(stillTroubledRes.status, 201);
  const stillTroubledBody = await stillTroubledRes.json() as { thread: { status: string; statusLabel: string } };
  assert.equal(stillTroubledBody.thread.status, "needs_info");
  assert.equal(stillTroubledBody.thread.statusLabel, "もう少し教えてください");

  const declineWithReason = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/status`, "PATCH", {
      cookie: adminCookie,
      body: { status: "declined", body: "画面構成の方針上、今回は見送ります。" },
    }),
    env
  );
  assert.equal(declineWithReason.status, 200);
  const declinedBody = await declineWithReason.json() as {
    thread: { status: string; statusLabel: string };
    message: { authorKind: string; body: string };
  };
  assert.equal(declinedBody.thread.status, "declined");
  assert.equal(declinedBody.thread.statusLabel, "今回は見送ります");
  assert.equal(declinedBody.message.authorKind, "staff");
  assert.equal(declinedBody.message.body, "画面構成の方針上、今回は見送ります。");
});

test("owner deletion physically removes both the thread and all its messages", async (t) => {
  const { core, env, ownerCookie, adminCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  const createRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: { body: "削除テスト本文" },
    }),
    env
  );
  const tid = ((await createRes.json()) as { thread: { threadId: string } }).thread.threadId;

  await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/admin/otayori/threads/${tid}/reply`, "POST", {
      cookie: adminCookie,
      body: { body: "担当返事" },
    }),
    env
  );

  const delRes = await worker.fetch(
    jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}`, "DELETE", { cookie: ownerCookie }),
    env
  );
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), { ok: true, deleted: true, threadId: tid });

  const threadCount = core.prepare("SELECT COUNT(*) AS c FROM otayori_threads WHERE thread_id = ?").get(tid) as { c: number };
  const messageCount = core.prepare("SELECT COUNT(*) AS c FROM otayori_messages WHERE thread_id = ?").get(tid) as { c: number };
  assert.equal(threadCount.c, 0);
  assert.equal(messageCount.c, 0);

  const afterGet = await worker.fetch(
    new Request(`https://zukan.earth/api/v1/otayori/threads/${tid}`, { headers: { cookie: ownerCookie } }),
    env
  );
  assert.equal(afterGet.status, 404);
});

test("rejects photo, coordinate, and disallowed fields with 400 invalid_field", async (t) => {
  const { core, env, ownerCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  const disallowedPayloads = [
    { body: "本文", photo: "data:image/jpeg;base64,abc" },
    { body: "本文", latitude: 35.68 },
    { body: "本文", longitude: 139.77 },
    { body: "本文", lat: 35.68, lng: 139.77 },
    { body: "本文", coordinates: [139.77, 35.68] },
    { body: "本文", subject: "件名" },
    { body: "本文", category: "bug" },
    { body: "本文", deadline: "2026-12-31" },
  ];

  for (const payload of disallowedPayloads) {
    const res = await worker.fetch(
      jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", { cookie: ownerCookie, body: payload }),
      env
    );
    assert.equal(res.status, 400);
    const jsonBody = await res.json() as { ok: boolean; error: string };
    assert.equal(jsonBody.ok, false);
    assert.equal(jsonBody.error, "invalid_field");
  }

  const createdRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", { cookie: ownerCookie, body: { body: "正常作成" } }),
    env
  );
  const tid = ((await createdRes.json()) as { thread: { threadId: string } }).thread.threadId;

  for (const payload of [
    { body: "追記", photo: "x" },
    { body: "追記", latitude: 35.0 },
    { body: "追記", longitude: 139.0 },
  ]) {
    const res = await worker.fetch(
      jsonReq(`https://zukan.earth/api/v1/otayori/threads/${tid}/messages`, "POST", { cookie: ownerCookie, body: payload }),
      env
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "invalid_field");
  }
});

test("rate limits thread creation per user within 1 hour", async (t) => {
  const { core, env, ownerCookie, otherCookie } = createOtayoriTestEnv();
  t.after(() => core.close());

  for (let i = 0; i < OTAYORI_THREAD_RATE_LIMIT_PER_HOUR; i++) {
    const res = await worker.fetch(
      jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
        cookie: ownerCookie,
        body: { body: `連続送信 ${i + 1}` },
      }),
      env
    );
    assert.equal(res.status, 201);
  }

  const limitedRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: ownerCookie,
      body: { body: "上限超過" },
    }),
    env
  );
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.headers.get("retry-after"), "3600");
  assert.equal(((await limitedRes.json()) as { error: string }).error, "rate_limited");

  const otherUserRes = await worker.fetch(
    jsonReq("https://zukan.earth/api/v1/otayori/threads", "POST", {
      cookie: otherCookie,
      body: { body: "別ユーザーは送信可能" },
    }),
    env
  );
  assert.equal(otherUserRes.status, 201);
});

test("purgeExpiredOtayoriThreads and daily scheduled gate remove only threads inactive for over 12 months", async (t) => {
  assert.equal(shouldRunDailyOtayoriPurgeSchedule(Date.UTC(2026, 11, 2, 2, 0)), true);
  assert.equal(shouldRunDailyOtayoriPurgeSchedule(Date.UTC(2026, 11, 2, 2, 4)), true);
  assert.equal(shouldRunDailyOtayoriPurgeSchedule(Date.UTC(2026, 11, 2, 2, 5)), false);
  assert.equal(shouldRunDailyOtayoriPurgeSchedule(Date.UTC(2026, 11, 2, 1, 0)), false);

  const { core, env } = createOtayoriTestEnv();
  t.after(() => core.close());

  const insertThread = core.prepare(
    "INSERT INTO otayori_threads (thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at) VALUES (?, ?, ?, NULL, ?, ?, ?)"
  );
  const insertMsg = core.prepare(
    "INSERT INTO otayori_messages (message_id, thread_id, author_kind, body, created_at) VALUES (?, ?, ?, ?, ?)"
  );

  insertThread.run("t-expired-1", "u1", "received", "2025-10-01T00:00:00.000Z", "2025-10-01T00:00:00.000Z", "2025-10-01T00:00:00.000Z");
  insertMsg.run("m-exp-1", "t-expired-1", "user", "古い本文", "2025-10-01T00:00:00.000Z");

  insertThread.run("t-expired-2", "u2", "replied", "2025-09-01T00:00:00.000Z", "2025-11-15T00:00:00.000Z", "2025-11-15T00:00:00.000Z");
  insertMsg.run("m-exp-2a", "t-expired-2", "user", "古い相談", "2025-09-01T00:00:00.000Z");
  insertMsg.run("m-exp-2b", "t-expired-2", "staff", "古い返事", "2025-11-15T00:00:00.000Z");

  insertThread.run("t-active-old-created", "u3", "replied", "2025-01-01T00:00:00.000Z", "2026-08-01T00:00:00.000Z", "2026-08-01T00:00:00.000Z");
  insertMsg.run("m-act-1a", "t-active-old-created", "user", "昔の初回", "2025-01-01T00:00:00.000Z");
  insertMsg.run("m-act-1b", "t-active-old-created", "staff", "最近の返事", "2026-08-01T00:00:00.000Z");

  insertThread.run("t-recent", "u4", "received", "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
  insertMsg.run("m-rec-1", "t-recent", "user", "新しい本文", "2026-11-01T00:00:00.000Z");

  const skipWaits: Promise<unknown>[] = [];
  await worker.scheduled(
    { scheduledTime: Date.UTC(2026, 11, 2, 1, 0), cron: "*/5 * * * *" } as ScheduledController,
    env,
    { waitUntil(p: Promise<unknown>) { skipWaits.push(p); } } as unknown as ExecutionContext
  );
  await Promise.all(skipWaits);
  assert.equal((core.prepare("SELECT COUNT(*) AS c FROM otayori_threads").get() as { c: number }).c, 4);

  const runWaits: Promise<unknown>[] = [];
  await worker.scheduled(
    { scheduledTime: Date.UTC(2026, 11, 2, 2, 0), cron: "*/5 * * * *" } as ScheduledController,
    env,
    { waitUntil(p: Promise<unknown>) { runWaits.push(p); } } as unknown as ExecutionContext
  );
  await Promise.all(runWaits);

  const remainingThreads = (core.prepare("SELECT thread_id FROM otayori_threads ORDER BY thread_id").all() as Array<{ thread_id: string }>)
    .map((r) => r.thread_id);
  assert.deepEqual(remainingThreads, ["t-active-old-created", "t-recent"]);

  const remainingMessages = (core.prepare("SELECT message_id FROM otayori_messages ORDER BY message_id").all() as Array<{ message_id: string }>)
    .map((r) => r.message_id);
  assert.deepEqual(remainingMessages, ["m-act-1a", "m-act-1b", "m-rec-1"]);

  const directSecond = await purgeExpiredOtayoriThreads(env.CORE_DB, new Date("2026-12-02T02:00:00.000Z"));
  assert.deepEqual(directSecond, { deletedThreads: 0, deletedMessages: 0 });

  const unmigrated = createOtayoriTestEnv(false);
  t.after(() => unmigrated.core.close());
  const unmigratedResult = await runScheduledOtayoriPurge(
    unmigrated.env,
    { scheduledTime: Date.UTC(2026, 11, 2, 2, 0), cron: "*/5 * * * *" } as ScheduledController
  );
  assert.deepEqual(unmigratedResult, { skipped: true, deletedThreads: 0, deletedMessages: 0 });
});
