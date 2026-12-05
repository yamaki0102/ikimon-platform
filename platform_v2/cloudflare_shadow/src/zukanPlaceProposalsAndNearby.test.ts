import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import {
  handleCreatePlaceProposal,
  handlePlaceNearbyApi,
  handlePlaceProposeOrNearbyRoute,
  loadNearbyPlacesForPlace,
} from "./zukanPlaceProposalsAndNearby";

type NearbyRow = {
  place_id: string;
  canonical_name: string;
  locality_label: string | null;
  bbox_west: number | null;
  bbox_east: number | null;
  bbox_south: number | null;
  bbox_north: number | null;
};

type TargetBbox = Pick<NearbyRow, "bbox_west" | "bbox_east" | "bbox_south" | "bbox_north">;

const SANARU_BBOX: TargetBbox = {
  bbox_west: 137.68,
  bbox_east: 137.70,
  bbox_south: 34.70,
  bbox_north: 34.72,
};

function placeRow(placeId: string, lat: number, lng: number): NearbyRow {
  return {
    place_id: placeId,
    canonical_name: placeId,
    locality_label: "浜松市",
    bbox_west: lng - 0.001,
    bbox_east: lng + 0.001,
    bbox_south: lat - 0.001,
    bbox_north: lat + 0.001,
  };
}

function noBboxRow(placeId: string): NearbyRow {
  return {
    place_id: placeId,
    canonical_name: placeId,
    locality_label: null,
    bbox_west: null,
    bbox_east: null,
    bbox_south: null,
    bbox_north: null,
  };
}

// Emulates the SQL side faithfully enough for the ranking contract: if the
// module applies LIMIT before distances are known, rows are dropped here too.
function makeNearbyDb(options: { targetBbox: TargetBbox | null; others: NearbyRow[] }) {
  return {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes("place_boundaries")) return options.targetBbox;
              return {
                place_id: "place_target",
                canonical_name: "佐鳴湖公園",
                public_profile_status: "published",
              };
            },
            async all() {
              const limit = /\bLIMIT\s+(\d+)/i.exec(sql);
              const results = limit ? options.others.slice(0, Number(limit[1])) : options.others;
              return { results };
            },
          };
        },
      };
    },
  };
}

test("POST /api/v1/places/:id/proposals enforces 401 and ignores client proposer/status", async () => {
  const unauthRes = await worker.fetch(
    new Request("https://shadow.test/api/v1/places/place_1/proposals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field: "public_summary", proposedValue: "新しい紹介文" }),
    }),
    {} as any
  );
  assert.equal(unauthRes.status, 401);

  const r2Store = new Map<string, string>();
  const fakeEnv = {
    OBS_DB: {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                return {
                  place_id: "place_1",
                  canonical_name: "佐鳴湖公園",
                  public_profile_status: "published",
                };
              },
            };
          },
        };
      },
    },
    ASSET_BUCKET: {
      async get(key: string) {
        const val = r2Store.get(key);
        return val ? { body: new Response(val).body } : null;
      },
      async put(key: string, val: string) {
        r2Store.set(key, val);
      },
    },
  };

  const okRes = await handleCreatePlaceProposal(
    "place_1",
    new Request("https://shadow.test/api/v1/places/place_1/proposals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        proposerUserId: "spoofed",
        status: "approved",
        field: "public_summary",
        proposedValue: "新しい紹介文です",
        reason: "案内板を確認",
      }),
    }),
    { userId: "user_1", banned: false },
    fakeEnv as any
  );
  assert.equal(okRes.status, 201);
  const body = (await okRes.json()) as {
    ok: boolean;
    proposal: { proposerUserId: string; status: string };
  };
  assert.equal(body.ok, true);
  assert.equal(body.proposal.proposerUserId, "user_1");
  assert.equal(body.proposal.status, "pending");
});

