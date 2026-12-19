/**
 * Event page #31 item 2: walk-in (no-account) day-of check-in and the 8-character claim code.
 *
 * - A claim code moves exactly one observation_event_participants row of one event. It never
 *   reaches guest_passes or private photos (those use guestHandoff.ts, a different threat model).
 * - Only a keyed hash of a code is stored; the plain code is returned once at issue / reissue.
 * - No route here issues anything on GET; every issuing route is a same-origin POST.
 */
import type { Env } from "./core/env";
import { HttpError, assertSameOriginRequest, json, readJson } from "./core/http";
import { isD1UniqueConstraintError, readCompatibleSession, type SessionSnapshot } from "./core/shared";
import { credentialDigest, randomCredential, readGuestCredential } from "./guestCredentialNative";
import { extractGuestIssueSourceHash, sha256HexString } from "./guestPosting";
import { prototypeEnabledForViewer, viewerFromSession } from "./prototype-flags";
import {
  buildClearedObservationEventGuestCookie,
  buildObservationEventGuestCookie,
  getObservationEventSessionById,
} from "./programs/runtime";
import { isPrivateReceivedProgram } from "./programs/rally";
import { eventParticipationBlock, eventSchedule, resolveEventStatus } from "./zukanEventUi";

export const EVENTS_V2_WALKIN_CHECKIN_FLAG = "EVENTS_V2_WALKIN_CHECKIN_ENABLED";

/** Agreed guestHandoff.ts alphabet: 32 symbols, 8 characters = 2^40 codes. */
export const CHECKIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CHECKIN_CODE_LENGTH = 8;
export const CHECKIN_CODE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CHECKIN_CODE_MAX_REISSUES = 2;

export const WALKIN_ISSUE_SOURCE_EVENT_DAILY_LIMIT = 20;
export const WALKIN_ISSUE_SOURCE_DAILY_LIMIT = 50;
export const WALKIN_ISSUE_EVENT_DAILY_LIMIT = 300;
export const CLAIM_FAIL_USER_HOURLY_LIMIT = 5;
export const CLAIM_FAIL_USER_DAILY_LIMIT = 10;
export const CLAIM_FAIL_SOURCE_HOURLY_LIMIT = 10;
export const CLAIM_FAIL_SOURCE_DAILY_LIMIT = 20;

const HOUR_MS = 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * HOUR_MS;
const NO_STORE = { "cache-control": "no-store" } as const;
const INVALID_CODE_ERROR = "invalid_or_unavailable_checkin_code";

type ObsDb = Env["OBS_DB"];
type Lang = "ja" | "en" | "es" | "pt-br";
type EventSession = NonNullable<Awaited<ReturnType<typeof getObservationEventSessionById>>>;

/* ------------------------------------------------------------------ window */

export type WalkinWindowSession = {
  startedAt: string;
  endedAt: string | null;
  config?: Record<string, unknown>;
  eventStatus?: unknown;
  registrationDeadlineAt?: string | null;
  rescheduledStartedAt?: string | null;
  rescheduledEndedAt?: string | null;
  /** event_checkin_controls.walkin_stopped */
  walkinStopped?: boolean;
};

function isCancelled(session: Pick<WalkinWindowSession, "config" | "eventStatus">): boolean {
  return resolveEventStatus(session.eventStatus, session.config) === "cancelled";
}

/**
 * Shared by the page (to show the button) and the API (to enforce it):
 * not cancelled, not stopped by the organizer, from 1 hour before the meeting time until the end.
 * When no end is set: the later of 23:59:59 JST on the start day and start + 6 hours.
 */
