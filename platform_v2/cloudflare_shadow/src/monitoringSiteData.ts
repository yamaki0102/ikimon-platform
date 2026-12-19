import { computeVoterOverturnRate, evaluateConfirmationRules } from "./identifyV3Domain";
import { pointInPlaceAtlasGeometry } from "./placeAtlasProfileNative";
import { loadPlaceBoundaries, placeBoundaryPolygons, type PlaceBoundaryGeometry } from "./placeBoundary";
import { SAFE_PUBLIC_FROM } from "./regionSeason";
import { pointHasPosition, type MonitoringShotType, type MonitoringSite } from "./monitoringSites";
import { publicReadmodelGateSql, publicMediaNotWithheldSql } from "./publicSafetyGate";

type Stmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } };
export type MonitoringDb = { prepare(sql: string): Stmt };

export type MonitoringPhoto = { observationId: string; url: string };
export type SitePointView = {
  id: string; seq: number; label: string; lat: number | null; lng: number | null; hasPosition: boolean;
  shotTypes: readonly MonitoringShotType[]; lastShotAt: string | null;
};
export type SiteSpecies = { name: string; firstConfirmedAt: string; evidenceId: string; locationHidden: boolean };
export type SiteChange = {
  pointId: string; seq: number; label: string; currAt: string; prevAt: string | null;
  curr: MonitoringPhoto | null; prev: MonitoringPhoto | null; sceneChanged: boolean;
};
export type SiteTimelineItem = { at: string; kind: "shot" | "confirmed"; text: string };
export type SiteVisit = { observationId: string; pointId: string; observedAt: string; photoUrl: string | null; note: string };
export type SiteData = {
  boundary: PlaceBoundaryGeometry | null;
  points: SitePointView[];
  species: SiteSpecies[];
  changes: SiteChange[];
  timeline: SiteTimelineItem[];
  visits?: SiteVisit[];
};

type RecordRow = { observation_id: string; observed_at: string; taxon_label: string | null; exact_lat: number | null; exact_lng: number | null; public_area_label?: string | null; derivative_key?: string | null };
export type ConfirmedRecord = { name: string; observationId: string; observedAt: string; areaLabel: string | null; derivativeKey: string | null; voters: number; locationHidden: boolean };
type ShotRow = { plot_id: string | null; observation_id: string; observed_at: string; overlap: string | null; lat?: number | null; lng?: number | null; derivative_key: string | null; taxon_label?: string | null };

const CHUNK = 80;
const PUBLIC_DERIVATIVE = `(SELECT a.public_derivative_key FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' AND ${publicMediaNotWithheldSql("a.observation_id")} ORDER BY a.uploaded_at DESC LIMIT 1)`;
const DERIVATIVE = `(SELECT a.public_derivative_key FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' ORDER BY a.uploaded_at DESC LIMIT 1)`;

const rows = async <T>(db: MonitoringDb, sql: string, ...binds: unknown[]): Promise<T[]> => {
  try { return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[]; } catch { return []; }
};

export const photoUrl = (key: string | null | undefined): string | null => {
  if (!key) return null;
  if (key.startsWith("derived/")) return `/derived-transform/w360/${key}`;
  if (key.startsWith("/") && !key.startsWith("//")) return key;
  return null;
};

