import type { D1Database, Env, ScheduledController } from "./core/env";
import { assertSameOriginRequest, clampInteger, json, newId } from "./core/http";
import { asPlainObject, isMunicipalWalkMapAdminRole, readCompatibleSession, type SessionSnapshot } from "./core/shared";

export const OTAYORI_INBOX_STATUS_LABELS = {
  received: "届きました",
  read: "読みました",
  needs_info: "もう少し教えてください",
  in_progress: "直しています",
  fixed: "直りました",
  replied: "お返事しました",
  declined: "今回は見送ります",
} as const;

export type OtayoriInboxStatus = keyof typeof OTAYORI_INBOX_STATUS_LABELS;

export const OTAYORI_INBOX_STATUSES = Object.keys(
  OTAYORI_INBOX_STATUS_LABELS
) as readonly OtayoriInboxStatus[];

export const OTAYORI_THREAD_RATE_LIMIT_PER_HOUR = 5;
export const OTAYORI_USER_BODY_MAX_LENGTH = 2000;
export const OTAYORI_STAFF_BODY_MAX_LENGTH = 4000;
export const OTAYORI_SCREEN_NAME_MAX_LENGTH = 120;

export type OtayoriAuthorKind = "user" | "staff";

export interface OtayoriThreadRow {
  thread_id: string;
  user_id: string;
  status: OtayoriInboxStatus;
  screen_name: string | null;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
}

export interface OtayoriMessageRow {
  message_id: string;
  thread_id: string;
  author_kind: OtayoriAuthorKind;
  body: string;
  created_at: string;
}

export interface OtayoriUserThreadView {
  threadId: string;
  status: OtayoriInboxStatus;
  statusLabel: string;
  screenName: string | null;
  createdAt: string;
  lastActivityAt: string;
}

export interface OtayoriAdminThreadView extends OtayoriUserThreadView {
  userId: string;
  updatedAt: string;
}

export interface OtayoriMessageView {
  messageId: string;
  authorKind: OtayoriAuthorKind;
  body: string;
  createdAt: string;
}

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;
const ADMIN_HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive" } as const;
const ALLOWED_CREATE_KEYS = new Set(["body", "screenName"]);
const ALLOWED_USER_MESSAGE_KEYS = new Set(["body", "stillTroubled"]);
const ALLOWED_ADMIN_REPLY_KEYS = new Set(["body"]);
const ALLOWED_ADMIN_STATUS_KEYS = new Set(["status", "body"]);

export function isOtayoriInboxStatus(value: unknown): value is OtayoriInboxStatus {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(OTAYORI_INBOX_STATUS_LABELS, value);
}

export function otayoriInboxRetentionCutoff(now: Date = new Date()): string {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 12);
  return cutoff.toISOString();
}

export function shouldRunDailyOtayoriPurgeSchedule(scheduledTime: number): boolean {
  const scheduledAt = new Date(scheduledTime);
  return scheduledAt.getUTCHours() === 2 && scheduledAt.getUTCMinutes() < 5;
}

