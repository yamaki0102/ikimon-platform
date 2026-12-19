import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { loadAdminIndexForBbox } from "./adminLookup";
import { dedupeKey } from "./dedupe";
import { computeEventTags, eventJstDay, resolveEventFeeText } from "./eventFacts";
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

interface AggTuple {
  city: string;
  status: string;
  sourced: number;
  ward: string;
  categoryKey: string;
  topic: string;
  feeState: string;
  kidsFlag: number;
  rainFlag: number;
  noreserveFlag: number;
}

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

function endMs(raw: string): number {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59+09:00` : raw;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? Infinity : ms;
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

function aggTuple(row: Pick<EventRow, "city_unit_id" | "status" | "sourced" | "ward_code" | "category_key" | "topic" | "fee_state" | "kids_flag" | "rain_flag" | "noreserve_flag">): AggTuple {
  return {
    city: row.city_unit_id ?? "",
    status: row.status,
    sourced: Number(row.sourced) ? 1 : 0,
    ward: row.ward_code ?? "",
    categoryKey: row.category_key ?? "",
    topic: row.topic || "other",
    feeState: row.fee_state || "unknown",
    kidsFlag: Number(row.kids_flag) ? 1 : 0,
    rainFlag: Number(row.rain_flag) ? 1 : 0,
    noreserveFlag: Number(row.noreserve_flag) ? 1 : 0,
  };
}

const AGG_WHERE = "city_unit_id=? AND status=? AND sourced=? AND ward_code=? AND category_key=? AND topic=? AND fee_state=? AND kids_flag=? AND rain_flag=? AND noreserve_flag=?";
const aggKeyBinds = (t: AggTuple): unknown[] => [t.city, t.status, t.sourced, t.ward, t.categoryKey, t.topic, t.feeState, t.kidsFlag, t.rainFlag, t.noreserveFlag];

async function removeAggregate(db: ExtDb, t: AggTuple, firstSeen: string): Promise<void> {
  const row = await db.prepare(`SELECT n,min_first_seen_at,max_first_seen_at FROM ext_event_counts WHERE ${AGG_WHERE}`).bind(...aggKeyBinds(t)).first<{ n: number; min_first_seen_at: string; max_first_seen_at: string }>();
  if (!row) return;
  const n = Number(row.n) - 1;
  if (n <= 0) {
    await db.prepare(`DELETE FROM ext_event_counts WHERE ${AGG_WHERE}`).bind(...aggKeyBinds(t)).run();
    return;
  }
  let mn = row.min_first_seen_at ?? "";
  let mx = row.max_first_seen_at ?? "";
  if (firstSeen && (firstSeen === mn || firstSeen === mx)) {
    const mm = await db.prepare(
      `SELECT MIN(rep_first_seen_at) AS mn,MAX(rep_first_seen_at) AS mx FROM ext_events WHERE ${AGG_WHERE} AND rep_first_seen_at<>''`,
    ).bind(...aggKeyBinds(t)).first<{ mn: string | null; mx: string | null }>();
    mn = mm?.mn ?? "";
    mx = mm?.mx ?? "";
  }
  await db.prepare(`UPDATE ext_event_counts SET n=?,min_first_seen_at=?,max_first_seen_at=? WHERE ${AGG_WHERE}`)
    .bind(n, mn, mx, ...aggKeyBinds(t)).run();
}

async function addAggregate(db: ExtDb, t: AggTuple, wardName: string | null, firstSeen: string): Promise<void> {
  const fs = firstSeen ?? "";
  const existing = await db.prepare(`SELECT n,min_first_seen_at,max_first_seen_at FROM ext_event_counts WHERE ${AGG_WHERE}`).bind(...aggKeyBinds(t)).first<{ n: number; min_first_seen_at: string; max_first_seen_at: string }>();
  if (!existing) {
    await db.prepare(
      `INSERT INTO ext_event_counts (city_unit_id,status,sourced,ward_code,ward_name,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag,n,min_first_seen_at,max_first_seen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
    ).bind(t.city, t.status, t.sourced, t.ward, wardName ?? "", t.categoryKey, t.topic, t.feeState, t.kidsFlag, t.rainFlag, t.noreserveFlag, fs, fs).run();
    return;
  }
  const oldMin = existing.min_first_seen_at ?? "";
  const oldMax = existing.max_first_seen_at ?? "";
  const min = !fs ? oldMin : !oldMin || fs < oldMin ? fs : oldMin;
  const max = !fs ? oldMax : !oldMax || fs > oldMax ? fs : oldMax;
  await db.prepare(
    `UPDATE ext_event_counts SET n=?,ward_name=CASE WHEN ?<>'' THEN ? ELSE ward_name END,min_first_seen_at=?,max_first_seen_at=? WHERE ${AGG_WHERE}`,
  ).bind(Number(existing.n) + 1, wardName ?? "", wardName ?? "", min, max, ...aggKeyBinds(t)).run();
}

