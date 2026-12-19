import { browserSecurityHeaders, createHtmlCspNonce } from "./core/shared";
import { tr } from "./invasiveMapV1";
import { regionPath } from "./regionSlugs";
import { eventsV2OrganizerLabel } from "./zukanEventsV2";
import { eventStateLabel, type EventStateCode } from "./zukanEventUi";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { esc, jstParts, nb, purposeChipLabel, renderTitleUnits } from "./externalAggregation/eventCardV2";
import {
  eventJstDay,
  jstDay,
  joinEventPurposeFilters,
  loadFirstPhotoByPlaceId,
  matchesEventPurposeFilters,
  parseEventPurposeFilters,
  toggleEventPurposeFilter,
  parseEventSortMs,
  type EventPurposeFilter,
  type PhotoUrlLoader,
  type ProtectedCheck,
} from "./externalAggregation/eventFacts";
import { loadRegionEventShelfV2, type RegionEventShelfV2Item } from "./externalAggregation/regionShelf";
import { buildSavedFilterView, normalizeFilterParams, type SavedFilterView } from "./eventSavedFilters";
import type { SavedDatabase } from "./savedItems";

export const EVENTS_PORTAL_V2_FLAG = "EVENTS_PORTAL_V2_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";
type SessionLike = { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null;

export const PORTAL_HOME_AREA = "浜松市";
export const PORTAL_NEIGHBORS: Record<string, readonly { name: string; minutes: number }[]> = {
  "浜松市": [
    { name: "磐田市", minutes: 30 },
    { name: "袋井市", minutes: 40 },
    { name: "湖西市", minutes: 45 },
    { name: "掛川市", minutes: 50 },
  ],
};
export const PORTAL_PREFECTURE = "静岡県";
export const PORTAL_CHIPS: readonly EventPurposeFilter[] = ["weekend", "free", "nopaid", "kids", "rain", "noreserve"];
export const PORTAL_TOP_COUNT = 6;
export const PORTAL_ALL_COUNT = 60;
const CANDIDATE_LIMIT = 120;
const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type PortalItem = {
  id: string;
  kind: "ext_event" | "zukan_event";
  title: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  venue: string | null;
  city: string;
  minutes: number | null;
  organizer: string | null;
  sourceName: string | null;
  url: string | null;
  fetchedAt: string | null;
  firstSeenAt: string | null;
  tags: readonly EventPurposeFilter[];
  placeId: string | null;
  photo: string | null;
  eventState: EventStateCode | null;
};

export type PortalRegionRow = { name: string; minutes: number; total: number };
export type PortalData = { items: PortalItem[]; regions: PortalRegionRow[]; grandTotal: number };
export type PortalDeps = { photoLoader?: PhotoUrlLoader; isProtected?: ProtectedCheck };

type PortalDb = Parameters<typeof loadRegionEventShelfV2>[0];

function toItem(it: RegionEventShelfV2Item, city: string, home: string, minutes: number | null): PortalItem {
  const outside = city !== home;
  const venue = it.venue_name ? (outside ? `${it.venue_name}（${city}）` : it.venue_name) : outside ? city : null;
  return {
    id: it.id,
    kind: it.kind,
    title: it.title,
    startsAt: it.starts_at,
    endsAt: it.ends_at,
    allDay: it.all_day,
    venue,
    city,
    minutes,
    organizer: it.organizer_name,
    sourceName: it.source_name,
    url: it.url,
    fetchedAt: it.fetched_at ?? null,
    firstSeenAt: it.first_seen_at ?? null,
    tags: it.tags,
    placeId: it.zukan_place_id,
    photo: null,
    eventState: it.kind === "zukan_event" ? it.event_state ?? null : null,
  };
}

function isRestrictedState(state: EventStateCode | null): state is EventStateCode {
  return state === "cancelled" || state === "postponed" || state === "deadline" || state === "full" || state === "unavailable";
}

async function loadZukanOrganizers(db: PortalDb, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  try {
    const rows = (await db.prepare("SELECT session_id, config_json FROM observation_event_sessions WHERE session_id IN (SELECT value FROM json_each(?1))")
      .bind(JSON.stringify(ids)).all<{ session_id: string; config_json: string | null }>()).results ?? [];
    for (const r of rows) {
      const label = eventsV2OrganizerLabel(r.config_json);
      if (label) out.set(r.session_id, label);
    }
  } catch {
    return out;
  }
  return out;
}

export async function loadEventsPortalV2(db: PortalDb, now: Date, home: string = PORTAL_HOME_AREA, opts: { deep?: boolean } = {}): Promise<PortalData> {
  const neighbors = PORTAL_NEIGHBORS[home] ?? [];
  const areas = [{ name: home, minutes: null as number | null }, ...neighbors];
  const loaded = await Promise.all(areas.map(async (a) => ({
    area: a,
    shelf: await loadRegionEventShelfV2(db, a.name, now, { candidateLimit: CANDIDATE_LIMIT, portal: true, ...(opts.deep ? { deepFetch: true } : {}) }).catch(() => ({ items: [], total: 0, extTotal: 0, zukanTotal: 0 })),
  })));
  const seen = new Set<string>();
  const items: PortalItem[] = [];
  for (const { area, shelf } of loaded) {
    for (const it of shelf.items) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      items.push(toItem(it, area.name, home, area.minutes));
    }
  }
  const organizers = await loadZukanOrganizers(db, items.filter((i) => i.kind === "zukan_event").map((i) => i.id));
  for (const i of items) if (i.kind === "zukan_event") i.organizer = organizers.get(i.id) ?? null;
  const today = jstDay(now);
  const key = (i: PortalItem): string => { const d = eventJstDay(i.startsAt); return d < today ? today : d; };
  items.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) || parseEventSortMs(a.startsAt) - parseEventSortMs(b.startsAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const regions = loaded.filter((l) => l.area.minutes !== null).map((l) => ({ name: l.area.name, minutes: l.area.minutes as number, total: l.shelf.total }));
  return { items, regions, grandTotal: loaded.reduce((n, l) => n + l.shelf.total, 0) };
}

