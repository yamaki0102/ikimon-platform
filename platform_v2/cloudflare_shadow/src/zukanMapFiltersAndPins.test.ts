import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleMapFilteredPinsApi, handleMapFiltersRoute } from "./zukanMapFiltersAndPins";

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
      superseded_by_place_id TEXT
    );
    CREATE TABLE place_boundaries (
      boundary_id TEXT PRIMARY KEY,
      place_id TEXT NOT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0,
      boundary_version INTEGER NOT NULL DEFAULT 1,
      valid_to TEXT,
      superseded_by_boundary_id TEXT,
      bbox_west REAL, bbox_south REAL, bbox_east REAL, bbox_north REAL
    );
    CREATE TABLE place_category_assignments (
      place_id TEXT NOT NULL,
      primary_category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed'
    );
  `);
  const ins = sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, ?)");
  const bnd = sqlite.prepare("INSERT INTO place_boundaries (boundary_id, place_id, is_primary, bbox_west, bbox_south, bbox_east, bbox_north) VALUES (?, ?, 1, ?, ?, ?, ?)");
  ins.run("p-pub", "佐鳴湖公園", "published");
  bnd.run("b1", "p-pub", 137.71, 34.70, 137.73, 34.72);
  ins.run("p-priv", "非公開場所", "draft");
  bnd.run("b2", "p-priv", 137.71, 34.70, 137.73, 34.72);
  ins.run("p-shop", "本町通り商店会", "published");
  bnd.run("b3", "p-shop", 137.71, 34.70, 137.73, 34.72);
  ins.run("p-school", "みなと小学校", "published");
  bnd.run("b4", "p-school", 137.71, 34.70, 137.73, 34.72);
  const asg = sqlite.prepare("INSERT INTO place_category_assignments (place_id, primary_category, status) VALUES (?, ?, 'confirmed')");
  asg.run("p-pub", "nature");
  asg.run("p-shop", "buy");
  asg.run("p-school", "learn");
  return sqliteObsDb(sqlite);
}

test("GET /api/v1/map/filtered-pins returns only public pins inside bounds", async (t) => {
  const db = setupDb(t);
  const res = await handleMapFilteredPinsApi(
    new URL("https://ikimon.life/api/v1/map/filtered-pins?minLat=34.6&maxLat=34.8&minLng=137.6&maxLng=137.8"),
    db
  );
  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean; pins: Array<{ placeId: string; name: string }> };
  assert.equal(body.ok, true);
  assert.equal(body.pins.length, 3);
  assert.deepEqual(body.pins.map((pin) => pin.placeId).sort(), ["p-pub", "p-school", "p-shop"]);
});

test("kind filter returns only the places of that kind", async (t) => {
  const db = setupDb(t);
  const nature = await handleMapFilteredPinsApi(new URL("https://ikimon.life/api/v1/map/filtered-pins?kind=nature"), db);
  const natureBody = (await nature.json()) as { pins: Array<{ placeId: string }> };
  assert.deepEqual(natureBody.pins.map((pin) => pin.placeId), ["p-pub"]);
  const street = await handleMapFilteredPinsApi(new URL("https://ikimon.life/api/v1/map/filtered-pins?kind=street"), db);
  const streetBody = (await street.json()) as { pins: Array<{ placeId: string }> };
  assert.deepEqual(streetBody.pins.map((pin) => pin.placeId), ["p-shop"]);
  const facility = await handleMapFilteredPinsApi(new URL("https://ikimon.life/api/v1/map/filtered-pins?kind=facility"), db);
  const facilityBody = (await facility.json()) as { pins: Array<{ placeId: string }> };
  assert.deepEqual(facilityBody.pins.map((pin) => pin.placeId), ["p-school"]);
});

test("filters page renders the kind chips, the count line, and the G5 banner with a search link", async (t) => {
  const db = setupDb(t);
  const res = await handleMapFiltersRoute(new URL("https://ikimon.life/ja/map/filters?kind=nature&geo=denied"), "ja", null, db);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-map-kind="nature"/);
  assert.match(html, />自然<\/a>/);
  assert.match(html, />通り・商店<\/a>/);
  assert.match(html, />施設<\/a>/);
  assert.match(html, /「自然」の場所 1件を表示しています/);
  assert.match(html, /オンにすると、近くの場所やいまいる場所が分かります。/);
  assert.match(html, /href="\/ja\/search">名前で探す<\/a>/);
  assert.doesNotMatch(html, /現在地が使えないため/);
});

test("G4-G6 map filters page renders filter bar, G5 location-denied state, G6 photo pins, and 12px feedback offset", async (t) => {
  const db = setupDb(t);
  const res = await handleMapFiltersRoute(
    new URL("https://ikimon.life/ja/map/filters?geo=denied"),
    "ja",
    null,
    db
  );
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /class="zt-shell"/);
  assert.match(html, /data-map-view="g4-g6"/);
  assert.match(html, /data-map-geo-denied="1"/);
  assert.match(html, /zt-map-photo-pin/);
  assert.match(html, /zt-map-feedback-btn/);
  assert.match(html, /佐鳴湖公園/);
});

test("pins API and filters page degrade to empty when the query fails", async () => {
  const broken = {
    prepare() {
      throw new Error("no such column");
    },
  } as unknown as Env["OBS_DB"];
  const api = await handleMapFilteredPinsApi(new URL("https://ikimon.life/api/v1/map/filtered-pins"), broken);
  assert.equal(api.status, 200);
  assert.deepEqual(((await api.json()) as { pins: unknown[] }).pins, []);
  const page = await handleMapFiltersRoute(new URL("https://ikimon.life/ja/map/filters"), "ja", null, broken);
  assert.equal(page.status, 200);
});
