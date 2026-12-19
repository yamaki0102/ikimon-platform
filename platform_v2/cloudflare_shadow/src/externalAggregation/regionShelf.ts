import { tr } from "../invasiveMapV1";
import { PLACE_AREA_SQL } from "../regionCounts";
import { eventCapacity, eventSchedule, eventState, eventTiming, type EventStateCode } from "../zukanEventUi";
import {
  EXT_EVENTS_V2_FLAG,
  EVENT_PURPOSE_FILTERS,
  JST_MS,
  REP,
  SOURCED,
  computeEventTags,
  eventJstDay,
  jstDay,
  loadFirstPhotoByPlaceId,
  parseEventPurposeFilter,
  parseEventSortMs,
  parseRawFactMeta,
  resolveEventFeeText,
  type EventPurposeFilter,
  type PhotoUrlLoader,
  type ProtectedCheck,
} from "./eventFacts";

export { EXT_EVENTS_V2_FLAG, EVENT_PURPOSE_FILTERS, parseEventPurposeFilter };
export type { EventPurposeFilter };

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> } } };

export type ExtEventCard = {
  event_id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  organizer_name: string | null;
  url: string;
  source_name: string;
  fetched_at: string;
};
export const EXTERNAL_SHELVES_FLAG = "EXTERNAL_SHELVES_ENABLED";
export type RegionExternalEvents = { items: ExtEventCard[]; total: number };

export type RegionEventShelfV2Kind = "ext_event" | "zukan_event";
export type RegionEventShelfV2Item = {
  id: string;
  kind: RegionEventShelfV2Kind;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  zukan_place_id: string | null;
  organizer_name: string | null;
  url: string | null;
  source_name: string | null;
  fee_text: string | null;
  apply_required: boolean | null;
  capacity_text: string | null;
  event_state: EventStateCode | null;
  tags: EventPurposeFilter[];
  photo_url: string | null;
  fetched_at?: string | null;
  first_seen_at?: string | null;
};
export type RegionEventShelfV2 = {
  items: RegionEventShelfV2Item[];
  total: number;
  extTotal: number;
  zukanTotal: number;
};

const WHERE = `e.city_unit_id=?1 AND e.status='active' AND e.starts_at>=?2 AND ${SOURCED}`;
const SHELF_V2_LIMIT = 40;

type ShelfV2ExtRow = Row & {
  category: string | null;
  fee_text: string | null;
  audience: string | null;
  zukan_place_id: string | null;
  raw_json: string | null;
  first_seen_at: string | null;
};

type ZukanSessionRow = {
  session_id: string;
  title: string;
  started_at: string;
  ended_at: string | null;
  field_id: string;
  place_name: string;
  config_json?: string | null;
  registration_deadline_at?: string | null;
  event_status?: string | null;
  rescheduled_started_at?: string | null;
  rescheduled_ended_at?: string | null;
};

function parseConfigObject(raw: unknown): Record<string, unknown> {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
  return {};
}

