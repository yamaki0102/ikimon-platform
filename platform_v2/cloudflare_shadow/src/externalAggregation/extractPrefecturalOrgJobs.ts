import type { SourceAdapter } from "./sourceAdapters";
import type { ExtractedFact } from "./types";
import type { FetchImpl } from "./fetchSource";
import { EXTERNAL_FETCH_UA } from "./fetchSource";
import { decodeEntities } from "./util";

const stripTags = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const refOf = (href: string, base: string): string => {
  try {
    const url = new URL(href, base);
    return `${url.pathname}${url.hash}`;
  } catch { return href; }
};
const textOf = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? stripTags(m[1]) : null;
};

const toAsciiDigits = (text: string): string => text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
const isoDate = (year: number, month: string, day: string): string => `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;

// A deadline is only read from text that labels a date as 締切/期限, so the
// 採用日 or 試験日 dates elsewhere on the page cannot become a deadline. Both
// 「YYYY年M月D日」 and 「M月D日」 (current JST year) are accepted.
const deadlineFrom = (text: string, fetchedAt: string): string | null => {
  const normalized = toAsciiDigits(text);
  const label = /(?:応募\s*)?(?:締切|締め切|期限)/u.exec(normalized);
  if (!label) return null;
  const window = normalized.slice(label.index, label.index + 80);
  const reiwa = /令和\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(window);
  if (reiwa) return isoDate(2018 + Number(reiwa[1]!), reiwa[2]!, reiwa[3]!);
  const gregorian = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(window);
  if (gregorian) return isoDate(Number(gregorian[1]!), gregorian[2]!, gregorian[3]!);
  const monthDay = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(window);
  if (monthDay) return isoDate(Number(jstToday(fetchedAt).slice(0, 4)), monthDay[1]!, monthDay[2]!);
  return null;
};

const PHO_OPERATOR = "地方独立行政法人静岡県立病院機構";
const PHO_ADDRESS = "静岡県静岡市葵区";
const KODOMO_VENUE = "静岡県立こども病院";
const KOKORO_VENUE = "静岡県立こころの医療センター";

export const PHO_KODOMO_DOCTOR_URL = "https://www.shizuoka-pho.jp/doctor/kodomo/";
export const PHO_KOKORO_DOCTOR_URL = "https://www.shizuoka-pho.jp/doctor/kokoro/";
export const PHO_KODOMO_FELLOW_2027_URL = "https://www.shizuoka-pho.jp/fellow/kodomo/2027/";

interface RequirementRow { label: string; value: string }

const requirementRows = (tableHtml: string): RequirementRow[] => {
  const out: RequirementRow[] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let m = rowRe.exec(tableHtml); m; m = rowRe.exec(tableHtml)) {
    const row = m[1]!;
    const label = textOf(row, /<th\b[^>]*>([\s\S]*?)<\/th>/i);
    const value = textOf(row, /<td\b[^>]*>([\s\S]*?)<\/td>/i);
    if (label && value) out.push({ label, value });
  }
  return out;
};

const REQUIREMENT_LABELS = /募集区分|募集人員|募集人数|募集期間|勤務形態|雇用形態|身分|待遇|応募資格|採用基準/u;

const requirementTables = (html: string): string[] => {
  const out: string[] = [];
  const tableRe = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  for (let m = tableRe.exec(html); m; m = tableRe.exec(html)) {
    const table = m[0]!;
    const labels = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(hit => stripTags(hit[1]!));
    if (labels.some(label => REQUIREMENT_LABELS.test(label))) out.push(table);
  }
  return out;
};

const EMPLOYMENT_LABEL_ROW = /募集区分|勤務形態|雇用形態|身分|雇用/u;

// The published employment label is kept as written ("常勤医師", "常勤および
// 非常勤", "有期雇用職員") instead of collapsing to one token.
const EMPLOYMENT_PHRASES: Array<{ re: RegExp; label: string }> = [
  { re: /有期雇用職員/u, label: "有期雇用職員" },
  { re: /常勤および非常勤/u, label: "常勤および非常勤" },
  { re: /非常勤医師/u, label: "非常勤医師" },
  { re: /常勤医師/u, label: "常勤医師" },
  { re: /常勤職員/u, label: "常勤職員" },
  { re: /非常勤職員/u, label: "非常勤職員" },
  { re: /常勤/u, label: "常勤" },
  { re: /非常勤/u, label: "非常勤" },
];

const employmentPhrase = (text: string): string | null =>
  EMPLOYMENT_PHRASES.find(entry => entry.re.test(text))?.label ?? null;

// Only the 募集区分/身分/勤務形態 rows state the employment type. A leaf that
// does not publish one (e.g. "地方独立行政法人…の規定による") stays null.
const employmentFromRows = (rows: RequirementRow[]): string | null => {
  for (const row of rows) {
    if (!EMPLOYMENT_LABEL_ROW.test(row.label)) continue;
    const label = employmentPhrase(row.value);
    if (label) return label;
  }
  return null;
};

async function fetchPage(url: string, fetchImpl?: FetchImpl): Promise<string | null> {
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

interface KodomoDoctorLeaf {
  path: string;
  titles: string[];
  // Fixed when the leaf announces the employment type outside the row the
  // shared parser reads (待遇), or when the title itself names it.
  employment?: string;
}

// Fixed leaf registry: the top page is only the adapter URL and is never
// crawled. picu publishes two requirement tables (正規 / 有期), so it carries
// two titles while every other leaf carries one.
const KODOMO_DOCTOR_LEAVES: KodomoDoctorLeaf[] = [
  { path: "neurosurgery/", titles: ["脳神経外科 医師"] },
  { path: "newborn/", titles: ["新生児科 医師"] },
  { path: "general/", titles: ["総合診療科 小児科医"] },
  { path: "emergency/", titles: ["小児救急センター 小児科医・救急医"] },
  { path: "anesthesiology/", titles: ["麻酔科 医師"] },
  { path: "picu/", titles: ["集中治療科 医師（正規）", "集中治療科 医師（有期）"] },
  { path: "obstetrics/", titles: ["周産期センター 産科医"] },
  { path: "cardiovascular/", titles: ["心臓血管外科 医師（レジデント）"], employment: "有期雇用職員" },
  { path: "oncology/", titles: ["血液腫瘍科 医師"] },
  { path: "plastic-surgery/", titles: ["形成外科 医師（フェロー）"], employment: "有期雇用職員" },
  { path: "cardiology/", titles: ["循環器フェローシッププログラム"], employment: "有期雇用職員" },
];

const leafUrl = (path: string): string => new URL(path, PHO_KODOMO_DOCTOR_URL).toString();

const kodomoDoctorFact = (
  leafUrlValue: string,
  title: string,
  employment: string | null,
  sourceId: string,
  fetchedAt: string,
  externalRef: string,
): ExtractedFact => ({
  kind: "job", source_id: sourceId, external_ref: externalRef, url: leafUrlValue, title,
  starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
  venue_name: KODOMO_VENUE, venue_address: PHO_ADDRESS, lat: null, lng: null,
  organizer_name: PHO_OPERATOR, category: null, employment_type: employment,
  apply_deadline: null, pay_text: null, apply_required: true, fetched_at: fetchedAt,
});

interface KodomoCandidate { url: string; title: string; employment: string | null; baseRef: string }

// J12-01 — the 11 Kodomo doctor leaves. Employment is read from each leaf's
// 募集区分/身分 rows; the leaves quote no pay and accept applications 随時, so
// pay_text and apply_deadline stay null.
export async function extractShizuokaPhoKodomoDoctorJobs(
  _html: string,
  sourceId: string,
  fetchedAt: string,
  fetchImpl?: FetchImpl,
): Promise<ExtractedFact[]> {
  const candidates: KodomoCandidate[] = [];
  for (const leaf of KODOMO_DOCTOR_LEAVES) {
    const url = leafUrl(leaf.path);
    const pageHtml = await fetchPage(url, fetchImpl);
    if (!pageHtml) continue;
    const tables = requirementTables(pageHtml);
    for (let i = 0; i < leaf.titles.length; i += 1) {
      const title = leaf.titles[i];
      if (!title) continue;
      const table = tables[i] ?? tables[0];
      const employment = leaf.employment ?? (table ? employmentFromRows(requirementRows(table)) : null);
      candidates.push({ url, title, employment, baseRef: refOf(url, PHO_KODOMO_DOCTOR_URL) });
    }
  }
  const counts = new Map<string, number>();
  for (const candidate of candidates) counts.set(candidate.baseRef, (counts.get(candidate.baseRef) ?? 0) + 1);
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const externalRef = (counts.get(candidate.baseRef) ?? 0) > 1 ? `${candidate.baseRef}#${candidate.title}` : candidate.baseRef;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push(kodomoDoctorFact(candidate.url, candidate.title, candidate.employment, sourceId, fetchedAt, externalRef));
  }
  return facts;
}

