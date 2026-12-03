import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import { isMunicipalWalkMapAdminRole } from "./core/shared";
import {
  handleEventFieldNotebooksList,
  handleFieldNotebookGet,
  type FieldNotebookEntryView,
  type NotebookLang,
  type NotebookSessionLike,
} from "./fieldNotebooks";
import { ZUKAN_EVENT_CSS, eventTiming, renderEventSubHead } from "./zukanEventUi";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

type ObsDb = Env["OBS_DB"];
type CoreDb = Env["CORE_DB"];

type EventMetaRow = {
  session_id: string;
  title: string;
  organizer_user_id: string;
  field_id: string | null;
  started_at: string;
  ended_at: string | null;
};

type ViewerEventAccess = {
  isAdmin: boolean;
  isOrganizer: boolean;
  isAcceptedHost: boolean;
  isMember: boolean;
};

const NO_STORE = "private, no-store";
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

const NOTEBOOK_CSS = `
.nb{max-width:720px;margin:0 auto;padding:0 16px 48px;display:grid;gap:16px;color:#17211B}
.nb-meta{margin:0;color:#55615A;font-size:.9375rem;line-height:1.6}
.nb-list{margin:0;padding:0;list-style:none;display:grid;gap:14px}
.nb-card{padding:16px 18px;border:1px solid #dde2dc;border-radius:16px;background:#fff;display:grid;gap:10px}
.nb-prov-card{background:#F7F7F3}
.nb-card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.nb-card-head h2,.nb-card-head h3{margin:0;font-size:1.0625rem;line-height:1.4;overflow-wrap:anywhere}
.nb-card-head a,.nb-card-head a:visited{color:#143F2E;text-decoration:underline;display:inline-flex;align-items:center;min-height:44px}
.nb-badge{display:inline-flex;align-items:center;padding:2px 10px;border-radius:999px;background:#e8f0ea;color:#143F2E;font-size:.8125rem;font-weight:700}
.nb-badge.is-warn{background:#fef3c7;color:#92400e}
.nb-prov{margin:0;color:#143F2E;font-weight:700;font-size:.9375rem;line-height:1.6;overflow-wrap:anywhere}
.nb-species{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:6px}
.nb-species li{padding:4px 10px;border-radius:999px;background:#e8f0ea;color:#143F2E;font-size:.875rem;font-weight:600}
.nb-body{margin:0;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere}
.nb-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.nb-link,.nb-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143F2E;font-weight:700;text-decoration:underline}
.nb-form{display:grid;gap:14px}
.nb-field{display:grid;gap:6px}
.nb-field label{font-weight:700;font-size:.9375rem}
.nb-field small{color:#55615A;font-size:.875rem}
.nb-field input,.nb-field select,.nb-field textarea{box-sizing:border-box;width:100%;min-height:44px;padding:10px 12px;border:1px solid #8a948d;border-radius:12px;background:#fff;color:#17211B;font:inherit}
.nb-field textarea{min-height:110px;resize:vertical}
.nb-row2{display:grid;gap:12px;grid-template-columns:1fr}
.nb-check{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
.nb-check input{width:20px;height:20px;flex:none}
.nb-msg{margin:0;color:#b42318;font-weight:600;line-height:1.6}
.nb-msg:empty{display:none}
.nb-msg.is-ok{color:#143F2E}
.nb-danger{border-color:#b42318;color:#b42318;background:#fff}
.nb :focus-visible{outline:2px solid #143F2E;outline-offset:3px}
@media(min-width:640px){.nb-row2{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

function langPrefix(lang: NotebookLang): string {
  return lang === "ja" ? "/ja" : `/${lang}`;
}

function activeUserId(session: NotebookSessionLike): string | null {
  if (!session?.userId || session.banned) return null;
  return session.userId;
}

function isGlobalAdmin(session: NotebookSessionLike): boolean {
  if (!session?.userId || session.banned) return false;
  return isMunicipalWalkMapAdminRole({
    tokenHash: "",
    userId: session.userId,
    displayName: session.displayName ?? "",
    roleName: session.roleName ?? "",
    rankLabel: session.rankLabel ?? null,
    banned: false,
    expiresAt: "",
  });
}

function jstDateKey(iso?: string | null): string {
  const ms = iso ? Date.parse(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`) : Date.now();
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

function renderShell(options: {
  lang: NotebookLang;
  title: string;
  session: NotebookSessionLike;
  bodyHtml: string;
  pathname: string;
  activeNav: "events" | "library";
  status?: number;
}): Response {
  const authenticated = Boolean(activeUserId(options.session));
  const html = renderZukanCommonShell({
    lang: options.lang,
    title: options.title,
    activeNav: options.activeNav,
    authenticated,
    displayName: authenticated ? options.session?.displayName ?? null : null,
    bodyHtml: `<style>${ZUKAN_EVENT_CSS}${NOTEBOOK_CSS}</style>${options.bodyHtml}`,
    pathname: options.pathname,
  });
  return new Response(html, {
    status: options.status ?? 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": NO_STORE,
      "x-ikimon-cloudflare-native": "field-notebook-pages",
    },
  });
}

