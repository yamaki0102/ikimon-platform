import { getPool } from "../db.js";
import {
  guideSpotLocationModeExposesCoordinate,
  type MapGuideSpot,
} from "./mapGuideSpots.js";
import {
  CloudflareD1HttpDatabase,
  type FoundationD1HttpFetch,
} from "./zukanFoundationV2CloudflareD1HttpDatabase.js";

export type GuideSpotLocationPolicyQueryable = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
};

export type GuideSpotLocationPolicyD1Config = {
  accountId: string;
  databaseId: string;
  databaseName: string;
  apiToken: string;
  fetcher?: FoundationD1HttpFetch;
  requestTimeoutMs?: number;
};

let d1PolicyConfig: GuideSpotLocationPolicyD1Config | null = null;

export function configureGuideSpotLocationPolicyD1(
  config: GuideSpotLocationPolicyD1Config | null,
): void {
  d1PolicyConfig = config;
}

async function loadPostgresLocationModes(
  ids: readonly string[],
  queryable: GuideSpotLocationPolicyQueryable,
): Promise<Map<string, string>> {
  const modes = new Map<string, string>();
  const result = await queryable.query<{ place_id: string; public_location_mode: string | null }>(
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
  return modes;
}

async function loadD1LocationModes(
  ids: readonly string[],
  config: GuideSpotLocationPolicyD1Config,
): Promise<Map<string, string>> {
  const modes = new Map<string, string>();
  const database = new CloudflareD1HttpDatabase({
    accountId: config.accountId,
    databaseId: config.databaseId,
    expectedDatabaseName: config.databaseName,
    apiToken: config.apiToken,
    fetcher: config.fetcher,
    requestTimeoutMs: config.requestTimeoutMs,
  });
  const placeholders = ids.map(() => "?").join(", ");
  const result = await database
    .prepare(
      `SELECT place_id, public_location_mode
         FROM place_policies
        WHERE place_id IN (${placeholders})
          AND valid_to IS NULL
        ORDER BY created_at DESC, updated_at DESC`,
    )
    .bind(...ids)
    .all<{ place_id: string; public_location_mode: string | null }>();
  for (const row of result.results) {
    if (!modes.has(row.place_id)) modes.set(row.place_id, row.public_location_mode ?? "");
  }
  return modes;
}

export async function loadGuideSpotLocationModes(
  placeIds: readonly string[],
  queryable?: GuideSpotLocationPolicyQueryable,
): Promise<Map<string, string>> {
  const ids = [...new Set(placeIds.filter((placeId) => typeof placeId === "string" && placeId.length > 0))];
  if (ids.length === 0) return new Map<string, string>();
  try {
    if (queryable) return await loadPostgresLocationModes(ids, queryable);
    if (d1PolicyConfig) return await loadD1LocationModes(ids, d1PolicyConfig);
    return await loadPostgresLocationModes(ids, getPool());
  } catch {
    return new Map<string, string>();
  }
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
