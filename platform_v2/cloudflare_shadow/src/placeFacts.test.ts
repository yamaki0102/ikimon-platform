import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import * as flagDef from "./flags/PLACE_FACTS_ENABLED";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";
import {
  classifyRelief, classifyWaterKind, computeTerrain, decodeDemTile, decodePngRgb, demRawToMeters, loadPlaceFacts, nearestWaterFromElements,
  overpassBbox, fetchOverpassElements, OVERPASS_URLS, OverpassError, placeFactsDisplayRows, recordTerrainForObservation, reliefText, renderPlaceFactsHtml, roundElevation, runPlaceFactsBackfill,
  savePlaceFacts, slopeText, terrainFromGrid, waterDistanceText, worldPixel, type FetchLike,
} from "./placeFacts";

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
}
function paeth(a: number, b: number, c: number) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function encodePng(w: number, h: number, rgb: Uint8Array, filterOf: (y: number) => number = () => 0): Buffer {
  const bpp = 3, stride = w * bpp;
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const f = filterOf(y);
    const row = Buffer.alloc(stride + 1);
    row[0] = f;
    for (let i = 0; i < stride; i++) {
      const x = rgb[y * stride + i]!;
      const a = i >= bpp ? rgb[y * stride + i - bpp]! : 0;
      const b = y ? rgb[(y - 1) * stride + i]! : 0;
      const c = i >= bpp && y ? rgb[(y - 1) * stride + i - bpp]! : 0;
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0;
      row[i + 1] = (x - pred) & 255;
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
function rawOf(meters: number): [number, number, number] {
  let x = Math.round(meters * 100);
  if (x < 0) x += 16777216;
  return [(x >> 16) & 255, (x >> 8) & 255, x & 255];
}
function demPng(fn: (x: number, y: number) => number | null, filterOf?: (y: number) => number): Buffer {
  const rgb = new Uint8Array(256 * 256 * 3);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const v = fn(x, y);
      const [r, g, b] = v === null ? ([128, 0, 0] as [number, number, number]) : rawOf(v);
      const o = (y * 256 + x) * 3;
      rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
    }
  }
  return encodePng(256, 256, rgb, filterOf);
}

test("DEM raw decoding: positive, negative, and NA", () => {
  assert.equal(demRawToMeters(0, 0, 0), 0);
  assert.ok(Math.abs(demRawToMeters(...rawOf(75.25)) - 75.25) < 1e-6);
  assert.ok(Math.abs(demRawToMeters(...rawOf(-3.5)) + 3.5) < 1e-6);
  assert.ok(Number.isNaN(demRawToMeters(128, 0, 0)));
});

test("PNG decode handles filter types 0-4", async () => {
  const rgb = new Uint8Array(16 * 4 * 3).map((_, i) => (i * 37 + (i >> 3) * 11) & 255);
  for (const f of [0, 1, 2, 3, 4]) {
    const out = await decodePngRgb(encodePng(16, 4, rgb, () => f));
    assert.deepEqual([...out.rgb], [...rgb], `filter ${f}`);
  }
  const mixed = await decodePngRgb(encodePng(16, 4, rgb, (y) => y));
  assert.deepEqual([...mixed.rgb], [...rgb]);
});

test("DEM tile decode marks NA as NaN and keeps values", async () => {
  const tile = await decodeDemTile(demPng((x, y) => (x === 0 && y === 0 ? null : x === 1 ? -2.5 : 40.5), (y) => y % 5));
  assert.ok(Number.isNaN(tile[0]!));
  assert.ok(Math.abs(tile[1]! + 2.5) < 1e-4);
  assert.ok(Math.abs(tile[2]! - 40.5) < 1e-4);
});

const GRID = 768;
const gridOf = (fn: (x: number, y: number) => number) => {
  const g = new Float32Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) g[y * GRID + x] = fn(x, y);
  return g;
};