async function loadEventMeta(obsDb: ObsDb, eventId: string): Promise<EventMetaRow | null> {
  return obsDb
    .prepare(
      `SELECT session_id, title, organizer_user_id, field_id, started_at, ended_at
         FROM observation_event_sessions
        WHERE session_id = ?
        LIMIT 1`
    )
    .bind(eventId)
    .first<EventMetaRow>();
}

async function loadPlaceName(obsDb: ObsDb, placeId: string | null): Promise<string> {
  if (!placeId) return "";
  try {
    const place = await obsDb
      .prepare("SELECT canonical_name FROM places WHERE place_id = ? LIMIT 1")
      .bind(placeId)
      .first<{ canonical_name: string | null }>();
    if (place?.canonical_name?.trim()) return place.canonical_name.trim();
  } catch {}
  try {
    const field = await obsDb
      .prepare("SELECT name FROM user_observation_fields WHERE field_id = ? AND deleted_at IS NULL LIMIT 1")
      .bind(placeId)
      .first<{ name: string | null }>();
    if (field?.name?.trim()) return field.name.trim();
  } catch {}
  return "";
}

async function resolveViewerEventAccess(
  obsDb: ObsDb,
  session: NotebookSessionLike,
  event: EventMetaRow | null
): Promise<ViewerEventAccess> {
  const isAdmin = isGlobalAdmin(session);
  const userId = activeUserId(session);
  if (!userId || !event) {
    return { isAdmin, isOrganizer: false, isAcceptedHost: false, isMember: isAdmin };
  }
  let isOrganizer = event.organizer_user_id === userId;
  let isAcceptedGuide = false;
  try {
    const hostRows = await obsDb
      .prepare(
        `SELECT host_role
           FROM observation_event_hosts
          WHERE session_id = ? AND user_id = ? AND consent_status = 'accepted'`
      )
      .bind(event.session_id, userId)
      .all<{ host_role: string }>();
    for (const row of hostRows.results ?? []) {
      if (row.host_role === "organizer") isOrganizer = true;
      if (row.host_role === "guide") isAcceptedGuide = true;
    }
  } catch {}
  let isParticipant = false;
  try {
    const row = await obsDb
      .prepare(
        `SELECT status
           FROM observation_event_participants
          WHERE session_id = ? AND user_id = ?
          LIMIT 1`
      )
      .bind(event.session_id, userId)
      .first<{ status: string | null }>();
    const status = (row?.status ?? "").trim().toLowerCase();
    if (row && status !== "cancelled" && status !== "left") isParticipant = true;
  } catch {}
  const isAcceptedHost = isOrganizer || isAcceptedGuide;
  return {
    isAdmin,
    isOrganizer,
    isAcceptedHost,
    isMember: isParticipant || isAcceptedHost || isAdmin,
  };
}

function stateBadge(entry: FieldNotebookEntryView, en: boolean): string {
  if (entry.publicationState === "draft") {
    return `<span class="nb-badge is-warn">${en ? "Draft" : "下書き"}</span>`;
  }
  if (entry.visibilityScope === "private") {
    return `<span class="nb-badge is-warn">${en ? "Private" : "非公開"}</span>`;
  }
  if (entry.visibilityScope === "event_participants") {
    return `<span class="nb-badge">${en ? "Participants only" : "参加者のみ"}</span>`;
  }
  return "";
}

function formatObservedDateLabel(entry: Pick<FieldNotebookEntryView, "observedDate" | "datePrecision">, en: boolean): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.observedDate);
  if (!m) return entry.observedDate;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!en) {
    if (entry.datePrecision === "year") return `${year}年`;
    if (entry.datePrecision === "month") return `${year}年${month}月`;
    return `${year}年${month}月${day}日`;
  }
  if (entry.datePrecision === "year") return String(year);
  if (entry.datePrecision === "month") return `${year}-${String(month).padStart(2, "0")}`;
  return entry.observedDate;
}

