import assert from "node:assert/strict";
import test from "node:test";
import {
  PUBLIC_PAGE_CACHED_AT_HEADER,
  PUBLIC_PAGE_CACHE_STATE_HEADER,
  PUBLIC_PAGE_EDGE_CACHE_CONTROL,
  PUBLIC_PAGE_EDGE_FRESH_SECONDS,
  PUBLIC_PAGE_EDGE_STALE_SECONDS,
  isPublicPageCacheable,
  publicPageEdgeCacheKey,
  withPublicPageEdgeCache,
  type PublicPageCacheLike,
} from "./publicPageEdgeCache";

class MemoryCache implements PublicPageCacheLike {
  entries = new Map<string, Response>();
  putCalls = 0;
  deleteCalls = 0;

  async match(request: Request): Promise<Response | undefined> {
    const entry = this.entries.get(request.url);
    return entry ? new Response(await entry.text(), { status: entry.status, headers: new Headers(entry.headers) }) : undefined;
  }

  async put(request: Request, response: Response): Promise<void> {
    this.putCalls += 1;
    this.entries.set(request.url, new Response(await response.text(), { status: response.status, headers: new Headers(response.headers) }));
  }

  async delete(request: Request): Promise<boolean> {
    this.deleteCalls += 1;
    return this.entries.delete(request.url);
  }
}

function installCache(cache: PublicPageCacheLike): () => void {
  const globals = globalThis as typeof globalThis & { caches?: unknown };
  const previous = globals.caches;
  globals.caches = { default: cache };
  return () => {
    if (previous === undefined) delete globals.caches;
    else globals.caches = previous;
  };
}

const htmlResponse = (body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": PUBLIC_PAGE_EDGE_CACHE_CONTROL, ...headers } });

const notFoundResponse = (): Response =>
  new Response("not-found", { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** Seeds a stale ("stale-while-revalidate") entry as `caches.default` would return it. */
function seedStaleEntry(cache: MemoryCache, url: string, nowMs: number, body = "stale-page"): void {
  const staleAt = nowMs - (PUBLIC_PAGE_EDGE_FRESH_SECONDS + 1) * 1000;
  cache.entries.set(url, new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": PUBLIC_PAGE_EDGE_CACHE_CONTROL,
      [PUBLIC_PAGE_CACHED_AT_HEADER]: String(staleAt),
    },
  }));
}

test("cache key sorts query parameters and keeps pathname/locale", () => {
  const key = publicPageEdgeCacheKey(new Request("https://zukan.earth/en/regions/jp/shizuoka/hamamatsu/events?page=2&cat=a&ward=1"));
  assert.equal(key.method, "GET");
  assert.equal(key.url, "https://zukan.earth/en/regions/jp/shizuoka/hamamatsu/events?cat=a&page=2&ward=1");
});

test("without caches.default the request renders normally (test/local fallback)", async () => {
  const globals = globalThis as typeof globalThis & { caches?: unknown };
  const previous = globals.caches;
  delete globals.caches;
  try {
    let loads = 0;
    const load = async () => { loads += 1; return htmlResponse("page"); };
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    assert.equal(await (await withPublicPageEdgeCache({ request, cacheable: true, load })).text(), "page");
    assert.equal(await (await withPublicPageEdgeCache({ request, cacheable: true, load })).text(), "page");
    assert.equal(loads, 2);
  } finally {
    if (previous === undefined) delete globals.caches;
    else globals.caches = previous;
  }
});

test("cacheable:false (authenticated caller) never reads or writes the cache", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    let loads = 0;
    const load = async () => { loads += 1; return htmlResponse("private-ish"); };
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    const first = await withPublicPageEdgeCache({ request, cacheable: false, load });
    const second = await withPublicPageEdgeCache({ request, cacheable: false, load });
    assert.equal(await first.text(), "private-ish");
    assert.equal(await second.text(), "private-ish");
    assert.equal(loads, 2);
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 0);
    assert.equal(first.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), null);
  } finally {
    restore();
  }
});

