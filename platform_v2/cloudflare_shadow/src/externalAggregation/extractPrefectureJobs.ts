import type { SourceAdapter } from "./sourceAdapters";
import type { ExtractedFact } from "./types";
import { clean, decodeEntities } from "./util";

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
const isoDate = (year: number, month: string, day: string): string => `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;

// A deadline is only read when the page labels a date as 締切/期限, so publication
// dates and "採用日" dates in the same listing are not mistaken for deadlines.
const deadlineFrom = (text: string | null): string | null => {
  if (!text) return null;
  const normalized = toAsciiDigits(text);
  const label = /(?:応募\s*)?(?:締切|締め切|期限)/u.exec(normalized);
  if (!label) return null;
  const window = normalized.slice(label.index, label.index + 60);
  const reiwa = /令和\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(window);
  if (reiwa) return isoDate(2018 + Number(reiwa[1]!), reiwa[2]!, reiwa[3]!);
  const gregorian = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(window);
  if (gregorian) return isoDate(Number(gregorian[1]!), gregorian[2]!, gregorian[3]!);
  return null;
};

const EMPLOYMENT = /(会計年度任用職員|正社員|正職員|正規職員|臨時職員|嘱託職員|契約職員|契約社員|非常勤|常勤|パートタイム|パート|アルバイト)/u;
const employmentFrom = (text: string | null): string | null => {
  if (!text) return null;
  return EMPLOYMENT.exec(toAsciiDigits(text))?.[1] ?? null;
};

const payFrom = (text: string | null): string | null => {
  if (!text) return null;
  const m = /(?:給与|給料|月給|時給|日給|年収|報酬)[^。]{0,30}?(\d[\d,.]*)\s*円/u.exec(toAsciiDigits(text));
  return m ? clean(m[0], 120) : null;
};

const SUZUYO_LISTING_URL = "https://www.suzuyo.co.jp/recruit/mid-career/guideline/";
const SUZUYO_EMPLOYER = "鈴与株式会社";
const SUZUYO_CITY = "静岡県静岡市";

export async function extractSuzuyoJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const groups = html.split(/<section\b[^>]*class=["'][^"']*mcg-Section_Group[^"']*["'][^>]*>/i).slice(1);
  for (const group of groups) {
    const category = textOf(group, /<h3\b[^>]*class=["'][^"']*mcg-Section_Group_Name[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
    const list = /<ul\b[^>]*class=["'][^"']*mcg-Section_List[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(group)?.[1];
    if (!category || !list) continue;
    const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    for (let m = itemRe.exec(list); m; m = itemRe.exec(list)) {
      const item = m[1]!;
      const href = attr(item, /<a\b[^>]*href=["']([^"']+)["']/i);
      const title = textOf(item, /<a\b[^>]*href=["'][^"']+["'][^>]*>([\s\S]*?)<\/a>/i);
      if (!href || !title) continue;
      const url = absoluteUrl(href, SUZUYO_LISTING_URL);
      const ref = refOf(url, SUZUYO_LISTING_URL);
      if (seen.has(ref)) continue;
      seen.add(ref);
      const text = stripTags(item);
      facts.push({
        kind: "job", source_id: sourceId, external_ref: ref, url, title,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: SUZUYO_EMPLOYER, venue_address: SUZUYO_CITY, lat: null, lng: null,
        organizer_name: SUZUYO_EMPLOYER, category, employment_type: employmentFrom(text),
        apply_deadline: deadlineFrom(text), pay_text: payFrom(text),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const SHIMADA_MEDICAL_CENTER_URL = "https://www.shimada-hp.shizuoka.jp/news-cont/news-recruit/";
const SHIMADA_EMPLOYER = "島田市立総合医療センター";
const SHIMADA_CITY = "静岡県島田市";

// The listing mixes recruitment notices with results, appointments and staff
// interviews. Only titles calling for applicants (募集, not 終了) are openings.
const isShimadaRecruitment = (title: string): boolean =>
  /募集/u.test(title) && !/(?:募集|受付)\s*終了/u.test(title) && !/試験結果|内定者|更新しました/u.test(title);

export async function extractShimadaMedicalCenterJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const articleRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  for (let m = articleRe.exec(html); m; m = articleRe.exec(html)) {
    const chunk = m[1]!;
    const href = attr(chunk, /<h2\b[^>]*>\s*<a\b[^>]*href=["']([^"']+)["']/i);
    const title = textOf(chunk, /<h2\b[^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i);
    if (!href || !title || !isShimadaRecruitment(title)) continue;
    const url = absoluteUrl(href, SHIMADA_MEDICAL_CENTER_URL);
    const ref = refOf(url, SHIMADA_MEDICAL_CENTER_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    const text = stripTags(chunk);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SHIMADA_EMPLOYER, venue_address: SHIMADA_CITY, lat: null, lng: null,
      organizer_name: SHIMADA_EMPLOYER, category: null, employment_type: employmentFrom(title),
      apply_deadline: deadlineFrom(text), pay_text: payFrom(text),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHIZUOKA_RED_CROSS_URL = "https://www.shizuoka-med.jrc.or.jp/recruitment/";
const SHIZUOKA_RED_CROSS_EMPLOYER = "日本赤十字社 静岡赤十字病院";
const SHIZUOKA_CITY = "静岡県静岡市";

const isRedCrossRecruitment = (title: string): boolean =>
  /募集|採用|求人/u.test(title) && !/先輩|声|メッセージ|インタビュー|更新しました|内定者|試験結果|受付終了|募集終了|終了しました/u.test(title);

interface RedCrossCandidate { href: string; title: string; category: string | null }

function redCrossNews(html: string): RedCrossCandidate[] {
  const out: RedCrossCandidate[] = [];
  const list = /<ul\b[^>]*class=["'][^"']*newsList[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(html)?.[1];
  if (!list) return out;
  const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  for (let m = itemRe.exec(list); m; m = itemRe.exec(list)) {
    const chunk = m[1]!;
    const href = attr(chunk, /<div\b[^>]*class=["'][^"']*boxText02[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i);
    const title = textOf(chunk, /<div\b[^>]*class=["'][^"']*boxText02[^"']*["'][^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const category = textOf(chunk, /<p\b[^>]*class=["'][^"']*cate[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    if (href && title) out.push({ href, title, category });
  }
  return out;
}

function redCrossPickups(html: string): RedCrossCandidate[] {
  const out: RedCrossCandidate[] = [];
  for (const chunk of html.split(/<div\b[^>]*class=["'][^"']*articleBox[^"']*["'][^>]*>/i).slice(1)) {
    const href = attr(chunk, /<a\b[^>]*href=["']([^"']+)["']/i);
    const title = textOf(chunk, /<div\b[^>]*class=["'][^"']*textBox[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (href && href !== "#" && title) out.push({ href, title, category: null });
  }
  return out;
}

export async function extractShizuokaRedCrossJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const candidate of [...redCrossNews(html), ...redCrossPickups(html)]) {
    if (!isRedCrossRecruitment(candidate.title)) continue;
    const url = absoluteUrl(candidate.href, SHIZUOKA_RED_CROSS_URL);
    const ref = refOf(url, SHIZUOKA_RED_CROSS_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: candidate.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "静岡赤十字病院", venue_address: SHIZUOKA_CITY, lat: null, lng: null,
      organizer_name: SHIZUOKA_RED_CROSS_EMPLOYER, category: candidate.category,
      employment_type: employmentFrom(candidate.title),
      apply_deadline: deadlineFrom(candidate.title), pay_text: payFrom(candidate.title),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHIZUOKA_CITY_HOSPITAL_URL = "https://www.shizuokahospital.jp/recruit/";
const SHIZUOKA_CITY_HOSPITAL_EMPLOYER = "静岡市立静岡病院";
const SHIZUOKA_CITY_HOSPITAL_CITY = "静岡県静岡市";

interface CityHospitalOpening { href: string; title: string; text: string }

// The recruit page republishes each opening in its news list. Several openings
// share one job-type page, so a title fragment is added to the ref only when
// the posting URL alone cannot tell them apart.
function shizuokaCityHospitalOpenings(html: string): CityHospitalOpening[] {
  const out: CityHospitalOpening[] = [];
  const list = /<div\b[^>]*class=["'][^"']*news-list[^"']*["'][^>]*>([\s\S]*?)<!--\s*\/\/news-list/i.exec(html)?.[1] ?? html;
  const itemRe = /<dl\b[^>]*>([\s\S]*?)<\/dl>/gi;
  for (let m = itemRe.exec(list); m; m = itemRe.exec(list)) {
    const chunk = m[1]!;
    const href = attr(chunk, /<dd\b[^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i);
    const title = textOf(chunk, /<dd\b[^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
    if (!href || !title) continue;
    if (!/募集/u.test(title) || /(?:募集|受付)\s*終了|終了しました/u.test(title)) continue;
    out.push({ href, title, text: stripTags(chunk) });
  }
  return out;
}

export async function extractShizuokaCityHospitalJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const openings = shizuokaCityHospitalOpenings(html);
  const paths = openings.map((opening) => refOf(opening.href, SHIZUOKA_CITY_HOSPITAL_URL));
  const counts = new Map<string, number>();
  for (const path of paths) counts.set(path, (counts.get(path) ?? 0) + 1);
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < openings.length; i += 1) {
    const opening = openings[i]!;
    const path = paths[i]!;
    const url = absoluteUrl(opening.href, SHIZUOKA_CITY_HOSPITAL_URL);
    const ref = (counts.get(path) ?? 0) > 1 ? `${path}#${opening.title}` : path;
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: opening.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: SHIZUOKA_CITY_HOSPITAL_EMPLOYER, venue_address: SHIZUOKA_CITY_HOSPITAL_CITY, lat: null, lng: null,
      organizer_name: SHIZUOKA_CITY_HOSPITAL_EMPLOYER, category: null,
      employment_type: employmentFrom(opening.title),
      apply_deadline: deadlineFrom(opening.text), pay_text: payFrom(opening.text),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const IWATA_CITY_HOSPITAL_URL = "https://www.hospital.iwata.shizuoka.jp/recruit/occupation/";
