import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";

export type PlaceBoundaryGeometry =
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };

const MAX_POINTS = 4000;
const MAX_IDS = 50;

function validRing(ring: unknown): ring is number[][] {
  return Array.isArray(ring) && ring.length >= 4 && ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
}

export function parsePlaceBoundaryGeometry(raw: unknown): PlaceBoundaryGeometry | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!value || typeof value !== "object") return null;
  const g = value as { type?: unknown; coordinates?: unknown };
  let count = 0;
  if (g.type === "Polygon" && Array.isArray(g.coordinates) && g.coordinates.length > 0 && g.coordinates.every(validRing)) {
    for (const r of g.coordinates as number[][][]) count += r.length;
    return count <= MAX_POINTS ? { type: "Polygon", coordinates: g.coordinates as number[][][] } : null;
  }
  if (g.type === "MultiPolygon" && Array.isArray(g.coordinates) && g.coordinates.length > 0
    && g.coordinates.every((poly) => Array.isArray(poly) && poly.length > 0 && poly.every(validRing))) {
    for (const poly of g.coordinates as number[][][][]) for (const r of poly) count += r.length;
    return count <= MAX_POINTS ? { type: "MultiPolygon", coordinates: g.coordinates as number[][][][] } : null;
  }
  return null;
}

export type PlaceBoundarySource = {
  sourceType: string | null;
  precisionKind: string | null;
  origin: "registered" | "import";
};

export type PlaceBoundaryEntry = { geometry: PlaceBoundaryGeometry; source: PlaceBoundarySource };

export async function loadPlaceBoundaryEntries(db: Env["OBS_DB"], placeIds: string[], options?: { excludeProvisional?: boolean }): Promise<Map<string, PlaceBoundaryEntry>> {
  const out = new Map<string, PlaceBoundaryEntry>();
  const ids = Array.from(new Set(placeIds.filter((id) => typeof id === "string" && id.length > 0))).slice(0, MAX_IDS);
  if (ids.length === 0) return out;
  try {
    const marks0 = ids.map(() => "?").join(",");
    const provisionalClause = options?.excludeProvisional ? " AND boundary_kind <> 'provisional'" : "";
    const canon = await db.prepare(
      `SELECT place_id, boundary_geojson, source_type, precision_kind
         FROM place_boundaries
        WHERE place_id IN (${marks0}) AND valid_to IS NULL AND superseded_by_boundary_id IS NULL
          AND geometry_kind IN ('Polygon','MultiPolygon')${provisionalClause}
        ORDER BY is_primary DESC, COALESCE(confidence, 0) DESC, boundary_version DESC, boundary_id`,
    ).bind(...ids).all<{ place_id: string; boundary_geojson: string; source_type: string | null; precision_kind: string | null }>();
    for (const row of canon.results ?? []) {
      if (out.has(row.place_id)) continue;
      const geometry = parsePlaceBoundaryGeometry(row.boundary_geojson);
      if (geometry) out.set(row.place_id, { geometry, source: { sourceType: row.source_type ?? null, precisionKind: row.precision_kind ?? null, origin: "registered" } });
    }
  } catch (error) {
    if (!/no such table|no such column|place_boundaries/i.test(String(error))) throw error;
  }
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length === 0) return out;
  const marks = rest.map(() => "?").join(",");
  try {
    const rows = await db.prepare(
      `SELECT field_id, entity_key, geometry_json
         FROM production_import_area_polygon_readmodel
        WHERE entity_key IN (${marks}) OR field_id IN (${marks})`,
    ).bind(...rest, ...rest).all<{ field_id: string; entity_key: string | null; geometry_json: string }>();
    for (const row of rows.results ?? []) {
      const geometry = parsePlaceBoundaryGeometry(row.geometry_json);
      if (!geometry) continue;
      for (const key of [row.entity_key, row.field_id]) {
        if (key && rest.includes(key) && !out.has(key)) out.set(key, { geometry, source: { sourceType: null, precisionKind: null, origin: "import" } });
      }
    }
  } catch (error) {
    if (/no such table|no such column|production_import_area_polygon_readmodel/i.test(String(error))) return out;
    throw error;
  }
  return out;
}

export async function loadPlaceBoundaries(db: Env["OBS_DB"], placeIds: string[], options?: { excludeProvisional?: boolean }): Promise<Map<string, PlaceBoundaryGeometry>> {
  const entries = await loadPlaceBoundaryEntries(db, placeIds, options);
  return new Map([...entries].map(([id, entry]) => [id, entry.geometry]));
}

const BOUNDARY_SOURCE_LABELS_JA: Readonly<Record<string, string>> = {
  applicant_workbook_image_digitization: "申請資料の図面から起こした境界",
  record_extent_redraw: "記録の広がりをもとに描き直した境界",
  osm: "OpenStreetMap の境界データ",
  osm_node: "OpenStreetMap の境界データ",
  moe_30by30: "環境省「自然共生サイト」の公開データによる境界",
  hamamatsu_cultural_property: "浜松市の文化財の公開データによる境界",
  shizuoka_cultural_property: "静岡県の文化財の公開データによる境界",
};

