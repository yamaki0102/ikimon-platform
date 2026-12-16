import type { Env, R2Bucket } from "./core/env";
import { json, newId } from "./core/http";

/**
 * Event page #31 item 1: who is shown as organizer / guide on an event page.
 *
 * Fail-closed by design: a person, avatar, bio or qualification is returned to the public
 * only when every condition holds. Display name is always the field name (never a real name),
 * and public payloads carry an opaque host_id instead of user_id.
 */

type CoreDb = Env["CORE_DB"];
type ObsDb = Env["OBS_DB"];
type SessionLike = { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null;

const NO_STORE = { "cache-control": "no-store" } as const;
const MAX_HOSTS = 20;
const MAX_QUALIFICATIONS_PER_USER = 20;
const MAX_TITLE = 80;
const MAX_ISSUER = 80;
const MAX_NOTE = 500;
const BIO_PUBLIC_MAX = 120;
const ORGANIZER_KEYS = ["organizerName", "hostName", "host", "issuerName", "issuer"] as const;

// ---------------------------------------------------------------------------
// shared helpers

function activeUserId(session: SessionLike): string | null {
  if (!session?.userId || session.banned) return null;
  return session.userId;
}

function unauthorized(session: SessionLike): Response {
  return session?.userId
    ? json({ ok: false, error: "account_unavailable" }, 403, NO_STORE)
    : json({ ok: false, error: "login_required" }, 401, NO_STORE);
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** Normalizes an optional expiry to an ISO string. `undefined` = not supplied, `null` = cleared, `"invalid"` = bad input. */
function parseExpiry(value: unknown): string | null | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return "invalid";
  const ms = Date.parse(value.trim());
  if (!Number.isFinite(ms)) return "invalid";
  return new Date(ms).toISOString();
}

/** Expiry check that fails closed on unparsable values. */
export function isQualificationUnexpired(expiresAt: string | null | undefined, now: Date): boolean {
  if (expiresAt === null || expiresAt === undefined) return true;
  const ms = Date.parse(expiresAt.includes("T") ? expiresAt : expiresAt.replace(" ", "T") + "Z");
  return Number.isFinite(ms) && ms > now.getTime();
}

// ---------------------------------------------------------------------------
// display prefs (own)

export type EventDisplayPrefs = {
  showAvatarOnEvents: boolean;
  showBioOnEvents: boolean;
  showQualificationsOnEvents: boolean;
};

type PrefsRow = {
  show_avatar_on_events: number;
  show_bio_on_events: number;
  show_qualifications_on_events: number;
};

export type OwnQualification = {
  qualificationId: string;
  title: string;
  issuerName: string;
  verificationStatus: "pending" | "verified" | "rejected" | "revoked";
  showOnEvents: boolean;
  expiresAt: string | null;
  verifiedAt: string | null;
};

type QualificationRow = {
  qualification_id: string;
  user_id: string;
  title: string;
  issuer_name: string;
  verification_status: OwnQualification["verificationStatus"];
  show_on_events: number;
  verified_by_user_id: string | null;
  verified_at: string | null;
  expires_at: string | null;
};

function prefsFromRow(row: PrefsRow | null | undefined): EventDisplayPrefs {
  return {
    showAvatarOnEvents: row?.show_avatar_on_events === 1,
    showBioOnEvents: row?.show_bio_on_events === 1,
    showQualificationsOnEvents: row?.show_qualifications_on_events === 1,
  };
}

function ownQualification(row: QualificationRow): OwnQualification {
  return {
    qualificationId: row.qualification_id,
    title: row.title,
    issuerName: row.issuer_name,
    verificationStatus: row.verification_status,
    showOnEvents: row.show_on_events === 1,
    expiresAt: row.expires_at,
    verifiedAt: row.verified_at,
  };
}

async function readPrefs(coreDb: CoreDb, userId: string): Promise<EventDisplayPrefs> {
  const row = await coreDb
    .prepare(
      `SELECT show_avatar_on_events, show_bio_on_events, show_qualifications_on_events
         FROM user_public_profile_prefs WHERE user_id = ?`
    )
    .bind(userId)
    .first<PrefsRow>();
  return prefsFromRow(row);
}

export async function handleEventDisplayPrefsGet(session: SessionLike, coreDb: CoreDb): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  try {
    const prefs = await readPrefs(coreDb, userId);
    const res = await coreDb
      .prepare(
        `SELECT qualification_id, user_id, title, issuer_name, verification_status, show_on_events,
                verified_by_user_id, verified_at, expires_at
           FROM user_qualifications WHERE user_id = ? ORDER BY created_at ASC, qualification_id ASC`
      )
      .bind(userId)
      .all<QualificationRow>();
    return json({ ok: true, prefs, qualifications: (res.results ?? []).map(ownQualification) }, 200, NO_STORE);
  } catch {
    return json({ ok: false, error: "prefs_unavailable" }, 503, NO_STORE);
  }
}

