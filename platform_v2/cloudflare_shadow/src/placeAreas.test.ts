import assert from "node:assert/strict";
import test from "node:test";
import { readPlaceAreas, type PlaceAreasDb } from "./placeAreas";

type Row = Record<string, unknown>;

function fake(seed: { place?: Row | null; areas?: Row[]; fail?: "place" | "areas" | null }, sqls: string[] = []): PlaceAreasDb {
  return {
    prepare(sql: string) {
      sqls.push(sql);
      return {
        bind() {
          return {
            async all<T>() {
              if (sql.includes("FROM places")) {
                if (seed.fail === "place") throw new Error("no such table: places");
                return { results: (seed.place ? [seed.place] : []) as T[] };
              }
              if (sql.includes("FROM place_areas")) {
                if (seed.fail === "areas") throw new Error("no such table: place_areas");
                return { results: (seed.areas ?? []) as T[] };
              }
              return { results: [] as T[] };
            },
          };
        },
      };
    },
  };
}

test("reads the place name and active areas in seq order with active point counts", async () => {
  const sqls: string[] = [];
  const db = fake({
    place: { place_id: "plc_renri", canonical_name: "連理" },
    areas: [
      { area_id: "pla_1", name: "場所全体", kind: "whole_place", seq: 1, point_count: 2 },
      { area_id: "pla_2", name: "畑", kind: "other", seq: 2, point_count: 0 },
    ],
  }, sqls);
  assert.deepEqual(await readPlaceAreas({ db }, "plc_renri"), {
    placeId: "plc_renri",
    placeName: "連理",
    areas: [
      { areaId: "pla_1", name: "場所全体", kind: "whole_place", seq: 1, pointCount: 2 },
      { areaId: "pla_2", name: "畑", kind: "other", seq: 2, pointCount: 0 },
    ],
  });
  const areasSql = sqls.find((sql) => sql.includes("FROM place_areas"))!;
  assert.match(areasSql, /a\.status = 'active'/);
  assert.match(areasSql, /p\.status = 'active'/);
  assert.match(areasSql, /ORDER BY a\.seq ASC, a\.area_id ASC/);
});

test("missing place gives null, and a place with no areas gives an empty list", async () => {
  assert.equal(await readPlaceAreas({ db: fake({ place: null }) }, "plc_missing"), null);
  assert.deepEqual(await readPlaceAreas({ db: fake({ place: { place_id: "plc_x", canonical_name: "X" }, areas: [] }) }, "plc_x"), {
    placeId: "plc_x",
    placeName: "X",
    areas: [],
  });
});

test("DB errors fall back to null or an empty area list without throwing", async () => {
  assert.equal(await readPlaceAreas({ db: fake({ place: { place_id: "plc_x", canonical_name: "X" }, fail: "place" }) }, "plc_x"), null);
  assert.deepEqual(await readPlaceAreas({ db: fake({ place: { place_id: "plc_x", canonical_name: "X" }, fail: "areas" }) }, "plc_x"), {
    placeId: "plc_x",
    placeName: "X",
    areas: [],
  });
  assert.equal(await readPlaceAreas({ db: null }, "plc_x"), null);
});
