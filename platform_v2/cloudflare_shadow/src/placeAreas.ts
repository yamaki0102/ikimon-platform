type Stmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } };
export type PlaceAreasDb = { prepare(sql: string): Stmt };

export type PlaceAreasDeps = { readonly db: PlaceAreasDb | null | undefined };
export type PlaceAreaSummary = { areaId: string; name: string; kind: string; seq: number; pointCount: number };
export type PlaceAreasRead = { placeId: string; placeName: string; areas: PlaceAreaSummary[] };

const rows = async <T>(db: PlaceAreasDb | null | undefined, sql: string, ...binds: unknown[]): Promise<T[]> => {
  if (!db) return [];
  try { return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[]; } catch { return []; }
};

const count = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/** Public area summary for one place. Returns null when the place row is missing or unreadable. */
export async function readPlaceAreas(deps: PlaceAreasDeps, placeId: string): Promise<PlaceAreasRead | null> {
  if (!placeId) return null;
  const db = deps.db;
  const places = await rows<{ place_id: string; canonical_name: string }>(
    db,
    `SELECT place_id, canonical_name FROM places WHERE place_id = ?1 LIMIT 1`,
    placeId,
  );
  const place = places[0];
  if (!place) return null;
  const found = await rows<{ area_id: string; name: string; kind: string; seq: number; point_count: number | null }>(
    db,
    `SELECT a.area_id, a.name, a.kind, a.seq,
            (SELECT COUNT(*) FROM monitoring_points p WHERE p.area_id = a.area_id AND p.status = 'active') AS point_count
       FROM place_areas a
      WHERE a.place_id = ?1 AND a.status = 'active'
      ORDER BY a.seq ASC, a.area_id ASC`,
    placeId,
  );
  return {
    placeId: String(place.place_id),
    placeName: String(place.canonical_name ?? ""),
    areas: found.map((area) => ({
      areaId: String(area.area_id),
      name: String(area.name ?? ""),
      kind: String(area.kind ?? "other"),
      seq: count(area.seq),
      pointCount: count(area.point_count),
    })),
  };
}