export async function handleEventDisplayPrefsPost(request: Request, session: SessionLike, coreDb: CoreDb): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const keys = ["showAvatarOnEvents", "showBioOnEvents", "showQualificationsOnEvents"] as const;
  for (const key of keys) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") {
      return json({ ok: false, error: "invalid_prefs" }, 400, NO_STORE);
    }
  }
  try {
    const current = await readPrefs(coreDb, userId);
    const next: EventDisplayPrefs = {
      showAvatarOnEvents: typeof body.showAvatarOnEvents === "boolean" ? body.showAvatarOnEvents : current.showAvatarOnEvents,
      showBioOnEvents: typeof body.showBioOnEvents === "boolean" ? body.showBioOnEvents : current.showBioOnEvents,
      showQualificationsOnEvents:
        typeof body.showQualificationsOnEvents === "boolean" ? body.showQualificationsOnEvents : current.showQualificationsOnEvents,
    };
    await coreDb
      .prepare(
        `INSERT INTO user_public_profile_prefs
           (user_id, show_avatar_on_events, show_bio_on_events, show_qualifications_on_events, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
           show_avatar_on_events = excluded.show_avatar_on_events,
           show_bio_on_events = excluded.show_bio_on_events,
           show_qualifications_on_events = excluded.show_qualifications_on_events,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(
        userId,
        next.showAvatarOnEvents ? 1 : 0,
        next.showBioOnEvents ? 1 : 0,
        next.showQualificationsOnEvents ? 1 : 0
      )
      .run();
    return json({ ok: true, prefs: next }, 200, NO_STORE);
  } catch {
    return json({ ok: false, error: "prefs_unavailable" }, 503, NO_STORE);
  }
}

// ---------------------------------------------------------------------------
// qualifications (own registration / edit / per-item visibility)

function auditStatement(
  coreDb: CoreDb,
  qualificationId: string,
  userId: string,
  actorUserId: string,
  action: "submit" | "edit" | "verify" | "reject" | "revoke" | "toggle_show",
  detail: Record<string, unknown>,
  onlyAfterChange = false
) {
  return coreDb
    .prepare(
      `INSERT INTO user_qualification_audit (audit_id, qualification_id, user_id, actor_user_id, action, detail_json, created_at)
       SELECT ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP${onlyAfterChange ? " WHERE changes() = 1" : ""}`
    )
    .bind(newId("qaud"), qualificationId, userId, actorUserId, action, JSON.stringify(detail));
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

export async function handleQualificationCreate(request: Request, session: SessionLike, coreDb: CoreDb): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const title = cleanText(body.title, MAX_TITLE);
  if (!title) return json({ ok: false, error: "title_required" }, 400, NO_STORE);
  const issuerName = body.issuerName === undefined ? "" : cleanText(body.issuerName, MAX_ISSUER);
  if (issuerName === null) return json({ ok: false, error: "invalid_issuer" }, 400, NO_STORE);
  const expiresAt = parseExpiry(body.expiresAt);
  if (expiresAt === "invalid") return json({ ok: false, error: "invalid_expires_at" }, 400, NO_STORE);
  try {
    const count = await coreDb
      .prepare("SELECT COUNT(*) AS n FROM user_qualifications WHERE user_id = ?")
      .bind(userId)
      .first<{ n: number }>();
    if (Number(count?.n ?? 0) >= MAX_QUALIFICATIONS_PER_USER) {
      return json({ ok: false, error: "too_many_qualifications" }, 409, NO_STORE);
    }
    const qualificationId = newId("qual");
    // A new registration is always pending, whatever the client sends.
    await coreDb.batch([
      coreDb
        .prepare(
          `INSERT INTO user_qualifications
             (qualification_id, user_id, title, issuer_name, verification_status, show_on_events, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        )
        .bind(qualificationId, userId, title, issuerName, expiresAt ?? null),
      auditStatement(coreDb, qualificationId, userId, userId, "submit", { title, issuerName, expiresAt: expiresAt ?? null }),
    ]);
    return json(
      {
        ok: true,
        qualification: {
          qualificationId,
          title,
          issuerName,
          verificationStatus: "pending",
          showOnEvents: true,
          expiresAt: expiresAt ?? null,
          verifiedAt: null,
        } satisfies OwnQualification,
      },
      201,
      NO_STORE
    );
  } catch {
    return json({ ok: false, error: "qualification_unavailable" }, 503, NO_STORE);
  }
}

