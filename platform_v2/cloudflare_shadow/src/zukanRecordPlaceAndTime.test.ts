import { recordPageScriptAsset } from "./recordPageScriptAsset";
import assert from "node:assert/strict";
import test from "node:test";
import worker, { renderCloudflareRecordHtml } from "./index";
import {
  ZUKAN_RECORD_PLACE_TIME_STYLES,
  handleCreateRecordPlace,
  handleSearchNearbyRecordPlaces,
  renderRecordPlaceAndTimeHtml,
} from "./zukanRecordPlaceAndTime";
import { countPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";

test("zukanRecordPlaceAndTime renders C4 nearby places, C5 new place, and C6 datetime editor", () => {
  const html = renderRecordPlaceAndTimeHtml({
    lang: "ja",
    initialPlaceId: "place_park_1",
    defaultObservedAtLocal: "2026-11-25T14:00",
  });
  assert.match(html, /data-record-place-time="c4-c5-c6"/);
  assert.match(html, /id="record-find-nearby-places"/);
  assert.match(html, /id="record-new-place-name"/);
  assert.match(html, /id="record-create-place-btn"/);
  assert.match(html, /type="datetime-local"[^>]*id="record-observed-at"/);
  assert.match(html, /日時を直すと、その日付の記録の束に並び直されます。/);
  assert.match(ZUKAN_RECORD_PLACE_TIME_STYLES, /min-height:\s*44px/);
  assert.match(ZUKAN_RECORD_PLACE_TIME_STYLES, /prefers-reduced-motion:\s*reduce/);
});

test("new place renders six localized kind chips with only Other selected", () => {
  const kinds = ["park", "wetland", "forest", "river", "coast", "other_named_area"];
  const labels = {
    ja: ["公園", "湿地", "森・林", "川", "海辺", "その他"],
    en: ["Park", "Wetland", "Forest", "River", "Coast", "Other"],
  };

  for (const lang of ["ja", "en"] as const) {
    const html = renderRecordPlaceAndTimeHtml({
      lang,
      initialPlaceId: "",
      defaultObservedAtLocal: "",
    });
    const chips = [...html.matchAll(/<button type="button"[^>]*data-place-kind="([^"]+)" aria-pressed="(true|false)">([^<]+)<\/button>/g)];
    assert.deepEqual(chips.map(([, kind]) => kind), kinds);
    assert.deepEqual(chips.map(([, , pressed]) => pressed), ["false", "false", "false", "false", "false", "true"]);
    assert.deepEqual(chips.map(([, , , label]) => label), labels[lang]);
  }
});

test("record page script includes the selected kind in the place creation JSON", () => {
  const script = recordPageScriptAsset().content.toString("utf8");
  assert.match(script, /let placeKind = defaultPlaceKind/);
  assert.match(script, /const defaultPlaceKind = "other_named_area"/);
  assert.match(script, /fetch\("\/api\/v1\/record\/places", \{\s*method: "POST",[\s\S]*?body: JSON\.stringify\(\{[^}]*\bplaceKind\s*\}/);
  assert.match(script, /if \(resp\.ok && data && data\.place\) \{[^}]*selectPlaceKind\(defaultPlaceKind\)/);
});

test("GET /api/v1/record/places/nearby and POST /api/v1/record/places require auth (401)", async () => {
  const nearbyRes = await worker.fetch(
    new Request("https://shadow.test/api/v1/record/places/nearby?lat=35.0&lng=139.0"),
    {} as any
  );
  assert.equal(nearbyRes.status, 401);

  const createRes = await worker.fetch(
    new Request("https://shadow.test/api/v1/record/places", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "裏庭の池" }),
    }),
    {} as any
  );
  assert.equal(createRes.status, 401);
});

