import type { Env } from "./core/env";
import { json, normalizeOptionalText } from "./core/http";
import { presentablePublicPhotoSql } from "./core/shared";
import { sizedImageUrl } from "./derivedImageUrl";
import { isReadOnlyPrincipal } from "./journeyAuth";
import { promoteDerivedMembership, type PlaceMembershipDb } from "./placeMembershipDerivation";
import { publicMediaNotWithheldSql } from "./publicSafetyGate";
import { resolveTaxonNamesForObservations } from "./taxonNameResolver";

const QUERY_CHUNK = 50;

type ReviewSession = { userId: string; banned?: boolean } | null;

type CandidateRow = {
  membership_id: string;
  record_id: string;
  membership_state: string;
  reviewed_state: string;
  derivation_details_json: string | null;
  confidence: number;
  owner_user_id: string | null;
  observed_at: string | null;
  observation_taxon_label: string | null;
  public_taxon_label: string | null;
  public_record_id: string | null;
};

type MembershipStateRow = {
  membership_state: string;
  reviewed_state: string;
  removed_at: string | null;
};

function reply(body: unknown, status = 200): Response {
  return json(body, status, { "cache-control": "no-store" });
}

function fail(status: number, error: string): Response {
  return reply({ ok: false, error }, status);
}

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < values.length; start += QUERY_CHUNK) out.push(values.slice(start, start + QUERY_CHUNK));
  return out;
}

function placeholders(values: unknown[]): string {
  return values.map(() => "?").join(", ");
}

