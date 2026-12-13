import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import { seedExt } from "./externalAggregation/regionShelf.testkit";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";

const ROLLOUTS = JSON.stringify({
  REGION_SURFACE_V1_ENABLED: { state: "all" },
  EXTERNAL_SHELVES_ENABLED: { state: "all" },
  EXT_EVENTS_V2_ENABLED: { state: "all" },
});

type CachedEntry = { body: string; status: number; headers: Headers };

/** Minimal Cache API double that stores/returns full responses like caches.default. */
class FakeCache {
  entries = new Map<string, CachedEntry>();
  putCalls = 0;
  deleteCalls = 0;

  async match(request: Request): Promise<Response | undefined> {
    const entry = this.entries.get(request.url);
    if (!entry) return undefined;
    return new Response(entry.body, { status: entry.status, headers: new Headers(entry.headers) });
  }

  async put(request: Request, response: Response): Promise<void> {
    this.putCalls += 1;
    const body = await response.text();
    this.entries.set(request.url, { body, status: response.status, headers: new Headers(response.headers) });
  }

  async delete(request: Request): Promise<boolean> {
    this.deleteCalls += 1;
    return this.entries.delete(request.url);
  }
}

function installCache(): { cache: FakeCache; restore: () => void } {
  const cache = new FakeCache();
  const globals = globalThis as typeof globalThis & { caches?: unknown };
  const previous = globals.caches;
  globals.caches = { default: cache };
  return {
    cache,
    restore: () => {
      if (previous === undefined) delete globals.caches;
      else globals.caches = previous;
    },
  };
}

type SessionRow = {
  token_hash: string; user_id: string; display_name: string; role_name: string;
  rank_label: string | null; banned: number; expires_at: string;
};

function coreDb(session: SessionRow | null = null): Env["CORE_DB"] {
  const db = {
    prepare(query: string) {
      const bound = {
        bind: () => bound,
        first: async <T>() => (session && /FROM auth_sessions/i.test(query) ? (session as T) : null),
        all: async <T>() => ({ results: [] as T[] }),
        run: async () => ({ meta: { changes: 1 } }),
      };
      return bound;
    },
    batch: async () => [],
  };
  return db as unknown as Env["CORE_DB"];
}

function seededEnv(session: SessionRow | null = null) {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite);
  let prepares = 0;
  const prepare = db.prepare.bind(db);
  (db as unknown as { prepare: (query: string) => unknown }).prepare = (query: string) => {
    prepares += 1;
    return prepare(query);
  };
  const env = {
    ENVIRONMENT: "staging",
    CORE_DB: coreDb(session),
    OBS_DB: db,
    ZUKAN_FEATURE_ROLLOUTS: ROLLOUTS,
  } as unknown as Env;
  return { env, sqlite, prepares: () => prepares };
}

const EVENTS_PATH = "/ja/regions/jp/shizuoka/hamamatsu/events";

test("anonymous public events page: second request is served from edge cache without DB reads", async (t) => {
  const { env, sqlite, prepares } = seededEnv();
  const { cache, restore } = installCache();
  t.after(() => { restore(); sqlite.close(); });

  const first = await worker.fetch(new Request(`https://zukan.earth${EVENTS_PATH}`), env);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("x-zukan-public-page-cache"), "miss");
  assert.match(first.headers.get("cache-control") ?? "", /public, max-age=60, stale-while-revalidate=600/);
  const firstBody = await first.text();
  assert.match(firstBody, /data-region-events-page="浜松市"/);
  // The district (ward) list DISTINCT query result is part of the cached response.
  assert.match(firstBody, /data-region-events-wards="1"/);
  assert.equal(cache.putCalls, 1);

  const readsAfterFirst = prepares();
  assert.ok(readsAfterFirst > 0, "first request must read the database");

  const second = await worker.fetch(new Request(`https://zukan.earth${EVENTS_PATH}`), env);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("x-zukan-public-page-cache"), "hit");
  assert.equal(await second.text(), firstBody);
  assert.equal(prepares(), readsAfterFirst, "cache hit must not read the database");
  assert.equal(cache.putCalls, 1, "cache hit must not rewrite the entry");
});

test("cache key normalizes query parameter order", async (t) => {
  const { env, sqlite, prepares } = seededEnv();
  const { cache, restore } = installCache();
  t.after(() => { restore(); sqlite.close(); });

  const first = await worker.fetch(new Request(`https://zukan.earth${EVENTS_PATH}?page=1&cat=かんきょう`), env);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("x-zukan-public-page-cache"), "miss");
  const readsAfterFirst = prepares();

  const second = await worker.fetch(new Request(`https://zukan.earth${EVENTS_PATH}?cat=かんきょう&page=1`), env);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("x-zukan-public-page-cache"), "hit");
  assert.equal(prepares(), readsAfterFirst);
  assert.equal(cache.putCalls, 1);
});

test("authenticated page is not cached and stays no-store", async (t) => {
  const session: SessionRow = {
    token_hash: "hashed-token",
    user_id: "user-1",
    display_name: "ログイン利用者",
    role_name: "user",
    rank_label: null,
    banned: 0,
    expires_at: "2099-01-01T00:00:00.000Z",
  };
  const { env, sqlite, prepares } = seededEnv(session);
  const { cache, restore } = installCache();
  t.after(() => { restore(); sqlite.close(); });

  const request = () => new Request(`https://zukan.earth${EVENTS_PATH}`, {
    headers: { cookie: "ikimon_v2_session=raw-session-token" },
  });
  const first = await worker.fetch(request(), env);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("x-zukan-public-page-cache"), null);
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  assert.match(await first.text(), /ログイン利用者/);

  const readsAfterFirst = prepares();
  const second = await worker.fetch(request(), env);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("x-zukan-public-page-cache"), null);
  assert.equal(second.headers.get("cache-control"), "private, no-store");
  assert.ok(prepares() > readsAfterFirst, "authenticated requests must render each time");
  assert.equal(cache.putCalls, 0, "authenticated responses must never enter the cache");
  assert.equal(cache.entries.size, 0);
});

test("no-store response is not cached", async (t) => {
  const { env, sqlite } = seededEnv();
  const { cache, restore } = installCache();
  t.after(() => { restore(); sqlite.close(); });

  const path = "/ja/regions/jp/shizuoka/hamamatsu/events/xe_missing";
  const first = await worker.fetch(new Request(`https://zukan.earth${path}`), env);
  assert.equal(first.status, 404);
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.equal(first.headers.get("x-zukan-public-page-cache"), "bypass");

  const second = await worker.fetch(new Request(`https://zukan.earth${path}`), env);
  assert.equal(second.status, 404);
  assert.equal(cache.putCalls, 0);
  assert.equal(cache.entries.size, 0);
});
