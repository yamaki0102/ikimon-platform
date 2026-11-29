import { pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";
import { loadPlaceBoundaries, type PlaceBoundaryGeometry } from "./placeBoundary";
import { SAFE_PUBLIC_FROM } from "./regionSeason";
import { boundaryBbox, loadSensitiveNames, type MonitoringDb } from "./monitoringSiteData";
import { MONITORING_FLAG, MONITORING_SITES, monitoringAccess, pointHasPosition, type MonitoringSite } from "./monitoringSites";
import { prototypeEnabledForViewer, viewerFromSession, type FeatureRolloutEnvironment, type ViewerIdentity } from "./prototype-flags";

export const MONITORING_MAP_API_PATH = "/api/v1/monitoring/map-sites";
const RECORD_LIMIT = 600;

export type MonitoringMapSite = {
  siteId: string;
  label: string;
  boundary: PlaceBoundaryGeometry | null;
  points: { id: string; seq: number; label: string; lat: number; lng: number }[];
  recordCount: number;
  recordsCapped: boolean;
};

export function monitoringMapEnabled(env: FeatureRolloutEnvironment, session: ViewerIdentity | null | undefined, now: Date = new Date()): boolean {
  const v = viewerFromSession(session);
  return prototypeEnabledForViewer(env, MONITORING_FLAG, v.principalId, v.role, now);
}

async function countMapRecords(db: MonitoringDb, boundary: PlaceBoundaryGeometry): Promise<{ count: number; capped: boolean }> {
  const box = boundaryBbox(boundary);
  if (!box) return { count: 0, capped: false };
  let found: { taxon_label: string | null; exact_lat: number | null; exact_lng: number | null }[] = [];
  try {
    found = ((await db.prepare(
      `SELECT o.taxon_label, o.exact_lat, o.exact_lng ${SAFE_PUBLIC_FROM}
         AND o.exact_lat BETWEEN ?1 AND ?2 AND o.exact_lng BETWEEN ?3 AND ?4
       ORDER BY o.observed_at DESC LIMIT ${RECORD_LIMIT}`,
    ).bind(box.south, box.north, box.west, box.east).all<{ taxon_label: string | null; exact_lat: number | null; exact_lng: number | null }>()).results ?? []);
  } catch { return { count: 0, capped: false }; }
  const sensitive = await loadSensitiveNames(db).catch(() => new Set<string>());
  let count = 0;
  for (const r of found) {
    if (typeof r.exact_lat !== "number" || typeof r.exact_lng !== "number") continue;
    if (!pointInPlaceAtlasGeometry(r.exact_lng, r.exact_lat, boundary)) continue;
    if (r.taxon_label && sensitive.has(r.taxon_label.trim().toLowerCase())) continue;
    count++;
  }
  return { count, capped: found.length >= RECORD_LIMIT };
}

export async function loadMonitoringMapSite(db: MonitoringDb | null | undefined, site: MonitoringSite): Promise<MonitoringMapSite> {
  const points = site.points.filter(pointHasPosition).map((p) => ({ id: p.id, seq: p.seq, label: p.label, lat: p.lat as number, lng: p.lng as number }));
  let boundary: PlaceBoundaryGeometry | null = null;
  if (db) { try { boundary = (await loadPlaceBoundaries(db as never, [site.siteId])).get(site.siteId) ?? null; } catch { boundary = null; } }
  const rc = db && boundary ? await countMapRecords(db, boundary) : { count: 0, capped: false };
  return { siteId: site.siteId, label: site.label, boundary, points, recordCount: rc.count, recordsCapped: rc.capped };
}

export async function handleMonitoringMapApi(
  request: Request,
  pathname: string,
  deps: { env: FeatureRolloutEnvironment; readSession: () => Promise<(ViewerIdentity & { banned?: boolean }) | null>; obsDb?: MonitoringDb | null; now?: Date },
): Promise<Response | null> {
  if (pathname !== MONITORING_MAP_API_PATH) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization" };
  const session = await deps.readSession().catch(() => null);
  if (!session || session.banned) return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers });
  const sites = MONITORING_SITES.filter((s) => monitoringAccess(deps.env, session, s.siteId, deps.now));
  if (sites.length === 0) return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers });
  const loaded = (await Promise.all(sites.map((s) => loadMonitoringMapSite(deps.obsDb, s)))).filter((s) => s.boundary || s.points.length > 0);
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ sites: loaded }), { status: 200, headers });
}
