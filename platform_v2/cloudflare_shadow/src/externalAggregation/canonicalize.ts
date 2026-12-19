import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { loadAdminIndexForBbox } from "./adminLookup";
import { dedupeKey } from "./dedupe";
import { computeEventTags, eventCategoryChipCaseSql, eventCategoryChipKey, eventJstDay, jstDay, resolveEventFeeText } from "./eventFacts";
import { classifyEventTopic } from "./eventTopics";
import type { ExtDb, ExtractedFact } from "./types";
import { sha256Hex } from "./util";
import { normalizeName, resolveVenue } from "./venueResolve";

export const HIDDEN_VENUE_NAME = "非公開の会場";

interface RecordRow {
  record_id: string;
  source_id: string;
  raw_json: string;
  gone_at: string | null;
  name: string;
  operator: string | null;
}

interface LinkedRecord {
  record_id: string;
  source_id: string;
  raw_json: string;
  gone_at: string | null;
  url: string;
  first_seen_at: string;
  last_seen_at: string;
  source_name: string;
}

interface EventRow {
  event_id: string;
  org_id: string | null;
  place_id: string | null;
  title: string;
  category: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: number;
  fee_text: string | null;
  audience: string | null;
  summary_short: string | null;
  status: string;
  city_unit_id: string | null;
  updated_at: string;
  fee_basic: string | null;
  fee_free: number | null;
  kids: number | null;
  indoor: number | null;
  apply_required: number | null;
  capacity_text: string | null;
  topic: string;
  topic_ready: number;
  category_key: string;
  sourced: number;
  ward_code: string;
  ward_name: string | null;
  place_name: string | null;
  zukan_place_id: string | null;
  organizer_name: string | null;
  start_day: string;
  end_day: string;
  fee_state: string;
  kids_flag: number;
  rain_flag: number;
  noreserve_flag: number;
  rep_record_id: string | null;
  rep_url: string | null;
  rep_source_name: string | null;
  rep_fetched_at: string | null;
  rep_first_seen_at: string;
}

interface FactView {
  city: string;
  topic: string;
  feeState: string;
  kidsFlag: number;
  rainFlag: number;
  noreserveFlag: number;
  wardCode: string;
  wardName: string;
  categoryChip: string;
  startDay: string;
  endDay: string;
  firstSeen: string;
  startsAt: string;
  eventId: string;
  feeFree: number | null;
  kids: number | null;
  indoor: number | null;
  applyRequired: number | null;
}

type AggScope = "base" | "ward" | "category" | "ward_category";
type AggBasis = "all" | "day" | "start";

interface DisplayInfo {
  placeName: string | null;
  wardCode: string;
  wardName: string | null;
  zukanPlaceId: string | null;
  organizerName: string | null;
}

interface DerivedInput {
  title: string;
  category: string | null;
  audience: string | null;
  starts_at: string;
  ends_at: string | null;
  summaryShort: string | null;
  baseFeeText: string | null;
  fact: Partial<ExtractedFact>;
  placeName: string | null;
  nowMs: number;
}

interface DerivedColumns {
  fee_basic: string | null;
  fee_free: number | null;
  kids: number | null;
  indoor: number | null;
  apply_required: number | null;
  capacity_text: string | null;
  fee_text: string | null;
  fee_state: string;
  kids_flag: number;
  rain_flag: number;
  noreserve_flag: number;
  topic: string;
  kind: string;
  start_day: string;
  end_day: string;
}

const OFFICIAL_PATTERN = /市|県|財団|科学館|動物園|美術館|図書館|博物館|公社|ビューロー|協会|役所/;

const boolInt = (value: unknown): number | null =>
  value === true ? 1 : value === false ? 0 : value === 1 ? 1 : value === 0 ? 0 : null;

export function orgType(name: string): string {
  if (/株式会社|有限会社|合同会社|（株）/.test(name.normalize("NFKC").replace(/\(株\)/g, "株式会社"))) return "company";
  if (/市役所|県庁|町役場|村役場|市$|県$|区役所|教育委員会/.test(name)) return "government";
  if (/図書館|美術館|科学館|動物園|博物館|公民館|センター/.test(name)) return "facility";
  if (/NPO|法人|協会|財団|組合/.test(name)) return "nonprofit";
  return "unknown";
}

const PENDING_SQL = `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,s.name,s.operator FROM ext_source_records r
  JOIN ext_sources s ON s.source_id=r.source_id
  WHERE r.kind='event' AND (
    NOT EXISTS (SELECT 1 FROM ext_item_sources i WHERE i.item_kind='event' AND i.record_id=r.record_id)
    OR (r.gone_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_events e ON e.event_id=i.item_id
      WHERE i.item_kind='event' AND i.record_id=r.record_id AND e.status!='hidden'
        AND NOT EXISTS (SELECT 1 FROM ext_item_sources i2 JOIN ext_source_records r2 ON r2.record_id=i2.record_id
          WHERE i2.item_kind='event' AND i2.item_id=i.item_id AND r2.gone_at IS NULL)))
    OR (r.gone_at IS NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_events e ON e.event_id=i.item_id
      WHERE i.item_kind='event' AND i.record_id=r.record_id AND e.status='hidden'))
  ) ORDER BY r.record_id LIMIT ?`;

const BACKFILL_SQL = `SELECT e.event_id FROM ext_events e WHERE e.topic_ready=1 AND (
  (COALESCE(e.category,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND COALESCE(CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json,'$.category') END,'')<>''))
  OR (COALESCE(e.fee_text,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json)
       AND (COALESCE(json_extract(r.raw_json,'$.fee_basic'),'')<>'' OR json_extract(r.raw_json,'$.fee_free')=1)))
  OR (COALESCE(e.fee_text,'')<>'無料' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND json_extract(r.raw_json,'$.fee_free')=1 AND COALESCE(json_extract(r.raw_json,'$.fee_basic'),'') IN ('','0円','0','無料')))
  OR (COALESCE(e.audience,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND json_extract(r.raw_json,'$.kids')=1))
  OR (e.fee_basic IS NULL AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND COALESCE(json_extract(r.raw_json,'$.fee_basic'),'')<>''))
  OR (e.capacity_text IS NULL AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND COALESCE(json_extract(r.raw_json,'$.capacity_text'),'')<>''))
  OR e.place_id IN (SELECT p.place_id FROM ext_places p WHERE p.admin_unit_id IS NOT NULL
     AND p.admin_unit_id NOT IN (SELECT code FROM admin_units WHERE level IN ('city','ward') AND valid_to IS NULL))
  ) ORDER BY e.event_id LIMIT ?`;

