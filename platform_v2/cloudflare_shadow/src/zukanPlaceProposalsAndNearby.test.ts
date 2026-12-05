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

test("E10 nearby list leads with the place itself and shows record counts only when the count is known", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, locality_label TEXT, public_profile_status TEXT NOT NULL, superseded_by_place_id TEXT);
    CREATE TABLE place_boundaries (place_id TEXT, bbox_west REAL, bbox_east REAL, bbox_south REAL, bbox_north REAL, is_primary INTEGER, valid_to TEXT, superseded_by_boundary_id TEXT, boundary_geojson TEXT);
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, public_precision TEXT, membership_state TEXT, removed_at TEXT);
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY, observed_at TEXT, public_visibility TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
  `);
  const insPlace = sqlite.prepare("INSERT INTO places VALUES (?,?,?,?,NULL)");
  insPlace.run("place_target", "佐鳴湖公園", "浜松市", "published");
  insPlace.run("place_other", "弁天島海浜公園", "浜松市", "published");
  const insBbox = sqlite.prepare("INSERT INTO place_boundaries VALUES (?,?,?,?,?,1,NULL,NULL,NULL)");
  insBbox.run("place_target", 137.68, 137.70, 34.70, 34.72);
  insBbox.run("place_other", 137.60, 137.62, 34.68, 34.70);
  for (const n of [1, 2, 3]) {
    sqlite.prepare("INSERT INTO record_place_memberships VALUES (?,?,?,?,NULL)").run(`rec${n}`, "place_other", "place", "confirmed");
    sqlite.prepare("INSERT INTO production_import_visits VALUES (?,?,?)").run(`rec${n}`, `2026-11-0${n}T00:00:00Z`, "public");
    sqlite.prepare("INSERT INTO observation_data_rights VALUES (?,?,?)").run(`rec${n}`, "active", "public_summary");
  }
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
        async run() { sqlite.prepare(query).run(...(values as never[])); return { success: true }; },
      };
      return stmt;
    },
  };

  const data = await loadNearbyPlacesForPlace("place_target", db as never);
  assert.ok(data);
  assert.equal(data.self.placeId, "place_target");
  assert.equal(data.self.recordCount, undefined);
  assert.equal(data.places.length, 1);
  assert.equal(data.places[0]?.recordCount, 3);

  const apiRes = await handlePlaceNearbyApi("place_target", db as never);
  const apiBody = (await apiRes.json()) as { self?: { placeId?: string }; places?: Array<{ recordCount?: number }> };
  assert.equal(apiBody.self?.placeId, "place_target");
  assert.equal(apiBody.places?.[0]?.recordCount, 3);

  const pageRes = await handlePlaceProposeOrNearbyRoute("place_target", "nearby", "ja", null, db as never);
  const html = await pageRes.text();
  assert.match(html, /いまいる場所/);
  assert.match(html, /記録 3件/);
  assert.doesNotMatch(html, /記録 0件/);
  const selfAt = html.indexOf("いまいる場所");
  const otherAt = html.indexOf("弁天島海浜公園");
  assert.ok(selfAt >= 0 && otherAt > selfAt);
});
