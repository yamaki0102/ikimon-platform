import { tr } from "../invasiveMapV1";
import { eventStateLabel, type EventStateCode } from "../zukanEventUi";
import { EVENT_PURPOSE_FILTERS, JST_MS, eventJstDay, parseEventSortMs, type EventPurposeFilter } from "./eventFacts";

type Lang = "ja" | "en" | "es" | "pt-br";

export const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export const EVENT_SHELF_V2_VISIBLE = 6;

export type EventCardV2 = {
  id: string;
  kind: "ext_event" | "zukan_event";
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  source_name: string | null;
  fee_text: string | null;
  apply_required: boolean | null;
  capacity_text: string | null;
  tags: readonly EventPurposeFilter[];
  photo_url: string | null;
  href: string;
  event_state?: EventStateCode | null;
};

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export type JstParts = { ymd: string; month: number; day: number; weekday: number; time: string | null };

export function jstParts(iso: string): JstParts {
  const s = iso.trim();
  const ymd = eventJstDay(s);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const ms = parseEventSortMs(s);
  const time = dateOnly || !Number.isFinite(ms) ? null : (() => {
    const t = new Date(ms + JST_MS).toISOString().slice(11, 16);
    return `${Number(t.slice(0, 2))}:${t.slice(3)}`;
  })();
  return {
    ymd,
    month: Number(ymd.slice(5, 7)),
    day: Number(ymd.slice(8, 10)),
    weekday: new Date(Date.parse(`${ymd}T12:00:00Z`)).getUTCDay(),
    time: time === "0:00" ? null : time,
  };
}

export const jstDateLabel = (lang: Lang, iso: string): string => {
  const p = jstParts(iso);
  return lang === "ja" ? `${p.month}月${p.day}日（${WEEKDAYS_JA[p.weekday]}）` : `${p.month}/${p.day} (${WEEKDAYS_EN[p.weekday]})`;
};

const segmenter: Intl.Segmenter | null = (() => {
  try {
    return typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
  } catch {
    return null;
  }
})();

const HIRAGANA_ONLY = /^[ぁ-ゟ]+$/u;
const OPENERS = /^[「『（(［【〈《“‘]$/u;

// A nowrap unit wider than the card body would push the whole layout past
// the screen (2026-12-06 user report). Units stay whole whenever they fit;
// only an over-long unit is split into pieces that fit a narrow card, and
// the pieces still break between units first. Mid-word breaking CSS stays
// forbidden by the eventV2Ui contract, so the cap lives here instead.
const UNIT_MAX_FULLWIDTH = 8;
const UNIT_MAX_NARROW = 16;
export function chunkUnit(unit: string): string[] {
  const chars = [...unit];
  const fullwidth = /[぀-ヿ㐀-鿿＀-￯]/u.test(unit);
  const max = fullwidth ? UNIT_MAX_FULLWIDTH : UNIT_MAX_NARROW;
  if (chars.length <= max) return [unit];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += max) out.push(chars.slice(i, i + max).join(""));
  return out;
}

export function titleUnits(title: string): string[] {
  const text = title.trim();
  if (!text) return [];
  if (!segmenter) return text.split(/\s+/u).filter(Boolean).flatMap((u) => chunkUnit(u));
  const units: string[] = [];
  let pendingOpener = "";
  for (const seg of segmenter.segment(text)) {
    const s = seg.segment;
    if (/^\s+$/u.test(s)) {
      units.push(" ");
      continue;
    }
    if (OPENERS.test(s)) {
      pendingOpener += s;
      continue;
    }
    const last = units.length > 0 ? units[units.length - 1]! : "";
    const mergedTooLong = [...last].length + [...s].length > 10;
    const attach = !mergedTooLong && last !== "" && last !== " " && !pendingOpener && (!seg.isWordLike || (HIRAGANA_ONLY.test(s) && [...s].length <= 2 && !/^[ぁ-ゟ]+$/u.test(last)));
    const asciiJoin = !mergedTooLong && last !== "" && last !== " " && !pendingOpener && /[A-Za-z0-9]$/u.test(last) && /^[A-Za-z0-9]/u.test(s);
    if (attach || asciiJoin) {
      units[units.length - 1] = last + s;
    } else {
      units.push(pendingOpener + s);
    }
    pendingOpener = "";
  }
  if (pendingOpener) units.push(pendingOpener);
  return units.flatMap((u) => (u === " " ? [u] : chunkUnit(u)));
}

