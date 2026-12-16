import { EXT_SHELF_CSS, renderRegionExternalShelf, type ExtEventCard, type RegionExternalEvents } from "./externalAggregation/regionShelf";
import { REP, SOURCED, jstDay } from "./externalAggregation/eventFacts";
import { JOB_ACTIVE, JOB_GATE, JOB_CSS, JOB_SHELF_LOAD, JOB_SHELF_SCRIPT, JOB_SOURCED, jobConflicts, loadRefs, renderRegionJobShelf, type JobCard, type RegionJobShelf } from "./externalAggregation/jobs";
import { CHEV_ICON, SEO_DEFAULT_ORIGIN, headBar, shareScript, shell, tr } from "./invasiveMapV1";
import { isPlaceCategoryId, placeCategoryDef } from "./placeCategories";
import { PUBLIC_RECORD_FROM_SQL, isHigherRankName } from "./regionCounts";
import { SAFE_PUBLIC_FROM } from "./regionSeason";
import { regionPath, regionPathNoLang } from "./regionSlugs";
import { EXTRA_CSS, PLACE_KIND_LABELS, PLACE_KIND_LABELS_EN } from "./regionSurfaceV1";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { eventTiming } from "./zukanEventUi";

export const REGION_PAGE_V1_FLAG = "REGION_PAGE_V1_ENABLED";
export const TOWN_BAND_MAX = 3;
export const TOWN_PLACE_MAX = 12;
export const TOWN_EVENT_MAX = 5;
export const TOWN_CODE_RE = /^\d{9}$/;

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export type TownRef = { code: string; name: string; wardName: string | null; cityName: string; prefName: string | null };
export type TownBandPhoto = { observationId: string; url: string; label: string | null; observedAt: string };
export type TownPlace = { id: string; name: string; kind: string; locality: string | null; category: string | null };
export type TownZukanEvent = { id: string; title: string; startedAt: string; endedAt: string | null; placeName: string | null };
export type TownPageData = {
  ref: TownRef;
  recordTotal: number;
  speciesTotal: number;
  placeTotal: number;
  band: TownBandPhoto[];
  places: TownPlace[];
  events: TownZukanEvent[];
  eventTotal: number;
  extEvents: RegionExternalEvents;
  jobShelf: RegionJobShelf;
};

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

async function safeAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

export const townPath = (lang: string, cityName: string, code: string): string => `${regionPath(lang, cityName)}/town/${code}`;
export const townPathNoLang = (cityName: string, code: string): string => `${regionPathNoLang(cityName)}/town/${code}`;

export function townFaceName(name: string): string {
  const n = name.normalize("NFKC").trim();
  return n.length >= 3 && n.endsWith("町") && n.indexOf("町") === n.length - 1 ? n.slice(0, -1) : n;
}

export async function loadTownRef(db: Db, code: string): Promise<TownRef | null> {
  if (!TOWN_CODE_RE.test(code)) return null;
  try {
    const t = await db.prepare(
      `SELECT t.name_ja AS town, p.code AS pcode, p.level AS plevel, p.name_ja AS pname, p.parent_code AS ppcode
         FROM admin_units t JOIN admin_units p ON p.code = t.parent_code WHERE t.level = 'town' AND t.code = ?1 LIMIT 1`,
    ).bind(code).first<{ town: string; pcode: string; plevel: string; pname: string; ppcode: string | null }>();
    if (!t) return null;
    let city: { code: string; name_ja: string; parent_code: string | null } | null = null;
    let wardName: string | null = null;
    if (t.plevel === "ward" && t.ppcode) {
      wardName = t.pname;
      city = await db.prepare("SELECT code, name_ja, parent_code FROM admin_units WHERE level = 'city' AND code = ?1 LIMIT 1").bind(t.ppcode).first();
    } else if (t.plevel === "city") {
      city = { code: t.pcode, name_ja: t.pname, parent_code: t.ppcode };
    }
    if (!city) return null;
    const pref = city.parent_code
      ? await db.prepare("SELECT name_ja FROM admin_units WHERE level = 'pref' AND code = ?1 LIMIT 1").bind(city.parent_code).first<{ name_ja: string }>().catch(() => null)
      : null;
    return { code, name: t.town, wardName, cityName: city.name_ja, prefName: pref?.name_ja ?? null };
  } catch { return null; }
}

