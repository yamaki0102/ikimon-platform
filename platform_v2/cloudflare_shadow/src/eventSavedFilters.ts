import { EVENT_CATEGORY_CHIPS } from "./externalAggregation/regionEventsPage";
import { parseEventTopic, topicLabel } from "./externalAggregation/eventTopics";
import { EVENT_PURPOSE_FILTERS, parseEventPurposeFilter } from "./externalAggregation/eventFacts";
import { purposeChipLabel } from "./externalAggregation/eventCardV2";
import { tr } from "./invasiveMapV1";
import { regionPath, resolveRegionSlugPath } from "./regionSlugs";
import { SavedItemError, savedItemsJson, type SavedDatabase } from "./savedItems";

export const EVENTS_SAVED_FILTERS_FLAG = "EVENTS_SAVED_FILTERS_V1_ENABLED";
export const SAVED_FILTER_KIND = "event_filter";
export const SAVED_FILTER_MAX = 10;
export const SAVED_FILTER_PARAMS = ["cat", "f", "topic", "ward"] as const;
type Lang = "ja" | "en" | "es" | "pt-br";
export type FilterParams = Partial<Record<typeof SAVED_FILTER_PARAMS[number], string>>;
type Row = { object_id: string; canonical_path: string; display_title: string; state: "saved" | "removed"; revision: number; saved_at: string;
  last_command_id: string };
export type SavedFilterRow = { id: string; path: string; title: string };
export type SavedFilterView = { top: string; action: string; css: string };

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
const fail = (code: string, status = 400): never => { throw new SavedItemError(code, status); };

