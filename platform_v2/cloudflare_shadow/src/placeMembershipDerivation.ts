import { parsePlaceAtlasGeometry, pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";

type D1Value = string | number | null;

export interface PlaceMembershipPreparedStatement {
  bind(...values: D1Value[]): PlaceMembershipPreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface PlaceMembershipDb {
  prepare(query: string): PlaceMembershipPreparedStatement;
}

export const PLACE_MEMBERSHIP_DERIVATION_SOURCE = "readmodel_refresh";
export const PLACE_MEMBERSHIP_CALCULATION_VERSION = "refresh-derive-v1";

const OWN_UNREVIEWED_CANDIDATE_SQL = `derivation_source = '${PLACE_MEMBERSHIP_DERIVATION_SOURCE}'
  AND membership_state = 'candidate'
  AND reviewed_state NOT IN ('approved', 'rejected')`;

export type DeriveRecordPlaceMembershipsResult = {
  derived: boolean;
  placeIds: string[];
};

export async function deriveRecordPlaceMemberships(
  db: PlaceMembershipDb,
  observationId: string
): Promise<DeriveRecordPlaceMembershipsResult> {
  const observation = await db.prepare(
    "SELECT exact_lat, exact_lng FROM observations WHERE observation_id = ?"
  ).bind(observationId).first<{ exact_lat: number | null; exact_lng: number | null }>();
  const lat = observation?.exact_lat == null ? NaN : Number(observation.exact_lat);
  const lng = observation?.exact_lng == null ? NaN : Number(observation.exact_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { derived: false, placeIds: [] };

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
  for (const row of boundaries.results) {
    if (hits.has(row.place_id)) continue;
    const geometry = parsePlaceAtlasGeometry(row.boundary_geojson);
    if (geometry && pointInPlaceAtlasGeometry(lng, lat, geometry)) hits.add(row.place_id);
  }
  const placeIds = [...hits].sort();
  const details = JSON.stringify({
    basis: "boundary_containment",
    ambiguous: placeIds.length >= 2,
    candidatePlaceCount: placeIds.length,
  });

  for (const placeId of placeIds) {
    await db.prepare(
      `INSERT INTO record_place_memberships
       (membership_id, record_id, place_id, membership_type, membership_state, derivation_source,
        derivation_details_json, reviewed_state, calculation_version)
       VALUES (?, ?, ?, 'within', 'candidate', ?, ?, 'unreviewed', ?)
       ON CONFLICT(record_id, place_id, calculation_version) DO UPDATE SET
         derivation_details_json = excluded.derivation_details_json,
         removed_at = NULL,
         updated_at = CURRENT_TIMESTAMP
       WHERE ${OWN_UNREVIEWED_CANDIDATE_SQL}
         AND corrected_by_membership_id IS NULL`
    ).bind(
      `rpm_${crypto.randomUUID()}`,
      observationId,
      placeId,
      PLACE_MEMBERSHIP_DERIVATION_SOURCE,
      details,
      PLACE_MEMBERSHIP_CALCULATION_VERSION
    ).run();
  }

  const placeholders = placeIds.map(() => "?").join(", ");
  await db.prepare(
    `UPDATE record_place_memberships
     SET removed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE record_id = ?
       AND ${OWN_UNREVIEWED_CANDIDATE_SQL}
       AND removed_at IS NULL
       ${placeIds.length > 0 ? `AND place_id NOT IN (${placeholders})` : ""}`
  ).bind(observationId, ...placeIds).run();

  return { derived: true, placeIds };
}

export async function retractDerivedRecordPlaceMemberships(
  db: PlaceMembershipDb,
  observationId: string
): Promise<void> {
  await db.prepare(
    `UPDATE record_place_memberships
     SET removed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE record_id = ?
       AND ${OWN_UNREVIEWED_CANDIDATE_SQL}
       AND removed_at IS NULL`
  ).bind(observationId).run();
}

export async function promoteDerivedMembership(
  db: PlaceMembershipDb,
  membershipId: string,
  reviewerUserId: string
): Promise<{ promoted: boolean }> {
  const target = await db.prepare(
    `SELECT membership_id, record_id
     FROM record_place_memberships
     WHERE membership_id = ?
       AND ${OWN_UNREVIEWED_CANDIDATE_SQL}
       AND removed_at IS NULL`
  ).bind(membershipId).first<{ membership_id: string; record_id: string }>();
  if (!target) return { promoted: false };

  await db.prepare(
    `UPDATE record_place_memberships
     SET membership_state = 'confirmed',
         reviewed_state = 'approved',
         derivation_details_json = json_set(COALESCE(NULLIF(derivation_details_json, ''), '{}'), '$.reviewedBy', ?),
         updated_at = CURRENT_TIMESTAMP
     WHERE membership_id = ?`
  ).bind(reviewerUserId, membershipId).run();

  await db.prepare(
    `UPDATE record_place_memberships
     SET removed_at = CURRENT_TIMESTAMP,
         corrected_by_membership_id = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE record_id = ?
       AND membership_id != ?
       AND derivation_source = '${PLACE_MEMBERSHIP_DERIVATION_SOURCE}'
       AND membership_state = 'candidate'
       AND reviewed_state = 'unreviewed'
       AND removed_at IS NULL`
  ).bind(membershipId, target.record_id, membershipId).run();

  return { promoted: true };
}

export const AUTO_CONFIRM_REVIEWER_ID = "system:auto-confirm";

export async function autoConfirmEligibleMemberships(
  db: PlaceMembershipDb,
  observationId: string
): Promise<{ confirmed: number }> {
  try {
    const readmodel = await db
      .prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?")
      .bind(observationId)
      .first<{ observation_id: string }>();
    if (!readmodel) return { confirmed: 0 };

    const imported = await db
      .prepare("SELECT visit_id FROM production_import_visits WHERE visit_id = ?")
      .bind(observationId)
      .first<{ visit_id: string }>();
    if (imported) return { confirmed: 0 };

    const candidates = await db
      .prepare(
        `SELECT membership_id, place_id
           FROM record_place_memberships
          WHERE record_id = ?
            AND ${OWN_UNREVIEWED_CANDIDATE_SQL}
            AND membership_type = 'within'
            AND removed_at IS NULL`
      )
      .bind(observationId)
      .all<{ membership_id: string; place_id: string }>();
    const rows = candidates.results ?? [];
    if (rows.length !== 1) return { confirmed: 0 };
    const target = rows[0];
    if (!target) return { confirmed: 0 };

    const place = await db
      .prepare("SELECT place_id FROM places WHERE place_id = ? AND public_profile_status = 'published'")
      .bind(target.place_id)
      .first<{ place_id: string }>();
    if (!place) return { confirmed: 0 };

    const { promoted } = await promoteDerivedMembership(db, target.membership_id, AUTO_CONFIRM_REVIEWER_ID);
    return { confirmed: promoted ? 1 : 0 };
  } catch {
    return { confirmed: 0 };
  }
}