test("fresh entry is served on the second request without calling load", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    let loads = 0;
    let nowMs = 1_000_000;
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    const load = async () => { loads += 1; return htmlResponse(`render-${loads}`); };

    const first = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs });
    assert.equal(first.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "miss");
    assert.equal(first.headers.get("cache-control"), PUBLIC_PAGE_EDGE_CACHE_CONTROL);
    assert.equal(await first.text(), "render-1");

    nowMs += PUBLIC_PAGE_EDGE_FRESH_SECONDS * 1000 - 1;
    const second = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs });
    assert.equal(second.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "hit");
    assert.equal(await second.text(), "render-1");
    assert.equal(loads, 1);
    assert.equal(cache.putCalls, 1);
  } finally {
    restore();
  }
});

test("freshSeconds override keeps the entry fresh past the default window", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    let loads = 0;
    let nowMs = 5_000_000;
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    const load = async () => { loads += 1; return htmlResponse(`render-${loads}`); };

    const first = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs, freshSeconds: 300 });
    assert.equal(first.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "miss");
    assert.equal(first.headers.get("cache-control"), PUBLIC_PAGE_EDGE_CACHE_CONTROL);

    nowMs += 120_000;
    const second = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs, freshSeconds: 300 });
    assert.equal(second.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "hit");
    assert.equal(await second.text(), "render-1");
    assert.equal(loads, 1);
    const stored = cache.entries.get(request.url);
    assert.ok(stored);
    assert.equal(stored.headers.get("cache-control"), "public, max-age=300, stale-while-revalidate=600");

  } finally {
    restore();
  }
});

test("freshSeconds override: entry aged past the override but within stale is served stale", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    let loads = 0;
    const nowMs = 9_000_000;
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    cache.entries.set(request.url, new Response("aged-page", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300, stale-while-revalidate=600",
        [PUBLIC_PAGE_CACHED_AT_HEADER]: String(nowMs - 301_000),
      },
    }));
    const load = async () => { loads += 1; return htmlResponse("fresh-render"); };
    const served = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs, freshSeconds: 300 });
    assert.equal(served.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await served.text(), "aged-page");
  } finally {
    restore();
  }
});

test("stale entry is served immediately and refreshed via waitUntil", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    let nowMs = 2_000_000;
    const staleAt = nowMs - (PUBLIC_PAGE_EDGE_FRESH_SECONDS + 1) * 1000;
    cache.entries.set(url, new Response("stale-page", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": PUBLIC_PAGE_EDGE_CACHE_CONTROL,
        [PUBLIC_PAGE_CACHED_AT_HEADER]: String(staleAt),
      },
    }));

    const pending: Promise<unknown>[] = [];
    let loads = 0;
    const load = async () => { loads += 1; return htmlResponse("fresh-page"); };
    const response = await withPublicPageEdgeCache({
      request,
      cacheable: true,
      load,
      now: () => nowMs,
      ctx: { waitUntil: (promise) => { pending.push(promise); } },
    });
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await response.text(), "stale-page");
    assert.equal(loads, 1);
    assert.equal(pending.length, 1);
    await Promise.all(pending);
    assert.equal(cache.putCalls, 1);

    nowMs += 1;
    const refreshed = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs });
    assert.equal(refreshed.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "hit");
    assert.equal(await refreshed.text(), "fresh-page");
    assert.equal(loads, 1);
  } finally {
    restore();
  }
});

test("stale entry refreshed into a 404 is evicted, so the next request re-renders", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    let nowMs = 3_000_000;
    seedStaleEntry(cache, url, nowMs);

    const pending: Promise<unknown>[] = [];
    let loads = 0;
    const load = async () => { loads += 1; return notFoundResponse(); };
    const response = await withPublicPageEdgeCache({
      request,
      cacheable: true,
      load,
      now: () => nowMs,
      ctx: { waitUntil: (promise) => { pending.push(promise); } },
    });
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await response.text(), "stale-page");

    await Promise.all(pending);
    assert.equal(loads, 1);
    assert.equal(cache.deleteCalls, 1);
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 0);

    nowMs += 1;
    const next = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs });
    assert.equal(next.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "bypass");
    assert.equal(next.status, 404);
    assert.equal(await next.text(), "not-found");
    assert.equal(loads, 2, "the evicted entry must not be served again");
  } finally {
    restore();
  }
});