test("handleCreateRecordPlace ignores client-supplied id/visibility/officialStatus and validates name", async () => {
  const inserted: any[] = [];
  const fakeDb = {
    prepare(_sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              inserted.push(args);
              return { success: true };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };

  const badRes = await handleCreateRecordPlace(
    new Request("https://shadow.test/api/v1/record/places", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    }),
    "user_1",
    fakeDb as any
  );
  assert.equal(badRes.status, 400);

  const okRes = await handleCreateRecordPlace(
    new Request("https://shadow.test/api/v1/record/places", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        placeId: "evil_id",
        public_profile_status: "public",
        official_status: "official",
        name: "テスト観察池",
        localityLabel: "静岡県浜松市",
      }),
    }),
    "user_1",
    fakeDb as any
  );
  assert.equal(okRes.status, 201);
  const body = (await okRes.json()) as { ok: boolean; place: { placeId: string; name: string } };
  assert.equal(body.ok, true);
  assert.match(body.place.placeId, /^place_user_/);
  assert.notEqual(body.place.placeId, "evil_id");
  assert.equal(body.place.name, "テスト観察池");
  assert.equal(inserted.length, 1);
  assert.match(String(inserted[0][5]), /"createdBy":"user_1"/);
});

type PlaceTimeFixture = {
  nearby: Array<Record<string, unknown>>;
  registeredPlaces?: Record<string, Record<string, unknown>>;
  boundaries?: Record<string, Record<string, unknown>>;
  snapshots?: Array<Record<string, unknown>>;
  visits?: Array<Record<string, unknown>>;
  memberships?: Array<Record<string, unknown>>;
  excludedRecordIds?: string[];
  registeredLookupLog?: string[];
};

// Minimal D1 stand-in: dispatch on the query the production readers issue and feed the
// fixture rows through the real place-atlas record set assembly.
function createPlaceTimeDb(fixture: PlaceTimeFixture) {
  return {
    prepare(sql: string) {
      let values: unknown[] = [];
      return {
        bind(...bound: unknown[]) {
          values = bound;
          if (sql.includes("p.public_profile_status = 'published'")) {
            fixture.registeredLookupLog?.push(String(bound[0] ?? ""));
          }
          return this;
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          if (sql.includes("p.public_profile_status = 'published'")) {
            return (fixture.registeredPlaces?.[String(values[0] ?? "")] ?? null) as T | null;
          }
          if (sql.includes("FROM place_boundaries")) {
            return (fixture.boundaries?.[String(values[0] ?? "")] ?? null) as T | null;
          }
          throw new Error(`Unhandled first query: ${sql}`);
        },
        async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
          if (sql.includes("canonical_name_normalized LIKE")) {
            return { results: fixture.nearby as T[] };
          }
          if (sql.includes("public_map_snapshot_records_v1")) {
            return { results: (fixture.snapshots ?? []) as T[] };
          }
          if (sql.includes("SELECT DISTINCT m.record_id")) {
            return {
              results: (fixture.excludedRecordIds ?? []).map((record_id) => ({ record_id })) as T[],
            };
          }
          if (sql.includes("FROM record_place_memberships m")) {
            return { results: (fixture.memberships ?? []) as T[] };
          }
          if (sql.includes("FROM production_import_visits v")) {
            const requested = new Set(values.map(String));
            return {
              results: (fixture.visits ?? []).filter(
                (row) =>
                  requested.has(String(row.visit_id)) &&
                  String(row.public_visibility ?? "") === "public",
              ) as T[],
            };
          }
          if (sql.includes("FROM observations")) return { results: [] as T[] };
          if (sql.includes("asset_ledger") || sql.includes("record_theme_assertions")) {
            return { results: [] as T[] };
          }
          if (
            sql.includes("FROM place_aliases") ||
            sql.includes("FROM place_source_references") ||
            sql.includes("FROM place_facilities") ||
            sql.includes("FROM place_content_items")
          ) {
            return { results: [] as T[] };
          }
          throw new Error(`Unhandled all query: ${sql}`);
        },
        async run() {
          return { success: true };
        },
      };
    },
  };
}