export async function loadRegionEventShelfV2(
  db: Db,
  area: string,
  now: Date = new Date(),
  options: {
    limit?: number;
    candidateLimit?: number;
    deepFetch?: boolean;
    portal?: boolean;
    filter?: EventPurposeFilter | null;
    photoLoader?: PhotoUrlLoader;
    isProtected?: ProtectedCheck;
  } = {},
): Promise<RegionEventShelfV2> {
  const empty: RegionEventShelfV2 = { items: [], total: 0, extTotal: 0, zukanTotal: 0 };
  const cap = options.candidateLimit ? Math.max(1, Math.min(300, Math.trunc(options.candidateLimit))) : SHELF_V2_LIMIT;
  const deep = Boolean(options.deepFetch || options.filter);
  const fetchCap = deep ? 5000 : cap;
  const limit = options.deepFetch ? fetchCap : Math.max(1, Math.min(cap, Math.trunc(options.limit ?? cap)));
  const day = jstDay(now);
  const candidates: RegionEventShelfV2Item[] = [];
  let extTotal = 0;

  try {
    const city = await db.prepare("SELECT code FROM admin_units WHERE level='city' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ code: string }>();
    if (city) {
      const extWhere = `e.city_unit_id=?1 AND e.status='active' AND COALESCE(e.ends_at, e.starts_at)>=?2 AND ${SOURCED}`;
      const extTotalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ext_events e WHERE ${extWhere}`).bind(city.code, day).first<{ n: number }>();
      extTotal = Number(extTotalRow?.n ?? 0);
      const extRows = (await db.prepare(
        `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, e.category, e.fee_text, e.audience,
                p.name AS place_name, p.zukan_place_id AS zukan_place_id, w.name_ja AS ward_name,
                o.display_name AS organizer_name, rr.url AS url, rr.raw_json AS raw_json,
                ss.name AS source_name, rr.last_seen_at AS fetched_at, rr.first_seen_at AS first_seen_at
         FROM ext_events e
         LEFT JOIN ext_places p ON p.place_id=e.place_id
         LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
         LEFT JOIN ext_orgs o ON o.org_id=e.org_id
         JOIN ext_source_records rr ON rr.record_id=(${REP})
         JOIN ext_sources ss ON ss.source_id=rr.source_id
         WHERE ${extWhere}
         ORDER BY e.starts_at ASC, e.event_id ASC LIMIT ?3`,
      ).bind(city.code, day, fetchCap).all<ShelfV2ExtRow>()).results ?? [];
      for (const r of extRows) {
        if (eventJstDay(r.ends_at ?? r.starts_at) < day) continue;
        const meta = parseRawFactMeta(r.raw_json);
        const venueName = r.place_name ? (r.ward_name ? `${r.place_name}（${r.ward_name}）` : r.place_name) : null;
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
        candidates.push({
          id: r.event_id,
          kind: "ext_event",
          title: r.title,
          starts_at: r.starts_at,
          ends_at: r.ends_at,
          all_day: Boolean(r.all_day),
          venue_name: venueName,
          zukan_place_id: r.zukan_place_id ?? null,
          organizer_name: r.organizer_name?.trim() || null,
          url: r.url,
          source_name: r.source_name,
          fee_text: feeText,
          apply_required: typeof meta.apply_required === "boolean" ? meta.apply_required : null,
          capacity_text: meta.capacity_text ?? null,
          event_state: null,
          tags,
          photo_url: null,
          ...(options.portal ? { fetched_at: r.fetched_at ?? null, first_seen_at: r.first_seen_at ?? null } : {}),
        });
      }
    }
  } catch {
    // Keep going so ZUKAN observation events can still load if ext_* is unavailable.
  }

  let zukanTotal = 0;
  try {
    const zRows = (await db.prepare(
      `SELECT s.*, p.canonical_name AS place_name
         FROM observation_event_sessions s
         JOIN places p ON p.place_id = s.field_id
        WHERE s.event_code IS NOT NULL AND trim(s.event_code) <> ''
          AND s.title IS NOT NULL AND trim(s.title) <> ''
          AND (CASE WHEN s.rescheduled_started_at IS NOT NULL AND trim(s.rescheduled_started_at) <> ''
                    THEN COALESCE(NULLIF(trim(s.rescheduled_ended_at), ''), s.rescheduled_started_at)
                    ELSE COALESCE(s.ended_at, s.started_at) END) >= ?2
          AND s.field_id IN (SELECT place_id FROM places WHERE ${PLACE_AREA_SQL})
        ORDER BY (CASE WHEN s.rescheduled_started_at IS NOT NULL AND trim(s.rescheduled_started_at) <> ''
                       THEN s.rescheduled_started_at ELSE s.started_at END) ASC, s.session_id ASC
        LIMIT ?3`,
    ).bind(area, day, fetchCap).all<ZukanSessionRow>()).results ?? [];
    const participantCounts = new Map<string, number>();
    let participantCountFailed = false;
    if (zRows.length > 0) {
      try {
        const res = await db.prepare(
          `SELECT session_id, COALESCE(SUM(party_size), 0) AS n
             FROM observation_event_participants
            WHERE session_id IN (SELECT value FROM json_each(?1)) AND role <> 'organizer' AND status <> 'cancelled'
            GROUP BY session_id`
        ).bind(JSON.stringify([...new Set(zRows.map((z) => z.session_id))])).all<{ session_id: string; n: number }>();
        for (const row of res.results ?? []) participantCounts.set(row.session_id, Number(row.n));
      } catch {
        participantCounts.clear();
        participantCountFailed = true;
      }
    }
    for (const z of zRows) {
      const scheduled = eventSchedule({
        startedAt: z.started_at,
        endedAt: z.ended_at,
        rescheduledStartedAt: typeof z.rescheduled_started_at === "string" ? z.rescheduled_started_at : null,
        rescheduledEndedAt: typeof z.rescheduled_ended_at === "string" ? z.rescheduled_ended_at : null,
      });
      if (eventJstDay(scheduled.endedAt ?? scheduled.startedAt) < day) continue;
      zukanTotal += 1;
      const config = parseConfigObject(z.config_json);
      const capacity = eventCapacity(config);
      const participants = participantCounts.get(z.session_id) ?? 0;
      const state = eventState({
        startedAt: z.started_at,
        endedAt: z.ended_at,
        config,
        registrationDeadlineAt: typeof z.registration_deadline_at === "string" ? z.registration_deadline_at : null,
        eventStatus: z.event_status,
        rescheduledStartedAt: typeof z.rescheduled_started_at === "string" ? z.rescheduled_started_at : null,
        rescheduledEndedAt: typeof z.rescheduled_ended_at === "string" ? z.rescheduled_ended_at : null,
        capacity,
        participants,
        participantCountFailed,
      }, now);
      candidates.push({
        id: z.session_id,
        kind: "zukan_event",
        title: z.title,
        starts_at: scheduled.startedAt,
        ends_at: scheduled.endedAt,
        all_day: !scheduled.startedAt.includes("T"),
        venue_name: z.place_name || null,
        zukan_place_id: z.field_id,
        organizer_name: null,
        url: null,
        source_name: null,
        fee_text: null,
        apply_required: null,
        capacity_text: null,
        event_state: state,
        tags: computeEventTags({ starts_at: scheduled.startedAt, ends_at: scheduled.endedAt }, now),
        photo_url: null,
      });
    }
  } catch {
    // observation_event_sessions or places unavailable.
  }

  if (candidates.length === 0) return empty;

  candidates.sort((a, b) => parseEventSortMs(a.starts_at) - parseEventSortMs(b.starts_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const filtered = options.filter ? candidates.filter((item) => item.tags.includes(options.filter!)) : candidates;
  const sliced = filtered.slice(0, limit);
  if (!options.portal) {
    const placeIds = [...new Set(sliced.map((i) => i.zukan_place_id).filter((id): id is string => Boolean(id)))];
    const photoMap = await loadFirstPhotoByPlaceId(db, placeIds, {
      photoLoader: options.photoLoader,
      isProtected: options.isProtected,
    });
    for (const item of sliced) {
      if (item.zukan_place_id) item.photo_url = photoMap.get(item.zukan_place_id) ?? null;
    }
  }
  return {
    items: sliced,
    total: options.filter ? filtered.length : Math.max(filtered.length, extTotal + zukanTotal),
    extTotal,
    zukanTotal,
  };
}

type Row = {
  event_id: string; title: string; starts_at: string; ends_at: string | null; all_day: number;
  place_name: string | null; ward_name: string | null; organizer_name: string | null;
  url: string; source_name: string; fetched_at: string;
};

export async function loadRegionExternalEvents(db: Db, area: string, now: Date = new Date(), limit = 5): Promise<RegionExternalEvents> {
  const empty: RegionExternalEvents = { items: [], total: 0 };
  try {
    const city = await db.prepare("SELECT code FROM admin_units WHERE level='city' AND name_ja=?1 ORDER BY code LIMIT 1").bind(area).first<{ code: string }>();
    if (!city) return empty;
    const day = jstDay(now);
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ext_events e WHERE ${WHERE}`).bind(city.code, day).first<{ n: number }>();
    const total = Number(totalRow?.n ?? 0);
    if (total <= 0) return empty;
    const rows = (await db.prepare(
      `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, p.name AS place_name, w.name_ja AS ward_name, o.display_name AS organizer_name,
              rr.url AS url, ss.name AS source_name, rr.last_seen_at AS fetched_at
       FROM ext_events e
       LEFT JOIN ext_places p ON p.place_id=e.place_id
       LEFT JOIN admin_units w ON w.code=p.admin_unit_id AND w.level='ward'
       LEFT JOIN ext_orgs o ON o.org_id=e.org_id
       JOIN ext_source_records rr ON rr.record_id=(${REP})
       JOIN ext_sources ss ON ss.source_id=rr.source_id
       WHERE ${WHERE}
       ORDER BY e.starts_at ASC, e.event_id ASC LIMIT ?3`,
    ).bind(city.code, day, Math.max(1, limit)).all<Row>()).results ?? [];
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
    return { items, total: Math.max(total, items.length) };
  } catch {
    return empty;
  }
}

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export const EXT_SHELF_CSS = `
.rs-ext-sub{margin:0 0 4px;font-size:14px;line-height:1.65;color:#44546E}
.rs-ev{background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:14px 16px;margin-top:10px}
.rs-ev-dt{font-size:15px;font-weight:800;color:#143F2E}
.rs-ev-ti{font-size:19px;font-weight:800;line-height:1.5;margin-top:2px;color:#17211B;overflow-wrap:anywhere}
.rs-ev-pl{color:#44546E;font-size:15.5px;font-weight:700;margin-top:3px}
.rs-ev-src{display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid #E3E6DF}
.rs-ev-from{color:#44546E;font-size:14px;font-weight:700}
.rs-ev-src a{margin-left:auto;display:inline-flex;align-items:center;min-height:44px;color:#143F2E;font-size:14.5px;font-weight:800;text-decoration:none;white-space:nowrap}
.rs-nb{white-space:nowrap}
.rs-ext-more{text-align:center;background:#fff;border:1px solid #E3E6DF;border-radius:14px;padding:13px 16px;margin:10px 0 0;color:#143F2E;font-size:15.5px;font-weight:800}
.rs-ext-note{color:#44546E;font-size:13.5px;margin:16px 0 0}
`;

const dayOf = (iso: string): string => iso.slice(0, 10);
const fetchedLabel = (lang: Lang, iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return dayOf(iso);
  const j = new Date(d.getTime() + JST_MS);
  return lang === "ja" ? `${j.getUTCMonth() + 1}月${j.getUTCDate()}日に取得` : `retrieved ${j.toISOString().slice(0, 10)}`;
};

export function renderRegionExternalShelf(lang: Lang, data: RegionExternalEvents | null | undefined, allHref?: string): string {
  const cards = (data?.items ?? []).filter((c) => /^https?:\/\//i.test(c.url) && c.source_name.trim() !== "");
  if (cards.length === 0) return "";
  const rows = cards.map((c) => {
    const timing = eventTiming({ startedAt: c.starts_at, endedAt: c.ends_at && dayOf(c.ends_at) === dayOf(c.starts_at) ? c.ends_at : null }, lang);
    const when = c.all_day ? timing.dateLabel : timing.whenLabel;
    const meta = [c.venue_name, c.organizer_name].filter(Boolean).map((v) => `<span class="rs-nb">${esc(v)}</span>`).join(lang === "ja" ? "・" : " · ");
    const src = `${esc(c.source_name.trim())}<span class="rs-nb">（${esc(fetchedLabel(lang, c.fetched_at))}）</span>`;
    return `<div class="rs-ev" data-region-ext-event="${esc(c.event_id)}"><div class="rs-ev-dt">${esc(when)}</div><div class="rs-ev-ti">${esc(c.title)}</div>${meta ? `<div class="rs-ev-pl">${meta}</div>` : ""}<div class="rs-ev-src" data-region-ext-source="1"><span class="rs-ev-from">${tr(lang, "出典：", "Source: ")}${src}</span><a href="${esc(c.url)}" target="_blank" rel="noopener nofollow">${tr(lang, "元のページへ ›", "Original page ›")}</a></div></div>`;
  }).join("");
  const rest = (data?.total ?? 0) - cards.length;
  const total = Math.max(data?.total ?? 0, cards.length);
  const all = rest > 0 && allHref ? `<a class="rs-all" data-region-ext-all="1" href="${esc(allHref)}">${tr(lang, `すべて見る（${total}件）`, `See all (${total})`)}</a>` : "";
  const more = rest > 0 && !allHref ? `<p class="rs-ext-more">${tr(lang, `もっと見る（あと ${rest}件）`, `See more (${rest} more)`)}</p>` : "";
  return `<section data-region-shelf="ext-events" id="rs-events"><div class="rs-shelf-h"><h2>${tr(lang, "まちの行事", "Events in town")}</h2>${all}</div><p class="rs-ext-sub">${tr(lang, "市や施設のページから集めた行事です", "Events collected from city and venue pages")}</p>${rows}${more}<p class="rs-ext-note">${tr(lang, "申し込みは、それぞれの元のページからお願いします。", "Apply on the original page.")}</p></section>`;
}