test("stale entry refreshed into a no-store response is evicted", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    const nowMs = 4_000_000;
    seedStaleEntry(cache, url, nowMs);

    const pending: Promise<unknown>[] = [];
    const load = async () => htmlResponse("no-store-page", { "cache-control": "no-store" });
    const response = await withPublicPageEdgeCache({
      request,
      cacheable: true,
      load,
      now: () => nowMs,
      ctx: { waitUntil: (promise) => { pending.push(promise); } },
    });
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await response.text(), "stale-page");

    await Promise.all(pending);
    assert.equal(cache.deleteCalls, 1);
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 0);
  } finally {
    restore();
  }
});

test("stale entry refreshed into a cacheable 200 is replaced without eviction", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    let nowMs = 5_000_000;
    seedStaleEntry(cache, url, nowMs);

    const pending: Promise<unknown>[] = [];
    let loads = 0;
    const load = async () => { loads += 1; return htmlResponse("fresh-page"); };
    const response = await withPublicPageEdgeCache({
      request,
      cacheable: true,
      load,
      now: () => nowMs,
      ctx: { waitUntil: (promise) => { pending.push(promise); } },
    });
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await response.text(), "stale-page");

    await Promise.all(pending);
    assert.equal(cache.putCalls, 1);
    assert.equal(cache.deleteCalls, 0);
    assert.equal(cache.entries.size, 1);

    nowMs += 1;
    const refreshed = await withPublicPageEdgeCache({ request, cacheable: true, load, now: () => nowMs });
    assert.equal(refreshed.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "hit");
    assert.equal(await refreshed.text(), "fresh-page");
    assert.equal(loads, 1);
  } finally {
    restore();
  }
});

test("expired entry followed by a 404 is deleted and the 404 is returned", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    const nowMs = 6_000_000;
    const expiredAt = nowMs - (PUBLIC_PAGE_EDGE_FRESH_SECONDS + PUBLIC_PAGE_EDGE_STALE_SECONDS + 1) * 1000;
    cache.entries.set(url, new Response("expired-page", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": PUBLIC_PAGE_EDGE_CACHE_CONTROL,
        [PUBLIC_PAGE_CACHED_AT_HEADER]: String(expiredAt),
      },
    }));

    const response = await withPublicPageEdgeCache({ request, cacheable: true, load: async () => notFoundResponse(), now: () => nowMs });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "bypass");
    assert.equal(await response.text(), "not-found");
    assert.equal(cache.deleteCalls, 1);
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 0);
  } finally {
    restore();
  }
});

test("a failing stale refresh leaves the existing entry in place", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const url = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events";
    const request = new Request(url);
    const nowMs = 7_000_000;
    seedStaleEntry(cache, url, nowMs);

    const pending: Promise<unknown>[] = [];
    const load = async (): Promise<Response> => { throw new Error("render failed"); };
    const response = await withPublicPageEdgeCache({
      request,
      cacheable: true,
      load,
      now: () => nowMs,
      ctx: { waitUntil: (promise) => { pending.push(promise); } },
    });
    assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "stale");
    assert.equal(await response.text(), "stale-page");

    await Promise.all(pending);
    assert.equal(cache.deleteCalls, 0);
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 1);
  } finally {
    restore();
  }
});

test("no-store, set-cookie, vary:*, non-HTML and non-200 responses are never stored", async () => {
  const cache = new MemoryCache();
  const restore = installCache(cache);
  try {
    const request = new Request("https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu/events");
    const variants: Response[] = [
      htmlResponse("no-store", { "cache-control": "no-store" }),
      htmlResponse("cookie", { "set-cookie": "a=b" }),
      htmlResponse("vary", { vary: "*" }),
      new Response("json", { status: 200, headers: { "content-type": "application/json", "cache-control": PUBLIC_PAGE_EDGE_CACHE_CONTROL } }),
      new Response("not-found", { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }),
    ];

    for (const variant of variants) {
      const response = await withPublicPageEdgeCache({ request, cacheable: true, load: async () => variant });
      assert.equal(response.headers.get(PUBLIC_PAGE_CACHE_STATE_HEADER), "bypass");
    }
    assert.equal(cache.putCalls, 0);
    assert.equal(cache.entries.size, 0);

    assert.equal(isPublicPageCacheable(htmlResponse("ok")), true);
    assert.equal(isPublicPageCacheable(htmlResponse("x", { "cache-control": "no-store" })), false);
  } finally {
    restore();
  }
});
