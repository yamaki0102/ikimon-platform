import { extractJsonLd } from "./extractJsonLd";
import type { ExtractedFact } from "./types";
import { clean, decodeEntities, normalizeDateValue } from "./util";

const stripTags = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const absoluteUrl = (href: string, base: string): string => {
  try { return new URL(href, base).toString(); } catch { return href; }
};
const pathOf = (href: string, base: string): string => {
  try { return new URL(href, base).pathname; } catch { return href; }
};
const attr = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? decodeEntities(m[1]) : null;
};
const textOf = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? stripTags(m[1]) : null;
};
const includeHamamatsu = (value: string | null): value is string => value !== null && value.includes("浜松市");

interface Anchor { href: string; label: string }

function anchors(html: string): Anchor[] {
  const out: Anchor[] = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    out.push({ href: decodeEntities(m[1]!), label: stripTags(m[2]!) });
  }
  return out;
}

function labeledValue(html: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<th[^>]*>\\s*${escaped}\\s*</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`, "i"),
    new RegExp(`<dt[^>]*>\\s*${escaped}\\s*</dt>\\s*<dd[^>]*>([\\s\\S]*?)</dd>`, "i"),
    new RegExp(`<td[^>]*>\\s*${escaped}\\s*</td>\\s*<td[^>]*>([\\s\\S]*?)</td>`, "i"),
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1]) {
      const value = stripTags(m[1]);
      if (value) return value;
    }
  }
  return null;
}

const cleanAddress = (value: string | null): string | null => value
  ? clean(value.replace(/\s*(?:TEL|FAX|電話|交通アクセス)\s*[:：]?.*$/iu, ""), 200)
  : null;

function addressFrom(html: string): string | null {
  const direct = textOf(html, /<address[^>]*>([\s\S]*?)<\/address>/i)
    ?? textOf(html, /<dd[^>]*class=["'][^"']*address[^"']*["'][^>]*>([\s\S]*?)<\/dd>/i)
    ?? textOf(html, /<p[^>]*class=["'][^"']*address[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
  if (direct) return cleanAddress(direct);
  const m = /〒\d{3}-\d{4}[^<]{0,80}/.exec(html);
  return m ? cleanAddress(stripTags(m[0])) : null;
}

const SUZUKI_URL = "https://job.axol.jp/qd/c/suzuki/job/list";

async function extractSuzuki(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const a of anchors(html)) {
    if (!a.href.includes("/job/detail/") || a.label.indexOf("【浜松】") !== 0) continue;
    const url = absoluteUrl(a.href, SUZUKI_URL);
    const ref = pathOf(url, SUZUKI_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: a.label,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松市", venue_address: "静岡県浜松市", lat: null, lng: null,
      organizer_name: "スズキ株式会社", category: "企業採用", employment_type: null,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const PHOTONICS_URL = "https://www.hamamatsu.com/jp/ja/our-company/recruit/year-round-recruitment/application/04.html";

async function extractPhotonics(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const title = textOf(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const address = labeledValue(html, "勤務地");
  if (!title || !includeHamamatsu(address)) return [];
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(PHOTONICS_URL, PHOTONICS_URL), url: PHOTONICS_URL, title,
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "浜松ホトニクス", venue_address: address, lat: null, lng: null,
    organizer_name: "浜松ホトニクス株式会社", category: "技術職", employment_type: null,
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const SEIREI_HAMAMATSU_URL = "https://www.seirei.or.jp/hamamatsu/recruit-site/nurse/adopt/adopt_n/new-graduates/index.html";

async function extractSeireiHamamatsu(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const heading = textOf(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const role = labeledValue(html, "募集職種")?.replace(/\s+\d+名.*$/u, "").trim() ?? "看護師・助産師";
  const address = labeledValue(html, "住所");
  if (!heading || !includeHamamatsu(address)) return [];
  const year = /(\d{4})年\d{1,2}月/u.exec(heading)?.[1];
  const title = year ? `${role}（新卒採用・${year}年4月採用）` : role;
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(SEIREI_HAMAMATSU_URL, SEIREI_HAMAMATSU_URL), url: SEIREI_HAMAMATSU_URL, title,
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "聖隷浜松病院", venue_address: address, lat: null, lng: null,
    organizer_name: "社会福祉法人 聖隷福祉事業団", category: "看護師・助産師", employment_type: null,
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const HMEDC_URL = "https://www.hmedc.or.jp/recruit/";
const HMEDC_ORIGIN = "https://www.hmedc.or.jp";

async function extractHmedc(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const address = addressFrom(html);
  if (!includeHamamatsu(address)) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const a of anchors(html)) {
    const url = absoluteUrl(a.href, HMEDC_URL);
    const path = pathOf(url, HMEDC_ORIGIN);
    if (!/^\/recruit\/[^/]+\/?$/.test(path)) continue;
    if (path === "/recruit/" || /index\.html$/i.test(path)) continue;
    if (/\/(?:visit|nurse-internship)(?:-|\/|$)/i.test(path)) continue;
    if (/採用ページ|病院見学|就業体験|見学会/u.test(a.label)) continue;
    if (!a.label || a.label === "採用情報") continue;
    const ref = path.replace(/\/$/, "");
    if (seen.has(ref)) continue;
    seen.add(ref);
    const employment = /(正職員|臨時職員|特定業務職員|アルバイト|正規職員|嘱託職員|非常勤|パート)/u.exec(a.label)?.[1] ?? null;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: a.label,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松医療センター", venue_address: address, lat: null, lng: null,
      organizer_name: "公益財団法人 浜松市医療公社", category: "医療・福祉", employment_type: employment,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const HAMA_MED_URL = "https://www.hama-med.ac.jp/jobs/index.html";
const HAMA_MED_ORIGIN = "https://www.hama-med.ac.jp";

const hamaMedCells = (row: string): string[] => {
  const out: string[] = [];
  const re = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
  for (let m = re.exec(row); m; m = re.exec(row)) out.push(m[0]!);
  return out;
};

const hamaMedOtherCells = (row: string, pathname: string): string[] => hamaMedCells(row)
  .filter(cell => {
    const re = /<a\b[^>]*href=["']([^"']+)["']/gi;
    for (let m = re.exec(cell); m; m = re.exec(cell)) {
      if (pathOf(decodeEntities(m[1]!), HAMA_MED_URL) === pathname) return false;
    }
    return true;
  })
  .map(cell => stripTags(cell));

const hamaMedDeadline = (cells: string[]): string | null => {
  for (const text of cells) {
    const m = /令和\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(text);
    if (m) return `${2018 + Number(m[1])}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  }
  for (const text of cells) {
    const m = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(text);
    if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  }
  return null;
};

