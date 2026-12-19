import type { Env } from "./core/env";
import { PLACE_ATLAS_DEFAULT_MIN_PUBLIC_RECORDS } from "../../src/services/placeAtlasContract";
import { HIDDEN_CATEGORY, classifyPlace, isPlaceCategoryId, placeCategoryDef, type PlaceCategoryId } from "./placeCategories";
import { parsePlaceBoundaryGeometry, placeBoundaryPolygons, type PlaceBoundaryGeometry } from "./placeBoundary";
import { listD1PublicPlaceChildren } from "./placeRegistryD1";
import { monitoringFlagAllows, pointHasPosition } from "./monitoringSites";
import { loadMonitoringSiteByPlaceId } from "./monitoringSiteStore";
import { loadSiteData } from "./monitoringSiteData";
import type { ViewerIdentity } from "./prototype-flags";
import { loadNewCandidates } from "./zukanMapPlaceSummary";

export type PlaceV4SeasonKey = "spring" | "summer" | "autumn" | "winter";
export type PlaceV4Season = { key: PlaceV4SeasonKey; label: string; count: number };
export type PlaceV4Counts = { total: number; seasons: PlaceV4Season[]; latestDate: string | null };
export type PlaceV4Row = { id: string; observedAt: string };
export type PlaceV4Category = { id: PlaceCategoryId; label: string };
export type PlaceV4Child = { placeId: string; name: string; categoryLabel: string | null };
export type PlaceV4LatLng = { lat: number; lng: number };
export type PlaceV4Facility = { kind: string; group: string; label: string; count: number | null; note: string | null };
export type PlaceV4Parking = {
  index: number;
  label: string;
  capacity: number | null;
  point: PlaceV4LatLng | null;
  area: PlaceBoundaryGeometry | null;
  note: string | null;
  googleHref: string | null;
  appleHref: string | null;
};
export type PlaceV4FixedPoint = { seq: number; label: string; lat: number; lng: number };
export type PlaceV4ExternalMap = { googleHref: string; appleHref: string };
export type PlaceV4Data = {
  counts: PlaceV4Counts | null;
  membershipReviewCount?: number | null;
  category: PlaceV4Category | null;
  children: PlaceV4Child[];
  facilities: PlaceV4Facility[];
  parking: PlaceV4Parking[];
  fixedPoints: PlaceV4FixedPoint[];
  siteHref: string | null;
  externalMap: PlaceV4ExternalMap | null;
  access: string | null;
};

export const PLACE_V4_FACILITY_GROUPS: ReadonlyArray<{ id: string; label: string; items: ReadonlyArray<{ kind: string; label: string }> }> = [
  { id: "play", label: "遊ぶ", items: [{ kind: "jungle_gym", label: "ジャングルジム" }, { kind: "slide", label: "すべり台" }, { kind: "swing", label: "ブランコ" }, { kind: "sandbox", label: "砂場" }, { kind: "horizontal_bar", label: "鉄棒" }, { kind: "play_other", label: "その他の遊具" }] },
  { id: "rest", label: "休む", items: [{ kind: "bench", label: "ベンチ" }, { kind: "gazebo", label: "東屋" }, { kind: "lawn", label: "芝生の広場" }, { kind: "shade", label: "木陰の休める場所" }] },
  { id: "water", label: "水と衛生", items: [{ kind: "drinking_fountain", label: "水飲み場" }, { kind: "toilet", label: "トイレ" }, { kind: "handwash", label: "手洗い場" }] },
  { id: "vehicle", label: "車と自転車", items: [{ kind: "parking", label: "駐車場" }, { kind: "bicycle_parking", label: "駐輪場" }] },
  { id: "guide", label: "案内と安全", items: [{ kind: "signboard", label: "案内板" }, { kind: "aed", label: "AED" }] },
  { id: "shop", label: "食べる・買う", items: [{ kind: "vending_machine", label: "自動販売機" }, { kind: "kiosk", label: "売店" }] },
];

const FACILITY_BY_KIND = new Map(PLACE_V4_FACILITY_GROUPS.flatMap((g) => g.items.map((i) => [i.kind, { group: g.id, label: i.label }] as const)));
const FACILITY_CONFIRMED = ["confirmed", "available", "verified"];
const SEASON_ORDER: ReadonlyArray<{ key: PlaceV4SeasonKey; label: string; months: readonly number[] }> = [
  { key: "spring", label: "春", months: [3, 4, 5] },
  { key: "summer", label: "夏", months: [6, 7, 8] },
  { key: "autumn", label: "秋", months: [9, 10, 11] },
  { key: "winter", label: "冬", months: [12, 1, 2] },
];
const IMPORT_ROW_LIMIT = 5000;