export async function handleEventFieldNotebooksPage(
  eventId: string,
  lang: NotebookLang,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  coreDb?: CoreDb
): Promise<Response> {
  const apiRes = await handleEventFieldNotebooksList(
    new Request(`https://zukan.earth/api/v1/events/${encodeURIComponent(eventId)}/notebooks?lang=${encodeURIComponent(lang)}`),
    session,
    obsDb,
    eventId,
    coreDb
  );
  if (apiRes.status === 404) {
    return new Response("Not found", { status: 404, headers: { "cache-control": NO_STORE } });
  }
  const payload = (await apiRes.json().catch(() => null)) as
    | { ok?: boolean; count?: number; speciesCount?: number; entries?: FieldNotebookEntryView[] }
    | null;
  if (!apiRes.ok || !payload?.ok || !Array.isArray(payload.entries)) {
    return new Response("Unavailable", { status: 500, headers: { "cache-control": NO_STORE } });
  }

  const event = await loadEventMeta(obsDb, eventId);
  if (!event) {
    return new Response("Not found", { status: 404, headers: { "cache-control": NO_STORE } });
  }

  const access = await resolveViewerEventAccess(obsDb, session, event);
  const en = lang !== "ja";
  const t = (ja: string, e: string) => (en ? e : ja);
  const prefix = langPrefix(lang);
  const encEvent = encodeURIComponent(event.session_id);
  const timing = eventTiming({ startedAt: event.started_at, endedAt: event.ended_at }, en ? "en" : "ja");
  const entries = payload.entries;
  const count = payload.count ?? entries.length;
  const speciesCount = payload.speciesCount ?? 0;

  const summaryText = count > 0
    ? en
      ? `${event.title} · ${timing.dateLabel} · ${count} ${count === 1 ? "entry" : "entries"}${speciesCount > 0 ? ` · ${speciesCount} species` : ""}`
      : `${event.title} ・ ${timing.dateLabel} ・ 野帳 ${count}件${speciesCount > 0 ? ` ・ ${speciesCount}種` : ""}`
    : `${event.title}${en ? " · " : " ・ "}${timing.dateLabel}`;

  const addCta = access.isMember
    ? `<div class="nb-actions"><a class="ze-btn" data-notebook-add-link="1" href="${escapeHtml(`${prefix}/events/${encEvent}/notebooks/new`)}">${t("この日の野帳を足す", "Add a field notebook")}</a></div>`
    : "";

  const listHtml = entries.length > 0
    ? `<ul class="nb-list" data-notebook-list="1">${entries
        .map((entry) => {
          const detailHref = `${prefix}/notebooks/${encodeURIComponent(entry.entryId)}`;
          const badge = stateBadge(entry, en);
          const speciesHtml = entry.speciesList.length > 0
            ? `<ul class="nb-species" data-notebook-species="1">${entry.speciesList
                .map((sp) => `<li>${escapeHtml(sp)}</li>`)
                .join("")}</ul>`
            : "";
          const bodySnippet = entry.bodyText.length > 240 ? `${entry.bodyText.slice(0, 240)}…` : entry.bodyText;
          const bodyHtml = bodySnippet
            ? `<p class="nb-body" data-notebook-body="1">${escapeHtml(bodySnippet)}</p>`
            : "";
          return `<li><article class="nb-card" data-notebook-entry="${escapeHtml(entry.entryId)}">
            <div class="nb-card-head">
              <h3><a data-notebook-detail-link="1" href="${escapeHtml(detailHref)}">${escapeHtml(entry.notebookTitle)}</a></h3>
              ${badge}
            </div>
            <p class="nb-prov" data-notebook-provenance="1">${escapeHtml(entry.provenanceLine)}</p>
            ${speciesHtml}
            ${bodyHtml}
            <div class="nb-actions"><a class="nb-link" href="${escapeHtml(detailHref)}">${t("詳しく見る", "View details")}</a></div>
          </article></li>`;
        })
        .join("")}</ul>`
    : `<p class="ze-empty" data-notebook-empty="1">${t("この日の野帳記録はまだありません。", "No field notebook records for this day yet.")}</p>`;

  const bodyHtml = `<div class="ze nb" data-notebook-view="event-list">
    ${renderEventSubHead(t("野帳で残された記録", "Field notebook records"), `${prefix}/events/${encEvent}/preview`, t("行事ページへ戻る", "Back to event"))}
    <p class="nb-meta">${escapeHtml(summaryText)}</p>
    ${addCta}
    ${listHtml}
  </div>`;

  return renderShell({
    lang,
    title: en ? `${event.title} — Field notebook records` : `${event.title} — 野帳で残された記録`,
    session,
    bodyHtml,
    pathname: `${prefix}/events/${encEvent}/notebooks`,
    activeNav: "events",
  });
}

