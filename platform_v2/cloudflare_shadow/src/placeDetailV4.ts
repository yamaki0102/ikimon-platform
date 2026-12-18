import { escapeHtml } from "../../src/ui/siteShell";
import { sizedImageUrl, sizedImgAttrs } from "./derivedImageUrl";
import { renderPlaceMapV4Svg, type PlaceBoundaryGeometry } from "./placeBoundary";
import type { PlaceEEvent } from "./placeDetailE";
import { placeMembershipReviewPath } from "./placeMembershipReviewPage";
import type { PlaceV4Data, PlaceV4Facility } from "./placeDetailV4Data";
import { placeV4MyProposalsPath, placeV4ProposePath, placeV4ReviewPath } from "./placeV4ProposePage";

export type PlaceV4Photo = { href: string; url: string; alt: string; dateLabel: string | null };
export type PlaceV4RecordCard = { href: string; mediaUrl: string | null; title: string; meta: string };

export type PlaceV4FixedPointFrame = {
  observedAt: string;
  imageUrl: string;
  href: string;
};

export type PlaceV4EstimateMap = {
  cells: Array<{ row: number; col: number; veg: boolean; hasEstimate: boolean; confidence: number; fade: number }>;
  summary: { cellCount: number; estimatedCellCount: number; vegetationFraction: number; groundCellCount: number };
};

export type PlaceV4ChronicleItem = {
  observedAt: string;
  title: string;
  href: string;
  thumbUrl: string | null;
  kind: "organism" | "unidentified" | null;
  tags: string[];
};

export type PlaceV4Input = {
  placeId: string;
  prefix: string;
  name: string;
  locality: string;
  shopType: boolean;
  badge: string | null;
  hasRecords: boolean;
  suppressed: boolean;
  photos: PlaceV4Photo[];
  recordCards: PlaceV4RecordCard[];
  chronicle?: PlaceV4ChronicleItem[] | null;
  fixedPoint?: { frames: PlaceV4FixedPointFrame[] } | null;
  estimateMap?: PlaceV4EstimateMap | null;
  chronicleAllHref?: string | null;
  data: PlaceV4Data;
  recordHref: string;
  allRecordsHref: string;
  backHref: string;
  backLabel: string;
  shareLabel: string;
  saveHtml: string;
  canRecord: boolean;
  policyMessage: string | null;
  ruleLine: string | null;
  ruleStatus: string;
  sourceLabels: string[];
  boundary: PlaceBoundaryGeometry | null;
  events: PlaceEEvent[];
  regionLink: { href: string; label: string } | null;
  perkHtml: string;
  proposalEntry?: { isManager: boolean; pendingCount: number; ownProposalCount: number } | null;
  guideLeadHtml?: string;
  guideHtml?: string;
};

const ic = (path: string, cls = "ic"): string => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const ICON = {
  back: '<path d="m14.5 5.5-6 6.5 6 6.5"/>',
  share: '<path d="M12 15V4"/><path d="m7.5 8 4.5-4 4.5 4"/><path d="M5 13.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-5.5"/>',
  pin: '<path d="M12 21s-6.5-5.4-6.5-10.3A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.7C18.5 15.6 12 21 12 21z"/><circle cx="12" cy="10.6" r="2.3"/>',
  star: '<path d="M12 3l2.2 4.9L19.5 9l-3.8 3.6 1 5.2L12 15.2l-4.7 2.6 1-5.2L4.5 9l5.3-1.1z"/>',
  chev: '<path d="m9.5 5.5 6 6.5-6 6.5"/>',
  camera: '<path d="M4 8.5h3l2-2.5h6L17 8.5h3V19H4z"/><circle cx="12" cy="13" r="3.4"/>',
  ext: '<path d="M13.5 4.5H19V10"/><path d="M19 5l-8.5 8.5"/><path d="M19 14v5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19V7A1.5 1.5 0 0 1 5.5 5.5H11"/>',
};
const CHEV = ic(ICON.chev, "ic sm");

const e = escapeHtml;
const monthDay = (iso: string | null): string | null => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  return new Intl.DateTimeFormat("ja", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(iso));
};

function section(id: string, title: string, body: string, more = ""): string {
  return `<section class="pv4-sec" id="pv4-${id}" data-pv4-section="${id}" aria-labelledby="pv4-${id}-h"><h2 class="pv4-h" id="pv4-${id}-h">${e(title)}${more}</h2>${body}</section>`;
}

function kv(k: string, v: string): string {
  return `<div class="pv4-kv"><div class="k">${e(k)}</div><div class="v">${v}</div></div>`;
}

function row(title: string, sub: string, href: string | null): string {
  const inner = `<span class="pt">${e(title)}${sub ? `<span class="ps">${sub}</span>` : ""}</span>${href ? CHEV : ""}`;
  return href ? `<a class="pv4-prow" href="${e(href)}">${inner}</a>` : `<div class="pv4-prow">${inner}</div>`;
}

