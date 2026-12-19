import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { publicMediaNotWithheldSql, publicReadmodelGateSql } from "../publicSafetyGate";

export const EXT_EVENTS_V2_FLAG = "EXT_EVENTS_V2_ENABLED";

export type EventPurposeFilter = "today" | "weekend" | "free" | "nopaid" | "kids" | "rain" | "noreserve";

export const EVENT_PURPOSE_FILTERS: readonly EventPurposeFilter[] = [
  "today",
  "weekend",
  "free",
  "nopaid",
  "kids",
  "rain",
  "noreserve",
];

export const EVENT_CATEGORY_CHIPS: { key: string; ja: string; en: string; values: string[] }[] = [
  { key: "かんきょう", ja: "自然・かんきょう", en: "Nature", values: ["かんきょう"] },
  { key: "こそだて", ja: "こそだて", en: "Parenting", values: ["こそだて"] },
  { key: "講座", ja: "講座", en: "Courses", values: ["講座・教室", "講座"] },
  { key: "スポーツ", ja: "スポーツ", en: "Sports", values: ["スポーツ"] },
  { key: "おんがく", ja: "おんがく", en: "Music", values: ["おんがく"] },
  { key: "けんこう", ja: "けんこう", en: "Health", values: ["けんこう"] },
  { key: "イベント", ja: "もよおし", en: "Festivals", values: ["イベント"] },
];

export function eventCategoryChipKey(categoryKey: string | null | undefined): string {
  const value = categoryKey ?? "";
  for (const chip of EVENT_CATEGORY_CHIPS) if (chip.values.includes(value)) return chip.key;
  return "";
}

