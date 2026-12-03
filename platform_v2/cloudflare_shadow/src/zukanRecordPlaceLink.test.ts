import assert from "node:assert/strict";
import test from "node:test";
import { resolveRecordPlaceLink } from "./zukanRecordPlaceLink";

function squareGeojson(west: number, south: number, east: number, north: number): string {
  return JSON.stringify({
    type: "Polygon",
    coordinates: [[
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ]],
  });
}

function fakeDb(coords: { lat: number; lng: number } | null, boundaries: Array<Record<string, unknown>>) {
  return {
    prepare: (sql: string) => ({
      bind: () => ({
        first: async <T,>() => (sql.includes("FROM observations") ? (coords ? { exact_lat: coords.lat, exact_lng: coords.lng } : null) : null) as T | null,
        all: async <T,>() => ({ results: (sql.includes("place_boundaries") ? boundaries : []) as T[] }),
      }),
    }),
  };
}

const POINT = { lat: 34.8146, lng: 137.7333 };

function boundaryRow(placeId: string, name: string, size: number, precision = "exact", confidence = 0.9) {
  return {
    place_id: placeId,
    boundary_geojson: squareGeojson(POINT.lng - size, POINT.lat - size, POINT.lng + size, POINT.lat + size),
    confidence,
    precision_kind: precision,
    bbox_west: POINT.lng - size,
    bbox_south: POINT.lat - size,
    bbox_east: POINT.lng + size,
    bbox_north: POINT.lat + size,
    canonical_name: name,
  };
}

test("resolveRecordPlaceLink returns the place whose shape holds the record", async () => {
  const link = await resolveRecordPlaceLink(
    fakeDb(POINT, [boundaryRow("plc_small", "連理の木の下で", 0.001)]),
    "record-1",
  );
  assert.deepEqual(link, { placeId: "plc_small", name: "連理の木の下で" });
});

test("resolveRecordPlaceLink picks the smaller shape when shapes overlap", async () => {
  const link = await resolveRecordPlaceLink(
    fakeDb(POINT, [
      boundaryRow("plc_big", "都田町", 0.05),
      boundaryRow("plc_small", "連理の木の下で", 0.001),
    ]),
    "record-1",
  );
  assert.equal(link?.placeId, "plc_small");
});

test("resolveRecordPlaceLink returns null when only an approximate shape matches", async () => {
  const link = await resolveRecordPlaceLink(
    fakeDb(POINT, [boundaryRow("plc_approx", "みなと通り", 0.001, "approximate")]),
    "record-1",
  );
  assert.equal(link, null);
});

test("resolveRecordPlaceLink returns null without coordinates or boundaries", async () => {
  assert.equal(
    await resolveRecordPlaceLink(fakeDb(POINT, []), "record-1"),
    null,
  );
  assert.equal(
    await resolveRecordPlaceLink(fakeDb(null, [boundaryRow("plc_small", "連理の木の下で", 0.001)]), "record-1"),
    null,
  );
});
