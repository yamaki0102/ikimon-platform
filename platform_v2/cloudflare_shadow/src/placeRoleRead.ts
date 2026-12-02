import {
  decidePlaceRoleDisplay,
  earliestExpiryIso,
  type PlaceRoleClaimInput,
  type PlaceRoleDecision,
  type PlaceRoleDomainCheckInput,
  type PlaceRoleDomainCheckSourceKind,
  type PlaceRoleKind,
  type PlaceRoleOrgEmailInput,
  type PlaceRoleSignalInput,
} from "./placeRoleDecision";

export type PlaceRoleReadD1Value = string | number | null;

export interface PlaceRoleReadD1PreparedStatement {
  bind(...values: PlaceRoleReadD1Value[]): PlaceRoleReadD1PreparedStatement;
  all<T = unknown>(): Promise<{ results: T[] }>;
}

export interface PlaceRoleReadD1Database {
  prepare(query: string): PlaceRoleReadD1PreparedStatement;
}

export type ReadPlaceRoleClaimsOptions = {
  nowIso?: string;
  orgEmailsBySubjectId?: Readonly<Record<string, readonly PlaceRoleOrgEmailInput[]>>;
  orgEmailsByClaimId?: Readonly<Record<string, readonly PlaceRoleOrgEmailInput[]>>;
};

const PREDICATE_TO_ROLE: Readonly<Record<string, PlaceRoleKind>> = {
  "zukan:place.steward": "steward",
  "zukan:place.activity_org": "activity_org",
  "zukan:place.contact": "contact",
};

const NEW_ACCOUNT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SQL_IN_CHUNK_SIZE = 50;

type ClaimRevisionRow = {
  claim_id: string;
  predicate_uri: string;
  workspace_id: string | null;
  claim_revision_id: string;
  revision: number;
  value_artifact_id: string | null;
  asserted_by_subject_id: string | null;
  polarity: PlaceRoleClaimInput["polarity"];
  valid_from: string;
  valid_to: string | null;
  observed_at: string;
  visibility: PlaceRoleClaimInput["visibility"];
  revision_metadata_json: string;
  value_json: string | null;
  value_text: string | null;
  artifact_availability_status: string | null;
};

type SubjectRow = {
  subject_id: string;
  subject_kind: string;
  metadata_json: string;
};

type AuthorityRow = {
  claim_revision_id: string;
  authority_assertion_id: string;
  authority_subject_id: string;
  subject_scope_json: string;
  valid_from: string;
  valid_to: string | null;
  assertion_status: string;
  anchor_method: string;
  anchor_valid_to: string | null;
  anchor_status: string;
  revoked_effective_at: string | null;
};

type DomainCheckRow = {
  claim_id: string;
  source_kind: PlaceRoleDomainCheckSourceKind;
  observed_site_domain: string | null;
  org_email_domain: string | null;
  listing_name_match: number | null;
  result: PlaceRoleDomainCheckInput["result"];
  checked_at: string;
};

type SignalRow = {
  claim_id: string;
  user_id: string;
  signal_kind: PlaceRoleSignalInput["signalKind"];
  withdrawn_at: string | null;
};

type AuthUserRow = {
  user_id: string;
  banned: number;
  created_at: string | null;
};

type OAuthUserRow = {
  user_id: string;
  banned: number;
  linked_at: string | null;
};

type DisputeRow = {
  dispute_case_id: string;
  predicate_uri: string;
  details_json: string;
  latest_event_type: string | null;
};

export function toPlaceSubjectId(placeId: string): string {
  const trimmed = placeId.trim();
  return trimmed.startsWith("place:") ? trimmed : `place:${trimmed}`;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
  }
  return {};
}