function parseDetails(raw: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

async function requirePlaceManager(
  env: Env,
  placeId: string,
  session: ReviewSession,
  now: Date,
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  if (!session || session.banned) return { ok: false, response: fail(401, "authentication_required") };
  if (isReadOnlyPrincipal(session.userId)) return { ok: true, userId: session.userId };
  const hit = await env.OBS_DB.prepare(
    `SELECT 1 AS hit
       FROM field_managers
      WHERE field_id = ?
        AND user_id = ?
        AND role IN ('owner', 'steward')
        AND (expires_at IS NULL OR expires_at > ?)
      LIMIT 1`,
  )
    .bind(placeId, session.userId, now.toISOString())
    .first<{ hit: number }>()
    .catch(() => null);
  if (!hit) return { ok: false, response: fail(403, "place_manager_required") };
  return { ok: true, userId: session.userId };
}

async function findMembership(env: Env, placeId: string, membershipId: string): Promise<MembershipStateRow | null> {
  return env.OBS_DB.prepare(
    `SELECT membership_state, reviewed_state, removed_at
       FROM record_place_memberships
      WHERE membership_id = ? AND place_id = ?`,
  )
    .bind(membershipId, placeId)
    .first<MembershipStateRow>();
}

async function loadThumbnailUrls(env: Env, recordIds: string[]): Promise<Map<string, string>> {
  const output = new Map<string, string>();
  for (const chunk of chunks(recordIds)) {
    const rows = await env.OBS_DB.prepare(
      `SELECT a.observation_id, a.public_derivative_key
         FROM asset_ledger a
        WHERE a.observation_id IN (${placeholders(chunk)})
          AND a.processing_state = 'uploaded'
          AND a.mime LIKE 'image/%'
          AND a.public_derivative_key IS NOT NULL
          AND a.public_derivative_verified_at IS NOT NULL
          AND a.public_derivative_metadata_json IS NOT NULL
          AND a.public_derivative_metadata_json NOT LIKE '%"scannedContainer":"svg+xml"%'
          AND a.public_derivative_metadata_json NOT LIKE '%"contentType":"image/svg%'
          AND a.exif_scrub_state = 'scrubbed'
          AND a.public_ready_at IS NOT NULL
          AND ${publicMediaNotWithheldSql("a.observation_id")}
          ${presentablePublicPhotoSql("a")}
        ORDER BY a.created_at ASC, a.asset_id ASC`,
    )
      .bind(...chunk)
      .all<{ observation_id: string; public_derivative_key: string }>();
    for (const row of rows.results) {
      const key = row.public_derivative_key.trim().replace(/^\/+/, "");
      if (!key || key.includes("..") || key.includes("\\") || output.has(row.observation_id)) continue;
      output.set(row.observation_id, sizedImageUrl(`/${key}`, 320));
    }
  }
  return output;
}

async function loadRecorderNames(env: Env, userIds: string[]): Promise<Map<string, string>> {
  const output = new Map<string, string>();
  for (const chunk of chunks(userIds)) {
    const rows = await env.CORE_DB.prepare(
      `SELECT user_id, display_name FROM auth_users WHERE banned = 0 AND user_id IN (${placeholders(chunk)})`,
    )
      .bind(...chunk)
      .all<{ user_id: string; display_name: string | null }>();
    for (const row of rows.results) {
      const name = normalizeOptionalText(row.display_name);
      if (name) output.set(row.user_id, name);
    }
  }
  return output;
}

async function loadOtherCandidatePlaces(
  env: Env,
  placeId: string,
  recordIds: string[],
): Promise<Map<string, Array<{ placeId: string; name: string }>>> {
  const output = new Map<string, Array<{ placeId: string; name: string }>>();
  for (const chunk of chunks(recordIds)) {
    const rows = await env.OBS_DB.prepare(
      `SELECT DISTINCT m.record_id, p.place_id, p.canonical_name
         FROM record_place_memberships m
         JOIN places p ON p.place_id = m.place_id
        WHERE m.record_id IN (${placeholders(chunk)})
          AND m.place_id != ?
          AND m.removed_at IS NULL
          AND m.reviewed_state != 'rejected'
          AND p.public_profile_status != 'private'
          AND p.superseded_by_place_id IS NULL
        ORDER BY p.canonical_name, p.place_id`,
    )
      .bind(...chunk, placeId)
      .all<{ record_id: string; place_id: string; canonical_name: string }>();
    for (const row of rows.results) {
      const list = output.get(row.record_id) ?? [];
      list.push({ placeId: row.place_id, name: row.canonical_name });
      output.set(row.record_id, list);
    }
  }
  return output;
}

export async function handleListPlaceMembershipCandidates(
  placeId: string,
  session: ReviewSession,
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const manager = await requirePlaceManager(env, placeId, session, now);
  if (!manager.ok) return manager.response;

  const rows = (await env.OBS_DB.prepare(
    `SELECT m.membership_id, m.record_id, m.membership_state, m.reviewed_state,
            m.derivation_details_json, m.confidence,
            o.owner_user_id, o.observed_at, o.taxon_label AS observation_taxon_label,
            r.taxon_label AS public_taxon_label, r.observation_id AS public_record_id
       FROM record_place_memberships m
       LEFT JOIN observations o
         ON o.observation_id = m.record_id
        AND o.visibility = 'public'
        AND COALESCE(o.emergency_hidden, 0) = 0
       LEFT JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
      WHERE m.place_id = ?
        AND m.removed_at IS NULL
      ORDER BY m.created_at DESC, m.rowid DESC`,
  )
    .bind(placeId)
    .all<CandidateRow>()).results;

  const publicRows = rows.filter((row) => row.public_record_id !== null);
  const publicRecordIds = [...new Set(publicRows.map((row) => row.record_id))];
  const ambiguousRecordIds = [...new Set(
    rows.filter((row) => parseDetails(row.derivation_details_json).ambiguous === true).map((row) => row.record_id),
  )];
  const [thumbnails, names, recorders, otherPlaces] = await Promise.all([
    loadThumbnailUrls(env, publicRecordIds),
    resolveTaxonNamesForObservations(
      env.OBS_DB,
      publicRows.map((row) => ({
        observationId: row.record_id,
        readmodelTaxonLabel: row.public_taxon_label,
        observationTaxonLabel: row.observation_taxon_label,
      })),
      { includeAiCandidate: false },
    ),
    loadRecorderNames(env, [...new Set(publicRows.map((row) => row.owner_user_id!))]),
    loadOtherCandidatePlaces(env, placeId, ambiguousRecordIds),
  ]);

  return reply({
    ok: true,
    placeId,
    candidates: rows.map((row) => {
      const isPublic = row.public_record_id !== null;
      const details = parseDetails(row.derivation_details_json);
      const ambiguous = details.ambiguous === true;
      return {
        membershipId: row.membership_id,
        recordId: row.record_id,
        thumbnailUrl: thumbnails.get(row.record_id) ?? null,
        recordName: names.get(row.record_id)?.effectiveTaxonLabel ?? null,
        observedAt: isPublic ? row.observed_at : null,
        recorderName: isPublic ? recorders.get(row.owner_user_id!) ?? null : null,
        basis: normalizeOptionalText(details.basis),
        confidence: Number(row.confidence),
        ambiguous,
        ...(ambiguous ? { otherCandidatePlaces: otherPlaces.get(row.record_id) ?? [] } : {}),
        membershipState: row.membership_state,
        reviewedState: row.reviewed_state,
        reviewedBy: normalizeOptionalText(details.reviewedBy),
        reviewedAt: normalizeOptionalText(details.reviewedAt),
      };
    }),
  });
}

export async function handlePromotePlaceMembershipCandidate(
  placeId: string,
  membershipId: string,
  session: ReviewSession,
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const manager = await requirePlaceManager(env, placeId, session, now);
  if (!manager.ok) return manager.response;
  if (!await findMembership(env, placeId, membershipId)) return fail(404, "membership_not_found");

  const { promoted } = await promoteDerivedMembership(
    env.OBS_DB as unknown as PlaceMembershipDb,
    membershipId,
    manager.userId,
  );
  if (!promoted) return fail(409, "not_promotable");

  await env.OBS_DB.prepare(
    `UPDATE record_place_memberships
        SET derivation_details_json = json_set(COALESCE(NULLIF(derivation_details_json, ''), '{}'), '$.reviewedAt', ?)
      WHERE membership_id = ?`,
  )
    .bind(now.toISOString(), membershipId)
    .run();
  const demoted = await env.OBS_DB.prepare(
    "SELECT COUNT(*) AS count FROM record_place_memberships WHERE corrected_by_membership_id = ?",
  )
    .bind(membershipId)
    .first<{ count: number }>();

  return reply({ ok: true, membershipId, state: "confirmed", demotedCount: Number(demoted?.count ?? 0) });
}

export async function handleRejectPlaceMembershipCandidate(
  placeId: string,
  membershipId: string,
  session: ReviewSession,
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const manager = await requirePlaceManager(env, placeId, session, now);
  if (!manager.ok) return manager.response;
  if (!await findMembership(env, placeId, membershipId)) return fail(404, "membership_not_found");

  await env.OBS_DB.prepare(
    `UPDATE record_place_memberships
        SET reviewed_state = 'rejected',
            derivation_details_json = json_set(COALESCE(NULLIF(derivation_details_json, ''), '{}'), '$.reviewedBy', ?, '$.reviewedAt', ?),
            updated_at = CURRENT_TIMESTAMP
      WHERE membership_id = ?
        AND place_id = ?
        AND membership_state != 'confirmed'
        AND reviewed_state NOT IN ('approved', 'rejected')
        AND removed_at IS NULL`,
  )
    .bind(manager.userId, now.toISOString(), membershipId, placeId)
    .run();

  const after = await findMembership(env, placeId, membershipId);
  if (!after || after.membership_state === "confirmed" || after.reviewed_state !== "rejected") {
    return fail(409, "not_rejectable");
  }
  return reply({ ok: true, membershipId, state: "rejected" });
}
