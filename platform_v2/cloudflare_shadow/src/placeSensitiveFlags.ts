import { parsePlaceAtlasGeometry, pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";
import {
  resolveSensitiveTierForObservation,
  type PublicSafetyGateDb,
} from "./publicSafetyGate";

type D1Value = string | number | null;

export interface PlaceSensitiveFlagsPreparedStatement {
  bind(...values: D1Value[]): PlaceSensitiveFlagsPreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface PlaceSensitiveFlagsDb {
  prepare(query: string): PlaceSensitiveFlagsPreparedStatement;
}

async function loadPairPlaceIds(db: PlaceSensitiveFlagsDb, observationId: string): Promise<string[]> {
  const rows = await db.prepare(
    "SELECT DISTINCT place_id FROM observation_place_sensitive_pairs WHERE observation_id = ?"
  ).bind(observationId).all<{ place_id: string }>();
  return (rows.results ?? []).map((row) => row.place_id);
}

async function deleteObservationPairs(db: PlaceSensitiveFlagsDb, observationId: string): Promise<void> {
  await db.prepare(
    "DELETE FROM observation_place_sensitive_pairs WHERE observation_id = ?"
  ).bind(observationId).run();
}

async function recomputePlaceSensitiveFlag(
  db: PlaceSensitiveFlagsDb,
  placeId: string,
  now: string
): Promise<void> {
  const rows = await db.prepare(
    `SELECT list_version, confirmed_at
     FROM observation_place_sensitive_pairs
     WHERE place_id = ?
     ORDER BY confirmed_at DESC, observation_id DESC`
  ).bind(placeId).all<{ list_version: string | null; confirmed_at: string }>();
  const pairs = rows.results ?? [];
  const count = pairs.length;
  const latest = pairs[0] ?? null;
  await db.prepare(
    `INSERT INTO place_sensitive_flags
       (place_id, has_sensitive_taxon, sensitive_observation_count, latest_confirmed_at, list_version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(place_id) DO UPDATE SET
       has_sensitive_taxon = excluded.has_sensitive_taxon,
       sensitive_observation_count = excluded.sensitive_observation_count,
       latest_confirmed_at = excluded.latest_confirmed_at,
       list_version = excluded.list_version,
       updated_at = excluded.updated_at`
  ).bind(
    placeId,
    count > 0 ? 1 : 0,
    count,
    latest?.confirmed_at ?? null,
    latest?.list_version ?? null,
    now
  ).run();
}

async function clearPairsAndRecomputeAffectedPlaces(
  db: PlaceSensitiveFlagsDb,
  observationId: string,
  now: string
): Promise<void> {
  const affected = await loadPairPlaceIds(db, observationId);
  await deleteObservationPairs(db, observationId);
  for (const placeId of affected) {
    await recomputePlaceSensitiveFlag(db, placeId, now);
  }
}

async function deriveContainingPlaceIds(
  db: PlaceSensitiveFlagsDb,
  lng: number,
  lat: number
): Promise<string[]> {
  const boundaries = await db.prepare(
    `SELECT place_id, boundary_geojson
     FROM place_boundaries
     WHERE is_primary = 1
       AND valid_to IS NULL
       AND superseded_by_boundary_id IS NULL
       AND (
         bbox_west IS NULL OR bbox_east IS NULL OR bbox_south IS NULL OR bbox_north IS NULL
         OR (bbox_west <= ? AND bbox_east >= ? AND bbox_south <= ? AND bbox_north >= ?)
       )`
  ).bind(lng, lng, lat, lat).all<{ place_id: string; boundary_geojson: string | null }>();

  const hits = new Set<string>();
  for (const row of boundaries.results ?? []) {
    if (hits.has(row.place_id)) continue;
    const geometry = parsePlaceAtlasGeometry(row.boundary_geojson);
    if (geometry && pointInPlaceAtlasGeometry(lng, lat, geometry)) hits.add(row.place_id);
  }
  return [...hits].sort();
}

export async function syncPlaceSensitiveFlagsForObservation(
  db: PlaceSensitiveFlagsDb,
  observationId: string
): Promise<void> {
  const now = new Date().toISOString();
  const observation = await db.prepare(
    "SELECT taxon_label, exact_lat, exact_lng FROM observations WHERE observation_id = ?"
  ).bind(observationId).first<{
    taxon_label: string | null;
    exact_lat: number | null;
    exact_lng: number | null;
  }>();
  if (!observation) {
    await clearPairsAndRecomputeAffectedPlaces(db, observationId, now);
    return;
  }

  const resolved = await resolveSensitiveTierForObservation(
    db as unknown as PublicSafetyGateDb,
    observationId,
    { taxonLabel: observation.taxon_label }
  );
  if (resolved.unavailable) return;

  if (resolved.tier !== "withhold" && resolved.tier !== "coarse") {
    await clearPairsAndRecomputeAffectedPlaces(db, observationId, now);
    return;
  }

  const lat = observation.exact_lat == null ? NaN : Number(observation.exact_lat);
  const lng = observation.exact_lng == null ? NaN : Number(observation.exact_lng);
  const placeIds = Number.isFinite(lat) && Number.isFinite(lng)
    ? await deriveContainingPlaceIds(db, lng, lat)
    : [];

  const affected = new Set(await loadPairPlaceIds(db, observationId));
  for (const placeId of placeIds) affected.add(placeId);

  await deleteObservationPairs(db, observationId);
  for (const placeId of placeIds) {
    await db.prepare(
      `INSERT INTO observation_place_sensitive_pairs
         (observation_id, place_id, tier, list_version, confirmed_at)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(observationId, placeId, resolved.tier, resolved.listVersion, now).run();
  }
  for (const placeId of affected) {
    await recomputePlaceSensitiveFlag(db, placeId, now);
  }
}

export async function listSensitivePairPlaceIds(
  db: PlaceSensitiveFlagsDb,
  observationId: string
): Promise<string[]> {
  return loadPairPlaceIds(db, observationId);
}

export async function recomputePlaceSensitiveFlagsForPlaces(
  db: PlaceSensitiveFlagsDb,
  placeIds: string[]
): Promise<void> {
  const now = new Date().toISOString();
  for (const placeId of placeIds) {
    await recomputePlaceSensitiveFlag(db, placeId, now);
  }
}

export async function markPlaceSensitiveFlagRecomputePending(
  db: PlaceSensitiveFlagsDb,
  placeId: string,
  generation: string,
  nowIso: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO place_sensitive_flag_recompute_pending (place_id, created_at, generation) VALUES (?, ?, ?)
       ON CONFLICT(place_id) DO UPDATE SET created_at = excluded.created_at, generation = excluded.generation`
    )
    .bind(placeId, nowIso, generation)
    .run();
}

export async function clearPlaceSensitiveFlagRecomputePending(
  db: PlaceSensitiveFlagsDb,
  placeId: string,
  generation: string
): Promise<void> {
  await db
    .prepare(`DELETE FROM place_sensitive_flag_recompute_pending WHERE place_id = ? AND generation = ?`)
    .bind(placeId, generation)
    .run();
}

export async function drainPlaceSensitiveFlagRecomputePending(
  db: PlaceSensitiveFlagsDb,
  limit: number
): Promise<number> {
  const rows = await db
    .prepare(`SELECT place_id, generation FROM place_sensitive_flag_recompute_pending ORDER BY created_at ASC LIMIT ?`)
    .bind(limit)
    .all<{ place_id: string; generation: string }>();
  let drained = 0;
  for (const row of rows.results ?? []) {
    const placeId = String(row.place_id);
    try {
      await recomputePlaceSensitiveFlagsForPlaces(db, [placeId]);
    } catch {
      continue;
    }
    await clearPlaceSensitiveFlagRecomputePending(db, placeId, String(row.generation));
    drained += 1;
  }
  return drained;
}
