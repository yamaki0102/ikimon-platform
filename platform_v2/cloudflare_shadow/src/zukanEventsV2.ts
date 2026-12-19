import { isEventWalkinCheckinWindowOpen, isWalkinCheckinEnabled } from "./eventWalkinCheckin";
import { renderEventWalkinCheckinSection } from "./eventWalkinCheckinSection";
import type { SessionSnapshot } from "./core/shared";
import { loadEventPublicHosts, type EventPublicHostPerson, type EventPublicOrganizerSection } from "./eventHostProfiles";
import { handleEventFieldNotebooksList, type FieldNotebookEntryView } from "./fieldNotebooks";
import type { Env } from "./core/env";
import { publicMediaNotWithheldSql } from "./publicSafetyGate";
import { escapeHtml } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { ZUKAN_EVENT_CSS, eventTiming, EVENT_ICON_CAMERA, EVENT_ICON_SHARE, type EventPhase } from "./zukanEventUi";
import { canViewEventRecord, isSensitiveOrRareEventRecord, resolveEventRecordVisibility } from "./programs/eventRecordVisibility";
import { isObservationEventQaFixture, isObservationEventUnlisted } from "./programs/rally";
import { mapObservationEventSession, type ObservationEventSessionD1Row } from "./programs/runtime";

type Lang = "ja" | "en" | "es" | "pt-br";
type SessionLike = { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null;

export type EventsV2ScheduleItem = { time: string; title: string };

export type EventsV2Event = {
  sessionId: string;
  title: string;
  organizerUserId: string;
  startedAt: string;
  endedAt: string | null;
  fieldId: string | null;
  lat: number | null;
  lng: number | null;
  participants: number;
  placeName: string | null;
  meetingPoint: string | null;
  reception: string | null;
  organizerLabel: string | null;
  summary: string | null;
  bring: string | null;
  schedule: EventsV2ScheduleItem[];
  station: string | null;
  parking: string | null;
  caution: string | null;
  rain: string | null;
  cost: string | null;
  kind: string | null;
  capacity: number | null;
  deadline: string | null;
  source: string | null;
  sourceCheckedAt: string | null;
  audience: string | null;
  applyUrl: string | null;
  capacityNote: string | null;
  config?: Record<string, unknown>;
};

export type EventsV2ListItem = EventsV2Event & { phase: EventPhase; distanceKm: number | null };

export type EventsV2Record = {
  observationId: string | null;
  taxon: string;
  at: string;
  photoUrl: string | null;
  mine: boolean;
};

export type EventsV2Records = { records: EventsV2Record[]; recordCount: number; speciesCount: number; speciesNames: string[] };

const PLACE_KEYS = ["placeName", "placeLabel", "place_label", "locationName", "venueName", "venue", "siteName"];
const MEETING_KEYS = ["meetingPoint", "meeting_point", "meetingPlace", "assemblyPoint", "gatherPlace"];
const RECEPTION_KEYS = ["reception", "receptionPlace", "receptionPoint", "receptionDesk", "checkinPlace"];
const ORGANIZER_KEYS = ["organizerName", "organizer_name", "hostName", "host", "issuerName", "issuer"];
const SUMMARY_KEYS = ["summary", "description", "overview", "lead"];
const BRING_KEYS = ["bring", "belongings", "whatToBring"];
const STATION_KEYS = ["nearestStation", "station", "access"];
const PARKING_KEYS = ["parking", "parkingInfo"];
const CAUTION_KEYS = ["cautions", "caution", "notes", "precautions", "safety"];
const RAIN_KEYS = ["rain", "rainPolicy", "rain_rule", "weatherPolicy", "ifRain"];
const COST_KEYS = ["cost", "fee", "price"];
const KIND_KEYS = ["eventKind", "eventType", "category", "kind"];
const SCHEDULE_KEYS = ["schedule", "program", "flow", "agenda", "timeline"];
const AUDIENCE_KEYS = ["audience", "target", "whoCanJoin", "対象"];
const DEADLINE_KEYS = [
  "applicationDeadline", "application_deadline", "applicationDeadlineAt", "application_deadline_at",
  "applyDeadline", "apply_deadline", "applyDeadlineAt", "apply_deadline_at",
  "deadline", "deadlineAt", "deadline_at", "signupDeadline", "signup_deadline",
  "signupEndsAt", "signup_ends_at", "registrationDeadline", "registration_deadline",
  "entryDeadline", "entry_deadline", "acceptUntil", "accept_until", "closesAt", "closes_at",
  "close_at", "申し込み締切", "申込締切",
];
const SOURCE_KEYS = [
  "sourceNote", "source_note", "source", "sourceLabel", "source_label",
  "informationSource", "information_source", "evidence", "出典",
];
const SOURCE_DATE_KEYS = [
  "sourceCheckedAt", "source_checked_at", "checkedAt", "checked_at", "confirmedAt", "confirmed_at",
  "sourceDate", "source_date", "lastConfirmedAt", "last_confirmed_at", "verifiedAt", "verified_at",
];
const APPLY_URL_KEYS = [
  "applicationUrl", "application_url", "externalApplyUrl", "external_apply_url",
  "applicationPageUrl", "application_page_url", "applyUrl", "apply_url", "applyPageUrl", "apply_page_url",
  "signupUrl", "signup_url", "signupPageUrl", "signup_page_url",
  "registrationUrl", "registration_url", "registrationPageUrl", "registration_page_url",
  "externalUrl", "external_url", "officialUrl", "official_url", "officialPageUrl", "official_page_url",
  "websiteUrl", "website_url", "pageUrl", "page_url", "linkUrl", "link_url", "url",
];
const CAPACITY_NOTE_KEYS = ["capacityNote", "capacity_note", "capacityLabel", "capacity_label"];
const STATUS_KEYS = ["status", "state", "eventStatus", "event_status", "eventState", "event_state"];
const CANCELLED_KEYS = ["cancelled", "canceled", "isCancelled", "isCanceled", "is_cancelled", "is_canceled"];
const POSTPONED_KEYS = ["postponed", "postpone", "isPostponed", "is_postponed", "postponedAt", "postponed_at", "delayed", "rescheduled"];
const CLOSED_FOR_SIGNUP_KEYS = ["applicationsClosed", "applications_closed", "registrationClosed", "registration_closed", "deadlinePassed", "deadline_passed"];

function configSources(config: Record<string, unknown>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [config];
  for (const nested of ["detail", "info", "participation", "public_page"]) {
    const value = config[nested];
    if (value && typeof value === "object" && !Array.isArray(value)) out.push(value as Record<string, unknown>);
  }
  return out;
}

function configText(config: Record<string, unknown>, keys: string[], max = 400): string | null {
  for (const source of configSources(config)) {
    for (const key of keys) {
      const value = source[key];
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, max);
      if (Array.isArray(value) && key === "bring" && value.every((v) => typeof v === "string") && value.length > 0) return (value as string[]).join("・").slice(0, max);
    }
  }
  return null;
}

export function parseEventsV2Schedule(config: Record<string, unknown>): EventsV2ScheduleItem[] {
  for (const source of configSources(config)) {
    for (const key of SCHEDULE_KEYS) {
      const value = source[key];
      const items: EventsV2ScheduleItem[] = [];
      if (Array.isArray(value)) {
        for (const entry of value) {
          if (typeof entry === "string" && entry.trim()) {
            const m = entry.trim().match(/^(\d{1,2}[:：]\d{2})\s*[-–〜~]?\s*(.+)$/u);
            items.push(m ? { time: m[1]!.replace("：", ":"), title: m[2]!.slice(0, 80) } : { time: "", title: entry.trim().slice(0, 80) });
          } else if (entry && typeof entry === "object") {
            const o = entry as Record<string, unknown>;
            const title = [o.title, o.label, o.text, o.name].find((v) => typeof v === "string" && v.trim()) as string | undefined;
            const time = [o.time, o.at, o.start].find((v) => typeof v === "string" && v.trim()) as string | undefined;
            if (title) items.push({ time: (time ?? "").trim().slice(0, 12), title: title.trim().slice(0, 80) });
          }
        }
      } else if (typeof value === "string" && value.trim()) {
        for (const line of value.split(/\r?\n/u)) {
          const t = line.trim();
          if (!t) continue;
          const m = t.match(/^(\d{1,2}[:：]\d{2})\s*[-–〜~]?\s*(.+)$/u);
          items.push(m ? { time: m[1]!.replace("：", ":"), title: m[2]!.slice(0, 80) } : { time: "", title: t.slice(0, 80) });
        }
      }
      if (items.length > 0) return items.slice(0, 12);
    }
  }
  return [];
}

function configCapacity(config: Record<string, unknown>): number | null {
  const pub = config.public_page;
  const raw = (pub && typeof pub === "object" && !Array.isArray(pub) ? (pub as Record<string, unknown>).capacity : undefined) ?? config.capacity;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null;
}