async function extractHamaMed(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  if (!html.includes("浜松")) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const rows: string[] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let m = rowRe.exec(html); m; m = rowRe.exec(html)) rows.push(m[1]!);
  for (const row of rows.length > 0 ? rows : [html]) {
    for (const a of anchors(row)) {
      let parsed: URL;
      try { parsed = new URL(a.href, HAMA_MED_URL); } catch { continue; }
      if (parsed.hostname !== "www.hama-med.ac.jp") continue;
      const jobPath = parsed.pathname.indexOf("/jobs/") === 0;
      const nursingPath = parsed.pathname.indexOf("/hos/vacancies/") === 0;
      if ((!jobPath && !nursingPath) || !parsed.pathname.endsWith(".html")) continue;
      if (parsed.pathname.endsWith("/jobs/index.html")) continue;
      if (!a.label || a.label === "採用情報") continue;
      const ref = parsed.pathname;
      if (seen.has(ref)) continue;
      seen.add(ref);
      const cells = hamaMedOtherCells(row, ref);
      const employment = cells.find(text => /常勤|非常勤|特任/u.test(text)) ?? null;
      facts.push({
        kind: "job", source_id: sourceId, external_ref: ref, url: parsed.toString(), title: a.label,
        starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
        venue_name: "浜松医科大学", venue_address: "静岡県浜松市", lat: null, lng: null,
        organizer_name: "国立大学法人 浜松医科大学", category: "大学職員", employment_type: employment,
        apply_deadline: hamaMedDeadline(cells),
        apply_required: true, fetched_at: fetchedAt,
      });
    }
  }
  return facts;
}

const TENRYU_URL = "https://tenryu-kohseikai-recruit.jp/list/ds_21/";

