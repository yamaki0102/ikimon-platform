import type { Env } from "./core/env";
import { json, normalizeOptionalText } from "./core/http";
import { isReadOnlyPrincipal } from "./journeyAuth";
import {
  BUFFER_BBOX_LAT_DEG,
  BUFFER_BBOX_LNG_DEG,
  PLACE_ATLAS_GEOMETRY_BUFFER_M,
  parsePlaceAtlasGeometry,
  placeAtlasGeometryWithinRuntimeBudget,
  pointNearPlaceAtlasGeometry,
} from "./placeAtlasProfileNative";
import { isPlaceCategoryId, type PlaceCategoryId } from "./placeCategories";

export const PLACE_V4_PROPOSAL_COOLDOWN_MS = 10 * 60 * 1000;

export const PLACE_V4_PROPOSAL_TYPES = [
  "facility",
  "parking",
  "hours",
  "address",
  "link",
  "access",
  "classification",
  "typo",
] as const;

export type PlaceV4ProposalType = (typeof PLACE_V4_PROPOSAL_TYPES)[number];
const LIGHT_PROPOSAL_TYPES = new Set<PlaceV4ProposalType>(["classification", "typo"]);
const ALL_PROPOSAL_TYPES = new Set<string>(PLACE_V4_PROPOSAL_TYPES);
export const PLACE_V4_PROPOSAL_STATUSES = ["pending", "applied", "dismissed"] as const;
export const PLACE_V4_PROPOSAL_DECISIONS = ["applied", "dismissed"] as const;
const VALID_PROPOSAL_STATUSES = new Set<string>(PLACE_V4_PROPOSAL_STATUSES);
const VALID_PROPOSAL_DECISIONS = new Set<string>(PLACE_V4_PROPOSAL_DECISIONS);
const PHONE_KEYS = new Set(["phone", "tel", "telephone", "phone_number", "phonenumber"]);
const OWNER_CATEGORY_SOURCES = new Set(["human", "manual", "owner"]);
const EVIDENCE_KINDS = new Set(["on_site", "official", "my_record"]);

type NormalizedEvidence =
  | { kind: "on_site"; note: string }
  | { kind: "official"; url: string | null; note: string | null }
  | { kind: "my_record"; observationId: string; note: string | null };