function parseConfig(raw: unknown): Record<string, unknown> {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* ignore */ }
  return {};
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function loadPlaceNames(db: Env["OBS_DB"], fieldIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(fieldIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const marks = ids.map(() => "?").join(", ");
  try {
    const res = await db.prepare(`SELECT place_id, canonical_name FROM places WHERE place_id IN (${marks})`).bind(...ids).all<{ place_id: string; canonical_name: string }>();
    for (const r of res.results ?? []) if (r.canonical_name) out.set(r.place_id, r.canonical_name);
  } catch { /* optional */ }
  const missing = ids.filter((id) => !out.has(id));
  if (missing.length > 0) {
    try {
      const m2 = missing.map(() => "?").join(", ");
      const res = await db.prepare(`SELECT field_id, name FROM user_observation_fields WHERE field_id IN (${m2}) AND deleted_at IS NULL`).bind(...missing).all<{ field_id: string; name: string }>();
      for (const r of res.results ?? []) if (r.name) out.set(r.field_id, r.name);
    } catch { /* optional */ }
  }
  return out;
}

async function loadParticipantCounts(db: Env["OBS_DB"], ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  try {
    const res = await db
      .prepare(`SELECT session_id, COALESCE(SUM(party_size), 0) AS n FROM observation_event_participants WHERE session_id IN (${ids.map(() => "?").join(", ")}) AND role <> 'organizer' AND status <> 'cancelled' GROUP BY session_id`)
      .bind(...ids)
      .all<{ session_id: string; n: number }>();
    for (const r of res.results ?? []) out.set(r.session_id, Number(r.n));
  } catch { /* optional */ }
  return out;
}

function mapRow(row: Record<string, unknown>, participants: number, placeNames: Map<string, string>): EventsV2Event {
  const config = parseConfig(row.config_json);
  const text = (k: string): string | null => (typeof row[k] === "string" && row[k] ? (row[k] as string) : null);
  const num = (k: string): number | null => (typeof row[k] === "number" && Number.isFinite(row[k]) ? (row[k] as number) : null);
  const fieldId = text("field_id");
  return {
    sessionId: String(row.session_id),
    title: text("title") ?? "",
    organizerUserId: text("organizer_user_id") ?? "",
    startedAt: text("started_at") ?? "",
    endedAt: text("ended_at"),
    fieldId,
    lat: num("location_lat"),
    lng: num("location_lng"),
    participants,
    placeName: configText(config, PLACE_KEYS) ?? (fieldId ? placeNames.get(fieldId) ?? null : null),
    meetingPoint: configText(config, MEETING_KEYS),
    reception: configText(config, RECEPTION_KEYS),
    organizerLabel: configText(config, ORGANIZER_KEYS),
    summary: configText(config, SUMMARY_KEYS, 600),
    bring: configText(config, BRING_KEYS),
    schedule: parseEventsV2Schedule(config),
    station: configText(config, STATION_KEYS),
    parking: configText(config, PARKING_KEYS),
    caution: configText(config, CAUTION_KEYS, 600),
    rain: configText(config, RAIN_KEYS),
    cost: configText(config, COST_KEYS, 80),
    kind: configText(config, KIND_KEYS, 12),
    capacity: configCapacity(config),
    deadline: configText(config, DEADLINE_KEYS, 120) ?? (typeof row.deadline_at === "string" && row.deadline_at.trim() ? row.deadline_at.trim() : null),
    source: configText(config, SOURCE_KEYS, 300) ?? (typeof row.source_note === "string" && row.source_note.trim() ? row.source_note.trim() : null),
    sourceCheckedAt: configText(config, SOURCE_DATE_KEYS, 60) ?? (typeof row.source_checked_at === "string" && row.source_checked_at.trim() ? row.source_checked_at.trim() : null),
    audience: configText(config, AUDIENCE_KEYS, 240),
    applyUrl: configText(config, APPLY_URL_KEYS, 400),
    capacityNote: configText(config, CAPACITY_NOTE_KEYS, 80),
    config,
  };
}

export function eventsV2OrganizerLabel(configJson: unknown): string | null {
  return configText(parseConfig(configJson), ORGANIZER_KEYS);
}

const LIST_COLUMNS = `session_id, legacy_event_id, event_code, title, organizer_user_id, corporation_id,
  plan, primary_mode, active_modes_json, location_lat, location_lng, location_radius_m,
  started_at, ended_at, target_species_json, config_json, field_id, template_source_session_id,
  created_at, updated_at`;

export async function loadEventsV2List(
  db: Env["OBS_DB"],
  options: { lat: number | null; lng: number | null; viewerUserId: string | null; lang: Lang; now?: Date }
): Promise<{ upcoming: EventsV2ListItem[]; recent: EventsV2ListItem[]; failed: boolean }> {
  let rows: ObservationEventSessionD1Row[] = [];
  try {
    const res = await db
      .prepare(`SELECT ${LIST_COLUMNS} FROM observation_event_sessions WHERE event_code IS NOT NULL AND trim(event_code) <> '' ORDER BY started_at DESC LIMIT 120`)
      .all<ObservationEventSessionD1Row>();
    rows = res.results ?? [];
  } catch {
    return { upcoming: [], recent: [], failed: true };
  }
  const visible = rows.filter((row) => {
    try {
      const mapped = mapObservationEventSession(row);
      return options.viewerUserId === row.organizer_user_id
        || (!isObservationEventQaFixture(mapped) && !isObservationEventUnlisted(mapped));
    } catch {
      return false;
    }
  });
  const ids = visible.map((r) => r.session_id);
  const [counts, places] = await Promise.all([
    loadParticipantCounts(db, ids),
    loadPlaceNames(db, visible.map((r) => r.field_id ?? "")),
  ]);
  const items: EventsV2ListItem[] = visible.map((row) => {
    const ev = mapRow(row as unknown as Record<string, unknown>, counts.get(row.session_id) ?? 0, places);
    const phase = eventTiming(ev, options.lang, options.now).phase;
    const distanceKm =
      options.lat !== null && options.lng !== null && ev.lat !== null && ev.lng !== null
        ? Math.round(haversineKm(options.lat, options.lng, ev.lat, ev.lng) * 10) / 10
        : null;
    return { ...ev, phase, distanceKm };
  });
  const byStart = (a: EventsV2ListItem, b: EventsV2ListItem) => Date.parse(a.startedAt) - Date.parse(b.startedAt);
  const upcoming = items.filter((i) => i.phase !== "past").sort(byStart);
  const recent = items.filter((i) => i.phase === "past").sort((a, b) => byStart(b, a)).slice(0, 8);
  return { upcoming, recent, failed: false };
}

export async function loadEventsV2Event(db: Env["OBS_DB"], eventId: string): Promise<EventsV2Event | null> {
  const row = await db
    .prepare("SELECT * FROM observation_event_sessions WHERE session_id = ? LIMIT 1")
    .bind(eventId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const fieldId = typeof row.field_id === "string" ? row.field_id : "";
  const [counts, places] = await Promise.all([loadParticipantCounts(db, [eventId]), loadPlaceNames(db, [fieldId])]);
  return mapRow(row, counts.get(eventId) ?? 0, places);
}

export async function loadEventsV2Records(
  db: Env["OBS_DB"],
  event: Pick<EventsV2Event, "sessionId" | "organizerUserId">,
  viewerUserId: string | null,
  isParticipant: boolean
): Promise<EventsV2Records> {
  const empty: EventsV2Records = { records: [], recordCount: 0, speciesCount: 0, speciesNames: [] };
  let rows: Array<{ actor_user_id: string | null; actor_guest_token: string | null; payload_json: string; created_at: string }> = [];
  try {
    const res = await db
      .prepare(
        `SELECT actor_user_id, actor_guest_token, payload_json, created_at
           FROM observation_event_live_events
          WHERE session_id = ? AND type = 'observation_added'
          ORDER BY created_at DESC LIMIT 300`
      )
      .bind(event.sessionId)
      .all<{ actor_user_id: string | null; actor_guest_token: string | null; payload_json: string; created_at: string }>();
    rows = res.results ?? [];
  } catch {
    return empty;
  }
  const isOrganizer = Boolean(viewerUserId && viewerUserId === event.organizerUserId);
  type Draft = { observationId: string | null; taxon: string; at: string; actor: string | null; visibility: string };
  const drafts: Draft[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const payload = parseConfig(row.payload_json);
    const visibility = resolveEventRecordVisibility(payload);
    const allowed = canViewEventRecord(
      { visibility, actorUserId: row.actor_user_id, actorGuestToken: row.actor_guest_token, isSensitiveOrRare: isSensitiveOrRareEventRecord(payload) },
      { userId: viewerUserId, guestToken: null, isOrganizer, isCheckedInParticipant: isParticipant }
    );
    if (!allowed) continue;
    const obsId = typeof payload.observation_id === "string" && payload.observation_id ? payload.observation_id : typeof payload.visit_id === "string" ? payload.visit_id : null;
    if (obsId) {
      if (seen.has(obsId)) continue;
      seen.add(obsId);
    }
    const taxon = typeof payload.taxon_name === "string" ? payload.taxon_name.trim().slice(0, 80) : "";
    drafts.push({ observationId: obsId, taxon, at: typeof payload.observed_at === "string" && payload.observed_at ? payload.observed_at : row.created_at, actor: row.actor_user_id, visibility });
  }
  if (drafts.length === 0) return empty;

  const media = new Map<string, { vis: string; hidden: number; mediaWithheld: boolean; photo: string | null; owner: string | null }>();
  const obsIds = drafts.map((d) => d.observationId).filter((v): v is string => Boolean(v));
  if (obsIds.length > 0) {
    try {
      const res = await db
        .prepare(
          `SELECT o.observation_id, o.owner_user_id, COALESCE(o.visibility, 'private') AS vis, COALESCE(o.emergency_hidden, 0) AS hidden,
                  CASE WHEN ${publicMediaNotWithheldSql("o.observation_id")} THEN 0 ELSE 1 END AS media_withheld,
                  (SELECT a.public_derivative_key FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.processing_state = 'uploaded' AND a.public_derivative_key IS NOT NULL AND (a.mime IS NULL OR a.mime LIKE 'image/%') ORDER BY COALESCE(a.uploaded_at, '') DESC LIMIT 1) AS derivative_key
             FROM observations o WHERE o.observation_id IN (${obsIds.map(() => "?").join(", ")})`
        )
        .bind(...obsIds)
        .all<{ observation_id: string; owner_user_id: string | null; vis: string; hidden: number; media_withheld: number | null; derivative_key: string | null }>();
      for (const r of res.results ?? []) {
        media.set(r.observation_id, { vis: r.vis, hidden: Number(r.hidden), mediaWithheld: Number(r.media_withheld ?? 0) === 1, owner: r.owner_user_id, photo: r.derivative_key ? `/${String(r.derivative_key).replace(/^\/+/, "")}` : null });
      }
    } catch { /* optional */ }
  }

  const records: EventsV2Record[] = [];
  const usedPhotos = new Set<string>();
  for (const d of drafts) {
    const m = d.observationId ? media.get(d.observationId) : undefined;
    if (m && m.hidden === 1) continue;
    const mine = Boolean(viewerUserId && (d.actor === viewerUserId || m?.owner === viewerUserId));
    let photo: string | null = null;
    if (m?.photo && ((m.vis === "public" && !m.mediaWithheld) || mine) && !usedPhotos.has(m.photo)) {
      photo = m.photo;
      usedPhotos.add(m.photo);
    }
    records.push({ observationId: d.observationId, taxon: d.taxon, at: d.at, photoUrl: photo, mine });
  }
  const species = [...new Set(records.map((r) => r.taxon).filter(Boolean))];
  return { records, recordCount: records.length, speciesCount: species.length, speciesNames: species.slice(0, 24) };
}

const V2_CSS = `
.zev{max-width:720px}
.zev h1.zev-title{margin:0;font-size:1.5rem;line-height:1.4}
.zev-sec h2{margin:0 0 8px;font-size:1.125rem}
.zev-hosts{display:grid;gap:4px;padding:16px 18px 6px;border:1px solid #dde2dc;border-radius:16px;background:#F7F7F3;color:#17211B;overflow-wrap:anywhere}
.zev-hosts h2,.zev-hosts p{margin:0}
.zev-hosts h2{font-size:1rem}
.zev-hosts .zev-host-guides{color:#55615A;font-size:.875rem;font-weight:500}
.zev-host-name a,.zev-host-qualification-title{color:#143F2E}
.zev-host-list,.zev-host-qualifications{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.zev-host{display:grid;grid-template-columns:46px minmax(0,1fr);gap:12px;align-items:start;padding:12px 0;border-top:1px solid #dde2dc}
.zev-host-avatar{display:grid;place-items:center;width:46px;height:46px;border-radius:50%;object-fit:cover;background:#143F2E;color:#F7F7F3;font-size:1.25rem;font-weight:700}
.zev-host-body{display:grid;gap:4px}
.zev-host-name{display:flex;flex-wrap:wrap;align-items:center;gap:0 8px}
.zev-host-name a{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline}
.zev-host-name a:focus-visible{outline:2px solid #143F2E;outline-offset:2px}
.zev-host-role,.zev-host-qualification-title,.zev-host-qualification-meta,.zev-host-bio{font-size:.875rem}
.zev-host-role,.zev-host-qualification-meta,.zev-host-bio{color:#55615A}
.zev-host-qualification-meta{display:block}
.zev .ze-btn{white-space:nowrap}
.zev .ze-row-body small{overflow-wrap:anywhere}
.zev-chip{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:#e8f0ea;color:#143F2E;font-size:.8125rem;font-weight:700;white-space:nowrap}
.zev-flow{margin:0;padding:0;list-style:none;display:grid}
.zev-flow li{display:grid;grid-template-columns:4.5em minmax(0,1fr);gap:12px;padding:10px 0;border-bottom:1px solid #dde2dc}
.zev-flow time{font-weight:700;color:#143F2E}
.zev-recs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:0;padding:0;list-style:none}
a.zev-rec,a.zev-rec:visited{text-decoration:none}
.zev-rec{position:relative;aspect-ratio:1/1;border-radius:14px;overflow:hidden;background:#eef1ed;display:flex;align-items:flex-end}
.zev-rec img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.zev-rec span{position:relative;display:block;width:100%;padding:18px 8px 6px;font-size:.8125rem;font-weight:700;color:#fff;background:linear-gradient(180deg,rgba(0,0,0,0),rgba(8,18,12,.7));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zev-rec.is-text{background:#e8f0ea}.zev-rec.is-text span{color:#143F2E;background:none;white-space:normal;align-self:center;text-align:center;padding:8px}
.zev-names{margin:0;color:#55615a;line-height:1.8}
.zev-geo{background:none;border:0;padding:0;font:inherit;color:#143F2E;text-decoration:underline;min-height:44px;cursor:pointer}
.zev-search{display:flex;gap:8px;align-items:center}
.zev-search input{flex:1;min-width:0;min-height:44px;padding:8px 14px;border:1.5px solid #dde2dc;border-radius:14px;font:inherit;color:#17211B;background:#fff}
.zev-search button{min-height:44px;padding:8px 16px;border:1.5px solid #143F2E;border-radius:14px;background:#fff;color:#143F2E;font:inherit;font-weight:700;white-space:nowrap;cursor:pointer}
.zev-day{margin:8px 0 0;font-size:.9375rem;font-weight:700;color:#143F2E;padding-bottom:6px;border-bottom:2px solid #143F2E}
.zev-pending{color:#55615a;font-weight:500}
.zev-meet{padding:18px;border-radius:18px;background:#e8f0ea;color:#143F2E}
.zev-meet small{display:block;font-weight:700;font-size:.875rem}
.zev-meet strong{display:block;margin-top:4px;font-size:1.375rem;line-height:1.4;overflow-wrap:anywhere}
.zev-meet p{margin:6px 0 0;color:#17211B;line-height:1.7}
.zev-checkin{padding:16px 18px;border:1px solid #dde2dc;border-radius:18px;background:#fff;display:grid;gap:10px}
.zev-checkin h2{margin:0;font-size:1.0625rem}
.zev-checkin p{margin:0;color:#55615a;line-height:1.7}
.zev-checkin p.ze-status{color:#143F2E}
.zev-msg{color:#b42318;min-height:0}
.zev{--ev-danger:#a32920;--zk-line:#e4e8e2;--zk-sub:#5a6a60;--zk-band:#f6f7f4}
.zk-breadcrumb{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0;font-size:13.5px;color:#5a6a60;min-height:44px}
.zk-breadcrumb a,.zk-breadcrumb a:visited{display:inline-flex;align-items:center;min-height:44px;color:#143F2E;text-decoration:none;font-weight:700}
.zk-crumb-sep{color:#8a948d}
.zk-feature-tag{display:inline-block;margin-top:14px;padding:3px 10px;border-radius:999px;background:#e8f0ea;color:#143F2E;font-size:12.5px;font-weight:700}
.zk-place-title{margin:8px 0 0;font-size:26px;line-height:1.35;font-weight:800;overflow-wrap:anywhere;color:#17251b}
.zk-h{margin:24px 0 2px;font-size:18px;line-height:1.4;font-weight:800;color:#17251b}
.zk-btn,.zk-btn:visited{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:48px;max-width:100%;padding:8px 16px;border-radius:999px;border:1.5px solid #143F2E;background:#fff;color:#143F2E;font:inherit;font-weight:800;font-size:15px;line-height:1.4;text-align:center;text-decoration:none;cursor:pointer;white-space:normal}
.zk-btn-primary,.zk-btn-primary:visited{background:#143F2E;border-color:#143F2E;color:#fff}
.zk-link,.zk-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143F2E;font-weight:700;font-size:15px;text-decoration:underline}
.zk-record-row,.zk-record-row:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:12px 0;border-bottom:1px solid #e4e8e2;color:#17251b;text-decoration:none}
.zk-thumb{flex:none;width:64px;height:64px;border-radius:12px;overflow:hidden;background:#f6f7f4;display:flex;align-items:center;justify-content:center;color:#5a6a60;font-size:12.5px;text-align:center;line-height:1.35}
.zk-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.zk-row-main{flex:1;min-width:0;display:block}
.zk-row-title{display:block;font-size:16.5px;line-height:1.45;font-weight:700;overflow-wrap:anywhere}
.zk-row-meta{display:block;margin-top:2px;font-size:14px;color:#5a6a60}
.zk-closing{margin:22px 0 0;padding-top:16px;border-top:1px solid #e4e8e2;font-size:14px;color:#5a6a60;text-align:center}
.ev-facts{border-top:1px solid #e4e8e2;margin-top:14px}
.ev-facts .ev-row{display:flex;gap:16px;padding:11px 0;border-bottom:1px solid #e4e8e2}
.ev-facts .ev-label{flex:none;width:104px;font-size:14px;color:#5a6a60;padding-top:2px}
.ev-facts .ev-value{min-width:0;font-size:16.5px;font-weight:600;overflow-wrap:anywhere}
.ev-facts .ev-value a{color:#143F2E}
.ev-closed{padding:14px 16px;background:#f6f7f4;border-radius:10px;font-weight:700;margin-top:16px;color:#17251b}
.ev-mark{display:inline-block;background:var(--ev-danger,#a32920);color:#fff;font-size:12.5px;font-weight:700;border-radius:6px;padding:1px 8px;margin-right:8px;vertical-align:2px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ev-record-link{margin:10px 0 0}
.ev-empty{margin:8px 0 0;font-size:16px;color:#17251b}
.ev-actions{display:grid;gap:12px;align-content:start}
.ev-page .zev-sec>h2{margin-top:24px}
@media(min-width:960px){.zev-recs{grid-template-columns:repeat(4,minmax(0,1fr))}}
`;

function shell(options: { lang: Lang; title: string; session: SessionLike; bodyHtml: string; pathname: string }): Response {
  const html = renderZukanCommonShell({
    lang: options.lang,
    title: options.title,
    activeNav: "events",
    authenticated: Boolean(options.session && !options.session.banned),
    displayName: options.session?.displayName ?? null,
    avatarUrl: options.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: `<style>${ZUKAN_EVENT_CSS}${V2_CSS}</style>${options.bodyHtml}`,
    pathname: options.pathname,
  });
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-ikimon-cloudflare-native": "zukan-events-v2" },
  });
}

