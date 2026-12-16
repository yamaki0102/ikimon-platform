import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { MAPLIBRE_SELF_HOSTED_CSS_PATH, MAPLIBRE_SELF_HOSTED_JS_PATH } from "../../../src/ui/mapExplorerAssetPaths";
import { externalMapLinks } from "../placeDetailV4Data";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { esc, jstDateLabel, jstParts, nb, renderTitleUnits } from "./eventCardV2";
import { eventJstDay } from "./eventFacts";
import type { ExtEventDetail } from "./eventDetail";

type Lang = "ja" | "en" | "es" | "pt-br";

export const EVENT_MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

export const EVENT_DETAIL_V2_CSS = `
.evd{max-width:520px;margin:0 auto;color:#17211B}
.evd-crumb{margin:14px 0 8px;font-size:13.5px;color:#55615A}
.evd-crumb a{color:#55615A;text-decoration:none}
.evd-crumb b{color:#17211B}
.evd-bandlabel{margin:12px 0 0;font-size:13px;font-weight:700;color:#55615A}
.evd-band{display:flex;gap:8px;margin:6px 0 0;padding:0;list-style:none}
.evd-band li{flex:1;min-width:0}
.evd-band img{display:block;width:100%;height:104px;object-fit:cover;border-radius:10px}
.evd-band figcaption{margin-top:4px;font-size:12px;line-height:1.45;color:#55615A}
.evd-badge{display:inline-block;margin-top:16px;padding:2px 9px;font-size:13.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:8px}
.evd-h1{margin:8px 0 0;font-size:26px;font-weight:800;line-height:1.4;overflow-wrap:break-word}
.evd-zline{margin:10px 0 0;padding:10px 12px;font-size:15px;border-left:4px solid #143F2E}
.evd-host{display:flex;align-items:center;gap:12px;margin-top:16px;padding:12px;border:1px solid #55615A;border-radius:14px}
.evd-avatar{display:flex;flex:none;align-items:center;justify-content:center;width:48px;height:48px;font-size:20px;font-weight:800;color:#F7F7F3;background:#143F2E;border-radius:50%}
.evd-hnm{margin:0;font-size:16.5px;font-weight:800}
.evd-facts{margin:16px 0 0}
.evd-fact{display:flex;gap:12px;padding:9px 0;border-bottom:1px solid #55615A}
.evd-fact:last-child{border-bottom:none}
.evd-k{flex:none;width:74px;padding-top:1px;font-size:14px;font-weight:700;color:#55615A}
.evd-v{min-width:0;font-size:15.5px;font-weight:600;overflow-wrap:break-word}
.evd-v b{font-weight:800}
.evd-factwrap{display:flex;flex-direction:column;gap:14px;align-items:stretch;margin-top:16px}
.evd-factwrap .evd-facts{flex:1;min-width:0;margin:0}
.evd-map{flex:none;width:100%}
.evd-mapbox{width:100%;height:200px;background:#F7F7F3;border:1.5px solid #55615A;border-radius:12px;overflow:hidden}
.evd-pin{display:block;width:20px;height:20px;background:#143F2E;border:3px solid #F7F7F3;border-radius:50%}
.evd-maplinks{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px}.evd-maplinks a{font-size:13.5px;font-weight:700;color:#143F2E}
.evd-quote{margin-top:20px;padding:14px 16px;border:1.5px solid #55615A;border-radius:14px}
.evd-qbody{margin:0;font-size:15.5px}
.evd-src{margin:14px 0 0;font-size:13px;color:#55615A}
.evd-quote .evd-src{margin-top:10px;padding-top:8px;border-top:1px solid #55615A}
.evd-btn-main,.evd-btn-main:visited{display:flex;align-items:center;justify-content:center;min-height:52px;margin-top:22px;padding:0 16px;font-size:17px;font-weight:800;color:#F7F7F3;background:#143F2E;border-radius:14px;text-decoration:none}.evd-save{margin-top:14px}.evd-save .zs-control{display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:9px 16px;border:1px solid #143F2E;border-radius:999px;background:#F7F7F3;color:#143F2E;font:inherit;font-size:14.5px;font-weight:700;cursor:pointer}.evd-save .zs-control svg{width:17px;height:17px;flex:none}.evd-save .zs-control[aria-pressed="true"]{background:#143F2E;color:#F7F7F3}.evd-save .zs-control:disabled{cursor:wait;opacity:.6}.evd .zs-status{font-size:13px;color:#55615A;margin:10px 0 0}
.evd-btn-sub{display:flex;align-items:center;justify-content:center;min-height:48px;margin-top:10px;padding:0 16px;font-size:15.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:14px;text-decoration:none}
.evd-h2{margin:30px 0 4px;font-size:19px;font-weight:800}
.evd-rec{display:flex;align-items:center;gap:12px;padding:11px 0;border-bottom:1px solid #55615A}
.evd-rec:last-child{border-bottom:none}
.evd-rec img{flex:none;width:64px;height:64px;object-fit:cover;border-radius:10px}
.evd-rnm{margin:0;font-size:16px;font-weight:800}
.evd-rmeta{margin:0;font-size:13.5px;color:#55615A}
.evd-band figure{margin:0}
.ev2-nw{white-space:nowrap}
@media (min-width:900px){
.evd{max-width:1120px}
.evd-band img{height:190px}
.evd-h1{font-size:34px}
.evd-cols{display:flex;gap:28px;align-items:flex-start}
.evd-main{flex:1.55;min-width:0}
.evd-side{flex:1;min-width:0}
.evd-factwrap{flex-direction:row;align-items:flex-start}
.evd-map{width:230px}
.evd-mapbox{height:180px}
}
`;

