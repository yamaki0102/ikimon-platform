import assert from "node:assert/strict";
import test from "node:test";
import {
  PUBLIC_PAGE_CACHED_AT_HEADER,
  PUBLIC_PAGE_CACHE_STATE_HEADER,
  PUBLIC_PAGE_EDGE_CACHE_CONTROL,
  PUBLIC_PAGE_EDGE_FRESH_SECONDS,
  isPublicPageCacheable,
  publicPageEdgeCacheKey,
  withPublicPageEdgeCache,
  type PublicPageCacheLike,
} from "./publicPageEdgeCache";

class MemoryCache implements PublicPageCacheLike {
  entries = new Map<string, Response>();
  putCalls = 0;

  async match(request: Request): Promise<Response | undefined> {
    const entry = this.entries.get(request.url);
    return entry ? new Response(await entry.text(), { status: entry.status, headers: new Headers(entry.headers) }) : undefined;
  }

  async put(request: Request, response: Response): Promise<void> {
    this.putCalls += 1;
    this.entries.set(request.url, new Response(await response.text(), { status: response.status, headers: new Headers(response.headers) }));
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
