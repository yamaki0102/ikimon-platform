import { tr } from "../invasiveMapV1";
import { regionPath } from "../regionSlugs";
import { esc, jstParts, nb, renderTitleUnits } from "./eventCardV2";
import { SRC_COND, eventJstDay, jstDay } from "./eventFacts";

export const EXT_JOBS_V1_FLAG = "EXT_JOBS_V1_ENABLED";
export const JOB_SHELF_VISIBLE = 5;
export const JOB_SHELF_LOAD = 30;
export const JOB_LIST_LOAD = 500;

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export type JobSourceRef = {
  source_id: string;
  source_name: string;
  url: string;
  posted_at: string | null;
  last_seen_at: string;
  confirmed_at?: string;
  deadline_at: string | null;
  pay_text: string | null;
  employment_type: string | null;
  work_hours: string | null;
};

export type JobCardSource = { source_id: string; source_name: string; url: string; confirmed_at: string };

export type JobAd = {
  title: string;
  advertiser: string;
  advertiserUrl: string;
  periodStart: string;
  periodEnd: string;
};

export type JobConflict = { field: "pay" | "deadline"; values: { source_name: string; value: string }[] };

export const isVolunteerCategory = (category: string | null | undefined): boolean => Boolean(category && category.includes("ボランティア"));

export type JobCard = {
  job_id: string;
  title: string;
  organizer_name: string | null;
  place_label: string | null;
  place_address?: string | null;
  employment_type: string | null;
  pay_text: string | null;
  deadline_at: string | null;
  category?: string | null;
  source_names: string[];
  sources?: JobCardSource[];
  last_seen_at?: string | null;
  conflicts: JobConflict[];
  href: string;
};

export type RegionJobShelf = { items: JobCard[]; total: number };

export const jobSourcedAt = (day: string) => `EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
  LEFT JOIN ext_fetch_state f ON f.source_id=s.source_id
  WHERE i.item_kind='job' AND i.item_id=j.job_id AND ${SRC_COND}
  AND (COALESCE(f.last_success_at,(SELECT MAX(r2.last_seen_at) FROM ext_source_records r2 WHERE r2.source_id=s.source_id)) IS NULL OR date(COALESCE(f.last_success_at,(SELECT MAX(r2.last_seen_at) FROM ext_source_records r2 WHERE r2.source_id=s.source_id)),'+9 hours')>=date(${day},'-7 days')))`;
export const JOB_SOURCED = jobSourcedAt("?2");
export const JOB_ACTIVE = `j.status='active' AND (j.deadline_at IS NULL OR substr(j.deadline_at,1,10)>=?2)`;
export const JOB_GATE = `j.city_unit_id IS NOT NULL AND EXISTS (SELECT 1 FROM ext_orgs og WHERE og.org_id=j.org_id AND og.display_name IS NOT NULL AND og.display_name<>'')`;

