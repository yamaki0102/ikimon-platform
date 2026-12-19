import type { Env } from "./core/env";
import { escapeHtml, finiteNumberOrNull, json } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import {
  EVENT_ICON_SHARE,
  ZUKAN_EVENT_CSS,
  eventCapacity,
  eventSchedule,
  eventState,
  eventStateLabel,
  eventTiming,
  loadEventCore,
  resolveEventStatus,
  renderEventFacts,
  renderEventSubHead,
  type EventStateCode,
  type EventStatusValue,
} from "./zukanEventUi";

type EventRow = {
  session_id: string;
  title: string;
  location_lat: number | null;
  location_lng: number | null;
  started_at: string;
  ended_at: string | null;
  config_json?: string | null;
  registration_deadline_at?: string | null;
  event_status?: string | null;
  rescheduled_started_at?: string | null;
  rescheduled_ended_at?: string | null;
};

type NearbyEventItem = {
  sessionId: string;
  title: string;
  startedAt: string;
  endedAt: string | null;
  distanceKm: number | null;
  participants: number;
  capacity: number | null;
  registrationDeadlineAt: string | null;
  eventStatus: EventStatusValue;
  rescheduledStartedAt: string | null;
  rescheduledEndedAt: string | null;
  state: EventStateCode;
};

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseConfig(raw: unknown): Record<string, unknown> {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
  return {};
}

async function loadParticipantCounts(db: Env["OBS_DB"], ids: string[]): Promise<{ counts: Map<string, number>; failed: boolean }> {
  const out = new Map<string, number>();
  if (ids.length === 0) return { counts: out, failed: false };
  try {
    const res = await db
      .prepare("SELECT session_id, COALESCE(SUM(party_size), 0) AS n FROM observation_event_participants WHERE session_id IN (SELECT value FROM json_each(?1)) AND role <> 'organizer' AND status <> 'cancelled' GROUP BY session_id")
      .bind(JSON.stringify([...new Set(ids)]))
      .all<{ session_id: string; n: number }>();
    for (const row of res.results ?? []) out.set(row.session_id, Number(row.n));
    return { counts: out, failed: false };
  } catch {
    return { counts: new Map(), failed: true };
  }
}

async function queryNearbyEvents(url: URL, db: Env["OBS_DB"]): Promise<NearbyEventItem[]> {
  const lat = url.searchParams.has("lat") ? finiteNumberOrNull(url.searchParams.get("lat")) : null;
  const lng = url.searchParams.has("lng") ? finiteNumberOrNull(url.searchParams.get("lng")) : null;
  const rows = (await db.prepare(
    `SELECT * FROM observation_event_sessions
      ORDER BY started_at DESC
      LIMIT 50`
  ).all<EventRow>()).results;
  const counts = await loadParticipantCounts(db, rows.map((row) => row.session_id));
  const now = new Date();
  const mapped = rows.map((row) => {
    const config = parseConfig(row.config_json);
    const participants = counts.counts.get(row.session_id) ?? 0;
    const capacity = eventCapacity(config);
    const registrationDeadlineAt = typeof row.registration_deadline_at === "string" ? row.registration_deadline_at : null;
    const eventStatus = resolveEventStatus(row.event_status, config);
    const rescheduledStartedAt = typeof row.rescheduled_started_at === "string" && row.rescheduled_started_at ? row.rescheduled_started_at : null;
    const rescheduledEndedAt = typeof row.rescheduled_ended_at === "string" && row.rescheduled_ended_at ? row.rescheduled_ended_at : null;
    return {
      sessionId: row.session_id,
      title: row.title,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      distanceKm:
        lat !== null && lng !== null && row.location_lat !== null && row.location_lng !== null
          ? Math.round(haversineKm(lat, lng, row.location_lat, row.location_lng) * 10) / 10
          : null,
      participants,
      capacity,
      registrationDeadlineAt,
      eventStatus,
      rescheduledStartedAt,
      rescheduledEndedAt,
      state: eventState({ startedAt: row.started_at, endedAt: row.ended_at, config, registrationDeadlineAt, eventStatus, rescheduledStartedAt, rescheduledEndedAt, capacity, participants, participantCountFailed: counts.failed }, now),
    };
  });

  if (lat !== null && lng !== null) {
    mapped.sort((a, b) => (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY));
  } else {
    mapped.sort((a, b) => Date.parse(eventSchedule(b).startedAt) - Date.parse(eventSchedule(a).startedAt));
  }
  return mapped;
}

function isRestrictedState(state: EventStateCode): boolean {
  return state === "cancelled" || state === "postponed" || state === "deadline" || state === "full" || state === "unavailable";
}

export async function handleNearbyEventsApi(url: URL, db: Env["OBS_DB"]): Promise<Response> {
  const events = await queryNearbyEvents(url, db);
  return json({ ok: true, events }, 200, { "cache-control": "no-store" });
}

