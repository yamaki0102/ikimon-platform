import { containsDiscoveryPersonalInformation } from "./eventDiscoveryPrivacy";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type ObservationCommentEntry = {
  commentId: string;
  observationId: string;
  authorUserId: string;
  authorName: string;
  body: string;
  createdAt: string;
};

type ShareLinkRecord = {
  token: string;
  observationId: string;
  createdBy: string;
  createdAt: string;
  expiresAt?: string | null;
};

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

type EnvLike = {
  OBS_DB: {
    prepare(sql: string): {
      bind(...values: unknown[]): {
        first<T = Record<string, unknown>>(): Promise<T | null>;
      };
    };
  };
  ASSET_BUCKET?: {
    get(key: string): Promise<{ body: ReadableStream | null } | null>;
    put(key: string, value: string, options?: unknown): Promise<unknown>;
  };
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function commentsKey(observationId: string): string {
  return `observation-comments/${encodeURIComponent(observationId)}.json`;
}

function shareLinkKey(token: string): string {
  return `observation-share-links/${encodeURIComponent(token)}.json`;
}

export async function loadObservationComments(
  observationId: string,
  env: Pick<EnvLike, "ASSET_BUCKET">
): Promise<ObservationCommentEntry[]> {
  if (!env.ASSET_BUCKET) return [];
  const obj = await env.ASSET_BUCKET.get(commentsKey(observationId)).catch(() => null);
  if (!obj || !obj.body) return [];
  const parsed = await new Response(obj.body).json().catch(() => null);
  return Array.isArray(parsed) ? (parsed as ObservationCommentEntry[]) : [];
}

export const OBSERVATION_COMMENTS_CLOSED_MESSAGE_JA = "自由なコメントの受付は終了しました。名前や場所のようすは「提案する」から伝えられます。";

export function renderObservationCommentsHtml(_options: {
  observationId: string;
  lang: "ja" | "en" | "es" | "pt-br";
  prefix: string;
  authenticated: boolean;
  comments: ObservationCommentEntry[];
}): string {
  return "";
}

export async function handlePostObservationComment(
  _observationId: string,
  _request: Request,
  session: SessionLike,
  _env: EnvLike
): Promise<Response> {
  if (!session || session.banned) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }
  return jsonResponse({ ok: false, error: "comments_closed", messageJa: OBSERVATION_COMMENTS_CLOSED_MESSAGE_JA }, 410);
}

export async function handleGetObservationComments(
  observationId: string,
  session: SessionLike,
  env: EnvLike
): Promise<Response> {
  const obs = await env.OBS_DB
    .prepare("SELECT observation_id, user_id, visibility FROM observations WHERE observation_id = ?")
    .bind(observationId)
    .first<{ observation_id: string; user_id: string; visibility: string }>();

  if (!obs) {
    return jsonResponse({ ok: false, error: "observation_not_found" }, 404);
  }
  if (obs.visibility !== "public") {
    if (!session || session.banned) {
      return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    }
    if (obs.user_id !== session.userId) {
      return jsonResponse({ ok: false, error: "forbidden" }, 403);
    }
  }

  return jsonResponse({ ok: true, comments: [], closed: true }, 200);
}