const RECORDED_PLACE_ID = "place_sakonuma";

function nearbyPlaceRow(placeId: string, name: string, placeKind = "park") {
  return {
    place_id: placeId,
    canonical_name: name,
    locality_label: "浜松市",
    place_kind: placeKind,
    bbox_west: null,
    bbox_east: null,
    bbox_south: null,
    bbox_north: null,
  };
}

function snapshotRow(occurrenceId: string, visitId: string, observedAt: string, displayName: string) {
  return {
    occurrence_id: occurrenceId,
    visit_id: visitId,
    observed_at: observedAt,
    taxon_group: "bird",
    display_name: displayName,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "34.97,138.38",
    asset_count: 0,
  };
}

function visitRow(visitId: string, lat: number, lng: number, visibility = "public") {
  return {
    visit_id: visitId,
    place_id: null,
    user_id: `user-${visitId}`,
    exact_lat: lat,
    exact_lng: lng,
    public_visibility: visibility,
  };
}

function recordedPlaceFixture() {
  return {
    registeredPlaces: {
      [RECORDED_PLACE_ID]: {
        place_id: RECORDED_PLACE_ID,
        canonical_name: "佐鳴湖公園",
        locality_label: "浜松市",
        place_kind: "park",
        verification_status: "verified",
        official_status: "official",
        public_summary: "湖のまわりを歩ける公園です。",
        recording_policy: "allowed",
        public_location_mode: "place",
        contribution_cta_mode: "record",
        official_rule_url: null,
        policy_verification_status: "verified",
      },
    },
    boundaries: {
      [RECORDED_PLACE_ID]: {
        boundary_geojson: JSON.stringify({
          type: "Polygon",
          coordinates: [[
            [138.376, 34.966],
            [138.385, 34.966],
            [138.385, 34.975],
            [138.376, 34.975],
            [138.376, 34.966],
          ]],
        }),
        confidence: 0.9,
        precision_kind: "exact",
        bbox_west: 138.376,
        bbox_south: 34.966,
        bbox_east: 138.385,
        bbox_north: 34.975,
      },
    },
    snapshots: [
      // Public record inside the place shape (two occurrences, one visit).
      snapshotRow("occ_in_1", "visit_in", "2026-07-20T10:00:00.000Z", "スズメ"),
      snapshotRow("occ_in_2", "visit_in", "2026-07-20T10:00:00.000Z", "アゲハ"),
      // Public record outside the place shape.
      snapshotRow("occ_out_1", "visit_out", "2026-07-21T10:00:00.000Z", "形の外"),
      // Record inside the shape but not public.
      snapshotRow("occ_private_1", "visit_private", "2026-07-22T10:00:00.000Z", "非公開"),
    ],
    visits: [
      visitRow("visit_in", 34.9702, 138.3805),
      visitRow("visit_out", 34.99, 138.4),
      visitRow("visit_private", 34.9703, 138.3806, "private"),
      visitRow("visit_member", 34.99, 138.4),
      visitRow("visit_excluded", 34.9702, 138.3805),
    ],
    memberships: [
      snapshotRow("occ_member_1", "visit_member", "2026-07-23T10:00:00.000Z", "所属で入る記録"),
      snapshotRow("occ_excluded_1", "visit_excluded", "2026-07-24T10:00:00.000Z", "除外される所属"),
    ],
    excludedRecordIds: ["visit_excluded"],
  };
}

