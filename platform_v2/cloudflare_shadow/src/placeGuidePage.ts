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
.pg-soon{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:18px 16px;font-size:15px}
.pg-foot{margin-top:30px;font-size:14px;color:#55615A}.pg-foot a{font-weight:600}`;

function versionTabs(placeId: string, current: PlaceGuideVersion): string {
  return `<nav class="pg-versions">${PLACE_GUIDE_VERSIONS.map((v) => `<a${v.id === current ? ` class="on"` : ""} href="${e(placeGuideHref(placeId, v.id))}">${e(v.label)}</a>`).join("")}</nav>`;
}

function routeMapSvg(route: PublicGuideSpot[]): string {
  const pts = route.filter((s) => s.lat !== null && s.lng !== null);
  if (pts.length < 2) return "";
  const lats = pts.map((s) => s.lat!), lngs = pts.map((s) => s.lng!);
  const cLat = (Math.min(...lats) + Math.max(...lats)) / 2, cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  // 外れ値を中心へ寄せる（距離の0.6乗圧縮）。方向と順序は保つ
  const comp = (v: number, c: number) => c + Math.sign(v - c) * Math.pow(Math.abs(v - c), 0.6);
  const xs = pts.map((s) => comp(s.lng!, cLng)), ys = pts.map((s) => comp(s.lat!, cLat));
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const W = 340, H = 240, PAD = 34;
  const px = (x: number) => PAD + ((x - minX) / Math.max(maxX - minX, 1e-9)) * (W - PAD * 2);
  const py = (y: number) => PAD + ((maxY - y) / Math.max(maxY - minY, 1e-9)) * (H - PAD * 2);
  const coords = route.map((s) => {
    const i = pts.indexOf(s);
    return i >= 0 ? { x: px(xs[i]!), y: py(ys[i]!) } : null;
  });
  // 近接ピンの分離（実地理で重なる組を読める間隔まで押し広げる。方向の大勢は保つ）
  const placed = coords.filter((c): c is { x: number; y: number } => c !== null);
  for (let iter = 0; iter < 80; iter++) {
    let moved = false;
    for (let a = 0; a < placed.length; a++) {
      for (let b = a + 1; b < placed.length; b++) {
        const pa = placed[a]!, pb = placed[b]!;
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        const dist = Math.hypot(dx, dy), min = 38;
        if (dist < min) {
          const push = (min - dist) / 2 + 0.5;
          const ux = dist > 0.01 ? dx / dist : (a % 2 === 0 ? 1 : -1), uy = dist > 0.01 ? dy / dist : 0.35;
          pa.x -= ux * push; pa.y -= uy * push;
          pb.x += ux * push; pb.y += uy * push;
          moved = true;
        }
      }
    }
    for (const p of placed) {
      p.x = Math.min(W - 20, Math.max(20, p.x));
      p.y = Math.min(H - 20, Math.max(20, p.y));
    }
    if (!moved) break;
  }
  const path = coords.filter(Boolean).map((c, i) => `${i === 0 ? "M" : "L"}${c!.x.toFixed(0)} ${c!.y.toFixed(0)}`).join(" ");
  const pins = route.map((s, i) => {
    const c = coords[i];
    if (!c) return "";
    return `<circle cx="${c.x.toFixed(0)}" cy="${c.y.toFixed(0)}" r="13" fill="#245C3A"/><text x="${c.x.toFixed(0)}" y="${(c.y + 5).toFixed(0)}" fill="#fff">${i + 1}</text>`;
  }).join("");
  const SHORT_LABELS: Record<number, string> = { 30: "門", 29: "木のトンネル", 37: "連理の木", 31: "馬車", 40: "パティスリー連理" };
  const LABEL_SIDE: Record<number, "left" | "right" | "below"> = { 30: "below", 29: "below", 37: "left", 31: "right", 40: "right" };
  const labels = route.map((s, i) => {
    const c = coords[i];
    if (!c) return "";
    const side = LABEL_SIDE[s.spotNo] ?? "right";
    const label = SHORT_LABELS[s.spotNo] ?? s.name.slice(0, 6);
    if (side === "below") return `<text x="${c.x.toFixed(0)}" y="${(c.y + 28).toFixed(0)}" text-anchor="middle" font-size="12" fill="#17211B">${e(label)}</text>`;
    const anchor = side === "left" ? "end" : "start";
    const lx = side === "left" ? c.x - 18 : c.x + 18;
    return `<text x="${lx.toFixed(0)}" y="${(c.y + 4).toFixed(0)}" text-anchor="${anchor}" font-size="12" fill="#17211B">${e(label)}</text>`;
  }).join("");
  return `<div class="pg-map"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="順路の見取り図"><rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="10" fill="#EFF4EC"/><path d="${path}" fill="none" stroke="#245C3A" stroke-width="2.5" stroke-dasharray="7 6" stroke-linecap="round"/><g font-size="13" font-weight="700" text-anchor="middle">${pins}</g>${labels}<text x="${W - 22}" y="28" font-size="12" fill="#55615A" text-anchor="middle">北</text></svg></div>`;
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
