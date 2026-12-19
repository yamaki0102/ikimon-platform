import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { eventTiming } from "../zukanEventUi";
import {
  EVENT_CATEGORY_CHIPS,
  EVENT_PURPOSE_FILTERS,
  JST_MS,
  REP,
  SOURCED,
  computeEventTags,
  eventJstDay,
  jstDay,
  loadFirstPhotoByPlaceId,
  matchesEventPurposeFilters,
  matchesEventQuery,
  parseEventPurposeFilter,
  parseEventPurposeFilters,
  toggleEventPurposeFilter,
  parseRawFactMeta,
  resolveEventFeeText,
  type EventPurposeFilter,
  type PhotoUrlLoader,
  type ProtectedCheck,
} from "./eventFacts";
import { EVENT_V2_CSS, renderEventCardV2, renderPurposeChips, type EventCardV2 } from "./eventCardV2";
import { EXT_SHELF_CSS, type ExtEventCard } from "./regionShelf";
import { classifyEventTopic, parseEventTopic, rankEventTopics, topicLabel, type EventTopicKey } from "./eventTopics";

export { EVENT_CATEGORY_CHIPS, EVENT_PURPOSE_FILTERS, parseEventPurposeFilter };
export type { EventPurposeFilter };

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export const EVENT_LIST_PAGE_SIZE = 30;
export const EVENT_LIST_WINDOW = 300;

export type RegionEventListItem = ExtEventCard & {
  tags?: EventPurposeFilter[];
  zukan_place_id?: string | null;
  photo_url?: string | null;
  fee_text?: string | null;
  apply_required?: boolean | null;
  capacity_text?: string | null;
};
export type RegionEventList = {
  items: RegionEventListItem[];
  total: number;
  page: number;
  pages: number;
  cat: string | null;
  topic?: EventTopicKey | null;
  q?: string | null;
  newCount?: number;
  topics?: { key: EventTopicKey; count: number }[];
  ward: string | null;
  f?: string | null;
  feeUnknown?: number;
  truncated: boolean;
  listableTotal: number;
  wards: { code: string; name: string }[];
  sources: string[];
  fetched: string;
};

const dayOf = (iso: string): string => iso.slice(0, 10);
const CAT_EXPR = `e.category`;

/**
 * District (ward) chips are a coarse facet derived from the same active events as
 * the page. Keep them for a short TTL per isolate so a public page render cache
 * miss (or an authenticated render) does not re-run the DISTINCT scan every time.
 * No database writes; entries are scoped to the db object so tests and separate
 * DB bindings never share them.
 */
const WARD_MEMO_TTL_MS = 10 * 60 * 1000;
const wardMemo = new WeakMap<object, Map<string, { at: number; rows: { code: string; name: string }[] }>>();

async function loadEventWardRows(
  db: Db,
  cityCode: string,
  day: string,
  activeTimeCond: string,
): Promise<{ code: string; name: string }[]> {
  const key = `${cityCode}|${day}|${activeTimeCond}`;
  const nowMs = Date.now();
  const byKey = wardMemo.get(db);
  const hit = byKey?.get(key);
  if (hit && nowMs - hit.at < WARD_MEMO_TTL_MS) return hit.rows.slice();
  const rows = (await db.prepare(
    `SELECT DISTINCT w.code AS code, w.name_ja AS name FROM ext_events e
     JOIN ext_places p ON p.place_id=e.place_id
     JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward' AND w.valid_to IS NULL AND w.parent_code=?1
     WHERE e.city_unit_id=?1 AND e.status='active' AND ${activeTimeCond} AND ${SOURCED}
     ORDER BY w.code`,
  ).bind(cityCode, day).all<{ code: string; name: string }>()).results ?? [];
  if (rows.length > 0) {
    const map = byKey ?? new Map<string, { at: number; rows: { code: string; name: string }[] }>();
    map.set(key, { at: nowMs, rows: rows.slice() });
    wardMemo.set(db, map);
  }
  return rows;
}

type Row = {
  event_id: string; title: string; starts_at: string; ends_at: string | null; all_day: number;
  place_name: string | null; ward_name: string | null; organizer_name: string | null;
  url: string; source_name: string; fetched_at: string;
  first_seen_at?: string | null; category?: string | null; summary_short?: string | null; fee_text?: string | null; audience?: string | null;
  zukan_place_id?: string | null; raw_json?: string | null;
  fee_basic?: string | null; fee_free?: number | null; kids?: number | null; indoor?: number | null; apply_required?: number | null; capacity_text?: string | null;
  start_day?: string | null; end_day?: string | null; fee_state?: string | null; kids_flag?: number | null; rain_flag?: number | null; noreserve_flag?: number | null;
  category_key?: string | null; ward_code?: string | null; topic?: string | null;
};

const windowMeta = (total: number): { truncated: boolean; listableTotal: number } => ({
  truncated: total > EVENT_LIST_WINDOW,
  listableTotal: Math.min(total, EVENT_LIST_WINDOW),
});

const emptyList = (page = 1, cat: string | null = null, ward: string | null = null, f: string | null = null): RegionEventList =>
  ({ items: [], total: 0, page, pages: 1, cat, ward, f, wards: [], sources: [], fetched: "", ...windowMeta(0) });

type AggRow = {
  topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number;
  n: number; min_first_seen_at: string; max_first_seen_at: string;
};
type DateWindow = { startMax: string; endMin: string; today?: string };
type AggScope = "base" | "ward" | "category" | "ward_category";
type AggBasis = "all" | "day" | "start";

const addDaysYmd = (ymd: string, days: number): string =>
  new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function boundedWeekendWindow(today: string): { sat: string; sun: string } {
  const wd = new Date(Date.parse(`${today}T12:00:00Z`)).getUTCDay();
  if (wd === 0) return { sat: addDaysYmd(today, -1), sun: today };
  if (wd === 6) return { sat: today, sun: addDaysYmd(today, 1) };
  const sat = addDaysYmd(today, 6 - wd);
  return { sat, sun: addDaysYmd(sat, 1) };
}

