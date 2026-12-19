import { EVENT_SHELF_V2_SCRIPT, EVENT_V2_CSS, renderEventShelfV2 } from "./externalAggregation/eventCardV2";
import { EXT_SHELF_CSS, renderRegionExternalShelf, type ExtEventCard, type RegionEventShelfV2 } from "./externalAggregation/regionShelf";
import { JOB_CSS, JOB_SHELF_SCRIPT, renderRegionJobShelf, type RegionJobShelf } from "./externalAggregation/jobs";
import { regionPath, regionPathNoLang } from "./regionSlugs";
import { REGION_SLUG_ENTRIES } from "./regionSlugs.data";
import { EXPLORE_UI_CSS } from "./zukanSearchUi";
import { CHEV_ICON, SEO_DEFAULT_ORIGIN, cellHalfStep, headBar, parseCell, plural, shareScript, shell, tr } from "./invasiveMapV1";
import { classifyInvasive } from "./mapInvasive";
import { PLACE_AREA_SQL, PREFECTURE_PREFIX, PUBLIC_RECORD_FROM_SQL, isHigherRankName, loadAllRegionCounts, loadRegionCounts } from "./regionCounts";
import { PLACE_CATEGORY_CSS, renderRegionCategoryEntrances, type RegionCategories } from "./placeCategoryRegion";
import { REGION_SEASON_CSS, renderSeasonShelf, type RegionSeasonData } from "./regionSeason";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { inferTaxonGroupForLabel, resolveTaxonGroups } from "./zukanMapTaxonGroup";

export const REGION_SURFACE_V1_FLAG = "REGION_SURFACE_V1_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";

export type RegionSpecies = { name: string; group: string; records: number; lastObservationId: string; photoUrl: string | null; invasiveSlug: string | null };
export type RegionPlace = { id: string; name: string; locality: string | null; kind: string; reading?: string | null; summary?: string | null; photoUrl?: string | null };
export type RegionEvent = { id: string; title: string; startedAt: string };
export type RegionSurfaceData = {
  area: string;
  recordTotal: number;
  countsFailed?: boolean;
  species: RegionSpecies[];
  places: RegionPlace[];
  placeTotal: number;
  events: RegionEvent[];
  eventTotal: number;
  cells?: RegionCell[];
  extEvents?: ExtEventCard[];
  extEventTotal?: number;
  eventShelfV2?: RegionEventShelfV2 | null;
  jobShelf?: RegionJobShelf | null;
  categories?: RegionCategories | null;
  season?: RegionSeasonData | null;
  townShelf?: import("./regionTownPage").CityTownShelf | null;
  recentPhotos?: readonly { id: string; photoUrl: string; label: string | null }[];
};
export type RegionCell = { cell: string; count: number };

type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export const GROUP_LABELS: Readonly<Record<string, string>> = {
  plant: "植物",
  bird: "鳥",
  insect: "虫",
  amphibian_reptile: "両生類・は虫類",
  mammal: "哺乳類",
  fungi: "きのこ・菌類",
  other: "その他",
};
const GROUP_LABELS_EN: Readonly<Record<string, string>> = {
  plant: "Plants",
  bird: "Birds",
  insect: "Insects",
  amphibian_reptile: "Amphibians and reptiles",
  mammal: "Mammals",
  fungi: "Fungi",
  other: "Other",
};
const groupLabel = (g: string, lang: Lang): string => (lang === "ja" ? GROUP_LABELS[g] ?? "その他" : GROUP_LABELS_EN[g] ?? "Other");
const GROUP_ORDER = ["plant", "bird", "insect", "amphibian_reptile", "mammal", "fungi", "other"];

export const PLACE_KIND_LABELS: Readonly<Record<string, string>> = {
  park: "公園",
  shrine: "神社",
  temple: "寺",
  river: "川",
  forest: "森",
  garden: "庭園",
  school: "学校",
  facility: "施設",
};

export const PLACE_KIND_LABELS_EN: Readonly<Record<string, string>> = {
  park: "Park",
  shrine: "Shrine",
  temple: "Temple",
  river: "River",
  forest: "Forest",
  garden: "Garden",
  school: "School",
  facility: "Facility",
};

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const WARD_SUFFIX = /^(.{1,6}市).{1,6}区$/;

export function regionKeyFromLabel(value: unknown): string | null {
  let v = String(value ?? "").normalize("NFKC").replace(/\s+/g, "");
  if (!v) return null;
  v = v.replace(PREFECTURE_PREFIX, "");
  v = v.replace(WARD_SUFFIX, "$1");
  return v || null;
}

export { isHigherRankName };
export const splitByRank = <T extends { name: string }>(rows: readonly T[]): { fine: T[]; coarse: T[] } => ({
  fine: rows.filter((r) => !isHigherRankName(r.name)),
  coarse: rows.filter((r) => isHigherRankName(r.name)),
});

async function safeAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