function extLinks(google: string | null, apple: string | null, cls: string): string {
  const link = (href: string, label: string) => `<a class="${cls}" href="${e(href)}" target="_blank" rel="noopener noreferrer">${ic(ICON.ext, "ic sm")}<span class="nb">${e(label)}</span><span class="pv4-sr">（外部サイトが開きます）</span></a>`;
  return (google ? link(google, "Googleマップで開く") : "") + (apple ? link(apple, "Appleマップで開く") : "");
}

function facilityValue(f: PlaceV4Facility): string {
  return e([f.count ? `${f.count}か所` : "", f.note ?? ""].filter(Boolean).join("・") || "あります");
}

function parkingSummary(data: PlaceV4Data): string {
  const lots = data.parking;
  const caps = lots.map((p) => p.capacity);
  const total = caps.every((c): c is number => c !== null) ? (caps as number[]).reduce((a, b) => a + b, 0) : null;
  return `<span class="blk"><span class="nb">${lots.length}か所</span>あります</span>${total !== null ? `<span class="blk">あわせて<span class="nb">${total}台</span>です</span>` : ""}`;
}

export function renderPlaceChronicleRows(items: PlaceV4ChronicleItem[]): string {
  return items.map((item) => {
    const d = /\d{4}-(\d{2})-(\d{2})/.exec(item.observedAt);
    const dateLabel = d ? `${Number(d[1])}/${Number(d[2])}` : "";
    const kindChip = item.kind === "organism" ? `<span class="pv4-kind">生き物</span>` : item.kind === "unidentified" ? `<span class="pv4-kind">未同定</span>` : "";
    const labels = kindChip || item.tags.length > 0 ? `<span class="pv4-labels">${kindChip}${item.tags.map((t) => `<span class="pv4-tag">${e(t)}</span>`).join("")}</span>` : "";
    return `<a class="pv4-crow" href="${e(item.href)}"><span class="pv4-cdate">${e(dateLabel)}</span><span class="pv4-cbody"><span class="pv4-ctitle">${e(item.title)}</span>${labels}</span>${item.thumbUrl ? `<img class="pv4-cthumb" src="${e(item.thumbUrl)}" alt="" loading="lazy">` : ""}</a>`;
  }).join("");
}