const TOWN_RECORD = `AND EXISTS (SELECT 1 FROM observation_admin_assignment a WHERE a.observation_id = r.observation_id AND a.town_code = ?1 AND a.published_level = 'town')`;
export const PUBLIC_PLACE_PREDICATE = `p.public_profile_status = 'published' AND p.valid_to IS NULL AND p.superseded_by_place_id IS NULL AND COALESCE(c.primary_category, '') <> '_hidden'
  AND NOT EXISTS (SELECT 1 FROM place_policies pp WHERE pp.place_id = p.place_id AND pp.valid_to IS NULL AND pp.place_visibility <> 'public')`;
const TOWN_PLACE_FROM = `FROM places p JOIN place_admin_assignment a ON a.place_id = p.place_id
  LEFT JOIN place_category_assignments c ON c.place_id = p.place_id AND c.status = 'confirmed'
 WHERE a.town_code = ?1 AND ${PUBLIC_PLACE_PREDICATE}`;

export const CITY_TOWN_SHELF_MAX = 12;
export type CityTownItem = { code: string; name: string; records: number; places: number };
export type CityTownShelf = { items: CityTownItem[] };

export async function loadCityTownShelf(db: Db, cityLabel: string): Promise<CityTownShelf | null> {
  const rec = `(SELECT COUNT(*) ${PUBLIC_RECORD_FROM_SQL} ${TOWN_RECORD.replaceAll("?1", "t.code")})`;
  const plc = `(SELECT COUNT(DISTINCT p.place_id) ${TOWN_PLACE_FROM.replaceAll("?1", "t.code")})`;
  const rows = await safeAll(() => db.prepare(
    `SELECT code, name, records, places FROM (
       SELECT t.code AS code, t.name_ja AS name, ${rec} AS records, ${plc} AS places FROM admin_units t
        WHERE t.level = 'town' AND (t.parent_code IN (SELECT code FROM admin_units WHERE level = 'city' AND name_ja = ?1)
          OR t.parent_code IN (SELECT w.code FROM admin_units w JOIN admin_units c ON c.code = w.parent_code WHERE w.level = 'ward' AND c.level = 'city' AND c.name_ja = ?1))
     ) WHERE records > 0 OR places > 0 ORDER BY records DESC, places DESC, code LIMIT 300`,
  ).bind(cityLabel).all<{ code: string; name: string; records: number; places: number }>());
  const items = rows.map((r) => ({ code: r.code, name: r.name, records: Number(r.records) || 0, places: Number(r.places) || 0 })).filter((r) => TOWN_CODE_RE.test(r.code));
  return items.length > 0 ? { items } : null;
}