async function isEventCityReady(db: Db, cityCode: string): Promise<boolean> {
  try {
    const row = await db.prepare("SELECT 1 AS ok FROM ext_event_city_ready WHERE city_unit_id=?1 LIMIT 1").bind(cityCode).first<{ ok: number }>();
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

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

function resolveAggScope(ward: string | null, catChip: { key: string } | null): { scope: AggScope; chip: string } {
  const chip = catChip?.key ?? "";
  if (ward && chip) return { scope: "ward_category", chip };
  if (ward) return { scope: "ward", chip };
  if (chip) return { scope: "category", chip };
  return { scope: "base", chip };
}

async function loadScopedAggRows(
  db: Db,
  basis: AggBasis,
  scope: AggScope,
  cityCode: string,
  day: string,
  ward: string | null,
  chip: string,
): Promise<AggRow[]> {
  const table = aggTableName(basis, scope);
  const cols: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, value: unknown) => {
    vals.push(value);
    cols.push(`${col}=?${vals.length}`);
  };
  add("city_unit_id", cityCode);
  if (basis !== "all") add("day", day);
  if (scope === "ward" || scope === "ward_category") add("ward_code", ward ?? "");
  if (scope === "category" || scope === "ward_category") add("category_chip", chip);
  const rows = (await db.prepare(
    `SELECT topic,fee_state,kids_flag,rain_flag,noreserve_flag,n,min_first_seen_at,max_first_seen_at FROM ${table} WHERE ${cols.join(" AND ")}`,
  ).bind(...vals).all<AggRow>()).results ?? [];
  return rows.map((r) => ({
    topic: r.topic || "other",
    fee_state: r.fee_state || "unknown",
    kids_flag: Number(r.kids_flag) ? 1 : 0,
    rain_flag: Number(r.rain_flag) ? 1 : 0,
    noreserve_flag: Number(r.noreserve_flag) ? 1 : 0,
    n: Number(r.n),
    min_first_seen_at: r.min_first_seen_at ?? "",
    max_first_seen_at: r.max_first_seen_at ?? "",
  }));
}

function mergeDayAggRows(dayRows: readonly AggRow[], startRows: readonly AggRow[]): AggRow[] {
  const map = new Map<string, AggRow>();
  for (const r of [...dayRows, ...startRows]) {
    const key = JSON.stringify([r.topic, r.fee_state, r.kids_flag, r.rain_flag, r.noreserve_flag]);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...r, n: Number(r.n) });
      continue;
    }
    prev.n += Number(r.n);
    if (r.min_first_seen_at && (!prev.min_first_seen_at || r.min_first_seen_at < prev.min_first_seen_at)) prev.min_first_seen_at = r.min_first_seen_at;
    if (r.max_first_seen_at && (!prev.max_first_seen_at || r.max_first_seen_at > prev.max_first_seen_at)) prev.max_first_seen_at = r.max_first_seen_at;
  }
  return [...map.values()];
}

type UnionDayEvent = {
  topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; firstSeen: string;
};

async function loadUnionDayAggRows(
  db: Db,
  cityCode: string,
  days: readonly string[],
  scopeKey: string,
  mask: number,
  flags: { kids: boolean; rain: boolean; noreserve: boolean },
): Promise<{ rows: AggRow[]; events: UnionDayEvent[] }> {
  const byEvent = new Map<string, { topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; firstSeen: string }>();
  for (const day of days) {
    const conds: string[] = [];
    const binds: unknown[] = [];
    const add = (col: string, value: unknown) => {
      binds.push(value);
      conds.push(`${col}=?${binds.length}`);
    };
    add("city_unit_id", cityCode);
    add("day", day);
    add("scope_key", scopeKey);
    if (flags.kids) add("kids_flag", 1);
    if (flags.rain) add("rain_flag", 1);
    if (flags.noreserve) add("noreserve_flag", 1);
    const rows = (await db.prepare(
      `SELECT event_id,topic,fee_state,kids_flag,rain_flag,noreserve_flag,rep_first_seen_at
       FROM ext_event_days INDEXED BY ext_event_days_f${mask} WHERE ${conds.join(" AND ")}`,
    ).bind(...binds).all<{ event_id: string; topic: string; fee_state: string; kids_flag: number; rain_flag: number; noreserve_flag: number; rep_first_seen_at: string }>()).results ?? [];
    for (const r of rows) {
      if (byEvent.has(r.event_id)) continue;
      byEvent.set(r.event_id, {
        topic: r.topic || "other",
        fee_state: r.fee_state || "unknown",
        kids_flag: Number(r.kids_flag) ? 1 : 0,
        rain_flag: Number(r.rain_flag) ? 1 : 0,
        noreserve_flag: Number(r.noreserve_flag) ? 1 : 0,
        firstSeen: r.rep_first_seen_at ?? "",
      });
    }
  }
  const events: UnionDayEvent[] = [];
  const agg = new Map<string, AggRow>();
  for (const e of byEvent.values()) {
    events.push(e);
    const key = JSON.stringify([e.topic, e.fee_state, e.kids_flag, e.rain_flag, e.noreserve_flag]);
    const prev = agg.get(key);
    if (!prev) {
      agg.set(key, {
        topic: e.topic, fee_state: e.fee_state, kids_flag: e.kids_flag, rain_flag: e.rain_flag, noreserve_flag: e.noreserve_flag,
        n: 1, min_first_seen_at: e.firstSeen, max_first_seen_at: e.firstSeen,
      });
      continue;
    }
    prev.n += 1;
    if (e.firstSeen && (!prev.min_first_seen_at || e.firstSeen < prev.min_first_seen_at)) prev.min_first_seen_at = e.firstSeen;
    if (e.firstSeen && (!prev.max_first_seen_at || e.firstSeen > prev.max_first_seen_at)) prev.max_first_seen_at = e.firstSeen;
  }
  return { rows: [...agg.values()], events };
}

function aggRowMatchesNonDate(r: AggRow, purposeSet: readonly EventPurposeFilter[]): boolean {
  for (const key of purposeSet) {
    if (key === "today" || key === "weekend") continue;
    if (key === "free" && r.fee_state !== "free") return false;
    if (key === "nopaid" && r.fee_state === "paid") return false;
    if (key === "kids" && Number(r.kids_flag) !== 1) return false;
    if (key === "rain" && Number(r.rain_flag) !== 1) return false;
    if (key === "noreserve" && Number(r.noreserve_flag) !== 1) return false;
  }
  return true;
}