export function renderPlaceV4(input: PlaceV4Input): string {
  const { data } = input;
  const counts = input.hasRecords && !input.suppressed ? data.counts : null;
  const mapSvg = renderPlaceMapV4Svg({
    geometry: input.boundary,
    points: data.fixedPoints.map((p) => ({ lat: p.lat, lng: p.lng, label: `定点${p.seq}` })),
    parking: data.parking.filter((p) => p.point).map((p) => ({ lat: p.point!.lat, lng: p.point!.lng, label: `${p.label}${p.capacity ? `・${p.capacity}台` : ""}`, area: p.area })),
    ariaLabel: `${input.name}の範囲と定点と駐車場の図`,
  });
  const hasMappedParking = data.parking.some((p) => p.point);

  const buttons = `<a class="pv4-fab pv4-fab-l" href="${e(input.backHref)}" aria-label="${e(input.backLabel)}">${ic(ICON.back)}</a><button type="button" class="pv4-fab pv4-fab-r" data-gpd-share aria-label="${e(input.shareLabel)}">${ic(ICON.share)}</button>`;
  const photos = input.hasRecords && !input.suppressed ? input.photos.slice(0, 3) : [];
  const first = photos[0];
  const band = first
    ? `<div class="pv4-band n${photos.length}" data-pv4-band><div class="bm"><img ${sizedImgAttrs(first.url, 1020, [680, 1020, 1360], "(max-width: 959px) 100vw, 780px", e)} alt="${e(first.alt)}" fetchpriority="high" decoding="async">${buttons}${first.dateLabel ? `<span class="pv4-datechip">${e(first.dateLabel)}の記録</span>` : ""}</div>${photos.slice(1).map((p) => `<a href="${e(p.href)}"><img ${sizedImgAttrs(p.url, 680, [360, 680], "(max-width: 959px) 50vw, 260px", e)} alt="${e(p.alt)}" loading="lazy" decoding="async"></a>`).join("")}</div>`
    : `<div class="pv4-topbar">${buttons}</div>`;

  const chip = input.shopType && data.category ? `<span class="pv4-catchip" data-pv4-category>${e(data.category.label)}</span>` : "";
  const metaLines = [
    input.locality ? `<span class="mi">${ic(ICON.pin, "ic sm")}${e(input.locality)}</span>` : "",
    input.badge ? `<span class="mi">${ic(ICON.star, "ic sm")}${e(input.badge)}</span>` : !input.shopType && data.category ? `<span class="mi">${ic(ICON.star, "ic sm")}${e(data.category.label)}</span>` : "",
  ].filter(Boolean).join("");
  const head = `${chip}<div class="pv4-headrow"><h1 class="pv4-name" id="gpd-title">${e(input.name)}</h1>${input.saveHtml}</div>${metaLines ? `<div class="pv4-meta">${metaLines}</div>` : ""}${data.externalMap ? `<div class="pv4-extrow" data-pv4-external-map>${extLinks(data.externalMap.googleHref, data.externalMap.appleHref, "pv4-btn-line")}</div>` : ""}`;

  const gateRows: string[] = [];
  if (data.parking.length > 0) {
    gateRows.push(kv("駐車場", parkingSummary(data)));
    if (hasMappedParking && mapSvg) gateRows.push(kv("地図", `<a href="#pv4-map">下の地図に<span class="nb">駐車場</span>が出ます</a>`));
  } else if (!input.shopType) {
    gateRows.push(kv("駐車場", `<span class="blk">未確認です。</span><span class="blk">分かり次第、出します</span>`));
  }
  if (data.access) gateRows.unshift(kv("入れる範囲", e(data.access)));
  if (!input.shopType && input.ruleLine) gateRows.push(kv("現地ルール", e(input.ruleLine)));
  const gate = gateRows.length > 0 ? section("gate", "行く前に", `<div class="pv4-panel">${gateRows.join("")}</div>`) : "";

  const primary = (label: string) => `<a class="pv4-btn-primary" href="${e(input.recordHref)}" data-pv4-record>${ic(ICON.camera)}<span>${e(label)}</span></a>`;
  const primaryBlock = input.canRecord
    ? primary(input.hasRecords || input.suppressed ? "この場所で記録する" : "この場所で最初の記録を残す")
    : input.policyMessage ? `<p class="pv4-note" data-pv4-policy>${e(input.policyMessage)}</p>` : "";

  const strip = counts
    ? (() => {
        const peak = counts.seasons.reduce<(typeof counts.seasons)[number] | null>((best, s) => (!best || s.count > best.count ? s : best), null);
        const latest = monthDay(counts.latestDate);
        return `<div class="pv4-strip" data-pv4-strip><div><div class="n">${counts.total}<small>件</small></div><div class="k">記録の総数</div></div>${peak ? `<div><div class="n">${peak.count}<small>件</small></div><div class="k">${e(peak.label)}に観察された公開記録</div></div>` : ""}${latest ? `<div><div class="n">${e(latest)}</div><div class="k">最新の記録</div></div>` : ""}</div>`;
      })()
    : "";

  let invite = "";
  let perkOrPhotoPanel = "";
  if (!input.hasRecords || input.suppressed) {
    const title = input.suppressed ? "記録が集まり始めています" : input.shopType ? "まだ写真がありません" : "まだ記録がありません";
    const body = input.suppressed ? "公開できる記録がそろうと、ここに表示されます。" : input.shopType ? "最初の一枚が、このお店の図鑑の始まりになります。" : "最初の記録が、この場所の図鑑の始まりになります。";
    invite = `<div class="pv4-invite" data-pv4-invite><div class="it">${e(title)}</div><p class="ib">${e(body)}</p></div>`;
    if (input.shopType && !input.suppressed) {
      perkOrPhotoPanel = input.perkHtml
        ? input.perkHtml
        : section("photo", "お店で撮った写真を残そう", `<div class="pv4-panel"><p class="pb"><span class="blk">お店で撮った写真を、</span><span class="blk">このお店のページに残せます。</span><span class="blk">感想を書く必要はありません。</span><span class="blk">写真だけで大丈夫です。</span></p><div class="pv4-step"><span class="no">1</span><div class="st">写真を撮る・選ぶ<span class="ss">お店で食べたものや、お店のようす</span></div></div><div class="pv4-step"><span class="no">2</span><div class="st">公開して残す<span class="ss">投稿した写真は、このお店のページに公開されます。名前は出ません</span></div></div>${input.canRecord ? primary("写真を投稿する") : ""}</div>`);
    }
  }
  const zeroPrimary = !input.hasRecords || input.suppressed
    ? (input.shopType && !input.suppressed ? (input.canRecord ? `<a class="pv4-btn-line" href="${e(input.recordHref)}" data-pv4-record>${ic(ICON.pin, "ic sm")}<span>この場所で記録する</span></a>` : "") : primaryBlock)
    : primaryBlock;

  const basicRows = !input.hasRecords || input.suppressed
    ? [input.locality ? kv("場所", e(input.locality)) : "", data.category ? kv("分類", e(data.category.label)) : ""].filter(Boolean)
    : [];
  const basic = basicRows.length > 0
    ? section("basic", "基本情報", `<div>${basicRows.join("")}</div>${input.shopType ? `<p class="pv4-note"><span class="blk">住所や営業時間は、まだ出せません。</span><span class="blk">確認できたら出します。</span></p>` : ""}`)
    : "";

  const facilityRows = [
    data.parking.length > 0 ? kv("駐車場", `<span class="nb">${data.parking.length}か所</span>${data.parking.every((p) => p.capacity !== null) ? `・あわせて<span class="nb">${data.parking.reduce((a, p) => a + (p.capacity ?? 0), 0)}台</span>` : ""}`) : "",
    ...data.facilities.map((f) => kv(f.label, facilityValue(f))),
  ].filter(Boolean);
  const facilities = section("facilities", "この場所にあるもの", facilityRows.length > 0
    ? `<div class="pv4-panel">${facilityRows.join("")}</div>`
    : `<div class="pv4-panel"><p class="pv4-p">まだ登録がありません。この場所にあるものが登録されると、ここに出てきます。たとえば、ジャングルジム、トイレ、ベンチなどです。</p></div>`);

  const children = data.children.length > 0
    ? section("children", "この場所の中にある場所", `<div class="pv4-panel">${data.children.map((c) => `<a class="pv4-prow" href="${e(`${input.prefix}/places/${encodeURIComponent(c.placeId)}`)}"><span class="pt">${e(c.name)}${c.categoryLabel ? `<span class="ps"><span class="pv4-catchip-s">${e(c.categoryLabel)}</span></span>` : ""}</span>${CHEV}</a>`).join("")}</div>`)
    : "";

  const recent = input.hasRecords && !input.suppressed && input.recordCards.length > 0
    ? section("recent", "最近の記録", `<div class="pv4-cards">${input.recordCards.map((c) => `<a class="pv4-rcard" href="${e(c.href)}">${c.mediaUrl ? `<span class="rp"><img ${sizedImgAttrs(c.mediaUrl, 680, [360, 680, 1020], "(max-width: 959px) 100vw, 360px", e)} alt="" decoding="async"></span>` : ""}<span class="rb"><span class="rt">${e(c.title)}</span><span class="rm">${e(c.meta)}</span></span></a>`).join("")}</div>`, `<a class="more" href="${e(input.allRecordsHref)}">すべて見る${CHEV}</a>`)
    : "";

  const fixedPoint = input.fixedPoint && input.fixedPoint.frames.length >= 2
    ? section("fixedpoint", "定点の記録", (() => {
        const frames = [...input.fixedPoint!.frames].sort((a, b) => (a.observedAt < b.observedAt ? 1 : a.observedAt > b.observedAt ? -1 : 0));
        const label = (v: string) => { const d = /\d{4}-(\d{2})-(\d{2})/.exec(v); return d ? `${Number(d[1])}月${Number(d[2])}日` : v; };
        const short = (v: string) => { const d = /\d{4}-(\d{2})-(\d{2})/.exec(v); return d ? `${Number(d[1])}/${Number(d[2])}` : v; };
        const first = frames[0]!;
        const chips = frames.map((f, i) => `<button type="button" class="pv4-fp-chip${i === 0 ? " on" : ""}" data-fp-src="${e(f.imageUrl)}" data-fp-cap="${e(label(f.observedAt))}の記録" data-fp-href="${e(f.href)}">${e(short(f.observedAt))}</button>`).join("");
        return `<div class="pv4-panel"><a class="pv4-fp-link" data-fp-link href="${e(first.href)}"><img class="pv4-fp-img" data-fp-img src="${e(first.imageUrl)}" alt=""></a><div class="pv4-fp-chips">${chips}</div><p class="pv4-fp-cap" data-fp-cap-text>${e(label(first.observedAt))}の記録</p><p class="pv4-fp-note">同じ場所で撮られた記録を、座標をもとに集めています。向きは記録ごとに異なります。</p></div><script>(function(){var root=document.querySelector('[data-pv4-section="fixedpoint"]');if(!root)return;var img=root.querySelector('[data-fp-img]'),cap=root.querySelector('[data-fp-cap-text]'),link=root.querySelector('[data-fp-link]');root.querySelectorAll('[data-fp-src]').forEach(function(b){b.addEventListener('click',function(){root.querySelectorAll('[data-fp-src]').forEach(function(x){x.classList.remove('on')});b.classList.add('on');if(img)img.src=b.getAttribute('data-fp-src');if(cap)cap.textContent=b.getAttribute('data-fp-cap');if(link)link.href=b.getAttribute('data-fp-href');});});})();</script>`;
      })())
    : "";

  const estimate = input.estimateMap && input.estimateMap.cells.length > 0
    ? section("estimate", "緑の推計マップ", (() => {
        const cells = input.estimateMap!.cells;
        const estimated = input.estimateMap!.summary.estimatedCellCount;
        if (estimated === 0) {
          return `<div class="pv4-panel"><p class="pv4-p">まだ推計データがありません。現地で記録がたまると、ここに緑の推計が出てきます。</p></div>`;
        }
        const cols = Math.max(...cells.map((c) => c.col)) + 1;
        const rows = Math.max(...cells.map((c) => c.row)) + 1;
        const rects = cells.map((c) => {
          if (!c.hasEstimate) return `<rect x="${c.col + 0.04}" y="${c.row + 0.04}" width="0.92" height="0.92" rx="0.1" fill="none" stroke="#B9C2B9" stroke-width="0.03"/>`;
          if (!c.veg) return `<rect x="${c.col + 0.04}" y="${c.row + 0.04}" width="0.92" height="0.92" rx="0.1" fill="#DDE2DC" fill-opacity="0.55"/>`;
          const strength = Math.max(0.08, Math.min(1, c.confidence * (1 - 0.75 * c.fade)));
          return `<rect x="${c.col + 0.04}" y="${c.row + 0.04}" width="0.92" height="0.92" rx="0.1" fill="#143F2E" fill-opacity="${strength.toFixed(2)}"/>`;
        }).join("");
        const vegCount = cells.filter((c) => c.veg).length;
        const ground = input.estimateMap!.summary.groundCellCount;
        return `<div class="pv4-panel"><svg class="pv4-est-svg" viewBox="0 0 ${cols} ${rows}" role="img" aria-label="緑の推計マップ">${rects}</svg><p class="pv4-est-sum">全${cells.length}マスのうち、推計できているのは${estimated}マス。そのうち緑があると推定されるのは${vegCount}マス${ground > 0 ? `。うち${ground}マスは現地の記録で確かめられています` : ""}。</p><p class="pv4-est-cap">色の濃さは推計の確かさ。色が褪せた区画は、記録が古くなった場所です。現地で撮ると色が戻ります。枠だけのマスは、まだ推計データがありません。</p></div>`;
      })())
    : "";

  const chronicle = input.chronicle && input.chronicle.length > 0
    ? section("chronicle", "年代記", (() => {
        const items = input.chronicle!;
        const capped = items.length > 10 && input.chronicleAllHref;
        const head = capped ? items.slice(0, 9) : items;
        const tail = capped && items[items.length - 1] && !head.includes(items[items.length - 1]!) ? items[items.length - 1]! : null;
        const more = capped ? `<a class="pv4-cmore" href="${e(input.chronicleAllHref!)}">年代記をすべて見る（${items.length}件）</a>` : "";
        return `<div class="pv4-panel pv4-chron">${renderPlaceChronicleRows(head)}${more}${tail ? renderPlaceChronicleRows([tail]) : ""}</div>`;
      })())
    : "";
  const seasons = counts && counts.seasons.length > 0
    ? section("seasons", "季節で見る", `<div class="pv4-seasons">${counts.seasons.map((s) => `<div class="pv4-season" data-pv4-season="${s.key}"><div class="sn">${s.count}<small>件</small></div><div class="sk">${e(s.label)}に観察された公開記録があります</div></div>`).join("")}</div>`)
    : "";

  const mapSection = mapSvg
    ? section("map", "範囲と定点", `<div class="pv4-mapfig">${mapSvg}</div><p class="pv4-cap">範囲と定点と駐車場を示した簡易の図です。</p>${data.fixedPoints.length > 0 || data.siteHref ? `<div class="pv4-panel">${data.fixedPoints.map((p) => row(`定点${p.seq}`, "見本に重ねて、同じ画角で撮れます", data.siteHref)).join("")}${data.siteHref ? row("サイトのページ", `<span class="nb">範囲</span>の中で<span class="nb">確認</span>された種と、季節ごとの変化`, data.siteHref) : ""}</div>` : ""}${data.parking.length > 0 ? `<div class="pv4-parklist">${data.parking.map((p) => `<div class="pv4-parkcard" data-pv4-parking="${p.index}"><div class="ph"><span class="pbadge">P</span><span class="pt">${e(p.label)}</span></div>${p.capacity ? `<div class="pkv"><div class="k">台数</div><div class="v">${p.capacity}台</div></div>` : ""}${p.note ? `<div class="pkv"><div class="k">場所</div><div class="v">${e(p.note)}</div></div>` : ""}${p.googleHref || p.appleHref ? `<div class="linkrow">${extLinks(p.googleHref, p.appleHref, "lk")}</div>` : ""}</div>`).join("")}</div>` : ""}`)
    : "";

  const regionName = input.regionLink ? input.regionLink.label.replace(/の地域ページ$/u, "") : "";
  const eventRows = input.events.slice(0, 3).map((ev) => row(ev.title, e(ev.whenLabel), ev.href)).join("");
  const eventSection = eventRows || input.regionLink
    ? section("events", "行事", `<div class="pv4-panel">${eventRows}${input.regionLink ? row(`${regionName}の行事を見る`, `この場所の行事が開かれるときは、<span class="nb">ここにも出ます</span>`, `${input.regionLink.href}/events`) : ""}</div>`)
    : "";

  const ruleRows = [kv("施設ルール", e(input.ruleStatus)), input.sourceLabels.length > 0 ? kv("出典", e(input.sourceLabels.join("、"))) : ""].filter(Boolean);
  const categoryLink = data.category && input.regionLink
    ? `<a class="pv4-btn-line" href="${e(`${input.regionLink.href}/places?cat=${data.category.id}`)}">${e(`「${data.category.label}」の場所を見る`)}</a>`
    : "";
  const regionButton = input.regionLink ? `<a class="pv4-btn-line" href="${e(input.regionLink.href)}">${e(`${regionName}の地域ページを見る`)}</a>` : "";
  const proposeButton = `<a class="pv4-btn-line" href="${e(placeV4ProposePath(input.placeId, input.prefix))}" data-pv4-propose-entry>情報の直しを提案する</a>`;
  const reviewButton = input.proposalEntry?.isManager
    ? `<a class="pv4-btn-line" href="${e(placeV4ReviewPath(input.placeId, input.prefix))}" data-pv4-review-entry>${e(input.proposalEntry.pendingCount > 0 ? `確認待ちの提案を見る（${input.proposalEntry.pendingCount}件）` : "確認待ちの提案を見る")}</a>`
    : "";
  const membershipReviewButton = input.proposalEntry?.isManager && data.membershipReviewCount != null
    ? `<a class="pv4-btn-line" href="${e(placeMembershipReviewPath(input.placeId, "ja"))}" data-pv4-membership-review-entry>所属の候補を審査する（${data.membershipReviewCount}件）</a>`
    : "";
  const myProposalsButton = input.proposalEntry
    ? `<a class="pv4-btn-line" href="${e(placeV4MyProposalsPath(input.placeId, input.prefix))}" data-pv4-my-proposals-entry>${e(input.proposalEntry.ownProposalCount > 0 ? `あなたの提案を見る（${input.proposalEntry.ownProposalCount}件）` : "あなたの提案を見る")}</a>`
    : "";
  const rules = section("rules", "施設ルール・出典", `<div>${ruleRows.join("")}</div><p class="pv4-note"><span class="blk">撮影の前に、現地ルールを<span class="nb">確認</span>してください。</span>${counts ? `<span class="blk">集計は、公開位置を<span class="nb">保護</span>した記録だけです。</span>` : ""}<span class="blk">正確な位置や個人情報は<span class="nb">表示</span>しません。</span></p>${categoryLink}${regionButton}${proposeButton}${myProposalsButton}${reviewButton}${membershipReviewButton}`);

  const mainCol = `${input.guideLeadHtml ?? ""}${gate}${invite}${strip}${input.hasRecords && !input.suppressed ? primaryBlock : ""}${perkOrPhotoPanel}${!input.hasRecords || input.suppressed ? zeroPrimary : ""}${basic}${input.guideHtml ?? ""}${facilities}${children}${recent}${fixedPoint}${chronicle}${estimate}${seasons}`;
  const rail = `${mapSection}${eventSection}${rules}`;
  return `<div class="pv4" data-place-v4>${band}<div class="pv4-wrap">${head}<div class="pv4-cols"><div class="pv4-main">${mainCol}</div><div class="pv4-rail">${rail}</div></div></div></div>`;
}

