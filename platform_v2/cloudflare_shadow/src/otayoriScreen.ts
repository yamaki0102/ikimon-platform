import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import {
  OTAYORI_STATUS_LABELS as LEGACY_OTAYORI_STATUS_LABELS,
  sanitizeOtayoriPagePath,
  type OtayoriLetterRow,
} from "./otayori";
import {
  OTAYORI_INBOX_STATUS_LABELS,
  OTAYORI_SCREEN_NAME_MAX_LENGTH,
  OTAYORI_USER_BODY_MAX_LENGTH,
  isOtayoriInboxStatus,
  type OtayoriInboxStatus,
  type OtayoriMessageRow,
  type OtayoriMessageView,
  type OtayoriThreadRow,
  type OtayoriUserThreadView,
} from "./otayoriInbox";
import { ZUKAN_SHELL_CSS, renderZukanChrome } from "./zukanShellChrome";

export type OtayoriScreenLang = "ja" | "en" | "es" | "pt-br";
export type OtayoriScreenView = "send" | "list" | "detail";

export interface OtayoriFromContext {
  path: string;
  kind: "place" | "page";
  label: string;
  suggestedScreenName: string;
  placeName: string | null;
}

export interface OtayoriThreadDetailView extends OtayoriUserThreadView {
  messages: OtayoriMessageView[];
}

export interface OtayoriScreenRenderInput {
  lang: OtayoriScreenLang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  fromContext: OtayoriFromContext | null;
  initialView: OtayoriScreenView;
  threads: OtayoriUserThreadView[];
  selectedThread: OtayoriThreadDetailView | null;
  selectedThreadNotFound?: boolean;
  legacyLetters?: OtayoriLetterRow[];
  legacyNotice?: "sent" | "deleted" | "empty" | null;
  nonce?: string;
}

const e = escapeHtml;

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function langPrefix(lang: OtayoriScreenLang): string {
  return lang === "ja" ? "/ja" : `/${lang}`;
}

export function formatOtayoriTimestamp(iso: string | null | undefined, lang: OtayoriScreenLang = "ja"): string {
  const ms = Date.parse(iso ?? "");
  if (!Number.isFinite(ms)) return "";
  const isEn = lang !== "ja";
  if (isEn) {
    return new Intl.DateTimeFormat("en", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Tokyo",
    }).format(new Date(ms));
  }
  const parts = new Intl.DateTimeFormat("ja", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Tokyo",
  }).formatToParts(new Date(ms));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}年${part("month")}月${part("day")}日 ${part("hour")}:${part("minute")}`;
}

export function otayoriStatusLabel(status: string): string {
  return isOtayoriInboxStatus(status) ? OTAYORI_INBOX_STATUS_LABELS[status] : status;
}

export function findDeclineReasonMessage(thread: OtayoriThreadDetailView): OtayoriMessageView | null {
  if (thread.status !== "declined") return null;
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    const msg = thread.messages[i];
    if (msg && msg.authorKind === "staff" && msg.body.trim().length > 0) {
      return msg;
    }
  }
  return null;
}

export function otayoriErrorMessage(
  status: number,
  errorCode: string | null | undefined,
  lang: OtayoriScreenLang = "ja",
  context: "send" | "reply" | "load" | "delete" = "send",
): string {
  const isEn = lang !== "ja";
  const code = typeof errorCode === "string" ? errorCode.trim() : "";
  if (status === 401 || code === "login_required") {
    return isEn
      ? "Sign in is required. Please sign in and try again."
      : "ログインが必要です。ログインしてからもう一度お試しください。";
  }
  if (status === 400 && code === "invalid_body") {
    return isEn
      ? `Please enter a message (up to ${OTAYORI_USER_BODY_MAX_LENGTH} characters).`
      : `内容を入力してください（${OTAYORI_USER_BODY_MAX_LENGTH}文字以内）。`;
  }
  if (status === 400 && code === "invalid_field") {
    return isEn
      ? "Please check the fields. An unsupported item was included."
      : "入力項目を確認してください。送れない項目が含まれています。";
  }
  if (status === 400 && (code === "invalid_json" || code === "invalid_request" || code === "invalid_thread_id")) {
    return isEn
      ? "The request could not be read. Please try again."
      : "送信内容を読み取れませんでした。もう一度お試しください。";
  }
  if (status === 403 && code === "same_origin_required") {
    return isEn
      ? "Please reload the page and try again."
      : "ページを開き直してからもう一度お試しください。";
  }
  if (status === 403 || code === "forbidden") {
    return isEn
      ? "You do not have permission to access this thread."
      : "このおたよりを操作する権限がありません。";
  }
  if (status === 404 || code === "not_found") {
    return isEn
      ? "That letter thread could not be found."
      : "指定されたおたよりが見つかりませんでした。";
  }
  if (status === 429 || code === "rate_limited") {
    return isEn
      ? "Too many letters were sent in a short time. Please wait a while before sending again."
      : "短時間に続けて送られています。しばらく時間をおいてからお試しください。";
  }
  if (context === "load") {
    return isEn
      ? "Could not load your letters. Please try again."
      : "読み込みできませんでした。もう一度お試しください。";
  }
  if (context === "delete") {
    return isEn
      ? "Could not delete this letter. Please try again."
      : "削除できませんでした。もう一度お試しください。";
  }
  return isEn
    ? "Could not send your letter. Please check your connection and try again."
    : "送信できませんでした。通信状態を確認して、もう一度お試しください。";
}

async function lookupPublicPlaceName(obsDb: Env["OBS_DB"] | undefined, placeId: string): Promise<string | null> {
  if (!obsDb || !placeId || placeId.length > 128) return null;
  const place = await obsDb
    .prepare(
      `SELECT canonical_name, public_profile_status, superseded_by_place_id
         FROM places
        WHERE place_id = ?
        LIMIT 1`,
    )
    .bind(placeId)
    .first<{
      canonical_name: string | null;
      public_profile_status: string | null;
      superseded_by_place_id: string | null;
    }>()
    .catch(() => null);
  if (!place || !place.canonical_name || place.superseded_by_place_id || place.public_profile_status === "private") {
    return null;
  }
  const policy = await obsDb
    .prepare(
      `SELECT place_visibility
         FROM place_policies
        WHERE place_id = ? AND valid_to IS NULL
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(placeId)
    .first<{ place_visibility: string | null }>()
    .catch(() => null);
  if (policy && policy.place_visibility !== "public") {
    return null;
  }
  const trimmed = place.canonical_name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return trimmed || null;
}

