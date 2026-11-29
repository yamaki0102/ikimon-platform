import { publicLangFromPath } from "./core/shared";
import { loadSiteData, type MonitoringDb } from "./monitoringSiteData";
import { loadReportDraftPage, renderReportDraftPage } from "./monitoringReportDraft";
import { renderMonitoringSitePage } from "./monitoringSitePage";
import { loadSpeciesPage, renderSpeciesPage } from "./monitoringSpeciesPage";
import { monitoringAccess } from "./monitoringSites";
import { renderWalkPage } from "./monitoringWalkPage";
import type { FeatureRolloutEnvironment, ViewerIdentity } from "./prototype-flags";

export type MonitoringRouteDeps = {
  readonly env: FeatureRolloutEnvironment;
  readonly readSession: () => Promise<(ViewerIdentity & { displayName?: string | null; banned?: boolean }) | null>;
  readonly headers: () => Record<string, string>;
  readonly now?: Date;
  readonly obsDb?: MonitoringDb | null;
  readonly cspNonce?: string | null;
};

const SITE_PATH = /^\/sites\/([^/]+)\/?$/;
const SPECIES_PATH = /^\/sites\/([^/]+)\/species\/([^/]+)\/?$/;
const WALK_PATH = /^\/sites\/([^/]+)\/walk\/?$/;
const REPORT_PATH =/^\/sites\/([^/]+)\/report\/?$/;
const notFound = (): Response => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handleMonitoringRoute(request: Request, pathname: string, deps: MonitoringRouteDeps): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const rm = REPORT_PATH.exec(pathname);
  const sm = SPECIES_PATH.exec(pathname);
  const wm = WALK_PATH.exec(pathname);
  const m = sm ?? rm ?? wm ?? SITE_PATH.exec(pathname);
  if (!m?.[1]) return null;
  const session = await deps.readSession().catch(() => null);
  const site = monitoringAccess(deps.env, session, decodeURIComponent(m[1]), deps.now);
  if (!site) return notFound();
  const lang = (publicLangFromPath(new URL(request.url).pathname) ?? "ja") as "ja" | "en" | "es" | "pt-br";
  if (wm) {
    if (!session?.userId || session.banned) return notFound();
    const whtml = renderWalkPage({ site, userId: session.userId, lang, authenticated: true, displayName: session.displayName ?? null, cspNonce: deps.cspNonce ?? null });
    return new Response(request.method === "HEAD" ? null : whtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  if (sm?.[2]) {
    let taxonKey = "";
    try { taxonKey = decodeURIComponent(sm[2]); } catch { return notFound(); }
    const sdata = await loadSpeciesPage(deps.obsDb, site, taxonKey, deps.now ?? new Date());
    const shtml = renderSpeciesPage({ site, taxonKey, data: sdata, lang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: deps.cspNonce ?? null });
    return new Response(request.method === "HEAD" ? null : shtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  if (rm) {
    const { data: rdata, draft } = await loadReportDraftPage(deps.obsDb, site, deps.now ?? new Date());
    const rhtml = renderReportDraftPage({ site, data: rdata, draft, lang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: deps.cspNonce ?? null });
    return new Response(request.method === "HEAD" ? null : rhtml, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
  }
  const data = await loadSiteData(deps.obsDb, site, deps.now);
  const html = renderMonitoringSitePage({ site, data, lang, authenticated: Boolean(session && !session.banned), displayName: session?.displayName ?? null, cspNonce: deps.cspNonce ?? null });
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
}
