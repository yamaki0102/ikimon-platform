import { EVENT_CATEGORY_CHIPS } from "./externalAggregation/regionEventsPage";
import { parseEventTopic, topicLabel } from "./externalAggregation/eventTopics";
import { EVENT_PURPOSE_FILTERS, parseEventPurposeFilters } from "./externalAggregation/eventFacts";
import { purposeChipLabel } from "./externalAggregation/eventCardV2";
import { tr } from "./invasiveMapV1";
import { regionPath, resolveRegionSlugPath } from "./regionSlugs";
import { SavedItemError, savedItemsJson, type SavedDatabase } from "./savedItems";

export const EVENTS_SAVED_FILTERS_FLAG = "EVENTS_SAVED_FILTERS_V1_ENABLED";
export const SAVED_FILTER_KIND = "event_filter";
export const SAVED_FILTER_MAX = 10;
export const SAVED_FILTER_TITLE_MAX = 40;
export const SAVED_FILTER_PARAMS = ["cat", "f", "topic", "ward", "q"] as const;
export const SAVED_FILTER_PORTAL_PATH = "/community/events";
type Lang = "ja" | "en" | "es" | "pt-br";
export type FilterParams = Partial<Record<typeof SAVED_FILTER_PARAMS[number], string>>;
type Row = { object_id: string; canonical_path: string; display_title: string; state: "saved" | "removed"; revision: number; saved_at: string;
  last_command_id: string };
export type SavedFilterRow = { id: string; path: string; title: string; seen: string };
export type SavedFilterView = { top: string; action: string; css: string; script: string };
export type SavedFilterCount = { total: number; newCount: number };
export type SavedFilterCounter = (ref: { area: string; portal: boolean }, params: FilterParams, since: string | null) => Promise<SavedFilterCount | null>;
type FilterAction = "save" | "remove" | "rename";

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
const fail = (code: string, status = 400): never => { throw new SavedItemError(code, status); };
const CONTROL = /[\u0000-\u001f\u007f]/gu;
const cleanText = (raw: string): string => raw.replace(CONTROL, " ").replace(/\s+/gu, " ").trim();

export const isPortalFilterPath = (path: string): boolean => /\/community\/events(?:\?|$)/u.test(path);
const portalLabel = (lang: Lang): string => tr(lang, "浜松市周辺", "Hamamatsu area");