export async function resolveOtayoriFromContext(
  rawFrom: string | null | undefined,
  obsDb: Env["OBS_DB"] | undefined,
  lang: OtayoriScreenLang = "ja",
): Promise<OtayoriFromContext | null> {
  if (typeof rawFrom !== "string" || rawFrom.trim().length === 0) return null;
  const trimmedRaw = rawFrom.trim();
  const sanitized = sanitizeOtayoriPagePath(trimmedRaw);
  if (sanitized === "/" && !/^\/(?:[?#].*)?$/.test(trimmedRaw) && !/^https?:\/\/[^/]+\/?(?:[?#].*)?$/i.test(trimmedRaw)) {
    return null;
  }
  const stripped = sanitized.replace(/^\/(ja|en|es|pt-br)(?=\/|$)/, "") || "/";
  if (stripped === "/otayori" || /^\/otayori\//.test(stripped)) {
    return null;
  }

  const isEn = lang !== "ja";
  const placeMatch = stripped.match(/^\/places\/([^/]+)(?:\/.*)?$/);
  if (placeMatch?.[1]) {
    let placeId = "";
    try {
      placeId = decodeURIComponent(placeMatch[1]).trim();
    } catch {
      placeId = "";
    }
    const placeName = placeId ? await lookupPublicPlaceName(obsDb, placeId) : null;
    const label = placeName
      ? (isEn ? `Place: ${placeName}` : `${placeName}（場所ページ）`)
      : (isEn ? "Place page" : "場所ページ");
    const suggestedScreenName = (
      placeName
        ? (isEn ? `Place: ${placeName}` : `${placeName}（場所ページ）`)
        : (isEn ? `Place (${placeId || sanitized})` : `場所ページ（${placeId || sanitized}）`)
    ).slice(0, OTAYORI_SCREEN_NAME_MAX_LENGTH);
    return {
      path: sanitized,
      kind: "place",
      label,
      suggestedScreenName,
      placeName,
    };
  }

  const knownPages: Array<[RegExp, string, string]> = [
    [/^\/$/, "トップ", "Home"],
    [/^\/library(?:\/|$)/, "ライブラリ", "Library"],
    [/^\/profile(?:\/|$)/, "自分", "Me"],
    [/^\/community\/events(?:\/|$)/, "イベント", "Events"],
    [/^\/regions(?:\/|$)/, "地域", "Regions"],
    [/^\/map\/filters(?:\/|$)/, "地図の絞り込み", "Map filters"],
    [/^\/map(?:\/|$)/, "場所・地図", "Places & Map"],
    [/^\/(?:records|observations)(?:\/|$)/, "記録", "Records"],
  ];
  for (const [pattern, jaLabel, enLabel] of knownPages) {
    if (pattern.test(stripped)) {
      const label = isEn ? enLabel : jaLabel;
      return {
        path: sanitized,
        kind: "page",
        label,
        suggestedScreenName: label.slice(0, OTAYORI_SCREEN_NAME_MAX_LENGTH),
        placeName: null,
      };
    }
  }

  return {
    path: sanitized,
    kind: "page",
    label: sanitized,
    suggestedScreenName: sanitized.slice(0, OTAYORI_SCREEN_NAME_MAX_LENGTH),
    placeName: null,
  };
}

function toThreadView(row: OtayoriThreadRow): OtayoriUserThreadView {
  return {
    threadId: row.thread_id,
    status: row.status,
    statusLabel: otayoriStatusLabel(row.status),
    screenName: row.screen_name ?? null,
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
  };
}

function toMessageView(row: OtayoriMessageRow): OtayoriMessageView {
  return {
    messageId: row.message_id,
    authorKind: row.author_kind,
    body: row.body,
    createdAt: row.created_at,
  };
}

export async function loadOtayoriScreenData(input: {
  env: Env;
  url: URL;
  lang: OtayoriScreenLang;
  session: { userId: string; displayName?: string | null; hasAvatar?: boolean; banned?: boolean } | null;
}): Promise<OtayoriScreenRenderInput> {
  const authenticated = Boolean(input.session?.userId && !input.session.banned);
  const fromContext = await resolveOtayoriFromContext(input.url.searchParams.get("from"), input.env.OBS_DB, input.lang);
  const rawThreadId = (input.url.searchParams.get("thread") ?? "").trim();
  const rawView = (input.url.searchParams.get("view") ?? "").trim();

  const sentFlag = input.url.searchParams.get("sent") === "1";
  const deletedFlag = input.url.searchParams.get("deleted") === "1";
  const errorParam = input.url.searchParams.get("error");
  const legacyNotice: "sent" | "deleted" | "empty" | null = sentFlag
    ? "sent"
    : deletedFlag
      ? "deleted"
      : errorParam === "empty"
        ? "empty"
        : null;

  let threads: OtayoriUserThreadView[] = [];
  let selectedThread: OtayoriThreadDetailView | null = null;
  let selectedThreadNotFound = false;
  let legacyLetters: OtayoriLetterRow[] = [];

  if (authenticated && input.session) {
    const userId = input.session.userId;
    const [threadRowsRes, legacyRowsRes] = await Promise.all([
      input.env.CORE_DB
        .prepare(
          `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
             FROM otayori_threads
            WHERE user_id = ?
            ORDER BY last_activity_at DESC, created_at DESC
            LIMIT 50`,
        )
        .bind(userId)
        .all<OtayoriThreadRow>()
        .catch(() => ({ results: [] as OtayoriThreadRow[] })),
      input.env.CORE_DB
        .prepare(
          `SELECT letter_id, user_id, sender_name, body, page_path, status, reply_text, replied_at, created_at, updated_at
             FROM zukan_otayori_letters
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 50`,
        )
        .bind(userId)
        .all<OtayoriLetterRow>()
        .catch(() => ({ results: [] as OtayoriLetterRow[] })),
    ]);

    threads = (threadRowsRes.results ?? []).map(toThreadView);
    legacyLetters = legacyRowsRes.results ?? [];

    if (rawThreadId) {
      const threadRow = await input.env.CORE_DB
        .prepare(
          `SELECT thread_id, user_id, status, screen_name, created_at, updated_at, last_activity_at
             FROM otayori_threads
            WHERE thread_id = ? AND user_id = ?
            LIMIT 1`,
        )
        .bind(rawThreadId, userId)
        .first<OtayoriThreadRow>()
        .catch(() => null);

      if (threadRow) {
        const msgRes = await input.env.CORE_DB
          .prepare(
            `SELECT message_id, thread_id, author_kind, body, created_at
               FROM otayori_messages
              WHERE thread_id = ?
              ORDER BY created_at ASC, message_id ASC`,
          )
          .bind(rawThreadId)
          .all<OtayoriMessageRow>()
          .catch(() => ({ results: [] as OtayoriMessageRow[] }));
        selectedThread = {
          ...toThreadView(threadRow),
          messages: (msgRes.results ?? []).map(toMessageView),
        };
      } else {
        selectedThreadNotFound = true;
      }
    }
  }

  let initialView: OtayoriScreenView = "send";
  if (authenticated) {
    if (rawThreadId && (selectedThread || selectedThreadNotFound)) {
      initialView = "detail";
    } else if (rawView === "list") {
      initialView = "list";
    } else if (rawView === "send" || fromContext) {
      initialView = "send";
    } else {
      initialView = "send";
    }
  }

  return {
    lang: input.lang,
    authenticated,
    displayName: authenticated ? (input.session?.displayName ?? null) : null,
    avatarUrl: authenticated && input.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    fromContext,
    initialView,
    threads,
    selectedThread,
    selectedThreadNotFound,
    legacyLetters,
    legacyNotice,
  };
}

export const OTAYORI_SCREEN_STYLES = `
:root{color-scheme:light}
.ot-page{width:100%;max-width:760px;margin:0 auto;padding:8px 0 40px;display:grid;gap:20px;color:#17211B;background:#FFFFFF}
.ot-page,.ot-page *{box-sizing:border-box}
.ot-page>*{min-width:0}
.ot-head{display:grid;gap:6px}
.ot-head h1{margin:0;font-size:28px;line-height:1.35;font-weight:700;color:#17211B}
.ot-lead{margin:0;font-size:16px;line-height:1.7;color:#55615A}
.ot-tabs{display:flex;gap:8px;border-bottom:1px solid #DDE2DC;padding-bottom:10px;flex-wrap:wrap}
.ot-tab{min-height:44px;padding:10px 18px;border:1.5px solid #68746C;border-radius:8px;background:#FFFFFF;color:#17211B;font:inherit;font-size:16px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;text-decoration:none}
.ot-tab:hover{background:#F7F7F3;border-color:#143F2E}
.ot-tab[aria-selected="true"]{background:#143F2E;border-color:#143F2E;color:#FFFFFF}
.ot-tab[aria-selected="true"]:hover{background:#0F3023;border-color:#0F3023}
.ot-panel{background:#FFFFFF;border:1px solid #DDE2DC;border-radius:8px;padding:20px;display:grid;gap:16px;min-width:0}
.ot-panel[hidden]{display:none}
.ot-panel h2{margin:0;font-size:20px;line-height:1.4;font-weight:700;color:#17211B}
.ot-from-box{background:#F7F7F3;border:1px solid #DDE2DC;border-left:4px solid #143F2E;border-radius:8px;padding:14px 16px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.ot-from-meta{display:grid;gap:2px;min-width:0}
.ot-from-k{font-size:14px;font-weight:700;color:#55615A}
.ot-from-v{font-size:16px;font-weight:700;color:#17211B;overflow-wrap:anywhere}
.ot-from-back,.ot-from-back:visited{min-height:44px;padding:8px 0;display:inline-flex;align-items:center;color:#143F2E;font-size:14px;font-weight:700;text-decoration:underline;text-underline-offset:3px;border-radius:4px}
.ot-guest-card{background:#F7F7F3;border:1px solid #DDE2DC;border-radius:8px;padding:22px 20px;display:grid;gap:14px}
.ot-guest-card h2{margin:0;font-size:20px;line-height:1.4;color:#17211B}
.ot-guest-card p{margin:0;font-size:16px;line-height:1.7;color:#17211B}
.ot-form{display:grid;gap:16px}
.ot-field{display:grid;gap:6px;min-width:0}
.ot-label{font-size:16px;font-weight:700;color:#17211B;line-height:1.45}
.ot-req{font-size:14px;font-weight:700;color:#B42318;margin-left:6px}
.ot-opt{font-size:14px;font-weight:400;color:#55615A;margin-left:6px}
.ot-hint{margin:0;font-size:14px;line-height:1.6;color:#55615A}
.ot-input,.ot-textarea{width:100%;padding:12px 14px;border:1.5px solid #68746C;border-radius:4px;background:#FFFFFF;color:#17211B;font:inherit;font-size:16px;line-height:1.65;min-height:48px}
.ot-textarea{min-height:132px;resize:vertical}
.ot-textarea.is-compact{min-height:96px}
.ot-input::placeholder,.ot-textarea::placeholder{color:#55615A;opacity:1}
.ot-field-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.ot-counter{font-size:14px;color:#55615A;margin-left:auto}
.ot-counter.is-over{color:#B42318;font-weight:700}
.ot-btn-primary,.ot-btn-primary:visited{min-height:48px;padding:12px 22px;border:0;border-radius:4px;background:#143F2E;color:#FFFFFF;font:inherit;font-size:16px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;justify-self:start}
.ot-btn-primary:hover{background:#0F3023}
.ot-btn-primary:active{background:#0A241A}
.ot-btn-primary:disabled{opacity:.6;cursor:wait}
.ot-btn-secondary,.ot-btn-secondary:visited{min-height:44px;padding:10px 18px;border:1.5px solid #143F2E;border-radius:4px;background:#FFFFFF;color:#143F2E;font:inherit;font-size:16px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;text-decoration:none;justify-self:start}
.ot-btn-secondary:hover{background:#F7F7F3}
.ot-btn-danger{min-height:44px;padding:10px 16px;border:1.5px solid #B42318;border-radius:4px;background:#FFFFFF;color:#B42318;font:inherit;font-size:14px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;justify-self:start}
.ot-btn-danger:hover{background:#F7F7F3}
.ot-btn-danger-solid{min-height:44px;padding:10px 16px;border:0;border-radius:4px;background:#B42318;color:#FFFFFF;font:inherit;font-size:14px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.ot-status-banner{margin:0;padding:14px 16px;border-radius:8px;border:1.5px solid #146C43;background:#F7F7F3;color:#146C43;font-size:16px;font-weight:700;line-height:1.6}
.ot-status-banner[hidden]{display:none}
.ot-error{padding:14px 16px;border-radius:8px;border:1.5px solid #B42318;background:#FFFFFF;color:#B42318;font-size:16px;font-weight:700;line-height:1.6;display:grid;gap:10px}
.ot-error[hidden]{display:none}
.ot-error-actions{display:flex;flex-wrap:wrap;gap:10px}
.ot-error-actions[hidden]{display:none}
.ot-empty{background:#F7F7F3;border:1px solid #DDE2DC;border-radius:8px;padding:24px 20px;display:grid;gap:14px;justify-items:start}
.ot-empty[hidden]{display:none}
.ot-empty p{margin:0;font-size:16px;line-height:1.7;color:#17211B}
.ot-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.ot-list[hidden]{display:none}
.ot-thread-link,.ot-thread-link:visited{display:grid;gap:8px;padding:16px;border:1px solid #DDE2DC;border-radius:8px;background:#FFFFFF;color:#17211B;text-decoration:none;min-height:64px}
.ot-thread-link:hover{background:#F7F7F3;border-color:#68746C}
.ot-thread-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ot-thread-title{font-size:16px;font-weight:700;color:#17211B;line-height:1.45;overflow-wrap:anywhere}
.ot-thread-date{font-size:14px;color:#55615A}
.ot-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:4px;font-size:14px;font-weight:700;line-height:1.3;border:1px solid #68746C;background:#F7F7F3;color:#17211B}
.ot-badge.is-received{border-color:#68746C;background:#F7F7F3;color:#17211B}
.ot-badge.is-read{border-color:#DDE2DC;background:#F7F7F3;color:#55615A}
.ot-badge.is-needs_info{border-color:#8A4B00;background:#F7F7F3;color:#8A4B00}
.ot-badge.is-in_progress{border-color:#0055AD;background:#F7F7F3;color:#0055AD}
.ot-badge.is-fixed{border-color:#146C43;background:#F7F7F3;color:#146C43}
.ot-badge.is-replied{border-color:#143F2E;background:#143F2E;color:#FFFFFF}
.ot-badge.is-declined{border-color:#68746C;background:#F7F7F3;color:#55615A}
.ot-back-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.ot-back-link,.ot-back-link:visited{min-height:44px;padding:6px 10px 6px 0;display:inline-flex;align-items:center;gap:6px;color:#143F2E;font-size:16px;font-weight:700;text-decoration:underline;text-underline-offset:3px}
.ot-detail-content{display:grid;gap:16px;min-width:0}
.ot-detail-content[hidden]{display:none}
.ot-detail-head{display:grid;gap:8px;padding-bottom:14px;border-bottom:1px solid #DDE2DC}
.ot-detail-head-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ot-detail-title{margin:0;font-size:22px;line-height:1.4;font-weight:700;color:#17211B;overflow-wrap:anywhere}
.ot-detail-meta{margin:0;font-size:14px;color:#55615A}
.ot-decline-box{padding:14px 16px;border-radius:8px;border:1.5px solid #68746C;border-left:4px solid #8A4B00;background:#F7F7F3;display:grid;gap:6px}
.ot-decline-box[hidden]{display:none}
.ot-decline-k{font-size:14px;font-weight:700;color:#8A4B00}
.ot-decline-body{margin:0;font-size:16px;line-height:1.7;color:#17211B;white-space:pre-wrap;overflow-wrap:anywhere}
.ot-fixed-box{padding:14px 16px;border-radius:8px;border:1px solid #146C43;background:#F7F7F3;display:grid;gap:10px;justify-items:start}
.ot-fixed-box[hidden]{display:none}
.ot-fixed-box p{margin:0;font-size:15px;line-height:1.65;color:#17211B}
.ot-messages{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.ot-msg{padding:14px 16px;border-radius:8px;border:1px solid #DDE2DC;background:#F7F7F3;display:grid;gap:8px;min-width:0}
.ot-msg.is-staff{background:#FFFFFF;border-color:#143F2E;border-left:4px solid #143F2E}
.ot-msg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:14px}
.ot-msg-author{font-weight:700;color:#17211B}
.ot-msg.is-staff .ot-msg-author{color:#143F2E}
.ot-msg-time{color:#55615A}
.ot-msg-body{margin:0;font-size:16px;line-height:1.75;color:#17211B;white-space:pre-wrap;overflow-wrap:anywhere}
.ot-check{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:10px 12px;border:1px solid #DDE2DC;border-radius:8px;background:#F7F7F3;cursor:pointer;font-size:16px;line-height:1.55;color:#17211B}
.ot-check[hidden]{display:none}
.ot-check input{width:22px;height:22px;margin:2px 0 0;flex:none;accent-color:#143F2E}
.ot-delete-zone{padding-top:14px;border-top:1px solid #DDE2DC;display:grid;gap:10px}
.ot-delete-confirm{padding:14px 16px;border:1.5px solid #B42318;border-radius:8px;background:#F7F7F3;display:grid;gap:12px}
.ot-delete-confirm[hidden]{display:none}
.ot-delete-confirm p{margin:0;font-size:15px;line-height:1.6;color:#17211B}
.ot-delete-actions{display:flex;flex-wrap:wrap;gap:10px}
.ot-legacy{background:#F7F7F3;border:1px solid #DDE2DC;border-radius:8px;padding:18px;display:grid;gap:12px}
.ot-legacy h2{margin:0;font-size:18px;color:#17211B}
.ot-legacy-note{margin:0;font-size:14px;color:#55615A;line-height:1.6}
.ot-legacy-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.ot-legacy-item{background:#FFFFFF;border:1px solid #DDE2DC;border-radius:8px;padding:14px;display:grid;gap:8px;min-width:0}
.ot-legacy-meta{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;color:#55615A}
.ot-legacy-body{margin:0;font-size:16px;line-height:1.7;color:#17211B;white-space:pre-wrap;overflow-wrap:anywhere}
.ot-legacy-reply{padding:10px 12px;border-radius:4px;background:#F7F7F3;border-left:3px solid #143F2E;font-size:15px;line-height:1.65;color:#17211B;white-space:pre-wrap;overflow-wrap:anywhere}
.ot-page a:focus-visible,.ot-page button:focus-visible,.ot-page input:focus-visible,.ot-page textarea:focus-visible{outline:3px solid #0055AD;outline-offset:2px}
@media(min-width:960px){
  .ot-page{padding:16px 0 48px;gap:24px}
  .ot-panel{padding:24px}
}
@media(prefers-reduced-motion:reduce){
  .ot-page,.ot-page *{scroll-behavior:auto!important;transition-duration:.01ms!important}
}
`;

export const OTAYORI_SCREEN_CLIENT_SCRIPT = `(() => {
  const cfgEl = document.getElementById("otayori-config");
  if (!cfgEl) return;
  let cfg;
  try {
    cfg = JSON.parse(cfgEl.textContent || "{}");
  } catch {
    return;
  }
  if (!cfg || !cfg.authenticated) return;

  const isEn = cfg.lang !== "ja";
  const maxBody = Number(cfg.maxBodyLength) || 2000;
  const maxScreenName = Number(cfg.maxScreenNameLength) || 120;
  const statusLabels = cfg.statusLabels || {};
  const basePath = cfg.basePath || "/ja/otayori";

  const tabSend = document.getElementById("otayori-tab-send");
  const tabList = document.getElementById("otayori-tab-list");
  const panelSend = document.getElementById("otayori-panel-send");
  const panelList = document.getElementById("otayori-panel-list");
  const panelDetail = document.getElementById("otayori-panel-detail");
  const banner = document.getElementById("otayori-banner");

  const sendForm = document.getElementById("otayori-send-form");
  const sendBody = document.getElementById("otayori-body");
  const sendScreenName = document.getElementById("otayori-screen-name");
  const sendCount = document.getElementById("otayori-body-count");
  const sendErr = document.getElementById("otayori-send-error");
  const sendErrText = document.getElementById("otayori-send-error-text");
  const sendErrLogin = document.getElementById("otayori-send-error-login");
  const sendSubmit = document.getElementById("otayori-send-submit");

  const listUl = document.getElementById("otayori-thread-list");
  const listEmpty = document.getElementById("otayori-empty");
  const emptySendBtn = document.getElementById("otayori-empty-send");
  const listErr = document.getElementById("otayori-list-error");
  const listErrText = document.getElementById("otayori-list-error-text");
  const listRetryBtn = document.getElementById("otayori-list-retry");

  const detailBack = document.getElementById("otayori-detail-back");
  const detailStatus = document.getElementById("otayori-detail-status");
  const detailTitle = document.getElementById("otayori-detail-title");
  const detailMeta = document.getElementById("otayori-detail-meta");
  const declineBox = document.getElementById("otayori-decline-box");
  const declineBody = document.getElementById("otayori-decline-body");
  const fixedBox = document.getElementById("otayori-fixed-box");
  const stillTroubledCta = document.getElementById("otayori-still-troubled-cta");
  const messagesList = document.getElementById("otayori-messages");
  const replyForm = document.getElementById("otayori-reply-form");
  const replyBody = document.getElementById("otayori-followup-body");
  const replyCount = document.getElementById("otayori-followup-count");
  const stillTroubledWrap = document.getElementById("otayori-still-troubled-wrap");
  const stillTroubledCheck = document.getElementById("otayori-still-troubled");
  const replyErr = document.getElementById("otayori-reply-error");
  const replyErrText = document.getElementById("otayori-reply-error-text");
  const replyErrLogin = document.getElementById("otayori-reply-error-login");
  const replySubmit = document.getElementById("otayori-reply-submit");
  const detailContent = document.getElementById("otayori-detail-content");
  const detailMissing = document.getElementById("otayori-detail-missing");

  const deleteTrigger = document.getElementById("otayori-delete-trigger");
  const deleteConfirm = document.getElementById("otayori-delete-confirm");
  const deleteYes = document.getElementById("otayori-delete-yes");
  const deleteCancel = document.getElementById("otayori-delete-cancel");

  let threads = Array.isArray(cfg.initialThreads) ? cfg.initialThreads.slice() : [];
  let currentThread = cfg.initialThread || null;
  let currentView = cfg.initialView || "send";

  function labelForStatus(status, fallback) {
    if (fallback && typeof fallback === "string") return fallback;
    return statusLabels[status] || status || "";
  }

  function formatTs(iso) {
    const ms = Date.parse(iso || "");
    if (!Number.isFinite(ms)) return "";
    try {
      if (isEn) {
        return new Intl.DateTimeFormat("en", {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: "Asia/Tokyo",
        }).format(new Date(ms));
      }
      const parts = new Intl.DateTimeFormat("ja", {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Tokyo",
      }).formatToParts(new Date(ms));
      const get = (t) => {
        const hit = parts.find((p) => p.type === t);
        return hit ? hit.value : "";
      };
      return get("year") + "年" + get("month") + "月" + get("day") + "日 " + get("hour") + ":" + get("minute");
    } catch {
      return String(iso || "").slice(0, 16).replace("T", " ");
    }
  }

  function mapError(status, code, context) {
    if (status === 401 || code === "login_required") {
      return isEn
        ? "Sign in is required. Please sign in and try again."
        : "ログインが必要です。ログインしてからもう一度お試しください。";
    }
    if (status === 400 && code === "invalid_body") {
      return isEn
        ? "Please enter a message (up to " + maxBody + " characters)."
        : "内容を入力してください（" + maxBody + "文字以内）。";
    }
    if (status === 400 && code === "invalid_field") {
      return isEn
        ? "Please check the fields. An unsupported item was included."
        : "入力項目を確認してください。送れない項目が含まれています。";
    }
    if (status === 400 && (code === "invalid_json" || code === "invalid_request" || code === "invalid_thread_id")) {
      return isEn
        ? "The request could not be read. Please try again."
        : "送信内容を読み取れませんでした。もう一度お試しください。";
    }
    if (status === 403 && code === "same_origin_required") {
      return isEn
        ? "Please reload the page and try again."
        : "ページを開き直してからもう一度お試しください。";
    }
    if (status === 403 || code === "forbidden") {
      return isEn
        ? "You do not have permission to access this thread."
        : "このおたよりを操作する権限がありません。";
    }
    if (status === 404 || code === "not_found") {
      return isEn
        ? "That letter thread could not be found."
        : "指定されたおたよりが見つかりませんでした。";
    }
    if (status === 429 || code === "rate_limited") {
      return isEn
        ? "Too many letters were sent in a short time. Please wait a while before sending again."
        : "短時間に続けて送られています。しばらく時間をおいてからお試しください。";
    }
    if (context === "load") {
      return isEn
        ? "Could not load your letters. Please try again."
        : "読み込みできませんでした。もう一度お試しください。";
    }
    if (context === "delete") {
      return isEn
        ? "Could not delete this letter. Please try again."
        : "削除できませんでした。もう一度お試しください。";
    }
    return isEn
      ? "Could not send your letter. Please check your connection and try again."
      : "送信できませんでした。通信状態を確認して、もう一度お試しください。";
  }

  function showBanner(text) {
    if (!banner) return;
    if (!text) {
      banner.textContent = "";
      banner.hidden = true;
      return;
    }
    banner.textContent = text;
    banner.hidden = false;
  }

  function setBoxError(box, textEl, loginEl, msg, needsLogin) {
    if (!box || !textEl) return;
    if (!msg) {
      textEl.textContent = "";
      box.hidden = true;
      if (loginEl) loginEl.hidden = true;
      return;
    }
    textEl.textContent = msg;
    box.hidden = false;
    if (loginEl) loginEl.hidden = !needsLogin;
    try {
      box.focus();
    } catch {}
  }

  function updateCounter(textarea, counter) {
    if (!textarea || !counter) return;
    const len = textarea.value.trim().length;
    counter.textContent = len + " / " + maxBody;
    counter.classList.toggle("is-over", len > maxBody);
  }

  function updateUrl(view, threadId, push) {
    try {
      const nextUrl = new URL(basePath, location.origin);
      if (view === "detail" && threadId) {
        nextUrl.searchParams.set("thread", threadId);
      } else if (view === "list") {
        nextUrl.searchParams.set("view", "list");
      } else if (cfg.fromPath) {
        nextUrl.searchParams.set("from", cfg.fromPath);
      }
      const nextHref = nextUrl.pathname + nextUrl.search;
      if (push) {
        history.pushState({ otView: view, otThreadId: threadId || null }, "", nextHref);
      } else {
        history.replaceState({ otView: view, otThreadId: threadId || null }, "", nextHref);
      }
    } catch {}
  }

  function applyView(view) {
    currentView = view;
    if (tabSend) tabSend.setAttribute("aria-selected", view === "send" ? "true" : "false");
    if (tabList) tabList.setAttribute("aria-selected", view === "list" || view === "detail" ? "true" : "false");
    if (panelSend) panelSend.hidden = view !== "send";
    if (panelList) panelList.hidden = view !== "list";
    if (panelDetail) panelDetail.hidden = view !== "detail";
  }

  function renderThreadsList() {
    if (!listUl || !listEmpty) return;
    listUl.textContent = "";
    if (!threads.length) {
      listUl.hidden = true;
      listEmpty.hidden = false;
      return;
    }
    listEmpty.hidden = true;
    listUl.hidden = false;
    for (const item of threads) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.className = "ot-thread-link";
      a.href = basePath + "?thread=" + encodeURIComponent(item.threadId);
      a.setAttribute("data-otayori-thread-item", item.threadId);
      a.setAttribute("data-zk-nav", "off");

      const top = document.createElement("div");
      top.className = "ot-thread-top";

      const badge = document.createElement("span");
      badge.className = "ot-badge is-" + item.status;
      badge.setAttribute("data-otayori-status", item.status);
      badge.textContent = labelForStatus(item.status, item.statusLabel);

      const date = document.createElement("span");
      date.className = "ot-thread-date";
      date.textContent = formatTs(item.lastActivityAt || item.createdAt);

      top.appendChild(badge);
      top.appendChild(date);

      const title = document.createElement("div");
      title.className = "ot-thread-title";
      title.textContent = item.screenName || (isEn ? "Letter" : "おたより");

      a.appendChild(top);
      a.appendChild(title);
      a.addEventListener("click", (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        openThread(item.threadId, true);
      });

      li.appendChild(a);
      listUl.appendChild(li);
    }
  }

  function findDeclineMessage(thread) {
    if (!thread || thread.status !== "declined" || !Array.isArray(thread.messages)) return null;
    for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
      const msg = thread.messages[i];
      if (msg && msg.authorKind === "staff" && typeof msg.body === "string" && msg.body.trim()) {
        return msg;
      }
    }
    return null;
  }

  function renderThreadDetail(thread) {
    currentThread = thread;
    if (!detailContent || !detailMissing) return;
    if (!thread) {
      detailContent.hidden = true;
      detailMissing.hidden = false;
      return;
    }
    detailMissing.hidden = true;
    detailContent.hidden = false;

    if (detailStatus) {
      detailStatus.className = "ot-badge is-" + thread.status;
      detailStatus.setAttribute("data-otayori-thread-status", thread.status);
      detailStatus.textContent = labelForStatus(thread.status, thread.statusLabel);
    }
    if (detailTitle) {
      detailTitle.textContent = thread.screenName || (isEn ? "Letter" : "おたより");
    }
    if (detailMeta) {
      detailMeta.textContent = (isEn ? "Sent: " : "送信日：") + formatTs(thread.createdAt);
    }

    const declineMsg = findDeclineMessage(thread);
    if (declineBox && declineBody) {
      if (declineMsg) {
        declineBody.textContent = declineMsg.body;
        declineBox.hidden = false;
      } else {
        declineBody.textContent = "";
        declineBox.hidden = true;
      }
    }

    const isFixed = thread.status === "fixed";
    if (fixedBox) fixedBox.hidden = !isFixed;
    if (stillTroubledWrap) stillTroubledWrap.hidden = !isFixed;
    if (stillTroubledCheck && !isFixed) stillTroubledCheck.checked = false;

    if (deleteConfirm) deleteConfirm.hidden = true;

    if (messagesList) {
      messagesList.textContent = "";
      const list = Array.isArray(thread.messages) ? thread.messages : [];
      for (const msg of list) {
        const li = document.createElement("li");
        const isStaff = msg.authorKind === "staff";
        li.className = "ot-msg" + (isStaff ? " is-staff" : "");
        li.setAttribute("data-otayori-message-id", msg.messageId || "");
        li.setAttribute("data-otayori-author", msg.authorKind || "user");

        const head = document.createElement("div");
        head.className = "ot-msg-head";

        const author = document.createElement("span");
        author.className = "ot-msg-author";
        if (isStaff && declineMsg && declineMsg.messageId === msg.messageId) {
          author.textContent = isEn ? "Team (Reason for not proceeding)" : "運営（見送りの理由）";
        } else {
          author.textContent = isStaff ? (isEn ? "Team" : "運営") : (isEn ? "You" : "あなた");
        }

        const time = document.createElement("span");
        time.className = "ot-msg-time";
        time.textContent = formatTs(msg.createdAt);

        head.appendChild(author);
        head.appendChild(time);

        const bodyP = document.createElement("p");
        bodyP.className = "ot-msg-body";
        bodyP.textContent = msg.body || "";

        li.appendChild(head);
        li.appendChild(bodyP);
        messagesList.appendChild(li);
      }
    }
  }

  async function refreshThreads() {
    setBoxError(listErr, listErrText, null, "", false);
    try {
      const res = await fetch("/api/v1/otayori/threads", {
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setBoxError(listErr, listErrText, null, mapError(res.status, data.error, "load"), false);
        return false;
      }
      threads = Array.isArray(data.threads) ? data.threads : [];
      renderThreadsList();
      return true;
    } catch {
      setBoxError(listErr, listErrText, null, mapError(0, "", "load"), false);
      return false;
    }
  }

  async function openThread(threadId, push) {
    showBanner("");
    setBoxError(replyErr, replyErrText, replyErrLogin, "", false);
    applyView("detail");
    updateUrl("detail", threadId, push);
    try {
      const res = await fetch("/api/v1/otayori/threads/" + encodeURIComponent(threadId), {
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.thread) {
        if (res.status === 404 || res.status === 403) {
          renderThreadDetail(null);
          return;
        }
        setBoxError(replyErr, replyErrText, replyErrLogin, mapError(res.status, data.error, "load"), res.status === 401);
        return;
      }
      renderThreadDetail(data.thread);
      const idx = threads.findIndex((t) => t.threadId === data.thread.threadId);
      if (idx >= 0) {
        threads[idx] = {
          threadId: data.thread.threadId,
          status: data.thread.status,
          statusLabel: data.thread.statusLabel,
          screenName: data.thread.screenName,
          createdAt: data.thread.createdAt,
          lastActivityAt: data.thread.lastActivityAt,
        };
      }
    } catch {
      setBoxError(replyErr, replyErrText, replyErrLogin, mapError(0, "", "load"), false);
    }
  }

  function showSendView(push, focusInput) {
    setBoxError(sendErr, sendErrText, sendErrLogin, "", false);
    applyView("send");
    updateUrl("send", null, push);
    if (focusInput && sendBody) {
      try {
        sendBody.focus();
      } catch {}
    }
  }

  async function showListView(push, shouldRefresh) {
    applyView("list");
    updateUrl("list", null, push);
    renderThreadsList();
    if (shouldRefresh) {
      await refreshThreads();
    }
  }

  if (tabSend) {
    tabSend.addEventListener("click", () => {
      showBanner("");
      showSendView(true, false);
    });
  }
  if (tabList) {
    tabList.addEventListener("click", () => {
      showBanner("");
      showListView(true, true);
    });
  }
  if (emptySendBtn) {
    emptySendBtn.addEventListener("click", () => {
      showBanner("");
      showSendView(true, true);
    });
  }
  if (listRetryBtn) {
    listRetryBtn.addEventListener("click", () => {
      refreshThreads();
    });
  }
  if (detailBack) {
    detailBack.addEventListener("click", (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
      ev.preventDefault();
      showBanner("");
      showListView(true, true);
    });
  }
  if (stillTroubledCta && stillTroubledCheck && replyBody) {
    stillTroubledCta.addEventListener("click", () => {
      stillTroubledCheck.checked = true;
      try {
        replyBody.focus();
      } catch {}
    });
  }
  if (sendBody && sendCount) {
    sendBody.addEventListener("input", () => updateCounter(sendBody, sendCount));
    updateCounter(sendBody, sendCount);
  }
  if (replyBody && replyCount) {
    replyBody.addEventListener("input", () => updateCounter(replyBody, replyCount));
    updateCounter(replyBody, replyCount);
  }

  if (sendForm && sendBody && sendSubmit) {
    sendForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      showBanner("");
      setBoxError(sendErr, sendErrText, sendErrLogin, "", false);
      const bodyText = sendBody.value.trim();
      if (!bodyText) {
        setBoxError(sendErr, sendErrText, sendErrLogin, mapError(400, "invalid_body", "send"), false);
        try {
          sendBody.focus();
        } catch {}
        return;
      }
      if (bodyText.length > maxBody) {
        setBoxError(sendErr, sendErrText, sendErrLogin, mapError(400, "invalid_body", "send"), false);
        return;
      }

      const payload = { body: bodyText };
      const rawScreen = sendScreenName ? sendScreenName.value.trim() : "";
      if (rawScreen) {
        payload.screenName = rawScreen.slice(0, maxScreenName);
      }

      const prevLabel = sendSubmit.textContent;
      sendSubmit.disabled = true;
      sendSubmit.textContent = isEn ? "Sending..." : "送信しています…";
      try {
        const res = await fetch("/api/v1/otayori/threads", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.thread) {
          setBoxError(sendErr, sendErrText, sendErrLogin, mapError(res.status, data.error, "send"), res.status === 401);
          return;
        }
        sendBody.value = "";
        updateCounter(sendBody, sendCount);
        threads = [data.thread].concat(threads.filter((t) => t.threadId !== data.thread.threadId));
        showBanner(
          isEn
            ? "Sent. Status: " + labelForStatus(data.thread.status, data.thread.statusLabel)
            : "おたよりを送りました。状態は「" + labelForStatus(data.thread.status, data.thread.statusLabel) + "」です。",
        );
        applyView("list");
        updateUrl("list", null, true);
        renderThreadsList();
        await refreshThreads();
      } catch {
        setBoxError(sendErr, sendErrText, sendErrLogin, mapError(0, "", "send"), false);
      } finally {
        sendSubmit.disabled = false;
        sendSubmit.textContent = prevLabel;
      }
    });
  }

  if (replyForm && replyBody && replySubmit) {
    replyForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!currentThread || !currentThread.threadId) return;
      showBanner("");
      setBoxError(replyErr, replyErrText, replyErrLogin, "", false);
      const bodyText = replyBody.value.trim();
      if (!bodyText || bodyText.length > maxBody) {
        setBoxError(replyErr, replyErrText, replyErrLogin, mapError(400, "invalid_body", "reply"), false);
        try {
          replyBody.focus();
        } catch {}
        return;
      }

      const payload = { body: bodyText };
      if (currentThread.status === "fixed" && stillTroubledCheck && stillTroubledCheck.checked) {
        payload.stillTroubled = true;
      }

      const prevLabel = replySubmit.textContent;
      replySubmit.disabled = true;
      replySubmit.textContent = isEn ? "Sending..." : "送信しています…";
      try {
        const res = await fetch("/api/v1/otayori/threads/" + encodeURIComponent(currentThread.threadId) + "/messages", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.thread || !data.message) {
          setBoxError(replyErr, replyErrText, replyErrLogin, mapError(res.status, data.error, "reply"), res.status === 401);
          return;
        }
        const prevStatus = currentThread.status;
        const nextMessages = (Array.isArray(currentThread.messages) ? currentThread.messages : []).concat([data.message]);
        const updated = Object.assign({}, data.thread, { messages: nextMessages });
        replyBody.value = "";
        updateCounter(replyBody, replyCount);
        if (stillTroubledCheck) stillTroubledCheck.checked = false;
        renderThreadDetail(updated);
        threads = [data.thread].concat(threads.filter((t) => t.threadId !== data.thread.threadId));
        if (prevStatus !== data.thread.status) {
          showBanner(
            isEn
              ? "Follow-up sent. Status updated to: " + labelForStatus(data.thread.status, data.thread.statusLabel)
              : "追記を送りました。状態が「" + labelForStatus(data.thread.status, data.thread.statusLabel) + "」に変わりました。",
          );
        } else {
          showBanner(isEn ? "Follow-up sent." : "追記を送りました。");
        }
      } catch {
        setBoxError(replyErr, replyErrText, replyErrLogin, mapError(0, "", "reply"), false);
      } finally {
        replySubmit.disabled = false;
        replySubmit.textContent = prevLabel;
      }
    });
  }

  if (deleteTrigger && deleteConfirm && deleteYes && deleteCancel) {
    deleteTrigger.addEventListener("click", () => {
      deleteConfirm.hidden = false;
    });
    deleteCancel.addEventListener("click", () => {
      deleteConfirm.hidden = true;
    });
    deleteYes.addEventListener("click", async () => {
      if (!currentThread || !currentThread.threadId) return;
      setBoxError(replyErr, replyErrText, replyErrLogin, "", false);
      deleteYes.disabled = true;
      try {
        const res = await fetch("/api/v1/otayori/threads/" + encodeURIComponent(currentThread.threadId), {
          method: "DELETE",
          credentials: "same-origin",
          headers: { accept: "application/json" },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          setBoxError(replyErr, replyErrText, replyErrLogin, mapError(res.status, data.error, "delete"), res.status === 401);
          return;
        }
        const removedId = currentThread.threadId;
        currentThread = null;
        threads = threads.filter((t) => t.threadId !== removedId);
        showBanner(isEn ? "Letter deleted." : "おたよりを削除しました。");
        applyView("list");
        updateUrl("list", null, true);
        renderThreadsList();
      } catch {
        setBoxError(replyErr, replyErrText, replyErrLogin, mapError(0, "", "delete"), false);
      } finally {
        deleteYes.disabled = false;
      }
    });
  }

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(location.search);
    const tid = (params.get("thread") || "").trim();
    const view = (params.get("view") || "").trim();
    showBanner("");
    if (tid) {
      openThread(tid, false);
    } else if (view === "list") {
      showListView(false, true);
    } else {
      showSendView(false, false);
    }
  });

  renderThreadsList();
  if (currentView === "detail") {
    renderThreadDetail(currentThread);
  }
  applyView(currentView);
})();`;

function renderStatusBadgeHtml(status: OtayoriInboxStatus, label: string, attr = "data-otayori-status"): string {
  return `<span class="ot-badge is-${e(status)}" ${attr}="${e(status)}">${e(label)}</span>`;
}

function renderFromContextHtml(fromContext: OtayoriFromContext | null, lang: OtayoriScreenLang): string {
  if (!fromContext) return "";
  const isEn = lang !== "ja";
  const heading = fromContext.kind === "place"
    ? (isEn ? "Place you came from" : "元の場所")
    : (isEn ? "Page you came from" : "開いていた画面");
  const backLabel = fromContext.kind === "place"
    ? (isEn ? "Back to place" : "場所ページに戻る")
    : (isEn ? "Back to page" : "元の画面に戻る");
  return `<div class="ot-from-box" data-otayori-from-context="1" data-otayori-from-path="${e(fromContext.path)}">
    <div class="ot-from-meta">
      <span class="ot-from-k">${e(heading)}</span>
      <span class="ot-from-v">${e(fromContext.label)}</span>
    </div>
    <a class="ot-from-back" href="${e(fromContext.path)}">${e(backLabel)}</a>
  </div>`;
}

function renderThreadItemsHtml(threads: OtayoriUserThreadView[], basePath: string, lang: OtayoriScreenLang): string {
  const isEn = lang !== "ja";
  return threads
    .map((item) => {
      const href = `${basePath}?thread=${encodeURIComponent(item.threadId)}`;
      const title = item.screenName || (isEn ? "Letter" : "おたより");
      const dateText = formatOtayoriTimestamp(item.lastActivityAt || item.createdAt, lang);
      return `<li>
        <a class="ot-thread-link" href="${e(href)}" data-otayori-thread-item="${e(item.threadId)}" data-zk-nav="off">
          <div class="ot-thread-top">
            ${renderStatusBadgeHtml(item.status, item.statusLabel)}
            <span class="ot-thread-date">${e(dateText)}</span>
          </div>
          <div class="ot-thread-title">${e(title)}</div>
        </a>
      </li>`;
    })
    .join("");
}

function renderMessagesHtml(thread: OtayoriThreadDetailView | null, lang: OtayoriScreenLang): string {
  if (!thread) return "";
  const isEn = lang !== "ja";
  const declineMsg = findDeclineReasonMessage(thread);
  return thread.messages
    .map((msg) => {
      const isStaff = msg.authorKind === "staff";
      const authorLabel = isStaff && declineMsg && declineMsg.messageId === msg.messageId
        ? (isEn ? "Team (Reason for not proceeding)" : "運営（見送りの理由）")
        : isStaff
          ? (isEn ? "Team" : "運営")
          : (isEn ? "You" : "あなた");
      return `<li class="ot-msg${isStaff ? " is-staff" : ""}" data-otayori-message-id="${e(msg.messageId)}" data-otayori-author="${e(msg.authorKind)}">
        <div class="ot-msg-head">
          <span class="ot-msg-author">${e(authorLabel)}</span>
          <span class="ot-msg-time">${e(formatOtayoriTimestamp(msg.createdAt, lang))}</span>
        </div>
        <p class="ot-msg-body">${e(msg.body)}</p>
      </li>`;
    })
    .join("");
}

function renderLegacyReadOnlySection(letters: OtayoriLetterRow[], lang: OtayoriScreenLang): string {
  if (!letters.length) return "";
  const isEn = lang !== "ja";
  const itemsHtml = letters
    .map((row) => {
      const statusLabel = LEGACY_OTAYORI_STATUS_LABELS[row.status] ?? row.status;
      const replyHtml = row.reply_text
        ? `<div class="ot-legacy-reply"><strong>${isEn ? "Reply" : "お返事"}:</strong> ${e(row.reply_text)}</div>`
        : "";
      return `<li class="ot-legacy-item" data-otayori-legacy-id="${e(row.letter_id)}">
        <div class="ot-legacy-meta">
          <span class="ot-badge">${e(statusLabel)}</span>
          <time>${e(row.created_at.slice(0, 10))}</time>
        </div>
        <p class="ot-legacy-body">${e(row.body)}</p>
        ${replyHtml}
      </li>`;
    })
    .join("");
  return `<section class="ot-legacy" data-otayori-legacy-letters="1" aria-labelledby="otayori-legacy-heading">
    <h2 id="otayori-legacy-heading">${isEn ? "Earlier letters (previous format)" : "以前のおたより（旧形式）"}</h2>
    <p class="ot-legacy-note">${isEn ? "Read-only archive of letters sent before the thread inbox was introduced." : "スレッド形式になる前に送ったおたよりの閲覧履歴です。"}</p>
    <ul class="ot-legacy-list">${itemsHtml}</ul>
  </section>`;
}

export function renderOtayoriScreenPage(input: OtayoriScreenRenderInput): string {
  const isEn = input.lang !== "ja";
  const htmlLang = input.lang === "ja" ? "ja" : "en";
  const prefix = langPrefix(input.lang);
  const basePath = `${prefix}/otayori`;
  const redirectTarget = input.fromContext
    ? `${basePath}?from=${encodeURIComponent(input.fromContext.path)}`
    : basePath;
  const loginHref = `${prefix}/login?redirect=${encodeURIComponent(redirectTarget)}`;

  const chrome = renderZukanChrome({
    lang: input.lang,
    activeNav: "profile",
    authenticated: input.authenticated,
    displayName: input.displayName,
    avatarUrl: input.avatarUrl,
    pathname: basePath,
    nonce: input.nonce,
  });

  const fromHtml = renderFromContextHtml(input.fromContext, input.lang);

  let legacyStatusHtml = "";
  if (input.legacyNotice === "sent") {
    legacyStatusHtml = `<p class="ot-status-banner" role="status">${isEn ? "Thanks, we received your letter. We will notify you only when there is a reply." : "おたよりを受け付けました。お返事したときだけお知らせします。"}</p>`;
  } else if (input.legacyNotice === "deleted") {
    legacyStatusHtml = `<p class="ot-status-banner" role="status">${isEn ? "Letter deleted." : "おたよりを削除しました。"}</p>`;
  } else if (input.legacyNotice === "empty") {
    legacyStatusHtml = `<div class="ot-error" role="alert"><p>${isEn ? "Please enter a message." : "内容を入力してください。"}</p></div>`;
  }

  let mainContentHtml = "";
  if (!input.authenticated) {
    mainContentHtml = `
      ${fromHtml}
      <section class="ot-guest-card" data-otayori-guest-notice="1" aria-labelledby="otayori-guest-heading">
        <h2 id="otayori-guest-heading">${isEn ? "Sign in to send a letter" : "ログインしておたよりを送る"}</h2>
        <p>${isEn ? "Letters are kept in your own private thread so you can read replies and follow up. Please sign in first." : "おたよりは本人のスレッドでやり取りするため、ログインが必要です。お返事があったときだけお知らせします。"}</p>
        <a class="ot-btn-primary" href="${e(loginHref)}" data-otayori-login-cta="1">${isEn ? "Sign in" : "ログインする"}</a>
      </section>
    `;
  } else {
    const selected = input.selectedThread;
    const declineMsg = selected ? findDeclineReasonMessage(selected) : null;
    const isFixed = selected?.status === "fixed";
    const sendHidden = input.initialView !== "send" ? " hidden" : "";
    const listHidden = input.initialView !== "list" ? " hidden" : "";
    const detailHidden = input.initialView !== "detail" ? " hidden" : "";
    const showDetailContent = Boolean(selected);
    const showDetailMissing = Boolean(input.selectedThreadNotFound && !selected);
    const threadsListHtml = renderThreadItemsHtml(input.threads, basePath, input.lang);
    const hasThreads = input.threads.length > 0;
    const legacySectionHtml = renderLegacyReadOnlySection(input.legacyLetters ?? [], input.lang);

    mainContentHtml = `
      <div class="ot-tabs" role="tablist" aria-label="${isEn ? "Letters views" : "おたよりの切り替え"}">
        <button type="button" class="ot-tab" role="tab" id="otayori-tab-send" data-otayori-tab="send" aria-controls="otayori-panel-send" aria-selected="${input.initialView === "send" ? "true" : "false"}">${isEn ? "Send a letter" : "おたよりを送る"}</button>
        <button type="button" class="ot-tab" role="tab" id="otayori-tab-list" data-otayori-tab="list" aria-controls="otayori-panel-list" aria-selected="${input.initialView === "list" || input.initialView === "detail" ? "true" : "false"}">${isEn ? "Your threads" : "これまでのおたより"}</button>
      </div>

      <p class="ot-status-banner" id="otayori-banner" role="status" aria-live="polite" hidden></p>

      <section class="ot-panel" id="otayori-panel-send" role="tabpanel" aria-labelledby="otayori-tab-send" data-otayori-view="send"${sendHidden}>
        <h2>${isEn ? "Send a letter" : "おたよりを送る"}</h2>
        ${fromHtml}
        <form class="ot-form" id="otayori-send-form" data-otayori-send-form="1" novalidate>
          <div class="ot-field">
            <label class="ot-label" for="otayori-body">${isEn ? "Message" : "本文"}<span class="ot-req">${isEn ? "Required" : "必須"}</span></label>
            <textarea class="ot-textarea" id="otayori-body" name="body" rows="5" maxlength="${OTAYORI_USER_BODY_MAX_LENGTH}" required placeholder="${isEn ? "Share what you noticed or need help with..." : "気づいたことや困っていることを入力してください"}"></textarea>
            <div class="ot-field-foot">
              <p class="ot-hint">${isEn ? "Text only. Photos and location coordinates cannot be attached." : "文章のみで送れます。写真や位置情報は含まれません。"}</p>
              <span class="ot-counter" id="otayori-body-count">0 / ${OTAYORI_USER_BODY_MAX_LENGTH}</span>
            </div>
          </div>

          <div class="ot-field">
            <label class="ot-label" for="otayori-screen-name">${isEn ? "Screen or place name" : "画面や場所の表示名"}<span class="ot-opt">${isEn ? "Optional" : "任意"}</span></label>
            <input class="ot-input" id="otayori-screen-name" name="screenName" type="text" maxlength="${OTAYORI_SCREEN_NAME_MAX_LENGTH}" value="${e(input.fromContext?.suggestedScreenName ?? "")}" placeholder="${isEn ? "e.g. Place page, Search" : "例：場所ページ、地図の絞り込み"}">
            <p class="ot-hint">${isEn ? "Helps us know which screen or place you mean. You can leave this blank." : "どの画面・場所についてのおたよりか分かります。空のままでも送れます。"}</p>
          </div>

          <div class="ot-error" id="otayori-send-error" role="alert" aria-live="assertive" tabindex="-1" hidden>
            <div id="otayori-send-error-text"></div>
            <div class="ot-error-actions" id="otayori-send-error-login" hidden>
              <a class="ot-btn-secondary" href="${e(loginHref)}">${isEn ? "Sign in" : "ログインする"}</a>
            </div>
          </div>

          <button type="submit" class="ot-btn-primary" id="otayori-send-submit" data-otayori-send-submit="1">${isEn ? "Send letter" : "おたよりを送る"}</button>
        </form>
      </section>

      <section class="ot-panel" id="otayori-panel-list" role="tabpanel" aria-labelledby="otayori-tab-list" data-otayori-view="list"${listHidden}>
        <h2>${isEn ? "Your threads" : "これまでのおたより"}</h2>

        <div class="ot-error" id="otayori-list-error" role="alert" aria-live="assertive" tabindex="-1" hidden>
          <div id="otayori-list-error-text"></div>
          <div class="ot-error-actions">
            <button type="button" class="ot-btn-secondary" id="otayori-list-retry">${isEn ? "Try again" : "もう一度読み込む"}</button>
          </div>
        </div>

        <div class="ot-empty" id="otayori-empty" data-otayori-empty="1"${hasThreads ? " hidden" : ""}>
          <p>${isEn ? "No letters sent yet." : "まだ送ったおたよりはありません。"}</p>
          <button type="button" class="ot-btn-primary" id="otayori-empty-send" data-otayori-empty-send="1">${isEn ? "Send a letter" : "おたよりを送る"}</button>
        </div>

        <ul class="ot-list" id="otayori-thread-list" data-otayori-thread-list="1"${hasThreads ? "" : " hidden"}>${threadsListHtml}</ul>
      </section>

      <section class="ot-panel" id="otayori-panel-detail" data-otayori-view="detail" aria-label="${isEn ? "Letter thread" : "おたよりのやり取り"}"${detailHidden}>
        <div class="ot-back-row">
          <a class="ot-back-link" id="otayori-detail-back" href="${e(`${basePath}?view=list`)}" data-zk-nav="off">← ${isEn ? "Back to list" : "一覧に戻る"}</a>
        </div>

        <div class="ot-empty" id="otayori-detail-missing" data-otayori-detail-missing="1"${showDetailMissing ? "" : " hidden"}>
          <p>${isEn ? "That letter thread could not be found." : "指定されたおたよりが見つかりませんでした。"}</p>
        </div>

        <div class="ot-detail-content" id="otayori-detail-content"${showDetailContent ? "" : " hidden"}>
          <div class="ot-detail-head">
            <div class="ot-detail-head-row">
              <span class="ot-badge is-${e(selected?.status ?? "received")}" id="otayori-detail-status" data-otayori-thread-status="${e(selected?.status ?? "")}">${e(selected?.statusLabel ?? "")}</span>
              <p class="ot-detail-meta" id="otayori-detail-meta">${selected ? e(`${isEn ? "Sent: " : "送信日："}${formatOtayoriTimestamp(selected.createdAt, input.lang)}`) : ""}</p>
            </div>
            <h2 class="ot-detail-title" id="otayori-detail-title">${e(selected?.screenName || (isEn ? "Letter" : "おたより"))}</h2>
          </div>

          <div class="ot-decline-box" id="otayori-decline-box" data-otayori-decline-reason="1"${declineMsg ? "" : " hidden"}>
            <span class="ot-decline-k">${isEn ? "Reason for not proceeding" : "見送りの理由"}</span>
            <p class="ot-decline-body" id="otayori-decline-body">${e(declineMsg?.body ?? "")}</p>
          </div>

          <div class="ot-fixed-box" id="otayori-fixed-box" data-otayori-fixed-notice="1"${isFixed ? "" : " hidden"}>
            <p>${isEn ? "This thread is marked as fixed. If you are still having trouble, you can continue below." : "直った状態になっています。もしまだ困っていることがあれば、下のフォームから続けて知らせられます。"}</p>
            <button type="button" class="ot-btn-secondary" id="otayori-still-troubled-cta" data-otayori-still-troubled-cta="1">${isEn ? "Still having trouble" : "まだ困っています"}</button>
          </div>

          <ol class="ot-messages" id="otayori-messages" data-otayori-messages="1">${renderMessagesHtml(selected, input.lang)}</ol>

          <form class="ot-form" id="otayori-reply-form" data-otayori-reply-form="1" novalidate>
            <div class="ot-field">
              <label class="ot-label" for="otayori-followup-body">${isEn ? "Add a follow-up" : "追記を送る"}</label>
              <textarea class="ot-textarea is-compact" id="otayori-followup-body" name="body" rows="3" maxlength="${OTAYORI_USER_BODY_MAX_LENGTH}" required placeholder="${isEn ? "Write your follow-up message..." : "続けて伝えたいことを入力してください"}"></textarea>
              <div class="ot-field-foot">
                <span class="ot-counter" id="otayori-followup-count">0 / ${OTAYORI_USER_BODY_MAX_LENGTH}</span>
              </div>
            </div>

            <label class="ot-check" id="otayori-still-troubled-wrap" data-otayori-still-troubled-wrap="1"${isFixed ? "" : " hidden"}>
              <input type="checkbox" id="otayori-still-troubled" name="stillTroubled">
              <span>${isEn ? "Still having trouble (status returns to \"Please tell us more\")" : "まだ困っています（状態が「もう少し教えてください」に戻ります）"}</span>
            </label>

            <div class="ot-error" id="otayori-reply-error" role="alert" aria-live="assertive" tabindex="-1" hidden>
              <div id="otayori-reply-error-text"></div>
              <div class="ot-error-actions" id="otayori-reply-error-login" hidden>
                <a class="ot-btn-secondary" href="${e(loginHref)}">${isEn ? "Sign in" : "ログインする"}</a>
              </div>
            </div>

            <button type="submit" class="ot-btn-primary" id="otayori-reply-submit" data-otayori-reply-submit="1">${isEn ? "Send follow-up" : "追記を送る"}</button>
          </form>

          <div class="ot-delete-zone">
            <button type="button" class="ot-btn-danger" id="otayori-delete-trigger" data-otayori-delete-trigger="1">${isEn ? "Delete this letter" : "このおたよりを削除"}</button>
            <div class="ot-delete-confirm" id="otayori-delete-confirm" hidden>
              <p>${isEn ? "This will permanently delete this thread and all messages in it." : "このおたよりとやり取りを削除します。元に戻せません。"}</p>
              <div class="ot-delete-actions">
                <button type="button" class="ot-btn-danger-solid" id="otayori-delete-yes" data-otayori-delete-yes="1">${isEn ? "Delete" : "削除する"}</button>
                <button type="button" class="ot-btn-secondary" id="otayori-delete-cancel">${isEn ? "Cancel" : "やめる"}</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      ${legacySectionHtml}
    `;
  }

  const clientConfig = {
    lang: input.lang,
    authenticated: input.authenticated,
    basePath,
    fromPath: input.fromContext?.path ?? null,
    initialView: input.initialView,
    initialThreads: input.threads,
    initialThread: input.selectedThread,
    maxBodyLength: OTAYORI_USER_BODY_MAX_LENGTH,
    maxScreenNameLength: OTAYORI_SCREEN_NAME_MAX_LENGTH,
    statusLabels: OTAYORI_INBOX_STATUS_LABELS,
  };

  return `<!doctype html>
<html lang="${e(htmlLang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${isEn ? "Letters" : "おたより"} | ZUKAN</title>
  <style>${ZUKAN_SHELL_CSS}${OTAYORI_SCREEN_STYLES}</style>
</head>
<body>
  <div class="zt-shell">
    ${chrome.sidebarHtml}
    <div>
      ${chrome.topbarHtml}
      <main class="zt-main" data-zukan-otayori-page="1" data-otayori-mode="threads">
        <div class="ot-page">
          ${legacyStatusHtml}
          <header class="ot-head">
            <h1>${isEn ? "Letters" : "おたより"}</h1>
            <p class="ot-lead">${isEn ? "Notifications are sent only when there is a reply." : "お返事があったときだけお知らせします。"}</p>
          </header>
          ${mainContentHtml}
        </div>
      </main>
    </div>
  </div>
  ${chrome.bottomNavHtml}
  <script type="application/json" id="otayori-config">${safeJsonForScript(clientConfig)}</script>
  <script>${OTAYORI_SCREEN_CLIENT_SCRIPT}</script>
</body>
</html>`;
}
