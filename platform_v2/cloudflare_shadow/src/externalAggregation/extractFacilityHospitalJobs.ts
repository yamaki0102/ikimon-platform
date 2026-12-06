import type { SourceAdapter } from "./sourceAdapters";
import type { ExtractedFact } from "./types";
import type { FetchImpl } from "./fetchSource";
import { EXTERNAL_FETCH_UA } from "./fetchSource";
import { decodeEntities } from "./util";

const stripTags = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const absoluteUrl = (href: string, base: string): string => {
  try { return new URL(href, base).toString(); } catch { return href; }
};
const refOf = (href: string, base: string): string => {
  try {
    const url = new URL(href, base);
    return `${url.pathname}${url.hash}`;
  } catch { return href; }
};
const attr = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? decodeEntities(m[1]) : null;
};
const textOf = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? stripTags(m[1]) : null;
};

const toAsciiDigits = (text: string): string => text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

const EMPLOYMENT = /(会計年度任用職員|正社員|正職員|正規職員|臨時職員|嘱託職員|契約職員|契約社員|非常勤|常勤|パートタイム|パート|アルバイト)/u;
const employmentFrom = (text: string | null): string | null => {
  if (!text) return null;
  return EMPLOYMENT.exec(toAsciiDigits(text))?.[1] ?? null;
};

const ROHSAI_LISTING_URL = "https://hamamatsuh.johas.go.jp/recruit/application";
const ROHSAI_EMPLOYER = "浜松労災病院";
const ROHSAI_CITY = "静岡県浜松市";

interface RohsaiPosting { href: string; title: string; category: string | null; employmentText: string }

