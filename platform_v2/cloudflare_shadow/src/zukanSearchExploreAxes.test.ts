import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleSearchExploreV2Route, handleSearchSuggestV2Api } from "./zukanSearchV2";

function wrap(sqlite: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) ?? null) as T | null;
        },
      };
      return stmt;
    },
  } as never;
}

function fixture(t: test.TestContext) {
  const obs = new DatabaseSync(":memory:");
  t.after(() => obs.close());
  obs.exec(`
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, public_profile_status TEXT NOT NULL DEFAULT 'draft', superseded_by_place_id TEXT, locality_label TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at TEXT NOT NULL);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, observed_at TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, public_area_label TEXT, owner_user_id TEXT, created_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_area_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, exif_scrub_state TEXT);
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT);
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
  `);
  const core = new DatabaseSync(":memory:");
  t.after(() => core.close());
  core.exec(`
    CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, email TEXT, display_name TEXT);
    CREATE TABLE personal_pages (slug TEXT PRIMARY KEY, owner_user_id TEXT, document_json TEXT, published INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT);
  `);
  core.prepare("INSERT INTO auth_users (user_id, email, display_name) VALUES ('u-1', 'a@example.test', '八巻 毅')").run();
  core.prepare("INSERT INTO auth_users (user_id, email, display_name) VALUES ('u-2', 'b@example.test', '内緒 の人')").run();
  core.prepare("INSERT INTO personal_pages (slug, owner_user_id, document_json, published) VALUES ('yamaki', 'u-1', '{}', 1)").run();
  core.prepare("INSERT INTO personal_pages (slug, owner_user_id, document_json, published) VALUES ('secret', 'u-2', '{}', 1)").run();
  obs.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('u-1', 1)").run();
  obs.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('u-2', 0)").run();
  const env = { OBS_DB: wrap(obs), CORE_DB: wrap(core) } as unknown as Env;
  return { env, obsDb: wrap(obs) as Env["OBS_DB"] };
}

test("explore renders the four axes and only fully-public people", async (t) => {
  const { env, obsDb } = fixture(t);
  const res = await handleSearchExploreV2Route(new URL("https://zukan.earth/ja/search/explore"), "ja", null, obsDb, "/ja/regions", env);
  const html = await res.text();
  for (const axis of ["where", "what", "when", "who"]) {
    assert.ok(html.includes(`data-search-axis="${axis}"`), axis);
  }
  assert.ok(html.includes('href="/ja/map"'));
  assert.ok(html.includes('href="/ja/learn"'));
  assert.ok(html.includes('href="/ja/learn/invasive-species"'));
  assert.ok(html.includes("八巻 毅"));
  assert.ok(html.includes('href="/ja/u/u-1"'));
  assert.ok(!html.includes("内緒 の人"), "non-public person must not appear");
  assert.ok(html.includes("出るのは、ページ全体を公開している人だけです"));
  assert.ok(html.includes("言葉で探す（種の名前・場所・店の名前など）"));
});

test("suggest api merges public people for a name query", async (t) => {
  const { env, obsDb } = fixture(t);
  const res = await handleSearchSuggestV2Api(new URL("https://zukan.earth/api/v1/search/suggest-v2?q=%E5%85%AB%E5%B7%BB&lang=ja"), obsDb, env);
  const data = (await res.json()) as { suggestions: Array<{ kind: string; label: string; href: string }> };
  const person = data.suggestions.find((s) => s.kind === "person");
  assert.ok(person, "person suggestion present");
  assert.equal(person?.label, "八巻 毅");
  assert.equal(person?.href, "/ja/u/u-1");
});