function readChangesCount(result: unknown): number {
  const record = result as { meta?: { changes?: unknown } } | null | undefined;
  const count = Number(record?.meta?.changes ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function isMissingOtayoriTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /no such table:\s*otayori_(?:threads|messages)/i.test(message);
}

export async function purgeExpiredOtayoriThreads(
  db: D1Database,
  now: Date = new Date()
): Promise<{ deletedThreads: number; deletedMessages: number }> {
  const cutoff = otayoriInboxRetentionCutoff(now);
  const results = await db.batch([
    db.prepare(
      `DELETE FROM otayori_messages
        WHERE thread_id IN (
          SELECT thread_id
            FROM otayori_threads
           WHERE last_activity_at < ?
        )`
    ).bind(cutoff),
    db.prepare(
      `DELETE FROM otayori_threads
        WHERE last_activity_at < ?`
    ).bind(cutoff),
  ]);
  return {
    deletedMessages: readChangesCount(results[0]),
    deletedThreads: readChangesCount(results[1]),
  };
}

export async function runScheduledOtayoriPurge(
  env: Pick<Env, "CORE_DB">,
  controller: ScheduledController
): Promise<{ skipped: boolean; deletedThreads: number; deletedMessages: number }> {
  const nowMs = controller.scheduledTime ?? Date.now();
  if (!shouldRunDailyOtayoriPurgeSchedule(nowMs)) {
    return { skipped: true, deletedThreads: 0, deletedMessages: 0 };
  }
  try {
    const result = await purgeExpiredOtayoriThreads(env.CORE_DB, new Date(nowMs));
    return { skipped: false, ...result };
  } catch (error) {
    if (isMissingOtayoriTableError(error)) {
      return { skipped: true, deletedThreads: 0, deletedMessages: 0 };
    }
    console.error("otayori_daily_purge_scheduled_failed", error);
    return { skipped: true, deletedThreads: 0, deletedMessages: 0 };
  }
}

function toUserThreadView(row: OtayoriThreadRow): OtayoriUserThreadView {
  return {
    threadId: row.thread_id,
    status: row.status,
    statusLabel: OTAYORI_INBOX_STATUS_LABELS[row.status],
    screenName: row.screen_name ?? null,
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
  };
}

function toAdminThreadView(row: OtayoriThreadRow): OtayoriAdminThreadView {
  return {
    ...toUserThreadView(row),
    userId: row.user_id,
    updatedAt: row.updated_at,
  };
}

function toMessageView(row: OtayoriMessageRow): OtayoriMessageView {
  return {
    messageId: row.message_id,
    authorKind: row.author_kind,
    body: row.body,
    createdAt: row.created_at,
  };
}

function safeDecodeParam(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

async function readJsonObject(
  request: Request,
  headers: Record<string, string>
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: Response }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, response: json({ ok: false, error: "invalid_json" }, 400, headers) };
  }
  const obj = asPlainObject(parsed);
  if (!obj) {
    return { ok: false, response: json({ ok: false, error: "invalid_request" }, 400, headers) };
  }
  return { ok: true, data: obj };
}

function findDisallowedKey(data: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function normalizeScreenName(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false };
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) return { ok: true, value: null };
  return { ok: true, value: cleaned.slice(0, OTAYORI_SCREEN_NAME_MAX_LENGTH) };
}

function normalizeBody(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

async function requireUserSession(
  request: Request,
  env: Env
): Promise<{ ok: true; session: SessionSnapshot } | { ok: false; response: Response }> {
  const session = await readCompatibleSession(request, env).catch(() => null);
  if (!session?.userId || session.banned) {
    return { ok: false, response: json({ ok: false, error: "login_required" }, 401, NO_STORE_HEADERS) };
  }
  return { ok: true, session };
}

async function requireAdminSession(
  request: Request,
  env: Env
): Promise<{ ok: true; session: SessionSnapshot } | { ok: false; response: Response }> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return { ok: false, response: sameOriginError };
  const session = await readCompatibleSession(request, env).catch(() => null);
  if (!session?.userId || session.banned) {
    return { ok: false, response: json({ ok: false, error: "login_required" }, 401, ADMIN_HEADERS) };
  }
  if (!isMunicipalWalkMapAdminRole(session)) {
    return { ok: false, response: json({ ok: false, error: "forbidden" }, 403, ADMIN_HEADERS) };
  }
  return { ok: true, session };
}

async function isThreadCreationRateLimited(db: D1Database, userId: string, nowMs: number): Promise<boolean> {
  const since = new Date(nowMs - 60 * 60 * 1000).toISOString();
  const row = await db.prepare(
    `SELECT COUNT(*) AS count
       FROM otayori_threads
      WHERE user_id = ?
        AND created_at >= ?`
  ).bind(userId, since).first<{ count: number }>();
  const count = Number(row?.count ?? 0);
  return Number.isFinite(count) && count >= OTAYORI_THREAD_RATE_LIMIT_PER_HOUR;
}

async function fetchThreadById(db: D1Database, threadId: string): Promise<OtayoriThreadRow | null> {
  return db.prepare(
    `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
       FROM otayori_threads
      WHERE thread_id = ?
      LIMIT 1`
  ).bind(threadId).first<OtayoriThreadRow>();
}