export async function loadRegionSurfaceData(
  db: Db,
  area: string,
  photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>,
): Promise<RegionSurfaceData> {
  const counts = await loadRegionCounts(db, area);
  const rows = await safeAll(() => db.prepare(
    `SELECT r.observation_id, r.taxon_label, r.observed_at ${PUBLIC_RECORD_FROM_SQL} AND r.public_area_label = ?1 ORDER BY r.observed_at DESC LIMIT 3000`,
  ).bind(area).all<{ observation_id: string; taxon_label: string | null; observed_at: string }>());
  const byName = new Map<string, { ids: string[]; records: number }>();
  for (const r of rows) {
    if (isWeakTaxonLabel(r.taxon_label)) continue;
    const name = String(r.taxon_label).normalize("NFKC").trim();
    const g = byName.get(name) ?? { ids: [], records: 0 };
    g.records += 1;
    if (g.ids.length < 4) g.ids.push(r.observation_id);
    byName.set(name, g);
  }
  const ranked = [...byName.entries()].sort((a, b) => b[1].records - a[1].records || a[0].localeCompare(b[0], "ja"));
  const photoIds = ranked.slice(0, 80).flatMap(([, g]) => g.ids);
  const photos = photoIds.length ? await photoLoader(photoIds).catch(() => new Map<string, string>()) : new Map<string, string>();
  const groups = await resolveTaxonGroups(db, ranked.map(([n]) => n)).catch(() => new Map<string, string>());
  const species: RegionSpecies[] = ranked.map(([name, g]) => {
    const pid = g.ids.find((id) => photos.has(id));
    return {
      name,
      group: groups.get(name) ?? inferTaxonGroupForLabel(name),
      records: g.records,
      lastObservationId: g.ids[0]!,
      photoUrl: pid ? photos.get(pid)! : null,
      invasiveSlug: classifyInvasive(name)?.learnSlug ?? null,
    };
  });
  const recentIds = rows.slice(0, 24).map((r) => r.observation_id).filter((id) => !photos.has(id));
  const recentPhotoMap = recentIds.length ? await photoLoader(recentIds).catch(() => new Map<string, string>()) : new Map<string, string>();
  const recentPhotos: { id: string; photoUrl: string; label: string | null }[] = [];
  for (const r of rows) {
    if (recentPhotos.length >= 8) break;
    const url = photos.get(r.observation_id) ?? recentPhotoMap.get(r.observation_id);
    if (!url || recentPhotos.some((x) => x.photoUrl === url)) continue;
    const label = !isWeakTaxonLabel(r.taxon_label) ? String(r.taxon_label).normalize("NFKC").trim() || null : null;
    recentPhotos.push({ id: r.observation_id, photoUrl: url, label });
  }
  type PlaceRow = { place_id: string; canonical_name: string; locality_label: string | null; place_kind: string; reading?: string | null; public_summary?: string | null };
  let placeRows: PlaceRow[] = [];
  try {
    placeRows = (await db.prepare(
      `SELECT place_id, canonical_name, canonical_name_normalized AS reading, locality_label, place_kind, public_summary FROM places WHERE ${PLACE_AREA_SQL} ORDER BY canonical_name LIMIT 5`,
    ).bind(area).all<PlaceRow>()).results ?? [];
  } catch {
    placeRows = await safeAll(() => db.prepare(
      `SELECT place_id, canonical_name, locality_label, place_kind FROM places WHERE ${PLACE_AREA_SQL} ORDER BY canonical_name LIMIT 5`,
    ).bind(area).all<PlaceRow>());
  }
  const placeReading = (p: PlaceRow): string => String(p.reading ?? "").normalize("NFKC").trim() || String(p.canonical_name ?? "").normalize("NFKC").trim();
  placeRows.sort((a, b) => placeReading(a).localeCompare(placeReading(b), "ja") || String(a.canonical_name ?? "").localeCompare(String(b.canonical_name ?? ""), "ja") || String(a.place_id).localeCompare(String(b.place_id)));
  let placePhotoUrls = new Map<string, string>();
  if (placeRows.length > 0) {
    const placeIds = placeRows.map((p) => p.place_id);
    const placeMarks = placeIds.map(() => "?").join(", ");
    const photoRows = await safeAll(() => db.prepare(
      `SELECT place_id, observation_id FROM (
         SELECT m.place_id AS place_id, r.observation_id AS observation_id,
                ROW_NUMBER() OVER (PARTITION BY m.place_id ORDER BY r.observed_at DESC, r.observation_id DESC) AS rn
           FROM record_place_memberships m
           JOIN places p ON p.place_id = m.place_id
           JOIN readmodel_public_observations r ON r.observation_id = m.record_id
           JOIN observations o ON o.observation_id = r.observation_id
          WHERE m.place_id IN (${placeMarks})
            AND m.removed_at IS NULL AND m.membership_state = 'confirmed' AND m.public_precision = 'place'
            AND p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL
            AND o.visibility = 'public' AND o.emergency_hidden = 0
            AND NOT EXISTS (SELECT 1 FROM observation_data_rights rights WHERE rights.visit_id = o.observation_id AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active')
       ) WHERE rn = 1`,
    ).bind(...placeIds).all<{ place_id: string; observation_id: string }>());
    const latestByPlace = new Map<string, string>();
    for (const row of photoRows) {
      if (row.place_id && row.observation_id && !latestByPlace.has(row.place_id)) latestByPlace.set(row.place_id, row.observation_id);
    }
    const photoIds = [...new Set([...latestByPlace.values()])];
    if (photoIds.length > 0) {
      const loaded = await photoLoader(photoIds).catch(() => new Map<string, string>());
      for (const [placeId, observationId] of latestByPlace) {
        const url = loaded.get(observationId);
        if (url) placePhotoUrls.set(placeId, url);
      }
    }
  }
  const eventScope = `FROM observation_event_sessions WHERE event_code IS NOT NULL AND trim(event_code) <> '' AND title IS NOT NULL AND trim(title) <> '' AND field_id IN (SELECT place_id FROM places WHERE ${PLACE_AREA_SQL})`;
  const eventRows = await safeAll(() => db.prepare(
    `SELECT session_id, title, started_at ${eventScope} ORDER BY started_at DESC LIMIT 5`,
  ).bind(area).all<{ session_id: string; title: string; started_at: string }>());
  const eventCount = await db.prepare(`SELECT COUNT(*) AS n ${eventScope}`).bind(area).first<{ n: number }>().catch(() => null);
  const cellRows = await safeAll(() => db.prepare(
    `SELECT r.public_cell AS cell, COUNT(*) AS n ${PUBLIC_RECORD_FROM_SQL} AND r.public_area_label = ?1 AND r.public_cell IS NOT NULL
      GROUP BY r.public_cell ORDER BY n DESC LIMIT 40`,
  ).bind(area).all<{ cell: string; n: number }>());
  return {
    area,
    cells: cellRows.map((c) => ({ cell: String(c.cell), count: Number(c.n) })),
    countsFailed: counts === null,
    recordTotal: counts?.records ?? 0,
    species,
    places: placeRows.map((p) => ({ id: p.place_id, name: p.canonical_name, locality: p.locality_label, kind: p.place_kind, reading: p.reading ?? null, summary: p.public_summary ?? null, photoUrl: placePhotoUrls.get(p.place_id) ?? null })),
    placeTotal: counts?.places ?? 0,
    recentPhotos,
    events: eventRows.map((e) => ({ id: e.session_id, title: e.title, startedAt: e.started_at })),
    eventTotal: Number(eventCount?.n ?? 0),
  };
}