function cleanStr(raw: unknown, max: number): string | null {
  const s = normalizeOptionalText(raw);
  if (!s) return null;
  const trimmed = s.replace(/[\x00-\x1f\x7f]/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function parseHttpUrl(raw: unknown, max = 500): string | null {
  const s = cleanStr(raw, max);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return NaN;
  const s = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
  return Date.parse(normalized);
}

function isPhoneAttempt(proposalTypeRaw: string | null, payloadObj: Record<string, unknown> | null): boolean {
  if (proposalTypeRaw && PHONE_KEYS.has(proposalTypeRaw.toLowerCase())) return true;
  if (!payloadObj) return false;
  const field = normalizeOptionalText(payloadObj.field)?.toLowerCase();
  const kind = normalizeOptionalText(payloadObj.kind)?.toLowerCase();
  return Boolean((field && PHONE_KEYS.has(field)) || (kind && PHONE_KEYS.has(kind)));
}

async function listActivePlaceManagers(
  db: Env["OBS_DB"],
  placeId: string,
  nowIso: string,
): Promise<Array<{ userId: string; role: string }>> {
  try {
    const res = await db
      .prepare(
        `SELECT user_id, role
           FROM field_managers
          WHERE field_id = ?
            AND role IN ('owner', 'steward')
            AND (expires_at IS NULL OR expires_at > ?)
          LIMIT 20`,
      )
      .bind(placeId, nowIso)
      .all<{ user_id: string; role: string }>();
    return (res.results ?? []).map((r) => ({ userId: String(r.user_id), role: String(r.role) }));
  } catch {
    return [];
  }
}

async function hasUserObservationAtPlace(
  db: Env["OBS_DB"],
  placeId: string,
  userId: string,
): Promise<boolean> {
  const membershipHit = await db
    .prepare(
      `SELECT 1 AS hit
         FROM record_place_memberships m
         JOIN observations o ON o.observation_id = m.record_id
        WHERE m.place_id = ?
          AND m.removed_at IS NULL
          AND o.owner_user_id = ?
          AND COALESCE(o.emergency_hidden, 0) = 0
        LIMIT 1`,
    )
    .bind(placeId, userId)
    .first<{ hit: number }>()
    .catch(() => null);
  if (membershipHit) return true;

  const boundaryRows = await db
    .prepare(
      `SELECT o.observation_id, o.exact_lat AS lat, o.exact_lng AS lng, b.boundary_geojson AS geojson
         FROM place_boundaries b
         JOIN observations o
           ON o.exact_lat BETWEEN b.bbox_south - ? AND b.bbox_north + ?
          AND o.exact_lng BETWEEN b.bbox_west - ? AND b.bbox_east + ?
        WHERE b.place_id = ?
          AND b.is_primary = 1
          AND b.valid_to IS NULL
          AND b.superseded_by_boundary_id IS NULL
          AND o.owner_user_id = ?
          AND COALESCE(o.emergency_hidden, 0) = 0
        LIMIT 50`,
    )
    .bind(BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LNG_DEG, BUFFER_BBOX_LNG_DEG, placeId, userId)
    .all<{ observation_id: string; lat: number; lng: number; geojson: string | null }>()
    .catch(() => ({ results: [] }));

  let geometry: ReturnType<typeof parsePlaceAtlasGeometry> | undefined;
  for (const row of boundaryRows.results ?? []) {
    if (geometry === undefined) {
      geometry = parsePlaceAtlasGeometry(row.geojson);
      if (geometry && !placeAtlasGeometryWithinRuntimeBudget(geometry)) geometry = null;
    }
    if (!geometry) return true;
    if (pointNearPlaceAtlasGeometry(Number(row.lng), Number(row.lat), geometry, PLACE_ATLAS_GEOMETRY_BUFFER_M)) {
      return true;
    }
  }
  return false;
}

async function resolveEvidence(
  rawEvidence: unknown,
  userId: string,
  db: Env["OBS_DB"],
): Promise<{ ok: true; value: NormalizedEvidence } | { ok: false; status: number; error: string }> {
  if (!rawEvidence || typeof rawEvidence !== "object" || Array.isArray(rawEvidence)) {
    return { ok: false, status: 400, error: "evidence_required" };
  }
  const obj = rawEvidence as Record<string, unknown>;
  const kind = normalizeOptionalText(obj.kind);
  if (!kind || !EVIDENCE_KINDS.has(kind)) {
    return { ok: false, status: 400, error: "invalid_evidence_kind" };
  }
  const note = cleanStr(obj.note ?? obj.detail, 400);
  if (kind === "on_site") {
    if (!note || note.length < 2) return { ok: false, status: 400, error: "evidence_note_required" };
    return { ok: true, value: { kind: "on_site", note } };
  }
  if (kind === "official") {
    const rawUrl = obj.url;
    const url = rawUrl != null && String(rawUrl).trim() !== "" ? parseHttpUrl(rawUrl, 500) : null;
    if (rawUrl != null && String(rawUrl).trim() !== "" && !url) {
      return { ok: false, status: 400, error: "invalid_evidence_url" };
    }
    if (!url && (!note || note.length < 2)) {
      return { ok: false, status: 400, error: "evidence_detail_required" };
    }
    return { ok: true, value: { kind: "official", url, note } };
  }
  const observationId = cleanStr(obj.observationId, 128);
  if (!observationId) return { ok: false, status: 400, error: "evidence_observation_required" };
  const obsRow = await db
    .prepare("SELECT observation_id, owner_user_id, COALESCE(emergency_hidden, 0) AS hidden FROM observations WHERE observation_id = ? LIMIT 1")
    .bind(observationId)
    .first<{ observation_id: string; owner_user_id: string; hidden: number }>()
    .catch(() => null);
  if (!obsRow || obsRow.hidden) return { ok: false, status: 404, error: "observation_not_found" };
  if (obsRow.owner_user_id !== userId) return { ok: false, status: 403, error: "observation_not_owned" };
  return { ok: true, value: { kind: "my_record", observationId: obsRow.observation_id, note } };
}

async function resolvePhotoReference(
  payloadObj: Record<string, unknown>,
  userId: string,
  db: Env["OBS_DB"],
): Promise<{ ok: true; photoRef: { assetId: string; observationId: string } | null } | { ok: false; status: number; error: string }> {
  if (payloadObj.photoDataUrl !== undefined || payloadObj.imageBase64 !== undefined || payloadObj.photoUrl !== undefined) {
    return { ok: false, status: 400, error: "existing_record_photo_reference_only" };
  }
  const rawAssetId = cleanStr(payloadObj.photoAssetId, 128);
  if (!rawAssetId) return { ok: true, photoRef: null };
  const asset = await db
    .prepare(
      `SELECT a.asset_id, a.observation_id, a.owner_user_id, a.processing_state, COALESCE(o.emergency_hidden, 0) AS obs_hidden
         FROM asset_ledger a
         LEFT JOIN observations o ON o.observation_id = a.observation_id
        WHERE a.asset_id = ?
        LIMIT 1`,
    )
    .bind(rawAssetId)
    .first<{ asset_id: string; observation_id: string | null; owner_user_id: string; processing_state: string; obs_hidden: number }>()
    .catch(() => null);
  if (!asset || !asset.observation_id || asset.obs_hidden || asset.processing_state === "blocked") {
    return { ok: false, status: 400, error: "photo_asset_not_found" };
  }
  if (asset.owner_user_id !== userId) {
    return { ok: false, status: 403, error: "photo_asset_forbidden" };
  }
  return { ok: true, photoRef: { assetId: asset.asset_id, observationId: asset.observation_id } };
}

function sanitizeProposalPayload(
  type: PlaceV4ProposalType,
  rawObj: Record<string, unknown>,
): { ok: true; fields: Record<string, unknown>; categoryId?: PlaceCategoryId } | { ok: false; status: number; error: string } {
  const note = cleanStr(rawObj.note, 200);
  if (type === "classification") {
    const candidate = rawObj.proposedValue ?? rawObj.primaryCategory ?? rawObj.categoryId;
    if (!isPlaceCategoryId(candidate)) {
      return { ok: false, status: 400, error: "invalid_category" };
    }
    return { ok: true, fields: { primaryCategory: candidate, ...(note ? { note } : {}) }, categoryId: candidate };
  }
  if (type === "facility") {
    const facilityKind = cleanStr(rawObj.facilityKind ?? rawObj.proposedValue, 64);
    if (!facilityKind || !/^[a-z0-9_]{2,64}$/.test(facilityKind)) {
      return { ok: false, status: 400, error: "invalid_facility_kind" };
    }
    const actionRaw = cleanStr(rawObj.action, 16) ?? "add";
    if (!["add", "remove", "update"].includes(actionRaw)) {
      return { ok: false, status: 400, error: "invalid_facility_action" };
    }
    const countRaw = rawObj.count;
    const count = typeof countRaw === "number" && Number.isInteger(countRaw) && countRaw >= 0 && countRaw <= 1000 ? countRaw : null;
    return { ok: true, fields: { facilityKind, action: actionRaw, ...(count !== null ? { count } : {}), ...(note ? { note } : {}) } };
  }
  if (type === "parking") {
    const actionRaw = cleanStr(rawObj.action, 16) ?? "update";
    if (!["add", "remove", "update"].includes(actionRaw)) {
      return { ok: false, status: 400, error: "invalid_parking_action" };
    }
    const capRaw = rawObj.capacity;
    const capacity = typeof capRaw === "number" && Number.isInteger(capRaw) && capRaw >= 0 && capRaw <= 10_000 ? capRaw : null;
    const proposedValue = cleanStr(rawObj.proposedValue, 200);
    if (capacity === null && !proposedValue && !note) {
      return { ok: false, status: 400, error: "invalid_proposal_payload" };
    }
    return { ok: true, fields: { action: actionRaw, ...(capacity !== null ? { capacity } : {}), ...(proposedValue ? { proposedValue } : {}), ...(note ? { note } : {}) } };
  }
  if (type === "link") {
    const url = parseHttpUrl(rawObj.url ?? rawObj.proposedValue, 500);
    if (!url) return { ok: false, status: 400, error: "invalid_proposal_url" };
    return { ok: true, fields: { url, ...(note ? { note } : {}) } };
  }
  const proposedValue = cleanStr(rawObj.proposedValue, 500);
  if (!proposedValue) return { ok: false, status: 400, error: "invalid_proposal_payload" };
  const currentValue = cleanStr(rawObj.currentValue, 300);
  return { ok: true, fields: { proposedValue, ...(currentValue ? { currentValue } : {}), ...(note ? { note } : {}) } };
}

async function isActivePlaceManager(
  db: Env["OBS_DB"],
  placeId: string,
  userId: string,
  nowIso: string,
): Promise<boolean> {
  if (isReadOnlyPrincipal(userId)) return true;
  try {
    const hit = await db
      .prepare(
        `SELECT 1 AS hit
           FROM field_managers
          WHERE field_id = ?
            AND user_id = ?
            AND role IN ('owner', 'steward')
            AND (expires_at IS NULL OR expires_at > ?)
          LIMIT 1`,
      )
      .bind(placeId, userId, nowIso)
      .first<{ hit: number }>();
    return Boolean(hit);
  } catch {
    return false;
  }
}

async function findVisiblePlace(
  db: Env["OBS_DB"],
  placeId: string,
): Promise<{ place_id: string; public_profile_status: string; superseded_by_place_id: string | null } | null> {
  const place = await db
    .prepare("SELECT place_id, public_profile_status, superseded_by_place_id FROM places WHERE place_id = ? LIMIT 1")
    .bind(placeId)
    .first<{ place_id: string; public_profile_status: string; superseded_by_place_id: string | null }>()
    .catch(() => null);
  if (!place || place.superseded_by_place_id || place.public_profile_status === "private") {
    return null;
  }
  return place;
}

async function loadPlaceAddressExposure(
  db: Env["OBS_DB"],
  placeId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT public_location_mode FROM place_policies WHERE place_id = ? AND valid_to IS NULL ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(placeId)
    .first<{ public_location_mode: string }>()
    .catch(() => null);
  return row?.public_location_mode === "place";
}

export function gateProposalPayloadForResponse(
  proposalType: string,
  payloadJson: string,
  exposeAddress: boolean,
): string {
  if (exposeAddress || proposalType !== "address") return payloadJson;
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && "currentValue" in parsed) {
      const rest: Record<string, unknown> = { ...parsed };
      delete rest.currentValue;
      return JSON.stringify(rest);
    }
  } catch {
  }
  return payloadJson;
}