const BOUNDARY_SOURCE_LABELS_EN: Readonly<Record<string, string>> = {
  applicant_workbook_image_digitization: "Boundary traced from application documents",
  record_extent_redraw: "Boundary redrawn from the spread of records",
  osm: "Boundary data from OpenStreetMap",
  osm_node: "Boundary data from OpenStreetMap",
  moe_30by30: "Boundary from the Ministry of the Environment's nature symbiosis site data",
  hamamatsu_cultural_property: "Boundary from Hamamatsu City's cultural property data",
  shizuoka_cultural_property: "Boundary from Shizuoka Prefecture's cultural property data",
};

export function placeBoundarySourceLine(source: PlaceBoundarySource | null | undefined, lang: string): string {
  if (!source) return "";
  const ja = lang === "ja";
  const base = source.origin === "import"
    ? (ja ? "オープンデータから自動生成した境界" : "Boundary generated automatically from open data")
    : (ja ? BOUNDARY_SOURCE_LABELS_JA[source.sourceType ?? ""] : BOUNDARY_SOURCE_LABELS_EN[source.sourceType ?? ""]) ?? "";
  if (!base) return "";
  const precision = source.precisionKind === "exact"
    ? (ja ? "輪郭は精密です。" : "The outline is precise.")
    : source.precisionKind === "approximate"
      ? (ja ? "輪郭はおおよそのものです。" : "The outline is approximate.")
      : "";
  return ja ? `出どころ：${base}。${precision}` : `Source: ${base}. ${precision}`.trim();
}

export function placeBoundaryPolygons(geometry: PlaceBoundaryGeometry): number[][][][] {
  return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
}

export function renderPlaceBoundarySection(geometry: PlaceBoundaryGeometry | null | undefined, lang: string, name: string, source?: PlaceBoundarySource | null): string {
  if (!geometry) return "";
  const polys = placeBoundaryPolygons(geometry);
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const poly of polys) for (const ring of poly) for (const [lng, lat] of ring) {
    if (lng === undefined || lat === undefined) continue;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return "";
  const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const w = Math.max((maxLng - minLng) * kx, 1e-9);
  const h = Math.max(maxLat - minLat, 1e-9);
  const box = 300;
  const scale = box / Math.max(w, h);
  const pad = 12;
  const vw = Math.round(w * scale + pad * 2);
  const vh = Math.round(h * scale + pad * 2);
  const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
  const d = polys.map((poly) => poly.map((ring) =>
    "M" + ring
      .filter((pt): pt is [number, number] => pt[0] !== undefined && pt[1] !== undefined)
      .map(([lng, lat]) => `${fmt(pad + (lng - minLng) * kx * scale)} ${fmt(pad + (maxLat - lat) * scale)}`)
      .join("L") + "Z",
  ).join("")).join("");
  const widthM = w * 111319.49;
  const heightM = h * 111132.92;
  let areaM2 = 0;
  for (const poly of polys) {
    poly.forEach((ring, ringIndex) => {
      let sum = 0;
      const pts = ring.filter((pt): pt is [number, number] => pt[0] !== undefined && pt[1] !== undefined);
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]!;
        const [x2, y2] = pts[(i + 1) % pts.length]!;
        sum += (x1 * kx * 111319.49) * (y2 * 111132.92) - (x2 * kx * 111319.49) * (y1 * 111132.92);
      }
      areaM2 += (ringIndex === 0 ? Math.abs(sum / 2) : -Math.abs(sum / 2));
    });
  }
  const roundDist = (m: number): string => (m >= 100 ? String(Math.round(m / 10) * 10) : String(Math.round(m)));
  const areaLabel = areaM2 >= 10000
    ? `${(areaM2 / 10000).toFixed(1)} ha`
    : `${Math.round(areaM2 / 10) * 10} m²`;
  const ja = lang === "ja";
  const title = ja ? "この場所の範囲" : "Area of this place";
  const label = `${title}: ${name}`;
  const caption = ja
    ? `東西 約${roundDist(widthM)}m × 南北 約${roundDist(heightM)}m・面積 約${areaLabel}。この輪郭の内側が、この場所の範囲です。`
    : `About ${roundDist(widthM)} m east-west by ${roundDist(heightM)} m north-south, area about ${areaLabel}. The outline is the area of this place.`;
  const north = `<g aria-hidden="true"><path d="M${vw - 22} 26 L${vw - 16} 12 L${vw - 10} 26 L${vw - 16} 21 Z" fill="#55615a"/><text x="${vw - 16}" y="38" text-anchor="middle" font-size="9" fill="#55615a">N</text></g>`;
  return `<section class="pbd" data-place-boundary aria-label="${escapeHtml(title)}"><style>.pbd{margin:24px 20px 0;padding:16px;border:1px solid #dde2dc;border-radius:16px;background:#fff;max-width:1080px;box-sizing:border-box}@media(min-width:1160px){.pbd{margin-left:auto;margin-right:auto}}.pbd h2{margin:0 0 10px;font-size:1.125rem;line-height:1.5}.pbd svg{display:block;width:100%;max-width:420px;max-height:320px;height:auto;margin:0 auto;background:#f3f6f2;border-radius:12px}.pbd-cap{margin:10px auto 0;max-width:420px;font-size:.875rem;line-height:1.6;color:#55615a}</style><h2>${escapeHtml(title)}</h2><svg viewBox="0 0 ${vw} ${vh}" role="img" aria-label="${escapeHtml(label)}"><path d="${d}" fill="#143f2e" fill-opacity="0.08" stroke="#143f2e" stroke-width="2" stroke-linejoin="round" fill-rule="evenodd"/>${north}</svg><p class="pbd-cap">${escapeHtml(caption)}</p>${placeBoundarySourceLine(source, lang) ? `<p class="pbd-cap">${escapeHtml(placeBoundarySourceLine(source, lang))}</p>` : ""}</section>`;
}

