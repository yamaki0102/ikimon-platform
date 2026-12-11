import type { MonitoringPoint, MonitoringShotType, MonitoringSite } from "./monitoringSites";

type Stmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } };
export type MonitoringSiteDb = { prepare(sql: string): Stmt };

const SHOT_TYPES: ReadonlySet<string> = new Set<MonitoringShotType>(["overview", "ground", "canopy", "detail"]);

const rows = async <T>(db: MonitoringSiteDb | null | undefined, sql: string, ...binds: unknown[]): Promise<T[]> => {
  if (!db) return [];
  try { return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[]; } catch { return []; }
};

type SettingsRow = {
  place_id: string;
  canonical_name: string;
  allow_baseline_from_first_shot: number | null;
};
type AreaRow = { area_id: string };
type PointRow = {
  point_id: string;
  label: string;
  lat: number | null;
  lng: number | null;
  heading_deg: number | null;
  shot_types_json: string | null;
  reference_observation_ids_json: string | null;
};

const finiteOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function parseShotTypes(raw: string | null): MonitoringShotType[] {
  if (typeof raw !== "string") return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is MonitoringShotType => typeof item === "string" && SHOT_TYPES.has(item));
  } catch {
    return [];
  }
}

function parseReferenceObservationIds(raw: string | null): Partial<Record<MonitoringShotType, string>> {
  if (typeof raw !== "string") return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const out: Partial<Record<MonitoringShotType, string>> = {};
    for (const [key, id] of Object.entries(value)) {
      if (SHOT_TYPES.has(key) && typeof id === "string") out[key as MonitoringShotType] = id;
    }
    return out;
  } catch {
    return {};
  }
}

export async function loadMonitoringSiteByPlaceId(db: MonitoringSiteDb | null | undefined, placeId: string): Promise<MonitoringSite | null> {
  if (!db || !placeId) return null;
  const settings = await rows<SettingsRow>(
    db,
    `SELECT s.place_id, p.canonical_name, s.allow_baseline_from_first_shot
       FROM place_monitoring_settings s
       JOIN places p ON p.place_id = s.place_id
      WHERE s.place_id = ?1
      LIMIT 1`,
    placeId,
  );
  const head = settings[0];
  if (!head) return null;
  const areas = await rows<AreaRow>(
    db,
    `SELECT area_id FROM place_areas WHERE place_id = ?1 AND status = 'active' ORDER BY seq ASC, area_id ASC`,
    placeId,
  );
  const points: MonitoringPoint[] = [];
  for (const area of areas) {
    const found = await rows<PointRow>(
      db,
      `SELECT point_id, label, lat, lng, heading_deg, shot_types_json, reference_observation_ids_json
         FROM monitoring_points
        WHERE area_id = ?1 AND status = 'active'
        ORDER BY seq ASC, point_id ASC`,
      area.area_id,
    );
    for (const row of found) {
      points.push({
        id: String(row.point_id),
        seq: points.length + 1,
        label: String(row.label ?? ""),
        lat: finiteOrNull(row.lat),
        lng: finiteOrNull(row.lng),
        headingDeg: finiteOrNull(row.heading_deg),
        shotTypes: parseShotTypes(row.shot_types_json),
        referenceObservationIds: parseReferenceObservationIds(row.reference_observation_ids_json),
      });
    }
  }
  return {
    siteId: String(head.place_id),
    label: String(head.canonical_name ?? ""),
    allowBaselineFromFirstShot: Number(head.allow_baseline_from_first_shot ?? 0) === 1,
    points,
  };
}

export async function listMonitoringSites(db: MonitoringSiteDb | null | undefined): Promise<MonitoringSite[]> {
  if (!db) return [];
  const places = await rows<{ place_id: string }>(
    db,
    `SELECT place_id FROM place_monitoring_settings ORDER BY place_id ASC`,
  );
  const out: MonitoringSite[] = [];
  for (const place of places) {
    const site = await loadMonitoringSiteByPlaceId(db, place.place_id);
    if (site) out.push(site);
  }
  return out;
}

export async function resolveMonitoringPlaceId(db: MonitoringSiteDb | null | undefined, id: string): Promise<string | null> {
  if (!db || !id) return null;
  const direct = await rows<{ place_id: string }>(
    db,
    `SELECT place_id FROM place_monitoring_settings WHERE place_id = ?1 LIMIT 1`,
    id,
  );
  if (direct[0]?.place_id) return direct[0].place_id;
  const legacy = await rows<{ place_id: string }>(
    db,
    `SELECT place_id FROM monitoring_legacy_site_map WHERE legacy_site_id = ?1 LIMIT 1`,
    id,
  );
  return legacy[0]?.place_id ?? null;
}
