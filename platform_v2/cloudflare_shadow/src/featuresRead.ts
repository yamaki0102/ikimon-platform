import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import { readCompatibleSession } from "./core/shared";
import {
  parsePublicProgram,
  PUBLIC_FEATURE_PROFILE,
  PUBLIC_PROGRAM_SCHEMA_V3,
  type PublicFeature,
  type PublicFeatureBlock,
} from "../../src/services/publicProgram";
import { PUBLIC_PROGRAM_RECEIVER_SCHEMA } from "./publicProgramReceiver";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

type Lang = "ja" | "en" | "es" | "pt-br";
type SessionLike = Awaited<ReturnType<typeof readCompatibleSession>> | null;
type FeatureRow = {
  readonly session_id: string;
  readonly title: string;
  readonly started_at: string | null;
  readonly config_json: string;
};

export type PublicFeatureEntry = {
  readonly sessionId: string;
  readonly slug: string;
  readonly title: string;
  readonly lead: string;
  readonly body: readonly PublicFeatureBlock[];
  readonly author: string;
  readonly publishedAt: string;
  readonly sortOrder: number;
  readonly references: PublicFeature["references"];
};

const FEATURE_CASE_REQUEST_ID = "00000000-0000-4000-8000-000000000000";

function parseConfig(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function toFeatureEntry(row: FeatureRow, nowMs: number): PublicFeatureEntry | null {
  const config = parseConfig(row.config_json);
  if (!config) return null;
  if (config.schema !== PUBLIC_PROGRAM_RECEIVER_SCHEMA || config.source !== "nocosil") return null;
  if (config.profile !== PUBLIC_FEATURE_PROFILE || config.publicProgramSchema !== PUBLIC_PROGRAM_SCHEMA_V3) return null;
  if (config.public_listed !== true || config.program_receiver_private === true) return null;
  if (!config.feature || typeof config.feature !== "object" || Array.isArray(config.feature)) return null;
  let program;
  try {
    program = parsePublicProgram({
      schema: PUBLIC_PROGRAM_SCHEMA_V3,
      requestId: FEATURE_CASE_REQUEST_ID,
      profile: PUBLIC_FEATURE_PROFILE,
      title: row.title,
      feature: config.feature,
    }, true);
  } catch {
    return null;
  }
  const feature = program.feature;
  if (!feature || feature.status !== "published") return null;
  const publishedMs = Date.parse(feature.publishedAt);
  if (!Number.isFinite(publishedMs) || publishedMs > nowMs) return null;
  return {
    sessionId: row.session_id,
    slug: feature.slug,
    title: program.title,
    lead: feature.lead,
    body: feature.body,
    author: feature.author,
    publishedAt: feature.publishedAt,
    sortOrder: feature.sortOrder,
    references: feature.references,
  };
}

function sortFeatureEntries(entries: PublicFeatureEntry[]): PublicFeatureEntry[] {
  return entries.sort((left, right) => {
    const time = Date.parse(right.publishedAt) - Date.parse(left.publishedAt);
    if (time !== 0) return time;
    if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
    return left.sessionId.localeCompare(right.sessionId);
  });
}

async function loadFeatureRows(db: Env["OBS_DB"], slug?: string): Promise<FeatureRow[]> {
  const base = "SELECT session_id, title, started_at, config_json FROM public_feature_entries";
  const statement = db.prepare(slug ? `${base} WHERE slug = ?` : base);
  const result = await (slug ? statement.bind(slug) : statement).all<FeatureRow>();
  return result.results ?? [];
}

export async function loadPublicFeatures(db: Env["OBS_DB"], nowMs = Date.now()): Promise<PublicFeatureEntry[]> {
  const rows = await loadFeatureRows(db);
  const entries = sortFeatureEntries(rows.map((row) => toFeatureEntry(row, nowMs)).filter((entry): entry is PublicFeatureEntry => entry !== null));
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.slug)) return false;
    seen.add(entry.slug);
    return true;
  });
}

export async function loadPublicFeatureBySlug(db: Env["OBS_DB"], slug: string, nowMs = Date.now()): Promise<PublicFeatureEntry | null> {
  const rows = await loadFeatureRows(db, slug);
  const entries = sortFeatureEntries(rows.map((row) => toFeatureEntry(row, nowMs)).filter((entry): entry is PublicFeatureEntry => entry !== null));
  return entries[0] ?? null;
}

function publishedLabel(value: string, lang: Lang): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const locale = lang === "ja" ? "ja-JP" : lang === "pt-br" ? "pt-BR" : lang;
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric" }).format(date);
  } catch {
    return "";
  }
}

function blockParagraph(text: string): string {
  return escapeHtml(text).replace(/\r?\n/gu, "<br>");
}

