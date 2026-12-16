import { SEO_DEFAULT_ORIGIN, headBar, shell } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath } from "../regionSlugs";
import { esc } from "./eventCardV2";
import type { FacilityPage, FacilityPageJobCard, FacilityPageOperatorJobCard } from "./facilityPage";

const FACILITY_CSS = `
.fp-crumbs{font-size:13px;color:#55615A;margin:0 0 6px}
.fp-sub{font-size:14px;color:#55615A;margin:0 0 14px}
.fp-facts{background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:6px 16px;margin:0 0 14px}
.fp-facts .frow{display:grid;grid-template-columns:76px 1fr;gap:10px;padding:9px 0;border-bottom:1px solid #EDEFE9;font-size:14.5px}
.fp-facts .frow:last-child{border-bottom:0}
.fp-facts dt{color:#55615A;font-size:13.5px}
.fp-facts dd{margin:0;font-size:15px}
.fp-dept{white-space:nowrap}
.fp-career{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:14px 16px;text-decoration:none;color:#17211B;margin:0 0 6px}
.fp-career b{font-size:15.5px}
.fp-career span{display:block;color:#55615A;font-size:13px}
.fp-career .go{color:#143F2E;font-weight:800;white-space:nowrap;flex-shrink:0}
.fp-h2{font-size:18px;margin:22px 0 4px}
.fp-note{font-size:13.5px;color:#55615A;margin:0 0 4px}
.fp-job{position:relative;display:block;background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:13px 16px;text-decoration:none;color:#17211B;margin-top:10px}
.fp-job .chev{position:absolute;top:12px;right:14px;color:#55615A;font-size:18px;line-height:1}
.fp-job b.ti{font-size:16px;line-height:1.45;display:block;padding-right:18px}
.fp-job .pay{font-size:15px;margin:5px 0 0;line-height:1.6}
.fp-job .pay .cond{color:#55615A;font-size:13px}
.fp-job .org{font-size:14px;margin:4px 0 0}
.fp-job .sum{font-size:13.5px;color:#3C4741;margin:5px 0 0;line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.fp-job .frow{display:grid;grid-template-columns:64px 1fr;gap:8px;margin-top:5px;font-size:14px}
.fp-job .frow dt{color:#55615A;font-size:12.5px;padding-top:2px}
.fp-job .frow dd{margin:0}
.fp-job .addr{color:#55615A;font-size:13px}
.fp-job .inq{color:#55615A;font-size:12.5px;margin:6px 0 0}
.fp-job .meta{color:#55615A;font-size:12px;margin:8px 0 0}
.fp-nw{white-space:nowrap}
.fp-place{display:block;background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:13px 16px;text-decoration:none;color:#17211B;margin-top:10px}
.fp-src{font-size:12.5px;color:#55615A;line-height:1.7;margin:18px 0 0}
.fp-src a{color:#143F2E}
`;

const KIND_LABELS: Record<string, string> = {
  hospital: "病院",
};

export const DEPT_EXPANSIONS: Record<string, string> = {
  "内": "内科", "精": "精神科", "神内": "神経内科", "リウ": "リウマチ科", "小": "小児科",
  "外": "外科", "整": "整形外科", "形": "形成外科", "脳神外": "脳神経外科", "呼外": "呼吸器外科",
  "心外": "心臓血管外科", "皮": "皮膚科", "ひ": "泌尿器科", "産婦": "産婦人科", "眼": "眼科",
  "耳": "耳鼻咽喉科", "リハ": "リハビリテーション科", "麻": "麻酔科", "歯外": "歯科口腔外科",
  "呼内": "呼吸器内科", "循内": "循環器内科", "消内": "消化器内科", "血内": "血液内科",
  "腎内": "腎臓内科", "感内": "感染症内科", "内泌・代内": "内分泌・代謝内科", "消外": "消化器外科",
  "乳外": "乳腺外科", "血管外": "血管外科", "放治": "放射線治療科", "病診": "病理診断科",
  "臨検": "臨床検査科", "救": "救急科",
};