export function isEventWalkinCheckinWindowOpen(session: WalkinWindowSession, nowMs = Date.now()): boolean {
  const blocked = eventParticipationBlock({
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    config: session.config,
    eventStatus: session.eventStatus,
    registrationDeadlineAt: session.registrationDeadlineAt ?? null,
    rescheduledStartedAt: session.rescheduledStartedAt ?? null,
    rescheduledEndedAt: session.rescheduledEndedAt ?? null,
  }, new Date(nowMs));
  if (blocked || session.walkinStopped === true) return false;
  const scheduled = eventSchedule(session);
  const startMs = Date.parse(scheduled.startedAt);
  if (!Number.isFinite(startMs)) return false;
  if (nowMs < startMs - HOUR_MS) return false;
  if (scheduled.endedAt) {
    const endMs = Date.parse(scheduled.endedAt);
    return Number.isFinite(endMs) && nowMs <= endMs;
  }
  const jstDayStart = Math.floor((startMs + JST_OFFSET_MS) / 86_400_000) * 86_400_000 - JST_OFFSET_MS;
  const endOfStartDayMs = jstDayStart + 86_400_000 - 1000;
  return nowMs <= Math.max(endOfStartDayMs, startMs + 6 * HOUR_MS);
}

/* ------------------------------------------------------------- code format */

export function generateCheckinCode(): string {
  const bytes = new Uint8Array(CHECKIN_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  // 256 % 32 === 0, so the modulo is unbiased.
  const chars = Array.from(bytes, (b) => CHECKIN_CODE_ALPHABET[b % CHECKIN_CODE_ALPHABET.length]!);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/** Full-width -> half-width, lower -> upper, drop hyphens/spaces. Null unless exactly 8 alphabet symbols. */
export function normalizeCheckinCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  const cleaned = raw.normalize("NFKC").toUpperCase().replace(/[\s\-‐‑–—ー]/gu, "");
  if (cleaned.length !== CHECKIN_CODE_LENGTH) return null;
  for (const ch of cleaned) if (!CHECKIN_CODE_ALPHABET.includes(ch)) return null;
  return cleaned;
}

/** HMAC-SHA256(pepper, "event-checkin-v1:" + code); domain-separated SHA-256 when no pepper is configured. */
export async function hashCheckinCode(env: Pick<Env, "EVENT_CHECKIN_CODE_PEPPER">, normalized: string): Promise<string> {
  const message = `event-checkin-v1:${normalized}`;
  const pepper = typeof env.EVENT_CHECKIN_CODE_PEPPER === "string" ? env.EVENT_CHECKIN_CODE_PEPPER.trim() : "";
  if (!pepper) return sha256HexString(message);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------------------------------------------------------- counters */

type CounterScope =
  | "issue_source_event_day" | "issue_source_day" | "issue_event_day"
  | "claim_fail_user_hour" | "claim_fail_user_day" | "claim_fail_source_hour" | "claim_fail_source_day";
type CounterSlot = { kind: CounterScope; key: string; bucket: string; limit: number };

const jstDay = (now: number): string => new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10);
const utcHour = (now: number): string => new Date(now).toISOString().slice(0, 13);
const utcDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

function changesOf(result: unknown): number {
  return Number((result as { meta?: { changes?: number } } | null)?.meta?.changes ?? 0);
}

async function takeSlot(db: ObsDb, slot: CounterSlot): Promise<boolean> {
  await db.prepare(
    "INSERT OR IGNORE INTO event_checkin_rate_counters (scope_kind, scope_key, bucket, count) VALUES (?, ?, ?, 0)"
  ).bind(slot.kind, slot.key, slot.bucket).run();
  const res = await db.prepare(
    `UPDATE event_checkin_rate_counters SET count = count + 1
      WHERE scope_kind = ? AND scope_key = ? AND bucket = ? AND count < ?`
  ).bind(slot.kind, slot.key, slot.bucket, slot.limit).run();
  return changesOf(res) === 1;
}

async function releaseSlot(db: ObsDb, slot: CounterSlot): Promise<void> {
  await db.prepare(
    `UPDATE event_checkin_rate_counters SET count = MAX(0, count - 1)
      WHERE scope_kind = ? AND scope_key = ? AND bucket = ?`
  ).bind(slot.kind, slot.key, slot.bucket).run().catch(() => undefined);
}

/** All-or-nothing: reserves every slot, or releases what it took and reports false. */
async function takeSlots(db: ObsDb, slots: CounterSlot[]): Promise<boolean> {
  const taken: CounterSlot[] = [];
  for (const slot of slots) {
    if (!(await takeSlot(db, slot))) {
      for (const t of taken) await releaseSlot(db, t);
      return false;
    }
    taken.push(slot);
  }
  return true;
}

async function releaseSlots(db: ObsDb, slots: CounterSlot[]): Promise<void> {
  for (const slot of slots) await releaseSlot(db, slot);
}

/* ---------------------------------------------------------------- plumbing */

export function isWalkinCheckinEnabled(env: Env, session: SessionSnapshot | null): boolean {
  const viewer = viewerFromSession(session);
  return prototypeEnabledForViewer(env, EVENTS_V2_WALKIN_CHECKIN_FLAG, viewer.principalId, viewer.role);
}

export function isWalkinClaimEnabled(env: Env): boolean {
  return env.EVENTS_V2_WALKIN_CLAIM_DISABLED !== "true";
}

function notFound(): Response {
  return json({ ok: false, error: "not_found" }, 404, NO_STORE);
}

async function loadControls(db: ObsDb, sessionId: string): Promise<{ stopped: boolean; maxCount: number | null }> {
  const row = await db.prepare(
    "SELECT walkin_stopped, walkin_max_count FROM event_checkin_controls WHERE session_id = ? LIMIT 1"
  ).bind(sessionId).first<{ walkin_stopped: number; walkin_max_count: number | null }>();
  return { stopped: row?.walkin_stopped === 1, maxCount: typeof row?.walkin_max_count === "number" ? row.walkin_max_count : null };
}

function dailyEventCap(session: EventSession, controls: { maxCount: number | null }): number {
  const raw = controls.maxCount ?? session.config.walkin_max_count;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? Math.min(raw, 10_000) : WALKIN_ISSUE_EVENT_DAILY_LIMIT;
}

function fieldNameOf(session: SessionSnapshot): string {
  const raw = (session.displayName ?? "").trim();
  return raw ? raw.slice(0, 32) : "参加者";
}

function pickLang(value: unknown): Lang {
  return value === "en" || value === "es" || value === "pt-br" ? value : "ja";
}

async function readOptionalJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.includes("json")) return {};
  try {
    const body = await readJson<unknown>(request);
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  } catch (error) {
    if (error instanceof HttpError) return {};
    throw error;
  }
}