const REP_SQL = `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,r.url,r.first_seen_at,r.last_seen_at,s.name AS source_name
  FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
  WHERE i.item_kind='event' AND i.item_id=? AND r.gone_at IS NULL AND s.terms_status<>'blocked'
    AND r.url LIKE 'http%' AND trim(s.name)<>''
  ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1`;

function deriveColumns(input: DerivedInput): DerivedColumns {
  const fact = input.fact;
  const feeBasic = typeof fact.fee_basic === "string" ? fact.fee_basic : fact.fee_basic == null ? null : String(fact.fee_basic);
  const feeFree = fact.fee_free === true ? 1 : fact.fee_free === false ? 0 : null;
  const kids = boolInt(fact.kids);
  const indoor = boolInt(fact.indoor);
  const applyRequired = boolInt(fact.apply_required);
  const capacity = typeof fact.capacity_text === "string" ? fact.capacity_text : fact.capacity_text == null ? null : String(fact.capacity_text);
  const feeText = resolveEventFeeText({ dbFeeText: input.baseFeeText, feeBasic, feeFree: fact.fee_free === undefined || fact.fee_free === null ? null : fact.fee_free === true });
  const category = input.category ?? null;
  const audience = input.audience ?? null;
  const tags = computeEventTags({
    starts_at: input.starts_at,
    ends_at: input.ends_at,
    fee_free: fact.fee_free === undefined || fact.fee_free === null ? null : fact.fee_free === true,
    fee_text: feeText,
    kids: fact.kids === undefined || fact.kids === null ? null : fact.kids === true,
    category,
    audience,
    indoor: fact.indoor === undefined || fact.indoor === null ? null : fact.indoor === true,
    venue_name: input.placeName,
    apply_required: fact.apply_required === undefined || fact.apply_required === null ? null : fact.apply_required === true,
  }, new Date(input.nowMs));
  const feeNorm = (feeText ?? "").normalize("NFKC").trim();
  const isFree = fact.fee_free === true || /^(?:0\s*円?|無料)$/u.test(feeNorm);
  const isPaid = !isFree && (/[1-9][0-9,]*\s*円/u.test(feeNorm) || feeNorm.includes("有料"));
  return {
    fee_basic: feeBasic,
    fee_free: feeFree,
    kids,
    indoor,
    apply_required: applyRequired,
    capacity_text: capacity,
    fee_text: feeText,
    fee_state: isFree ? "free" : isPaid ? "paid" : "unknown",
    kids_flag: tags.includes("kids") ? 1 : 0,
    rain_flag: tags.includes("rain") ? 1 : 0,
    noreserve_flag: tags.includes("noreserve") ? 1 : 0,
    topic: classifyEventTopic({ title: input.title, summary: input.summaryShort, category, audience }),
    kind: "event",
    start_day: eventJstDay(input.starts_at),
    end_day: eventJstDay(input.ends_at ?? input.starts_at),
  };
}

async function loadDisplayInfo(db: ExtDb, placeId: string | null, orgId: string | null, city: string | null): Promise<DisplayInfo> {
  let placeName: string | null = null;
  let wardCode = "";
  let wardName: string | null = null;
  let zukanPlaceId: string | null = null;
  if (placeId) {
    const p = await db.prepare(
      `SELECT p.name AS name,p.zukan_place_id AS zukan_place_id,p.admin_unit_id AS admin_unit_id,
              (SELECT w.name_ja FROM admin_units w WHERE w.code=p.admin_unit_id AND w.level='ward' LIMIT 1) AS ward_name,
              (SELECT w.code FROM admin_units w WHERE w.code=p.admin_unit_id AND w.level='ward' AND w.valid_to IS NULL AND (?2 IS NULL OR w.parent_code=?2) LIMIT 1) AS ward_code
       FROM ext_places p WHERE p.place_id=?1`,
    ).bind(placeId, city).first<{ name: string | null; zukan_place_id: string | null; admin_unit_id: string | null; ward_name: string | null; ward_code: string | null }>();
    if (p) {
      placeName = p.name;
      zukanPlaceId = p.zukan_place_id;
      wardName = p.ward_name;
      wardCode = p.ward_code ?? "";
    }
  }
  let organizerName: string | null = null;
  if (orgId) {
    const o = await db.prepare("SELECT display_name FROM ext_orgs WHERE org_id=?").bind(orgId).first<{ display_name: string | null }>();
    organizerName = o?.display_name ?? null;
  }
  return { placeName, wardCode, wardName, zukanPlaceId, organizerName };
}

const CATEGORY_CHIP_SQL = eventCategoryChipCaseSql("category_key");

const AGG_KEY_COLS = ["topic", "fee_state", "kids_flag", "rain_flag", "noreserve_flag"] as const;

function aggTableName(basis: AggBasis, scope: AggScope): string {
  if (basis === "all") {
    if (scope === "base") return "ext_event_counts";
    if (scope === "ward") return "ext_event_ward_counts";
    if (scope === "category") return "ext_event_category_counts";
    return "ext_event_ward_category_counts";
  }
  if (basis === "day") {
    if (scope === "base") return "ext_event_day_counts";
    if (scope === "ward") return "ext_event_day_ward_counts";
    if (scope === "category") return "ext_event_day_category_counts";
    return "ext_event_day_ward_category_counts";
  }
  if (scope === "base") return "ext_event_start_counts";
  if (scope === "ward") return "ext_event_start_ward_counts";
  if (scope === "category") return "ext_event_start_category_counts";
  return "ext_event_start_ward_category_counts";
}

function aggTableColumns(basis: AggBasis, scope: AggScope): string[] {
  const cols = ["city_unit_id"];
  if (basis !== "all") cols.push("day");
  if (scope === "ward" || scope === "ward_category") cols.push("ward_code");
  if (scope === "category" || scope === "ward_category") cols.push("category_chip");
  cols.push(...AGG_KEY_COLS);
  return cols;
}

function aggTableValues(f: FactView, basis: AggBasis, scope: AggScope, day: string): unknown[] {
  const vals: unknown[] = [f.city];
  if (basis !== "all") vals.push(day);
  if (scope === "ward" || scope === "ward_category") vals.push(f.wardCode);
  if (scope === "category" || scope === "ward_category") vals.push(f.categoryChip);
  vals.push(f.topic, f.feeState, f.kidsFlag, f.rainFlag, f.noreserveFlag);
  return vals;
}

function scopeApplies(scope: AggScope, f: FactView): boolean {
  if (scope === "base") return true;
  if (scope === "ward") return f.wardCode !== "";
  if (scope === "category") return f.categoryChip !== "";
  return f.wardCode !== "" && f.categoryChip !== "";
}