export function renderTitleUnits(title: string): string {
  const units = titleUnits(title);
  if (units.length === 0) return esc(title);
  return units.map((u) => (u === " " ? " " : `<span class="ev2-nw">${esc(u)}</span>`)).join("");
}

export const nb = (v: string): string => `<span class="ev2-nw">${esc(v)}</span>`;

const CHIP_LABELS: Record<EventPurposeFilter, [string, string]> = {
  today: ["今日", "Today"],
  weekend: ["今週末", "This weekend"],
  free: ["無料", "Free"],
  nopaid: ["有料を除く", "Excluding paid"],
  kids: ["子どもと", "With kids"],
  rain: ["雨でも", "Rain or shine"],
  noreserve: ["予約なし", "No booking"],
};

export const purposeChipLabel = (lang: Lang, f: EventPurposeFilter): string => tr(lang, CHIP_LABELS[f][0], CHIP_LABELS[f][1]);

export function renderPurposeChips(lang: Lang, hrefFor: (f: EventPurposeFilter, selected: boolean) => string, selected: readonly EventPurposeFilter[]): string {
  const chips = EVENT_PURPOSE_FILTERS.map((f) => {
    const on = selected.includes(f);
    return `<a class="ev2-chip${on ? " selected" : ""}" data-f="${f}" href="${esc(hrefFor(f, on))}"${on ? ' aria-current="true"' : ""}>${esc(purposeChipLabel(lang, f))}</a>`;
  }).join("");
  return `<div class="ev2-chips${selected.length ? " has-selection" : ""}" data-ev2-chips role="group" aria-label="${tr(lang, "目的で絞る", "Filter by purpose")}">${chips}</div>`;
}

const MONTHS_EN_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function eventSpan(lang: Lang, c: EventCardV2): { multi: boolean; ongoing: boolean } {
  const s = jstParts(c.starts_at);
  const endDay = c.ends_at ? eventJstDay(c.ends_at) : s.ymd;
  const multi = endDay > s.ymd;
  const today = jstParts(new Date().toISOString()).ymd;
  return { multi, ongoing: multi && s.ymd < today && endDay >= today };
}

function dateBlock(lang: Lang, c: EventCardV2): string {
  const s = jstParts(c.starts_at);
  const { multi } = eventSpan(lang, c);
  const wd = lang === "ja" ? `${WEEKDAYS_JA[s.weekday]}曜` : WEEKDAYS_EN[s.weekday]!;
  const m = lang === "ja" ? `${s.month}月` : MONTHS_EN_SHORT[s.month - 1]!;
  let t = "";
  if (multi) {
    const e = jstParts(c.ends_at!);
    t = lang === "ja" ? `〜${e.month}月${e.day}日` : `to ${e.month}/${e.day}`;
  } else if (c.all_day || !s.time) {
    t = tr(lang, "終日", "All day");
  } else {
    t = lang === "ja" ? `${s.time}から` : `from ${s.time}`;
  }
  return `<div class="ev2-date"><div class="ev2-m">${esc(m)}</div><div class="ev2-d">${s.day}</div><div class="ev2-w">${esc(wd)}</div><div class="ev2-t">${esc(t)}</div></div>`;
}

function factsLine(lang: Lang, c: EventCardV2): string {
  const parts: string[] = [];
  if (c.fee_text) parts.push(c.fee_text);
  if (c.apply_required === false) parts.push(tr(lang, "申込み不要", "No booking needed"));
  else if (c.apply_required === true) parts.push(tr(lang, "要申込み", "Booking required"));
  if (c.capacity_text) parts.push(tr(lang, `定員${c.capacity_text}`, `Capacity ${c.capacity_text}`));
  if (parts.length === 0) return "";
  return `<p class="ev2-dt2">${parts.map(nb).join(lang === "ja" ? "　" : " ")}</p>`;
}