export async function loadPlaceRegionArea(db: Db, placeId: string, normalize: (v: string) => string | null): Promise<string | null> {
  try {
    const row = await db.prepare("SELECT municipality, locality_label, metadata_json FROM places WHERE place_id = ?1 AND public_profile_status = 'published' AND superseded_by_place_id IS NULL LIMIT 1").bind(placeId).first<{ municipality: string | null; locality_label?: string | null; metadata_json?: string | null }>();
    if (!row) return null;
    let metaMunicipality: unknown = null;
    try { metaMunicipality = row.metadata_json ? (JSON.parse(row.metadata_json) as { municipality?: unknown }).municipality : null; } catch { metaMunicipality = null; }
    for (const candidate of [row.municipality, metaMunicipality, row.locality_label]) {
      const area = regionKeyFromLabel(candidate);
      if (area && normalize(area) === area) return area;
    }
    return null;
  } catch { return null; }
}

export const absenceNoteHtml = (lang: Lang = "ja"): string =>
  `<p class="iv-note" data-absence-note="1">${tr(lang, "記録がない場所は、その種がいないことを示しません。", "A place with no records does not mean the species is absent there.")}</p>`;

export function regionMapCardHtml(cells: readonly RegionCell[], mapHref: string, lang: Lang = "ja", copy?: { title: [string, string]; aria: [string, string]; note: [string, string] }): string {
  const parsed = cells.map((c) => ({ ...c, p: parseCell(c.cell), h: cellHalfStep(c.cell) })).filter((c): c is typeof c & { p: { lat: number; lng: number } } => c.p !== null);
  if (parsed.length === 0) return "";
  const W = 288;
  const H = 200;
  const pad = 28;
  const minLat = Math.min(...parsed.map((c) => c.p.lat - c.h));
  const maxLat = Math.max(...parsed.map((c) => c.p.lat + c.h));
  const minLng = Math.min(...parsed.map((c) => c.p.lng - c.h));
  const maxLng = Math.max(...parsed.map((c) => c.p.lng + c.h));
  const kx = Math.max(Math.cos(((minLat + maxLat) / 2) * Math.PI / 180), 0.1);
  const sparse = parsed.length <= 2;
  const minSpan = sparse ? Math.max(...parsed.map((c) => c.h)) * 6 : 1e-6;
  const spanX = Math.max((maxLng - minLng) * kx, minSpan * kx, 1e-6);
  const spanY = Math.max(maxLat - minLat, minSpan, 1e-6);
  const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY, 12000);
  const offX = (W - spanX * scale) / 2;
  const offY = (H - spanY * scale) / 2;
  const rects = parsed.map((c) => {
    const w = sparse ? 26 : Math.max(c.h * 2 * kx * scale, 22);
    const h = sparse ? 26 : Math.max(c.h * 2 * scale, 22);
    const cx = offX + ((c.p.lng - (minLng + maxLng) / 2) * kx + spanX / 2) * scale;
    const cy = offY + (spanY / 2 - (c.p.lat - (minLat + maxLat) / 2)) * scale;
    const x = Math.min(Math.max(cx - w / 2, 3), W - w - 3);
    const y = Math.min(Math.max(cy - h / 2, 3), H - h - 3);
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${sparse ? 13 : 6}" fill="#143F2E" fill-opacity="${(0.14 + Math.min(c.count, 20) / 20 * 0.4).toFixed(2)}" stroke="#143F2E" stroke-opacity=".55" stroke-width="1.5"/>`;
  }).join("");
  return `<div class="rs-rc" data-region-map="1"><div class="rs-rh">${tr(lang, copy?.title[0] ?? "この地域の地図", copy?.title[1] ?? "Map of this area")}</div><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${tr(lang, copy?.aria[0] ?? "この地域の記録がある範囲（大まかな位置）", copy?.aria[1] ?? "Area with records in this region (approximate location)")}" preserveAspectRatio="xMidYMid meet"><rect width="${W}" height="${H}" rx="12" fill="#EDEFE7"/>${rects}</svg><p class="rs-rn">${tr(lang, copy?.note[0] ?? "記録がある範囲を、大まかに表示しています。詳しい位置情報はZUKANが保管しています。研究・保全の目的で必要な場合は「報告・要望」からお問い合わせください。", copy?.note[1] ?? "The area with records is shown roughly. ZUKAN keeps the detailed location information. If you need it for research or conservation, contact us via Report / Request.")}</p><a class="rs-all" href="${esc(mapHref)}">${tr(lang, "地図で見る", "View on map")}</a></div>`;
}

export const regionSurfaceHasContent = (d: RegionSurfaceData): boolean => d.species.length > 0 || d.placeTotal > 0 || d.eventTotal > 0 || (d.extEvents?.length ?? 0) > 0 || (d.eventShelfV2?.items.length ?? 0) > 0 || (d.jobShelf?.items.length ?? 0) > 0 || (d.recentPhotos?.length ?? 0) > 0 || (d.cells?.length ?? 0) > 0;

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (iso: string, lang: Lang = "ja"): string => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "";
  return lang === "ja" ? `${Number(m[1])}月${Number(m[2])}日` : `${EN_MONTHS[Number(m[1]) - 1] ?? ""} ${Number(m[2])}`;
};