test("slope from a uniform ramp, flat ground, and NA centre or neighbour", () => {
  const cell = 10;
  const ramp = terrainFromGrid(gridOf((x) => x * Math.tan((10 * Math.PI) / 180) * cell), 384, 384, cell);
  assert.ok(Math.abs(ramp.slope_deg! - 10) < 0.01);
  const flat = terrainFromGrid(gridOf(() => 50), 384, 384, cell);
  assert.equal(flat.slope_deg, 0);
  assert.equal(flat.relief_m, 0);
  assert.equal(flat.relief_kind, "flat");
  const na = terrainFromGrid(gridOf((x, y) => (x === 384 && y === 384 ? NaN : 1)), 384, 384, cell);
  assert.equal(na.elevation_m, null);
  const nbNa = terrainFromGrid(gridOf((x, y) => (x === 385 && y === 384 ? NaN : 7)), 384, 384, cell);
  assert.equal(nbNa.elevation_m, 7);
  assert.equal(nbNa.slope_deg, null);
});

test("relief: a pit is a valley, a bump is a ridge, tolerance is 3m", () => {
  const pit = terrainFromGrid(gridOf((x, y) => ((x - 384) ** 2 + (y - 384) ** 2 < 25 ? 90 : 100)), 384, 384, 10);
  assert.equal(pit.relief_kind, "valley");
  assert.ok(pit.relief_m! < -3);
  const bump = terrainFromGrid(gridOf((x, y) => ((x - 384) ** 2 + (y - 384) ** 2 < 25 ? 120 : 100)), 384, 384, 10);
  assert.equal(bump.relief_kind, "ridge");
  assert.equal(classifyRelief(-2.99), "flat");
  assert.equal(classifyRelief(2.99), "flat");
  assert.equal(classifyRelief(-3), "valley");
  assert.equal(classifyRelief(3), "ridge");
});

test("water kind is blurred to three classes from OSM tags", () => {
  assert.equal(classifyWaterKind({ waterway: "canal" }), "waterway");
  assert.equal(classifyWaterKind({ waterway: "river", name: "x川" }), "waterway");
  assert.equal(classifyWaterKind({ natural: "water", water: "river" }), "waterway");
  assert.equal(classifyWaterKind({ natural: "water", water: "pond" }), "pond");
  assert.equal(classifyWaterKind({ natural: "water", water: "reservoir" }), "pond");
  assert.equal(classifyWaterKind({ natural: "water" }), "pond");
  assert.equal(classifyWaterKind({ natural: "water", water: "lake" }), "sea_lake");
  assert.equal(classifyWaterKind({ natural: "coastline" }), "sea_lake");
});

test("nearest water picks the closest segment and drops anything beyond the box margin", () => {
  const lat = 34.7, lng = 137.7;
  const line = (dMeters: number, tags: Record<string, string>) => ({ tags, geometry: [{ lat: lat + dMeters / 110540, lon: lng - 0.01 }, { lat: lat + dMeters / 110540, lon: lng + 0.01 }] });
  const near = nearestWaterFromElements([line(500, { natural: "water", water: "lake" }), line(150, { waterway: "canal", name: "名前" })], lat, lng);
  assert.equal(near.water_kind, "waterway");
  assert.ok(Math.abs(near.water_distance_m! - 150) < 1);
  assert.deepEqual(nearestWaterFromElements([line(1500, { waterway: "river" })], lat, lng), { water_distance_m: null, water_kind: null });
  assert.deepEqual(nearestWaterFromElements([], lat, lng), { water_distance_m: null, water_kind: null });
});

test("overpass bbox is rounded to a 0.01 degree grid", () => {
  assert.equal(overpassBbox(34.71234, 137.72567), "34.70,137.71,34.73,137.74");
  assert.equal(overpassBbox(34.7199, 137.7299), overpassBbox(34.7101, 137.7201));
});

test("display rounding and wording", () => {
  assert.equal(roundElevation(74), 75);
  assert.equal(roundElevation(72.4), 70);
  assert.equal(roundElevation(1.2), 0);
  assert.equal(slopeText(0.4), "約0度（ほぼ平ら）");
  assert.equal(slopeText(1.4), "約1度（ほぼ平ら）");
  assert.equal(slopeText(3.2), "約3度（ゆるやかな傾き）");
  assert.equal(slopeText(8), "約8度（坂道くらい）");
  assert.equal(slopeText(20), "約20度（急な斜面）");
  assert.equal(reliefText(1), "まわり300mの平均とほぼ同じ高さ");
  assert.equal(reliefText(-6.2), "まわり300mの平均より約6m低い（谷・くぼ地）");
  assert.equal(reliefText(13), "まわり300mの平均より約15m高い（高台・尾根）");
  assert.equal(waterDistanceText(30), "50m以内");
  assert.equal(waterDistanceText(49.9), "50m以内");
  assert.equal(waterDistanceText(149), "約150m");
  assert.equal(waterDistanceText(160), "約150m");
  assert.equal(waterDistanceText(176), "約200m");
});