export const EVENT_MAP_SCRIPT = `(function(){
var box=document.querySelector('[data-evd-map]');if(!box)return;
var lat=Number(box.getAttribute('data-lat')),lng=Number(box.getAttribute('data-lng'));
if(!isFinite(lat)||!isFinite(lng))return;
var started=false;
function fail(){var w=box.closest('[data-evd-map-wrap]');if(w)w.hidden=true}
function start(){if(started)return;started=true;
var css=document.createElement('link');css.rel='stylesheet';css.href=box.getAttribute('data-css');document.head.appendChild(css);
var s=document.createElement('script');s.src=box.getAttribute('data-js');
s.onerror=fail;
s.onload=function(){try{
var m=new window.maplibregl.Map({container:box,style:box.getAttribute('data-style'),center:[lng,lat],zoom:15,cooperativeGestures:true,attributionControl:{compact:true}});
var pin=document.createElement('span');pin.className='evd-pin';pin.setAttribute('role','img');pin.setAttribute('aria-label',box.getAttribute('data-name')||'');
new window.maplibregl.Marker({element:pin}).setLngLat([lng,lat]).addTo(m);
m.on('error',function(){});
}catch(e){fail()}};
document.head.appendChild(s)}
if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();start()}},{rootMargin:'200px'});io.observe(box)}else{start()}
})();`;

function dateTimeValue(lang: Lang, d: ExtEventDetail): string {
  const s = jstParts(d.starts_at);
  const endDay = d.ends_at ? eventJstDay(d.ends_at) : s.ymd;
  const startLabel = jstDateLabel(lang, d.starts_at);
  if (endDay > s.ymd) {
    return `<b>${nb(startLabel)}${lang === "ja" ? "〜" : " – "}${nb(jstDateLabel(lang, d.ends_at!))}</b>`;
  }
  if (d.all_day || !s.time) return `<b>${nb(startLabel)}</b>`;
  const e = d.ends_at ? jstParts(d.ends_at) : null;
  const range = e?.time ? `${s.time}${lang === "ja" ? "〜" : "–"}${e.time}` : `${s.time}${lang === "ja" ? "〜" : ""}`;
  return `<b>${nb(`${startLabel} ${range}`)}</b>${nb(tr(lang, "（JST）", " (JST)"))}`;
}

function fetchedLabel(lang: Lang, iso: string): string {
  const p = jstParts(iso);
  return lang === "ja" ? `${p.ymd.slice(0, 4)}年${p.month}月${p.day}日` : p.ymd;
}

function lastMonthLine(lang: Lang, d: ExtEventDetail): string {
  const sum = d.last_month_summary;
  if (!sum || sum.species_counts.length === 0 || !d.venue_name || d.venue_hidden) return "";
  const top = sum.species_counts.slice(0, 2);
  if (lang === "ja") {
    return `<p class="evd-zline">${nb(d.venue_name)}では先月、${top.map((c) => nb(`${c.taxon_name}の記録が${c.count}件`)).join("、")}ありました。</p>`;
  }
  return `<p class="evd-zline">${esc(d.venue_name)} last month: ${top.map((c) => `${esc(c.taxon_name)} (${c.count})`).join(", ")}.</p>`;
}

