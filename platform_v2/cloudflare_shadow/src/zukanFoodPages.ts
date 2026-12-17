import { FOOD_DISTRICTS } from "./foodDistrictsData";
import { FOOD_STORES, type FoodStoreRow } from "./foodStoresData";
import { renderZukanShellDocument, type ZukanLang } from "./zukanShell";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const FOOD_CSS = `
.zf-main{max-width:880px;margin:0 auto;padding:18px 16px 40px}
.zf-main h1{font-size:26px;line-height:1.35;color:#143F2E;margin:6px 0 8px}
.zf-lead{font-size:15px;line-height:1.8;color:#17211B;margin:0 0 6px}
.zf-meta{font-size:12.5px;color:#55615A;margin:0 0 18px}
.zf-ward{font-size:17px;color:#143F2E;margin:22px 0 8px;border-bottom:2px solid #143F2E;padding-bottom:4px}
.zf-districts{list-style:none;margin:0;padding:0}
.zf-districts li{border-bottom:1px solid #DDE2DC;padding:9px 2px}
.zf-districts .zf-town{font-weight:700;color:#17211B}.zf-townlink{text-decoration:none}.zf-townlink .zf-town{color:#143F2E;text-decoration:underline}
.zf-districts .zf-counts{font-size:13px;color:#55615A;margin-left:8px}
.zf-districts .zf-top{font-size:13px;color:#55615A}
.zf-sec{font-size:18px;color:#143F2E;margin:24px 0 8px}
.zf-main p,.zf-main li{font-size:14.5px;line-height:1.85;color:#17211B}
.zf-dl{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}
.zf-dl a{display:inline-block;background:#143F2E;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 16px;border-radius:999px}
.zf-note{background:#fff;border:1px solid #DDE2DC;border-radius:12px;padding:12px 14px;margin:12px 0}
.zf-note p{margin:0;font-size:13.5px}
.zf-link{color:#143F2E;font-weight:700}
.zf-crumb{font-size:13px;color:#55615A;margin:0 0 4px}
.zf-stores{list-style:none;margin:0;padding:0}
.zf-store{border-bottom:1px solid #DDE2DC;padding:10px 2px}
.zf-store-name{font-weight:700;color:#143F2E;font-size:15.5px}
.zf-store-cat{font-size:13px;color:#55615A;margin-left:8px}
.zf-store-dish{display:block;font-size:13.5px;color:#17211B;margin-top:2px}
.zf-gone{margin-top:22px}
.zf-gone summary{font-size:14px;font-weight:700;color:#55615A;cursor:pointer}
.zf-town-sub{font-size:16px;color:#55615A}
.zf-facts{list-style:none;margin:10px 0;padding:0}
.zf-facts li{font-size:14.5px;line-height:1.8}
.zf-facts span{display:inline-block;min-width:64px;color:#55615A;font-size:13px}
.zf-dishes{list-style:none;margin:0;padding:0}
.zf-dishes li{display:flex;justify-content:space-between;border-bottom:1px solid #DDE2DC;padding:8px 2px;font-size:14.5px}
.zf-dishes b{color:#143F2E}
.zf-official a{color:#143F2E;font-weight:700;font-size:14.5px}
`;

const SURVEY_DATE = "2026年12月10日";