export function normalizeFilterParams(get: (key: string) => string | null | undefined): FilterParams {
  const out: FilterParams = {};
  for (const key of SAVED_FILTER_PARAMS) {
    const raw = (get(key) ?? "").trim();
    if (!raw) continue;
    if (key === "cat") { if (EVENT_CATEGORY_CHIPS.some((c) => c.key === raw)) out.cat = raw; }
    else if (key === "f") { const fs = parseEventPurposeFilters(raw).filter((f) => EVENT_PURPOSE_FILTERS.includes(f)); if (fs.length) out.f = fs.join(","); }
    else if (key === "q") { const q = cleanText(raw); if (q && Array.from(q).length <= SAVED_FILTER_TITLE_MAX) out.q = q; }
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
  const parts = [area, wardName, cat ? (lang === "ja" ? cat.ja : cat.en) : null, params.f ? parseEventPurposeFilters(params.f).map((f) => purposeChipLabel(lang, f)).join("・") : null, (() => { const t = parseEventTopic(params.topic); return t ? topicLabel(lang, t) : null; })(), params.q ? `「${params.q}」` : null]
    .filter((p): p is string => Boolean(p));
  const joined = parts.join(lang === "ja" ? "・" : " · ");
  return joined.length > SAVED_FILTER_TITLE_MAX ? `${joined.slice(0, SAVED_FILTER_TITLE_MAX - 1)}…` : joined;
}

const SQL_LIST = `SELECT object_id,canonical_path,display_title,updated_at FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND state='saved' ORDER BY saved_at DESC, object_id ASC LIMIT ${SAVED_FILTER_MAX}`;
const SQL_ONE = `SELECT * FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND object_id=?`;
const SQL_COUNT = `SELECT count(*) AS n FROM user_saved_items WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND state='saved'`;
const SQL_TOUCH = `UPDATE user_saved_items SET updated_at=? WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND object_id=? AND state='saved'`;
const SQL_RENAME = `UPDATE user_saved_items SET display_title=?,revision=revision+1,last_command_id=?,last_command_digest=? WHERE user_id=? AND object_kind='${SAVED_FILTER_KIND}' AND object_id=? AND state='saved' AND revision=?`;

export async function listSavedFilters(db: SavedDatabase, userId: string): Promise<SavedFilterRow[]> {
  const rows = (await db.prepare(SQL_LIST).bind(userId).all<{ object_id: string; canonical_path: string; display_title: string; updated_at: string }>()).results;
  return rows.map((r) => ({ id: r.object_id, path: r.canonical_path, title: r.display_title, seen: r.updated_at }));
}

export async function touchSavedFilter(db: SavedDatabase, userId: string, id: string, at: string = new Date().toISOString()): Promise<void> {
  await db.prepare(SQL_TOUCH).bind(at, userId, id).run();
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function renameSavedFilter(db: SavedDatabase, userId: string, id: string, rawTitle: string): Promise<string> {
  if (!/^ef[0-9a-f]{32}$/u.test(id)) return fail("event_filter_invalid");
  const title = cleanText(rawTitle);
  if (!title || Array.from(title).length > SAVED_FILTER_TITLE_MAX) return fail("event_filter_title_invalid");
  const before = await db.prepare(SQL_ONE).bind(userId, id).first<Row>();
  if (!before || before.state !== "saved") return fail("event_filter_not_found", 404);
  const commandId = `ef-${crypto.randomUUID()}`;
  await db.prepare(SQL_RENAME).bind(title, commandId, await digest(JSON.stringify([id, title, before.revision])), userId, id, before.revision).run();
  const after = await db.prepare(SQL_ONE).bind(userId, id).first<Row>();
  if (!after || after.state !== "saved") return fail("event_filter_not_found", 404);
  if (after.last_command_id !== commandId) return fail("event_filter_conflict", 409);
  return title;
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

export function parseFilterArea(path: string): { lang: Lang | null; slugPath: string; listPath: string; label: string; portal: boolean } | null {
  const portal = /^(?:\/(ja|en|es|pt-br))?\/community\/events$/u.exec(path);
  if (portal) {
    const lang = (portal[1] as Lang | undefined) ?? null;
    return { lang, slugPath: SAVED_FILTER_PORTAL_PATH, listPath: SAVED_FILTER_PORTAL_PATH, label: portalLabel(lang ?? "ja"), portal: true };
  }
  const m = /^(?:\/(ja|en|es|pt-br))?\/regions\/(jp(?:\/[A-Za-z0-9-]{1,40}){1,3})\/events$/u.exec(path);
  if (!m) return null;
  const resolved = resolveRegionSlugPath(m[2]!.split("/"));
  if (resolved?.kind !== "current" || resolved.level !== "city") return null;
  return { lang: (m[1] as Lang | undefined) ?? null, slugPath: `/regions/${m[2]}`, listPath: `/regions/${m[2]}/events`, label: resolved.label, portal: false };
}

async function wardName(obsDb: ObsDb | undefined, code: string): Promise<string | null> {
  try {
    const row = await obsDb?.prepare("SELECT name_ja FROM admin_units WHERE code=?1 AND level='ward' LIMIT 1").bind(code).first<{ name_ja: string }>();
    return row?.name_ja ?? null;
  } catch { return null; }
}

export async function handleEventFilterRequest(request: Request, db: SavedDatabase, obsDb: ObsDb | undefined, session: Session, action: FilterAction): Promise<Response> {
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
    if (action === "rename") {
      const { id, title, ...extra } = input as Record<string, unknown>;
      if (Object.keys(extra).length || typeof id !== "string" || typeof title !== "string" || title.length > 400) return fail("event_filter_invalid");
      return savedItemsJson({ ok: true, title: await renameSavedFilter(db, session.userId, id, title) });
    }
    const { path, query, ...rest } = input as Record<string, unknown>;
    if (Object.keys(rest).length || typeof path !== "string" || typeof query !== "string" || path.length > 200 || query.length > 300) return fail("event_filter_invalid");
    const area = parseFilterArea(path);
    if (!area) return fail("event_filter_path_invalid");
    const search = new URLSearchParams(query);
    const params = normalizeFilterParams((k) => search.get(k));
    if (area.portal) { delete params.cat; delete params.topic; delete params.ward; }
    const ward = params.ward ? await wardName(obsDb, params.ward) : null;
    if (params.ward && !ward) delete params.ward;
    if (!filterQuery(params)) return fail("event_filter_empty");
    const lang: Lang = area.lang ?? "ja";
    const id = await filterObjectId(area.slugPath, params);
    const result = await changeSavedFilter(db, session.userId, {
      id,
      path: `/${lang}${area.listPath}?${filterQuery(params)}`,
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
.re-saved-l{display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:700;color:var(--ink,#17211B)}
button.rs-chip{font-family:inherit;cursor:pointer}
.re-save-msg{display:inline-flex;align-items:center;min-height:44px;font-size:14px;color:var(--ink,#17211B)}
.re-chips[data-saved-filters]{display:flex;flex-wrap:nowrap;align-items:center;gap:8px;overflow-x:auto;overflow-y:hidden;max-width:100%;min-width:0;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.re-chips[data-saved-filters]::-webkit-scrollbar{display:none}
.re-chips[data-saved-filters]>*{flex:none}
.re-chips[data-saved-filters] .re-saved-l{white-space:nowrap}
.ef-row{display:inline-flex;align-items:center;flex-wrap:nowrap;gap:6px}
.ef-pill{position:relative;display:inline-flex;align-items:center;flex:none}
.re-chips .ef-pill>a.rs-chip{height:44px;box-sizing:border-box;padding-right:46px;white-space:nowrap}
.re-chips .ef-pill>button.ef-b{position:absolute;right:2px;top:0;width:44px;min-width:44px;height:44px;min-height:44px;padding:0;margin:0;border:0;background:transparent;color:#143F2E;border-radius:999px;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center}
.re-chips .ef-pill:has(>a[aria-current="true"])>button.ef-b{color:#F7F7F3}
.ef-row[data-ef-editing]>.ef-pill,.ef-row[data-ef-editing]>.ef-acts{display:none}
.ef-acts,.ef-ed{display:inline-flex;align-items:center;flex-wrap:nowrap;gap:6px}
.ef-acts[hidden]{display:none}
.ef-acts .rs-chip,.ef-ed .rs-chip{white-space:nowrap}
.ef-t{white-space:nowrap}
.ef-n{margin-left:8px;font-size:13px;font-weight:700;opacity:.75}
.ef-new{margin-left:8px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;color:#F7F7F3;background:#143F2E}
.ef-in{min-height:44px;min-width:0;width:12em;flex:none;max-width:100%;padding:0 14px;font:inherit;font-size:15px;color:#17211B;background:#F7F7F3;border:1.5px solid #143F2E;border-radius:999px}
.ep .rs-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:14px 0 0}
.ep .rs-chip{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:999px;border:1.5px solid #143F2E;background:#F7F7F3;color:#143F2E;font-size:14.5px;font-weight:800;text-decoration:none;white-space:nowrap}
.ep .rs-chip[aria-current="true"]{background:#143F2E;color:#F7F7F3}
.ep .ef-new{background:#F7F7F3;color:#143F2E}
.ep .rs-chip[aria-current="true"] .ef-n{opacity:1}
.ep .re-saved-l,.ep .re-save-msg{color:#17211B}
`;

const SCRIPT = `(function(){if(window.__efB)return;window.__efB=1;
function post(u,b){return fetch(u,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}},function(){return{ok:r.ok,j:{}}})})}
function msg(t){var m=document.querySelector('[data-ef-msg]');if(m)m.textContent=t||''}
function lab(k){var n=document.querySelector('[data-ef-l-'+k+']');return n?n.getAttribute('data-ef-l-'+k):''}
function paint(b,on){b.setAttribute('data-ef-saved',on?'1':'0');b.setAttribute('aria-pressed',on?'true':'false');if(on)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current');b.textContent=on?b.getAttribute('data-ef-l-saved'):b.getAttribute('data-ef-l-save')}
function closeEdit(row){var ed=row.querySelector('.ef-ed');if(ed)ed.remove();row.removeAttribute('data-ef-editing')}
function mk(tag,cls,attr,text){var e=document.createElement(tag);if(cls)e.className=cls;if(attr)e.setAttribute(attr,'1');if(text)e.textContent=text;return e}
document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-ef-save],[data-ef-menu],[data-ef-rename],[data-ef-del],[data-ef-ok],[data-ef-cancel]'):null;if(!t)return;
var row=t.closest('[data-ef-row]');
if(t.hasAttribute('data-ef-save')){var on=t.getAttribute('data-ef-saved')==='1';t.disabled=true;msg('');
post('/api/v1/me/event-filters/'+(on?'remove':'save'),{path:t.getAttribute('data-ef-path'),query:t.getAttribute('data-ef-query')}).then(function(x){t.disabled=false;
if(x.ok){if(on){paint(t,false);var r=document.querySelector('[data-ef-row="'+t.getAttribute('data-ef-id')+'"]');if(r)r.remove()}else location.reload();return}
msg(t.getAttribute(x.j&&x.j.error==='event_filter_limit'?'data-ef-l-limit':'data-ef-l-fail'))}).catch(function(){t.disabled=false;msg(t.getAttribute('data-ef-l-fail'))});return}
if(!row)return;
if(t.hasAttribute('data-ef-menu')){var a=row.querySelector('.ef-acts');if(!a)return;var open=a.hidden;a.hidden=!open;t.setAttribute('aria-expanded',open?'true':'false');return}
if(t.hasAttribute('data-ef-rename')){var cur=row.querySelector('.ef-t');var inp=mk('input','ef-in');inp.type='text';inp.maxLength=40;inp.value=cur?cur.textContent:'';inp.setAttribute('aria-label',lab('name'));
var ed=mk('span','ef-ed');ed.appendChild(inp);ed.appendChild(mk('button','rs-chip ef-b','data-ef-ok',lab('ok')));ed.appendChild(mk('button','rs-chip ef-b','data-ef-cancel',lab('cancel')));
ed.querySelectorAll('button').forEach(function(x){x.type='button'});row.appendChild(ed);row.setAttribute('data-ef-editing','1');inp.focus();inp.select();return}
if(t.hasAttribute('data-ef-cancel')){closeEdit(row);return}
if(t.hasAttribute('data-ef-ok')){var inp2=row.querySelector('.ef-in');var v=inp2?inp2.value.trim():'';if(!v){msg(lab('fail'));return}t.disabled=true;msg('');
post('/api/v1/me/event-filters/rename',{id:row.getAttribute('data-ef-row'),title:v}).then(function(x){t.disabled=false;if(x.ok){var tt=row.querySelector('.ef-t');if(tt)tt.textContent=x.j&&x.j.title?x.j.title:v;closeEdit(row);var ac=row.querySelector('.ef-acts');if(ac)ac.hidden=true;return}msg(lab('fail'))}).catch(function(){t.disabled=false;msg(lab('fail'))});return}
if(t.hasAttribute('data-ef-del')){t.disabled=true;msg('');
post('/api/v1/me/event-filters/remove',{path:row.getAttribute('data-ef-path'),query:row.getAttribute('data-ef-query')}).then(function(x){t.disabled=false;if(x.ok){var id=row.getAttribute('data-ef-row');var b=document.querySelector('[data-ef-save][data-ef-id="'+id+'"]');if(b)paint(b,false);row.remove();return}msg(lab('fail'))}).catch(function(){t.disabled=false;msg(lab('fail'))})}});
document.addEventListener('keydown',function(e){var el=e.target;if(!el||!el.classList||!el.classList.contains('ef-in'))return;var row=el.closest('[data-ef-row]');if(!row)return;
if(e.key==='Enter'){e.preventDefault();var b=row.querySelector('[data-ef-ok]');if(b)b.click()}else if(e.key==='Escape'){closeEdit(row)}});})();`;

export async function buildSavedFilterView(db: SavedDatabase, session: Session, input: {
  lang: Lang; area: string; nonce: string | null | undefined; params: FilterParams; portal?: boolean; now?: Date; count?: SavedFilterCounter; externalScript?: boolean;
}): Promise<SavedFilterView | undefined> {
  if (!session || session.banned) return undefined;
  try {
    const { lang, area } = input;
    const portal = input.portal === true;
    const areaKey = portal ? SAVED_FILTER_PORTAL_PATH : regionPath(lang, area).replace(/^\/(?:ja|en|es|pt-br)/u, "");
    const base = portal ? `/${lang}${SAVED_FILTER_PORTAL_PATH}` : regionPath(lang, area, "/events");
    const query = filterQuery(input.params);
    const id = query ? await filterObjectId(areaKey, input.params) : null;
    const rows = (await listSavedFilters(db, session.userId)).filter((r) => isPortalFilterPath(r.path) === portal);
    const counts = new Map<string, SavedFilterCount | null>();
    const counter = input.count;
    if (counter) {
      await Promise.all(rows.map(async (r) => {
        const [pathOnly = "", qs = ""] = r.path.split("?");
        try {
          const search = new URLSearchParams(qs);
          counts.set(r.id, await counter({ area: parseFilterArea(pathOnly)?.label ?? area, portal }, normalizeFilterParams((k) => search.get(k)), r.id === id ? null : r.seen));
        } catch { counts.set(r.id, null); }
      }));
    }
    if (id && rows.some((r) => r.id === id)) await touchSavedFilter(db, session.userId, id, (input.now ?? new Date()).toISOString()).catch(() => undefined);
    const script = `<script${input.nonce ? ` nonce="${esc(input.nonce)}"` : ""}>${SCRIPT}</script>`;
    const msgSpan = `<span class="re-save-msg" role="status" data-ef-msg="1"></span>`;
    const hasAction = Boolean(query);
    const external = input.externalScript === true;
    const label = tr(lang, "保存した条件", "Saved filters");
    const renderRow = (r: SavedFilterRow): string => {
      const [pathOnly = "", qs = ""] = r.path.split("?");
      const c = counts.get(r.id);
      const cur = r.id === id;
      const n = c ? `<span class="ef-n">${esc(tr(lang, `${c.total}件`, String(c.total)))}</span>` : "";
      const badge = c && !cur && c.newCount > 0 ? `<span class="ef-new">${esc(tr(lang, `新着 ${c.newCount}`, `${c.newCount} new`))}</span>` : "";
      return `<span class="ef-row" data-ef-row="${esc(r.id)}" data-ef-path="${esc(pathOnly)}" data-ef-query="${esc(qs)}"><span class="ef-pill">`
        + `<a class="rs-chip" href="${esc(r.path)}"${cur ? ' aria-current="true"' : ""}><span class="ef-t">${esc(r.title)}</span>${n}${badge}</a>`
        + `<button type="button" class="rs-chip ef-b" data-ef-menu="1" aria-expanded="false" aria-label="${esc(tr(lang, "この条件の操作", "Filter actions"))}">…</button></span>`
        + `<span class="ef-acts" hidden><button type="button" class="rs-chip ef-b" data-ef-rename="1">${esc(tr(lang, "名前を変える", "Rename"))}</button><button type="button" class="rs-chip ef-b" data-ef-del="1">${esc(tr(lang, "削除", "Delete"))}</button></span></span>`;
    };
    const top = rows.length
      ? `<nav class="rs-chips re-chips" aria-label="${esc(label)}" data-saved-filters="1" data-ef-l-ok="${esc(tr(lang, "保存", "Save"))}" data-ef-l-cancel="${esc(tr(lang, "やめる", "Cancel"))}" data-ef-l-name="${esc(tr(lang, "条件の名前", "Filter name"))}" data-ef-l-fail="${esc(tr(lang, "変更できませんでした。しばらくしてからもう一度お試しください。", "Could not update. Please try again later."))}"><span class="re-saved-l">${esc(label)}</span>${rows.map(renderRow).join("")}${hasAction ? "" : msgSpan}</nav>${hasAction || external ? "" : script}`
      : "";
    let action = "";
    if (hasAction) {
      const saved = rows.some((r) => r.id === id);
      const lbl = tr(lang, "この条件を保存", "Save this filter");
      const labelOn = tr(lang, "保存済み", "Saved");
      action = `<div class="rs-chips re-chips" data-ef-actions="1"><button type="button" class="rs-chip" data-ef-save="1" data-ef-saved="${saved ? "1" : "0"}" aria-pressed="${saved}"${saved ? ' aria-current="true"' : ""}`
        + ` data-ef-id="${esc(id)}" data-ef-path="${esc(base)}" data-ef-query="${esc(query)}" data-ef-l-save="${esc(lbl)}" data-ef-l-saved="${esc(labelOn)}"`
        + ` data-ef-l-limit="${esc(tr(lang, `保存できる条件は${SAVED_FILTER_MAX}件までです。保存した条件の「…」から削除できます。`, `You can save up to ${SAVED_FILTER_MAX} filters. Delete one from the menu on a saved filter.`))}"`
        + ` data-ef-l-fail="${esc(tr(lang, "保存できませんでした。しばらくしてからもう一度お試しください。", "Could not save. Please try again later."))}">${esc(saved ? labelOn : lbl)}</button>${msgSpan}</div>${external ? "" : script}`;
    }
    if (!top && !action && !external) return undefined;
    return { top, action, css: CSS, script: external ? script : "" };
  } catch { return undefined; }
}
