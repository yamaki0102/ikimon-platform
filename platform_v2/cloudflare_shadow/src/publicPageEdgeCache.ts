import type { ExecutionContext } from "./core/env";

/**
 * Edge cache for anonymous, public GET HTML pages.
 *
 * The crawler load on the region/event faces is dominated by repeat reads of the
 * same public URL. Those responses do not depend on the viewer, so the Worker's
 * Cache API entry can answer them without touching D1.
 *
 * Safety rules:
 * - only explicitly selected public page handlers call this wrapper;
 * - only anonymous (no resolved session) GET requests are read from / written to
 *   the cache;
 * - responses that are not 200 HTML, that set cookies, or that carry
 *   `no-store` never enter the cache;
 * - a stale entry whose re-render cannot be stored (404, `no-store`, ...) is
 *   evicted, so withdrawn or private pages stop being served before the stale
 *   window ends; a re-render that throws leaves the entry untouched;
 * - when `caches.default` is unavailable (Node tests, local tooling) the wrapper
 *   falls back to rendering as before.
 *
 * Fresh / stale values follow the established public HTML page constants in this
 * Worker (`public, max-age=60, stale-while-revalidate=...`).
 */
export const PUBLIC_PAGE_EDGE_FRESH_SECONDS = 60;
export const PUBLIC_PAGE_EDGE_STALE_SECONDS = 600;
export const PUBLIC_PAGE_EDGE_CACHE_CONTROL =
  `public, max-age=${PUBLIC_PAGE_EDGE_FRESH_SECONDS}, stale-while-revalidate=${PUBLIC_PAGE_EDGE_STALE_SECONDS}`;

export const PUBLIC_PAGE_CACHE_STATE_HEADER = "x-zukan-public-page-cache";
export const PUBLIC_PAGE_CACHED_AT_HEADER = "x-zukan-public-page-cached-at";

export const NO_STORE_CACHE_CONTROL = "private, no-store";

export type PublicPageCacheLike = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
};

type CacheGlobal = { caches?: { default?: PublicPageCacheLike } };

/** `caches.default` when the runtime provides it; `null` in tests and local runs. */
export function publicPageEdgeCache(): PublicPageCacheLike | null {
  const store = (globalThis as CacheGlobal).caches;
  return store?.default ?? null;
}

/**
 * Cache key: same URL as the request, with query parameters ordered so that
 * equivalent links share one entry. Pathname/locale routing is left untouched.
 */
export function publicPageEdgeCacheKey(request: Request): Request {
  const url = new URL(request.url);
  const params = [...url.searchParams.entries()].sort(([aKey, aValue], [bKey, bValue]) =>
    aKey === bKey ? (aValue < bValue ? -1 : aValue > bValue ? 1 : 0) : aKey < bKey ? -1 : 1);
  const search = new URLSearchParams();
  for (const [key, value] of params) search.append(key, value);
  const query = search.toString();
  return new Request(`${url.origin}${url.pathname}${query ? `?${query}` : ""}`, { method: "GET" });
}

/** True when a resolved response may be stored for anonymous viewers. */
export function isPublicPageCacheable(response: Response): boolean {
  if (response.status !== 200) return false;
  if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html")) return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
  if (cacheControl.includes("no-store")) return false;
  const vary = (response.headers.get("vary") ?? "").toLowerCase();
  if (vary.split(",").some((value) => value.trim() === "*")) return false;
  return true;
}

function cacheEntry(response: Response, nowMs: number, freshSeconds: number): Response | null {
  if (!isPublicPageCacheable(response)) return null;
  const headers = new Headers(response.headers);
  headers.set("cache-control", freshSeconds === PUBLIC_PAGE_EDGE_FRESH_SECONDS
    ? PUBLIC_PAGE_EDGE_CACHE_CONTROL
    : `public, max-age=${freshSeconds}, stale-while-revalidate=${PUBLIC_PAGE_EDGE_STALE_SECONDS}`);
  headers.set(PUBLIC_PAGE_CACHED_AT_HEADER, String(nowMs));
  headers.delete("content-length");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function serveFromCache(entry: Response, state: "hit" | "stale"): Response {
  const headers = new Headers(entry.headers);
  headers.set(PUBLIC_PAGE_CACHE_STATE_HEADER, state);
  return new Response(entry.body, { status: entry.status, statusText: entry.statusText, headers });
}

export type PublicPageEdgeCacheOptions = {
  request: Request;
  /** Caller decides: only anonymous, public page routes pass true. */
  cacheable: boolean;
  load: () => Promise<Response>;
  /** Worker ExecutionContext; used to refresh stale entries in the background. */
  ctx?: Pick<ExecutionContext, "waitUntil"> | null;
  /** Fresh-window override in seconds; defaults to PUBLIC_PAGE_EDGE_FRESH_SECONDS. The stale window stays PUBLIC_PAGE_EDGE_STALE_SECONDS beyond it. */
  freshSeconds?: number;
  /** Injectable clock, for tests. */
  now?: () => number;
};

export async function withPublicPageEdgeCache(options: PublicPageEdgeCacheOptions): Promise<Response> {
  const { request, cacheable, load } = options;
  const freshSeconds = options.freshSeconds ?? PUBLIC_PAGE_EDGE_FRESH_SECONDS;
  const now = options.now ?? (() => Date.now());
  const cache = cacheable && request.method === "GET" ? publicPageEdgeCache() : null;
  if (!cache) return load();

  const key = publicPageEdgeCacheKey(request);
  const cached = await cache.match(key).catch(() => undefined);
  if (cached) {
    const cachedAt = Number(cached.headers.get(PUBLIC_PAGE_CACHED_AT_HEADER) ?? "");
    const ageMs = Number.isFinite(cachedAt) && cachedAt > 0 ? Math.max(0, now() - cachedAt) : Number.POSITIVE_INFINITY;
    if (ageMs < freshSeconds * 1000) return serveFromCache(cached, "hit");
    if (ageMs < (freshSeconds + PUBLIC_PAGE_EDGE_STALE_SECONDS) * 1000) {
      const refresh = (async () => {
        const built = await load();
        const entry = cacheEntry(built.clone(), now(), freshSeconds);
        // A re-render that cannot be stored (404, no-store, ...) means the old
        // public HTML is no longer valid: evict it instead of serving it until
        // the stale window ends. A failed re-render (exception) leaves it alone.
        if (entry) await cache.put(key, entry).catch(() => undefined);
        else await cache.delete(key).catch(() => undefined);
      })().catch(() => undefined);
      if (options.ctx?.waitUntil) options.ctx.waitUntil(refresh);
      else void refresh;
      return serveFromCache(cached, "stale");
    }
  }

  const response = await load();
  const entry = cacheEntry(response.clone(), now(), freshSeconds);
  if (entry) await cache.put(key, entry).catch(() => undefined);
  else if (cached) await cache.delete(key).catch(() => undefined);
  const headers = new Headers(response.headers);
  headers.set(PUBLIC_PAGE_CACHE_STATE_HEADER, entry ? "miss" : "bypass");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