export function expandDepartments(raw: string): { names: string[]; total: number } {
  const parts = raw.split(/[;；]/).map((p) => p.trim()).filter(Boolean);
  const names: string[] = [];
  for (const p of parts) {
    const expanded = DEPT_EXPANSIONS[p];
    if (expanded && !names.includes(expanded)) names.push(expanded);
  }
  return { names, total: parts.length };
}

export function formatPayHtml(payText: string): string {
  let text = payText.replace(/\s+/g, " ").trim();
  let cond = "";
  const m = text.match(/[（(][^（）()]*[）)]\s*$/);
  if (m) {
    cond = m[0].trim();
    text = text.slice(0, text.length - m[0].length).trim();
  }
  const segments = text.split(/\s+(?=(?:高卒|大卒|短大卒|専門卒|中卒|院卒|高専卒)／)/).flatMap((seg) => seg.split(/\s+(?=年収例)/));
  const bolded = segments.map((seg) => esc(seg).replace(/(月給|月収|時給|日給|年俸|年収)?\d[\d,，]*(?:[〜～]\d[\d,，]*)?(?:万円|円)/g, "<b>$&</b>"));
  return bolded.join("<br>") + (cond ? `<br><span class="cond">${esc(cond)}</span>` : "");
}

function dateLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : null;
  }
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return `${jst.getUTCFullYear()}年${jst.getUTCMonth() + 1}月${jst.getUTCDate()}日`;
}

function jobHref(card: FacilityPageJobCard): string | null {
  return card.jobCityName ? `${regionPath("ja", card.jobCityName)}/jobs/${encodeURIComponent(card.jobId)}` : null;
}

function renderFacilityJobCard(card: FacilityPageJobCard, orgLabel: string | null): string {
  const href = jobHref(card);
  const pay = card.payText ? `<p class="pay">${formatPayHtml(card.payText)}</p>` : "";
  const org = orgLabel ? `<p class="org">${esc(orgLabel)}</p>` : "";
  const sum = card.summaryShort ? `<p class="sum">${esc(card.summaryShort)}</p>` : "";
  const rows: string[] = [];
  if (card.employmentType) rows.push(`<div class="frow"><dt>雇用形態</dt><dd>${esc(card.employmentType)}</dd></div>`);
  if (card.placeName) {
    const addr = card.placeAddress ? `<br><span class="addr">${esc(card.placeAddress)}</span>` : "";
    rows.push(`<div class="frow"><dt>勤務地</dt><dd>${esc(card.placeName)}${addr}</dd></div>`);
  }
  const deadline = dateLabel(card.deadlineAt);
  if (deadline) rows.push(`<div class="frow"><dt>締切</dt><dd><span class="fp-nw">${deadline}</span></dd></div>`);
  const inq = card.payText ? "" : `<p class="inq">給与などの条件は出典で確認できます</p>`;
  const seen = dateLabel(card.lastSeenAt);
  const meta = card.sourceName || seen ? `<p class="meta">${card.sourceName ? `出典：${esc(card.sourceName)}` : ""}${card.sourceName && seen ? " ・ " : ""}${seen ? `取得日：<span class="fp-nw">${seen}</span>` : ""}</p>` : "";
  const inner = `<span class="chev">›</span><b class="ti">${esc(card.title)}</b>${pay}${org}${sum}${rows.length ? `<dl style="margin:0">${rows.join("")}</dl>` : ""}${inq}${meta}`;
  return href
    ? `<a class="fp-job" href="${esc(href)}">${inner}</a>`
    : `<article class="fp-job">${inner.replace('<span class="chev">›</span>', "")}</article>`;
}