async function fetchMessagesByThreadId(db: D1Database, threadId: string): Promise<OtayoriMessageRow[]> {
  const res = await db.prepare(
    `SELECT message_id, thread_id, author_kind, body, created_at
       FROM otayori_messages
      WHERE thread_id = ?
      ORDER BY created_at ASC, message_id ASC`
  ).bind(threadId).all<OtayoriMessageRow>();
  return res.results ?? [];
}

async function handleCreateThread(request: Request, env: Env): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const auth = await requireUserSession(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, NO_STORE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const disallowed = findDisallowedKey(parsed.data, ALLOWED_CREATE_KEYS);
  if (disallowed) {
    return json({ ok: false, error: "invalid_field", field: disallowed }, 400, NO_STORE_HEADERS);
  }
  const body = normalizeBody(parsed.data.body, OTAYORI_USER_BODY_MAX_LENGTH);
  if (!body) {
    return json({ ok: false, error: "invalid_body" }, 400, NO_STORE_HEADERS);
  }
  const screenName = normalizeScreenName(parsed.data.screenName);
  if (!screenName.ok) {
    return json({ ok: false, error: "invalid_field", field: "screenName" }, 400, NO_STORE_HEADERS);
  }

  const nowMs = Date.now();
  if (await isThreadCreationRateLimited(env.CORE_DB, auth.session.userId, nowMs)) {
    return json(
      { ok: false, error: "rate_limited" },
      429,
      { ...NO_STORE_HEADERS, "retry-after": "3600" }
    );
  }

  const now = new Date(nowMs).toISOString();
  const threadId = newId("othr");
  const messageId = newId("omsg");

  await env.CORE_DB.batch([
    env.CORE_DB.prepare(
      `INSERT INTO otayori_threads (
        thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
      ) VALUES (?, ?, 'received', ?, ?, ?, ?)`
    ).bind(threadId, auth.session.userId, screenName.value, now, now, now),
    env.CORE_DB.prepare(
      `INSERT INTO otayori_messages (
        message_id, thread_id, author_kind, body, created_at
      ) VALUES (?, ?, 'user', ?, ?)`
    ).bind(messageId, threadId, body, now),
  ]);

  const threadRow: OtayoriThreadRow = {
    thread_id: threadId,
    user_id: auth.session.userId,
    status: "received",
    screen_name: screenName.value,
    created_at: now,
    updated_at: now,
    last_activity_at: now,
  };
  const messageRow: OtayoriMessageRow = {
    message_id: messageId,
    thread_id: threadId,
    author_kind: "user",
    body,
    created_at: now,
  };

  return json(
    { ok: true, thread: toUserThreadView(threadRow), message: toMessageView(messageRow) },
    201,
    NO_STORE_HEADERS
  );
}

async function handleListOwnThreads(request: Request, url: URL, env: Env): Promise<Response> {
  const auth = await requireUserSession(request, env);
  if (!auth.ok) return auth.response;

  const limitParam = Number(url.searchParams.get("limit") ?? "50");
  const limit = clampInteger(limitParam, 1, 100);
  const res = await env.CORE_DB.prepare(
    `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
       FROM otayori_threads
      WHERE user_id = ?
      ORDER BY last_activity_at DESC, created_at DESC
      LIMIT ?`
  ).bind(auth.session.userId, limit).all<OtayoriThreadRow>();
  const rows = res.results ?? [];

  return json({ ok: true, threads: rows.map(toUserThreadView) }, 200, NO_STORE_HEADERS);
}

async function handleGetOwnThread(request: Request, env: Env, threadId: string): Promise<Response> {
  const auth = await requireUserSession(request, env);
  if (!auth.ok) return auth.response;

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE_HEADERS);
  }
  if (thread.user_id !== auth.session.userId) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE_HEADERS);
  }
  const messages = await fetchMessagesByThreadId(env.CORE_DB, threadId);

  return json(
    {
      ok: true,
      thread: {
        ...toUserThreadView(thread),
        messages: messages.map(toMessageView),
      },
    },
    200,
    NO_STORE_HEADERS
  );
}

