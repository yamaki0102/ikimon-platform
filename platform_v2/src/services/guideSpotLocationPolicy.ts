import { getPool } from "../db.js";
import {
  guideSpotLocationModeExposesCoordinate,
  type MapGuideSpot,
} from "./mapGuideSpots.js";

export type GuideSpotLocationPolicyQueryable = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
};

export async function loadGuideSpotLocationModes(
  placeIds: readonly string[],
  queryable?: GuideSpotLocationPolicyQueryable,
): Promise<Map<string, string>> {
  const ids = [...new Set(placeIds.filter((placeId) => typeof placeId === "string" && placeId.length > 0))];
  const modes = new Map<string, string>();
  if (ids.length === 0) return modes;
  try {
    const activeQueryable = queryable ?? getPool();
    const result = await activeQueryable.query<{ place_id: string; public_location_mode: string | null }>(
      `SELECT place_id, public_location_mode
         FROM place_policies
        WHERE place_id = ANY($1::text[])
          AND valid_to IS NULL
        ORDER BY created_at DESC, updated_at DESC`,
      [ids],
    );
    for (const row of result.rows) {
      if (!modes.has(row.place_id)) modes.set(row.place_id, row.public_location_mode ?? "");
    }
  } catch {
    return modes;
  }
  return modes;
}

export function guideSpotHasPublicCoordinates(
  spot: Pick<MapGuideSpot, "placeId" | "lat" | "lng">,
  locationModes: ReadonlyMap<string, string | null | undefined>,
): boolean {
  return typeof spot.lat === "number"
    && typeof spot.lng === "number"
    && Number.isFinite(spot.lat)
    && Number.isFinite(spot.lng)
    && Boolean(spot.placeId)
    && guideSpotLocationModeExposesCoordinate(locationModes.get(spot.placeId as string));
}