export async function handleListPlaceV4CorrectionProposals(
  placeId: string,
  url: URL,
  session: { userId: string; banned?: boolean },
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const fail = (status: number, error: string) =>
    json({ ok: false, error }, status, { "cache-control": "no-store" });

  const place = await findVisiblePlace(env.OBS_DB, placeId);
  if (!place) {
    return fail(404, "place_not_found");
  }

  const rawStatusParam = url.searchParams.get("proposal_status") || url.searchParams.get("status");
  const statusFilter = rawStatusParam != null && rawStatusParam.trim() !== ""
    ? normalizeOptionalText(rawStatusParam)
    : null;
  if (statusFilter && !VALID_PROPOSAL_STATUSES.has(statusFilter)) {
    return fail(400, "invalid_proposal_status");
  }

  const nowIso = now.toISOString();
  const isManager = await isActivePlaceManager(env.OBS_DB, placeId, session.userId, nowIso);

  const conditions = ["place_id = ?"];
  const params: string[] = [placeId];
  if (!isManager) {
    conditions.push("proposer_user_id = ?");
    params.push(session.userId);
  }
  if (statusFilter) {
    conditions.push("proposal_status = ?");
    params.push(statusFilter);
  }

  const res = await env.OBS_DB
    .prepare(
      `SELECT proposal_id, proposal_type, proposed_payload_json, proposal_status, review_note, reviewed_at, created_at
         FROM place_correction_proposals
        WHERE ${conditions.join(" AND ")}
        ORDER BY created_at DESC, rowid DESC
        LIMIT 100`,
    )
    .bind(...params)
    .all<{
      proposal_id: string;
      proposal_type: string;
      proposed_payload_json: string;
      proposal_status: string;
      review_note: string | null;
      reviewed_at: string | null;
      created_at: string;
    }>();

  const exposeAddress = await loadPlaceAddressExposure(env.OBS_DB, placeId);
  const proposals = (res.results ?? []).map((row) => ({
    proposal_id: String(row.proposal_id),
    proposal_type: String(row.proposal_type),
    proposed_payload_json: gateProposalPayloadForResponse(String(row.proposal_type), String(row.proposed_payload_json), exposeAddress),
    proposal_status: String(row.proposal_status),
    review_note: row.review_note == null ? null : String(row.review_note),
    reviewed_at: row.reviewed_at == null ? null : String(row.reviewed_at),
    created_at: String(row.created_at),
  }));

  return json({ ok: true, proposals }, 200, { "cache-control": "no-store" });
}

