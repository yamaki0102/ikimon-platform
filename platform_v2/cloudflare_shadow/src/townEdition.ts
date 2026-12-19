import { renderEventShelfV2 } from "./externalAggregation/eventCardV2";
import { renderRegionExternalShelf } from "./externalAggregation/regionShelf";
import { renderRegionJobShelf } from "./externalAggregation/jobs";
import { regionPath, regionPathNoLang } from "./regionSlugs";
import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { PUBLIC_RECORD_FROM_SQL, loadAllRegionCounts } from "./regionCounts";
import { PLACE_KIND_LABELS, PLACE_KIND_LABELS_EN, regionKeyFromLabel, type RegionSurfaceData } from "./regionSurfaceV1";
import { isWeakTaxonLabel } from "./taxonNameResolver";

export const REGION_EDITION_FLAG = "REGION_EDITION_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export type TownEditionRecord = {
  id: string;
  label: string | null;
  placeName?: string | null;
  observedAt: string;
  photoUrl: string | null;
  areaLabel?: string | null;
};

export type TownEditionData = {
  area: string;
  prefecture: string | null;
  recent: TownEditionRecord[];
  seasonalCandidates: TownEditionRecord[];
  neighborAreas: string[];
  neighborRecords: TownEditionRecord[];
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
  if (ids.length) {
    const marks = ids.map(() => "?").join(", ");
    const memberRows = await safeAll(() => db.prepare(
      `SELECT m.record_id AS rid, p.canonical_name AS pname FROM record_place_memberships m JOIN places p ON p.place_id = m.place_id WHERE m.record_id IN (${marks}) AND m.removed_at IS NULL AND m.membership_state = 'confirmed' AND m.public_precision = 'place' AND p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL`,
    ).bind(...ids).all<{ rid: string; pname: string }>());
    for (const row of memberRows) {
      if (!placeNames.has(row.rid) && row.pname) placeNames.set(row.rid, row.pname);
    }
  }
  return rows.map((r) => ({
    id: r.observation_id,
    label: !isWeakTaxonLabel(r.taxon_label) ? String(r.taxon_label ?? "").normalize("NFKC").trim() || null : null,
    placeName: placeNames.get(r.observation_id) ?? null,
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
  return { area, prefecture, recent, seasonalCandidates, neighborAreas, neighborRecords };
}

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));

function jaDateLabel(iso: string, lang: Lang): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  if (lang === "ja") return `${t.getFullYear()}年${t.getMonth() + 1}月${t.getDate()}日`;
  return t.toISOString().slice(0, 10);
}

function jaShortDate(iso: string, lang: Lang): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  if (lang === "ja") return `${t.getMonth() + 1}月${t.getDate()}日`;
  return t.toISOString().slice(0, 10);
}