export async function loadTownPageData(
  db: Db,
  ref: TownRef,
  deps: {
    photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>;
    isProtected?: (observationId: string) => Promise<boolean>;
    now?: Date;
    jobHrefBase: string;
  },
): Promise<TownPageData> {
  const code = ref.code;
  const day = jstDay(deps.now ?? new Date());
  const labelRows = await safeAll(() => db.prepare(
    `SELECT r.taxon_label AS label, COUNT(*) AS n ${PUBLIC_RECORD_FROM_SQL} ${TOWN_RECORD} GROUP BY r.taxon_label`,
  ).bind(code).all<{ label: string | null; n: number }>());
  const fine = new Set<string>();
  for (const r of labelRows) {
    if (isWeakTaxonLabel(r.label)) continue;
    const name = String(r.label).normalize("NFKC").trim();
    if (!isHigherRankName(name)) fine.add(name);
  }
  const recordTotal = labelRows.reduce((s, r) => s + (Number(r.n) || 0), 0);

  const band: TownBandPhoto[] = [];
  const cand = await safeAll(() => db.prepare(
    `SELECT r.observation_id, r.taxon_label, r.observed_at ${SAFE_PUBLIC_FROM} ${TOWN_RECORD} AND r.asset_count > 0 ORDER BY r.observed_at DESC, r.observation_id DESC LIMIT 60`,
  ).bind(code).all<{ observation_id: string; taxon_label: string | null; observed_at: string }>());
  if (cand.length > 0) {
    const urls = await deps.photoLoader(cand.map((c) => c.observation_id)).catch(() => new Map<string, string>());
    const seen = new Set<string>();
    for (const c of cand) {
      if (band.length >= TOWN_BAND_MAX) break;
      const url = urls.get(c.observation_id);
      if (!url || seen.has(url)) continue;
      let blocked = false;
      if (deps.isProtected) { try { blocked = await deps.isProtected(c.observation_id); } catch { blocked = true; } }
      if (blocked) continue;
      seen.add(url);
      band.push({ observationId: c.observation_id, url, label: isWeakTaxonLabel(c.taxon_label) ? null : String(c.taxon_label).normalize("NFKC").trim(), observedAt: c.observed_at });
    }
  }

  const placeTotal = Number((await db.prepare(`SELECT COUNT(DISTINCT p.place_id) AS n ${TOWN_PLACE_FROM}`).bind(code).first<{ n: number }>().catch(() => null))?.n ?? 0);
  const placeRows = await safeAll(() => db.prepare(
    `SELECT p.place_id, p.canonical_name, p.place_kind, p.locality_label, MIN(c.primary_category) AS category ${TOWN_PLACE_FROM} GROUP BY p.place_id ORDER BY p.canonical_name, p.place_id LIMIT ?2`,
  ).bind(code, TOWN_PLACE_MAX).all<{ place_id: string; canonical_name: string; place_kind: string; locality_label: string | null; category: string | null }>());

  const eventScope = `FROM observation_event_sessions s JOIN places p ON p.place_id = s.field_id
    WHERE s.event_code IS NOT NULL AND trim(s.event_code) <> '' AND s.title IS NOT NULL AND trim(s.title) <> ''
      AND s.field_id IN (SELECT place_id FROM place_admin_assignment WHERE town_code = ?1)`;
  const eventRows = await safeAll(() => db.prepare(
    `SELECT s.session_id, s.title, s.started_at, s.ended_at, p.canonical_name AS place_name ${eventScope} ORDER BY s.started_at DESC, s.session_id LIMIT ?2`,
  ).bind(code, TOWN_EVENT_MAX).all<{ session_id: string; title: string; started_at: string; ended_at: string | null; place_name: string | null }>());
  const eventTotal = Number((await db.prepare(`SELECT COUNT(*) AS n ${eventScope}`).bind(code).first<{ n: number }>().catch(() => null))?.n ?? 0);

  const extWhere = `p.admin_unit_id = ?1 AND e.status = 'active' AND COALESCE(e.ends_at, e.starts_at) >= ?2 AND ${SOURCED}`;
  const extTotal = Number((await db.prepare(`SELECT COUNT(*) AS n FROM ext_events e JOIN ext_places p ON p.place_id = e.place_id WHERE ${extWhere}`).bind(code, day).first<{ n: number }>().catch(() => null))?.n ?? 0);
  const extRows = await safeAll(() => db.prepare(
    `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, p.name AS place_name, o.display_name AS organizer_name,
            rr.url AS url, ss.name AS source_name, rr.last_seen_at AS fetched_at
       FROM ext_events e
       JOIN ext_places p ON p.place_id = e.place_id
       LEFT JOIN ext_orgs o ON o.org_id = e.org_id
       JOIN ext_source_records rr ON rr.record_id = (${REP})
       JOIN ext_sources ss ON ss.source_id = rr.source_id
      WHERE ${extWhere}
      ORDER BY e.starts_at ASC, e.event_id ASC LIMIT ?3`,
  ).bind(code, day, TOWN_EVENT_MAX).all<{ event_id: string; title: string; starts_at: string; ends_at: string | null; all_day: number; place_name: string | null; organizer_name: string | null; url: string; source_name: string; fetched_at: string }>());
  const extItems: ExtEventCard[] = extRows.map((r) => ({
    event_id: r.event_id,
    title: r.title,
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    all_day: Boolean(r.all_day),
    venue_name: r.place_name?.trim() || null,
    organizer_name: r.organizer_name?.trim() || null,
    url: r.url,
    source_name: r.source_name,
    fetched_at: r.fetched_at,
  }));

  const jobShelf = await loadTownJobShelf(db, code, day, deps.jobHrefBase);

  return {
    ref,
    recordTotal,
    speciesTotal: fine.size,
    placeTotal,
    band,
    places: placeRows.map((p) => ({ id: p.place_id, name: p.canonical_name, kind: p.place_kind, locality: p.locality_label, category: p.category })),
    events: eventRows.map((e) => ({ id: e.session_id, title: e.title, startedAt: e.started_at, endedAt: e.ended_at, placeName: e.place_name })),
    eventTotal,
    extEvents: { items: extItems, total: Math.max(extTotal, extItems.length) },
    jobShelf,
  };
}