async function countNewExact(
  db: Db,
  cityCode: string,
  scope: AggScope,
  wardCode: string | null,
  catChip: { values: string[] } | null,
  row: AggRow,
  since: string,
  dateWindow?: DateWindow,
): Promise<number> {
  const conds: string[] = [];
  const binds: unknown[] = [];
  const add = (col: string, op: string, value: unknown) => {
    binds.push(value);
    conds.push(`e.${col}${op}?${binds.length}`);
  };
  add("city_unit_id", "=", cityCode);
  add("status", "=", "active");
  add("sourced", "=", 1);
  if (scope === "ward" || scope === "ward_category") add("ward_code", "=", wardCode ?? "");
  if (scope === "category" || scope === "ward_category") {
    const values = catChip?.values ?? [];
    const placeholders = values.map((v) => { binds.push(v); return `?${binds.length}`; }).join(",");
    conds.push(`e.category_key IN (${placeholders})`);
  }
  add("topic", "=", row.topic);
  add("fee_state", "=", row.fee_state);
  add("kids_flag", "=", Number(row.kids_flag) ? 1 : 0);
  add("rain_flag", "=", Number(row.rain_flag) ? 1 : 0);
  add("noreserve_flag", "=", Number(row.noreserve_flag) ? 1 : 0);
  add("rep_first_seen_at", ">", since);
  if (dateWindow) {
    add("start_day", "<=", dateWindow.startMax);
    add("end_day", ">=", dateWindow.endMin);
    if (dateWindow.today) add("end_day", ">=", dateWindow.today);
  }
  const indexName = scope === "base"
    ? "ext_events_new_count_base"
    : scope === "ward"
      ? "ext_events_new_count_ward"
      : scope === "category"
        ? "ext_events_new_count_category"
        : "ext_events_new_count_ward_category";
  const hit = await db.prepare(
    `SELECT COUNT(*) AS n FROM ext_events e INDEXED BY ${indexName} WHERE ${conds.join(" AND ")}`,
  ).bind(...binds).first<{ n: number }>();
  return Number(hit?.n ?? 0);
}

async function computeBoundedNewCount(
  db: Db,
  cityCode: string,
  scope: AggScope,
  wardCode: string | null,
  catChip: { values: string[] } | null,
  rows: readonly AggRow[],
  since: string | null,
  dateWindow?: DateWindow,
): Promise<number> {
  if (!since) return 0;
  let count = 0;
  for (const row of rows) {
    if (!row.max_first_seen_at || row.max_first_seen_at <= since) continue;
    if (row.min_first_seen_at && row.min_first_seen_at > since) {
      count += Number(row.n);
      continue;
    }
    count += await countNewExact(db, cityCode, scope, wardCode, catChip, row, since, dateWindow);
  }
  return count;
}

async function loadBoundedWardRows(db: Db, cityCode: string): Promise<{ code: string; name: string }[]> {
  const rows = (await db.prepare(
    "SELECT ward_code AS code, ward_name AS name FROM ext_event_wards WHERE city_unit_id=?1 AND ward_code>=?2 ORDER BY ward_code",
  ).bind(cityCode, "").all<{ code: string; name: string }>()).results ?? [];
  const proto = rows.length > 0 ? Object.getPrototypeOf(rows[0]!) : Object.prototype;
  return rows.map((r) => {
    const row = Object.create(proto) as { code: string; name: string };
    row.code = r.code;
    row.name = r.name ?? "";
    return row;
  });
}

function mapBoundedV2Item(r: Row, now: Date): RegionEventListItem {
  const meta = {
    fee_basic: r.fee_basic ?? null,
    fee_free: r.fee_free == null ? null : Boolean(r.fee_free),
    kids: r.kids == null ? null : Boolean(r.kids),
    indoor: r.indoor == null ? null : Boolean(r.indoor),
    apply_required: r.apply_required == null ? null : Boolean(r.apply_required),
    capacity_text: r.capacity_text ?? null,
  };
  const feeText = resolveEventFeeText({ dbFeeText: r.fee_text, feeBasic: meta.fee_basic, feeFree: meta.fee_free });
  const tags = computeEventTags({
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    fee_free: meta.fee_free,
    fee_text: feeText,
    kids: meta.kids,
    category: r.category,
    audience: r.audience,
    indoor: meta.indoor,
    venue_name: r.place_name,
    apply_required: meta.apply_required,
  }, now);
  return {
    event_id: r.event_id,
    title: r.title,
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    all_day: Boolean(r.all_day),
    venue_name: r.place_name ? (r.ward_name ? `${r.place_name}（${r.ward_name}）` : r.place_name) : null,
    organizer_name: r.organizer_name?.trim() || null,
    url: r.url,
    source_name: r.source_name,
    fetched_at: r.fetched_at,
    tags,
    zukan_place_id: r.zukan_place_id ?? null,
    photo_url: null,
    fee_text: feeText,
    apply_required: typeof meta.apply_required === "boolean" ? meta.apply_required : null,
    capacity_text: meta.capacity_text ?? null,
  };
}

const BOUNDED_COLUMNS = `e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, e.category, e.summary_short, e.fee_text, e.audience,
  e.fee_basic, e.fee_free, e.kids, e.indoor, e.apply_required, e.capacity_text,
  e.place_name AS place_name, e.zukan_place_id AS zukan_place_id, e.ward_name AS ward_name, e.organizer_name AS organizer_name,
  e.rep_url AS url, e.rep_source_name AS source_name, e.rep_fetched_at AS fetched_at, e.rep_first_seen_at AS first_seen_at,
  e.start_day, e.end_day, e.fee_state, e.kids_flag, e.rain_flag, e.noreserve_flag, e.category_key, e.ward_code, e.topic`;

async function finishBoundedV2(
  db: Db,
  items: RegionEventListItem[],
  opts: { photoLoader?: PhotoUrlLoader; isProtected?: ProtectedCheck },
): Promise<{ items: RegionEventListItem[]; sources: string[]; fetched: string }> {
  const placeIds = [...new Set(items.map((i) => i.zukan_place_id).filter((id): id is string => Boolean(id)))];
  const photoMap = await loadFirstPhotoByPlaceId(db, placeIds, {
    photoLoader: opts.photoLoader,
    isProtected: opts.isProtected,
  });
  for (const item of items) {
    if (item.zukan_place_id) item.photo_url = photoMap.get(item.zukan_place_id) ?? null;
  }
  const sources = [...new Set(items.map((c) => c.source_name.trim()))];
  const fetched = items.map((c) => dayOf(c.fetched_at)).filter(Boolean).sort().pop() ?? "";
  return { items, sources, fetched };
}