async function extractTenryu(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const chunk of html.split(/<div class="content content-wrap">/i)) {
    if (!chunk.includes("cassette-link")) continue;
    const href = attr(chunk, /<a[^>]*class=["'][^"']*cassette-link[^"']*["'][^>]*href=["']([^"']+)["']/i)
      ?? attr(chunk, /<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*cassette-link[^"']*["']/i);
    if (!href || !href.includes("/detail/")) continue;
    const url = absoluteUrl(href, TENRYU_URL);
    const ref = pathOf(url, TENRYU_URL);
    if (seen.has(ref)) continue;
    const desc = textOf(chunk, /<p[^>]*class=["'][^"']*cassette-link-description[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    if (!desc) continue;
    const employment = /^\[(正社員|パート|契約社員)\]/u.exec(desc)?.[1] ?? null;
    const title = desc.replace(/^\[[^\]]+\]\s*/u, "").trim();
    if (!title) continue;
    const location = textOf(chunk, /<th>\s*勤務地\s*<\/th>\s*<td>[\s\S]*?<p>([\s\S]*?)<\/p>/i);
    if (!includeHamamatsu(location)) continue;
    const venueName = textOf(chunk, /<h3[^>]*>([\s\S]*?)<\/h3>/i);
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: venueName, venue_address: location, lat: null, lng: null,
      organizer_name: "社会福祉法人 天竜厚生会", category: "福祉・保育", employment_type: employment,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SOMIC_URL = "https://wagasyade-saiyo.jp/202610020128zVY/recruitment/detail/4240739/";

async function extractSomic(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const title = textOf(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const address = labeledValue(html, "勤務地");
  if (!title || !includeHamamatsu(address)) return [];
  const employment = labeledValue(html, "就業形態");
  const pay = labeledValue(html, "給与詳細");
  const venueName = address.split(/\s+/).pop() ?? null;
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(SOMIC_URL, SOMIC_URL), url: SOMIC_URL, title,
    starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: venueName, venue_address: address, lat: null, lng: null,
    organizer_name: "株式会社 ソミック石川", category: "製造", employment_type: employment,
    pay_text: pay ? clean(pay, 200) : null, apply_required: true, fetched_at: fetchedAt,
  }];
}

const HAMAKYOREX_URL = "https://job-gear.net/hamakyorex2/AE0310205459/MDdetail.htm";

async function extractHamakyorex(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts = await extractJsonLd(html, sourceId, HAMAKYOREX_URL, fetchedAt);
  return facts.filter(f => f.kind === "job" && (f.venue_address ?? "").includes("浜松市"));
}

const SEIREI_CHRISTOPHER_URL = "https://www.seirei.ac.jp/about/recruitment/";
const SEIREI_CHRISTOPHER_ORIGIN = "https://www.seirei.ac.jp";

async function extractSeireiChristopher(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const address = addressFrom(html);
  if (!includeHamamatsu(address)) return [];
  const year = new Date(Date.parse(fetchedAt) + 9 * 3600_000).getUTCFullYear();
  const facts: ExtractedFact[] = [];
  for (const a of anchors(html)) {
    if (!/\.pdf(?:$|\?)/i.test(a.href) || !a.label.includes("教員公募要領")) continue;
    const deadline = /【\s*(\d{1,2})\/(\d{1,2})\s*〆切\s*】/u.exec(a.label);
    const title = a.label
      .replace(/【[^】]*】/u, "")
      .replace(/（PDF[^）]*）/u, "")
      .replace(/^.*?教員公募要領\s*/u, "")
      .trim();
    if (!title) continue;
    const employment = /（(教授|准教授|講師|助教)）/u.exec(a.label)?.[1] ?? null;
    const url = absoluteUrl(a.href, SEIREI_CHRISTOPHER_URL);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: pathOf(url, SEIREI_CHRISTOPHER_ORIGIN), url, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "聖隷クリストファー大学", venue_address: address, lat: null, lng: null,
      organizer_name: "学校法人 聖隷学園 聖隷クリストファー大学", category: "教員公募", employment_type: employment,
      apply_deadline: deadline ? `${year}-${deadline[1]!.padStart(2, "0")}-${deadline[2]!.padStart(2, "0")}` : null,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const JRC_URL = "http://recruit.hamamatsu.jrc.or.jp/doctor/standing-doctor/";

async function extractJrc(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const address = addressFrom(html);
  if (!includeHamamatsu(address)) return [];
  const facts: ExtractedFact[] = [];
  const base = pathOf(JRC_URL, JRC_URL);
  const femaleStart = /<h2[^>]*>(?:(?!<\/h2>)[\s\S])*?女性乳腺外科医(?:(?!<\/h2>)[\s\S])*?<\/h2>/i.exec(html)?.index ?? -1;
  const doctorStart = /<h2[^>]*>(?:(?!<\/h2>)[\s\S])*?常勤医師募集要項(?:(?!<\/h2>)[\s\S])*?<\/h2>/i.exec(html)?.index ?? -1;
  if (femaleStart >= 0) {
    const section = html.slice(femaleStart, doctorStart > femaleStart ? doctorStart : undefined);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${base}#female`, url: JRC_URL, title: "女性乳腺外科医",
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松赤十字病院", venue_address: address, lat: null, lng: null,
      organizer_name: "日本赤十字社 浜松赤十字病院", category: "医師",
      employment_type: labeledValue(section, "雇用形態"), apply_required: true, fetched_at: fetchedAt,
    });
  }
  if (doctorStart >= 0) {
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${base}#doctor`, url: JRC_URL, title: "常勤医師",
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松赤十字病院", venue_address: address, lat: null, lng: null,
      organizer_name: "日本赤十字社 浜松赤十字病院", category: "医師", employment_type: "正規職員",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SYAKYOU_URL = "http://www.hamamatsu-syakyou.jp/";

async function extractSyakyou(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const address = addressFrom(html);
  if (!includeHamamatsu(address)) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const re = /<p[^>]*class=["'][^"']*date[^"']*["'][^>]*>([\d.]+)<\/p>\s*<h3[^>]*><a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a><\/h3>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const title = stripTags(m[3]!);
    if (!title.includes("正規職員募集")) continue;
    const url = absoluteUrl(decodeEntities(m[2]!), SYAKYOU_URL);
    const ref = pathOf(url, SYAKYOU_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title,
      starts_at: normalizeDateValue(m[1]!)?.value ?? jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松市社会福祉協議会", venue_address: address, lat: null, lng: null,
      organizer_name: "社会福祉法人 浜松市社会福祉協議会", category: "正規職員", employment_type: "正規職員",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const HCF_URL = "https://www.hcf.or.jp/aboutus/recruit/";

async function extractHcf(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const address = addressFrom(html);
  if (!includeHamamatsu(address)) return [];
  const facts: ExtractedFact[] = [];
  const re = /<a[^>]*href=["']([^"']*\/aboutus\/recruit\/contractor\/[^"']*)["'][^>]*>\s*<span[^>]*class=["'][^"']*d[^"']*["'][^>]*>([\d.]+)<\/span>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const title = stripTags(m[3]!);
    if (!title.includes("臨時契約員募集")) continue;
    const url = absoluteUrl(decodeEntities(m[1]!), HCF_URL);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: pathOf(url, HCF_URL), url, title,
      starts_at: normalizeDateValue(m[2]!)?.value ?? jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松市秋野不矩美術館", venue_address: "静岡県浜松市", lat: null, lng: null,
      organizer_name: "公益財団法人 浜松市文化振興財団", category: "臨時契約員", employment_type: "臨時契約員",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const ASAHIDENSO_URL = "https://recruit.ad-asahidenso.co.jp/guide/";

async function extractAsahidenso(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const heading = textOf(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const year = heading ? /(\d{4})年/u.exec(heading)?.[1] : undefined;
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const re = /<div[^>]*class=["'][^"']*cms_text[^"']*["'][^>]*>\s*<h4[^>]*>([\s\S]*?)<\/h4>\s*<table[^>]*>([\s\S]*?)<\/table>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const role = stripTags(m[1]!);
    const table = m[2]!;
    const location = labeledValue(table, "勤務地");
    if (!role || !includeHamamatsu(location) || seen.has(role)) continue;
    seen.add(role);
    const ref = `${pathOf(ASAHIDENSO_URL, ASAHIDENSO_URL)}#${role}`;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url: ASAHIDENSO_URL,
      title: year ? `${role}（新卒採用・${year}年卒業）` : role,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "朝日電装株式会社", venue_address: location, lat: null, lng: null,
      organizer_name: "朝日電装株式会社", category: labeledValue(table, "募集職種"), employment_type: "新卒採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const HAMAMATSU_IWATA_URL = "https://hamamatsu-iwata-recruit.jp/recruit/outline/";

async function extractHamamatsuIwata(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const item = (label: string): string | null => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`<p[^>]*class=["'][^"']*outlineList__item__title[^"']*["'][^>]*>\\s*${escaped}\\s*</p>\\s*<p[^>]*class=["'][^"']*outlineList__item__text[^"']*["'][^>]*>([\\s\\S]*?)</p>`, "i");
    const m = re.exec(html);
    return m?.[1] ? decodeEntities(m[1]) : null;
  };
  const location = item("勤務地");
  const rolesRaw = item("職種");
  if (!includeHamamatsu(location ? stripTags(location) : null) || !rolesRaw) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const chunk of rolesRaw.split(/<br\s*\/?>/i)) {
    const role = stripTags(chunk);
    if (!role || seen.has(role)) continue;
    seen.add(role);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(HAMAMATSU_IWATA_URL, HAMAMATSU_IWATA_URL)}#${role}`, url: HAMAMATSU_IWATA_URL,
      title: `${role}（新卒採用）`, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松いわた信用金庫", venue_address: stripTags(location!), lat: null, lng: null,
      organizer_name: "浜松いわた信用金庫", category: role, employment_type: "新卒採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SEKISUI_HEIM_URL = "https://sekisuiheim.saiyo.jp/tokai/recruit/";

async function extractSekisuiHeim(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const location = textOf(html, /<dt[^>]*class=["'][^"']*info_item_ttl[^"']*["'][^>]*>\s*<span>\s*勤務地\s*<\/span>\s*<\/dt>\s*<dd[^>]*class=["'][^"']*info_item_contents[^"']*["'][^>]*>([\s\S]*?)<\/dd>/i);
  if (!location || !location.includes("浜松")) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const re = /<li[^>]*class=["'][^"']*job_item[^"']*["'][^>]*data-job=["']([^"']+)["']/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const role = decodeEntities(m[1]!).trim();
    if (!role || seen.has(role)) continue;
    seen.add(role);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(SEKISUI_HEIM_URL, SEKISUI_HEIM_URL)}#${role}`, url: SEKISUI_HEIM_URL,
      title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "セキスイハイム東海株式会社", venue_address: "静岡県浜松市", lat: null, lng: null,
      organizer_name: "セキスイハイム東海株式会社", category: role, employment_type: "正社員",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SHUNKADO_URL = "https://hr-hacker.com/shunkado/job-offers";
const SHUNKADO_ORIGIN = "https://hr-hacker.com";

async function extractShunkado(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const chunk of html.split(/<div[^>]*class=["'][^"']*joboffers-index-card[^"']*["'][^>]*>/i).slice(1)) {
    const title = textOf(chunk, /<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const id = attr(chunk, /<a[^>]*href=["'][^"']*\/job-offers\/show\/(\d+)["']/i);
    const location = textOf(chunk, /\[勤務地\]([\s\S]*?)<\/li>/i);
    if (!title || !id || seen.has(id) || !includeHamamatsu(location)) continue;
    seen.add(id);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: id, url: `${SHUNKADO_ORIGIN}/shunkado/job-offers/show/${id}`,
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "春華堂", venue_address: location, lat: null, lng: null,
      organizer_name: "有限会社春華堂", category: textOf(chunk, /\[職種\]([\s\S]*?)<\/li>/i),
      employment_type: textOf(chunk, /\[雇用形態\]([\s\S]*?)<\/li>/i), pay_text: textOf(chunk, /\[給与\]([\s\S]*?)<\/li>/i),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const postalAddress = (html: string, postal: string): string | null => {
  const m = new RegExp(`〒${postal}\\s*([^<]{0,80})`, "u").exec(html);
  return m?.[1] ? stripTags(m[1]) : null;
};

const SHODA_URL = "https://www.shoda.com/recruit/outline";

async function extractShoda(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const graduateStart = html.indexOf('id="graduate"');
  const careerStart = html.indexOf('id="career"');
  const panels: Array<[string, string]> = [];
  if (graduateStart >= 0) panels.push(["graduate", html.slice(graduateStart, careerStart > graduateStart ? careerStart : undefined)]);
  if (careerStart >= 0) panels.push(["career", html.slice(careerStart)]);
  for (const [key, section] of panels) {
    const location = labeledValue(section, "勤務地");
    if (!includeHamamatsu(location)) continue;
    const roles = labeledValue(section, "募集資格");
    const categories = (roles?.match(/(?:製造|技術|営業|総務)\s*[：:]/gu) ?? []).map(x => x.replace(/\s*[：:]/u, "").trim());
    const employment = key === "graduate" ? "新卒採用" : "キャリア採用";
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(SHODA_URL, SHODA_URL)}#${key}`, url: SHODA_URL,
      title: categories.length ? `${employment}（${categories.join("・")}）` : employment,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "SHODA株式会社", venue_address: location, lat: null, lng: null,
      organizer_name: "SHODA株式会社", category: categories.join("・") || null, employment_type: employment,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SEIREI_MIKATAHARA_URL = "https://www.seirei.or.jp/mikatahara/recruit/support/pharmacist/";

async function extractSeireiMikatahara(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const hospitalAddress = postalAddress(html, "433-8558");
  const facts: ExtractedFact[] = [];
  for (const raw of html.split(/<h2[^>]*>/i).slice(1)) {
    const heading = stripTags(raw.split(/<\/h2>/i)[0] ?? "");
    if (!heading.includes("募集")) continue;
    const section = raw.split(/<\/h2>/i).slice(1).join("</h2>");
    const role = labeledValue(section, "職種");
    if (!role) continue;
    let location = labeledValue(section, "勤務地") ?? labeledValue(section, "就業場所");
    if (!includeHamamatsu(location)) location = includeHamamatsu(hospitalAddress) ? hospitalAddress : null;
    if (!location) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(SEIREI_MIKATAHARA_URL, SEIREI_MIKATAHARA_URL)}#${role}`, url: SEIREI_MIKATAHARA_URL,
      title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "聖隷三方原病院", venue_address: location, lat: null, lng: null,
      organizer_name: "社会福祉法人 聖隷福祉事業団", category: role, employment_type: labeledValue(section, "雇用形態"),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SUZUKI_JIHAN_URL = "https://www.suzuki.co.jp/dealer/sj-hamamatsu/recruit/graduate-guideline/";

async function extractSuzukiJihan(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  for (const chunk of html.split(/<h3[^>]*>/i).slice(1)) {
    const heading = stripTags(chunk.split(/<\/h3>/i)[0] ?? "");
    const matched = /募集職種\s*[：:]\s*(.+)$/u.exec(heading);
    if (!matched?.[1]) continue;
    const role = matched[1].trim();
    const section = chunk.split(/<\/h3>/i).slice(1).join("</h3>");
    const location = labeledValue(section, "勤務地");
    if (!includeHamamatsu(location)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(SUZUKI_JIHAN_URL, SUZUKI_JIHAN_URL)}#${role}`, url: SUZUKI_JIHAN_URL,
      title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "スズキ自販浜松", venue_address: location, lat: null, lng: null,
      organizer_name: "株式会社 スズキ自販浜松", category: role, employment_type: "新卒採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const TOKIWA_URL = "https://www.tokiwak.co.jp/recruit/requirements";

async function extractTokiwa(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const itemRe = /<li[^>]*class=["'][^"']*requirements-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  for (let m = itemRe.exec(html); m; m = itemRe.exec(html)) {
    const chunk = m[1]!;
    const title = textOf(chunk, /<p[^>]*class=["'][^"']*requirements-title[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const href = attr(chunk, /<a[^>]*href=["']([^"']+)["']/i);
    if (!title || !href) continue;
    const location = /【([^】]*浜松市[^】]*)】/u.exec(title)?.[1];
    if (!location || !includeHamamatsu(location)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: href, url: absoluteUrl(href, TOKIWA_URL),
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "常盤工業株式会社", venue_address: location, lat: null, lng: null,
      organizer_name: "常盤工業株式会社", category: textOf(chunk, /<dd[^>]*class=["'][^"']*detail[^"']*["'][^>]*>([\s\S]*?)<\/dd>/i),
      employment_type: textOf(chunk, /<span[^>]*class=["'][^"']*requirements-cate[^"']*["'][^>]*>([\s\S]*?)<\/span>/i),
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SUZUKIGUMI_URL = "https://www.suzukigumi.co.jp/recruit/mid_career/";

async function extractSuzukigumi(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  for (const chunk of html.split(/<div[^>]*class=["'][^"']*ac-trigger[^"']*["'][^>]*>/i).slice(1)) {
    const title = textOf(chunk, /<span[^>]*class=["'][^"']*txt[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const location = labeledValue(chunk, "勤務地");
    if (!title || !includeHamamatsu(location)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(SUZUKIGUMI_URL, SUZUKIGUMI_URL)}#${title}`, url: SUZUKIGUMI_URL,
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "株式会社 鈴木組", venue_address: location, lat: null, lng: null,
      organizer_name: "株式会社 鈴木組", category: labeledValue(chunk, "採用職種") ?? title, employment_type: "キャリア採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SEIREI_CHRISTOPHER_SCHOOL_URL = "https://www.seirei.ac.jp/global-school/teacher-recruitment/";

async function extractSeireiChristopherSchool(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const title = textOf(html, /<h3[^>]*>\s*<b>\s*Job Title\s*<\/b>\s*<\/h3>\s*<p>([\s\S]*?)<\/p>/i);
  const location = textOf(html, /<b>\s*Location:\s*<\/b>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
  const address = postalAddress(html, "433-8558");
  if (!title || !location || !/Hamamatsu/iu.test(location) || !includeHamamatsu(address)) return [];
  const employment = textOf(html, /Employment Type:\s*<\/b>\s*<span[^>]*>([\s\S]*?)<\/span>/i)?.replace(/^\[\s*|\s*\]$/gu, "").trim() ?? null;
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(SEIREI_CHRISTOPHER_SCHOOL_URL, SEIREI_CHRISTOPHER_SCHOOL_URL), url: SEIREI_CHRISTOPHER_SCHOOL_URL,
    title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "聖隷クリストファー中学校・高等学校", venue_address: address, lat: null, lng: null,
    organizer_name: "学校法人 聖隷学園", category: "教員", employment_type: employment,
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const GOMIHATTIN_URL = "https://wagasyade-saiyo.jp/gomihattin-recruit/recruitment/detail/4134495/";

const NAKAMURA_URL = "https://www.nakamura-gumi.co.jp/recruit/about_recruitment/newgraduate/";

async function extractNakamura(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const role = labeledValue(html, "募集職種");
  const location = labeledValue(html, "勤務地");
  if (!role || !includeHamamatsu(location)) return [];
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(NAKAMURA_URL, NAKAMURA_URL), url: NAKAMURA_URL,
    title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "株式会社 中村組", venue_address: location, lat: null, lng: null,
    organizer_name: "株式会社 中村組", category: role, employment_type: "新卒採用",
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const SUYAMA_URL = "https://www.suyama-group.co.jp/recruit/information/recruitment.php";

async function extractSuyama(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const role = labeledValue(html, "募集職種・分野") ?? labeledValue(html, "募集職種");
  const workPlace = labeledValue(html, "勤務地");
  const address = postalAddress(html, "432-8562");
  if (!role || !includeHamamatsu(address)) return [];
  const venueAddress = workPlace ? `${workPlace}（本社所在地: ${address}）` : address;
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(SUYAMA_URL, SUYAMA_URL), url: SUYAMA_URL,
    title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "須山建設株式会社", venue_address: venueAddress, lat: null, lng: null,
    organizer_name: "須山建設株式会社", category: role, employment_type: "新卒採用",
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const JATOPIA_URL = "https://jatopia-recruit.jp/information/";

async function extractJatopia(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  for (const chunk of html.split(/<section[^>]*class=["'][^"']*appList[^"']*["'][^>]*>/i).slice(1)) {
    const role = labeledValue(chunk, "職種");
    const location = labeledValue(chunk, "勤務地");
    if (!role || !includeHamamatsu(location)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(JATOPIA_URL, JATOPIA_URL)}#${role}`, url: JATOPIA_URL,
      title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "とぴあ浜松農業協同組合", venue_address: location, lat: null, lng: null,
      organizer_name: "とぴあ浜松農業協同組合", category: role, employment_type: "新卒採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const WINDE_URL = "https://www.winde.jp/recruit/career/";

async function extractWinde(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const role = labeledValue(html, "職種");
  const location = labeledValue(html, "勤務地");
  if (!role || !includeHamamatsu(location)) return [];
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(WINDE_URL, WINDE_URL), url: WINDE_URL,
    title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "浜松ケーブルテレビ株式会社", venue_address: location, lat: null, lng: null,
    organizer_name: "浜松ケーブルテレビ株式会社", category: role, employment_type: labeledValue(html, "雇用形態"),
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const AMMIC_URL = "https://www.ammic.co.jp/recruit/mid_career.html";

async function extractAmic(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const commonLocation = labeledValue(html, "勤務地");
  if (!includeHamamatsu(commonLocation)) return [];
  const facts: ExtractedFact[] = [];
  const parts = html.split(/<div[^>]*id=["']mid_career-0[1234]["'][^>]*>/i);
  for (const chunk of [parts[2], parts[3]]) {
    if (!chunk) continue;
    const heading = textOf(chunk, /<h2[^>]*>([\s\S]*?)<\/h2>/i) ?? "";
    const role = /募集要項\s*[（(]\s*([^）)]+?)\s*[）)]/u.exec(heading)?.[1]?.trim();
    if (!role) continue;
    const location = labeledValue(chunk, "勤務地") ?? commonLocation;
    if (!includeHamamatsu(location) && !includeHamamatsu(commonLocation)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(AMMIC_URL, AMMIC_URL)}#${role}`, url: AMMIC_URL,
      title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "株式会社 アミック", venue_address: commonLocation, lat: null, lng: null,
      organizer_name: "株式会社 アミック", category: role, employment_type: "正社員",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const ENTSTORE_URL = "https://entstore-recruit.net/jobfind-pc/job/Tokai/4425";

const MIKKABI_URL = "https://mikkabi.ja-shizuoka.or.jp/about/recruit/";

async function extractMikkabi(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const title = textOf(html, /<h2[^>]*>([\s\S]*?)<\/h2>/i);
  const workPlace = labeledValue(html, "勤務地");
  const address = postalAddress(html, "431-1497");
  if (!title || !title.includes("採用") || !includeHamamatsu(address)) return [];
  const venueAddress = workPlace ? `${workPlace}（本所所在地: ${address}）` : address;
  const content = labeledValue(html, "勤務内容");
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(MIKKABI_URL, MIKKABI_URL), url: MIKKABI_URL,
    title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "三ヶ日町農業協同組合", venue_address: venueAddress, lat: null, lng: null,
    organizer_name: "三ヶ日町農業協同組合", category: content ? "事務系・技術系" : null, employment_type: "正職員",
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const RHYTHM_URL = "https://www.rhythm-mp.co.jp/recruit/about_recruitment/newgraduate/";

async function extractRhythm(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const location = labeledValue(html, "勤務地");
  if (!includeHamamatsu(location)) return [];
  const facts: ExtractedFact[] = [];
  for (const chunk of html.split(/<h3[^>]*>/i).slice(1)) {
    const heading = stripTags(chunk.split(/<\/h3>/i)[0] ?? "");
    if (heading !== "文科系" && heading !== "理工系") continue;
    const section = chunk.split(/<\/h3>/i).slice(1).join("</h3>");
    const role = labeledValue(section, "職種");
    if (!role) continue;
    const title = heading === "文科系" ? "文科系（事務系）" : "理工系（技術系）";
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(RHYTHM_URL, RHYTHM_URL)}#${heading}`, url: RHYTHM_URL,
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "リズム・オートモーティブ・ジャパン株式会社", venue_address: location, lat: null, lng: null,
      organizer_name: "リズム・オートモーティブ・ジャパン株式会社", category: role, employment_type: "新卒採用",
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const SUZUKI_BUSINESS_URL = "https://www.suzuki-business.co.jp/recruit/info/graduate/";

async function extractSuzukiBusiness(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const rolesHtml = /<dt[^>]*>\s*募集職種\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/i.exec(html)?.[1] ?? null;
  const rolesRaw = labeledValue(html, "募集職種");
  const locationText = labeledValue(html, "主な勤務地");
  const address = postalAddress(html, "431-0201");
  if (!rolesRaw || !includeHamamatsu(address)) return [];
  if (locationText && !/浜松/u.test(locationText)) return [];
  const roles = [...new Set((rolesHtml ?? rolesRaw).split(/<br\s*\/?>/i).map(x => stripTags(x).replace(/^[・•]\s*/u, "").replace(/※.*$/u, "").trim()).filter(Boolean))];
  return roles.map(role => ({
    kind: "job" as const, source_id: sourceId, external_ref: `${pathOf(SUZUKI_BUSINESS_URL, SUZUKI_BUSINESS_URL)}#${role}`, url: SUZUKI_BUSINESS_URL,
    title: role, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "株式会社 スズキビジネス", venue_address: `${address}（主な勤務地: ${locationText ?? "静岡県（浜松）"}）`, lat: null, lng: null,
    organizer_name: "株式会社 スズキビジネス", category: role, employment_type: "新卒採用",
    apply_required: true, fetched_at: fetchedAt,
  }));
}

const NITTAI_URL = "https://www.h-nittai.ed.jp/recruit/";

async function extractNittai(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const roleRaw = textOf(html, /<td>\s*1\.募集職種\s*<\/td>\s*<td>([\s\S]*?)<\/td>/i);
  const workPlace = textOf(html, /【勤務地】([\s\S]*?)<\/td>/i);
  const address = postalAddress(html, "431-3125");
  if (!roleRaw || !includeHamamatsu(address)) return [];
  const title = roleRaw.split(/[（(]/u)[0]!.trim();
  if (!title) return [];
  return [{
    kind: "job", source_id: sourceId, external_ref: pathOf(NITTAI_URL, NITTAI_URL), url: NITTAI_URL,
    title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
    venue_name: "浜松日体高等学校・浜松日体中学校", venue_address: workPlace ? `${workPlace}（就業場所: ${address}）` : address, lat: null, lng: null,
    organizer_name: "学校法人 日本体育大学", category: "事務", employment_type: "嘱託職員",
    apply_required: true, fetched_at: fetchedAt,
  }];
}

const ENTETSU_KENSETSU_URL = "https://www.entetsukensetsu.co.jp/recruit/guide";

async function extractEntetsuKensetsu(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const heads: Array<{ index: number; text: string }> = [];
  const headRe = /<h2[^>]*class=["'][^"']*main-title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/gi;
  for (let m = headRe.exec(html); m; m = headRe.exec(html)) heads.push({ index: m.index, text: stripTags(m[1]!) });
  const facts: ExtractedFact[] = [];
  for (let i = 0; i < heads.length; i += 1) {
    const head = heads[i]!;
    const employment = head.text.includes("新卒") ? "新卒採用" : head.text.includes("中途") ? "中途採用" : null;
    if (!employment) continue;
    const section = html.slice(head.index, heads[i + 1]?.index ?? html.length);
    const title = textOf(section, /<p[^>]*class=["'][^"']*job-category[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const location = textOf(section, /<span[^>]*class=["'][^"']*block-bar-text[^"']*["'][^>]*>\s*勤務地\s*<\/span>[\s\S]*?<p[^>]*class=["'][^"']*block-text[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    if (!title || !includeHamamatsu(location)) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `${pathOf(ENTETSU_KENSETSU_URL, ENTETSU_KENSETSU_URL)}#${employment}`, url: ENTETSU_KENSETSU_URL,
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "遠鉄建設株式会社", venue_address: location, lat: null, lng: null,
      organizer_name: "遠鉄建設株式会社", category: title, employment_type: employment,
      apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const YAMAHA_URL = "https://yamaha-recruiting.snar.jp/index.aspx";

const fnv1a = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

function yamahaGuidelineValues(guidelines: string): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  const sectionRe = /<dt\b[^>]*>([\s\S]*?)<\/dt>([\s\S]*?)(?=<dt\b|$)/gi;
  for (let m = sectionRe.exec(guidelines); m; m = sectionRe.exec(guidelines)) {
    const label = stripTags(m[1]!);
    const ddRe = /<dd\b[^>]*>([\s\S]*?)<\/dd>/gi;
    for (let d = ddRe.exec(m[2]!); d; d = ddRe.exec(m[2]!)) {
      const value = stripTags(d[1]!);
      if (value) (values[label] ??= []).push(value);
    }
  }
  return values;
}

async function extractYamaha(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const cards = html.split(/<div\b[^>]*\sid\s*=\s*["']rpt_GroupItem_customBg_[^"']*["'][^>]*>/i).slice(1);
  for (const card of cards) {
    const title = textOf(card, /<h3\b[^>]*class\s*=\s*["'][^"']*tit[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const guidelines = /<dl\b[^>]*class\s*=\s*["'][^"']*guidelines[^"']*["'][^>]*>([\s\S]*?)<\/dl>/i.exec(card)?.[1];
    if (!title || !guidelines) continue;
    const values = yamahaGuidelineValues(guidelines);
    const category = values["職種"]?.[0] ?? null;
    const locations = values["勤務地"] ?? [];
    const locationText = locations.join(" ");
    if (!locationText.includes("浜松市")) continue;
    const venueAddress = locations.find(location => location.includes("浜松市")) ?? locationText;
    const key = `${title}\n${category ?? ""}\n${locationText}`.replace(/\s+/g, " ").trim();
    facts.push({
      kind: "job", source_id: sourceId, external_ref: `snar_${fnv1a(key)}`, url: YAMAHA_URL, title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "ヤマハ株式会社", venue_address: venueAddress, lat: null, lng: null,
      organizer_name: "ヤマハ株式会社", category, employment_type: null,
      apply_deadline: null, pay_text: null, work_hours: null, apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

const jsonLdJobsInHamamatsu = async (html: string, sourceId: string, pageUrl: string, fetchedAt: string): Promise<ExtractedFact[]> =>
  (await extractJsonLd(html, sourceId, pageUrl, fetchedAt)).filter(f => f.kind === "job" && (f.venue_address ?? "").includes("浜松市"));

const FUKUSENKAI_URL = "https://wagasyade-saiyo.jp/fukusenkai/recruitment/detail/4277974/";
const KURETAKE_URL = "https://wagasyade-saiyo.jp/kuretakeso-hd/recruitment/detail/4261730/";
const SUZUKAKU_URL = "https://recruit.fuerubo.com/suzukaku-recruit/job-offer/detail/1434384";
const HMI_URL = "https://wagasyade-saiyo.jp/hmi/recruitment/detail/2156108/";

const KAWAI_URL = "https://en-gage.net/kawai_saiyo/";
const KAWAI_ORIGIN = "https://en-gage.net";

const kawaiValue = (chunk: string, label: string): string | null => {
  const re = new RegExp(`<dt[^>]*class=["'][^"']*label--${label}[^"']*["'][^>]*>[\\s\\S]*?</dt>\\s*<dd[^>]*class=["'][^"']*data[^"']*["'][^>]*>[\\s\\S]*?<span[^>]*class=["'][^"']*index[^"']*["'][^>]*>([\\s\\S]*?)</span>`, "i");
  const m = re.exec(chunk);
  return m?.[1] ? stripTags(m[1].split(/<br\s*\/?>/i)[0] ?? "").replace(/&ensp;/gi, " ").trim() || null : null;
};

async function extractKawai(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const chunk of html.split(/<dd[^>]*class=["'][^"']*dataArea[^"']*["'][^>]*>/i).slice(1)) {
    const title = textOf(chunk, /<h2[^>]*class=["'][^"']*catch[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i)?.replace(/&ensp;/gi, " ") ?? null;
    const location = kawaiValue(chunk, "area");
    if (!title || !includeHamamatsu(location)) continue;
    const href = attr(chunk, /<a[^>]*class=["'][^"']*linkKoma[^"']*["'][^>]*href=["']([^"']+)["']/i)
      ?? attr(chunk, /<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*linkKoma[^"']*["']/i);
    const path = href?.split("?")[0];
    const externalRef = path ? /work_\d+/.exec(path)?.[0] : undefined;
    if (!path || !externalRef || seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url: `${KAWAI_ORIGIN}${path}`,
      title, starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "株式会社河合楽器製作所", venue_address: location, lat: null, lng: null,
      organizer_name: "株式会社河合楽器製作所", category: "中途採用",
      pay_text: kawaiValue(chunk, "income"), work_hours: kawaiValue(chunk, "time"),
      apply_required: true, apply_deadline: null, fetched_at: fetchedAt,
    });
  }
  return facts;
}

export type J2Extractor = (body: string, sourceId: string, fetchedAt: string) => Promise<ExtractedFact[]>;

export const J2_SOURCE_ADAPTERS: Record<string, { url: string; extract: J2Extractor }> = {
  "J2-01": { url: SUZUKI_URL, extract: extractSuzuki },
  "J2-02": { url: YAMAHA_URL, extract: extractYamaha },
  "J2-03": { url: PHOTONICS_URL, extract: extractPhotonics },
  "J2-04": { url: SEIREI_HAMAMATSU_URL, extract: extractSeireiHamamatsu },
  "J2-05": { url: HMEDC_URL, extract: extractHmedc },
  "J2-06": { url: KAWAI_URL, extract: extractKawai },
  "J2-07": { url: HAMA_MED_URL, extract: extractHamaMed },
  "J2-08": { url: TENRYU_URL, extract: extractTenryu },
  "J2-09": { url: SOMIC_URL, extract: extractSomic },
  "J2-10": { url: HAMAKYOREX_URL, extract: extractHamakyorex },
  "J2-13": { url: SEIREI_CHRISTOPHER_URL, extract: extractSeireiChristopher },
  "J2-14": { url: JRC_URL, extract: extractJrc },
  "J2-15": { url: SYAKYOU_URL, extract: extractSyakyou },
  "J2-16": { url: HCF_URL, extract: extractHcf },
  "J2-102": { url: ASAHIDENSO_URL, extract: extractAsahidenso },
  "J2-112": { url: SHUNKADO_URL, extract: extractShunkado },
  "J2-117": { url: FUKUSENKAI_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, FUKUSENKAI_URL, fetchedAt) },
  "J2-122": { url: KURETAKE_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, KURETAKE_URL, fetchedAt) },
  "J2-123": { url: SUZUKAKU_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, SUZUKAKU_URL, fetchedAt) },
  "J2-148": { url: HAMAMATSU_IWATA_URL, extract: extractHamamatsuIwata },
  "J2-156": { url: SEKISUI_HEIM_URL, extract: extractSekisuiHeim },
  "J2-185": { url: HMI_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, HMI_URL, fetchedAt) },
  "J2-104": { url: SHODA_URL, extract: extractShoda },
  "J2-105": { url: SEIREI_MIKATAHARA_URL, extract: extractSeireiMikatahara },
  "J2-114": { url: SUZUKI_JIHAN_URL, extract: extractSuzukiJihan },
  "J2-115": { url: TOKIWA_URL, extract: extractTokiwa },
  "J2-129": { url: SUZUKIGUMI_URL, extract: extractSuzukigumi },
  "J2-133": { url: SEIREI_CHRISTOPHER_SCHOOL_URL, extract: extractSeireiChristopherSchool },
  "J2-144": { url: GOMIHATTIN_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, GOMIHATTIN_URL, fetchedAt) },
  "J2-145": { url: NAKAMURA_URL, extract: extractNakamura },
  "J2-146": { url: SUYAMA_URL, extract: extractSuyama },
  "J2-147": { url: JATOPIA_URL, extract: extractJatopia },
  "J2-152": { url: WINDE_URL, extract: extractWinde },
  "J2-162": { url: AMMIC_URL, extract: extractAmic },
  "J2-163": { url: ENTSTORE_URL, extract: (html, sourceId, fetchedAt) => jsonLdJobsInHamamatsu(html, sourceId, ENTSTORE_URL, fetchedAt) },
  "J2-164": { url: MIKKABI_URL, extract: extractMikkabi },
  "J2-166": { url: RHYTHM_URL, extract: extractRhythm },
  "J2-174": { url: SUZUKI_BUSINESS_URL, extract: extractSuzukiBusiness },
  "J2-177": { url: NITTAI_URL, extract: extractNittai },
  "J2-180": { url: ENTETSU_KENSETSU_URL, extract: extractEntetsuKensetsu },
};