async function loadTownJobShelf(db: Db, code: string, day: string, hrefBase: string): Promise<RegionJobShelf> {
  const empty: RegionJobShelf = { items: [], total: 0 };
  try {
    const where = `p.admin_unit_id = ?1 AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}`;
    const total = Number((await db.prepare(`SELECT COUNT(*) AS n FROM ext_jobs j JOIN ext_places p ON p.place_id = j.place_id WHERE ${where}`).bind(code, day).first<{ n: number }>())?.n ?? 0);
    if (total <= 0) return empty;
    const rows = (await db.prepare(
      `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, p.name AS place_name, o.display_name AS organizer_name
         FROM ext_jobs j JOIN ext_places p ON p.place_id = j.place_id LEFT JOIN ext_orgs o ON o.org_id = j.org_id
        WHERE ${where}
        ORDER BY j.deadline_at IS NULL, j.deadline_at ASC, j.job_id ASC LIMIT ?3`,
    ).bind(code, day, JOB_SHELF_LOAD).all<{ job_id: string; title: string; category: string | null; employment_type: string | null; pay_text: string | null; deadline_at: string | null; place_name: string | null; organizer_name: string | null }>()).results ?? [];
    const refs = await loadRefs(db, rows.map((r) => r.job_id));
    const items: JobCard[] = rows.map((r) => {
      const list = refs.get(r.job_id) ?? [];
      return {
        job_id: r.job_id,
        title: r.title,
        organizer_name: r.organizer_name?.trim() || null,
        place_label: r.place_name?.trim() || null,
        employment_type: r.employment_type?.trim() || null,
        pay_text: r.pay_text?.trim() || null,
        deadline_at: r.deadline_at?.trim() || null,
        category: r.category,
        source_names: [...new Set(list.map((x) => x.source_name))],
        last_seen_at: list.reduce<string | null>((m, x) => (m === null || x.last_seen_at > m ? x.last_seen_at : m), null),
        conflicts: jobConflicts(list),
        href: `${hrefBase}/jobs/${encodeURIComponent(r.job_id)}`,
      };
    }).filter((c) => c.source_names.length > 0);
    return { items, total: Math.max(total, items.length) };
  } catch { return empty; }
}

export const townPageHasContent = (d: TownPageData): boolean =>
  d.recordTotal > 0 || d.placeTotal > 0 || d.eventTotal > 0 || d.extEvents.items.length > 0 || d.jobShelf.items.length > 0;