const CHEV = '<svg class="ze-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const PENDING = "まだ決まっていません。決まりしだい、このページで知らせます";
const PENDING_EN = "Not decided yet. We will post it on this page once it is set.";
const FOOTNOTE = "行事は、ノコシルで企画されています。主催の人への連絡は、ノコシルからできます。";
const FOOTNOTE_EN = "Events are organized on NOCOSIL. You can contact the organizer through NOCOSIL.";

function peopleText(ev: Pick<EventsV2Event, "participants" | "capacity">, phase: EventPhase, en = false): string {
  if (en) {
    if (phase === "past") return ev.participants > 0 ? `${ev.participants} ${ev.participants === 1 ? "person" : "people"} joined` : "";
    if (ev.participants <= 0) return "No one has joined yet. Be the first";
    return `${ev.participants} ${ev.participants === 1 ? "person is" : "people are"} joining${ev.capacity ? ` (capacity ${ev.capacity})` : ""}`;
  }
  if (phase === "past") return ev.participants > 0 ? `${ev.participants}人が参加しました` : "";
  if (ev.participants <= 0) return "参加はまだいません。最初の一人として参加できます";
  return `${ev.participants}人が参加します${ev.capacity ? `（定員${ev.capacity}人）` : ""}`;
}

function jstYear(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric" }).format(d);
}

