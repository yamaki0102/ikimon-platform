import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import { handleTaxaRoute, loadTaxaGroups, renderTaxaGroupPage, renderTaxaIndexPage } from "./zukanTaxaView";

function sqliteDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function setupDb(t: test.TestContext): Env["OBS_DB"] {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, observed_at TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'public', emergency_hidden INTEGER DEFAULT 0);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, taxon_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, exif_scrub_state TEXT);
    CREATE TABLE species_reader_layers (canonical_name TEXT, taxon_group TEXT);
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    INSERT INTO gbif_sensitive_list_versions VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa VALUES ('v1', 'ミゾゴイ', 'withhold');
  `);
  const catalog = sqlite.prepare("INSERT INTO species_reader_layers VALUES (?, ?)");
  for (const name of ["シジュウカラ", "ハクセキレイ", "ヒヨドリ", "モズ", "カワセミ", "ミゾゴイ", "テスト種"]) catalog.run(name, "bird");
  for (const name of ["カタバミ", "ウスベニカタバミ"]) catalog.run(name, "plant");
  const obs = sqlite.prepare("INSERT INTO observations (observation_id, taxon_label, observed_at) VALUES (?, ?, ?)");
  const rm = sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id, taxon_label) VALUES (?, ?)");
  const asset = sqlite.prepare("INSERT INTO asset_ledger VALUES (?, ?, 'scrubbed')");
  for (const [id, label, at, assetId] of [
    ["o-1", "ハクセキレイ", "2026-12-18T01:00:00Z", "gphoto_20"],
    ["o-2", "シジュウカラ", "2026-12-19T01:00:00Z", "gphoto_16"],
    ["o-3", "ミゾゴイ", "2026-12-19T02:00:00Z", "gphoto_14"],
    ["o-4", "カタバミ", "2026-12-18T02:00:00Z", "gphoto_16_plant"],
    ["o-priv", "ヒヨドリ", "2026-12-19T03:00:00Z", null],
  ] as const) {
    obs.run(id, label, at);
    if (id !== "o-priv") {
      rm.run(id, label);
      if (assetId) asset.run(assetId, id);
    }
  }
  return sqliteDb(sqlite);
}

const photoLoader = async (ids: readonly string[]) => new Map(ids.filter((id) => id === "o-1").map((id) => [id, "/media/guide/gphoto_20"]));

test("loadTaxaGroups builds group counts/photos, hides withheld/test names, and keeps zero-record species at 写真なし", async (t) => {
  const db = setupDb(t);
  const groups = await loadTaxaGroups(db, photoLoader);
  assert.deepEqual(groups.map((g) => g.key), ["plant", "bird"]);
  const bird = groups.find((g) => g.key === "bird")!;
  const names = bird.species.map((s) => s.name);
  assert.equal(names.includes("ミゾゴイ"), false);
  assert.equal(names.includes("テスト種"), false);
  assert.deepEqual(names, [...names].sort(new Intl.Collator("ja").compare));
  const wagtail = bird.species.find((s) => s.name === "ハクセキレイ")!;
  assert.equal(wagtail.recordCount, 1);
  assert.equal(wagtail.photoUrl, "/media/guide/gphoto_20");
  const kawasemi = bird.species.find((s) => s.name === "カワセミ")!;
  assert.equal(kawasemi.recordCount, 0);
  assert.equal(kawasemi.photoUrl, null);
});

test("taxa group page follows the mock structure: copy, photo/写真なし, zero note, see-all, closing and signup band", async (t) => {
  const db = setupDb(t);
  const bird = (await loadTaxaGroups(db, photoLoader)).find((g) => g.key === "bird")!;
  const html = renderTaxaGroupPage({ group: bird, lang: "ja", authenticated: false, pathname: "/ja/taxa/bird" });
  assert.match(html, /class="zk-page" data-taxa-view="group" data-taxa-group="bird"/);
  assert.match(html, /<h1 class="zk-place-title">鳥類<\/h1>/);
  assert.match(html, /件数は、名前が確認できた記録の数です。並びは名前の五十音順で、記録の多い順ではありません。/);
  assert.match(html, /<h2 class="zk-h">鳥類の種<\/h2>/);
  assert.match(html, /data-taxa-species="ハクセキレイ"/);
  assert.match(html, /<img class="zk-thumb" src="\/media\/guide\/gphoto_20"/);
  assert.match(html, /記録 1件/);
  assert.match(html, /<span class="zk-thumb zk-thumb-empty">写真なし<\/span>/);
  assert.match(html, /data-taxa-zero-note="1">記録 0件の種は、まだ確認できた記録が無い種です。いないことを示すものではありません。/);
  assert.match(html, /data-taxa-see-all="1" href="\/ja\/taxa\/bird\?all=1"/);
  assert.match(html, /<p class="zk-closing">鳥類の種はここまで<\/p>/);
  assert.match(html, /data-signup-band="1"/);
  assert.doesNotMatch(html, /ミゾゴイ|gphoto_14|テスト種/);
  assert.equal((html.match(/data-taxa-species="/g) ?? []).length, 4);

  const all = await handleTaxaRoute(new URL("https://zukan.earth/ja/taxa/bird?all=1"), "ja", null, db, photoLoader);
  const allHtml = await all.text();
  assert.equal((allHtml.match(/data-taxa-species="/g) ?? []).length, 5);
  assert.doesNotMatch(allHtml, /data-taxa-see-all/);
  assert.match(allHtml, /data-taxa-zero-note="1"/);
});

test("taxa index lists groups and handleTaxaRoute supports group aliases, empty groups and 404 for unknown groups", async (t) => {
  const db = setupDb(t);
  const index = await handleTaxaRoute(new URL("https://zukan.earth/ja/taxa"), "ja", null, db, photoLoader);
  assert.equal(index.status, 200);
  const indexHtml = await index.text();
  assert.match(indexHtml, /data-taxa-view="index"/);
  assert.match(indexHtml, /data-taxa-group-link="bird" href="\/ja\/taxa\/bird"/);
  assert.match(indexHtml, /data-taxa-group-link="plant" href="\/ja\/taxa\/plant"/);
  assert.match(indexHtml, /data-signup-band="1"/);

  const alias = await handleTaxaRoute(new URL("https://zukan.earth/ja/taxa/%E9%B3%A5%E9%A1%9E"), "ja", { userId: "u1", displayName: "a" }, db, photoLoader);
  assert.equal(alias.status, 200);
  const aliasHtml = await alias.text();
  assert.match(aliasHtml, /data-taxa-group="bird"/);
  assert.doesNotMatch(aliasHtml, /data-signup-band/);

  const emptyGroup = await handleTaxaRoute(new URL("https://zukan.earth/ja/taxa/insect"), "ja", null, db, photoLoader);
  assert.equal(emptyGroup.status, 200);
  const emptyHtml = await emptyGroup.text();
  assert.match(emptyHtml, /data-taxa-group="insect"/);
  assert.match(emptyHtml, /昆虫の種はここまで/);
  assert.doesNotMatch(emptyHtml, /data-taxa-species="/);

  const missing = await handleTaxaRoute(new URL("https://zukan.earth/ja/taxa/unknown"), "ja", null, db, photoLoader);
  assert.equal(missing.status, 404);
});

test("taxa index empty state and English copy", () => {
  const html = renderTaxaIndexPage({ groups: [], lang: "en", authenticated: false, pathname: "/en/taxa" });
  assert.match(html, /<h1 class="zk-place-title">Species<\/h1>/);
  assert.match(html, /data-taxa-empty="1"/);
  assert.match(html, /No species have been gathered yet\./);
  assert.match(html, /data-signup-band="1"/);
});

test("worker routes GET/HEAD /ja/taxa and /en/taxa through the new taxa surface", async (t) => {
  const db = setupDb(t);
  const env = { ENVIRONMENT: "staging", OBS_DB: db, CORE_DB: db } as unknown as Env;
  const res = await worker.fetch(new Request("https://zukan.earth/ja/taxa/bird"), env);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-taxa-group="bird"/);
  assert.match(html, /鳥類の種/);
  assert.doesNotMatch(html, /ミゾゴイ/);
  const head = await worker.fetch(new Request("https://zukan.earth/ja/taxa", { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const en = await worker.fetch(new Request("https://zukan.earth/en/taxa/plant"), env);
  assert.equal(en.status, 200);
  const enHtml = await en.text();
  assert.match(enHtml, /<html lang="en">/);
  assert.match(enHtml, /Plants/);
  assert.match(enHtml, /That is all for Plants species/);
  const missing = await worker.fetch(new Request("https://zukan.earth/ja/taxa/unknown"), env);
  assert.equal(missing.status, 404);
});
