import { JOB_ACTIVE, JOB_GATE, JOB_SOURCED } from "./jobs";

type Stmt = { bind(...v: unknown[]): Stmt; all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> };
export type FacilityPageDb = { prepare(sql: string): Stmt };

export type FacilityPageJobCard = {
  jobId: string;
  title: string;
  category: string | null;
  employmentType: string | null;
  payText: string | null;
  deadlineAt: string | null;
  summaryShort: string | null;
  updatedAt: string;
  placeName: string | null;
  placeAddress: string | null;
  sourceId: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  lastSeenAt: string | null;
  jobCityName: string | null;
};

export type FacilityPageOperatorJobCard = FacilityPageJobCard & {
  operatorName: string;
};

export type FacilityPage = {
  facility: {
    facilityId: string;
    name: string;
    facilityKind: string;
    addressText: string | null;
    cityName: string | null;
    townLabel: string | null;
    phone: string | null;
    attributes: Record<string, unknown> | null;
    registrySource: string | null;
    sourceUrl: string | null;
    confirmedAt: string | null;
    zukanPlaceId: string | null;
    careersUrl: string | null;
    operator: { orgId: string; displayName: string } | null;
  };
  ownJobs: FacilityPageJobCard[];
  operatorJobs: FacilityPageOperatorJobCard[] | null;
};

type FacilityRow = {
  facility_id: string;
  facility_kind: string;
  name: string;
  operator_org_id: string | null;
  operator_name: string | null;
  address_text: string | null;
  city_name: string | null;
  town_label: string | null;
  phone: string | null;
  attributes_json: string | null;
  registry_source: string | null;
  source_url: string | null;
  confirmed_at: string | null;
  zukan_place_id: string | null;
  careers_url: string | null;
};

type JobRow = {
  job_id: string;
  title: string;
  category: string | null;
  employment_type: string | null;
  pay_text: string | null;
  deadline_at: string | null;
  summary_short: string | null;
  updated_at: string;
  place_name?: string | null;
  place_address?: string | null;
  operator_name?: string | null;
  source_id?: string | null;
  source_name?: string | null;
  source_url?: string | null;
  last_seen_at?: string | null;
  job_city_name?: string | null;
};

const trimmed = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const REGISTRY_SOURCE_LABELS: Record<string, string> = {
  shizuoka_medical_institution_list: "静岡県オープンデータ「医療機関一覧」",
};

function registrySourceLabel(value: string | null): string | null {
  if (value === null) return null;
  return REGISTRY_SOURCE_LABELS[value] ?? value;
}

const newestSource = (column: string): string =>
  `(SELECT ${column} FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id
      JOIN ext_sources s ON s.source_id = r.source_id
     WHERE i.item_kind = 'job' AND i.item_id = j.job_id
     ORDER BY r.last_seen_at DESC, r.record_id DESC LIMIT 1)`;

function parseAttributes(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toCard(row: JobRow): FacilityPageJobCard {
  return {
    jobId: row.job_id,
    title: row.title,
    category: trimmed(row.category),
    employmentType: trimmed(row.employment_type),
    payText: trimmed(row.pay_text),
    deadlineAt: trimmed(row.deadline_at),
    summaryShort: trimmed(row.summary_short),
    updatedAt: row.updated_at,
    placeName: trimmed(row.place_name),
    placeAddress: trimmed(row.place_address),
    sourceId: trimmed(row.source_id),
    sourceName: trimmed(row.source_name),
    sourceUrl: trimmed(row.source_url),
    lastSeenAt: trimmed(row.last_seen_at),
    jobCityName: trimmed(row.job_city_name),
  };
}

export async function getFacilityPage(db: FacilityPageDb, facilityId: string, today: string): Promise<FacilityPage | null> {
  const row = await db.prepare(
    `SELECT f.facility_id, f.facility_kind, f.name, f.operator_org_id, o.display_name AS operator_name,
            f.address_text, f.city_name, f.town_label, f.phone, f.attributes_json,
            f.registry_source, f.source_url, f.confirmed_at, f.zukan_place_id,
            (SELECT s.listing_url FROM ext_sources s WHERE s.facility_id = f.facility_id ORDER BY s.source_id ASC LIMIT 1) AS careers_url
       FROM ext_facilities f
       LEFT JOIN ext_orgs o ON o.org_id = f.operator_org_id
      WHERE f.facility_id = ?1 AND f.status = 'active'
      LIMIT 1`,
  ).bind(facilityId).first<FacilityRow>();
  if (!row) return null;

  const operatorOrgId = trimmed(row.operator_org_id);
  const operatorName = trimmed(row.operator_name);
  const operator = operatorOrgId && operatorName ? { orgId: operatorOrgId, displayName: operatorName } : null;

  const ownRows = (await db.prepare(
    `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, j.summary_short, j.updated_at,
            p.name AS place_name, p.address_text AS place_address,
            (SELECT name_ja FROM admin_units WHERE code = j.city_unit_id LIMIT 1) AS job_city_name,
            ${newestSource("r.source_id")} AS source_id,
            ${newestSource("s.name")} AS source_name,
            ${newestSource("s.listing_url")} AS source_url,
            ${newestSource("r.last_seen_at")} AS last_seen_at
       FROM ext_jobs j
       JOIN ext_job_facilities jf ON jf.job_id = j.job_id AND jf.facility_id = ?1
       LEFT JOIN ext_places p ON p.place_id = j.place_id
      WHERE ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}
      ORDER BY j.updated_at DESC, j.job_id ASC`,
  ).bind(facilityId, today).all<JobRow>()).results ?? [];

  const operatorRows = operator
    ? (await db.prepare(
        `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, j.summary_short, j.updated_at,
                o.display_name AS operator_name,
                p.name AS place_name, p.address_text AS place_address,
                (SELECT name_ja FROM admin_units WHERE code = j.city_unit_id LIMIT 1) AS job_city_name,
                ${newestSource("r.source_id")} AS source_id,
                ${newestSource("s.name")} AS source_name,
                ${newestSource("s.listing_url")} AS source_url,
                ${newestSource("r.last_seen_at")} AS last_seen_at
           FROM ext_jobs j
           JOIN ext_orgs o ON o.org_id = j.org_id
           LEFT JOIN ext_places p ON p.place_id = j.place_id
          WHERE j.org_id = ?1 AND ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}
            AND NOT EXISTS (SELECT 1 FROM ext_job_facilities jf WHERE jf.job_id = j.job_id)
          ORDER BY j.updated_at DESC, j.job_id ASC`,
      ).bind(operator.orgId, today).all<JobRow>()).results ?? []
    : null;

  return {
    facility: {
      facilityId: row.facility_id,
      name: row.name,
      facilityKind: row.facility_kind,
      addressText: trimmed(row.address_text),
      cityName: trimmed(row.city_name),
      townLabel: trimmed(row.town_label),
      phone: trimmed(row.phone),
      attributes: parseAttributes(row.attributes_json),
      registrySource: registrySourceLabel(trimmed(row.registry_source)),
      sourceUrl: trimmed(row.source_url),
      confirmedAt: trimmed(row.confirmed_at),
      zukanPlaceId: trimmed(row.zukan_place_id),
      careersUrl: trimmed(row.careers_url),
      operator,
    },
    ownJobs: ownRows.map(toCard),
    operatorJobs: operatorRows && operator
      ? operatorRows.map((r) => ({
          ...toCard(r),
          operatorName: trimmed(r.operator_name) ?? operator.displayName,
        }))
      : null,
  };
}
