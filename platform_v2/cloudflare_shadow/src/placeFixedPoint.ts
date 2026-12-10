import type { Env } from "./core/env";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { cellGridDeg, disclosePublicLocation } from "./recordPublicLocation";
import { MAP_PLACE_SUMMARY_NEW_PAIR_LIMIT } from "./zukanMapPlaceSummary";
import {
  BUFFER_BBOX_LAT_DEG,
  BUFFER_BBOX_LNG_DEG,
  PLACE_ATLAS_GEOMETRY_BUFFER_M,
  parsePlaceAtlasGeometry,
  placeAtlasGeometryWithinRuntimeBudget,
  pointNearPlaceAtlasGeometry,
} from "./placeAtlasProfileNative";

export type FixedPointRecord = { recordId: string; observedAt: string; lat: number; lng: number; publicCell: string | null; confirmed: boolean };
export type FixedPointDeps = {
  records: (placeId: string) => Promise<FixedPointRecord[]>;
  photoUrls: (observationIds: string[]) => Promise<Map<string, string | null>>;
  nowMs: () => number;
};
export type FixedPointFrame = { recordId: string; observedAt: string; dayKey: string; thumbnailUrl: string | null; href: string };
export type FixedPointSeries = {
  recordCount: number;
  dayCount: number;
  frames: FixedPointFrame[];
};
export type PlaceFixedPoints = { placeId: string; approximate: true; series: FixedPointSeries[] };

export function toFixedPointView(result: PlaceFixedPoints): { frames: Array<{ observedAt: string; imageUrl: string; href: string }> } | null {
  for (const series of result.series) {
    const frames = series.frames
      .filter((frame): frame is FixedPointFrame & { thumbnailUrl: string } => frame.thumbnailUrl !== null)
      .map((frame) => ({ observedAt: frame.observedAt, imageUrl: frame.thumbnailUrl, href: frame.href }));
    if (frames.length >= 2) return { frames };
  }
  return null;
}

export const FIXED_POINT_CLUSTER_THRESHOLD_M = 15;
export const FIXED_POINT_SERIES_LIMIT = 5;
export const FIXED_POINT_MIN_RECORDS = 3;
export const FIXED_POINT_MIN_DAYS = 3;

const EARTH_RADIUS_M = 6_371_000;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

