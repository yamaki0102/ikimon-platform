import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import {
  aggregatePlaceSeasons,
  handlePlaceAboutOrSeasonsRoute,
  handlePlaceSeasonsApi,
  type SeasonKey,
} from "./zukanPlaceAboutAndSeasons";
import { countPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";

const PLACE_ID = "place_sanaru";
const CURRENT_YEAR = new Date().getUTCFullYear();
const GEOMETRY = {
  type: "Polygon",
  coordinates: [[
    [138.376, 34.966],
    [138.385, 34.966],
    [138.385, 34.975],
    [138.376, 34.975],
    [138.376, 34.966],
  ]],
};

type FixtureData = {
  place: Record<string, unknown> | null;
  boundary: Record<string, unknown> | null;
  snapshots?: Array<Record<string, unknown>>;
  visits?: Array<Record<string, unknown>>;
  excludedRecordIds?: string[];
};

class PlaceFixtureDb {
  constructor(private readonly data: FixtureData) {}

  prepare(query: string) {
    const data = this.data;
    let values: unknown[] = [];
    return {
      bind(...next: unknown[]) {
        values = next;
        return this;
      },
      async first<T>(): Promise<T | null> {
        if (query.includes("FROM place_boundaries")) return (data.boundary ?? null) as T | null;
        if (query.includes("FROM places")) return (data.place ?? null) as T | null;
        return null;
      },
      async all<T>(): Promise<{ results: T[] }> {
        if (query.includes("public_map_snapshot_records_v1")) {
          return { results: (data.snapshots ?? []) as T[] };
        }
        if (query.includes("SELECT DISTINCT m.record_id")) {
          return {
            results: (data.excludedRecordIds ?? []).map((record_id) => ({ record_id })) as T[],
          };
        }
        if (query.includes("FROM record_place_memberships m")) {
          return { results: [] as T[] };
        }
        if (query.includes("FROM production_import_visits v")) {
          return { results: (data.visits ?? []) as T[] };
        }
        if (query.includes("FROM observations o")) {
          return { results: [] as T[] };
        }
        if (query.includes("asset_ledger")) {
          return { results: [] as T[] };
        }
        if (query.includes("record_theme_assertions")) {
          return { results: [] as T[] };
        }
        if (query.includes("FROM place_aliases")) {
          return { results: [] as T[] };
        }
        if (query.includes("FROM place_source_references")) {
          return { results: [] as T[] };
        }
        if (query.includes("FROM place_facilities")) {
          return { results: [] as T[] };
        }
        if (query.includes("FROM place_content_items")) {
          return { results: [] as T[] };
        }
        throw new Error(`Unhandled all query: ${query} (${values.length} bindings)`);
      },
    };
  }
}

function publicPlaceFixtures(): FixtureData {
  const year = CURRENT_YEAR;
  const snap = (visitId: string, observedAt: string, occurrence = "0") => ({
    occurrence_id: `occ:${visitId}:${occurrence}`,
    visit_id: visitId,
    observed_at: observedAt,
    taxon_group: "plant",
    display_name: visitId,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "34.97,138.38",
    asset_count: 0,
  });
  const visit = (visitId: string, extra: Record<string, unknown> = {}) => ({
    visit_id: visitId,
    place_id: null,
    user_id: `user-${visitId}`,
    exact_lat: 34.97,
    exact_lng: 138.38,
    public_visibility: "public",
    ...extra,
  });

  return {
    place: {
      place_id: PLACE_ID,
      canonical_name: "佐鳴湖公園",
      locality_label: "浜松市",
      place_kind: "park",
      public_summary: "水辺と森の公園です。",
      public_profile_status: "published",
      verification_status: "verified",
      official_status: "official",
      recording_policy: "allowed",
      public_location_mode: "place",
      contribution_cta_mode: "record",
      official_rule_url: null,
      policy_verification_status: "verified",
    },
    boundary: {
      boundary_geojson: JSON.stringify(GEOMETRY),
      confidence: 0.9,
      precision_kind: "exact",
      bbox_west: 138.376,
      bbox_south: 34.966,
      bbox_east: 138.385,
      bbox_north: 34.975,
    },
    snapshots: [
      snap("r-spring-this", `${year}-04-10T09:00:00.000Z`),
      snap("r-spring-this", `${year}-04-10T09:00:00.000Z`, "1"),
      snap("r-summer-this", `${year}-07-15T09:00:00.000Z`),
      snap("r-winter-this", `${year}-02-10T09:00:00.000Z`),
      snap("r-autumn-last", `${year - 1}-10-05T09:00:00.000Z`),
      snap("r-winter-last", `${year - 1}-12-20T09:00:00.000Z`),
      snap("r-private", `${year}-08-01T09:00:00.000Z`),
      snap("r-outside", `${year}-08-02T09:00:00.000Z`),
      snap("r-excluded", `${year}-08-03T09:00:00.000Z`),
    ],
    visits: [
      visit("r-spring-this"),
      visit("r-summer-this"),
      visit("r-winter-this"),
      visit("r-autumn-last"),
      visit("r-winter-last"),
      visit("r-private", { public_visibility: "private" }),
      visit("r-outside", { exact_lat: 35, exact_lng: 138.5 }),
      visit("r-excluded"),
    ],
    excludedRecordIds: ["r-excluded"],
  };
}

function privatePlaceFixtures(): FixtureData {
  const fixtures = publicPlaceFixtures();
  return {
    ...fixtures,
    place: { ...(fixtures.place ?? {}), public_profile_status: "private" },
  };
}

const season = (
  summary: { seasons: Array<{ key: SeasonKey; thisYearCount: number; lastYearCount: number }> },
  key: SeasonKey
) => summary.seasons.find((bucket) => bucket.key === key);

test("aggregatePlaceSeasons keeps the four season month ranges and the this/last year split", () => {
  const summary = aggregatePlaceSeasons(
    [
      { observed_at: "2026-03-01T00:00:00Z" },
      { observed_at: "2026-05-31T00:00:00Z" },
      { observed_at: "2026-06-01T00:00:00Z" },
      { observed_at: "2026-08-31T00:00:00Z" },
      { observed_at: "2026-09-01T00:00:00Z" },
      { observed_at: "2026-11-30T00:00:00Z" },
      { observed_at: "2026-01-31T00:00:00Z" },
      { observed_at: "2026-12-01T00:00:00Z" },
      { observed_at: "2025-04-12T00:00:00Z" },
      { observed_at: "2025-06-12T00:00:00Z" },
      { observed_at: "2025-10-03T00:00:00Z" },
      { observed_at: "2025-12-31T00:00:00Z" },
      { observed_at: "2024-07-01T00:00:00Z" },
    ],
    2026
  );

  assert.equal(summary.thisYear, 2026);
  assert.equal(summary.lastYear, 2025);
  assert.equal(season(summary, "spring")?.thisYearCount, 2);
  assert.equal(season(summary, "summer")?.thisYearCount, 2);
  assert.equal(season(summary, "autumn")?.thisYearCount, 2);
  assert.equal(season(summary, "winter")?.thisYearCount, 2);
  assert.equal(season(summary, "spring")?.lastYearCount, 1);
  assert.equal(season(summary, "summer")?.lastYearCount, 1);
  assert.equal(season(summary, "autumn")?.lastYearCount, 1);
  assert.equal(season(summary, "winter")?.lastYearCount, 1);
});

test("E6 record facts and E7 seasons count the same public record set as the place body", async () => {
  const db = new PlaceFixtureDb(publicPlaceFixtures());
  const counts = await countPlacePublicRecordsAndPhotos(db, PLACE_ID);
  assert.equal(counts.records, 5);

  const apiRes = await handlePlaceSeasonsApi(PLACE_ID, db, CURRENT_YEAR);
  assert.equal(apiRes.status, 200);
  const body = (await apiRes.json()) as {
    thisYear: number;
    lastYear: number;
    seasons: Array<{ key: SeasonKey; thisYearCount: number; lastYearCount: number }>;
  };
  const total = body.seasons.reduce((sum, bucket) => sum + bucket.thisYearCount + bucket.lastYearCount, 0);
  assert.equal(total, counts.records);
  assert.equal(body.thisYear, CURRENT_YEAR);
  assert.equal(body.lastYear, CURRENT_YEAR - 1);
  assert.equal(season(body, "spring")?.thisYearCount, 1);
  assert.equal(season(body, "summer")?.thisYearCount, 1);
  assert.equal(season(body, "autumn")?.thisYearCount, 0);
  assert.equal(season(body, "winter")?.thisYearCount, 1);
  assert.equal(season(body, "spring")?.lastYearCount, 0);
  assert.equal(season(body, "summer")?.lastYearCount, 0);
  assert.equal(season(body, "autumn")?.lastYearCount, 1);
  assert.equal(season(body, "winter")?.lastYearCount, 1);

  const aboutPage = await handlePlaceAboutOrSeasonsRoute(PLACE_ID, "about", "ja", null, db);
  assert.equal(aboutPage.status, 200);
  const aboutHtml = await aboutPage.text();
  assert.match(aboutHtml, /data-place-about="e6"/);
  assert.ok(aboutHtml.includes("<dt>所在地</dt><dd>浜松市</dd>"));
  assert.ok(aboutHtml.includes(`<dt>記録</dt><dd>${counts.records}件（${CURRENT_YEAR - 1}年から）</dd>`));

  const seasonsPage = await handlePlaceAboutOrSeasonsRoute(PLACE_ID, "seasons", "ja", null, db);
  assert.equal(seasonsPage.status, 200);
  const seasonsHtml = await seasonsPage.text();
  assert.match(seasonsHtml, /data-place-seasons="e7"/);
  assert.ok(seasonsHtml.includes(`${CURRENT_YEAR - 1}年と${CURRENT_YEAR}年を見比べる`));
});

test("records excluded by the place body do not appear in season counts", async () => {
  const db = new PlaceFixtureDb(publicPlaceFixtures());
  const counts = await countPlacePublicRecordsAndPhotos(db, PLACE_ID);
  assert.equal(counts.records, 5);

  const apiRes = await handlePlaceSeasonsApi(PLACE_ID, db, CURRENT_YEAR);
  const body = (await apiRes.json()) as {
    seasons: Array<{ key: SeasonKey; thisYearCount: number; lastYearCount: number }>;
  };
  const total = body.seasons.reduce((sum, bucket) => sum + bucket.thisYearCount + bucket.lastYearCount, 0);
  assert.equal(total, counts.records);
  assert.equal(season(body, "summer")?.thisYearCount, 1);
});

test("GET /api/v1/places/:id/seasons returns 404 for missing and private places", async () => {
  const missing = await worker.fetch(
    new Request("https://shadow.test/api/v1/places/missing_place/seasons"),
    { OBS_DB: new PlaceFixtureDb({ place: null, boundary: null }) } as any
  );
  assert.equal(missing.status, 404);

  const privateDb = new PlaceFixtureDb(privatePlaceFixtures());
  const privateRes = await worker.fetch(
    new Request(`https://shadow.test/api/v1/places/${PLACE_ID}/seasons`),
    { OBS_DB: privateDb } as any
  );
  assert.equal(privateRes.status, 404);

  const privatePage = await handlePlaceAboutOrSeasonsRoute(PLACE_ID, "seasons", "ja", null, privateDb);
  assert.equal(privatePage.status, 404);
});