async function loadGuestParticipant(db: ObsDb, sessionId: string, guestToken: string) {
  return db.prepare(
    `SELECT participant_id, user_id, checked_in_at FROM observation_event_participants
      WHERE session_id = ? AND guest_token = ? LIMIT 1`
  ).bind(sessionId, guestToken).first<{ participant_id: string; user_id: string | null; checked_in_at: string | null }>();
}

async function countCodes(db: ObsDb, participantId: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM event_checkin_claim_codes WHERE participant_id = ?")
    .bind(participantId).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

function reissuesLeft(codeCount: number): number {
  return Math.max(0, CHECKIN_CODE_MAX_REISSUES + 1 - codeCount);
}

function insertCodeStatement(db: ObsDb, input: { sessionId: string; participantId: string; codeHash: string; expiresAt: string; sourceHash: string }, codeId: string) {
  return db.prepare(
    `INSERT INTO event_checkin_claim_codes (code_id, session_id, participant_id, code_hash, status, expires_at, issue_source_hash)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`
  ).bind(codeId, input.sessionId, input.participantId, input.codeHash, input.expiresAt, input.sourceHash);
}

/* ------------------------------------------------------------- day-checkin */

/**
 * POST /api/v1/events/:eventId/day-checkin
 * Member: becomes a checked-in participant, no code. Walk-in: device cookie + claim code (once).
 */
export async function handleEventDayCheckin(request: Request, env: Env, eventId: string): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  const auth = await readCompatibleSession(request, env).catch(() => null);
  if (!isWalkinCheckinEnabled(env, auth)) return notFound();
  const sameOriginError = assertSameOriginRequest(request, true);
  if (sameOriginError) return sameOriginError;

  const session = await getObservationEventSessionById(env, eventId);
  if (!session || isPrivateReceivedProgram(session)) return json({ ok: false, error: "event_not_found" }, 404, NO_STORE);
  if (auth?.banned) return json({ ok: false, error: "unavailable" }, 403, NO_STORE);

  const controls = await loadControls(env.OBS_DB, eventId);
  if (controls.stopped) return json({ ok: false, error: "walkin_checkin_stopped" }, 403, NO_STORE);
  const nowMs = Date.now();
  if (!isEventWalkinCheckinWindowOpen({
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    config: session.config,
    eventStatus: session.eventStatus,
    registrationDeadlineAt: session.registrationDeadlineAt,
    rescheduledStartedAt: session.rescheduledStartedAt,
    rescheduledEndedAt: session.rescheduledEndedAt,
    walkinStopped: controls.stopped,
  }, nowMs)) {
    return json({ ok: false, error: "checkin_window_closed" }, 409, NO_STORE);
  }

  if (auth) return memberDayCheckin(env, eventId, auth);
  return guestDayCheckin(request, env, session, controls, nowMs);
}