const haversineMeters = (aLat: number, aLng: number, bLat: number, bLng: number): number => {
  const dLat = toRadians(bLat - aLat);
  const dLng = toRadians(bLng - aLng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRadians(aLat)) * Math.cos(toRadians(bLat)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
};

const dayKeyOf = (observedAt: string): string => observedAt.slice(0, 10);

const orderRecords = (a: FixedPointRecord, b: FixedPointRecord): number =>
  a.observedAt.localeCompare(b.observedAt) || a.recordId.localeCompare(b.recordId);


const hasFiniteCoordinates = (record: FixedPointRecord): boolean =>
  typeof record.lat === "number" && Number.isFinite(record.lat) && typeof record.lng === "number" && Number.isFinite(record.lng);

export async function readPlaceFixedPoints(deps: FixedPointDeps, placeId: string): Promise<PlaceFixedPoints> {
  const nowMs = deps.nowMs();
  const records = (await deps.records(placeId))
    .filter((record) => disclosePublicLocation({ publicCell: record.publicCell, observedAt: record.observedAt, nowMs }).status !== "withheld")
    .filter((record) => record.confirmed || cellGridDeg(record.publicCell ?? "") === 0.01)
    .filter(hasFiniteCoordinates)
    .sort(orderRecords);
  const parent = records.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    let cursor = index;
    while (parent[cursor] !== cursor) {
      const next = parent[cursor]!;
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  for (let i = 0; i < records.length; i += 1) {
    const current = records[i]!;
    for (let j = i + 1; j < records.length; j += 1) {
      const other = records[j]!;
      if (haversineMeters(current.lat, current.lng, other.lat, other.lng) <= FIXED_POINT_CLUSTER_THRESHOLD_M) {
        union(i, j);
      }
    }
  }
  const clusters = new Map<number, FixedPointRecord[]>();
  for (let i = 0; i < records.length; i += 1) {
    const root = find(i);
    const cluster = clusters.get(root);
    if (cluster) cluster.push(records[i]!);
    else clusters.set(root, [records[i]!]);
  }
  const series: FixedPointSeries[] = [];
  for (const cluster of clusters.values()) {
    if (cluster.length < FIXED_POINT_MIN_RECORDS) continue;
    const framesByDay = new Map<string, FixedPointFrame>();
    for (const record of cluster) {
      const dayKey = dayKeyOf(record.observedAt);
      if (framesByDay.has(dayKey)) continue;
      framesByDay.set(dayKey, {
        recordId: record.recordId,
        observedAt: record.observedAt,
        dayKey,
        thumbnailUrl: null,
        href: `/ja/observations/${record.recordId}`,
      });
    }
    if (framesByDay.size < FIXED_POINT_MIN_DAYS) continue;
    const frames = [...framesByDay.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
    series.push({
      recordCount: cluster.length,
      dayCount: frames.length,
      frames,
    });
  }
  series.sort(
    (a, b) =>
      b.dayCount - a.dayCount ||
      b.recordCount - a.recordCount ||
      a.frames[0]!.observedAt.localeCompare(b.frames[0]!.observedAt) ||
      a.frames[0]!.recordId.localeCompare(b.frames[0]!.recordId),
  );
  const capped = series.slice(0, FIXED_POINT_SERIES_LIMIT);
  const frameIds = capped.flatMap((entry) => entry.frames.map((frame) => frame.recordId));
  const photoMap = await deps.photoUrls(frameIds);
  for (const entry of capped) {
    for (const frame of entry.frames) frame.thumbnailUrl = photoMap.get(frame.recordId) ?? null;
  }
  return { placeId, approximate: true, series: capped };
}

export async function loadFixedPointRecords(db: Env["OBS_DB"], placeId: string): Promise<FixedPointRecord[]> {
  try {
    const pairs =
      (
        await db
          .prepare(
            `SELECT o.observation_id AS record_id, o.exact_lat AS lat, o.exact_lng AS lng,
                    o.observed_at AS observed_at, rm.public_cell AS public_cell, b.boundary_geojson AS geojson
               FROM place_boundaries b
               JOIN places p
                 ON p.place_id = b.place_id
                AND p.public_profile_status = 'published'
               JOIN observations o
                 ON o.exact_lat BETWEEN b.bbox_south - ? AND b.bbox_north + ?
                AND o.exact_lng BETWEEN b.bbox_west - ? AND b.bbox_east + ?
               JOIN readmodel_public_observations rm
                 ON rm.observation_id = o.observation_id
              WHERE b.place_id = ?
                AND b.is_primary = 1
                AND b.valid_to IS NULL
                AND b.superseded_by_boundary_id IS NULL
                AND ${publicReadmodelGateSql("o")}
                AND COALESCE(o.emergency_hidden, 0) = 0
                AND EXISTS (
                  SELECT 1 FROM observation_data_rights rights
                   WHERE rights.visit_id = o.observation_id
                     AND rights.withdrawal_status = 'active'
                     AND rights.record_consent IN ('public_summary', 'external_export')
                )
              ORDER BY o.observed_at DESC
              LIMIT ${MAP_PLACE_SUMMARY_NEW_PAIR_LIMIT}`,
          )
          .bind(BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LNG_DEG, BUFFER_BBOX_LNG_DEG, placeId)
          .all<{ record_id: string; lat: number | null; lng: number | null; observed_at: string; public_cell: string | null; geojson: string | null }>()
      ).results ?? [];
    let geometry: ReturnType<typeof parsePlaceAtlasGeometry> | undefined;
    const out: FixedPointRecord[] = [];
    for (const p of pairs) {
      const lat = p.lat === null || p.lat === undefined ? Number.NaN : Number(p.lat);
      const lng = p.lng === null || p.lng === undefined ? Number.NaN : Number(p.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (geometry === undefined) {
        geometry = parsePlaceAtlasGeometry(p.geojson);
        if (geometry && !placeAtlasGeometryWithinRuntimeBudget(geometry)) geometry = null;
      }
      if (geometry && !pointNearPlaceAtlasGeometry(lng, lat, geometry, PLACE_ATLAS_GEOMETRY_BUFFER_M)) continue;
      out.push({
        recordId: String(p.record_id),
        observedAt: String(p.observed_at ?? ""),
        lat,
        lng,
        publicCell: p.public_cell === null || p.public_cell === undefined ? null : String(p.public_cell),
        confirmed: false,
      });
    }
    const confirmedRows =
      (
        await db
          .prepare(
            `SELECT m.record_id AS id, o.observed_at AS observed_at, o.exact_lat AS lat, o.exact_lng AS lng,
                    rm.public_cell AS public_cell
               FROM record_place_memberships m
               JOIN places p
                 ON p.place_id = m.place_id
                AND p.public_profile_status = 'published'
               JOIN observations o ON o.observation_id = m.record_id
               JOIN readmodel_public_observations rm ON rm.observation_id = m.record_id
              WHERE m.place_id = ?
                AND m.membership_state = 'confirmed'
                AND m.removed_at IS NULL
                AND m.public_precision = 'place'
                AND ${publicReadmodelGateSql("o")}
                AND COALESCE(o.emergency_hidden, 0) = 0
                AND EXISTS (
                  SELECT 1 FROM observation_data_rights rights
                   WHERE rights.visit_id = o.observation_id
                     AND rights.withdrawal_status = 'active'
                     AND rights.record_consent IN ('public_summary', 'external_export')
                )
              ORDER BY o.observed_at DESC`,
          )
          .bind(placeId)
          .all<{ id: string; observed_at: string; lat: number | null; lng: number | null; public_cell: string | null }>()
      ).results ?? [];
    const byId = new Map<string, FixedPointRecord>();
    for (const record of out) if (!byId.has(record.recordId)) byId.set(record.recordId, record);
    for (const row of confirmedRows) {
      const lat = row.lat === null || row.lat === undefined ? Number.NaN : Number(row.lat);
      const lng = row.lng === null || row.lng === undefined ? Number.NaN : Number(row.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const recordId = String(row.id);
      const existing = byId.get(recordId);
      if (existing) {
        existing.confirmed = true;
        continue;
      }
      byId.set(recordId, {
        recordId,
        observedAt: String(row.observed_at ?? ""),
        lat,
        lng,
        publicCell: row.public_cell === null || row.public_cell === undefined ? null : String(row.public_cell),
        confirmed: true,
      });
    }
    return [...byId.values()];
  } catch {
    return [];
  }
}
