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
};

export type FacilityPageOperatorJobCard = FacilityPageJobCard & {
  operatorName: string;
  sourceId: string | null;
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
  operator_name?: string | null;
  source_id?: string | null;
};

const trimmed = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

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
  };
}

export async function getFacilityPage(db: FacilityPageDb, facilityId: string, today: string): Promise<FacilityPage | null> {
  const row = await db.prepare(
    `SELECT f.facility_id, f.facility_kind, f.name, f.operator_org_id, o.display_name AS operator_name,
            f.address_text, f.city_name, f.town_label, f.phone, f.attributes_json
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
    `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, j.summary_short, j.updated_at
       FROM ext_jobs j
       JOIN ext_job_facilities jf ON jf.job_id = j.job_id AND jf.facility_id = ?1
      WHERE ${JOB_ACTIVE} AND ${JOB_SOURCED} AND ${JOB_GATE}
      ORDER BY j.updated_at DESC, j.job_id ASC`,
  ).bind(facilityId, today).all<JobRow>()).results ?? [];

  const operatorRows = operator
    ? (await db.prepare(
        `SELECT j.job_id, j.title, j.category, j.employment_type, j.pay_text, j.deadline_at, j.summary_short, j.updated_at,
                o.display_name AS operator_name,
                (SELECT r.source_id FROM ext_item_sources i JOIN ext_source_records r ON r.record_id = i.record_id
                  WHERE i.item_kind = 'job' AND i.item_id = j.job_id
                  ORDER BY r.last_seen_at DESC, r.record_id DESC LIMIT 1) AS source_id
           FROM ext_jobs j
           JOIN ext_orgs o ON o.org_id = j.org_id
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
      operator,
    },
    ownJobs: ownRows.map(toCard),
    operatorJobs: operatorRows && operator
      ? operatorRows.map((r) => ({
          ...toCard(r),
          operatorName: trimmed(r.operator_name) ?? operator.displayName,
          sourceId: trimmed(r.source_id),
        }))
      : null,
  };
}