export async function handleFieldNotebookDetailPage(
  entryId: string,
  lang: NotebookLang,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  coreDb?: CoreDb
): Promise<Response> {
  const apiRes = await handleFieldNotebookGet(
    new Request(`https://zukan.earth/api/v1/notebooks/${encodeURIComponent(entryId)}?lang=${encodeURIComponent(lang)}`),
    session,
    obsDb,
    entryId,
    coreDb
  );
  if (!apiRes.ok) {
    return new Response("Not found", { status: 404, headers: { "cache-control": NO_STORE } });
  }
  const payload = (await apiRes.json().catch(() => null)) as { ok?: boolean; entry?: FieldNotebookEntryView } | null;
  if (!payload?.ok || !payload.entry) {
    return new Response("Not found", { status: 404, headers: { "cache-control": NO_STORE } });
  }

  const entry = payload.entry;
  const en = lang !== "ja";
  const t = (ja: string, e: string) => (en ? e : ja);
  const prefix = langPrefix(lang);
  const event = entry.eventSessionId ? await loadEventMeta(obsDb, entry.eventSessionId) : null;
  const placeName = (await loadPlaceName(obsDb, entry.placeId)) || entry.placeNameSnapshot;
  const access = await resolveViewerEventAccess(obsDb, session, event);
  const userId = activeUserId(session);
  const isOwner = Boolean(userId && entry.ownerUserId === userId);
  const canManage = isOwner || (Boolean(entry.eventSessionId) && access.isOrganizer) || access.isAdmin;
  const canPublishPublic = entry.eventSessionId
    ? access.isOrganizer || access.isAdmin || (isOwner && access.isAcceptedHost)
    : isOwner || access.isAdmin;

  const backHref = entry.eventSessionId
    ? `${prefix}/events/${encodeURIComponent(entry.eventSessionId)}/notebooks`
    : `${prefix}/library`;
  const backLabel = entry.eventSessionId
    ? t("野帳一覧へ戻る", "Back to notebook list")
    : t("ライブラリへ戻る", "Back to library");

  const facts: Array<[string, string]> = [
    [t("日付", "Date"), formatObservedDateLabel(entry, en)],
    [t("野帳", "Notebook"), entry.notebookTitle],
  ];
  if (entry.notebookPageRef) facts.push([t("ページ", "Page"), entry.notebookPageRef]);
  if (entry.recorderLabel) facts.push([t("記入者", "Recorder"), entry.recorderLabel]);
  if (entry.sourceRecordedOn) facts.push([t("記入日", "Recorded on"), entry.sourceRecordedOn]);
  if (entry.sourceProvenanceText) facts.push([t("補足", "Note"), entry.sourceProvenanceText]);
  if (entry.weatherNote) facts.push([t("天気", "Weather"), entry.weatherNote]);
  if (entry.participantCount !== null) {
    facts.push([t("参加人数", "Participants"), en ? String(entry.participantCount) : `${entry.participantCount}人`]);
  }

  const linkItems: string[] = [];
  if (entry.eventSessionId) {
    const encEv = encodeURIComponent(entry.eventSessionId);
    linkItems.push(
      `<a class="nb-link" data-notebook-event-link="1" href="${escapeHtml(`${prefix}/events/${encEv}/preview`)}">${escapeHtml(
        event?.title ? (en ? `Event: ${event.title}` : `行事：${event.title}`) : t("紐づく行事を見る", "View linked event")
      )}</a>`
    );
    linkItems.push(
      `<a class="nb-link" href="${escapeHtml(`${prefix}/events/${encEv}/notebooks`)}">${t("この行事の野帳一覧", "Event notebooks")}</a>`
    );
  }
  if (entry.placeId) {
    linkItems.push(
      `<a class="nb-link" data-notebook-place-link="1" href="${escapeHtml(`${prefix}/places/${encodeURIComponent(entry.placeId)}`)}">${escapeHtml(
        placeName ? (en ? `Place: ${placeName}` : `場所：${placeName}`) : t("場所ページを見る", "View place")
      )}</a>`
    );
  } else if (placeName) {
    linkItems.push(`<span class="nb-meta">${escapeHtml(en ? `Place: ${placeName}` : `場所：${placeName}`)}</span>`);
  }

  const linksHtml = linkItems.length > 0
    ? `<section class="nb-card" data-notebook-links="1"><div class="nb-actions">${linkItems.join("")}</div></section>`
    : "";

  const speciesHtml = entry.speciesList.length > 0
    ? `<section class="nb-card"><h2>${t("確認された生きもの", "Species noted")}</h2><ul class="nb-species" data-notebook-species="1">${entry.speciesList
        .map((sp) => `<li>${escapeHtml(sp)}</li>`)
        .join("")}</ul></section>`
    : "";

  const bodySectionHtml = entry.bodyText
    ? `<section class="nb-card"><h2>${t("メモ", "Notes")}</h2><p class="nb-body" data-notebook-body="1">${escapeHtml(entry.bodyText)}</p></section>`
    : "";

  let manageHtml = "";
  if (canManage) {
    const scopeOptions: Array<{ value: string; label: string }> = [
      { value: "draft:private", label: t("下書き（非公開）", "Draft (private)") },
    ];
    if (isOwner) {
      scopeOptions.push({ value: "published:private", label: t("確定（自分のみ）", "Saved (private)") });
    }
    if (entry.eventSessionId) {
      scopeOptions.push({ value: "published:event_participants", label: t("行事の参加者に公開", "Event participants") });
    }
    if (canPublishPublic) {
      scopeOptions.push({ value: "published:public", label: t("一般公開", "Public") });
    }
    const currentValue = `${entry.publicationState}:${entry.visibilityScope}`;
    const notices: string[] = [];
    if (entry.safetyGateStatus !== "pass") {
      notices.push(
        t(
          "希少種保護または安全確認の制限により、一般公開できません。",
          "Public visibility is restricted by the safety gate."
        )
      );
    }
    if (entry.piiCheckStatus === "flagged") {
      notices.push(
        t(
          "連絡先・個人情報に該当する表現があるため、非公開以外には公開できません。",
          "Personal contact details were detected; only private visibility is allowed."
        )
      );
    }
    const pubMessages = {
      saved: t("公開設定を更新しました。", "Updated visibility."),
      pii: t("連絡先・個人情報の可能性があるため公開できません。", "Cannot publish: personal information detected."),
      sensitive: t("希少種保護のため一般公開できません。", "Cannot publish publicly: sensitive species protection."),
      hold: t("安全確認の判定待ちのため一般公開できません。", "Cannot publish publicly: safety gate hold."),
      forbidden: t("この公開範囲に変更する権限がありません。", "You do not have permission for this visibility."),
      failed: t("公開設定を更新できませんでした。", "Could not update visibility."),
      confirmWithdraw: t("この野帳を取り下げますか？取り下げると一覧・詳細から非表示になります。", "Withdraw this notebook entry? It will be hidden immediately."),
      withdrawn: t("取り下げました。", "Withdrawn."),
      withdrawFailed: t("取り下げできませんでした。", "Could not withdraw."),
    };
    const encEntry = encodeURIComponent(entry.entryId);
    manageHtml = `<section class="nb-card" data-notebook-manage="1">
      <h2>${t("公開設定", "Visibility")}</h2>
      ${notices.map((n) => `<p class="nb-msg">${escapeHtml(n)}</p>`).join("")}
      <form class="nb-form" id="nb-pub-form" data-notebook-publication-form="1">
        <div class="nb-field">
          <label for="nb-scope">${t("公開範囲", "Scope")}</label>
          <select id="nb-scope" name="scope">${scopeOptions
            .map(
              (opt) =>
                `<option value="${escapeHtml(opt.value)}"${opt.value === currentValue ? " selected" : ""}>${escapeHtml(opt.label)}</option>`
            )
            .join("")}</select>
        </div>
        <div class="nb-actions">
          <button type="submit" class="ze-btn">${t("公開設定を保存", "Save visibility")}</button>
          <button type="button" class="ze-btn is-outline nb-danger" id="nb-withdraw-btn">${t("取り下げる", "Withdraw")}</button>
        </div>
        <p class="nb-msg" id="nb-pub-msg" role="status"></p>
      </form>
    </section>
    <script>(() => {
      const form = document.getElementById("nb-pub-form");
      const sel = document.getElementById("nb-scope");
      const msg = document.getElementById("nb-pub-msg");
      const withdrawBtn = document.getElementById("nb-withdraw-btn");
      const m = ${JSON.stringify(pubMessages)};
      const apiBase = ${JSON.stringify(`/api/v1/notebooks/${encEntry}`)};
      const backHref = ${JSON.stringify(backHref)};
      if (form) {
        form.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const btn = form.querySelector("button[type=submit]");
          const [publicationState, visibilityScope] = String(sel.value).split(":");
          btn.disabled = true;
          msg.className = "nb-msg";
          msg.textContent = "";
          try {
            const res = await fetch(apiBase + "/publication", {
              method: "PATCH",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ publicationState, visibilityScope })
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.ok) {
              msg.className = "nb-msg is-ok";
              msg.textContent = m.saved;
              location.reload();
              return;
            }
            const err = data?.error || "";
            if (err === "pii_detected_in_notebook") msg.textContent = m.pii;
            else if (err === "sensitive_species_public_blocked") msg.textContent = m.sensitive;
            else if (err === "safety_gate_hold") msg.textContent = m.hold;
            else if (res.status === 403) msg.textContent = m.forbidden;
            else msg.textContent = m.failed;
          } catch {
            msg.textContent = m.failed;
          } finally {
            btn.disabled = false;
          }
        });
      }
      if (withdrawBtn) {
        withdrawBtn.addEventListener("click", async () => {
          if (!confirm(m.confirmWithdraw)) return;
          withdrawBtn.disabled = true;
          msg.className = "nb-msg";
          msg.textContent = "";
          try {
            const res = await fetch(apiBase + "/withdraw", {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" }
            });
            if (res.ok) {
              msg.className = "nb-msg is-ok";
              msg.textContent = m.withdrawn;
              location.href = backHref;
              return;
            }
            msg.textContent = m.withdrawFailed;
          } catch {
            msg.textContent = m.withdrawFailed;
          } finally {
            withdrawBtn.disabled = false;
          }
        });
      }
    })();</script>`;
  }

  const badge = stateBadge(entry, en);
  const bodyHtml = `<div class="ze nb" data-notebook-view="detail" data-notebook-entry="${escapeHtml(entry.entryId)}">
    ${renderEventSubHead(entry.notebookTitle, backHref, backLabel)}
    <section class="nb-card nb-prov-card" data-notebook-provenance-card="1">
      <div class="nb-card-head">
        <h2>${t("出どころ", "Provenance")}</h2>
        ${badge}
      </div>
      <p class="nb-prov" data-notebook-provenance="1">${escapeHtml(entry.provenanceLine)}</p>
      <dl class="ze-facts">${facts
        .map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`)
        .join("")}</dl>
    </section>
    ${linksHtml}
    ${speciesHtml}
    ${bodySectionHtml}
    ${manageHtml}
  </div>`;

  return renderShell({
    lang,
    title: entry.notebookTitle,
    session,
    bodyHtml,
    pathname: `${prefix}/notebooks/${encodeURIComponent(entry.entryId)}`,
    activeNav: entry.eventSessionId ? "events" : "library",
  });
}

export async function handleFieldNotebookNewPage(
  eventId: string | null,
  lang: NotebookLang,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  requestUrl: URL
): Promise<Response> {
  const en = lang !== "ja";
  const t = (ja: string, e: string) => (en ? e : ja);
  const prefix = langPrefix(lang);

  let event: EventMetaRow | null = null;
  if (eventId) {
    event = await loadEventMeta(obsDb, eventId);
    if (!event) {
      return new Response("Not found", { status: 404, headers: { "cache-control": NO_STORE } });
    }
  }

  const pathname = event
    ? `${prefix}/events/${encodeURIComponent(event.session_id)}/notebooks/new`
    : `${prefix}/notebooks/new`;
  const backHref = event
    ? `${prefix}/events/${encodeURIComponent(event.session_id)}/notebooks`
    : `${prefix}/library`;
  const backLabel = event ? t("野帳一覧へ戻る", "Back to notebook list") : t("ライブラリへ戻る", "Back to library");
  const title = t("野帳を登録する", "Add a field notebook");

  const userId = activeUserId(session);
  if (!userId) {
    const loginHref = `${prefix}/login?redirect=${encodeURIComponent(pathname)}`;
    const bodyHtml = `<div class="ze nb" data-notebook-view="new" data-notebook-auth="required">
      ${renderEventSubHead(title, backHref, backLabel)}
      <section class="nb-card">
        <p class="nb-body">${t("野帳を登録するにはログインしてください。", "Log in to add a field notebook.")}</p>
        <a class="ze-btn" href="${escapeHtml(loginHref)}">${t("ログインする", "Log in")}</a>
      </section>
    </div>`;
    return renderShell({
      lang,
      title,
      session,
      bodyHtml,
      pathname,
      activeNav: event ? "events" : "library",
    });
  }

  const access = await resolveViewerEventAccess(obsDb, session, event);
  if (event && !access.isMember) {
    const bodyHtml = `<div class="ze nb" data-notebook-view="new" data-notebook-auth="forbidden">
      ${renderEventSubHead(title, `${prefix}/events/${encodeURIComponent(event.session_id)}/preview`, t("行事ページへ戻る", "Back to event"))}
      <section class="nb-card">
        <p class="nb-body">${t("この行事の主催者・参加者のみ野帳を登録できます。", "Only organizers and participants of this event can add a field notebook.")}</p>
        <a class="ze-btn is-outline" href="${escapeHtml(`${prefix}/events/${encodeURIComponent(event.session_id)}/preview`)}">${t("行事ページへ戻る", "Back to event")}</a>
      </section>
    </div>`;
    return renderShell({
      lang,
      title,
      session,
      bodyHtml,
      pathname,
      activeNav: "events",
      status: 403,
    });
  }

  const queryDate = requestUrl.searchParams.get("observedDate")?.trim() ?? "";
  const validQueryDate = /^\d{4}-\d{2}-\d{2}$/.test(queryDate) ? queryDate : "";
  const defaultDate = event ? jstDateKey(event.started_at) : validQueryDate || jstDateKey();
  const defaultPlaceId = event?.field_id ?? (requestUrl.searchParams.get("placeId")?.trim() || "");
  const defaultPlaceName = defaultPlaceId ? await loadPlaceName(obsDb, defaultPlaceId) : "";
  const defaultVisitHint = requestUrl.searchParams.get("visitHintKey")?.trim() || "";
  const defaultTitle = event
    ? en
      ? `${event.title} field notebook`
      : `${event.title}の野帳`
    : "";
  const canPublishPublic = event ? access.isAcceptedHost || access.isAdmin : true;

  const publishChoices: Array<{ value: string; label: string }> = [
    { value: "draft:private", label: t("下書きとして保存（非公開）", "Save as draft (private)") },
  ];
  if (event) {
    publishChoices.push({ value: "published:event_participants", label: t("保存して行事の参加者に公開", "Save and share with event participants") });
  }
  if (canPublishPublic) {
    publishChoices.push({ value: "published:public", label: t("保存して一般公開", "Save and publish publicly") });
  }

  const clientMessages = {
    contentRequired: t("確認された生きもの、またはメモ本文を入力してください。", "Enter at least one species or a note."),
    pii: t("連絡先・個人情報に該当する表現があります。修正してから公開してください。", "Personal contact information was detected. Edit before publishing."),
    sensitive: t("希少種が含まれるため一般公開できません。下書きとして保存しました。", "Public publishing is blocked for sensitive species. Saved as draft."),
    hold: t("安全確認の判定待ちのため一般公開できません。下書きとして保存しました。", "Public publishing is on hold by the safety gate. Saved as draft."),
    failed: t("保存できませんでした。入力内容を確認してください。", "Could not save. Please check your input."),
    publishFailed: t("下書きは保存しましたが、公開設定の反映に失敗しました。", "Saved as draft, but publishing failed."),
    openDraft: t("保存した下書きを開く", "Open saved draft"),
  };

  const bodyHtml = `<div class="ze nb" data-notebook-view="new">
    ${renderEventSubHead(title, backHref, backLabel)}
    ${event ? `<p class="nb-meta">${escapeHtml(event.title)}</p>` : ""}
    <form class="nb-form nb-card" id="nb-new-form" data-notebook-new-form="1">
      ${event ? `<input type="hidden" name="eventSessionId" value="${escapeHtml(event.session_id)}">` : ""}
      ${defaultPlaceId ? `<input type="hidden" name="placeId" value="${escapeHtml(defaultPlaceId)}">` : ""}
      ${defaultVisitHint ? `<input type="hidden" name="visitHintKey" value="${escapeHtml(defaultVisitHint)}">` : ""}
      <div class="nb-row2">
        <div class="nb-field">
          <label for="nb-date">${t("観察日（必須）", "Observed date (required)")}</label>
          <input id="nb-date" name="observedDate" type="date" required value="${escapeHtml(defaultDate)}">
        </div>
        <div class="nb-field">
          <label for="nb-precision">${t("日付の精度", "Date precision")}</label>
          <select id="nb-precision" name="datePrecision">
            <option value="day" selected>${t("年月日", "Day")}</option>
            <option value="month">${t("年月まで", "Month")}</option>
            <option value="year">${t("年のみ", "Year")}</option>
          </select>
        </div>
      </div>
      <div class="nb-field">
        <label for="nb-title">${t("野帳の名前（必須）", "Notebook title (required)")}</label>
        <input id="nb-title" name="notebookTitle" type="text" required maxlength="100" value="${escapeHtml(defaultTitle)}" placeholder="${t("例：春の観察会 野帳", "e.g. Spring walk notebook")}">
      </div>
      <div class="nb-row2">
        <div class="nb-field">
          <label for="nb-page-ref">${t("ページ・見開き", "Page reference")}</label>
          <input id="nb-page-ref" name="notebookPageRef" type="text" maxlength="40" placeholder="${t("例：p.12", "e.g. p.12")}">
        </div>
        <div class="nb-field">
          <label for="nb-recorder">${t("記入者名（任意）", "Recorder name (optional)")}</label>
          <input id="nb-recorder" name="recorderLabel" type="text" maxlength="40" placeholder="${t("空欄ならフィールドネーム", "Defaults to field name")}">
          <small>${t("本名・連絡先は記入しないでください。", "Do not enter real names or contact info.")}</small>
        </div>
      </div>
      <div class="nb-field">
        <label for="nb-provenance">${t("出どころの補足（任意）", "Provenance note (optional)")}</label>
        <input id="nb-provenance" name="sourceProvenanceText" type="text" maxlength="200">
      </div>
      <div class="nb-row2">
        <div class="nb-field">
          <label for="nb-place">${t("場所のメモ", "Place name")}</label>
          <input id="nb-place" name="placeNameSnapshot" type="text" maxlength="120" value="${escapeHtml(defaultPlaceName)}">
        </div>
        <div class="nb-field">
          <label for="nb-weather">${t("天気・環境", "Weather")}</label>
          <input id="nb-weather" name="weatherNote" type="text" maxlength="120">
        </div>
      </div>
      <div class="nb-field">
        <label for="nb-species">${t("確認された生きもの（1行に1種）", "Species observed (one per line)")}</label>
        <textarea id="nb-species" name="speciesList" placeholder="${t("アオサギ、ツバメ（改行で区切れます）", "Grey Heron, Barn Swallow (one per line)")}"></textarea>
      </div>
      <div class="nb-field">
        <label for="nb-body">${t("メモ本文", "Notes")}</label>
        <textarea id="nb-body" name="bodyText" maxlength="10000"></textarea>
      </div>
      <div class="nb-row2">
        <div class="nb-field">
          <label for="nb-participants">${t("参加人数（任意）", "Participants (optional)")}</label>
          <input id="nb-participants" name="participantCount" type="number" min="0" max="100000" inputmode="numeric">
        </div>
        <div class="nb-field">
          <label for="nb-initial-scope">${t("保存時の公開設定", "Visibility on save")}</label>
          <select id="nb-initial-scope" name="initialScope">${publishChoices
            .map((c) => `<option value="${escapeHtml(c.value)}">${escapeHtml(c.label)}</option>`)
            .join("")}</select>
        </div>
      </div>
      <label class="nb-check">
        <input type="checkbox" name="sensitiveSpeciesFlag" value="1">
        <span>${t("希少種を含むため一般公開しない", "Contains sensitive species (do not publish publicly)")}</span>
      </label>
      <p class="nb-msg" id="nb-new-msg" role="alert"></p>
      <div id="nb-draft-link-wrap" hidden><a class="nb-link" id="nb-draft-link" href="#">${t("保存した下書きを開く", "Open saved draft")}</a></div>
      <button type="submit" class="ze-btn" id="nb-submit-btn">${t("野帳を保存する", "Save notebook")}</button>
    </form>
  </div>
  <script>(() => {
    const form = document.getElementById("nb-new-form");
    const msg = document.getElementById("nb-new-msg");
    const btn = document.getElementById("nb-submit-btn");
    const draftWrap = document.getElementById("nb-draft-link-wrap");
    const draftLink = document.getElementById("nb-draft-link");
    const m = ${JSON.stringify(clientMessages)};
    const prefix = ${JSON.stringify(prefix)};
    if (!form) return;
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const rawSpecies = String(fd.get("speciesList") || "");
      const speciesList = rawSpecies.split(/[\\r\\n,、]+/).map((s) => s.trim()).filter(Boolean);
      const bodyText = String(fd.get("bodyText") || "").trim();
      if (speciesList.length === 0 && !bodyText) {
        msg.textContent = m.contentRequired;
        return;
      }
      const pRaw = String(fd.get("participantCount") || "").trim();
      const participantCount = pRaw === "" ? null : Number(pRaw);
      const payload = {
        observedDate: String(fd.get("observedDate") || "").trim(),
        datePrecision: String(fd.get("datePrecision") || "day"),
        notebookTitle: String(fd.get("notebookTitle") || "").trim(),
        notebookPageRef: String(fd.get("notebookPageRef") || "").trim(),
        recorderLabel: String(fd.get("recorderLabel") || "").trim(),
        sourceProvenanceText: String(fd.get("sourceProvenanceText") || "").trim(),
        placeNameSnapshot: String(fd.get("placeNameSnapshot") || "").trim(),
        weatherNote: String(fd.get("weatherNote") || "").trim(),
        speciesList,
        bodyText,
        participantCount: Number.isInteger(participantCount) ? participantCount : null,
        sensitiveSpeciesFlag: fd.get("sensitiveSpeciesFlag") === "1",
        intakeChannel: "manual_form",
      };
      const eventSessionId = String(fd.get("eventSessionId") || "").trim();
      if (eventSessionId) payload.eventSessionId = eventSessionId;
      const placeId = String(fd.get("placeId") || "").trim();
      if (placeId) payload.placeId = placeId;
      const visitHintKey = String(fd.get("visitHintKey") || "").trim();
      if (visitHintKey) payload.visitHintKey = visitHintKey;

      btn.disabled = true;
      msg.textContent = "";
      draftWrap.hidden = true;
      try {
        const res = await fetch("/api/v1/notebooks", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || !data.entry?.entryId) {
          msg.textContent = data?.error === "content_required" ? m.contentRequired : m.failed;
          return;
        }
        const entryId = data.entry.entryId;
        const detailHref = prefix + "/notebooks/" + encodeURIComponent(entryId);
        const scopeChoice = String(fd.get("initialScope") || "draft:private");
        if (scopeChoice !== "draft:private") {
          const [publicationState, visibilityScope] = scopeChoice.split(":");
          const pubRes = await fetch("/api/v1/notebooks/" + encodeURIComponent(entryId) + "/publication", {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ publicationState, visibilityScope })
          });
          const pubData = await pubRes.json().catch(() => null);
          if (!pubRes.ok || !pubData?.ok) {
            const err = pubData?.error || "";
            if (err === "pii_detected_in_notebook") msg.textContent = m.pii;
            else if (err === "sensitive_species_public_blocked") msg.textContent = m.sensitive;
            else if (err === "safety_gate_hold") msg.textContent = m.hold;
            else msg.textContent = m.publishFailed;
            draftLink.href = detailHref;
            draftLink.textContent = m.openDraft;
            draftWrap.hidden = false;
            return;
          }
        }
        location.href = detailHref;
      } catch {
        msg.textContent = m.failed;
      } finally {
        btn.disabled = false;
      }
    });
  })();</script>`;

  return renderShell({
    lang,
    title,
    session,
    bodyHtml,
    pathname,
    activeNav: event ? "events" : "library",
  });
}
