import { publicLangFromPath } from "./core/shared";
import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { MONITORING_SITE_CSS } from "./monitoringSitePage";
import { monitoringFlagAllows, type MonitoringSite } from "./monitoringSites";
import { listMonitoringSites } from "./monitoringSiteStore";
import type { FeatureRolloutEnvironment, ViewerIdentity } from "./prototype-flags";
import { WALK_EXPERIENCE_CSS, loadWalkExperienceView, renderWalkAfterBlock, type WalkAfterView } from "./walkExperienceView";
import { loadSiteData } from "./monitoringSiteData";

type Lang = "ja" | "en" | "es" | "pt-br";
type Stmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>; run(): Promise<unknown> } };
export type WalkDb = { prepare(sql: string): Stmt };

export type AudioRow = { segment_id: string; recorded_at: string; duration_sec: number | null; meta_json: string | null; privacy_status?: string | null; voice_flag?: number | null; storage_key?: string | null };
export type PhotoRow = { observation_id: string; observed_at: string; trigger: string | null; emergency_hidden?: number | null };
export type Decision = "keep" | "later" | "drop";
export type WalkCandidate =
  | { kind: "audio"; id: string; at: string; durationSec: number; decision: Decision | null; playUrl: string; placeLabel?: string | null }
  | { kind: "photo"; id: string; at: string; trigger: string; decision: Decision | null; openHref: string };