async function loadBoundedRegionEventsV2(
  db: Db,
  cityCode: string,
  now: Date,
  day: string,
  opts: {
    page: number;
    catChip: { key: string; ja: string; en: string; values: string[] } | null;
    wardIn: string;
    f: string | null;
    purposeSet: readonly EventPurposeFilter[];
    topicsOn: boolean;
    topic: EventTopicKey | null;
    qWords: string;
    count?: { since: string | null };
    photoLoader?: PhotoUrlLoader;
    isProtected?: ProtectedCheck;
  },
): Promise<RegionEventList> {
  const page0 = opts.page;
  const weekend = boundedWeekendWindow(day);
  const wantsToday = opts.purposeSet.includes("today");
  const wantsWeekend = opts.purposeSet.includes("weekend");
  const hasDatePurpose = wantsToday || wantsWeekend;
  const weekdayUnionDays = wantsToday && wantsWeekend && day !== weekend.sun && day !== weekend.sat
    ? [day, weekend.sat, weekend.sun]
    : null;
  const wardRows = await loadBoundedWardRows(db, cityCode);
  const ward = wardRows.find((w) => w.code === opts.wardIn)?.code ?? null;
  const { scope } = resolveAggScope(ward, opts.catChip);
  let scopeKey = "";
  if (opts.topic) scopeKey = `t:${opts.topic}${ward ? `|w:${ward}` : ""}`;
  else if (opts.catChip) scopeKey = `c:${opts.catChip.key}${ward ? `|w:${ward}` : ""}`;
  else if (ward) scopeKey = `w:${ward}`;
  const aggScopeKey = opts.catChip
    ? `c:${opts.catChip.key}${ward ? `|w:${ward}` : ""}`
    : ward ? `w:${ward}` : "";
  const feeBranches: (string | null)[] = opts.purposeSet.includes("free")
    ? ["free"]
    : opts.purposeSet.includes("nopaid")
      ? ["free", "unknown"]
      : [null];
  const kidsOn = opts.purposeSet.includes("kids");
  const rainOn = opts.purposeSet.includes("rain");
  const noreserveOn = opts.purposeSet.includes("noreserve");
  const mask = (feeBranches[0] !== null ? 1 : 0)
    | (kidsOn ? 2 : 0)
    | (rainOn ? 4 : 0)
    | (noreserveOn ? 8 : 0);
  const unionMask = (kidsOn ? 2 : 0) | (rainOn ? 4 : 0) | (noreserveOn ? 8 : 0);
  let aggRows: AggRow[];
  let dateWindow: DateWindow | undefined;
  let unionEvents: UnionDayEvent[] | null = null;
  if (weekdayUnionDays) {
    const loaded = await loadUnionDayAggRows(db, cityCode, weekdayUnionDays, aggScopeKey, unionMask, { kids: kidsOn, rain: rainOn, noreserve: noreserveOn });
    aggRows = loaded.rows;
    unionEvents = loaded.events;
  } else if (hasDatePurpose) {
    if (wantsToday && !wantsWeekend) {
      aggRows = await loadScopedAggRows(db, "day", scope, cityCode, day, ward, opts.catChip?.key ?? "");
      dateWindow = { startMax: day, endMin: day };
    } else if (day === weekend.sun) {
      aggRows = await loadScopedAggRows(db, "day", scope, cityCode, weekend.sun, ward, opts.catChip?.key ?? "");
      dateWindow = { startMax: weekend.sun, endMin: weekend.sat, today: day };
    } else {
      const dayRows = await loadScopedAggRows(db, "day", scope, cityCode, weekend.sat, ward, opts.catChip?.key ?? "");
      const startRows = await loadScopedAggRows(db, "start", scope, cityCode, weekend.sun, ward, opts.catChip?.key ?? "");
      aggRows = mergeDayAggRows(dayRows, startRows);
      dateWindow = { startMax: weekend.sun, endMin: weekend.sat, today: day };
    }
  } else {
    aggRows = await loadScopedAggRows(db, "all", scope, cityCode, "", ward, opts.catChip?.key ?? "");
  }
  const baseRows = aggRows;
  const byPurpose = baseRows.filter((r) => aggRowMatchesNonDate(r, opts.purposeSet));
  const topicCounts = new Map<EventTopicKey, number>();
  if (opts.topicsOn) {
    for (const r of byPurpose) {
      const key = parseEventTopic(r.topic) ?? "other";
      topicCounts.set(key, (topicCounts.get(key) ?? 0) + Number(r.n));
    }
  }
  const topicExtra = opts.topicsOn ? { topic: opts.topic, topics: rankEventTopics(topicCounts) } : {};
  const filteredRows = opts.topic ? byPurpose.filter((r) => (parseEventTopic(r.topic) ?? "other") === opts.topic) : byPurpose;
  const total = filteredRows.reduce((sum, r) => sum + Number(r.n), 0);
  const feeUnknown = opts.purposeSet.includes("free")
    ? baseRows.filter((r) => r.fee_state === "unknown"
      && aggRowMatchesNonDate(r, opts.purposeSet.filter((x) => x !== "free"))
      && (!opts.topic || (parseEventTopic(r.topic) ?? "other") === opts.topic))
      .reduce((sum, r) => sum + Number(r.n), 0)
    : 0;
  const pages = Math.max(1, Math.ceil(total / EVENT_LIST_PAGE_SIZE));
  const page = Math.min(page0, pages);
  if (opts.count) {
    let newCount: number;
    if (unionEvents) {
      const since = opts.count.since;
      newCount = since ? unionEvents.filter((e) => {
        if (opts.topic && (parseEventTopic(e.topic) ?? "other") !== opts.topic) return false;
        const probe: AggRow = {
          topic: e.topic, fee_state: e.fee_state, kids_flag: e.kids_flag, rain_flag: e.rain_flag, noreserve_flag: e.noreserve_flag,
          n: 1, min_first_seen_at: e.firstSeen, max_first_seen_at: e.firstSeen,
        };
        return aggRowMatchesNonDate(probe, opts.purposeSet) && e.firstSeen > since;
      }).length : 0;
    } else {
      newCount = await computeBoundedNewCount(db, cityCode, scope, ward, opts.catChip, filteredRows, opts.count.since, dateWindow);
    }
    return { ...emptyList(1, opts.catChip?.key ?? null, ward, opts.f), ...topicExtra, total, newCount, ...windowMeta(total) };
  }
  if (total <= 0) return { ...emptyList(page, opts.catChip?.key ?? null, ward, opts.f), ...topicExtra, wards: wardRows, feeUnknown };

  const requestedOffset = (page0 - 1) * EVENT_LIST_PAGE_SIZE;
  if (requestedOffset >= EVENT_LIST_WINDOW) {
    return { items: [], total, page, pages, cat: opts.catChip?.key ?? null, ...topicExtra, ward, f: opts.f, wards: wardRows, sources: [], fetched: "", feeUnknown, ...windowMeta(total) };
  }
  const offset = (page - 1) * EVENT_LIST_PAGE_SIZE;

  if (hasDatePurpose) {
    const pageDays = weekdayUnionDays
      ? weekdayUnionDays
      : wantsToday && !wantsWeekend
        ? [day]
        : day === weekend.sun
          ? [day]
          : [weekend.sat, weekend.sun];
    const need = offset + EVENT_LIST_PAGE_SIZE;
    const candidates: { event_id: string; starts_at: string }[] = [];
    for (const targetDay of pageDays) {
      for (const feeState of feeBranches) {
        const conds: string[] = [];
        const binds: unknown[] = [];
        const add = (col: string, value: unknown) => {
          binds.push(value);
          conds.push(`${col}=?${binds.length}`);
        };
        add("city_unit_id", cityCode);
        add("day", targetDay);
        add("scope_key", scopeKey);
        if (feeState !== null) add("fee_state", feeState);
        if (kidsOn) add("kids_flag", 1);
        if (rainOn) add("rain_flag", 1);
        if (noreserveOn) add("noreserve_flag", 1);
        const rows = (await db.prepare(
          `SELECT event_id, starts_at FROM ext_event_days INDEXED BY ext_event_days_f${mask}
           WHERE ${conds.join(" AND ")} ORDER BY starts_at ASC, event_id ASC LIMIT ${need}`,
        ).bind(...binds).all<{ event_id: string; starts_at: string }>()).results ?? [];
        for (const r of rows) candidates.push({ event_id: r.event_id, starts_at: r.starts_at ?? "" });
      }
    }
    candidates.sort((a, b) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
    const seen = new Set<string>();
    const distinct: { event_id: string; starts_at: string }[] = [];
    for (const c of candidates) {
      if (seen.has(c.event_id)) continue;
      seen.add(c.event_id);
      distinct.push(c);
    }
    const pageIds = distinct.slice(offset, offset + EVENT_LIST_PAGE_SIZE).map((c) => c.event_id);
    if (pageIds.length === 0) return { items: [], total, page, pages, cat: opts.catChip?.key ?? null, ...topicExtra, ward, f: opts.f, wards: wardRows, sources: [], fetched: "", feeUnknown, ...windowMeta(total) };
    const placeholders = pageIds.map((_, i) => `?${i + 1}`).join(",");
    const fullRows = (await db.prepare(
      `SELECT ${BOUNDED_COLUMNS} FROM ext_events e WHERE e.event_id IN (${placeholders})`,
    ).bind(...pageIds).all<Row>()).results ?? [];
    const byId = new Map(fullRows.map((r) => [r.event_id, r]));
    const ordered = pageIds.map((id) => byId.get(id)).filter((r): r is Row => Boolean(r));
    const items = ordered.map((r) => mapBoundedV2Item(r, now));
    const done = await finishBoundedV2(db, items, opts);
    return { items: done.items, total, page, pages, cat: opts.catChip?.key ?? null, ...topicExtra, ward, f: opts.f, wards: wardRows, sources: done.sources, fetched: done.fetched, feeUnknown, ...windowMeta(total) };
  }

  const family = opts.catChip ? (ward ? "cw" : "c") : opts.topic ? (ward ? "tw" : "t") : ward ? "w" : "b";
  const indexName = `ext_events_list_${family}_f${mask}`;
  const need = offset + EVENT_LIST_PAGE_SIZE;
  const catBranches: (string | null)[] = opts.catChip ? opts.catChip.values : [null];
  const candidates: Row[] = [];
  for (const catValue of catBranches) {
    for (const feeState of feeBranches) {
      const binds: unknown[] = [cityCode];
      const conds: string[] = [`e.city_unit_id=?1`, `e.status='active'`, "e.sourced=1"];
      const add = (col: string, value: unknown) => {
        binds.push(value);
        conds.push(`${col}=?${binds.length}`);
      };
      if (family === "c" || family === "cw") add("e.category_key", catValue ?? "");
      if (family === "t" || family === "tw") add("e.topic", opts.topic ?? "");
      if (family === "w" || family === "tw" || family === "cw") add("e.ward_code", ward ?? "");
      if (feeState !== null) add("e.fee_state", feeState);
      if (kidsOn) add("e.kids_flag", 1);
      if (rainOn) add("e.rain_flag", 1);
      if (noreserveOn) add("e.noreserve_flag", 1);
      binds.push("");
      conds.push(`e.starts_at>=?${binds.length}`);
      const rows = (await db.prepare(
        `SELECT ${BOUNDED_COLUMNS} FROM ext_events e INDEXED BY ${indexName} WHERE ${conds.join(" AND ")}
         ORDER BY e.starts_at ASC, e.event_id ASC LIMIT ${need}`,
      ).bind(...binds).all<Row>()).results ?? [];
      for (const r of rows) candidates.push(r);
    }
  }
  candidates.sort((a, b) => (a.starts_at < b.starts_at ? -1 : a.starts_at > b.starts_at ? 1 : a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0));
  const seenIds = new Set<string>();
  const orderedRows: Row[] = [];
  for (const r of candidates) {
    if (seenIds.has(r.event_id)) continue;
    seenIds.add(r.event_id);
    orderedRows.push(r);
  }
  const pageRows = orderedRows.slice(offset, offset + EVENT_LIST_PAGE_SIZE);
  const items = pageRows.map((r) => mapBoundedV2Item(r, now));
  const done = await finishBoundedV2(db, items, opts);
  return { items: done.items, total, page, pages, cat: opts.catChip?.key ?? null, ...topicExtra, ward, f: opts.f, wards: wardRows, sources: done.sources, fetched: done.fetched, feeUnknown, ...windowMeta(total) };
}

export async function loadRegionEventList(
  db: Db,
  area: string,
  now: Date = new Date(),
  opts: {
    page?: number | null;
    cat?: string | null;
    ward?: string | null;
    f?: string | null;
    topic?: string | null;
    q?: string | null;
    count?: { since: string | null };
    topicsV1?: boolean;
    extEventsV2?: boolean;
    photoLoader?: PhotoUrlLoader;
    isProtected?: ProtectedCheck;
  } = {},
): Promise<RegionEventList> {
  const topicsOn = opts.topicsV1 === true && opts.extEventsV2 === true;
  const topic = topicsOn ? parseEventTopic(opts.topic) : null;
  const catChip = topicsOn ? null : EVENT_CATEGORY_CHIPS.find((c) => c.key === opts.cat) ?? null;
  const wardIn = (opts.ward ?? "").trim();
  const purposeSet = opts.extEventsV2 ? parseEventPurposeFilters(opts.f) : [];
  const f = purposeSet.length ? purposeSet.join(",") : null;
  const page0 = Math.max(1, Math.floor(Number(opts.page)) || 1);
  let city: { code: string } | null;
  try {
    city = await db.prepare("SELECT code FROM admin_units WHERE level='city' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ code: string }>();
  } catch {
    return emptyList(page0, catChip?.key ?? null, null, f);
  }
  if (!city) return emptyList(page0, catChip?.key ?? null, null, f);
  const day = jstDay(now);
  const qWordsEarly = (opts.q ?? "").trim();
  if (opts.extEventsV2 && !qWordsEarly && (await isEventCityReady(db, city.code))) {
    return await loadBoundedRegionEventsV2(db, city.code, now, day, {
      page: page0,
      catChip,
      wardIn,
      f,
      purposeSet,
      topicsOn,
      topic,
      qWords: qWordsEarly,
      count: opts.count,
      photoLoader: opts.photoLoader,
      isProtected: opts.isProtected,
    });
  }
  try {
    const activeTimeCond = opts.extEventsV2 ? `COALESCE(e.ends_at, e.starts_at)>=?2` : `e.starts_at>=?2`;
    const wardRows = await loadEventWardRows(db, city.code, day, activeTimeCond);
    const ward = wardRows.find((w) => w.code === wardIn)?.code ?? null;
    const binds: unknown[] = [city.code, day];
    let cond = `e.city_unit_id=?1 AND e.status='active' AND ${activeTimeCond}`;
    if (catChip) {
      cond += ` AND ${CAT_EXPR} IN (${catChip.values.map((v) => { binds.push(v); return `?${binds.length}`; }).join(",")})`;
    }
    if (ward) { binds.push(ward); cond += ` AND p.admin_unit_id=?${binds.length}`; }
    const from = `FROM ext_events e
       LEFT JOIN ext_places p ON p.place_id=e.place_id
       LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
       LEFT JOIN ext_orgs o ON o.org_id=e.org_id
       JOIN ext_source_records rr ON rr.record_id=(${REP})
       JOIN ext_sources ss ON ss.source_id=rr.source_id
       WHERE ${cond}`;

    if (opts.extEventsV2) {
      const allRows = (await db.prepare(
        `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, e.category, e.summary_short, e.fee_text, e.audience,
                p.name AS place_name, p.zukan_place_id AS zukan_place_id, w.name_ja AS ward_name,
                o.display_name AS organizer_name, rr.url AS url, rr.raw_json AS raw_json,
                ss.name AS source_name, rr.last_seen_at AS fetched_at, rr.first_seen_at AS first_seen_at
         ${from}
         ORDER BY e.starts_at ASC, e.event_id ASC`,
      ).bind(...binds).all<Row>()).results ?? [];
      const topicById = new Map<string, EventTopicKey>();
      const firstSeenById = new Map<string, string>();
      const qWords = (opts.q ?? "").trim();
      const mapped = allRows
        .filter((r) => eventJstDay(r.ends_at ?? r.starts_at) >= day)
        .filter((r) => !qWords || matchesEventQuery(qWords, [r.title, r.place_name, r.ward_name, r.organizer_name]))
        .map((r): RegionEventListItem => {
          const meta = parseRawFactMeta(r.raw_json);
          const feeText = resolveEventFeeText({ dbFeeText: r.fee_text, feeBasic: meta.fee_basic, feeFree: meta.fee_free });
          const tags = computeEventTags({
            starts_at: r.starts_at,
            ends_at: r.ends_at,
            fee_free: meta.fee_free,
            fee_text: feeText,
            kids: meta.kids,
            category: r.category,
            audience: r.audience,
            indoor: meta.indoor,
            venue_name: r.place_name,
            apply_required: meta.apply_required,
          }, now);
          if (r.first_seen_at) firstSeenById.set(r.event_id, r.first_seen_at);
          if (topicsOn) topicById.set(r.event_id, classifyEventTopic({ title: r.title, summary: r.summary_short, category: r.category, audience: r.audience }));
          return {
            event_id: r.event_id,
            title: r.title,
            starts_at: r.starts_at,
            ends_at: r.ends_at,
            all_day: Boolean(r.all_day),
            venue_name: r.place_name ? (r.ward_name ? `${r.place_name}（${r.ward_name}）` : r.place_name) : null,
            organizer_name: r.organizer_name?.trim() || null,
            url: r.url,
            source_name: r.source_name,
            fetched_at: r.fetched_at,
            tags,
            zukan_place_id: r.zukan_place_id ?? null,
            photo_url: null,
            fee_text: feeText,
            apply_required: typeof meta.apply_required === "boolean" ? meta.apply_required : null,
            capacity_text: meta.capacity_text ?? null,
          };
        });
      const byPurpose = purposeSet.length ? mapped.filter((item) => matchesEventPurposeFilters(item.tags ?? [], purposeSet)) : mapped;
      const topicCounts = new Map<EventTopicKey, number>();
      if (topicsOn) for (const item of byPurpose) { const t = topicById.get(item.event_id)!; topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1); }
      const topicExtra = topicsOn ? { topic, topics: rankEventTopics(topicCounts) } : {};
      const filtered = topic ? byPurpose.filter((item) => topicById.get(item.event_id) === topic) : byPurpose;
      const feeUnknown = purposeSet.includes("free")
        ? mapped.filter((item) => {
          const tags = item.tags ?? [];
          return tags.includes("nopaid") && !tags.includes("free")
            && matchesEventPurposeFilters(tags, purposeSet.filter((x) => x !== "free"))
            && (!topic || topicById.get(item.event_id) === topic);
        }).length
        : 0;
      const total = filtered.length;
      const pages = Math.max(1, Math.ceil(total / EVENT_LIST_PAGE_SIZE));
      const page = Math.min(page0, pages);
      const qExtra = qWords ? { q: qWords } : {};
      if (opts.count) {
        const since = opts.count.since;
        const newCount = since ? filtered.filter((item) => (firstSeenById.get(item.event_id) ?? "") > since).length : 0;
        return { ...emptyList(1, catChip?.key ?? null, ward, f), ...topicExtra, ...qExtra, total, newCount, ...windowMeta(total) };
      }
      if (total <= 0) return { ...emptyList(page, catChip?.key ?? null, ward, f), ...topicExtra, ...qExtra, wards: wardRows, feeUnknown };
      const legacyOffset = (page - 1) * EVENT_LIST_PAGE_SIZE;
      const requestedOffset = (page0 - 1) * EVENT_LIST_PAGE_SIZE;
      const items = requestedOffset >= EVENT_LIST_WINDOW
        ? []
        : filtered.slice(0, EVENT_LIST_WINDOW).slice(legacyOffset, legacyOffset + EVENT_LIST_PAGE_SIZE);
      const placeIds = [...new Set(items.map((i) => i.zukan_place_id).filter((id): id is string => Boolean(id)))];
      const photoMap = await loadFirstPhotoByPlaceId(db, placeIds, {
        photoLoader: opts.photoLoader,
        isProtected: opts.isProtected,
      });
      for (const item of items) {
        if (item.zukan_place_id) item.photo_url = photoMap.get(item.zukan_place_id) ?? null;
      }
      const sources = [...new Set(items.map((c) => c.source_name.trim()))];
      const fetched = items.map((c) => dayOf(c.fetched_at)).filter(Boolean).sort().pop() ?? "";
      return { items, total, page, pages, cat: catChip?.key ?? null, ...topicExtra, ...qExtra, ward, f, wards: wardRows, sources, fetched, feeUnknown, ...windowMeta(total) };
    }

    const totalRow = await db.prepare(`SELECT COUNT(*) AS n ${from}`).bind(...binds).first<{ n: number }>();
    const total = Number(totalRow?.n ?? 0);
    const pages = Math.max(1, Math.ceil(total / EVENT_LIST_PAGE_SIZE));
    const page = Math.min(page0, pages);
    if (total <= 0) return { ...emptyList(page, catChip?.key ?? null, ward), wards: wardRows };
    const legacyOffset = (page - 1) * EVENT_LIST_PAGE_SIZE;
    if ((page0 - 1) * EVENT_LIST_PAGE_SIZE >= EVENT_LIST_WINDOW) {
      return { items: [], total, page, pages, cat: catChip?.key ?? null, ward, wards: wardRows, sources: [], fetched: "", ...windowMeta(total) };
    }
    const rows = (await db.prepare(
      `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, p.name AS place_name, w.name_ja AS ward_name, o.display_name AS organizer_name,
              rr.url AS url, ss.name AS source_name, rr.last_seen_at AS fetched_at
       ${from}
       ORDER BY e.starts_at ASC, e.event_id ASC LIMIT ${EVENT_LIST_PAGE_SIZE} OFFSET ${legacyOffset}`,
    ).bind(...binds).all<Row>()).results ?? [];
    const items: ExtEventCard[] = rows.map((r) => ({
      event_id: r.event_id,
      title: r.title,
      starts_at: r.starts_at,
      ends_at: r.ends_at,
      all_day: Boolean(r.all_day),
      venue_name: r.place_name ? (r.ward_name ? `${r.place_name}（${r.ward_name}）` : r.place_name) : null,
      organizer_name: r.organizer_name?.trim() || null,
      url: r.url,
      source_name: r.source_name,
      fetched_at: r.fetched_at,
    }));
    const sources = [...new Set(items.map((c) => c.source_name.trim()))];
    const fetched = items.map((c) => dayOf(c.fetched_at)).filter(Boolean).sort().pop() ?? "";
    return { items, total, page, pages, cat: catChip?.key ?? null, ward, wards: wardRows, sources, fetched, ...windowMeta(total) };
  } catch {
    return emptyList(page0, catChip?.key ?? null, null, f);
  }
}

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const EVENTS_CSS = `
.re-day{margin:24px 0 0;padding:0 0 6px;font-size:16px;font-weight:800;color:var(--ink);border-bottom:2px solid var(--line)}
.re-pager{display:flex;justify-content:space-between;gap:12px;margin:20px 0 0}
.re-pager a,.re-pager span{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid var(--line);font-size:15px;font-weight:700;white-space:nowrap;text-decoration:none;color:var(--ink);background:#fff}
.re-pager span{visibility:hidden}
.re-chips{margin-top:12px}
.re-feenote{margin:10px 0 0;font-size:13.5px;color:#55615A}.re-feenote a{color:#143F2E;font-weight:700}
`;

export function renderRegionEventsPage(options: {
  list: RegionEventList;
  area: string;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
  extEventsV2?: boolean;
  savedFilters?: { top: string; action: string; css: string };
}): string {
  const { list, area } = options;
  const v2 = options.extEventsV2 === true;
  const L = options.lang;
  const base = regionPath(L, area);
  const self = `${base}/events`;
  const topicsUi = v2 && list.topics !== undefined;
  const q = (o: { cat?: string | null; ward?: string | null; page?: number; f?: string | null; topic?: string | null }): string => {
    const p: string[] = [];
    const topic = "topic" in o ? o.topic : list.topic;
    if (o.cat) p.push(`cat=${encodeURIComponent(o.cat)}`);
    if (topicsUi && topic) p.push(`topic=${encodeURIComponent(topic)}`);
    if (o.ward) p.push(`ward=${encodeURIComponent(o.ward)}`);
    if (v2 && o.f) p.push(`f=${encodeURIComponent(o.f)}`);
    if (v2 && list.q) p.push(`q=${encodeURIComponent(list.q)}`);
    if (o.page && o.page > 1) p.push(`page=${o.page}`);
    return p.length ? `${self}?${p.join("&")}` : self;
  };
  const sep = L === "ja" ? " ・ " : " · ";
  const chip = (href: string, label: string, on: boolean): string => `<a class="rs-chip" href="${esc(href)}"${on ? ' aria-current="true"' : ""}>${esc(label)}</a>`;
  const topicTotal = list.topics?.reduce((n, t) => n + t.count, 0) ?? 0;
  const topicChips = topicsUi
    ? `<nav class="rs-chips re-chips" aria-label="${tr(L, "種類", "Type")}" data-region-events-topics="1">${chip(q({ ward: list.ward, f: list.f, topic: null }), `${tr(L, "すべて", "All")} ${topicTotal}`, !list.topic)}${(list.topics ?? []).map((t) => chip(q({ ward: list.ward, f: list.f, topic: t.key }), `${topicLabel(L, t.key)} ${t.count}`, list.topic === t.key)).join("")}</nav>`
    : "";
  const catChips = `<nav class="rs-chips re-chips" aria-label="${tr(L, "種類", "Type")}" data-region-events-cats="1">${chip(q({ ward: list.ward, f: list.f }), tr(L, "すべて", "All"), list.cat === null)}${EVENT_CATEGORY_CHIPS.map((c) => chip(q({ cat: c.key, ward: list.ward, f: list.f }), L === "ja" ? c.ja : c.en, list.cat === c.key)).join("")}</nav>`;
  const wardChips = list.wards.length > 0
    ? `<nav class="rs-chips re-chips" aria-label="${tr(L, "区", "Ward")}" data-region-events-wards="1">${chip(q({ cat: list.cat, f: list.f }), tr(L, "全域", "All wards"), list.ward === null)}${list.wards.map((w) => chip(q({ cat: list.cat, ward: w.code, f: list.f }), w.name, list.ward === w.code)).join("")}</nav>`
    : "";
  const purposeChips = v2 ? renderPurposeChips(L, (f) => { const next = toggleEventPurposeFilter(parseEventPurposeFilters(list.f), f); return q({ cat: list.cat, ward: list.ward, f: next.length ? next.join(",") : null }); }, parseEventPurposeFilters(list.f)) : "";
  const feeNote = v2 && (list.feeUnknown ?? 0) > 0 && parseEventPurposeFilters(list.f).includes("free")
    ? `<p class="re-feenote" data-region-events-fee-note="1">${tr(L, `料金の記載がない行事 ${list.feeUnknown}件は含めていません。`, `${list.feeUnknown} events without fee information are not included.`)} <a href="${esc(q({ cat: list.cat, ward: list.ward, topic: list.topic ?? null, f: (() => { const swapped = toggleEventPurposeFilter(toggleEventPurposeFilter(parseEventPurposeFilters(list.f), "free"), "nopaid"); return swapped.length ? swapped.join(",") : null; })() }))}">${tr(L, "含めて見る", "Include them")}</a></p>`
    : "";
  let heading = "";
  const v2Rows = v2
    ? list.items.filter((c) => /^https?:\/\//i.test(c.url) && c.source_name.trim() !== "").map((c) => renderEventCardV2(L, {
        id: c.event_id,
        kind: "ext_event",
        title: c.title,
        starts_at: c.starts_at,
        ends_at: c.ends_at,
        all_day: c.all_day,
        venue_name: c.venue_name,
        source_name: c.source_name,
        fee_text: c.fee_text ?? null,
        apply_required: c.apply_required ?? null,
        capacity_text: c.capacity_text ?? null,
        tags: c.tags ?? [],
        photo_url: c.photo_url ?? null,
        href: `${base}/events/${encodeURIComponent(c.event_id)}`,
      } satisfies EventCardV2)).join("")
    : "";
  const rows = v2 ? v2Rows : list.items.filter((c) => /^https?:\/\//i.test(c.url) && c.source_name.trim() !== "").map((c) => {
    const timing = eventTiming({ startedAt: c.starts_at, endedAt: c.ends_at && dayOf(c.ends_at) === dayOf(c.starts_at) ? c.ends_at : null }, L);
    let head = "";
    if (timing.dateLabel !== heading) { heading = timing.dateLabel; head = `<h2 class="re-day">${esc(heading)}</h2>`; }
    const time = c.all_day ? tr(L, "終日", "All day") : timing.timeLabel;
    const meta = [c.venue_name, c.organizer_name ? tr(L, `主催：${c.organizer_name}`, `Organizer: ${c.organizer_name}`) : null].filter(Boolean).join(sep);
    return `${head}<div class="rs-row" data-region-ext-event="${esc(c.event_id)}"><span class="rs-b">${time ? `<span class="rs-m">${esc(time)}</span>` : ""}<a class="rs-ext-t" href="${esc(c.url)}" target="_blank" rel="noopener nofollow">${esc(c.title)}</a>${meta ? `<span class="rs-m">${esc(meta)}</span>` : ""}</span></div>`;
  }).join("");
  const pager = list.pages > 1
    ? `<nav class="re-pager" data-region-events-pager="1" aria-label="${tr(L, "ページ", "Pages")}">${list.page > 1 ? `<a rel="prev" href="${esc(q({ cat: list.cat, ward: list.ward, f: list.f, page: list.page - 1 }))}">${tr(L, "前へ", "Previous")}</a>` : "<span aria-hidden=\"true\">.</span>"}${list.page < list.pages ? `<a rel="next" href="${esc(q({ cat: list.cat, ward: list.ward, f: list.f, page: list.page + 1 }))}">${tr(L, "次へ", "Next")}</a>` : ""}</nav>`
    : "";
  const src = list.sources.length
    ? `<p class="rs-ext-src" data-region-ext-source="1">${tr(L, `出典：${list.sources.map(esc).join("、")}${list.fetched ? `／取得日 ${esc(list.fetched)}` : ""}`, `Source: ${list.sources.map(esc).join(", ")}${list.fetched ? ` / Retrieved ${esc(list.fetched)}` : ""}`)}</p>`
    : "";
  const content = rows
    ? v2
      ? `<div class="ev2-list" data-region-events-list="1">${rows}</div>${pager}`
      : `<div data-region-events-list="1">${rows}</div>${pager}${src}`
    : `<p class="rs-foot" data-region-empty="1">${tr(L, "この条件の行事はありません", "No events match this filter.")}</p>`;
  const body = `<div class="iv-col rs-col" data-region-events-page="${esc(area)}">
    ${headBar(base, L)}${options.savedFilters?.top ?? ""}
    <h1 class="iv-title">${tr(L, `${area}のまちの行事`, `Events in ${area}`)}</h1>
    <p class="iv-desc">${tr(L, `市や施設が公開している行事 ${list.total}件。申込みは元のページへ。`, `${list.total} events published by the city and venues. Apply on the original page.`)}</p>
    <a class="rs-all" data-region-events-back="1" href="${esc(base)}">${tr(L, `${area}のページへ戻る`, `Back to ${area}`)}</a>
    ${purposeChips}
    ${feeNote}
    ${topicsUi ? topicChips : catChips}
    ${wardChips}${options.savedFilters?.action ?? ""}
    ${content}
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, `${area}のまちの行事 | ZUKAN`, `Events in ${area} | ZUKAN`),
      description: tr(L, `${area}で開かれる行事の一覧。市や施設が公開している情報から集めています。`, `Upcoming events in ${area}, gathered from information published by the city and venues.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: regionPathNoLang(area, "/events"),
      image: null,
    },
    title: tr(L, `${area}のまちの行事`, `Events in ${area}`),
    extraCss: (v2 ? EXTRA_CSS + EVENT_V2_CSS + EVENTS_CSS : EXTRA_CSS + EXT_SHELF_CSS + EVENTS_CSS) + (options.savedFilters?.css ?? ""),
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: self,
    body,
    cspNonce: options.cspNonce,
  });
}