export function renderEventCardV2(lang: Lang, c: EventCardV2, opts: { hidden?: boolean } = {}): string {
  const badge = c.kind === "zukan_event"
    ? `<span class="ev2-own">${tr(lang, "ZUKANの観察会", "ZUKAN field event")}</span>`
    : `<span class="ev2-ext">${tr(lang, "外部の行事", "External event")}</span>`;
  const restrictedState = c.kind === "zukan_event" && (c.event_state === "cancelled" || c.event_state === "postponed" || c.event_state === "deadline" || c.event_state === "full" || c.event_state === "unavailable") ? c.event_state : null;
  const stateBadge = restrictedState
    ? `<span class="ev2-state" data-event-state-chip="${restrictedState}">${esc(eventStateLabel(restrictedState, lang))}</span>`
    : "";
  const now = eventSpan(lang, c).ongoing ? `<span class="ev2-now">${tr(lang, "開催中", "Now on")}</span>` : "";
  const src = c.kind === "ext_event" && c.source_name?.trim() ? `<p class="ev2-src">${tr(lang, "出典：", "Source: ")}${esc(c.source_name.trim())}</p>` : "";
  const thumb = c.photo_url
    ? `<img class="ev2-thumb" src="${esc(c.photo_url)}" alt="${esc(tr(lang, `${c.venue_name ?? c.title}の記録写真`, `Record photo at ${c.venue_name ?? c.title}`))}" width="76" height="76" loading="lazy" decoding="async">`
    : "";
  return `<article class="ev2-card" data-ev2-item data-event-id="${esc(c.id)}" data-event-kind="${c.kind}"${restrictedState ? ` data-event-state="${restrictedState}"` : ""} data-tags="${esc(c.tags.join(" "))}"${opts.hidden ? " hidden" : ""}>${dateBlock(lang, c)}<div class="ev2-body">${badge}${stateBadge}${now}<h3 class="ev2-ti"><a class="ev2-link" href="${esc(c.href)}">${renderTitleUnits(c.title)}</a></h3>${c.venue_name ? `<p class="ev2-pl">${esc(c.venue_name)}</p>` : ""}${factsLine(lang, c)}${src}</div>${thumb}</article>`;
}

export const EVENT_V2_CSS = `
.ev2-note{margin:2px 0 0;font-size:14px;line-height:1.65;color:#55615A}
.ev2-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.ev2-chip{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;font-size:14.5px;font-weight:800;line-height:1;white-space:nowrap;color:#143F2E;background:#F7F7F3;border:1.5px solid #143F2E;border-radius:999px;text-decoration:none;cursor:pointer;transition:opacity .25s ease,background .25s ease,color .25s ease}
.ev2-chips.has-selection .ev2-chip{opacity:.55}
.ev2-chips.has-selection .ev2-chip.selected{opacity:1;background:#143F2E;color:#F7F7F3}
.ev2-list{display:block;margin-top:2px}
.ev2-card{position:relative;display:flex;gap:13px;margin-top:12px;padding:14px;color:#17211B;background:#F7F7F3;border:1.5px solid #55615A;border-radius:14px}
.ev2-card[hidden]{display:none}
.ev2-date{flex:none;width:64px;text-align:center}
.ev2-m{font-size:12px;font-weight:800;line-height:1.2;color:#55615A}
.ev2-d{font-size:27px;font-weight:800;line-height:1.15;color:#143F2E}
.ev2-now{display:inline-block;margin:0 0 5px 6px;padding:1px 7px;font-size:12.5px;font-weight:800;border-radius:7px;white-space:nowrap;background:#143F2E;color:#F7F7F3;vertical-align:top}
.ev2-state{display:inline-block;margin:0 0 5px 6px;padding:1px 7px;font-size:12.5px;font-weight:800;border-radius:7px;white-space:nowrap;background:#143F2E;color:#F7F7F3;vertical-align:top}
.ev2-w{font-size:14px;font-weight:800;color:#143F2E}
.ev2-t{margin-top:3px;font-size:12.5px;font-weight:700;line-height:1.4;white-space:nowrap;color:#55615A}
.ev2-body{flex:1;min-width:0}
.ev2-ext,.ev2-own{display:inline-block;margin-bottom:5px;padding:1px 7px;font-size:12.5px;font-weight:800;border-radius:7px;white-space:nowrap}
.ev2-ext{color:#143F2E;border:1.5px solid #143F2E}
.ev2-own{color:#55615A;border:1.5px solid #55615A}
.ev2-ti{margin:0;font-size:19px;font-weight:800;line-height:1.5;overflow-wrap:break-word}
.ev2-link{color:#17211B;text-decoration:none}
.ev2-link::after{content:"";position:absolute;inset:0;border-radius:14px}
.ev2-nw{white-space:nowrap}
.ev2-pl{margin:3px 0 0;font-size:15.5px;font-weight:600;color:#55615A}
.ev2-dt2{margin:2px 0 0;font-size:14px;color:#55615A}
.ev2-src{margin:8px 0 0;padding-top:7px;font-size:14px;font-weight:700;color:#55615A;border-top:1px solid #55615A}
.ev2-thumb{flex:none;width:76px;height:76px;object-fit:cover;border-radius:10px}
.ev2-empty{margin:14px 0 0;font-size:15px;color:#55615A}
.ev2-more{display:flex;align-items:center;justify-content:center;min-height:48px;margin-top:14px;padding:0 16px;font-size:15.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:14px;text-decoration:none}
@media (min-width:900px){
.ev2-list{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:12px}
.ev2-list .ev2-card{margin-top:0}
.ev2-thumb{width:96px;height:96px}
}
`;

