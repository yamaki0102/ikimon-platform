import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { getPublicGuidePhoto, guideSpotBasisLabel, listAllGuideSpots, listPublicGuideSpots } from "./placeGuideSpots";

function wrapSqlite(db: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (db.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: db.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          const info = db.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
      return stmt;
    },
  } as unknown as import("./core/env").Env["OBS_DB"];
}

function seed() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/observations/0149_place_guide_spots.sql", import.meta.url), "utf8"));
  const insertSpot = db.prepare(
    "INSERT INTO place_guide_spots (spot_id, place_id, spot_no, name, body, lat, lng, visibility, basis, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  insertSpot.run("gspot_a", "plc_x", 1, "公開スポットA", "本文A", 35.1, 137.1, "A", "verified", 1);
  insertSpot.run("gspot_b", "plc_x", 2, "舞台裏スポットB", "本文B", 35.2, 137.2, "B", "owner_statement", 2);
  insertSpot.run("gspot_c", "plc_x", 3, "秘密スポットC", "本文C", 35.3, 137.3, "C", "checking", 3);
  const insertPhoto = db.prepare(
    "INSERT INTO place_guide_spot_photos (photo_id, spot_id, r2_key, sort_order) VALUES (?, ?, ?, ?)",
  );
  insertPhoto.run("gphoto_a", "gspot_a", "guide/renri/a.jpg", 1);
  insertPhoto.run("gphoto_b", "gspot_b", "guide/renri/b.jpg", 1);
  insertPhoto.run("gphoto_c", "gspot_c", "guide/renri/c.jpg", 1);
  return wrapSqlite(db);
}

test("public list contains A and B only; C leaves no trace", async () => {
  const spots = await listPublicGuideSpots(seed(), "plc_x");
  assert.deepEqual(spots.map((s) => s.spotNo), [1, 2]);
  const serialized = JSON.stringify(spots);
  assert.ok(!serialized.includes("秘密スポットC"));
  assert.ok(!serialized.includes("gspot_c"));
  assert.ok(!serialized.includes("gphoto_c"));
  assert.ok(!serialized.includes("35.3"));
});

test("public list nulls coordinates for B but keeps them for A", async () => {
  const spots = await listPublicGuideSpots(seed(), "plc_x");
  const a = spots.find((s) => s.spotNo === 1);
  const b = spots.find((s) => s.spotNo === 2);
  assert.equal(a?.lat, 35.1);
  assert.equal(a?.lng, 137.1);
  assert.equal(b?.lat, null);
  assert.equal(b?.lng, null);
  assert.deepEqual(b?.photos, [{ photoId: "gphoto_b", url: "/media/guide/gphoto_b" }]);
});

test("admin list returns every visibility with coordinates", async () => {
  const spots = await listAllGuideSpots(seed(), "plc_x");
  assert.deepEqual(spots.map((s) => s.spotNo), [1, 2, 3]);
  const c = spots.find((s) => s.spotNo === 3);
  assert.equal(c?.lat, 35.3);
  assert.equal(c?.visibility, "C");
});

test("public photo lookup resolves A and B photos but never C", async () => {
  const db = seed();
  assert.equal((await getPublicGuidePhoto(db, "gphoto_a"))?.r2Key, "guide/renri/a.jpg");
  assert.equal((await getPublicGuidePhoto(db, "gphoto_b"))?.r2Key, "guide/renri/b.jpg");
  assert.equal(await getPublicGuidePhoto(db, "gphoto_c"), null);
  assert.equal(await getPublicGuidePhoto(db, "gphoto_missing"), null);
});

test("migration 0150 preserves rows and accepts the observation_record basis", async () => {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new URL("../migrations/observations/0149_place_guide_spots.sql", import.meta.url), "utf8"));
  raw.prepare(
    "INSERT INTO place_guide_spots (spot_id, place_id, spot_no, name, body, lat, lng, visibility, basis, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("gspot_a", "plc_x", 1, "公開スポットA", "本文A", 35.1, 137.1, "A", "verified", 1);
  raw.prepare(
    "INSERT INTO place_guide_spot_photos (photo_id, spot_id, r2_key, sort_order) VALUES (?, ?, ?, ?)",
  ).run("gphoto_a", "gspot_a", "guide/renri/a.jpg", 1);
  raw.exec(readFileSync(new URL("../migrations/observations/0150_place_guide_spots_basis.sql", import.meta.url), "utf8"));
  const db = wrapSqlite(raw);
  const spots = await listAllGuideSpots(db, "plc_x");
  assert.equal(spots.length, 1);
  const photo = await getPublicGuidePhoto(db, "gphoto_a");
  assert.equal(photo?.r2Key, "guide/renri/a.jpg");
  raw.prepare(
    "INSERT INTO place_guide_spots (spot_id, place_id, spot_no, name, body, lat, lng, visibility, basis, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("gspot_obs", "plc_x", 9, "観察記録スポット", "本文", null, null, "B", "observation_record", 9);
  const after = await listPublicGuideSpots(db, "plc_x");
  const obs = after.find((spot) => spot.spotNo === 9);
  assert.equal(obs?.basis, "observation_record");
  assert.equal(guideSpotBasisLabel("observation_record"), "この場所の観察記録から分かったことです。");
});

test("unknown place returns an empty list", async () => {
  assert.deepEqual(await listPublicGuideSpots(seed(), "plc_none"), []);
});