function pickString(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function parseOrgEmails(obj: Record<string, unknown>): PlaceRoleOrgEmailInput[] {
  const out: PlaceRoleOrgEmailInput[] = [];
  for (const key of ["orgEmails", "org_emails", "verifiedEmails", "verified_emails", "contactEmails", "contact_emails"]) {
    const rawList = obj[key];
    if (!Array.isArray(rawList)) continue;
    for (const item of rawList) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const domain = pickString(rec, ["domain", "emailDomain", "email_domain"]);
      if (!domain) continue;
      const rawFree = rec.isFreeMail ?? rec.is_free_mail;
      const isFreeMail = rawFree === true || rawFree === 1;
      const verifiedAt = pickString(rec, ["verifiedAt", "verified_at"]);
      const verificationExpiresAt = pickString(rec, ["verificationExpiresAt", "verification_expires_at"]);
      out.push({ domain, isFreeMail, verifiedAt, verificationExpiresAt });
    }
  }
  const singleDomain = pickString(obj, ["orgEmailDomain", "org_email_domain", "emailDomain", "email_domain"]);
  if (singleDomain && out.length === 0) {
    const rawFree = obj.orgEmailIsFreeMail ?? obj.org_email_is_free_mail ?? obj.isFreeMail ?? obj.is_free_mail;
    const isFreeMail = rawFree === true || rawFree === 1;
    const verifiedAt = pickString(obj, ["orgEmailVerifiedAt", "org_email_verified_at", "emailVerifiedAt", "email_verified_at"]);
    const verificationExpiresAt = pickString(obj, [
      "orgEmailVerificationExpiresAt",
      "org_email_verification_expires_at",
      "emailVerificationExpiresAt",
      "email_verification_expires_at",
    ]);
    out.push({ domain: singleDomain, isFreeMail, verifiedAt, verificationExpiresAt });
  }
  return out;
}

