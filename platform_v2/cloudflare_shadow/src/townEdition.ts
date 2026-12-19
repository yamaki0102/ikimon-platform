import { regionPath, regionPathNoLang } from "./regionSlugs";
import { SEO_DEFAULT_ORIGIN, shell, tr } from "./invasiveMapV1";
import { PUBLIC_RECORD_FROM_SQL, loadAllRegionCounts } from "./regionCounts";
import { PLACE_KIND_LABELS, PLACE_KIND_LABELS_EN, regionKeyFromLabel, type RegionPlace, type RegionSurfaceData } from "./regionSurfaceV1";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { EXPLORE_UI_CSS, renderExploreSignupBand } from "./zukanSearchUi";
import { loadPublicFeatures } from "./featuresRead";

export const REGION_EDITION_FLAG = "REGION_EDITION_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export type TownEditionRecord = {
  id: string;
  label: string | null;
  title?: string | null;
  placeName?: string | null;
  placeId?: string | null;
  observedAt: string;
  photoUrl: string | null;
  areaLabel?: string | null;
};

export type TownEditionFeature = {
  slug: string;
  title: string;
  lead: string;
  publishedAt: string;
};

export type TownEditionData = {
  area: string;
  prefecture: string | null;
  recent: TownEditionRecord[];
  seasonalCandidates: TownEditionRecord[];
  neighborAreas: string[];
  neighborRecords: TownEditionRecord[];
  features?: TownEditionFeature[];
};

export type TownEditionComposition = {
  hero: (TownEditionRecord & { seasonal: boolean }) | null;
  arrivals: TownEditionRecord[];
  showNeighbor: boolean;
  promoteBasics: boolean;
  inviteFirst: boolean;
};

const FRESH_DAYS = 45;
const STALE_DAYS = 90;
const DAY_MS = 86_400_000;
const JST_TZ = "Asia/Tokyo";

function seasonMonths(month: number): number[] {
  if (month >= 3 && month <= 5) return [3, 4, 5];
  if (month >= 6 && month <= 8) return [6, 7, 8];
  if (month >= 9 && month <= 11) return [9, 10, 11];
  return [12, 1, 2];
}

function daysBetween(iso: string, now: Date): number {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Math.floor((now.getTime() - t) / DAY_MS);
}

export function composeTownEdition(input: {
  recent: TownEditionRecord[];
  seasonalCandidates: TownEditionRecord[];
  neighborRecords: TownEditionRecord[];
  recordTotal: number;
  placeTotal: number;
  jobCount: number;
  eventCount: number;
  now: Date;
}): TownEditionComposition {
  const withPhoto = input.recent.filter((r) => r.photoUrl);
  const newest = input.recent[0] ?? null;
  const freshHero = withPhoto.find((r) => daysBetween(r.observedAt, input.now) <= FRESH_DAYS) ?? null;
  let hero: TownEditionComposition["hero"] = null;
  if (freshHero) {
    hero = { ...freshHero, seasonal: false };
  } else {
    const seasonal = input.seasonalCandidates.find((r) => r.photoUrl) ?? null;
    if (seasonal) hero = { ...seasonal, seasonal: true };
    else if (withPhoto[0]) hero = { ...withPhoto[0], seasonal: false };
  }
  const arrivals = input.recent.filter((r) => r.id !== hero?.id).slice(0, 5);
  const stale = !newest || daysBetween(newest.observedAt, input.now) > STALE_DAYS;
  const showNeighbor = input.neighborRecords.length > 0 && (input.recordTotal === 0 || stale);
  const promoteBasics = input.recent.length + input.placeTotal + input.jobCount + input.eventCount < 4;
  return {
    hero,
    arrivals,
    showNeighbor,
    promoteBasics,
    inviteFirst: input.recordTotal === 0,
  };
}

async function safeAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

