import type { Env } from "./core/env";
import { guideSpotLocationModeExposesCoordinate } from "../../src/services/mapGuideSpots";

export type GuideSpotVisibility = "A" | "B" | "C";
export type GuideSpotBasis = "owner_statement" | "verified" | "checking";

export interface GuideSpotPhoto {
  photoId: string;
  url: string;
}

export interface PublicGuideSpot {
  spotId: string;
  spotNo: number;
  name: string;
  body: string;
  lat: number | null;
  lng: number | null;
  visibility: "A" | "B";
  basis: GuideSpotBasis;
  photos: GuideSpotPhoto[];
}

export interface AdminGuideSpot extends Omit<PublicGuideSpot, "visibility"> {
  visibility: GuideSpotVisibility;
}

interface SpotRow {
  spot_id: string;
  spot_no: number;
  name: string;
  body: string;
  lat: number | null;
  lng: number | null;
  visibility: GuideSpotVisibility;
  basis: GuideSpotBasis;
}

interface PhotoRow {
  photo_id: string;
  spot_id: string;
}

const BASIS_LABELS: Record<GuideSpotBasis, string> = {
  owner_statement: "本人談",
  verified: "確認済み",
  checking: "確認中",
};

export const guideSpotBasisLabel = (basis: GuideSpotBasis): string => BASIS_LABELS[basis];

export async function listPublicGuideSpots(db: Env["OBS_DB"], placeId: string): Promise<PublicGuideSpot[]> {
  const policy = await db
    .prepare(
      `SELECT public_location_mode FROM place_policies WHERE place_id = ? AND valid_to IS NULL ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(placeId)
    .first<{ public_location_mode: string | null }>()
    .catch(() => null);
  const exposeLocation = guideSpotLocationModeExposesCoordinate(policy?.public_location_mode);
  const spotResult = await db
    .prepare(
      `SELECT spot_id, spot_no, name, body,
              CASE WHEN visibility = 'A' THEN lat END AS lat,
              CASE WHEN visibility = 'A' THEN lng END AS lng,
              visibility, basis
         FROM place_guide_spots
        WHERE place_id = ? AND visibility IN ('A', 'B')
        ORDER BY sort_order ASC, spot_no ASC`,
    )
    .bind(placeId)
    .all<SpotRow>();
  const spots = spotResult.results ?? [];
  if (spots.length === 0) return [];
  const photoResult = await db
    .prepare(
      `SELECT p.photo_id, p.spot_id
         FROM place_guide_spot_photos p
         JOIN place_guide_spots s ON s.spot_id = p.spot_id
        WHERE s.place_id = ? AND s.visibility IN ('A', 'B')
        ORDER BY p.sort_order ASC`,
    )
    .bind(placeId)
    .all<PhotoRow>();
  const photosBySpot = new Map<string, GuideSpotPhoto[]>();
  for (const row of photoResult.results ?? []) {
    const list = photosBySpot.get(row.spot_id) ?? [];
    list.push({ photoId: row.photo_id, url: `/media/guide/${row.photo_id}` });
    photosBySpot.set(row.spot_id, list);
  }
  return spots.map((row) => ({
    spotId: row.spot_id,
    spotNo: row.spot_no,
    name: row.name,
    body: row.body,
    lat: exposeLocation ? row.lat : null,
    lng: exposeLocation ? row.lng : null,
    visibility: row.visibility as "A" | "B",
    basis: row.basis,
    photos: photosBySpot.get(row.spot_id) ?? [],
  }));
}

export async function listAllGuideSpots(db: Env["OBS_DB"], placeId: string): Promise<AdminGuideSpot[]> {
  const spotResult = await db
    .prepare(
      `SELECT spot_id, spot_no, name, body, lat, lng, visibility, basis
         FROM place_guide_spots
        WHERE place_id = ?
        ORDER BY sort_order ASC, spot_no ASC`,
    )
    .bind(placeId)
    .all<SpotRow>();
  const spots = spotResult.results ?? [];
  if (spots.length === 0) return [];
  const photoResult = await db
    .prepare(
      `SELECT p.photo_id, p.spot_id
         FROM place_guide_spot_photos p
         JOIN place_guide_spots s ON s.spot_id = p.spot_id
        WHERE s.place_id = ?
        ORDER BY p.sort_order ASC`,
    )
    .bind(placeId)
    .all<PhotoRow>();
  const photosBySpot = new Map<string, GuideSpotPhoto[]>();
  for (const row of photoResult.results ?? []) {
    const list = photosBySpot.get(row.spot_id) ?? [];
    list.push({ photoId: row.photo_id, url: `/media/guide/${row.photo_id}` });
    photosBySpot.set(row.spot_id, list);
  }
  return spots.map((row) => ({
    spotId: row.spot_id,
    spotNo: row.spot_no,
    name: row.name,
    body: row.body,
    lat: row.lat,
    lng: row.lng,
    visibility: row.visibility,
    basis: row.basis,
    photos: photosBySpot.get(row.spot_id) ?? [],
  }));
}

export async function getPublicGuidePhoto(db: Env["OBS_DB"], photoId: string): Promise<{ r2Key: string; placeId: string } | null> {
  const row = await db
    .prepare(
      `SELECT p.r2_key AS r2Key, s.place_id AS placeId
         FROM place_guide_spot_photos p
         JOIN place_guide_spots s ON s.spot_id = p.spot_id
        WHERE p.photo_id = ? AND s.visibility IN ('A', 'B')`,
    )
    .bind(photoId)
    .first<{ r2Key: string; placeId: string }>();
  return row ?? null;
}

export async function loadGuideSpotLocationModes(
  db: Pick<Env["OBS_DB"], "prepare">,
  placeIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(placeIds.filter((placeId) => typeof placeId === "string" && placeId.length > 0))];
  const modes = new Map<string, string>();
  if (ids.length === 0) return modes;
  try {
    const placeholders = ids.map(() => "?").join(", ");
    const result = await db
      .prepare(
        `SELECT place_id, public_location_mode
           FROM place_policies
          WHERE place_id IN (${placeholders})
            AND valid_to IS NULL
          ORDER BY created_at DESC, updated_at DESC`,
      )
      .bind(...ids)
      .all<{ place_id: string; public_location_mode: string | null }>();
    for (const row of result.results ?? []) {
      if (!modes.has(row.place_id)) modes.set(row.place_id, row.public_location_mode ?? "");
    }
  } catch {
    return modes;
  }
  return modes;
}

export function guidePhotoSmallKey(r2Key: string): string {
  return r2Key.replace(/\/([^/]+)$/, "/w800/$1");
}

export async function resolveGuidePhotoObject(
  bucket: Pick<Env["ASSET_BUCKET"], "get">,
  r2Key: string,
  wantsSmall: boolean
): Promise<Awaited<ReturnType<Env["ASSET_BUCKET"]["get"]>>> {
  if (wantsSmall) {
    return bucket.get(guidePhotoSmallKey(r2Key));
  }
  return bucket.get(r2Key);
}

export function guidePlacePublicationBlocks(status: string | null | undefined): boolean {
  return status === "suppressed";
}

export async function hasPublicGuideSpots(db: Env["OBS_DB"], placeId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS one FROM place_guide_spots WHERE place_id = ? AND visibility IN ('A', 'B') LIMIT 1`)
    .bind(placeId)
    .first<{ one: number }>();
  return row !== null;
}