test("display rows and html: all facts, partial facts, none", () => {
  const full = placeFactsDisplayRows({ elevation_m: 74, slope_deg: 1, relief_m: 0, relief_kind: "flat", water_distance_m: 150, water_kind: "waterway" });
  assert.deepEqual(full.map((r) => r.value), ["約75m", "約1度（ほぼ平ら）", "まわり300mの平均とほぼ同じ高さ", "水路・川まで 約150m"]);
  assert.deepEqual(placeFactsDisplayRows({ elevation_m: 10, slope_deg: null, relief_m: null, water_distance_m: null, water_kind: null }).map((r) => r.label), ["標高"]);
  assert.equal(renderPlaceFactsHtml(null), "");
  assert.equal(renderPlaceFactsHtml({ elevation_m: null, slope_deg: null, relief_m: null, water_kind: null, water_distance_m: null }), "");
  const html = renderPlaceFactsHtml({ elevation_m: 74, water_kind: "pond", water_distance_m: 30 });
  assert.match(html, /この場所の地形と水辺/);
  assert.match(html, /池・沼まで 50m以内/);
});

test("world pixel math puts Hamamatsu in a plausible z14 tile", () => {
  const { tx, ty } = worldPixel(34.7108, 137.7261);
  assert.ok(tx > 14000 && tx < 14600 && ty > 6000 && ty < 6600);
});

test("computeTerrain fetches 3x3 tiles and reads the centre elevation", async () => {
  const urls: string[] = [];
  const png = demPng(() => 42);
  const fetchImpl: FetchLike = async (url) => { urls.push(String(url)); return new Response(new Uint8Array(png)); };
  const t = await computeTerrain(34.7108, 137.7261, fetchImpl);
  assert.equal(urls.length, 9);
  assert.ok(urls.every((u) => u.startsWith("https://cyberjapandata.gsi.go.jp/xyz/dem_png/14/")));
  assert.ok(Math.abs(t.elevation_m! - 42) < 1e-4);
  assert.ok(t.slope_deg! < 0.01);
  assert.equal(t.relief_kind, "flat");
  const missing = await computeTerrain(34.7108, 137.7261, async () => new Response("", { status: 404 }));
  assert.equal(missing.elevation_m, null);
});

const insertObservation = (sqlite: ReturnType<typeof migratedDb>["sqlite"], id: string, lat: number | null, lng: number | null, createdAt = "2026-11-01T00:00:00Z") =>
  sqlite.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, exact_lat, exact_lng, public_cell, visibility, created_at) VALUES (?, ?, 'u', '2026-11-01', ?, ?, 'c', 'public', ?)").run(id, `d-${id}`, lat, lng, createdAt);

test("save merges terrain and water without clobbering", async () => {
  const { db } = migratedDb();
  await savePlaceFacts(db as never, "o1", { terrain: { elevation_m: 75, slope_deg: 1, relief_m: 0, relief_kind: "flat" } });
  let row = await loadPlaceFacts(db as never, "o1");
  assert.equal(row!.elevation_m, 75);
  assert.equal(row!.water_kind, null);
  await savePlaceFacts(db as never, "o1", { water: { water_distance_m: 120, water_kind: "waterway" } });
  row = await loadPlaceFacts(db as never, "o1");
  assert.equal(row!.elevation_m, 75);
  assert.equal(row!.water_kind, "waterway");
  assert.equal(await loadPlaceFacts(db as never, "none"), null);
});

test("new-post path stores terrain only, and ignores missing coordinates", async () => {
  const { sqlite, db } = migratedDb();
  insertObservation(sqlite, "n1", 34.7108, 137.7261);
  insertObservation(sqlite, "n2", null, null);
  const calls: string[] = [];
  const png = demPng(() => 12);
  const fetchImpl: FetchLike = async (url) => { calls.push(String(url)); return new Response(new Uint8Array(png)); };
  assert.equal(await recordTerrainForObservation(db as never, "n1", fetchImpl), true);
  assert.equal(await recordTerrainForObservation(db as never, "n2", fetchImpl), false);
  assert.ok(calls.every((u) => u.includes("cyberjapandata")));
  const row = await loadPlaceFacts(db as never, "n1");
  assert.ok(Math.abs(row!.elevation_m! - 12) < 1e-4);
  assert.equal(row!.water_kind, null);
  assert.equal(await recordTerrainForObservation(db as never, "n1", async () => { throw new Error("net"); }), false);
});

