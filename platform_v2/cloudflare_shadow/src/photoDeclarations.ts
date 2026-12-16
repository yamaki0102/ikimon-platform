import type { Env } from "./core/env";
import { assertSameOriginRequest, json } from "./core/http";
import { readCompatibleSession } from "./core/shared";

const PHOTO_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const MAX_DECLARED_PHOTOS = 100;
const NO_STORE = { "cache-control": "no-store" };

export type PhotoArrival = {
  declared: string[];
  arrived: string[];
  missing: string[];
};

function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || value === "" || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function handlePhotoDeclarationsRequest(
  request: Request,
  env: Env,
  observationId: string
): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const session = await readCompatibleSession(request, env).catch(() => null);
  if (!session?.userId || session.banned) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  }
  const observation = await env.OBS_DB.prepare(
    "SELECT owner_user_id FROM observations WHERE observation_id = ? LIMIT 1"
  ).bind(observationId).first<{ owner_user_id: string }>();
  if (!observation || observation.owner_user_id !== session.userId) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  }
  const rawDeclared = asRecord(body)?.client_photo_sha256s;
  if (!Array.isArray(rawDeclared) || rawDeclared.length > MAX_DECLARED_PHOTOS) {
    return json({ ok: false, error: "invalid_client_photo_sha256s" }, 400, NO_STORE);
  }
  const declared: string[] = [];
  const seen = new Set<string>();
  for (const value of rawDeclared) {
    if (typeof value !== "string" || !PHOTO_SHA256_PATTERN.test(value)) {
      return json({ ok: false, error: "invalid_client_photo_sha256s" }, 400, NO_STORE);
    }
    if (seen.has(value)) continue;
    seen.add(value);
    declared.push(value);
  }
  await env.OBS_DB.prepare(
    `INSERT INTO observation_photo_declarations (observation_id, owner_user_id, sha256s_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(observation_id) DO UPDATE SET
       owner_user_id = excluded.owner_user_id,
       sha256s_json = excluded.sha256s_json,
       updated_at = excluded.updated_at`
  ).bind(observationId, session.userId, JSON.stringify(declared), new Date().toISOString()).run();
  return json({ ok: true, observationId, declared: declared.length }, 200, NO_STORE);
}

export async function loadPhotoArrival(env: Env, observationId: string): Promise<PhotoArrival> {
  const observation = await env.OBS_DB.prepare(
    "SELECT owner_user_id FROM observations WHERE observation_id = ? LIMIT 1"
  ).bind(observationId).first<{ owner_user_id: string }>();
  if (!observation) {
    return { declared: [], arrived: [], missing: [] };
  }
  const ownerUserId = observation.owner_user_id;
  const declaration = await env.OBS_DB.prepare(
    "SELECT sha256s_json, owner_user_id FROM observation_photo_declarations WHERE observation_id = ? LIMIT 1"
  ).bind(observationId).first<{ sha256s_json: string | null; owner_user_id: string }>();
  let declared: string[];
  if (declaration && declaration.owner_user_id === ownerUserId) {
    declared = uniqueStrings(parseJson(declaration.sha256s_json));
  } else {
    const idempotency = await env.OBS_DB.prepare(
      `SELECT source_payload FROM observation_write_idempotency
       WHERE visit_id = ? AND user_id = ? AND write_status = 'succeeded'
       ORDER BY created_at DESC LIMIT 1`
    ).bind(observationId, ownerUserId).first<{ source_payload: string | null }>();
    const sourcePayload = asRecord(parseJson(idempotency?.source_payload));
    declared = uniqueStrings(sourcePayload?.client_photo_sha256s);
  }
  const arrivedRows = await env.OBS_DB.prepare(
    "SELECT DISTINCT sha256 FROM asset_ledger WHERE observation_id = ? AND sha256 IS NOT NULL"
  ).bind(observationId).all<{ sha256: string | null }>();
  const arrived = uniqueStrings((arrivedRows.results ?? []).map((row) => row.sha256)).sort();
  const arrivedSet = new Set(arrived);
  const missing = declared.filter((sha256) => !arrivedSet.has(sha256));
  return { declared, arrived, missing };
}