export function renderFoodIndex(lang: ZukanLang, opts: { authenticated?: boolean; displayName?: string | null;
  avatarUrl?: string | null; cspNonce?: string | null }): string {
  const wards = new Map<string, typeof FOOD_DISTRICTS>();
  for (const d of FOOD_DISTRICTS) {
    const key = d.ward || "浜松市（区が特定できない店）";
    if (!wards.has(key)) wards.set(key, []);
    wards.get(key)!.push(d);
  }
  const wardOrder = ["中央区", "浜名区", "天竜区"];
  const keys = [...wards.keys()].sort((a, b) => {
    const ia = wardOrder.indexOf(a), ib = wardOrder.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const sections = keys.map((w) => {
    const rows = wards.get(w)!.map((d) => `<li><a class="zf-townlink" href="/${lang}/food/${encodeURIComponent(d.town)}"><span class="zf-town">${esc(d.town)}</span></a><span class="zf-counts">営業中 ${d.operating}店／メニュー確認 ${d.menu}店</span><br><span class="zf-top">${esc(d.top)}</span></li>`).join("");
    return `<h2 class="zf-ward">${esc(w)}</h2><ul class="zf-districts">${rows}</ul>`;
  }).join("");
  const body = `<main class="zf-main">
<h1>浜松の食の地図</h1>
<p class="zf-lead">浜松市内の飲食店 2,293店（営業中）のうち、メニューを確認できた 1,332店を地区ごとにまとめています。地区ごとの店の数と、主なカテゴリをまとめています。</p>
<p class="zf-meta">${SURVEY_DATE}調査。店名・住所の母集団は静岡県の新規食品衛生台帳、メニューは各店の公開情報から確認した事実です。データそのものは<a class="zf-link" href="/ja/food/data">データ公開ページ</a>からダウンロードできます。</p>
${sections}
</main>`;
  return renderZukanShellDocument({ lang, activeNav: "regions", authenticated: Boolean(opts.authenticated), displayName: opts.displayName ?? null, avatarUrl: opts.avatarUrl ?? null, pathname: "/food", title: "浜松の食の地図", cspNonce: opts.cspNonce ?? undefined, extraCss: FOOD_CSS, bodyHtml: body });
}

export function renderFoodDataPage(lang: ZukanLang, opts: { authenticated?: boolean; displayName?: string | null;
  avatarUrl?: string | null; cspNonce?: string | null }): string {
  const body = `<main class="zf-main">
<h1>浜松市飲食店メニューデータ</h1>
<p class="zf-lead">${SURVEY_DATE}に調査した、浜松市内の飲食店 2,397店（営業中 2,293店／閉店 98店／移転 6店）のデータです。各店について、公式サイト等の公開情報から確認できたメニューの事実（代表メニュー最大3品の品名・価格、構成・注文方式の有無など）を記録しています。価格・メニューは調査時点のもので、現在の内容と異なる場合があります。</p>
<h2 class="zf-sec">ダウンロード</h2>
<div class="zf-dl">
<a href="/assets/data/food/hamamatsu-restaurant-menu-20261210.csv">店舗データ CSV</a>
<a href="/assets/data/food/hamamatsu-restaurant-menu-20261210.json">店舗データ JSON</a>
<a href="/assets/data/food/hamamatsu-restaurant-districts-20261210.csv">地区別集計 CSV</a>
</div>
<h2 class="zf-sec">出典とライセンス</h2>
<p>店名・住所の母集団：このデータは以下の著作物を改変して利用しています。新規食品衛生台帳（2024年1月〜）、静岡県、クリエイティブ・コモンズ・ライセンス 表示 4.0 国際（https://creativecommons.org/licenses/by/4.0/deed.ja）</p>
<p>メニュー等の事実は、各店の公式サイト・公式SNS・グルメ媒体の公開ページから 2026年12月10日に確認したものです（口コミ本文・写真・評価は含みません）。</p>
<p>このデータセット（名寄せ・分類・調査記録の編集物）は、クリエイティブ・コモンズ・ライセンス 表示 4.0 国際のもとで公開します。クレジット：「浜松市飲食店メニューデータ、ZUKAN」</p>
<h2 class="zf-sec">項目の注意</h2>
<div class="zf-note"><p>status は 2026年12月10日時点の判定です。閉店・移転の店も、歴史の記録として時点を明記して含めています。sample_items は代表メニュー（最大3品）で、全メニューではありません。price_note がある店は、価格がデリバリー価格またはチェーン共通価格によるもので、当店の店頭価格と異なる場合があります。coord_precision は座標の精度です。「番地」は住所の番地レベル、「町丁目」「区」はその地域の代表点で、店の正確な位置ではありません。メニューの取得元は各店の menu_source と公式サイト・媒体ページのURLで示しています。</p></div>
<h2 class="zf-sec">修正の依頼</h2>
<p>掲載内容に誤りがある場合は、画面下部の「報告・要望」からお知らせください。掲載店ご本人からの申し出を優先して確認します。</p>
</main>`;
  return renderZukanShellDocument({ lang, activeNav: "regions", authenticated: Boolean(opts.authenticated), displayName: opts.displayName ?? null, avatarUrl: opts.avatarUrl ?? null, pathname: "/food/data", title: "浜松市飲食店メニューデータ", cspNonce: opts.cspNonce ?? undefined, extraCss: FOOD_CSS, bodyHtml: body });
}


const S = {
  id: 0, name: 1, ward: 2, town: 3, address: 4, status: 5, category: 6, group: 7,
  site: 8, insta: 9, tabelog: 10, gourmet: 11, menuFound: 12, menuSource: 13,
  items: 14, priceNote: 15, precision: 18, lat: 19, lon: 20,
} as const;

export function foodTownExists(town: string): boolean {
  return FOOD_STORES.some((r) => r[S.town] === town);
}

export function foodStoreById(rosterId: string): FoodStoreRow | null {
  return FOOD_STORES.find((r) => r[S.id] === rosterId) ?? null;
}

function parseItems(raw: string): { name: string; price: string }[] {
  if (!raw) return [];
  return raw.split("、").map((part): { name: string; price: string } => {
    const m = part.trim().match(/^(.*?)\s*([0-9,]+円)\s*$/);
    return m ? { name: m[1] ?? "", price: m[2] ?? "" } : { name: part.trim(), price: "" };
  }).filter((d) => d.name).slice(0, 3);
}

const byName = (a: FoodStoreRow, b: FoodStoreRow) => a[S.name].localeCompare(b[S.name], "ja");

export function renderFoodDistrict(lang: ZukanLang, town: string, opts: { authenticated?: boolean; displayName?: string | null;
  avatarUrl?: string | null; cspNonce?: string | null }): string {
  const rows = FOOD_STORES.filter((r) => r[S.town] === town);
  const open = rows.filter((r) => r[S.status] === "営業中").sort((a, b) => {
    const am = a[S.menuFound] === "True" ? 0 : 1, bm = b[S.menuFound] === "True" ? 0 : 1;
    return am - bm || byName(a, b);
  });
  const gone = rows.filter((r) => r[S.status] !== "営業中").sort(byName);
  const ward = rows.find((r) => r[S.ward])?.[S.ward] ?? "";
  const menuCount = open.filter((r) => r[S.menuFound] === "True").length;
  const storeRow = (r: FoodStoreRow) => {
    const dish = parseItems(r[S.items])[0];
    return `<li class="zf-store"><a class="zf-store-name" href="/${lang}/food/store/${esc(r[S.id])}">${esc(r[S.name])}</a><span class="zf-store-cat">${esc(r[S.category])}</span>${dish ? `<span class="zf-store-dish">${esc(dish.name)}${dish.price ? ` ${esc(dish.price)}` : ""}</span>` : ""}</li>`;
  };
  const goneHtml = gone.length ? `<details class="zf-gone"><summary>閉店・移転した店（${gone.length}店）</summary><ul class="zf-stores">${gone.map(storeRow).join("")}</ul><p class="zf-meta">${SURVEY_DATE}時点の状態です。ここにあった記録として残しています。</p></details>` : "";
  const body = `<main class="zf-main">
<p class="zf-crumb"><a class="zf-link" href="/${lang}/food">浜松の食の地図</a> ／ ${esc(town)}</p>
<h1>${esc(town)}の食</h1>
<p class="zf-lead">${ward ? `${esc(ward)}・` : ""}営業中 ${open.length}店のうち、メニューを確認できた店が ${menuCount}店あります。メニューのある店を先に、店名順に並べています。</p>
<p class="zf-meta">${SURVEY_DATE}調査。価格・メニューは調査時点のものです。</p>
<ul class="zf-stores">${open.map(storeRow).join("")}</ul>
${goneHtml}
</main>`;
  return renderZukanShellDocument({ lang, activeNav: "regions", authenticated: Boolean(opts.authenticated), displayName: opts.displayName ?? null, avatarUrl: opts.avatarUrl ?? null, pathname: "/food", title: `${town}の食`, cspNonce: opts.cspNonce ?? undefined, extraCss: FOOD_CSS, bodyHtml: body });
}

export function renderFoodStore(lang: ZukanLang, store: FoodStoreRow, opts: { authenticated?: boolean; displayName?: string | null;
  avatarUrl?: string | null; cspNonce?: string | null }): string {
  const dishes = parseItems(store[S.items]);
  const closed = store[S.status] !== "営業中";
  const menuHtml = dishes.length
    ? `<h2 class="zf-sec">代表メニュー</h2><ul class="zf-dishes">${dishes.map((d) => `<li><span>${esc(d.name)}</span>${d.price ? `<b>${esc(d.price)}</b>` : ""}</li>`).join("")}</ul><p class="zf-meta">出典：${esc(store[S.menuSource] || "各店の公開情報")}（${SURVEY_DATE}確認）</p>${store[S.priceNote] ? `<div class="zf-note"><p>${esc(store[S.priceNote])}</p></div>` : ""}`
    : `<h2 class="zf-sec">メニュー</h2><p>メニューはまだ載っていません。公式の入口からご確認ください。</p>`;
  const links: string[] = [];
  if (store[S.site]) links.push(`<a href="${esc(store[S.site])}" rel="noopener" target="_blank">公式サイト</a>`);
  if (store[S.insta]) links.push(`<a href="${esc(store[S.insta])}" rel="noopener" target="_blank">Instagram</a>`);
  if (store[S.tabelog]) links.push(`<a href="${esc(store[S.tabelog])}" rel="noopener" target="_blank">食べログ</a>`);
  if (store[S.gourmet]) links.push(`<a href="${esc(store[S.gourmet])}" rel="noopener" target="_blank">グルメ媒体</a>`);
  const mapHtml = store[S.precision] === "番地" && store[S.lat] && store[S.lon]
    ? `<p class="zf-meta">座標は番地レベルです。<a class="zf-link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store[S.lat] + "," + store[S.lon])}" rel="noopener" target="_blank">地図で見る</a></p>`
    : (store[S.lat] && store[S.lon] ? `<p class="zf-meta">座標は${esc(store[S.precision])}レベルの代表点で、店の正確な位置ではありません。</p>` : "");
  const body = `<main class="zf-main">
<p class="zf-crumb"><a class="zf-link" href="/${lang}/food">浜松の食の地図</a> ／ <a class="zf-link" href="/${lang}/food/${encodeURIComponent(store[S.town])}">${esc(store[S.town])}</a></p>
<h1>${esc(store[S.name])}<span class="zf-town-sub">（${esc(store[S.town])}）</span></h1>
${closed ? `<div class="zf-note"><p>この店は${esc(store[S.status])}です（${SURVEY_DATE}時点）。ここにあった記録として残しています。</p></div>` : ""}
<ul class="zf-facts">
<li><span>カテゴリ</span>${esc(store[S.category])}</li>
<li><span>住所</span>${esc(store[S.address])}</li>
<li><span>状態</span>${esc(store[S.status])}（${SURVEY_DATE}時点）</li>
</ul>
${menuHtml}
${links.length ? `<h2 class="zf-sec">公式の入口</h2><p class="zf-official">${links.join("　")}</p>` : ""}
${mapHtml}
</main>`;
  return renderZukanShellDocument({ lang, activeNav: "regions", authenticated: Boolean(opts.authenticated), displayName: opts.displayName ?? null, avatarUrl: opts.avatarUrl ?? null, pathname: "/food", title: `${store[S.name]}（${store[S.town]}）`, cspNonce: opts.cspNonce ?? undefined, extraCss: FOOD_CSS, bodyHtml: body });
}