export function normalizeFilterParams(get: (key: string) => string | null | undefined): FilterParams {
  const out: FilterParams = {};
  for (const key of SAVED_FILTER_PARAMS) {
    const raw = (get(key) ?? "").trim();
    if (!raw) continue;
    if (key === "cat") { if (EVENT_CATEGORY_CHIPS.some((c) => c.key === raw)) out.cat = raw; }
    else if (key === "f") { const f = parseEventPurposeFilter(raw); if (f && EVENT_PURPOSE_FILTERS.includes(f)) out.f = f; }
    else if (key === "ward") { if (/^[0-9A-Za-z_-]{1,20}$/u.test(raw)) out.ward = raw; }
    else if (raw.length <= 40 && !/[\u0000-\u001f\u007f&=#?%+]/u.test(raw)) out.topic = raw;
  }
  return out;
}

export const filterQuery = (params: FilterParams): string =>
  SAVED_FILTER_PARAMS.filter((k) => params[k]).map((k) => `${k}=${encodeURIComponent(params[k]!)}`).join("&");

export async function filterObjectId(areaPath: string, params: FilterParams): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${areaPath}?${filterQuery(params)}`));
  return `ef${Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32)}`;
}

export function filterTitle(lang: Lang, area: string, params: FilterParams, wardName: string | null): string {
  const cat = EVENT_CATEGORY_CHIPS.find((c) => c.key === params.cat);
  const parts = [area, wardName, cat ? (lang === "ja" ? cat.ja : cat.en) : null, params.f ? purposeChipLabel(lang, params.f as never) : null, (() => { const t = parseEventTopic(params.topic); return t ? topicLabel(lang, t) : null; })()]
    .filter((p): p is string => Boolean(p));
  const joined = parts.join(lang === "ja" ? "・" : " · ");
  return joined.length > 40 ? `${joined.slice(0, 39)}…` : joined;
}

const SQL_LIST = `SELECT object_id,canonical_path,display_title FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND state='saved' ORDER BY updated_at DESC, object_id ASC LIMIT ${SAVED_FILTER_MAX}`;
const SQL_ONE = `SELECT * FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND object_id=?`;
const SQL_COUNT = `SELECT count(*) AS n FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND state='saved'`;

export async function listSavedFilters(db: SavedDatabase, userId: string): Promise<SavedFilterRow[]> {
  const rows = (await db.prepare(SQL_LIST).bind(userId).all<{ object_id: string; canonical_path: string; display_title: string }>()).results;
  return rows.map((r) => ({ id: r.object_id, path: r.canonical_path, title: r.display_title }));
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function changeSavedFilter(
  db: SavedDatabase,
  userId: string,
  input: { id: string; path: string; title: string; state: "saved" | "removed" },
  at: string = new Date().toISOString(),
): Promise<{ saved: boolean; count: number }> {
  const before = await db.prepare(SQL_ONE).bind(userId, input.id).first<Row>();
  const count = async (): Promise<number> => Number((await db.prepare(SQL_COUNT).bind(userId).first<{ n: number }>())?.n ?? 0);
  if (input.state === "saved" && before?.state === "saved") return { saved: true, count: await count() };
  if (input.state === "removed" && before?.state !== "saved") return { saved: false, count: await count() };
  if (input.state === "saved" && (await count()) >= SAVED_FILTER_MAX) return fail("event_filter_limit", 409);
  const expected = Number(before?.revision ?? 0);
  const next = expected + 1;
  const commandId = `ef-${crypto.randomUUID()}`;
  const fingerprint = await digest(JSON.stringify([input, expected]));
  const key = [userId, SAVED_FILTER_KIND, input.id];
  const sql = `INSERT INTO user_saved_items
    (user_id,object_kind,object_id,canonical_path,display_title,state,revision,last_command_id,last_command_digest,saved_at,updated_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (? = 0 OR EXISTS
      (SELECT 1 FROM user_saved_items WHERE user_id=? AND object_kind=? AND object_id=? AND revision=?))
      AND (? = 'removed' OR (SELECT count(*) FROM user_saved_items WHERE user_id=? AND object_kind=? AND state='saved') < ?)
    ON CONFLICT(user_id,object_kind,object_id) DO UPDATE SET
      canonical_path=excluded.canonical_path,display_title=excluded.display_title,state=excluded.state,
      revision=excluded.revision,last_command_id=excluded.last_command_id,last_command_digest=excluded.last_command_digest,
      saved_at=excluded.saved_at,updated_at=excluded.updated_at
    WHERE user_saved_items.revision = ?`;
  await db.prepare(sql).bind(...key, input.path, input.title, input.state, next, commandId, fingerprint, input.state === "saved" ? at : before?.saved_at ?? at, at,
    expected, ...key, expected, input.state, userId, SAVED_FILTER_KIND, SAVED_FILTER_MAX, expected).run();
  const after = await db.prepare(SQL_ONE).bind(userId, input.id).first<Row>();
  if (!after || after.last_command_id !== commandId) {
    if (input.state === "saved" && (await count()) >= SAVED_FILTER_MAX) return fail("event_filter_limit", 409);
    return fail("event_filter_conflict", 409);
  }
  return { saved: after.state === "saved", count: await count() };
}

type Session = { userId: string; banned?: boolean | null } | null;
type ObsDb = { prepare(sql: string): { bind(...v: unknown[]): { first<T>(): Promise<T | null> } } };

export function parseFilterArea(path: string): { lang: Lang | null; slugPath: string; label: string } | null {
  const m = /^(?:\/(ja|en|es|pt-br))?\/regions\/(jp(?:\/[A-Za-z0-9-]{1,40}){1,3})\/events$/u.exec(path);
  if (!m) return null;
  const resolved = resolveRegionSlugPath(m[2]!.split("/"));
  if (resolved?.kind !== "current" || resolved.level !== "city") return null;
  return { lang: (m[1] as Lang | undefined) ?? null, slugPath: `/regions/${m[2]}`, label: resolved.label };
}

async function wardName(obsDb: ObsDb | undefined, code: string): Promise<string | null> {
  try {
    const row = await obsDb?.prepare("SELECT name_ja FROM admin_units WHERE code=?1 AND level='ward' LIMIT 1").bind(code).first<{ name_ja: string }>();
    return row?.name_ja ?? null;
  } catch { return null; }
}

export async function handleEventFilterRequest(request: Request, db: SavedDatabase, obsDb: ObsDb | undefined, session: Session, action: "save" | "remove"): Promise<Response> {
  if (!session || session.banned) return savedItemsJson({ error: "session_required" }, 401);
  if (request.method !== "POST") return savedItemsJson({ error: "method_not_allowed" }, 405);
  const url = new URL(request.url);
  try {
    if (request.headers.get("origin") !== url.origin || request.headers.get("sec-fetch-site") === "cross-site") return fail("event_filter_origin_denied", 403);
    if (!/^application\/json(?:;|$)/iu.test(request.headers.get("content-type") ?? "")) return fail("event_filter_content_type_invalid", 415);
    const text = await request.text();
    if (text.length > 2048) return fail("event_filter_payload_too_large", 413);
    let input: unknown;
    try { input = JSON.parse(text); } catch { return fail("event_filter_invalid"); }
    if (!input || typeof input !== "object" || Array.isArray(input)) return fail("event_filter_invalid");
    const { path, query, ...rest } = input as Record<string, unknown>;
    if (Object.keys(rest).length || typeof path !== "string" || typeof query !== "string" || path.length > 200 || query.length > 300) return fail("event_filter_invalid");
    const area = parseFilterArea(path);
    if (!area) return fail("event_filter_path_invalid");
    const search = new URLSearchParams(query);
    const params = normalizeFilterParams((k) => search.get(k));
    const ward = params.ward ? await wardName(obsDb, params.ward) : null;
    if (params.ward && !ward) delete params.ward;
    if (!filterQuery(params)) return fail("event_filter_empty");
    const lang: Lang = area.lang ?? "ja";
    const id = await filterObjectId(area.slugPath, params);
    const result = await changeSavedFilter(db, session.userId, {
      id,
      path: `/${lang}${area.slugPath}/events?${filterQuery(params)}`,
      title: filterTitle(lang, area.label, params, ward),
      state: action === "save" ? "saved" : "removed",
    });
    return savedItemsJson({ ok: true, ...result });
  } catch (error) {
    if (error instanceof SavedItemError) return savedItemsJson({ error: error.code }, error.status);
    return savedItemsJson({ error: "saved_storage_unavailable" }, 503);
  }
}

const CSS = `
.re-saved-l{display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:700;color:var(--ink)}
button.rs-chip{font-family:inherit;cursor:pointer}
.re-save-msg{display:inline-flex;align-items:center;min-height:44px;font-size:14px;color:var(--ink)}
`;

const SCRIPT = `(function(){var b=document.querySelector('[data-ef-save]');if(!b)return;var m=document.querySelector('[data-ef-msg]');
function paint(on){b.setAttribute('data-ef-saved',on?'1':'0');b.setAttribute('aria-pressed',on?'true':'false');if(on)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current');b.textContent=on?b.getAttribute('data-ef-l-saved'):b.getAttribute('data-ef-l-save')}
b.addEventListener('click',function(){var on=b.getAttribute('data-ef-saved')==='1';b.disabled=true;m.textContent='';
fetch('/api/v1/me/event-filters/'+(on?'remove':'save'),{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({path:b.getAttribute('data-ef-path'),query:b.getAttribute('data-ef-query')})})
.then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){b.disabled=false;
if(x.ok){paint(!on);return}m.textContent=b.getAttribute(x.j&&x.j.error==='event_filter_limit'?'data-ef-l-limit':'data-ef-l-fail')})
.catch(function(){b.disabled=false;m.textContent=b.getAttribute('data-ef-l-fail')})})})();`;

export async function buildSavedFilterView(db: SavedDatabase, session: Session, input: {
  lang: Lang; area: string; nonce: string | null | undefined; params: FilterParams;
}): Promise<SavedFilterView | undefined> {
  if (!session || session.banned) return undefined;
  try {
    const { lang, area } = input;
    const rows = await listSavedFilters(db, session.userId);
    const base = regionPath(lang, area, "/events");
    const query = filterQuery(input.params);
    const top = rows.length
      ? `<nav class="rs-chips re-chips" aria-label="${esc(tr(lang, "保存した条件", "Saved filters"))}" data-saved-filters="1"><span class="re-saved-l">${esc(tr(lang, "保存した条件", "Saved filters"))}</span>${rows.map((r) => `<a class="rs-chip" href="${esc(r.path)}">${esc(r.title)}</a>`).join("")}</nav>`
      : "";
    let action = "";
    if (query) {
      const id = await filterObjectId(regionPath(lang, area).replace(/^\/(?:ja|en|es|pt-br)/u, ""), input.params);
      const saved = rows.some((r) => r.id === id);
      const label = tr(lang, "この条件を保存", "Save this filter");
      const labelOn = tr(lang, "保存済み", "Saved");
      action = `<div class="rs-chips re-chips" data-ef-actions="1"><button type="button" class="rs-chip" data-ef-save="1" data-ef-saved="${saved ? "1" : "0"}" aria-pressed="${saved}"${saved ? ' aria-current="true"' : ""}`
        + ` data-ef-path="${esc(base)}" data-ef-query="${esc(query)}" data-ef-l-save="${esc(label)}" data-ef-l-saved="${esc(labelOn)}"`
        + ` data-ef-l-limit="${esc(tr(lang, `保存できる条件は${SAVED_FILTER_MAX}件までです。保存した条件のページで「保存済み」を押すと外せます。`, `You can save up to ${SAVED_FILTER_MAX} filters. Open a saved filter and press Saved to remove it.`))}"`
        + ` data-ef-l-fail="${esc(tr(lang, "保存できませんでした。しばらくしてからもう一度お試しください。", "Could not save. Please try again later."))}">${esc(saved ? labelOn : label)}</button><span class="re-save-msg" role="status" data-ef-msg="1"></span></div>`
        + `<script${input.nonce ? ` nonce="${esc(input.nonce)}"` : ""}>${SCRIPT}</script>`;
    }
    if (!top && !action) return undefined;
    return { top, action, css: CSS };
  } catch { return undefined; }
}