function addYmd(ymd: string, days: number): string {
  const t = Date.parse(`${ymd}T12:00:00Z`);
  if (!Number.isFinite(t)) return ymd;
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

function factDays(startDay: string, endDay: string): string[] {
  const start = (startDay || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return start ? [start] : [];
  const endRaw = (endDay || start).slice(0, 10);
  const end = /^\d{4}-\d{2}-\d{2}$/.test(endRaw) && endRaw >= start ? endRaw : start;
  const out: string[] = [];
  let cur = start;
  for (;;) {
    out.push(cur);
    if (cur >= end) break;
    const next = addYmd(cur, 1);
    if (next <= cur) break;
    cur = next;
  }
  return out;
}

function eventDayScopes(f: FactView): string[] {
  const scopes: string[] = [""];
  scopes.push(`t:${f.topic}`);
  if (f.categoryChip) scopes.push(`c:${f.categoryChip}`);
  if (f.wardCode) {
    scopes.push(`w:${f.wardCode}`);
    scopes.push(`t:${f.topic}|w:${f.wardCode}`);
    if (f.categoryChip) scopes.push(`c:${f.categoryChip}|w:${f.wardCode}`);
  }
  return [...new Set(scopes)];
}

function isEligibleEventRow(row: Pick<EventRow, "city_unit_id" | "status" | "sourced">): boolean {
  return Boolean(row.city_unit_id) && row.status === "active" && Number(row.sourced) === 1;
}

function rowToFact(row: Pick<EventRow, "event_id" | "city_unit_id" | "topic" | "fee_state" | "kids_flag" | "rain_flag" | "noreserve_flag" | "ward_code" | "category_key" | "start_day" | "end_day" | "rep_first_seen_at" | "starts_at"> & Partial<Pick<EventRow, "ward_name" | "fee_free" | "kids" | "indoor" | "apply_required" | "ends_at">>): FactView {
  const startsAt = row.starts_at ?? "";
  const startDay = (row.start_day || "").slice(0, 10) || eventJstDay(startsAt);
  const ends = row.ends_at ?? startsAt;
  const endDayRaw = (row.end_day || "").slice(0, 10) || eventJstDay(ends);
  const endDay = endDayRaw >= startDay ? endDayRaw : startDay;
  return {
    city: row.city_unit_id ?? "",
    topic: row.topic || "other",
    feeState: row.fee_state || "unknown",
    kidsFlag: Number(row.kids_flag) ? 1 : 0,
    rainFlag: Number(row.rain_flag) ? 1 : 0,
    noreserveFlag: Number(row.noreserve_flag) ? 1 : 0,
    wardCode: row.ward_code ?? "",
    wardName: row.ward_name ?? "",
    categoryChip: eventCategoryChipKey(row.category_key),
    startDay,
    endDay,
    firstSeen: row.rep_first_seen_at ?? "",
    startsAt,
    eventId: row.event_id,
    feeFree: row.fee_free == null ? null : Number(row.fee_free) ? 1 : 0,
    kids: row.kids == null ? null : Number(row.kids) ? 1 : 0,
    indoor: row.indoor == null ? null : Number(row.indoor) ? 1 : 0,
    applyRequired: row.apply_required == null ? null : Number(row.apply_required) ? 1 : 0,
  };
}

async function recomputeMinMax(db: ExtDb, basis: AggBasis, scope: AggScope, f: FactView, day: string): Promise<{ mn: string; mx: string }> {
  const conds = ["city_unit_id=?", "status='active'", "sourced=1", "topic=?", "fee_state=?", "kids_flag=?", "rain_flag=?", "noreserve_flag=?"];
  const binds: unknown[] = [f.city, f.topic, f.feeState, f.kidsFlag, f.rainFlag, f.noreserveFlag];
  if (scope === "ward" || scope === "ward_category") { conds.push("ward_code=?"); binds.push(f.wardCode); }
  if (scope === "category" || scope === "ward_category") { conds.push(`${CATEGORY_CHIP_SQL}=?`); binds.push(f.categoryChip); }
  if (basis === "day") { conds.push("start_day<=?", "end_day>=?"); binds.push(day, day); }
  if (basis === "start") { conds.push("start_day=?"); binds.push(day); }
  const row = await db.prepare(
    `SELECT COALESCE(MIN(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mn,
            COALESCE(MAX(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mx
     FROM ext_events WHERE ${conds.join(" AND ")}`,
  ).bind(...binds).first<{ mn: string; mx: string }>();
  return { mn: row?.mn ?? "", mx: row?.mx ?? "" };
}

async function adjustAgg(db: ExtDb, basis: AggBasis, scope: AggScope, f: FactView, day: string, delta: number): Promise<void> {
  const table = aggTableName(basis, scope);
  const cols = aggTableColumns(basis, scope);
  const vals = aggTableValues(f, basis, scope, day);
  const where = cols.map((c) => `${c}=?`).join(" AND ");
  const hasWardName = basis === "all" && scope === "ward";
  const existing = await db.prepare(`SELECT n,min_first_seen_at,max_first_seen_at FROM ${table} WHERE ${where}`).bind(...vals).first<{ n: number; min_first_seen_at: string; max_first_seen_at: string }>();
  const fs = f.firstSeen ?? "";
  if (delta > 0) {
    if (!existing) {
      const insertCols = [...cols, ...(hasWardName ? ["ward_name"] : []), "n", "min_first_seen_at", "max_first_seen_at"];
      const insertVals = [...vals, ...(hasWardName ? [f.wardName] : []), 1, fs, fs];
      await db.prepare(`INSERT INTO ${table} (${insertCols.join(",")}) VALUES (${insertCols.map(() => "?").join(",")})`).bind(...insertVals).run();
      return;
    }
    const oldMin = existing.min_first_seen_at ?? "";
    const oldMax = existing.max_first_seen_at ?? "";
    const min = !fs ? oldMin : !oldMin || fs < oldMin ? fs : oldMin;
    const max = !fs ? oldMax : !oldMax || fs > oldMax ? fs : oldMax;
    if (hasWardName) {
      await db.prepare(`UPDATE ${table} SET n=?,ward_name=CASE WHEN ?<>'' THEN ? ELSE ward_name END,min_first_seen_at=?,max_first_seen_at=? WHERE ${where}`)
        .bind(Number(existing.n) + 1, f.wardName, f.wardName, min, max, ...vals).run();
    } else {
      await db.prepare(`UPDATE ${table} SET n=?,min_first_seen_at=?,max_first_seen_at=? WHERE ${where}`)
        .bind(Number(existing.n) + 1, min, max, ...vals).run();
    }
    return;
  }
  if (!existing) return;
  const n = Number(existing.n) - 1;
  if (n <= 0) {
    await db.prepare(`DELETE FROM ${table} WHERE ${where}`).bind(...vals).run();
    return;
  }
  const oldMin = existing.min_first_seen_at ?? "";
  const oldMax = existing.max_first_seen_at ?? "";
  let mn = oldMin;
  let mx = oldMax;
  if (fs && (fs === oldMin || fs === oldMax)) {
    const re = await recomputeMinMax(db, basis, scope, f, day);
    mn = re.mn;
    mx = re.mx;
  }
  await db.prepare(`UPDATE ${table} SET n=?,min_first_seen_at=?,max_first_seen_at=? WHERE ${where}`).bind(n, mn, mx, ...vals).run();
}

async function adjustWardList(db: ExtDb, f: FactView, delta: number): Promise<void> {
  if (!f.wardCode) return;
  const existing = await db.prepare("SELECT n,ward_name FROM ext_event_wards WHERE city_unit_id=? AND ward_code=?")
    .bind(f.city, f.wardCode).first<{ n: number; ward_name: string }>();
  if (delta > 0) {
    if (!existing) {
      await db.prepare("INSERT INTO ext_event_wards (city_unit_id,ward_code,ward_name,n) VALUES (?,?,?,1)")
        .bind(f.city, f.wardCode, f.wardName).run();
      return;
    }
    await db.prepare("UPDATE ext_event_wards SET n=?, ward_name=CASE WHEN ?<>'' THEN ? ELSE ward_name END WHERE city_unit_id=? AND ward_code=?")
      .bind(Number(existing.n) + 1, f.wardName, f.wardName, f.city, f.wardCode).run();
    return;
  }
  if (!existing) return;
  if (Number(existing.n) <= 1) {
    await db.prepare("DELETE FROM ext_event_wards WHERE city_unit_id=? AND ward_code=?").bind(f.city, f.wardCode).run();
    return;
  }
  await db.prepare("UPDATE ext_event_wards SET n=? WHERE city_unit_id=? AND ward_code=?").bind(Number(existing.n) - 1, f.city, f.wardCode).run();
}

async function deleteEventDayRows(db: ExtDb, city: string, eventId: string): Promise<void> {
  await db.prepare("DELETE FROM ext_event_days WHERE city_unit_id=? AND event_id=?").bind(city, eventId).run();
}

async function insertEventDayRows(db: ExtDb, f: FactView): Promise<void> {
  const scopes = eventDayScopes(f);
  const days = factDays(f.startDay, f.endDay);
  for (const day of days) {
    for (const scope of scopes) {
      await db.prepare(
        `INSERT INTO ext_event_days (city_unit_id,day,scope_key,event_id,starts_at,fee_state,kids_flag,rain_flag,noreserve_flag,fee_free,kids,indoor,apply_required,topic,rep_first_seen_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(city_unit_id,day,scope_key,event_id) DO UPDATE SET
           starts_at=excluded.starts_at,fee_state=excluded.fee_state,kids_flag=excluded.kids_flag,rain_flag=excluded.rain_flag,
           noreserve_flag=excluded.noreserve_flag,fee_free=excluded.fee_free,kids=excluded.kids,indoor=excluded.indoor,apply_required=excluded.apply_required,
           topic=excluded.topic,rep_first_seen_at=excluded.rep_first_seen_at`,
      ).bind(
        f.city, day, scope, f.eventId, f.startsAt, f.feeState, f.kidsFlag, f.rainFlag, f.noreserveFlag,
        f.feeFree, f.kids, f.indoor, f.applyRequired, f.topic, f.firstSeen,
      ).run();
    }
  }
}

const ALL_SCOPES: readonly AggScope[] = ["base", "ward", "category", "ward_category"];

async function applyFactDelta(db: ExtDb, f: FactView, delta: number): Promise<void> {
  const days = factDays(f.startDay, f.endDay);
  for (const scope of ALL_SCOPES) {
    if (!scopeApplies(scope, f)) continue;
    await adjustAgg(db, "all", scope, f, "", delta);
    for (const day of days) await adjustAgg(db, "day", scope, f, day, delta);
    if (f.startDay) await adjustAgg(db, "start", scope, f, f.startDay, delta);
  }
  if (delta > 0) {
    await deleteEventDayRows(db, f.city, f.eventId);
    await insertEventDayRows(db, f);
  } else {
    await deleteEventDayRows(db, f.city, f.eventId);
  }
  await adjustWardList(db, f, delta);
}

interface AggAcc {
  vals: unknown[];
  wardName: string;
  n: number;
  mn: string;
  mx: string;
}

const AGG_DEFS: readonly { basis: AggBasis; scope: AggScope }[] = (() => {
  const out: { basis: AggBasis; scope: AggScope }[] = [];
  for (const basis of ["all", "day", "start"] as AggBasis[]) {
    for (const scope of ALL_SCOPES) out.push({ basis, scope });
  }
  return out;
})();

function mergeAcc(acc: AggAcc, fs: string): void {
  acc.n += 1;
  if (!fs) return;
  if (!acc.mn || fs < acc.mn) acc.mn = fs;
  if (!acc.mx || fs > acc.mx) acc.mx = fs;
}

async function rebuildCityDerived(db: ExtDb, city: string): Promise<void> {
  const tables = [
    "ext_event_counts", "ext_event_ward_counts", "ext_event_category_counts", "ext_event_ward_category_counts",
    "ext_event_day_counts", "ext_event_day_ward_counts", "ext_event_day_category_counts", "ext_event_day_ward_category_counts",
    "ext_event_start_counts", "ext_event_start_ward_counts", "ext_event_start_category_counts", "ext_event_start_ward_category_counts",
    "ext_event_days", "ext_event_wards",
  ];
  for (const table of tables) await db.prepare(`DELETE FROM ${table} WHERE city_unit_id=?`).bind(city).run();
  const rows = (await db.prepare(
    `SELECT event_id,org_id,place_id,title,category,starts_at,ends_at,all_day,fee_text,audience,summary_short,status,city_unit_id,updated_at,
       fee_basic,fee_free,kids,indoor,apply_required,capacity_text,topic,topic_ready,category_key,sourced,ward_code,ward_name,place_name,zukan_place_id,organizer_name,
       start_day,end_day,fee_state,kids_flag,rain_flag,noreserve_flag,rep_record_id,rep_url,rep_source_name,rep_fetched_at,rep_first_seen_at
     FROM ext_events WHERE city_unit_id=? AND status='active' AND sourced=1`,
  ).bind(city).all<EventRow>()).results ?? [];
  const maps = new Map<string, Map<string, AggAcc>>();
  for (const def of AGG_DEFS) maps.set(`${def.basis}|${def.scope}`, new Map());
  const wardMap = new Map<string, { code: string; name: string; n: number }>();
  const dayRows: { day: string; scope: string; f: FactView }[] = [];
  for (const row of rows) {
    const f = rowToFact(row);
    if (f.city !== city) continue;
    const days = factDays(f.startDay, f.endDay);
    for (const def of AGG_DEFS) {
      if (!scopeApplies(def.scope, f)) continue;
      const targetDays = def.basis === "all" ? [""] : def.basis === "start" ? [f.startDay] : days;
      const map = maps.get(`${def.basis}|${def.scope}`)!;
      for (const day of targetDays) {
        if ((def.basis === "start") && !day) continue;
        const vals = aggTableValues(f, def.basis, def.scope, day);
        const key = JSON.stringify(vals);
        let acc = map.get(key);
        if (!acc) {
          acc = { vals, wardName: f.wardName, n: 0, mn: "", mx: "" };
          map.set(key, acc);
        } else if (f.wardName && !acc.wardName) acc.wardName = f.wardName;
        mergeAcc(acc, f.firstSeen);
      }
    }
    if (f.wardCode) {
      const key = `${city}|${f.wardCode}`;
      const existing = wardMap.get(key);
      if (existing) {
        if (f.wardName) existing.name = f.wardName;
        existing.n += 1;
      } else {
        wardMap.set(key, { code: f.wardCode, name: f.wardName, n: 1 });
      }
    }
    for (const day of days) for (const scope of eventDayScopes(f)) dayRows.push({ day, scope, f });
  }
  for (const def of AGG_DEFS) {
    const table = aggTableName(def.basis, def.scope);
    const cols = aggTableColumns(def.basis, def.scope);
    const hasWardName = def.basis === "all" && def.scope === "ward";
    const insertCols = [...cols, ...(hasWardName ? ["ward_name"] : []), "n", "min_first_seen_at", "max_first_seen_at"];
    const stmt = db.prepare(`INSERT INTO ${table} (${insertCols.join(",")}) VALUES (${insertCols.map(() => "?").join(",")})`);
    for (const acc of maps.get(`${def.basis}|${def.scope}`)!.values()) {
      await stmt.bind(...acc.vals, ...(hasWardName ? [acc.wardName] : []), acc.n, acc.mn, acc.mx).run();
    }
  }
  for (const w of wardMap.values()) {
    await db.prepare("INSERT INTO ext_event_wards (city_unit_id,ward_code,ward_name,n) VALUES (?,?,?,?)").bind(city, w.code, w.name, w.n).run();
  }
  for (const item of dayRows) {
    const f = item.f;
    await db.prepare(
      `INSERT INTO ext_event_days (city_unit_id,day,scope_key,event_id,starts_at,fee_state,kids_flag,rain_flag,noreserve_flag,fee_free,kids,indoor,apply_required,topic,rep_first_seen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      city, item.day, item.scope, f.eventId, f.startsAt, f.feeState, f.kidsFlag, f.rainFlag, f.noreserveFlag,
      f.feeFree, f.kids, f.indoor, f.applyRequired, f.topic, f.firstSeen,
    ).run();
  }
}

async function verifyCityDerived(db: ExtDb, city: string): Promise<void> {
  const expectedRows = (await db.prepare(
    `SELECT COALESCE(topic,'other') AS topic, COALESCE(fee_state,'unknown') AS fee_state, kids_flag, rain_flag, noreserve_flag,
            COUNT(*) AS n,
            COALESCE(MIN(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mn,
            COALESCE(MAX(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mx
     FROM ext_events WHERE city_unit_id=? AND status='active' AND sourced=1
     GROUP BY COALESCE(topic,'other'), COALESCE(fee_state,'unknown'), kids_flag, rain_flag, noreserve_flag`,
  ).bind(city).all<{ topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; n: number; mn: string; mx: string }>()).results ?? [];
  const storedRows = (await db.prepare(
    "SELECT topic,fee_state,kids_flag,rain_flag,noreserve_flag,n,min_first_seen_at AS mn,max_first_seen_at AS mx FROM ext_event_counts WHERE city_unit_id=?",
  ).bind(city).all<{ topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; n: number; mn: string; mx: string }>()).results ?? [];
  if (storedRows.length > 300) throw new Error(`aggregate key combinations exceed bound: ${storedRows.length}`);
  const expected = new Map(expectedRows.map((r) => [
    JSON.stringify([r.topic, r.fee_state, Number(r.kids_flag) ? 1 : 0, Number(r.rain_flag) ? 1 : 0, Number(r.noreserve_flag) ? 1 : 0]),
    { n: Number(r.n), mn: r.mn ?? "", mx: r.mx ?? "" },
  ]));
  const stored = new Map(storedRows.map((r) => [
    JSON.stringify([r.topic, r.fee_state, Number(r.kids_flag) ? 1 : 0, Number(r.rain_flag) ? 1 : 0, Number(r.noreserve_flag) ? 1 : 0]),
    { n: Number(r.n), mn: r.mn ?? "", mx: r.mx ?? "" },
  ]));
  let expectedTotal = 0;
  for (const v of expected.values()) expectedTotal += v.n;
  let storedTotal = 0;
  for (const v of stored.values()) storedTotal += v.n;
  if (expectedTotal !== storedTotal || expected.size !== stored.size) {
    throw new Error(`aggregate total mismatch city=${city} expected=${expectedTotal} stored=${storedTotal}`);
  }
  for (const [key, exp] of expected) {
    const got = stored.get(key);
    if (!got || got.n !== exp.n || got.mn !== exp.mn || got.mx !== exp.mx) {
      throw new Error(`aggregate tuple mismatch city=${city}`);
    }
  }
  const daySum = Number((await db.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_day_counts WHERE city_unit_id=?").bind(city).first<{ n: number }>())?.n ?? 0);
  const dayMembers = Number((await db.prepare("SELECT COUNT(*) AS n FROM ext_event_days WHERE city_unit_id=? AND scope_key=''").bind(city).first<{ n: number }>())?.n ?? 0);
  if (daySum !== dayMembers) throw new Error(`day aggregate mismatch city=${city} sum=${daySum} members=${dayMembers}`);
  const startSum = Number((await db.prepare("SELECT COALESCE(SUM(n),0) AS n FROM ext_event_start_counts WHERE city_unit_id=?").bind(city).first<{ n: number }>())?.n ?? 0);
  if (startSum !== expectedTotal) throw new Error(`start aggregate mismatch city=${city} expected=${expectedTotal} start=${startSum}`);
}

async function cityIsReady(db: ExtDb, city: string): Promise<boolean> {
  try {
    const row = await db.prepare("SELECT 1 AS ok FROM ext_event_city_ready WHERE city_unit_id=?").bind(city).first<{ ok: number }>();
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

async function markCityReady(db: ExtDb, city: string, nowIso: string): Promise<void> {
  if (await cityIsReady(db, city)) return;
  await rebuildCityDerived(db, city);
  await verifyCityDerived(db, city);
  await db.prepare("INSERT INTO ext_event_city_ready (city_unit_id,ready_at) VALUES (?,?) ON CONFLICT(city_unit_id) DO UPDATE SET ready_at=excluded.ready_at")
    .bind(city, nowIso).run();
}

async function loadEventRow(db: ExtDb, eventId: string): Promise<EventRow | null> {
  return db.prepare("SELECT * FROM ext_events WHERE event_id=?").bind(eventId).first<EventRow>();
}

async function loadRep(db: ExtDb, eventId: string): Promise<LinkedRecord | null> {
  return db.prepare(REP_SQL).bind(eventId).first<LinkedRecord>();
}

async function backfillUnreadyCity(db: ExtDb, nowMs: number, nowIso: string, limit: number): Promise<boolean> {
  let cityRow: { city_unit_id: string } | null = null;
  try {
    cityRow = await db.prepare("SELECT e.city_unit_id FROM ext_events e WHERE e.topic_ready=0 AND NOT EXISTS (SELECT 1 FROM ext_event_city_ready r WHERE r.city_unit_id=e.city_unit_id) GROUP BY e.city_unit_id ORDER BY e.city_unit_id LIMIT 1")
      .first<{ city_unit_id: string }>();
  } catch {
    return false;
  }
  if (!cityRow) return false;
  const city = cityRow.city_unit_id;
  const pending = (await db.prepare(
    "SELECT * FROM ext_events WHERE city_unit_id=? AND topic_ready=0 ORDER BY event_id LIMIT ?",
  ).bind(city, Math.max(1, limit)).all<EventRow>()).results ?? [];
  const nowDate = new Date(nowMs);
  for (const row of pending) {
    const rep = await loadRep(db, row.event_id);
    let fact: Partial<ExtractedFact> = {};
    let hasFact = false;
    if (rep) {
      try {
        const parsed = JSON.parse(rep.raw_json) as ExtractedFact;
        if (parsed && typeof parsed === "object") {
          fact = parsed;
          hasFact = true;
        }
      } catch {
        hasFact = false;
      }
    }
    const display = await loadDisplayInfo(db, row.place_id, row.org_id, row.city_unit_id);
    const fallbackFact: Partial<ExtractedFact> = {
      fee_basic: row.fee_basic,
      fee_free: row.fee_free === null ? null : Boolean(row.fee_free),
      kids: row.kids === null ? undefined : Boolean(row.kids),
      indoor: row.indoor === null ? null : Boolean(row.indoor),
      apply_required: row.apply_required === null ? null : Boolean(row.apply_required),
      capacity_text: row.capacity_text,
    };
    const mergedFact: Partial<ExtractedFact> = hasFact ? { ...fallbackFact, ...fact } : fallbackFact;
    const derived = deriveColumns({
      title: row.title,
      category: row.category,
      audience: row.audience,
      starts_at: row.starts_at,
      ends_at: row.ends_at,
      summaryShort: row.summary_short,
      baseFeeText: row.fee_text,
      fact: mergedFact,
      placeName: display.placeName ?? row.place_name,
      nowMs,
    });
    const sourced = rep ? 1 : 0;
    const feeText = resolveEventFeeText({ feeBasic: derived.fee_basic, feeFree: derived.fee_free === 1 });
    const audience = mergedFact.kids === true ? "子ども向け" : null;
    await db.prepare(
      `UPDATE ext_events SET fee_basic=?,fee_free=?,kids=?,indoor=?,apply_required=?,capacity_text=?,fee_text=?,audience=?,topic=?,topic_ready=1,
         category_key=?,sourced=?,ward_code=?,ward_name=?,place_name=?,zukan_place_id=?,organizer_name=?,start_day=?,end_day=?,fee_state=?,kids_flag=?,rain_flag=?,noreserve_flag=?,
         rep_record_id=?,rep_url=?,rep_source_name=?,rep_fetched_at=?,rep_first_seen_at=?
       WHERE event_id=?`,
    ).bind(
      derived.fee_basic, derived.fee_free, derived.kids, derived.indoor, derived.apply_required, derived.capacity_text, feeText, audience, derived.topic,
      row.category ?? "", sourced, display.wardCode, display.wardName ?? row.ward_name, display.placeName ?? row.place_name, display.zukanPlaceId ?? row.zukan_place_id,
      display.organizerName ?? row.organizer_name, derived.start_day, derived.end_day, derived.fee_state, derived.kids_flag, derived.rain_flag, derived.noreserve_flag,
      rep?.record_id ?? null, rep?.url ?? null, rep?.source_name ?? null, rep?.last_seen_at ?? null, rep?.first_seen_at ?? "",
      row.event_id,
    ).run();
  }
  const remains = await db.prepare("SELECT COUNT(*) AS n FROM ext_events WHERE topic_ready=0 AND city_unit_id=?").bind(city).first<{ n: number }>();
  if (Number(remains?.n ?? 0) === 0) await markCityReady(db, city, nowIso);
  return true;
}

export async function runCanonicalize(db: ExtDb, nowMs: number, limit = 200): Promise<{ records: number; events: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const today = jstDay(new Date(nowMs));
  const pending = (await db.prepare(PENDING_SQL).bind(limit).all<RecordRow>()).results;
  const parsed: { row: RecordRow; fact: ExtractedFact }[] = [];
  for (const row of pending) {
    try { parsed.push({ row, fact: JSON.parse(row.raw_json) as ExtractedFact }); } catch { /* skip */ }
  }
  const touched = new Set<string>();
  for (const { row, fact } of parsed) {
    const eventId = `xe_${(await dedupeKey(fact)).slice(0, 32)}`;
    const prior = (await db.prepare("SELECT item_id FROM ext_item_sources WHERE item_kind='event' AND record_id=?").bind(row.record_id).all<{ item_id: string }>()).results;
    for (const p of prior) {
      if (p.item_id === eventId) continue;
      await db.prepare("DELETE FROM ext_item_sources WHERE item_kind='event' AND item_id=? AND record_id=?").bind(p.item_id, row.record_id).run();
      touched.add(p.item_id);
    }
    const role = OFFICIAL_PATTERN.test(`${row.operator ?? ""}${row.name}`) ? "official" : "listing";
    await db.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,?) ON CONFLICT(item_kind,item_id,record_id) DO UPDATE SET role=excluded.role")
      .bind(eventId, row.record_id, role).run();
    touched.add(eventId);
  }

  try {
    const stale = (await db.prepare(BACKFILL_SQL).bind(limit).all<{ event_id: string }>()).results;
    for (const e of stale) touched.add(e.event_id);
  } catch { /* backfill is best effort */ }

  type Linked = { record_id: string; source_id: string; raw_json: string; gone_at: string | null };
  const loaded: { eventId: string; linked: Linked[]; rep: LinkedRecord | null; fact: ExtractedFact | null; old: EventRow | null }[] = [];
  for (const eventId of touched) {
    const linked = (await db.prepare(
      `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
       WHERE i.item_kind='event' AND i.item_id=? ORDER BY (r.gone_at IS NOT NULL), r.record_id`,
    ).bind(eventId).all<Linked>()).results;
    const old = await loadEventRow(db, eventId);
    if (!linked.length) {
      const oldFact = old && isEligibleEventRow(old) ? rowToFact(old) : null;
      const oldReady = oldFact ? await cityIsReady(db, oldFact.city) : false;
      await db.prepare("DELETE FROM ext_events WHERE event_id=?").bind(eventId).run();
      if (oldFact && oldReady) await applyFactDelta(db, oldFact, -1);
      continue;
    }
    const rep = await loadRep(db, eventId);
    let fact: ExtractedFact | null = null;
    if (rep) {
      try { fact = JSON.parse(rep.raw_json) as ExtractedFact; } catch { fact = null; }
    }
    if (!fact) {
      for (const l of linked) {
        try { fact = JSON.parse(l.raw_json) as ExtractedFact; break; } catch { fact = null; }
      }
    }
    loaded.push({ eventId, linked, rep, fact, old });
  }
  const coords = loaded.map(l => l.fact).filter((f): f is ExtractedFact => Boolean(f) && typeof f!.lat === "number" && typeof f!.lng === "number");
  const index = coords.length
    ? await loadAdminIndexForBbox(db, [
      Math.min(...coords.map(f => f.lng!)), Math.min(...coords.map(f => f.lat!)),
      Math.max(...coords.map(f => f.lng!)), Math.max(...coords.map(f => f.lat!)),
    ])
    : null;

  let events = 0;
  for (const { eventId, linked, rep, fact, old } of loaded) {
    const repRecord = rep ?? linked[0]!;
    let category = fact?.category?.trim() || null;
    if (!category) {
      for (const l of linked) {
        try { category = (JSON.parse(l.raw_json) as ExtractedFact).category?.trim() || null; } catch { /* skip */ }
        if (category) break;
      }
    }
    const allGone = linked.every(l => l.gone_at !== null);
    if (!fact) continue;

    const venue = await resolveVenue(db, fact, index);
    let placeId: string | null = old?.place_id ?? null;
    let placeName: string | null = old?.place_name ?? null;
    let wardCode = old?.ward_code ?? "";
    let wardName = old?.ward_name ?? null;
    let zukanPlaceId = old?.zukan_place_id ?? null;
    const venueName = fact.venue_name ? fact.venue_name.normalize("NFKC").trim() : "";
    if (venueName) {
      const hidden = PUBLIC_AREA_LABEL_SENSITIVE_PATTERN.test(venueName);
      const name = hidden ? HIDDEN_VENUE_NAME : venueName;
      const lat = hidden ? null : fact.lat ?? null;
      const lng = hidden ? null : fact.lng ?? null;
      placeId = `xp_${(await sha256Hex([name, lat ?? "", lng ?? "", venue.admin_unit_id ?? "", venue.city_unit_id ?? "", venue.zukan_place_id ?? ""].join("|"))).slice(0, 32)}`;
      await db.prepare("INSERT OR IGNORE INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(placeId, venue.zukan_place_id ?? null, name, lat, lng, venue.admin_unit_id ?? null, venue.city_unit_id ?? null, nowIso).run();
      placeName = name;
      zukanPlaceId = venue.zukan_place_id;
      const display = await loadDisplayInfo(db, placeId, null, venue.city_unit_id);
      wardCode = display.wardCode;
      wardName = display.wardName;
    }

    let orgId: string | null = old?.org_id ?? null;
    let organizerName = old?.organizer_name ?? null;
    const orgName = fact.organizer_name ? fact.organizer_name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
    if (orgName) {
      const norm = normalizeName(orgName);
      orgId = `xo_${(await sha256Hex(`${repRecord.source_id}|${norm}`)).slice(0, 32)}`;
      await db.prepare("INSERT OR IGNORE INTO ext_orgs (org_id,org_type,display_name,identity_level,created_at,updated_at) VALUES (?,?,?,'unresolved',?,?)")
        .bind(orgId, orgType(orgName), orgName, nowIso, nowIso).run();
      await db.prepare("INSERT OR IGNORE INTO ext_org_keys (org_id,key_type,key_value,source_record_id) VALUES (?,'name_locality',?,?)")
        .bind(orgId, `${norm}|${venue.city_unit_id ?? ""}`, repRecord.record_id).run();
      organizerName = orgName;
    }

    const baseFeeText = resolveEventFeeText({ feeBasic: fact.fee_basic, feeFree: fact.fee_free });
    const audience = fact.kids === true ? "子ども向け" : null;
    const status = allGone ? "hidden" : eventJstDay(fact.ends_at ?? fact.starts_at) < today ? "expired" : "active";
    const derived = deriveColumns({
      title: fact.title,
      category,
      audience,
      starts_at: fact.starts_at,
      ends_at: fact.ends_at,
      summaryShort: old?.summary_short ?? null,
      baseFeeText,
      fact,
      placeName,
      nowMs,
    });
    const city = venue.city_unit_id ?? old?.city_unit_id ?? null;
    const sourced = rep ? 1 : 0;
    const newRow = {
      event_id: eventId,
      org_id: orgId,
      place_id: placeId,
      title: fact.title,
      category,
      starts_at: fact.starts_at,
      ends_at: fact.ends_at,
      all_day: fact.all_day ? 1 : 0,
      fee_text: baseFeeText,
      audience,
      summary_short: old?.summary_short ?? null,
      status,
      city_unit_id: city,
      updated_at: nowIso,
      fee_basic: derived.fee_basic,
      fee_free: derived.fee_free,
      kids: derived.kids,
      indoor: derived.indoor,
      apply_required: derived.apply_required,
      capacity_text: derived.capacity_text,
      topic: derived.topic,
      topic_ready: 1,
      category_key: category ?? "",
      sourced,
      ward_code: wardCode,
      ward_name: wardName,
      place_name: placeName,
      zukan_place_id: zukanPlaceId,
      organizer_name: organizerName,
      start_day: derived.start_day,
      end_day: derived.end_day,
      fee_state: derived.fee_state,
      kids_flag: derived.kids_flag,
      rain_flag: derived.rain_flag,
      noreserve_flag: derived.noreserve_flag,
      rep_record_id: rep?.record_id ?? null,
      rep_url: rep?.url ?? null,
      rep_source_name: rep?.source_name ?? null,
      rep_fetched_at: rep?.last_seen_at ?? null,
      rep_first_seen_at: rep?.first_seen_at ?? "",
    };
    const oldFact = old && isEligibleEventRow(old) ? rowToFact(old) : null;
    const newFact = newRow.status === "active" && Number(newRow.sourced) === 1 && newRow.city_unit_id ? rowToFact(newRow as unknown as EventRow) : null;
    const oldCityReady = oldFact ? await cityIsReady(db, oldFact.city) : false;
    const newCityReady = newFact ? await cityIsReady(db, newFact.city) : false;
    await db.prepare(
      `INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,ends_at,all_day,fee_text,audience,summary_short,status,city_unit_id,updated_at,
         fee_basic,fee_free,kids,indoor,apply_required,capacity_text,topic,topic_ready,category_key,sourced,ward_code,ward_name,place_name,zukan_place_id,organizer_name,
         start_day,end_day,fee_state,kids_flag,rain_flag,noreserve_flag,rep_record_id,rep_url,rep_source_name,rep_fetched_at,rep_first_seen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(event_id) DO UPDATE SET org_id=excluded.org_id,place_id=excluded.place_id,title=excluded.title,category=excluded.category,starts_at=excluded.starts_at,
         ends_at=excluded.ends_at,all_day=excluded.all_day,fee_text=excluded.fee_text,audience=excluded.audience,summary_short=excluded.summary_short,status=excluded.status,
         city_unit_id=excluded.city_unit_id,updated_at=excluded.updated_at,fee_basic=excluded.fee_basic,fee_free=excluded.fee_free,kids=excluded.kids,indoor=excluded.indoor,
         apply_required=excluded.apply_required,capacity_text=excluded.capacity_text,topic=excluded.topic,topic_ready=excluded.topic_ready,category_key=excluded.category_key,
         sourced=excluded.sourced,ward_code=excluded.ward_code,ward_name=excluded.ward_name,place_name=excluded.place_name,zukan_place_id=excluded.zukan_place_id,
         organizer_name=excluded.organizer_name,start_day=excluded.start_day,end_day=excluded.end_day,fee_state=excluded.fee_state,kids_flag=excluded.kids_flag,
         rain_flag=excluded.rain_flag,noreserve_flag=excluded.noreserve_flag,rep_record_id=excluded.rep_record_id,rep_url=excluded.rep_url,
         rep_source_name=excluded.rep_source_name,rep_fetched_at=excluded.rep_fetched_at,rep_first_seen_at=excluded.rep_first_seen_at`,
    ).bind(
      newRow.event_id, newRow.org_id, newRow.place_id, newRow.title, newRow.category, newRow.starts_at, newRow.ends_at, newRow.all_day, newRow.fee_text,
      newRow.audience, newRow.summary_short, newRow.status, newRow.city_unit_id, newRow.updated_at, newRow.fee_basic, newRow.fee_free, newRow.kids, newRow.indoor,
      newRow.apply_required, newRow.capacity_text, newRow.topic, newRow.topic_ready, newRow.category_key, newRow.sourced, newRow.ward_code, newRow.ward_name,
      newRow.place_name, newRow.zukan_place_id, newRow.organizer_name, newRow.start_day, newRow.end_day, newRow.fee_state, newRow.kids_flag, newRow.rain_flag,
      newRow.noreserve_flag, newRow.rep_record_id, newRow.rep_url, newRow.rep_source_name, newRow.rep_fetched_at, newRow.rep_first_seen_at,
    ).run();
    if (oldFact && oldCityReady) await applyFactDelta(db, oldFact, -1);
    if (newFact && newCityReady) await applyFactDelta(db, newFact, 1);
    events++;
  }

  const active = (await db.prepare(
    "SELECT event_id,city_unit_id,status,sourced,ward_code,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag,rep_first_seen_at,starts_at,ends_at,start_day,end_day FROM ext_events WHERE status='active' LIMIT 1000",
  ).all<Pick<EventRow, "event_id" | "city_unit_id" | "status" | "sourced" | "ward_code" | "category_key" | "topic" | "fee_state" | "kids_flag" | "rain_flag" | "noreserve_flag" | "rep_first_seen_at" | "starts_at" | "ends_at" | "start_day" | "end_day">>()).results ?? [];
  for (const e of active) {
    if (eventJstDay(e.ends_at ?? e.starts_at) < today) {
      const eligible = isEligibleEventRow(e);
      const ready = eligible && e.city_unit_id ? await cityIsReady(db, e.city_unit_id) : false;
      const res = await db.prepare("UPDATE ext_events SET status='expired',updated_at=? WHERE event_id=? AND status='active'").bind(nowIso, e.event_id).run();
      if (eligible && ready && res.meta?.changes) {
        await applyFactDelta(db, rowToFact(e), -1);
      }
    }
  }

  const touchedCities = new Set<string>();
  for (const eventId of touched) {
    const row = await db.prepare("SELECT city_unit_id,topic_ready FROM ext_events WHERE event_id=?").bind(eventId).first<{ city_unit_id: string | null; topic_ready: number }>();
    if (row?.city_unit_id && Number(row.topic_ready) === 1) touchedCities.add(row.city_unit_id);
  }
  for (const city of touchedCities) {
    if (await cityIsReady(db, city)) continue;
    const unready = await db.prepare("SELECT COUNT(*) AS n FROM ext_events WHERE city_unit_id=? AND topic_ready=0").bind(city).first<{ n: number }>();
    if (Number(unready?.n ?? 0) === 0) await markCityReady(db, city, nowIso);
  }

  await backfillUnreadyCity(db, nowMs, nowIso, limit);
  return { records: parsed.length, events };
}
