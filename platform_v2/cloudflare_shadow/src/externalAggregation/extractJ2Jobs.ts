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

async function extractHamaMed(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  if (!html.includes("浜松")) return [];
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const a of anchors(html)) {
    let parsed: URL;
    try { parsed = new URL(a.href, HAMA_MED_URL); } catch { continue; }
    if (parsed.hostname !== "www.hama-med.ac.jp") continue;
    if (parsed.pathname.indexOf("/jobs/") !== 0 || !parsed.pathname.endsWith(".html")) continue;
    if (parsed.pathname.endsWith("/jobs/index.html")) continue;
    if (!a.label || a.label === "採用情報") continue;
    const ref = parsed.pathname;
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url: parsed.toString(), title: a.label,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: "浜松医科大学", venue_address: "静岡県浜松市", lat: null, lng: null,
      organizer_name: "国立大学法人 浜松医科大学", category: "大学職員", employment_type: null,
      apply_required: true, fetched_at: fetchedAt,
    });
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

const jsonLdJobsInHamamatsu = async (html: string, sourceId: string, pageUrl: string, fetchedAt: string): Promise<ExtractedFact[]> =>
  (await extractJsonLd(html, sourceId, pageUrl, fetchedAt)).filter(f => f.kind === "job" && (f.venue_address ?? "").includes("浜松市"));

const FUKUSENKAI_URL = "https://wagasyade-saiyo.jp/fukusenkai/recruitment/detail/4277974/";
const KURETAKE_URL = "https://wagasyade-saiyo.jp/kuretakeso-hd/recruitment/detail/4261730/";
const SUZUKAKU_URL = "https://recruit.fuerubo.com/suzukaku-recruit/job-offer/detail/1434384";
const HMI_URL = "https://wagasyade-saiyo.jp/hmi/recruitment/detail/2156108/";

export type J2Extractor = (body: string, sourceId: string, fetchedAt: string) => Promise<ExtractedFact[]>;

export const J2_SOURCE_ADAPTERS: Record<string, { url: string; extract: J2Extractor }> = {
  "J2-01": { url: SUZUKI_URL, extract: extractSuzuki },
  "J2-03": { url: PHOTONICS_URL, extract: extractPhotonics },
  "J2-04": { url: SEIREI_HAMAMATSU_URL, extract: extractSeireiHamamatsu },
  "J2-05": { url: HMEDC_URL, extract: extractHmedc },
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
};
