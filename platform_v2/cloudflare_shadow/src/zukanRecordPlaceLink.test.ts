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

test("resolveRecordPlaceLink matches an approximate shape the same way the place page body does", async () => {
  const link = await resolveRecordPlaceLink(
    fakeDb(POINT, [boundaryRow("plc_approx", "みなと通り", 0.001, "approximate")]),
    "record-1",
  );
  assert.equal(link?.placeId, "plc_approx");
});

test("resolveRecordPlaceLink still resolves a boundary whose stored bbox is missing", async () => {
  const row: Record<string, unknown> = {
    ...boundaryRow("plc_nobbox", "連理の木の下で", 0.001),
    bbox_west: null,
    bbox_south: null,
    bbox_east: null,
    bbox_north: null,
  };
  const link = await resolveRecordPlaceLink(fakeDb(POINT, [row]), "record-1");
  assert.deepEqual(link, { placeId: "plc_nobbox", name: "連理の木の下で" });
});

test("resolveRecordPlaceLink follows the place page body's near-boundary inclusion", async () => {
  const row = boundaryRow("plc_small", "連理の木の下で", 0.001);
  const nearPoint = { lat: POINT.lat + 0.001 + 0.00018, lng: POINT.lng };
  const near = await resolveRecordPlaceLink(fakeDb(nearPoint, [row]), "record-1");
  assert.equal(near?.placeId, "plc_small");
  const farPoint = { lat: POINT.lat + 0.001 + 0.0009, lng: POINT.lng };
  const far = await resolveRecordPlaceLink(fakeDb(farPoint, [row]), "record-1");
  assert.equal(far, null);
});

test("resolveRecordPlaceLink uses one boundary per place, the first one returned", async () => {
  const far = boundaryRow("plc_dup", "都田町", 0.05);
  far.boundary_geojson = squareGeojson(POINT.lng + 1, POINT.lat + 1, POINT.lng + 1.01, POINT.lat + 1.01);
  far.bbox_west = POINT.lng + 1;
  far.bbox_south = POINT.lat + 1;
  far.bbox_east = POINT.lng + 1.01;
  far.bbox_north = POINT.lat + 1.01;
  const link = await resolveRecordPlaceLink(
    fakeDb(POINT, [far, boundaryRow("plc_dup", "都田町", 0.001)]),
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
