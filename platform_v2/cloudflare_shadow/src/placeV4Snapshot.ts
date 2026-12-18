import type { Env } from "./core/env";
import { normalizeOptionalText } from "./core/http";
import { presentablePublicPhotoSql } from "./core/shared";
import { parsePlaceAtlasGeometry, pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";
import { loadPlaceBoundaryEntries } from "./placeBoundary";
import {
  loadChronicleCandidates,
  loadChronicleConfirmed,
  loadRecordTitleIndex,
  readPlaceChronicle,
  toChronicleViewItems,
  type ChronicleDeps,
  type ChronicleViewItem,
} from "./placeChronicle";
import { loadPlaceV4Data, type PlaceV4Data } from "./placeDetailV4Data";
import {
  loadEstimateMapCells,
  readPlaceEstimateMap,
  toEstimateMapView,
  type EstimateMapDeps,
  type PlaceEstimateMapView,
} from "./placeEstimateMap";
import {
  loadFixedPointRecords,
  readPlaceFixedPoints,
  toFixedPointView,
  type FixedPointDeps,
} from "./placeFixedPoint";
import { facePrivacyStatusFromMetadata } from "./publicMediaRepair";
import { publicMediaNotWithheldSql } from "./publicSafetyGate";
import { resolveTaxonNamesForObservations } from "./taxonNameResolver";

export const PLACE_V4_PUBLIC_EPOCH_KEY = "place_v4_public_epoch";
const PLACE_V4_SNAPSHOT_TTL_MS = 60 * 60 * 1000;

export type PlaceV4Bundle = {
  data: PlaceV4Data;
  chronicle: ChronicleViewItem[] | null;
  fixedPoint: ReturnType<typeof toFixedPointView>;
  estimateMap: PlaceEstimateMapView | null;
};

type PlaceV4PhotoRow = {
  observation_id: string;
  public_derivative_key: string | null;
  mime: string;
  processing_state: string;
  public_derivative_verified_at: string | null;
  public_derivative_metadata_json: string | null;
  exif_scrub_state: string | null;
  public_ready_at: string | null;
  visibility: string | null;
  emergency_hidden: number | null;
  withdrawal_status: string | null;
};

function placeV4DerivedAssetIsReady(asset: PlaceV4PhotoRow): boolean {
  if (
    asset.processing_state !== "uploaded"
    || !normalizeOptionalText(asset.public_derivative_key)
    || !normalizeOptionalText(asset.public_derivative_verified_at)
    || asset.exif_scrub_state !== "scrubbed"
    || !normalizeOptionalText(asset.public_ready_at)
    || !asset.public_derivative_metadata_json
  ) return false;
  try {
    const parsed: unknown = JSON.parse(asset.public_derivative_metadata_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const metadata = parsed as Record<string, unknown>;
    if (typeof metadata.contentType !== "string" || typeof metadata.scannedContainer !== "string") return false;
    if (metadata.gpsExifPresent !== false) return false;
    for (const field of ["exifPresent", "gpsPresent", "xmpPresent", "exactCoordinateLiteralPresent"] as const) {
      if (Object.hasOwn(metadata, field) && metadata[field] !== false) return false;
    }
    const contentType = metadata.contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const scannedContainer = metadata.scannedContainer.trim().toLowerCase();
    if (asset.mime.startsWith("image/")) {
      const facePrivacy = facePrivacyStatusFromMetadata(metadata);
      if (facePrivacy === "pending" || facePrivacy === "unavailable") return false;
      return contentType === "image/webp" && (scannedContainer === "webp" || scannedContainer === "binary");
    }
    if (asset.mime.startsWith("video/")) {
      return contentType === "video/mp4" && scannedContainer === "mp4";
    }
    if (asset.mime.startsWith("audio/")) {
      return contentType.startsWith("audio/") && scannedContainer === "audio";
    }
    return false;
  } catch {
    return false;
  }
}

function placeV4DerivedAssetIsPublic(asset: PlaceV4PhotoRow): boolean {
  return asset.visibility === "public"
    && asset.emergency_hidden === 0
    && (asset.withdrawal_status === null || asset.withdrawal_status === "active")
    && placeV4DerivedAssetIsReady(asset);
}

async function queryPlaceV4PhotoUrls(env: Env, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = (
    await env.OBS_DB.prepare(
      `SELECT a.observation_id, a.public_derivative_key, a.mime, a.processing_state,
              a.public_derivative_verified_at, a.public_derivative_metadata_json,
              a.exif_scrub_state, a.public_ready_at,
              o.visibility, o.emergency_hidden, rights.withdrawal_status
         FROM asset_ledger a
         LEFT JOIN observations o ON o.observation_id = a.observation_id
         LEFT JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
        WHERE a.observation_id IS NOT NULL
          AND a.processing_state = 'uploaded'
          AND a.public_derivative_key IS NOT NULL
          AND a.public_derivative_verified_at IS NOT NULL
          AND a.public_derivative_metadata_json IS NOT NULL
          AND a.public_derivative_metadata_json NOT LIKE '%"scannedContainer":"svg+xml"%'
          AND a.public_derivative_metadata_json NOT LIKE '%"contentType":"image/svg%'
          AND a.exif_scrub_state = 'scrubbed'
          AND a.public_ready_at IS NOT NULL
          AND a.mime LIKE 'image/%'
          AND ${publicMediaNotWithheldSql("a.observation_id")}
          ${presentablePublicPhotoSql("a")}
          AND a.observation_id IN (SELECT value FROM json_each(?))
        ORDER BY a.public_ready_at DESC
        LIMIT 5000`,
    )
      .bind(JSON.stringify(ids))
      .all<PlaceV4PhotoRow>()
  ).results ?? [];
  const map = new Map<string, string>();
  for (const row of rows) {
    if (placeV4DerivedAssetIsPublic(row) && !map.has(row.observation_id)) {
      map.set(row.observation_id, row.public_derivative_key ? `/${row.public_derivative_key}` : "");
    }
  }
  return map;
}

async function loadPlaceV4SignboardTitleFallback(env: Env, recordId: string): Promise<string | null> {
  let indexedTitle: string | null = null;
  try {
    const indexed = await loadRecordTitleIndex(env.OBS_DB, [recordId]);
    const value = indexed.get(recordId)?.signboardTitle;
    indexedTitle = typeof value === "string" ? value.trim() || null : null;
  } catch {
    indexedTitle = null;
  }
  if (indexedTitle) return indexedTitle;
  try {
    const cached = await env.ASSET_BUCKET?.get(`signboard-title/${recordId}.json`);
    if (!cached) return null;
    const parsed = await new Response(cached.body).json().catch(() => null) as { title?: unknown } | null;
    const cachedTitle = typeof parsed?.title === "string" ? parsed.title.trim() : "";
    return cachedTitle || null;
  } catch {
    return null;
  }
}

async function loadPlaceV4RecordTitles(env: Env, recordId: string): Promise<{ customTitle: string | null; signboardTitle: string | null }> {
  const [customTitleObj, signboardTitle] = await Promise.all([
    env.ASSET_BUCKET?.get(`record-title/${recordId}.json`).catch(() => null) ?? Promise.resolve(null),
    loadPlaceV4SignboardTitleFallback(env, recordId),
  ]);
  const parsed = customTitleObj
    ? (await new Response(customTitleObj.body).json().catch(() => null) as { title?: unknown } | null)
    : null;
  const customTitle = typeof parsed?.title === "string" ? parsed.title.trim() || null : null;
  const signboard = typeof signboardTitle === "string" ? signboardTitle.trim() || null : null;
  return { customTitle, signboardTitle: signboard };
}

function placeV4ChronicleDeps(env: Env): ChronicleDeps {
  return {
    candidates: (id) => loadChronicleCandidates(env.OBS_DB, id),
    confirmed: (id) => loadChronicleConfirmed(env.OBS_DB, id),
    names: (items) => resolveTaxonNamesForObservations(env.OBS_DB as never, items),
    photoUrls: (ids) => queryPlaceV4PhotoUrls(env, ids),
    nowMs: () => Date.now(),
    titleIndex: (ids) => loadRecordTitleIndex(env.OBS_DB, ids),
    recordTitles: (id) => loadPlaceV4RecordTitles(env, id),
  };
}

function placeV4FixedPointDeps(env: Env): FixedPointDeps {
  return {
    records: (id) => loadFixedPointRecords(env.OBS_DB as never, id),
    photoUrls: (ids) => queryPlaceV4PhotoUrls(env, ids),
    nowMs: () => Date.now(),
  };
}

function placeV4EstimateMapDeps(env: Env): EstimateMapDeps {
  return {
    cells: (id) => loadEstimateMapCells(env.OBS_DB, id),
    nowMs: () => Date.now(),
  };
}

export async function incrementPlaceV4PublicEpoch(db: Env["OBS_DB"]): Promise<void> {
  try {
    await db.prepare(
      `INSERT INTO backfill_state (key, value, updated_at)
       VALUES (?, '1', ?)
       ON CONFLICT(key) DO UPDATE SET
         value = CAST(value AS INTEGER) + 1,
         updated_at = excluded.updated_at`,
    ).bind(PLACE_V4_PUBLIC_EPOCH_KEY, new Date().toISOString()).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table: backfill_state/i.test(message) || /^Unhandled SQL run:/i.test(message)) return;
    throw error;
  }
}

async function readPlaceV4PublicEpoch(db: Env["OBS_DB"]): Promise<number | null> {
  try {
    const row = await db.prepare(
      "SELECT value FROM backfill_state WHERE key = ?",
    ).bind(PLACE_V4_PUBLIC_EPOCH_KEY).first<{ value: unknown }>();
    if (!row) return 0;
    const value = Number(row.value);
    return Number.isInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

export async function deletePlaceV4Snapshot(db: Env["OBS_DB"], placeId: string): Promise<void> {
  try {
    await db.prepare(
      "DELETE FROM place_v4_snapshots WHERE place_id = ?",
    ).bind(placeId).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such table: place_v4_snapshots/i.test(message) || /^Unhandled SQL run:/i.test(message)) return;
    throw error;
  }
}

function placeV4SnapshotUpdatedAtMs(raw: unknown): number {
  if (typeof raw !== "string") return Number.NaN;
  const trimmed = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  return Date.parse(normalized);
}

function placeV4SnapshotIsFresh(raw: unknown, nowMs: number): boolean {
  const updatedMs = placeV4SnapshotUpdatedAtMs(raw);
  return Number.isFinite(updatedMs) && nowMs - updatedMs <= PLACE_V4_SNAPSHOT_TTL_MS;
}

type PlaceV4SnapshotPlaceRow = {
  canonical_name: string;
  locality_label: string | null;
  place_kind: string;
  public_location_mode: string | null;
};

async function loadPlaceV4SnapshotPlace(db: Env["OBS_DB"], placeId: string): Promise<PlaceV4SnapshotPlaceRow | null> {
  try {
    const row = await db.prepare(
      `SELECT p.canonical_name, p.locality_label, p.place_kind, pp.public_location_mode
         FROM places p
         LEFT JOIN place_policies pp
           ON pp.place_policy_id = (
             SELECT place_policy_id
               FROM place_policies
              WHERE place_id = p.place_id
                AND valid_to IS NULL
              ORDER BY last_checked_at DESC, updated_at DESC
              LIMIT 1
           )
        WHERE p.place_id = ?
          AND p.public_profile_status = 'published'
          AND p.superseded_by_place_id IS NULL
        LIMIT 1`,
    ).bind(placeId).first<PlaceV4SnapshotPlaceRow>();
    return row ?? null;
  } catch {
    try {
      const row = await db.prepare(
        `SELECT canonical_name, locality_label, place_kind, NULL AS public_location_mode
           FROM places
          WHERE place_id = ?
            AND public_profile_status = 'published'
            AND superseded_by_place_id IS NULL
          LIMIT 1`,
      ).bind(placeId).first<PlaceV4SnapshotPlaceRow>();
      return row ?? null;
    } catch {
      return null;
    }
  }
}

export async function buildPlaceV4Bundle(env: Env, placeId: string): Promise<PlaceV4Bundle | null> {
  try {
    const epoch = (await readPlaceV4PublicEpoch(env.OBS_DB)) ?? 0;
    const [placeRow, boundaryEntries] = await Promise.all([
      loadPlaceV4SnapshotPlace(env.OBS_DB, placeId),
      loadPlaceBoundaryEntries(env.OBS_DB, [placeId]).catch(() => new Map()),
    ]);
    if (!placeRow) return null;
    const exposeLocation = placeRow.public_location_mode === "place";
    const boundary = boundaryEntries.get(placeId)?.geometry ?? null;
    const [data, chronicle, fixedPoint, estimateMap] = await Promise.all([
      loadPlaceV4Data({
        env,
        placeId,
        name: placeRow.canonical_name,
        placeKind: placeRow.place_kind,
        lang: "ja",
        locality: exposeLocation ? (placeRow.locality_label ?? "") : "",
        boundary: exposeLocation ? boundary : null,
        exposeLocation,
        suppressed: false,
        session: null,
      }),
      readPlaceChronicle(placeV4ChronicleDeps(env), placeId, 100)
        .then((c) => toChronicleViewItems(c.items))
        .catch(() => null),
      readPlaceFixedPoints(placeV4FixedPointDeps(env), placeId)
        .then((r) => toFixedPointView(r))
        .catch(() => null),
      readPlaceEstimateMap(placeV4EstimateMapDeps(env), placeId)
        .then((m) => (m ? toEstimateMapView(m) : null))
        .catch(() => null),
    ]);
    const bundle: PlaceV4Bundle = { data, chronicle, fixedPoint, estimateMap };
    await env.OBS_DB.prepare(
      `INSERT INTO place_v4_snapshots (place_id, payload, watermark, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(place_id) DO UPDATE SET
         payload = excluded.payload,
         watermark = excluded.watermark,
         updated_at = excluded.updated_at`,
    ).bind(placeId, JSON.stringify({ bundle, epoch, exposeLocation }), String(epoch), new Date().toISOString()).run();
    return bundle;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ message: "place_v4_snapshot_build_failed", placeId, error: message }));
    return null;
  }
}