// J12-02 — the Kokoro doctor page publishes one posting in its 募集概要 table.
// The employment label is the 勤務形態 cell when present, otherwise the fixed
// 常勤職員（有期）; the page quotes no pay and no deadline.
const KOKORO_EMPLOYMENT_FALLBACK = "常勤職員（有期）";

const kokoroEmployment = (html: string): string => {
  const table = requirementTables(html)[0];
  if (!table) return KOKORO_EMPLOYMENT_FALLBACK;
  const row = requirementRows(table).find(entry => /勤務形態|雇用形態|身分/u.test(entry.label));
  return row && row.value ? row.value.slice(0, 40) : KOKORO_EMPLOYMENT_FALLBACK;
};

export async function extractShizuokaPhoKokoroDoctorJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  return [{
    kind: "job", source_id: sourceId,
    external_ref: refOf(PHO_KOKORO_DOCTOR_URL, PHO_KOKORO_DOCTOR_URL),
    url: PHO_KOKORO_DOCTOR_URL, title: "精神科 医師",
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: KOKORO_VENUE, venue_address: PHO_ADDRESS, lat: null, lng: null,
    organizer_name: PHO_OPERATOR, category: null,
    employment_type: kokoroEmployment(html),
    apply_deadline: null, pay_text: null, apply_required: true, fetched_at: fetchedAt,
  }];
}