test("handleSearchNearbyRecordPlaces validates coordinates and returns matching places", async () => {
  const fakeDb = createPlaceTimeDb({
    nearby: [
      {
        place_id: "place_1",
        canonical_name: "佐鳴湖公園",
        locality_label: "浜松市",
        place_kind: "park",
        bbox_west: 137.68,
        bbox_east: 137.70,
        bbox_south: 34.70,
        bbox_north: 34.72,
      },
    ],
  });

  const badLat = await handleSearchNearbyRecordPlaces(
    new URL("https://shadow.test/api/v1/record/places/nearby?lat=999&lng=137.7"),
    fakeDb as any
  );
  assert.equal(badLat.status, 400);

  const ok = await handleSearchNearbyRecordPlaces(
    new URL("https://shadow.test/api/v1/record/places/nearby?lat=34.71&lng=137.69"),
    fakeDb as any
  );
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as {
    ok: boolean;
    places: Array<{ placeId: string; name: string; distanceKm?: number; recordCount: number }>;
  };
  assert.equal(body.ok, true);
  assert.equal(body.places.length, 1);
  assert.equal(body.places[0]?.placeId, "place_1");
  assert.equal(typeof body.places[0]?.distanceKm, "number");
  // A place with no public record set is 0, not omitted.
  assert.equal(body.places[0]?.recordCount, 0);
  assert.equal(typeof body.places[0]?.recordCount, "number");
});

test("recordCount equals the place page public record set and only returned candidates are counted", async () => {
  const registeredLookupLog: string[] = [];
  const fixture = {
    ...recordedPlaceFixture(),
    nearby: [
      nearbyPlaceRow(RECORDED_PLACE_ID, "佐鳴湖公園"),
      nearbyPlaceRow("place_empty", "記録のない場所", "other_named_area"),
      ...Array.from({ length: 10 }, (_, index) =>
        nearbyPlaceRow(`place_filler_${index}`, `候補${index}`, "other_named_area")
      ),
    ],
    registeredLookupLog,
  };
  const fakeDb = createPlaceTimeDb(fixture);

  const response = await handleSearchNearbyRecordPlaces(
    new URL("https://shadow.test/api/v1/record/places/nearby"),
    fakeDb as any
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    ok: boolean;
    places: Array<{
      placeId: string;
      name: string;
      localityLabel: string | null;
      placeKind: string;
      recordCount: number;
    }>;
  };

  // Candidates are capped at 10 and the shape keeps the existing fields.
  assert.equal(body.places.length, 10);
  const returnedIds = body.places.map((place) => place.placeId);
  assert.deepEqual(returnedIds, [
    RECORDED_PLACE_ID,
    "place_empty",
    ...Array.from({ length: 8 }, (_, index) => `place_filler_${index}`),
  ]);
  assert.ok(body.places.every((place) => typeof place.recordCount === "number"));
  assert.equal(body.places[0]?.name, "佐鳴湖公園");
  assert.equal(body.places[0]?.localityLabel, "浜松市");
  assert.equal(body.places[0]?.placeKind, "park");

  // Same set as the place page: in-shape public snapshot (deduped per visit) +
  // confirmed membership. Out-of-shape, excluded membership, and private stay out.
  const recorded = body.places.find((place) => place.placeId === RECORDED_PLACE_ID)!;
  assert.equal(recorded.recordCount, 2);
  assert.equal(body.places.find((place) => place.placeId === "place_empty")?.recordCount, 0);

  // Counting is limited to the candidates that are returned.
  assert.deepEqual(registeredLookupLog, returnedIds);

  const placePageCount = await countPlacePublicRecordsAndPhotos(fakeDb as any, RECORDED_PLACE_ID);
  assert.equal(recorded.recordCount, placePageCount.records);
});

test("renderCloudflareRecordHtml includes C4-C6 place and datetime controls", () => {
  const html = renderCloudflareRecordHtml(
    { userId: "user_c4_c6", displayName: "テスター", banned: false } as any,
    new URL("https://ikimon.life/ja/record"),
    "test-nonce"
  ) + recordPageScriptAsset().content.toString("utf8");
  assert.match(html, /data-record-place-time="c4-c5-c6"/);
  assert.match(html, /\/api\/v1\/record\/places\/nearby/);
  assert.match(html, /現在地から /);
  assert.match(html, /記録 " \+ p\.recordCount \+ "件/);
  assert.match(html, /id="record-observed-at"/);
});