async function handleAppendUserMessage(request: Request, env: Env, threadId: string): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const auth = await requireUserSession(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, NO_STORE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const disallowed = findDisallowedKey(parsed.data, ALLOWED_USER_MESSAGE_KEYS);
  if (disallowed) {
    return json({ ok: false, error: "invalid_field", field: disallowed }, 400, NO_STORE_HEADERS);
  }
  const body = normalizeBody(parsed.data.body, OTAYORI_USER_BODY_MAX_LENGTH);
  if (!body) {
    return json({ ok: false, error: "invalid_body" }, 400, NO_STORE_HEADERS);
  }
  if (parsed.data.stillTroubled !== undefined && typeof parsed.data.stillTroubled !== "boolean") {
    return json({ ok: false, error: "invalid_field", field: "stillTroubled" }, 400, NO_STORE_HEADERS);
  }
  const stillTroubled = parsed.data.stillTroubled === true;

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE_HEADERS);
  }
  if (thread.user_id !== auth.session.userId) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE_HEADERS);
  }

  const nextStatus: OtayoriInboxStatus = thread.status === "fixed" && stillTroubled ? "needs_info" : thread.status;
  const now = new Date().toISOString();
  const messageId = newId("omsg");

  await env.CORE_DB.batch([
    env.CORE_DB.prepare(
      `INSERT INTO otayori_messages (
        message_id, thread_id, author_kind, body, created_at
      ) VALUES (?, ?, 'user', ?, ?)`
    ).bind(messageId, threadId, body, now),
    env.CORE_DB.prepare(
      `UPDATE otayori_threads
          SET status = ?, updated_at = ?, last_activity_at = ?
        WHERE thread_id = ? AND user_id = ?`
    ).bind(nextStatus, now, now, threadId, auth.session.userId),
  ]);

  const updatedThread: OtayoriThreadRow = {
    ...thread,
    status: nextStatus,
    updated_at: now,
    last_activity_at: now,
  };
  const messageRow: OtayoriMessageRow = {
    message_id: messageId,
    thread_id: threadId,
    author_kind: "user",
    body,
    created_at: now,
  };

  return json(
    { ok: true, thread: toUserThreadView(updatedThread), message: toMessageView(messageRow) },
    201,
    NO_STORE_HEADERS
  );
}

async function handleDeleteOwnThread(request: Request, env: Env, threadId: string): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const auth = await requireUserSession(request, env);
  if (!auth.ok) return auth.response;

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE_HEADERS);
  }
  if (thread.user_id !== auth.session.userId) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE_HEADERS);
  }

  await env.CORE_DB.batch([
    env.CORE_DB.prepare("DELETE FROM otayori_messages WHERE thread_id = ?").bind(threadId),
    env.CORE_DB.prepare("DELETE FROM otayori_threads WHERE thread_id = ? AND user_id = ?").bind(
      threadId,
      auth.session.userId
    ),
  ]);

  return json({ ok: true, deleted: true, threadId }, 200, NO_STORE_HEADERS);
}

async function handleAdminListThreads(request: Request, url: URL, env: Env): Promise<Response> {
  const auth = await requireAdminSession(request, env);
  if (!auth.ok) return auth.response;

  const statusFilter = url.searchParams.get("status");
  if (statusFilter !== null && statusFilter !== "" && !isOtayoriInboxStatus(statusFilter)) {
    return json({ ok: false, error: "invalid_status" }, 400, ADMIN_HEADERS);
  }
  const limitParam = Number(url.searchParams.get("limit") ?? "50");
  const limit = clampInteger(limitParam, 1, 100);

  const res = statusFilter
    ? await env.CORE_DB.prepare(
        `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
           FROM otayori_threads
          WHERE status = ?
          ORDER BY last_activity_at DESC, created_at DESC
          LIMIT ?`
      ).bind(statusFilter, limit).all<OtayoriThreadRow>()
    : await env.CORE_DB.prepare(
        `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
           FROM otayori_threads
          ORDER BY last_activity_at DESC, created_at DESC
          LIMIT ?`
      ).bind(limit).all<OtayoriThreadRow>();
  const rows = res.results ?? [];

  return json({ ok: true, threads: rows.map(toAdminThreadView) }, 200, ADMIN_HEADERS);
}

