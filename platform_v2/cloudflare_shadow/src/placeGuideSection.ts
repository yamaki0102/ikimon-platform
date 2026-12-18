import { GUIDE_READING_SPOT_NOS, GUIDE_ROUTE_SPOT_NOS, renderGuideSchematicSvg } from "./placeGuidePage";
import type { PublicGuideSpot } from "./placeGuideSpots";

const e = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// 場所ページ（V4）へ統合するガイド部分の描画。
// 段1（連理が第1号）：順路・読む図鑑の選定は第1弾の編集選定（スポット番号）を使う。
// データ側の統一 spot 射影（onRoute / routeOrder）が来たら、選定はそちらへ寄せる。
// リード文は場所の説明文（places.public_summary → プロフィールの description）を使う。
// 長い説明文はリードの役割（「ここは何の場所か」の1文）を果たさないので、短い文だけを出す。
const LEAD_MAX_CHARS = 140;

export function placeGuideLead(description: string | null | undefined): string | null {
  const text = (description ?? "").trim();
  return text && text.length <= LEAD_MAX_CHARS ? text : null;
}

export function renderPlaceGuideLeadHtml(description: string | null | undefined): string {
  const lead = placeGuideLead(description);
  return lead ? `<p class="pv4-guide-lead">${e(lead)}</p>` : "";
}

export function renderPlaceGuideSectionHtml(spots: PublicGuideSpot[]): string {
  const byNo = new Map(spots.map((s) => [s.spotNo, s]));
  const route = GUIDE_ROUTE_SPOT_NOS.map((n) => byNo.get(n)).filter((s): s is PublicGuideSpot => Boolean(s) && s!.visibility === "A");
  const reading = GUIDE_READING_SPOT_NOS.map((n) => byNo.get(n)).filter((s): s is PublicGuideSpot => Boolean(s) && s!.visibility === "B");
  if (route.length === 0 && reading.length === 0) return "";

  const routePart = route.length > 0
    ? `${route.length >= 3 ? `<p class="pv4-guide-sub">店舗利用のついでに、10〜15分で歩ける順路です。</p><div class="pv4-guide-map">${renderGuideSchematicSvg(route)}<p class="pv4-guide-mapnote">見取り図です（距離は実際と異なります）</p></div>` : ""}<div class="pv4-guide-cards">${route.map((s, i) => `<article class="pv4-guide-card">${s.photos[0] ? `<img src="${e(s.photos[0].url)}?w=800" alt="${e(s.name)}" loading="lazy">` : ""}<div class="pv4-guide-body"><h3><span class="pv4-guide-num">${i + 1}</span>${e(s.name)}</h3><p>${e(s.body)}</p></div></article>`).join("")}</div>`
    : "";
  const readingPart = reading.length > 0
    ? `<div class="pv4-guide-read"><h3 class="pv4-guide-subh">読む図鑑</h3><p class="pv4-guide-sub">散策の案内には出てこない、この場所の舞台裏です。</p>${reading.map((s) => `<div class="pv4-guide-ritem">${s.photos[0] ? `<img src="${e(s.photos[0].url)}?w=800" alt="${e(s.name)}" loading="lazy">` : ""}<div><h4>${e(s.name)}</h4><p>${e(s.body)}</p></div></div>`).join("")}</div>`
    : "";
  const title = route.length >= 3 ? "見どころと順路" : route.length > 0 ? "見どころ" : "読む図鑑";
  const body = route.length > 0 ? `${routePart}${readingPart}` : reading.map((s) => `<div class="pv4-guide-ritem">${s.photos[0] ? `<img src="${e(s.photos[0].url)}?w=800" alt="${e(s.name)}" loading="lazy">` : ""}<div><h4>${e(s.name)}</h4><p>${e(s.body)}</p></div></div>`).join("");
  return `<section class="pv4-sec" id="pv4-guide" data-pv4-section="guide" aria-labelledby="pv4-guide-h"><h2 class="pv4-h" id="pv4-guide-h">${e(title)}</h2>${body}</section>`;
}

export const PLACE_GUIDE_SECTION_STYLES = `
.pv4-guide-lead{font-size:16.5px;line-height:1.65;margin:14px 0 2px}
.pv4-guide-sub{font-size:14px;color:#55615A;margin:2px 0 10px}
.pv4-guide-map{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:10px;margin:6px 0 16px}
.pv4-guide-map svg{width:100%;height:auto;display:block}
.pv4-guide-mapnote{font-size:12.5px;color:#55615A;margin:6px 2px 0}
.pv4-guide-cards{display:grid;gap:16px;margin-bottom:4px}
.pv4-guide-card{background:#fff;border:1px solid #DDE2DC;border-radius:12px;overflow:hidden}
.pv4-guide-card img{width:100%;aspect-ratio:16/9;object-fit:cover}
.pv4-guide-body{padding:12px 16px 14px}
.pv4-guide-body h3{font-size:17px;margin:0 0 4px;line-height:1.45}
.pv4-guide-num{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:#245C3A;color:#fff;font-size:14px;margin-right:8px;vertical-align:2px}
.pv4-guide-body p{font-size:15px;margin:0;line-height:1.6}
.pv4-guide-read{border-top:2px solid #245C3A;margin-top:26px;padding-top:4px}
.pv4-guide-subh{font-size:18px;font-weight:800;margin:14px 0 2px}
.pv4-guide-ritem{display:grid;grid-template-columns:118px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid #E3E7E1}
.pv4-guide-ritem img{width:118px;height:88px;object-fit:cover;border-radius:8px}
.pv4-guide-ritem h4{font-size:16px;margin:0 0 2px}
.pv4-guide-ritem p{font-size:14px;margin:0;line-height:1.55}`;