async function memberDayCheckin(env: Env, eventId: string, auth: SessionSnapshot): Promise<Response> {
  const db = env.OBS_DB;
  const find = () => db.prepare(
    "SELECT participant_id FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1"
  ).bind(eventId, auth.userId).first<{ participant_id: string }>();
  let existing = await find();
  if (!existing) {
    const participantId = `part_${crypto.randomUUID()}`;
    try {
      await db.prepare(
        `INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, role, status, checked_in_at)
         VALUES (?, ?, ?, ?, 'participant', 'checked_in', CURRENT_TIMESTAMP)`
      ).bind(participantId, eventId, auth.userId, fieldNameOf(auth)).run();
      existing = { participant_id: participantId };
    } catch (error) {
      if (!isD1UniqueConstraintError(error)) throw error;
      existing = await find();
      if (!existing) throw error;
    }
  }
  await db.prepare(
    `UPDATE observation_event_participants
        SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
      WHERE participant_id = ?`
  ).bind(existing.participant_id).run();
  const row = await db.prepare("SELECT checked_in_at FROM observation_event_participants WHERE participant_id = ?")
    .bind(existing.participant_id).first<{ checked_in_at: string | null }>();
  return json({ ok: true, mode: "member", participantId: existing.participant_id, checkedInAt: row?.checked_in_at ?? null }, 200, NO_STORE);
}