async function handleAdminGetThread(request: Request, env: Env, threadId: string): Promise<Response> {
  const auth = await requireAdminSession(request, env);
  if (!auth.ok) return auth.response;

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, ADMIN_HEADERS);
  }
  const messages = await fetchMessagesByThreadId(env.CORE_DB, threadId);

  return json(
    {
      ok: true,
      thread: {
        ...toAdminThreadView(thread),
        messages: messages.map(toMessageView),
      },
    },
    200,
    ADMIN_HEADERS
  );
}

async function handleAdminReplyThread(request: Request, env: Env, threadId: string): Promise<Response> {
  const auth = await requireAdminSession(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, ADMIN_HEADERS);
  if (!parsed.ok) return parsed.response;
  const disallowed = findDisallowedKey(parsed.data, ALLOWED_ADMIN_REPLY_KEYS);
  if (disallowed) {
    return json({ ok: false, error: "invalid_field", field: disallowed }, 400, ADMIN_HEADERS);
  }
  const body = normalizeBody(parsed.data.body, OTAYORI_STAFF_BODY_MAX_LENGTH);
  if (!body) {
    return json({ ok: false, error: "invalid_body" }, 400, ADMIN_HEADERS);
  }

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, ADMIN_HEADERS);
  }

  const now = new Date().toISOString();
  const messageId = newId("omsg");

  await env.CORE_DB.batch([
    env.CORE_DB.prepare(
      `INSERT INTO otayori_messages (
        message_id, thread_id, author_kind, body, created_at
      ) VALUES (?, ?, 'staff', ?, ?)`
    ).bind(messageId, threadId, body, now),
    env.CORE_DB.prepare(
      `UPDATE otayori_threads
          SET status = 'replied', updated_at = ?, last_activity_at = ?
        WHERE thread_id = ?`
    ).bind(now, now, threadId),
  ]);

  const updatedThread: OtayoriThreadRow = {
    ...thread,
    status: "replied",
    updated_at: now,
    last_activity_at: now,
  };
  const messageRow: OtayoriMessageRow = {
    message_id: messageId,
    thread_id: threadId,
    author_kind: "staff",
    body,
    created_at: now,
  };

  return json(
    { ok: true, thread: toAdminThreadView(updatedThread), message: toMessageView(messageRow) },
    200,
    ADMIN_HEADERS
  );
}

async function handleAdminUpdateStatus(request: Request, env: Env, threadId: string): Promise<Response> {
  const auth = await requireAdminSession(request, env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request, ADMIN_HEADERS);
  if (!parsed.ok) return parsed.response;
  const disallowed = findDisallowedKey(parsed.data, ALLOWED_ADMIN_STATUS_KEYS);
  if (disallowed) {
    return json({ ok: false, error: "invalid_field", field: disallowed }, 400, ADMIN_HEADERS);
  }
  if (!isOtayoriInboxStatus(parsed.data.status)) {
    return json({ ok: false, error: "invalid_status" }, 400, ADMIN_HEADERS);
  }
  const nextStatus = parsed.data.status;

  if (parsed.data.body !== undefined && parsed.data.body !== null && typeof parsed.data.body !== "string") {
    return json({ ok: false, error: "invalid_field", field: "body" }, 400, ADMIN_HEADERS);
  }
  const trimmedBody = typeof parsed.data.body === "string" ? parsed.data.body.trim() : "";
  if (trimmedBody.length > OTAYORI_STAFF_BODY_MAX_LENGTH) {
    return json({ ok: false, error: "invalid_body" }, 400, ADMIN_HEADERS);
  }
  if (nextStatus === "declined" && trimmedBody.length === 0) {
    return json({ ok: false, error: "decline_reason_required" }, 400, ADMIN_HEADERS);
  }

  const thread = await fetchThreadById(env.CORE_DB, threadId);
  if (!thread) {
    return json({ ok: false, error: "not_found" }, 404, ADMIN_HEADERS);
  }

  const now = new Date().toISOString();
  if (trimmedBody.length > 0) {
    const messageId = newId("omsg");
    await env.CORE_DB.batch([
      env.CORE_DB.prepare(
        `INSERT INTO otayori_messages (
          message_id, thread_id, author_kind, body, created_at
        ) VALUES (?, ?, 'staff', ?, ?)`
      ).bind(messageId, threadId, trimmedBody, now),
      env.CORE_DB.prepare(
        `UPDATE otayori_threads
            SET status = ?, updated_at = ?, last_activity_at = ?
          WHERE thread_id = ?`
      ).bind(nextStatus, now, now, threadId),
    ]);
    const updatedThread: OtayoriThreadRow = {
      ...thread,
      status: nextStatus,
      updated_at: now,
      last_activity_at: now,
    };
    const messageRow: OtayoriMessageRow = {
      message_id: messageId,
      thread_id: threadId,
      author_kind: "staff",
      body: trimmedBody,
      created_at: now,
    };
    return json(
      { ok: true, thread: toAdminThreadView(updatedThread), message: toMessageView(messageRow) },
      200,
      ADMIN_HEADERS
    );
  }

  await env.CORE_DB.prepare(
    `UPDATE otayori_threads
        SET status = ?, updated_at = ?
      WHERE thread_id = ?`
  ).bind(nextStatus, now, threadId).run();

  const updatedThread: OtayoriThreadRow = {
    ...thread,
    status: nextStatus,
    updated_at: now,
  };
  return json({ ok: true, thread: toAdminThreadView(updatedThread) }, 200, ADMIN_HEADERS);
}

