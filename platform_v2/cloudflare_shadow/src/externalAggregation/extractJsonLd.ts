import type { ExtractedFact } from "./types";
import { clean, decodeEntities, normalizeDateValue, resolveUrl, sha256Hex } from "./util";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const typesOf = (t: unknown): string[] => (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === "string");
const isEventType = (t: unknown): boolean => typesOf(t).some(x => /(^|[/#])[A-Za-z]*Event$/.test(x));
const isJobPostingType = (t: unknown): boolean => typesOf(t).some(x => /(^|[/#])JobPosting$/.test(x));

function plain(v: unknown): string | null {
  return typeof v === "string" ? clean(decodeEntities(v.replace(/<[^>]+>/g, " ")), 500) : null;
}

function nameOf(v: unknown): string | null {
  if (typeof v === "string") return clean(v);
  if (Array.isArray(v)) return v.map(nameOf).find(x => x !== null) ?? null;
  if (isObj(v)) return clean(v.name);
  return null;
}

function addressOf(v: unknown): string | null {
  if (typeof v === "string") return clean(v);
  if (Array.isArray(v)) return v.map(addressOf).find(x => x !== null) ?? null;
  if (isObj(v)) {
    const parts = [v.addressRegion, v.addressLocality, v.streetAddress].filter(p => typeof p === "string") as string[];
    return clean(parts.join(""));
  }
  return null;
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

const EMPLOYMENT: Record<string, string> = {
  FULL_TIME: "正社員",
  PART_TIME: "パート",
  CONTRACTOR: "業務委託",
  TEMPORARY: "派遣",
  INTERN: "インターン",
  VOLUNTEER: "ボランティア",
  PER_DIEM: "日給",
  OTHER: "その他",
};

function employmentText(v: unknown): string | null {
  const values = (Array.isArray(v) ? v : [v])
    .filter((x): x is string => typeof x === "string")
    .map(x => EMPLOYMENT[x.toUpperCase()] ?? x);
  return values.length ? clean(values.join("・"), 100) : null;
}

const SALARY_UNIT: Record<string, string> = { HOUR: "時給", DAY: "日給", WEEK: "週給", MONTH: "月給", YEAR: "年収" };

function salaryText(v: unknown): string | null {
  if (!isObj(v)) return typeof v === "string" ? clean(v, 200) : null;
  const q = isObj(v.value) ? v.value : v;
  const n = num(q.value);
  if (n === null) return null;
  const rawUnit = typeof q.unitText === "string" ? q.unitText : typeof v.unitText === "string" ? v.unitText : "";
  const unit = rawUnit.toUpperCase();
  return clean(`${SALARY_UNIT[unit] ?? ""}${n.toLocaleString("ja-JP")}円`, 120);
}

function collect(node: unknown, events: Obj[], jobs: Obj[]): void {
  if (Array.isArray(node)) { for (const x of node) collect(x, events, jobs); return; }
  if (!isObj(node)) return;
  if (isEventType(node["@type"])) events.push(node);
  if (isJobPostingType(node["@type"])) jobs.push(node);
  for (const value of Object.values(node)) if (typeof value === "object" && value !== null) collect(value, events, jobs);
}

export async function extractJsonLd(html: string, sourceId: string, baseUrl: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const events: Obj[] = [];
  const jobs: Obj[] = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    try { collect(JSON.parse(m[1]!.trim().replace(/[\u0000-\u001f]+/g, " ")), events, jobs); } catch { continue; }
  }
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    const title = clean(e.name);
    const start = normalizeDateValue(e.startDate);
    if (title === null || start === null) continue;
    const end = normalizeDateValue(e.endDate);
    const url = resolveUrl(e.url, baseUrl) ?? resolveUrl(e["@id"], baseUrl) ?? baseUrl;
    const location = Array.isArray(e.location) ? e.location[0] : e.location;
    const loc = isObj(location) ? location : null;
    const geo = loc && isObj(loc.geo) ? loc.geo : null;
    const externalRef = (typeof e["@id"] === "string" && clean(e["@id"], 500)) || (url !== baseUrl ? url : `h:${(await sha256Hex(`${title}|${start.value}`)).slice(0, 24)}`);
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push({
      kind: "event", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: start.value, ends_at: end?.value ?? null, all_day: start.allDay,
      venue_name: loc ? clean(loc.name) : typeof location === "string" ? clean(location) : null,
      venue_address: loc ? addressOf(loc.address) : null,
      lat: geo ? num(geo.latitude) : null, lng: geo ? num(geo.longitude) : null,
      organizer_name: nameOf(e.organizer), fetched_at: fetchedAt,
    });
  }
  const jobFacts: ExtractedFact[] = [];
  const jobSeen = new Set<string>();
  for (const j of jobs) {
    const title = plain(j.title) ?? plain(j.name);
    if (title === null) continue;
    const posted = normalizeDateValue(j.datePosted);
    const startsAt = posted?.value ?? fetchedAt.slice(0, 10);
    const location = Array.isArray(j.jobLocation) ? j.jobLocation[0] : j.jobLocation;
    const place = isObj(location) ? location : null;
    const geo = place && isObj(place.geo) ? place.geo : null;
    const url = resolveUrl(j.url, baseUrl) ?? resolveUrl(j["@id"], baseUrl) ?? baseUrl;
    const rawIdentifier = Array.isArray(j.identifier) ? j.identifier[0] : j.identifier;
    const identifier = isObj(rawIdentifier) ? clean(rawIdentifier.value, 500) : null;
    const externalRef = identifier ?? (typeof j["@id"] === "string" ? clean(j["@id"], 500) : null) ?? (url !== baseUrl ? url : `h:${(await sha256Hex(`${title}|${startsAt}`)).slice(0, 24)}`);
    if (jobSeen.has(externalRef)) continue;
    jobSeen.add(externalRef);
    jobFacts.push({
      kind: "job", source_id: sourceId, external_ref: externalRef, url, title,
      starts_at: startsAt, ends_at: null, all_day: posted?.allDay ?? true,
      venue_name: place ? clean(place.name) : null,
      venue_address: place ? addressOf(place.address) : null,
      lat: geo ? num(geo.latitude) : null, lng: geo ? num(geo.longitude) : null,
      organizer_name: nameOf(j.hiringOrganization),
      category: plain(j.occupationalCategory),
      employment_type: employmentText(j.employmentType),
      pay_text: salaryText(j.baseSalary),
      apply_required: true,
      apply_deadline: normalizeDateValue(j.validThrough)?.value ?? null,
      fetched_at: fetchedAt,
    });
  }
  return [...facts, ...jobFacts];
}
