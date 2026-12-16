import { FACE_PRIVACY_CLIENT_SCRIPT } from "../../src/ui/facePrivacyScript";
import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import { isMunicipalWalkMapAdminRole } from "./core/shared";
import {
  handleEventFieldNotebooksList,
  handleFieldNotebookGet,
  NOTEBOOK_MAX_PAGE_BYTES,
  NOTEBOOK_MAX_PAGES_PER_ENTRY,
  type FieldNotebookEntryView,
  type FieldNotebookPageView,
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
.nb-period{display:grid;gap:12px;margin-top:22px}
.nb-period:first-child{margin-top:0}
.nb-period-title{margin:0;font-size:17px;font-weight:800;color:#17211b}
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
.nb-msg{margin:0;color:#a32920;font-weight:600;line-height:1.6}
.nb-msg:empty{display:none}
.nb-msg.is-ok{color:#143F2E}
.nb-danger{border-color:#a32920;color:#a32920;background:#fff}
.nb-thumbs{display:flex;flex-wrap:wrap;gap:8px}
.nb-thumb{display:inline-flex;align-items:center;justify-content:center;width:88px;height:88px;min-width:44px;min-height:44px;border:1px solid #dde2dc;border-radius:10px;overflow:hidden;background:#F7F7F3}
.nb-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.nb-gallery{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(180px,1fr))}
.nb-figure{margin:0;border:1px solid #dde2dc;border-radius:12px;overflow:hidden;background:#F7F7F3}
.nb-figure a{display:block;min-height:44px}
.nb-page-preview{width:100%;max-height:240px;object-fit:contain;display:block;background:#F7F7F3}
.nb-page-manage-list{margin:0;padding:0;list-style:none;display:grid;gap:14px}
.nb-page-item{padding:14px;border:1px solid #dde2dc;border-radius:12px;background:#fafbf9;display:grid;gap:10px}
.nb-page-badges{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.nb-badge.is-danger{background:#fee2e2;color:#991b1b}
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
    avatarUrl: authenticated && options.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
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

function pagePrivacyBadge(page: FieldNotebookPageView, en: boolean): string {
  switch (page.imagePrivacyStatus) {
    case "no_person_verified":
      return `<span class="nb-badge">${en ? "Verified (no person)" : "確認済（人物なし）"}</span>`;
    case "redacted_verified":
      return `<span class="nb-badge">${en ? "Verified (redacted)" : "確認済（マスク済）"}</span>`;
    case "flagged":
      return `<span class="nb-badge is-danger">${en ? "Flagged" : "要確認（検出あり）"}</span>`;
    case "withheld":
      return `<span class="nb-badge is-warn">${en ? "Withheld" : "非公開保留"}</span>`;
    default:
      return `<span class="nb-badge is-warn">${en ? "Pending check" : "プライバシー確認待ち"}</span>`;
  }
}

function pageConsentBadge(page: FieldNotebookPageView, en: boolean): string {
  return page.publicDisplayConsent
    ? `<span class="nb-badge">${en ? "Public display: allowed" : "公開面表示：許可"}</span>`
    : `<span class="nb-badge is-warn">${en ? "Private copy only" : "控えのみ（非公開）"}</span>`;
}

function renderClientFaceBlurHelper(): string {
  return `async function prepareScanFile(file, enableBlur) {
    if (!enableBlur || typeof createImageBitmap !== "function") return { blob: file, name: file.name || "scan.jpg", facePrivacy: "pending" };
    try {
      const api = window.ikimonFacePrivacy;
      if (!api || typeof api.redactCanvasFaces !== "function" || typeof api.summarizeFacePrivacy !== "function") {
        return { blob: file, name: file.name || "scan.jpg", facePrivacy: "pending" };
      }
      const bmp = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const maxEdge = 2048;
      const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height, 1));
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return { blob: file, name: file.name || "scan.jpg", facePrivacy: "pending" };
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const summary = api.summarizeFacePrivacy(await api.redactCanvasFaces(canvas, {}));
      if (summary.status !== "redacted") {
        return { blob: file, name: file.name || "scan.jpg", facePrivacy: summary.status || "pending" };
      }
      const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.88));
      if (!outBlob) return { blob: file, name: file.name || "scan.jpg", facePrivacy: "pending" };
      return { blob: outBlob, name: "scan-redacted.webp", facePrivacy: "redacted" };
    } catch {
      return { blob: file, name: file.name || "scan.jpg", facePrivacy: "pending" };
    }
  }`;
}

function notebookPeriodKey(entry: Pick<FieldNotebookEntryView, "observedDate" | "datePrecision">, forceYear = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.observedDate);
  if (!m || m[1] === undefined || m[2] === undefined) return entry.observedDate;
  return forceYear || entry.datePrecision === "year" ? m[1] : `${m[1]}-${m[2]}`;
}

function notebookPeriodLabel(entry: Pick<FieldNotebookEntryView, "observedDate" | "datePrecision"> | undefined, en: boolean, forceYear = false): string {
  if (!entry) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.observedDate);
  if (!m) return entry.observedDate;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const yearOnly = forceYear || entry.datePrecision === "year";
  if (en) return yearOnly ? String(year) : `${year}-${String(month).padStart(2, "0")}`;
  return yearOnly ? `${year}年` : `${year}年${month}月`;
}

function groupNotebookEntriesByPeriod<T extends Pick<FieldNotebookEntryView, "observedDate" | "datePrecision">>(entries: readonly T[], forceYear = false): Array<{ key: string; items: T[] }> {
  const groups: Array<{ key: string; items: T[] }> = [];
  for (const entry of entries) {
    const key = notebookPeriodKey(entry, forceYear);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(entry);
    else groups.push({ key, items: [entry] });
  }
  return groups;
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

  const renderEntryCard = (entry: FieldNotebookEntryView): string => {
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
    const publicPages = (entry.pages ?? []).filter((p) => p.publiclyDeliverable);
    const thumbsHtml = publicPages.length > 0
      ? `<div class="nb-thumbs" data-notebook-thumbnails="1">${publicPages
          .map(
            (p, idx) =>
              `<a class="nb-thumb" data-notebook-thumb-page="${escapeHtml(p.pageAssetId)}" href="${escapeHtml(detailHref)}"><img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(en ? `${entry.notebookTitle} scan ${idx + 1}` : `${entry.notebookTitle} スキャン画像 ${idx + 1}`)}" loading="lazy"></a>`
          )
          .join("")}</div>`
      : "";
    return `<li><article class="nb-card" data-notebook-entry="${escapeHtml(entry.entryId)}">
      <div class="nb-card-head">
        <h3><a data-notebook-detail-link="1" href="${escapeHtml(detailHref)}">${escapeHtml(entry.notebookTitle)}</a></h3>
        ${badge}
      </div>
      <p class="nb-prov" data-notebook-provenance="1">${escapeHtml(entry.provenanceLine)}</p>
      ${speciesHtml}
      ${thumbsHtml}
      ${bodyHtml}
      <div class="nb-actions"><a class="nb-link" href="${escapeHtml(detailHref)}">${t("詳しく見る", "View details")}</a></div>
    </article></li>`;
  };

  const listHtml = entries.length > 0
    ? `<div data-notebook-list="1">${groupNotebookEntriesByPeriod(entries)
        .map((group) => `<section class="nb-period" data-notebook-period="${escapeHtml(group.key)}"><h3 class="nb-period-title">${escapeHtml(notebookPeriodLabel(group.items[0], en))}</h3><ul class="nb-list">${group.items.map(renderEntryCard).join("")}</ul></section>`)
        .join("")}</div>`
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
  const payload = (await apiRes.json().catch(() => null)) as {
    ok?: boolean;
    entry?: FieldNotebookEntryView;
    viewerAccess?: { canManage?: boolean; canVisualVerify?: boolean };
  } | null;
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
  const canManage =
    payload.viewerAccess?.canManage ??
    (isOwner || (Boolean(entry.eventSessionId) && access.isOrganizer) || access.isAdmin);
  const canVisualVerify = payload.viewerAccess?.canVisualVerify ?? false;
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

  type NotebookObsLink = { linkId: string; observationId: string; linkKind: string; speciesName: string };
  let obsLinks: NotebookObsLink[] = [];
  try {
    const linkRows = await obsDb
      .prepare(
        `SELECT link_id, observation_id, link_kind, species_name
           FROM field_notebook_observation_links
          WHERE entry_id = ?
          ORDER BY created_at ASC, link_id ASC`
      )
      .bind(entry.entryId)
      .all<{ link_id: string; observation_id: string; link_kind: string; species_name: string }>();
    obsLinks = (linkRows.results ?? []).map((row) => ({
      linkId: row.link_id,
      observationId: row.observation_id,
      linkKind: row.link_kind,
      speciesName: row.species_name ?? "",
    }));
  } catch {
    obsLinks = [];
  }
  const obsNameById = new Map<string, string>();
  if (obsLinks.length > 0) {
    const ids = [...new Set(obsLinks.map((link) => link.observationId))];
    try {
      const nameRows = await obsDb
        .prepare(
          `SELECT observation_id, taxon_label FROM observations WHERE observation_id IN (${ids.map(() => "?").join(", ")})`
        )
        .bind(...ids)
        .all<{ observation_id: string; taxon_label: string | null }>();
      for (const row of nameRows.results ?? []) {
        if (row.taxon_label && row.taxon_label !== "未同定") obsNameById.set(row.observation_id, row.taxon_label);
      }
    } catch {
      // Names are decorative here; the species name on the link still renders.
    }
  }
  const obsLinkLabel = (link: NotebookObsLink): string =>
    link.speciesName || obsNameById.get(link.observationId) || t("名前のない記録", "Unnamed record");
  const obsLinkKindLabel = (kind: string): string =>
    kind === "promoted_observation" ? t("記録として起こした", "Raised as a record") : t("一緒に記録した", "Recorded together");
  const obsLinksHtml = obsLinks.length > 0
    ? `<section class="nb-card" data-notebook-obs-links="1"><h2>${t("結びつけた記録", "Linked records")}</h2><ul class="nb-list">${obsLinks
        .map(
          (link) =>
            `<li><a class="nb-link" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(link.observationId)}`)}">${escapeHtml(obsLinkLabel(link))}</a> <span class="nb-badge">${escapeHtml(obsLinkKindLabel(link.linkKind))}</span></li>`
        )
        .join("")}</ul></section>`
    : "";

  const speciesHtml = entry.speciesList.length > 0
    ? `<section class="nb-card"><h2>${t("確認された生きもの", "Species noted")}</h2><ul class="nb-species" data-notebook-species="1">${entry.speciesList
        .map((sp) => `<li>${escapeHtml(sp)}</li>`)
        .join("")}</ul></section>`
    : "";

  const bodySectionHtml = entry.bodyText
    ? `<section class="nb-card"><h2>${t("メモ", "Notes")}</h2><p class="nb-body" data-notebook-body="1">${escapeHtml(entry.bodyText)}</p></section>`
    : "";

  const allPages = entry.pages ?? [];
  const publicPages = allPages.filter((p) => p.publiclyDeliverable);
  const publicPagesHtml = publicPages.length > 0
    ? `<section class="nb-card" data-notebook-pages="1">
        <h2>${t("野帳のスキャン画像", "Notebook scan pages")}</h2>
        <div class="nb-gallery">${publicPages
          .map(
            (p, idx) =>
              `<figure class="nb-figure" data-notebook-page="${escapeHtml(p.pageAssetId)}"><a href="${escapeHtml(p.imageUrl)}" target="_blank" rel="noopener"><img class="nb-page-preview" src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(en ? `${entry.notebookTitle} scan ${idx + 1}` : `${entry.notebookTitle} スキャン画像 ${idx + 1}`)}" loading="lazy"></a></figure>`
          )
          .join("")}</div>
      </section>`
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
      imagePrivacy: t("公開表示が許可された画像に未確認のものがあります。先に画像のプライバシー確認を完了してください。", "Publicly consented scan images must pass privacy verification first."),
      forbidden: t("この公開範囲に変更する権限がありません。", "You do not have permission for this visibility."),
      failed: t("公開設定を更新できませんでした。", "Could not update visibility."),
      confirmWithdraw: t("この野帳を取り下げますか？取り下げると一覧・詳細から非表示になります。取り下げは元に戻せません。", "Withdraw this notebook entry? It will be hidden immediately. This cannot be undone."),
      withdrawn: t("取り下げました。", "Withdrawn."),
      withdrawFailed: t("取り下げできませんでした。", "Could not withdraw."),
      selectFile: t("画像ファイルを選んでください。", "Select an image file."),
      unsupportedType: t("JPEG / PNG / WebP の画像のみ添付できます。", "Only JPEG, PNG, or WebP images are supported."),
      fileTooLarge: t("1枚あたり 10MB 以下の画像を選んでください。", "Each image must be 10MB or smaller."),
      maxPages: t("1つの野帳に添付できる画像は最大 8 枚です。", "Up to 8 images can be attached per notebook."),
      uploading: t("位置情報・EXIFを除去してアップロードしています…", "Stripping EXIF/GPS and uploading..."),
      uploaded: t("スキャン画像を添付しました。", "Scan image attached."),
      uploadFailed: t("画像の添付に失敗しました。形式とサイズを確認してください。", "Could not attach image. Check format and size."),
      confirmChecksRequired: t("写り込み確認と公開権利確認の両方にチェックしてください。", "Check both privacy and rights confirmations."),
      verifying: t("プライバシー確認と公開用画像の生成を実行しています…", "Verifying privacy and generating WebP derivative..."),
      verified: t("プライバシー確認を保存しました。", "Privacy verification saved."),
      flagged: t("人物または個人情報の写り込みが検出されたため公開できません。", "Flagged for person or personal information; cannot publish."),
      screeningUnavailable: t("自動検査が現在利用できません。目視確認または時間をおいて再試行してください。", "Automatic screening is currently unavailable. Use visual verification or try again later."),
      verifyFailed: t("プライバシー確認に失敗しました。", "Privacy verification failed."),
      confirmRemovePage: t("このスキャン画像を野帳から削除しますか？削除は元に戻せません。", "Remove this scan image from the notebook? This cannot be undone."),
      removedPage: t("スキャン画像を削除しました。", "Scan image removed."),
      removePageFailed: t("スキャン画像を削除できませんでした。", "Could not remove scan image."),
    };
    const encEntry = encodeURIComponent(entry.entryId);
    const remainingSlots = Math.max(0, NOTEBOOK_MAX_PAGES_PER_ENTRY - allPages.length);
    const managePagesListHtml = allPages.length > 0
      ? `<ul class="nb-page-manage-list" data-notebook-manage-page-list="1">${allPages
          .map((p, idx) => {
            const pId = escapeHtml(p.pageAssetId);
            const visualControls = canVisualVerify
              ? `<div class="nb-field">
                  <label for="nb-status-${pId}">${t("確認区分", "Verification status")}</label>
                  <select id="nb-status-${pId}" name="status">
                    <option value="no_person_verified"${p.imagePrivacyStatus === "no_person_verified" ? " selected" : ""}>${t("人物・個人情報の写り込みなし", "No person or personal info")}</option>
                    <option value="redacted_verified"${p.imagePrivacyStatus === "redacted_verified" ? " selected" : ""}>${t("顔・個人情報をマスク済み", "Faces/personal info redacted")}</option>
                  </select>
                </div>
                <label class="nb-check">
                  <input type="checkbox" name="privacyConfirmed" value="1">
                  <span>${t("顔・人物・本名・連絡先の写り込みなし／マスク済みを確認", "Confirmed no unmasked people, real names, or contact info")}</span>
                </label>
                <label class="nb-check">
                  <input type="checkbox" name="rightsConfirmed" value="1">
                  <span>${t("このスキャン画像を公開する権利を確認", "Confirmed rights to display this scan")}</span>
                </label>`
              : "";
            return `<li class="nb-page-item" data-manage-page-asset="${pId}">
              <div class="nb-page-badges">
                <strong>${escapeHtml(en ? `Page ${idx + 1}` : `スキャン ${idx + 1}`)}</strong>
                ${pagePrivacyBadge(p, en)}
                ${pageConsentBadge(p, en)}
              </div>
              <a href="${escapeHtml(p.imageUrl)}" target="_blank" rel="noopener">
                <img class="nb-page-preview" src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(en ? `Scan preview ${idx + 1}` : `スキャンプレビュー ${idx + 1}`)}" loading="lazy">
              </a>
              <form class="nb-form nb-verify-form" data-notebook-privacy-verify-form="${pId}">
                <label class="nb-check">
                  <input type="checkbox" name="publicDisplayConsent" value="1"${p.publicDisplayConsent ? " checked" : ""}>
                  <span>${t("プライバシー確認通過後に公開面へ表示する", "Show on public pages after privacy verification")}</span>
                </label>
                ${visualControls}
                <div class="nb-actions">
                  ${canVisualVerify ? `<button type="button" class="ze-btn" data-verify-action="visual">${t("目視確認を保存", "Save visual verification")}</button>` : ""}
                  <button type="button" class="ze-btn is-outline" data-verify-action="auto">${t("自動プライバシー検査を実行", "Run automatic privacy check")}</button>
                  <button type="button" class="ze-btn is-outline nb-danger" data-remove-page="${pId}">${t("削除", "Remove")}</button>
                </div>
                <p class="nb-msg" data-page-msg="1" role="status"></p>
              </form>
            </li>`;
          })
          .join("")}</ul>`
      : `<p class="nb-meta" data-notebook-manage-pages-empty="1">${t("添付されたスキャン画像はまだありません。", "No scan images attached yet.")}</p>`;

    const uploadFormHtml = remainingSlots > 0
      ? `<form class="nb-form" id="nb-page-upload-form" data-notebook-page-upload-form="1">
          <div class="nb-field">
            <label for="nb-page-files">${t("スキャン画像を追加（JPEG / PNG / WebP）", "Add scan images (JPEG / PNG / WebP)")}</label>
            <input id="nb-page-files" name="file" type="file" accept="image/jpeg,image/png,image/webp" multiple>
            <small>${escapeHtml(en ? `Up to 10MB each · ${remainingSlots} of ${NOTEBOOK_MAX_PAGES_PER_ENTRY} slots remaining.` : `1枚 10MB まで ・ 残り ${remainingSlots} 枚（最大 ${NOTEBOOK_MAX_PAGES_PER_ENTRY} 枚）`)}</small>
          </div>
          <label class="nb-check">
            <input type="checkbox" id="nb-page-face-blur" checked>
            <span>${t("端末上で顔検出・ぼかしを試してから送信する", "Try on-device face blur before upload")}</span>
          </label>
          <div class="nb-actions">
            <button type="submit" class="ze-btn" id="nb-page-upload-btn">${t("スキャン画像を添付する", "Attach scan images")}</button>
          </div>
          <p class="nb-msg" id="nb-page-upload-msg" role="status"></p>
        </form>`
      : `<p class="nb-meta">${escapeHtml(en ? `Maximum of ${NOTEBOOK_MAX_PAGES_PER_ENTRY} scan images reached.` : `添付上限（最大 ${NOTEBOOK_MAX_PAGES_PER_ENTRY} 枚）に達しています。`)}</p>`;

    manageHtml = `<section class="nb-card" data-notebook-manage-pages="1">
      <h2>${t("スキャン画像の添付・プライバシー確認", "Scan pages & privacy check")}</h2>
      <p class="nb-meta">${t("アップロード時に位置情報・EXIFを自動で除去して非公開保存します。未確認の画像はテキストが公開中でも公開面には出ません。", "EXIF/GPS metadata is stripped on upload and stored privately. Unverified images are never shown publicly even when text is published.")}</p>
      ${managePagesListHtml}
      ${uploadFormHtml}
    </section>
    <section class="nb-card" data-notebook-manage="1">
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
    <script>window.ikimonFacePrivacyAssetBase = "/assets/face-privacy";</script>
    <script>${FACE_PRIVACY_CLIENT_SCRIPT}</script>
    <script>(() => {
      const form = document.getElementById("nb-pub-form");
      const sel = document.getElementById("nb-scope");
      const msg = document.getElementById("nb-pub-msg");
      const withdrawBtn = document.getElementById("nb-withdraw-btn");
      const uploadForm = document.getElementById("nb-page-upload-form");
      const fileInput = document.getElementById("nb-page-files");
      const blurToggle = document.getElementById("nb-page-face-blur");
      const uploadBtn = document.getElementById("nb-page-upload-btn");
      const uploadMsg = document.getElementById("nb-page-upload-msg");
      const m = ${JSON.stringify(pubMessages).replace(/</g, "\\u003c")};
      const apiBase = ${JSON.stringify(`/api/v1/notebooks/${encEntry}`).replace(/</g, "\\u003c")};
      const backHref = ${JSON.stringify(backHref).replace(/</g, "\\u003c")};
      const maxBytes = ${NOTEBOOK_MAX_PAGE_BYTES};
      const remainingSlots = ${remainingSlots};
      const allowedMimes = new Set(["image/jpeg", "image/png", "image/webp"]);
      ${renderClientFaceBlurHelper()}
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
            else if (err === "image_privacy_verification_required") msg.textContent = m.imagePrivacy;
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
      if (uploadForm && fileInput && uploadBtn && uploadMsg) {
        uploadForm.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const files = Array.from(fileInput.files || []);
          uploadMsg.className = "nb-msg";
          if (files.length === 0) { uploadMsg.textContent = m.selectFile; return; }
          if (files.length > remainingSlots) { uploadMsg.textContent = m.maxPages; return; }
          for (const f of files) {
            if (!allowedMimes.has((f.type || "").toLowerCase())) { uploadMsg.textContent = m.unsupportedType; return; }
            if (f.size <= 0 || f.size > maxBytes) { uploadMsg.textContent = m.fileTooLarge; return; }
          }
          uploadBtn.disabled = true;
          uploadMsg.textContent = m.uploading;
          try {
            const enableBlur = Boolean(blurToggle && blurToggle.checked);
            for (const f of files) {
              const prepared = await prepareScanFile(f, enableBlur);
              const body = new FormData();
              body.append("file", prepared.blob, prepared.name);
              const res = await fetch(apiBase + "/pages", {
                method: "POST",
                credentials: "same-origin",
                body
              });
              const data = await res.json().catch(() => null);
              if (!res.ok || !data?.ok) {
                const err = data?.error || "";
                if (err === "file_too_large") uploadMsg.textContent = m.fileTooLarge;
                else if (err === "max_pages_exceeded") uploadMsg.textContent = m.maxPages;
                else if (err === "unsupported_media_type") uploadMsg.textContent = m.unsupportedType;
                else uploadMsg.textContent = m.uploadFailed;
                return;
              }
            }
            uploadMsg.className = "nb-msg is-ok";
            uploadMsg.textContent = m.uploaded;
            location.reload();
          } catch {
            uploadMsg.textContent = m.uploadFailed;
          } finally {
            uploadBtn.disabled = false;
          }
        });
      }
      for (const vf of document.querySelectorAll("form.nb-verify-form")) {
        const pageId = vf.getAttribute("data-notebook-privacy-verify-form") || "";
        const pageMsg = vf.querySelector("[data-page-msg]");
        const buttons = vf.querySelectorAll("button");
        const setDisabled = (v) => buttons.forEach((b) => { b.disabled = v; });
        for (const actionBtn of vf.querySelectorAll("button[data-verify-action]")) {
          actionBtn.addEventListener("click", async () => {
            const mode = actionBtn.getAttribute("data-verify-action") || "auto";
            const consentEl = vf.querySelector("input[name=publicDisplayConsent]");
            const statusEl = vf.querySelector("select[name=status]");
            const privEl = vf.querySelector("input[name=privacyConfirmed]");
            const rightsEl = vf.querySelector("input[name=rightsConfirmed]");
            const payload = {
              mode,
              publicDisplayConsent: Boolean(consentEl && consentEl.checked),
            };
            if (statusEl && statusEl.value) payload.status = statusEl.value;
            if (mode === "visual") {
              payload.privacyConfirmed = Boolean(privEl && privEl.checked);
              payload.rightsConfirmed = Boolean(rightsEl && rightsEl.checked);
              if (!payload.privacyConfirmed || !payload.rightsConfirmed) {
                if (pageMsg) { pageMsg.className = "nb-msg"; pageMsg.textContent = m.confirmChecksRequired; }
                return;
              }
            }
            setDisabled(true);
            if (pageMsg) { pageMsg.className = "nb-msg"; pageMsg.textContent = m.verifying; }
            try {
              const res = await fetch(apiBase + "/pages/" + encodeURIComponent(pageId) + "/privacy-verify", {
                method: "POST",
                credentials: "same-origin",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload)
              });
              const data = await res.json().catch(() => null);
              if (res.ok && data?.ok) {
                if (pageMsg) { pageMsg.className = "nb-msg is-ok"; pageMsg.textContent = m.verified; }
                location.reload();
                return;
              }
              const err = data?.error || "";
              if (pageMsg) {
                if (err === "image_privacy_flagged") pageMsg.textContent = m.flagged;
                else if (err === "privacy_screening_unavailable") pageMsg.textContent = m.screeningUnavailable;
                else if (err === "rights_and_visual_privacy_confirmation_required") pageMsg.textContent = m.confirmChecksRequired;
                else pageMsg.textContent = m.verifyFailed;
              }
            } catch {
              if (pageMsg) pageMsg.textContent = m.verifyFailed;
            } finally {
              setDisabled(false);
            }
          });
        }
        const removeBtn = vf.querySelector("button[data-remove-page]");
        if (removeBtn) {
          removeBtn.addEventListener("click", async () => {
            if (!confirm(m.confirmRemovePage)) return;
            setDisabled(true);
            if (pageMsg) { pageMsg.className = "nb-msg"; pageMsg.textContent = ""; }
            try {
              const res = await fetch(apiBase + "/pages/" + encodeURIComponent(pageId), {
                method: "DELETE",
                credentials: "same-origin",
                headers: { "content-type": "application/json" }
              });
              if (res.ok) {
                if (pageMsg) { pageMsg.className = "nb-msg is-ok"; pageMsg.textContent = m.removedPage; }
                location.reload();
                return;
              }
              if (pageMsg) pageMsg.textContent = m.removePageFailed;
            } catch {
              if (pageMsg) pageMsg.textContent = m.removePageFailed;
            } finally {
              setDisabled(false);
            }
          });
        }
      }
    })();</script>`;
  }

  const canLink = isOwner || access.isOrganizer;
  let obsLinkManageHtml = "";
  if (canLink && userId) {
    const ownerIds = [...new Set([entry.ownerUserId, userId])];
    let candidates: Array<{ observationId: string; label: string }> = [];
    try {
      const linkedIds = new Set(obsLinks.map((link) => link.observationId));
      const candRows = await obsDb
        .prepare(
          `SELECT observation_id, taxon_label, substr(observed_at, 1, 10) AS day
             FROM observations
            WHERE owner_user_id IN (${ownerIds.map(() => "?").join(", ")})
            ORDER BY observed_at DESC
            LIMIT 50`
        )
        .bind(...ownerIds)
        .all<{ observation_id: string; taxon_label: string | null; day: string | null }>();
      candidates = (candRows.results ?? [])
        .filter((row) => !linkedIds.has(row.observation_id))
        .map((row) => ({
          observationId: row.observation_id,
          label: `${row.day ?? ""} ${row.taxon_label && row.taxon_label !== "未同定" ? row.taxon_label : t("名前のない記録", "Unnamed record")}`.trim(),
        }));
    } catch {
      candidates = [];
    }
    const linkMessages = {
      already: t("その記録はもう結びついています。", "That record is already linked."),
      notAllowed: t("その記録は結びつけられません。", "That record cannot be linked."),
      notFound: t("記録が見つかりませんでした。", "Record not found."),
      failed: t("結びつけられませんでした。", "Could not link the record."),
      unlinkFailed: t("外せませんでした。", "Could not remove the link."),
    };
    const rowsHtml = obsLinks.length > 0
      ? `<ul class="nb-list">${obsLinks
          .map(
            (link) =>
              `<li><span>${escapeHtml(obsLinkLabel(link))}</span> <span class="nb-badge">${escapeHtml(obsLinkKindLabel(link.linkKind))}</span> <button type="button" class="ze-btn is-outline" data-nb-unlink="${escapeHtml(link.linkId)}">${t("外す", "Remove")}</button></li>`
          )
          .join("")}</ul>`
      : "";
    const formHtml = candidates.length > 0
      ? `<form class="nb-form" id="nb-link-form">
          <div class="nb-field">
            <label for="nb-link-candidate">${t("記録", "Record")}</label>
            <select id="nb-link-candidate">${candidates
              .map((cand) => `<option value="${escapeHtml(cand.observationId)}">${escapeHtml(cand.label)}</option>`)
              .join("")}</select>
          </div>
          <label class="nb-check"><input type="radio" name="nb-link-kind" value="co_recorded_observation" checked><span>${t("一緒に記録した", "Recorded together")}</span></label>
          <label class="nb-check"><input type="radio" name="nb-link-kind" value="promoted_observation"><span>${t("記録として起こした", "Raised as a record")}</span></label>
          <div class="nb-actions"><button type="submit" class="ze-btn">${t("記録を結びつける", "Link record")}</button></div>
          <p class="nb-msg" id="nb-link-msg" role="status"></p>
        </form>`
      : `<p class="nb-meta">${t("結びつけられる記録がまだありません。", "No records available to link yet.")}</p>`;
    obsLinkManageHtml = `<section class="nb-card" data-notebook-obs-link-manage="1">
      <h2>${t("記録の結び付け", "Link records")}</h2>
      <p class="nb-meta">${t("結び付けを外しても、記録は消えません。", "Removing a link never deletes the record.")}</p>
      ${rowsHtml}
      ${formHtml}
    </section>
    <script>(() => {
      const m = ${JSON.stringify(linkMessages).replace(/</g, "\\u003c")};
      const apiBase = ${JSON.stringify(`/api/v1/notebooks/${encodeURIComponent(entry.entryId)}/observation-links`).replace(/</g, "\\u003c")};
      const msg = document.getElementById("nb-link-msg");
      const say = (text, ok) => { if (msg) { msg.className = ok ? "nb-msg is-ok" : "nb-msg"; msg.textContent = text; } };
      const failText = (status) => status === 409 ? m.already : status === 403 ? m.notAllowed : status === 404 ? m.notFound : m.failed;
      document.querySelectorAll("[data-nb-unlink]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            const res = await fetch(apiBase + "/" + encodeURIComponent(btn.getAttribute("data-nb-unlink")), { method: "DELETE", credentials: "same-origin" });
            if (res.ok) { location.reload(); return; }
            say(m.unlinkFailed, false);
          } catch { say(m.unlinkFailed, false); }
          btn.disabled = false;
        });
      });
      const form = document.getElementById("nb-link-form");
      if (form) {
        form.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const sel = document.getElementById("nb-link-candidate");
          const kind = form.querySelector("input[name=nb-link-kind]:checked");
          const btn = form.querySelector("button[type=submit]");
          if (btn) btn.disabled = true;
          try {
            const res = await fetch(apiBase, {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ observationId: sel.value, linkKind: kind ? kind.value : "co_recorded_observation" })
            });
            if (res.ok) { location.reload(); return; }
            say(failText(res.status), false);
          } catch { say(m.failed, false); }
          if (btn) btn.disabled = false;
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
    ${obsLinksHtml}
    ${speciesHtml}
    ${publicPagesHtml}
    ${bodySectionHtml}
    ${manageHtml}
    ${obsLinkManageHtml}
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
    contentRequired: t("確認された生きもの、メモ本文、またはスキャン画像のいずれかを入力してください。", "Enter at least one species, a note, or attach a scan image."),
    pii: t("連絡先・個人情報に該当する表現があります。修正してから公開してください。", "Personal contact information was detected. Edit before publishing."),
    sensitive: t("希少種が含まれるため一般公開できません。下書きとして保存しました。", "Public publishing is blocked for sensitive species. Saved as draft."),
    hold: t("安全確認の判定待ちのため一般公開できません。下書きとして保存しました。", "Public publishing is on hold by the safety gate. Saved as draft."),
    failed: t("保存できませんでした。入力内容を確認してください。", "Could not save. Please check your input."),
    publishFailed: t("下書きは保存しましたが、公開設定の反映に失敗しました。", "Saved as draft, but publishing failed."),
    tooManyFiles: t("添付できるスキャン画像は最大 8 枚です。", "Up to 8 scan images can be attached."),
    unsupportedType: t("JPEG / PNG / WebP の画像のみ添付できます。", "Only JPEG, PNG, or WebP images are supported."),
    fileTooLarge: t("1枚あたり 10MB 以下の画像を選んでください。", "Each image must be 10MB or smaller."),
    uploadFailed: t("下書きは保存しましたが、スキャン画像の添付に失敗しました。詳細画面から再試行してください。", "Saved as draft, but attaching scan images failed. Retry on the detail page."),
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
      <div class="nb-field" data-notebook-new-pages="1">
        <label for="nb-new-files">${t("野帳のスキャン画像（任意・最大8枚）", "Scan images (optional, up to 8)")}</label>
        <input id="nb-new-files" name="scanFiles" type="file" accept="image/jpeg,image/png,image/webp" multiple>
        <small>${t("JPEG / PNG / WebP、1枚10MBまで。位置情報・EXIFを除去して非公開保存し、詳細画面でプライバシー確認後に公開できます。", "JPEG / PNG / WebP, up to 10MB each. EXIF/GPS is stripped on upload and stored privately until verified on the detail page.")}</small>
        <label class="nb-check">
          <input type="checkbox" id="nb-new-face-blur" checked>
          <span>${t("端末上で顔検出・ぼかしを試してから送信する", "Try on-device face blur before upload")}</span>
        </label>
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
  <script>window.ikimonFacePrivacyAssetBase = "/assets/face-privacy";</script>
  <script>${FACE_PRIVACY_CLIENT_SCRIPT}</script>
  <script>(() => {
    const form = document.getElementById("nb-new-form");
    const msg = document.getElementById("nb-new-msg");
    const btn = document.getElementById("nb-submit-btn");
    const draftWrap = document.getElementById("nb-draft-link-wrap");
    const draftLink = document.getElementById("nb-draft-link");
    const fileInput = document.getElementById("nb-new-files");
    const blurToggle = document.getElementById("nb-new-face-blur");
    const m = ${JSON.stringify(clientMessages).replace(/</g, "\\u003c")};
    const prefix = ${JSON.stringify(prefix).replace(/</g, "\\u003c")};
    const maxPages = ${NOTEBOOK_MAX_PAGES_PER_ENTRY};
    const maxBytes = ${NOTEBOOK_MAX_PAGE_BYTES};
    const allowedMimes = new Set(["image/jpeg", "image/png", "image/webp"]);
    ${renderClientFaceBlurHelper()}
    if (!form) return;
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const rawSpecies = String(fd.get("speciesList") || "");
      const speciesList = rawSpecies.split(/[\\r\\n,、]+/).map((s) => s.trim()).filter(Boolean);
      const bodyText = String(fd.get("bodyText") || "").trim();
      const files = Array.from((fileInput && fileInput.files) || []);
      if (speciesList.length === 0 && !bodyText && files.length === 0) {
        msg.textContent = m.contentRequired;
        return;
      }
      if (files.length > maxPages) {
        msg.textContent = m.tooManyFiles;
        return;
      }
      for (const f of files) {
        if (!allowedMimes.has((f.type || "").toLowerCase())) { msg.textContent = m.unsupportedType; return; }
        if (f.size <= 0 || f.size > maxBytes) { msg.textContent = m.fileTooLarge; return; }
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
        intakeChannel: files.length > 0 ? "scan_upload" : "manual_form",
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
        if (files.length > 0) {
          const enableBlur = Boolean(blurToggle && blurToggle.checked);
          for (const f of files) {
            const prepared = await prepareScanFile(f, enableBlur);
            const uploadBody = new FormData();
            uploadBody.append("file", prepared.blob, prepared.name);
            const upRes = await fetch("/api/v1/notebooks/" + encodeURIComponent(entryId) + "/pages", {
              method: "POST",
              credentials: "same-origin",
              body: uploadBody
            });
            const upData = await upRes.json().catch(() => null);
            if (!upRes.ok || !upData?.ok) {
              msg.textContent = m.uploadFailed;
              draftLink.href = detailHref;
              draftLink.textContent = m.openDraft;
              draftWrap.hidden = false;
              return;
            }
          }
        }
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

export function renderPlaceFieldNotebookTimelineHtml(entries: readonly FieldNotebookEntryView[], lang: NotebookLang): string {
  if (!entries || entries.length === 0) return "";
  const en = lang !== "ja";
  const prefix = langPrefix(lang);
  const heading = en ? "Field notebooks for this place" : "野帳で残された記録（場所×年）";
  return `<section class="pnb-timeline" data-place-notebook-timeline="1" aria-labelledby="pnb-heading">
    <style>
      .pnb-timeline{margin-top:24px;padding:18px;border:1px solid #d7dfd8;border-radius:16px;background:#fff;display:grid;gap:14px}
      .pnb-timeline h2{margin:0;font-size:1.2rem}
      .pnb-year{display:grid;gap:8px}
      .pnb-year-title{margin:2px 0 0;font-size:1rem;color:#17211b}
      .pnb-item{display:grid;gap:6px;padding:12px;border-radius:12px;background:#f7faf7;border:1px solid #e1e9e2;color:inherit;text-decoration:none}
    </style>
    <h2 id="pnb-heading">${escapeHtml(heading)}</h2>
    ${groupNotebookEntriesByPeriod(entries, true)
      .map((group) => `<section class="pnb-year" data-notebook-period="${escapeHtml(group.key)}"><h3 class="pnb-year-title">${escapeHtml(notebookPeriodLabel(group.items[0], en, true))}</h3>${group.items
        .map(
          (entry) => `<a class="pnb-item" data-place-notebook-entry="${escapeHtml(entry.entryId)}" href="${escapeHtml(`${prefix}/notebooks/${encodeURIComponent(entry.entryId)}`)}">
        <strong>${escapeHtml(formatObservedDateLabel(entry, en))} · ${escapeHtml(entry.notebookTitle)}</strong>
        <small data-notebook-provenance="1">${escapeHtml(entry.provenanceLine)}</small>
        ${entry.speciesList.length > 0 ? `<div>${escapeHtml(en ? `Species: ${entry.speciesList.join(", ")}` : `生きもの: ${entry.speciesList.join("、")}`)}</div>` : ""}
      </a>`
        )
        .join("")}</section>`)
      .join("")}
  </section>`;
}
