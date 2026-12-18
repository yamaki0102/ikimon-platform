import { guideSpotBasisLabel, type PublicGuideSpot } from "./placeGuideSpots";

const e = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type PlaceGuideVersion = "toc" | "business" | "education";

export const PLACE_GUIDE_VERSIONS: { id: PlaceGuideVersion; label: string }[] = [
  { id: "toc", label: "一般向け" },
  { id: "business", label: "企業・視察" },
  { id: "education", label: "教育・地域" },
];

export const placeGuideHref = (placeId: string, version: PlaceGuideVersion = "toc"): string =>
  `/ja/places/${encodeURIComponent(placeId)}/guide${version === "toc" ? "" : `/${version}`}`;

// 第1弾の順路と読む図鑑の選定（SEATS2裁定・ジョブズ設計確定 2026-12-18）
export const GUIDE_ROUTE_SPOT_NOS = [30, 29, 37, 31, 40];
export const GUIDE_READING_SPOT_NOS = [14, 15, 16, 35, 20];

const GUIDE_CSS = `*{box-sizing:border-box}body{margin:0;background:#F7F7F3;color:#17211B;font:16px/1.7 "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif}a{color:#143F2E}
.pg-head{background:#fff;border-bottom:1px solid #DDE2DC}.pg-head-in{max-width:1080px;margin:0 auto;padding:10px 16px;display:flex;align-items:center}.pg-head img{height:26px;width:auto;display:block}
.pg-main{max-width:720px;margin:0 auto;padding:20px 16px 48px}.pg-back{display:inline-block;font-size:14px;margin-bottom:14px}.pg-back:visited{color:#143F2E}
h1{margin:0;font-size:26px;line-height:1.35;color:#143F2E}
.pg-versions{display:flex;gap:8px;margin:14px 0 20px;flex-wrap:wrap}.pg-versions a{font-size:14px;padding:6px 14px;border:1.5px solid #143F2E;border-radius:999px;color:#143F2E;text-decoration:none;font-weight:600}.pg-versions a.on{background:#143F2E;color:#fff}
.pg-lead{font-size:17px;font-weight:600;margin:0 0 14px}
.pg-practical{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:14px 16px;margin-bottom:8px}.pg-practical dl{display:grid;grid-template-columns:74px 1fr;row-gap:8px;margin:0;font-size:15px}.pg-practical dt{font-weight:700;color:#143F2E}.pg-practical dd{margin:0}
.pg-note{font-size:13px;color:#55615A;margin:0 0 8px}.pg-note a{font-weight:600}
h2{font-size:20px;color:#143F2E;margin:30px 0 4px}.pg-sub{font-size:14px;color:#55615A;margin:0 0 14px}
.pg-map{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:10px;margin-bottom:18px}
.pg-card{background:#fff;border:1px solid #DDE2DC;border-radius:12px;overflow:hidden;margin-bottom:16px}.pg-card img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}.pg-card .pg-body{padding:12px 16px 14px}
.pg-card h3{font-size:17px;margin:0 0 4px}.pg-num{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:#245C3A;color:#fff;font-size:14px;margin-right:8px;vertical-align:2px}
.pg-card p{font-size:15px;margin:0}.pg-basis{font-size:12px;color:#55615A;margin-top:6px}
.pg-read{border-top:2px solid #245C3A;margin-top:34px;padding-top:6px}
.pg-ritem{display:grid;grid-template-columns:118px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid #E3E7E1}.pg-ritem img{width:118px;height:88px;object-fit:cover;border-radius:8px;display:block}.pg-ritem h3{font-size:16px;margin:0 0 2px}.pg-ritem p{font-size:14px;margin:0}.pg-ritem .pg-basis{margin-top:4px}
.pg-map-note{font-size:12px;color:#55615A;margin:6px 2px 0}
.pg-soon{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:18px 16px;font-size:15px}
.pg-foot{margin-top:30px;font-size:14px;color:#55615A}.pg-foot a{font-weight:600}`;

function versionTabs(placeId: string, current: PlaceGuideVersion): string {
  return `<nav class="pg-versions">${PLACE_GUIDE_VERSIONS.map((v) => `<a${v.id === current ? ` class="on"` : ""} href="${e(placeGuideHref(placeId, v.id))}">${e(v.label)}</a>`).join("")}</nav>`;
}

// 模式図（座標プロットではない）。距離は圧縮するが、方位と前後関係は実物と矛盾させない。
// 配置は連理の木の下での実配置に基づく固定レイアウト：門（南）→木のトンネル（東）→連理の木→馬車→パティスリー連理（北西）。
const SCHEMATIC: Record<number, { x: number; y: number; label: string; side: "left" | "right" | "below" }> = {
  30: { x: 148, y: 238, label: "門", side: "below" },
  29: { x: 248, y: 226, label: "木のトンネル", side: "below" },
  37: { x: 166, y: 146, label: "連理の木", side: "left" },
  31: { x: 214, y: 130, label: "馬車", side: "right" },
  40: { x: 64, y: 46, label: "パティスリー連理", side: "right" },
};