const TOWN_CSS = `
.rt-crumb{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.rt-crumb a{color:inherit;text-decoration:none}
.rt-sep{color:#A7B0A8;font-weight:400}
.rt-sub{margin:6px 0 0;font-size:15px;line-height:1.6;color:#55615A}
.rt-intro{margin:12px 0 0;font-size:16px;line-height:1.75;color:#17211B}
.rt-band{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-top:10px}
.rt-band a{display:block;color:inherit;text-decoration:none;min-width:0}
.rt-band img{display:block;width:100%;height:104px;object-fit:cover;border-radius:8px;background:#EDEFE7}
.rt-cap{margin-top:5px;font-size:12.5px;font-weight:600;line-height:1.5;color:#55615A;overflow-wrap:anywhere}
@media(min-width:1024px){.rt-band img{height:168px}}
.rt-cat{display:inline-flex;margin-top:4px;padding:2.5px 9px;border-radius:999px;background:#E9F0EB;color:#143F2E;font-size:12.5px;font-weight:700;white-space:nowrap}
a.rs-ev{display:block;color:inherit;text-decoration:none}
`;

const dayShort = (iso: string, lang: Lang): string => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "";
  return lang === "ja" ? `${Number(m[1])}月${Number(m[2])}日` : `${Number(m[1])}/${Number(m[2])}`;
};

function introText(L: Lang, name: string, d: TownPageData): string {
  const ev = d.eventTotal > 0 || d.extEvents.items.length > 0;
  const jobs = d.jobShelf.items.length > 0;
  const parts = [d.placeTotal > 0 ? "場所" : "", ev ? "行事" : "", jobs ? "募集" : ""].filter(Boolean);
  if (L === "ja") {
    const list = parts.length === 0 ? "記録" : parts.length === 1 ? parts[0]! : parts.length === 2 ? `${parts[0]}と${parts[1]}` : `${parts[0]}と${parts[1]}、${parts[2]}`;
    return `${name}で集まった${list}をまとめています。`;
  }
  const en = [d.placeTotal > 0 ? "places" : "", ev ? "events" : "", jobs ? "openings" : ""].filter(Boolean);
  return `Gathered in ${name}: ${en.length ? en.join(", ") : "records"}.`;
}