// J12-03 — the 2027 Kodomo fellow page announces one 小児科専攻医 2次募集
// block. Its 応募書類締切 row supplies the only deadline; pay is not stated in
// the page's own recruitment block, so it stays null.
const FELLOW_2027_TITLE = "小児科専攻医（2次募集）";

export async function extractShizuokaPhoKodomoFellow2027Jobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  return [{
    kind: "job", source_id: sourceId,
    external_ref: refOf(PHO_KODOMO_FELLOW_2027_URL, PHO_KODOMO_FELLOW_2027_URL),
    url: PHO_KODOMO_FELLOW_2027_URL, title: FELLOW_2027_TITLE,
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: KODOMO_VENUE, venue_address: PHO_ADDRESS, lat: null, lng: null,
    organizer_name: PHO_OPERATOR, category: null,
    employment_type: null,
    apply_deadline: deadlineFrom(stripTags(html), fetchedAt),
    pay_text: null, apply_required: true, fetched_at: fetchedAt,
  }];
}

export const PHO_SOGO_FIXED_TERM_URL = "https://www.shizuoka-pho.jp/fixed-term-employee/sogo/";
export const PHO_KODOMO_FIXED_TERM_URL = "https://www.shizuoka-pho.jp/fixed-term-employee/kodomo/";
export const PHO_KODOMO_NURSING_FIXED_TERM_URL = "https://www.shizuoka-pho.jp/kodomo-nursing/fixed-term-employee/";
export const PHO_KOKORO_FIXED_TERM_URL = "https://www.shizuoka-pho.jp/fixed-term-employee/kokoro/";
const SOGO_VENUE = "静岡県立総合病院";
const PHO_FIXED_TERM_EMPLOYMENT = "有期雇用職員";

interface PhoHtmlSection { id: string; heading: string; html: string }

const phoSections = (html: string): PhoHtmlSection[] => {
  const matches = [...html.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi)];
  const out: PhoHtmlSection[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!;
    const heading = stripTags(match[2] ?? "");
    if (!heading) continue;
    const id = /\bid\s*=\s*["']([^"']+)["']/i.exec(match[1] ?? "")?.[1] ?? "";
    const start = (match.index ?? 0) + match[0].length;
    const next = matches[i + 1];
    const end = next?.index ?? html.length;
    out.push({ id, heading, html: html.slice(start, end) });
  }
  return out;
};