function listRow(prefix: string, ev: EventsV2ListItem, lang: Lang): string {
  const en = lang !== "ja";
  const timing = eventTiming(ev, lang);
  const line1 = [ev.kind ?? "", timing.timeLabel].filter(Boolean).join(" ");
  const lines = [ev.placeName ?? "", ev.distanceKm !== null ? (en ? (ev.distanceKm < 1 ? "Under 1 km away" : `About ${ev.distanceKm} km away`) : (ev.distanceKm < 1 ? "ここから1km未満" : `ここから約${ev.distanceKm}km`)) : "", peopleText(ev, ev.phase, en)].filter(Boolean);
  return `<li><a class="ze-row" data-event-row="${escapeHtml(ev.sessionId)}" href="${escapeHtml(`${prefix}/events/${encodeURIComponent(ev.sessionId)}/preview`)}">
    <span class="ze-date" aria-hidden="true"><small>${escapeHtml(timing.shortMonth)}</small><b>${escapeHtml(timing.shortDay)}</b></span>
    <span class="ze-row-body"><strong>${escapeHtml(ev.title)}${ev.phase === "today" ? `<span class="zev-chip">${en ? "Today" : "本日開催"}</span>` : ""}</strong>${line1 ? `<small>${escapeHtml(line1)}</small>` : ""}${lines.map((l) => `<small>${escapeHtml(l)}</small>`).join("")}</span>${CHEV}
  </a></li>`;
}

function groupedRows(prefix: string, items: EventsV2ListItem[], lang: Lang): string {
  const thisYear = jstYear(new Date().toISOString());
  const groups: Array<{ label: string; items: EventsV2ListItem[] }> = [];
  for (const ev of items) {
    const y = jstYear(ev.startedAt);
    const label = `${y && y !== thisYear ? (lang === "ja" ? `${y}年` : `${y} `) : ""}${eventTiming(ev, lang).dateLabel}`;
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(ev);
    else groups.push({ label, items: [ev] });
  }
  return groups.map((g) => `<h3 class="zev-day">${escapeHtml(g.label)}</h3><ul class="ze-list">${g.items.map((e) => listRow(prefix, e, lang)).join("")}</ul>`).join("");
}

function matchesQuery(ev: EventsV2ListItem, q: string): boolean {
  const hay = [ev.title, ev.placeName ?? "", ev.kind ?? ""].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/u).filter(Boolean).every((w) => hay.includes(w));
}

export async function handleEventsV2List(url: URL, lang: Lang, session: SessionLike, db: Env["OBS_DB"]): Promise<Response> {
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const latRaw = url.searchParams.get("lat");
  const lngRaw = url.searchParams.get("lng");
  const lat = latRaw !== null && latRaw !== "" && Number.isFinite(Number(latRaw)) && Math.abs(Number(latRaw)) <= 90 ? Number(latRaw) : null;
  const lng = lngRaw !== null && lngRaw !== "" && Number.isFinite(Number(lngRaw)) && Math.abs(Number(lngRaw)) <= 180 ? Number(lngRaw) : null;
  const known = lat !== null && lng !== null;
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  const data = await loadEventsV2List(db, { lat: known ? lat : null, lng: known ? lng : null, viewerUserId: session && !session.banned ? session.userId : null, lang });
  const upcoming = q ? data.upcoming.filter((e) => matchesQuery(e, q)) : data.upcoming;
  const recent = q ? data.recent.filter((e) => matchesQuery(e, q)) : data.recent;

  const upcomingHtml = data.failed
    ? `<p class="ze-empty">${t("イベントを読み込めませんでした。少し待ってからもう一度開いてください。", "Could not load events. Please wait a moment and try again.")}</p>`
    : upcoming.length > 0
      ? `<div data-events-upcoming="1">${groupedRows(prefix, upcoming, lang)}</div>`
      : q
        ? `<p class="ze-empty" data-events-empty="1">${en ? `No events match "${escapeHtml(q)}". Try different words.` : `「${escapeHtml(q)}」に合う行事は見つかりませんでした。ことばを変えて探してみてください。`}</p>`
        : `<p class="ze-empty" data-events-empty="1">${t("近くでは、まだ行事が開かれていません。行事が開かれたら、ここに出ます。それまで、みんなの記録を見てみましょう。", "No events are being held nearby yet. They will appear here once scheduled. In the meantime, browse everyone's records.")}</p>
         <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/records?view=public`)}">${t("みんなの記録を見る", "See everyone's records")}</a>`;
  const recentHtml = recent.length > 0
    ? `<section class="zev-sec"><h2>${t("最近の観察会", "Recent observation events")}</h2><ul class="ze-list" data-events-recent="1">${recent.map((e) => listRow(prefix, e, lang)).join("")}</ul></section>`
    : "";
  const geo = known
    ? `<p class="ze-note">${t("距離は、いまいる場所からの目安です。", "Distances are approximate, from where you are now.")}</p>`
    : `<button type="button" class="zev-geo" id="zev-geo">${t("現在地からの距離を表示する", "Show distance from my location")}</button>
       <script>(()=>{const b=document.getElementById("zev-geo");if(!b||!navigator.geolocation)return;b.addEventListener("click",()=>{navigator.geolocation.getCurrentPosition(p=>{const u=new URL(location.href);u.searchParams.set("lat",p.coords.latitude.toFixed(3));u.searchParams.set("lng",p.coords.longitude.toFixed(3));location.href=u.toString();},()=>{b.textContent=${JSON.stringify(t("現在地を取得できませんでした", "Could not get your location"))};});});})();</script>`;
  const search = `<form class="zev-search" role="search" method="get" action="${escapeHtml(`${prefix}/community/events`)}" data-events-search="1">
      ${known ? `<input type="hidden" name="lat" value="${lat}"><input type="hidden" name="lng" value="${lng}">` : ""}
      <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${t("行事の名前・場所で探す", "Search by event name or place")}" aria-label="${t("行事を探す", "Search events")}" maxlength="60">
      <button type="submit">${t("探す", "Search")}</button>
    </form>`;
  const bodyHtml = `<div class="ze zev" data-event-view="v2-list">
    <h1 class="zev-title">${t("近くのイベント", "Nearby events")}</h1>
    <p class="ze-note">${t("日付の近い順に並んでいます。", "Sorted by date, soonest first.")}</p>
    ${search}
    ${geo}
    <section class="zev-sec">${upcomingHtml}</section>
    ${recentHtml}
    <p class="ze-note">${en ? FOOTNOTE_EN : FOOTNOTE}</p>
  </div>`;
  return shell({ lang, title: t("近くのイベント", "Nearby events"), session, bodyHtml, pathname: `${prefix}/community/events` });
}

function recordsGrid(records: EventsV2Record[], prefix: string, en = false): string {
  if (records.length === 0) return "";
  const items = records.slice(0, 24).map((r) => {
    const label = r.taxon || (en ? "Name to be decided" : "名前はこれから");
    const inner = r.photoUrl
      ? `<img src="${escapeHtml(r.photoUrl)}" alt="${escapeHtml(label)}" loading="lazy"><span>${escapeHtml(label)}</span>`
      : `<span>${escapeHtml(label)}</span>`;
    const cls = r.photoUrl ? "zev-rec" : "zev-rec is-text";
    return r.mine && r.observationId
      ? `<li><a class="${cls}" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(r.observationId)}`)}">${inner}</a></li>`
      : `<li><div class="${cls}">${inner}</div></li>`;
  });
  return `<ul class="zev-recs" data-event-records="1">${items.join("")}</ul>`;
}