export async function handleNearbyEventsPageRoute(
  url: URL,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  const events = await queryNearbyEvents(url, db);
  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const authenticated = Boolean(session && !session.banned);

  const chev = '<svg class="ze-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const listHtml = events.length > 0
    ? `<ul class="ze-list">${events
        .map((ev) => {
          const timing = eventTiming(ev, lang);
          const rescheduled = ev.state === "postponed" && ev.rescheduledStartedAt
            ? eventTiming({ startedAt: ev.rescheduledStartedAt, endedAt: ev.rescheduledEndedAt }, lang).whenLabel
            : "";
          const meta = [timing.phase === "today" ? (isEn ? "Today" : "本日") : "", timing.timeLabel, ev.distanceKm !== null ? `${ev.distanceKm} km` : "", rescheduled ? (isEn ? `New date ${rescheduled}` : `延期後の日程 ${rescheduled}`) : ""].filter(Boolean).join(" ・ ");
          const stateTag = isRestrictedState(ev.state) ? `<span class="ze-state" data-event-state-chip="${ev.state}">${escapeHtml(eventStateLabel(ev.state, lang))}</span>` : "";
          return `<li><a class="ze-row" data-event-row="${escapeHtml(ev.sessionId)}" data-event-state="${ev.state}" href="${escapeHtml(`${prefix}/events/${encodeURIComponent(ev.sessionId)}/preview`)}">
            <span class="ze-date" aria-hidden="true"><small>${escapeHtml(timing.shortMonth)}</small><b>${escapeHtml(timing.shortDay)}</b></span>
            <span class="ze-row-body"><strong>${escapeHtml(ev.title)}${stateTag}</strong>${meta ? `<small>${escapeHtml(meta)}</small>` : ""}</span>${chev}
          </a></li>`;
        })
        .join("")}</ul>`
    : `<p class="ze-empty">${isEn ? "No events are open for joining right now. Browse everyone's records in the meantime." : "いま参加できるイベントはまだありません。それまで、みんなの記録を見てみましょう。"}</p>
       <a class="ze-btn" href="${escapeHtml(`${prefix}/records?view=public`)}">${isEn ? "See everyone's records" : "みんなの記録を見る"}</a>`;

  const bodyHtml = `<style>${ZUKAN_EVENT_CSS}</style><div class="ze" data-event-view="f5" style="max-width:720px">
    <h1 style="margin:0;font-size:1.5rem">${isEn ? "Nearby events" : "近くのイベント"}</h1>
    <p class="ze-note">${isEn ? "Find observation events near your current area." : "現在地の近くや最近の観察会を探せます。"}</p>
    ${listHtml}
  </div>`;

  const html = renderZukanCommonShell({
    lang,
    title: isEn ? "Nearby events" : "近くのイベント",
    activeNav: "events",
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml,
    pathname: `${prefix}/events/nearby`,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function handleEventDetailsRoute(
  eventId: string,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  const row = await loadEventCore(db, eventId);
  if (!row) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }

  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const authenticated = Boolean(session && !session.banned);
  const encodedEvent = encodeURIComponent(eventId);
  const timing = eventTiming(row, lang);
  const facts: Array<[string, string]> = [[isEn ? "When" : "日時", timing.whenLabel]];
  if (row.registrationDeadlineAt) {
    const deadlineTiming = eventTiming({ startedAt: row.registrationDeadlineAt, endedAt: null }, lang);
    facts.push([isEn ? "Registration deadline" : "申込締切", deadlineTiming.whenLabel]);
  }
  if (row.rescheduledStartedAt) {
    const rescheduledTiming = eventTiming({ startedAt: row.rescheduledStartedAt, endedAt: row.rescheduledEndedAt }, lang);
    facts.push([isEn ? "New date and time" : "延期後の日時", rescheduledTiming.whenLabel]);
  }
  if (row.placeLabel) facts.push([isEn ? "Place" : "場所", row.placeLabel]);
  if (row.organizerLabel) facts.push([isEn ? "Host" : "主催", row.organizerLabel]);
  if (row.participants !== null && row.participants > 0) facts.push([isEn ? "Joining" : "参加予定", isEn ? `${row.participants}` : `${row.participants}人`]);
  const stateNote = isRestrictedState(row.state)
    ? `<p class="ze-state" data-event-state-note="${row.state}">${escapeHtml(eventStateLabel(row.state, lang))}</p>`
    : "";
  const joinLink = isRestrictedState(row.state)
    ? ""
    : `<a class="ze-btn" href="${escapeHtml(`${prefix}/events/${encodedEvent}/confirm`)}">${isEn ? "Join event" : "参加を確認する"}</a>`;

  const bodyHtml = `<style>${ZUKAN_EVENT_CSS}</style><div class="ze" data-event-view="f6" data-event-state="${row.state}" style="max-width:720px">
    ${renderEventSubHead(isEn ? "Details" : "詳細情報", `${prefix}/events/${encodedEvent}/preview`, isEn ? "Back to the event" : "イベントに戻る")}
    <h1 style="margin:0;font-size:1.5rem;line-height:1.4">${escapeHtml(row.title)}</h1>
    ${stateNote}
    ${renderEventFacts(facts)}
    ${row.summary ? `<p class="ze-text">${escapeHtml(row.summary)}</p>` : ""}
    <p class="ze-note">${isEn ? "Only your field name is shared with the organizer." : "主催者に共有されるのはフィールドネームのみです。"}</p>
    ${joinLink}
    <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/nearby`)}">${isEn ? "Back to nearby events" : "近くのイベント一覧へ"}</a>
    <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/${encodedEvent}/share`)}">${EVENT_ICON_SHARE}${isEn ? "Share" : "共有する"}</a>
  </div>`;

  const html = renderZukanCommonShell({
    lang,
    title: row.title,
    activeNav: "events",
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml,
    pathname: `${prefix}/events/${encodeURIComponent(eventId)}/details`,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