const phoSection = (sections: PhoHtmlSection[], heading: string): PhoHtmlSection | null =>
  sections.find(section => section.heading === heading)
  ?? sections.find(section => section.heading.indexOf(heading) === 0)
  ?? sections.find(section => section.heading.indexOf(heading) >= 0)
  ?? null;

const phoRowValue = (html: string, label: RegExp): string | null => {
  const row = requirementRows(html).find(entry => label.test(entry.label));
  return row?.value ?? null;
};

const WAGE_TEXT = /(?:早朝|基本)?時給\s*[0-9０-９][0-9０-９,，]*\s*円(?:\s*[～〜~\-－]\s*[0-9０-９][0-9０-９,，]*\s*円)?/gu;
const YEN_AMOUNT = /[0-9０-９][0-9０-９,，]*\s*円(?:\s*[～〜~\-－]\s*[0-9０-９][0-9０-９,，]*\s*円)?/u;

const phoPayText = (html: string): string | null => {
  const row = requirementRows(html).find(entry => /給与|時給/u.test(entry.label));
  if (!row) return null;
  if (row.label.indexOf("時給") >= 0 && row.value.indexOf("時給") < 0) {
    const amount = YEN_AMOUNT.exec(row.value)?.[0];
    return amount ? `時給${amount.replace(/\s+/g, " ").trim()}` : null;
  }
  const wages = [...row.value.matchAll(WAGE_TEXT)].map(match => match[0].replace(/\s+/g, " ").trim());
  return wages.length > 0 ? wages.join("／") : null;
};

const phoAnchorUrl = (base: string, section: PhoHtmlSection, index: number, total: number): string => {
  const anchor = section.id !== "" ? section.id : "block";
  return total > 1 ? `${base}#${anchor}-${index + 1}` : `${base}#${anchor}`;
};

interface PhoFixedTermFactInput {
  sourceId: string;
  url: string;
  title: string;
  venue: string;
  payText: string | null;
  fetchedAt: string;
}

const phoFixedTermFact = (input: PhoFixedTermFactInput): ExtractedFact => ({
  kind: "job", source_id: input.sourceId, external_ref: refOf(input.url, input.url), url: input.url, title: input.title,
  starts_at: jstToday(input.fetchedAt), ends_at: null, all_day: true,
  venue_name: input.venue, venue_address: PHO_ADDRESS, lat: null, lng: null,
  organizer_name: PHO_OPERATOR, category: null, employment_type: PHO_FIXED_TERM_EMPLOYMENT,
  apply_deadline: null, pay_text: input.payText, apply_required: true, fetched_at: input.fetchedAt,
});

const splitPostings = (value: string | null): string[] =>
  (value ?? "").split(/[、,]/u).map(text => text.trim()).filter(Boolean);

const SOGO_CLERICAL_TITLES = ["医師事務作業補助", "入院会計", "一般事務職員（障害者雇用）"];
const SOGO_SINGLE_POSTINGS: Array<[string, string]> = [
  ["ナースエイド", "ナースエイド"],
  ["ナースエイド（短時間勤務）", "ナースエイド（短時間勤務）"],
  ["医療技術助手", "医療技術助手"],
  ["給食業務職員", "給食業務職員（調理補助）"],
];

export async function extractShizuokaPhoSogoFixedTermJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const sections = phoSections(html);
  const facts: ExtractedFact[] = [];
  const medical = phoSection(sections, "医療技術者");
  if (medical) {
    const titles = splitPostings(phoRowValue(medical.html, /募集職種/u));
    const payText = phoPayText(medical.html);
    titles.forEach((title, index) => facts.push(phoFixedTermFact({
      sourceId, url: phoAnchorUrl(PHO_SOGO_FIXED_TERM_URL, medical, index, titles.length),
      title, venue: SOGO_VENUE, payText, fetchedAt,
    })));
  }
  const clerical = phoSection(sections, "事務職員");
  if (clerical) {
    const payText = phoPayText(clerical.html);
    SOGO_CLERICAL_TITLES.forEach((title, index) => facts.push(phoFixedTermFact({
      sourceId, url: phoAnchorUrl(PHO_SOGO_FIXED_TERM_URL, clerical, index, SOGO_CLERICAL_TITLES.length),
      title, venue: SOGO_VENUE, payText, fetchedAt,
    })));
  }
  for (const [heading, title] of SOGO_SINGLE_POSTINGS) {
    const section = phoSection(sections, heading);
    if (!section) continue;
    facts.push(phoFixedTermFact({
      sourceId, url: phoAnchorUrl(PHO_SOGO_FIXED_TERM_URL, section, 0, 1),
      title, venue: SOGO_VENUE, payText: phoPayText(section.html), fetchedAt,
    }));
  }
  return facts;
}

const KODOMO_FIXED_TERM_POSTINGS: Array<[string, string]> = [
  ["言語聴覚士", "言語聴覚士"],
  ["心理療法士", "心理療法士"],
  ["医療ソーシャルワーカー", "医療ソーシャルワーカー"],
  ["薬剤助手", "薬剤助手"],
  ["調理スタッフ(調理補助)", "調理スタッフ（調理補助）"],
  ["視能訓練士", "視能訓練士"],
];

export async function extractShizuokaPhoKodomoFixedTermJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
  fetchImpl?: FetchImpl,
): Promise<ExtractedFact[]> {
  const sections = phoSections(html);
  const facts: ExtractedFact[] = [];
  for (const [heading, title] of KODOMO_FIXED_TERM_POSTINGS) {
    const section = phoSection(sections, heading);
    if (!section) continue;
    facts.push(phoFixedTermFact({
      sourceId, url: phoAnchorUrl(PHO_KODOMO_FIXED_TERM_URL, section, 0, 1),
      title, venue: KODOMO_VENUE, payText: phoPayText(section.html), fetchedAt,
    }));
  }
  const nursingHtml = await fetchPage(PHO_KODOMO_NURSING_FIXED_TERM_URL, fetchImpl);
  const nursing = nursingHtml ? phoSection(phoSections(nursingHtml), "看護助手") : null;
  if (nursing) {
    facts.push(phoFixedTermFact({
      sourceId, url: PHO_KODOMO_NURSING_FIXED_TERM_URL,
      title: "看護助手", venue: KODOMO_VENUE, payText: phoPayText(nursing.html), fetchedAt,
    }));
  }
  return facts;
}

const KOKORO_FIXED_TERM_POSTINGS: Array<[string, string]> = [
  ["作業療法士", "作業療法士"],
  ["精神科救急ダイヤル電話対応", "精神科救急ダイヤル電話対応"],
];

export async function extractShizuokaPhoKokoroFixedTermJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const sections = phoSections(html);
  const facts: ExtractedFact[] = [];
  KOKORO_FIXED_TERM_POSTINGS.forEach(([heading, title], index) => {
    const section = phoSection(sections, heading);
    if (!section) return;
    facts.push(phoFixedTermFact({
      sourceId, url: phoAnchorUrl(PHO_KOKORO_FIXED_TERM_URL, section, index, KOKORO_FIXED_TERM_POSTINGS.length),
      title, venue: KOKORO_VENUE, payText: phoPayText(section.html), fetchedAt,
    }));
  });
  return facts;
}

export const PHO_NURSING_MONTHLY_URL = "https://www.shizuoka-pho.jp/nursing/exam-info/r8/";
const PHO_TARGET_HOSPITALS = [SOGO_VENUE, KODOMO_VENUE, KOKORO_VENUE];
const NURSING_MONTHLY_TITLE = "看護師（経験者・月次募集）";

const phoTargetHospitals = (text: string): string[] => {
  const found: string[] = [];
  for (const name of PHO_TARGET_HOSPITALS) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const before = new RegExp(`${escaped}\\s*(?:を|に)\\s*対象`, "u");
    const after = new RegExp(`対象\\s*(?:は|：|:|と(?:する|なる))\\s*${escaped}`, "u");
    if (before.test(text) || after.test(text)) found.push(name);
  }
  return found;
};