const IWATA_CITY_HOSPITAL_EMPLOYER = "磐田市立総合病院";
const IWATA_CITY_HOSPITAL_CITY = "静岡県磐田市";

// The 職種一覧 page groups each job type under a junction-h2 heading. Sub-lists
// under a heading are the same job type, so only the headings become postings.
export async function extractIwataCityHospitalJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const headingRe = /<h2\b[^>]*class=["'][^"']*junction-h2[^"']*["'][^>]*>([\s\S]*?)<\/h2>/gi;
  for (let m = headingRe.exec(html); m; m = headingRe.exec(html)) {
    const chunk = m[1]!;
    const href = attr(chunk, /<a\b[^>]*href=["']([^"']+)["']/i);
    const title = textOf(chunk, /<a\b[^>]*>([\s\S]*?)<\/a>/i);
    if (!href || !title) continue;
    const url = absoluteUrl(href, IWATA_CITY_HOSPITAL_URL);
    const ref = refOf(url, IWATA_CITY_HOSPITAL_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: IWATA_CITY_HOSPITAL_EMPLOYER, venue_address: IWATA_CITY_HOSPITAL_CITY, lat: null, lng: null,
      organizer_name: IWATA_CITY_HOSPITAL_EMPLOYER, category: null,
      employment_type: employmentFrom(title), apply_deadline: null, pay_text: null,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

export const PREFECTURE_SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  "J10-01": { url: SUZUYO_LISTING_URL, extract: extractSuzuyoJobs },
  "J10-02": { url: SHIMADA_MEDICAL_CENTER_URL, extract: extractShimadaMedicalCenterJobs },
  "J10-03": { url: SHIZUOKA_RED_CROSS_URL, extract: extractShizuokaRedCrossJobs },
  "J10-04": { url: SHIZUOKA_CITY_HOSPITAL_URL, extract: extractShizuokaCityHospitalJobs },
  "J10-05": { url: IWATA_CITY_HOSPITAL_URL, extract: extractIwataCityHospitalJobs },
};
