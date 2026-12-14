import type { Env } from "./core/env";
import { isObservationEventUnlisted } from "./programs/rally";

type D1Db = Env["OBS_DB"];

export const GUEST_PASS_COOKIE_NAME = "zukan_guest_pass";
export const GUEST_PASS_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const DEFAULT_GUEST_DESTINATION_MAX_COUNT = 50;
export const GUEST_PASS_DAILY_LIMIT = 20;
export const GUEST_DESTINATION_DAILY_LIMIT = 300;
export const GUEST_SOURCE_ISSUE_DAILY_LIMIT = 100;
export const GUEST_ISSUE_WINDOW_MS = 60 * 60 * 1000;
export const GUEST_SOURCE_ISSUE_HOURLY_LIMIT = 60;
export const GUEST_GLOBAL_ISSUE_HOURLY_LIMIT = 600;
export const GUEST_OBSERVATION_MAX_PHOTOS = 6;
export const GUEST_PHOTO_MAX_BYTES = 4 * 1024 * 1024;

export type GuestCounterScopeKind = "pass_day" | "destination_day" | "source_day";

export function utcDayString(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export type GuestDestination = {
  kind: "place" | "event";
  id: string;
};

export type GuestPassRow = {
  pass_id: string;
  token_hash: string;
  status: string;
  revoked_reason: string | null;
  last_used_at: number;
  expires_at: number;
  created_at: number;
};

export function isGuestPostingEnabled(env: Env): boolean {
  return env.GUEST_POSTING_ENABLED === "true";
}

export function destinationKey(dest: GuestDestination): string {
  return `${dest.kind}:${dest.id}`;
}

export function normalizeGuestDestination(kind: unknown, id: unknown): GuestDestination | null {
  if (kind !== "place" && kind !== "event") return null;
  if (typeof id !== "string") return null;
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(trimmed)) return null;
  return { kind, id: trimmed };
}