type RecordRow = {
  item_id: string;
  url: string;
  raw_json: string | null;
  last_seen_at: string;
  confirmed_at?: string | null;
  source_id: string;
  source_name: string;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function toRef(r: RecordRow): JobSourceRef {
  let raw: Record<string, unknown> = {};
  try { const p = JSON.parse(r.raw_json ?? "{}"); if (p && typeof p === "object") raw = p as Record<string, unknown>; } catch { /* keep empty */ }
  return {
    source_id: r.source_id,
    source_name: r.source_name.trim(),
    url: r.url,
    posted_at: str(raw.starts_at),
    last_seen_at: r.last_seen_at,
    confirmed_at: str(r.confirmed_at) ?? r.last_seen_at,
    deadline_at: str(raw.apply_deadline),
    pay_text: str(raw.pay_text),
    employment_type: str(raw.employment_type),
    work_hours: str(raw.work_hours),
  };
}

export function jobCardSources(refs: readonly JobSourceRef[]): JobCardSource[] {
  const byId = new Map<string, JobSourceRef>();
  for (const r of refs) {
    if (!/^https?:\/\//i.test(r.url)) continue;
    const prev = byId.get(r.source_id);
    const nextAt = r.confirmed_at ?? r.last_seen_at;
    const prevAt = prev ? prev.confirmed_at ?? prev.last_seen_at : "";
    if (!prev || nextAt > prevAt) byId.set(r.source_id, r);
  }
  return [...byId.values()].map((r) => ({ source_id: r.source_id, source_name: r.source_name, url: r.url, confirmed_at: r.confirmed_at ?? r.last_seen_at }));
}

export function sourceConfirmedDay(card: JobCard): string {
  const dates = [
    ...(card.sources ?? []).map((s) => s.confirmed_at),
    ...(card.sources?.length ? [] : [card.last_seen_at ?? ""]),
  ].filter((v): v is string => Boolean(v));
  return dates.reduce<string>((max, d) => (eventJstDay(d) > max ? eventJstDay(d) : max), "");
}

const jaTitleCollator = typeof Intl !== "undefined" && typeof Intl.Collator === "function"
  ? new Intl.Collator("ja", { sensitivity: "base" })
  : null;

export function sortJobListItems(items: readonly JobCard[]): JobCard[] {
  return items.slice().sort((a, b) => {
    const da = sourceConfirmedDay(a);
    const db = sourceConfirmedDay(b);
    if (da !== db) return da < db ? 1 : -1;
    const ta = a.title.normalize("NFKC").trim();
    const tb = b.title.normalize("NFKC").trim();
    const cmp = jaTitleCollator ? jaTitleCollator.compare(ta, tb) : (ta < tb ? -1 : ta > tb ? 1 : 0);
    if (cmp !== 0) return cmp;
    return a.job_id.localeCompare(b.job_id);
  });
}

const payKey = (v: string): string => v.normalize("NFKC").replace(/\s+/g, "");

export function jobConflicts(refs: readonly JobSourceRef[]): JobConflict[] {
  const out: JobConflict[] = [];
  const pay = refs.filter((r) => r.pay_text);
  if (new Set(pay.map((r) => payKey(r.pay_text!))).size > 1) out.push({ field: "pay", values: pay.map((r) => ({ source_name: r.source_name, value: r.pay_text! })) });
  const dl = refs.filter((r) => r.deadline_at);
  if (new Set(dl.map((r) => r.deadline_at!.slice(0, 10))).size > 1) out.push({ field: "deadline", values: dl.map((r) => ({ source_name: r.source_name, value: r.deadline_at!.slice(0, 10) })) });
  return out;
}

export function fetchedLabel(lang: Lang, iso: string): string {
  const p = jstParts(iso);
  return lang === "ja" ? `${p.ymd.slice(0, 4)}年${p.month}月${p.day}日` : p.ymd;
}

export function dayLabel(lang: Lang, iso: string): string {
  const p = jstParts(iso);
  return lang === "ja" ? `${p.month}月${p.day}日` : `${p.month}/${p.day}`;
}

export async function loadRefs(db: Db, ids: readonly string[]): Promise<Map<string, JobSourceRef[]>> {
  const map = new Map<string, JobSourceRef[]>();
  if (ids.length === 0) return map;
  const rows = (await db.prepare(
    `SELECT i.item_id, r.url, r.raw_json, r.last_seen_at, s.source_id, s.name AS source_name,
            COALESCE(f.last_success_at, r.last_seen_at) AS confirmed_at
       FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
       LEFT JOIN ext_fetch_state f ON f.source_id=s.source_id
      WHERE i.item_kind='job' AND i.item_id IN (SELECT value FROM json_each(?1)) AND ${SRC_COND}
      ORDER BY i.item_id, CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id`,
  ).bind(JSON.stringify(ids)).all<RecordRow>()).results ?? [];
  for (const r of rows) {
    const list = map.get(r.item_id) ?? [];
    list.push(toRef(r));
    map.set(r.item_id, list);
  }
  return map;
}

type ShelfRow = {
  job_id: string;
  title: string;
  category: string | null;
  employment_type: string | null;
  pay_text: string | null;
  deadline_at: string | null;
  place_name: string | null;
  place_address: string | null;
  ward_name: string | null;
  organizer_name: string | null;
};

export type JobFilter = { kind: "work" | "volunteer" | null; cat: string | null; q: string | null; ward: string | null };
export type JobCatGroup = { name: string; count: number };
export type JobListResult = RegionJobShelf & { groups: JobCatGroup[]; wards: JobCatGroup[]; applied: JobFilter };

const CAT_GROUP_SQL = `CASE WHEN instr(j.category, '＞') > 0 THEN trim(substr(j.category, 1, instr(j.category, '＞') - 1)) ELSE trim(COALESCE(j.category, '')) END`;
const NO_FILTER: JobFilter = { kind: null, cat: null, q: null, ward: null };

async function loadJobCatGroups(db: Db, scopeSql: string, scopeBind: string, day: string): Promise<JobCatGroup[]> {
  try {
    const rows = (await db.prepare(
      `SELECT ${CAT_GROUP_SQL} AS grp, COUNT(*) AS n FROM ext_jobs j WHERE ${scopeSql} AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE} GROUP BY grp HAVING grp NOT IN ('', 'job', 'ボランティア募集') AND n >= 3 ORDER BY n DESC, grp ASC LIMIT 12`,
    ).bind(scopeBind, day).all<{ grp: string; n: number }>()).results ?? [];
    return rows.map((r) => ({ name: r.grp, count: Number(r.n) }));
  } catch {
    return [];
  }
}

function jobFilterParts(filter: JobFilter, groups: JobCatGroup[], firstBind: number, wards: JobCatGroup[] = []): { sql: string; binds: string[]; applied: JobFilter } {
  const applied: JobFilter = { kind: filter.kind, cat: filter.cat && groups.some((g) => g.name === filter.cat) ? filter.cat : null, q: filter.q, ward: filter.ward && wards.some((w) => w.name === filter.ward) ? filter.ward : null };
  const parts: string[] = [];
  const binds: string[] = [];
  let at = firstBind;
  if (applied.kind === "volunteer") parts.push("COALESCE(j.category, '') LIKE '%ボランティア%'");
  if (applied.kind === "work") parts.push("COALESCE(j.category, '') NOT LIKE '%ボランティア%'");
  if (applied.cat) { parts.push(`${CAT_GROUP_SQL} = ?${at}`); binds.push(applied.cat); at += 1; }
  if (applied.q) { parts.push(`(instr(j.title, ?${at}) > 0 OR instr(COALESCE(j.category, ''), ?${at}) > 0 OR instr(COALESCE(o.display_name, ''), ?${at}) > 0)`); binds.push(applied.q); at += 1; }
  if (applied.ward) { parts.push(`w.name_ja = ?${at}`); binds.push(applied.ward); at += 1; }
  return { sql: parts.length ? ` AND ${parts.join(" AND ")}` : "", binds, applied };
}

async function loadJobWards(db: Db, cityCode: string, day: string): Promise<JobCatGroup[]> {
  try {
    const rows = (await db.prepare(
      `SELECT w.name_ja AS grp, COUNT(*) AS n FROM ext_jobs j JOIN ext_places p ON p.place_id=j.place_id JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward' WHERE j.city_unit_id=?1 AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE} GROUP BY w.name_ja ORDER BY n DESC, w.name_ja ASC`,
    ).bind(cityCode, day).all<{ grp: string; n: number }>()).results ?? [];
    return rows.map((r) => ({ name: r.grp, count: Number(r.n) }));
  } catch {
    return [];
  }
}

const NEWEST_CONFIRMED_SQL = `date(COALESCE((SELECT MAX(COALESCE(f.last_success_at, (SELECT MAX(r2.last_seen_at) FROM ext_source_records r2 WHERE r2.source_id=s.source_id))) FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id LEFT JOIN ext_fetch_state f ON f.source_id=s.source_id WHERE i.item_kind='job' AND i.item_id=j.job_id AND ${SRC_COND}), ''), '+9 hours')`;

async function loadJobs(db: Db, area: string, now: Date, hrefBase: string, cap: number, filter?: JobFilter | null, order: "deadline" | "confirmed" = "deadline"): Promise<RegionJobShelf & { groups?: JobCatGroup[]; wards?: JobCatGroup[]; applied?: JobFilter }> {
  const empty: RegionJobShelf = { items: [], total: 0 };
  try {
    const city = await db.prepare("SELECT code FROM admin_units WHERE level='city' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ code: string }>();
    if (!city) return empty;
    const day = jstDay(now);
    const groups = filter ? await loadJobCatGroups(db, "j.city_unit_id=?1", city.code, day) : [];
    const wards = filter ? await loadJobWards(db, city.code, day) : [];
    const fp = filter ? jobFilterParts(filter, groups, 3, wards) : { sql: "", binds: [] as string[], applied: NO_FILTER };
    const where = `j.city_unit_id=?1 AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}${fp.sql}`;
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ext_jobs j LEFT JOIN ext_orgs o ON o.org_id=j.org_id LEFT JOIN ext_places p ON p.place_id=j.place_id LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward' WHERE ${where}`).bind(city.code, day, ...fp.binds).first<{ n: number }>();
    const total = Number(totalRow?.n ?? 0);
    if (total <= 0) return filter ? { ...empty, groups, wards, applied: fp.applied } : empty;
    const limit = Math.max(1, cap);
    const rows = (await db.prepare(
      `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, p.name AS place_name, p.address_text AS place_address, w.name_ja AS ward_name, o.display_name AS organizer_name
         FROM ext_jobs j
         LEFT JOIN ext_places p ON p.place_id=j.place_id
         LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
         LEFT JOIN ext_orgs o ON o.org_id=j.org_id
        WHERE ${where}
        ORDER BY ${order === "confirmed" ? `${NEWEST_CONFIRMED_SQL} DESC, ` : ""}j.deadline_at IS NULL, j.deadline_at ASC, j.job_id ASC LIMIT ?${3 + fp.binds.length}`,
    ).bind(city.code, day, ...fp.binds, limit).all<ShelfRow>()).results ?? [];
    const refs = await loadRefs(db, rows.map((r) => r.job_id));
    const items: JobCard[] = rows.map((r) => {
      const list = refs.get(r.job_id) ?? [];
      return {
        job_id: r.job_id,
        title: r.title,
        organizer_name: r.organizer_name?.trim() || null,
        place_label: r.ward_name?.trim() || null,
        place_address: r.place_address?.trim() || null,
        employment_type: r.employment_type?.trim() || null,
        pay_text: r.pay_text?.trim() || null,
        deadline_at: r.deadline_at?.trim() || null,
        category: r.category,
        source_names: [...new Set(list.map((x) => x.source_name))],
        sources: jobCardSources(list),
        last_seen_at: list.reduce<string | null>((m, x) => (m === null || (x.confirmed_at ?? x.last_seen_at) > m ? (x.confirmed_at ?? x.last_seen_at) : m), null),
        conflicts: jobConflicts(list),
        href: `${hrefBase}/jobs/${encodeURIComponent(r.job_id)}`,
      };
    }).filter((c) => c.source_names.length > 0);
    return filter ? { items, total: Math.max(total, items.length), groups, wards, applied: fp.applied } : { items, total: Math.max(total, items.length) };
  } catch {
    return empty;
  }
}

export async function loadRegionJobShelf(db: Db, area: string, now: Date = new Date(), options: { hrefBase: string; limit?: number }): Promise<RegionJobShelf> {
  const limit = Math.max(1, Math.min(JOB_SHELF_LOAD, Math.trunc(options.limit ?? JOB_SHELF_LOAD)));
  return loadJobs(db, area, now, options.hrefBase, limit);
}

type FrontShelfRow = ShelfRow & { city_name: string | null };

export async function loadFrontJobShelf(db: Db, lang: Lang, now: Date = new Date(), limit = 4): Promise<RegionJobShelf> {
  const empty: RegionJobShelf = { items: [], total: 0 };
  try {
    const day = jstDay(now);
    const where = `${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}`;
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ext_jobs j LEFT JOIN ext_orgs o ON o.org_id=j.org_id WHERE ${where}`).bind(day, day).first<{ n: number }>();
    const total = Number(totalRow?.n ?? 0);
    if (total <= 0) return empty;
    const cap = Math.max(1, Math.min(8, Math.trunc(limit)));
    const rows = (await db.prepare(
      `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, p.name AS place_name, p.address_text AS place_address, w.name_ja AS ward_name, o.display_name AS organizer_name, c.name_ja AS city_name
         FROM ext_jobs j
         LEFT JOIN ext_places p ON p.place_id=j.place_id
         LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
         LEFT JOIN admin_units c ON c.code=j.city_unit_id AND c.level='city'
         LEFT JOIN ext_orgs o ON o.org_id=j.org_id
        WHERE ${where}
        ORDER BY j.deadline_at IS NULL, j.deadline_at ASC, j.job_id ASC LIMIT ?3`,
    ).bind(day, day, cap).all<FrontShelfRow>()).results ?? [];
    const refs = await loadRefs(db, rows.map((r) => r.job_id));
    const items: JobCard[] = rows.map((r) => {
      const list = refs.get(r.job_id) ?? [];
      return {
        job_id: r.job_id,
        title: r.title,
        organizer_name: r.organizer_name?.trim() || null,
        place_label: r.city_name?.trim() || r.ward_name?.trim() || null,
        place_address: r.place_address?.trim() || null,
        employment_type: r.employment_type?.trim() || null,
        pay_text: r.pay_text?.trim() || null,
        deadline_at: r.deadline_at?.trim() || null,
        category: r.category,
        source_names: [...new Set(list.map((x) => x.source_name))],
        sources: jobCardSources(list),
        last_seen_at: list.reduce<string | null>((m, x) => (m === null || (x.confirmed_at ?? x.last_seen_at) > m ? (x.confirmed_at ?? x.last_seen_at) : m), null),
        conflicts: jobConflicts(list),
        href: r.city_name ? `${regionPath(lang, r.city_name)}/jobs/${encodeURIComponent(r.job_id)}` : `/${lang}/jobs`,
      };
    }).filter((c) => c.source_names.length > 0);
    return { items, total: Math.max(total, items.length) };
  } catch {
    return empty;
  }
}

export function renderFrontJobShelf(lang: Lang, data: RegionJobShelf | null | undefined): string {
  const items = data?.items ?? [];
  if (items.length === 0) return "";
  const total = Math.max(data?.total ?? 0, items.length);
  const cards = items.map((c) => renderJobCard(lang, c)).join("");
  return `<section class="zfp-jobs" data-front-shelf="jobs"><h2>${tr(lang, "仕事欄", "Openings")}<small>${tr(lang, `${total}件`, `${total}`)}</small></h2><p class="jb-note">${tr(lang, "市や会社・団体のページから集めた募集です", "Openings collected from city and organization pages")}</p>${cards}<a class="jb-all" href="/${lang}/regions/jp/shizuoka/jobs">${tr(lang, "募集をすべて見る", "See all openings")}</a><p class="jb-foot">${tr(lang, "応募は、それぞれの元のページからお願いします。", "Apply on the original page.")}</p></section>`;
}

export async function loadRegionJobList(db: Db, area: string, now: Date = new Date(), options: { hrefBase: string; filter?: JobFilter | null }): Promise<JobListResult> {
  const r = await loadJobs(db, area, now, options.hrefBase, JOB_LIST_LOAD, options.filter ?? null, "confirmed");
  return { items: sortJobListItems(r.items), total: r.total, groups: r.groups ?? [], wards: r.wards ?? [], applied: r.applied ?? NO_FILTER };
}

export type PrefectureJobList = RegionJobShelf & { cities: { name: string; count: number }[]; groups: JobCatGroup[]; applied: JobFilter };

type PrefRow = ShelfRow & { city_name: string | null };

export async function loadPrefectureJobList(db: Db, area: string, now: Date = new Date(), options: { hrefFor: (cityName: string) => string; filter?: JobFilter | null }): Promise<PrefectureJobList> {
  const empty: PrefectureJobList = { items: [], total: 0, cities: [], groups: [], applied: NO_FILTER };
  try {
    const pref = await db.prepare("SELECT code FROM admin_units WHERE level='pref' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ code: string }>();
    if (!pref) return empty;
    const day = jstDay(now);
    const scopeWhere = `j.city_unit_id LIKE ?1 || '%' AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}`;
    const groups = await loadJobCatGroups(db, "j.city_unit_id LIKE ?1 || '%'", pref.code, day);
    const fp = jobFilterParts({ ...(options.filter ?? NO_FILTER), ward: null }, groups, 3);
    const where = `${scopeWhere}${fp.sql}`;
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ext_jobs j LEFT JOIN ext_orgs o ON o.org_id=j.org_id WHERE ${where}`).bind(pref.code, day, ...fp.binds).first<{ n: number }>();
    const total = Number(totalRow?.n ?? 0);
    const cityRows = (await db.prepare(
      `SELECT a.name_ja AS name, COUNT(*) AS n FROM ext_jobs j JOIN admin_units a ON a.code=j.city_unit_id AND a.level='city' WHERE ${scopeWhere} GROUP BY j.city_unit_id ORDER BY n DESC, a.name_ja ASC`,
    ).bind(pref.code, day).all<{ name: string; n: number }>()).results ?? [];
    const cities = cityRows.map((r) => ({ name: r.name, count: Number(r.n) }));
    if (total <= 0) return { items: [], total: 0, cities, groups, applied: fp.applied };
    const rows = (await db.prepare(
      `SELECT j.job_id, j.title, j.employment_type, j.pay_text, j.deadline_at, p.name AS place_name, p.address_text AS place_address, w.name_ja AS ward_name, o.display_name AS organizer_name, c.name_ja AS city_name
         FROM ext_jobs j
         LEFT JOIN ext_places p ON p.place_id=j.place_id
         LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
         LEFT JOIN admin_units c ON c.code=j.city_unit_id AND c.level='city'
         LEFT JOIN ext_orgs o ON o.org_id=j.org_id
        WHERE ${where}
        ORDER BY ${NEWEST_CONFIRMED_SQL} DESC, j.deadline_at IS NULL, j.deadline_at ASC, j.job_id ASC LIMIT ?${3 + fp.binds.length}`,
    ).bind(pref.code, day, ...fp.binds, JOB_LIST_LOAD).all<PrefRow>()).results ?? [];
    const refs = await loadRefs(db, rows.map((r) => r.job_id));
    const items: JobCard[] = rows.map((r) => {
      const list = refs.get(r.job_id) ?? [];
      const cityName = r.city_name?.trim() || null;
      return {
        job_id: r.job_id,
        title: r.title,
        organizer_name: r.organizer_name?.trim() || null,
        place_label: [cityName, r.ward_name?.trim() || null].filter(Boolean).join("・") || null,
        place_address: r.place_address?.trim() || null,
        employment_type: r.employment_type?.trim() || null,
        pay_text: r.pay_text?.trim() || null,
        deadline_at: r.deadline_at?.trim() || null,
        source_names: [...new Set(list.map((x) => x.source_name))],
        sources: jobCardSources(list),
        last_seen_at: list.reduce<string | null>((m, x) => (m === null || (x.confirmed_at ?? x.last_seen_at) > m ? (x.confirmed_at ?? x.last_seen_at) : m), null),
        conflicts: jobConflicts(list),
        href: cityName ? `${options.hrefFor(cityName)}/jobs/${encodeURIComponent(r.job_id)}` : "",
      };
    }).filter((c) => c.source_names.length > 0 && c.href !== "");
    return { items: sortJobListItems(items), total: Math.max(total, items.length), cities, groups, applied: fp.applied };
  } catch {
    return empty;
  }
}

export async function loadJobCityNav(db: Db, scope: "city" | "pref", area: string, now: Date = new Date()): Promise<string[]> {
  const fallback = scope === "city" ? [area] : [];
  try {
    const day = jstDay(now);
    const codeRow = scope === "pref"
      ? await db.prepare("SELECT code AS pref_code FROM admin_units WHERE level='pref' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ pref_code: string }>()
      : await db.prepare("SELECT p.code AS pref_code FROM admin_units c JOIN admin_units p ON p.level='pref' AND substr(c.code,1,2)=p.code WHERE c.level='city' AND c.name_ja=?1 ORDER BY c.code LIMIT 1").bind(area).first<{ pref_code: string }>();
    if (!codeRow?.pref_code) return fallback;
    const rows = (await db.prepare(
      `SELECT c.name_ja AS name, COUNT(*) AS n FROM ext_jobs j JOIN admin_units c ON c.code=j.city_unit_id AND c.level='city'
        WHERE substr(c.code,1,2)=?1 AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}
        GROUP BY c.code ORDER BY n DESC, c.name_ja ASC`,
    ).bind(codeRow.pref_code, day).all<{ name: string; n: number }>()).results ?? [];
    const names = rows.map((r) => r.name);
    if (scope === "city" && !names.includes(area)) names.push(area);
    return names;
  } catch {
    return fallback;
  }
}

export type ExtJobDetail = {
  job_id: string;
  title: string;
  category: string | null;
  organizer_name: string | null;
  venue_name: string | null;
  place_address?: string | null;
  ward_name: string | null;
  city_name: string | null;
  employment_type: string | null;
  pay_text: string | null;
  work_hours: string | null;
  deadline_at: string | null;
  summary_short: string | null;
  sources: JobSourceRef[];
  facilities?: { facility_id: string; name: string }[];
  expired?: boolean;
};

type DetailRow = {
  job_id: string;
  title: string;
  category: string | null;
  employment_type: string | null;
  pay_text: string | null;
  deadline_at: string | null;
  place_name: string | null;
  place_address: string | null;
  ward_name: string | null;
  city_name: string | null;
  organizer_name: string | null;
  summary_short: string | null;
  status: string;
};

export async function loadExtJobDetail(db: Db, id: string, now: Date = new Date()): Promise<ExtJobDetail | null> {
  if (!/^xj_[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  try {
    const row = await db.prepare(
      `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, j.summary_short, j.status, p.name AS place_name, p.address_text AS place_address, w.name_ja AS ward_name, c.name_ja AS city_name, o.display_name AS organizer_name
         FROM ext_jobs j
         LEFT JOIN ext_places p ON p.place_id=j.place_id
         LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
         LEFT JOIN admin_units c ON c.code=j.city_unit_id AND c.level='city'
         LEFT JOIN ext_orgs o ON o.org_id=j.org_id
        WHERE j.job_id=?1 AND (j.status='expired' OR (j.status='active' AND (j.deadline_at IS NULL OR substr(j.deadline_at,1,10)>=?2))) AND ${JOB_SOURCED} AND ${JOB_GATE}
        LIMIT 1`,
    ).bind(id, jstDay(now)).first<DetailRow>();
    if (!row) return null;
    const sources = (await loadRefs(db, [id])).get(id) ?? [];
    const valid = sources.filter((s) => /^https?:\/\//i.test(s.url) && s.source_name !== "");
    if (valid.length === 0) return null;
    let facilities: { facility_id: string; name: string }[] = [];
    try {
      const frows = await db.prepare(
        `SELECT f.facility_id, f.name FROM ext_job_facilities jf JOIN ext_facilities f ON f.facility_id = jf.facility_id WHERE jf.job_id = ?1 AND f.status = 'active' ORDER BY f.name ASC`,
      ).bind(id).all<{ facility_id: string; name: string }>();
      facilities = (frows.results ?? []).map((f) => ({ facility_id: f.facility_id, name: f.name?.trim() ?? "" })).filter((f) => f.facility_id !== "" && f.name !== "");
    } catch { facilities = []; }
    return {
      job_id: row.job_id,
      title: row.title,
      category: row.category?.trim() || null,
      organizer_name: row.organizer_name?.trim() || null,
      venue_name: row.place_name?.trim() || null,
      place_address: row.place_address?.trim() || null,
      ward_name: row.ward_name?.trim() || null,
      city_name: row.city_name?.trim() || null,
      employment_type: row.employment_type?.trim() || null,
      pay_text: row.pay_text?.trim() || null,
      summary_short: row.summary_short?.trim() || null,
      work_hours: valid.find((s) => s.work_hours)?.work_hours ?? null,
      deadline_at: row.deadline_at?.trim() || null,
      sources: valid,
      facilities,
      expired: row.status === "expired" || Boolean(row.deadline_at && row.deadline_at.slice(0, 10) < jstDay(now)),
    };
  } catch {
    return null;
  }
}

export function conflictText(lang: Lang, c: JobConflict): string {
  const label = c.field === "pay" ? tr(lang, "給与の表記", "The pay") : tr(lang, "締切", "The deadline");
  const list = c.values.map((v) => `${esc(v.source_name)}：${nb(c.field === "deadline" ? dayLabel(lang, v.value) : v.value)}`).join(tr(lang, "／", " / "));
  return `${label}${tr(lang, "が掲載元で違います", " differs between sources")}（${list}）`;
}

export const JOB_CSS = `
.jb-note{margin:2px 0 0;font-size:14.5px;line-height:1.65;color:#55615A}
.jb-card{position:relative;margin-top:12px;padding:14px 16px;color:#17211B;background:#F7F7F3;border:1.5px solid #55615A;border-radius:14px}
.jb-card[hidden]{display:none}
.jb-ti{margin:0;font-size:19px;font-weight:800;line-height:1.5;overflow-wrap:break-word}
.jb-link{color:#17211B;text-decoration:none}
.jb-link::after{content:"";position:absolute;inset:0;border-radius:14px}
.ev2-nw{white-space:nowrap}
.jb-org{margin:2px 0 0;font-size:15.5px;font-weight:700;color:#55615A}
.jb-facts{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.jb-f{display:inline-block;padding:2px 9px;font-size:14px;font-weight:700;color:#17211B;border:1.5px solid #55615A;border-radius:7px}
.jb-diff{margin:9px 0 0;padding-left:10px;font-size:13.5px;font-weight:800;color:#17211B;border-left:4px solid #143F2E}
.jb-kind{display:inline-block;margin:0 0 6px;padding:1px 7px;font-size:12.5px;font-weight:800;border-radius:7px;background:#143F2E;color:#F7F7F3}
.jb-srcs{margin:8px 0 0;padding-top:8px;font-size:14px;font-weight:700;color:#55615A;border-top:1px solid #55615A}
.jb-more{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:12px;padding:0 16px;font:inherit;font-size:15.5px;font-weight:800;color:#143F2E;background:#F7F7F3;border:1.5px solid #143F2E;border-radius:14px;cursor:pointer}
.jb-more[hidden]{display:none}
.jb-all{display:inline-block;margin-top:14px;font-size:15px;font-weight:700;color:#143F2E}
.jb-foot{margin:16px 0 0;font-size:14px;color:#55615A}
.jb-srcs .ev2-nw{white-space:normal}
`;

export const JOB_SHELF_SCRIPT = `(function(){
var root=document.querySelector('[data-jobs-shelf]');if(!root)return;
var b=root.querySelector('[data-jobs-more]');if(!b)return;
b.addEventListener('click',function(){[].forEach.call(root.querySelectorAll('[data-job-id][hidden]'),function(c){c.hidden=false});b.hidden=true});
})();`;

export function renderJobCard(lang: Lang, c: JobCard, hidden = false): string {
  const facts = [
    c.employment_type,
    c.pay_text,
    c.deadline_at ? tr(lang, `締切 ${dayLabel(lang, c.deadline_at)}`, `Apply by ${dayLabel(lang, c.deadline_at)}`) : null,
  ].filter((v): v is string => Boolean(v)).map((v) => `<span class="${[...v].length > 12 ? "jb-f" : "jb-f ev2-nw"}">${esc(v)}</span>`).join("");
  const meta = [c.organizer_name, c.place_label].filter((v): v is string => Boolean(v)).map(nb).join(tr(lang, "・", " · "));
  const diffs = c.conflicts.map((x) => `<p class="jb-diff" data-job-diff="${x.field}">${conflictText(lang, x)}</p>`).join("");
  const n = c.source_names.length;
  const seen = c.last_seen_at ? `${tr(lang, "　取得日：", " · Retrieved: ")}${esc(fetchedLabel(lang, c.last_seen_at))}` : "";
  const srcs = `<p class="jb-srcs" data-job-sources="${n}">${tr(lang, `掲載元 ${n}つ：`, `${n} ${n === 1 ? "source" : "sources"}: `)}${c.source_names.map(nb).join(tr(lang, "・", " · "))}${seen}</p>`;
  const kind = isVolunteerCategory(c.category) ? `<p class="jb-kind">${tr(lang, "ボランティア募集", "Volunteer opening")}</p>` : "";
  return `<article class="jb-card" data-job-id="${esc(c.job_id)}"${hidden ? " hidden" : ""}>${kind}<h3 class="jb-ti"><a class="jb-link" href="${esc(c.href)}">${renderTitleUnits(c.title)}</a></h3>${meta ? `<p class="jb-org">${meta}</p>` : ""}${facts ? `<div class="jb-facts">${facts}</div>` : ""}${diffs}${srcs}</article>`;
}

export function renderRegionJobShelf(lang: Lang, data: RegionJobShelf | null | undefined): string {
  const items = data?.items ?? [];
  if (items.length === 0) return "";
  const total = Math.max(data?.total ?? 0, items.length);
  const cards = items.map((c, i) => renderJobCard(lang, c, i >= JOB_SHELF_VISIBLE)).join("");
  const rest = items.length - JOB_SHELF_VISIBLE;
  const more = rest > 0 ? `<button type="button" class="jb-more" data-jobs-more>${tr(lang, `もっと見る（あと ${rest}件）`, `See more (${rest} more)`)}</button>` : "";
  const first = items[0]!;
  const listHref = first.href.slice(0, first.href.lastIndexOf("/jobs/") + "/jobs".length);
  const all = `<a class="jb-all" href="${esc(listHref)}">${tr(lang, "募集をすべて見る", "See all openings")}</a>`;
  return `<section data-region-shelf="jobs" id="rs-jobs" data-jobs-shelf><div class="rs-shelf-h"><h2>${tr(lang, "募集", "Openings")}<small>${tr(lang, `${total}件`, `${total}`)}</small></h2></div><p class="jb-note">${tr(lang, "市や会社・団体のページから集めた募集です", "Openings collected from city and organization pages")}</p>${cards}${more}${all}<p class="jb-foot">${tr(lang, "応募は、それぞれの元のページからお願いします。", "Apply on the original page.")}</p></section>`;
}