export async function handleQualificationUpdate(
  request: Request,
  session: SessionLike,
  coreDb: CoreDb,
  qualificationId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  try {
    const row = await coreDb
      .prepare(
        `SELECT qualification_id, user_id, title, issuer_name, verification_status, show_on_events,
                verified_by_user_id, verified_at, expires_at
           FROM user_qualifications WHERE qualification_id = ? AND user_id = ?`
      )
      .bind(qualificationId, userId)
      .first<QualificationRow>();
    if (!row) return json({ ok: false, error: "not_found" }, 404, NO_STORE);

    const title = body.title === undefined ? row.title : cleanText(body.title, MAX_TITLE);
    if (!title) return json({ ok: false, error: "title_required" }, 400, NO_STORE);
    const issuerName = body.issuerName === undefined ? row.issuer_name : cleanText(body.issuerName, MAX_ISSUER);
    if (issuerName === null) return json({ ok: false, error: "invalid_issuer" }, 400, NO_STORE);
    const parsedExpiry = parseExpiry(body.expiresAt);
    if (parsedExpiry === "invalid") return json({ ok: false, error: "invalid_expires_at" }, 400, NO_STORE);
    const expiresAt = parsedExpiry === undefined ? row.expires_at : parsedExpiry;
    if (body.showOnEvents !== undefined && typeof body.showOnEvents !== "boolean") {
      return json({ ok: false, error: "invalid_show_on_events" }, 400, NO_STORE);
    }
    const showOnEvents = typeof body.showOnEvents === "boolean" ? (body.showOnEvents ? 1 : 0) : row.show_on_events;

    // Any change to what was verified (name, issuer, expiry) sends the qualification back to "pending".
    const contentChanged = title !== row.title || issuerName !== row.issuer_name || (expiresAt ?? null) !== (row.expires_at ?? null);
    const showChanged = showOnEvents !== row.show_on_events;
    if (!contentChanged && !showChanged) {
      return json({ ok: true, qualification: ownQualification(row) }, 200, NO_STORE);
    }

    const statements = [];
    let status = row.verification_status;
    let verifiedAt = row.verified_at;
    if (contentChanged) {
      status = "pending";
      verifiedAt = null;
      statements.push(
        coreDb
          .prepare(
            `UPDATE user_qualifications
                SET title = ?, issuer_name = ?, expires_at = ?, show_on_events = ?,
                    verification_status = 'pending', verified_by_user_id = NULL, verified_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
              WHERE qualification_id = ? AND user_id = ?`
          )
          .bind(title, issuerName, expiresAt ?? null, showOnEvents, qualificationId, userId),
        auditStatement(coreDb, qualificationId, userId, userId, "edit", {
          from: { title: row.title, issuerName: row.issuer_name, expiresAt: row.expires_at, status: row.verification_status },
          to: { title, issuerName, expiresAt: expiresAt ?? null, status: "pending" },
        })
      );
    } else {
      statements.push(
        coreDb
          .prepare(
            `UPDATE user_qualifications SET show_on_events = ?, updated_at = CURRENT_TIMESTAMP
              WHERE qualification_id = ? AND user_id = ?`
          )
          .bind(showOnEvents, qualificationId, userId)
      );
    }
    if (showChanged) {
      statements.push(auditStatement(coreDb, qualificationId, userId, userId, "toggle_show", { from: row.show_on_events === 1, to: showOnEvents === 1 }));
    }
    await coreDb.batch(statements);
    return json(
      {
        ok: true,
        qualification: ownQualification({
          ...row,
          title,
          issuer_name: issuerName,
          expires_at: expiresAt ?? null,
          show_on_events: showOnEvents,
          verification_status: status,
          verified_at: verifiedAt,
        }),
      },
      200,
      NO_STORE
    );
  } catch {
    return json({ ok: false, error: "qualification_unavailable" }, 503, NO_STORE);
  }
}