async function guestDayCheckin(
  request: Request,
  env: Env,
  session: EventSession,
  controls: { maxCount: number | null },
  nowMs: number
): Promise<Response> {
  const db = env.OBS_DB;
  const eventId = session.sessionId;
  const cookie = request.headers.get("cookie");
  const presented = await readGuestCredential(cookie, eventId);
  if (presented) {
    const existing = await loadGuestParticipant(db, eventId, await credentialDigest(presented));
    if (existing && !existing.user_id) {
      await db.prepare(
        `UPDATE observation_event_participants
            SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP
          WHERE participant_id = ?`
      ).bind(existing.participant_id).run();
      const left = reissuesLeft(await countCodes(db, existing.participant_id));
      return json({
        ok: true, mode: "guest", alreadyCheckedIn: true, participantId: existing.participant_id,
        checkedInAt: existing.checked_in_at, canReissueCode: left > 0, reissuesLeft: left,
      }, 200, NO_STORE);
    }
  }

  const sourceHash = await extractGuestIssueSourceHash(request);
  const slots: CounterSlot[] = [
    { kind: "issue_event_day", key: eventId, bucket: jstDay(nowMs), limit: dailyEventCap(session, controls) },
    { kind: "issue_source_event_day", key: `${sourceHash}:${eventId}`, bucket: jstDay(nowMs), limit: WALKIN_ISSUE_SOURCE_EVENT_DAILY_LIMIT },
    { kind: "issue_source_day", key: sourceHash, bucket: jstDay(nowMs), limit: WALKIN_ISSUE_SOURCE_DAILY_LIMIT },
  ];
  if (!(await takeSlots(db, slots))) {
    return json({ ok: false, error: "walkin_rate_limited" }, 429, { ...NO_STORE, "retry-after": "3600" });
  }

  const rawCredential = randomCredential();
  const participantId = `part_${crypto.randomUUID()}`;
  const claimCode = generateCheckinCode();
  const expiresAt = new Date(nowMs + CHECKIN_CODE_TTL_MS).toISOString();
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO observation_event_participants (participant_id, session_id, user_id, guest_token, display_name, role, status, checked_in_at)
         VALUES (?, ?, NULL, ?, '', 'participant', 'checked_in', CURRENT_TIMESTAMP)`
      ).bind(participantId, eventId, await credentialDigest(rawCredential)),
      insertCodeStatement(db, {
        sessionId: eventId, participantId, expiresAt, sourceHash,
        codeHash: await hashCheckinCode(env, normalizeCheckinCode(claimCode)!),
      }, `ecc_${crypto.randomUUID()}`),
    ]);
  } catch (error) {
    await releaseSlots(db, slots);
    throw error;
  }
  const row = await db.prepare("SELECT checked_in_at FROM observation_event_participants WHERE participant_id = ?")
    .bind(participantId).first<{ checked_in_at: string | null }>();
  return json(
    {
      ok: true, mode: "guest", participantId, checkedInAt: row?.checked_in_at ?? null,
      claimCode, claimExpiresAt: expiresAt, canReissueCode: true, reissuesLeft: CHECKIN_CODE_MAX_REISSUES,
    },
    201,
    { ...NO_STORE, "set-cookie": await buildObservationEventGuestCookie(session, rawCredential) }
  );
}

/* ----------------------------------------------------------------- reissue */

/**
 * POST /api/v1/events/:eventId/day-checkin/reissue-code
 * Same device (event cookie), not yet claimed, at most 2 reissues; the old code stops working.
 */
export async function handleEventCheckinReissueCode(request: Request, env: Env, eventId: string): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  const auth = await readCompatibleSession(request, env).catch(() => null);
  if (!isWalkinCheckinEnabled(env, auth)) return notFound();
  const sameOriginError = assertSameOriginRequest(request, true);
  if (sameOriginError) return sameOriginError;

  if (auth?.banned) return json({ ok: false, error: "unavailable" }, 403, NO_STORE);
  const db = env.OBS_DB;
  const session = await getObservationEventSessionById(env, eventId);
  if (!session || isPrivateReceivedProgram(session) || isCancelled(session)) {
    return json({ ok: false, error: "event_not_found" }, 404, NO_STORE);
  }
  if ((await loadControls(db, eventId)).stopped) return json({ ok: false, error: "walkin_checkin_stopped" }, 403, NO_STORE);
  const presented = await readGuestCredential(request.headers.get("cookie"), eventId);
  const participant = presented ? await loadGuestParticipant(db, eventId, await credentialDigest(presented)) : null;
  if (!participant || participant.user_id) return json({ ok: false, error: "reissue_unavailable" }, 404, NO_STORE);
  if ((await countCodes(db, participant.participant_id)) >= CHECKIN_CODE_MAX_REISSUES + 1) {
    return json({ ok: false, error: "reissue_limit_reached" }, 409, NO_STORE);
  }

  const nowMs = Date.now();
  const sourceHash = await extractGuestIssueSourceHash(request);
  const slots: CounterSlot[] = [
    { kind: "issue_source_event_day", key: `${sourceHash}:${eventId}`, bucket: jstDay(nowMs), limit: WALKIN_ISSUE_SOURCE_EVENT_DAILY_LIMIT },
    { kind: "issue_source_day", key: sourceHash, bucket: jstDay(nowMs), limit: WALKIN_ISSUE_SOURCE_DAILY_LIMIT },
  ];
  if (!(await takeSlots(db, slots))) {
    return json({ ok: false, error: "walkin_rate_limited" }, 429, { ...NO_STORE, "retry-after": "3600" });
  }

  const claimCode = generateCheckinCode();
  const expiresAt = new Date(nowMs + CHECKIN_CODE_TTL_MS).toISOString();
  const newCodeId = `ecc_${crypto.randomUUID()}`;
  const codeHash = await hashCheckinCode(env, normalizeCheckinCode(claimCode)!);
  let inserted = 0;
  try {
    // Insert is conditional (still unclaimed, under the cap); supersede only if the insert happened.
    const results = await db.batch([
      db.prepare(
        `INSERT INTO event_checkin_claim_codes (code_id, session_id, participant_id, code_hash, status, expires_at, issue_source_hash)
         SELECT ?, ?, ?, ?, 'active', ?, ?
          WHERE EXISTS (SELECT 1 FROM observation_event_participants WHERE participant_id = ? AND user_id IS NULL)
            AND (SELECT COUNT(*) FROM event_checkin_claim_codes WHERE participant_id = ?) < ?`
      ).bind(newCodeId, eventId, participant.participant_id, codeHash, expiresAt, sourceHash,
        participant.participant_id, participant.participant_id, CHECKIN_CODE_MAX_REISSUES + 1),
      db.prepare(
        `UPDATE event_checkin_claim_codes SET status = 'superseded'
          WHERE participant_id = ? AND status = 'active' AND code_id <> ?
            AND EXISTS (SELECT 1 FROM event_checkin_claim_codes WHERE code_id = ?)`
      ).bind(participant.participant_id, newCodeId, newCodeId),
    ]);
    inserted = changesOf(results[0]);
  } catch (error) {
    await releaseSlots(db, slots);
    throw error;
  }
  if (inserted !== 1) {
    await releaseSlots(db, slots);
    return json({ ok: false, error: "reissue_limit_reached" }, 409, NO_STORE);
  }
  const left = reissuesLeft(await countCodes(db, participant.participant_id));
  return json({ ok: true, claimCode, claimExpiresAt: expiresAt, canReissueCode: left > 0, reissuesLeft: left }, 201, NO_STORE);
}

/* ------------------------------------------------------------------- claim */

/**
 * POST /api/v1/event-checkins/claim   (login required)
 * First claimer wins, atomically. Every refusal is the same 404 so a code's existence never leaks.
 */
export async function handleClaimEventCheckin(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  const auth = await readCompatibleSession(request, env).catch(() => null);
  if (!isWalkinClaimEnabled(env)) return notFound();
  const sameOriginError = assertSameOriginRequest(request, true);
  if (sameOriginError) return sameOriginError;
  if (!auth || auth.banned) return json({ ok: false, error: "login_required" }, 401, NO_STORE);

  let body: Record<string, unknown>;
  try {
    const parsed = await readJson<unknown>(request);
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
    throw error;
  }

  const db = env.OBS_DB;
  const nowMs = Date.now();
  const sourceHash = await extractGuestIssueSourceHash(request);
  // Reserve one attempt before looking at the code; give it back only on success.
  const attempt: CounterSlot[] = [
    { kind: "claim_fail_user_hour", key: auth.userId, bucket: utcHour(nowMs), limit: CLAIM_FAIL_USER_HOURLY_LIMIT },
    { kind: "claim_fail_user_day", key: auth.userId, bucket: utcDay(nowMs), limit: CLAIM_FAIL_USER_DAILY_LIMIT },
    { kind: "claim_fail_source_hour", key: sourceHash, bucket: utcHour(nowMs), limit: CLAIM_FAIL_SOURCE_HOURLY_LIMIT },
    { kind: "claim_fail_source_day", key: sourceHash, bucket: utcDay(nowMs), limit: CLAIM_FAIL_SOURCE_DAILY_LIMIT },
  ];
  if (!(await takeSlots(db, attempt))) {
    return json({ ok: false, error: "too_many_attempts" }, 429, { ...NO_STORE, "retry-after": "3600" });
  }
  const refuse = () => json({ ok: false, error: INVALID_CODE_ERROR }, 404, NO_STORE);

  const normalized = normalizeCheckinCode(body.code ?? body.claimCode);
  if (!normalized) return refuse();
  const codeHash = await hashCheckinCode(env, normalized);
  const nowIso = new Date(nowMs).toISOString();
  const codeRow = await db.prepare(
    `SELECT code_id, session_id, participant_id FROM event_checkin_claim_codes
      WHERE code_hash = ? AND status = 'active' AND claimed_by_user_id IS NULL AND expires_at > ? LIMIT 1`
  ).bind(codeHash, nowIso).first<{ code_id: string; session_id: string; participant_id: string }>();
  if (!codeRow) return refuse();

  const participant = await db.prepare(
    `SELECT participant_id, guest_token, checked_in_at FROM observation_event_participants
      WHERE participant_id = ? AND session_id = ? AND user_id IS NULL LIMIT 1`
  ).bind(codeRow.participant_id, codeRow.session_id).first<{ participant_id: string; guest_token: string | null; checked_in_at: string | null }>();
  if (!participant?.guest_token) return refuse();

  // Consume the code and transfer the event-local participant in one D1 transaction.
  // Every follow-up statement is fenced by the consumed code and its winning user.
  const guard = `EXISTS (SELECT 1 FROM event_checkin_claim_codes
    WHERE code_id = ? AND status = 'claimed' AND claimed_by_user_id = ?)`;
  const fence = [codeRow.code_id, auth.userId];
  const results = await db.batch([
    db.prepare(`UPDATE event_checkin_claim_codes
      SET status = 'claimed', claimed_by_user_id = ?, claimed_at = ?
      WHERE code_id = ? AND status = 'active' AND claimed_by_user_id IS NULL AND expires_at > ?
        AND EXISTS (SELECT 1 FROM observation_event_participants
          WHERE participant_id = ? AND session_id = ? AND user_id IS NULL AND guest_token = ?)`)
      .bind(auth.userId, nowIso, codeRow.code_id, nowIso, participant.participant_id, codeRow.session_id, participant.guest_token),
    db.prepare(`UPDATE observation_event_participants
      SET status = 'checked_in', checked_in_at = COALESCE(checked_in_at, ?), updated_at = CURRENT_TIMESTAMP
      WHERE session_id = ? AND user_id = ? AND ${guard}`)
      .bind(participant.checked_in_at, codeRow.session_id, auth.userId, ...fence),
    db.prepare(`UPDATE observation_event_participants
      SET user_id = ?, guest_token = NULL,
          display_name = CASE WHEN TRIM(display_name) = '' THEN ? ELSE display_name END,
          updated_at = CURRENT_TIMESTAMP
      WHERE participant_id = ? AND session_id = ? AND user_id IS NULL AND guest_token = ?
        AND NOT EXISTS (SELECT 1 FROM observation_event_participants WHERE session_id = ? AND user_id = ?)
        AND ${guard}`)
      .bind(auth.userId, fieldNameOf(auth), participant.participant_id, codeRow.session_id, participant.guest_token,
        codeRow.session_id, auth.userId, ...fence),
    db.prepare(`UPDATE observation_event_live_events
      SET actor_user_id = CASE WHEN actor_guest_token = ? THEN ? ELSE actor_user_id END,
          actor_guest_token = CASE WHEN actor_guest_token = ? THEN NULL ELSE actor_guest_token END,
          payload_json = CASE WHEN json_extract(payload_json, '$.target_guest_token') = ?
            THEN json_set(json_remove(payload_json, '$.target_guest_token'), '$.target_user_id', ?) ELSE payload_json END
      WHERE session_id = ? AND (actor_guest_token = ? OR json_extract(payload_json, '$.target_guest_token') = ?)
        AND ${guard}`)
      .bind(participant.guest_token, auth.userId, participant.guest_token, participant.guest_token, auth.userId,
        codeRow.session_id, participant.guest_token, participant.guest_token, ...fence),
    db.prepare(`UPDATE observation_event_absences SET user_id = ?, guest_token = NULL
      WHERE session_id = ? AND guest_token = ? AND ${guard}`)
      .bind(auth.userId, codeRow.session_id, participant.guest_token, ...fence),
    db.prepare(`DELETE FROM observation_event_participants
      WHERE participant_id = ? AND session_id = ? AND user_id IS NULL AND guest_token = ?
        AND EXISTS (SELECT 1 FROM observation_event_participants WHERE session_id = ? AND user_id = ?)
        AND ${guard}`)
      .bind(participant.participant_id, codeRow.session_id, participant.guest_token, codeRow.session_id, auth.userId, ...fence),
  ]);
  if (changesOf(results[0]) !== 1) return refuse();

  await releaseSlots(db, attempt);
  const [event, mine] = await Promise.all([
    getObservationEventSessionById(env, codeRow.session_id),
    db.prepare("SELECT checked_in_at FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1")
      .bind(codeRow.session_id, auth.userId).first<{ checked_in_at: string | null }>(),
  ]);
  const lang = pickLang(body.lang);
  const prefix = `/${lang}`;
  const headers = new Headers({ ...NO_STORE, "content-type": "application/json; charset=utf-8" });
  if (await readGuestCredential(request.headers.get("cookie"), codeRow.session_id)) {
    headers.append("set-cookie", await buildClearedObservationEventGuestCookie(codeRow.session_id));
  }
  return new Response(JSON.stringify({
    ok: true,
    sessionId: codeRow.session_id,
    title: event?.title ?? "",
    startedAt: event?.startedAt ?? null,
    checkedInAt: mine?.checked_in_at ?? participant.checked_in_at,
    eventHref: `${prefix}/events/${encodeURIComponent(codeRow.session_id)}/preview`,
    libraryHref: `${prefix}/library`,
  }), { status: 200, headers });
}

/* -------------------------------------------------------------------- stop */

function isAdminRole(roleName: string | null | undefined): boolean {
  return /^(admin|administrator)$/iu.test((roleName ?? "").trim());
}

/**
 * POST /api/v1/observation-events/:sessionId/walkin-stop   body: { stopped?: boolean, maxCount?: number | null }
 * Organizer or admin switch: stops (or resumes) day-of check-in for one event immediately.
 */
export async function handleWalkinStop(request: Request, env: Env, sessionId: string): Promise<Response> {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  const auth = await readCompatibleSession(request, env).catch(() => null);
  if (!isWalkinCheckinEnabled(env, auth)) return notFound();
  const sameOriginError = assertSameOriginRequest(request, true);
  if (sameOriginError) return sameOriginError;
  if (!auth) return json({ ok: false, error: "login_required" }, 401, NO_STORE);
  const session = await getObservationEventSessionById(env, sessionId);
  if (!session) return json({ ok: false, error: "session not found" }, 404, NO_STORE);
  if (auth.banned || (session.organizerUserId !== auth.userId && !isAdminRole(auth.roleName))) {
    return json({ ok: false, error: "organizer only" }, 403, NO_STORE);
  }
  const body = await readOptionalJson(request);
  const stopped = body.stopped === false ? 0 : 1;
  const maxCount = typeof body.maxCount === "number" && Number.isInteger(body.maxCount) && body.maxCount > 0 ? Math.min(body.maxCount, 10_000) : null;
  await env.OBS_DB.prepare(
    `INSERT INTO event_checkin_controls (session_id, walkin_stopped, walkin_max_count, stopped_by_user_id, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(session_id) DO UPDATE SET
       walkin_stopped = excluded.walkin_stopped,
       walkin_max_count = COALESCE(excluded.walkin_max_count, event_checkin_controls.walkin_max_count),
       stopped_by_user_id = excluded.stopped_by_user_id,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(sessionId, stopped, maxCount, auth.userId).run();
  return json({ ok: true, sessionId, walkinStopped: stopped === 1 }, 200, NO_STORE);
}