function shortEditionTitle(raw: unknown): string | null {
  const text = String(raw ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : text;
}

type AreaScope = { labels: string[]; ids: string[] };

async function loadAreaScope(db: Db, area: string): Promise<AreaScope> {
  const labels = new Set<string>([area]);
  const ids = new Set<string>();
  const linked = await safeAll(() => db.prepare(
    "SELECT m.record_id AS rid, r.public_area_label AS lbl FROM record_place_memberships m JOIN places p ON p.place_id = m.place_id JOIN readmodel_public_observations r ON r.observation_id = m.record_id WHERE p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL AND p.locality_label LIKE '%' || ?1 || '%' AND m.removed_at IS NULL AND m.membership_state = 'confirmed' AND m.public_precision = 'place' ORDER BY r.observed_at DESC LIMIT 500",
  ).bind(area).all<{ rid: string; lbl: string | null }>());
  for (const row of linked) {
    if (row.rid) ids.add(row.rid);
    if (row.lbl) labels.add(row.lbl);
  }
  return { labels: [...labels], ids: [...ids] };
}

async function loadAreaRecords(
  db: Db,
  area: string,
  photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>,
  limit: number,
  months?: number[],
  scope?: AreaScope,
): Promise<TownEditionRecord[]> {
  const monthFilter = months && months.length > 0
    ? ` AND CAST(substr(r.observed_at, 6, 2) AS INTEGER) IN (${months.map((m) => String(Math.trunc(m))).join(", ")})`
    : "";
  let where = "r.public_area_label = ?1";
  let binds: unknown[] = [area];
  if (scope && (scope.labels.length > 1 || scope.ids.length > 0)) {
    const labelMarks = scope.labels.map(() => "?").join(", ");
    const parts = [`r.public_area_label IN (${labelMarks})`];
    binds = [...scope.labels];
    if (scope.ids.length) {
      parts.push(`r.observation_id IN (${scope.ids.map(() => "?").join(", ")})`);
      binds = [...binds, ...scope.ids];
    }
    where = `(${parts.join(" OR ")})`;
  }
  const rows = await safeAll(() => db.prepare(
    `SELECT r.observation_id, r.taxon_label, r.observed_at, r.public_area_label AS area_label ${PUBLIC_RECORD_FROM_SQL} AND ${where}${monthFilter} ORDER BY r.observed_at DESC LIMIT ${limit}`,
  ).bind(...binds).all<{ observation_id: string; taxon_label: string | null; observed_at: string; area_label: string | null }>());
  const ids = rows.map((r) => r.observation_id);
  const photos = ids.length ? await photoLoader(ids).catch(() => new Map<string, string>()) : new Map<string, string>();
  const placeNames = new Map<string, string>();
  const placeIds = new Map<string, string>();
  if (ids.length) {
    const marks = ids.map(() => "?").join(", ");
    const memberRows = await safeAll(() => db.prepare(
      `SELECT m.record_id AS rid, m.place_id AS pid, p.canonical_name AS pname FROM record_place_memberships m JOIN places p ON p.place_id = m.place_id WHERE m.record_id IN (${marks}) AND m.removed_at IS NULL AND m.membership_state = 'confirmed' AND m.public_precision = 'place' AND p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL`,
    ).bind(...ids).all<{ rid: string; pid: string | null; pname: string }>());
    for (const row of memberRows) {
      if (!placeNames.has(row.rid) && row.pname) {
        placeNames.set(row.rid, row.pname);
        if (row.pid) placeIds.set(row.rid, row.pid);
      }
    }
  }
  const titleMap = new Map<string, string>();
  const noteMap = new Map<string, string>();
  if (ids.length) {
    const marks = ids.map(() => "?").join(", ");
    const titleRows = await safeAll(() => db.prepare(
      `SELECT observation_id, custom_title, signboard_title FROM record_title_index WHERE observation_id IN (${marks})`,
    ).bind(...ids).all<{ observation_id?: string | null; custom_title?: string | null; signboard_title?: string | null }>());
    for (const row of titleRows) {
      const id = String(row.observation_id ?? "");
      if (!id || titleMap.has(id)) continue;
      const title = shortEditionTitle(row.custom_title) ?? shortEditionTitle(row.signboard_title);
      if (title) titleMap.set(id, title);
    }
    const noteRows = await safeAll(() => db.prepare(
      `SELECT observation_id, note FROM observations WHERE observation_id IN (${marks})`,
    ).bind(...ids).all<{ observation_id?: string | null; note?: string | null }>());
    for (const row of noteRows) {
      const id = String(row.observation_id ?? "");
      if (!id || noteMap.has(id)) continue;
      const title = shortEditionTitle(row.note);
      if (title) noteMap.set(id, title);
    }
  }
  return rows.map((r) => ({
    id: r.observation_id,
    label: !isWeakTaxonLabel(r.taxon_label) ? String(r.taxon_label ?? "").normalize("NFKC").trim() || null : null,
    title: titleMap.get(r.observation_id) ?? noteMap.get(r.observation_id) ?? null,
    placeName: placeNames.get(r.observation_id) ?? null,
    placeId: placeIds.get(r.observation_id) ?? null,
    areaLabel: r.area_label && r.area_label !== area ? r.area_label : null,
    observedAt: r.observed_at,
    photoUrl: photos.get(r.observation_id) ?? null,
  }));
}

export async function loadTownEditionData(
  db: Db,
  area: string,
  photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>,
  ownRecordTotal: number,
  now: Date,
): Promise<TownEditionData> {
  const scope = await loadAreaScope(db, area);
  const recent = await loadAreaRecords(db, area, photoLoader, 30, undefined, scope);
  const months = seasonMonths(now.getMonth() + 1);
  const seasonalCandidates = await loadAreaRecords(db, area, photoLoader, 8, months, scope);
  let prefecture: string | null = null;
  let neighborAreas: string[] = [];
  let neighborRecords: TownEditionRecord[] = [];
  const newestStale = !recent[0] || daysBetween(recent[0].observedAt, now) > STALE_DAYS;
  if (ownRecordTotal === 0 || newestStale) {
    const items = (await loadAllRegionCounts(db, regionKeyFromLabel, 300).catch(() => [])) ?? [];
    const own = items.find((i) => i.area === area);
    prefecture = own?.prefecture ?? null;
    if (prefecture) {
      neighborAreas = items
        .filter((i) => i.prefecture === prefecture && i.area !== area && i.records > 0)
        .sort((a, b) => b.records - a.records)
        .slice(0, 2)
        .map((i) => i.area);
      for (const neighborArea of neighborAreas) {
        const records = await loadAreaRecords(db, neighborArea, photoLoader, 3);
        neighborRecords.push(...records.map((r) => ({ ...r, areaLabel: neighborArea })));
      }
    }
  }
  if (!prefecture) {
    const items = (await loadAllRegionCounts(db, regionKeyFromLabel, 300).catch(() => [])) ?? [];
    prefecture = items.find((i) => i.area === area)?.prefecture ?? null;
  }
  let features: TownEditionFeature[] = [];
  try {
    const entries = await loadPublicFeatures(db as unknown as Parameters<typeof loadPublicFeatures>[0], now.getTime());
    features = entries.slice(0, 4).map((entry) => ({
      slug: entry.slug,
      title: entry.title,
      lead: entry.lead,
      publishedAt: entry.publishedAt,
    }));
  } catch {
    features = [];
  }
  return { area, prefecture, recent, seasonalCandidates, neighborAreas, neighborRecords, features };
}

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export const TOWN_EDITION_CSS = `
.zk-page[data-region-edition]{gap:0}
.zk-masthead{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;border-bottom:3px double #143F2E;padding-bottom:12px;margin-top:6px}
.zk-masthead-name{font-size:34px;font-weight:800;line-height:1.3;margin:2px 0 0;overflow-wrap:anywhere}
.zk-masthead-date{text-align:right;font-size:14px;line-height:1.5;color:var(--muted);white-space:nowrap}
.zk-date-num{font-size:16px;font-weight:800;color:var(--ink);letter-spacing:.02em}
.zk-masthead-line{margin:10px 0 0;font-size:15px;line-height:1.75;color:var(--ink)}
.zk-hero-photo{margin:16px 0 0;border-radius:14px;overflow:hidden;background:var(--surface)}
.zk-hero-photo img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;background:var(--surface-2)}
.zk-hero-photo figcaption{padding:10px 12px;font-size:14px;line-height:1.65;color:var(--muted);background:#fff}
.zk-chip{display:inline-block;margin-right:8px;padding:1px 10px;border:1.5px solid var(--green);border-radius:999px;font-size:14px;font-weight:700;color:var(--green)}
.zk-lede{margin:14px 0 0;font-size:16px;line-height:1.8;color:var(--ink)}
.zk-feature-card{display:grid;gap:4px;margin-top:6px;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:#fff;color:var(--ink);text-decoration:none}
.zk-feature-title{display:block;font-size:17px;font-weight:800;line-height:1.45;overflow-wrap:anywhere}
.zk-feature-lead{display:block;font-size:15px;line-height:1.65;color:var(--muted);overflow-wrap:anywhere}
.ft-dates{display:block;font-size:14px;color:var(--muted)}
.zk-nophoto-tile{background:var(--surface);border:1px solid var(--line);color:var(--muted);font-size:14px;line-height:1.35}
img.zk-thumb{display:block;object-fit:cover}
.zk-back-link{margin-top:2px}
.zk-row-title{font-weight:800}
@media(min-width:720px){.zk-masthead-name{font-size:40px}.zk-hero-photo img{aspect-ratio:16/8}}
@media(max-width:390px){.zk-masthead-name{font-size:30px}}
`;

function jstDateParts(value: Date | string | null | undefined): { y: string; m: string; d: string } | null {
  if (!value) return null;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: JST_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return y && m && d ? { y, m, d } : null;
}

function jstDotDate(iso: string | null | undefined): string {
  const p = jstDateParts(iso);
  return p ? `${p.y}.${p.m}.${p.d}` : "";
}

function jstDayKey(iso: string | null | undefined): string {
  const p = jstDateParts(iso);
  return p ? `${p.y}-${p.m}-${p.d}` : "";
}

function jaShortDate(iso: string, lang: Lang): string {
  const p = jstDateParts(iso);
  if (!p) return "";
  return lang === "ja" ? `${Number(p.m)}月${Number(p.d)}日` : `${p.y}-${p.m}-${p.d}`;
}

function editionWeek(now: Date, lang: Lang): { todayKey: string; startKey: string; endKey: string; label: string } {
  const p = jstDateParts(now);
  const fallback = { todayKey: "", startKey: "", endKey: "", label: "" };
  if (!p) return fallback;
  const todayUtc = Date.UTC(Number(p.y), Number(p.m) - 1, Number(p.d));
  const dow = new Date(todayUtc).getUTCDay();
  const startMs = todayUtc - ((dow + 6) % 7) * DAY_MS;
  const endMs = startMs + 6 * DAY_MS;
  const keyOf = (ms: number): string => {
    const d = new Date(ms);
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    return `${d.getUTCFullYear()}-${mm}-${dd}`;
  };
  const start = new Date(startMs);
  const end = new Date(endMs);
  const sm = start.getUTCMonth() + 1;
  const sd = start.getUTCDate();
  const em = end.getUTCMonth() + 1;
  const ed = end.getUTCDate();
  return {
    todayKey: `${p.y}-${p.m}-${p.d}`,
    startKey: keyOf(startMs),
    endKey: keyOf(endMs),
    label: lang === "ja"
      ? (sm === em ? `${sm}月${sd}日〜${ed}日` : `${sm}月${sd}日〜${em}月${ed}日`)
      : `${sm}/${sd}–${em}/${ed}`,
  };
}

export function renderTownEditionPage(options: {
  data: RegionSurfaceData;
  edition: TownEditionData;
  composition: TownEditionComposition;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
  now: Date;
}): string {
  const { data, edition, composition } = options;
  const L = options.lang;
  const ja = L === "ja";
  const prefix = ja ? "/ja" : `/${L}`;
  const base = regionPath(L, data.area);
  const recordHref = (id: string) => `${prefix}/observations/${encodeURIComponent(id)}`;
  const placeHref = (id: string) => `${prefix}/places/${encodeURIComponent(id)}`;
  const recordTitle = (r: TownEditionRecord): string | null => shortEditionTitle(r.title) ?? shortEditionTitle(r.label) ?? shortEditionTitle(r.placeName) ?? null;
  const quoteTitle = (r: TownEditionRecord): string | null => shortEditionTitle(r.title) ?? shortEditionTitle(r.label) ?? null;
  const headline = (r: TownEditionRecord): string => recordTitle(r) ?? (ja ? `${jaShortDate(r.observedAt, L)}の記録` : `${jstDotDate(r.observedAt)} record`);
  const recordMeta = (r: TownEditionRecord): string => {
    const place = r.placeName ?? r.areaLabel ?? data.area;
    const date = jstDotDate(r.observedAt);
    return [place, date].filter(Boolean).join("・");
  };
  const thumbFor = (r: TownEditionRecord): string => r.photoUrl
    ? `<img class="zk-thumb" src="${esc(r.photoUrl)}" alt="" loading="lazy" width="64" height="64">`
    : `<span class="zk-thumb zk-nophoto-tile">${esc(tr(L, "写真なし", "No photo"))}</span>`;
  const rowHtml = (r: TownEditionRecord, meta: string): string =>
    `<a class="zk-record-row" data-region-edition-record="${esc(r.id)}" href="${esc(recordHref(r.id))}">${thumbFor(r)}<span class="zk-row-main"><span class="zk-row-title">${esc(headline(r))}</span><span class="zk-row-meta" style="display:block">${esc(meta)}</span></span></a>`;
  const placeLink = (placeId: string | null | undefined, name: string | null | undefined): string => {
    if (!name) return "";
    return placeId ? `<a class="zk-link" href="${esc(placeHref(placeId))}">${esc(name)}</a>` : esc(name);
  };

  const todayParts = jstDateParts(options.now);
  const dateNum = todayParts ? `${todayParts.y}.${todayParts.m}.${todayParts.d}` : "";
  const weekday = new Intl.DateTimeFormat(ja ? "ja-JP" : "en-US", { weekday: "long", timeZone: JST_TZ }).format(options.now);
  const week = editionWeek(options.now, L);
  const heroId = composition.hero?.id ?? null;
  const nonHero = edition.recent.filter((r) => r.id !== heroId);
  const todayRecord = nonHero.find((r) => jstDayKey(r.observedAt) === week.todayKey) ?? edition.recent.find((r) => jstDayKey(r.observedAt) === week.todayKey);

  const todayTitle = todayRecord ? quoteTitle(todayRecord) : null;
  const todayPlace = todayRecord ? placeLink(todayRecord.placeId, todayRecord.placeName ?? todayRecord.areaLabel ?? null) : "";
  const mastheadLine = todayRecord && todayTitle
    ? `<p class="zk-masthead-line" data-region-edition-today="1">${esc(tr(L, "今日の記録から：", "From today's records: "))}<a class="zk-link" href="${esc(recordHref(todayRecord.id))}">${esc(todayTitle)}</a>${todayPlace ? `（${todayPlace}）` : ""}</p>`
    : "";

  const hero = composition.hero && composition.hero.photoUrl ? composition.hero : null;
  const heroTitle = hero ? headline(hero) : null;
  const heroCaption = hero
    ? `<figcaption>${hero.seasonal ? `<span class="zk-chip">${esc(tr(L, "季節の記録", "From this season"))}</span>` : ""}${heroTitle ? `${esc(heroTitle)}。` : ""}${esc(jstDotDate(hero.observedAt))} ${esc(tr(L, "撮影。", "photographed."))}<a class="zk-link" href="${esc(recordHref(hero.id))}">${esc(tr(L, "この写真の記録を見る", "View this record"))}</a>${hero.placeName ? `（${placeLink(hero.placeId, hero.placeName)}）` : ""}</figcaption>`
    : "";
  const heroHtml = hero
    ? `<figure class="zk-hero-photo" data-region-edition-hero="1"><img src="${esc(hero.photoUrl)}" alt="${esc(heroTitle ?? "")}" loading="eager" decoding="async">${heroCaption}</figure>`
    : "";

  const zeroPlace = !hero && data.recordTotal === 0 ? [...data.places].sort((a, b) => String(a.reading ?? a.name).localeCompare(String(b.reading ?? b.name), "ja")).find((p) => p.photoUrl) : null;
  const zeroHeroHtml = zeroPlace && zeroPlace.photoUrl
    ? `<figure class="zk-hero-photo" data-region-edition-place-hero="1"><img src="${esc(zeroPlace.photoUrl)}" alt="${esc(zeroPlace.name)}" loading="eager" decoding="async"><figcaption><a class="zk-link" href="${esc(placeHref(zeroPlace.id))}">${esc(zeroPlace.name)}</a></figcaption></figure>`
    : "";

  const zeroLede = (composition.inviteFirst || data.recordTotal === 0) && !hero && edition.recent.length === 0
    ? `<p class="zk-lede" data-region-edition-lede="1">${esc(tr(L, `${data.area}の記録は、まだ集まっていません。見つけたものに題と日付を付けて残すと、ここに集まります。写真があるものも、声だけのものも、場所がまだ決まっていないものもあります。`, `No records have been gathered in ${data.area} yet. Add a title and date to what you find and it gathers here. Some entries have photos, some only words, and some have no place decided yet.`))}</p>`
    : "";

  const recordsAllHref = `${prefix}/records?view=public`;
  const weeklyRows = nonHero.filter((r) => {
    const key = jstDayKey(r.observedAt);
    return Boolean(key && key >= week.startKey && key <= week.endKey);
  });
  const showWeek = weeklyRows.length > 0 && data.recordTotal > 3;
  const recentRows = showWeek ? weeklyRows.slice(0, 4) : nonHero.slice(0, 3);
  const recordsHtml = recentRows.length > 0
    ? showWeek
      ? `<section data-region-edition-section="week"><h2 class="zk-h">${esc(tr(L, `今週の記録（${week.label}）`, `This week's records (${week.label})`))}</h2>${recentRows.map((r) => rowHtml(r, recordMeta(r))).join("")}<a class="zk-link zk-see-all" data-region-edition-see-all="week" href="${esc(recordsAllHref)}">${esc(tr(L, "今週の記録をすべて見る", "See all of this week's records"))}</a></section>`
      : `<section data-region-edition-section="recent"><h2 class="zk-h">${esc(tr(L, "最近の記録", "Recent records"))}</h2>${recentRows.map((r) => rowHtml(r, recordMeta(r))).join("")}${data.recordTotal > (hero ? 1 : 0) + recentRows.length ? `<a class="zk-link zk-see-all" data-region-edition-see-all="recent" href="${esc(recordsAllHref)}">${esc(tr(L, "記録をすべて見る", "See all records"))}</a>` : ""}</section>`
    : "";

  const feature = (edition.features ?? [])[0];
  const featureHtml = feature
    ? `<section data-region-edition-section="feature"><h2 class="zk-h">${esc(tr(L, "特集", "Features"))}</h2><a class="zk-feature-card" data-region-edition-feature="${esc(feature.slug)}" href="${esc(`${prefix}/features/${encodeURIComponent(feature.slug)}`)}"><span class="zk-feature-title">${esc(feature.title)}</span>${feature.lead ? `<span class="zk-feature-lead">${esc(feature.lead)}</span>` : ""}${feature.publishedAt ? `<span class="ft-dates">${esc(tr(L, `公開日 ${jstDotDate(feature.publishedAt)}`, `Published ${jstDotDate(feature.publishedAt)}`))}</span>` : ""}</a><a class="zk-link zk-see-all" href="${esc(`${prefix}/features`)}">${esc(tr(L, "特集の一覧を見る", "All features"))}</a></section>`
    : "";

  const sortedPlaces = [...data.places].sort((a, b) => {
    const ar = String(a.reading ?? "").normalize("NFKC").trim() || String(a.name).normalize("NFKC").trim();
    const br = String(b.reading ?? "").normalize("NFKC").trim() || String(b.name).normalize("NFKC").trim();
    return ar.localeCompare(br, "ja") || a.name.localeCompare(b.name, "ja") || a.id.localeCompare(b.id);
  });
  const shownPlaces = sortedPlaces.slice(0, 5);
  const placeRow = (p: RegionPlace): string => {
    const desc = shortEditionTitle(p.summary) ?? [p.locality, (ja ? PLACE_KIND_LABELS : PLACE_KIND_LABELS_EN)[p.kind]].filter(Boolean).join(ja ? "・" : " · ");
    const thumb = p.photoUrl
      ? `<img class="zk-thumb" src="${esc(p.photoUrl)}" alt="" loading="lazy" width="64" height="64">`
      : `<span class="zk-thumb zk-nophoto-tile">${esc(tr(L, "写真なし", "No photo"))}</span>`;
    return `<a class="zk-place-row" data-region-edition-place="${esc(p.id)}" href="${esc(placeHref(p.id))}">${thumb}<span class="zk-row-main"><span class="zk-row-name">${esc(p.name)}</span>${desc ? `<span class="zk-row-desc" style="display:block">${esc(desc)}</span>` : ""}</span></a>`;
  };
  const placesHtml = shownPlaces.length > 0
    ? `<section data-region-edition-section="places"><h2 class="zk-h">${esc(tr(L, `${data.area}の場所`, `Places in ${data.area}`))}</h2>${shownPlaces.map(placeRow).join("")}${data.placeTotal > 0 ? `<a class="zk-link zk-see-all" href="${esc(`${base}/places`)}">${esc(tr(L, "場所をすべて見る", "All places"))}</a>` : ""}</section>`
    : "";

  type EditionListing = { kind: "event" | "job"; id: string; title: string; when: string; place: string | null; href: string };
  const eventItems: EditionListing[] = [];
  const shelfV2 = data.eventShelfV2 && data.eventShelfV2.items.length > 0 ? data.eventShelfV2 : null;
  if (shelfV2) {
    for (const i of shelfV2.items) {
      eventItems.push({
        kind: "event",
        id: i.id,
        title: i.title,
        when: i.starts_at,
        place: i.venue_name ?? null,
        href: i.kind === "zukan_event" ? `${prefix}/events/${encodeURIComponent(i.id)}/preview` : `${base}/events/${encodeURIComponent(i.id)}`,
      });
    }
  } else {
    for (const e of data.events) {
      eventItems.push({ kind: "event", id: e.id, title: e.title, when: e.startedAt, place: null, href: `${prefix}/events/${encodeURIComponent(e.id)}/preview` });
    }
    for (const e of data.extEvents ?? []) {
      eventItems.push({ kind: "event", id: e.event_id, title: e.title, when: e.starts_at, place: e.venue_name ?? null, href: `${base}/events/${encodeURIComponent(e.event_id)}` });
    }
  }
  const jobItems: EditionListing[] = (data.jobShelf?.items ?? []).map((j) => ({
    kind: "job",
    id: j.job_id,
    title: j.title,
    when: j.deadline_at ?? "",
    place: j.place_label ?? j.organizer_name ?? null,
    href: j.href || `${base}/jobs/${encodeURIComponent(j.job_id)}`,
  }));
  const listings = [...eventItems, ...jobItems].slice(0, 5);
  const listingRow = (x: EditionListing): string => {
    const meta = [jstDotDate(x.when), x.place].filter(Boolean).join("・");
    const tile = x.kind === "event" ? tr(L, "行事", "Event") : tr(L, "募集", "Opening");
    return `<a class="zk-place-row" data-region-edition-listing="${esc(x.kind)}:${esc(x.id)}" href="${esc(x.href)}"><span class="zk-thumb zk-nophoto-tile">${esc(tile)}</span><span class="zk-row-main"><span class="zk-row-name">${esc(x.title)}</span>${meta ? `<span class="zk-row-desc" style="display:block">${esc(meta)}</span>` : ""}</span></a>`;
  };
  const listAllHref = eventItems.length > 0 ? `${base}/events` : `${base}/jobs`;
  const eventsHtml = listings.length > 0
    ? `<section data-region-edition-section="listings"><h2 class="zk-h">${esc(tr(L, "催し・募集", "Events and openings"))}</h2>${listings.map(listingRow).join("")}<a class="zk-link zk-see-all" href="${esc(listAllHref)}">${esc(tr(L, "催し・募集をすべて見る", "All events and openings"))}</a></section>`
    : "";

  const neighborHtml = composition.showNeighbor
    ? `<section data-region-edition-section="neighbor"><h2 class="zk-h">${esc(tr(L, "となり町から", "From nearby areas"))}</h2>${edition.neighborRecords.map((r) => {
        const title = recordTitle(r) ?? tr(L, `${r.areaLabel ?? data.area}の記録`, `A record from ${r.areaLabel ?? data.area}`);
        const meta = `${jstDotDate(r.observedAt)}・${r.areaLabel ?? ""}（${tr(L, "となり町", "nearby")}）`;
        return `<a class="zk-record-row" data-region-edition-neighbor="${esc(r.id)}" href="${esc(recordHref(r.id))}">${thumbFor(r)}<span class="zk-row-main"><span class="zk-row-title">${esc(title)}</span><span class="zk-row-meta" style="display:block">${esc(meta)}</span></span></a>`;
      }).join("")}</section>`
    : "";

  const closingHtml = `<p class="zk-closing" data-region-edition-closing="1">${esc(tr(L, "今日の紙面はここまで", "That is all for today's edition"))}</p><a class="zk-link zk-back-link" href="${esc(`${prefix}/regions`)}">${esc(tr(L, "ほかの地域を見る", "See other areas"))}</a>${renderExploreSignupBand(prefix, !ja, options.authenticated)}`;

  const body = `<div class="zk-page" data-region-edition="${esc(data.area)}">
    <div class="zk-masthead">
      <h1 class="zk-masthead-name">${esc(data.area)}</h1>
      <div class="zk-masthead-date"><span class="zk-date-num">${esc(dateNum)}</span><br>${esc(weekday)}</div>
    </div>
    ${mastheadLine}
    ${heroHtml}
    ${zeroHeroHtml}
    ${zeroLede}
    ${recordsHtml}
    ${featureHtml}
    ${placesHtml}
    ${eventsHtml}
    ${neighborHtml}
    ${closingHtml}
  </div>`;
  return shell({
    footer: true,
    title: `${data.area} | ZUKAN`,
    seo: {
      title: `${data.area} | ZUKAN`,
      description: ja ? `${data.area}の記録・場所・催し・特集を集めた地域トップです。` : `The local edition for ${data.area}: records, places, events and features.`,
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: regionPathNoLang(data.area),
      image: hero?.photoUrl ?? zeroPlace?.photoUrl ?? null,
    },
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName ?? null,
    avatarUrl: options.avatarUrl ?? null,
    pathname: base,
    body,
    cspNonce: options.cspNonce ?? null,
    extraCss: EXPLORE_UI_CSS + TOWN_EDITION_CSS,
    activeNav: "regions",
  });
}
