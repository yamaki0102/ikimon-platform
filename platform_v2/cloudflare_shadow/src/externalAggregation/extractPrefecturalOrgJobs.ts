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

export const PHO_SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  "J12-01": { url: PHO_KODOMO_DOCTOR_URL, extract: extractShizuokaPhoKodomoDoctorJobs },
  "J12-02": { url: PHO_KOKORO_DOCTOR_URL, extract: extractShizuokaPhoKokoroDoctorJobs },
  "J12-03": { url: PHO_KODOMO_FELLOW_2027_URL, extract: extractShizuokaPhoKodomoFellow2027Jobs },
};