export const PLACE_V4_STYLES = `
.pv4{color:#17211B;max-width:1120px;margin:0 auto;min-width:0;letter-spacing:.01em}
.pv4 svg.ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.pv4 svg.ic.sm{width:18px;height:18px}
.pv4 img{display:block;object-fit:cover}
.pv4 .blk{display:block}
.pv4 .nb{white-space:nowrap}
.pv4-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pv4-wrap{padding:0 20px}
.pv4-band{position:relative;display:grid;gap:4px;border-radius:0 0 18px 18px;overflow:hidden;grid-template-columns:1fr 1fr;grid-template-rows:250px 94px}
.pv4-band .bm{grid-column:1/-1;position:relative}
.pv4-band img{width:100%;height:100%}
.pv4-band.n1{grid-template-rows:250px}
.pv4-band.n2 a{grid-column:1/-1}
.pv4-fab{position:absolute;top:14px;z-index:2;width:44px;height:44px;border:0;border-radius:50%;background:rgba(255,255,255,.95);display:flex;align-items:center;justify-content:center;box-shadow:0 1px 5px rgba(23,33,27,.28);color:#17211B;text-decoration:none;cursor:pointer;padding:0}
.pv4-fab-l{left:14px}
.pv4-fab-r{right:14px}
.pv4-fab svg{width:20px;height:20px}
.pv4-topbar{position:relative;height:64px}
.pv4-datechip{position:absolute;left:14px;bottom:12px;background:rgba(255,255,255,.95);color:#17211B;border-radius:999px;padding:5px 11px;font-size:13px;font-weight:700;box-shadow:0 1px 4px rgba(23,33,27,.22)}
.pv4-catchip{display:inline-flex;align-items:center;margin-top:8px;border:1.5px solid #143F2E;color:#143F2E;font-size:13.5px;font-weight:700;border-radius:999px;padding:6px 13px}
.pv4-headrow{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-top:20px}
.pv4-name{margin:0;min-width:0;flex:1;font-size:30px;font-weight:800;letter-spacing:-.02em;line-height:1.32;overflow-wrap:anywhere}
.pv4-headrow .zs-control,.pv4-headrow .gpd-secondary{flex:none;white-space:nowrap;min-height:44px;padding:0 18px;border-radius:999px}
.pv4-meta{margin-top:12px;display:flex;flex-direction:column;gap:7px;font-size:14.5px;font-weight:600;color:#55615A}
.pv4-meta .mi{display:flex;align-items:center;gap:7px}
.pv4-meta svg.ic{width:17px;height:17px;color:#143F2E}
.pv4-extrow{display:flex;gap:10px;margin-top:16px}
.pv4-extrow>a{flex:1;min-width:0}
@media(max-width:639px){.pv4-extrow{flex-direction:column}}
.pv4-btn-line,.pv4-btn-line:visited{display:flex;align-items:center;justify-content:center;gap:8px;border:1.5px solid #143F2E;color:#143F2E;font-size:15.5px;font-weight:700;border-radius:14px;min-height:48px;padding:12px;background:#fff;text-decoration:none;margin-top:18px}
.pv4-extrow>a.pv4-btn-line{margin-top:0}
.pv4-btn-primary,.pv4-btn-primary:visited{display:flex;align-items:center;justify-content:center;gap:8px;background:#143F2E;color:#fff;font-size:16px;font-weight:700;border-radius:14px;min-height:52px;padding:14px;margin-top:18px;text-decoration:none}
.pv4-panel .pv4-btn-primary{margin-top:14px}
.pv4-sec{margin-top:0}
.pv4-h{font-size:20px;font-weight:800;letter-spacing:-.01em;margin:36px 0 14px;display:flex;align-items:baseline;gap:8px;line-height:1.4}
.pv4-h .more,.pv4-h .more:visited{margin-left:auto;font-size:13.5px;color:#143F2E;font-weight:600;display:inline-flex;align-items:center;gap:2px;min-height:44px;text-decoration:none}
.pv4-strip{display:flex;border-top:1px solid #DDE2DC;border-bottom:1px solid #DDE2DC;padding:15px 0 14px;margin-top:22px}
.pv4-strip>div{flex:1;min-width:0}
.pv4-strip>div+div{border-left:1px solid #DDE2DC;padding-left:16px}
.pv4-strip .n{font-size:24px;font-weight:800;letter-spacing:-.01em;line-height:1.15}
.pv4-strip .n small{font-size:14px;font-weight:700}
.pv4-strip .k{font-size:13px;color:#55615A;font-weight:600;margin-top:5px;line-height:1.5}
.pv4-panel{background:#F7F7F3;border-radius:16px;padding:18px}
.pv4-fp-img{width:100%;height:250px;object-fit:cover;border-radius:12px}
.pv4-fp-chips{display:flex;gap:8px;margin:12px 0 10px;flex-wrap:wrap}
.pv4-fp-chip{font-size:13.5px;font-weight:600;color:#55615A;background:#fff;border:1px solid #DDE2DC;border-radius:999px;padding:6px 14px;min-height:44px;cursor:pointer}
.pv4-fp-chip.on{background:#143F2E;border-color:#143F2E;color:#fff}
.pv4-fp-cap{font-size:13px;color:#55615A;margin:0}
.pv4-fp-note{font-size:12.5px;color:#55615A;margin:6px 0 0;line-height:1.6}
.pv4 svg.pv4-est-svg{width:100%;height:auto;display:block}
.pv4 svg.pv4-est-svg rect{stroke:none}
.pv4-est-sum{font-size:14px;line-height:1.65;margin:12px 0 0}
.pv4-est-cap{font-size:12.5px;color:#55615A;line-height:1.6;margin:6px 0 0}
.pv4-chron{padding:6px 18px}
.pv4-cmore{display:flex;align-items:center;justify-content:center;min-height:48px;margin:8px 0 10px;border:1px solid #DDE2DC;border-radius:12px;color:#143F2E;font-weight:700;font-size:14.5px;text-decoration:none}
.pv4-crow{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-top:1px solid #DDE2DC;color:#17211B;text-decoration:none}
.pv4-crow:first-child{border-top:none}
.pv4-crow:visited{color:#17211B}
.pv4-cdate{flex:none;width:44px;font-size:13.5px;font-weight:700;color:#143F2E;padding-top:2px}
.pv4-cbody{flex:1;min-width:0}
.pv4-ctitle{display:block;font-size:14.5px;line-height:1.55;font-weight:600}
.pv4-labels{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.pv4-kind{display:inline-block;font-size:11.5px;font-weight:600;color:#55615A;border:1px solid #DDE2DC;border-radius:999px;padding:1px 9px}
.pv4-tag{display:inline-block;font-size:11.5px;font-weight:600;color:#143F2E;border:1px solid #143F2E;border-radius:999px;padding:1px 9px}
.pv4-cthumb{flex:none;width:52px;height:52px;object-fit:cover;border-radius:10px}
.pv4-kv{display:flex;padding:12px 0;border-bottom:1px solid #DDE2DC;font-size:15px}
.pv4-kv:last-child{border-bottom:none}
.pv4-kv .k{width:92px;flex:none;color:#55615A;font-weight:600}
.pv4-kv .v{flex:1;min-width:0;font-weight:600;line-height:1.65}
.pv4-kv .v a{color:#143F2E}
.pv4-p{margin:0;font-size:14.5px;line-height:1.75}
.pv4-note{font-size:14px;color:#55615A;line-height:1.7;margin:12px 0 0}
.pv4-invite{background:#F7F7F3;border-radius:18px;padding:24px 20px;margin-top:26px}
.pv4-invite .it{font-size:20px;font-weight:800;line-height:1.5;letter-spacing:-.01em}
.pv4-invite .ib{font-size:16px;line-height:1.8;margin:9px 0 0}
.pv4-panel .pb{font-size:15.5px;line-height:1.75;margin:0}
.pv4-step{display:flex;gap:13px;padding:12px 0;border-bottom:1px solid #DDE2DC;align-items:flex-start}
.pv4-step .no{width:28px;height:28px;border-radius:50%;background:#143F2E;color:#fff;font-size:14.5px;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none;margin-top:1px}
.pv4-step .st{flex:1;font-size:15.5px;font-weight:700;line-height:1.55}
.pv4-step .ss{display:block;font-size:13.5px;font-weight:500;color:#55615A;margin-top:2px;line-height:1.6}
.pv4-prow,.pv4-prow:visited{display:flex;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid #DDE2DC;color:inherit;text-decoration:none;min-height:44px}
.pv4-prow:last-child{border-bottom:none;padding-bottom:2px}
.pv4-prow .pt{flex:1;min-width:0;font-size:15.5px;font-weight:700;line-height:1.5}
.pv4-prow .ps{display:block;font-size:13.5px;font-weight:500;color:#55615A;margin-top:2px;line-height:1.55}
.pv4-prow>svg{color:#68746C}
.pv4-catchip-s{display:inline-flex;align-items:center;border:1.5px solid #143F2E;color:#143F2E;font-size:12.5px;font-weight:700;border-radius:999px;padding:4px 10px}
.pv4-cards{display:flex;flex-direction:column;gap:14px}
.pv4-rcard,.pv4-rcard:visited{display:block;background:#fff;border:1px solid #DDE2DC;border-radius:14px;overflow:hidden;color:inherit;text-decoration:none}
.pv4-rcard .rp{display:block;aspect-ratio:4/3;overflow:hidden}
.pv4-rcard .rp img{width:100%;height:100%}
.pv4-rcard .rb{display:block;padding:11px 13px 13px}
.pv4-rcard .rt{display:block;font-size:15.5px;font-weight:700;line-height:1.5}
.pv4-rcard .rm{display:block;font-size:13.5px;color:#55615A;font-weight:600;margin-top:4px;line-height:1.55}
.pv4-seasons{display:flex;flex-direction:column}
.pv4-season{border-top:1px solid #DDE2DC;padding:16px 0;display:flex;align-items:center;gap:14px}
.pv4-season:last-child{border-bottom:1px solid #DDE2DC}
.pv4-season .sn{font-size:26px;font-weight:800}
.pv4-season .sn small{font-size:14px;font-weight:700}
.pv4-season .sk{flex:1;font-size:14.5px;font-weight:600;line-height:1.6}
.pv4-mapfig{border:1px solid #DDE2DC;border-radius:12px;overflow:hidden;background:#F7F7F3}
.pv4-mapfig svg{display:block;width:100%;height:auto}
.pv4-cap{font-size:13px;color:#55615A;font-weight:600;margin:8px 0 14px;line-height:1.6}
.pv4-parklist{margin-top:14px;display:flex;flex-direction:column;gap:14px}
.pv4-parkcard{border:1px solid #DDE2DC;border-radius:14px;padding:16px}
.pv4-parkcard .ph{display:flex;align-items:center;gap:10px}
.pv4-parkcard .pbadge{width:34px;height:34px;border-radius:50%;background:#143F2E;color:#fff;display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:800;flex:none}
.pv4-parkcard .pt{font-size:17px;font-weight:800}
.pv4-parkcard .pkv{display:flex;padding:10px 0 0;font-size:15px}
.pv4-parkcard .pkv .k{width:64px;flex:none;color:#55615A;font-weight:600}
.pv4-parkcard .pkv .v{flex:1;font-weight:600;line-height:1.6}
.pv4-parkcard .linkrow{display:flex;flex-wrap:wrap;gap:0 22px;margin-top:14px;border-top:1px solid #DDE2DC;padding-top:3px}
.pv4-parkcard .lk,.pv4-parkcard .lk:visited{display:inline-flex;align-items:center;gap:5px;min-height:44px;color:#143F2E;font-size:14.5px;font-weight:700;text-decoration:none}
.pv4 a:focus-visible,.pv4 button:focus-visible{outline:3px solid #0055AD;outline-offset:3px}
@media(min-width:768px){.pv4-band{margin:20px 20px 0;border-radius:18px}.pv4-topbar{height:64px}}
@media(min-width:960px){
.pv4-band{grid-template-columns:2fr 1fr;grid-template-rows:1fr 1fr;height:352px}
.pv4-band .bm{grid-column:1;grid-row:1/3}
.pv4-band.n1{grid-template-columns:1fr;grid-template-rows:1fr}
.pv4-band.n1 .bm{grid-column:1;grid-row:1}
.pv4-band.n2 a{grid-column:2;grid-row:1/3}
.pv4-cols{display:grid;grid-template-columns:minmax(0,1fr) 324px;gap:36px;align-items:start}
.pv4-rail{padding-top:0}
.pv4-cards{display:grid;grid-template-columns:1fr 1fr;gap:14px}
}
@media(max-width:959px){.pv4-rail{display:block}}
@media(prefers-reduced-motion:reduce){.pv4 *{scroll-behavior:auto!important;transition-duration:.01ms!important}}
`;