export function boundaryBbox(geometry: PlaceBoundaryGeometry): { south: number; north: number; west: number; east: number } | null {
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
  for (const poly of placeBoundaryPolygons(geometry)) for (const ring of poly) for (const p of ring) {
    const lng = Number(p[0]), lat = Number(p[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    south = Math.min(south, lat); north = Math.max(north, lat); west = Math.min(west, lng); east = Math.max(east, lng);
  }
  return Number.isFinite(south) ? { south, north, west, east } : null;
}

export async function loadSensitiveNames(db: MonitoringDb): Promise<Set<string>> {
  const found = await rows<{ name_key: string }>(db, `SELECT t.name_key FROM gbif_sensitive_taxa t JOIN gbif_sensitive_list_versions v ON v.list_version = t.list_version AND v.status = 'active'`);
  return new Set(found.map((r) => String(r.name_key).trim().toLowerCase()));
}

export async function loadConfirmedRecords(db: MonitoringDb, geometry: PlaceBoundaryGeometry, now: Date): Promise<ConfirmedRecord[]> {
  const box = boundaryBbox(geometry);
  if (!box) return [];
  const candidates = (await rows<RecordRow>(
    db,
    `SELECT o.observation_id, o.observed_at, o.taxon_label, o.exact_lat, o.exact_lng, o.public_area_label, ${PUBLIC_DERIVATIVE} AS derivative_key ${SAFE_PUBLIC_FROM}
       AND o.exact_lat BETWEEN ?1 AND ?2 AND o.exact_lng BETWEEN ?3 AND ?4
     ORDER BY o.observed_at ASC LIMIT 600`,
    box.south, box.north, box.west, box.east,
  )).filter((r) => typeof r.exact_lat === "number" && typeof r.exact_lng === "number" && pointInPlaceAtlasGeometry(r.exact_lng, r.exact_lat, geometry));
  if (candidates.length === 0) return [];

  const ids = candidates.map((r) => r.observation_id);
  const votes = new Map<string, { actorUserId: string; proposedName: string }[]>();
  const disputes = new Map<string, number>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const marks = part.map(() => "?").join(",");
    for (const v of await rows<{ occurrence_id: string; actor_user_id: string; proposed_name: string }>(
      db, `SELECT occurrence_id, actor_user_id, proposed_name FROM observation_identifications WHERE occurrence_id IN (${marks}) AND is_current = 1`, ...part)) {
      const list = votes.get(v.occurrence_id) ?? [];
      list.push({ actorUserId: v.actor_user_id, proposedName: v.proposed_name });
      votes.set(v.occurrence_id, list);
    }
    for (const d of await rows<{ occurrence_id: string }>(
      db, `SELECT occurrence_id FROM observation_identification_disputes WHERE occurrence_id IN (${marks}) AND status = 'open'`, ...part)) {
      disputes.set(d.occurrence_id, (disputes.get(d.occurrence_id) ?? 0) + 1);
    }
  }

  const sensitive = await loadSensitiveNames(db);
  const out: ConfirmedRecord[] = [];
  for (const r of candidates) {
    const vs = votes.get(r.observation_id) ?? [];
    if (vs.length === 0) continue;
    if ((disputes.get(r.observation_id) ?? 0) > 0) continue;
    const counts = new Map<string, number>();
    for (const v of vs) counts.set(v.proposedName, (counts.get(v.proposedName) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!top) continue;
    const verdict = evaluateConfirmationRules({
      targetTaxon: top,
      targetRank: "species",
      observedAt: r.observed_at,
      nowMs: now.getTime(),
      votes: vs.map((v) => ({ actorUserId: v.actorUserId, proposedName: v.proposedName, activeDays: 30, overturnRate: computeVoterOverturnRate([]), hasScopedAuthority: false })),
      objections: [],
      lat: r.exact_lat,
      lng: r.exact_lng,
    });
    if (verdict.statusWord !== "確認済み" || !verdict.tier3ExportAllowed) continue;
    out.push({ name: top, observationId: r.observation_id, observedAt: r.observed_at, areaLabel: r.public_area_label ?? null, derivativeKey: r.derivative_key ?? null, voters: counts.get(top) ?? 0, locationHidden: sensitive.has(top.trim().toLowerCase()) });
  }
  return out;
}

async function loadConfirmedSpecies(db: MonitoringDb, geometry: PlaceBoundaryGeometry, now: Date): Promise<SiteSpecies[]> {
  const species = new Map<string, SiteSpecies>();
  for (const r of await loadConfirmedRecords(db, geometry, now)) {
    if (!species.has(r.name)) species.set(r.name, { name: r.name, firstConfirmedAt: r.observedAt, evidenceId: r.observationId, locationHidden: r.locationHidden });
  }
  return [...species.values()].sort((a, b) => (a.firstConfirmedAt < b.firstConfirmedAt ? 1 : a.firstConfirmedAt > b.firstConfirmedAt ? -1 : 0));
}

async function loadShots(db: MonitoringDb, siteId: string): Promise<ShotRow[]> {
  return rows<ShotRow>(
    db,
    `SELECT c.plot_id, o.observation_id, o.observed_at,
            json_extract(c.source_payload_json, '$.monitoring.overlap') AS overlap,
            o.taxon_label AS taxon_label,
            o.exact_lat AS lat, o.exact_lng AS lng, ${DERIVATIVE} AS derivative_key
       FROM civic_observation_contexts c JOIN observations o ON o.observation_id = c.visit_id
      WHERE c.field_id = ?1 AND json_extract(c.source_payload_json, '$.monitoring.v') = 1
        AND ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
        AND c.risk_lane = 'normal' AND c.audience_scope = 'public' AND c.public_precision IN ('municipality', 'mesh')
        AND NOT EXISTS (SELECT 1 FROM observation_data_rights rights WHERE rights.visit_id = o.observation_id AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active')
      ORDER BY o.observed_at DESC LIMIT 200`,
    siteId,
  );
}

export function buildChanges(site: MonitoringSite, shots: readonly ShotRow[], used: Set<string>): SiteChange[] {
  const out: SiteChange[] = [];
  const seen = new Set<string>();
  const pick = (s: ShotRow | undefined): MonitoringPhoto | null => {
    const url = photoUrl(s?.derivative_key);
    if (!s || !url || used.has(url)) return null;
    used.add(url);
    return { observationId: s.observation_id, url };
  };
  for (const s of shots) {
    if (!s.plot_id || seen.has(s.plot_id)) continue;
    seen.add(s.plot_id);
    const point = site.points.find((p) => p.id === s.plot_id);
    if (!point) continue;
    const history = shots.filter((x) => x.plot_id === s.plot_id);
    const prev = history[1];
    out.push({
      pointId: point.id, seq: point.seq, label: point.label, currAt: s.observed_at, prevAt: prev?.observed_at ?? null,
      curr: pick(s), prev: pick(prev), sceneChanged: s.overlap === "scene_changed",
    });
    if (out.length >= 3) break;
  }
  return out;
}

export async function loadSiteData(db: MonitoringDb | null | undefined, site: MonitoringSite, now: Date = new Date()): Promise<SiteData> {
  const empty: SiteData = {
    boundary: null,
    points: site.points.map((p) => ({ id: p.id, seq: p.seq, label: p.label, lat: pointHasPosition(p) ? p.lat : null, lng: pointHasPosition(p) ? p.lng : null, hasPosition: pointHasPosition(p), shotTypes: p.shotTypes, lastShotAt: null })),
    species: [], changes: [], timeline: [], visits: [],
  };
  if (!db) return empty;
  let boundary: PlaceBoundaryGeometry | null = null;
  try { boundary = (await loadPlaceBoundaries(db as never, [site.siteId])).get(site.siteId) ?? null; } catch { boundary = null; }
  const [species, shots] = await Promise.all([boundary ? loadConfirmedSpecies(db, boundary, now) : Promise.resolve([]), loadShots(db, site.siteId)]);
  const lastByPoint = new Map<string, string>();
  const baselineByPoint = new Map<string, { lat: number; lng: number }>();
  for (const s of shots) {
    if (s.plot_id && !lastByPoint.has(s.plot_id)) lastByPoint.set(s.plot_id, s.observed_at);
  }
  if (site.allowBaselineFromFirstShot) {
    for (let i = shots.length - 1; i >= 0; i -= 1) {
      const s = shots[i]!;
      if (s.plot_id && !baselineByPoint.has(s.plot_id) && typeof s.lat === "number" && Number.isFinite(s.lat) && typeof s.lng === "number" && Number.isFinite(s.lng)) {
        baselineByPoint.set(s.plot_id, { lat: s.lat, lng: s.lng });
      }
    }
  }
  const timeline: SiteTimelineItem[] = [
    ...shots.map((s): SiteTimelineItem => ({ at: s.observed_at, kind: "shot", text: `${site.points.find((p) => p.id === s.plot_id)?.label ?? ""}` })),
    ...species.map((s): SiteTimelineItem => ({ at: s.firstConfirmedAt, kind: "confirmed", text: s.name })),
  ].filter((t) => t.text !== "").sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 20);
  return {
    boundary,
    points: empty.points.map((p) => {
      const base = !p.hasPosition ? baselineByPoint.get(p.id) : undefined;
      return {
        ...p,
        ...(base ? { lat: base.lat, lng: base.lng, hasPosition: true } : {}),
        lastShotAt: lastByPoint.get(p.id) ?? null,
      };
    }),
    species,
    changes: buildChanges(site, shots, new Set<string>()),
    timeline,
    visits: shots
      .filter((s) => s.plot_id && site.points.some((p) => p.id === s.plot_id))
      .slice()
      .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at) || String(b.observation_id).localeCompare(String(a.observation_id)))
      .map((s) => ({
        observationId: s.observation_id,
        pointId: s.plot_id!,
        observedAt: s.observed_at,
        photoUrl: photoUrl(s.derivative_key),
        note: typeof s.taxon_label === "string" ? s.taxon_label.trim() : "",
      })),
  };
}