export async function handleDecidePlaceV4CorrectionProposal(
  placeId: string,
  proposalId: string,
  request: Request,
  session: { userId: string; banned?: boolean },
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const fail = (status: number, error: string) =>
    json({ ok: false, error }, status, { "cache-control": "no-store" });

  const place = await findVisiblePlace(env.OBS_DB, placeId);
  if (!place) {
    return fail(404, "place_not_found");
  }

  const nowIso = now.toISOString();
  const isManager = await isActivePlaceManager(env.OBS_DB, placeId, session.userId, nowIso);
  if (!isManager) {
    return fail(403, "place_manager_required");
  }

  const body = await request.json().catch(() => null) as {
    decision?: unknown;
    note?: unknown;
  } | null;

  const rawDecision = normalizeOptionalText(body?.decision);
  if (!rawDecision || !VALID_PROPOSAL_DECISIONS.has(rawDecision)) {
    return fail(400, "invalid_decision");
  }
  const decision = rawDecision as "applied" | "dismissed";

  const reviewNote = cleanStr(body?.note, 500);
  if (decision === "dismissed" && !reviewNote) {
    return fail(400, "review_note_required");
  }

  const existing = await env.OBS_DB
    .prepare(
      `SELECT proposal_id, place_id, proposal_type, proposed_payload_json, proposal_status, created_at
         FROM place_correction_proposals
        WHERE proposal_id = ? AND place_id = ?
        LIMIT 1`,
    )
    .bind(proposalId, placeId)
    .first<{
      proposal_id: string;
      place_id: string;
      proposal_type: string;
      proposed_payload_json: string;
      proposal_status: string;
      created_at: string;
    }>()
    .catch(() => null);

  if (!existing) {
    return fail(404, "proposal_not_found");
  }
  if (existing.proposal_status !== "pending") {
    return fail(409, "proposal_already_decided");
  }

  const updateResult = await env.OBS_DB
    .prepare(
      `UPDATE place_correction_proposals
          SET proposal_status = ?,
              review_note = ?,
              reviewed_by_user_id = ?,
              reviewed_at = ?,
              updated_at = ?
        WHERE proposal_id = ?
          AND place_id = ?
          AND proposal_status = 'pending'`,
    )
    .bind(decision, reviewNote, session.userId, nowIso, nowIso, proposalId, placeId)
    .run();

  const changes = Number((updateResult as { meta?: { changes?: number | bigint } })?.meta?.changes ?? 0);
  if (changes === 0) {
    return fail(409, "proposal_already_decided");
  }

  const exposeAddress = await loadPlaceAddressExposure(env.OBS_DB, placeId);
  return json(
    {
      ok: true,
      proposal: {
        proposal_id: existing.proposal_id,
        place_id: existing.place_id,
        proposal_type: existing.proposal_type,
        proposed_payload_json: gateProposalPayloadForResponse(existing.proposal_type, existing.proposed_payload_json, exposeAddress),
        proposal_status: decision,
        review_note: reviewNote,
        reviewed_by_user_id: session.userId,
        reviewed_at: nowIso,
        created_at: existing.created_at,
        updated_at: nowIso,
      },
    },
    200,
    { "cache-control": "no-store" },
  );
}

