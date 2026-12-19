import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { getPublicGuidePhoto, guidePhotoSmallKey, guidePlacePublicationBlocks, listAllGuideSpots, listPublicGuideSpots, loadGuideSpotLocationModes, resolveGuidePhotoObject } from "./placeGuideSpots";
import { listGuideSpotPlaceIds, listMapGuideSpotsForBbox } from "../../src/services/mapGuideSpots";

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

function seed(locationMode: string | null = "place") {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/observations/0149_place_guide_spots.sql", import.meta.url), "utf8"));
  db.exec(
    "CREATE TABLE place_policies (place_policy_id TEXT PRIMARY KEY, place_id TEXT NOT NULL, place_visibility TEXT NOT NULL DEFAULT 'public', public_location_mode TEXT NOT NULL DEFAULT 'place', valid_to TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  if (locationMode !== null) {
    db.prepare("INSERT INTO place_policies (place_policy_id, place_id, public_location_mode) VALUES (?, ?, ?)").run(
      "pol_x",
      "plc_x",
      locationMode,
    );
  }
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

test("public photo lookup returns the parent place id for the publication check", async () => {
  const db = seed();
  assert.equal((await getPublicGuidePhoto(db, "gphoto_a"))?.placeId, "plc_x");
  assert.equal((await getPublicGuidePhoto(db, "gphoto_b"))?.placeId, "plc_x");
});

test("only a suppressed parent publication blocks the guide API", () => {
  assert.equal(guidePlacePublicationBlocks("suppressed"), true);
  assert.equal(guidePlacePublicationBlocks("public"), false);
  assert.equal(guidePlacePublicationBlocks("partial"), false);
  assert.equal(guidePlacePublicationBlocks(null), false);
  assert.equal(guidePlacePublicationBlocks(undefined), false);
});

test("public list nulls A coordinates when the parent place location mode is hidden", async () => {
  const spots = await listPublicGuideSpots(seed("hidden"), "plc_x");
  assert.deepEqual(spots.map((s) => s.spotNo), [1, 2]);
  for (const spot of spots) {
    assert.equal(spot.lat, null);
    assert.equal(spot.lng, null);
  }
  const serialized = JSON.stringify(spots);
  assert.ok(!serialized.includes("35.1"));
  assert.ok(!serialized.includes("137.1"));
});

test("public list nulls A coordinates when the parent place has no policy row", async () => {
  const spots = await listPublicGuideSpots(seed(null), "plc_x");
  const a = spots.find((s) => s.spotNo === 1);
  assert.equal(a?.lat, null);
  assert.equal(a?.lng, null);
});

test("unknown place returns an empty list", async () => {
  assert.deepEqual(await listPublicGuideSpots(seed(), "plc_none"), []);
});

test("guidePhotoSmallKey derives the width-800 derivative key", () => {
  assert.equal(guidePhotoSmallKey("guide/renri/s2/21-wooden-bench-under-tree.jpg"), "guide/renri/s2/w800/21-wooden-bench-under-tree.jpg");
  assert.equal(guidePhotoSmallKey("guide/other/photo.jpg"), "guide/other/w800/photo.jpg");
});

function stubBucket(present: Record<string, string>) {
  const requested: string[] = [];
  return {
    requested,
    async get(key: string) {
      requested.push(key);
      const body = present[key];
      return body === undefined ? null : { body, httpMetadata: { contentType: "image/jpeg" } };
    },
  };
}

test("guide photo delivery serves the w800 derivative when requested and present", async () => {
  const bucket = stubBucket({ "guide/renri/s2/w800/a.jpg": "small", "guide/renri/s2/a.jpg": "full" });
  const object = await resolveGuidePhotoObject(bucket as never, "guide/renri/s2/a.jpg", true);
  assert.equal((object as unknown as { body: string }).body, "small");
  assert.deepEqual(bucket.requested, ["guide/renri/s2/w800/a.jpg"]);
});

test("guide photo delivery does not fall back to the original when the w800 derivative is missing", async () => {
  const bucket = stubBucket({ "guide/renri/s2/a.jpg": "full" });
  const object = await resolveGuidePhotoObject(bucket as never, "guide/renri/s2/a.jpg", true);
  assert.equal(object, null);
  assert.deepEqual(bucket.requested, ["guide/renri/s2/w800/a.jpg"]);
});

test("guide photo delivery serves the original when no width is requested", async () => {
  const bucket = stubBucket({ "guide/renri/s2/a.jpg": "full" });
  const object = await resolveGuidePhotoObject(bucket as never, "guide/renri/s2/a.jpg", false);
  assert.equal((object as unknown as { body: string }).body, "full");
  assert.deepEqual(bucket.requested, ["guide/renri/s2/a.jpg"]);
});

test("guide spot location policy loader fails closed when the D1 policy read throws or is missing", async () => {
  const failingDb = {
    prepare() {
      throw new Error("d1_unavailable");
    },
  } as unknown as import("./core/env").Env["OBS_DB"];
  const failedModes = await loadGuideSpotLocationModes(failingDb, listGuideSpotPlaceIds());
  assert.equal(failedModes.size, 0);
  assert.deepEqual(
    listMapGuideSpotsForBbox({
      bbox: [137.55, 34.60, 137.88, 34.85],
      limit: 20,
      locationModes: failedModes,
    }).features,
    [],
  );

  const missingModes = await loadGuideSpotLocationModes(undefined as never, listGuideSpotPlaceIds());
  assert.equal(missingModes.size, 0);
  assert.deepEqual(
    listMapGuideSpotsForBbox({
      bbox: [137.55, 34.60, 137.88, 34.85],
      limit: 20,
      locationModes: missingModes,
    }).features,
    [],
  );
});