export function filterPortalItems(items: readonly PortalItem[], f: readonly EventPurposeFilter[], q: string): PortalItem[] {
  const words = q.normalize("NFKC").toLowerCase().split(/\s+/u).filter(Boolean);
  return items.filter((i) => {
    if (f.length && !matchesEventPurposeFilters(i.tags, f)) return false;
    if (words.length === 0) return true;
    const hay = [i.title, i.venue ?? "", i.organizer ?? "", i.city].join(" ").normalize("NFKC").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export async function attachPortalPhotos(db: PortalDb, items: PortalItem[], deps: PortalDeps): Promise<void> {
  const ids = [...new Set(items.map((i) => i.placeId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  const map = await loadFirstPhotoByPlaceId(db, ids, { photoLoader: deps.photoLoader, isProtected: deps.isProtected }).catch(() => new Map<string, string>());
  for (const i of items) if (i.placeId) i.photo = map.get(i.placeId) ?? null;
}

type When = { dateLine: string; timeLine: string; tileM: string; tileD: string; tileW: string };

function whenOf(lang: Lang, i: PortalItem, today: string): When {
  const ja = lang === "ja";
  const wdName = (n: number): string => (ja ? WEEKDAYS_JA[n]! : WEEKDAYS_EN[n]!);
  const s = jstParts(i.startsAt);
  const e = i.endsAt ? jstParts(i.endsAt) : null;
  const dayLabel = (p: { month: number; day: number; weekday: number }): string => (ja ? `${p.month}月${p.day}日（${wdName(p.weekday)}）` : `${p.month}/${p.day} (${wdName(p.weekday)})`);
  if (s.ymd < today) {
    const end = e ?? s;
    return {
      dateLine: end.ymd > s.ymd ? `${dayLabel(s)}${ja ? "〜" : " – "}${dayLabel(end)}` : dayLabel(s),
      timeLine: tr(lang, "開催中", "Ongoing"),
      tileM: ja ? `${end.month}月` : String(end.month),
      tileD: String(end.day),
      tileW: ja ? `${wdName(end.weekday)}まで` : `until ${wdName(end.weekday)}`,
    };
  }
  const multi = Boolean(e && e.ymd > s.ymd);
  let range = "";
  if (!i.allDay && s.time) range = e && e.ymd === s.ymd && e.time && e.time !== s.time ? `${s.time}${ja ? "〜" : "–"}${e.time}` : ja ? `${s.time}〜` : `from ${s.time}`;
  const timeLine = multi ? (ja ? `〜${e!.month}月${e!.day}日` : `to ${e!.month}/${e!.day}`) : i.allDay ? tr(lang, "終日", "All day") : range;
  const dateLine = multi ? `${dayLabel(s)}${ja ? "〜" : " – "}${dayLabel(e!)}` : range ? `${dayLabel(s)} ${range}` : dayLabel(s);
  return { dateLine, timeLine, tileM: ja ? `${s.month}月` : String(s.month), tileD: String(s.day), tileW: wdName(s.weekday) };
}

function fetchedText(lang: Lang, iso: string | null): string {
  if (!iso) return "";
  const p = jstParts(iso);
  if (!Number.isFinite(Date.parse(iso))) return "";
  return lang === "ja" ? `（${p.month}月${p.day}日に取得）` : ` (retrieved ${p.month}/${p.day})`;
}

type Ctx = { lang: Lang; prefix: string; home: string; today: string; extDetail: boolean };

function hrefOf(ctx: Ctx, i: PortalItem): string {
  if (i.kind === "zukan_event") return `${ctx.prefix}/events/${encodeURIComponent(i.id)}/preview`;
  if (ctx.extDetail) return `${regionPath(ctx.lang, i.city, "/events")}/${encodeURIComponent(i.id)}`;
  return i.url ?? "#";
}

function coreName(s: string): string {
  return s.split("（")[0]!.split("(")[0]!.trim();
}

function cleanVenueName(venue: string): string {
  const m = venue.match(/^(.+?[（(].+?[）)])(.+)$/);
  if (!m) return venue;
  const head = m[1]!;
  const tail = m[2]!.trim();
  if (!tail) return venue;
  const tailCore = coreName(tail);
  if (tailCore && head.includes(tailCore)) return head;
  return venue;
}

function namePartsKey(s: string): string {
  const t = s.replace(/惠/g, "恵").replace(/（/g, "(").replace(/）/g, ")");
  const parts: string[] = [];
  const re = /\(([^()]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) { const p = m[1]!.trim(); if (p) parts.push(p); }
  const outside = t.replace(/\([^()]*\)/g, "").trim();
  if (outside) parts.push(outside);
  const keys = parts
    .map((p) => p.replace(/^.{2,4}?[市町村](?=.+)/, "").trim())
    .filter(Boolean);
  const named = keys.filter((k) => !/^.{1,6}[市区町村郡]$/.test(k));
  if (named.length && named.length < keys.length) return [...new Set(named)].sort().join("|");
  return [...new Set(keys)].sort().join("|");
}

export function dedupePlace(venueRaw: string | null, organizerRaw: string | null): { venue: string; organizer: string } {
  const venue = venueRaw ? cleanVenueName(venueRaw.trim()) : "";
  let organizer = organizerRaw?.trim() ?? "";
  if (venue && organizer) {
    const orgCore = coreName(organizer);
    if (orgCore && (venue.includes(orgCore) || organizer.includes(coreName(venue)))) organizer = "";
    else if (namePartsKey(venue) && namePartsKey(venue) === namePartsKey(organizer)) organizer = "";
  }
  return { venue, organizer };
}

function placeLines(ctx: Ctx, i: PortalItem): string {
  const { venue, organizer } = dedupePlace(i.venue, i.organizer);
  const parts = [venue ? renderTitleUnits(venue) : "", organizer ? renderTitleUnits(i.kind === "zukan_event" ? tr(ctx.lang, `主催 ${organizer}`, `Hosted by ${organizer}`) : organizer) : ""].filter(Boolean);
  const line = parts.length ? `<p class="ep-pl">${parts.join(ctx.lang === "ja" ? "・" : " · ")}</p>` : "";
  const drive = "";
  return line + drive;
}

function tail(ctx: Ctx, i: PortalItem): string {
  if (i.kind === "zukan_event") return isRestrictedState(i.eventState)
    ? `<span class="ep-state" data-event-state-chip="${i.eventState}">${esc(eventStateLabel(i.eventState, ctx.lang))}</span>`
    : `<span class="ep-own">${tr(ctx.lang, "ZUKANの行事・参加できます", "ZUKAN event · you can join")}</span>`;
  if (!i.sourceName?.trim() || !i.url || !/^https?:\/\//i.test(i.url)) return "";
  const srcUnits = i.sourceName.trim().split(/\s+/).map((t) => nb(t)).join(" ");
  return `<div class="ep-src"><span class="ep-from">${tr(ctx.lang, "出典：", "Source: ")}${srcUnits}${fetchedText(ctx.lang, i.fetchedAt).trim() ? nb(fetchedText(ctx.lang, i.fetchedAt).trim()) : ""}</span><a class="ep-go" href="${esc(i.url)}" target="_blank" rel="noopener nofollow">${tr(ctx.lang, "元のページへ ›", "Original page ›")}</a></div>`;
}

function dataAttrs(i: PortalItem): string {
  return `data-ep-item data-event-id="${esc(i.id)}" data-event-kind="${i.kind}"${i.kind === "zukan_event" && isRestrictedState(i.eventState) ? ` data-event-state="${i.eventState}"` : ""}`;
}

function renderFeature(ctx: Ctx, i: PortalItem): string {
  const w = whenOf(ctx.lang, i, ctx.today);
  const photo = i.photo
    ? `<div class="ep-ph" data-ep-photo><img src="${esc(i.photo)}" alt="${esc(tr(ctx.lang, `${i.venue ?? i.title}の記録写真`, `Record photo at ${i.venue ?? i.title}`))}" width="414" height="128" loading="lazy" decoding="async">${i.venue ? `<span>${esc(tr(ctx.lang, `${i.venue}の記録から`, `From records at ${i.venue}`))}</span>` : ""}</div>`
    : "";
  return `<article class="ep-feat" ${dataAttrs(i)} data-ep-feature>${photo}<div class="ep-bd ep-fbd"><div class="ep-tile" aria-hidden="true"><span class="ep-m">${esc(w.tileM)}</span><span class="ep-d">${esc(w.tileD)}</span><span class="ep-w">${esc(w.tileW)}</span></div><div class="ep-fmain"><p class="ep-dt">${esc(w.dateLine)}</p><h3 class="ep-ti ep-ti-lg"><a class="ep-link" href="${esc(hrefOf(ctx, i))}">${renderTitleUnits(i.title)}</a></h3>${placeLines(ctx, i)}${tail(ctx, i)}</div></div></article>`;
}

function renderTile(ctx: Ctx, i: PortalItem): string {
  const w = whenOf(ctx.lang, i, ctx.today);
  const thumb = i.photo
    ? `<img class="ep-thumb" src="${esc(i.photo)}" alt="${esc(tr(ctx.lang, `${i.venue ?? i.title}の記録写真`, `Record photo at ${i.venue ?? i.title}`))}" width="62" height="62" loading="lazy" decoding="async">`
    : "";
  return `<article class="ep-row" ${dataAttrs(i)}><div class="ep-tile" aria-hidden="true"><span class="ep-m">${esc(w.tileM)}</span><span class="ep-d">${esc(w.tileD)}</span><span class="ep-w">${esc(w.tileW)}</span></div><div class="ep-main">${w.timeLine ? `<p class="ep-tm">${esc(w.timeLine)}</p>` : ""}<h3 class="ep-ti"><a class="ep-link" href="${esc(hrefOf(ctx, i))}">${renderTitleUnits(i.title)}</a></h3>${placeLines(ctx, i)}${tail(ctx, i)}</div>${thumb}</article>`;
}

function renderCard(ctx: Ctx, i: PortalItem): string {
  const w = whenOf(ctx.lang, i, ctx.today);
  return `<article class="ep-card" ${dataAttrs(i)}><p class="ep-dt">${esc(w.dateLine)}</p><h3 class="ep-ti"><a class="ep-link" href="${esc(hrefOf(ctx, i))}">${renderTitleUnits(i.title)}</a></h3>${placeLines(ctx, i)}${tail(ctx, i)}</article>`;
}

type View = "top" | "all" | "search";

function chipHref(base: string, view: View, f: readonly EventPurposeFilter[]): string {
  const p: string[] = [];
  if (view === "all") p.push("view=all");
  if (f.length) p.push(`f=${joinEventPurposeFilters(f)}`);
  return p.length ? `${base}?${p.join("&")}` : base;
}

function renderChips(lang: Lang, base: string, view: View, selected: readonly EventPurposeFilter[]): string {
  const chips = PORTAL_CHIPS.map((f) => {
    const on = selected.includes(f);
    return `<a class="ep-chip${on ? " selected" : ""}" data-f="${f}" href="${esc(chipHref(base, view, toggleEventPurposeFilter(selected, f)))}"${on ? ' aria-current="true"' : ""}>${esc(purposeChipLabel(lang, f))}</a>`;
  }).join("");
  return `<div class="ep-chips${selected.length ? " has-selection" : ""}" data-ep-chips role="group" aria-label="${tr(lang, "目的で絞る", "Filter by purpose")}">${chips}</div>`;
}

const CHEV = '<svg class="ep-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';

export function renderEventsPortalBody(input: {
  lang: Lang;
  data: PortalData;
  view: View;
  f: readonly EventPurposeFilter[];
  q: string;
  extDetail: boolean;
  nonce: string;
  now: Date;
  home?: string;
  saved?: Pick<SavedFilterView, "top" | "action" | "script">;
}): string {
  const { lang, data, view, f, q } = input;
  const home = input.home ?? PORTAL_HOME_AREA;
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const base = `${prefix}/community/events`;
  const ctx: Ctx = { lang, prefix, home, today: jstDay(input.now), extDetail: input.extDetail };
  const matched = filterPortalItems(data.items, f, view === "search" ? q : "");
  const shown = matched.slice(0, view === "top" ? PORTAL_TOP_COUNT : PORTAL_ALL_COUNT);
  const search = `<form class="ep-search" role="search" method="get" action="${esc(base)}" data-ep-search><input type="search" name="q" value="${esc(q)}" placeholder="${tr(lang, "行事の名前・場所・主催者で探す", "Search by event name, place or host")}" aria-label="${tr(lang, "行事を探す", "Search events")}" maxlength="60" enterkeyhint="search"><button type="button" class="ep-mic" data-ep-mic hidden aria-label="${tr(lang, "声で探す", "Search by voice")}">${MIC}</button><button type="submit" class="ep-sr">${tr(lang, "探す", "Search")}</button></form>`;
  const back = view === "top" ? "" : `<a class="ep-back" data-ep-back href="${esc(base)}">${tr(lang, "‹ 行事にもどる", "‹ Back to events")}</a>`;
  const locLine = tr(lang, `${home}と近くの市・日付の近い順`, `${home} and nearby cities, soonest first`);
  const filterName = f.map((x) => purposeChipLabel(lang, x)).join(lang === "ja" ? "・" : " · ");

  let heading: string;
  let sub: string;
  if (view === "search") {
    heading = tr(lang, `「${q}」の行事`, `Events for "${q}"`);
    sub = "";
  } else if (view === "all") {
    heading = tr(lang, "近くの行事・全件", "Nearby events · all");
    sub = f ? tr(lang, `「${filterName}」で絞っています`, `Filtered by "${filterName}"`) : locLine;
  } else {
    heading = tr(lang, "行事", "Events");
    sub = locLine;
  }

  let list = "";
  if (shown.length > 0) {
    if (view === "top") {
      const [first, ...rest] = shown;
      list = `<div class="ep-list" data-ep-list>${renderFeature(ctx, first!)}${rest.map((i) => renderTile(ctx, i)).join("")}</div>`;
      if (matched.length > shown.length) list += `<a class="ep-more" data-ep-more href="${esc(chipHref(base, "all", f))}">${tr(lang, "もっと見る（全件一覧へ）", "See more (all events)")}</a>`;
    } else {
      list = `<div class="ep-list" data-ep-list>${shown.map((i) => renderCard(ctx, i)).join("")}</div>`;
    }
  } else if (view === "search") {
    list = `<p class="ep-empty" data-ep-empty>${esc(tr(lang, `「${q}」に合う行事は見つかりませんでした。ことばを変えて探してみてください。`, `No events match "${q}". Try different words.`))}</p>`;
  } else if (f.length) {
    list = `<p class="ep-empty" data-ep-empty>${tr(lang, "この条件の行事はありません。", "No events match this filter.")}</p>`;
  } else {
    list = `<p class="ep-empty" data-ep-empty>${tr(lang, "いまのところ、近くに予定されている行事はありません。", "No upcoming events are listed nearby right now.")}</p>`;
  }

  let foot = "";
  if (view === "all") {
    foot = f
      ? tr(lang, `「${filterName}」の行事は${matched.length}件です。条件を外すと${data.grandTotal.toLocaleString("ja-JP")}件から探せます。`, `${matched.length} events match "${filterName}". Remove the filter to browse ${data.grandTotal.toLocaleString("en-US")}.`)
      : matched.length > shown.length
        ? tr(lang, `全${data.grandTotal.toLocaleString("ja-JP")}件のうち、日付の近い順に${shown.length}件を表示しています。`, `Showing the soonest ${shown.length} of ${data.grandTotal.toLocaleString("en-US")} events.`)
        : "";
    if (matched.length > shown.length && f) foot += tr(lang, `（先頭の${shown.length}件を表示）`, ` (showing the first ${shown.length})`);
  } else if (view === "search" && shown.length > 0) {
    foot = tr(lang, `${matched.length}件見つかりました（${home}と近くの市の行事から）`, `${matched.length} found (in ${home} and nearby cities)`);
  }
  const footHtml = foot ? `<p class="ep-note" data-ep-count>${esc(foot)}</p>` : "";

  let feeNote = "";
  if (view !== "search" && f.includes("free")) {
    const withoutFree = f.filter((x) => x !== "free");
    const unknown = filterPortalItems(data.items, withoutFree, "").filter((i) => i.tags.includes("nopaid") && !i.tags.includes("free")).length;
    if (unknown > 0) {
      const swapped = parseEventPurposeFilters([...withoutFree, "nopaid"].join(","));
      feeNote = `<p class="ep-feenote" data-ep-fee-note>${tr(lang, `料金の記載がない行事 ${unknown}件は含めていません。`, `${unknown} events without fee information are not included.`)} <a href="${esc(chipHref(base, view, swapped))}">${tr(lang, "含めて見る", "Include them")}</a></p>`;
    }
  }

  const savedTop = input.saved?.top ?? "";
  const savedAction = input.saved?.action ?? "";
  const savedScript = input.saved?.script ?? "";
  const swap = savedScript + (view === "search" ? `<div data-ep-swap>${savedTop}${savedAction}${list}${footHtml}</div>` : `<div data-ep-swap>${savedTop}${renderChips(lang, base, view, f)}${feeNote}${savedAction}<section class="ep-sec" data-ep-near>${view === "top" ? `<h2 class="ep-h2">${tr(lang, "近くの行事", "Nearby events")}</h2>` : ""}${list}${footHtml}</section></div>`);

  let regionsHtml = "";
  if (view === "top") {
    const rows = data.regions.filter((r) => r.total > 0).map((r) => `<a class="ep-region" data-ep-region="${esc(r.name)}" href="${esc(regionPath(lang, r.name))}"><span class="ep-rn">${esc(r.name)}</span><span class="ep-rm">${esc(tr(lang, `行事 ${r.total}件`, `${r.total} events`))}</span>${CHEV}</a>`).join("");
    regionsHtml = `<section class="ep-sec" data-ep-regions><h2 class="ep-h2">${tr(lang, "近くの地域", "Nearby areas")}</h2>${rows}<a class="ep-region" data-ep-prefecture href="${esc(regionPath(lang, PORTAL_PREFECTURE))}"><span class="ep-rn">${tr(lang, `${PORTAL_PREFECTURE}の地域一覧`, `All areas in ${PORTAL_PREFECTURE}`)}</span>${CHEV}</a></section>`;
  }
  const noteHtml = view === "top" ? `<p class="ep-note ep-foot">${tr(lang, "外部の行事の申し込みは、それぞれの元のページからお願いします。", "Apply for external events on each original page.")}</p>` : "";

  return `<div class="ep" data-events-portal="v2" data-ep-view="${view}">${back}<h1 class="ep-h1">${esc(heading)}</h1>${sub ? `<p class="ep-loc">${esc(sub)}</p>` : ""}${search}${swap}${regionsHtml}${noteHtml}<script nonce="${esc(input.nonce)}">${PORTAL_SCRIPT}</script></div>`;
}

export const PORTAL_SCRIPT = `(function(){
var root=document.querySelector('[data-ep-swap]');
if(root){root.addEventListener('click',function(e){
var a=e.target&&e.target.closest?e.target.closest('[data-ep-chips] a'):null;
if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button)return;
e.preventDefault();var href=a.getAttribute('href');root.classList.add('is-swapping');
fetch(href,{credentials:'same-origin'}).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){
var n=new DOMParser().parseFromString(t,'text/html').querySelector('[data-ep-swap]');if(!n)throw 0;
setTimeout(function(){root.innerHTML=n.innerHTML;root.classList.remove('is-swapping');try{history.replaceState(null,'',href)}catch(_){}},250)
}).catch(function(){location.href=href})})}
var mic=document.querySelector('[data-ep-mic]');var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(mic&&SR){mic.hidden=false;mic.addEventListener('click',function(){var r=new SR();r.lang=document.documentElement.lang==='ja'?'ja-JP':'en-US';r.interimResults=false;
r.onresult=function(ev){var v=ev.results&&ev.results[0]&&ev.results[0][0]?ev.results[0][0].transcript:'';if(!v)return;var f=mic.closest('form');f.querySelector('input[name=q]').value=v;f.submit()};
try{r.start()}catch(_){}})}
})();`;

export const EVENTS_PORTAL_V2_CSS = `
.ep{max-width:720px;margin:0 auto;width:100%;color:#17211B;min-width:0}
.ep-back{display:inline-flex;align-items:center;min-height:44px;color:#143F2E;font-size:15px;font-weight:800;text-decoration:none}
.ep-h1{margin:0;font-size:26px;font-weight:800;line-height:1.35;color:#17211B}
.ep-loc{margin:2px 0 0;font-size:14px;font-weight:700;color:#55615A}
.ep-search{display:flex;align-items:center;gap:4px;margin-top:14px;padding:0 6px 0 16px;background:#F7F7F3;border:1.5px solid #55615A;border-radius:999px}
.ep-search input{flex:1;min-width:0;min-height:44px;padding:0;border:0;outline:0;background:transparent;font:inherit;font-size:15px;color:#17211B}
.ep-search:focus-within{border-color:#143F2E}
.ep-mic{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;padding:0;border:0;background:transparent;color:#143F2E;cursor:pointer}
.ep-mic[hidden]{display:none}
.ep-mic svg,.ep-chev{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ep-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ep-chips{display:flex;gap:8px;margin-top:14px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}
.ep-chip{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;min-height:44px;padding:0 16px;font-size:14.5px;font-weight:800;line-height:1;white-space:nowrap;color:#143F2E;background:#F7F7F3;border:1.5px solid #143F2E;border-radius:999px;text-decoration:none;transition:opacity .25s ease,background .25s ease,color .25s ease}
.ep-chips.has-selection .ep-chip{opacity:.55}
.ep-chips.has-selection .ep-chip.selected{opacity:1;background:#143F2E;color:#F7F7F3}
[data-ep-swap]{transition:opacity .25s ease}
[data-ep-swap].is-swapping .ep-list,[data-ep-swap].is-swapping .ep-empty{opacity:0}
.ep-list{transition:opacity .25s ease}
.ep-h2{margin:24px 0 4px;font-size:19px;font-weight:800;color:#17211B}
.ep-feat,.ep-row,.ep-card{position:relative;margin-top:10px;color:#17211B;background:#F7F7F3;border:1.5px solid #55615A;border-radius:16px;overflow:hidden}
.ep-row{display:flex;gap:13px;padding:13px 15px;border-radius:14px}
.ep-card{padding:13px 16px;border-radius:14px}
.ep-ph{position:relative;height:128px;background:#143F2E}
.ep-ph img{display:block;width:100%;height:128px;object-fit:cover}
.ep-ph span{position:absolute;left:12px;bottom:10px;max-width:calc(100% - 24px);padding:2px 9px;font-size:12.5px;font-weight:700;color:#F7F7F3;background:#17211B;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ep-bd{padding:12px 16px 14px}
.ep-fbd{display:flex;gap:13px}
.ep-fmain{min-width:0;flex:1}
.ep-dt{margin:0;font-size:15px;font-weight:800;color:#143F2E}
.ep-ti{margin:1px 0 0;font-size:16.5px;font-weight:800;line-height:1.45;overflow-wrap:break-word}
.ep-ti-lg{font-size:18.5px}
.ep-link{color:#17211B;text-decoration:none}
.ep-link::after{content:"";position:absolute;inset:0}
.ev2-nw{white-space:nowrap}
.ep-pl{margin:2px 0 0;font-size:14px;font-weight:700;color:#55615A}
.ep-dr{margin:2px 0 0;font-size:13px;font-weight:700;color:#55615A}
.ep-own{display:inline-block;margin-top:6px;padding:1px 8px;font-size:12.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:6px}
.ep-state{display:inline-block;margin-top:6px;padding:1px 8px;font-size:12.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:6px}
.ep-src{display:flex;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-top:7px;padding-top:7px;border-top:1px solid #55615A}
.ep-from{flex:1 1 180px;min-width:0;font-size:12.5px;font-weight:600;color:#55615A}
.ep-go{position:relative;z-index:1;display:inline-flex;align-items:center;margin-left:auto;min-height:44px;margin-top:-8px;margin-bottom:-8px;padding:0 2px;font-size:13.5px;font-weight:800;color:#143F2E;text-decoration:underline;white-space:nowrap}
.ep-tile{flex:0 0 54px;height:fit-content;padding:7px 0 6px;text-align:center;color:#143F2E;border:1.5px solid #143F2E;border-radius:11px}
.ep-tile span{display:block}
.ep-m{font-size:11px;font-weight:700;color:#55615A}
.ep-d{font-size:22px;font-weight:900;line-height:1.1;color:#143F2E}
.ep-w{font-size:12px;font-weight:800;color:#55615A;white-space:nowrap}
.ep-main{flex:1;min-width:0}
.ep-tm{margin:0;font-size:13.5px;font-weight:800;color:#143F2E}
.ep-thumb{flex:0 0 62px;width:62px;height:62px;object-fit:cover;border-radius:10px;align-self:flex-start}
.ep-more,.ep-region{display:flex;align-items:center;gap:10px;min-height:48px;margin-top:10px;padding:12px 16px;color:#143F2E;background:#F7F7F3;border:1.5px solid #55615A;border-radius:14px;font-size:15px;font-weight:800;text-decoration:none}
.ep-more{justify-content:center;border-color:#143F2E}
.ep-rn{font-size:16.5px;font-weight:800;color:#17211B}
.ep-rm{margin-left:auto;text-align:right;font-size:13px;font-weight:700;line-height:1.45;color:#55615A}
.ep-rn+.ep-chev{margin-left:auto}
.ep-region .ep-rm+.ep-chev{color:#55615A}
.ep-empty{margin:14px 0 0;font-size:15px;color:#55615A}
.ep-note{margin:16px 0 0;font-size:13px;color:#55615A}
.ep-feenote{margin:10px 0 0;font-size:13.5px;color:#55615A}.ep-feenote a{color:#143F2E;font-weight:700}
@media (min-width:900px){
.ep-list{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:10px}
.ep-list>*{margin-top:0}
.ep-list>.ep-feat{grid-column:1/-1}
}
`;

function cleanQuery(raw: string | null): string {
  return (raw ?? "").trim().slice(0, 60);
}

export async function handleEventsPortalV2(input: {
  method: string;
  url: URL;
  lang: Lang;
  session: SessionLike;
  db: PortalDb;
  deps: PortalDeps;
  extDetail: boolean;
  isProduction: boolean;
  now?: Date;
  saved?: { db: SavedDatabase };
}): Promise<Response> {
  const now = input.now ?? new Date();
  const f = parseEventPurposeFilters(input.url.searchParams.get("f")).filter((x) => PORTAL_CHIPS.includes(x));
  const q = cleanQuery(input.url.searchParams.get("q"));
  const view: View = q ? "search" : input.url.searchParams.get("view") === "all" ? "all" : "top";
  const deep = f.length > 0 || Boolean(input.saved && input.session && !input.session.banned);
  const data = await loadEventsPortalV2(input.db, now, PORTAL_HOME_AREA, { deep });
  const matched = filterPortalItems(data.items, f, view === "search" ? q : "");
  await attachPortalPhotos(input.db, matched.slice(0, view === "top" ? PORTAL_TOP_COUNT : PORTAL_ALL_COUNT), input.deps);
  const nonce = createHtmlCspNonce();
  const prefix = input.lang === "ja" ? "/ja" : `/${input.lang}`;
  const savedParams = normalizeFilterParams((k) => (k === "f" ? (f.length ? joinEventPurposeFilters(f) : null) : k === "q" ? q : null));
  const savedView = input.saved && input.session && !input.session.banned
    ? await buildSavedFilterView(input.saved.db, input.session, {
      lang: input.lang, area: PORTAL_HOME_AREA, nonce, params: savedParams, portal: true, now, externalScript: true,
      count: async (_ref, params, since) => {
        const hits = filterPortalItems(data.items, params.f ? parseEventPurposeFilters(params.f) : [], params.q ?? "");
        return { total: hits.length, newCount: since ? hits.filter((i) => (i.firstSeenAt ?? "") > since).length : 0 };
      },
    })
    : undefined;
  const html = renderZukanCommonShell({
    lang: input.lang,
    title: tr(input.lang, "行事", "Events"),
    activeNav: "events",
    authenticated: Boolean(input.session && !input.session.banned),
    displayName: input.session?.displayName ?? null,
    avatarUrl: input.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: renderEventsPortalBody({ lang: input.lang, data, view, f, q, extDetail: input.extDetail, nonce, now, ...(savedView ? { saved: savedView } : {}) }),
    pathname: `${prefix}/community/events`,
    extraCss: EVENTS_PORTAL_V2_CSS + (savedView?.css ?? ""),
    cspNonce: nonce,
  });
  return new Response(input.method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      ...browserSecurityHeaders(nonce, input.isProduction),
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-ikimon-cloudflare-native": "events-portal-v2",
    },
  });
}