test("backfill: off by default, bounded, fills terrain+water, caches by grid cell, retries bounded, rounds coordinates for Overpass", async () => {
  const { sqlite, db } = migratedDb();
  for (let i = 0; i < 15; i++) insertObservation(sqlite, `b${i}`, 34.71 + i * 0.0001, 137.72, `2026-11-01T00:00:${String(i).padStart(2, "0")}Z`);
  insertObservation(sqlite, "nocoord", null, null);
  const png = demPng(() => 20);
  const overpassBodies: string[] = [];
  let overpassFail = false;
  const fetchImpl: FetchLike = async (url, init) => {
    if (String(url).includes("overpass")) {
      overpassBodies.push(decodeURIComponent(String(init?.body)));
      if (overpassFail) return new Response("busy", { status: 429 });
      return new Response(JSON.stringify({ elements: [{ tags: { waterway: "canal" }, geometry: [{ lat: 34.7095, lon: 137.71 }, { lat: 34.7095, lon: 137.73 }] }] }));
    }
    return new Response(new Uint8Array(png));
  };
  const sleep = async () => {};
  assert.equal((await runPlaceFactsBackfill({ OBS_DB: db as never }, { fetchImpl, sleep })).scanned, 0);
  const env = { PLACE_FACTS_BACKFILL: "on", OBS_DB: db as never };
  const r1 = await runPlaceFactsBackfill(env, { fetchImpl, sleep, limit: 10 });
  assert.equal(r1.scanned, 10);
  assert.equal(r1.terrain, 10);
  assert.equal(r1.water, 10);
  assert.equal(overpassBodies.length, 1);
  assert.ok(overpassBodies[0]!.includes("34.70,137.71,34.73,137.74"));
  assert.ok(!/34\.71\d/.test(overpassBodies[0]!));
  const row = await loadPlaceFacts(db as never, "b14");
  assert.equal(row!.water_kind, "waterway");
  assert.ok(row!.water_distance_m! > 0 && row!.water_distance_m! < 900);
  assert.equal((await runPlaceFactsBackfill(env, { fetchImpl, sleep })).scanned, 5);
  assert.equal((await runPlaceFactsBackfill(env, { fetchImpl, sleep })).scanned, 0);
  insertObservation(sqlite, "late", 35.0, 138.0, "2026-12-01T00:00:00Z");
  overpassFail = true;
  for (let i = 0; i < 6; i++) await runPlaceFactsBackfill(env, { fetchImpl, sleep });
  assert.equal((await runPlaceFactsBackfill(env, { fetchImpl, sleep })).scanned, 0);
  const late = await loadPlaceFacts(db as never, "late");
  assert.ok(late!.elevation_m !== null);
  assert.equal(late!.water_kind, null);
});

test("backfill sleeps between distinct Overpass cells only", async () => {
  const { sqlite, db } = migratedDb();
  insertObservation(sqlite, "s1", 34.705, 137.705, "2026-11-01T00:00:01Z");
  insertObservation(sqlite, "s2", 34.706, 137.706, "2026-11-01T00:00:02Z");
  insertObservation(sqlite, "s3", 35.505, 138.505, "2026-11-01T00:00:03Z");
  const png = demPng(() => 5);
  const fetchImpl: FetchLike = async (url) => (String(url).includes("overpass") ? new Response(JSON.stringify({ elements: [] })) : new Response(new Uint8Array(png)));
  const slept: number[] = [];
  await runPlaceFactsBackfill({ PLACE_FACTS_BACKFILL: "on", OBS_DB: db as never }, { fetchImpl, sleep: async (ms) => { slept.push(ms); } });
  assert.deepEqual(slept, [2000]);
});

