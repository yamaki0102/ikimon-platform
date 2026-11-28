import { monitoringAccess, pointHasPosition, type MonitoringShotType } from "./monitoringSites";
import { loadPointPageData, renderPointPage, type PhotoLoader } from "./monitoringPointPage";
import { renderShootPage } from "./monitoringShootPage";
import { buildStampRows, loadMonitoringShots, renderStampBookPage, type MonitoringDb } from "./monitoringStamps";
import type { FeatureRolloutEnvironment, ViewerIdentity } from "./prototype-flags";

export type MonitoringRouteDeps = {
  readonly env: FeatureRolloutEnvironment;
  readonly readSession: () => Promise<ViewerIdentity | null>;
  readonly headers: () => Record<string, string>;
  readonly now?: Date;
  readonly db?: MonitoringDb;
  readonly photoLoader?: PhotoLoader;
};

const SITE_PATH = /^\/sites\/([^/]+)\/?$/;
const STAMP_PATH = /^\/sites\/([^/]+)\/stamps\/?$/;
const POINT_PATH = /^\/sites\/([^/]+)\/points\/([^/]+)\/?$/;
const SHOOT_PATH = /^\/sites\/([^/]+)\/points\/([^/]+)\/shoot\/?$/;
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const notFound = (): Response => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const dec = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

export async function handleMonitoringRoute(request: Request, pathname: string, deps: MonitoringRouteDeps): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const sm = SITE_PATH.exec(pathname), st = STAMP_PATH.exec(pathname), sh = SHOOT_PATH.exec(pathname), pm = POINT_PATH.exec(pathname);
  const m = sm ?? st ?? sh ?? pm;
  if (!m?.[1]) return null;
  const session = await deps.readSession().catch(() => null);
  const now = deps.now ?? new Date();
  const site = monitoringAccess(deps.env, session, dec(m[1]), now);
  if (!site) return notFound();
  const userId = session?.userId ?? null;
  const lang = /^\/(ja|en)(\/|$)/.exec(new URL(request.url).pathname)?.[1];
  const prefix = lang ? `/${lang}` : "";
  const respond = (html: string): Response => new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });

  if (st) {
    const shots = deps.db && userId ? await loadMonitoringShots(deps.db, site.siteId, userId) : [];
    return respond(renderStampBookPage(site, buildStampRows(site, shots), prefix));
  }
  if (sh || pm) {
    const point = site.points.find((p) => p.id === dec((sh ?? pm)![2]!));
    if (!point) return notFound();
    const data = await loadPointPageData(deps.db, deps.photoLoader, site, point, userId, now);
    if (pm) return respond(renderPointPage(data, prefix));
    if (!pointHasPosition(point) || !userId) return notFound();
    const asked = new URL(request.url).searchParams.get("type");
    const shotType = (point.shotTypes.find((t) => t === asked) ?? data.remaining[0] ?? point.shotTypes[0]) as MonitoringShotType | undefined;
    if (!shotType) return notFound();
    const latest = data.shots.find((s) => s.shotType === shotType) ?? data.shots[0];
    return respond(renderShootPage({ site, point, shotType, userId, referenceUrl: data.reference?.url ?? null, revisitOfVisitId: latest?.observationId ?? null, remaining: data.remaining, allTypes: point.shotTypes }, prefix));
  }
  const rows = site.points.map((p) => `<li data-point="${esc(p.id)}">${p.seq}. ${esc(p.label)}${pointHasPosition(p) ? "" : " （位置未設定）"}</li>`).join("");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(site.label)} | ZUKAN</title></head><body><main data-monitoring-site="${esc(site.siteId)}"><h1>${esc(site.label)}</h1><ol>${rows}</ol></main></body></html>`;
  return respond(html);
}