type Db = Env["OBS_DB"];

function jstMonth(value: string): number | null {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 9 * 3600_000).getUTCMonth() + 1;
}

export function summarizePlaceV4Counts(rows: readonly PlaceV4Row[], minRecords: number = PLACE_ATLAS_DEFAULT_MIN_PUBLIC_RECORDS): PlaceV4Counts | null {
  const byId = new Map<string, string>();
  for (const row of rows) {
    if (!row.id) continue;
    const previous = byId.get(row.id);
    if (previous === undefined || (row.observedAt && row.observedAt > previous)) byId.set(row.id, row.observedAt ?? "");
  }
  if (byId.size < minRecords) return null;
  const perSeason = new Map<PlaceV4SeasonKey, number>();
  let latest: string | null = null;
  let latestMs = -Infinity;
  for (const observedAt of byId.values()) {
    const ms = Date.parse(observedAt);
    if (!Number.isFinite(ms)) continue;
    if (ms > latestMs) { latestMs = ms; latest = new Date(ms).toISOString(); }
    const month = jstMonth(observedAt);
    const season = SEASON_ORDER.find((s) => month !== null && s.months.includes(month));
    if (season) perSeason.set(season.key, (perSeason.get(season.key) ?? 0) + 1);
  }
  return {
    total: byId.size,
    seasons: SEASON_ORDER.filter((s) => (perSeason.get(s.key) ?? 0) > 0).map((s) => ({ key: s.key, label: s.label, count: perSeason.get(s.key) ?? 0 })),
    latestDate: latest,
  };
}

async function loadImportRows(db: Db, placeId: string): Promise<PlaceV4Row[]> {
  try {
    const res = await db.prepare(
      `SELECT DISTINCT m.record_id AS id, COALESCE(v.observed_at, '') AS observed_at
         FROM record_place_memberships m
         JOIN production_import_visits v ON v.visit_id = m.record_id
         JOIN observation_data_rights rights ON rights.visit_id = v.visit_id
        WHERE m.place_id = ?
          AND m.public_precision = 'place'
          AND m.membership_state = 'confirmed'
          AND m.removed_at IS NULL
          AND COALESCE(v.public_visibility, 'private') = 'public'
          AND rights.withdrawal_status = 'active'
          AND rights.record_consent IN ('public_summary', 'external_export')
        LIMIT ${IMPORT_ROW_LIMIT}`,
    ).bind(placeId).all<{ id: string; observed_at: string }>();
    return (res.results ?? []).map((r) => ({ id: String(r.id), observedAt: String(r.observed_at ?? "") }));
  } catch {
    return [];
  }
}

export async function loadPlaceV4Counts(db: Db, placeId: string): Promise<PlaceV4Counts | null> {
  const [imported, fresh] = await Promise.all([loadImportRows(db, placeId), loadNewCandidates(db, placeId)]);
  return summarizePlaceV4Counts([...imported, ...fresh.map((c) => ({ id: c.id, observedAt: c.observedAt }))]);
}

const validLatLng = (lat: unknown, lng: unknown): boolean =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const coordText = (lat: number, lng: number): string => `${Number(lat.toFixed(6))},${Number(lng.toFixed(6))}`;

export function externalMapLinks(target: { lat?: number | null; lng?: number | null; name?: string | null; address?: string | null }): PlaceV4ExternalMap | null {
  let query = "";
  if (validLatLng(target.lat, target.lng)) query = coordText(target.lat as number, target.lng as number);
  else {
    const address = (target.address ?? "").trim();
    if (!address) return null;
    query = [(target.name ?? "").trim(), address].filter(Boolean).join(" ");
  }
  const q = encodeURIComponent(query);
  return { googleHref: `https://www.google.com/maps/search/?api=1&query=${q}`, appleHref: `https://maps.apple.com/?q=${q}` };
}

export function placeV4GeometryBbox(geometry: PlaceBoundaryGeometry): [number, number, number, number] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const ring of placeBoundaryPolygons(geometry).flat()) for (const p of ring) {
    const lng = p[0], lat = p[1];
    if (lng === undefined || lat === undefined) continue;
    if (lng < w) w = lng;
    if (lng > e) e = lng;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return Number.isFinite(w) && Number.isFinite(s) ? [w, s, e, n] : null;
}

