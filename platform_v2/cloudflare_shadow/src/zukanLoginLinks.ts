import type { D1Database, Env, ExecutionContext } from "./core/env";
import { assertSameOriginRequest, json, randomToken, readJson, sha256Hex, textToArrayBuffer } from "./core/http";

export const LOGIN_LINK_TTL_MS = 30 * 60 * 1000;
const LOGIN_LINK_VERSION = "login-link:v1";
const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const REQUEST_EMAIL_LIMIT = 5;
const REQUEST_SOURCE_LIMIT = 20;

export type LoginLinkUser = {
  user_id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  role_name: string | null;
  rank_label: string | null;
  banned: number;
};

async function digest(value: string): Promise<string> {
  return sha256Hex(textToArrayBuffer(value));
}

export function isValidLoginLinkEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const email = value.trim().toLowerCase();
  return email.length > 0 && email.length <= 320 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
}

async function reserveRequest(db: D1Database, now: number, emailHash: string, sourceHash: string): Promise<boolean> {
  try {
    const windowStart = Math.floor(now / REQUEST_WINDOW_MS) * REQUEST_WINDOW_MS;
    const emailScope = `login-link:email:${emailHash}`;
    const sourceScope = `login-link:source:${sourceHash}`;
    const [reservation] = await db.batch([
      db.prepare(
        `INSERT INTO password_reset_request_usage (window_start, scope, count)
         SELECT ?1, ?2, 1
          WHERE COALESCE((SELECT count FROM password_reset_request_usage WHERE window_start = ?1 AND scope = ?3), 0) < ?4
         ON CONFLICT(window_start, scope) DO UPDATE SET count = count + 1 WHERE count < ?5 AND COALESCE((SELECT count FROM password_reset_request_usage WHERE window_start = ?1 AND scope = ?3), 0) < ?4`
      ).bind(windowStart, emailScope, sourceScope, REQUEST_SOURCE_LIMIT, REQUEST_EMAIL_LIMIT),
      db.prepare(
        `INSERT INTO password_reset_request_usage (window_start, scope, count)
         SELECT ?, ?, 1 WHERE changes() = 1
         ON CONFLICT(window_start, scope) DO UPDATE SET count = count + 1`
      ).bind(windowStart, sourceScope),
      db.prepare("DELETE FROM password_reset_request_usage WHERE window_start < ?").bind(windowStart),
    ]);
    return Number((reservation as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0) === 1;
  } catch {
    return true;
  }
}

function loginLinkOrigin(env: Env): string {
  return env.ENVIRONMENT === "staging" ? "https://staging.zukan.earth" : "https://zukan.earth";
}

async function findLoginLinkUserByEmail(db: D1Database, email: string): Promise<LoginLinkUser | null> {
  try {
    const user = await db.prepare(
      `SELECT user_id, email, password_hash, display_name, role_name, rank_label, banned
         FROM auth_users
        WHERE lower(email) = lower(?) AND banned = 0
        LIMIT 1`
    ).bind(email).first<LoginLinkUser>();
    if (!user) return null;
    try {
      const waiting = await db.prepare(
        "SELECT user_id FROM account_waitlist WHERE user_id = ? AND released_at IS NULL LIMIT 1"
      ).bind(user.user_id).first<{ user_id: string }>();
      if (waiting) return null;
    } catch {
    }
    return user;
  } catch {
    return null;
  }
}

export async function issueLoginLink(
  env: Env,
  rawEmail: string,
  source: string,
  redirect: string
): Promise<boolean> {
  const email = rawEmail.trim().toLowerCase();
  if (!isValidLoginLinkEmail(email)) return false;
  const now = Date.now();
  const [emailHash, sourceHash] = await Promise.all([
    digest(`login-link-email:${email}`),
    digest(`login-link-source:${source}`),
  ]);
  if (!await reserveRequest(env.CORE_DB, now, emailHash, sourceHash)) return false;
  const user = await findLoginLinkUserByEmail(env.CORE_DB, email);
  if (!user) return false;
  const token = randomToken();
  const tokenHash = await digest(token);
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + LOGIN_LINK_TTL_MS).toISOString();
  try {
    await env.CORE_DB.batch([
      env.CORE_DB.prepare(
        `INSERT INTO password_reset_tokens
           (token_id, user_id, token_hash, expires_at, created_at, request_source_hash)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), user.user_id, tokenHash, expiresAt, createdAt, `${LOGIN_LINK_VERSION}:${sourceHash}`),
    ]);
  } catch {
    return false;
  }
  const link = new URL("/ja/auth/login-link", loginLinkOrigin(env));
  link.searchParams.set("token", token);
  if (redirect) link.searchParams.set("redirect", redirect);
  if (!env.USER_MAIL) return false;
  try {
    await env.USER_MAIL.send({
      from: "notifications@ikimon.co.jp",
      to: user.email,
      subject: "ZUKANのログイン用リンク",
      text: `${user.display_name} さん\n\nログイン用のリンクをお送りします。\n${link.href}\n\n有効期限は30分です。\n心当たりがない場合は、このメールを無視してください。`,
    });
    return true;
  } catch {
    return false;
  }
}

export async function handleLoginLinkRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const input = await readJson<{ email?: unknown; redirect?: unknown } | null>(request).catch(() => null);
  const rawEmail = typeof input?.email === "string" ? input.email : "";
  const rawRedirect = typeof input?.redirect === "string" ? input.redirect : "";
  const safeRedirect = rawRedirect.startsWith("/") && !rawRedirect.startsWith("//") && !rawRedirect.includes("\\")
    ? rawRedirect.slice(0, 200)
    : "";
  const source = request.headers.get("cf-connecting-ip")?.trim() || "unknown";
  if (isValidLoginLinkEmail(rawEmail)) {
    ctx.waitUntil(issueLoginLink(env, rawEmail, source, safeRedirect).catch(() => false));
  }
  return json({ ok: true }, 200, { "cache-control": "no-store" });
}

export async function consumeLoginLink(env: Env, rawToken: unknown): Promise<LoginLinkUser | null> {
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await digest(token);
  const now = new Date().toISOString();
  try {
    const row = await env.CORE_DB.prepare(
      `SELECT t.token_id, u.user_id, u.email, u.password_hash, u.display_name, u.role_name, u.rank_label, u.banned
         FROM password_reset_tokens t JOIN auth_users u ON u.user_id = t.user_id
        WHERE t.token_hash = ? AND t.request_source_hash LIKE ? AND t.used_at IS NULL AND t.expires_at > ?
          AND u.banned = 0
        LIMIT 1`
    ).bind(tokenHash, `${LOGIN_LINK_VERSION}:%`, now).first<LoginLinkUser & { token_id: string }>();
    if (!row) return null;
    let waiting = false;
    try {
      waiting = Boolean(await env.CORE_DB.prepare(
        "SELECT user_id FROM account_waitlist WHERE user_id = ? AND released_at IS NULL LIMIT 1"
      ).bind(row.user_id).first<{ user_id: string }>());
    } catch {
      waiting = false;
    }
    if (waiting) return null;
    await env.CORE_DB.prepare(
      "UPDATE password_reset_tokens SET used_at = ? WHERE token_id = ? AND used_at IS NULL AND expires_at > ?"
    ).bind(now, row.token_id, now).run();
    return {
      user_id: row.user_id,
      email: row.email,
      password_hash: row.password_hash,
      display_name: row.display_name,
      role_name: row.role_name,
      rank_label: row.rank_label,
      banned: row.banned,
    };
  } catch {
    return null;
  }
}