export async function handleOtayoriInboxRoute(
  request: Request,
  url: URL,
  env: Env
): Promise<Response | null> {
  if (request.method === "POST" && url.pathname === "/api/v1/otayori/threads") {
    return handleCreateThread(request, env);
  }
  if (request.method === "GET" && url.pathname === "/api/v1/otayori/threads") {
    return handleListOwnThreads(request, url, env);
  }
  const userThreadMatch = url.pathname.match(/^\/api\/v1\/otayori\/threads\/([^/]+)$/);
  if (userThreadMatch?.[1]) {
    const threadId = safeDecodeParam(userThreadMatch[1]);
    if (!threadId) return json({ ok: false, error: "invalid_thread_id" }, 400, NO_STORE_HEADERS);
    if (request.method === "GET") return handleGetOwnThread(request, env, threadId);
    if (request.method === "DELETE") return handleDeleteOwnThread(request, env, threadId);
  }
  const userMessagesMatch = url.pathname.match(/^\/api\/v1\/otayori\/threads\/([^/]+)\/messages$/);
  if (request.method === "POST" && userMessagesMatch?.[1]) {
    const threadId = safeDecodeParam(userMessagesMatch[1]);
    if (!threadId) return json({ ok: false, error: "invalid_thread_id" }, 400, NO_STORE_HEADERS);
    return handleAppendUserMessage(request, env, threadId);
  }

  if (request.method === "GET" && url.pathname === "/api/v1/admin/otayori/threads") {
    return handleAdminListThreads(request, url, env);
  }
  const adminThreadMatch = url.pathname.match(/^\/api\/v1\/admin\/otayori\/threads\/([^/]+)$/);
  if (request.method === "GET" && adminThreadMatch?.[1]) {
    const threadId = safeDecodeParam(adminThreadMatch[1]);
    if (!threadId) return json({ ok: false, error: "invalid_thread_id" }, 400, ADMIN_HEADERS);
    return handleAdminGetThread(request, env, threadId);
  }
  const adminReplyMatch = url.pathname.match(/^\/api\/v1\/admin\/otayori\/threads\/([^/]+)\/reply$/);
  if (request.method === "POST" && adminReplyMatch?.[1]) {
    const threadId = safeDecodeParam(adminReplyMatch[1]);
    if (!threadId) return json({ ok: false, error: "invalid_thread_id" }, 400, ADMIN_HEADERS);
    return handleAdminReplyThread(request, env, threadId);
  }
  const adminStatusMatch = url.pathname.match(/^\/api\/v1\/admin\/otayori\/threads\/([^/]+)\/status$/);
  if (request.method === "PATCH" && adminStatusMatch?.[1]) {
    const threadId = safeDecodeParam(adminStatusMatch[1]);
    if (!threadId) return json({ ok: false, error: "invalid_thread_id" }, 400, ADMIN_HEADERS);
    return handleAdminUpdateStatus(request, env, threadId);
  }

  return null;
}
