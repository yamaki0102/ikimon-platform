import { publicLangFromPath } from "./core/shared";
import { loadSiteData, type MonitoringDb } from "./monitoringSiteData";
import { loadReportDraftPage, renderReportDraftPage } from "./monitoringReportDraft";
import { renderMonitoringSitePage } from "./monitoringSitePage";
import { loadSpeciesPage, renderSpeciesPage } from "./monitoringSpeciesPage";
import { monitoringFlagAllows, siteCanShootPoint, type MonitoringShotType } from "./monitoringSites";
import { loadMonitoringSiteByPlaceId, resolveMonitoringPlaceId } from "./monitoringSiteStore";
import { loadPointPageData, renderPointPage, type PhotoLoader } from "./monitoringPointPage";
import { renderShootPage } from "./monitoringShootPage";
import { buildStampRows, loadMonitoringShots, renderStampBookPage } from "./monitoringStamps";
import { renderWalkPage } from "./monitoringWalkPage";
import { loadWalkExperienceView, type WalkExperienceState } from "./walkExperienceView";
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
const SPECIES_PATH = /^\/sites\/([^/]+)\/species\/([^/]+)\/?$/;
const WALK_PATH = /^\/sites\/([^/]+)\/walk\/?$/;
const WALK_SUB_PATH = /^\/sites\/([^/]+)\/walk\/(after|point)(?:\/([^/]+))?\/?$/;
const REPORT_PATH =/^\/sites\/([^/]+)\/report\/?$/;
const notFound = (): Response => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const dec = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

export async function handleMonitoringRoute(request: Request, pathname: string, deps: MonitoringRouteDeps): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const rm = REPORT_PATH.exec(pathname);
  const sm = SPECIES_PATH.exec(pathname);
  const wm = WALK_PATH.exec(pathname);
  const wsm = WALK_SUB_PATH.exec(pathname);
  const st = STAMP_PATH.exec(pathname), sh = SHOOT_PATH.exec(pathname), pm = POINT_PATH.exec(pathname);
  const m = sm ?? rm ?? wm ?? wsm ?? st ?? sh ?? pm ?? SITE_PATH.exec(pathname);
  if (!m?.[1]) return null;
  const session = await deps.readSession().catch(() => null);
  const now = deps.now ?? new Date();
  if (!deps.obsDb) return notFound();
  const placeId = await resolveMonitoringPlaceId(deps.obsDb, dec(m[1]));
  const site = placeId ? await loadMonitoringSiteByPlaceId(deps.obsDb, placeId) : null;
  if (!site || !monitoringFlagAllows(deps.env, session, now)) return notFound();
  const nonce = deps.cspNonce ?? null;
  const userId = session?.userId ?? null;
  const urlPath = new URL(request.url).pathname;
  const siteLang = (publicLangFromPath(urlPath) ?? "ja") as "ja" | "en" | "es" | "pt-br";
  const lang = /^\/(ja|en)(\/|$)/.exec(urlPath)?.[1];
  const prefix = lang ? `/${lang}` : "";
  const respond = (html: string): Response => new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  if (wm || wsm) {
    if (!session?.userId || session.banned) return notFound();
    const walkData = await loadSiteData(deps.obsDb, site, now).catch(() => null);
    const view = walkData
      ? await loadWalkExperienceView({ db: deps.obsDb as never, site, data: walkData, photoLoader: deps.photoLoader, userId: session.userId, now })
      : null;
    const asked = new URL(request.url).searchParams.get("state");
    const subState: WalkExperienceState | undefined = wsm ? (wsm[2] as WalkExperienceState) : (asked === "point" || asked === "after" || asked === "quiet" || asked === "walk" ? asked : undefined);
    const pointId = wsm?.[3] ? dec(wsm[3]) : new URL(request.url).searchParams.get("point");
    const whtml = renderWalkPage({ site, userId: session.userId, lang: siteLang, authenticated: true, displayName: session.displayName ?? null, cspNonce: nonce, view, state: subState, pointId, now });
    return new Response(request.method === "HEAD" ? null : whtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  if (sm?.[2]) {
    let taxonKey = "";
    try { taxonKey = decodeURIComponent(sm[2]); } catch { return notFound(); }
    const sdata = await loadSpeciesPage(deps.obsDb, site, taxonKey, deps.now ?? new Date());
    const shtml = renderSpeciesPage({ site, taxonKey, data: sdata, lang: siteLang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: nonce });
    return new Response(request.method === "HEAD" ? null : shtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  if (rm) {
    const { data: rdata, draft } = await loadReportDraftPage(deps.obsDb, site, deps.now ?? new Date());
    const rhtml = renderReportDraftPage({ site, data: rdata, draft, lang: siteLang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: nonce });
    return new Response(request.method === "HEAD" ? null : rhtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  if (st) {
    const shots = deps.obsDb && userId ? await loadMonitoringShots(deps.obsDb, site.siteId, userId) : [];
    return respond(renderStampBookPage(site, buildStampRows(site, shots), prefix, nonce));
  }
  if (sh || pm) {
    const point = site.points.find((p) => p.id === dec((sh ?? pm)![2]!));
    if (!point) return notFound();
    const data = await loadPointPageData(deps.obsDb, deps.photoLoader, site, point, userId, now);
    if (pm) return respond(renderPointPage(data, prefix, nonce));
    if (!siteCanShootPoint(site, data.point) || !userId) return notFound();
    const asked = new URL(request.url).searchParams.get("type");
    const shotType = (data.point.shotTypes.find((t) => t === asked) ?? data.remaining[0] ?? data.point.shotTypes[0]) as MonitoringShotType | undefined;
    if (!shotType) return notFound();
    const latest = data.shots.find((s) => s.shotType === shotType) ?? data.shots[0];
    return respond(renderShootPage({ site, point: data.point, shotType, userId, referenceUrl: data.reference?.url ?? null, revisitOfVisitId: latest?.observationId ?? null, remaining: data.remaining, allTypes: data.point.shotTypes }, prefix, nonce));
  }
  const data = await loadSiteData(deps.obsDb, site, deps.now);
  const walkView = await loadWalkExperienceView({ db: deps.obsDb as never, site, data, photoLoader: deps.photoLoader, userId, now });
  const askedState = new URL(request.url).searchParams.get("state");
  const walkState: WalkExperienceState | undefined = askedState === "point" || askedState === "after" || askedState === "quiet" || askedState === "walk" ? askedState : undefined;
  return respond(renderMonitoringSitePage({ site, data, lang: siteLang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: nonce, walk: walkView, walkState, now }));
}
