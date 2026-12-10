import type { SourceAdapter } from "./sourceAdapters";
import type { ExtractedFact } from "./types";
import type { FetchImpl } from "./fetchSource";
import { EXTERNAL_FETCH_UA } from "./fetchSource";
import { extractPdfText } from "./extractPrefecturalOrgJobs";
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

const MIKATAHARA_RECRUIT_URL = "https://www.seirei.or.jp/mikatahara/recruit/";
const MIKATAHARA_EMPLOYER = "社会福祉法人 聖隷福祉事業団";
const MIKATAHARA_VENUE = "総合病院聖隷三方原病院";
const MIKATAHARA_ADDRESS = "静岡県浜松市中央区三方原町3453";
const OOZORA_VENUE = "聖隷おおぞら療育センター";
const OOZORA_ADDRESS = "静岡県浜松市浜名区細江町中川7448";
const MIKATAHARA_INACTIVE = ["現在は募集しておりません", "現在募集は行っておりません"];

// The three postings that work at the related 聖隷おおぞら療育センター carry that
// center's venue instead of the hospital's.
interface MikataharaLeaf {
  url: string;
  title: string;
  employment: string | null;
  pay: RegExp | null;
  oozora?: boolean;
}

// The leaf URLs are an explicit registry: there is no hub crawl, and each
// leaf's title is fixed here. The two leaves whose real hrefs contain spaces
// are fetched (and stored) percent-encoded.
const MIKATAHARA_LEAVES: MikataharaLeaf[] = [
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/requirement/`, title: "医師", employment: null, pay: /年収\s*[～〜~]\s*1,800万円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/geriatrics/`, title: "老年内科医師", employment: null, pay: null },
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/endocrinology%20&%20metabolism/`, title: "内分泌代謝科医師", employment: "常勤職員", pay: null },
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/radiology/`, title: "放射線科医師", employment: "常勤職員", pay: null },
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/oozora-neurology/`, title: "非常勤医師（療育神経科）", employment: "非常勤", pay: null, oozora: true },
  { url: `${MIKATAHARA_RECRUIT_URL}doctor/rehabilitation/`, title: "非常勤医師（リハビリテーション科）", employment: "非常勤", pay: null },
  { url: `${MIKATAHARA_RECRUIT_URL}medical-intern/requirement/`, title: "初期研修医", employment: "常勤職員", pay: /1年目\s*約?\s*6,300,000\s*円[／/]\s*年/u },
  { url: `${MIKATAHARA_RECRUIT_URL}specialist/requirement/`, title: "専攻医（2027年度）", employment: "常勤医師", pay: /7,257,412\s*円\s*（年収）/u },
  { url: `${MIKATAHARA_RECRUIT_URL}nurse/new-graduated-requirement/`, title: "看護師・助産師（新卒）", employment: "正職員", pay: /364,050\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}nurse/already-graduated-requirement/`, title: "看護師（中途）", employment: "正職員", pay: /月給\s*301,000\s*[～〜~]\s*365,000\s*円以上/u },
  { url: `${MIKATAHARA_RECRUIT_URL}nurse/nurse-part%20timer/`, title: "看護師（パート）", employment: "パート", pay: /時間給[：:]\s*1,420\s*円\s*[～〜~]\s*1,560\s*円/u, oozora: true },
  { url: `${MIKATAHARA_RECRUIT_URL}care/care-worker/`, title: "生活支援員", employment: "正職員", pay: /基本給[：:]\s*227,530\s*円\s*[～〜~]\s*262,580\s*円/u, oozora: true },
  { url: `${MIKATAHARA_RECRUIT_URL}office/Maintenance-staff/`, title: "施設員", employment: "正職員", pay: /基本給[：:]\s*200,300\s*円\s*[～〜~]\s*259,900\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}office/jimu_iji-worker/`, title: "医事課事務職", employment: "アルバイト／パート", pay: /時間給[：:]\s*1,160\s*円\s*[～〜~]\s*1,230\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}office/medical_clerk-worker/`, title: "メディカルクラーク", employment: "アルバイト／パート", pay: /時間給[：:]\s*1,160\s*円\s*[～〜~]\s*1,230\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}support/pharmacist/`, title: "薬剤師", employment: "正職員", pay: /基本給[：:]\s*257,120\s*[～〜~]\s*310,170\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}support/rehabilitation/`, title: "作業療法士", employment: "正職員", pay: /263,700\s*円/u },
  { url: `${MIKATAHARA_RECRUIT_URL}support/nutrition/`, title: "栄養課スタッフ（調理・盛り付け）", employment: "アルバイト/パート", pay: /時間給[：:]\s*1,130\s*円\s*[～〜~]\s*1,240\s*円/u },
];

// 身分 / 雇用形態 is the row that states the employment type; the label as
// published ("常勤職員", "アルバイト／パート") is kept, with parentheticals
// such as "（地域総合）" or "（勤務時間は相談可）" dropped.
const MIKATAHARA_EMPLOYMENT_LABEL = /(?:雇\s*用\s*形\s*態|身\s*分)\s*[：:]?\s*([^\s、。（）]{1,20})/u;

const mikataharaEmployment = (text: string, fallback: string | null): string | null => {
  const label = MIKATAHARA_EMPLOYMENT_LABEL.exec(toAsciiDigits(text))?.[1];
  return label && EMPLOYMENT.test(label) ? label : fallback;
};

const mikataharaPay = (text: string, pay: RegExp | null): string | null => {
  if (!pay) return null;
  const match = pay.exec(toAsciiDigits(text));
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
};

export async function extractSeireiMikataharaHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html; // The top page is only the adapter URL; the leaves are the registry above.
  const facts: ExtractedFact[] = [];
  for (const leaf of MIKATAHARA_LEAVES) {
    const pageHtml = await fetchProfessionPage(leaf.url, fetchImpl);
    if (!pageHtml) continue;
    const text = stripTags(pageHtml);
    if (MIKATAHARA_INACTIVE.some(marker => text.indexOf(marker) >= 0)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: refOf(leaf.url, MIKATAHARA_RECRUIT_URL), url: leaf.url,
      title: leaf.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: leaf.oozora ? OOZORA_VENUE : MIKATAHARA_VENUE,
      venue_address: leaf.oozora ? OOZORA_ADDRESS : MIKATAHARA_ADDRESS,
      lat: null, lng: null,
      organizer_name: MIKATAHARA_EMPLOYER, category: null,
      employment_type: mikataharaEmployment(text, leaf.employment),
      apply_deadline: null,
      pay_text: mikataharaPay(text, leaf.pay),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const HAMAMATSU_RED_CROSS_URL = "http://recruit.hamamatsu.jrc.or.jp/";
const HAMAMATSU_RED_CROSS_HUBS = [`${HAMAMATSU_RED_CROSS_URL}doctor/`, `${HAMAMATSU_RED_CROSS_URL}nurse/`];
const HAMAMATSU_RED_CROSS_LEAF_PREFIXES = ["/doctor/", "/nurse/"];
const HAMAMATSU_RED_CROSS_ORGANIZER = "日本赤十字社";
const HAMAMATSU_RED_CROSS_VENUE = "浜松赤十字病院";
const HAMAMATSU_RED_CROSS_ADDRESS = "静岡県浜松市浜名区小林1088-1";
const HAMAMATSU_RED_CROSS_POSTING_MARKER = "募集要項";
const HAMAMATSU_RED_CROSS_REQUIREMENT_LABELS = ["応募資格", "勤務時間", "選考", "待遇"];
const HAMAMATSU_RED_CROSS_DOCTOR_LABELS = ["給与", "社会保険"];

interface HamamatsuRedCrossHeading { index: number; text: string }
interface HamamatsuRedCrossBlock { title: string; html: string; fromHeading: boolean }

const countLabels = (text: string, labels: readonly string[]): number => {
  let count = 0;
  for (const label of labels) {
    if (text.indexOf(label) >= 0) count++;
  }
  return count;
};

const hamamatsuRedCrossBlockQualifies = (blockText: string, fromHeading: boolean): boolean => {
  if (countLabels(blockText, HAMAMATSU_RED_CROSS_REQUIREMENT_LABELS) >= 2) return true;
  if (fromHeading && countLabels(blockText, HAMAMATSU_RED_CROSS_DOCTOR_LABELS) >= 2) return true;
  return false;
};

const headingsOf = (html: string, tag: string): HamamatsuRedCrossHeading[] => {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const out: HamamatsuRedCrossHeading[] = [];
  for (let match = re.exec(html); match; match = re.exec(html)) {
    out.push({ index: match.index!, text: stripTags(match[1]!) });
  }
  return out;
};

const hamamatsuRedCrossLeafUrls = (hubHtml: string, hubUrl: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  const origin = new URL(hubUrl).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(hubHtml); match; match = linkRe.exec(hubHtml)) {
    const url = absoluteUrl(decodeEntities(match[1]!), hubUrl);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    let rest: string | null = null;
    for (const prefix of HAMAMATSU_RED_CROSS_LEAF_PREFIXES) {
      if (parsed.pathname.indexOf(prefix) === 0) {
        rest = parsed.pathname.slice(prefix.length);
        break;
      }
    }
    if (rest === null) continue;
    const segments = rest.split("/").filter(Boolean);
    if (segments.length < 2) continue;
    const leafUrl = `${parsed.origin}${parsed.pathname}`;
    if (seen.has(leafUrl)) continue;
    seen.add(leafUrl);
    out.push(leafUrl);
  }
  return out;
};

const hamamatsuRedCrossMainHtml = (pageHtml: string): string => {
  let start = pageHtml.indexOf('<div class="main-contents"');
  if (start < 0) start = pageHtml.indexOf('<div id="main"');
  if (start < 0) return pageHtml;
  let end = pageHtml.indexOf("<!--//main-contents-->", start);
  if (end < 0) end = pageHtml.indexOf("</article>", start);
  let main = pageHtml.slice(start, end > start ? end : undefined);
  const other = main.indexOf('<h2 id="f3e8e50f"');
  if (other >= 0) main = main.slice(0, other);
  return main;
};

const hamamatsuRedCrossPageHeading = (pageHtml: string): string | null =>
  textOf(pageHtml, /<div class="h1-area">[\s\S]*?<h1\b[^>]*>([\s\S]*?)<\/h1>/i);

const hamamatsuRedCrossTitle = (value: string): string => {
  let title = stripTags(value);
  title = title.replace(/^【[^】]*】\s*/u, "").replace(/^［[^］]*］\s*/u, "");
  const marker = /募集|急募/u.exec(title);
  if (marker && marker.index > 0) title = title.slice(0, marker.index);
  title = title.replace(/[（(][^）)]*[）)]/gu, "");
  return title.replace(/[\s!！?？・:：]+$/u, "").trim();
};

const hamamatsuRedCrossBlocks = (mainHtml: string, pageHeading: string | null): HamamatsuRedCrossBlock[] => {
  const postings = headingsOf(mainHtml, "h2").filter(heading => /募集要項|急募/u.test(heading.text));
  if (postings.length === 0) {
    return [{ title: hamamatsuRedCrossTitle(pageHeading ?? ""), html: mainHtml, fromHeading: false }];
  }
  const out: HamamatsuRedCrossBlock[] = [];
  for (let index = 0; index < postings.length; index++) {
    const posting = postings[index]!;
    const chunk = mainHtml.slice(posting.index, postings[index + 1]?.index ?? mainHtml.length);
    const baseTitle = hamamatsuRedCrossTitle(posting.text);
    const qualifiers = headingsOf(chunk, "h3").filter(heading => EMPLOYMENT.test(heading.text));
    if (qualifiers.length === 0) {
      out.push({ title: baseTitle, html: chunk, fromHeading: true });
      continue;
    }
    for (let q = 0; q < qualifiers.length; q++) {
      const qualifier = qualifiers[q]!;
      out.push({
        title: `${baseTitle}（${qualifier.text}）`,
        html: chunk.slice(qualifier.index, qualifiers[q + 1]?.index ?? chunk.length),
        fromHeading: true,
      });
    }
  }
  return out;
};