export async function handleCreatePlaceV4CorrectionProposal(
  placeId: string,
  request: Request,
  session: { userId: string; banned?: boolean },
  env: Env,
  now: Date = new Date(),
): Promise<Response> {
  const fail = (status: number, error: string, extraHeaders: Record<string, string> = {}) =>
    json({ ok: false, error }, status, { "cache-control": "no-store", ...extraHeaders });

  const place = await env.OBS_DB
    .prepare("SELECT place_id, public_profile_status, superseded_by_place_id FROM places WHERE place_id = ? LIMIT 1")
    .bind(placeId)
    .first<{ place_id: string; public_profile_status: string; superseded_by_place_id: string | null }>()
    .catch(() => null);

  if (!place || place.superseded_by_place_id || place.public_profile_status === "private") {
    return fail(404, "place_not_found");
  }

  const body = await request.json().catch(() => null) as {
    proposalType?: unknown;
    proposedPayload?: unknown;
    evidence?: unknown;
  } | null;

  const rawType = normalizeOptionalText(body?.proposalType);
  const rawPayloadObj = body?.proposedPayload && typeof body.proposedPayload === "object" && !Array.isArray(body.proposedPayload)
    ? (body.proposedPayload as Record<string, unknown>)
    : null;

  if (isPhoneAttempt(rawType, rawPayloadObj)) {
    return fail(400, "phone_proposal_not_supported");
  }
  if (!rawType || !ALL_PROPOSAL_TYPES.has(rawType)) {
    return fail(400, "invalid_proposal_type");
  }
  if (!rawPayloadObj) {
    return fail(400, "invalid_proposal_payload");
  }

  const proposalType = rawType as PlaceV4ProposalType;
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  const managers = await listActivePlaceManagers(env.OBS_DB, placeId, nowIso);
  const isManager = managers.some((m) => m.userId === session.userId);

  if (!LIGHT_PROPOSAL_TYPES.has(proposalType) && !isManager) {
    const hasRecord = await hasUserObservationAtPlace(env.OBS_DB, placeId, session.userId);
    if (!hasRecord) {
      return fail(403, "observation_at_place_required");
    }
  }

  const evidenceResult = await resolveEvidence(body?.evidence, session.userId, env.OBS_DB);
  if (!evidenceResult.ok) return fail(evidenceResult.status, evidenceResult.error);

  const photoResult = await resolvePhotoReference(rawPayloadObj, session.userId, env.OBS_DB);
  if (!photoResult.ok) return fail(photoResult.status, photoResult.error);

  const payloadResult = sanitizeProposalPayload(proposalType, rawPayloadObj);
  if (!payloadResult.ok) return fail(payloadResult.status, payloadResult.error);

  const recent = await env.OBS_DB
    .prepare(
      `SELECT created_at
         FROM place_correction_proposals
        WHERE place_id = ? AND proposer_user_id = ?
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(placeId, session.userId)
    .first<{ created_at: string }>()
    .catch(() => null);

  if (recent?.created_at) {
    const lastMs = parseTimestampMs(recent.created_at);
    if (Number.isFinite(lastMs) && nowMs - lastMs < PLACE_V4_PROPOSAL_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((PLACE_V4_PROPOSAL_COOLDOWN_MS - (nowMs - lastMs)) / 1000));
      return fail(429, "proposal_rate_limited", { "retry-after": String(retryAfterSeconds) });
    }
  }

  let proposalStatus: "pending" | "applied" = "pending";
  let appliedImmediately = false;
  if (proposalType === "classification" && payloadResult.categoryId) {
    const existingCat = await env.OBS_DB
      .prepare("SELECT status, source FROM place_category_assignments WHERE place_id = ? LIMIT 1")
      .bind(placeId)
      .first<{ status: string; source: string }>()
      .catch(() => null);
    const ownerPlacedValue =
      managers.length > 0 &&
      Boolean(existingCat && existingCat.status === "confirmed" && OWNER_CATEGORY_SOURCES.has(existingCat.source));

    if (isManager || !ownerPlacedValue) {
      const source = isManager ? "owner" : "proposal";
      await env.OBS_DB
        .prepare(
          `INSERT INTO place_category_assignments (place_id, primary_category, status, source, rule_id, confidence, decided_at)
           VALUES (?, ?, 'confirmed', ?, NULL, NULL, ?)
           ON CONFLICT(place_id) DO UPDATE SET
             primary_category = excluded.primary_category,
             status = 'confirmed',
             source = excluded.source,
             rule_id = NULL,
             confidence = NULL,
             decided_at = excluded.decided_at
           WHERE place_category_assignments.source NOT IN ('human', 'manual', 'owner') OR ? = 1`,
        )
        .bind(placeId, payloadResult.categoryId, source, nowIso, isManager ? 1 : 0)
        .run();
      proposalStatus = "applied";
      appliedImmediately = true;
    }
  }

  const proposalId = crypto.randomUUID();
  const storedPayload = JSON.stringify({
    ...payloadResult.fields,
    evidence: evidenceResult.value,
    ...(photoResult.photoRef ? { photoRef: photoResult.photoRef } : {}),
  });

  await env.OBS_DB
    .prepare(
      `INSERT INTO place_correction_proposals (
         proposal_id, place_id, proposer_user_id, proposal_type,
         proposed_payload_json, proposal_status, reviewed_by_user_id, reviewed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      proposalId,
      placeId,
      session.userId,
      proposalType,
      storedPayload,
      proposalStatus,
      appliedImmediately ? session.userId : null,
      appliedImmediately ? nowIso : null,
      nowIso,
      nowIso,
    )
    .run();

  const reviewTarget = appliedImmediately ? null : managers.length > 0 ? "owner" : "moderator";
  return json(
    {
      ok: true,
      proposal: {
        proposalId,
        placeId,
        proposalType,
        status: proposalStatus,
        reviewTarget,
        directMutation: appliedImmediately,
        createdAt: nowIso,
      },
    },
    appliedImmediately ? 201 : 202,
    { "cache-control": "no-store" },
  );
}