export function placeV4GeometryCenter(geometry: PlaceBoundaryGeometry): PlaceV4LatLng | null {
  const box = placeV4GeometryBbox(geometry);
  return box ? { lat: (box[1] + box[3]) / 2, lng: (box[0] + box[2]) / 2 } : null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "";
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < 100000 ? Math.floor(value) : null;
}

function parseDetails(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string") return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export type PlaceV4FacilityRow = { facility_kind: string; label: string | null; details_json: string | null };

export function buildPlaceV4Facilities(
  rows: readonly PlaceV4FacilityRow[],
  context: { address: string; boundary: PlaceBoundaryGeometry | null; exposeLocation: boolean },
): { facilities: PlaceV4Facility[]; parking: PlaceV4Parking[]; access: string | null } {
  const facilities: PlaceV4Facility[] = [];
  const parking: PlaceV4Parking[] = [];
  let access: string | null = null;
  const placeBox = context.boundary ? placeV4GeometryBbox(context.boundary) : null;
  for (const row of rows) {
    if (row.facility_kind === "access_scope") {
      const text = cleanText(row.label, 80) || cleanText(parseDetails(row.details_json).note, 80);
      if (text && !access) access = text;
      continue;
    }
    const known = FACILITY_BY_KIND.get(row.facility_kind);
    const label = known?.label ?? (row.facility_kind === "other" ? cleanText(row.label, 40) : "");
    if (!label) continue;
    const details = parseDetails(row.details_json);
    if (row.facility_kind === "parking") {
      const lots: Array<Record<string, unknown>> = Array.isArray(details.lots)
        ? (details.lots as unknown[]).filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x))
        : [details];
      for (const lot of lots) {
        const rawPoint = (lot.point ?? {}) as { lat?: unknown; lng?: unknown };
        let point: PlaceV4LatLng | null = context.exposeLocation && validLatLng(rawPoint.lat, rawPoint.lng)
          ? { lat: rawPoint.lat as number, lng: rawPoint.lng as number }
          : null;
        const area = context.exposeLocation ? parsePlaceBoundaryGeometry(lot.polygon) : null;
        if (!point && area) point = placeV4GeometryCenter(area);
        const outside = point && placeBox ? point.lng < placeBox[0] || point.lng > placeBox[2] || point.lat < placeBox[1] || point.lat > placeBox[3] : false;
        const index = parking.length + 1;
        const lotName = cleanText(lot.name, 40) || `駐車場${index}`;
        const links = context.exposeLocation
          ? externalMapLinks(point ? { lat: point.lat, lng: point.lng } : { name: lotName, address: context.address })
          : null;
        parking.push({
          index,
          label: lotName,
          capacity: positiveInt(lot.capacity),
          point,
          area,
          note: cleanText(lot.note, 80) || (outside ? "場所から少し離れています" : null),
          googleHref: links?.googleHref ?? null,
          appleHref: links?.appleHref ?? null,
        });
      }
      continue;
    }
    facilities.push({ kind: row.facility_kind, group: known?.group ?? "other", label, count: positiveInt(details.count), note: cleanText(details.note, 80) || null });
  }
  return { facilities, parking, access };
}

async function loadFacilityRows(db: Db, placeId: string): Promise<PlaceV4FacilityRow[]> {
  try {
    const marks = FACILITY_CONFIRMED.map(() => "?").join(",");
    const res = await db.prepare(
      `SELECT pf.facility_kind, pf.label, pf.details_json
         FROM place_facilities pf
         JOIN place_source_references ps ON ps.source_reference_id = pf.source_reference_id
        WHERE pf.place_id = ?
          AND pf.valid_to IS NULL
          AND pf.availability_status IN (${marks})
        ORDER BY pf.facility_kind, pf.place_facility_id
        LIMIT 100`,
    ).bind(placeId, ...FACILITY_CONFIRMED).all<PlaceV4FacilityRow>();
    return res.results ?? [];
  } catch {
    return [];
  }
}

async function loadCategories(db: Db, placeIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (placeIds.length === 0) return out;
  try {
    const res = await db.prepare(
      `SELECT place_id, primary_category FROM place_category_assignments WHERE status = 'confirmed' AND place_id IN (${placeIds.map(() => "?").join(",")})`,
    ).bind(...placeIds).all<{ place_id: string; primary_category: string }>();
    for (const row of res.results ?? []) out.set(row.place_id, row.primary_category);
  } catch {
    return out;
  }
  return out;
}

