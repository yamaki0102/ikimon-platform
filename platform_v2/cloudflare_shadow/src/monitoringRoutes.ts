import { publicLangFromPath } from "./core/shared";
import { loadSiteData } from "./monitoringSiteData";
import { renderMonitoringSitePage } from "./monitoringSitePage";
import { monitoringAccess, pointHasPosition, type MonitoringShotType } from "./monitoringSites";
import { loadPointPageData, renderPointPage, type PhotoLoader } from "./monitoringPointPage";
import { renderShootPage } from "./monitoringShootPage";
import { buildStampRows, loadMonitoringShots, renderStampBookPage, type MonitoringDb } from "./monitoringStamps";
import type { FeatureRolloutEnvironment, ViewerIdentity } from "./prototype-flags";

export type MonitoringRouteDeps = {
  readonly env: FeatureRolloutEnvironment;
  readonly readSession: () => Promise<(ViewerIdentity & { displayName?: string | null; banned?: boolean }) | null>;
  readonly headers: () => Record<string, string>;
  readonly now?: Date;
  readonly obsDb?: MonitoringDb | null;
  readonly cspNonce?: string | null;
  readonly photoLoader?: PhotoLoader;
};

const SITE_PATH = /^\/sites\/([^/]+)\/?$/;
const STAMP_PATH = /^\/sites\/([^/]+)\/stamps\/?$/;
const POINT_PATH = /^\/sites\/([^/]+)\/points\/([^/]+)\/?$/;
const SHOOT_PATH = /^\/sites\/([^/]+)\/points\/([^/]+)\/shoot\/?$/;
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
  const nonce = deps.cspNonce ?? null;
  const userId = session?.userId ?? null;
  const urlPath = new URL(request.url).pathname;
  const lang = /^\/(ja|en)(\/|$)/.exec(urlPath)?.[1];
  const prefix = lang ? `/${lang}` : "";
  const respond = (html: string): Response => new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });

  if (st) {
    const shots = deps.obsDb && userId ? await loadMonitoringShots(deps.obsDb, site.siteId, userId) : [];
    return respond(renderStampBookPage(site, buildStampRows(site, shots), prefix, nonce));
  }
  if (sh || pm) {
    const point = site.points.find((p) => p.id === dec((sh ?? pm)![2]!));
    if (!point) return notFound();
    const data = await loadPointPageData(deps.obsDb, deps.photoLoader, site, point, userId, now);
    if (pm) return respond(renderPointPage(data, prefix, nonce));
    if (!pointHasPosition(point) || !userId) return notFound();
    const asked = new URL(request.url).searchParams.get("type");
    const shotType = (point.shotTypes.find((t) => t === asked) ?? data.remaining[0] ?? point.shotTypes[0]) as MonitoringShotType | undefined;
    if (!shotType) return notFound();
    const latest = data.shots.find((s) => s.shotType === shotType) ?? data.shots[0];
    return respond(renderShootPage({ site, point, shotType, userId, referenceUrl: data.reference?.url ?? null, revisitOfVisitId: latest?.observationId ?? null, remaining: data.remaining, allTypes: point.shotTypes }, prefix, nonce));
  }
  const siteLang = (publicLangFromPath(urlPath) ?? "ja") as "ja" | "en" | "es" | "pt-br";
  const data = await loadSiteData(deps.obsDb, site, deps.now);
  return respond(renderMonitoringSitePage({ site, data, lang: siteLang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: nonce }));
}