export async function readPlaceV4Bundle(env: Env, placeId: string, options?: { allowLocation?: boolean }): Promise<PlaceV4Bundle | null> {
  try {
    const row = await env.OBS_DB.prepare(
      `SELECT payload, updated_at FROM place_v4_snapshots WHERE place_id = ?`,
    ).bind(placeId).first<{ payload: string | null; updated_at: string | null }>();
    if (!row || typeof row.payload !== "string" || !placeV4SnapshotIsFresh(row.updated_at, Date.now())) return null;
    const epoch = (await readPlaceV4PublicEpoch(env.OBS_DB)) ?? 0;
    const parsed: unknown = JSON.parse(row.payload);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const stored = parsed as { bundle?: unknown; epoch?: unknown; exposeLocation?: unknown };
    if (stored.epoch !== epoch) return null;
    if (options?.allowLocation === false && stored.exposeLocation !== false) return null;
    const bundle = stored.bundle;
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) return null;
    const typedBundle = bundle as Partial<PlaceV4Bundle>;
    if (!typedBundle.data || typeof typedBundle.data !== "object") return null;
    return typedBundle as PlaceV4Bundle;
  } catch {
    return null;
  }
}

export async function refreshPlaceV4SnapshotsForObservation(env: Env, observationId: string): Promise<void> {
  try {
    const db = env.OBS_DB;
    const observation = await db.prepare(
      `SELECT exact_lat, exact_lng FROM observations WHERE observation_id = ?`,
    ).bind(observationId).first<{ exact_lat: number | null; exact_lng: number | null }>();
    const lat = observation?.exact_lat == null ? Number.NaN : Number(observation.exact_lat);
    const lng = observation?.exact_lng == null ? Number.NaN : Number(observation.exact_lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const boundaries = await db.prepare(
      `SELECT place_id, boundary_geojson
         FROM place_boundaries
        WHERE is_primary = 1
          AND valid_to IS NULL
          AND superseded_by_boundary_id IS NULL
          AND (
            bbox_west IS NULL OR bbox_east IS NULL OR bbox_south IS NULL OR bbox_north IS NULL
            OR (bbox_west <= ? AND bbox_east >= ? AND bbox_south <= ? AND bbox_north >= ?)
          )`,
    ).bind(lng, lng, lat, lat).all<{ place_id: string; boundary_geojson: string | null }>();
    const placeIds = new Set<string>();
    for (const row of boundaries.results ?? []) {
      if (placeIds.has(row.place_id)) continue;
      const geometry = parsePlaceAtlasGeometry(row.boundary_geojson);
      if (geometry && pointInPlaceAtlasGeometry(lng, lat, geometry)) placeIds.add(row.place_id);
    }
    for (const placeId of [...placeIds].sort()) {
      await buildPlaceV4Bundle(env, placeId).catch(() => null);
    }
  } catch {
    return;
  }
}