/** Admin review. `isAdmin` is resolved by the caller from the existing admin-role check. */
export async function handleAdminQualificationReview(
  request: Request,
  session: SessionLike,
  isAdmin: boolean,
  coreDb: CoreDb,
  qualificationId: string
): Promise<Response> {
  const actorUserId = activeUserId(session);
  if (!actorUserId) return unauthorized(session);
  if (!isAdmin) return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const decision = body.decision;
  if (decision !== "verified" && decision !== "rejected" && decision !== "revoked") {
    return json({ ok: false, error: "invalid_decision" }, 400, NO_STORE);
  }
  const note = body.note === undefined ? "" : cleanText(body.note, MAX_NOTE);
  if (note === null) return json({ ok: false, error: "invalid_note" }, 400, NO_STORE);
  const expiresAt = parseExpiry(body.expiresAt);
  if (expiresAt === "invalid") return json({ ok: false, error: "invalid_expires_at" }, 400, NO_STORE);
  try {
    const row = await coreDb
      .prepare(
        `SELECT qualification_id, user_id, title, issuer_name, verification_status, show_on_events,
                verified_by_user_id, verified_at, expires_at
           FROM user_qualifications WHERE qualification_id = ?`
      )
      .bind(qualificationId)
      .first<QualificationRow>();
    if (!row) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    // Nobody confirms their own qualification.
    if (row.user_id === actorUserId) return json({ ok: false, error: "self_review_forbidden" }, 403, NO_STORE);

    const action = decision === "verified" ? "verify" : decision === "rejected" ? "reject" : "revoke";
    const nextExpiry = expiresAt === undefined ? row.expires_at : expiresAt;
    const verified = decision === "verified";
    const results = await coreDb.batch([
      coreDb
        .prepare(
          `UPDATE user_qualifications
              SET verification_status = ?, verified_by_user_id = ?, verified_at = ?,
                  expires_at = ?, verification_note = ?, updated_at = CURRENT_TIMESTAMP
            WHERE qualification_id = ? AND title = ? AND issuer_name = ?
              AND expires_at IS ? AND verification_status = ?`
        )
        .bind(
          decision,
          verified ? actorUserId : null,
          verified ? new Date().toISOString() : null,
          nextExpiry ?? null,
          note,
          qualificationId,
          row.title,
          row.issuer_name,
          row.expires_at,
          row.verification_status
        ),
      auditStatement(coreDb, qualificationId, row.user_id, actorUserId, action, {
        from: row.verification_status,
        to: decision,
        title: row.title,
        issuerName: row.issuer_name,
        expiresAt: nextExpiry ?? null,
        note,
      }, true),
    ]);
    // A concurrent owner edit must never receive a review of the old title/issuer.
    const changes = (results[0] as { meta?: { changes?: number } } | undefined)?.meta?.changes;
    if (changes !== 1) return json({ ok: false, error: "qualification_changed" }, 409, NO_STORE);
    return json({ ok: true, qualificationId, verificationStatus: decision }, 200, NO_STORE);
  } catch {
    return json({ ok: false, error: "qualification_unavailable" }, 503, NO_STORE);
  }
}

// ---------------------------------------------------------------------------
// event hosts: registration with the person's own consent

type HostRole = "organizer" | "guide";