export async function sha256HexString(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generate256BitToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function readCookieValue(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

export function buildGuestPassCookieHeader(rawToken: string, secure: boolean, maxAgeSeconds = Math.floor(GUEST_PASS_TTL_MS / 1000)): string {
  const secureAttr = secure ? " Secure;" : "";
  return `${GUEST_PASS_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax;${secureAttr} Max-Age=${maxAgeSeconds}`;
}

export function buildClearedGuestPassCookieHeader(secure: boolean): string {
  const secureAttr = secure ? " Secure;" : "";
  return `${GUEST_PASS_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax;${secureAttr} Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

async function appendAuditEvent(
  db: D1Db,
  passId: string,
  eventType: string,
  actorType: "guest" | "admin" | "system",
  detail: Record<string, unknown>,
  now: number
): Promise<void> {
  await db.prepare(
    "INSERT INTO guest_pass_audit_events (event_id, pass_id, event_type, actor_type, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(`gpa_${crypto.randomUUID()}`, passId, eventType, actorType, JSON.stringify(detail), now).run();
}

export async function findActiveGuestPass(db: D1Db, request: Request, now = Date.now()): Promise<GuestPassRow | null> {
  const rawToken = readCookieValue(request, GUEST_PASS_COOKIE_NAME);
  if (!rawToken || rawToken.length < 32) return null;
  const tokenHash = await sha256HexString(rawToken);
  const row = await db.prepare(
    "SELECT pass_id, token_hash, status, revoked_reason, last_used_at, expires_at, created_at FROM guest_passes WHERE token_hash = ? LIMIT 1"
  ).bind(tokenHash).first<GuestPassRow>();
  if (!row || row.status !== "active" || row.expires_at <= now) return null;
  return row;
}

export async function isGuestPassBoundToDestination(
  db: D1Db,
  passId: string,
  destination: GuestDestination
): Promise<boolean> {
  try {
    const row = await db.prepare(
      "SELECT 1 AS ok FROM guest_pass_destinations WHERE pass_id = ? AND destination_kind = ? AND destination_id = ? AND removed_at IS NULL LIMIT 1"
    ).bind(passId, destination.kind, destination.id).first<{ ok: number }>();
    return Boolean(row);
  } catch {
    return false;
  }
}

function parseGuestEventConfig(raw: unknown): Record<string, unknown> {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export async function isGuestEventDestinationUnlisted(db: D1Db, destination: GuestDestination): Promise<boolean> {
  if (destination.kind !== "event") return false;
  try {
    const row = await db.prepare(
      "SELECT config_json FROM observation_event_sessions WHERE session_id = ? LIMIT 1"
    ).bind(destination.id).first<{ config_json?: unknown }>();
    if (!row) return false;
    return isObservationEventUnlisted({ config: parseGuestEventConfig(row.config_json) });
  } catch {
    return false;
  }
}

export async function extractGuestIssueSourceHash(request: Request): Promise<string> {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  const xff = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const raw = cfIp || xff || "unknown";
  return sha256HexString(`guest-issue-source:${raw}`);
}

async function incrementDailyCounter(
  db: D1Db,
  scopeKind: GuestCounterScopeKind,
  scopeKey: string,
  day: string,
  limit: number
): Promise<boolean> {
  await db.prepare(
    "INSERT OR IGNORE INTO guest_admit_counters (scope_kind, scope_key, day, count) VALUES (?, ?, ?, 0)"
  ).bind(scopeKind, scopeKey, day).run();
  const res = await db.prepare(
    `UPDATE guest_admit_counters
        SET count = count + 1
      WHERE scope_kind = ?
        AND scope_key = ?
        AND day = ?
        AND count < ?`
  ).bind(scopeKind, scopeKey, day, limit).run();
  return Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0) === 1;
}

async function decrementDailyCounter(
  db: D1Db,
  scopeKind: GuestCounterScopeKind,
  scopeKey: string,
  day: string
): Promise<void> {
  await db.prepare(
    `UPDATE guest_admit_counters
        SET count = MAX(0, count - 1)
      WHERE scope_kind = ?
        AND scope_key = ?
        AND day = ?`
  ).bind(scopeKind, scopeKey, day).run();
}

export async function consumeGuestIssueSourceSlot(
  db: D1Db,
  sourceHash: string,
  options: { now?: number; dailyLimit?: number } = {}
): Promise<boolean> {
  const day = utcDayString(options.now ?? Date.now());
  const limit = options.dailyLimit ?? GUEST_SOURCE_ISSUE_DAILY_LIMIT;
  return incrementDailyCounter(db, "source_day", sourceHash, day, limit);
}

export async function releaseGuestIssueSourceSlot(
  db: D1Db,
  sourceHash: string,
  now = Date.now()
): Promise<void> {
  await decrementDailyCounter(db, "source_day", sourceHash, utcDayString(now));
}

export type GuestIssueRateLimitCode = "source_hourly_limit_exceeded" | "global_hourly_limit_exceeded";

export class GuestIssueRateLimitError extends Error {
  constructor(readonly code: GuestIssueRateLimitCode) {
    super(code);
    this.name = "GuestIssueRateLimitError";
  }
}

export type GuestIssueHourlyLimits = { perSource?: number; global?: number };

async function insertGuestPassWithinHourlyLimits(
  db: D1Db,
  pass: { passId: string; tokenHash: string; expiresAt: number; now: number },
  sourceHash: string | null,
  destination: GuestDestination | null,
  limits: GuestIssueHourlyLimits
): Promise<void> {
  const perSource = limits.perSource ?? GUEST_SOURCE_ISSUE_HOURLY_LIMIT;
  const global = limits.global ?? GUEST_GLOBAL_ISSUE_HOURLY_LIMIT;
  const since = pass.now - GUEST_ISSUE_WINDOW_MS;

  const res = await db.prepare(
    `INSERT INTO guest_passes (pass_id, token_hash, status, revoked_reason, last_used_at, expires_at, created_at, issue_source_hash)
     SELECT ?, ?, 'active', NULL, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM guest_passes WHERE issue_source_hash = ? AND created_at > ?) < ?
        AND (SELECT COUNT(*) FROM guest_passes WHERE created_at > ?) < ?`
  ).bind(pass.passId, pass.tokenHash, pass.now, pass.expiresAt, pass.now, sourceHash, sourceHash, since, perSource, since, global).run();
  if (Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0) === 1) return;

  const sourceRow = await db.prepare(
    "SELECT COUNT(*) AS count FROM guest_passes WHERE issue_source_hash = ? AND created_at > ?"
  ).bind(sourceHash, since).first<{ count: number }>();
  const sourceExceeded = sourceHash !== null && Number(sourceRow?.count ?? 0) >= perSource;
  const code: GuestIssueRateLimitCode = sourceExceeded ? "source_hourly_limit_exceeded" : "global_hourly_limit_exceeded";

  await appendAuditEvent(db, "unissued", "pass_issue_rate_limited", "system", {
    reason: code,
    limit: sourceExceeded ? perSource : global,
    sourceHash,
    destination: destination ? destinationKey(destination) : null,
  }, pass.now);

  throw new GuestIssueRateLimitError(code);
}

export async function issueGuestPass(
  db: D1Db,
  options: { destination?: GuestDestination | null; sourceHash?: string | null; now?: number; hourlyLimits?: GuestIssueHourlyLimits } = {}
): Promise<{ passId: string; rawToken: string; expiresAt: number }> {
  const now = options.now ?? Date.now();
  const expiresAt = now + GUEST_PASS_TTL_MS;
  const passId = `gp_${crypto.randomUUID()}`;
  const rawToken = generate256BitToken();
  const tokenHash = await sha256HexString(rawToken);

  if (options.hourlyLimits) {
    await insertGuestPassWithinHourlyLimits(
      db,
      { passId, tokenHash, expiresAt, now },
      options.sourceHash ?? null,
      options.destination ?? null,
      options.hourlyLimits
    );
  } else if (options.sourceHash !== undefined) {
    await db.prepare(
      "INSERT INTO guest_passes (pass_id, token_hash, status, revoked_reason, last_used_at, expires_at, created_at, issue_source_hash) VALUES (?, ?, 'active', NULL, ?, ?, ?, ?)"
    ).bind(passId, tokenHash, now, expiresAt, now, options.sourceHash).run();
  } else {
    await db.prepare(
      "INSERT INTO guest_passes (pass_id, token_hash, status, revoked_reason, last_used_at, expires_at, created_at) VALUES (?, ?, 'active', NULL, ?, ?, ?)"
    ).bind(passId, tokenHash, now, expiresAt, now).run();
  }

  if (options.destination) {
    await db.prepare(
      "INSERT OR IGNORE INTO guest_pass_destinations (id, pass_id, destination_kind, destination_id, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(`gpd_${crypto.randomUUID()}`, passId, options.destination.kind, options.destination.id, now).run();
  }

  await appendAuditEvent(db, passId, "pass_issued", "guest", {
    destination: options.destination ? destinationKey(options.destination) : null,
  }, now);

  return { passId, rawToken, expiresAt };
}

export async function removeGuestDestination(
  db: D1Db,
  passId: string,
  dest: GuestDestination,
  removedBy: string,
  now = Date.now()
): Promise<void> {
  await db.prepare(
    `INSERT INTO guest_pass_destinations (id, pass_id, destination_kind, destination_id, created_at, removed_at, removed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(pass_id, destination_kind, destination_id) DO UPDATE SET
       removed_at = COALESCE(guest_pass_destinations.removed_at, excluded.removed_at),
       removed_by = COALESCE(guest_pass_destinations.removed_by, excluded.removed_by)`
  ).bind(`gpd_${crypto.randomUUID()}`, passId, dest.kind, dest.id, now, now, removedBy).run();

  await appendAuditEvent(db, passId, "destination_removed", "admin", {
    destination: destinationKey(dest),
    removedBy,
  }, now);
}

export async function revokeGuestPass(
  db: D1Db,
  passId: string,
  reason: "user_discarded" | "admin_stopped" | "claimed" | "expired",
  actorType: "guest" | "admin" | "system",
  now = Date.now()
): Promise<boolean> {
  const res = await db.prepare(
    "UPDATE guest_passes SET status = 'revoked', revoked_reason = ? WHERE pass_id = ? AND status = 'active'"
  ).bind(reason, passId).run();
  const changes = Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);
  if (changes > 0) {
    await appendAuditEvent(db, passId, "pass_revoked", actorType, { reason }, now);
  }
  return changes > 0;
}

export async function setDestinationQrStopped(
  db: D1Db,
  dest: GuestDestination,
  stopped: boolean,
  maxCount = DEFAULT_GUEST_DESTINATION_MAX_COUNT,
  now = Date.now()
): Promise<void> {
  const key = destinationKey(dest);
  await db.prepare(
    `INSERT INTO guest_destination_quotas (destination_key, qr_stopped, max_count, reserved_count, used_count, updated_at)
     VALUES (?, ?, ?, 0, 0, ?)
     ON CONFLICT(destination_key) DO UPDATE SET qr_stopped = excluded.qr_stopped, updated_at = excluded.updated_at`
  ).bind(key, stopped ? 1 : 0, maxCount, now).run();
}

export type GuestAdmitResult =
  | { admitted: true; passId: string; reservationId: string; ownerKey: string; destinationKey: string }
  | { admitted: false; status: 401 | 403 | 429; error: string };

export async function guestAdmit(
  db: D1Db,
  request: Request,
  dest: GuestDestination,
  options: { now?: number; passDailyLimit?: number; destinationDailyLimit?: number } = {}
): Promise<GuestAdmitResult> {
  const now = options.now ?? Date.now();
  const pass = await findActiveGuestPass(db, request, now);
  if (!pass) {
    return { admitted: false, status: 401, error: "guest_pass_required" };
  }

  const key = destinationKey(dest);
  const quota = await db.prepare(
    "SELECT qr_stopped FROM guest_destination_quotas WHERE destination_key = ? LIMIT 1"
  ).bind(key).first<{ qr_stopped: number }>();

  if (quota && quota.qr_stopped === 1) {
    return { admitted: false, status: 403, error: "qr_stopped" };
  }

  const destRow = await db.prepare(
    "SELECT removed_at FROM guest_pass_destinations WHERE pass_id = ? AND destination_kind = ? AND destination_id = ? LIMIT 1"
  ).bind(pass.pass_id, dest.kind, dest.id).first<{ removed_at: number | null }>();
  if (destRow && destRow.removed_at !== null) {
    return { admitted: false, status: 403, error: "destination_removed" };
  }

  const day = utcDayString(now);
  const passDailyLimit = options.passDailyLimit ?? GUEST_PASS_DAILY_LIMIT;
  const destinationDailyLimit = options.destinationDailyLimit ?? GUEST_DESTINATION_DAILY_LIMIT;

  const passOk = await incrementDailyCounter(db, "pass_day", pass.pass_id, day, passDailyLimit);
  if (!passOk) {
    return { admitted: false, status: 429, error: "pass_daily_limit_exceeded" };
  }

  const destOk = await incrementDailyCounter(db, "destination_day", key, day, destinationDailyLimit);
  if (!destOk) {
    await decrementDailyCounter(db, "pass_day", pass.pass_id, day);
    return { admitted: false, status: 429, error: "destination_daily_limit_exceeded" };
  }

  const reservationId = `gres_${crypto.randomUUID()}`;
  try {
    await db.prepare(
      "INSERT INTO guest_slot_reservations (reservation_id, pass_id, destination_key, status, created_at) VALUES (?, ?, ?, 'reserved', ?)"
    ).bind(reservationId, pass.pass_id, key, now).run();
  } catch (error) {
    await decrementDailyCounter(db, "destination_day", key, day).catch(() => undefined);
    await decrementDailyCounter(db, "pass_day", pass.pass_id, day).catch(() => undefined);
    throw error;
  }

  await db.prepare(
    "INSERT OR IGNORE INTO guest_pass_destinations (id, pass_id, destination_kind, destination_id, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(`gpd_${crypto.randomUUID()}`, pass.pass_id, dest.kind, dest.id, now).run();

  await db.prepare(
    "UPDATE guest_passes SET last_used_at = ?, expires_at = ? WHERE pass_id = ?"
  ).bind(now, now + GUEST_PASS_TTL_MS, pass.pass_id).run();

  return {
    admitted: true,
    passId: pass.pass_id,
    reservationId,
    ownerKey: `guest:${pass.pass_id}`,
    destinationKey: key,
  };
}

export async function commitGuestReservation(
  db: D1Db,
  reservationId: string,
  _destKey?: string,
  _now = Date.now()
): Promise<boolean> {
  const res = await db.prepare(
    "UPDATE guest_slot_reservations SET status = 'used' WHERE reservation_id = ? AND status = 'reserved'"
  ).bind(reservationId).run();
  const changes = Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);
  return changes === 1;
}

export async function releaseGuestReservation(
  db: D1Db,
  reservationId: string,
  destKey: string,
  _now = Date.now()
): Promise<boolean> {
  const res = await db.prepare(
    "UPDATE guest_slot_reservations SET status = 'released' WHERE reservation_id = ? AND status = 'reserved'"
  ).bind(reservationId).run();
  const changes = Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);
  if (changes === 1) {
    const row = await db.prepare(
      "SELECT pass_id, destination_key, created_at FROM guest_slot_reservations WHERE reservation_id = ? LIMIT 1"
    ).bind(reservationId).first<{ pass_id: string; destination_key: string; created_at: number }>();
    if (row) {
      const day = utcDayString(row.created_at);
      await decrementDailyCounter(db, "pass_day", row.pass_id, day);
      await decrementDailyCounter(db, "destination_day", row.destination_key || destKey, day);
    }
  }
  return changes === 1;
}