test("GET /api/v1/places/:id/nearby and E9/E10 pages work for public places", async () => {
  const fakeDb = {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes("place_boundaries")) {
                return { bbox_west: 137.68, bbox_east: 137.70, bbox_south: 34.70, bbox_north: 34.72 };
              }
              return {
                place_id: "place_sanaru",
                canonical_name: "佐鳴湖公園",
                public_profile_status: "published",
              };
            },
            async all() {
              return {
                results: [
                  {
                    place_id: "place_hamamatsu",
                    canonical_name: "浜松城公園",
                    locality_label: "浜松市",
                    bbox_west: 137.72,
                    bbox_east: 137.73,
                    bbox_south: 34.71,
                    bbox_north: 34.72,
                  },
                ],
              };
            },
          };
        },
      };
    },
  };

  const nearbyApi = await handlePlaceNearbyApi("place_sanaru", fakeDb as any);
  assert.equal(nearbyApi.status, 200);
  const body = (await nearbyApi.json()) as { ok: boolean; places: Array<{ placeId: string; distanceKm?: number }> };
  assert.equal(body.ok, true);
  assert.equal(body.places[0]?.placeId, "place_hamamatsu");
  assert.equal(typeof body.places[0]?.distanceKm, "number");

  const proposePage = await handlePlaceProposeOrNearbyRoute(
    "place_sanaru",
    "propose",
    "ja",
    { userId: "user_1", displayName: "テスター", banned: false },
    fakeDb as any
  );
  assert.equal(proposePage.status, 200);
  assert.match(await proposePage.text(), /data-place-propose="e9"/);

  const nearbyPage = await handlePlaceProposeOrNearbyRoute(
    "place_sanaru",
    "nearby",
    "ja",
    null,
    fakeDb as any
  );
  assert.equal(nearbyPage.status, 200);
  const nearbyHtml = await nearbyPage.text();
  assert.match(nearbyHtml, /data-place-nearby="e10"/);
  assert.match(nearbyHtml, /浜松城公園/);
});

test("nearby ranks by distance before taking the top 12, even past row 30", async () => {
  const farRows = Array.from({ length: 30 }, (_, i) => placeRow(`place_far_${i}`, 35.2 + i * 0.01, 138.2));
  const nearest = placeRow("place_nearest", 34.7105, 137.6905);
  const db = makeNearbyDb({ targetBbox: SANARU_BBOX, others: [...farRows, nearest] });

  const result = await loadNearbyPlacesForPlace("place_target", db as any);
  assert.ok(result);
  assert.equal(result.places.length, 12);
  assert.equal(result.places[0]?.placeId, "place_nearest");

  const distances = result.places.map((place) => place.distanceKm);
  assert.ok(distances.every((distance) => typeof distance === "number"));
  for (let i = 1; i < distances.length; i += 1) {
    assert.ok(distances[i - 1]! <= distances[i]!);
  }
});

test("nearby keeps places without a bbox at the end without a distance", async () => {
  const db = makeNearbyDb({
    targetBbox: SANARU_BBOX,
    others: [
      placeRow("place_far", 34.9, 137.9),
      noBboxRow("place_no_bbox_1"),
      placeRow("place_close", 34.712, 137.692),
      noBboxRow("place_no_bbox_2"),
    ],
  });

  const result = await loadNearbyPlacesForPlace("place_target", db as any);
  assert.ok(result);
  assert.deepEqual(
    result.places.map((place) => place.placeId),
    ["place_close", "place_far", "place_no_bbox_1", "place_no_bbox_2"]
  );
  assert.equal(result.places[2]?.distanceKm, undefined);
  assert.equal(result.places[3]?.distanceKm, undefined);
});

test("nearby without a target center keeps the incoming order and first 12", async () => {
  const rows = Array.from({ length: 15 }, (_, i) => placeRow(`place_${i}`, 34.8 + i * 0.01, 137.8));
  const db = makeNearbyDb({ targetBbox: null, others: rows });

  const result = await loadNearbyPlacesForPlace("place_target", db as any);
  assert.ok(result);
  assert.equal(result.places.length, 12);
  assert.deepEqual(
    result.places.map((place) => place.placeId),
    rows.slice(0, 12).map((row) => row.place_id)
  );
  assert.ok(result.places.every((place) => place.distanceKm === undefined));
});