export async function handleEventHostAdd(
  request: Request,
  session: SessionLike,
  obsDb: ObsDb,
  coreDb: CoreDb,
  sessionId: string
): Promise<Response> {
  const actorUserId = activeUserId(session);
  if (!actorUserId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const hostRole = body.hostRole;
  if (hostRole !== "organizer" && hostRole !== "guide") return json({ ok: false, error: "invalid_host_role" }, 400, NO_STORE);
  const targetUserId = body.userId === undefined ? actorUserId : typeof body.userId === "string" ? body.userId.trim() : "";
  if (!targetUserId || targetUserId.length > 200) return json({ ok: false, error: "invalid_user" }, 400, NO_STORE);
  const roleLabel = body.roleLabel === undefined ? "" : cleanText(body.roleLabel, 40);
  if (roleLabel === null) return json({ ok: false, error: "invalid_role_label" }, 400, NO_STORE);
  const sortOrder = Number.isInteger(body.sortOrder) ? Math.max(0, Math.min(999, body.sortOrder as number)) : 0;
  try {
    const ev = await obsDb
      .prepare("SELECT organizer_user_id FROM observation_event_sessions WHERE session_id = ? LIMIT 1")
      .bind(sessionId)
      .first<{ organizer_user_id: string }>();
    if (!ev) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    if (ev.organizer_user_id !== actorUserId) return json({ ok: false, error: "forbidden" }, 403, NO_STORE);

    const isSelf = targetUserId === actorUserId;
    if (!isSelf) {
      const target = await coreDb
        .prepare("SELECT user_id FROM auth_users WHERE user_id = ? AND banned = 0 LIMIT 1")
        .bind(targetUserId)
        .first<{ user_id: string }>();
      if (!target) return json({ ok: false, error: "user_not_found" }, 404, NO_STORE);
    }
    const total = await obsDb
      .prepare("SELECT COUNT(*) AS n FROM observation_event_hosts WHERE session_id = ?")
      .bind(sessionId)
      .first<{ n: number }>();
    if (Number(total?.n ?? 0) >= MAX_HOSTS) return json({ ok: false, error: "too_many_hosts" }, 409, NO_STORE);

    // Self-registration is the person's own consent; anyone else must accept for themselves.
    const consentStatus = isSelf ? "accepted" : "invited";
    const hostId = newId("host");
    const inserted = await obsDb
      .prepare(
        `INSERT INTO observation_event_hosts
           (host_id, session_id, user_id, host_role, role_label, sort_order, consent_status, added_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT(session_id, user_id, host_role) DO NOTHING`
      )
      .bind(hostId, sessionId, targetUserId, hostRole, roleLabel, sortOrder, consentStatus, actorUserId)
      .run();
    const changes = (inserted as { meta?: { changes?: number } }).meta?.changes;
    if (changes === 0) return json({ ok: false, error: "already_added" }, 409, NO_STORE);
    return json({ ok: true, hostId, hostRole, consentStatus }, 201, NO_STORE);
  } catch {
    return json({ ok: false, error: "hosts_unavailable" }, 503, NO_STORE);
  }
}

export async function handleEventHostRespond(
  request: Request,
  session: SessionLike,
  obsDb: ObsDb,
  sessionId: string,
  hostId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const decision = body.decision;
  if (decision !== "accepted" && decision !== "declined") return json({ ok: false, error: "invalid_decision" }, 400, NO_STORE);
  try {
    const row = await obsDb
      .prepare("SELECT user_id FROM observation_event_hosts WHERE host_id = ? AND session_id = ? LIMIT 1")
      .bind(hostId, sessionId)
      .first<{ user_id: string }>();
    // Only the invited person can answer; others cannot even tell the row exists.
    if (!row || row.user_id !== userId) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    await obsDb
      .prepare(
        `UPDATE observation_event_hosts SET consent_status = ?, updated_at = CURRENT_TIMESTAMP
          WHERE host_id = ? AND session_id = ? AND user_id = ?`
      )
      .bind(decision, hostId, sessionId, userId)
      .run();
    return json({ ok: true, hostId, consentStatus: decision }, 200, NO_STORE);
  } catch {
    return json({ ok: false, error: "hosts_unavailable" }, 503, NO_STORE);
  }
}

export async function handleEventHostRemove(
  session: SessionLike,
  obsDb: ObsDb,
  sessionId: string,
  hostId: string
): Promise<Response> {
  const actorUserId = activeUserId(session);
  if (!actorUserId) return unauthorized(session);
  try {
    const ev = await obsDb
      .prepare("SELECT organizer_user_id FROM observation_event_sessions WHERE session_id = ? LIMIT 1")
      .bind(sessionId)
      .first<{ organizer_user_id: string }>();
    if (!ev) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    if (ev.organizer_user_id !== actorUserId) return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    const removed = await obsDb
      .prepare("DELETE FROM observation_event_hosts WHERE host_id = ? AND session_id = ?")
      .bind(hostId, sessionId)
      .run();
    const changes = (removed as { meta?: { changes?: number } }).meta?.changes;
    if (changes === 0) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    return json({ ok: true, hostId, removed: true }, 200, NO_STORE);
  } catch {
    return json({ ok: false, error: "hosts_unavailable" }, 503, NO_STORE);
  }
}

// ---------------------------------------------------------------------------
// public read side

export type EventPublicHostPerson = {
  hostId: string;
  hostRole: HostRole;
  roleLabel: string | null;
  fieldName: string;
  avatarUrl: string | null;
  qualifications: Array<{ title: string; issuerName: string | null; verified: true }>;
  bio: string | null;
  publicProfileHref: string | null;
};

export type EventPublicOrganizerSection = {
  organizerName: string | null;
  organizers: EventPublicHostPerson[];
  guides: EventPublicHostPerson[];
};

type HostRow = { host_id: string; user_id: string; host_role: HostRole; role_label: string };
type HostUserRow = {
  user_id: string;
  auth_name: string | null;
  profile_name: string | null;
  profile_bio: string | null;
  avatar_object_key: string | null;
  avatar_sha256: string | null;
  show_avatar_on_events: number | null;
  show_bio_on_events: number | null;
  show_qualifications_on_events: number | null;
};

function emptySection(organizerName: string | null): EventPublicOrganizerSection {
  return { organizerName, organizers: [], guides: [] };
}

function resolveOrganizerName(configJson: string | null | undefined): string | null {
  if (!configJson) return null;
  let config: unknown;
  try {
    config = JSON.parse(configJson);
  } catch {
    return null;
  }
  if (!config || typeof config !== "object") return null;
  const record = config as Record<string, unknown>;
  const sources: Array<Record<string, unknown>> = [record];
  for (const key of ["detail", "info", "participation", "public_page"]) {
    const nested = record[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) sources.push(nested as Record<string, unknown>);
  }
  for (const source of sources) {
    for (const key of [...ORGANIZER_KEYS, "organizer_name"]) {
      const value = source[key];
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 120);
    }
  }
  return null;
}