const phoReiwaDate = (text: string): string | null => {
  const normalized = toAsciiDigits(text);
  const match = /令和\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(normalized);
  if (!match) return null;
  return isoDate(2018 + Number(match[1]!), match[2]!, match[3]!);
};

const phoNursingDeadlines = (html: string): string[] => {
  const out: string[] = [];
  const tableRe = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  for (let tableMatch = tableRe.exec(html); tableMatch; tableMatch = tableRe.exec(html)) {
    const table = tableMatch[0]!;
    const header = textOf(table, /<tr\b[^>]*>([\s\S]*?)<\/tr>/i);
    if (!header || header.indexOf("募集締切") < 0) continue;
    const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    for (let rowMatch = rowRe.exec(table); rowMatch; rowMatch = rowRe.exec(table)) {
      const cells = [...rowMatch[1]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => stripTags(cell[1]!));
      if (cells.length < 2) continue;
      const deadline = phoReiwaDate(cells[1]!);
      if (deadline) out.push(deadline);
    }
  }
  return out;
};

export async function extractShizuokaPhoNursingMonthlyJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const targets = phoTargetHospitals(stripTags(html));
  const venue = targets.length === 1 ? targets[0]! : null;
  if (!venue) return [];
  const today = jstToday(fetchedAt);
  const deadline = phoNursingDeadlines(html).filter(date => date >= today).sort()[0];
  if (!deadline) return [];
  return [{
    kind: "job", source_id: sourceId,
    external_ref: refOf(PHO_NURSING_MONTHLY_URL, PHO_NURSING_MONTHLY_URL),
    url: PHO_NURSING_MONTHLY_URL, title: NURSING_MONTHLY_TITLE,
    starts_at: today, ends_at: null, all_day: true,
    venue_name: venue, venue_address: PHO_ADDRESS, lat: null, lng: null,
    organizer_name: PHO_OPERATOR, category: null, employment_type: "正規職員",
    apply_deadline: deadline, pay_text: null, apply_required: true, fetched_at: fetchedAt,
  }];
}

export const PHO_CO_MEDICAL_URL = "https://www.shizuoka-pho.jp/co-medical/";
const PHO_CO_MEDICAL_ORIGIN = "https://www.shizuoka-pho.jp";
const PHO_CO_MEDICAL_PREFIX = "/co-medical/";
const PHO_ORG_VENUE = "静岡県立病院機構";
const PHO_ORG_EMPLOYMENT = "正規職員";
const PHO_CLOSED_RECRUITMENT = "募集はございません";

const phoCoMedicalPath = (path: string): string | null => {
  if (path.indexOf(PHO_CO_MEDICAL_PREFIX) !== 0) return null;
  const indexSuffix = "/index.html";
  const withoutIndex = path.slice(-indexSuffix.length) === indexSuffix ? path.slice(0, -indexSuffix.length) : path;
  return withoutIndex.slice(-1) === "/" ? withoutIndex : `${withoutIndex}/`;
};

const phoCoMedicalSegments = (path: string): string[] =>
  path.slice(PHO_CO_MEDICAL_PREFIX.length).split("/").filter(Boolean);

interface PhoCoMedicalLinks { leaves: string[]; professions: string[] }

const phoCoMedicalLinks = (html: string): PhoCoMedicalLinks => {
  const leaves: string[] = [];
  const professions: string[] = [];
  const anchorRe = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  for (let match = anchorRe.exec(html); match; match = anchorRe.exec(html)) {
    try {
      const url = new URL(match[1]!, PHO_CO_MEDICAL_URL);
      if (url.origin !== PHO_CO_MEDICAL_ORIGIN) continue;
      const path = phoCoMedicalPath(url.pathname);
      if (!path) continue;
      const segments = phoCoMedicalSegments(path);
      const target = `${PHO_CO_MEDICAL_ORIGIN}${path}`;
      if (segments.length === 2) leaves.push(target);
      else if (segments.length === 1) professions.push(target);
    } catch {}
  }
  return { leaves, professions };
};

const uniqueUrls = (urls: string[]): string[] => [...new Set(urls)];