export type PlaceMapV4Input = {
  geometry: PlaceBoundaryGeometry | null | undefined;
  points: ReadonlyArray<{ lat: number; lng: number; label: string }>;
  parking: ReadonlyArray<{ lat: number; lng: number; label: string; area?: PlaceBoundaryGeometry | null }>;
  ariaLabel: string;
};

export function renderPlaceMapV4Svg(input: PlaceMapV4Input): string {
  const polys = input.geometry ? placeBoundaryPolygons(input.geometry) : [];
  const areas = input.parking.map((p) => (p.area ? placeBoundaryPolygons(p.area) : []));
  const coords: Array<[number, number]> = [];
  for (const poly of [...polys, ...areas.flat()]) for (const ring of poly) for (const pt of ring) if (pt[0] !== undefined && pt[1] !== undefined) coords.push([pt[0], pt[1]]);
  for (const p of input.points) coords.push([p.lng, p.lat]);
  for (const p of input.parking) coords.push([p.lng, p.lat]);
  if (coords.length === 0) return "";
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const w = Math.max((maxLng - minLng) * kx, 1e-9);
  const h = Math.max(maxLat - minLat, 1e-9);
  const vw = 335;
  const padX = 60;
  const padY = 56;
  const maxH = 300;
  const scale = Math.min((vw - padX * 2) / w, (maxH - padY * 2) / h);
  const vh = Math.round(Math.max(h * scale + padY * 2, 150));
  const offX = (vw - w * scale) / 2;
  const offY = (vh - h * scale) / 2;
  const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
  const px = (lng: number) => offX + (lng - minLng) * kx * scale;
  const py = (lat: number) => offY + (maxLat - lat) * scale;
  const pathOf = (list: number[][][][]) => list.map((poly) => poly.map((ring) =>
    "M" + ring
      .filter((pt): pt is [number, number] => pt[0] !== undefined && pt[1] !== undefined)
      .map(([lng, lat]) => `${fmt(px(lng))} ${fmt(py(lat))}`)
      .join("L") + "Z",
  ).join("")).join("");
  const chip = (cx: number, cy: number, text: string, fontSize: number) => {
    const width = Math.ceil(text.length * fontSize * 0.95 + 18);
    return `<rect x="${fmt(cx - width / 2)}" y="${fmt(cy)}" width="${width}" height="${fontSize + 9}" rx="${fmt((fontSize + 9) / 2)}" fill="#FFFFFF" stroke="#DDE2DC"/><text x="${fmt(cx)}" y="${fmt(cy + fontSize + 1)}" text-anchor="middle" font-size="${fontSize}" font-weight="700" fill="#17211B">${escapeHtml(text)}</text>`;
  };
  const parts: string[] = [`<rect x="0" y="0" width="${vw}" height="${vh}" fill="#F7F7F3"/>`];
  if (polys.length > 0) parts.push(`<path d="${pathOf(polys)}" fill="#FFFFFF" stroke="#143F2E" stroke-width="2" stroke-linejoin="round" fill-rule="evenodd"/>`);
  input.parking.forEach((p, i) => {
    const area = areas[i];
    if (area && area.length > 0) parts.push(`<path d="${pathOf(area)}" fill="#143F2E" fill-opacity="0.12" stroke="#143F2E" stroke-width="1.5" stroke-dasharray="4 3" fill-rule="evenodd"/>`);
  });
  for (const p of input.points) {
    const cx = px(p.lng), cy = py(p.lat);
    parts.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="14" fill="#143F2E"/><circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="5" fill="#FFFFFF"/>${chip(cx, cy + 22, p.label, 12)}`);
  }
  for (const p of input.parking) {
    const cx = px(p.lng), cy = py(p.lat);
    parts.push(`<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="13" fill="#143F2E"/><text x="${fmt(cx)}" y="${fmt(cy + 5.5)}" text-anchor="middle" font-size="15" font-weight="800" fill="#FFFFFF">P</text>${chip(cx, cy + 21, p.label, 11.5)}`);
  }
  return `<svg viewBox="0 0 ${vw} ${vh}" width="100%" role="img" aria-label="${escapeHtml(input.ariaLabel)}">${parts.join("")}</svg>`;
}