function routeMapSvg(route: PublicGuideSpot[]): string {
  const placed = route.map((s, i) => ({ s, i, pos: SCHEMATIC[s.spotNo] })).filter((r) => r.pos);
  if (placed.length < 2) return "";
  const W = 360, H = 320;
  const path = placed.map((r, k) => `${k === 0 ? "M" : "L"}${r.pos!.x} ${r.pos!.y}`).join(" ");
  const pins = placed.map((r) => `<circle cx="${r.pos!.x}" cy="${r.pos!.y}" r="13" fill="#245C3A" stroke="#fff" stroke-width="2"/><text x="${r.pos!.x}" y="${r.pos!.y + 5}" fill="#fff">${r.i + 1}</text>`).join("");
  const labels = placed.map((r) => {
    const p = r.pos!;
    if (p.side === "below") return `<text x="${p.x}" y="${p.y + 30}" text-anchor="middle" font-size="12.5" fill="#17211B">${e(p.label)}</text>`;
    const anchor = p.side === "left" ? "end" : "start";
    const lx = p.side === "left" ? p.x - 19 : p.x + 19;
    return `<text x="${lx}" y="${p.y + 4}" text-anchor="${anchor}" font-size="12.5" fill="#17211B">${e(p.label)}</text>`;
  }).join("");
  // 目印（薄く）：駐車場・レストラン連理の建物・連理の木の樹冠
  const landmarks = `<rect x="16" y="256" width="104" height="42" rx="6" fill="#E4E8E2"/><text x="68" y="282" text-anchor="middle" font-size="12" fill="#55615A">駐車場</text><rect x="10" y="98" width="96" height="34" rx="4" fill="#EAE3D3"/><text x="58" y="119" text-anchor="middle" font-size="10.5" fill="#6B6250">レストラン連理</text><circle cx="166" cy="146" r="30" fill="#DCE9D8"/>`;
  return `<div class="pg-map"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="順路の見取り図"><rect x="4" y="4" width="${W - 8}" height="${H - 8}" rx="10" fill="#EFF4EC"/>${landmarks}<path d="${path}" fill="none" stroke="#245C3A" stroke-width="2.5" stroke-dasharray="7 6" stroke-linecap="round"/><g font-size="13" font-weight="700" text-anchor="middle">${pins}</g>${labels}<text x="${W - 20}" y="26" font-size="12" fill="#55615A" text-anchor="middle">北</text></svg><p class="pg-map-note">見取り図です（距離は実際と異なります）</p></div>`;
}

export function renderPlaceGuidePage(input: {
  placeId: string;
  placeName: string;
  version: PlaceGuideVersion;
  spots: PublicGuideSpot[];
  officialUrl: string;
}): string {
  const { placeId, placeName, version, spots, officialUrl } = input;
  const placeHref = `/ja/places/${encodeURIComponent(placeId)}`;
  const title = `${placeName} ガイド`;
  let main = "";
  if (version !== "toc") {
    main = `<div class="pg-soon"><p>この版（${e(PLACE_GUIDE_VERSIONS.find((v) => v.id === version)?.label ?? "")}）は準備中です。</p><p><a href="${e(placeGuideHref(placeId))}">一般向けのガイド</a>をご覧ください。</p></div>`;
  } else {
    const byNo = new Map(spots.map((s) => [s.spotNo, s]));
    const route = GUIDE_ROUTE_SPOT_NOS.map((n) => byNo.get(n)).filter((s): s is PublicGuideSpot => Boolean(s) && s!.visibility === "A");
    const reading = GUIDE_READING_SPOT_NOS.map((n) => byNo.get(n)).filter((s): s is PublicGuideSpot => Boolean(s) && s!.visibility === "B");
    const routeCards = route.map((s, i) => `<article class="pg-card">${s.photos[0] ? `<img src="${e(s.photos[0].url)}" alt="${e(s.name)}">` : ""}<div class="pg-body"><h3><span class="pg-num">${i + 1}</span>${e(s.name)}</h3><p>${e(s.body)}</p><p class="pg-basis">根拠：${e(guideSpotBasisLabel(s.basis))}</p></div></article>`).join("");
    const readingItems = reading.map((s) => `<div class="pg-ritem">${s.photos[0] ? `<img src="${e(s.photos[0].url)}" alt="${e(s.name)}">` : ""}<div><h3>${e(s.name)}</h3><p>${e(s.body)}</p><p class="pg-basis">根拠：${e(guideSpotBasisLabel(s.basis))}</p></div></div>`).join("");
    main = `<p class="pg-lead">農園と、レストランと洋菓子店と、認可保育園が、ひとつの敷地に集まった場所です。</p>
<div class="pg-practical"><dl>
<dt>入り口</dt><dd>連理の駐車場から門をくぐって砂利の広場へ。木のトンネルからも入れます。</dd>
<dt>駐車場</dt><dd>カフェ＆レストラン連理の駐車場と、門の先の砂利の駐車場があります。</dd>
<dt>EV充電</dt><dd>駐車場に200Vの充電スペースがあります。</dd>
</dl></div>
<p class="pg-note">営業時間や休みの日は変わることがあります。<a href="${e(officialUrl)}" rel="noopener">公式サイト</a>で確認してください。</p>
<h2>歩く順路</h2><p class="pg-sub">店舗利用のついでに、10〜15分で歩ける順路です。</p>
${routeMapSvg(route)}
${routeCards}
<section class="pg-read"><h2>読む図鑑</h2><p class="pg-sub">散策の案内には出てこない、この場所の舞台裏です。</p>${readingItems}</section>`;
  }
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} | ZUKAN</title><style>${GUIDE_CSS}</style></head><body><header class="pg-head"><div class="pg-head-in"><img src="/assets/brand/zukan-symbol-v2.svg" alt="ZUKAN"></div></header><main class="pg-main"><a class="pg-back" href="${e(placeHref)}">← ${e(placeName)}にもどる</a><h1>${e(title)}</h1>${versionTabs(placeId, version)}${main}<p class="pg-foot">営業時間・休止・イベントの有無は<a href="${e(officialUrl)}" rel="noopener">公式サイト</a>で確認してください。<br><a href="${e(placeHref)}">${e(placeName)}の場所ページへ戻る</a></p></main></body></html>`;
}