const phoLeafHeading = (html: string): string | null => {
  let fallback: string | null = null;
  const headingRe = /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi;
  for (let match = headingRe.exec(html); match; match = headingRe.exec(html)) {
    const text = stripTags(match[1]!);
    if (!text) continue;
    if (text.indexOf("締切") >= 0 || text.indexOf("募集") >= 0) return text;
    if (!fallback) fallback = text;
  }
  return fallback;
};

const phoLeafTitle = (heading: string): string =>
  heading
    .replace(/^(?:\s*【[^】]*】\s*)+/u, "")
    .replace(/(?:募集(?:します)?\s*[！!]{0,2})\s*$/u, "")
    .replace(/\s+/gu, " ")
    .trim();

const phoDateFrom = (text: string): string | null => {
  const normalized = toAsciiDigits(text);
  const reiwa = /令和\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(normalized);
  if (reiwa) return isoDate(2018 + Number(reiwa[1]!), reiwa[2]!, reiwa[3]!);
  const gregorian = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(normalized);
  if (gregorian) return isoDate(Number(gregorian[1]!), gregorian[2]!, gregorian[3]!);
  return null;
};

const phoLeafDeadline = (heading: string, text: string): string | null => {
  if (heading.indexOf("締切") >= 0) {
    const fromHeading = phoDateFrom(heading);
    if (fromHeading) return fromHeading;
  }
  const period = text.indexOf("申込受付期間");
  return period >= 0 ? phoDateFrom(text.slice(period, period + 160)) : null;
};

export async function extractShizuokaPhoCoMedicalJobs(
  html: string,
  sourceId: string,
  fetchedAt: string,
  fetchImpl?: FetchImpl,
): Promise<ExtractedFact[]> {
  const indexLinks = phoCoMedicalLinks(html);
  const leafUrls = new Set(indexLinks.leaves);
  for (const professionUrl of uniqueUrls(indexLinks.professions)) {
    const professionHtml = await fetchPage(professionUrl, fetchImpl);
    if (!professionHtml) continue;
    for (const leafUrl of phoCoMedicalLinks(professionHtml).leaves) leafUrls.add(leafUrl);
  }
  const fetchDate = fetchedAt.slice(0, 10);
  const facts: ExtractedFact[] = [];
  for (const leafUrl of leafUrls) {
    const leafHtml = await fetchPage(leafUrl, fetchImpl);
    if (!leafHtml) continue;
    const text = stripTags(leafHtml);
    if (text.indexOf(PHO_CLOSED_RECRUITMENT) >= 0) continue;
    const heading = phoLeafHeading(leafHtml);
    if (!heading) continue;
    const deadline = phoLeafDeadline(heading, text);
    if (!deadline || deadline < fetchDate) continue;
    const title = phoLeafTitle(heading);
    if (!title) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: refOf(leafUrl, PHO_CO_MEDICAL_URL), url: leafUrl, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: PHO_ORG_VENUE, venue_address: PHO_ADDRESS, lat: null, lng: null,
      organizer_name: PHO_OPERATOR, category: null, employment_type: PHO_ORG_EMPLOYMENT,
      apply_deadline: deadline, pay_text: null, apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

export const PHO_SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  "J12-01": { url: PHO_KODOMO_DOCTOR_URL, extract: extractShizuokaPhoKodomoDoctorJobs },
  "J12-02": { url: PHO_KOKORO_DOCTOR_URL, extract: extractShizuokaPhoKokoroDoctorJobs },
  "J12-03": { url: PHO_KODOMO_FELLOW_2027_URL, extract: extractShizuokaPhoKodomoFellow2027Jobs },
  "J12-04": { url: PHO_SOGO_FIXED_TERM_URL, extract: extractShizuokaPhoSogoFixedTermJobs },
  "J12-05": { url: PHO_KODOMO_FIXED_TERM_URL, extract: extractShizuokaPhoKodomoFixedTermJobs },
  "J12-06": { url: PHO_KOKORO_FIXED_TERM_URL, extract: extractShizuokaPhoKokoroFixedTermJobs },
  "J12-07": { url: PHO_NURSING_MONTHLY_URL, extract: extractShizuokaPhoNursingMonthlyJobs },
  "J12-08": { url: PHO_CO_MEDICAL_URL, extract: extractShizuokaPhoCoMedicalJobs },
};
