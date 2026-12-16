import assert from "node:assert/strict";
import test from "node:test";
import { loadPlaceBoundaries } from "./placeBoundary";
import { handleMapPlacesBoundsApi } from "./zukanMapView";

const ring = [
  [137.733, 34.813],
  [137.734, 34.813],
  [137.734, 34.815],
  [137.733, 34.815],
  [137.733, 34.813],
];
const geometryJson = JSON.stringify({ type: "Polygon", coordinates: [ring] });

type BoundaryRow = {
  place_id: string;
  boundary_kind: string;
  boundary_geojson: string;
  source_type?: string | null;
  precision_kind?: string | null;
};

function boundaryDb(rows: BoundaryRow[], places: Array<Record<string, unknown>> = []) {
  return {
    prepare(query: string) {
      return {
        bind(..._args: unknown[]) {
          return {
            all: async () => {
              if (/FROM place_boundaries/.test(query)) {
                const excludeProvisional = /boundary_kind\s*<>\s*'provisional'/.test(query);
                return {
                  results: rows
                    .filter((row) => !excludeProvisional || row.boundary_kind !== "provisional")
                    .map((row) => ({
                      place_id: row.place_id,
                      boundary_geojson: row.boundary_geojson,
                      source_type: row.source_type ?? "owner_registered",
                      precision_kind: row.precision_kind ?? "approximate",
                    })),
                };
              }
              if (/FROM places p/i.test(query)) return { results: places };
              return { results: [] };
            },
            first: async () => null,
            run: async () => ({}),
          };
        },
      };
    },
  } as never;
}

test("provisional boundary is returned by default and excluded with excludeProvisional", async () => {
  const db = boundaryDb([{ place_id: "plc_prov", boundary_kind: "provisional", boundary_geojson: geometryJson }]);
  const all = await loadPlaceBoundaries(db, ["plc_prov"]);
  assert.equal(all.get("plc_prov")?.type, "Polygon");
  const filtered = await loadPlaceBoundaries(db, ["plc_prov"], { excludeProvisional: true });
  assert.equal(filtered.has("plc_prov"), false);
});

test("standard boundary is returned even with excludeProvisional", async () => {
  const db = boundaryDb([{ place_id: "plc_primary", boundary_kind: "primary", boundary_geojson: geometryJson }]);
  const filtered = await loadPlaceBoundaries(db, ["plc_primary"], { excludeProvisional: true });
  assert.equal(filtered.get("plc_primary")?.type, "Polygon");
});

test("map places API omits provisional boundaries", async () => {
  const place = { place_id: "plc_prov", name: "連理の木の下で", lat: 34.8144, lng: 137.7332, place_kind: "park" };
  const db = boundaryDb(
    [{ place_id: "plc_prov", boundary_kind: "provisional", boundary_geojson: geometryJson }],
    [place],
  );
  const res = await handleMapPlacesBoundsApi(
    new URL("https://x.test/api/v1/map/places?v2=1&minLat=34.8&maxLat=34.82&minLng=137.72&maxLng=137.74"),
    db,
  );
  const body = (await res.json()) as { places: Array<{ placeId: string; boundary?: { type: string } }> };
  const found = body.places.find((p) => p.placeId === "plc_prov");
  assert.ok(found, JSON.stringify(body));
  assert.equal(found.boundary, undefined);
});
