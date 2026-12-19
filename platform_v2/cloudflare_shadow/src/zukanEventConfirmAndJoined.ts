import type { Env } from "./core/env";
import { escapeHtml, json } from "./core/http";
import { isObservationEventUnlisted } from "./programs/rally";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { ZUKAN_EVENT_CSS, eventStateLabel, eventTiming, loadEventCore, phaseChip, renderEventHero, renderEventSubHead, type EventStateCode } from "./zukanEventUi";

function isBlockedState(state: EventStateCode): boolean {
  return state === "cancelled" || state === "postponed" || state === "deadline";
}

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

const MAX_PARTY_SIZE = 20;

async function readRequestedPartySize(request: Request): Promise<number | undefined | Response> {
  const text = await request.text();
  if (!text.trim()) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400, { "cache-control": "no-store" });
  }
  const value = (body as { partySize?: unknown } | null)?.partySize;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PARTY_SIZE) {
    return json({ ok: false, error: "invalid_party_size" }, 400, { "cache-control": "no-store" });
  }
  return value;
}

function resolveServerFieldName(session: SessionLike, lang: "ja" | "en" | "es" | "pt-br"): string {
  const raw = (session?.displayName ?? "").trim();
  if (raw) return raw.slice(0, 32);
  return lang !== "ja" ? "Participant" : "参加者";
}

async function canAccessUnlistedConfirmSurface(
  db: Env["OBS_DB"],
  eventId: string,
  event: { organizerUserId: string; config: Record<string, unknown> },
  session: SessionLike
): Promise<boolean> {
  if (!isObservationEventUnlisted({ config: event.config })) return true;
  if (!session || session.banned || !session.userId) return false;
  const userId = session.userId;
  if (userId === event.organizerUserId) return true;
  try {
    const host = await db.prepare(
      "SELECT 1 AS ok FROM observation_event_hosts WHERE session_id = ? AND user_id = ? AND consent_status = 'accepted' LIMIT 1"
    ).bind(eventId, userId).first<{ ok: number }>();
    if (host) return true;
  } catch {}
  try {
    const participant = await db.prepare(
      "SELECT 1 AS ok FROM observation_event_participants WHERE session_id = ? AND user_id = ? AND status <> 'cancelled' LIMIT 1"
    ).bind(eventId, userId).first<{ ok: number }>();
    if (participant) return true;
  } catch {}
  return false;
}