export const EVENT_SHELF_V2_SCRIPT = `(function(){
var root=document.querySelector('[data-ev2-shelf]');if(!root)return;
var chips=root.querySelector('[data-ev2-chips]');if(!chips)return;
var items=[].slice.call(root.querySelectorAll('[data-ev2-item]'));
var empty=root.querySelector('[data-ev2-empty]');var more=root.querySelector('[data-ev2-more]');
var limit=Number(root.getAttribute('data-ev2-limit'))||${EVENT_SHELF_V2_VISIBLE};var cur='';
function apply(){var n=0;items.forEach(function(it){var tags=(it.getAttribute('data-tags')||'').split(' ');var ok=!cur||tags.indexOf(cur)>-1;var show=ok&&n<limit;if(ok)n++;it.hidden=!show});
if(empty)empty.hidden=!(cur&&n===0);
if(more){var b=more.getAttribute('data-base')||'';more.setAttribute('href',cur?b+'?f='+cur:b)}}
chips.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('[data-f]'):null;if(!a)return;e.preventDefault();
var f=a.getAttribute('data-f');cur=cur===f?'':f;
[].forEach.call(chips.querySelectorAll('[data-f]'),function(c){var on=c.getAttribute('data-f')===cur;c.classList.toggle('selected',on);if(on)c.setAttribute('aria-current','true');else c.removeAttribute('aria-current')});
chips.classList.toggle('has-selection',!!cur);apply()});
})();`;

export function renderEventShelfV2(options: {
  lang: Lang;
  base: string;
  items: readonly EventCardV2[];
  total: number;
}): string {
  const { lang, base } = options;
  const chips = renderPurposeChips(lang, (f, on) => (on ? `${base}/events` : `${base}/events?f=${f}`), []);
  const cards = options.items.map((c, i) => renderEventCardV2(lang, c, { hidden: i >= EVENT_SHELF_V2_VISIBLE })).join("");
  const total = Math.max(options.total, options.items.length);
  return `<section data-region-shelf="events-v2" id="rs-events" data-ev2-shelf data-ev2-limit="${EVENT_SHELF_V2_VISIBLE}"><div class="rs-shelf-h"><h2>${tr(lang, "行事の棚", "Events")}<small>${tr(lang, `${total}件`, `${total}`)}</small></h2></div><p class="ev2-note">${tr(lang, "ZUKANの観察会と、市や施設のページから集めた行事を、日時順に一緒に並べています", "ZUKAN field events and events collected from city and venue pages, in date order")}</p>${chips}<div class="ev2-list" data-ev2-list>${cards}</div><p class="ev2-empty" data-ev2-empty hidden>${tr(lang, "この条件の行事はありません", "No events match this filter.")}</p><a class="ev2-more" data-ev2-more data-base="${esc(`${base}/events`)}" href="${esc(`${base}/events`)}">${tr(lang, "行事をすべて見る", "See all events")}</a></section>`;
}