function dedupeOrgEmails(lists: ReadonlyArray<readonly PlaceRoleOrgEmailInput[]>): PlaceRoleOrgEmailInput[] {
  const seen = new Set<string>();
  const out: PlaceRoleOrgEmailInput[] = [];
  for (const list of lists) {
    for (const item of list) {
      const key = `${item.domain.trim().toLowerCase()}|${item.isFreeMail ? "1" : "0"}|${item.verifiedAt ?? ""}|${item.verificationExpiresAt ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function extractScopeKey(scopeJson: string | null | undefined): string | null {
  const obj = parseJsonObject(scopeJson);
  const direct = pickString(obj, ["scopeKey", "scope_key", "scope", "area", "zone"]);
  if (direct) return direct;
  const keys = Object.keys(obj).sort();
  if (keys.length === 0) return null;
  const canonical: Record<string, unknown> = {};
  for (const key of keys) canonical[key] = obj[key];
  return JSON.stringify(canonical);
}

function parseUtcTimestampMs(raw: string | null | undefined): number {
  if (!raw) return Number.NaN;
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  return Date.parse(normalized);
}

function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table/i.test(message);
}

async function queryInChunks<T>(
  db: PlaceRoleReadD1Database,
  ids: readonly string[],
  buildSql: (placeholders: string) => string,
  leadingBindings: readonly PlaceRoleReadD1Value[] = [],
): Promise<T[]> {
  if (ids.length === 0) return [];
  const results: T[] = [];
  for (let i = 0; i < ids.length; i += SQL_IN_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + SQL_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const res = await db
      .prepare(buildSql(placeholders))
      .bind(...leadingBindings, ...chunk)
      .all<T>();
    results.push(...res.results);
  }
  return results;
}

function disputeMatchesClaim(row: DisputeRow, claimId: string, predicateUri: string): boolean {
  if (row.predicate_uri !== predicateUri) return false;
  const details = parseJsonObject(row.details_json);
  const singleClaimId = pickString(details, ["claimId", "claim_id"]);
  if (singleClaimId) return singleClaimId === claimId;
  for (const key of ["claimIds", "claim_ids"]) {
    const list = details[key];
    if (Array.isArray(list)) {
      return list.some((v) => typeof v === "string" && v === claimId);
    }
  }
  return true;
}

function disputeStateFromEvent(latestEventType: string | null): "open" | "resolved" {
  if (latestEventType === "resolved" || latestEventType === "dismissed") return "resolved";
  return "open";
}

function isAuthorityRowRevoked(row: AuthorityRow): boolean {
  return row.revoked_effective_at !== null || row.assertion_status !== "active" || row.anchor_status !== "active";
}

export async function readPlaceRoleClaims(
  db: PlaceRoleReadD1Database,
  placeId: string,
  options: ReadPlaceRoleClaimsOptions = {},
): Promise<PlaceRoleClaimInput[]> {
  const placeSubjectId = toPlaceSubjectId(placeId);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);

  const revisionRes = await db
    .prepare(
      `SELECT
         c.claim_id,
         c.predicate_uri,
         c.workspace_id,
         r.claim_revision_id,
         r.revision,
         r.value_artifact_id,
         r.asserted_by_subject_id,
         r.polarity,
         r.valid_from,
         r.valid_to,
         r.observed_at,
         r.visibility,
         r.metadata_json AS revision_metadata_json,
         va.value_json,
         va.value_text,
         va.availability_status AS artifact_availability_status
       FROM zukan_claims AS c
       JOIN zukan_claim_revisions AS r
         ON r.claim_id = c.claim_id
       LEFT JOIN zukan_value_artifacts AS va
         ON va.artifact_id = r.value_artifact_id
       WHERE c.subject_id = ?
         AND c.predicate_uri IN ('zukan:place.steward', 'zukan:place.activity_org', 'zukan:place.contact')
       ORDER BY c.claim_id ASC, r.revision ASC`,
    )
    .bind(placeSubjectId)
    .all<ClaimRevisionRow>();

  if (revisionRes.results.length === 0) {
    return [];
  }

  const revisionsByClaim = new Map<string, ClaimRevisionRow[]>();
  for (const row of revisionRes.results) {
    const list = revisionsByClaim.get(row.claim_id);
    if (list) list.push(row);
    else revisionsByClaim.set(row.claim_id, [row]);
  }

  const claimIds = [...revisionsByClaim.keys()];
  const allRevisionIds = revisionRes.results.map((r) => r.claim_revision_id);

  const subjectIdSet = new Set<string>();
  const latestRevisionByClaim = new Map<string, ClaimRevisionRow>();
  const referencedOrgSubjectByClaim = new Map<string, string | null>();
  const parsedValueByClaim = new Map<string, Record<string, unknown>>();
  const parsedRevMetaByClaim = new Map<string, Record<string, unknown>>();

  for (const [claimId, rows] of revisionsByClaim.entries()) {
    const latest = rows[rows.length - 1]!;
    latestRevisionByClaim.set(claimId, latest);
    const revMeta = parseJsonObject(latest.revision_metadata_json);
    parsedRevMetaByClaim.set(claimId, revMeta);
    const artifactUsable = latest.artifact_availability_status === null || latest.artifact_availability_status === "available";
    const valueJson = artifactUsable ? parseJsonObject(latest.value_json) : {};
    parsedValueByClaim.set(claimId, valueJson);
    const valueText = artifactUsable ? latest.value_text?.trim() ?? null : null;

    const referencedSubjectId =
      pickString(valueJson, ["orgSubjectId", "org_subject_id", "subjectId", "subject_id", "organizationSubjectId"])
      ?? (latest.predicate_uri !== "zukan:place.contact" ? valueText : null)
      ?? latest.asserted_by_subject_id;
    referencedOrgSubjectByClaim.set(claimId, referencedSubjectId);
    if (referencedSubjectId) subjectIdSet.add(referencedSubjectId);
    if (latest.asserted_by_subject_id) subjectIdSet.add(latest.asserted_by_subject_id);
  }

  const [subjectRows, authorityRows, domainCheckRows, signalRows, disputeRes] = await Promise.all([
    queryInChunks<SubjectRow>(
      db,
      [...subjectIdSet],
      (placeholders) =>
        `SELECT subject_id, subject_kind, metadata_json
         FROM zukan_subject_identities
         WHERE subject_id IN (${placeholders})`,
    ),
    queryInChunks<AuthorityRow>(
      db,
      allRevisionIds,
      (placeholders) =>
        `SELECT
           cal.claim_revision_id,
           aa.authority_assertion_id,
           aa.authority_subject_id,
           aa.subject_scope_json,
           aa.valid_from,
           aa.valid_to,
           aa.assertion_status,
           ta.anchor_method,
           ta.valid_to AS anchor_valid_to,
           ta.anchor_status,
           (
             SELECT MIN(rev.effective_at)
             FROM zukan_authority_revocation_events AS rev
             WHERE rev.authority_assertion_id = aa.authority_assertion_id
               AND julianday(rev.effective_at) <= julianday(?)
           ) AS revoked_effective_at
         FROM zukan_claim_authority_links AS cal
         JOIN zukan_authority_assertions AS aa
           ON aa.authority_assertion_id = cal.authority_assertion_id
         JOIN zukan_trust_anchors AS ta
           ON ta.trust_anchor_id = aa.trust_anchor_id
         WHERE cal.claim_revision_id IN (${placeholders})`,
      [nowIso],
    ),
    queryInChunks<DomainCheckRow>(
      db,
      claimIds,
      (placeholders) =>
        `SELECT
           claim_id,
           source_kind,
           observed_site_domain,
           org_email_domain,
           listing_name_match,
           result,
           checked_at
         FROM place_role_domain_checks
         WHERE claim_id IN (${placeholders})
         ORDER BY checked_at ASC, check_id ASC`,
    ),
    queryInChunks<SignalRow>(
      db,
      claimIds,
      (placeholders) =>
        `SELECT
           claim_id,
           user_id,
           signal_kind,
           withdrawn_at
         FROM place_role_signals
         WHERE claim_id IN (${placeholders})
         ORDER BY created_at ASC, signal_id ASC`,
    ),
    db
      .prepare(
        `SELECT
           dc.dispute_case_id,
           dc.predicate_uri,
           dc.details_json,
           (
             SELECT e.event_type
             FROM zukan_dispute_case_events AS e
             WHERE e.dispute_case_id = dc.dispute_case_id
             ORDER BY julianday(e.recorded_at) DESC, e.dispute_case_event_id DESC
             LIMIT 1
           ) AS latest_event_type
         FROM zukan_dispute_cases AS dc
         WHERE dc.subject_id = ?
           AND dc.predicate_uri IN ('zukan:place.steward', 'zukan:place.activity_org', 'zukan:place.contact')`,
      )
      .bind(placeSubjectId)
      .all<DisputeRow>(),
  ]);

  const subjectMetaById = new Map<string, Record<string, unknown>>();
  for (const row of subjectRows) {
    subjectMetaById.set(row.subject_id, parseJsonObject(row.metadata_json));
  }

  const authoritiesByRevision = new Map<string, AuthorityRow[]>();
  for (const row of authorityRows) {
    const list = authoritiesByRevision.get(row.claim_revision_id);
    if (list) list.push(row);
    else authoritiesByRevision.set(row.claim_revision_id, [row]);
  }

  const domainChecksByClaim = new Map<string, PlaceRoleDomainCheckInput[]>();
  for (const row of domainCheckRows) {
    const entry: PlaceRoleDomainCheckInput = {
      sourceKind: row.source_kind,
      result: row.result,
      orgEmailDomain: row.org_email_domain,
      observedSiteDomain: row.observed_site_domain,
      listingNameMatch: row.listing_name_match === 1,
      checkedAt: row.checked_at,
    };
    const list = domainChecksByClaim.get(row.claim_id);
    if (list) list.push(entry);
    else domainChecksByClaim.set(row.claim_id, [entry]);
  }

  const distinctUserIds = [...new Set(signalRows.map((s) => s.user_id))];
  const userStateById = new Map<string, { banned: boolean; createdMs: number }>();

  if (distinctUserIds.length > 0) {
    let authUsers: AuthUserRow[] = [];
    try {
      authUsers = await queryInChunks<AuthUserRow>(
        db,
        distinctUserIds,
        (placeholders) =>
          `SELECT user_id, banned, created_at
           FROM auth_users
           WHERE user_id IN (${placeholders})`,
      );
    } catch (error) {
      if (!isMissingTableError(error)) throw error;
    }
    for (const user of authUsers) {
      userStateById.set(user.user_id, {
        banned: user.banned === 1,
        createdMs: parseUtcTimestampMs(user.created_at),
      });
    }

    let oauthUsers: OAuthUserRow[] = [];
    try {
      oauthUsers = await queryInChunks<OAuthUserRow>(
        db,
        distinctUserIds,
        (placeholders) =>
          `SELECT user_id, MAX(banned) AS banned, MIN(linked_at) AS linked_at
           FROM oauth_accounts
           WHERE user_id IN (${placeholders})
           GROUP BY user_id`,
      );
    } catch (error) {
      if (!isMissingTableError(error)) throw error;
    }
    for (const oauth of oauthUsers) {
      const oauthMs = parseUtcTimestampMs(oauth.linked_at);
      const existing = userStateById.get(oauth.user_id);
      if (!existing) {
        userStateById.set(oauth.user_id, {
          banned: oauth.banned === 1,
          createdMs: oauthMs,
        });
      } else {
        const mergedMs =
          Number.isFinite(existing.createdMs) && Number.isFinite(oauthMs)
            ? Math.min(existing.createdMs, oauthMs)
            : Number.isFinite(existing.createdMs)
              ? existing.createdMs
              : oauthMs;
        userStateById.set(oauth.user_id, {
          banned: existing.banned || oauth.banned === 1,
          createdMs: mergedMs,
        });
      }
    }
  }

  const signalsByClaim = new Map<string, PlaceRoleSignalInput[]>();
  for (const row of signalRows) {
    const userState = userStateById.get(row.user_id);
    const isNewAccount =
      userState !== undefined
      && Number.isFinite(userState.createdMs)
      && Number.isFinite(nowMs)
      && nowMs - userState.createdMs < NEW_ACCOUNT_WINDOW_MS;
    const signal: PlaceRoleSignalInput = {
      userId: row.user_id,
      signalKind: row.signal_kind,
      isNewAccount,
      banned: userState?.banned ?? false,
      withdrawnAt: row.withdrawn_at,
    };
    const list = signalsByClaim.get(row.claim_id);
    if (list) list.push(signal);
    else signalsByClaim.set(row.claim_id, [signal]);
  }

  const claims: PlaceRoleClaimInput[] = [];
  for (const [claimId, rows] of revisionsByClaim.entries()) {
    const latest = latestRevisionByClaim.get(claimId)!;
    const role = PREDICATE_TO_ROLE[latest.predicate_uri];
    if (!role) continue;

    const priorRows = rows.slice(0, -1);
    const hasPriorPublicRevision = priorRows.some((r) => r.visibility === "public");

    const revMeta = parsedRevMetaByClaim.get(claimId)!;
    const valueJson = parsedValueByClaim.get(claimId)!;
    const orgSubjectId = referencedOrgSubjectByClaim.get(claimId) ?? null;
    const orgMeta = orgSubjectId ? (subjectMetaById.get(orgSubjectId) ?? {}) : {};
    const assertedByMeta =
      latest.asserted_by_subject_id && latest.asserted_by_subject_id !== orgSubjectId
        ? (subjectMetaById.get(latest.asserted_by_subject_id) ?? {})
        : {};

    const artifactUsable = latest.artifact_availability_status === null || latest.artifact_availability_status === "available";
    const orgLabel =
      pickString(orgMeta, ["displayName", "display_name", "orgLabel", "org_label", "label", "name"])
      ?? pickString(assertedByMeta, ["displayName", "display_name", "orgLabel", "org_label", "label", "name"])
      ?? pickString(valueJson, ["orgLabel", "org_label", "displayName", "display_name", "label", "name"])
      ?? pickString(revMeta, ["orgLabel", "org_label", "displayName", "display_name", "label", "name"])
      ?? (artifactUsable && latest.value_text && !subjectMetaById.has(latest.value_text.trim()) ? latest.value_text.trim() : null)
      ?? "";

    const contactUrl =
      pickString(valueJson, ["contactUrl", "contact_url", "url"])
      ?? pickString(revMeta, ["contactUrl", "contact_url", "url"])
      ?? null;

    const latestAuthorities = authoritiesByRevision.get(latest.claim_revision_id) ?? [];
    const priorAuthorities = priorRows.flatMap((r) => authoritiesByRevision.get(r.claim_revision_id) ?? []);

    const activeLatestAuthorities = latestAuthorities.filter((a) => !isAuthorityRowRevoked(a));
    const authorityRevoked =
      latestAuthorities.length > 0
        ? activeLatestAuthorities.length === 0
        : latest.visibility !== "public" && priorAuthorities.some(isAuthorityRowRevoked);

    const authorityValidTo = earliestExpiryIso(
      activeLatestAuthorities.flatMap((a) => [a.valid_to, a.anchor_valid_to]),
    );

    const scopeFromAuthority =
      activeLatestAuthorities.map((a) => extractScopeKey(a.subject_scope_json)).find((s) => s !== null)
      ?? latestAuthorities.map((a) => extractScopeKey(a.subject_scope_json)).find((s) => s !== null)
      ?? null;
    const scopeKey =
      scopeFromAuthority
      ?? pickString(valueJson, ["scopeKey", "scope_key", "scope"])
      ?? pickString(revMeta, ["scopeKey", "scope_key", "scope"])
      ?? null;

    const orgEmails = dedupeOrgEmails([
      options.orgEmailsByClaimId?.[claimId] ?? [],
      orgSubjectId ? (options.orgEmailsBySubjectId?.[orgSubjectId] ?? []) : [],
      parseOrgEmails(orgMeta),
      parseOrgEmails(assertedByMeta),
      parseOrgEmails(revMeta),
      parseOrgEmails(valueJson),
    ]);

    const matchingDisputes = disputeRes.results.filter((d) => disputeMatchesClaim(d, claimId, latest.predicate_uri));
    let disputeStatus: PlaceRoleClaimInput["disputeStatus"] = "none";
    for (const d of matchingDisputes) {
      const state = disputeStateFromEvent(d.latest_event_type);
      if (state === "open") {
        disputeStatus = "open";
        break;
      }
      disputeStatus = "resolved";
    }

    claims.push({
      claimId,
      role,
      orgLabel,
      workspaceId: latest.workspace_id,
      visibility: latest.visibility,
      polarity: latest.polarity,
      validFrom: latest.valid_from,
      validTo: latest.valid_to,
      authorityValidTo,
      authorityRevoked,
      hasPriorPublicRevision,
      scopeKey,
      contactUrl,
      orgEmails,
      domainChecks: domainChecksByClaim.get(claimId) ?? [],
      signals: signalsByClaim.get(claimId) ?? [],
      disputeStatus,
    });
  }

  return claims;
}

export async function readPlaceRoleDisplay(
  db: PlaceRoleReadD1Database,
  placeId: string,
  nowIso: string,
  options: Omit<ReadPlaceRoleClaimsOptions, "nowIso"> = {},
): Promise<PlaceRoleDecision> {
  const claims = await readPlaceRoleClaims(db, placeId, { ...options, nowIso });
  return decidePlaceRoleDisplay(claims, nowIso);
}