test("flag is off by default and registered; migration exists and is additive", () => {
  assert.equal(flagDef.flag, "PLACE_FACTS_ENABLED");
  assert.equal(Object.hasOwn(flagDef, "staging"), false);
  assert.equal(Object.hasOwn(flagDef, "production"), false);
  assert.ok(PROTOTYPE_FLAGS.some((f) => f.flag === "PLACE_FACTS_ENABLED"));
  const file = new URL("../migrations/observations/0094_observation_place_facts.sql", import.meta.url);
  assert.ok(existsSync(file));
  const sql = readFileSync(file, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS observation_place_facts/);
  assert.doesNotMatch(sql, /ALTER|DROP|DELETE|UPDATE/i);
});

test("record page wiring: flag, ja only, safety gate unless owner; upsert and cron hooks", () => {
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const wiring = index.slice(index.indexOf("const placeFactsHtml ="), index.indexOf("const editAndCorrectionHtml"));
  assert.match(wiring, /recordLang === "ja" && placeFactsOn\(env, session\)/);
  assert.match(wiring, /!observationFirst\.detail\.owner && \(await publicSafetyGateForObservation\(detail\.visitId, env\)\)\.blocked\) return ""/);
  assert.match(index, /placeFactsHtml,\n\s+countBand,/);
  assert.match(index, /ctx\.waitUntil\(runPlaceFactsBackfill\(env\)/);
  assert.match(index, /recordTerrainForObservation\(env\.OBS_DB, id,/);
});

test("overpass: falls back through endpoints in order, UA has site url, signal set", async () => {
  const seen: string[] = [];
  let ua = "", hasSignal = false;
  const fetchImpl: FetchLike = async (url, init) => {
    seen.push(url);
    ua = String((init?.headers as Record<string, string>)["User-Agent"]);
    hasSignal = !!init?.signal;
    if (seen.length === 1) return new Response("x", { status: 429 });
    if (seen.length === 2) throw new Error("boom");
    return new Response(JSON.stringify({ elements: [{ tags: {} }] }));
  };
  const els = await fetchOverpassElements("1,2,3,4", fetchImpl);
  assert.equal(els.length, 1);
  assert.deepEqual(seen, [...OVERPASS_URLS]);
  assert.ok(ua.includes("https://zukan.earth") && !ua.includes("@"));
  assert.ok(hasSignal);
});

test("overpass: all endpoints fail -> last error code; timeout mapped", async () => {
  await assert.rejects(fetchOverpassElements("1,2,3,4", async () => new Response("", { status: 504 })), (e: Error) => e instanceof OverpassError && e.message === "overpass_504");
  await assert.rejects(
    fetchOverpassElements("1,2,3,4", async () => { throw new DOMException("t", "TimeoutError"); }),
    (e: Error) => e.message === "overpass_timeout",
  );
});

test("backfill records water.lastError and allows legacy (no lastError) rows to retry", async () => {
  const { sqlite, db } = migratedDb();
  insertObservation(sqlite, "e1", 34.71, 137.72, "2026-11-01T00:00:01Z");
  insertObservation(sqlite, "legacy", 34.81, 137.82, "2026-11-01T00:00:02Z");
  const png = demPng(() => 20);
  let fail = true;
  const fetchImpl: FetchLike = async (url) => {
    if (String(url).includes("overpass")) return fail ? new Response("", { status: 429 }) : new Response(JSON.stringify({ elements: [] }));
    return new Response(new Uint8Array(png));
  };
  const env = { PLACE_FACTS_BACKFILL: "on", OBS_DB: db as never };
  const sleep = async () => {};
  await runPlaceFactsBackfill(env, { fetchImpl, sleep });
  const src = (id: string) => JSON.parse((sqlite.prepare("SELECT source_json FROM observation_place_facts WHERE observation_id = ?").get(id) as { source_json: string }).source_json);
  assert.equal(src("e1").water.lastError, "overpass_429");
  assert.equal(src("e1").water.attempts, 1);
  sqlite.prepare("UPDATE observation_place_facts SET source_json = ? WHERE observation_id = ?").run(JSON.stringify({ dem: { z: 14, checked: true }, water: { checked: false, attempts: 2 } }), "legacy");
  fail = false;
  const r = await runPlaceFactsBackfill(env, { fetchImpl, sleep });
  assert.ok(r.water >= 1);
  assert.equal(src("legacy").water.checked, true);
});
