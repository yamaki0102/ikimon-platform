import { hashNewPassword, isValidNewPassword } from "../../src/services/passwordPolicy";
import { PRODUCTION_PUBLIC_ORIGIN, STAGING_PUBLIC_ORIGIN } from "../../src/services/trustedPublicOrigin";
import type { D1Database, Env, ExecutionContext } from "./core/env";
import { assertSameOriginRequest, json, randomToken, readJson, sha256Hex, textToArrayBuffer } from "./core/http";
import { flag } from "./flags/PASSWORD_RESET_ENABLED";
import { prototypeEnabled } from "./prototype-flags";

const ONE_HOUR_MS = 60 * 60 * 1000;
const EMAIL_LIMIT = 5;
const SOURCE_LIMIT = 20;
const NO_STORE = { "cache-control": "no-store" };

function digest(value: string): Promise<string> {
  return sha256Hex(textToArrayBuffer(value));
}

function changes(result: unknown): number {
  return (result as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0;
}

async function reserveRequest(db: D1Database, now: number, emailHash: string, sourceHash: string): Promise<boolean> {
  const windowStart = Math.floor(now / ONE_HOUR_MS) * ONE_HOUR_MS;
  const emailScope = `email:${emailHash}`;
  const sourceScope = `source:${sourceHash}`;
  const [reservation] = await db.batch([
    db.prepare(
      `INSERT INTO password_reset_request_usage (window_start, scope, count)
       SELECT ?1, ?2, 1
        WHERE COALESCE((SELECT count FROM password_reset_request_usage WHERE window_start = ?1 AND scope = ?3), 0) < ?4
       ON CONFLICT(window_start, scope) DO UPDATE SET count = count + 1 WHERE count < ?5 AND COALESCE((SELECT count FROM password_reset_request_usage WHERE window_start = ?1 AND scope = ?3), 0) < ?4`
    ).bind(windowStart, emailScope, sourceScope, SOURCE_LIMIT, EMAIL_LIMIT),
    db.prepare(
      `INSERT INTO password_reset_request_usage (window_start, scope, count)
       SELECT ?, ?, 1 WHERE changes() = 1
       ON CONFLICT(window_start, scope) DO UPDATE SET count = count + 1`
    ).bind(windowStart, sourceScope),
    db.prepare("DELETE FROM password_reset_request_usage WHERE window_start < ?").bind(windowStart),
  ]);
  return changes(reservation) === 1;
}

async function sendPasswordResetEmail(env: Env, to: string, url: URL): Promise<void> {
  await env.USER_MAIL?.send({
    from: "notifications@ikimon.co.jp",
    to,
    subject: "ZUKANのパスワード再設定",
    text: `パスワード再設定リンク\n${url.href}\n\n有効期限は60分です。\n心当たりがなければ、このメールは無視してください。`,
  });
}

async function issueReset(request: Request, env: Env): Promise<void> {
  if (assertSameOriginRequest(request)) return;
  const input = await readJson<{ email?: unknown } | null>(request);
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;

  const source = request.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const [emailHash, sourceHash] = await Promise.all([
    digest(`password-reset-email:${email}`),
    digest(`password-reset-source:${source}`),
  ]);
  if (!await reserveRequest(env.CORE_DB, Date.now(), emailHash, sourceHash)) return;

  const user = await env.CORE_DB.prepare(
    `SELECT user_id, email
       FROM auth_users
      WHERE lower(email) = ? AND length(trim(password_hash)) > 0 AND banned = 0
      LIMIT 1`
  ).bind(email).first<{ user_id: string; email: string }>();
  if (!user) return;

  const token = randomToken();
  const tokenHash = await digest(token);
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ONE_HOUR_MS).toISOString();
  await env.CORE_DB.batch([
    env.CORE_DB.prepare(
      "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL"
    ).bind(createdAt, user.user_id),
    env.CORE_DB.prepare(
      `INSERT INTO password_reset_tokens
         (token_id, user_id, token_hash, expires_at, created_at, request_source_hash)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), user.user_id, tokenHash, expiresAt, createdAt, sourceHash),
  ]);
  const origin = env.ENVIRONMENT === "staging" ? STAGING_PUBLIC_ORIGIN : PRODUCTION_PUBLIC_ORIGIN;
  const link = new URL("/ja/auth/password-reset", origin);
  link.searchParams.set("token", token);
  await sendPasswordResetEmail(env, user.email, link);
}

export function requestPasswordReset(request: Request, env: Env, ctx: ExecutionContext): Response {
  if (!prototypeEnabled(env, flag)) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  ctx.waitUntil(issueReset(request, env).catch(() => undefined));
  return json({ ok: true }, 200, NO_STORE);
}

function invalidToken(): Response {
  return json({ ok: false, error: "invalid_reset_token" }, 400, NO_STORE);
}

export async function completePasswordReset(request: Request, env: Env): Promise<Response> {
  if (!prototypeEnabled(env, flag)) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  const originError = assertSameOriginRequest(request);
  if (originError) return originError;

  const input = await readJson<{ token?: unknown; newPassword?: unknown } | null>(request).catch(() => null);
  if (typeof input?.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) return invalidToken();
  try {
    const tokenHash = await digest(input.token);
    const token = await env.CORE_DB.prepare(
      `SELECT t.token_id, t.user_id
         FROM password_reset_tokens t JOIN auth_users u ON u.user_id = t.user_id
        WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > ?
          AND t.request_source_hash NOT LIKE 'login-link:%'
          AND u.banned = 0 AND length(trim(u.password_hash)) > 0`
    ).bind(tokenHash, new Date().toISOString()).first<{ token_id: string; user_id: string }>();
    if (!token) return invalidToken();
    if (!isValidNewPassword(input.newPassword)) return json({ ok: false, error: "password_too_short" }, 400, NO_STORE);

    const passwordHash = await hashNewPassword(input.newPassword);
    const now = new Date().toISOString();
    const [consumed] = await env.CORE_DB.batch([
      env.CORE_DB.prepare(
        `UPDATE password_reset_tokens SET used_at = ?1
          WHERE token_id = ?2 AND token_hash = ?3 AND used_at IS NULL AND expires_at > ?1
            AND EXISTS (SELECT 1 FROM auth_users WHERE user_id = ?4 AND banned = 0 AND length(trim(password_hash)) > 0)`
      ).bind(now, token.token_id, tokenHash, token.user_id),
      env.CORE_DB.prepare(
        "UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE user_id = ? AND changes() = 1"
      ).bind(passwordHash, now, token.user_id),
      env.CORE_DB.prepare(
        "DELETE FROM auth_sessions WHERE user_id = ? AND changes() = 1"
      ).bind(token.user_id),
    ]);
    return changes(consumed) === 1 ? json({ ok: true }, 200, NO_STORE) : invalidToken();
  } catch {
    return json({ ok: false, error: "auth_store_unavailable" }, 503, NO_STORE);
  }
}