function guideHtml(ev: EventsV2Event, en = false): string {
  const t = (ja: string, e: string): string => (en ? e : ja);
  const rows: Array<[string, string | null]> = [
    [t("集合場所", "Meeting point"), ev.meetingPoint],
    [t("受付場所", "Reception"), ev.reception],
    [t("最寄り駅", "Nearest station"), ev.station],
    [t("駐車場", "Parking"), ev.parking],
    [t("持ち物", "What to bring"), ev.bring],
    [t("注意事項", "Notes"), ev.caution],
  ];
  if (ev.rain) rows.push([t("雨のとき", "If it rains"), ev.rain]);
  return `<section class="zev-sec" data-event-guide="1"><h2>${t("当日の案内", "On the day")}</h2><dl class="ze-facts">${rows
    .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${v ? escapeHtml(v) : `<span class="zev-pending">${en ? PENDING_EN : PENDING}</span>`}</dd></div>`)
    .join("")}</dl></section>`;
}

async function loadPreviousEvent(db: Env["OBS_DB"], ev: EventsV2Event): Promise<EventsV2Event | null> {
  if (!ev.fieldId) return null;
  try {
    const row = await db
      .prepare(
        `SELECT session_id FROM observation_event_sessions
          WHERE field_id = ? AND organizer_user_id = ? AND session_id <> ? AND started_at < ?
            AND event_code IS NOT NULL AND trim(event_code) <> ''
          ORDER BY started_at DESC LIMIT 1`
      )
      .bind(ev.fieldId, ev.organizerUserId, ev.sessionId, ev.startedAt)
      .first<{ session_id: string }>();
    if (!row?.session_id) return null;
    return await loadEventsV2Event(db, row.session_id);
  } catch {
    return null;
  }
}

async function loadNextEvent(db: Env["OBS_DB"], ev: EventsV2Event): Promise<{ sessionId: string; title: string; startedAt: string; endedAt: string | null } | null> {
  if (!ev.fieldId) return null;
  try {
    return await db
      .prepare(
        `SELECT session_id AS sessionId, title, started_at AS startedAt, ended_at AS endedAt FROM observation_event_sessions
          WHERE field_id = ? AND session_id <> ? AND started_at > ? AND event_code IS NOT NULL AND trim(event_code) <> ''
          ORDER BY started_at ASC LIMIT 1`
      )
      .bind(ev.fieldId, ev.sessionId, new Date().toISOString())
      .first<{ sessionId: string; title: string; startedAt: string; endedAt: string | null }>();
  } catch {
    return null;
  }
}

function renderHostPerson(person: EventPublicHostPerson, en: boolean): string {
  const name = escapeHtml(person.fieldName);
  const nameHtml = person.publicProfileHref ? `<a href="${escapeHtml(person.publicProfileHref)}">${name}</a>` : name;
  const avatar = person.avatarUrl
    ? `<img class="zev-host-avatar" src="${escapeHtml(person.avatarUrl)}" alt="" width="46" height="46" loading="lazy">`
    : `<span class="zev-host-avatar" aria-hidden="true">${escapeHtml(Array.from(person.fieldName)[0] ?? "")}</span>`;
  const role = person.roleLabel ? `<small class="zev-host-role">${escapeHtml(person.roleLabel)}</small>` : "";
  const qualifications = person.qualifications.map(({ title, issuerName }) => {
    const verification = en ? "Verified" : "確認済み";
    const metadata = issuerName ? `${issuerName}${en ? " · " : " ・ "}${verification}` : verification;
    return `<li><strong class="zev-host-qualification-title"><span aria-hidden="true">✓</span> ${escapeHtml(title)}</strong><small class="zev-host-qualification-meta">${escapeHtml(metadata)}</small></li>`;
  }).join("");
  const bio = person.bio ? `<p class="zev-host-bio">${escapeHtml(person.bio)}</p>` : "";
  return `<li class="zev-host">${avatar}<div class="zev-host-body"><div class="zev-host-name"><strong>${nameHtml}</strong>${role}</div>${qualifications ? `<ul class="zev-host-qualifications">${qualifications}</ul>` : ""}${bio}</div></li>`;
}

function renderEventHosts(hosts: EventPublicOrganizerSection | null, en: boolean): string {
  if (!hosts || (!hosts.organizerName && !hosts.organizers.length && !hosts.guides.length)) return "";
  const { organizerName, organizers, guides } = hosts;
  const list = (people: EventPublicHostPerson[]) => `<ul class="zev-host-list">${people.map((person) => renderHostPerson(person, en)).join("")}</ul>`;
  return `<section class="zev-sec zev-hosts" data-event-hosts="1">
    ${organizerName ? `<h2>${en ? "Organizer: " : "主催："}${escapeHtml(organizerName)}</h2>` : ""}
    ${organizers.length ? list(organizers) : ""}
    ${guides.length ? `<h2 class="zev-host-guides">${en ? "Guides" : "案内する人"}</h2>${list(guides)}` : ""}
  </section>`;
}

type EventDisplayState = "open" | "closed" | "cancelled" | "full" | "afterdeadline" | "postponed";

function configFlag(config: Record<string, unknown>, keys: string[]): boolean {
  for (const source of configSources(config)) {
    for (const key of keys) {
      const value = source[key];
      if (value === true || value === 1) return true;
      if (typeof value === "string" && ["true", "1", "yes", "on"].includes(value.trim().toLowerCase())) return true;
    }
  }
  return false;
}

function configStatus(config: Record<string, unknown>): string {
  for (const source of configSources(config)) {
    for (const key of STATUS_KEYS) {
      const value = source[key];
      if (typeof value === "string" && value.trim()) return value.trim().toLowerCase();
    }
  }
  return "";
}

function parseDeadlineValue(raw: string | null): { display: string; at: number | null } | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const dateOnly = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u) ?? s.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:まで)?$/u);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    const at = Date.parse(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T23:59:59.999+09:00`);
    return { display: `${y}年${m}月${d}日まで`, at: Number.isFinite(at) ? at : null };
  }
  const jpTime = s.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*(\d{1,2}):(\d{2})$/u);
  if (jpTime) {
    const y = Number(jpTime[1]);
    const m = Number(jpTime[2]);
    const d = Number(jpTime[3]);
    const hh = Number(jpTime[4]);
    const mm = Number(jpTime[5]);
    const at = Date.parse(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`);
    return { display: `${y}年${m}月${d}日 ${hh}:${String(mm).padStart(2, "0")}まで`, at: Number.isFinite(at) ? at : null };
  }
  if (/^\d{4}-\d{2}-\d{2}T/u.test(s) || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/u.test(s)) {
    const parsed = Date.parse(s.includes("T") || s.includes("Z") ? s : `${s.replace(" ", "T")}+09:00`);
    if (Number.isFinite(parsed)) {
      const parts: Record<string, string> = {};
      for (const part of new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(parsed))) parts[part.type] = part.value;
      return { display: `${Number(parts.year)}年${Number(parts.month)}月${Number(parts.day)}日 ${Number(parts.hour)}:${parts.minute}まで`, at: parsed };
    }
  }
  return { display: s.endsWith("まで") ? s : `${s}まで`, at: null };
}

function safeExternalUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function dotDateValue(raw: string | null): string {
  if (!raw) return "";
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/u);
  if (iso) return `${iso[1]}.${String(Number(iso[2])).padStart(2, "0")}.${String(Number(iso[3])).padStart(2, "0")}`;
  const jp = s.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/u);
  if (jp) return `${jp[1]}.${String(Number(jp[2])).padStart(2, "0")}.${String(Number(jp[3])).padStart(2, "0")}`;
  return s;
}

function longDateNoWeekday(iso: string, en: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (en) return new Intl.DateTimeFormat("en", { timeZone: "Asia/Tokyo", year: "numeric", month: "short", day: "numeric" }).format(date);
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date)) parts[part.type] = part.value;
  return `${Number(parts.year)}年${Number(parts.month)}月${Number(parts.day)}日`;
}

function detailWhenLabel(ev: EventsV2Event, en: boolean, timing: ReturnType<typeof eventTiming>): string {
  const date = new Date(ev.startedAt);
  if (!ev.startedAt || Number.isNaN(date.getTime())) return timing.whenLabel;
  const long = longDateNoWeekday(ev.startedAt, en);
  const dateLabel = timing.dateLabel;
  let dated = dateLabel;
  if (en) {
    const match = dateLabel.match(/^.+?(\s*\([^)]*\))$/u);
    dated = match ? `${long}${match[1]}` : long;
  } else {
    const match = dateLabel.match(/^\d+月\d+日(.+)$/u);
    dated = match ? `${long}${match[1]}` : long;
  }
  return timing.timeLabel ? (en ? `${dated} ${timing.timeLabel}` : `${dated}${timing.timeLabel}`) : dated;
}

function resolveEventDisplayState(ev: EventsV2Event, phase: EventPhase, now: Date): EventDisplayState {
  const config = ev.config ?? {};
  const status = configStatus(config);
  const cancelled = configFlag(config, CANCELLED_KEYS) || ["cancelled", "canceled", "中止"].includes(status);
  if (cancelled) return "cancelled";
  const postponed = configFlag(config, POSTPONED_KEYS) || ["postponed", "delayed", "延期"].includes(status);
  if (postponed) return "postponed";
  if (phase === "past") return "closed";
  if (["full", "capacity_full", "capacity_reached", "定員到達"].includes(status)) return "full";
  if (ev.capacity !== null && ev.participants >= ev.capacity) return "full";
  if (["afterdeadline", "after_deadline", "deadline_passed", "closed_for_signup", "受付終了", "申込終了", "申込締切後", "締切後"].includes(status) || configFlag(config, CLOSED_FOR_SIGNUP_KEYS)) return "afterdeadline";
  const deadline = parseDeadlineValue(ev.deadline);
  if (deadline?.at !== null && deadline?.at !== undefined && now.getTime() > deadline.at) return "afterdeadline";
  return "open";
}

function detailSourceText(ev: EventsV2Event, en: boolean): string {
  const base = (ev.source ?? "").trim() || (en ? "Organizer's information" : "主催の案内");
  const checked = dotDateValue(ev.sourceCheckedAt);
  if (!checked) return base;
  if (base.includes(checked) || base.includes("確認")) return base;
  return en ? `${base} (checked ${checked})` : `${base}（${checked}に確認）`;
}

function capacityText(ev: EventsV2Event, en: boolean): string {
  if (ev.capacity === null) return "";
  if (en) {
    const unit = ev.capacity === 1 ? "person" : "people";
    const note = ev.capacityNote ? ` (${ev.capacityNote})` : " (first come, first served)";
    return `${ev.capacity} ${unit}${note}`;
  }
  return `${ev.capacity}名${ev.capacityNote ?? "（先着順）"}`;
}

function placeRecordsLink(ev: EventsV2Event, placeHref: string | null, en: boolean): string {
  if (!placeHref) return "";
  const place = ev.placeName ?? (en ? "this place" : "この場所");
  const label = en ? `See records at ${place}` : `${place}の記録を見る`;
  return `<p class="ev-record-link" data-event-place-records="1"><a class="zk-link" href="${escapeHtml(placeHref)}">${escapeHtml(label)}</a></p>`;
}

export type EventsV2DetailDeps = {
  coreDb?: Env["CORE_DB"];
  env?: Env;
};

function isD1Db(value: unknown): value is Env["CORE_DB"] {
  return Boolean(value && typeof value === "object" && typeof (value as { prepare?: unknown }).prepare === "function");
}

async function loadEventsV2Notebooks(
  db: Env["OBS_DB"],
  eventId: string,
  lang: Lang,
  session: SessionSnapshot | null,
  coreDb?: Env["CORE_DB"]
): Promise<{ count: number; speciesCount: number; entries: FieldNotebookEntryView[] }> {
  try {
    const res = await handleEventFieldNotebooksList(
      new Request(`https://zukan.earth/api/v1/events/${encodeURIComponent(eventId)}/notebooks?lang=${encodeURIComponent(lang)}`),
      session,
      db,
      eventId,
      coreDb
    );
    if (!res.ok) return { count: 0, speciesCount: 0, entries: [] };
    const data = (await res.json()) as { ok?: boolean; count?: number; speciesCount?: number; entries?: FieldNotebookEntryView[] };
    if (!data?.ok || !Array.isArray(data.entries)) return { count: 0, speciesCount: 0, entries: [] };
    return {
      count: typeof data.count === "number" ? data.count : data.entries.length,
      speciesCount: typeof data.speciesCount === "number" ? data.speciesCount : 0,
      entries: data.entries,
    };
  } catch {
    return { count: 0, speciesCount: 0, entries: [] };
  }
}