async function rebuildCityAggregate(db: ExtDb, city: string): Promise<void> {
  await db.prepare("DELETE FROM ext_event_counts WHERE city_unit_id=?").bind(city).run();
  const rows = (await db.prepare(
    `SELECT status,sourced,ward_code,COALESCE(MAX(ward_name),'') AS ward_name,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag,
            COUNT(*) AS n,COALESCE(MIN(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mn,
            COALESCE(MAX(CASE WHEN rep_first_seen_at<>'' THEN rep_first_seen_at END),'') AS mx
     FROM ext_events WHERE city_unit_id=? GROUP BY status,sourced,ward_code,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag`,
  ).bind(city).all<{ status: string; sourced: number; ward_code: string; ward_name: string; category_key: string; topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; n: number; mn: string; mx: string }>()).results ?? [];
  for (const r of rows) {
    await db.prepare(
      `INSERT INTO ext_event_counts (city_unit_id,status,sourced,ward_code,ward_name,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag,n,min_first_seen_at,max_first_seen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(city, r.status, Number(r.sourced) ? 1 : 0, r.ward_code ?? "", r.ward_name ?? "", r.category_key ?? "", r.topic || "other", r.fee_state || "unknown", Number(r.kids_flag) ? 1 : 0, Number(r.rain_flag) ? 1 : 0, Number(r.noreserve_flag) ? 1 : 0, Number(r.n), r.mn ?? "", r.mx ?? "").run();
  }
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
  await db.prepare("INSERT INTO ext_event_city_ready (city_unit_id,ready_at) VALUES (?,?) ON CONFLICT(city_unit_id) DO UPDATE SET ready_at=excluded.ready_at")
    .bind(city, nowIso).run();
  await rebuildCityAggregate(db, city);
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
    cityRow = await db.prepare("SELECT city_unit_id FROM ext_events WHERE topic_ready=0 GROUP BY city_unit_id ORDER BY city_unit_id LIMIT 1")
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
    const derived = deriveColumns({
      title: row.title,
      category: row.category,
      audience: row.audience,
      starts_at: row.starts_at,
      ends_at: row.ends_at,
      summaryShort: row.summary_short,
      baseFeeText: row.fee_text,
      fact: hasFact ? { ...fallbackFact, ...fact } : fallbackFact,
      placeName: display.placeName ?? row.place_name,
      nowMs,
    });
    const sourced = rep ? 1 : 0;
    const feeText = resolveEventFeeText({ dbFeeText: row.fee_text, feeBasic: derived.fee_basic, feeFree: derived.fee_free === 1 }) ?? row.fee_text;
    await db.prepare(
      `UPDATE ext_events SET fee_basic=?,fee_free=?,kids=?,indoor=?,apply_required=?,capacity_text=?,topic=?,topic_ready=1,
         category_key=?,sourced=?,ward_code=?,ward_name=?,place_name=?,zukan_place_id=?,organizer_name=?,start_day=?,end_day=?,fee_state=?,kids_flag=?,rain_flag=?,noreserve_flag=?,
         rep_record_id=?,rep_url=?,rep_source_name=?,rep_fetched_at=?,rep_first_seen_at=?
       WHERE event_id=?`,
    ).bind(
      derived.fee_basic, derived.fee_free, derived.kids, derived.indoor, derived.apply_required, derived.capacity_text, derived.topic,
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
      if (old && old.city_unit_id && (await cityIsReady(db, old.city_unit_id))) {
        await removeAggregate(db, aggTuple(old), old.rep_first_seen_at);
      }
      await db.prepare("DELETE FROM ext_events WHERE event_id=?").bind(eventId).run();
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
      const lat = hidden ? null : fact.lat;
      const lng = hidden ? null : fact.lng;
      placeId = `xp_${(await sha256Hex([name, lat ?? "", lng ?? "", venue.admin_unit_id ?? "", venue.city_unit_id ?? "", venue.zukan_place_id ?? ""].join("|"))).slice(0, 32)}`;
      await db.prepare("INSERT OR IGNORE INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(placeId, venue.zukan_place_id, name, lat, lng, venue.admin_unit_id, venue.city_unit_id, nowIso).run();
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
    const status = allGone ? "hidden" : endMs(fact.ends_at ?? fact.starts_at) < nowMs ? "expired" : "active";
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
    const ready = city ? await cityIsReady(db, city) : false;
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
    if (ready && city) {
      if (old) await removeAggregate(db, aggTuple(old), old.rep_first_seen_at);
      await addAggregate(db, aggTuple(newRow), wardName, newRow.rep_first_seen_at);
    }
    events++;
  }

  const active = (await db.prepare(
    "SELECT event_id,city_unit_id,status,sourced,ward_code,category_key,topic,fee_state,kids_flag,rain_flag,noreserve_flag,rep_first_seen_at,starts_at,ends_at FROM ext_events WHERE status='active' LIMIT 1000",
  ).all<Pick<EventRow, "event_id" | "city_unit_id" | "status" | "sourced" | "ward_code" | "category_key" | "topic" | "fee_state" | "kids_flag" | "rain_flag" | "noreserve_flag" | "rep_first_seen_at" | "starts_at" | "ends_at">>()).results ?? [];
  for (const e of active) {
    if (endMs(e.ends_at ?? e.starts_at) < nowMs) {
      const ready = e.city_unit_id ? await cityIsReady(db, e.city_unit_id) : false;
      const res = await db.prepare("UPDATE ext_events SET status='expired',updated_at=? WHERE event_id=? AND status='active'").bind(nowIso, e.event_id).run();
      if (ready && e.city_unit_id) {
        const oldTuple = aggTuple(e);
        if (res.meta?.changes) {
          await removeAggregate(db, oldTuple, e.rep_first_seen_at);
          await addAggregate(db, { ...oldTuple, status: "expired" }, null, e.rep_first_seen_at);
        }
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