export function eventCategoryChipCaseSql(column: string): string {
  const whens = EVENT_CATEGORY_CHIPS.map((chip) => {
    const vals = chip.values.map((v) => `'${v.replace(/'/g, "''")}'`).join(",");
    const key = chip.key.replace(/'/g, "''");
    return `WHEN ${column} IN (${vals}) THEN '${key}'`;
  }).join(" ");
  return `CASE ${whens} ELSE '' END`;
}

const PURPOSE_SET = new Set<string>(EVENT_PURPOSE_FILTERS);

export function parseEventPurposeFilter(raw: string | null | undefined): EventPurposeFilter | null {
  const key = (raw ?? "").trim().toLowerCase();
  return PURPOSE_SET.has(key) ? (key as EventPurposeFilter) : null;
}

export function parseEventPurposeFilters(raw: string | null | undefined): EventPurposeFilter[] {
  const found = new Set<EventPurposeFilter>();
  for (const part of (raw ?? "").split(",")) {
    const f = parseEventPurposeFilter(part);
    if (f) found.add(f);
  }
  return EVENT_PURPOSE_FILTERS.filter((f) => found.has(f));
}

export const joinEventPurposeFilters = (fs: readonly EventPurposeFilter[]): string =>
  EVENT_PURPOSE_FILTERS.filter((f) => fs.includes(f)).join(",");

const PURPOSE_DATE_FILTERS: readonly EventPurposeFilter[] = ["today", "weekend"];

export function matchesEventPurposeFilters(tags: readonly EventPurposeFilter[], fs: readonly EventPurposeFilter[]): boolean {
  const dates = fs.filter((f) => PURPOSE_DATE_FILTERS.includes(f));
  if (dates.length > 0 && !dates.some((f) => tags.includes(f))) return false;
  return fs.filter((f) => !PURPOSE_DATE_FILTERS.includes(f)).every((f) => tags.includes(f));
}

export function toggleEventPurposeFilter(fs: readonly EventPurposeFilter[], f: EventPurposeFilter): EventPurposeFilter[] {
  if (PURPOSE_DATE_FILTERS.includes(f)) {
    if (fs.includes(f)) return fs.filter((x) => x !== f);
    return [...fs.filter((x) => !PURPOSE_DATE_FILTERS.includes(x)), f];
  }
  return fs.includes(f) ? fs.filter((x) => x !== f) : [...fs, f];
}

export const JST_MS = 9 * 3600 * 1000;

export const jstDay = (now: Date): string => new Date(now.getTime() + JST_MS).toISOString().slice(0, 10);

export function eventJstDay(iso: string): string {
  const s = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return new Date(ms + JST_MS).toISOString().slice(0, 10);
  return s.slice(0, 10);
}

export function jstYearMonth(iso: string): string | null {
  const s = iso.trim();
  if (/^\d{4}-\d{2}/.test(s) && !s.includes("T")) return s.slice(0, 7);
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return new Date(ms + JST_MS).toISOString().slice(0, 7);
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : null;
}

export function previousJstYearMonth(now: Date): string {
  const today = jstDay(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (month === 1) return `${year - 1}-12`;
  return `${year}-${String(month - 1).padStart(2, "0")}`;
}

export function parseEventSortMs(iso: string): number {
  const s = iso.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00+09:00` : s;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

function addDaysYmd(ymd: string, days: number): string {
  const ms = Date.parse(`${ymd}T12:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function weekendWindowJst(today: string): { sat: string; sun: string } {
  const wd = new Date(Date.parse(`${today}T12:00:00Z`)).getUTCDay();
  if (wd === 0) return { sat: addDaysYmd(today, -1), sun: today };
  if (wd === 6) return { sat: today, sun: addDaysYmd(today, 1) };
  const sat = addDaysYmd(today, 6 - wd);
  return { sat, sun: addDaysYmd(sat, 1) };
}

const INDOOR_VENUE_PATTERN =
  /(?:科学館|博物館|美術館|図書館|資料館|記念館|公民館|児童館|会館|交流館|学習館|体育館|ギャラリー|ミュージアム|シアター|プラネタリウム|ホール|センター|プラザ|ドーム|アクトシティ)/u;

export function isIndoorVenueName(name: string | null | undefined): true | null {
  const s = (name ?? "").normalize("NFKC").trim();
  if (!s || s === "非公開の会場" || PUBLIC_AREA_LABEL_SENSITIVE_PATTERN.test(s)) return null;
  return INDOOR_VENUE_PATTERN.test(s) ? true : null;
}

export type RawFactMeta = {
  fee_basic?: string | null;
  fee_free?: boolean | null;
  apply_required?: boolean | null;
  apply_deadline?: string | null;
  capacity_text?: string | null;
  kids?: boolean | null;
  access_text?: string | null;
  indoor?: boolean | null;
};

export function parseRawFactMeta(rawJson: string | null | undefined): RawFactMeta {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson);
    return parsed && typeof parsed === "object" ? (parsed as RawFactMeta) : {};
  } catch {
    return {};
  }
}

export function resolveEventFeeText(input: {
  dbFeeText?: string | null;
  feeBasic?: string | null;
  feeFree?: boolean | null;
}): string | null {
  const dbText = (input.dbFeeText ?? "").trim();
  if (dbText) return dbText;
  const basic = (input.feeBasic ?? "").trim();
  if (input.feeFree === true) {
    if (!basic || /^(?:0\s*円?|無料)$/u.test(basic.normalize("NFKC"))) return "無料";
    return basic;
  }
  return basic || null;
}

export function computeEventTags(
  input: {
    starts_at: string;
    ends_at: string | null;
    fee_free?: boolean | null;
    fee_text?: string | null;
    kids?: boolean | null;
    category?: string | null;
    audience?: string | null;
    indoor?: boolean | null;
    venue_name?: string | null;
    apply_required?: boolean | null;
  },
  now: Date,
): EventPurposeFilter[] {
  const tags: EventPurposeFilter[] = [];
  const today = jstDay(now);
  const startDay = eventJstDay(input.starts_at);
  const endDay = input.ends_at ? eventJstDay(input.ends_at) : startDay;
  if (startDay <= today && today <= endDay) tags.push("today");
  const { sat, sun } = weekendWindowJst(today);
  if (startDay <= sun && endDay >= sat && endDay >= today) tags.push("weekend");

  const feeNorm = (input.fee_text ?? "").normalize("NFKC").trim();
  const isFree = input.fee_free === true || /^(?:0\s*円?|無料)$/u.test(feeNorm);
  if (isFree) tags.push("free");
  const isPaid = !isFree && (/[1-9][0-9,]*\s*円/u.test(feeNorm) || feeNorm.includes("有料"));
  if (!isPaid) tags.push("nopaid");

  const isKids =
    input.kids === true ||
    input.category === "こそだて" ||
    (input.audience ?? "").includes("子ども");
  if (isKids) tags.push("kids");

  const isIndoor =
    input.indoor === true ||
    (input.indoor == null && isIndoorVenueName(input.venue_name) === true);
  if (isIndoor) tags.push("rain");

  if (input.apply_required === false) tags.push("noreserve");
  return tags;
}

export const matchesEventQuery = (q: string, parts: readonly (string | null | undefined)[]): boolean => {
  const words = q.normalize("NFKC").toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return true;
  const hay = parts.map((p) => p ?? "").join(" ").normalize("NFKC").toLowerCase();
  return words.every((w) => hay.includes(w));
};

export const SRC_COND = `r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>''`;
export const SOURCED = `EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
  WHERE i.item_kind='event' AND i.item_id=e.event_id AND ${SRC_COND})`;
export const REP = `SELECT r.record_id FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
  WHERE i.item_kind='event' AND i.item_id=e.event_id AND ${SRC_COND}
  ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1`;

export type ReadDb = {
  prepare(sql: string): {
    bind(...v: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
};

export type ProtectedCheck = (observationId: string) => Promise<boolean>;
export type PhotoUrlLoader = (ids: readonly string[]) => Promise<Map<string, string>>;

type SafeObsCandidate = {
  place_id: string;
  observation_id: string;
  taxon_label: string | null;
  observed_at: string | null;
  owner_user_id: string | null;
  asset_id: string | null;
};

async function loadActiveSensitiveTaxonSet(db: ReadDb): Promise<Set<string>> {
  const set = new Set<string>();
  try {
    const versionRow = await db
      .prepare("SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1")
      .bind()
      .first<{ list_version: string }>();
    if (!versionRow?.list_version) return set;
    const rows = (
      await db
        .prepare("SELECT name_key FROM gbif_sensitive_taxa WHERE list_version = ?1")
        .bind(versionRow.list_version)
        .all<{ name_key: string }>()
    ).results ?? [];
    for (const r of rows) {
      const k = (r.name_key ?? "").trim().toLowerCase();
      if (k) set.add(k);
    }
  } catch {
    // Table absent in minimal test fixtures.
  }
  return set;
}

async function loadUnsafeContextVisitIds(db: ReadDb, visitIds: readonly string[]): Promise<Set<string>> {
  const unsafe = new Set<string>();
  if (visitIds.length === 0) return unsafe;
  try {
    const rows = (
      await db
        .prepare(
          `SELECT visit_id FROM civic_observation_contexts
           WHERE visit_id IN (SELECT value FROM json_each(?1))
             AND (
               COALESCE(risk_lane, 'normal') <> 'normal'
               OR COALESCE(audience_scope, 'public') <> 'public'
               OR COALESCE(public_precision, 'municipality') NOT IN ('municipality', 'mesh')
             )`,
        )
        .bind(JSON.stringify(visitIds))
        .all<{ visit_id: string }>()
    ).results ?? [];
    for (const r of rows) unsafe.add(r.visit_id);
  } catch (error) {
    if (error instanceof Error && /no such table: civic_observation_contexts/i.test(error.message)) {
      return unsafe;
    }
    for (const id of visitIds) unsafe.add(id);
  }
  return unsafe;
}

export async function loadSafeObservationRowsForPlaces(
  db: ReadDb,
  placeIds: readonly string[],
  options: { isProtected?: ProtectedCheck; limit?: number } = {},
): Promise<SafeObsCandidate[]> {
  const uniqueIds = [...new Set(placeIds.filter((id) => id.trim() !== ""))];
  if (uniqueIds.length === 0) return [];
  const limit = Math.max(1, Math.min(500, options.limit ?? 250));
  let rawRows: SafeObsCandidate[] = [];
  try {
    rawRows = (
      await db
        .prepare(
          `SELECT m.place_id, o.observation_id, o.taxon_label,
                  o.observed_at, o.owner_user_id, a.asset_id
             FROM record_place_memberships m
             JOIN observations o ON o.observation_id = m.record_id
             LEFT JOIN asset_ledger a ON a.observation_id = o.observation_id
              AND a.exif_scrub_state = 'scrubbed'
              AND ${publicMediaNotWithheldSql("a.observation_id")}
              AND COALESCE(a.mime, 'image/') LIKE 'image/%'
            WHERE m.place_id IN (SELECT value FROM json_each(?1))
              AND m.membership_state = 'confirmed'
              AND m.public_precision = 'place'
              AND m.removed_at IS NULL
              AND ${publicReadmodelGateSql("o")}
              AND COALESCE(o.emergency_hidden, 0) = 0
              AND NOT EXISTS (
                SELECT 1 FROM observation_data_rights rights
                 WHERE rights.visit_id = o.observation_id
                   AND rights.withdrawal_status IS NOT NULL
                   AND rights.withdrawal_status <> 'active'
              )
            ORDER BY o.observed_at DESC, o.observation_id DESC, a.uploaded_at DESC
            LIMIT ?2`,
        )
        .bind(JSON.stringify(uniqueIds), limit)
        .all<SafeObsCandidate>()
    ).results ?? [];
  } catch {
    return [];
  }
  if (rawRows.length === 0) return [];

  const distinctObs = [...new Set(rawRows.map((r) => r.observation_id))];
  const [sensitiveSet, unsafeCtxSet] = await Promise.all([
    loadActiveSensitiveTaxonSet(db),
    loadUnsafeContextVisitIds(db, distinctObs),
  ]);

  const protectedCache = new Map<string, boolean>();
  const isBlockedObs = async (row: SafeObsCandidate): Promise<boolean> => {
    const cached = protectedCache.get(row.observation_id);
    if (cached !== undefined) return cached;
    let blocked = unsafeCtxSet.has(row.observation_id);
    if (!blocked && sensitiveSet.size > 0) {
      const key = (row.taxon_label ?? "").trim().toLowerCase();
      if (key && sensitiveSet.has(key)) blocked = true;
    }
    if (!blocked && options.isProtected) {
      try {
        blocked = await options.isProtected(row.observation_id);
      } catch {
        blocked = true;
      }
    }
    protectedCache.set(row.observation_id, blocked);
    return blocked;
  };

  const out: SafeObsCandidate[] = [];
  for (const row of rawRows) {
    if (!(await isBlockedObs(row))) out.push(row);
  }
  return out;
}

export async function loadFirstPhotoByPlaceId(
  db: ReadDb,
  placeIds: readonly string[],
  options: { photoLoader?: PhotoUrlLoader; isProtected?: ProtectedCheck } = {},
): Promise<Map<string, string>> {
  const safeRows = (await loadSafeObservationRowsForPlaces(db, placeIds, { isProtected: options.isProtected })).filter(
    (r) => typeof r.asset_id === "string" && r.asset_id.trim() !== "",
  );
  const photoMap = new Map<string, string>();
  if (safeRows.length === 0) return photoMap;

  const loaderUrls = options.photoLoader
    ? await options.photoLoader([...new Set(safeRows.map((r) => r.observation_id))]).catch(() => new Map<string, string>())
    : null;

  for (const r of safeRows) {
    if (photoMap.has(r.place_id)) continue;
    const url = loaderUrls ? loaderUrls.get(r.observation_id) ?? null : `/thumb/400/${encodeURIComponent(r.asset_id!)}`;
    if (url) photoMap.set(r.place_id, url);
  }
  return photoMap;
}