export const TOWN_EDITION_CSS = `
.te-masthead{border-bottom:3px double #143F2E;padding-bottom:12px;margin-top:6px}
.te-edition{font-size:13px;color:#55615A;font-weight:700;letter-spacing:.08em}
.te-title{font-size:34px;font-weight:800;line-height:1.3;margin:2px 0 0}
.te-dateline{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:14px;color:#55615A;margin-top:4px}
.te-hero{margin-top:18px;background:#fff;border:1px solid #DDE2DC;border-radius:16px;overflow:hidden}
.te-hero img{width:100%;height:340px;object-fit:cover;display:block}
.te-hero-body{padding:16px 18px 18px}
.te-chip{display:inline-block;font-size:13px;font-weight:800;color:#143F2E;border:2px solid #143F2E;border-radius:999px;padding:1px 12px;margin-bottom:8px}
.te-hero h2{font-size:24px;font-weight:800;line-height:1.45;margin:0}
.te-lead{font-size:15.5px;margin-top:4px}
.te-meta{font-size:13.5px;color:#55615A;margin-top:6px}
.te-block{margin-top:30px}
.te-block>h2{font-size:20px;font-weight:800;border-bottom:2px solid #143F2E;padding-bottom:6px;margin:0 0 12px}
.te-block>h2 .te-from{font-size:14px;color:#55615A;font-weight:700;margin-left:.6em}
.te-rows{display:grid;gap:2px;background:#DDE2DC;border:1px solid #DDE2DC;border-radius:14px;overflow:hidden}
.te-row{background:#fff;display:flex;gap:14px;align-items:center;padding:10px 14px;color:#17211B}
.te-row img{width:76px;height:76px;object-fit:cover;border-radius:10px;flex:0 0 auto}
.te-row .te-t{font-weight:800;font-size:16px;color:#245C3A}
.te-row .te-d{font-size:13.5px;color:#55615A;display:block}
.te-places{display:grid;gap:14px}
.te-place{background:#fff;border:1px solid #DDE2DC;border-radius:14px;padding:14px 16px;color:#17211B}
.te-place .te-t{font-weight:800;font-size:17px;color:#245C3A}
.te-place .te-d{font-size:13.5px;color:#55615A;display:block}
.te-basics{background:#fff;border:1px solid #DDE2DC;border-radius:14px;padding:16px 18px}
.te-basics ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.te-basics li a{font-size:15.5px;font-weight:700}
.te-basics li span{display:block;font-size:13px;color:#55615A}
.te-join{margin-top:30px;background:#143F2E;color:#fff;border-radius:16px;padding:20px}
.te-join h2{font-size:20px;font-weight:800;margin:0}
.te-join p{font-size:15px;margin-top:4px}
.te-join .te-btn{display:inline-block;background:#fff;color:#143F2E;font-weight:800;padding:11px 24px;border-radius:999px;margin-top:12px}
.te-cta{margin-top:14px}
.te-cta-btn{display:inline-block;background:#143F2E;color:#fff;font-weight:800;padding:11px 24px;border-radius:999px}
@media (min-width:900px){.te-places{grid-template-columns:repeat(3,1fr)}.te-basics ul{grid-template-columns:1fr 1fr}.te-hero img{height:420px}}
`;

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
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const base = regionPath(L, data.area);
  const recordHref = (id: string) => `${prefix}/observations/${encodeURIComponent(id)}`;
  const recordTitle = (r: TownEditionRecord): string | null => r.label ?? r.placeName ?? null;
  const rowHtml = (r: TownEditionRecord, meta: string) => {
    const title = recordTitle(r);
    const text = title
      ? `<span><span class="te-t">${esc(title)}</span><span class="te-d">${esc(meta)}</span></span>`
      : `<span><span class="te-t">${esc(meta)}</span></span>`;
    return `<a class="te-row" href="${esc(recordHref(r.id))}">${r.photoUrl ? `<img src="${esc(r.photoUrl)}" alt="" loading="lazy">` : ""}${text}</a>`;
  };

  const heroTitle = composition.hero ? recordTitle(composition.hero) : null;
  const heroHtml = composition.hero
    ? `<article class="te-hero">${composition.hero.photoUrl ? `<img src="${esc(composition.hero.photoUrl)}" alt="">` : ""}
        <div class="te-hero-body">${composition.hero.seasonal ? `<span class="te-chip">${tr(L, "季節の記録", "From this season")}</span>` : ""}
        <h2>${esc(heroTitle ?? tr(L, `${jaShortDate(composition.hero.observedAt, L)}の記録`, `Recorded on ${jaShortDate(composition.hero.observedAt, L)}`))}</h2>
        ${heroTitle ? `<p class="te-lead">${esc(tr(L, `${jaDateLabel(composition.hero.observedAt, L)}、${composition.hero.placeName ?? composition.hero.areaLabel ?? data.area}での記録です。`, `${jaDateLabel(composition.hero.observedAt, L)} in ${composition.hero.placeName ?? composition.hero.areaLabel ?? data.area}.`))}</p>` : ""}
        <p class="te-meta">${esc(composition.hero.areaLabel ?? data.area)}</p></div>
      </article>`
    : "";

  const arrivalsHtml = composition.arrivals.length > 0
    ? `<section class="te-block"><h2>${tr(L, "町の新着", "New in this area")}</h2><div class="te-rows">${composition.arrivals.map((r) => rowHtml(r, `${jaShortDate(r.observedAt, L)}・${r.areaLabel ?? data.area}`)).join("")}</div></section>`
    : "";

  const placesHtml = data.placeTotal > 0
    ? `<section class="te-block"><h2>${tr(L, "町の場所", "Places")}</h2><div class="te-places">${data.places.map((p) => {
      const meta = [(L === "ja" ? PLACE_KIND_LABELS : PLACE_KIND_LABELS_EN)[p.kind], p.locality].filter(Boolean).join(" ・ ");
      return `<a class="te-place" href="${esc(`${prefix}/places/${encodeURIComponent(p.id)}`)}"><span class="te-t">${esc(p.name)}</span>${meta ? `<span class="te-d">${esc(meta)}</span>` : ""}</a>`;
    }).join("")}</div></section>`
    : "";

  const shelfV2 = data.eventShelfV2 && data.eventShelfV2.items.length > 0 ? data.eventShelfV2 : null;
  const eventsHtml = shelfV2
    ? renderEventShelfV2({
      lang: L,
      base,
      total: shelfV2.total,
      items: shelfV2.items.map((i) => ({
        id: i.id, kind: i.kind, title: i.title, starts_at: i.starts_at, ends_at: i.ends_at, all_day: i.all_day,
        venue_name: i.venue_name, source_name: i.source_name, fee_text: i.fee_text, apply_required: i.apply_required,
        capacity_text: i.capacity_text, event_state: i.event_state ?? null, tags: i.tags, photo_url: i.photo_url,
        href: i.kind === "zukan_event" ? `${prefix}/events/${encodeURIComponent(i.id)}/preview` : `${base}/events/${encodeURIComponent(i.id)}`,
      })),
    })
    : renderRegionExternalShelf(L, data.extEvents?.length ? { items: data.extEvents, total: data.extEventTotal ?? data.extEvents.length } : null, `${base}/events`);
  const jobsHtml = renderRegionJobShelf(L, data.jobShelf);
  const columnsHtml = eventsHtml || jobsHtml
    ? `<section class="te-block"><h2>${tr(L, "欄", "Columns")}</h2>${jobsHtml ?? ""}${eventsHtml ?? ""}</section>`
    : "";

  const townLinks = (data.townShelf?.items ?? []).slice(0, 12).map((t) =>
    `<li><a href="${esc(`${base}/town/${t.code}`)}">${esc(t.name)}</a><span>${t.records > 0 ? tr(L, `記録 ${t.records}件`, `${t.records} records`) : ""}</span></li>`).join("");
  const basicsHtml = `<section class="te-block"><h2>${tr(L, "町のきほん", "Basics")}</h2><div class="te-basics"><ul>
    <li><a href="${esc(`${base}/places`)}">${tr(L, "場所の一覧", "All places")}</a><span>${tr(L, `${data.area}の場所をすべて見る`, "Every place in this area")}</span></li>
    <li><a href="${esc(`${base}/species`)}">${tr(L, "地域の種一覧", "Species in this area")}</a><span>${tr(L, "この地域で記録された生きもの", "Wildlife recorded here")}</span></li>
    <li><a href="${esc(`${base}/invasive`)}">${tr(L, "外来種の記録", "Invasive species")}</a><span>${tr(L, "地域の外来種の資料", "Reference material")}</span></li>
    <li><a href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a><span>${tr(L, "ほかの地域の地方版へ", "Other local editions")}</span></li>
    ${base.endsWith("/hamamatsu") ? `<li><a href="${esc(`${prefix}/food`)}">${tr(L, "浜松の食の地図", "Hamamatsu food map")}</a><span>${tr(L, "地区ごとの飲食店とメニュー", "Restaurants and menus by district")}</span></li>` : ""}
    ${townLinks}
  </ul></div></section>`;

  const neighborHtml = composition.showNeighbor
    ? `<section class="te-block"><h2>${tr(L, "となり町から", "From nearby areas")}</h2><div class="te-rows">${edition.neighborRecords.map((r) => {
      const title = recordTitle(r) ?? tr(L, `${r.areaLabel ?? data.area}の記録`, `A record from ${r.areaLabel ?? data.area}`);
      return `<a class="te-row" href="${esc(recordHref(r.id))}">${r.photoUrl ? `<img src="${esc(r.photoUrl)}" alt="" loading="lazy">` : ""}<span><span class="te-t">${esc(title)}</span><span class="te-d">${esc(jaShortDate(r.observedAt, L))}・${esc(r.areaLabel ?? "")}（${tr(L, "となり町", "nearby")}）</span></span></a>`;
    }).join("")}</div></section>`
    : "";

  const inviteHtml = composition.inviteFirst
    ? `<section class="te-join"><h2>${tr(L, `この町の最初の1枚を、残しませんか`, "Leave the first photo of this area")}</h2><p>${tr(L, `${data.area}の記録はまだありません。近所で見つけたものを一枚撮るだけで、この町の紙面に載ります。`, "There are no records here yet. One photo of something nearby is enough to start this page.")}</p><a class="te-btn" href="${esc(`${prefix}/record`)}">${tr(L, "記録する", "Record")}</a></section>`
    : "";

  const weekday = new Intl.DateTimeFormat(L === "ja" ? "ja-JP" : "en-US", { weekday: "short", timeZone: "Asia/Tokyo" }).format(options.now);
  const jstParts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "numeric", day: "numeric", timeZone: "Asia/Tokyo" }).formatToParts(options.now);
  const jst = (type: string) => jstParts.find((p) => p.type === type)?.value ?? "";
  const dateLine = L === "ja"
    ? `${jst("year")}年${jst("month")}月${jst("day")}日（${weekday}）`
    : `${jst("year")}-${jst("month").padStart(2, "0")}-${jst("day").padStart(2, "0")}`;
  const body = `<div class="iv-col" data-region-edition="${esc(data.area)}">
    ${headBar(`${prefix}/map`, L)}
    <div class="te-masthead">
      <p class="te-edition">${tr(L, "地方版", "Local edition")}${edition.prefecture ? `・${esc(edition.prefecture)}` : ""}</p>
      <h1 class="te-title">${esc(data.area)}</h1>
      <div class="te-dateline"><span>${esc(dateLine)}</span><a href="${esc(`${prefix}/`)}">${tr(L, "ZUKAN全体のトップへ", "ZUKAN top")}</a></div>
    </div>
    <div class="te-cta"><a class="te-cta-btn" href="${esc(`${prefix}/record`)}">${tr(L, "この地域で記録する", "Record in this area")}</a></div>
    ${composition.promoteBasics ? basicsHtml : ""}
    ${heroHtml}
    ${arrivalsHtml}
    ${placesHtml}
    ${columnsHtml}
    ${neighborHtml}
    ${composition.promoteBasics ? "" : basicsHtml}
    ${inviteHtml}
  </div>`;
  return shell({
    footer: true,
    title: `${data.area} | ZUKAN`,
    seo: {
      title: `${data.area} | ZUKAN`,
      description: L === "ja" ? `${data.area}の記録・場所・仕事・催しを集めた地方版の一面です。` : `The local edition for ${data.area}: records, places, openings and events.`,
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: regionPathNoLang(data.area),
      image: composition.hero?.photoUrl ?? null,
    },
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName ?? null,
    avatarUrl: options.avatarUrl ?? null,
    pathname: base,
    body,
    cspNonce: options.cspNonce ?? null,
    extraCss: TOWN_EDITION_CSS,
    activeNav: "regions",
  });
}
