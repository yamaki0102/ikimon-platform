import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleSearchResultsApi, handleSearchResultsRoute } from "./zukanSearchResults";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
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
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      canonical_name TEXT NOT NULL,
      public_profile_status TEXT NOT NULL DEFAULT 'draft',
      superseded_by_place_id TEXT,
      locality_label TEXT,
      public_summary TEXT
    );
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      started_at TEXT NOT NULL
    );
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      taxon_label TEXT,
      observed_at TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      emergency_hidden INTEGER DEFAULT 0,
      note TEXT
    );
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, public_area_label TEXT);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id, taxon_label) VALUES (NEW.observation_id, NEW.taxon_label); END;
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
  `);
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'published')").run("p-1", "佐鳴湖カワセミ観察地");
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'published')").run("p-2", "佐鳴湖公園");
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'draft')").run("p-priv", "非公開カワセミ場所");
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, started_at) VALUES (?, ?, ?)").run("ev-1", "初夏カワセミ観察会", "2026-06-01T09:00:00Z");
  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, visibility) VALUES (?, ?, ?, 'public')").run("obs-1", "カワセミ", "2026-06-02T08:30:00Z");
  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at, visibility) VALUES (?, ?, ?, 'private')").run("obs-priv", "カワセミ（非公開）", "2026-06-02T08:40:00Z");
  return sqliteObsDb(sqlite);
}

test("GET /api/v1/search/results returns confirmed species/records, cuts off place matches, and excludes private rows", async (t) => {
  const db = setupDb(t);

  const allRes = await handleSearchResultsApi(new URL("https://ikimon.life/api/v1/search/results?q=カワセミ&type=all"), db);
  assert.equal(allRes.status, 200);
  const allBody = await allRes.json() as {
    ok: boolean;
    type: string;
    species: Array<{ name: string; recordCount: number }>;
    places: Array<{ placeId: string }>;
    events: Array<{ sessionId: string }>;
    records: Array<{ observationId: string; taxonDisplayName: string }>;
  };
  assert.equal(allBody.ok, true);
  assert.equal(allBody.type, "all");
  assert.deepEqual(allBody.species.map((s) => [s.name, s.recordCount]), [["カワセミ", 1]]);
  assert.deepEqual(allBody.events.map((e) => e.sessionId), ["ev-1"]);
  assert.deepEqual(allBody.records.map((r) => r.observationId), ["obs-1"]);
  assert.deepEqual(allBody.places, [], "a species-name query must not return facility rows");

  const placesRes = await handleSearchResultsApi(new URL("https://ikimon.life/api/v1/search/results?q=佐鳴湖&type=places"), db);
  const placesBody = await placesRes.json() as typeof allBody;
  assert.deepEqual(placesBody.places.map((p) => p.placeId).sort(), ["p-1", "p-2"]);
  assert.equal(placesBody.species.length, 0);
  assert.equal(placesBody.events.length, 0);
  assert.equal(placesBody.records.length, 0);

  const placeByTaxonRes = await handleSearchResultsApi(new URL("https://ikimon.life/api/v1/search/results?q=カワセミ&type=places"), db);
  const placeByTaxonBody = await placeByTaxonRes.json() as typeof allBody;
  assert.deepEqual(placeByTaxonBody.places, []);
  assert.equal(placeByTaxonBody.species.length, 0);
});

test("search results page uses the explore layout with species, confirmed-record wording, and no place section on species hits", async (t) => {
  const db = setupDb(t);
  const res = await handleSearchResultsRoute(new URL("https://ikimon.life/ja/search/results?q=カワセミ&type=all"), "ja", null, db);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /class="[^"]*zt-shell/);
  assert.match(html, /class="zk-page" data-search-v2="results"/);
  assert.match(html, /「カワセミ」の検索結果/);
  assert.match(html, /件数は、名前が確認できた記録の数です。/);
  assert.match(html, /data-search-v2-group="species"/);
  assert.match(html, /data-search-species="カワセミ"/);
  assert.match(html, /記録 1件/);
  assert.match(html, /名前が「カワセミ」と確認された記録/);
  assert.match(html, /data-search-record="obs-1"/);
  assert.match(html, /2026\.06\.02/);
  assert.match(html, /検索結果はここまで/);
  assert.match(html, /data-signup-band="1"/);
  assert.doesNotMatch(html, /data-search-place=/);
  assert.doesNotMatch(html, /data-search-view="h3-h6"/);

  const placeHtml = await (await handleSearchResultsRoute(new URL("https://ikimon.life/ja/search/results?q=佐鳴湖&type=all"), "ja", null, db)).text();
  assert.match(placeHtml, /data-search-v2-group="places"/);
  assert.match(placeHtml, /data-search-place="p-2"/);
  assert.doesNotMatch(placeHtml, /data-search-species=/);
});

test("search results zero state offers group and place entrances without rewrite candidates", async (t) => {
  const db = setupDb(t);
  const html = await (await handleSearchResultsRoute(new URL("https://ikimon.life/ja/search/results?q=%E3%82%AB%E3%82%BF%E3%83%90%E3%83%9F%E3%83%A2%E3%83%89%E3%82%AD"), "ja", null, db)).text();
  assert.match(html, /種・場所・記録のどれも見つかりませんでした。/);
  assert.match(html, /名前が見つからなくても、その生きものがいないことを示すものではありません。/);
  assert.match(html, /href="\/ja\/taxa\/bird"/);
  assert.match(html, /href="\/ja\/taxa\/plant"/);
  assert.match(html, /href="\/ja\/taxa\/insect"/);
  assert.match(html, /href="\/ja\/regions"/);
  assert.doesNotMatch(html, /data-search-empty-rewrites|zs-chips/);
  assert.doesNotMatch(html, /\/ja\/search\/seasons/);
});

test("withheld taxa are hidden from species and record results", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, public_profile_status TEXT NOT NULL DEFAULT 'draft', superseded_by_place_id TEXT, locality_label TEXT, public_summary TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at TEXT NOT NULL);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, observed_at TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0, note TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, public_area_label TEXT);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id, taxon_label) VALUES (NEW.observation_id, NEW.taxon_label); END;
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
  `);
  sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at) VALUES ('o-sensitive', 'ミゾゴイ', '2026-06-02T08:30:00Z')").run();
  sqlite.prepare("INSERT INTO gbif_sensitive_list_versions VALUES ('v1', 'active')").run();
  sqlite.prepare("INSERT INTO gbif_sensitive_taxa VALUES ('v1', 'ミゾゴイ', 'withhold')").run();
  const withheldDb = sqliteObsDb(sqlite);
  const body = await (await handleSearchResultsApi(new URL("https://ikimon.life/api/v1/search/results?q=ミゾゴイ&type=all"), withheldDb)).json() as {
    species: Array<{ name: string }>;
    places: Array<{ placeId: string }>;
    records: Array<{ observationId: string }>;
  };
  assert.deepEqual(body.species, []);
  assert.deepEqual(body.records, []);
  assert.deepEqual(body.places, []);
});