function resolveCategory(stored: string | undefined, name: string, kind: string): PlaceV4Category | null | "hidden" {
  const id: string | null = stored ?? classifyPlace({ canonical_name: name, place_kind: kind })?.primary ?? null;
  if (id === HIDDEN_CATEGORY) return "hidden";
  if (!id || !isPlaceCategoryId(id)) return null;
  return { id, label: placeCategoryDef(id).label };
}

async function loadMembershipReviewCount(db: Db, placeId: string, session: ViewerIdentity | null | undefined): Promise<number | null> {
  if (!session?.userId || session.banned) return null;
  try {
    const row = await db.prepare(
      `SELECT (
         SELECT COUNT(*) FROM record_place_memberships
          WHERE place_id = ? AND reviewed_state = 'unreviewed' AND removed_at IS NULL
       ) AS count
         FROM field_managers
        WHERE field_id = ? AND user_id = ?
          AND role IN ('owner', 'steward') AND (expires_at IS NULL OR expires_at > ?)
        LIMIT 1`,
    ).bind(placeId, placeId, session.userId, new Date().toISOString()).first<{ count: number }>();
    return row?.count ?? null;
  } catch {
    return null;
  }
}

export async function loadPlaceV4Data(input: {
  env: Pick<Env, "OBS_DB" | "ZUKAN_FEATURE_ROLLOUTS">;
  placeId: string;
  name: string;
  placeKind: string;
  locality: string;
  boundary: PlaceBoundaryGeometry | null;
  exposeLocation: boolean;
  suppressed: boolean;
  session: ViewerIdentity | null | undefined;
  lang: string;
}): Promise<PlaceV4Data> {
  const db = input.env.OBS_DB;
  const [counts, facilityRows, childResults, membershipReviewCount] = await Promise.all([
    input.suppressed ? Promise.resolve(null) : loadPlaceV4Counts(db, input.placeId),
    loadFacilityRows(db, input.placeId),
    listD1PublicPlaceChildren({ db, parentPlaceId: input.placeId, limit: 20 }).catch(() => []),
    loadMembershipReviewCount(db, input.placeId, input.session),
  ]);
  const childList = childResults.filter((c, i, all) => c.canonicalPlaceId !== input.placeId && all.findIndex((x) => x.canonicalPlaceId === c.canonicalPlaceId) === i);
  const stored = await loadCategories(db, [input.placeId, ...childList.map((c) => c.canonicalPlaceId)]);
  const own = resolveCategory(stored.get(input.placeId), input.name, input.placeKind);
  const children: PlaceV4Child[] = [];
  for (const child of childList) {
    const category = resolveCategory(stored.get(child.canonicalPlaceId), child.canonicalName, child.placeKind);
    if (category === "hidden") continue;
    children.push({ placeId: child.canonicalPlaceId, name: child.canonicalName, categoryLabel: category?.label ?? null });
  }
  const { facilities, parking, access } = buildPlaceV4Facilities(facilityRows, { address: input.locality, boundary: input.boundary, exposeLocation: input.exposeLocation });
  const center = input.boundary ? placeV4GeometryCenter(input.boundary) : null;
  const externalMap = input.exposeLocation
    ? externalMapLinks(center ? { lat: center.lat, lng: center.lng } : { name: input.name, address: input.locality })
    : null;
  const site = input.exposeLocation && monitoringFlagAllows(input.env, input.session)
    ? await loadMonitoringSiteByPlaceId(db, input.placeId)
    : null;
  const siteData = site ? await loadSiteData(db, site, new Date()).catch(() => null) : null;
  const registeredIds = new Set(
    (site && siteData ? siteData.points : [])
      .filter((p) => {
        if (!p.hasPosition || p.lat == null || p.lng == null) return false;
        if (p.lastShotAt) return true;
        const meta = site?.points.find((mp) => mp.id === p.id);
        return Object.values(meta?.referenceObservationIds ?? {}).some((id) => typeof id === "string" && id.trim() !== "");
      })
      .map((p) => p.id),
  );
  const fixedPoints = site
    ? site.points.filter((p) => pointHasPosition(p) && (registeredIds.has(p.id) || Object.values(p.referenceObservationIds).some((id) => typeof id === "string" && id.trim() !== ""))).map((p) => ({ seq: p.seq, label: p.label, lat: p.lat as number, lng: p.lng as number }))
    : [];
  return {
    counts,
    membershipReviewCount,
    category: own === "hidden" ? null : own,
    children,
    facilities,
    parking,
    fixedPoints,
    siteHref: site ? `/${input.lang}/sites/${encodeURIComponent(site.siteId)}` : null,
    externalMap,
    access,
  };
}