export async function handleCreateObservationShareLink(
  observationId: string,
  session: SessionLike,
  env: EnvLike,
  options?: { expiresInDays?: number | null }
): Promise<Response> {
  if (!session || session.banned) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const obs = await env.OBS_DB
    .prepare("SELECT observation_id, owner_user_id AS user_id, visibility FROM observations WHERE observation_id = ?")
    .bind(observationId)
    .first<{ observation_id: string; user_id: string; visibility: string }>();

  if (!obs) {
    return jsonResponse({ ok: false, error: "observation_not_found" }, 404);
  }
  if (obs.user_id !== session.userId) {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const token = `share_${crypto.randomUUID().replace(/-/g, "")}`;
  const days = options?.expiresInDays && options.expiresInDays > 0 ? Math.min(Math.trunc(options.expiresInDays), 365) : null;
  const record: ShareLinkRecord = {
    token,
    observationId,
    createdBy: session.userId,
    createdAt: new Date().toISOString(),
    expiresAt: days ? new Date(Date.now() + days * 86400000).toISOString() : null,
  };

  if (env.ASSET_BUCKET) {
    await env.ASSET_BUCKET.put(shareLinkKey(token), JSON.stringify(record), {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
  }

  return jsonResponse({ ok: true, token, path: `/ja/share/${token}`, expiresAt: record.expiresAt ?? null }, 201);
}

export async function handleResolveShareLinkPage(
  token: string,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  env: EnvLike
): Promise<Response> {
  if (!env.ASSET_BUCKET) {
    return new Response("Share unavailable", { status: 404 });
  }
  const obj = await env.ASSET_BUCKET.get(shareLinkKey(token)).catch(() => null);
  if (!obj || !obj.body) {
    return new Response("Not found", { status: 404 });
  }
  const share = await new Response(obj.body).json().catch(() => null) as ShareLinkRecord | null;
  if (!share?.observationId) {
    return new Response("Not found", { status: 404 });
  }
  if (share.expiresAt && Date.parse(share.expiresAt) <= Date.now()) {
    return new Response("Not found", { status: 404 });
  }

  const obs = await env.OBS_DB
    .prepare("SELECT observation_id, visibility, emergency_hidden, note, observed_at, taxon_label FROM observations WHERE observation_id = ?")
    .bind(share.observationId)
    .first<{ observation_id: string; visibility: string; emergency_hidden: number; note: string | null; observed_at: string | null; taxon_label?: string | null }>();

  if (!obs || obs.visibility !== "public" || Number(obs.emergency_hidden) !== 0) {
    return new Response("Not found", { status: 404 });
  }

  let placeId: string | null = null;
  let placeName: string | null = null;
  const publication = await env.OBS_DB
    .prepare("SELECT place_id FROM observation_publications WHERE observation_id = ? ORDER BY created_at ASC LIMIT 1")
    .bind(obs.observation_id)
    .first<{ place_id?: unknown }>()
    .catch(() => null);
  if (publication && typeof publication.place_id === "string" && publication.place_id.length > 0) {
    placeId = publication.place_id;
    const place = await env.OBS_DB
      .prepare("SELECT name FROM places WHERE place_id = ?")
      .bind(placeId)
      .first<{ name?: unknown }>()
      .catch(() => null);
    if (place && typeof place.name === "string" && place.name.trim().length > 0) {
      placeName = place.name.trim();
    }
  }

  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const comments = await loadObservationComments(obs.observation_id, env);
  const authenticated = Boolean(session && !session.banned);
  const defaultNote = lang === "en" ? "Field observation" : "生きものの観察記録";
  const firstLine = (obs.note ?? "").split(/\r?\n/)[0]?.trim() ?? "";
  const safeNote =
    firstLine && !containsDiscoveryPersonalInformation(obs.note ?? "") && !containsDiscoveryPersonalInformation(firstLine)
      ? firstLine.slice(0, 24)
      : defaultNote;
  const isEn = lang === "en";
  const recordName = typeof obs.taxon_label === "string" && obs.taxon_label.trim().length > 0 ? obs.taxon_label.trim() : null;
  const heading = placeName ?? recordName ?? (isEn ? "Shared record" : "共有された記録");
  const detailHref = `${prefix}/observations/${encodeURIComponent(obs.observation_id)}`;
  const observedDate = obs.observed_at ? new Date(obs.observed_at) : null;
  const observedText = observedDate && !Number.isNaN(observedDate.getTime())
    ? isEn
      ? new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(observedDate)
      : (() => {
          const parts = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(observedDate);
          const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
          return `${part("year")}年${part("month")}月${part("day")}日（${part("weekday")}）${part("hour")}:${part("minute")}`;
        })()
    : "—";
  const statusText = placeName
    ? isEn
      ? `In the ${placeName} guide · Shared with a link`
      : `${placeName}の図鑑に掲載 ・ 共有リンクで公開中`
    : isEn
      ? "Shared with a link"
      : "共有リンクで公開中";
  const bodyHtml = `<style>
      .zt-share{display:grid;gap:14px;max-width:560px;margin:0 auto;padding:20px 16px 32px;color:#17211B}
      .zt-share h1{margin:0;font-size:24px;line-height:1.35}
      .zt-share-title{margin:0;font-size:17px;font-weight:700;line-height:1.5}
      .zt-share-memo{margin:0;font-size:15px;line-height:1.7;color:#17211B}
      .zt-share-rows{margin:0;display:grid;gap:10px}
      .zt-share-row{display:grid;grid-template-columns:52px 1fr;gap:10px;font-size:15px}
      .zt-share-row dt{margin:0;color:#55615A}
      .zt-share-row dd{margin:0;font-weight:700;overflow-wrap:anywhere}
      .zt-share-actions{display:grid;gap:10px;margin-top:4px}
      .zt-share-primary{display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:12px;background:#143F2E;color:#F7F7F3;font-weight:800;font-size:16px;text-decoration:none}
      .zt-share-secondary{display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:12px;border:1px solid #143F2E;color:#143F2E;font-weight:700;font-size:16px;text-decoration:none;background:#fff}
      .zt-share-note{margin:0;font-size:13px;color:#55615A;line-height:1.7}
    </style>
    <section class="zt-share" data-share-guest-view="d8">
    <h1>${escapeHtml(heading)}</h1>
    ${placeName && recordName ? `<p class="zt-share-title">${escapeHtml(recordName)}</p>` : ""}
    <p class="zt-share-memo">${escapeHtml(safeNote)}</p>
    <dl class="zt-share-rows">
      ${placeName ? `<div class="zt-share-row"><dt>${escapeHtml(isEn ? "Place" : "場所")}</dt><dd>${escapeHtml(placeName)}</dd></div>` : ""}
      <div class="zt-share-row"><dt>${escapeHtml(isEn ? "Date" : "日時")}</dt><dd>${escapeHtml(observedText)}</dd></div>
      <div class="zt-share-row"><dt>${escapeHtml(isEn ? "Status" : "状態")}</dt><dd>${escapeHtml(statusText)}</dd></div>
    </dl>
    <div class="zt-share-actions">
      ${authenticated
        ? `<a class="zt-share-primary" href="${escapeHtml(detailHref)}">${escapeHtml(isEn ? "Open record details" : "記録の詳細を見る")}</a>`
        : `<a class="zt-share-primary" href="${escapeHtml(`${prefix}/register`)}">${escapeHtml(isEn ? "Register and add your own photos" : "登録して、自分の写真も加える")}</a>`}
      ${placeId
        ? `<a class="zt-share-secondary" href="${escapeHtml(`${prefix}/places/${encodeURIComponent(placeId)}`)}">${escapeHtml(isEn ? `See the ${placeName ?? "place"} guide` : `${placeName ?? "場所"}の図鑑を見る`)}</a>`
        : `<a class="zt-share-secondary" href="${escapeHtml(detailHref)}">${escapeHtml(isEn ? "Open record details" : "記録の詳細を見る")}</a>`}
    </div>
    <p class="zt-share-note">${escapeHtml(isEn ? "This record is public, so anyone who knows the link can view it." : "この記録は公開中のため、リンクを知っている人が見られます。")}</p>
    ${renderObservationCommentsHtml({
      observationId: obs.observation_id,
      lang,
      prefix,
      authenticated,
      comments,
    })}
  </section>`;

  const pageHtml = renderZukanCommonShell({
    lang,
    title: heading,
    activeNav: "library",
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml,
    pathname: `${prefix}/share/${token}`,
  });

  return new Response(pageHtml, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