function publicBio(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  return text ? Array.from(text).slice(0, BIO_PUBLIC_MAX).join("") : null;
}

function inClause(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

export async function loadEventPublicHosts(
  obsDb: ObsDb,
  coreDb: CoreDb | null | undefined,
  sessionId: string,
  lang: string,
  now: Date = new Date()
): Promise<EventPublicOrganizerSection> {
  let organizerName: string | null = null;
  try {
    const ev = await obsDb
      .prepare("SELECT config_json FROM observation_event_sessions WHERE session_id = ? LIMIT 1")
      .bind(sessionId)
      .first<{ config_json: string | null }>();
    organizerName = resolveOrganizerName(ev?.config_json);
  } catch {
    organizerName = null;
  }
  if (!coreDb) return emptySection(organizerName);

  try {
    const hostsRes = await obsDb
      .prepare(
        `SELECT host_id, user_id, host_role, role_label FROM observation_event_hosts
          WHERE session_id = ? AND consent_status = 'accepted'
          ORDER BY CASE host_role WHEN 'organizer' THEN 0 ELSE 1 END, sort_order ASC, created_at ASC, host_id ASC
          LIMIT ${MAX_HOSTS}`
      )
      .bind(sessionId)
      .all<HostRow>();
    const hosts = hostsRes.results ?? [];
    if (hosts.length === 0) return emptySection(organizerName);

    const userIds = Array.from(new Set(hosts.map((h) => h.user_id)));
    const usersRes = await coreDb
      .prepare(
        `SELECT u.user_id AS user_id, u.display_name AS auth_name, p.display_name AS profile_name, p.profile_bio AS profile_bio,
                p.avatar_object_key AS avatar_object_key, p.avatar_sha256 AS avatar_sha256,
                f.show_avatar_on_events AS show_avatar_on_events, f.show_bio_on_events AS show_bio_on_events,
                f.show_qualifications_on_events AS show_qualifications_on_events
           FROM auth_users u
           LEFT JOIN user_profiles p ON p.user_id = u.user_id
           LEFT JOIN user_public_profile_prefs f ON f.user_id = u.user_id
          WHERE u.banned = 0 AND u.user_id IN (${inClause(userIds.length)})`
      )
      .bind(...userIds)
      .all<HostUserRow>();
    const users = new Map((usersRes.results ?? []).map((u) => [u.user_id, u]));

    const qualUserIds = userIds.filter((id) => users.get(id)?.show_qualifications_on_events === 1);
    const qualsByUser = new Map<string, Array<{ title: string; issuerName: string | null; verified: true }>>();
    if (qualUserIds.length > 0) {
      const qualsRes = await coreDb
        .prepare(
          `SELECT user_id, title, issuer_name, expires_at FROM user_qualifications
            WHERE verification_status = 'verified' AND show_on_events = 1 AND user_id IN (${inClause(qualUserIds.length)})
            ORDER BY created_at ASC, qualification_id ASC`
        )
        .bind(...qualUserIds)
        .all<{ user_id: string; title: string; issuer_name: string; expires_at: string | null }>();
      for (const q of qualsRes.results ?? []) {
        if (!isQualificationUnexpired(q.expires_at, now)) continue;
        const list = qualsByUser.get(q.user_id) ?? [];
        list.push({ title: q.title, issuerName: q.issuer_name.trim() ? q.issuer_name : null, verified: true });
        qualsByUser.set(q.user_id, list);
      }
    }

    const publicProfileIds = new Set<string>();
    try {
      const visRes = await obsDb
        .prepare(`SELECT user_id FROM zukan_profile_visibility WHERE is_public = 1 AND user_id IN (${inClause(userIds.length)})`)
        .bind(...userIds)
        .all<{ user_id: string }>();
      for (const v of visRes.results ?? []) publicProfileIds.add(v.user_id);
    } catch {
      // The visibility table is created lazily; without it nobody gets a profile link.
    }

    const section = emptySection(organizerName);
    for (const host of hosts) {
      const user = users.get(host.user_id);
      if (!user) continue;
      const fieldName = (user.profile_name ?? "").trim() || (user.auth_name ?? "").trim();
      if (!fieldName) continue;
      const person: EventPublicHostPerson = {
        hostId: host.host_id,
        hostRole: host.host_role,
        roleLabel: host.role_label?.trim() ? host.role_label.trim() : null,
        fieldName,
        avatarUrl:
          user.show_avatar_on_events === 1 && user.avatar_object_key
            ? `/api/v1/events/${encodeURIComponent(sessionId)}/hosts/${encodeURIComponent(host.host_id)}/avatar?v=${encodeURIComponent((user.avatar_sha256 ?? "").slice(0, 8))}`
            : null,
        qualifications: qualsByUser.get(host.user_id) ?? [],
        bio: user.show_bio_on_events === 1 ? publicBio(user.profile_bio) : null,
        publicProfileHref: publicProfileIds.has(host.user_id) ? `/${lang}/u/${encodeURIComponent(host.user_id)}` : null,
      };
      (host.host_role === "organizer" ? section.organizers : section.guides).push(person);
    }
    return section;
  } catch {
    return emptySection(organizerName);
  }
}

/** Public avatar for an accepted host. Any unmet condition is a plain 404. */
export async function handleEventHostAvatarGet(
  request: Request,
  obsDb: ObsDb,
  coreDb: CoreDb,
  bucket: Pick<R2Bucket, "get">,
  sessionId: string,
  hostId: string
): Promise<Response> {
  const notFound = () => new Response(null, { status: 404, headers: NO_STORE });
  try {
    const host = await obsDb
      .prepare("SELECT user_id FROM observation_event_hosts WHERE host_id = ? AND session_id = ? AND consent_status = 'accepted' LIMIT 1")
      .bind(hostId, sessionId)
      .first<{ user_id: string }>();
    if (!host) return notFound();
    const row = await coreDb
      .prepare(
        `SELECT p.avatar_object_key AS avatar_object_key, p.avatar_sha256 AS avatar_sha256
           FROM auth_users u
           JOIN user_public_profile_prefs f ON f.user_id = u.user_id AND f.show_avatar_on_events = 1
           JOIN user_profiles p ON p.user_id = u.user_id
          WHERE u.user_id = ? AND u.banned = 0 AND p.avatar_object_key IS NOT NULL
          LIMIT 1`
      )
      .bind(host.user_id)
      .first<{ avatar_object_key: string | null; avatar_sha256: string | null }>();
    if (!row?.avatar_object_key) return notFound();
    const etag = `"${row.avatar_sha256 ?? row.avatar_object_key}"`;
    const headers = { "cache-control": "public, max-age=300, must-revalidate", etag, "x-content-type-options": "nosniff" };
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    const object = await bucket.get(row.avatar_object_key);
    if (!object) return notFound();
    return new Response(object.body, { status: 200, headers: { ...headers, "content-type": "image/png" } });
  } catch {
    return notFound();
  }
}