export function renderFacilityPage(options: {
  page: FacilityPage;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const { page } = options;
  const f = page.facility;
  const kindLabel = KIND_LABELS[f.facilityKind] ?? null;
  const crumbs = ["静岡県", f.cityName, kindLabel].filter(Boolean).join(" ・ ");
  const sub = [kindLabel, f.cityName].filter(Boolean).join(" ・ ");

  const factRows: string[] = [];
  if (f.addressText) factRows.push(`<div class="frow"><dt>所在地</dt><dd>${esc(f.addressText)}</dd></div>`);
  if (f.phone) factRows.push(`<div class="frow"><dt>電話</dt><dd>${esc(f.phone)}</dd></div>`);
  if (kindLabel) factRows.push(`<div class="frow"><dt>施設種別</dt><dd>${esc(kindLabel)}</dd></div>`);
  const attrs = f.attributes ?? {};
  const deptRaw = typeof attrs.departments === "string" ? attrs.departments : null;
  if (deptRaw) {
    const { names, total } = expandDepartments(deptRaw);
    if (names.length) {
      const rest = total > names.length ? ` ほか（全${total}科）` : "";
      factRows.push(`<div class="frow"><dt>診療科</dt><dd>${names.map((n) => `<span class="fp-dept">${esc(n)}</span>`).join("・")}${rest}</dd></div>`);
    }
  }
  const beds = typeof attrs.beds === "number" ? attrs.beds : typeof attrs.beds === "string" && /^\d+$/.test(attrs.beds) ? Number(attrs.beds) : null;
  if (beds !== null) factRows.push(`<div class="frow"><dt>病床数</dt><dd>${beds}床</dd></div>`);
  if (f.operator) factRows.push(`<div class="frow"><dt>運営法人</dt><dd>${esc(f.operator.displayName)}</dd></div>`);
  const facts = factRows.length ? `<dl class="fp-facts" style="margin-top:0">${factRows.join("")}</dl>` : "";

  const career = f.careersUrl
    ? `<a class="fp-career" href="${esc(f.careersUrl)}" rel="noopener"><span><b>採用ページを見る</b><span>${f.operator ? `${esc(f.operator.displayName)}の採用ページへ移動します` : "施設の採用ページへ移動します"}</span></span><span class="go">開く →</span></a>`
    : "";

  const ownSection = page.ownJobs.length
    ? `<h2 class="fp-h2">現在の募集（${page.ownJobs.length}件）</h2>${page.ownJobs.map((c) => renderFacilityJobCard(c, f.operator?.displayName ?? c.sourceName)).join("")}`
    : "";

  const operatorSection = page.operatorJobs && page.operatorJobs.length && f.operator
    ? `<h2 class="fp-h2">運営法人（${esc(f.operator.displayName)}）の募集（${page.operatorJobs.length}件）</h2><p class="fp-note">勤務先の施設は特定されていません。条件は各募集の出典で確認してください。</p>${page.operatorJobs.map((c: FacilityPageOperatorJobCard) => renderFacilityJobCard(c, c.operatorName)).join("")}`
    : "";

  const placeLink = f.zukanPlaceId
    ? `<h2 class="fp-h2">この場所の記録</h2><a class="fp-place" href="/ja/places/${esc(f.zukanPlaceId)}">ZUKANの場所ページで、写真と記録を見る</a>`
    : "";

  const confirmed = dateLabel(f.confirmedAt);
  const srcLine = f.registrySource
    ? `<p class="fp-src">施設情報の出典：${f.sourceUrl ? `<a href="${esc(f.sourceUrl)}" rel="noopener">${esc(f.registrySource)}</a>` : esc(f.registrySource)}${confirmed ? `　確認日：${confirmed}` : ""}<br>募集の訂正・掲載の停止の申出は<a href="/ja/jobs/about">「募集の掲載について」</a>をご覧ください。</p>`
    : "";

  const body = `<div class="iv-col rs-col" data-facility-page="1">
    ${headBar("/ja/regions", "ja")}
    <p class="fp-crumbs">${esc(crumbs)}</p>
    <h1 class="iv-title">${esc(f.name)}</h1>
    ${sub ? `<p class="fp-sub">${esc(sub)}</p>` : ""}
    ${facts}
    ${career}
    ${ownSection}
    ${operatorSection}
    ${placeLink}
    ${srcLine}
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: `${f.name} | ZUKAN`,
      description: `${f.name}（${[kindLabel, f.cityName].filter(Boolean).join("・")}）の基本情報と現在の募集。`,
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: `/facilities/${f.facilityId}`,
      image: null,
    },
    title: f.name,
    extraCss: EXTRA_CSS + FACILITY_CSS,
    lang: "ja",
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `/ja/facilities/${f.facilityId}`,
    body,
    cspNonce: options.cspNonce,
  });
}