const hamamatsuRedCrossPayText = (text: string): string | null => {
  const ascii = toAsciiDigits(text);
  const labeled: Array<{ re: RegExp; label: string }> = [
    { re: /時\s*給\s*[：:]?\s*([0-9][0-9,]*)\s*(?:[～〜~]\s*([0-9][0-9,]*))?\s*円/u, label: "時給" },
    { re: /月\s*給\s*[：:]?\s*([0-9][0-9,]*)\s*(?:[～〜~]\s*([0-9][0-9,]*))?\s*円/u, label: "月給" },
    { re: /日\s*給\s*[：:]?\s*([0-9][0-9,]*)\s*(?:[～〜~]\s*([0-9][0-9,]*))?\s*円/u, label: "日給" },
    { re: /基本給\s*[（(][^）)]*?([0-9][0-9,]*)\s*円/u, label: "基本給" },
  ];
  let best: { index: number; label: string; match: RegExpExecArray } | null = null;
  for (const candidate of labeled) {
    const match = candidate.re.exec(ascii);
    if (match && (!best || match.index < best.index)) best = { index: match.index, label: candidate.label, match };
  }
  if (best) {
    const range = best.match[2] ? `～${best.match[2]}` : "";
    return `${best.label}${best.match[1]}${range}円`;
  }
  const exampleMarker = /給与例|初任給/u.exec(ascii);
  if (exampleMarker) {
    const example = /([0-9][0-9,]*)\s*円/u.exec(ascii.slice(exampleMarker.index));
    if (example?.[1]) return `${example[1]}円`;
  }
  const annual = /([0-9][0-9,]*)\s*万円(?:\s*[～〜~]\s*([0-9][0-9,]*)\s*万円)?/u.exec(ascii);
  if (annual?.[1]) return `${annual[1]}万円${annual[2] ? `～${annual[2]}万円` : ""}`;
  const yen = /([0-9][0-9,]*)\s*円/u.exec(ascii);
  return yen?.[1] ? `${yen[1]}円` : null;
};

const hamamatsuRedCrossEmployment = (text: string): string | null => {
  const ascii = toAsciiDigits(text).replace(/アパート/gu, "");
  const explicit = EMPLOYMENT.exec(ascii)?.[1];
  if (explicit && explicit !== "常勤" && explicit !== "非常勤") return explicit;
  const specific = ["会計年度任用職員", "正社員", "正職員", "正規職員", "臨時職員", "嘱託職員", "契約職員", "契約社員", "パートタイム", "パート", "アルバイト"];
  for (const label of specific) {
    if (ascii.indexOf(label) >= 0) return label;
  }
  if (explicit) return explicit;
  const bracketed: Array<[string, string]> = [["【正規】", "正規職員"], ["【臨時】", "臨時職員"], ["【嘱託】", "嘱託職員"], ["【パート】", "パート職員"]];
  for (const [marker, label] of bracketed) {
    if (ascii.indexOf(marker) >= 0) return label;
  }
  if (ascii.indexOf("昇給") >= 0 && ascii.indexOf("賞与") >= 0 && ascii.indexOf("社会保険") >= 0) return "正規職員";
  return null;
};

export async function extractHamamatsuRedCrossHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const leaves: string[] = [];
  for (const hubUrl of HAMAMATSU_RED_CROSS_HUBS) {
    const hubHtml = await fetchProfessionPage(hubUrl, fetchImpl);
    if (!hubHtml) continue;
    for (const leafUrl of hamamatsuRedCrossLeafUrls(hubHtml, hubUrl)) {
      if (leaves.indexOf(leafUrl) >= 0) continue;
      leaves.push(leafUrl);
    }
  }
  for (const leafUrl of leaves) {
    const pageHtml = await fetchProfessionPage(leafUrl, fetchImpl);
    if (!pageHtml) continue;
    const heading = hamamatsuRedCrossPageHeading(pageHtml);
    const mainHtml = hamamatsuRedCrossMainHtml(pageHtml);
    const pageText = stripTags(pageHtml);
    if (pageText.indexOf(HAMAMATSU_RED_CROSS_POSTING_MARKER) < 0) continue;
    const blocks = hamamatsuRedCrossBlocks(mainHtml, heading);
    const baseRef = refOf(leafUrl, HAMAMATSU_RED_CROSS_URL);
    for (const block of blocks) {
      if (!block.title) continue;
      const blockText = stripTags(block.html);
      if (!hamamatsuRedCrossBlockQualifies(blockText, block.fromHeading)) continue;
      const externalRef = blocks.length > 1 ? `${baseRef}#${block.title}` : baseRef;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      const text = `${heading ?? ""} ${blockText}`;
      facts.push({
        kind: "job", source_id: sourceId, external_ref: externalRef, url: leafUrl, title: block.title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: HAMAMATSU_RED_CROSS_VENUE, venue_address: HAMAMATSU_RED_CROSS_ADDRESS, lat: null, lng: null,
        organizer_name: HAMAMATSU_RED_CROSS_ORGANIZER, category: null,
        employment_type: hamamatsuRedCrossEmployment(text),
        apply_deadline: null,
        pay_text: hamamatsuRedCrossPayText(text),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const JUZEN_RECRUIT_URL = "https://www.jyuzen-byouin.com/recruit/";
const JUZEN_ORGANIZER = "医療法人社団明徳会";
const JUZEN_VENUE = "十全記念病院";
const JUZEN_ADDRESS = "静岡県浜松市浜名区小松1700";

interface JuzenPage { url: string; singleTitle: string | null }

const JUZEN_PAGES: JuzenPage[] = [
  { url: `${JUZEN_RECRUIT_URL}doctor/`, singleTitle: "医師" },
  { url: `${JUZEN_RECRUIT_URL}nurs/`, singleTitle: null },
  { url: `${JUZEN_RECRUIT_URL}comedical/`, singleTitle: null },
  { url: `${JUZEN_RECRUIT_URL}other/`, singleTitle: null },
];

const juzenPayText = (text: string): string | null => {
  const ascii = toAsciiDigits(text);
  const candidates: Array<{ index: number; value: string }> = [];
  const annual = /年俸\s*([0-9][0-9,]*)\s*万円(以上)?/u.exec(ascii);
  if (annual?.[1]) candidates.push({ index: annual.index, value: `年俸${annual[1]}万円${annual[2] ? "以上" : ""}` });
  const monthly = /月額\s*([0-9][0-9,]*)\s*円\s*([〜~～])?/u.exec(ascii);
  if (monthly?.[1]) candidates.push({ index: monthly.index, value: `月額${monthly[1]}円${monthly[2] ? "〜" : ""}` });
  const hourly = /時給\s*([0-9][0-9,]*)\s*円/u.exec(ascii);
  if (hourly?.[1]) candidates.push({ index: hourly.index, value: `時給${hourly[1]}円` });
  return candidates.sort((left, right) => left.index - right.index)[0]?.value ?? null;
};

const juzenHeading = (html: string): string => stripTags(html).replace(/^【[^】]*】\s*/u, "").trim();

const juzenRows = (tableHtml: string): Map<string, string> => {
  const rows = new Map<string, string>();
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(tableHtml); match; match = rowRe.exec(tableHtml)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
    if (cells.length >= 2 && cells[0]) rows.set(cells[0]!, cells.slice(1).join(" "));
  }
  return rows;
};

interface JuzenBlock { heading: string; html: string }

const juzenBlocks = (mainHtml: string): JuzenBlock[] => {
  const positions: Array<{ start: number; heading: string }> = [];
  const headingRe = /<h3\b[^>]*class=["'][^"']*pattern-h3-bar__heading--green[^"']*["'][^>]*>([\s\S]*?)<\/h3>/gi;
  for (let match = headingRe.exec(mainHtml); match; match = headingRe.exec(mainHtml)) {
    positions.push({ start: match.index!, heading: match[1]! });
  }
  return positions.map((position, index) => ({
    heading: position.heading,
    html: mainHtml.slice(position.start, positions[index + 1]?.start ?? mainHtml.length),
  }));
};

const juzenBlockTitle = (heading: string, rows: Map<string, string>): string => {
  const duties = rows.get("業務内容") ?? "";
  const qualification = rows.get("資格") ?? rows.get("応募資格") ?? "";
  if (duties.indexOf("介助") >= 0 && qualification.indexOf("看護師") < 0) return "ケアスタッフ";
  return juzenHeading(heading);
};

const juzenFact = (url: string, sourceId: string, fetchedAt: string, title: string, externalRef: string, text: string): ExtractedFact => ({
  kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
  starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
  venue_name: JUZEN_VENUE, venue_address: JUZEN_ADDRESS, lat: null, lng: null,
  organizer_name: JUZEN_ORGANIZER, category: null,
  employment_type: employmentFrom(text), apply_deadline: null, pay_text: juzenPayText(text),
  apply_required: true, fetched_at: fetchedAt,
});

export async function extractJuzenMemorialHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const page of JUZEN_PAGES) {
    const pageHtml = await fetchProfessionPage(page.url, fetchImpl);
    if (!pageHtml) continue;
    const mainHtml = sectionHtml(pageHtml, "mainContents");
    const baseRef = refOf(page.url, JUZEN_RECRUIT_URL);
    const blocks = juzenBlocks(mainHtml);
    if (blocks.length === 0) {
      if (!page.singleTitle) continue;
      if (seen.has(baseRef)) continue;
      seen.add(baseRef);
      facts.push(juzenFact(page.url, sourceId, fetchedAt, page.singleTitle, baseRef, stripTags(mainHtml)));
      continue;
    }
    for (const block of blocks) {
      const table = /<table\b[\s\S]*?<\/table>/i.exec(block.html);
      const tableHtml = table?.[0] ?? "";
      const introHtml = table ? block.html.slice(0, table.index) : block.html;
      const rows = juzenRows(tableHtml);
      const title = juzenBlockTitle(block.heading, rows);
      if (!title) continue;
      const externalRef = `${baseRef}#${title}`;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      const text = `${stripTags(introHtml)} ${stripTags(tableHtml)}`;
      facts.push(juzenFact(page.url, sourceId, fetchedAt, title, externalRef, text));
    }
  }
  return facts;
}

const NISHIYAMA_JOB_URL = "https://www.nishiyama.or.jp/job/";
const NISHIYAMA_ORGANIZER = "医療法人社団一穂会";
const NISHIYAMA_VENUE = "西山病院";
const NISHIYAMA_ADDRESS = "静岡県浜松市中央区西山町500番地";

interface NishiyamaPage {
  id: string;
  organizer: string;
  venue: string;
  address: string | null;
}

const NISHIYAMA_PAGES: NishiyamaPage[] = [
  { id: "1", organizer: NISHIYAMA_ORGANIZER, venue: NISHIYAMA_VENUE, address: NISHIYAMA_ADDRESS },
  { id: "2", organizer: NISHIYAMA_ORGANIZER, venue: NISHIYAMA_VENUE, address: NISHIYAMA_ADDRESS },
  { id: "4", organizer: NISHIYAMA_ORGANIZER, venue: NISHIYAMA_VENUE, address: NISHIYAMA_ADDRESS },
  { id: "5", organizer: NISHIYAMA_ORGANIZER, venue: NISHIYAMA_VENUE, address: NISHIYAMA_ADDRESS },
  { id: "21", organizer: NISHIYAMA_ORGANIZER, venue: NISHIYAMA_VENUE, address: NISHIYAMA_ADDRESS },
  { id: "26", organizer: "社会福祉法人西山福祉事業団", venue: "西山の杜", address: null },
  { id: "32", organizer: "社会福祉法人茗荷会", venue: "浜名湖園", address: null },
];

interface NishiyamaBlock { title: string; html: string }

const nishiyamaBlocks = (html: string): NishiyamaBlock[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const headingRe = /<h2\b[^>]*class=["'][^"']*\bjobname\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, title: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const nishiyamaRow = (blockHtml: string, label: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(blockHtml); match; match = rowRe.exec(blockHtml)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
    if (cells[0] === label) return cells.slice(1).join(" ");
  }
  return null;
};

const NISHIYAMA_PAY = /(時給|月給|日給)?\s*([0-9][0-9,]*)\s*円(?:\s*([〜～~])\s*([0-9][0-9,]*)\s*円)?/u;

const nishiyamaPayText = (text: string | null): string | null => {
  if (!text) return null;
  const match = NISHIYAMA_PAY.exec(toAsciiDigits(text));
  if (!match?.[2]) return null;
  return `${match[1] ?? ""}${match[2]}円${match[4] ? `${match[3]}${match[4]}円` : ""}`;
};

const nishiyamaEmployment = (title: string, blockHtml: string): string | null => {
  const fromTitle = employmentFrom(title);
  if (fromTitle) return fromTitle;
  const rows = nishiyamaRow(blockHtml, "雇用形態") ?? nishiyamaRow(blockHtml, "募集資格");
  return employmentFrom(rows ?? blockHtml);
};

const nishiyamaVenueAddress = (page: NishiyamaPage, blockHtml: string): string => {
  if (page.address) return page.address;
  const workplace = nishiyamaRow(blockHtml, "勤務場所");
  if (!workplace) return NISHIYAMA_ADDRESS;
  return workplace.indexOf("静岡県") === 0 ? workplace : `静岡県${workplace}`;
};

export async function extractNishiyamaHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const page of NISHIYAMA_PAGES) {
    const pageUrl = `${NISHIYAMA_JOB_URL}category/${page.id}`;
    const pageHtml = await fetchProfessionPage(pageUrl, fetchImpl);
    if (!pageHtml) continue;
    const baseRef = refOf(pageUrl, NISHIYAMA_JOB_URL);
    for (const block of nishiyamaBlocks(pageHtml)) {
      if (!block.title) continue;
      const externalRef = `${baseRef}#${block.title}`;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      facts.push({
        kind: "job", source_id: sourceId, external_ref: externalRef, url: pageUrl, title: block.title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: page.venue, venue_address: nishiyamaVenueAddress(page, block.html), lat: null, lng: null,
        organizer_name: page.organizer, category: null,
        employment_type: nishiyamaEmployment(block.title, block.html),
        apply_deadline: null,
        pay_text: nishiyamaPayText(nishiyamaRow(block.html, "給与")),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const HRIHA_RECRUIT_URL = "https://www.hriha.jp/recruit/";
const HRIHA_ROOT_PATH = "/recruit/";
const HRIHA_ORGANIZER = "社会福祉法人 聖隷福祉事業団";
const HRIHA_VENUE = "浜松市リハビリテーション病院";
const HRIHA_ADDRESS = "静岡県浜松市中央区和合北1丁目6番1号";
const HRIHA_LEAF_GROUPS = ["doctor", "nurse", "staff"];
const HRIHA_POSTING_KEYS = ["雇用形態", "身分", "採用形態", "待遇", "募集職種", "職種"];
const HRIHA_DETAIL_KEYS = ["給与", "年収", "待遇", "試験日"];
const HRIHA_MAX_PAGES = 64;

const hrihaCandidateUrls = (html: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  const origin = new URL(HRIHA_RECRUIT_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(html); match; match = linkRe.exec(html)) {
    const url = absoluteUrl(decodeEntities(match[1]!), HRIHA_RECRUIT_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    const path = parsed.pathname;
    if (path.indexOf(HRIHA_ROOT_PATH) !== 0) continue;
    const parts = path.slice(HRIHA_ROOT_PATH.length).split("/").filter(Boolean);
    if (parts.length > 0 && parts[parts.length - 1] === "index.html") parts.pop();
    if (parts.length === 0) continue;
    if (parts.some(part => part.indexOf(".") >= 0)) continue;
    const first = parts[0]!;
    if (first === "volunteer") continue;
    const isSenior = parts.length === 1 && first.indexOf("senior-resident") === 0;
    const isGroupLeaf = parts.length >= 2 && HRIHA_LEAF_GROUPS.indexOf(first) >= 0;
    if (!isSenior && !isGroupLeaf) continue;
    const leafUrl = `${origin}${HRIHA_ROOT_PATH}${parts.join("/")}/`;
    if (seen.has(leafUrl)) continue;
    seen.add(leafUrl);
    out.push(leafUrl);
  }
  return out;
};

const hrihaMainHtml = (pageHtml: string): string => {
  const start = pageHtml.indexOf('id="main-contents"');
  if (start < 0) return pageHtml;
  const end = pageHtml.indexOf("Main Contents End", start);
  return pageHtml.slice(start, end > start ? end : undefined);
};

const hrihaExamClosed = (mainHtml: string): boolean => {
  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  for (let tableMatch = tableRe.exec(mainHtml); tableMatch; tableMatch = tableRe.exec(mainHtml)) {
    const rows = [...tableMatch[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (rows.length < 2) continue;
    const headers = [...rows[0]![1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!).replace(/\s+/gu, ""));
    const statusCol = headers.indexOf("状況");
    if (statusCol < 0) continue;
    const statuses: string[] = [];
    for (const row of rows.slice(1)) {
      const cells = [...row[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!).replace(/\s+/gu, ""));
      if (cells.length > statusCol) statuses.push(cells[statusCol]!);
    }
    if (statuses.length > 0 && statuses.every(status => status === "受付終了")) return true;
  }
  return false;
};

const hrihaTableRows = (mainHtml: string): Map<string, string> => {
  const rows = new Map<string, string>();
  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  for (let tableMatch = tableRe.exec(mainHtml); tableMatch; tableMatch = tableRe.exec(mainHtml)) {
    const trMatches = [...tableMatch[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    let valueCol = 1;
    for (let idx = 0; idx < trMatches.length; idx++) {
      const cells = [...trMatches[idx]![1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
      if (cells.length < 2 || !cells[0]) continue;
      const key = cells[0]!.replace(/\s+/gu, "");
      if (idx === 0 && key === "雇用形態") {
        const regularIndex = cells.indexOf("正職員");
        if (regularIndex >= 1) valueCol = regularIndex;
      }
      const value = cells[valueCol] ?? cells[1] ?? "";
      if (!rows.has(key)) rows.set(key, value);
    }
  }
  return rows;
};

const hrihaHasKey = (rows: Map<string, string>, needles: readonly string[]): boolean => {
  for (const key of rows.keys()) {
    for (const needle of needles) {
      if (key.indexOf(needle) >= 0) return true;
    }
  }
  return false;
};

const hrihaTitle = (pageHtml: string, url: string): string | null => {
  const area = /<div\b[^>]*class=["'][^"']*\bh1-area\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i.exec(pageHtml)?.[1] ?? pageHtml;
  const h1 = textOf(area, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1) return null;
  const sub = textOf(area, /<span\b[^>]*>([\s\S]*?)<\/span>/i);
  let path = "";
  try { path = new URL(url).pathname; } catch { path = ""; }
  if (path.indexOf("/recruit/doctor/") === 0 || sub === "医師募集") {
    return h1.indexOf("医師") >= 0 ? h1 : `${h1} 医師`;
  }
  const cleanedH1 = h1.replace(/募集要項|募集/gu, "").trim();
  if (cleanedH1 === "新卒" && sub) {
    const cleanedSub = sub.replace(/採用情報|募集/gu, "").trim();
    if (cleanedSub) return `${cleanedSub}（新卒）`;
  }
  return cleanedH1 || h1;
};

const hrihaEmployment = (rows: Map<string, string>, url: string): string | null => {
  const source = rows.get("雇用形態") ?? rows.get("採用形態") ?? rows.get("身分") ?? rows.get("待遇") ?? null;
  if (!source) return null;
  if (source.indexOf("正職員") >= 0) return "正職員";
  const found = employmentFrom(source);
  if (!found) return null;
  let path = "";
  try { path = new URL(url).pathname; } catch { path = ""; }
  if (path.indexOf("/recruit/doctor/") === 0 && found === "常勤") return "正職員";
  return found;
};

const hrihaPayText = (rows: Map<string, string>): string | null => {
  const raw = rows.get("給与") ?? rows.get("待遇") ?? null;
  if (!raw) return null;
  const ascii = toAsciiDigits(raw);
  const annual = /年\s*収\s*[：:]?\s*([0-9][0-9,]*)\s*円(?:\s*([～〜~]))?/u.exec(ascii);
  if (annual?.[1]) return `年収${annual[1]}円${annual[2] ? "〜" : ""}`;
  const monthly = /月\s*給\s*(約)?\s*([0-9][0-9,]*)\s*円(?:\s*([～〜~]))?/u.exec(ascii);
  if (monthly?.[2]) return `月給 ${monthly[1] ?? ""}${monthly[2]}円${monthly[3] ? "〜" : ""}`;
  const baseRange = /基本給\s*[：:]?\s*([0-9][0-9,]*)(円)?\s*[～〜~]\s*([0-9][0-9,]*)\s*円/u.exec(ascii);
  if (baseRange?.[1] && baseRange?.[3]) return `基本給 ${baseRange[1]}${baseRange[2] ?? ""}〜${baseRange[3]}円`;
  const baseSingle = /基本給\s*[：:]?\s*([0-9][0-9,]*)\s*円(?:\s*([～〜~]))?/u.exec(ascii);
  if (baseSingle?.[1]) return `基本給 ${baseSingle[1]}円${baseSingle[2] ? "〜" : ""}`;
  return null;
};

export async function extractHamamatsuRehabHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const queue = hrihaCandidateUrls(html);
  const queued = new Set<string>(queue);
  for (let index = 0; index < queue.length && index < HRIHA_MAX_PAGES; index++) {
    const leafUrl = queue[index]!;
    const pageHtml = await fetchProfessionPage(leafUrl, fetchImpl);
    if (!pageHtml) continue;
    for (const nextUrl of hrihaCandidateUrls(pageHtml)) {
      if (queued.has(nextUrl)) continue;
      queued.add(nextUrl);
      queue.push(nextUrl);
    }
    const mainHtml = hrihaMainHtml(pageHtml);
    if (hrihaExamClosed(mainHtml)) continue;
    const rows = hrihaTableRows(mainHtml);
    if (!hrihaHasKey(rows, HRIHA_POSTING_KEYS) || !hrihaHasKey(rows, HRIHA_DETAIL_KEYS)) continue;
    const title = hrihaTitle(pageHtml, leafUrl);
    if (!title) continue;
    const externalRef = refOf(leafUrl, HRIHA_RECRUIT_URL);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: leafUrl, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: HRIHA_VENUE, venue_address: HRIHA_ADDRESS, lat: null, lng: null,
      organizer_name: HRIHA_ORGANIZER, category: null,
      employment_type: hrihaEmployment(rows, leafUrl),
      apply_deadline: null,
      pay_text: hrihaPayText(rows),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const TOKOHA_RECRUIT_URL = "https://www.tokoha-u.ac.jp/headquarters/rehabilitation/recruit/";
const TOKOHA_ORGANIZER = "学校法人常葉大学";
const TOKOHA_VENUE = "常葉大学リハビリテーション病院";
const TOKOHA_ADDRESS = "静岡県浜松市中央区大山町3805";

interface TokohaBlock { title: string; html: string }

const tokohaBlocks = (html: string): TokohaBlock[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const headingRe = /<h3\b[^>]*>([\s\S]*?)<\/h3>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, title: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const tokohaRow = (blockHtml: string, label: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(blockHtml); match; match = rowRe.exec(blockHtml)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
    if (cells[0] === label) return cells.slice(1).join(" ");
  }
  return null;
};

const tokohaPayText = (value: string | null): string | null => {
  if (!value) return null;
  const match = /(月給|時給|日給|年収)?\s*([0-9][0-9,]*)\s*円(?:\s*[～〜~]\s*([0-9][0-9,]*)\s*円)?/u.exec(toAsciiDigits(value));
  if (!match?.[2]) return null;
  const prefix = match[1] ?? "";
  return match[3] ? `${prefix}${match[2]}円〜${match[3]}円` : `${prefix}${match[2]}円`;
};

export async function extractTokohaRehabilitationHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const baseRef = refOf(TOKOHA_RECRUIT_URL, TOKOHA_RECRUIT_URL);
  for (const block of tokohaBlocks(html)) {
    if (!block.title) continue;
    const employment = tokohaRow(block.html, "雇用形態");
    const pay = tokohaRow(block.html, "給与");
    if (!employment || !pay) continue;
    const externalRef = `${baseRef}#${block.title}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: TOKOHA_RECRUIT_URL, title: block.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: TOKOHA_VENUE, venue_address: TOKOHA_ADDRESS, lat: null, lng: null,
      organizer_name: TOKOHA_ORGANIZER, category: null,
      employment_type: employmentFrom(employment),
      apply_deadline: null,
      pay_text: tokohaPayText(pay),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const ASAYAMA_RECRUIT_URL = "https://asayama-hospital.com/recruit/";
const ASAYAMA_ORGANIZER = "医療法人社団種光会";
const ASAYAMA_VENUE = "朝山病院";
const ASAYAMA_ADDRESS = "静岡県浜松市中央区東三方町476-1";
const ASAYAMA_COMMON_TITLE = "共通事項";

interface AsayamaBlock { title: string; html: string }

const stripHtmlComments = (html: string): string => html.replace(/<!--[\s\S]*?-->/g, "");

const asayamaRow = (tableHtml: string, label: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(tableHtml); match; match = rowRe.exec(tableHtml)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
    if (cells[0] === label) return cells.slice(1).join(" ");
  }
  return null;
};

const asayamaBlocks = (html: string): AsayamaBlock[] => {
  const out: AsayamaBlock[] = [];
  const tableRe = /<table\b[^>]*class=["'][^"']*\btblA\b[^"']*\brecruit\b[^"']*["'][^>]*>([\s\S]*?)<\/table>/gi;
  for (let match = tableRe.exec(html); match; match = tableRe.exec(html)) {
    const tableHtml = match[1]!;
    const title = textOf(tableHtml, /<th\b[^>]*colspan=["']2["'][^>]*>([\s\S]*?)<\/th>/i);
    if (!title || title === ASAYAMA_COMMON_TITLE) continue;
    if (!asayamaRow(tableHtml, "雇用形態")) continue;
    out.push({ title, html: tableHtml });
  }
  return out;
};

export async function extractAsayamaHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const html = stripHtmlComments(body);
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const baseRef = refOf(ASAYAMA_RECRUIT_URL, ASAYAMA_RECRUIT_URL);
  for (const block of asayamaBlocks(html)) {
    const externalRef = `${baseRef}#${block.title}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: ASAYAMA_RECRUIT_URL, title: block.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: ASAYAMA_VENUE, venue_address: ASAYAMA_ADDRESS, lat: null, lng: null,
      organizer_name: ASAYAMA_ORGANIZER, category: null,
      employment_type: employmentFrom(asayamaRow(block.html, "雇用形態")),
      apply_deadline: null,
      pay_text: null,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHINHAMA_RECRUIT_URL = "https://www.shinhama.or.jp/recruit/index.html";
const SHINHAMA_ORGANIZER = "医療法人社団澤記念会";
const SHINHAMA_VENUE = "神経科浜松病院";
const SHINHAMA_ADDRESS = "静岡県浜松市中央区広沢二丁目56番1号";
const SHINHAMA_NEW_GRADUATE = "新卒採用";
const SHINHAMA_EXPERIENCED = "既卒採用";
const SHINHAMA_ENDED = "新卒採用は終了しました";
const SHINHAMA_ON_REQUEST = "必要に応じて";

interface ShinhamaSection { title: string; html: string }

const shinhamaSections = (html: string): ShinhamaSection[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const headingRe = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, title: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const shinhamaHeadingTitles = (html: string): string[] => {
  const out: string[] = [];
  const headingRe = /<h3\b[^>]*>([\s\S]*?)<\/h3>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    const heading = stripTags(match[1]!);
    if (heading.indexOf(SHINHAMA_ENDED) >= 0) break;
    if (heading.indexOf("募集") >= 0) continue;
    const title = heading.replace(/^[①-⑳0-9０-９\s]+/u, "").trim();
    if (title) out.push(title);
  }
  return out;
};

const shinhamaListTitles = (html: string): string[] => {
  const listHtml = /<ul\b[^>]*class=["'][^"']*\bcontents-list-ul\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(html)?.[1] ?? "";
  const out: string[] = [];
  const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  for (let match = itemRe.exec(listHtml); match; match = itemRe.exec(listHtml)) {
    const title = stripTags(match[1]!);
    if (title) out.push(title);
  }
  return out;
};

export async function extractShinhamaHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const baseRef = refOf(SHINHAMA_RECRUIT_URL, SHINHAMA_RECRUIT_URL);
  for (const section of shinhamaSections(body)) {
    let suffix: string;
    let professions: string[];
    if (section.title.indexOf(SHINHAMA_NEW_GRADUATE) === 0) {
      suffix = "新卒";
      professions = shinhamaHeadingTitles(section.html);
    } else if (section.title.indexOf(SHINHAMA_EXPERIENCED) === 0) {
      suffix = "既卒";
      const onRequestAt = section.html.indexOf(SHINHAMA_ON_REQUEST);
      professions = shinhamaListTitles(onRequestAt >= 0 ? section.html.slice(0, onRequestAt) : section.html);
    } else {
      continue;
    }
    for (const profession of professions) {
      const title = `${profession}（${suffix}）`;
      const externalRef = `${baseRef}#${title}`;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      facts.push({
        kind: "job", source_id: sourceId, external_ref: externalRef, url: SHINHAMA_RECRUIT_URL, title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: SHINHAMA_VENUE, venue_address: SHINHAMA_ADDRESS, lat: null, lng: null,
        organizer_name: SHINHAMA_ORGANIZER, category: null,
        employment_type: null, apply_deadline: null, pay_text: null,
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const TENRYU_RECRUIT_URL = "https://tenryu.hosp.go.jp/recruit/";
const TENRYU_ASSISTANT_URL = `${TENRYU_RECRUIT_URL}joblist/assistant/`;
const TENRYU_GUIDELINES_URL = `${TENRYU_RECRUIT_URL}joblist/nurse/guidelines/`;
const TENRYU_OTHERS_URL = `${TENRYU_RECRUIT_URL}joblist/others/`;
const TENRYU_ORGANIZER = "独立行政法人国立病院機構";
const TENRYU_VENUE = "天竜病院";
const TENRYU_ADDRESS = "静岡県浜松市浜名区於呂4201-2";

interface TenryuBlock { title: string; html: string }

const tenryuHeadingBlocks = (html: string): TenryuBlock[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const headingRe = /<h3\b[^>]*>([\s\S]*?)<\/h3>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, title: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const tenryuRowHtml = (html: string, label: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(html); match; match = rowRe.exec(html)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => cell[1]!);
    if (cells.length >= 2 && stripTags(cells[0]!) === label) return cells.slice(1).join(" ");
  }
  return null;
};

const tenryuPageTitle = (html: string): string | null => {
  const title = textOf(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!title) return null;
  const first = title.split("｜")[0]?.trim();
  return first ? first : null;
};

const tenryuHourlyPay = (html: string): string | null => {
  const match = /基本給\s*[（(]\s*時間給\s*[）)]\s*([0-9][0-9,]*)\s*円/u.exec(toAsciiDigits(stripTags(html)));
  return match?.[1] ? `時給${match[1]}円` : null;
};

const tenryuGuidelineTitle = (heading: string): string | null => {
  if (heading.indexOf("希望の方") < 0) return null;
  let qualifier = heading.replace(/希望の方\s*$/u, "").trim();
  qualifier = qualifier.replace(/中途採用/gu, "中途");
  qualifier = qualifier.replace(/非常勤職員として採用/gu, "非常勤");
  return qualifier ? `看護師（${qualifier}）` : null;
};

const tenryuGuidelinePay = (html: string): string | null => {
  const match = /大学卒[^0-9]{0,60}([0-9][0-9,]*)\s*円程度/u.exec(toAsciiDigits(stripTags(html)));
  return match?.[1] ? `基本給${match[1]}円程度〜` : null;
};

const tenryuDeadline = (html: string): string | null => {
  const match = /書類提出期限[\s\S]{0,20}?令和([0-9]+)年([0-9]+)月([0-9]+)日/u.exec(toAsciiDigits(stripTags(html)));
  if (!match?.[1]) return null;
  const month = String(Number(match[2])).padStart(2, "0");
  const day = String(Number(match[3])).padStart(2, "0");
  return `${2018 + Number(match[1])}-${month}-${day}`;
};

const tenryuOthersTitle = (heading: string): string =>
  heading.replace(/[（(][^（()）]*[）)]\s*$/u, "").trim();

const tenryuHasExternalLink = (html: string): boolean => {
  const origin = new URL(TENRYU_RECRUIT_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(html); match; match = linkRe.exec(html)) {
    const href = decodeEntities(match[1]!).replace(/ /g, "%20");
    if (href.indexOf("#") === 0) continue;
    try {
      if (new URL(href, TENRYU_OTHERS_URL).origin !== origin) return true;
    } catch { return true; }
  }
  return false;
};

interface TenryuOthersRow { label: string; html: string; text: string }

const tenryuOthersRows = (html: string): TenryuOthersRow[] => {
  const out: TenryuOthersRow[] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(html); match; match = rowRe.exec(html)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)];
    if (cells.length < 2) continue;
    const label = stripTags(cells[0]![1]!);
    if (!label) continue;
    out.push({ label, html: cells.slice(1).map(cell => cell[1]!).join(" "), text: stripTags(match[1]!) });
  }
  return out;
};

const tenryuOthersEmployment = (heading: string, rows: TenryuOthersRow[]): string | null => {
  for (const row of rows) {
    const employment = employmentFrom(row.label);
    if (employment) return employment;
  }
  return employmentFrom(heading);
};

const tenryuPdfHref = (html: string): string | null => {
  const linkRe = /<a\b[^>]*href=["']([^"']*\.pdf[^"']*)["']/gi;
  const match = linkRe.exec(html);
  return match?.[1] ? decodeEntities(match[1]) : null;
};

const fetchTenryuPdfText = async (url: string, fetchImpl?: FetchImpl): Promise<string | null> => {
  const fetcher: FetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  try {
    const res = await fetcher(url, {
      headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "application/pdf" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await extractPdfText(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return null;
  }
};

const tenryuPdfPay = (text: string | null): string | null => {
  if (!text) return null;
  const match = /基本給\s*[（(]\s*時間給\s*[）)]\s*([0-9][0-9,]*)\s*円/u.exec(toAsciiDigits(text.normalize("NFKC")));
  return match?.[1] ? `時給${match[1]}円` : null;
};

export async function extractTenryuHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string, employment: string | null, pay: string | null, deadline: string | null): void => {
    const externalRef = `${refOf(url, TENRYU_RECRUIT_URL)}#${title}`;
    if (seen.has(externalRef)) return;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: TENRYU_VENUE, venue_address: TENRYU_ADDRESS, lat: null, lng: null,
      organizer_name: TENRYU_ORGANIZER, category: null,
      employment_type: employment, apply_deadline: deadline, pay_text: pay,
      apply_required: true, fetched_at: fetchedAt,
    });
  };
  const assistantHtml = await fetchProfessionPage(TENRYU_ASSISTANT_URL, fetchImpl);
  if (assistantHtml) {
    const title = tenryuPageTitle(assistantHtml);
    if (title) push(TENRYU_ASSISTANT_URL, title, employmentFrom(tenryuRowHtml(assistantHtml, "勤務形態")), tenryuHourlyPay(assistantHtml), null);
  }
  const guidelinesHtml = await fetchProfessionPage(TENRYU_GUIDELINES_URL, fetchImpl);
  if (guidelinesHtml) {
    const basePay = tenryuGuidelinePay(guidelinesHtml);
    for (const block of tenryuHeadingBlocks(guidelinesHtml)) {
      const title = tenryuGuidelineTitle(block.title);
      if (!title) continue;
      const employment = employmentFrom(tenryuRowHtml(block.html, "勤務形態"));
      if (!employment) continue;
      push(TENRYU_GUIDELINES_URL, title, employment, employment === "常勤" ? basePay : null, tenryuDeadline(block.html));
    }
  }
  const othersHtml = await fetchProfessionPage(TENRYU_OTHERS_URL, fetchImpl);
  if (othersHtml) {
    const othersMain = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(othersHtml)?.[1] ?? othersHtml;
    for (const block of tenryuHeadingBlocks(othersMain)) {
      if (tenryuHasExternalLink(block.html)) continue;
      const title = tenryuOthersTitle(block.title);
      if (!title) continue;
      const rows = tenryuOthersRows(block.html);
      const active = rows.filter(row => row.text.indexOf("募集は終了しました") < 0);
      if (rows.length > 0 && active.length === 0) continue;
      const employment = tenryuOthersEmployment(block.title, active);
      if (!employment) continue;
      const href = tenryuPdfHref(block.html);
      const pdfText = href ? await fetchTenryuPdfText(absoluteUrl(href.replace(/ /g, "%20"), TENRYU_OTHERS_URL), fetchImpl) : null;
      push(TENRYU_OTHERS_URL, title, employment, tenryuPdfPay(pdfText), null);
    }
  }
  return facts;
}

const HM_RECRUIT_URL = "https://azumakai.or.jp/%e6%8e%a1%e7%94%a8%e6%83%85%e5%a0%b1";
const HM_ORGANIZER = "医療法人社団あずま会";
const HM_VENUE = "平安の森記念病院";
const HM_ADDRESS = "静岡県浜松市中央区八幡町181";
const HM_FACILITY = "平安の森記念病院";

interface HmBlock { heading: string; html: string }

const hmBlocks = (html: string): HmBlock[] => {
  const positions: Array<{ start: number; heading: string }> = [];
  const headingRe = /<summary\b[^>]*>([\s\S]*?)<\/summary>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, heading: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    heading: position.heading,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const hmTitle = (heading: string): string | null => {
  const facilityAt = heading.indexOf(HM_FACILITY);
  if (facilityAt < 0) return null;
  const afterFacility = heading.slice(facilityAt + HM_FACILITY.length);
  const markerAt = afterFacility.indexOf("の");
  if (markerAt < 0) return null;
  const title = afterFacility.slice(markerAt + 1).replace(/[（(]\s*[0-9０-９]+\s*名\s*[）)]\s*$/u, "").trim();
  return title || null;
};

const hmPayText = (html: string): string | null => {
  const text = toAsciiDigits(stripTags(html));
  const annual = /年俸制\s*([0-9][0-9,]*)\s*円\s*[～〜~]\s*([0-9][0-9,]*)\s*円/u.exec(text);
  if (annual?.[1] && annual[2]) return `年俸制${annual[1]}円〜${annual[2]}円`;
  const night = /([0-9]+)\s*夜勤につき[、,]?\s*([0-9][0-9,]*)\s*円/u.exec(text);
  if (night?.[1] && night[2]) return `${night[1]}夜勤につき${night[2]}円`;
  return null;
};

export async function extractAzumaKaiHeianNoMoriHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const block of hmBlocks(html)) {
    const title = hmTitle(block.heading);
    if (!title) continue;
    const externalRef = `${refOf(HM_RECRUIT_URL, HM_RECRUIT_URL)}#${title}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: HM_RECRUIT_URL, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: HM_VENUE, venue_address: HM_ADDRESS, lat: null, lng: null,
      organizer_name: HM_ORGANIZER, category: null,
      employment_type: employmentFrom(block.heading), apply_deadline: null, pay_text: hmPayText(block.html),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SAKUMA_RECRUIT_URL = "http://www.sakumahp.com/recruitment2.html";
const SAKUMA_ORGANIZER = "浜松市";
const SAKUMA_VENUE = "浜松市国民健康保険佐久間病院";
const SAKUMA_ADDRESS = "静岡県浜松市天竜区佐久間町中部18-5";
const SAKUMA_EMPLOYMENT = "会計年度任用職員";
const SAKUMA_X1_PAY = /X\s*[-－]\s*1\s*[」"']?\s*[：:]\s*([0-9][0-9,]*)\s*円/u;
const SAKUMA_X2_PAY = /X\s*[-－]\s*2\s*[」"']?\s*[：:]\s*([0-9][0-9,]*)\s*円/u;

const sakumaDecodedHref = (href: string): string => {
  try { return decodeURIComponent(href); } catch { return href; }
};

const sakumaPdfHref = (html: string): string | null => {
  const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let match = linkRe.exec(html); match; match = linkRe.exec(html)) {
    const href = decodeEntities(match[1]!);
    const text = stripTags(match[2]!);
    if (sakumaDecodedHref(href).indexOf("募集案内") >= 0 || text.indexOf("募集案内") >= 0) return href;
  }
  return null;
};

const fetchSakumaPageText = async (fetchImpl: FetchImpl): Promise<string | null> => {
  try {
    const res = await fetchImpl(SAKUMA_RECRUIT_URL, {
      headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "text/html" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return new TextDecoder("shift_jis").decode(await res.arrayBuffer()).slice(0, 2_000_000);
  } catch {
    return null;
  }
};

const fetchSakumaPdfText = async (url: string, fetchImpl?: FetchImpl): Promise<string | null> => {
  const fetcher: FetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  try {
    const res = await fetcher(url, {
      headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "application/pdf" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await extractPdfText(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return null;
  }
};

const sakumaPayText = (text: string, pattern: RegExp): string | null => {
  const match = pattern.exec(toAsciiDigits(text.normalize("NFKC")));
  return match?.[1] ? `月額${match[1]}円` : null;
};

export async function extractSakumaHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const page = fetchImpl ? await fetchSakumaPageText(fetchImpl) : body;
  if (!page || page.indexOf("会計年度任用職員") < 0 || page.indexOf("随時募集") < 0) return [];
  const fact = (title: string, payText: string | null): ExtractedFact => ({
    kind: "job", source_id: sourceId, external_ref: `${refOf(SAKUMA_RECRUIT_URL, SAKUMA_RECRUIT_URL)}#${title}`,
    url: SAKUMA_RECRUIT_URL, title,
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: SAKUMA_VENUE, venue_address: SAKUMA_ADDRESS, lat: null, lng: null,
    organizer_name: SAKUMA_ORGANIZER, category: null, employment_type: SAKUMA_EMPLOYMENT,
    apply_deadline: null, pay_text: payText, apply_required: true, fetched_at: fetchedAt,
  });
  const href = sakumaPdfHref(page);
  const pdfUrl = href ? absoluteUrl(href.replace(/ /g, "%20"), SAKUMA_RECRUIT_URL) : null;
  const pdfText = pdfUrl ? await fetchSakumaPdfText(pdfUrl, fetchImpl) : null;
  const x1 = pdfText ? sakumaPayText(pdfText, SAKUMA_X1_PAY) : null;
  const x2 = pdfText ? sakumaPayText(pdfText, SAKUMA_X2_PAY) : null;
  if (x1 && x2) {
    return [
      fact("会計年度任用職員（医療補助業務）", x1),
      fact("会計年度任用職員（データ入力等業務）", x2),
    ];
  }
  return [fact("会計年度任用職員随時募集", null)];
}

const HAMA_MED_HUB_URL = "https://www.hama-med.ac.jp/jobs/index.html";
const HAMA_MED_JOBS_ROOT = "/jobs/";
const HAMA_MED_ORGANIZER = "国立大学法人浜松医科大学";
const HAMA_MED_VENUE = "浜松医科大学医学部附属病院";
const HAMA_MED_ADDRESS = "静岡県浜松市中央区半田山一丁目20番1号";
const HAMA_MED_INACTIVE = ["募集終了", "現在募集はありません"];

interface HamaMedLeafLink { url: string; title: string }

// The university posts every opening on one hub, so attribution follows the
// section headings: only these h3/h4 combinations belong to the hospital.
const hamaMedLeafAllowed = (section: string | null, subsection: string | null, label: string): boolean => {
  if (section === "看護職員募集") return subsection === "看護部" || subsection === "看護部以外";
  if (section === "医療系職員募集") return subsection === "病院";
  if (section === "技術補佐員募集") return label.indexOf("看護部") >= 0;
  if (section === "事務補佐員募集") return label.indexOf("医事課") >= 0;
  return false;
};

const hamaMedLeafUrl = (href: string): string | null => {
  const url = absoluteUrl(decodeEntities(href), HAMA_MED_HUB_URL);
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const path = parsed.pathname;
  if (path.indexOf(HAMA_MED_JOBS_ROOT) !== 0) return null;
  if (path.slice(-5) !== ".html") return null;
  return url;
};

const hamaMedLeafLinks = (hubHtml: string): HamaMedLeafLink[] => {
  const html = hubHtml.replace(/<!--[\s\S]*?-->/g, "");
  const heads: Array<{ level: string; text: string; start: number; end: number }> = [];
  const headingRe = /<h([34])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    heads.push({ level: match[1]!, text: stripTags(match[2]!), start: match.index, end: match.index + match[0].length });
  }
  const out: HamaMedLeafLink[] = [];
  const seen = new Set<string>();
  let section: string | null = null;
  let subsection: string | null = null;
  for (let idx = 0; idx < heads.length; idx++) {
    const head = heads[idx]!;
    if (head.level === "3") {
      section = head.text;
      subsection = null;
    } else {
      subsection = head.text;
    }
    const body = html.slice(head.end, idx + 1 < heads.length ? heads[idx + 1]!.start : html.length);
    const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (let link = linkRe.exec(body); link; link = linkRe.exec(body)) {
      const title = stripTags(link[2]!);
      if (!hamaMedLeafAllowed(section, subsection, title)) continue;
      const url = hamaMedLeafUrl(link[1]!);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push({ url, title });
    }
  }
  return out;
};

// 給与 is the label cell of a two-column table row; its value cell holds the
// pay text. Leaves publish it as plain text, spans, <p> or an inner <div>.
const hamaMedPayRow = (html: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let row = rowRe.exec(html); row; row = rowRe.exec(html)) {
    const cells = [...row[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => stripTags(cell[1]!));
    if (cells.length < 2) continue;
    if (cells[0]!.replace(/\s+/gu, "") !== "給与") continue;
    return cells[1]!;
  }
  return null;
};

const hamaMedPayText = (html: string): string | null => {
  const row = hamaMedPayRow(html);
  if (!row) return null;
  const ascii = toAsciiDigits(row).replace(/，/g, ",");
  const annual = /年俸制\s*[：:]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*万円\s*[（(]\s*月額\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*万円\s*[）)]/u.exec(ascii);
  if (annual?.[1] && annual[2]) return `年俸制${annual[1]}万円（月額${annual[2]}万円）`;
  const range = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(円)?\s*[～〜~]\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*円/u.exec(ascii);
  if (!range?.[1] || !range[3]) return null;
  const prefix = /(時間給|月給)\s*[：:]?\s*$/u.exec(ascii.slice(0, range.index));
  const amount = `${range[1]}${range[2] ?? ""}～${range[3]}円`;
  return prefix?.[1] ? `${prefix[1]}${amount}` : amount;
};

export async function extractHamamatsuUniversityHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const leaf of hamaMedLeafLinks(body)) {
    const pageHtml = await fetchProfessionPage(leaf.url, fetchImpl);
    if (!pageHtml) continue;
    const pageText = stripTags(pageHtml);
    if (HAMA_MED_INACTIVE.some(marker => pageText.indexOf(marker) >= 0)) continue;
    const externalRef = refOf(leaf.url, HAMA_MED_HUB_URL);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: leaf.url, title: leaf.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: HAMA_MED_VENUE, venue_address: HAMA_MED_ADDRESS, lat: null, lng: null,
      organizer_name: HAMA_MED_ORGANIZER, category: null,
      employment_type: null,
      apply_deadline: null,
      pay_text: hamaMedPayText(pageHtml),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const J13_PAY_LABELED = /(初任給|基本給|月給|日給|時給|時間給)\s*[：:]?\s*([0-9][0-9,]*)\s*円\s*([～〜~])?\s*(?:([0-9][0-9,]*)\s*円)?/u;
const J13_PAY_ANNUAL = /(年俸|年収)\s*[：:]?\s*([0-9][0-9,]*)\s*万円\s*([～〜~])?\s*(?:([0-9][0-9,]*)\s*万円)?/u;
const J13_PAY_MAN = /給与\s*[：:]\s*([0-9][0-9,]*)\s*万円/u;
const J13_EMPLOYMENT_LABEL = /(?:身分|雇用形態|勤務形態)\s*[：:]?\s*([^\s、。]{2,24})/u;

const j13PayText = (text: string): string | null => {
  const ascii = toAsciiDigits(text);
  const candidates: Array<{ index: number; value: string }> = [];
  const labeled = J13_PAY_LABELED.exec(ascii);
  if (labeled?.[1] && labeled[2]) {
    const range = labeled[4] ? `${labeled[3] ?? "～"}${labeled[4]}円` : (labeled[3] ?? "");
    candidates.push({ index: labeled.index, value: `${labeled[1]}${labeled[2]}円${range}` });
  }
  const annual = J13_PAY_ANNUAL.exec(ascii);
  if (annual?.[1] && annual[2]) {
    const range = annual[4] ? `${annual[3] ?? "～"}${annual[4]}万円` : (annual[3] ?? "");
    candidates.push({ index: annual.index, value: `${annual[1]}${annual[2]}万円${range}` });
  }
  const man = J13_PAY_MAN.exec(ascii);
  if (man?.[1]) candidates.push({ index: man.index, value: `給与${man[1]}万円` });
  return candidates.sort((left, right) => left.index - right.index)[0]?.value ?? null;
};

const j13Employment = (text: string): string | null => {
  const ascii = toAsciiDigits(text).replace(/[（(]正社員のみ[）)]/gu, "");
  const label = J13_EMPLOYMENT_LABEL.exec(ascii)?.[1];
  return (label ? employmentFrom(label) : null) ?? employmentFrom(ascii);
};

const j13IsoDate = (era: string, year: string, month: string, day: string): string => {
  const base = era === "令和" ? 2018 : era === "平成" ? 1988 : 0;
  const value = base > 0 ? base + Number(year) : Number(year);
  return `${value}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
};

const j13Deadline = (text: string, fetchedAt: string): string | null => {
  const ascii = toAsciiDigits(text);
  const marker = /(?:受付期間|申込期間|応募期間)/u.exec(ascii);
  if (!marker) return null;
  const span = ascii.slice(marker.index, marker.index + 80);
  const dates: string[] = [];
  const eraRe = /(令和|平成)\s*([0-9]+)\s*年\s*([0-9]{1,2})\s*月\s*([0-9]{1,2})\s*日/gu;
  for (let match = eraRe.exec(span); match; match = eraRe.exec(span)) {
    dates.push(j13IsoDate(match[1]!, match[2]!, match[3]!, match[4]!));
  }
  if (dates.length === 0) {
    const westRe = /([0-9]{4})\s*年\s*([0-9]{1,2})\s*月\s*([0-9]{1,2})\s*日/gu;
    for (let match = westRe.exec(span); match; match = westRe.exec(span)) {
      dates.push(`${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`);
    }
  }
  const today = jstToday(fetchedAt);
  return dates.filter(date => date >= today).sort()[0] ?? null;
};

interface J13Section { title: string; html: string }

const j13H2Sections = (html: string): J13Section[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const headingRe = /<h2\b[^>]*>([\s\S]*?)<\/h2>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    positions.push({ start: match.index!, title: stripTags(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: html.slice(position.start, positions[index + 1]?.start ?? html.length),
  }));
};

const j13MainHtml = (pageHtml: string): string => {
  const start = pageHtml.indexOf("<main");
  if (start < 0) return pageHtml;
  const end = pageHtml.indexOf("</main>", start);
  return pageHtml.slice(start, end > start ? end + "</main>".length : undefined);
};

const j13MarkerCount = (text: string, markers: readonly string[]): number => {
  let count = 0;
  for (const marker of markers) {
    if (text.indexOf(marker) >= 0) count++;
  }
  return count;
};

const J13_POSTING_MARKERS = ["職種", "採用予定人員", "募集人数", "採用人員", "受験資格", "申込期間", "試験日", "給与", "勤務形態"];
const J13_LEAF_MARKERS = ["募集", "採用", "応募", "勤務", "給与"];

const SHIZUOKA_CITY_HUB_URL = "https://www.shizuokahospital.jp/recruit/";
const SHIZUOKA_CITY_ORGANIZER = "地方独立行政法人 静岡市立静岡病院";
const SHIZUOKA_CITY_VENUE = "静岡市立静岡病院";
const SHIZUOKA_CITY_ADDRESS = "静岡県静岡市葵区追手町10番93号";

interface ShizuokaCityCategory { url: string; root: string; doctorTitles: boolean; leafNeedsRecruit: boolean }

const SHIZUOKA_CITY_CATEGORIES: ShizuokaCityCategory[] = [
  { url: "https://www.shizuokahospital.jp/recruit/doctor/index.html", root: "/recruit/doctor/", doctorTitles: true, leafNeedsRecruit: false },
  { url: "https://www.shizuokahospital.jp/recruit/pharmacist/index.html", root: "/recruit/pharmacist/", doctorTitles: false, leafNeedsRecruit: false },
  { url: "https://www.shizuokahospital.jp/recruit/co-medical/", root: "/recruit/co-medical/", doctorTitles: false, leafNeedsRecruit: false },
  { url: "https://www.shizuokahospital.jp/recruit/officework/", root: "/recruit/officework/", doctorTitles: false, leafNeedsRecruit: false },
  { url: "https://www.shizuokahospital.jp/nurse/recruit/", root: "/nurse/recruit/", doctorTitles: false, leafNeedsRecruit: true },
];

const shizuokaCityMainHtml = (pageHtml: string): string => {
  const start = pageHtml.indexOf('id="main"');
  if (start < 0) return pageHtml;
  const end = pageHtml.indexOf("Main Contents End", start);
  return pageHtml.slice(start, end > start ? end : undefined);
};

const shizuokaCityCategoriesFromHub = (hubHtml: string): ShizuokaCityCategory[] => {
  const found = new Set<string>();
  const origin = new URL(SHIZUOKA_CITY_HUB_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(hubHtml); match; match = linkRe.exec(hubHtml)) {
    const url = absoluteUrl(decodeEntities(match[1]!), SHIZUOKA_CITY_HUB_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    for (const category of SHIZUOKA_CITY_CATEGORIES) {
      if (parsed.pathname === category.root || parsed.pathname === `${category.root}index.html`) found.add(category.root);
    }
  }
  return SHIZUOKA_CITY_CATEGORIES.filter(category => found.has(category.root));
};

interface J13LeafLink { url: string; title: string }

const shizuokaCityLeafLinks = (mainHtml: string, category: ShizuokaCityCategory): J13LeafLink[] => {
  const out: J13LeafLink[] = [];
  const seen = new Set<string>();
  const origin = new URL(SHIZUOKA_CITY_HUB_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let match = linkRe.exec(mainHtml); match; match = linkRe.exec(mainHtml)) {
    const href = decodeEntities(match[1]!);
    if (href.indexOf("#") === 0) continue;
    const url = absoluteUrl(href, category.url);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    if (parsed.pathname.indexOf(category.root) !== 0) continue;
    if (parsed.pathname === category.root || parsed.pathname === `${category.root}index.html`) continue;
    const title = stripTags(match[2]!);
    if (!title) continue;
    if (category.leafNeedsRecruit && title.indexOf("募集") < 0) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title });
  }
  return out;
};

export async function extractShizuokaCityHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string, externalRef: string, employment: string | null, pay: string | null, deadline: string | null): void => {
    if (!title || seen.has(externalRef)) return;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SHIZUOKA_CITY_VENUE, venue_address: SHIZUOKA_CITY_ADDRESS, lat: null, lng: null,
      organizer_name: SHIZUOKA_CITY_ORGANIZER, category: null,
      employment_type: employment, apply_deadline: deadline, pay_text: pay,
      apply_required: true, fetched_at: fetchedAt,
    });
  };
  for (const category of shizuokaCityCategoriesFromHub(html)) {
    const categoryHtml = await fetchProfessionPage(category.url, fetchImpl);
    if (!categoryHtml) continue;
    const mainHtml = shizuokaCityMainHtml(categoryHtml);
    const baseRef = refOf(category.url, SHIZUOKA_CITY_HUB_URL);
    for (const section of j13H2Sections(mainHtml)) {
      const text = stripTags(section.html);
      if (!section.title || j13MarkerCount(text, J13_POSTING_MARKERS) < 2) continue;
      const title = category.doctorTitles && section.title.indexOf("医師") < 0 ? `${section.title}医師` : section.title;
      push(category.url, title, `${baseRef}#${title}`, j13Employment(text) ?? employmentFrom(title), j13PayText(text), j13Deadline(text, fetchedAt));
    }
    for (const leaf of shizuokaCityLeafLinks(mainHtml, category)) {
      const leafHtml = await fetchProfessionPage(leaf.url, fetchImpl);
      if (!leafHtml) continue;
      const leafText = stripTags(shizuokaCityMainHtml(leafHtml));
      if (j13MarkerCount(leafText, J13_LEAF_MARKERS) === 0) continue;
      push(leaf.url, leaf.title, refOf(leaf.url, SHIZUOKA_CITY_HUB_URL), j13Employment(leafText) ?? employmentFrom(leaf.title), j13PayText(leafText), j13Deadline(leafText, fetchedAt));
    }
  }
  return facts;
}

const SHIZUOKA_RED_CROSS_HUB_URL = "https://www.shizuoka-med.jrc.or.jp/recruitment/";
const SHIZUOKA_RED_CROSS_ORGANIZER = "日本赤十字社";
const SHIZUOKA_RED_CROSS_VENUE = "静岡赤十字病院";
const SHIZUOKA_RED_CROSS_ADDRESS = "静岡県静岡市葵区追手町8番2号";

interface ShizuokaRedCrossCategory { url: string; root: string }

const SHIZUOKA_RED_CROSS_CATEGORIES: ShizuokaRedCrossCategory[] = [
  { url: "https://www.shizuoka-med.jrc.or.jp/recruitment/doctor/", root: "/recruitment/doctor/" },
  { url: "https://www.shizuoka-med.jrc.or.jp/recruitment/nursing/", root: "/recruitment/nursing/" },
  { url: "https://www.shizuoka-med.jrc.or.jp/recruitment/co-medical/", root: "/recruitment/co-medical/" },
];

const SHIZUOKA_RED_CROSS_LEAF_MARKERS = ["募集要項", "募集職種", "応募資格", "給与"];

const shizuokaRedCrossCategoriesFromHub = (hubHtml: string): ShizuokaRedCrossCategory[] => {
  const found = new Set<string>();
  const origin = new URL(SHIZUOKA_RED_CROSS_HUB_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(hubHtml); match; match = linkRe.exec(hubHtml)) {
    const url = absoluteUrl(decodeEntities(match[1]!), SHIZUOKA_RED_CROSS_HUB_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    for (const category of SHIZUOKA_RED_CROSS_CATEGORIES) {
      if (parsed.pathname === category.root) found.add(category.root);
    }
  }
  return SHIZUOKA_RED_CROSS_CATEGORIES.filter(category => found.has(category.root));
};

const shizuokaRedCrossCategoryLeafLinks = (categoryHtml: string, category: ShizuokaRedCrossCategory): J13LeafLink[] => {
  const out: J13LeafLink[] = [];
  const seen = new Set<string>();
  const origin = new URL(SHIZUOKA_RED_CROSS_HUB_URL).origin;
  const blockRe = /<div\b[^>]*class=["'][^"']*\bcontents-navi\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi;
  for (let block = blockRe.exec(categoryHtml); block; block = blockRe.exec(categoryHtml)) {
    const linkRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (let match = linkRe.exec(block[1]!); match; match = linkRe.exec(block[1]!)) {
      const href = decodeEntities(match[1]!);
      if (href.indexOf("#") === 0) continue;
      const url = absoluteUrl(href, category.url);
      let parsed: URL;
      try { parsed = new URL(url); } catch { continue; }
      if (parsed.origin !== origin) continue;
      if (parsed.pathname.indexOf(category.root) !== 0) continue;
      if (parsed.pathname === category.root || parsed.pathname === `${category.root}index.html` || parsed.pathname === `${category.root}requirements/`) continue;
      const title = stripTags(match[2]!);
      if (!title || seen.has(url)) continue;
      seen.add(url);
      out.push({ url, title });
    }
  }
  return out;
};

export async function extractShizuokaRedCrossHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const category of shizuokaRedCrossCategoriesFromHub(html)) {
    const categoryHtml = await fetchProfessionPage(category.url, fetchImpl);
    if (!categoryHtml) continue;
    for (const leaf of shizuokaRedCrossCategoryLeafLinks(categoryHtml, category)) {
      const leafHtml = await fetchProfessionPage(leaf.url, fetchImpl);
      if (!leafHtml) continue;
      const leafText = stripTags(j13MainHtml(leafHtml));
      if (j13MarkerCount(leafText, SHIZUOKA_RED_CROSS_LEAF_MARKERS) === 0) continue;
      const externalRef = refOf(leaf.url, SHIZUOKA_RED_CROSS_HUB_URL);
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      facts.push({
        kind: "job", source_id: sourceId, external_ref: externalRef, url: leaf.url, title: leaf.title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: SHIZUOKA_RED_CROSS_VENUE, venue_address: SHIZUOKA_RED_CROSS_ADDRESS, lat: null, lng: null,
        organizer_name: SHIZUOKA_RED_CROSS_ORGANIZER, category: null,
        employment_type: j13Employment(leafText) ?? employmentFrom(leaf.title),
        apply_deadline: j13Deadline(leafText, fetchedAt),
        pay_text: j13PayText(leafText),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const HATTORI_HUB_URL = "https://www.shinseikai-shizuoka.com/recruit/";
const HATTORI_ORGANIZER = "医療法人社団 進正会";
const HATTORI_VENUE = "服部病院";
const HATTORI_ADDRESS = "静岡県磐田市西貝塚3781-2";

const hattoriLeafUrls = (hubHtml: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  const origin = new URL(HATTORI_HUB_URL).origin;
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(hubHtml); match; match = linkRe.exec(hubHtml)) {
    const url = absoluteUrl(decodeEntities(match[1]!), HATTORI_HUB_URL);
    let parsed: URL;
    try { parsed = new URL(url); } catch { continue; }
    if (parsed.origin !== origin) continue;
    if (parsed.pathname.indexOf("/recruit/") !== 0) continue;
    const segments = parsed.pathname.slice("/recruit/".length).split("/").filter(Boolean);
    if (segments.length !== 1) continue;
    const leafUrl = `${origin}/recruit/${segments[0]}/`;
    if (seen.has(leafUrl)) continue;
    seen.add(leafUrl);
    out.push(leafUrl);
  }
  return out;
};

const hattoriTitle = (pageHtml: string, contentHtml: string): string | null => {
  const heading = headingsOf(contentHtml, "h2").find(item => item.text && item.text !== "エントリーフォーム");
  if (heading) return heading.text;
  const title = textOf(pageHtml, /<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!title) return null;
  const first = title.split("｜")[0]?.trim();
  return first || null;
};

export async function extractShinseikaiHattoriHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const leafUrl of hattoriLeafUrls(html)) {
    const leafHtml = await fetchProfessionPage(leafUrl, fetchImpl);
    if (!leafHtml) continue;
    const pageHtml = stripHtmlComments(leafHtml);
    const mainHtml = j13MainHtml(pageHtml);
    const formAt = mainHtml.indexOf("recruit-entry");
    const sectionStart = formAt > 0 ? mainHtml.lastIndexOf("<section", formAt) : -1;
    const contentHtml = sectionStart > 0 ? mainHtml.slice(0, sectionStart) : mainHtml;
    const title = hattoriTitle(pageHtml, contentHtml);
    if (!title) continue;
    const externalRef = refOf(leafUrl, HATTORI_HUB_URL);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    const text = stripTags(contentHtml);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: leafUrl, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: HATTORI_VENUE, venue_address: HATTORI_ADDRESS, lat: null, lng: null,
      organizer_name: HATTORI_ORGANIZER, category: null,
      employment_type: j13Employment(text) ?? employmentFrom(title),
      apply_deadline: j13Deadline(text, fetchedAt),
      pay_text: j13PayText(text),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHINTOSHI_HUB_URL = "https://www.shintoshi-hosp.com/recruit/";
const SHINTOSHI_ORGANIZER = "新都市病院";
const SHINTOSHI_VENUE = "新都市病院";
const SHINTOSHI_ADDRESS = "静岡県磐田市中泉御殿703番地";

interface ShintoshiPage { url: string; doctor: boolean }

const SHINTOSHI_PAGES: ShintoshiPage[] = [
  { url: "https://www.shintoshi-hosp.com/recruit/doctor/", doctor: true },
  { url: "https://www.shintoshi-hosp.com/recruit/nurs/", doctor: false },
  { url: "https://www.shintoshi-hosp.com/recruit/other/", doctor: false },
];

const shintoshiMainHtml = (pageHtml: string): string => {
  const start = pageHtml.indexOf("<h1");
  if (start < 0) return pageHtml;
  const end = pageHtml.indexOf("</main>", start);
  return pageHtml.slice(start, end > start ? end : undefined);
};

const shintoshiDoctorTitle = (value: string): string => {
  const label = stripTags(value).replace(/^[■□・\s]+/u, "").replace(/医師募集中/gu, "").replace(/\s+/gu, " ").trim();
  const paren = label.search(/[（(]/u);
  const base = paren > 0 ? label.slice(0, paren).trim() : label;
  const suffix = paren > 0 ? label.slice(paren).trim().replace(/^\(/u, "（").replace(/\)$/u, "）") : "";
  return `${base}医師${suffix}`.trim();
};

const shintoshiHeadingTitle = (value: string): string =>
  stripTags(value).replace(/\s*[0-9０-９]+歳[^\s]*$/u, "").trim();

const shintoshiDoctorItems = (mainHtml: string): J13Section[] => {
  const positions: Array<{ start: number; title: string }> = [];
  const itemRe = /<dt\b[^>]*>([\s\S]*?)<\/dt>/gi;
  for (let match = itemRe.exec(mainHtml); match; match = itemRe.exec(mainHtml)) {
    if (match[1]!.indexOf("医師募集中") < 0) continue;
    positions.push({ start: match.index!, title: shintoshiDoctorTitle(match[1]!) });
  }
  return positions.map((position, index) => ({
    title: position.title,
    html: mainHtml.slice(position.start, positions[index + 1]?.start ?? mainHtml.length),
  }));
};

export async function extractShintoshiHospitalJobs(html: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void html;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const push = (pageUrl: string, title: string, text: string): void => {
    if (!title) return;
    const externalRef = `${refOf(pageUrl, SHINTOSHI_HUB_URL)}#${title}`;
    if (seen.has(externalRef)) return;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: pageUrl, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SHINTOSHI_VENUE, venue_address: SHINTOSHI_ADDRESS, lat: null, lng: null,
      organizer_name: SHINTOSHI_ORGANIZER, category: null,
      employment_type: j13Employment(text) ?? employmentFrom(title),
      apply_deadline: j13Deadline(text, fetchedAt),
      pay_text: j13PayText(text),
      apply_required: true, fetched_at: fetchedAt,
    });
  };
  for (const page of SHINTOSHI_PAGES) {
    const pageHtml = await fetchProfessionPage(page.url, fetchImpl);
    if (!pageHtml) continue;
    const mainHtml = shintoshiMainHtml(stripHtmlComments(pageHtml));
    if (page.doctor) {
      for (const item of shintoshiDoctorItems(mainHtml)) push(page.url, item.title, stripTags(item.html));
      continue;
    }
    for (const section of j13H2Sections(mainHtml)) {
      const title = shintoshiHeadingTitle(section.title);
      if (!title) continue;
      push(page.url, title, `${title} ${stripTags(section.html)}`);
    }
  }
  return facts;
}

const IWATA_RECRUIT_URL = "https://www.hospital.iwata.shizuoka.jp/recruit/";
const IWATA_VENUE = "磐田市立総合病院";
const IWATA_ORGANIZER = "磐田市立総合病院";
const IWATA_ADDRESS = "静岡県磐田市大久保512番地3";

const iwataPostingUrl = (href: string, base: string): string | null => {
  const url = absoluteUrl(decodeEntities(href), base);
  try {
    const parsed = new URL(url);
    if (parsed.origin !== new URL(IWATA_RECRUIT_URL).origin) return null;
    let path = parsed.pathname;
    const indexSuffix = "/index.html";
    if (path.slice(-indexSuffix.length) === indexSuffix) path = path.slice(0, -indexSuffix.length);
    const last = path.split("/").pop() ?? "";
    if (last.indexOf(".") < 0 && path.slice(-1) !== "/") path += "/";
    return `${parsed.origin}${path}`;
  } catch {
    return null;
  }
};

const iwataLinks = (html: string, base: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  const linkRe = /<a\b[^>]*href=["']([^"']+)["']/gi;
  for (let match = linkRe.exec(html); match; match = linkRe.exec(html)) {
    const url = iwataPostingUrl(match[1]!, base);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
};

const iwataPostingCandidate = (url: string): boolean => {
  let path: string;
  try { path = new URL(url).pathname; } catch { return false; }
  const root = "/recruit/";
  if (path.indexOf(root) !== 0) return false;
  const parts = path.slice(root.length).split("/").filter(Boolean);
  if (parts.length !== 3) return false;
  if (parts[0] !== "occupation" && parts[0] !== "nurse") return false;
  if (parts[0] === "nurse") return parts[1] === "part-time";
  return parts[1] === "doctor" || parts[1] === "specialized-doctor" || parts[1] === "technician" || parts[1] === "office-worker";
};

const iwataIndexUrls = (rootHtml: string): string[] => {
  const out: string[] = [];
  for (const url of iwataLinks(rootHtml, IWATA_RECRUIT_URL)) {
    let path: string;
    try { path = new URL(url).pathname; } catch { continue; }
    if (path === "/recruit/sitemap.html" || path === "/recruit/news/") out.push(url);
  }
  return out;
};

const iwataPostingTitle = (html: string): string | null => {
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ?? html;
  const heading = textOf(article, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (heading) return heading;
  const pageTitle = textOf(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return pageTitle ? (pageTitle.split("|")[0] ?? "").trim() || null : null;
};

const iwataPayText = (html: string): string | null => {
  const text = toAsciiDigits(stripTags(html));
  const annual = /1年目年収目安\s*([0-9][0-9,]*円)/u.exec(text);
  if (annual?.[1]) return `1年目年収目安${annual[1]}`;
  const reward = /報酬月額\s*([0-9][0-9,]*円(?:\s*[～〜~])?)/u.exec(text);
  if (reward?.[1]) return `報酬月額${reward[1]}`;
  const labeled = /給料\s*[（(]\s*時給\s*[）)]\s*([0-9][0-9,]*)\s*円\s*[～〜~]\s*([0-9][0-9,]*)\s*円/u.exec(text);
  if (labeled?.[1] && labeled[2]) return `時給${labeled[1]}円～${labeled[2]}円`;
  const range = /時給\s*([0-9][0-9,]*)\s*円\s*[～〜~]\s*([0-9][0-9,]*)\s*円/u.exec(text);
  if (range?.[1] && range[2]) return `時給${range[1]}円～${range[2]}円`;
  const hourly = [...text.matchAll(/時給\s*([0-9][0-9,]*)\s*円/gu)].map(match => Number(match[1]!.replace(/,/g, "")));
  if (hourly.length === 0) return null;
  const min = Math.min(...hourly);
  const max = Math.max(...hourly);
  const format = (value: number): string => value.toLocaleString("en-US");
  return min === max ? `時給${format(min)}円` : `時給${format(min)}円～${format(max)}円`;
};

export async function extractIwataMunicipalHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const candidates = new Set<string>();
  for (const url of iwataLinks(body, IWATA_RECRUIT_URL)) {
    if (iwataPostingCandidate(url)) candidates.add(url);
  }
  for (const indexUrl of iwataIndexUrls(body)) {
    const indexHtml = await fetchProfessionPage(indexUrl, fetchImpl);
    if (!indexHtml) continue;
    for (const url of iwataLinks(indexHtml, indexUrl)) {
      if (iwataPostingCandidate(url)) candidates.add(url);
    }
  }
  for (const url of candidates) {
    const pageHtml = await fetchProfessionPage(url, fetchImpl);
    if (!pageHtml) continue;
    const title = iwataPostingTitle(pageHtml);
    if (!title || title.indexOf("404") >= 0 || title === "募集要項") continue;
    const text = stripTags(pageHtml);
    const externalRef = refOf(url, IWATA_RECRUIT_URL);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: IWATA_VENUE, venue_address: IWATA_ADDRESS, lat: null, lng: null,
      organizer_name: IWATA_ORGANIZER, category: null,
      employment_type: employmentFrom(title) ?? employmentFrom(text),
      apply_deadline: null, pay_text: iwataPayText(pageHtml),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHIZUOKAMIND_NEWS_URL = "https://shizuokamind.hosp.go.jp/recruitinfo/news/";
const SHIZUOKAMIND_VENUE = "静岡てんかん・神経医療センター";
const SHIZUOKAMIND_ORGANIZER = "独立行政法人国立病院機構";
const SHIZUOKAMIND_ADDRESS = "静岡県静岡市葵区漆山886";

const shizuokamindPayText = (html: string): string | null => {
  const text = toAsciiDigits(stripTags(html));
  const match = /給与[\s\S]{0,60}?(時給|月給)\s*([0-9][0-9,]*)\s*円/u.exec(text);
  return match?.[1] && match[2] ? `${match[1]}${match[2]}円` : null;
};

export async function extractShizuokamindEpilepsyCenterJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const headings = [...body.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)];
  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index]!;
    const headingHtml = heading[1]!;
    const href = attr(headingHtml, /<a\b[^>]*class=["'][^"']*\bcollapse-header\b[^"']*["'][^>]*href=["']([^"']+)["']/i);
    const title = stripTags(headingHtml);
    if (!href || href.indexOf("#") !== 0 || !title) continue;
    const url = absoluteUrl(href, SHIZUOKAMIND_NEWS_URL);
    const externalRef = refOf(url, SHIZUOKAMIND_NEWS_URL);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    const sectionHtml = body.slice(heading.index! + heading[0].length, headings[index + 1]?.index ?? body.length);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SHIZUOKAMIND_VENUE, venue_address: SHIZUOKAMIND_ADDRESS, lat: null, lng: null,
      organizer_name: SHIZUOKAMIND_ORGANIZER, category: null,
      employment_type: employmentFrom(title), apply_deadline: null, pay_text: shizuokamindPayText(sectionHtml),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const KENSEIKAI_RECRUIT_URL = "https://www.kenseikai.or.jp/shizuoka/s_recruit/";
const KENSEIKAI_VENUE = "静岡アオイ病院";
const KENSEIKAI_ORGANIZER = "医療法人社団健正会";
const KENSEIKAI_ADDRESS = "静岡県静岡市葵区吉津190-1";

const kenseikaiRow = (html: string, label: string): string | null => {
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(html); match; match = rowRe.exec(html)) {
    const cells = [...match[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)];
    if (cells.length < 2) continue;
    if (stripTags(cells[0]![1]!) !== label) continue;
    const value = stripTags(cells[1]![1]!);
    return value || null;
  }
  return null;
};

const kenseikaiPayText = (html: string): string | null => {
  const pay = kenseikaiRow(html, "給与");
  if (!pay) return null;
  const note = pay.indexOf("※");
  const value = (note >= 0 ? pay.slice(0, note) : pay).trim();
  return value || null;
};

const kenseikaiPanels = (html: string): Array<{ id: string; html: string }> => {
  const starts = [...html.matchAll(/<div\b[^>]*id=["']panel([0-9]+)["'][^>]*class=["'][^"']*\bpanel\b[^"']*["'][^>]*>/gi)];
  return starts.map((match, index) => ({
    id: match[1]!,
    html: html.slice(match.index! + match[0].length, starts[index + 1]?.index ?? html.length),
  }));
};

export async function extractKenseikaiShizuokaAoiHospitalJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const baseRef = refOf(KENSEIKAI_RECRUIT_URL, KENSEIKAI_RECRUIT_URL);
  for (const panel of kenseikaiPanels(body)) {
    const title = textOf(panel.html, /<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
    if (!title) continue;
    const externalRef = `${baseRef}#panel${panel.id}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    const category = textOf(panel.html, /<p\b[^>]*class=["'][^"']*\brecruit_cat\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: `${KENSEIKAI_RECRUIT_URL}#panel${panel.id}`, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: KENSEIKAI_VENUE, venue_address: KENSEIKAI_ADDRESS, lat: null, lng: null,
      organizer_name: KENSEIKAI_ORGANIZER, category: null,
      employment_type: employmentFrom(category), apply_deadline: null, pay_text: kenseikaiPayText(panel.html),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const TSUBASA_RECRUIT_URL = "https://www.tsubasa-szok.net/topics/1724.html";
const TSUBASA_VENUE = "重症心身障害児施設つばさ静岡";
const TSUBASA_ORGANIZER = "社会福祉法人 小羊学園";
const TSUBASA_ADDRESS = "静岡県静岡市葵区城北117";
const TSUBASA_EMPLOYMENT: Record<string, string> = {
  "相談員": "常勤",
  "理学療法士": "常勤",
  "業務員（運転手）": "非常勤",
};

const tsubasaTitles = (html: string): string[] => {
  const heading = textOf(html, /<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
  if (!heading) return [];
  const marker = "最新求人情報";
  const at = heading.indexOf(marker);
  if (at < 0) return [];
  return heading.slice(at + marker.length).split("・").map(part => part.replace(/\s+/gu, " ").trim()).filter(Boolean);
};

export async function extractTsubasaShizuokaJobs(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  void fetchImpl;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const baseRef = refOf(TSUBASA_RECRUIT_URL, TSUBASA_RECRUIT_URL);
  for (const title of tsubasaTitles(body)) {
    const externalRef = `${baseRef}#${title}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: TSUBASA_RECRUIT_URL, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: TSUBASA_VENUE, venue_address: TSUBASA_ADDRESS, lat: null, lng: null,
      organizer_name: TSUBASA_ORGANIZER, category: null,
      employment_type: TSUBASA_EMPLOYMENT[title] ?? null, apply_deadline: null, pay_text: null,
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
  "J11-05": { url: MIKATAHARA_RECRUIT_URL, extract: extractSeireiMikataharaHospitalJobs },
  "J11-06": { url: HAMAMATSU_RED_CROSS_URL, extract: extractHamamatsuRedCrossHospitalJobs },
  "J11-07": { url: JUZEN_RECRUIT_URL, extract: extractJuzenMemorialHospitalJobs },
  "J11-08": { url: NISHIYAMA_JOB_URL, extract: extractNishiyamaHospitalJobs },
  "J11-09": { url: HRIHA_RECRUIT_URL, extract: extractHamamatsuRehabHospitalJobs },
  "J11-10": { url: TOKOHA_RECRUIT_URL, extract: extractTokohaRehabilitationHospitalJobs },
  "J11-11": { url: ASAYAMA_RECRUIT_URL, extract: extractAsayamaHospitalJobs },
  "J11-12": { url: SHINHAMA_RECRUIT_URL, extract: extractShinhamaHospitalJobs },
  "J11-13": { url: TENRYU_RECRUIT_URL, extract: extractTenryuHospitalJobs },
  "J11-14": { url: HM_RECRUIT_URL, extract: extractAzumaKaiHeianNoMoriHospitalJobs },
  "J11-15": { url: SAKUMA_RECRUIT_URL, extract: extractSakumaHospitalJobs },
  "J11-16": { url: HAMA_MED_HUB_URL, extract: extractHamamatsuUniversityHospitalJobs },
  "J13-01": { url: SHIZUOKA_CITY_HUB_URL, extract: extractShizuokaCityHospitalJobs },
  "J13-02": { url: SHIZUOKA_RED_CROSS_HUB_URL, extract: extractShizuokaRedCrossHospitalJobs },
  "J13-03": { url: HATTORI_HUB_URL, extract: extractShinseikaiHattoriHospitalJobs },
  "J13-04": { url: SHINTOSHI_HUB_URL, extract: extractShintoshiHospitalJobs },
  "J13-05": { url: IWATA_RECRUIT_URL, extract: extractIwataMunicipalHospitalJobs },
  "J13-06": { url: SHIZUOKAMIND_NEWS_URL, extract: extractShizuokamindEpilepsyCenterJobs },
  "J13-07": { url: KENSEIKAI_RECRUIT_URL, extract: extractKenseikaiShizuokaAoiHospitalJobs },
  "J13-08": { url: TSUBASA_RECRUIT_URL, extract: extractTsubasaShizuokaJobs },
};