export async function canViewUnlistedEvent(
  db: Env["OBS_DB"],
  eventId: string,
  organizerUserId: string,
  config: Record<string, unknown>,
  session: SessionLike
): Promise<boolean> {
  if (!isObservationEventUnlisted({ config })) return true;
  const authed = Boolean(session && !session.banned);
  const userId = authed ? session!.userId : null;
  if (!userId) return false;
  if (userId === organizerUserId) return true;
  try {
    const host = await db
      .prepare("SELECT 1 AS ok FROM observation_event_hosts WHERE session_id = ? AND user_id = ? AND consent_status = 'accepted' LIMIT 1")
      .bind(eventId, userId)
      .first<{ ok: number }>();
    if (host) return true;
  } catch {}
  try {
    const participant = await db
      .prepare("SELECT 1 AS ok FROM observation_event_participants WHERE session_id = ? AND user_id = ? AND status IN ('registered', 'checked_in') LIMIT 1")
      .bind(eventId, userId)
      .first<{ ok: number }>();
    if (participant) return true;
  } catch {}
  return false;
}

export async function handleEventsV2Detail(
  eventId: string,
  lang: Lang,
  session: SessionSnapshot | null,
  db: Env["OBS_DB"],
  coreDbOrDeps?: Env["CORE_DB"] | EventsV2DetailDeps,
  env?: Env
): Promise<Response> {
  const coreDb = isD1Db(coreDbOrDeps) ? coreDbOrDeps : coreDbOrDeps?.coreDb;
  const resolvedEnv = env ?? (isD1Db(coreDbOrDeps) ? undefined : coreDbOrDeps?.env);
  const ev = await loadEventsV2Event(db, eventId);
  if (!ev) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const enc = encodeURIComponent(eventId);
  const authed = Boolean(session && !session.banned);
  const userId = authed ? session!.userId : null;
  const timing = eventTiming(ev, en ? "en" : "ja");
  const phase = timing.phase;
  const now = new Date();
  const state = resolveEventDisplayState(ev, phase, now);
  const detailWhen = detailWhenLabel(ev, en, timing);
  const deadline = parseDeadlineValue(ev.deadline);
  let joined = false;
  // Access to a non-public event follows rally.ts: only rows with an active
  // participation status count. Kept separate from `joined` because the
  // display-state fields keep their existing (row-existence) semantics.
  let activeParticipant = false;
  let checkedIn = false;
  let myName = "";
  if (userId) {
    try {
      const p = await db
        .prepare("SELECT status, checked_in_at, display_name FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1")
        .bind(eventId, userId)
        .first<{ status: string | null; checked_in_at: string | null; display_name: string | null }>();
      joined = Boolean(p);
      activeParticipant = p?.status === "registered" || p?.status === "checked_in";
      checkedIn = Boolean(p?.checked_in_at);
      myName = p?.display_name ?? "";
    } catch { /* optional */ }
  }
  const isOrganizer = Boolean(userId && userId === ev.organizerUserId);
  let isAcceptedHost = isOrganizer;
  if (userId && !isAcceptedHost) {
    try {
      const host = await db
        .prepare("SELECT 1 AS ok FROM observation_event_hosts WHERE session_id = ? AND user_id = ? AND consent_status = 'accepted' LIMIT 1")
        .bind(eventId, userId)
        .first<{ ok: number }>();
      isAcceptedHost = Boolean(host);
    } catch {}
  }
  if (isObservationEventUnlisted({ config: ev.config ?? {} }) && !isOrganizer && !isAcceptedHost && !activeParticipant) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const member = activeParticipant || isOrganizer;
  const recs = phase === "upcoming" ? null : await loadEventsV2Records(db, ev, userId, member);
  const placeHref = ev.fieldId ? `${prefix}/places/${encodeURIComponent(ev.fieldId)}` : null;
  const hostsData = coreDb ? await loadEventPublicHosts(db, coreDb, eventId, lang) : null;
  const hostsHtml = renderEventHosts(hostsData, en);
  const organizerLabel = hostsData?.organizerName ?? ev.organizerLabel;

  const openish = state === "open" || state === "full" || state === "afterdeadline";
  const factRow = (label: string, valueHtml: string): string =>
    `<div class="ev-row"><span class="ev-label">${escapeHtml(label)}</span><span class="ev-value">${valueHtml}</span></div>`;
  const factsRows: string[] = [];
  const whenHtml = state === "cancelled"
    ? `<span class="ev-mark" data-event-mark="cancelled">${t("中止", "Cancelled")}</span>${escapeHtml(detailWhen)}`
    : state === "postponed"
      ? `<span class="ev-mark" data-event-mark="postponed">${t("延期", "Postponed")}</span><s>${escapeHtml(detailWhen)}</s> ${escapeHtml(t("新しい日時は未定", "new date to be announced"))}`
      : escapeHtml(detailWhen);
  factsRows.push(factRow(t("日時", "Date and time"), whenHtml));
  if (openish && deadline) factsRows.push(factRow(t("申し込み締切", "Sign-up deadline"), escapeHtml(deadline.display)));
  if (ev.placeName) {
    const placeValue = placeHref ? `<a href="${escapeHtml(placeHref)}">${escapeHtml(ev.placeName)}</a>` : escapeHtml(ev.placeName);
    factsRows.push(factRow(t("場所", "Place"), placeValue));
  }
  if (state !== "closed" && ev.meetingPoint) factsRows.push(factRow(t("集合", "Meeting point"), escapeHtml(ev.meetingPoint)));
  if (openish && ev.rain) factsRows.push(factRow(t("雨天時", "If it rains"), escapeHtml(ev.rain)));
  if (openish && ev.audience) factsRows.push(factRow(t("対象", "Who can join"), escapeHtml(ev.audience)));
  if (openish && ev.capacity !== null) factsRows.push(factRow(t("定員", "Capacity"), escapeHtml(capacityText(ev, en))));
  if (organizerLabel) factsRows.push(factRow(t("主催", "Organizer"), escapeHtml(organizerLabel)));
  if (openish && ev.cost) factsRows.push(factRow(t("費用", "Cost"), escapeHtml(ev.cost)));
  if (openish && ev.bring) factsRows.push(factRow(t("持ち物", "What to bring"), escapeHtml(ev.bring)));
  factsRows.push(factRow(t("出典", "Source"), escapeHtml(detailSourceText(ev, en))));
  const participantsNote = openish && ev.participants > 0
    ? `<p class="ze-note" data-event-participants="1" style="margin-top:8px">${escapeHtml(peopleText(ev, phase, en))}</p>`
    : "";
  const factsHtml = `<section class="zev-sec" data-event-facts-section="1"><div class="ev-facts" data-event-facts="1">${factsRows.join("")}</div>${participantsNote}</section>`;

  const statusMessage = state === "closed"
    ? (en ? `This event has ended (held on ${longDateNoWeekday(ev.startedAt, true)}).` : `この行事は終わりました（${longDateNoWeekday(ev.startedAt, false)}に実施）。`)
    : state === "cancelled"
      ? t("この行事は中止になりました。", "This event has been cancelled.")
      : state === "full"
        ? t("定員に達したため、申し込みは締め切りました。", "This event is full, so sign-up is closed.")
        : state === "afterdeadline"
          ? t("申し込みは締め切りました。行事は予定どおり開催します。", "Sign-up has closed. The event will go ahead as planned.")
          : state === "postponed"
            ? t("開催を延期します。新しい日時は、決まり次第、主催から連絡があります。", "This event has been postponed. The organizer will announce the new date once it is decided.")
            : "";
  const stateBanner = state === "open" ? "" : `<div class="ev-closed" data-event-status="${state}">${escapeHtml(statusMessage)}</div>`;
  const headerHtml = `<nav class="zk-breadcrumb"><a href="${escapeHtml(`${prefix}/community/events`)}">${t("行事", "Events")}</a>${ev.placeName ? `<span class="zk-crumb-sep">＞</span>${placeHref ? `<a href="${escapeHtml(placeHref)}">${escapeHtml(ev.placeName)}</a>` : `<span>${escapeHtml(ev.placeName)}</span>`}` : ""}</nav>
    <span class="zk-feature-tag">${t("行事", "Event")}</span>
    <h1 class="zk-place-title">${escapeHtml(ev.title)}</h1>
    ${stateBanner}`;

  const flowHtml = ev.schedule.length > 0
    ? `<section class="zev-sec" data-event-flow="1"><h2>${t("当日の流れ", "Schedule")}</h2><ol class="zev-flow">${ev.schedule.map((s) => `<li>${s.time ? `<time>${escapeHtml(s.time)}</time>` : "<span></span>"}<span>${escapeHtml(s.title)}</span></li>`).join("")}</ol></section>`
    : "";
  const summaryHtml = ev.summary ? `<section class="zev-sec"><h2 class="zk-h">${t("内容", "About")}</h2><p class="ze-text">${escapeHtml(ev.summary)}</p></section>` : "";

  let primary = "";
  let secondaryExtra = "";
  const loginHref = `${prefix}/login?redirect=${encodeURIComponent(`${prefix}/events/${eventId}/confirm`)}`;
  const joinBtn = `<a class="zk-btn zk-btn-primary" data-event-cta="join" href="${escapeHtml(authed ? `${prefix}/events/${enc}/confirm` : loginHref)}">${t("参加する", "Join")}</a>`;
  const recordHref = `${prefix}/record?eventSessionId=${enc}`;
  const statusHtml = state === "open" && joined && phase !== "today" ? `<p class="ze-status" data-event-joined="1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>${t("参加予定です", "You are going")}</p>` : "";
  let sectionsHtml = "";
  let footNote = joined || state !== "open" ? "" : t("主催者に伝わるのはフィールドネームまでです。", "The organizer only sees your field name.");

  const externalApplyUrl = safeExternalUrl(ev.applyUrl);
  const organizerName = organizerLabel ?? (en ? "the organizer" : "主催");
  const quietLink = state === "cancelled" || state === "postponed" || state === "full" || state === "afterdeadline"
    ? placeRecordsLink(ev, placeHref, en)
    : "";

  if (state === "open") {
    if (phase === "today") {
      const startMs = Date.parse(ev.startedAt);
      const endMs = ev.endedAt ? Date.parse(ev.endedAt) : NaN;
      const nowMs = Date.now();
      const opensAt = Number.isFinite(startMs) ? startMs - 3600000 : nowMs;
      const canWalkIn = Boolean(resolvedEnv) && !member && !session?.banned && isWalkinCheckinEnabled(resolvedEnv!, session);
      let controlsAvailable = false;
      let walkinStopped = false;
      try {
        if (member || canWalkIn) {
          const controls = await db.prepare("SELECT walkin_stopped FROM event_checkin_controls WHERE session_id = ?")
            .bind(eventId).first<{ walkin_stopped: number }>();
          walkinStopped = controls?.walkin_stopped === 1;
          controlsAvailable = true;
        }
      } catch { /* New controls are optional until migration 0108 is applied. */ }
      const windowOpen = isEventWalkinCheckinWindowOpen({ ...ev, walkinStopped }, nowMs);
      const fmt = (ms: number) => new Intl.DateTimeFormat(en ? "en" : "ja", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
      const r = recs!;
      const meetNotes = [en ? `Walking at ${timing.timeLabel}` : `${timing.timeLabel}に歩きます`, ev.station ? (en ? `Nearest station: ${ev.station}` : `最寄り駅は${ev.station}`) : "", ev.parking ? (en ? `Parking: ${ev.parking}` : `駐車場：${ev.parking}`) : ""].filter(Boolean).join(en ? " / " : " ／ ");
      const meetHtml = `<section class="zev-meet" data-event-meet="1"><small>${t("集合場所", "Meeting point")}</small><strong>${ev.meetingPoint ? escapeHtml(ev.meetingPoint) : `<span class="zev-pending">${en ? PENDING_EN : PENDING}</span>`}</strong><p>${escapeHtml(meetNotes)}</p></section>`;
      let checkHtml = "";
      if (member && checkedIn) {
        checkHtml = `<section class="zev-checkin" data-event-checkin="done"><p class="ze-status"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>${t("チェックインしました", "You have checked in")}</p><p>${t("来たことが記録されています。見つけた生きものは、この企画の記録に残せます。", "Your visit is recorded. Add the creatures you find to this event’s records.")}</p></section>`;
        primary = `<a class="ze-btn" data-event-cta="capture" href="${escapeHtml(recordHref)}">${EVENT_ICON_CAMERA}${t("この企画の記録を残す", "Add a record to this event")}</a>`;
      } else if (member) {
        if (windowOpen) {
          checkHtml = `<section class="zev-checkin" data-event-checkin="open"><h2>${t("チェックイン", "Check in")}</h2><p>${en ? `When you arrive at the meeting point, please check in. Your visit will be recorded and begin. You can check in today from ${escapeHtml(fmt(opensAt))} to ${Number.isFinite(endMs) ? escapeHtml(fmt(endMs)) : "the end"}.` : `集合場所についたら、チェックインしてください。来たことが記録されて、あなたの「訪問」が始まります。今日の${escapeHtml(fmt(opensAt))}〜${Number.isFinite(endMs) ? escapeHtml(fmt(endMs)) : "終わり"}にできます。`}</p><p class="zev-msg" id="zev-checkin-msg" role="status"></p><p>${t("チェックインしなくても、後からこの日の記録を足せます。", "Even without checking in, you can add records for this day later.")}</p></section>
            <script>(()=>{const b=document.getElementById("zev-checkin-btn");const m=document.getElementById("zev-checkin-msg");if(!b)return;b.addEventListener("click",async()=>{b.disabled=true;try{const r=await fetch(${JSON.stringify(`/api/v1/observation-events/${eventId}/checkin`)},{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify({display_name:b.dataset.name||""})});if(r.ok){location.reload();return;}m.textContent=${JSON.stringify(t("チェックインできませんでした。もう一度お試しください。", "Could not check in. Please try again."))};}catch(e){m.textContent=${JSON.stringify(t("通信できませんでした。電波のよいところでもう一度お試しください。", "Could not connect. Please try again with a better signal."))};}b.disabled=false;});})();</script>`;
          primary = `<button type="button" class="ze-btn" id="zev-checkin-btn" data-event-cta="checkin" data-name="${escapeHtml(myName)}">${t("チェックインする", "Check in")}</button>`;
          secondaryExtra = `<a class="ze-btn is-outline" data-event-cta="capture" href="${escapeHtml(recordHref)}">${EVENT_ICON_CAMERA}${t("この企画の記録を残す", "Add a record to this event")}</a>`;
        } else {
          checkHtml = `<section class="zev-checkin" data-event-checkin="later"><h2>${t("チェックイン", "Check in")}</h2><p>${en ? `You can check in from ${escapeHtml(fmt(opensAt))} today. Even without checking in, you can add records for this day later.` : `今日の${escapeHtml(fmt(opensAt))}からチェックインできます。チェックインしなくても、後からこの日の記録を足せます。`}</p></section>`;
          primary = `<a class="ze-btn" data-event-cta="capture" href="${escapeHtml(recordHref)}">${EVENT_ICON_CAMERA}${t("この企画の記録を残す", "Add a record to this event")}</a>`;
        }
      } else {
        if (canWalkIn && controlsAvailable && windowOpen) checkHtml = renderEventWalkinCheckinSection(eventId, lang);
        primary = joinBtn;
      }
      const dayHtml = `<section class="zev-sec" data-event-day="1"><h2>${t("みんなの記録", "Everyone’s records")}</h2>${r.recordCount > 0 ? `<p class="ze-note">${en ? `${r.recordCount} ${r.recordCount === 1 ? "record" : "records"} · ${r.speciesCount} species` : `記録 ${r.recordCount}件・${r.speciesCount}種`}</p>${recordsGrid(r.records, prefix, en)}` : `<p class="ze-empty">${t("まだ記録はありません。最初の1枚を加えてみましょう。", "No records yet. Add the first photo.")}</p>`}</section>`;
      sectionsHtml = `${factsHtml}${hostsHtml}${meetHtml}${checkHtml}${guideHtml(ev, en)}${dayHtml}${flowHtml}${summaryHtml}`;
      footNote = "";
    } else {
      let prevHtml = "";
      const prev = await loadPreviousEvent(db, ev);
      if (prev) {
        let prevMember = isOrganizer;
        if (userId && !prevMember) {
          try {
            const p = await db
              .prepare("SELECT 1 AS ok FROM observation_event_participants WHERE session_id = ? AND user_id = ? AND status IN ('registered', 'checked_in') LIMIT 1")
              .bind(prev.sessionId, userId)
              .first<{ ok: number }>();
            prevMember = Boolean(p);
          } catch { /* optional */ }
        }
        const prevRecs = await loadEventsV2Records(db, prev, userId, prevMember);
        const photoCount = prevRecs.records.filter((r) => r.photoUrl).length;
        if (prevRecs.recordCount > 0) {
          const prevTiming = eventTiming(prev, en ? "en" : "ja");
          const meta = [
            prevTiming.dateLabel,
            en ? `${photoCount} ${photoCount === 1 ? "photo" : "photos"}` : `写真 ${photoCount}枚`,
            prev.participants > 0 ? (en ? `${prev.participants} ${prev.participants === 1 ? "participant" : "participants"}` : `参加 ${prev.participants}人`) : "",
          ].filter(Boolean).join(en ? " · " : " ・ ");
          prevHtml = `<section class="zev-sec" data-event-previous="1"><h2>${t("前回のアルバム", "From last time")}</h2><a class="ze-row" href="${escapeHtml(`${prefix}/events/${encodeURIComponent(prev.sessionId)}/album`)}"><span class="ze-row-body"><strong>${escapeHtml(prev.title)}</strong><small>${escapeHtml(meta)}</small></span>${CHEV}</a></section>`;
        }
      }
      let signupHtml = "";
      if (!member) {
        const intro = externalApplyUrl
          ? t(`申し込みは、主催の${organizerName}のページで受け付けています。ボタンを押すと、外部のサイトへ移ります。`, `Sign-up is handled on the ${organizerName} page. The button takes you to an external site.`)
          : t("申し込みは、このページで受け付けています。", "Sign-up is handled on this page.");
        const action = externalApplyUrl
          ? `<a class="zk-btn zk-btn-primary" data-event-cta="external-signup" href="${escapeHtml(externalApplyUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t(`${organizerName}のページで申し込む`, `Apply on the ${organizerName} page`))} <span aria-hidden="true">↗</span><span class="vh">${t("（外部サイト）", "(external site)")}</span></a>`
          : joinBtn;
        signupHtml = `<section class="zev-sec" data-event-signup="1"><h2 class="zk-h">${t("申し込み", "Sign-up")}</h2><p class="ze-text">${escapeHtml(intro)}</p><p>${action}</p></section>`;
      }
      sectionsHtml = `${factsHtml}${hostsHtml}${summaryHtml}${flowHtml}${guideHtml(ev, en)}${prevHtml}${signupHtml}`;
    }
  } else if (state === "closed") {
    const r = recs!;
    const recordRows = r.records.slice(0, 24).map((rr) => {
      const label = rr.taxon || (en ? "Name to be decided" : "名前はこれから");
      const meta = [ev.placeName ?? "", dotDateValue(rr.at)].filter(Boolean).join(en ? " · " : "・");
      const thumb = rr.photoUrl
        ? `<span class="zk-thumb"><img src="${escapeHtml(rr.photoUrl)}" alt="${escapeHtml(label)}" loading="lazy"></span>`
        : `<span class="zk-thumb">${t("写真なし", "No photo")}</span>`;
      const inner = `${thumb}<span class="zk-row-main"><span class="zk-row-title">${escapeHtml(label)}</span><span class="zk-row-meta">${escapeHtml(meta)}</span></span>`;
      return rr.mine && rr.observationId
        ? `<a class="zk-record-row" data-event-record-row="1" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(rr.observationId)}`)}">${inner}</a>`
        : `<div class="zk-record-row" data-event-record-row="1">${inner}</div>`;
    }).join("");
    const recordsContent = r.recordCount > 0
      ? `${recordRows}<p class="ze-note" style="margin-top:10px" data-event-record-summary="1">${en ? `The ${r.recordCount} public ${r.recordCount === 1 ? "record" : "records"} and ${r.speciesCount} species found are kept as this day’s record.` : `公開された記録 ${r.recordCount}件 ・ 見つかった生きもの ${r.speciesCount}種が、この日の記録として残っています。`}</p>${r.speciesNames.length > 0 ? `<p class="zev-names">${r.speciesNames.map(escapeHtml).join("・")}</p>` : ""}`
      : `<p class="ev-empty" data-event-day-record-empty="1">${t("当日の記録はありません。", "There are no records from this day.")}</p>${placeRecordsLink(ev, placeHref, en)}`;
    const recordsSection = `<section class="zev-sec" data-event-after="1" data-event-day-record="1"><h2 class="zk-h">${t("当日の記録", "Records from this day")}</h2>${recordsContent}</section>`;
    const [next, notebooks] = await Promise.all([
      loadNextEvent(db, ev),
      loadEventsV2Notebooks(db, eventId, lang, session, coreDb),
    ]);
    const nextTiming = next ? eventTiming(next, en ? "en" : "ja") : null;
    const firstNotebook = notebooks.entries[0];
    const notebooksHtml = notebooks.count > 0 && firstNotebook
      ? `<section class="zev-sec" data-event-notebooks="1"><h2>${t("野帳で残された記録", "Field notebook records")}</h2><a class="ze-row" data-event-notebooks-link="1" href="${escapeHtml(`${prefix}/events/${enc}/notebooks`)}"><span class="ze-row-body"><strong>${en ? `See field notebook records (${notebooks.count})` : `野帳で残された記録を見る（${notebooks.count}件）`}</strong><small data-notebook-provenance="1" data-event-notebooks-provenance="1">${escapeHtml(notebooks.count > 1 ? (en ? `${firstNotebook.provenanceLine} (+${notebooks.count - 1} more)` : `${firstNotebook.provenanceLine} ほか${notebooks.count - 1}件`) : firstNotebook.provenanceLine)}</small></span>${CHEV}</a></section>`
      : "";
    const mine = r.records.filter((x) => x.mine);
    const mineHtml = member && mine.length > 0
      ? `<section class="zev-sec" data-event-mine="1"><h2>${t("あなたの記録", "Your records")}</h2><a class="ze-row" href="${escapeHtml(`${prefix}/library`)}"><span class="ze-row-body"><strong>${en ? `${escapeHtml(timing.dateLabel)}: ${mine.length} ${mine.length === 1 ? "record" : "records"}` : `${escapeHtml(timing.dateLabel)}の記録 ${mine.length}件`}</strong><small>${t("参加の記録と、あなたが残した記録は、ライブラリに入っています", "Your attendance and the records you added are in your library")}</small></span>${CHEV}</a></section>`
      : "";
    const nextHtml = next && nextTiming
      ? `<section class="zev-sec" data-event-next="1"><h2>${t("次の行事", "Next event")}</h2><a class="ze-row" href="${escapeHtml(`${prefix}/events/${encodeURIComponent(next.sessionId)}/preview`)}"><span class="ze-row-body"><strong>${escapeHtml(next.title)}</strong><small>${escapeHtml(nextTiming.whenLabel)}</small></span>${CHEV}</a></section>`
      : "";
    sectionsHtml = `${factsHtml}${hostsHtml}${recordsSection}${notebooksHtml}${mineHtml}${summaryHtml}${nextHtml}`;
  } else {
    sectionsHtml = `${factsHtml}${hostsHtml}${summaryHtml}${flowHtml}${quietLink}`;
  }

  const secondary = [
    secondaryExtra,
    state === "closed" && (member || isAcceptedHost) ? `<a class="ze-btn is-outline" data-event-notebook-add="1" href="${escapeHtml(`${prefix}/events/${enc}/notebooks/new`)}">${t("この日の野帳を足す", "Add a field notebook")}</a>` : "",
    state === "closed" && member ? `<a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/${enc}/take`)}">${t("図鑑に載せる", "Add to field guide")}</a>` : "",
    `<a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/${enc}/share`)}">${EVENT_ICON_SHARE}${t("共有する", "Share")}</a>`,
  ].join("");
  const bodyHtml = `<div class="ze zev ev-page" data-event-view="v2-detail" data-event-phase="${phase}" data-event-state="${state}">
    <div class="ze-main">
      ${headerHtml}
      ${sectionsHtml}
      <aside class="ze-cta ev-actions">${statusHtml}${primary}${secondary}<p class="ze-note">${footNote}</p></aside>
      <p class="zk-closing" data-event-closing="1">${t("この行事の案内はここまで", "That is all for this event")}</p>
      <p class="ze-note">${en ? FOOTNOTE_EN : FOOTNOTE}</p>
    </div>
  </div>`;
  return shell({ lang, title: ev.title, session, bodyHtml, pathname: `${prefix}/events/${enc}/preview` });
}
