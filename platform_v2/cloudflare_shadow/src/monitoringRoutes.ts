import { monitoringAccess, pointHasPosition } from "./monitoringSites";
import type { FeatureRolloutEnvironment, ViewerIdentity } from "./prototype-flags";

export type MonitoringRouteDeps = {
  readonly env: FeatureRolloutEnvironment;
  readonly readSession: () => Promise<ViewerIdentity | null>;
  readonly headers: () => Record<string, string>;
  readonly now?: Date;
};

const SITE_PATH = /^\/sites\/([^/]+)\/?$/;
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const notFound = (): Response => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handleMonitoringRoute(request: Request, pathname: string, deps: MonitoringRouteDeps): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const m = SITE_PATH.exec(pathname);
  if (!m?.[1]) return null;
  const session = await deps.readSession().catch(() => null);
  const site = monitoringAccess(deps.env, session, decodeURIComponent(m[1]), deps.now);
  if (!site) return notFound();
  const rows = site.points.map((p) => `<li data-point="${esc(p.id)}">${p.seq}. ${esc(p.label)}${pointHasPosition(p) ? "" : " （位置未設定）"}</li>`).join("");
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(site.label)} | ZUKAN</title></head><body><main data-monitoring-site="${esc(site.siteId)}"><h1>${esc(site.label)}</h1><ol>${rows}</ol></main></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers: { ...deps.headers(), "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "vary": "cookie, authorization", "x-ikimon-cloudflare-native": "monitoring-v1" } });
}