const PIN_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;
const FLAG_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>`;

export const EXTRA_CSS = `
.rs-stats{display:flex;gap:24px;margin:16px 0 0;padding:14px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);flex-wrap:wrap}
.rs-stat b{display:block;font-size:22px;font-weight:800;color:var(--ink)}
.rs-stat span{display:block;font-size:14px;color:var(--muted);white-space:nowrap}
.rs-strip{display:flex;gap:10px;margin:18px 0 0;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin}
.rs-strip a{position:relative;flex:none;width:168px;border-radius:14px;overflow:hidden;text-decoration:none;background:var(--surface)}
.rs-strip img{display:block;width:168px;height:126px;object-fit:cover}
.rs-strip span{position:absolute;left:0;right:0;bottom:0;padding:14px 10px 7px;font-size:13px;font-weight:700;color:#fff;background:linear-gradient(180deg,rgba(8,18,12,0),rgba(8,18,12,.72));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rs-cta{margin-top:16px}
.rs-cta .iv-btn{margin-top:0;width:100%;max-width:420px}
.rs-all{display:inline-flex;align-items:center;min-height:44px;color:var(--green);font-weight:700;font-size:14.5px;text-decoration:none;white-space:nowrap}
.rs-quicknav{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 0}
.rs-qchip{display:inline-flex;align-items:center;max-width:100%;gap:6px;min-height:40px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);font-size:14.5px;font-weight:700;text-decoration:none;white-space:nowrap}
.rs-qchip b{font-weight:800;color:#143F2E}
.rs-col .iv-title,.rs-col .iv-crumb span,.rs-row .rs-n{overflow-wrap:anywhere;word-break:break-word}
.rs-species-link{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px;margin-top:28px;padding:12px 16px;border-radius:14px;background:var(--surface);border:1px solid var(--line);color:var(--ink);font-weight:800;font-size:15.5px;text-decoration:none}
.rs-species-link svg{flex:none;color:var(--control)}
section[data-region-shelf]{scroll-margin-top:76px}
.rs-shelf-h{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:28px 0 4px}
.rs-shelf-h h2{margin:0;font-size:18px;font-weight:800;display:flex;align-items:baseline;gap:8px}
.rs-shelf-h h2 small{font-size:14px;font-weight:600;color:var(--muted);white-space:nowrap}
.rs-callout{display:flex;align-items:center;gap:12px;min-height:56px;margin-top:12px;padding:10px 14px;border-radius:14px;background:#FAF3E3;border:1px solid #E0CD9E;color:#8A4B00;text-decoration:none}
.rs-callout .rs-ct{flex:1;min-width:0;font-weight:800;font-size:15.5px}
.rs-callout .rs-cs{display:block;font-weight:600;font-size:14px}
.rs-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #EDF0EC;text-decoration:none;color:inherit;min-height:56px}
.rs-row .rs-b{flex:1;min-width:0}
.rs-row .rs-n{display:block;font-size:16.5px;font-weight:800;color:var(--ink)}
.rs-row .rs-m{display:block;margin-top:2px;font-size:14px;color:var(--muted)}
.rs-row svg{flex:none;color:var(--control)}
.rs-chips{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 0}
.rs-chip{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);font-size:15px;font-weight:700;text-decoration:none;white-space:nowrap}
.rs-chip[aria-current="true"]{background:var(--green);color:#fff;border-color:var(--green)}
.rs-foot{margin:28px 0 0;padding:16px;border-radius:16px;background:var(--surface);font-size:14.5px;line-height:1.75;color:var(--muted)}
@media(min-width:1024px){.iv-col.rs-col{max-width:880px}}
.rs-rail{display:none}
@media(min-width:1280px){.iv-col.rs-col.rs-wide{max-width:1120px;display:grid;grid-template-columns:minmax(0,1fr) 320px;column-gap:40px;align-items:start}.rs-wide .rs-main{min-width:0}.rs-wide .rs-rail{display:flex;flex-direction:column;gap:16px;position:sticky;top:16px;padding-top:6px}}
.rs-rc{background:var(--surface);border-radius:16px;padding:18px}
.rs-rh{font-size:16px;font-weight:800;color:var(--ink);margin-bottom:12px}
.rs-rc svg{display:block;border:1px solid var(--line);border-radius:12px}
.rs-rn{margin:10px 0 0;font-size:13.5px;line-height:1.65;color:var(--muted)}
`;

const regionBase = (lang: Lang, area: string): string => regionPath(lang, area);

const thumb = (url: string | null): string => url
  ? `<img class="iv-thumb" src="${esc(url)}" alt="" loading="lazy" width="56" height="56">`
  : `<span class="iv-thumb-ph" aria-hidden="true"></span>`;

function dedupePhotos(species: readonly RegionSpecies[], seen: Set<string>): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const s of species) {
    if (s.photoUrl && !seen.has(s.photoUrl)) { seen.add(s.photoUrl); out.set(s.name, s.photoUrl); } else out.set(s.name, null);
  }
  return out;
}

function speciesRow(s: RegionSpecies, photo: string | null, prefix: string, lang: Lang, surface = false): string {
  const href = surface && !isHigherRankName(s.name) ? `${prefix}/species/${encodeURIComponent(s.name)}` : s.invasiveSlug ? `${prefix}/invasive/${encodeURIComponent(s.invasiveSlug)}` : `${prefix}/observations/${encodeURIComponent(s.lastObservationId)}`;
  return `<a class="rs-row" data-region-species="${esc(s.name)}" href="${esc(href)}">${thumb(photo)}<span class="rs-b"><span class="rs-n">${esc(s.name)}</span><span class="rs-m">${lang === "ja" ? `${esc(groupLabel(s.group, lang))} ・ 記録 <span class="iv-nb">${s.records}件</span>` : `${esc(groupLabel(s.group, lang))} · <span class="iv-nb">${plural(s.records, "record", "records")}</span>`}</span></span>${CHEV_ICON}</a>`;
}

const invasiveCallout = (base: string, count: number, lang: Lang): string =>
  `<a class="rs-callout" data-region-invasive="1" href="${esc(`${base}/invasive`)}">${FLAG_ICON}<span class="rs-ct">${tr(lang, "外来種の印で見る", "View by invasive-species marks")}<span class="rs-cs">${tr(lang, `この地域で見つかっている種 ${count}種`, `Species found in this area: ${count}`)}</span></span>${CHEV_ICON}</a>`;

export function renderRegionSurfacePage(options: {
  data: RegionSurfaceData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  invasiveAvailable?: boolean;
  speciesSurface?: boolean;
  origin?: string;
}): string {
  const { data } = options;
  const prefix = options.lang === "ja" ? "/ja" : `/${options.lang}`;
  const base = regionBase(options.lang, data.area);
  const L = options.lang;
  const ranked = splitByRank(data.species);
  const fineSpecies = ranked.fine;
  const shelfV2 = data.eventShelfV2 && data.eventShelfV2.items.length > 0 ? data.eventShelfV2 : null;
  const extShelf = shelfV2 ? "events-v2" : renderRegionExternalShelf(L, data.extEvents?.length ? { items: data.extEvents, total: data.extEventTotal ?? data.extEvents.length } : null, `${base}/events`);
  const jobShelf = renderRegionJobShelf(L, data.jobShelf);
  const eventsCount = shelfV2 ? shelfV2.total : Math.max(data.eventTotal, data.extEventTotal ?? 0);
  const jobCount = jobShelf && data.jobShelf ? Math.max(data.jobShelf.total, data.jobShelf.items.length) : 0;
  const townCount = data.townShelf?.items.length ?? 0;

  const stats: string[] = [];
  if (data.countsFailed) stats.push(`<div class="rs-stat" data-region-counts-failed="1" role="status"><b>—</b><span>${tr(L, "件数を読み込めませんでした", "Counts could not be loaded")}</span></div>`);
  if (data.placeTotal > 0) stats.push(`<div class="rs-stat"><b>${data.placeTotal}</b><span>${tr(L, "この地域の場所", "Places in this area")}</span></div>`);
  if (eventsCount > 0) stats.push(`<div class="rs-stat"><b>${eventsCount}</b><span>${tr(L, "行事", "Events")}</span></div>`);
  if (jobCount > 0) stats.push(`<div class="rs-stat"><b>${jobCount}</b><span>${tr(L, "募集", "Openings")}</span></div>`);
  if (townCount > 0) stats.push(`<div class="rs-stat"><b>${townCount}</b><span>${tr(L, "町", "Towns")}</span></div>`);

  const photoPool: string[] = [];
  for (const rp of data.recentPhotos ?? []) if (!photoPool.includes(rp.photoUrl)) photoPool.push(rp.photoUrl);
  for (const sp of data.species) if (sp.photoUrl && !photoPool.includes(sp.photoUrl)) photoPool.push(sp.photoUrl);
  const categoriesHtml = renderRegionCategoryEntrances(L, base, data.categories, data.recordTotal, photoPool);
  const stripHtml = (data.recentPhotos ?? []).length > 0
    ? `<section data-region-recent-photos="1"><div class="rs-shelf-h"><h2>${tr(L, "最近の記録", "Recent records")}</h2></div><div class="rs-strip">${(data.recentPhotos ?? []).map((rp) => `<a href="${esc(`${prefix}/observations/${encodeURIComponent(rp.id)}`)}"><img src="${esc(rp.photoUrl)}" alt="" loading="lazy" width="168" height="126">${rp.label ? `<span>${esc(rp.label)}</span>` : ""}</a>`).join("")}</div></section>`
    : "";
  const shelves: string[] = [];
  if (data.townShelf && data.townShelf.items.length > 0) {
    const row = (t: { code: string; name: string; records: number; places: number }) => {
      const meta = L === "ja"
        ? [t.records > 0 ? `記録 ${t.records}件` : "", t.places > 0 ? `場所 ${t.places}か所` : ""].filter(Boolean).join(" ・ ")
        : [t.records > 0 ? plural(t.records, "record", "records") : "", t.places > 0 ? plural(t.places, "place", "places") : ""].filter(Boolean).join(" · ");
      return `<a class="rs-row" data-region-town-link="${esc(t.code)}" href="${esc(`${base}/town/${t.code}`)}"><span class="rs-b"><span class="rs-n">${esc(t.name)}</span><span class="rs-m">${esc(meta)}</span></span>${CHEV_ICON}</a>`;
    };
    const all = data.townShelf.items;
    const rest = all.slice(12);
    shelves.push(`<section data-region-shelf="towns" id="rs-towns"><div class="rs-shelf-h"><h2>${tr(L, "町から探す", "Explore by town")}<small>${tr(L, `${all.length}町`, plural(all.length, "town", "towns"))}</small></h2></div>${all.slice(0, 12).map(row).join("")}${rest.length > 0 ? `<details data-region-towns-all="1"><summary class="rs-all">${tr(L, "すべての町", "All towns")}</summary>${rest.map(row).join("")}</details>` : ""}</section>`);
  }
  if (shelfV2) {
    shelves.push(renderEventShelfV2({
      lang: L,
      base,
      total: shelfV2.total,
      items: shelfV2.items.map((i) => ({
        id: i.id,
        kind: i.kind,
        title: i.title,
        starts_at: i.starts_at,
        ends_at: i.ends_at,
        all_day: i.all_day,
        venue_name: i.venue_name,
        source_name: i.source_name,
        fee_text: i.fee_text,
        apply_required: i.apply_required,
        capacity_text: i.capacity_text,
        tags: i.tags,
        photo_url: i.photo_url,
        href: i.kind === "zukan_event" ? `${prefix}/events/${encodeURIComponent(i.id)}/preview` : `${base}/events/${encodeURIComponent(i.id)}`,
      })),
    }));
  }
  if (data.eventTotal > 0 && !shelfV2) {
    const rows = data.events.map((e) => `<a class="rs-row" data-region-event="${esc(e.id)}" href="${esc(`${prefix}/events/${encodeURIComponent(e.id)}/preview`)}"><span class="rs-b"><span class="rs-n">${esc(e.title)}</span><span class="rs-m">${esc(dateLabel(e.startedAt, L))}</span></span>${CHEV_ICON}</a>`).join("");
    shelves.push(`<section data-region-shelf="events" id="rs-events"><div class="rs-shelf-h"><h2>${tr(L, "行事", "Events")}<small>${tr(L, `${data.eventTotal}件`, plural(data.eventTotal, "event", "events"))}</small></h2></div>${rows}</section>`);
  }
  if (extShelf && !shelfV2) shelves.push(extShelf);
  if (jobShelf) shelves.push(jobShelf);
  if (data.placeTotal > 0) {
    const rows = data.places.map((p) => {
      const meta = [(L === "ja" ? PLACE_KIND_LABELS : PLACE_KIND_LABELS_EN)[p.kind], p.locality].filter(Boolean).join(L === "ja" ? " ・ " : " · ");
      return `<a class="rs-row" data-region-place="${esc(p.id)}" href="${esc(`${prefix}/places/${encodeURIComponent(p.id)}`)}"><span class="rs-b"><span class="rs-n">${esc(p.name)}</span>${meta ? `<span class="rs-m">${esc(meta)}</span>` : ""}</span>${CHEV_ICON}</a>`;
    }).join("");
    shelves.push(`<section data-region-shelf="places" id="rs-places"><div class="rs-shelf-h"><h2>${tr(L, "場所", "Places")}<small>${tr(L, `${data.placeTotal}か所`, plural(data.placeTotal, "place", "places"))}</small></h2></div>${rows}</section>`);
  }
  const speciesLink = data.species.length > 0
    ? `<a class="rs-species-link" data-region-species-link="1" href="${esc(`${base}/species`)}"><span>${fineSpecies.length > 0 ? tr(L, `この地域で記録された生きもの（${fineSpecies.length}種）`, `Wildlife recorded in this area (${fineSpecies.length})`) : tr(L, "この地域で記録された生きもの", "Wildlife recorded in this area")}</span>${CHEV_ICON}</a>`
    : "";
  const firstStep = shelves.length === 0 && !categoriesHtml
    ? `<p class="rs-foot" data-region-first-step="1">${tr(L, "この地域には、まだ場所や行事の情報が集まっていません。最初の一歩として、見つけたことや場所を記録してみませんか。", "No places or events have been gathered in this area yet. Take the first step by recording what you find here.")}</p>`
    : "";
  const qchip = (href: string, label: string, count: string): string => `<a class="rs-qchip" href="${href}">${esc(label)} <b>${esc(count)}</b></a>`;
  const qnav: string[] = [];
  if (eventsCount > 0) qnav.push(qchip("#rs-events", tr(L, "行事", "Events"), tr(L, `${eventsCount}件`, `${eventsCount}`)));
  if (jobCount > 0) qnav.push(qchip("#rs-jobs", tr(L, "募集", "Openings"), tr(L, `${jobCount}件`, `${jobCount}`)));
  if (data.placeTotal > 0) qnav.push(qchip("#rs-places", tr(L, "場所", "Places"), tr(L, `${data.placeTotal}か所`, `${data.placeTotal}`)));
  if (townCount > 0) qnav.push(qchip("#rs-towns", tr(L, "町から探す", "By town"), tr(L, `${townCount}町`, `${townCount}`)));
  const quickNav = qnav.length >= 2 ? `<nav class="rs-quicknav" data-region-quicknav="1" aria-label="${tr(L, "このページの中身", "On this page")}">${qnav.join("")}</nav>` : "";
  const mapCard = regionMapCardHtml(data.cells ?? [], `${prefix}/map`, L);
  const body = `<div class="iv-col rs-col${mapCard ? " rs-wide" : ""}" data-region-surface="${esc(data.area)}"><div class="rs-main">
    ${headBar(`${prefix}/map`, L)}
    <div class="iv-crumb">${PIN_ICON}<span>${esc(data.area)}</span></div>
    <h1 class="iv-title">${esc(data.area)}</h1>
    <a class="rs-all" data-region-index-link="1" href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a>
    ${stats.length ? `<div class="rs-stats">${stats.join("")}</div>` : ""}
    <div class="rs-cta"><a class="iv-btn" href="${esc(`${prefix}/record`)}">${tr(L, "この地域で記録する", "Record in this area")}</a></div>
    ${quickNav}
    ${stripHtml}
    ${categoriesHtml}
    ${shelves.join("")}
    ${speciesLink}
    ${firstStep}
    <p class="rs-foot" data-region-guide="1">${extShelf ? tr(L, "この地域の面には、記録・場所・市や施設の公開情報から集めたものだけを並べています。店、会社・団体、人の棚は、中身が集まってから出します。", "This area page lists only what has been gathered from records, places, and information published by the city and venues. Shelves for shops, companies and organizations, and people will appear once there is content for them.") : tr(L, "この地域の面には、記録や場所から集まったものだけを並べています。店、会社・団体、人の棚は、中身が集まってから出します。", "This area page lists only what has been gathered from records and places. Shelves for shops, companies and organizations, and people will appear once there is content for them.")}</p>
  </div>${mapCard ? `<aside class="rs-rail" aria-label="${tr(L, "この地域の地図", "Map of this area")}">${mapCard}</aside>` : ""}</div>`;
  const jaTopics = [data.placeTotal > 0 ? "場所" : "", eventsCount > 0 ? "行事" : "", jobCount > 0 ? "募集" : ""].filter(Boolean);
  const seoTitleJa = jaTopics.length > 0 ? `${data.area}の${jaTopics.join("・")} | ZUKAN` : `${data.area} | ZUKAN`;
  const enTopics = [data.placeTotal > 0 ? "places" : "", eventsCount > 0 ? "events" : "", jobCount > 0 ? "openings" : ""].filter(Boolean);
  const enTopicStr = enTopics.length === 0 ? "" : enTopics.length === 1 ? enTopics[0]! : enTopics.length === 2 ? `${enTopics[0]} and ${enTopics[1]}` : `${enTopics.slice(0, -1).join(", ")}, and ${enTopics[enTopics.length - 1]}`;
  const seoTitleEn = enTopicStr ? `${enTopicStr[0]!.toUpperCase()}${enTopicStr.slice(1)} in ${data.area} | ZUKAN` : `${data.area} | ZUKAN`;
  const descParts = L === "ja"
    ? [data.placeTotal > 0 ? `場所${data.placeTotal}か所` : "", eventsCount > 0 ? `行事${eventsCount}件` : "", jobCount > 0 ? `募集${jobCount}件` : "", townCount > 0 ? `${townCount}町` : ""].filter(Boolean)
    : [data.placeTotal > 0 ? plural(data.placeTotal, "place", "places") : "", eventsCount > 0 ? plural(eventsCount, "event", "events") : "", jobCount > 0 ? plural(jobCount, "opening", "openings") : "", townCount > 0 ? plural(townCount, "town", "towns") : ""].filter(Boolean);
  const description = L === "ja"
    ? (descParts.length ? `${data.area}の地域ページ。${descParts.join("、")}。ZUKANの公開情報から集めています。` : `${data.area}の地域ページ。ZUKANの公開情報から集めています。`)
    : (descParts.length ? `${data.area}: ${descParts.join(", ")}. Gathered from public information on ZUKAN.` : `${data.area} on ZUKAN.`);
  return shell({
    footer: true,
    activeNav: "regions",
    seo: { title: tr(L, seoTitleJa, seoTitleEn), description, origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: regionPathNoLang(data.area), image: data.species.slice(0, 5).find((sp) => sp.photoUrl)?.photoUrl ?? null },
    title: data.area,
    extraCss: (shelfV2 ? EXTRA_CSS + EVENT_V2_CSS : extShelf ? EXTRA_CSS + EXT_SHELF_CSS : EXTRA_CSS) + (data.categories?.entries.length ? PLACE_CATEGORY_CSS : "") + (jobShelf ? JOB_CSS : ""),
    lang: options.lang,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: base,
    body,
    cspNonce: options.cspNonce,
    script: (shelfV2 ? `${shareScript(options.lang)}
${EVENT_SHELF_V2_SCRIPT}` : shareScript(options.lang)) + (jobShelf ? `
${JOB_SHELF_SCRIPT}` : ""),
  });
}

export function parseGroupFilter(raw: string | null): string | null {
  const v = (raw ?? "").trim();
  return GROUP_ORDER.includes(v) ? v : null;
}

export function renderRegionSpeciesListPage(options: {
  data: RegionSurfaceData;
  group: string | null;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  invasiveAvailable?: boolean;
  speciesSurface?: boolean;
  origin?: string;
}): string {
  const { data } = options;
  const L = options.lang;
  const prefix = options.lang === "ja" ? "/ja" : `/${options.lang}`;
  const base = regionBase(options.lang, data.area);
  const { fine, coarse } = splitByRank(data.species);
  const present = GROUP_ORDER.filter((g) => fine.some((s) => s.group === g));
  const group = options.group && present.includes(options.group) ? options.group : null;
  const shown = group ? fine.filter((s) => s.group === group) : fine;
  const seenPhotos = new Set<string>();
  const photos = dedupePhotos(shown, seenPhotos);
  const coarseShown = group ? [] : coarse;
  const coarsePhotos = dedupePhotos(coarseShown, seenPhotos);
  const chips = present.length > 1
    ? `<nav class="rs-chips" aria-label="${tr(L, "分類", "Category")}" data-region-chips="1"><a class="rs-chip" href="${esc(`${base}/species`)}"${group === null ? ' aria-current="true"' : ""}>${tr(L, "すべて", "All")}</a>${present.map((g) => `<a class="rs-chip" href="${esc(`${base}/species?group=${g}`)}"${group === g ? ' aria-current="true"' : ""}>${esc(groupLabel(g, L))}</a>`).join("")}</nav>`
    : "";
  const invasiveCount = fine.filter((s) => s.invasiveSlug).length;
  const callout = options.invasiveAvailable && invasiveCount > 0 ? invasiveCallout(base, invasiveCount, L) : "";
  const list = shown.length
    ? `<p class="iv-note">${tr(L, "記録が多い順に並べています。", "Sorted by number of records.")}</p>${absenceNoteHtml(L)}<div data-region-species-list="1">${shown.map((s) => speciesRow(s, photos.get(s.name) ?? null, prefix, L, options.speciesSurface)).join("")}</div>`
    : `<p class="rs-foot" data-region-empty="1">${tr(L, "この地域では、名前の確認が済んだ生きものの記録が、まだ集まっていません。", "No records of wildlife with confirmed names have been gathered in this area yet.")}</p><div class="rs-cta"><a class="iv-btn" href="${esc(`${prefix}/record`)}">${tr(L, "この地域で記録する", "Record in this area")}</a></div>`;
  const coarseHtml = coarseShown.length
    ? `<section data-region-coarse="1"><div class="rs-shelf-h"><h2>${tr(L, "名前が大まかな記録", "Records with broad names")}<small>${tr(L, `${coarseShown.length}件`, plural(coarseShown.length, "name", "names"))}</small></h2></div><p class="iv-note">${tr(L, "科や目など、種まで確認できていない名前です。", "Names at family, order or similar level, not confirmed to species.")}</p>${coarseShown.map((s) => speciesRow(s, coarsePhotos.get(s.name) ?? null, prefix, L, false)).join("")}</section>`
    : "";
  const body = `<div class="iv-col rs-col" data-region-species-page="${esc(data.area)}">
    ${headBar(base, L)}
    <div class="iv-crumb">${PIN_ICON}<span>${esc(data.area)}</span></div>
    <h1 class="iv-title">${tr(L, "生物", "Wildlife")}</h1>
    ${fine.length ? `<p class="iv-desc">${tr(L, `この地域で記録されている種 ${fine.length}種`, `Species recorded in this area: ${fine.length}`)}</p>` : ""}
    ${chips}
    ${callout}
    ${list}
    ${coarseHtml}
    ${renderSeasonShelf(L, base, prefix, data.season, data.area)}
  </div>`;
  const description = L === "ja"
    ? `${data.area}で記録されている生きもの${fine.length}種の一覧。ZUKANの公開記録から。`
    : `${plural(fine.length, "species", "species")} recorded in ${data.area}. From public records on ZUKAN.`;
  return shell({
    footer: true,
    activeNav: "regions",
    seo: { title: tr(L, `${data.area}の生きもの一覧 | ZUKAN`, `Wildlife in ${data.area} | ZUKAN`), description, origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: regionPathNoLang(data.area, "/species"), image: data.species.slice(0, 5).find((sp) => sp.photoUrl)?.photoUrl ?? null },
    title: tr(L, `${data.area}の生物`, `Wildlife in ${data.area}`),
    extraCss: EXTRA_CSS + (data.season ? REGION_SEASON_CSS : ""),
    lang: options.lang,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `${base}/species`,
    body,
    cspNonce: options.cspNonce,
    script: shareScript(options.lang),
  });
}

export type RegionIndexItem = { area: string; prefecture: string | null; records: number; species: number; places: number };
export type RegionIndexGroup = { prefecture: string | null; items: RegionIndexItem[] };

let regionIndexCache: { at: number; db: unknown; items: RegionIndexItem[] } | null = null;

export async function loadRegionIndex(db: Db, normalize: (v: string) => string | null, limit = 300): Promise<RegionIndexItem[]> {
  if (regionIndexCache && regionIndexCache.db === db && Date.now() - regionIndexCache.at < 3_600_000) return regionIndexCache.items;
  const counts = await loadAllRegionCounts(db, normalize, limit);
  if (counts === null) throw new Error("region_index_counts_unavailable");
  const items: RegionIndexItem[] = counts.map(({ area, prefecture, records, species, places }) => ({ area, prefecture, records, species, places }));
  if (items.length === 0) return [];
  regionIndexCache = { at: Date.now(), db, items };
  return items;
}

const PREFECTURE_ORDER: readonly string[] = [
  "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
  "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
  "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県",
  "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
  "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県",
  "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
  "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
];

const administrativeCodeForArea = (area: string): string | null => {
  const exact = REGION_SLUG_ENTRIES.filter((e) => e.name_ja === area && (e.level === "city" || e.level === "pref" || e.level === "ward"))
    .map((e) => e.code)
    .sort()[0];
  if (exact) return exact;
  const withoutWard = REGION_SLUG_ENTRIES.filter((e) => e.level === "city" && area.endsWith(e.name_ja) && area.length <= e.name_ja.length + 6)
    .map((e) => e.code)
    .sort()[0];
  return withoutWard ?? null;
};

const compareAdministrativeAreas = (a: string, b: string): number => {
  const ca = administrativeCodeForArea(a);
  const cb = administrativeCodeForArea(b);
  if (ca && cb && ca !== cb) return ca < cb ? -1 : 1;
  if (ca && !cb) return -1;
  if (!ca && cb) return 1;
  return a.localeCompare(b, "ja");
};

export function groupRegionIndex(items: readonly RegionIndexItem[]): RegionIndexGroup[] {
  const map = new Map<string | null, RegionIndexItem[]>();
  for (const it of items) {
    const list = map.get(it.prefecture) ?? [];
    list.push(it);
    map.set(it.prefecture, list);
  }
  const prefRank = (pref: string | null): number => {
    if (pref === null) return 999;
    const idx = PREFECTURE_ORDER.indexOf(pref);
    return idx >= 0 ? idx : 500;
  };
  return [...map.entries()]
    .map(([prefecture, list]) => ({
      prefecture,
      items: [...list].sort((a, b) => compareAdministrativeAreas(a.area, b.area)),
    }))
    .sort((a, b) => prefRank(a.prefecture) - prefRank(b.prefecture) || (a.prefecture ?? "").localeCompare(b.prefecture ?? "", "ja"));
}

const INDEX_CSS = `
.rs-select-link{display:flex;align-items:center;min-height:48px;padding:12px 0;border-bottom:1px solid var(--line);font-size:17px;font-weight:700}
`;

export function renderRegionIndexPage(options: {
  items: readonly RegionIndexItem[];
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const L = options.lang;
  const isEn = L !== "ja";
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const groups = groupRegionIndex(options.items);
  const other = tr(L, "その他の地域", "Other areas");
  const list = groups.length > 0
    ? groups.map((g) => `<section data-region-group="${esc(g.prefecture ?? "")}"><h2 class="zk-h">${esc(g.prefecture ?? other)}</h2>${g.items.map((it) => `<a class="zk-link rs-select-link" data-region-row="${esc(`${it.area} ${it.prefecture ?? ""}`.trim())}" href="${esc(regionPath(L, it.area))}">${esc(it.area)}</a>`).join("")}</section>`).join("")
    : `<p class="zk-closing" data-region-index-empty="1">${tr(L, "公開できる地域は、まだ集まっていません。", "No areas are available to show yet.")}</p>`;
  const body = `<div class="zk-page" data-region-index="1" data-region-select="1">
    <h1 class="zk-place-title">${tr(L, "地域を選ぶ", "Choose a region")}</h1>
    <p class="zk-sub">${tr(L, "地域を選ぶと、その地域の今日の紙面に移ります。並びは行政区分の順で、記録の件数では並べ替えません。", "Choose a region to open today's edition for that area. Regions are ordered by administrative area, not by number of records.")}</p>
    ${list}
    <p class="zk-closing">${tr(L, "地域の一覧はここまで", "That is all for regions")}</p>
  </div>`;
  const description = tr(L, "ZUKANの地域を選ぶ面。行政区分の順に並んでいます。", "Choose a region on ZUKAN. Ordered by administrative area.");
  return shell({
    footer: true,
    activeNav: "regions",
    seo: { title: tr(L, "地域を選ぶ | ZUKAN", "Choose a region | ZUKAN"), description, origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: "/regions", image: null },
    title: tr(L, "地域を選ぶ", "Choose a region"),
    extraCss: EXTRA_CSS + EXPLORE_UI_CSS + INDEX_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `${prefix}/regions`,
    body,
    cspNonce: options.cspNonce,
    script: shareScript(L),
  });
}