export async function handleEventConfirmOrJoinedRoute(
  eventId: string,
  view: "confirm" | "joined",
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  const event = await loadEventCore(db, eventId);
  if (!event) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  if (!(await canAccessUnlistedConfirmSurface(db, eventId, event, session))) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }

  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const authenticated = Boolean(session && !session.banned);
  const fieldName = resolveServerFieldName(session, lang);
  const encodedEvent = encodeURIComponent(eventId);
  const timing = eventTiming(event, lang);
  const stateBlocked = isBlockedState(event.state);

  let participationStatus: string | null = null;
  let partySize = 1;
  if (session && !session.banned) {
    participationStatus = await db
      .prepare("SELECT status, party_size FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1")
      .bind(eventId, session.userId)
      .first<{ status: string; party_size: number }>()
      .then((row) => {
        partySize = row?.party_size ?? 1;
        return row?.status ?? null;
      })
      .catch(() => null);
  }
  if (view === "joined" && participationStatus !== "registered" && participationStatus !== "checked_in") {
    return new Response(null, {
      status: 302,
      headers: { location: `${prefix}/events/${encodedEvent}/confirm`, "cache-control": "no-store" },
    });
  }

  const cancelBlock = participationStatus === "checked_in"
    ? `<p class="ze-note">${isEn ? "You have checked in, so participation can no longer be cancelled." : "チェックイン済みのため、参加の取り消しはできません。"}</p>`
    : participationStatus === "registered"
      ? `<div class="ze-cancel" data-ev-cancel>
      <button type="button" class="ze-btn is-outline" data-ev-cancel-open>${isEn ? "Cancel participation" : "参加をやめる"}</button>
      <div data-ev-cancel-confirm hidden>
        <p class="ze-note">${isEn ? "Cancelling removes your sign-up from the organizer's list. You can join again later from this event's page." : "やめると、主催の人への参加の申し込みが取り消されます。あとからもう一度参加することもできます。"}</p>
        <button type="button" class="ze-btn" data-ev-cancel-go>${isEn ? "Cancel my participation" : "参加を取り消す"}</button>
        <button type="button" class="ze-btn is-outline" data-ev-cancel-back>${isEn ? "Keep my place" : "やめない"}</button>
      </div>
      <p class="ze-note" data-ev-cancel-msg aria-live="polite"></p>
    </div>
    <script>
      (() => {
        const root = document.querySelector("[data-ev-cancel]");
        if (!root) return;
        const open = root.querySelector("[data-ev-cancel-open]");
        const box = root.querySelector("[data-ev-cancel-confirm]");
        const go = root.querySelector("[data-ev-cancel-go]");
        const back = root.querySelector("[data-ev-cancel-back]");
        const msg = root.querySelector("[data-ev-cancel-msg]");
        open.addEventListener("click", () => { box.hidden = false; open.hidden = true; });
        back.addEventListener("click", () => { box.hidden = true; open.hidden = false; });
        go.addEventListener("click", async () => {
          go.disabled = true;
          const res = await fetch(${JSON.stringify(`/api/v1/events/${encodeURIComponent(eventId)}/cancel-participation`)}, { method: "POST" }).catch(() => null);
          if (res && res.ok) {
            root.innerHTML = "";
            msg.textContent = "";
            const p = document.createElement("p");
            p.className = "ze-note";
            p.textContent = ${JSON.stringify(isEn ? "Your participation has been cancelled." : "参加を取り消しました。")};
            root.appendChild(p);
          } else if (res && res.status === 409) {
            msg.textContent = ${JSON.stringify(isEn ? "You have checked in, so participation can no longer be cancelled." : "チェックイン済みのため、参加の取り消しはできません。")};
            go.disabled = false;
          } else {
            msg.textContent = ${JSON.stringify(isEn ? "Could not cancel. Please try again later." : "取り消せませんでした。時間をおいてもう一度試してください。")};
            go.disabled = false;
          }
        });
      })();
    </script>`
      : "";

  let bodyHtml = "";
  let pageTitle = event.title;

  if (view === "confirm") {
    pageTitle = isEn ? `Confirm participation — ${event.title}` : `参加確認 — ${event.title}`;
    bodyHtml = `<style>${ZUKAN_EVENT_CSS}</style><div class="ze" data-event-view="f7" style="max-width:720px">
      ${renderEventSubHead(isEn ? "Confirm to join" : "参加の確認", `${prefix}/events/${encodedEvent}/preview`, isEn ? "Back to the event" : "イベントに戻る")}
      <div class="ze-summary"><span class="ze-summary-thumb" aria-hidden="true"></span><div><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(timing.whenLabel)}</small></div></div>
      <p class="ze-box">${
        isEn
          ? `When you join, the organizer sees your <strong>field name</strong> (${escapeHtml(fieldName)}). It is only for roll call and safety. Your real name is never shared.`
          : `申し込むと、主催の人には、あなたの<strong>フィールドネーム</strong>（${escapeHtml(fieldName)}）が伝わります。点呼と安全の確認のためです。本名は伝わりません。`
      }</p>
      <p class="ze-note">${isEn ? "Only your field name is shared with the organizer." : "主催者に伝わるのはフィールドネームまでです（メールアドレスや本名は伝わりません）。"} ${isEn ? "Once you join, you can add photos to the day's album." : "参加すると、当日のアルバムに写真を加えられます。"}</p>
      ${authenticated ? `<div class="ze-party" data-ev-party>
        <span class="ze-party-label">${isEn ? "Party size (including you)" : "人数（自分を含む）"}</span>
        <span class="ze-party-ctl">
          <button type="button" class="ze-party-btn" data-ev-party-minus aria-label="${isEn ? "One fewer" : "1人減らす"}">−</button>
          <span class="ze-party-value"><span data-ev-party-value>${Number(partySize)}</span>${isEn ? "" : "人"}</span>
          <button type="button" class="ze-party-btn" data-ev-party-plus aria-label="${isEn ? "One more" : "1人増やす"}">＋</button>
        </span>
      </div>` : ""}
      ${
        stateBlocked
          ? `<p class="ze-status" data-event-state-note="${event.state}">${escapeHtml(eventStateLabel(event.state, isEn ? "en" : "ja"))}</p>`
          : authenticated
            ? `<button type="button" class="ze-btn" id="event-confirm-btn">${isEn ? "Confirm and join" : "参加を確定する"}</button>`
            : `<a class="ze-btn" href="${escapeHtml(`${prefix}/login?redirect=${encodeURIComponent(`${prefix}/events/${eventId}/confirm`)}`)}">${isEn ? "Sign in to join" : "ログインして参加する"}</a>`
      }
      <p class="ze-note" id="event-confirm-status" aria-live="polite"></p>
      ${participationStatus === "registered" ? `<p class="ze-note">${isEn ? "You have already joined this event." : "この行事には参加済みです。"}</p>` : ""}
      ${cancelBlock}
      <script>
        (() => {
          const btn = document.getElementById("event-confirm-btn");
          if (!btn) return;
          const status = document.getElementById("event-confirm-status");
          const label = btn.textContent;
          let size = ${Number(partySize)};
          const value = document.querySelector("[data-ev-party-value]");
          const minus = document.querySelector("[data-ev-party-minus]");
          const plus = document.querySelector("[data-ev-party-plus]");
          const paint = () => {
            if (value) value.textContent = String(size);
            if (minus) minus.disabled = size <= 1;
            if (plus) plus.disabled = size >= ${MAX_PARTY_SIZE};
          };
          if (minus) minus.addEventListener("click", () => { if (size > 1) { size -= 1; paint(); } });
          if (plus) plus.addEventListener("click", () => { if (size < ${MAX_PARTY_SIZE}) { size += 1; paint(); } });
          paint();
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            btn.textContent = ${JSON.stringify(isEn ? "Confirming…" : "確定しています…")};
            const res = await fetch(${JSON.stringify(`/api/v1/events/${encodeURIComponent(eventId)}/confirm`)}, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ partySize: size }) }).catch(() => null);
            if (res && res.ok) {
              location.href = ${JSON.stringify(`${prefix}/events/${encodeURIComponent(eventId)}/joined`)};
              return;
            }
            let message = ${JSON.stringify(isEn ? "Could not confirm." : "参加確定できませんでした。")};
            if (res && res.status === 409) {
              const data = await res.json().catch(() => null);
              if (data && data.error === "event_capacity_full") {
                message = data.remaining > 0
                  ? ${JSON.stringify(isEn ? "Up to {n} more people can join. Try a smaller party size." : "あと{n}人まで参加できます。人数を減らして試してください。")}.replace("{n}", String(data.remaining))
                  : ${JSON.stringify(isEn ? "This event is full, so you could not join." : "定員に達したため、参加できませんでした。")};
              }
            }
            status.textContent = message;
            btn.disabled = false;
            btn.textContent = label;
          });
        })();
      </script>
    </div>`;
  } else {
    pageTitle = isEn ? `Joined — ${event.title}` : `参加済み — ${event.title}`;
    bodyHtml = `<style>${ZUKAN_EVENT_CSS}</style><div class="ze" data-event-view="f8" style="max-width:720px">
      ${renderEventHero({
        title: event.title,
        chip: phaseChip(timing.phase, timing.dateLabel, isEn),
        backHref: `${prefix}/events/${encodedEvent}/preview`,
        backLabel: isEn ? "Back to the event" : "イベントに戻る",
        shareHref: `${prefix}/events/${encodedEvent}/share`,
        shareLabel: isEn ? "Share" : "共有する",
      })}
      <p class="ze-status" data-ev-party-size="${Number(partySize)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>${participationStatus === "checked_in" ? (isEn ? "You have checked in." : "チェックイン済みです。") : (isEn ? "You are joining this event." : "参加予定です。")}</p>
      ${(() => {
        const facts: Array<[string, string | null]> = [
          [isEn ? "Date" : "日時", timing.whenLabel],
          [isEn ? "Place" : "場所", event.placeLabel],
          [isEn ? "Party size" : "人数", isEn ? `${partySize} ${partySize === 1 ? "person" : "people"}` : `${partySize}人`],
          [isEn ? "What to bring" : "持ち物", event.bring],
        ];
        const rows = facts.filter((entry): entry is [string, string] => Boolean(entry[1]));
        return rows.length
          ? `<dl class="ze-facts" data-ev-facts>${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`
          : "";
      })()}
      ${cancelBlock}
      <p class="ze-note">${isEn ? "Shared field name" : "主催者に伝わる名前"}: <strong>${escapeHtml(fieldName)}</strong></p>
      <p class="ze-note">${isEn ? "We will remind you the day before. On the day, add photos from the event page." : "近づいたら、前日にお知らせします。当日はこの画面から写真を加えられます。"}</p>
      <a class="ze-btn" href="${escapeHtml(`${prefix}/events/${encodedEvent}/day`)}">${isEn ? "Open event day page" : "当日のページを開く"}</a>
      <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/record?eventSessionId=${encodedEvent}`)}">${isEn ? "Capture observation" : "観察を記録する"}</a>
      <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/${encodedEvent}/details`)}">${isEn ? "Event details" : "詳細情報を見る"}</a>
    </div>`;
  }

  const html = renderZukanCommonShell({
    lang,
    title: pageTitle,
    activeNav: "events",
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml,
    pathname: `${prefix}/events/${encodeURIComponent(eventId)}/${view}`,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function handleConfirmEventParticipation(
  eventId: string,
  request: Request,
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  if (!session || session.banned) {
    return json({ ok: false, error: "unauthorized" }, 401, { "cache-control": "no-store" });
  }

  const event = await loadEventCore(db, eventId);
  if (!event) {
    return json({ ok: false, error: "event_not_found" }, 404, { "cache-control": "no-store" });
  }
  if (event.state === "cancelled") {
    return json({ ok: false, error: "event_cancelled" }, 409, { "cache-control": "no-store" });
  }
  if (event.state === "postponed") {
    return json({ ok: false, error: "event_postponed" }, 409, { "cache-control": "no-store" });
  }
  if (event.state === "deadline") {
    return json({ ok: false, error: "event_registration_closed" }, 409, { "cache-control": "no-store" });
  }

  const requested = await readRequestedPartySize(request);
  if (requested instanceof Response) return requested;
  const own = await db.prepare(
    "SELECT party_size FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1"
  ).bind(eventId, session.userId).first<{ party_size: number }>();
  const partySize = requested ?? own?.party_size ?? 1;
  const capacity = event.capacity;

  const fieldName = resolveServerFieldName(session, "ja");
  const written = await db.prepare(
    `INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status, party_size)
     SELECT ?1, ?2, ?3, ?4, 'registered', ?5
      WHERE ?6 IS NULL
         OR EXISTS (SELECT 1 FROM observation_event_participants
                     WHERE session_id = ?2 AND user_id = ?3 AND (role = 'organizer' OR (status <> 'cancelled' AND party_size >= ?5)))
         OR ?5 + (SELECT COALESCE(SUM(party_size), 0) FROM observation_event_participants
                   WHERE session_id = ?2 AND user_id IS NOT ?3 AND role <> 'organizer' AND status <> 'cancelled') <= ?6
     ON CONFLICT(session_id, user_id) DO UPDATE SET
       display_name = excluded.display_name,
       party_size = excluded.party_size,
       status = CASE WHEN checked_in_at IS NOT NULL THEN 'checked_in' ELSE 'registered' END`
  ).bind(`part_${crypto.randomUUID()}`, eventId, session.userId, fieldName, partySize, capacity).run();

  if (capacity !== null && !(written as { meta?: { changes?: number } }).meta?.changes) {
    const others = await db.prepare(
      "SELECT COALESCE(SUM(party_size), 0) AS n FROM observation_event_participants WHERE session_id = ? AND user_id IS NOT ? AND role <> 'organizer' AND status <> 'cancelled'"
    ).bind(eventId, session.userId).first<{ n: number }>();
    return json({ ok: false, error: "event_capacity_full", capacity, remaining: Math.max(0, capacity - Number(others?.n ?? 0)) }, 409, { "cache-control": "no-store" });
  }

  return json({ ok: true, eventId, fieldName, status: "registered", partySize }, 200, { "cache-control": "no-store" });
}

export async function handleCancelEventParticipation(
  eventId: string,
  _request: Request,
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  if (!session || session.banned) {
    return json({ ok: false, error: "unauthorized" }, 401, { "cache-control": "no-store" });
  }

  const event = await db.prepare(
    "SELECT session_id FROM observation_event_sessions WHERE session_id = ? LIMIT 1"
  ).bind(eventId).first<{ session_id: string }>();
  if (!event) {
    return json({ ok: false, error: "event_not_found" }, 404, { "cache-control": "no-store" });
  }

  const row = await db.prepare(
    "SELECT participant_id, status, checked_in_at FROM observation_event_participants WHERE session_id = ? AND user_id = ? LIMIT 1"
  ).bind(eventId, session.userId).first<{ participant_id: string; status: string; checked_in_at: string | null }>();
  if (!row) {
    return json({ ok: true, eventId, status: "not_registered" }, 200, { "cache-control": "no-store" });
  }
  if (row.status === "checked_in" || row.checked_in_at) {
    return json({ ok: false, error: "already_checked_in" }, 409, { "cache-control": "no-store" });
  }

  await db.prepare(
    `DELETE FROM observation_event_participants
     WHERE participant_id = ? AND session_id = ? AND user_id = ? AND status <> 'checked_in' AND checked_in_at IS NULL`
  ).bind(row.participant_id, eventId, session.userId).run();

  return json({ ok: true, eventId, status: "cancelled" }, 200, { "cache-control": "no-store" });
}