// Each <h3> opens a job category and its <ul class="application-list"> rows are
// the postings. Only rows that pair a title with the 募集形態 label become facts;
// the intern, volunteer and index links carry no 募集形態 and stay navigation.
function rohsaiPostings(html: string): RohsaiPosting[] {
  const out: RohsaiPosting[] = [];
  for (const part of html.split(/<h3\b[^>]*>/i).slice(1)) {
    const headingEnd = part.indexOf("</h3>");
    if (headingEnd < 0) continue;
    const category = stripTags(part.slice(0, headingEnd)) || null;
    const body = part.slice(headingEnd + "</h3>".length).split(/<\/section>/i)[0] ?? "";
    for (const chunk of body.split(/<li\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*>/i).slice(1)) {
      const href = attr(chunk, /<a\b[^>]*href=["']([^"']+)["']/i);
      const title = textOf(chunk, /<p\b[^>]*class=["'][^"']*\bttl\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
      if (!href || !title) continue;
      const tags = textOf(chunk, /<li\b[^>]*class=["'][^"']*tag-ttl[^"']*["'][^>]*>\s*募集形態\s*<\/li>([\s\S]*)/i);
      if (!tags) continue;
      out.push({ href, title, category, employmentText: tags });
    }
  }
  return out;
}

export async function extractHamamatsuRohsaiJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const posting of rohsaiPostings(html)) {
    const url = absoluteUrl(posting.href, ROHSAI_LISTING_URL);
    const ref = refOf(url, ROHSAI_LISTING_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: posting.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: ROHSAI_EMPLOYER, venue_address: ROHSAI_CITY, lat: null, lng: null,
      organizer_name: ROHSAI_EMPLOYER, category: posting.category,
      employment_type: employmentFrom(posting.employmentText),
      apply_deadline: null, pay_text: null, apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const MATSUDA_RECRUIT_URL = "https://matsuda-hp.or.jp/recruit/";
const MATSUDA_EMPLOYER = "医療法人社団松愛会松田病院";
const MATSUDA_VENUE = "松田病院";
const MATSUDA_ADDRESS = "静岡県浜松市中央区入野町753";

// 初任給 is the only pay figure quoted consistently across the profession pages.
const payFrom = (text: string | null): string | null => {
  if (!text) return null;
  const m = /初任給[^\d０-９]{0,20}([0-9０-９][0-9０-９,]*)\s*円/u.exec(toAsciiDigits(text));
  return m?.[1] ? `初任給${m[1]}円` : null;
};

// The recruit index links one page per profession. Everything else under
// /recruit/ (the index itself, entry and feed) is navigation, not a posting.
function matsudaProfessionUrls(indexHtml: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let m = linkRe.exec(indexHtml); m; m = linkRe.exec(indexHtml)) {
    const url = absoluteUrl(m[1]!, MATSUDA_RECRUIT_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== new URL(MATSUDA_RECRUIT_URL).origin) continue;
    const path = parsed.pathname;
    if (path.indexOf("/recruit/") !== 0 || !path.endsWith("/")) continue;
    if (path === "/recruit/" || path === "/recruit/entry/" || path === "/recruit/feed/") continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

const sectionHtml = (html: string, className: string): string => {
  const re = new RegExp(`<section\\b[^>]*class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/section>`, "i");
  return re.exec(html)?.[1] ?? html;
};

// Read the table cell that follows the <th> carrying the marker, so a later
// definition row (病院概要) cannot leak into the 募集内容 bullets.
const markerCell = (html: string, marker: string): string | null => {
  const re = new RegExp(`<th\\b[^>]*>(?:(?!<\\/th>)[\\s\\S])*?${marker}(?:(?!<\\/th>)[\\s\\S])*?<\\/th>\\s*<td\\b[^>]*>([\\s\\S]*?)<\\/td>`, "i");
  return re.exec(html)?.[1] ?? null;
};

const bulletsOf = (cell: string | null): string[] => {
  if (!cell) return [];
  return cell
    .split(/<br\s*\/?>|<\/p>|\n/i)
    .map(part => stripTags(part))
    .filter(text => text.indexOf("・") === 0)
    .map(text => text.slice(1).trim())
    .filter(Boolean);
};

const decodedLastSegment = (url: string): string | null => {
  try {
    const segment = new URL(url).pathname.replace(/\/+$/, "").split("/").pop();
    return segment ? decodeURIComponent(segment) : null;
  } catch { return null; }
};

// The visible profession label is the h2 inside the recruit content; the
// breadcrumb and finally the URL segment are fallbacks.
const professionLabel = (pageHtml: string, content: string, url: string): string | null => {
  const heading = textOf(content, /<h2\b[^>]*class=["'][^"']*\bb_pink\b[^"']*["'][^>]*>[\s\S]*?<span\b[^>]*>([\s\S]*?)<\/span>/i);
  if (heading) return heading;
  const crumbs = [...pageHtml.matchAll(/itemprop=["']name["'][^>]*>([\s\S]*?)<\/(?:span|a)>/gi)]
    .map(match => stripTags(match[1]!))
    .filter(Boolean);
  if (crumbs.length > 0) return crumbs[crumbs.length - 1]!;
  return textOf(pageHtml, /<title\b[^>]*>([\s\S]*?)<\/title>/i) ?? decodedLastSegment(url);
};

// "大腸肛門病研修医師" is the page heading; the posting itself is the 研修医
// role with that field in parentheses.
const professionTitle = (label: string): string => {
  const trainee = /^(.+?)研修医(?:師)?$/u.exec(label);
  return trainee?.[1] ? `研修医（${trainee[1]}）` : label;
};

const bulletTitle = (bullet: string): string => {
  const paren = bullet.indexOf("（");
  return (paren > 0 ? bullet.slice(0, paren) : bullet).trim();
};

async function fetchProfessionPage(url: string, fetchImpl?: FetchImpl): Promise<string | null> {
  const fetcher: FetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  try {
    const res = await fetcher(url, {
      headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "text/html" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return (await res.text()).slice(0, 2_000_000);
  } catch {
    return null;
  }
}

export async function extractMatsudaHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const url of matsudaProfessionUrls(html)) {
    const pageHtml = await fetchProfessionPage(url, fetchImpl);
    if (!pageHtml) continue;
    const content = sectionHtml(pageHtml, "content_recruit");
    const label = professionLabel(pageHtml, content, url);
    if (!label) continue;
    const text = stripTags(content);
    const baseRef = refOf(url, MATSUDA_RECRUIT_URL);
    const bullets = bulletsOf(markerCell(content, "募集内容"));
    const titles = bullets.length > 1
      ? bullets.map(bulletTitle).filter(Boolean)
      : [professionTitle(label)];
    for (const title of titles) {
      const externalRef = titles.length > 1 ? `${baseRef}#${title}` : baseRef;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      facts.push({
        kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: MATSUDA_VENUE, venue_address: MATSUDA_ADDRESS, lat: null, lng: null,
        organizer_name: MATSUDA_EMPLOYER, category: label,
        employment_type: employmentFrom(text), apply_deadline: null, pay_text: payFrom(text),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const SEIREI_LISTING_URL = "https://www.seirei.or.jp/hamamatsu/recruit/joblist/index.html";
const SEIREI_ROOT_PATH = "/hamamatsu/recruit/joblist/";
const SEIREI_EMPLOYER = "社会福祉法人 聖隷福祉事業団";
const SEIREI_VENUE = "総合病院聖隷浜松病院";
const SEIREI_ADDRESS = "静岡県浜松市中央区住吉2-12-12";
const SEIREI_INACTIVE = "現在、募集を行っておりません";

// The listing links every leaf with its own role label, but the labels on the
// posting pages themselves are written as qualifications ("看護助手（パート・
// アルバイト）") rather than job titles. Keep the short role name stable per
// leaf directory so a re-labelled page does not rename an existing posting.
const SEIREI_TITLES: Record<string, string> = {
  "new-graduates": "看護師・助産師（新卒採用）",
  kangojyosyu: "看護助手",
  gakuaru: "学生アルバイト",
  jouhou: "情報システム運用管理",
  yakuzaijoshu: "薬剤助手",
  driver: "緊急車両運転手",
};

// The new-graduate page never spells out its employment type; it is the only
// leaf whose title carries no 雇用形態, so it gets the source's 正職員 label.
const SEIREI_EMPLOYMENT: Record<string, string> = {
  "new-graduates": "正職員",
};

// Only the two sections under the joblist are categories; their index.html is
// navigation and the second path segment is the posting directory.
function seireiLeafUrls(indexHtml: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const origin = new URL(SEIREI_LISTING_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let m = linkRe.exec(indexHtml); m; m = linkRe.exec(indexHtml)) {
    const url = absoluteUrl(decodeEntities(m[1]!), SEIREI_LISTING_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    if (parsed.pathname.indexOf(SEIREI_ROOT_PATH) !== 0) continue;
    const parts = parsed.pathname.slice(SEIREI_ROOT_PATH.length).split("/").filter(Boolean);
    if (parts.length > 0 && parts[parts.length - 1] === "index.html") parts.pop();
    if (parts.length !== 2) continue;
    if (parts[0] !== "nurse" && parts[0] !== "office") continue;
    const leafUrl = `${origin}${SEIREI_ROOT_PATH}${parts[0]}/${parts[1]}/`;
    if (seen.has(leafUrl)) continue;
    seen.add(leafUrl);
    out.push(leafUrl);
  }
  return out;
}

// The shared header/footer repeat the other postings; the posting table lives
// between the main landmark and the CMS' end marker.
function seireiMainHtml(pageHtml: string): string {
  const start = pageHtml.indexOf('id="main"');
  if (start < 0) return pageHtml;
  const end = pageHtml.indexOf("Main Contents End");
  return pageHtml.slice(start, end > start ? end : undefined);
}

const seireiPageTitle = (pageHtml: string): string | null =>
  textOf(pageHtml, /<title\b[^>]*>([\s\S]*?)<\/title>/i);

// The page title is the one heading that consistently carries the employment
// label for these leaves; the body table supplies the rest.
function seireiEmployment(pageHtml: string, mainHtml: string, segment: string): string | null {
  const title = seireiPageTitle(pageHtml);
  const body = stripTags(mainHtml);
  if (/パート・アルバイト/u.test(`${title ?? ""} ${body}`)) return "パート・アルバイト";
  return employmentFrom(title) ?? employmentFrom(body) ?? SEIREI_EMPLOYMENT[segment] ?? null;
}

function seireiPayCell(mainHtml: string): string | null {
  const re = /<th\b[^>]*>([\s\S]*?)<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/gi;
  for (let m = re.exec(mainHtml); m; m = re.exec(mainHtml)) {
    if (/給与|時給|月給|日給/u.test(stripTags(m[1]!))) return m[2]!;
  }
  return null;
}

// The pay table is the source of truth: a 時給 range, a 月給/日給 figure, or
// (new graduates) the 助産師/看護師 starting salaries in the 給与 block.
function seireiPayText(mainHtml: string, segment: string): string | null {
  const body = stripTags(mainHtml);
  if (segment === "new-graduates") {
    const matron = /助産師\s*([0-9,]+)\s*円/u.exec(body);
    const nurse = /看護師（4大卒）\s*([0-9,]+)\s*円/u.exec(body);
    const parts: string[] = [];
    if (matron?.[1]) parts.push(`助産師${matron[1]}円`);
    if (nurse?.[1]) parts.push(`看護師（4大卒）${nurse[1]}円`);
    if (parts.length > 0) return parts.join("／");
  }
  const cell = seireiPayCell(mainHtml);
  if (!cell) return null;
  const text = stripTags(cell);
  const daily = /日給\s*[：:]\s*([0-9,]+)\s*円/u.exec(text);
  if (daily?.[1]) return `日給${daily[1]}円`;
  const monthly = /月給\s*([0-9,]+)\s*円(～)?/u.exec(text);
  if (monthly?.[1]) return `月給${monthly[1]}円${monthly[2] ?? ""}`;
  const hourly = /([0-9][0-9,]*)\s*円\s*～(?:\s*([0-9][0-9,]*)\s*円)?/u.exec(text);
  if (hourly?.[1]) return `時給${hourly[1]}円～${hourly[2] ? `${hourly[2]}円` : ""}`;
  return null;
}

// The 応募締切日 column is the third cell of each 試験日 row. Read only that
// column so the exam dates (and the entry-start date elsewhere on the page)
// cannot become a deadline; keep the earliest date that is still open.
function seireiDeadline(pageHtml: string, fetchedAt: string): string | null {
  const marker = "応募締切日";
  const markerIndex = pageHtml.indexOf(marker);
  if (markerIndex < 0) return null;
  const tableStart = pageHtml.lastIndexOf("<table", markerIndex);
  const tableEnd = pageHtml.indexOf("</table>", markerIndex);
  if (tableStart < 0 || tableEnd < 0) return null;
  const table = pageHtml.slice(tableStart, tableEnd);
  const today = jstToday(fetchedAt);
  const dates: string[] = [];
  let inBody = false;
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let m = rowRe.exec(table); m; m = rowRe.exec(table)) {
    const row = m[1]!;
    if (!inBody) {
      if (row.indexOf(marker) >= 0) inBody = true;
      continue;
    }
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => stripTags(cell[1]!));
    const value = cells[2];
    if (!value) continue;
    const date = /([0-9]{4})年\s*([0-9]{1,2})月\s*([0-9]{1,2})日/u.exec(value);
    if (!date) continue;
    dates.push(`${date[1]}-${date[2]!.padStart(2, "0")}-${date[3]!.padStart(2, "0")}`);
  }
  return dates.filter(date => date >= today).sort()[0] ?? null;
}

export async function extractSeireiHamamatsuHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  for (const leafUrl of seireiLeafUrls(html)) {
    const pageHtml = await fetchProfessionPage(leafUrl, fetchImpl);
    if (!pageHtml) continue;
    if (pageHtml.indexOf(SEIREI_INACTIVE) >= 0) continue;
    const segment = decodedLastSegment(leafUrl);
    if (!segment) continue;
    const mainHtml = seireiMainHtml(pageHtml);
    const fallbackTitle = seireiPageTitle(pageHtml)?.split("|")[0]?.trim();
    facts.push({
      kind: "job", source_id: sourceId, external_ref: refOf(leafUrl, SEIREI_LISTING_URL), url: leafUrl,
      title: SEIREI_TITLES[segment] ?? fallbackTitle ?? segment,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SEIREI_VENUE, venue_address: SEIREI_ADDRESS, lat: null, lng: null,
      organizer_name: SEIREI_EMPLOYER, category: null,
      employment_type: seireiEmployment(pageHtml, mainHtml, segment),
      apply_deadline: seireiDeadline(pageHtml, fetchedAt),
      pay_text: seireiPayText(mainHtml, segment),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const RECRUIT_SITE_URL = "https://www.seirei.or.jp/hamamatsu/recruit-site/";
const RECRUIT_SITE_EMPLOYER = "社会福祉法人 聖隷福祉事業団";
const RECRUIT_SITE_VENUE = "総合病院聖隷浜松病院";
const RECRUIT_SITE_ADDRESS = "静岡県浜松市中央区住吉2-12-12";
const RECRUIT_SITE_MARKERS = ["募集要項", "応募資格"];

// The recruit-site leaves are an explicit registry: no hub crawl, so the
// postings already covered from the main site (情報システム運用管理／薬剤助手／
// 緊急車両運転手／看護助手／学生アルバイト) are never fetched here. Employment is
// the label the leaf publishes for its role; pay is the stated example/range.
interface RecruitSiteLeaf {
  url: string;
  title: string;
  employment: string | null;
  pay: { kind: "annual" | "range"; amount: string } | null;
}

const RECRUIT_SITE_LEAVES: RecruitSiteLeaf[] = [
  { url: `${RECRUIT_SITE_URL}doctor/`, title: "医師", employment: "正職員", pay: { kind: "annual", amount: "1,400" } },
  { url: `${RECRUIT_SITE_URL}doctor/specialty/anesthesiologist/index.html`, title: "麻酔科医師（非常勤）", employment: "非常勤", pay: { kind: "annual", amount: "1,200" } },
  { url: `${RECRUIT_SITE_URL}doctor/surgery/hand-surgery/index.html`, title: "手外科クリニカルフェロー", employment: null, pay: null },
  { url: `${RECRUIT_SITE_URL}doctor/surgery/obstetrician/index.html`, title: "産婦人科専攻医", employment: null, pay: null },
  { url: `${RECRUIT_SITE_URL}doctor/surgery/hand-surgery_6260a354f3d34/index.html`, title: "消化器外科フェロー", employment: null, pay: null },
  { url: `${RECRUIT_SITE_URL}residency/recruitmenttest/index.html`, title: "卒後臨床研修医（2027年度採用）", employment: null, pay: null },
  { url: `${RECRUIT_SITE_URL}fellowship/new_requirement/index.html`, title: "専攻医（2027年度）", employment: null, pay: null },
  { url: `${RECRUIT_SITE_URL}office/msw/7_5696ecde87cdd_56b03a158c5b1/index.html`, title: "医療ソーシャルワーカー", employment: "正職員", pay: { kind: "range", amount: "196,200" } },
  { url: `${RECRUIT_SITE_URL}co-medical/pharmaceutical/bosyu1/index.html`, title: "薬剤師", employment: "正職員", pay: { kind: "range", amount: "277,950" } },
  { url: `${RECRUIT_SITE_URL}co-medical/rehabilitation/6_562aedb8182a9_5fc8946d63bf5/index.html`, title: "歯科衛生士", employment: "正職員", pay: { kind: "range", amount: "209,300" } },
  { url: `${RECRUIT_SITE_URL}co-medical/nutrition/cooking_assistant/index.html`, title: "調理助手", employment: "パート・アルバイト", pay: { kind: "range", amount: "1,160" } },
];

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "例）10年目年収　約1,400万円" and "例）10年目年収　約　1,200万円".
const recruitSiteAnnualPay = (text: string, amount: string): string | null => {
  const re = new RegExp(`(?:[0-9]+年目)?年収\\s*約?\\s*${escapeRegExp(amount)}\\s*万円`, "u");
  const match = re.exec(text);
  return match ? match[0].replace(/\s+/g, "") : null;
};

// "196,200円～246,700円", "基本給：209,300円～253,900円", "1,160円～1,240円".
const recruitSiteRangePay = (text: string, amount: string): string | null => {
  const re = new RegExp(`${escapeRegExp(amount)}\\s*円(?:\\s*[～〜~]\\s*[0-9][0-9,]*\\s*円)?`, "u");
  const match = re.exec(text);
  return match ? match[0].replace(/\s+/g, "") : null;
};

const recruitSitePayText = (text: string, pay: RecruitSiteLeaf["pay"]): string | null => {
  if (!pay) return null;
  const ascii = toAsciiDigits(text);
  return pay.kind === "annual" ? recruitSiteAnnualPay(ascii, pay.amount) : recruitSiteRangePay(ascii, pay.amount);
};

// Keep the registry's label only when the leaf actually publishes it; a leaf
// whose role section has no 雇用形態 row stays null even if site navigation
// mentions an unrelated employment term.
const recruitSiteEmployment = (text: string, employment: string | null): string | null =>
  employment && text.indexOf(employment) >= 0 ? employment : null;

export async function extractSeireiHamamatsuRecruitSiteJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html; // The top page is only the adapter URL; there is no index to crawl.
  const facts: ExtractedFact[] = [];
  for (const leaf of RECRUIT_SITE_LEAVES) {
    const pageHtml = await fetchProfessionPage(leaf.url, fetchImpl);
    if (!pageHtml) continue;
    const text = stripTags(pageHtml);
    if (!RECRUIT_SITE_MARKERS.some(marker => text.indexOf(marker) >= 0)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: refOf(leaf.url, RECRUIT_SITE_URL), url: leaf.url,
      title: leaf.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: RECRUIT_SITE_VENUE, venue_address: RECRUIT_SITE_ADDRESS, lat: null, lng: null,
      organizer_name: RECRUIT_SITE_EMPLOYER, category: null,
      employment_type: recruitSiteEmployment(text, leaf.employment),
      apply_deadline: null,
      pay_text: recruitSitePayText(text, leaf.pay),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

export const FACILITY_HOSPITAL_SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  "J11-01": { url: ROHSAI_LISTING_URL, extract: extractHamamatsuRohsaiJobs },
  "J11-02": { url: MATSUDA_RECRUIT_URL, extract: extractMatsudaHospitalJobs },
  "J11-03": { url: SEIREI_LISTING_URL, extract: extractSeireiHamamatsuHospitalJobs },
  "J11-04": { url: RECRUIT_SITE_URL, extract: extractSeireiHamamatsuRecruitSiteJobs },
};