const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const parse = (s: string | null | undefined): Record<string, unknown> => { try { const v = JSON.parse(s ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; } };
const decisionOf = (meta: Record<string, unknown>): Decision | null => {
  const w = meta.monitoringWalk;
  const d = w && typeof w === "object" ? (w as Record<string, unknown>).decision : null;
  return d === "keep" || d === "later" || d === "drop" ? d : null;
};

export const WALK_AUDIO_SQL = `SELECT segment_id, recorded_at, duration_sec, meta_json FROM fieldscan_audio_segments
  WHERE session_id = ?1 AND user_id = ?2 AND privacy_status = 'clean' AND COALESCE(voice_flag, 0) = 0 AND storage_key IS NOT NULL
  ORDER BY recorded_at ASC LIMIT 200`;
export const WALK_PHOTO_SQL = `SELECT o.observation_id, o.observed_at, json_extract(c.source_payload_json, '$.walk.trigger') AS trigger
  FROM civic_observation_contexts c JOIN observations o ON o.observation_id = c.visit_id
  WHERE o.owner_user_id = ?2 AND json_extract(c.source_payload_json, '$.walk.session') = ?1 AND COALESCE(o.emergency_hidden, 0) = 0
  ORDER BY o.observed_at ASC LIMIT 200`;

export function buildWalkCandidates(audio: readonly AudioRow[], photos: readonly PhotoRow[], prefix: string): WalkCandidate[] {
  const out: WalkCandidate[] = [];
  for (const r of audio) {
    if (r.privacy_status != null && r.privacy_status !== "clean") continue;
    if (r.voice_flag) continue;
    const meta = parse(r.meta_json);
    const d = decisionOf(meta);
    if (d === "drop") continue;
    const walkMeta = meta.monitoringWalk && typeof meta.monitoringWalk === "object" ? meta.monitoringWalk as Record<string, unknown> : {};
    const placeRaw = meta.placeLabel ?? meta.place_label ?? walkMeta.placeLabel ?? walkMeta.place_label;
    const placeLabel = typeof placeRaw === "string" && placeRaw.trim() !== "" ? placeRaw.trim() : null;
    out.push({ kind: "audio", id: r.segment_id, at: r.recorded_at, durationSec: Number(r.duration_sec ?? 0), decision: d, playUrl: `/api/v1/fieldscan/audio/segment/${encodeURIComponent(r.segment_id)}`, placeLabel });
  }
  const seen = new Set<string>();
  for (const r of photos) {
    if (r.emergency_hidden || seen.has(r.observation_id)) continue;
    seen.add(r.observation_id);
    out.push({ kind: "photo", id: r.observation_id, at: r.observed_at, trigger: r.trigger ?? "motion", decision: null, openHref: `${prefix}/observations/${encodeURIComponent(r.observation_id)}` });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

export async function loadWalkCandidates(db: WalkDb | null | undefined, userId: string, sessionId: string, prefix: string): Promise<WalkCandidate[]> {
  if (!db || !userId || !sessionId) return [];
  const q = async <T>(sql: string): Promise<T[]> => { try { return ((await db.prepare(sql).bind(sessionId, userId).all<T>()).results ?? []) as T[]; } catch { return []; } };
  const [audio, photos] = await Promise.all([q<AudioRow>(WALK_AUDIO_SQL), q<PhotoRow>(WALK_PHOTO_SQL)]);
  return buildWalkCandidates(audio, photos, prefix);
}

export const WALK_DECISION_SQL = `UPDATE fieldscan_audio_segments
  SET meta_json = json_set(CASE WHEN json_valid(meta_json) THEN meta_json ELSE '{}' END, '$.monitoringWalk', json_object('decision', ?1, 'decidedAt', ?2)),
      privacy_status = CASE WHEN ?1 = 'drop' THEN 'discarded' ELSE privacy_status END,
      updated_at = CURRENT_TIMESTAMP
  WHERE segment_id = ?3 AND user_id = ?4 AND privacy_status = 'clean'`;

export async function applyAudioDecision(db: WalkDb, userId: string, segmentId: string, decision: string, now: Date = new Date()): Promise<boolean> {
  if (!userId || !segmentId || (decision !== "keep" && decision !== "later" && decision !== "drop")) return false;
  await db.prepare(WALK_DECISION_SQL).bind(decision, now.toISOString(), segmentId, userId).run();
  return true;
}

export const walkAccessFromStore = async (db: WalkDb | null | undefined, env: FeatureRolloutEnvironment, session: ViewerIdentity | null | undefined, now?: Date): Promise<MonitoringSite | null> => {
  if (!monitoringFlagAllows(env, session, now)) return null;
  const sites = await listMonitoringSites(db);
  return sites[0] ?? null;
};

const CSS = `${MONITORING_SITE_CSS}${WALK_EXPERIENCE_CSS}
.zc{max-width:480px;margin:0 auto;padding:4px 16px 48px}
.zc h1{font-size:24px;font-weight:800;line-height:1.35;margin:6px 0 0}
.zc h2{font-size:17px;font-weight:800;margin:0 0 10px}
.zc section{margin-top:24px}
.zc-sub{color:#44546E;font-size:14px;margin:2px 0 0}
.zc-card{background:#fff;border:1px solid #DFE3DC;border-radius:16px;padding:15px 16px;margin-bottom:12px}
.zc-card.dim{opacity:.55}
.zc-meta{display:flex;gap:8px;align-items:center}
.zc-kind{font-size:12.5px;font-weight:800;color:#143F2E;background:#EDF1EA;border-radius:999px;padding:4px 11px;white-space:nowrap}
.zc-when{color:#44546E;font-size:13px;font-weight:600}
.zc-ttl{font-weight:800;font-size:16.5px;margin:8px 0 0}
.zc-fact{color:#44546E;font-size:14px;margin:2px 0 0}
.zc-audio{width:100%;margin-top:11px;min-height:44px}
.zc-acts{display:flex;gap:8px;margin-top:12px}
.zc-acts button,.zc-acts a{flex:1;min-height:44px;border-radius:11px;font-size:14.5px;font-weight:800;border:1px solid #DFE3DC;background:#fff;color:#17211B;white-space:nowrap;display:flex;align-items:center;justify-content:center;text-decoration:none}
.zc-acts .keep{background:#143F2E;color:#fff;border-color:#143F2E}
.zc-acts .drop{color:#44546E}
.zc-done{margin:12px 0 0;color:#143F2E;font-weight:800;font-size:14.5px}
.zc-empty{color:#44546E;font-size:14px;margin:0}
`;

const CLIENT = `(function(){
function post(id,decision){return fetch('/api/v1/monitoring/walks/segments/'+encodeURIComponent(id)+'/decision',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({decision:decision})}).then(function(r){return r.json();});}
function hide(id){return fetch('/api/v1/observations/'+encodeURIComponent(id)+'/hide',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}).then(function(r){return r.json();});}
Array.prototype.forEach.call(document.querySelectorAll('[data-zc-act]'),function(b){b.addEventListener('click',function(){var card=b.closest('[data-zc-card]');var kind=card.getAttribute('data-zc-kind'),id=card.getAttribute('data-zc-card'),d=b.getAttribute('data-zc-act');b.disabled=true;var p=kind==='audio'?post(id,d):(d==='drop'?hide(id):Promise.resolve({ok:true}));p.then(function(j){if(!j||!j.ok){b.disabled=false;return;}card.classList.add('dim');var a=card.querySelector('.zc-acts');if(d==='keep'){a.outerHTML='<p class="zc-done">'+card.getAttribute('data-zc-done')+'</p>';}else if(d==='drop'){card.hidden=true;}else{b.disabled=false;}}).catch(function(){b.disabled=false;});});});
})();`;

const timeText = (iso: string): string => { const x = /T(\d{2}):(\d{2})/.exec(iso); return x ? `${x[1]}:${x[2]}` : ""; };
const dayText = (iso: string, lang: Lang): string => { const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return x ? (lang === "ja" ? `${Number(x[2])}月${Number(x[3])}日` : `${x[2]}-${x[3]}`) : ""; };
const TRIGGER_JA: Record<string, string> = { motion: "動きを検知して撮った写真", onset: "音の立ち上がりで撮った写真", scene: "景色の変化で撮った写真", interval: "間隔で撮った環境の写真" };
const TRIGGER_EN: Record<string, string> = { motion: "Photo taken on motion", onset: "Photo taken when a sound started", scene: "Photo taken when the view changed", interval: "Interval photo of the surroundings" };

export function renderCandidatesPage(options: { site: MonitoringSite; sessionId: string; items: readonly WalkCandidate[]; lang: Lang; authenticated: boolean; displayName?: string | null; cspNonce?: string | null; origin?: string; after?: WalkAfterView | null }): string {
  const L = options.lang;
  const prefix = `/${L}`;
  const siteHref = `${prefix}/sites/${encodeURIComponent(options.site.siteId)}`;
  const audio = options.items.filter((i) => i.kind === "audio");
  const photos = options.items.filter((i) => i.kind === "photo");
  const pending = options.items.filter((i) => i.decision !== "keep").length;
  const day = options.items[0] ? dayText(options.items[0].at, L) : "";
  const acts = (keepLabel: string): string => `<div class="zc-acts"><button type="button" class="keep" data-zc-act="keep">${keepLabel}</button><button type="button" data-zc-act="later">${tr(L, "あとで", "Later")}</button><button type="button" class="drop" data-zc-act="drop">${tr(L, "残さない", "Discard")}</button></div>`;
  const done = tr(L, "✓ 記録に残しました", "✓ Kept");
  const audioCard = (i: Extract<WalkCandidate, { kind: "audio" }>): string => `<div class="zc-card${i.decision === "keep" ? " dim" : ""}" data-zc-card="${esc(i.id)}" data-zc-kind="audio" data-zc-done="${esc(done)}"><div class="zc-meta"><span class="zc-kind">${tr(L, "音の候補", "Sound")}</span><span class="zc-when">${esc(timeText(i.at))}</span></div><p class="zc-ttl">${tr(L, "鳴き声かもしれない音", "A sound that may be a call")}</p><p class="zc-fact">${tr(L, "名前は未定でも、鳴き声かもしれない音は残ります。聞いて確かめてください。", "Even without a name, sounds that may be calls are kept. Listen and check.")}</p><audio class="zc-audio" controls preload="none" src="${esc(i.playUrl)}"></audio>${i.decision === "keep" ? `<p class="zc-done">${done}</p>` : acts(tr(L, "記録に残す", "Keep"))}</div>`;
  const photoCard = (i: Extract<WalkCandidate, { kind: "photo" }>): string => `<div class="zc-card" data-zc-card="${esc(i.id)}" data-zc-kind="photo" data-zc-done="${esc(done)}"><div class="zc-meta"><span class="zc-kind">${tr(L, "写真の候補", "Photo")}</span><span class="zc-when">${esc(timeText(i.at))}</span></div><p class="zc-ttl">${esc(tr(L, TRIGGER_JA[i.trigger] ?? TRIGGER_JA.motion!, TRIGGER_EN[i.trigger] ?? TRIGGER_EN.motion!))}</p><p class="zc-fact">${tr(L, "開くと同定の画面につながります。名前は人が確認するまで決まりません。", "Opens the identification view. Names are only set after people confirm.")}</p><div class="zc-acts"><a class="keep" data-zc-open="1" href="${esc(i.openHref)}">${tr(L, "開いて確かめる", "Open and check")}</a><button type="button" data-zc-act="later">${tr(L, "あとで", "Later")}</button><button type="button" class="drop" data-zc-act="drop">${tr(L, "残さない", "Discard")}</button></div></div>`;
  const sec = (title: string, cards: string): string => cards ? `<section><h2>${title}</h2>${cards}</section>` : "";
  const empty = options.items.length === 0 ? `<section><p class="zc-empty" data-zc-empty="1">${tr(L, "この歩きで取れた候補はありません。", "No candidates were captured on this walk.")}</p></section>` : "";
  const audioMemo = options.after?.audioMemo ?? (audio[0] ? { placeLabel: (audio[0] as Extract<WalkCandidate, { kind: "audio" }>).placeLabel ?? options.site.label, durationSec: (audio[0] as Extract<WalkCandidate, { kind: "audio" }>).durationSec, recordedAt: (audio[0] as Extract<WalkCandidate, { kind: "audio" }>).at } : null);
  const afterView: WalkAfterView = {
    dateIso: options.after?.dateIso ?? (options.items[0] ? options.items[0].at.slice(0, 10) : new Date().toISOString().slice(0, 10)),
    stop: options.after?.stop ?? null,
    photoRow: options.after?.photoRow ?? null,
    audioMemo,
    prevAuthorName: options.after?.prevAuthorName ?? null,
  };
  const afterHtml = renderWalkAfterBlock({ after: afterView, stops: afterView.stop ? [afterView.stop] : [], guideSpots: [], siteLabel: options.site.label, dateIso: afterView.dateIso, lang: L });
  const body = `<div class="iv-col">${headBar(siteHref, L)}</div>${afterHtml}<div class="zc" data-monitoring-candidates="${esc(options.sessionId)}">
    <a class="ms-link" href="${esc(siteHref)}">‹ ${esc(options.site.label)}</a>
    <h1>${tr(L, "候補の確認", "Review candidates")}</h1>
    <p class="zc-sub" data-zc-sub="1">${tr(L, `${day ? `${day}の` : ""}歩くだけモードで取れた${options.items.length}件のうち、未確認は${pending}件です`, `${options.items.length} captured on this walk, ${pending} not yet reviewed`)}</p>
    ${sec(tr(L, "鳴き声かもしれない音", "Sounds that may be calls"), audio.map((i) => audioCard(i as Extract<WalkCandidate, { kind: "audio" }>)).join(""))}
    ${sec(tr(L, "写真の候補", "Photo candidates"), photos.map((i) => photoCard(i as Extract<WalkCandidate, { kind: "photo" }>)).join(""))}
    ${empty}
  </div>`;
  return shell({
    seo: { title: `${tr(L, "候補の確認", "Review candidates")} | ZUKAN`, description: tr(L, "歩いて取れた候補を確認します。", "Review what was captured on your walk."), origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/walks/${encodeURIComponent(options.sessionId)}/candidates`, image: null },
    title: tr(L, "候補の確認", "Review candidates"),
    extraCss: CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: `${prefix}/walks/${encodeURIComponent(options.sessionId)}/candidates`,
    body,
    cspNonce: options.cspNonce,
    script: CLIENT,
  });
}

export type WalkRouteDeps = {
  readonly env: FeatureRolloutEnvironment;
  readonly readSession: () => Promise<(ViewerIdentity & { displayName?: string | null; banned?: boolean }) | null>;
  readonly headers: () => Record<string, string>;
  readonly obsDb?: WalkDb | null;
  readonly cspNonce?: string | null;
  readonly now?: Date;
};

const CAND_PATH = /^\/walks\/([^/]+)\/candidates\/?$/;
const DECISION_PATH = /^\/api\/v1\/monitoring\/walks\/segments\/([^/]+)\/decision$/;
const jsonRes = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handleWalkRoute(request: Request, pathname: string, deps: WalkRouteDeps): Promise<Response | null> {
  const cm = CAND_PATH.exec(pathname);
  const dm = DECISION_PATH.exec(pathname);
  if (!cm && !dm) return null;
  const session = await deps.readSession().catch(() => null);
  const site = session && !session.banned && session.userId ? await walkAccessFromStore(deps.obsDb, deps.env, session, deps.now) : null;
  if (!site || !session?.userId) return jsonRes(404, { error: "not_found" });
  if (dm?.[1]) {
    if (request.method !== "POST" || !deps.obsDb) return jsonRes(404, { error: "not_found" });
    let decision = "";
    try { decision = String(((await request.json()) as { decision?: unknown }).decision ?? ""); } catch { return jsonRes(400, { ok: false, error: "bad_request" }); }
    let id = "";
    try { id = decodeURIComponent(dm[1]); } catch { return jsonRes(404, { error: "not_found" }); }
    const ok = await applyAudioDecision(deps.obsDb, session.userId, id, decision, deps.now).catch(() => false);
    return ok ? jsonRes(200, { ok: true }) : jsonRes(400, { ok: false, error: "bad_request" });
  }
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  let sessionId = "";
  try { sessionId = decodeURIComponent(cm![1]!); } catch { return jsonRes(404, { error: "not_found" }); }
  const lang = (publicLangFromPath(new URL(request.url).pathname) ?? "ja") as Lang;
  const items = await loadWalkCandidates(deps.obsDb, session.userId, sessionId, `/${lang}`);
  let after = null;
  try {
    const siteData = await loadSiteData(deps.obsDb as never, site, deps.now ?? new Date());
    const view = await loadWalkExperienceView({ db: deps.obsDb as never, site, data: siteData, userId: session.userId, now: deps.now ?? new Date() });
    after = view.after ?? null;
  } catch { after = null; }
  const html = renderCandidatesPage({ site, sessionId, items, lang, authenticated: true, displayName: session.displayName ?? null, cspNonce: deps.cspNonce ?? null, after });
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
}