export function renderTownPage(options: {
  data: TownPageData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const { data } = options;
  const L = options.lang;
  const ref = data.ref;
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const cityBase = regionPath(L, ref.cityName);
  const base = townPath(L, ref.cityName, ref.code);
  const face = townFaceName(ref.name);
  const full = `${ref.cityName}${ref.wardName ?? ""}${ref.name}`;

  const stats: string[] = [];
  if (data.recordTotal > 0) stats.push(`<div class="rs-stat" data-town-stat="records"><b>${data.recordTotal}</b><span>${tr(L, "記録", "Records")}</span></div>`);
  if (data.speciesTotal > 0) stats.push(`<div class="rs-stat" data-town-stat="species"><b>${data.speciesTotal}</b><span>${tr(L, "記録された種", "Species recorded")}</span></div>`);
  if (data.placeTotal > 0) stats.push(`<div class="rs-stat" data-town-stat="places"><b>${data.placeTotal}</b><span>${tr(L, "場所", "Places")}</span></div>`);

  const sections: string[] = [];
  if (data.band.length > 0) {
    const cells = data.band.map((b) => {
      const cap = [b.label, dayShort(b.observedAt, L)].filter(Boolean).join(L === "ja" ? " ・ " : " · ");
      return `<a href="${esc(`${prefix}/observations/${encodeURIComponent(b.observationId)}`)}" data-town-photo="${esc(b.observationId)}"><img src="${esc(b.url)}" alt="" loading="lazy" width="160" height="104"><div class="rt-cap">${esc(cap)}</div></a>`;
    }).join("");
    sections.push(`<section data-town-shelf="band"><div class="rs-shelf-h"><h2>${tr(L, "最近の記録", "Recent records")}</h2></div><div class="rt-band">${cells}</div></section>`);
  }
  if (data.places.length > 0) {
    const rows = data.places.map((p) => {
      const cat = p.category && isPlaceCategoryId(p.category) ? placeCategoryDef(p.category).label : null;
      const meta = (L === "ja" ? PLACE_KIND_LABELS : PLACE_KIND_LABELS_EN)[p.kind] ?? "";
      return `<a class="rs-row" data-town-place="${esc(p.id)}" href="${esc(`${prefix}/places/${encodeURIComponent(p.id)}`)}"><span class="rs-b"><span class="rs-n">${esc(p.name)}</span>${cat ? `<span class="rt-cat">${esc(cat)}</span>` : ""}${meta ? `<span class="rs-m">${esc(meta)}</span>` : ""}</span>${CHEV_ICON}</a>`;
    }).join("");
    sections.push(`<section data-town-shelf="places"><div class="rs-shelf-h"><h2>${tr(L, "場所", "Places")}<small>${tr(L, `${data.placeTotal}か所`, String(data.placeTotal))}</small></h2></div>${rows}</section>`);
  }
  if (data.events.length > 0) {
    const rows = data.events.map((e) => {
      const when = eventTiming({ startedAt: e.startedAt, endedAt: e.endedAt }, L).whenLabel;
      return `<a class="rs-ev" data-town-event="${esc(e.id)}" href="${esc(`${prefix}/events/${encodeURIComponent(e.id)}/preview`)}"><div class="rs-ev-dt">${esc(when)}</div><div class="rs-ev-ti">${esc(e.title)}</div>${e.placeName ? `<div class="rs-ev-pl">${esc(e.placeName)}</div>` : ""}</a>`;
    }).join("");
    sections.push(`<section data-town-shelf="events"><div class="rs-shelf-h"><h2>${tr(L, "行事", "Events")}</h2></div>${rows}</section>`);
  }
  const ext = renderRegionExternalShelf(L, data.extEvents, undefined);
  if (ext) sections.push(ext);
  const jobs = renderRegionJobShelf(L, data.jobShelf);
  if (jobs) sections.push(jobs);

  const crumbParts = [
    `<a data-region-index-link="1" href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a>`,
    ref.prefName ? esc(ref.prefName) : "",
    `<a data-town-city-link="1" href="${esc(cityBase)}">${esc(ref.cityName)}</a>`,
    ref.wardName ? esc(ref.wardName) : "",
    `<span style="white-space:nowrap">${esc(face)}</span>`,
  ].filter(Boolean);
  const body = `<div class="iv-col rs-col" data-region-town="${esc(ref.code)}"><div class="rs-main">
    ${headBar(cityBase, L)}
    <nav class="iv-crumb rt-crumb" aria-label="${tr(L, "地域の階層", "Region hierarchy")}">${crumbParts.join(`<span class="rt-sep">›</span>`)}</nav>
    <h1 class="iv-title" style="margin-top:12px">${esc(face)}</h1>
    <div class="rt-sub">${tr(L, `${esc(full)}と、その周辺`, `${esc(full)} and around`)}</div>
    <p class="rt-intro">${esc(introText(L, face, data))}</p>
    ${stats.length ? `<div class="rs-stats">${stats.join("")}</div>` : ""}
    ${sections.join("")}
  </div></div>`;

  const hasShelf = data.events.length > 0 || data.extEvents.items.length > 0;
  const css = EXTRA_CSS + TOWN_CSS + (hasShelf ? EXT_SHELF_CSS : "") + (jobs ? JOB_CSS : "");
  const parts = L === "ja"
    ? [data.recordTotal > 0 ? `記録${data.recordTotal}件` : "", data.speciesTotal > 0 ? `生きもの${data.speciesTotal}種` : "", data.placeTotal > 0 ? `場所${data.placeTotal}か所` : ""].filter(Boolean)
    : [data.recordTotal > 0 ? `${data.recordTotal} records` : "", data.placeTotal > 0 ? `${data.placeTotal} places` : ""].filter(Boolean);
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, `${face}の記録・場所 | ZUKAN`, `Records and places in ${face} | ZUKAN`),
      description: tr(L, `${full}の記録と場所。${parts.join("、")}。ZUKANの公開記録から集めています。`, `Records and places in ${full}: ${parts.join(", ")}. Gathered from public records on ZUKAN.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: townPathNoLang(ref.cityName, ref.code),
      image: data.band[0]?.url ?? null,
    },
    title: face,
    extraCss: css,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: base,
    body,
    cspNonce: options.cspNonce,
    script: shareScript(L) + (jobs ? `\n${JOB_SHELF_SCRIPT}` : ""),
  });
}