function renderFeatureBlock(block: PublicFeatureBlock): string {
  if (block.type === "paragraph") {
    return `<p data-feature-block="paragraph">${blockParagraph(block.text)}</p>`;
  }
  if (block.type === "heading") {
    const tag = block.level === 3 ? "h3" : "h2";
    return `<${tag} data-feature-block="heading">${escapeHtml(block.text)}</${tag}>`;
  }
  if (block.type === "quote") {
    const attribution = block.attribution
      ? `<footer><cite>${escapeHtml(block.attribution)}</cite></footer>`
      : "";
    return `<blockquote data-feature-block="quote"><p>${blockParagraph(block.text)}</p>${attribution}</blockquote>`;
  }
  if (block.type === "list") {
    const tag = block.ordered ? "ol" : "ul";
    return `<${tag} data-feature-block="list">${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</${tag}>`;
  }
  const caption = block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "";
  return `<figure data-feature-block="image"><img src="${escapeHtml(block.url)}" alt="${escapeHtml(block.alt)}" loading="lazy" decoding="async">${caption}</figure>`;
}

function renderReferences(entry: PublicFeatureEntry, prefix: string): string {
  const groups: string[] = [];
  if (entry.references.places.length > 0) {
    groups.push(`<li><span>場所</span><span>${entry.references.places.map((id) => `<a href="${escapeHtml(`${prefix}/places/${encodeURIComponent(id)}`)}">${escapeHtml(id)}</a>`).join(" ")}</span></li>`);
  }
  if (entry.references.records.length > 0) {
    groups.push(`<li><span>記録</span><span>${entry.references.records.map((id) => `<a href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(id)}`)}">${escapeHtml(id)}</a>`).join(" ")}</span></li>`);
  }
  if (entry.references.species.length > 0) {
    groups.push(`<li><span>種</span><span>${entry.references.species.map((id) => `<span>${escapeHtml(id)}</span>`).join(" ")}</span></li>`);
  }
  if (groups.length === 0) return "";
  return `<section class="zf-refs" data-feature-references="1"><h2>関連する場所・記録・種</h2><ul>${groups.join("")}</ul></section>`;
}

const FEATURE_CSS = `
.zf{max-width:760px;display:grid;gap:20px}
.zf h1{margin:0;font-size:1.75rem;line-height:1.4;overflow-wrap:anywhere}
.zf-lead,.zf-item p{color:#55615a;line-height:1.8;overflow-wrap:anywhere}
.zf-meta{display:flex;flex-wrap:wrap;gap:6px 14px;color:#55615a;font-size:.875rem;margin:0}
.zf-list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.zf-item{border:1px solid #dde2dc;border-radius:16px;background:#fff}
.zf-card{display:grid;gap:8px;padding:16px 18px;color:#17211b;text-decoration:none;border-radius:16px}
.zf-card:hover{background:#f7f7f3}
.zf-card:focus-visible{outline:2px solid #143f2e;outline-offset:2px}
.zf-card h2{margin:0;font-size:1.125rem;line-height:1.5;overflow-wrap:anywhere}
.zf-card p{margin:0}
.zf-empty{padding:20px 18px;border:1px dashed #dde2dc;border-radius:16px;color:#55615a}
.zf-body{display:grid;gap:14px;line-height:1.9}
.zf-body p{margin:0;overflow-wrap:anywhere}
.zf-body h2,.zf-body h3{margin:10px 0 0;line-height:1.5;overflow-wrap:anywhere}
.zf-body blockquote{margin:0;padding:12px 16px;border-left:3px solid #143f2e;background:#f7f7f3;border-radius:0 12px 12px 0}
.zf-body blockquote footer{margin-top:6px;color:#55615a;font-size:.875rem}
.zf-body ul,.zf-body ol{margin:0;padding-left:1.4em;display:grid;gap:4px}
.zf-body figure{margin:0;display:grid;gap:6px}
.zf-body img{display:block;max-width:100%;height:auto;border-radius:14px}
.zf-body figcaption{color:#55615a;font-size:.875rem}
.zf-back{min-height:44px;display:inline-flex;align-items:center;color:#143f2e;font-weight:700;text-decoration:underline;justify-self:start}
.zf-refs{border-top:1px solid #dde2dc;padding-top:14px;display:grid;gap:8px}
.zf-refs h2{margin:0;font-size:1rem}
.zf-refs ul{margin:0;padding:0;list-style:none;display:grid;gap:6px}
.zf-refs li{display:flex;gap:8px;flex-wrap:wrap;font-size:.9375rem}
.zf-refs li>span:first-child{font-weight:700;color:#143f2e}
.zf-refs a{display:inline-flex;align-items:center;min-height:44px}
`;

function featureShell(
  lang: Lang,
  title: string,
  session: SessionLike,
  bodyHtml: string,
  pathname: string,
): Response {
  const html = renderZukanCommonShell({
    lang,
    title,
    activeNav: "none",
    authenticated: Boolean(session && !session.banned),
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: `<style>${FEATURE_CSS}</style>${bodyHtml}`,
    pathname,
  });
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-ikimon-cloudflare-native": "zukan-features",
    },
  });
}

function featureUnavailableResponse(lang: Lang): Response {
  const en = lang !== "ja";
  return new Response(en ? "Features are temporarily unavailable." : "特集を読み込めませんでした。しばらくしてからお試しください。", {
    status: 503,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "private, no-store",
      "x-ikimon-cloudflare-native": "zukan-features",
    },
  });
}

function featurePrefix(lang: Lang): string {
  return lang === "ja" ? "/ja" : `/${lang}`;
}

export async function handleFeaturesListPage(
  lang: Lang,
  session: SessionLike,
  db: Env["OBS_DB"],
): Promise<Response> {
  const prefix = featurePrefix(lang);
  const en = lang !== "ja";
  let entries: PublicFeatureEntry[];
  try {
    entries = await loadPublicFeatures(db);
  } catch {
    return featureUnavailableResponse(lang);
  }
  const itemsHtml = entries.length === 0
    ? `<p class="zf-empty" data-features-empty="1">${en ? "There are no published features yet." : "公開中の特集はまだありません。"}</p>`
    : `<ul class="zf-list" data-feature-list="1">${entries.map((entry) => {
        const date = entry.publishedAt
          ? `<time datetime="${escapeHtml(entry.publishedAt)}">${escapeHtml(publishedLabel(entry.publishedAt, lang))}</time>`
          : "";
        return `<li class="zf-item" data-feature-item="${escapeHtml(entry.slug)}"><a class="zf-card" href="${escapeHtml(`${prefix}/features/${encodeURIComponent(entry.slug)}`)}">`
          + `<h2>${escapeHtml(entry.title)}</h2>`
          + (entry.lead ? `<p>${escapeHtml(entry.lead)}</p>` : "")
          + `<p class="zf-meta">${entry.author ? `<span>${escapeHtml(entry.author)}</span>` : ""}${date}</p>`
          + `</a></li>`;
      }).join("")}</ul>`;
  const bodyHtml = `<div class="zf" data-feature-view="list">`
    + `<h1>${en ? "Features" : "特集"}</h1>`
    + `<p class="zf-lead">${en ? "Read in-depth stories about places, records and species." : "場所・記録・種をめぐる読み物です。"}</p>`
    + itemsHtml
    + `</div>`;
  return featureShell(lang, en ? "Features" : "特集", session, bodyHtml, `${prefix}/features`);
}

export async function handleFeatureDetailPage(
  slug: string,
  lang: Lang,
  session: SessionLike,
  db: Env["OBS_DB"],
): Promise<Response> {
  let entry: PublicFeatureEntry | null;
  try {
    entry = await loadPublicFeatureBySlug(db, slug);
  } catch {
    return featureUnavailableResponse(lang);
  }
  if (!entry) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const prefix = featurePrefix(lang);
  const en = lang !== "ja";
  const date = entry.publishedAt
    ? `<time datetime="${escapeHtml(entry.publishedAt)}">${escapeHtml(publishedLabel(entry.publishedAt, lang))}</time>`
    : "";
  const bodyHtml = `<article class="zf" data-feature-view="detail" data-feature-slug="${escapeHtml(entry.slug)}">`
    + `<a class="zf-back" href="${escapeHtml(`${prefix}/features`)}">${en ? "All features" : "特集一覧へ"}</a>`
    + `<header><h1>${escapeHtml(entry.title)}</h1>`
    + (entry.lead ? `<p class="zf-lead" data-feature-lead="1">${escapeHtml(entry.lead)}</p>` : "")
    + `<p class="zf-meta">${entry.author ? `<span>${escapeHtml(entry.author)}</span>` : ""}${date}</p></header>`
    + `<div class="zf-body" data-feature-body="1">${entry.body.map(renderFeatureBlock).join("")}</div>`
    + renderReferences(entry, prefix)
    + `</article>`;
  return featureShell(lang, entry.title, session, bodyHtml, `${prefix}/features/${encodeURIComponent(entry.slug)}`);
}

export async function handlePublicFeaturesRoute(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const match = url.pathname.match(/^(?:\/(ja|en|es|pt-br))?\/features(?:\/([^/]+))?\/?$/);
  if (!match) return null;
  const lang = (match[1] as Lang | undefined) ?? "ja";
  let slug: string | null = null;
  if (match[2]) {
    try {
      slug = decodeURIComponent(match[2]);
    } catch {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
  }
  const session = await readCompatibleSession(request, env).catch(() => null);
  const response = slug === null
    ? await handleFeaturesListPage(lang, session, env.OBS_DB)
    : await handleFeatureDetailPage(slug, lang, session, env.OBS_DB);
  return request.method === "HEAD"
    ? new Response(null, { status: response.status, headers: response.headers })
    : response;
}
