import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { loadPlaceFacts, recordTerrainForObservation, runPlaceFactsBackfill, type FetchLike } from "./placeFacts";

const insert = (sqlite: ReturnType<typeof migratedDb>["sqlite"], id: string, visibility: string, hidden: number) =>
  sqlite.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, exact_lat, exact_lng, public_cell, visibility, emergency_hidden, created_at) VALUES (?, ?, 'u', '2026-11-01', 34.7108, 137.7261, 'c', ?, ?, '2026-11-01T00:00:00Z')").run(id, `d-${id}`, visibility, hidden);

const counting = () => {
  const urls: string[] = [];
  const fetchImpl: FetchLike = async (url) => { urls.push(String(url)); return new Response("", { status: 404 }); };
  return { urls, fetchImpl };
};

test("private observation: no fetch, no save", async () => {
  const { sqlite, db } = migratedDb();
  insert(sqlite, "p1", "private", 0);
  const { urls, fetchImpl } = counting();
  assert.equal(await recordTerrainForObservation(db as never, "p1", fetchImpl), false);
  assert.equal(urls.length, 0);
  assert.equal(await loadPlaceFacts(db as never, "p1"), null);
});

test("emergency hidden public observation: no fetch", async () => {
  const { sqlite, db } = migratedDb();
  insert(sqlite, "h1", "public", 1);
  const { urls, fetchImpl } = counting();
  assert.equal(await recordTerrainForObservation(db as never, "h1", fetchImpl), false);
  assert.equal(urls.length, 0);
});

test("public observation: fetches and saves", async () => {
  const { sqlite, db } = migratedDb();
  insert(sqlite, "ok1", "public", 0);
  const { urls, fetchImpl } = counting();
  assert.equal(await recordTerrainForObservation(db as never, "ok1", fetchImpl), true);
  assert.ok(urls.length > 0);
  assert.ok(await loadPlaceFacts(db as never, "ok1"));
});

test("backfill skips private and hidden rows", async () => {
  const { sqlite, db } = migratedDb();
  insert(sqlite, "p2", "private", 0);
  insert(sqlite, "h2", "public", 1);
  const { urls, fetchImpl } = counting();
  const r = await runPlaceFactsBackfill({ PLACE_FACTS_BACKFILL: "on", OBS_DB: db as never }, { fetchImpl, sleep: async () => {} });
  assert.equal(r.scanned, 0);
  assert.equal(urls.length, 0);
  const src = readFileSync(new URL("./placeFacts.ts", import.meta.url), "utf8");
  assert.match(src, /o\.visibility = 'public' AND COALESCE\(o\.emergency_hidden, 0\) = 0/);
});