function fact(label: string, valueHtml: string): string {
  return `<div class="evd-fact"><span class="evd-k">${esc(label)}</span><span class="evd-v">${valueHtml}</span></div>`;
}

export function renderExtEventDetailPage(options: {
  detail: ExtEventDetail;
  area: string;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
  saveHtml?: string | null;
  saveScript?: string | null;
}): string {
  const { detail: d, area } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const base = regionPath(L, area);
  const venueLine = d.venue_name ? `${d.venue_name}${d.ward_name ? `（${d.ward_name}）` : ""}` : null;
  const crumbLast = d.venue_name ?? d.title;

  const band = d.photos.length > 0
    ? `<p class="evd-bandlabel">${tr(L, "この場所の記録写真", "Record photos at this place")}</p><ul class="evd-band" data-evd-photos="1">${d.photos.map((p) => `<li><figure><img src="${esc(p.photo_url)}" alt="${esc(tr(L, `${d.venue_name ?? ""}の記録写真`, `Record photo at ${d.venue_name ?? "this place"}`))}" loading="lazy" decoding="async"><figcaption>${[p.taxon_name ? esc(p.taxon_name) : "", p.observed_at ? nb(jstDateLabel(L, p.observed_at)) : ""].filter(Boolean).join("　")}</figcaption></figure></li>`).join("")}</ul>`
    : "";

  const host = d.organizer_name
    ? `<div class="evd-host" data-evd-host="1"><span class="evd-avatar" aria-hidden="true">${esc([...d.organizer_name][0] ?? "")}</span><div><p class="evd-hnm">${esc(d.organizer_name)}</p></div></div>`
    : "";

  const placeFacts: string[] = [];
  const venueHtml = d.venue_name
    ? `${nb(d.venue_name)}${d.ward_name ? nb(`（${d.ward_name}）`) : ""}`
    : null;
  placeFacts.push(fact(tr(L, "場所", "Place"), venueHtml ?? esc(tr(L, "会場は出典元をご確認ください", "See the source for the venue"))));
  if (d.access_text) placeFacts.push(fact(tr(L, "アクセス", "Access"), esc(d.access_text)));
  const hasMap = d.lat !== null && d.lng !== null && !d.venue_hidden;
  const mapLinks = hasMap ? externalMapLinks({ lat: d.lat, lng: d.lng, name: d.venue_name }) : null;
  const mapLinksHtml = mapLinks
    ? `<div class="evd-maplinks"><a href="${esc(mapLinks.googleHref)}" target="_blank" rel="noopener noreferrer">${tr(L, "Googleマップで開く", "Open in Google Maps")}</a><a href="${esc(mapLinks.appleHref)}" target="_blank" rel="noopener noreferrer">${tr(L, "Appleマップで開く", "Open in Apple Maps")}</a></div>`
    : "";
  const map = hasMap
    ? `<div class="evd-map" data-evd-map-wrap><div class="evd-mapbox" role="region" aria-label="${esc(tr(L, `${d.venue_name ?? ""}の地図`, `Map of ${d.venue_name ?? "the venue"}`))}" data-evd-map data-lat="${d.lat}" data-lng="${d.lng}" data-name="${esc(d.venue_name ?? "")}" data-style="${esc(EVENT_MAP_STYLE_URL)}" data-js="${esc(MAPLIBRE_SELF_HOSTED_JS_PATH)}" data-css="${esc(MAPLIBRE_SELF_HOSTED_CSS_PATH)}"></div>${mapLinksHtml}</div>`
    : "";

  const otherFacts: string[] = [];
  if (d.fee_text) otherFacts.push(fact(tr(L, "料金", "Fee"), d.fee_text === "無料" ? `<b>${esc(d.fee_text)}</b>` : esc(d.fee_text)));
  if (d.apply_required === true) {
    const deadline = d.apply_deadline ? `　${nb(tr(L, `締切は${jstDateLabel(L, d.apply_deadline)}`, `Deadline ${jstDateLabel(L, d.apply_deadline)}`))}` : "";
    otherFacts.push(fact(tr(L, "申込み", "Booking"), `${esc(tr(L, "必要", "Required"))}${deadline}`));
  } else if (d.apply_required === false) {
    otherFacts.push(fact(tr(L, "申込み", "Booking"), esc(tr(L, "不要", "Not needed"))));
  }
  if (d.capacity_text) otherFacts.push(fact(tr(L, "定員", "Capacity"), esc(d.capacity_text)));

  const srcParts = [`${tr(L, "出典：", "Source: ")}${esc(d.source.source_name)}`];
  if (d.organizer_name) srcParts[0] += tr(L, `（主催：${esc(d.organizer_name)}）`, ` (Organizer: ${esc(d.organizer_name)})`);
  srcParts.push(`${tr(L, "取得日：", "Retrieved: ")}${esc(fetchedLabel(L, d.source.fetched_at))}`);
  const srcLine = `<p class="evd-src" data-evd-source="1">${srcParts.join("　")}</p>`;
  const quote = d.quote
    ? `<div class="evd-quote" data-evd-quote="1"><p class="evd-qbody">「${esc(d.quote)}」</p>${srcLine}</div>`
    : srcLine;

  const records = d.recent_records.length > 0
    ? `<h2 class="evd-h2">${tr(L, "この場所の最近の記録", "Recent records at this place")}</h2><div data-evd-records="1">${d.recent_records.map((r) => `<div class="evd-rec">${r.photo_url ? `<img src="${esc(r.photo_url)}" alt="${esc(tr(L, `${r.taxon_name}の記録写真`, `Record photo: ${r.taxon_name}`))}" width="64" height="64" loading="lazy" decoding="async">` : ""}<div><p class="evd-rnm">${esc(r.taxon_name)}</p><p class="evd-rmeta">${[r.observed_at ? nb(jstDateLabel(L, r.observed_at)) : "", r.poster_name ? nb(r.poster_name) : ""].filter(Boolean).join("　")}</p></div></div>`).join("")}</div>`
    : "";

  const body = `<div class="iv-col rs-col evd" data-ext-event-detail="${esc(d.event_id)}">
    ${headBar(base, L)}
    <p class="evd-crumb"><a href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a> › <a href="${esc(base)}">${esc(area)}</a> › <b>${esc(crumbLast)}</b></p>
    ${band}
    <span class="evd-badge">${tr(L, "外部の行事", "External event")}</span>
    <h1 class="evd-h1">${renderTitleUnits(d.title)}</h1>
    ${lastMonthLine(L, d)}
    ${host}
    ${options.saveHtml ? `<div class="evd-save">${options.saveHtml}</div>` : ""}
    <div class="evd-cols"><div class="evd-main">
    <div class="evd-facts">${fact(tr(L, "日時", "When"), dateTimeValue(L, d))}</div>
    <div class="evd-factwrap"><div class="evd-facts">${placeFacts.join("")}</div>${map}</div>
    ${otherFacts.length ? `<div class="evd-facts">${otherFacts.join("")}</div>` : ""}
    ${quote}
    <a class="evd-btn-main" data-evd-primary="1" href="${esc(d.source.url)}" target="_blank" rel="noopener nofollow">${tr(L, "詳細・申込みは出典元へ", "Details and booking at the source")}</a>
    ${d.zukan_place_id ? `<a class="evd-btn-sub" href="${esc(`${prefix}/places/${encodeURIComponent(d.zukan_place_id)}`)}">${tr(L, "この場所の記録を見る", "See records at this place")}</a>` : ""}
    </div><div class="evd-side">${records}</div></div>
  </div>`;

  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, `${d.title} | ZUKAN`, `${d.title} | ZUKAN`),
      description: tr(L, `${jstDateLabel(L, d.starts_at)}${venueLine ? ` ${venueLine}` : ""}の行事。出典：${d.source.source_name}。`, `Event on ${jstDateLabel(L, d.starts_at)}${venueLine ? ` at ${venueLine}` : ""}. Source: ${d.source.source_name}.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: `${regionPathNoLang(area)}/events/${encodeURIComponent(d.event_id)}`,
      image: null,
    },
    title: d.title,
    extraCss: EXTRA_CSS + EVENT_DETAIL_V2_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `${base}/events/${encodeURIComponent(d.event_id)}`,
    body,
    cspNonce: options.cspNonce,
    script: [hasMap ? EVENT_MAP_SCRIPT : null, options.saveScript ?? null].filter(Boolean).join("\n") || undefined,
  });
}
