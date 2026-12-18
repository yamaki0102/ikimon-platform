import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  loadCloudflarePlaceAtlasProfile,
  loadOwnerPlaceRecordSummary,
  pointNearPlaceAtlasGeometry,
  placeAtlasGeometryWithinRuntimeBudget,
  pointInPlaceAtlasGeometry,
  type PlaceAtlasD1Database,
  type PlaceAtlasD1PreparedStatement,
} from "./placeAtlasProfileNative";
import {
  countPlacePublicRecordsAndPhotos,
  loadPlacePublicRecordsAndPhotos,
} from "./zukanPlaceRecordsAndPhotos";

type FixtureData = {
  field?: Record<string, unknown> | null;
  policy?: Record<string, unknown> | null;
  area?: Record<string, unknown> | null;
  snapshots?: Array<Record<string, unknown>>;
  visits?: Array<Record<string, unknown>>;
  photos?: Array<Record<string, unknown>>;
  themes?: Array<Record<string, unknown>>;
  membershipRecords?: Array<Record<string, unknown>>;
  excludedMembershipRecordIds?: Array<Record<string, unknown>>;
  membershipLedger?: DatabaseSync;
  registeredPlace?: Record<string, unknown> | null;
  placeBoundary?: Record<string, unknown> | null;
  placeAliases?: Array<Record<string, unknown>>;
  placeSources?: Array<Record<string, unknown>>;
  placeFacilities?: Array<Record<string, unknown>>;
  placeContent?: Array<Record<string, unknown>>;
  memories?: Array<Record<string, unknown>>;
  snapshotBindCounts?: number[];
  observations?: Array<Record<string, unknown>>;
  aiReviewTargets?: Array<Record<string, unknown>>;
  queryLog?: string[];
};

class FixtureStatement implements PlaceAtlasD1PreparedStatement {
  private values: Array<string | number | null> = [];

  constructor(
    private readonly query: string,
    private readonly data: FixtureData,
  ) {}

  bind(...values: Array<string | number | null>): PlaceAtlasD1PreparedStatement {
    this.values = values;
    return this;
  }

  async first<T>(): Promise<T | null> {
    if (this.query.includes("production_import_field_detail_readmodel")) {
      return (this.data.field ?? null) as T | null;
    }
    if (this.query.includes("field_public_profile_readmodel")) {
      return (this.data.policy ?? null) as T | null;
    }
    if (this.query.includes("production_import_area_polygon_readmodel")) {
      return (this.data.area ?? null) as T | null;
    }
    if (this.query.includes("FROM place_source_references ps") && this.query.includes("JOIN places p")) {
      return (this.data.registeredPlace ?? null) as T | null;
    }
    if (this.query.includes("FROM places p") && this.query.includes("p.place_id = ?")) {
      return (this.data.registeredPlace ?? null) as T | null;
    }
    if (this.query.includes("FROM place_boundaries")) {
      return (this.data.placeBoundary ?? null) as T | null;
    }
    throw new Error(`Unhandled first query: ${this.query}`);
  }

  async all<T>(): Promise<{ results: T[] }> {
    this.data.queryLog?.push(this.query);
    if (this.query.includes("FROM observations") && this.query.includes("o.observation_id IN")) {
      assert.match(this.query, /o\.visibility = 'public'/);
      assert.match(this.query, /observation_data_rights/);
      assert.match(this.query, /withdrawal_status = 'active'/);
      const requested = new Set(this.values.map(String));
      return {
        results: (this.data.observations ?? [])
          .filter((row) =>
            requested.has(String(row.observation_id)) &&
            row.visibility === "public" &&
            row.rights !== "withdrawn"
          )
          .map((row) => ({
            visit_id: row.observation_id,
            place_id: null,
            user_id: row.owner_user_id,
            exact_lat: row.exact_lat,
            exact_lng: row.exact_lng,
            public_visibility: row.visibility,
          })) as T[],
      };
    }
    if (this.query.includes("FROM observations") && this.query.includes("owner_user_id = ?")) {
      const owner = String(this.values[0]);
      return {
        results: (this.data.observations ?? []).filter((row) => row.owner_user_id === owner) as T[],
      };
    }
    if (this.query.includes("SELECT DISTINCT m.record_id") && this.query.includes("record_place_memberships")) {
      assert.doesNotMatch(this.query, /membership_state/);
      assert.match(this.query, /removed_at IS NOT NULL/);
      assert.match(this.query, /reviewed_state = 'rejected'/);
      assert.match(this.query, /LEFT JOIN observation_data_rights/);
      assert.match(this.query, /rights\.visit_id IS NULL/);
      assert.match(this.query, /rights\.withdrawal_status <> 'active'/);
      assert.match(this.query, /public_visibility[^]*<> 'public'/);
      if (this.data.membershipLedger) {
        return {
          results: this.data.membershipLedger.prepare(this.query).all(...this.values) as T[],
        };
      }
      return {
        results: (this.data.excludedMembershipRecordIds ?? []) as T[],
      };
    }
    if (this.query.includes("FROM record_place_memberships m")) {
      assert.doesNotMatch(this.query, /exact_lat|exact_lng|user_id/);
      assert.match(this.query, /public_precision = 'place'/);
      assert.match(this.query, /public_visibility/);
      assert.match(this.query, /observation_data_rights/);
      assert.match(this.query, /public_summary/);
      assert.match(this.query, /external_export/);
      assert.match(this.query, /AND EXISTS/);
      assert.doesNotMatch(this.query, /NOT EXISTS/);
      assert.match(this.query, /withdrawal_status = 'active'/);
      assert.match(this.query, /membership_state = 'confirmed'/);
      assert.match(this.query, /removed_at IS NULL/);
      assert.match(this.query, /quality_grade[^]*ai_judgement/);
      assert.match(this.query, /quality_grade[^]*research_grade[^]*verified[^]*is_awaiting_id/);
      assert.match(this.query, /WHERE ea\.visit_id = v\.visit_id/);
      assert.doesNotMatch(this.query, /ea\.occurrence_id\s*=\s*o\.occurrence_id\s+OR/);
      const requestedPlaceId = String(this.values[0] ?? "");
      return {
        results: (this.data.membershipRecords ?? [])
          .filter((row) =>
            String(row.place_id ?? requestedPlaceId) === requestedPlaceId &&
            String(row.membership_state ?? "confirmed") === "confirmed" &&
            (row.removed_at ?? null) === null
          ) as T[],
      };
    }
    if (this.query.includes("public_map_snapshot_records_v1")) {
      this.data.snapshotBindCounts?.push(this.values.length);
      const requestedCells = new Set(this.values.slice(1, -1).map(String));
      const rows = (this.data.snapshots ?? []).filter((row) =>
        requestedCells.size === 0 || requestedCells.has(String(row.cell_1000))
      );
      return { results: rows as T[] };
    }
    if (this.query.includes("asset_ledger")) {
      const requested = new Set(this.values.map(String));
      return {
        results: (this.data.photos ?? [])
          .filter((row) => requested.has(String(row.observation_id))) as T[],
      };
    }
    if (this.query.includes("place_memory_entries")) {
      assert.match(this.query, /production_import_visits/);
      assert.match(this.query, /public_place_opt_in = 1/);
      assert.match(this.query, /public_place_moderation_status = 'approved'/);
      const visits = new Map((this.data.visits ?? []).map((row) => [String(row.visit_id), row]));
      return {
        results: (this.data.memories ?? []).filter((row) => {
          const visit = visits.get(String(row.visit_id));
          return visit &&
            (!visit.public_visibility || visit.public_visibility === "public") &&
            row.moderation_status === "visible" &&
            row.public_place_opt_in === 1 &&
            row.public_place_moderation_status === "approved";
        }) as T[],
      };
    }
    if (this.query.includes("record_theme_assertions")) {
      const requested = new Set(this.values.map(String));
      return {
        results: (this.data.themes ?? [])
          .filter((row) => requested.has(String(row.record_id))) as T[],
      };
    }
    if (this.query.includes("FROM place_aliases")) {
      return { results: (this.data.placeAliases ?? []) as T[] };
    }
    if (this.query.includes("FROM place_source_references") && !this.query.includes("JOIN places p")) {
      return { results: (this.data.placeSources ?? []) as T[] };
    }
    if (this.query.includes("FROM place_facilities")) {
      return { results: (this.data.placeFacilities ?? []) as T[] };
    }
    if (this.query.includes("FROM place_content_items")) {
      return { results: (this.data.placeContent ?? []) as T[] };
    }
    if (this.query.includes("FROM observation_ai_review_targets")) {
      const requested = new Set(this.values.map(String));
      return {
        results: (this.data.aiReviewTargets ?? [])
          .filter((row) => requested.has(String(row.occurrence_id))) as T[],
      };
    }
    if (this.query.includes("production_import_visits")) {
      assert.match(this.query, /observation_data_rights/);
      assert.match(this.query, /withdrawal_status = 'active'/);
      assert.match(this.query, /record_consent IN/);
      const requested = new Set(this.values.map(String));
      return {
        results: (this.data.visits ?? [])
          .filter((row) => requested.has(String(row.visit_id))) as T[],
      };
    }
    throw new Error(`Unhandled all query: ${this.query}`);
  }
}

class FixtureDb implements PlaceAtlasD1Database {
  constructor(private readonly data: FixtureData) {}

  prepare(query: string): PlaceAtlasD1PreparedStatement {
    return new FixtureStatement(query, this.data);
  }
}

const TOKIWA_FIELD_ID = "d50678d0-ba57-4d3d-a713-2fe441d646ab";
const TOKIWA_GEOMETRY = {
  type: "Polygon" as const,
  coordinates: [[
    [138.376, 34.966],
    [138.385, 34.966],
    [138.385, 34.975],
    [138.376, 34.975],
    [138.376, 34.966],
  ]],
};

function tokiwaFixtures(policyReason: string | null = "source_record_statistics_unavailable"): FixtureData {
  return {
    field: {
      field_id: TOKIWA_FIELD_ID,
      source: "osm_park",
      admin_level: "park",
      name: "常磐公園",
      summary: "まちなかで自然や季節を観察できる公園です。",
      prefecture: "静岡県",
      city: "静岡市",
      public_cell: "34.97,138.38",
      public_lat: 34.9701,
      public_lng: 138.3803,
      radius_m: 500,
      entity_key: "osm:way:125727939",
    },
    policy: {
      display_suppression_reason: policyReason,
      aggregation_gate_json: JSON.stringify({
        thresholds: { minObservationCount: 3 },
      }),
    },
    area: {
      field_id: TOKIWA_FIELD_ID,
      name: "常磐公園",
      bbox_min_lat: 34.966,
      bbox_max_lat: 34.975,
      bbox_min_lng: 138.376,
      bbox_max_lng: 138.385,
      geometry_json: JSON.stringify(TOKIWA_GEOMETRY),
    },
    snapshots: [
      {
        occurrence_id: "occ:record-1:0",
        visit_id: "record-1",
        observed_at: "2026-07-20T10:00:00.000Z",
        taxon_group: "bird",
        display_name: "スズメ",
        is_ai_candidate: 0,
        is_awaiting_id: 0,
        photo_url: "/derived/record-1/display.webp",
        cell_1000: "34.97,138.38",
        asset_count: 1,
      },
      {
        occurrence_id: "occ:record-1:1",
        visit_id: "record-1",
        observed_at: "2026-07-20T10:00:00.000Z",
        taxon_group: "insect",
        display_name: "アゲハ候補",
        is_ai_candidate: 1,
        is_awaiting_id: 0,
        photo_url: "/derived/record-1/display.webp",
        cell_1000: "34.97,138.38",
        asset_count: 1,
      },
      {
        occurrence_id: "occ:record-2:0",
        visit_id: "record-2",
        observed_at: "2026-06-15T09:00:00.000Z",
        taxon_group: "plant",
        display_name: "アジサイ",
        is_ai_candidate: 0,
        is_awaiting_id: 0,
        photo_url: "/derived/record-2/display.webp",
        cell_1000: "34.97,138.38",
        asset_count: 1,
      },
      {
        occurrence_id: "occ:record-3:0",
        visit_id: "record-3",
        observed_at: "2026-04-10T09:00:00.000Z",
        taxon_group: "plant",
        display_name: "サクラ",
        is_ai_candidate: 0,
        is_awaiting_id: 0,
        photo_url: null,
        cell_1000: "34.97,138.38",
        asset_count: 0,
      },
      {
        occurrence_id: "occ:outside:0",
        visit_id: "outside",
        observed_at: "2026-07-22T09:00:00.000Z",
        taxon_group: "bird",
        display_name: "区域外",
        is_ai_candidate: 0,
        is_awaiting_id: 0,
        photo_url: "/derived/outside/display.webp",
        cell_1000: "34.97,138.38",
        asset_count: 1,
      },
      {
        occurrence_id: "occ:private:0",
        visit_id: "private",
        observed_at: "2026-07-23T09:00:00.000Z",
        taxon_group: "bird",
        display_name: "非公開",
        is_ai_candidate: 0,
        is_awaiting_id: 0,
        photo_url: "/derived/private/display.webp",
        cell_1000: "34.97,138.38",
        asset_count: 1,
      },
    ],
    visits: [
      {
        visit_id: "record-1",
        place_id: null,
        user_id: "user-a",
        exact_lat: 34.9702,
        exact_lng: 138.3805,
        public_visibility: "public",
      },
      {
        visit_id: "record-2",
        place_id: null,
        user_id: "user-b",
        exact_lat: 34.971,
        exact_lng: 138.381,
        public_visibility: "public",
      },
      {
        visit_id: "record-3",
        place_id: TOKIWA_FIELD_ID,
        user_id: "user-c",
        exact_lat: 34.969,
        exact_lng: 138.379,
        public_visibility: "public",
      },
      {
        visit_id: "outside",
        place_id: null,
        user_id: "user-d",
        exact_lat: 35,
        exact_lng: 138.5,
        public_visibility: "public",
      },
      {
        visit_id: "private",
        place_id: TOKIWA_FIELD_ID,
        user_id: "user-e",
        exact_lat: 34.9703,
        exact_lng: 138.3806,
        public_visibility: "private",
      },
    ],
    photos: [],
    themes: [
      { record_id: "record-1", theme: "scenery" },
      { record_id: "record-2", theme: "daily_life" },
    ],
  };
}

test("field atlas intersects public snapshots with the canonical area and counts Records once", async () => {
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(tokiwaFixtures()),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
    guideSpots: [{
      id: "tokiwa-guide",
      title: "公園の歩き方",
      subtitle: "園内の季節を見る",
      preview: "公開情報をもとにした短いガイドです。",
      category: "nature",
      lat: 34.9705,
      lng: 138.3807,
      triggerRadiusM: 100,
      sensitiveReviewStatus: "cleared",
      visibilityStatus: "published",
      safetyStatus: "active",
      sourceLinks: [{ label: "公園案内", url: "https://example.test/tokiwa" }],
    }],
    generatedAt: "2026-07-23T00:00:00.000Z",
  });

  assert.ok(profile);
  assert.equal(profile.place.name, "常磐公園");
  assert.equal(profile.place.type, "park");
  assert.equal(profile.summary.recordCount, 3);
  assert.equal(profile.recentRecords.length, 3);
  assert.equal(profile.recentRecords.find((record) => record.recordId === "record-1")?.identificationStatus, "ai_candidate");
  assert.equal(profile.recentRecords.find((record) => record.recordId === "record-1")?.themes.includes("scenery"), true);
  assert.equal(profile.place.representativeMedia.length, 2);
  assert.equal(profile.summary.contributorCount, null);
  assert.equal(profile.publication.locationMode, "field");
  assert.equal(profile.publication.status, "partial");
  assert.deepEqual(profile.publication.suppressedSections, ["field_profile_narrative"]);
  assert.equal((profile.guide as { id: string }).id, "tokiwa-guide");
  assert.doesNotMatch(JSON.stringify(profile), /34\.9702|138\.3805|exact_lat|exact_lng|user-a/);
});

test("field atlas resolves an awaiting record's display name from its AI candidate instead of the neutral fallback", async () => {
  const fixtures = tokiwaFixtures();
  fixtures.snapshots!.push({
    occurrence_id: "occ:record-4:0",
    visit_id: "record-4",
    observed_at: "2026-08-01T09:00:00.000Z",
    taxon_group: "plant",
    display_name: "自然の記録",
    is_ai_candidate: 0,
    is_awaiting_id: 1,
    photo_url: "/derived/record-4/display.webp",
    cell_1000: "34.97,138.38",
    asset_count: 1,
  });
  fixtures.visits!.push({
    visit_id: "record-4",
    place_id: null,
    user_id: "user-f",
    exact_lat: 34.9705,
    exact_lng: 138.3807,
    public_visibility: "public",
  });
  fixtures.aiReviewTargets = [
    { occurrence_id: "occ:record-4:0", ai_label: "リュウノウギク" },
  ];
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
    guideSpots: [],
    generatedAt: "2026-08-02T00:00:00.000Z",
  });
  assert.ok(profile);
  const record = profile.recentRecords.find((r) => r.recordId === "record-4");
  assert.ok(record);
  assert.equal(record.displayName, "リュウノウギク");
  assert.equal(record.identificationStatus, "ai_candidate");
});

test("field atlas honors sensitive policy suppression even when public snapshot rows exist", async () => {
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(tokiwaFixtures("sensitive_precheck_failed")),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
  });

  assert.ok(profile);
  assert.equal(profile.publication.status, "suppressed");
  assert.equal(profile.summary.recordCount, null);
  assert.equal(profile.recentRecords.length, 0);
  assert.equal(profile.place.representativeMedia.length, 0);
  assert.ok(profile.publication.suppressedSections.includes("recent_records"));
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
});

test("field atlas suppresses direct contribution for schools", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.field = {
    ...fixtures.field,
    source: "school",
    admin_level: "school",
    name: "公開範囲を限定する学校",
  };
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
  });

  assert.ok(profile);
  assert.equal(profile.place.type, "school");
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
});

test("public cell atlas uses the same contract without exact-coordinate joins", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.snapshots = fixtures.snapshots?.filter((row) =>
    ["record-1", "record-2", "record-3"].includes(String(row.visit_id))
  );
  fixtures.visits = [];
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "public_cell", cellId: "cell:34.97,138.38" },
  });

  assert.ok(profile);
  assert.equal(profile.place.name, "このあたりの地域図鑑");
  assert.equal(profile.publication.locationMode, "public_cell");
  assert.equal(profile.summary.recordCount, 3);
  assert.doesNotMatch(JSON.stringify(profile), /34\.9702|138\.3805|exact_lat|exact_lng/);
});

test("public cell atlas accepts the canonical Web Mercator grid cell id", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.snapshots = fixtures.snapshots?.filter((row) =>
    ["record-1", "record-2", "record-3"].includes(String(row.visit_id))
  );
  fixtures.visits = [];
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "public_cell", cellId: "1000:15404:4159" },
  });

  assert.ok(profile);
  assert.equal(profile.place.type, "public_cell");
  assert.equal(profile.summary.recordCount, 3);
  assert.equal(profile.publication.locationMode, "public_cell");
  assert.doesNotMatch(JSON.stringify(profile), /34\.97|138\.38|exact_lat|exact_lng/);
});

test("generic OSM park resolution does not depend on a Tokiwa-specific branch", async () => {
  const fixtures = tokiwaFixtures(null);
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987654,
      tags: {
        name: "別のまちの公園",
        leisure: "park",
        toilets: "yes",
      },
      geometry: [
        { lat: 34.966, lon: 138.376 },
        { lat: 34.966, lon: 138.385 },
        { lat: 34.975, lon: 138.385 },
        { lat: 34.975, lon: 138.376 },
        { lat: 34.966, lon: 138.376 },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987654",
      osmType: "way",
      osmId: 987654,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.place.name, "別のまちの公園");
  assert.equal(profile.publication.locationMode, "osm_area");
  assert.equal(profile.summary.recordCount, 3);
  assert.deepEqual(profile.facilities, [{
    kind: "toilet",
    label: "トイレ",
    source: "OpenStreetMap",
    confidence: "derived",
  }]);
});

test("generic OSM profile parity includes theme parks and shopping malls", async () => {
  const fixtures = tokiwaFixtures(null);
  const cases = [
    {
      id: 1281984233,
      tags: {
        name: "JUNGLIA OKINAWA",
        "name:ja": "ジャングリア沖縄",
        tourism: "theme_park",
      },
      expectedName: "ジャングリア沖縄",
      expectedType: "theme_park",
    },
    {
      id: 189307274,
      tags: {
        name: "イオンモール浜松市野",
        "name:ja": "イオン",
        brand: "イオン",
        shop: "mall",
      },
      expectedName: "イオンモール浜松市野",
      expectedType: "shopping_mall",
    },
  ] as const;

  for (const fixture of cases) {
    const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
      elements: [{
        type: "way",
        id: fixture.id,
        tags: fixture.tags,
        geometry: [
          { lat: 34.966, lon: 138.376 },
          { lat: 34.966, lon: 138.385 },
          { lat: 34.975, lon: 138.385 },
          { lat: 34.975, lon: 138.376 },
          { lat: 34.966, lon: 138.376 },
        ],
      }],
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const profile = await loadCloudflarePlaceAtlasProfile({
      db: new FixtureDb(fixtures),
      placeRef: {
        kind: "osm_area",
        entityKey: `osm:way:${fixture.id}`,
        osmType: "way",
        osmId: fixture.id,
      },
      fetchFn,
    });
    assert.ok(profile);
    assert.equal(profile.place.name, fixture.expectedName);
    assert.equal(profile.place.type, fixture.expectedType);
    assert.ok(!profile.publication.suppressedSections.includes("contribution_cta"));
  }
});

test("verified registry overrides OSM display and policy while retaining both provenances", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_1dac5b52233720ee",
    canonical_name: "JUNGLIA OKINAWA",
    locality_label: "沖縄県国頭郡今帰仁村",
    place_kind: "theme_park",
    verification_status: "verified",
    official_status: "official",
    public_summary: "公式情報と公開Recordを束ねた場所図鑑です。",
    recording_policy: "permission_required",
    public_location_mode: "place",
    contribution_cta_mode: "suppressed",
    official_rule_url: "https://junglia.jp/terms/park-termsofuse",
    policy_verification_status: "verified",
  };
  fixtures.placeAliases = [
    { alias: "ジャングリア沖縄", language_code: "ja", confidence: 0.99 },
    { alias: "JUNGLIA", language_code: "en", confidence: 0.98 },
    { alias: "Junglia speculative spelling", language_code: "en", confidence: 0.2 },
  ];
  fixtures.placeSources = [{
    source_type: "facility_official",
    source_id: "junglia:official",
    source_url: "https://www.junglia.jp/en",
    source_confidence: 1,
    verification_status: "verified",
    last_checked_at: "2026-07-23T00:00:00Z",
  }, {
    source_type: "osm",
    source_id: "way:1281984233",
    source_url: "https://www.openstreetmap.org/way/1281984233",
    source_confidence: 0.9,
    verification_status: "source_verified",
    last_checked_at: "2026-07-23T00:00:00Z",
  }];
  fixtures.placeContent = [{
    content_kind: "activity",
    title: "開催中の活動",
    body: "公式出典付き",
    starts_at: "2026-07-01T00:00:00Z",
    ends_at: "2026-08-01T00:00:00Z",
    last_checked_at: "2026-07-23T00:00:00Z",
    source_type: "facility_official",
    source_url: "https://www.junglia.jp/en",
    verification_status: "verified",
  }];
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 1281984233,
      tags: {
        name: "ジャングリア沖縄",
        tourism: "theme_park",
        access: "yes",
      },
      geometry: [
        { lat: 34.966, lon: 138.376 },
        { lat: 34.966, lon: 138.385 },
        { lat: 34.975, lon: 138.385 },
        { lat: 34.975, lon: 138.376 },
        { lat: 34.966, lon: 138.376 },
      ],
    }],
  }), { status: 200, headers: { "content-type": "application/json" } });
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:1281984233",
      osmType: "way",
      osmId: 1281984233,
    },
    fetchFn,
    generatedAt: "2026-07-23T00:00:00Z",
  });
  assert.ok(profile);
  assert.equal(profile.place.name, "JUNGLIA OKINAWA");
  assert.equal(profile.place.canonicalPlaceId, "plc_1dac5b52233720ee");
  assert.equal(profile.place.multilingualNames?.ja, "ジャングリア沖縄");
  assert.equal(profile.place.multilingualNames?.en, "JUNGLIA");
  assert.notEqual(profile.place.multilingualNames?.en, "Junglia speculative spelling");
  assert.equal(profile.place.officialStatus, "official");
  assert.equal(profile.policy?.recordingPolicy, "permission_required");
  assert.equal(profile.policy?.contributionCtaMode, "suppressed");
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
  assert.equal(profile.activities?.[0] && (profile.activities[0] as { temporalState: string }).temporalState, "active");
  assert.equal(profile.provenance.sourceReferences?.length, 2);
});

test("verified registry boundary keeps the profile available during an Overpass outage", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_1dac5b52233720ee",
    canonical_name: "JUNGLIA OKINAWA",
    locality_label: "沖縄県国頭郡今帰仁村",
    place_kind: "theme_park",
    verification_status: "verified",
    official_status: "official",
    public_summary: "公式情報と公開Recordを束ねた場所図鑑です。",
    recording_policy: "permission_required",
    public_location_mode: "place",
    contribution_cta_mode: "suppressed",
    official_rule_url: "https://junglia.jp/terms/park-termsofuse",
    policy_verification_status: "verified",
  };
  fixtures.placeAliases = [{ alias: "ジャングリア沖縄" }, { alias: "JUNGLIA" }];
  fixtures.placeSources = [{
    source_type: "osm",
    source_id: "way:1281984233",
    source_url: "https://www.openstreetmap.org/way/1281984233",
    source_confidence: 0.9,
    verification_status: "source_verified",
    last_checked_at: "2026-07-23T00:00:00Z",
  }];
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  let fetchCalls = 0;
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:1281984233",
      osmType: "way",
      osmId: 1281984233,
    },
    fetchFn: async () => {
      fetchCalls += 1;
      throw new Error("overpass_unavailable");
    },
    generatedAt: "2026-07-23T00:00:00Z",
  });

  assert.ok(profile);
  assert.equal(fetchCalls, 0);
  assert.equal(profile.place.name, "JUNGLIA OKINAWA");
  assert.equal(profile.place.canonicalPlaceId, "plc_1dac5b52233720ee");
  assert.equal(profile.publication.locationMode, "osm_area");
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
  assert.doesNotMatch(JSON.stringify(profile), /exact_lat|exact_lng/);
});

test("registered place without a location mode defaults to hidden", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_1dac5b52233720ee",
    canonical_name: "JUNGLIA OKINAWA",
    locality_label: "沖縄県国頭郡今帰仁村",
    place_kind: "theme_park",
    verification_status: "verified",
    official_status: "official",
    public_summary: "公式情報と公開Recordを束ねた場所図鑑です。",
    recording_policy: "permission_required",
    public_location_mode: null,
    contribution_cta_mode: "suppressed",
    official_rule_url: "https://junglia.jp/terms/park-termsofuse",
    policy_verification_status: "verified",
  };
  fixtures.placeAliases = [{ alias: "ジャングリア沖縄" }, { alias: "JUNGLIA" }];
  fixtures.placeSources = [{
    source_type: "osm",
    source_id: "way:1281984233",
    source_url: "https://www.openstreetmap.org/way/1281984233",
    source_confidence: 0.9,
    verification_status: "source_verified",
    last_checked_at: "2026-07-23T00:00:00Z",
  }];
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:1281984233",
      osmType: "way",
      osmId: 1281984233,
    },
    fetchFn: async () => {
      throw new Error("overpass_unavailable");
    },
    generatedAt: "2026-07-23T00:00:00Z",
  });
  assert.ok(profile);
  assert.equal(profile.policy?.publicLocationMode, "hidden");
});

test("registered Place reuses confirmed historic Records without Occurrence overcount or candidate leakage", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_1dac5b52233720ee",
    canonical_name: "JUNGLIA OKINAWA",
    locality_label: "沖縄県国頭郡今帰仁村",
    place_kind: "theme_park",
    verification_status: "verified",
    official_status: "official",
    public_summary: "公式情報と公開Recordを束ねた場所図鑑です。",
    recording_policy: "permission_required",
    public_location_mode: "place",
    contribution_cta_mode: "suppressed",
    official_rule_url: "https://junglia.jp/terms/park-termsofuse",
    policy_verification_status: "verified",
  };
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  fixtures.membershipRecords = [
    {
      place_id: "plc_1dac5b52233720ee",
      occurrence_id: "historic-1-a",
      visit_id: "historic-1",
      observed_at: "2026-07-19T00:00:00Z",
      taxon_group: "species",
      display_name: "過去Record 1",
      is_ai_candidate: 0,
      is_awaiting_id: 0,
      photo_url: null,
      cell_1000: "",
      asset_count: 2,
      membership_state: "confirmed",
      removed_at: null,
    },
    {
      place_id: "plc_1dac5b52233720ee",
      occurrence_id: "historic-1-b",
      visit_id: "historic-1",
      observed_at: "2026-07-19T00:00:00Z",
      taxon_group: "species",
      display_name: "同じRecord内の別Occurrence",
      is_ai_candidate: 0,
      is_awaiting_id: 0,
      photo_url: null,
      cell_1000: "",
      asset_count: 2,
      membership_state: "confirmed",
      removed_at: null,
    },
    {
      place_id: "plc_1dac5b52233720ee",
      occurrence_id: "historic-2-a",
      visit_id: "historic-2",
      observed_at: "2026-07-18T00:00:00Z",
      taxon_group: "species",
      display_name: "過去Record 2",
      is_ai_candidate: 1,
      is_awaiting_id: 0,
      photo_url: null,
      cell_1000: "",
      asset_count: 1,
      membership_state: "confirmed",
      removed_at: null,
    },
    {
      place_id: "plc_1dac5b52233720ee",
      occurrence_id: "historic-3-a",
      visit_id: "historic-3",
      observed_at: "2026-07-17T00:00:00Z",
      taxon_group: "species",
      display_name: "過去Record 3",
      is_ai_candidate: 0,
      is_awaiting_id: 0,
      photo_url: null,
      cell_1000: "",
      asset_count: 1,
      membership_state: "confirmed",
      removed_at: null,
    },
  ];
  fixtures.excludedMembershipRecordIds = [{ record_id: "record-1" }];

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:1281984233",
      osmType: "way",
      osmId: 1281984233,
    },
    fetchFn: async () => {
      throw new Error("registered boundary must avoid Overpass");
    },
    generatedAt: "2026-07-23T00:00:00Z",
  });

  assert.ok(profile);
  assert.equal(profile.summary.recordCount, 5);
  assert.match(JSON.stringify(profile), /過去Record 1/);
  assert.doesNotMatch(JSON.stringify(profile), /同じRecord内の別Occurrence/);
  assert.doesNotMatch(JSON.stringify(profile), /候補Record/);
  assert.equal(
    profile.recentRecords.find((record) => record.recordId === "historic-2")?.identificationStatus,
    "ai_candidate",
  );
  assert.ok(profile.provenance.sources.includes("record_place_memberships"));
  assert.doesNotMatch(JSON.stringify(profile), /exact_lat|exact_lng|user_id/);
});

test("merged geometry and membership overflow reports partial instead of an exact 500", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_merged_overflow",
    canonical_name: "統合上限検証Place",
    locality_label: null,
    place_kind: "other_named_area",
    verification_status: "verified",
    official_status: "unknown",
    public_summary: null,
    recording_policy: "check_rules",
    public_location_mode: "place",
    contribution_cta_mode: "check_rules",
    official_rule_url: null,
    policy_verification_status: "source_verified",
  };
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  fixtures.snapshots = Array.from({ length: 300 }, (_, index) => ({
    occurrence_id: `snapshot-occurrence-${index}`,
    visit_id: `snapshot-record-${index}`,
    observed_at: `2026-07-${String(20 - (index % 10)).padStart(2, "0")}T10:00:00Z`,
    taxon_group: "other",
    display_name: `snapshot-${index}`,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "34.97,138.38",
    asset_count: 0,
  }));
  fixtures.visits = fixtures.snapshots.map((row) => ({
    visit_id: row.visit_id,
    place_id: null,
    user_id: `private-test-id-${row.visit_id}`,
    exact_lat: 34.9702,
    exact_lng: 138.3805,
    public_visibility: "public",
  }));
  fixtures.membershipRecords = Array.from({ length: 300 }, (_, index) => ({
    place_id: "plc_merged_overflow",
    occurrence_id: `historic-occurrence-${index}`,
    visit_id: `historic-record-${index}`,
    observed_at: `2026-06-${String(20 - (index % 10)).padStart(2, "0")}T10:00:00Z`,
    taxon_group: "other",
    display_name: `historic-${index}`,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "",
    asset_count: 0,
    membership_state: "confirmed",
    removed_at: null,
  }));

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:999002",
      osmType: "way",
      osmId: 999002,
    },
    fetchFn: async () => {
      throw new Error("registered boundary must avoid Overpass");
    },
    generatedAt: "2026-07-23T00:00:00Z",
  });

  assert.ok(profile);
  assert.equal(profile.summary.recordCount, null);
  assert.equal(profile.publication.status, "partial");
  assert.equal(profile.recentRecords.length, 12);
});

test("membership exclusion overflow suppresses geometry fallback and reports partial", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_overflow",
    canonical_name: "除外上限検証Place",
    locality_label: null,
    place_kind: "other_named_area",
    verification_status: "verified",
    official_status: "unknown",
    public_summary: null,
    recording_policy: "check_rules",
    public_location_mode: "place",
    contribution_cta_mode: "check_rules",
    official_rule_url: null,
    policy_verification_status: "source_verified",
  };
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  fixtures.excludedMembershipRecordIds = Array.from(
    { length: 5_001 },
    (_, index) => ({ record_id: `excluded-${index}` }),
  );

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:999001",
      osmType: "way",
      osmId: 999001,
    },
    fetchFn: async () => {
      throw new Error("registered boundary must avoid Overpass");
    },
    generatedAt: "2026-07-23T00:00:00Z",
  });

  assert.ok(profile);
  assert.equal(profile.summary.recordCount, null);
  assert.equal(profile.publication.status, "partial");
  assert.doesNotMatch(JSON.stringify(profile), /スズメ|アジサイ|サクラ/);
  assert.ok(profile.provenance.sources.includes("record_place_memberships"));
});

test("generic OSM schools suppress direct contribution", async () => {
  const fixtures = tokiwaFixtures(null);
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987658,
      tags: {
        name: "公開範囲を限定する学校",
        amenity: "school",
      },
      geometry: [
        { lat: 34.966, lon: 138.376 },
        { lat: 34.966, lon: 138.385 },
        { lat: 34.975, lon: 138.385 },
        { lat: 34.975, lon: 138.376 },
        { lat: 34.966, lon: 138.376 },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987658",
      osmType: "way",
      osmId: 987658,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.place.type, "school");
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
  assert.ok(profile.dataGaps.some((gap) => gap.key === "access"));
});

test("generic OSM restricted access suppresses direct contribution", async () => {
  const fixtures = tokiwaFixtures(null);
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987659,
      tags: {
        name: "立入制限のある公園",
        leisure: "park",
        access: "restricted",
      },
      geometry: [
        { lat: 34.966, lon: 138.376 },
        { lat: 34.966, lon: 138.385 },
        { lat: 34.975, lon: 138.385 },
        { lat: 34.975, lon: 138.376 },
        { lat: 34.966, lon: 138.376 },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987659",
      osmType: "way",
      osmId: 987659,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.place.type, "park");
  assert.ok(profile.publication.suppressedSections.includes("contribution_cta"));
  assert.ok(profile.dataGaps.some((gap) => gap.key === "access"));
});

test("oversized OSM geometry does not fall back to an unbounded global snapshot scan", async () => {
  const fixtures = tokiwaFixtures(null);
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987655,
      tags: {
        name: "広すぎる森林",
        landuse: "forest",
      },
      geometry: [
        { lat: 20, lon: 120 },
        { lat: 20, lon: 150 },
        { lat: 45, lon: 150 },
        { lat: 45, lon: 120 },
        { lat: 20, lon: 120 },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987655",
      osmType: "way",
      osmId: 987655,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.summary.recordCount, null);
  assert.equal(profile.recentRecords.length, 0);
});

test("vertex-heavy OSM geometry returns a partial profile without request-time point scans", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.snapshotBindCounts = [];
  const geometry = Array.from({ length: 1_001 }, (_, index) => {
    const angle = index / 1_000 * Math.PI * 2;
    return {
      lat: 34.97 + Math.sin(angle) * 0.005,
      lon: 138.38 + Math.cos(angle) * 0.005,
    };
  });
  geometry.push({ ...geometry[0]! });
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987660,
      tags: {
        name: "頂点過多の公園",
        leisure: "park",
      },
      geometry,
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987660",
      osmType: "way",
      osmId: 987660,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.publication.status, "partial");
  assert.equal(profile.summary.recordCount, null);
  assert.deepEqual(fixtures.snapshotBindCounts, []);
  assert.equal(placeAtlasGeometryWithinRuntimeBudget({
    type: "Polygon",
    coordinates: [geometry.map((point) => [point.lon, point.lat])],
  }), false);
});

test("dense snapshots are capped and reported as partial instead of overstating totals", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.snapshots = Array.from({ length: 600 }, (_, index) => ({
    occurrence_id: `occ:dense-${index}:0`,
    visit_id: `dense-${index}`,
    observed_at: `2026-07-${String(1 + index % 23).padStart(2, "0")}T10:00:00.000Z`,
    taxon_group: "plant",
    display_name: `密集記録${index}`,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "34.97,138.38",
    asset_count: 0,
  }));
  fixtures.visits = Array.from({ length: 600 }, (_, index) => ({
    visit_id: `dense-${index}`,
    place_id: null,
    user_id: `user-${index}`,
    exact_lat: 34.9702,
    exact_lng: 138.3805,
    public_visibility: "public",
  }));

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
  });

  assert.ok(profile);
  assert.equal(profile.publication.status, "partial");
  assert.equal(profile.summary.recordCount, null);
  assert.ok(profile.recentRecords.length <= 24);
});

test("medium OSM geometry chunks public snapshot cells below the D1 bind limit", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.snapshotBindCounts = [];
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "way",
      id: 987657,
      tags: {
        name: "複数セルにまたがる公園",
        leisure: "park",
      },
      geometry: [
        { lat: 34.92, lon: 138.33 },
        { lat: 34.92, lon: 138.43 },
        { lat: 35.02, lon: 138.43 },
        { lat: 35.02, lon: 138.33 },
        { lat: 34.92, lon: 138.33 },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:way:987657",
      osmType: "way",
      osmId: 987657,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.ok(fixtures.snapshotBindCounts.length > 1);
  assert.ok(fixtures.snapshotBindCounts.every((count) => count <= 82));
  assert.equal(profile.summary.recordCount, 3);
});

test("OSM relation inner rings stay excluded from the Record scope", async () => {
  const fixtures = tokiwaFixtures(null);
  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({
    elements: [{
      type: "relation",
      id: 987656,
      tags: {
        name: "中抜きのある公園",
        leisure: "park",
      },
      members: [
        {
          type: "way",
          role: "outer",
          geometry: [
            { lat: 34.96, lon: 138.37 },
            { lat: 34.96, lon: 138.39 },
            { lat: 34.98, lon: 138.39 },
            { lat: 34.98, lon: 138.37 },
            { lat: 34.96, lon: 138.37 },
          ],
        },
        {
          type: "way",
          role: "inner",
          geometry: [
            { lat: 34.965, lon: 138.375 },
            { lat: 34.965, lon: 138.386 },
            { lat: 34.976, lon: 138.386 },
            { lat: 34.976, lon: 138.375 },
            { lat: 34.965, lon: 138.375 },
          ],
        },
      ],
    }],
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: {
      kind: "osm_area",
      entityKey: "osm:relation:987656",
      osmType: "relation",
      osmId: 987656,
    },
    fetchFn,
  });

  assert.ok(profile);
  assert.equal(profile.summary.recordCount, 0);
  assert.equal(profile.recentRecords.length, 0);
});

test("Place Atlas publishes only explicit opt-in, approved memories attached to public Records", async () => {
  const fixtures = tokiwaFixtures(null);
  fixtures.memories = [
    {
      entry_id: "memory-public",
      visit_id: "record-1",
      occurrence_id: "occ:record-1:0",
      user_id: "user-a",
      cell_id: "34.97,138.38",
      memory_tags_json: JSON.stringify(["season_change"]),
      tags_public: 1,
      echo_note: "公開できる思い出",
      photo_echo_visibility: "hidden_by_user",
      moderation_status: "visible",
      public_place_opt_in: 1,
      public_place_moderation_status: "approved",
      public_attribution_mode: "anonymous",
      updated_at: "2026-07-20T10:00:00.000Z",
    },
    {
      entry_id: "memory-private-record",
      visit_id: "private",
      occurrence_id: "occ:private:0",
      user_id: "user-e",
      cell_id: "34.97,138.38",
      memory_tags_json: JSON.stringify(["quiet_moment"]),
      tags_public: 1,
      echo_note: "非公開Record由来",
      photo_echo_visibility: "hidden_by_user",
      moderation_status: "visible",
      public_place_opt_in: 1,
      public_place_moderation_status: "approved",
      public_attribution_mode: "anonymous",
      updated_at: "2026-07-21T10:00:00.000Z",
    },
    {
      entry_id: "memory-hidden-by-viewer",
      visit_id: "record-2",
      occurrence_id: "occ:record-2:0",
      user_id: "user-b",
      cell_id: "34.97,138.38",
      memory_tags_json: JSON.stringify(["first_visit"]),
      tags_public: 1,
      echo_note: "opt-inされていない思い出",
      photo_echo_visibility: "hidden_by_user",
      moderation_status: "visible",
      public_place_opt_in: 0,
      public_place_moderation_status: "not_submitted",
      public_attribution_mode: "anonymous",
      updated_at: "2026-07-22T10:00:00.000Z",
    },
  ];

  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
    viewerUserId: "viewer-1",
  });

  assert.ok(profile);
  assert.deepEqual(profile.memories, [{
    entryId: "memory-public",
    recordId: "record-1",
    tags: ["season_change"],
    echoNote: "公開できる思い出",
    observedYearMonth: "2026-07",
    photoState: "hidden_by_user",
    sourceLabel: "利用者の地域記憶",
    moderationStatus: "approved",
    attributionMode: "anonymous",
  }]);
});

test("polygon holes stay excluded from exact internal scope checks", () => {
  const geometry = {
    type: "Polygon" as const,
    coordinates: [
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
    ],
  };
  assert.equal(pointInPlaceAtlasGeometry(2, 2, geometry), true);
  assert.equal(pointInPlaceAtlasGeometry(5, 5, geometry), false);
  assert.equal(pointInPlaceAtlasGeometry(12, 5, geometry), false);
});

function snapRow(id: string, name: string): Record<string, unknown> {
  return {
    occurrence_id: `occ:${id}:0`,
    visit_id: id,
    observed_at: "2026-08-01T09:00:00.000Z",
    taxon_group: "plant",
    display_name: name,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "34.97,138.38",
    asset_count: 0,
  };
}

function newRecordFixtures(): FixtureData {
  const fixtures = tokiwaFixtures(null);
  const metersLat = (m: number) => m / 111_320;
  const edge = 34.975;
  const obs = (id: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
    observation_id: id,
    owner_user_id: "new-user",
    exact_lat: lat,
    exact_lng: lng,
    visibility: "public",
    ...extra,
  });
  fixtures.snapshots = [
    ...(fixtures.snapshots ?? []),
    snapRow("new-in", "新規内"),
    snapRow("new-near", "新規20m"),
    snapRow("new-far", "新規60m"),
    snapRow("new-private", "新規非公開"),
    snapRow("new-withdrawn", "新規撤回"),
  ];
  fixtures.observations = [
    obs("new-in", 34.9705, 138.3805),
    obs("new-near", edge + metersLat(20), 138.38),
    obs("new-far", edge + metersLat(60), 138.38),
    obs("new-private", 34.9706, 138.3806, { visibility: "private" }),
    obs("new-withdrawn", 34.9707, 138.3807, { rights: "withdrawn" }),
  ];
  return fixtures;
}

test("place atlas counts records posted after the import and keeps 30 m buffer, privacy and rights", async () => {
  const queryLog: string[] = [];
  const fixtures = newRecordFixtures();
  fixtures.queryLog = queryLog;
  const profile = await loadCloudflarePlaceAtlasProfile({
    db: new FixtureDb(fixtures),
    placeRef: { kind: "field", fieldId: TOKIWA_FIELD_ID },
  });
  assert.ok(profile);
  const ids = profile.recentRecords.map((record) => record.recordId).sort();
  assert.deepEqual(ids, ["new-in", "new-near", "record-1", "record-2", "record-3"]);
  assert.equal(profile.summary.recordCount, 5);
  assert.equal(queryLog.filter((q) => q.includes("FROM observations")).length, 1);
});

test("polygon buffer includes 20 m and excludes 60 m for a small park", () => {
  const lat = 34.7;
  const lng = 137.7;
  const dLat = 0.0007;
  const dLng = 0.0009;
  const small = {
    type: "Polygon" as const,
    coordinates: [[[lng, lat], [lng + dLng, lat], [lng + dLng, lat + dLat], [lng, lat + dLat], [lng, lat]]],
  };
  const m = (meters: number) => meters / 111_320;
  assert.equal(pointNearPlaceAtlasGeometry(lng + dLng / 2, lat + dLat / 2, small), true);
  assert.equal(pointNearPlaceAtlasGeometry(lng + dLng / 2, lat + dLat + m(20), small), true);
  assert.equal(pointNearPlaceAtlasGeometry(lng + dLng / 2, lat + dLat + m(60), small), false);
});

test("owner record summary counts the viewer's own records of any visibility inside the place", async () => {
  const fixtures = newRecordFixtures();
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  const db = new FixtureDb(fixtures);
  const own = await loadOwnerPlaceRecordSummary(db, "plc_x", "new-user");
  assert.equal(own.count, 5 - 1);
  assert.ok(own.latestObservationId);
  const other = await loadOwnerPlaceRecordSummary(db, "plc_x", "someone-else");
  assert.equal(other.count, 0);
  assert.equal(other.latestObservationId, null);
});

function registeredListFixtures(): FixtureData {
  const fixtures = tokiwaFixtures(null);
  fixtures.registeredPlace = {
    place_id: "plc_list",
    canonical_name: "一覧テスト公園",
    locality_label: "静岡県浜松市",
    place_kind: "park",
    verification_status: "verified",
    official_status: "official",
    public_summary: null,
    recording_policy: "allowed",
    public_location_mode: "place",
    contribution_cta_mode: "record",
    official_rule_url: null,
    policy_verification_status: "verified",
  };
  fixtures.placeBoundary = {
    boundary_geojson: JSON.stringify(TOKIWA_GEOMETRY),
    confidence: 0.9,
    precision_kind: "exact",
    bbox_west: 138.376,
    bbox_south: 34.966,
    bbox_east: 138.385,
    bbox_north: 34.975,
  };
  fixtures.membershipRecords = ["historic-1", "historic-2", "historic-3"].map((id, index) => ({
    place_id: "plc_list",
    occurrence_id: `${id}-a`,
    visit_id: id,
    observed_at: `2026-07-${19 - index}T00:00:00Z`,
    taxon_group: "species",
    display_name: `過去 ${id}`,
    is_ai_candidate: 0,
    is_awaiting_id: 0,
    photo_url: null,
    cell_1000: "",
    asset_count: 1,
    membership_state: "confirmed",
    removed_at: null,
  }));
  fixtures.snapshots = (fixtures.snapshots ?? []).map((row) =>
    row.visit_id === "record-2" ? { ...row, photo_url: null } : row
  );
  fixtures.excludedMembershipRecordIds = [{ record_id: "record-1" }];
  fixtures.photos = [
    { observation_id: "historic-1", public_derivative_key: "derived/historic-1.jpg" },
    { observation_id: "record-2", public_derivative_key: "derived/record-2.jpg" },
  ];
  return fixtures;
}

async function allPages(db: FixtureDb, kind: "records" | "photos", pageSize: number) {
  const collected: string[] = [];
  for (let offset = 0; offset < 1000; offset += pageSize) {
    const page = await loadPlacePublicRecordsAndPhotos(db, "plc_list", { offset, limit: pageSize, kind });
    const items = kind === "records" ? page.records : page.photos;
    if (items.length === 0) break;
    collected.push(...items.map((item) => item.observationId));
  }
  return collected;
}

test("place list and counts come from the same set as the place page body", async () => {
  const db = new FixtureDb(registeredListFixtures());
  const profile = await loadCloudflarePlaceAtlasProfile({
    db,
    placeRef: { kind: "registered_place", placeId: "plc_list" },
    generatedAt: "2026-07-23T00:00:00Z",
  });
  assert.ok(profile);
  const counts = await countPlacePublicRecordsAndPhotos(db, "plc_list");
  assert.equal(counts.records, profile.summary.recordCount);
  assert.ok(counts.records > 0);

  const bodyIds = profile.recentRecords.map((record) => record.recordId).sort();
  const full = await loadPlacePublicRecordsAndPhotos(db, "plc_list");
  assert.equal(full.records.length, counts.records);
  assert.equal(full.photos.length, counts.photos);
  assert.equal(counts.photos, 2);
  assert.deepEqual(
    full.records.map((record) => record.observationId).sort().slice(0, bodyIds.length).length,
    bodyIds.length,
  );
  for (const record of profile.recentRecords) {
    const listed = full.records.find((item) =>
      record.href !== null && record.href.endsWith(encodeURIComponent(item.observationId))
    );
    assert.ok(listed, record.recordId);
    assert.equal(listed.photoUrl ?? null, record.mediaUrl ?? null);
  }
  assert.deepEqual(
    full.photos.map((photo) => photo.photoUrl).sort(),
    ["/derived/historic-1.jpg", "/derived/record-2.jpg"],
  );
});

test("place list excludes records the place page body excludes", async () => {
  const fixtures = registeredListFixtures();
  const db = new FixtureDb(fixtures);
  const full = await loadPlacePublicRecordsAndPhotos(db, "plc_list");
  const ids = full.records.map((record) => record.observationId);
  assert.ok(!ids.some((id) => id.includes("record-1")));
  const profile = await loadCloudflarePlaceAtlasProfile({
    db,
    placeRef: { kind: "registered_place", placeId: "plc_list" },
    generatedAt: "2026-07-23T00:00:00Z",
  });
  assert.ok(profile);
  assert.ok(!profile.recentRecords.some((record) => record.recordId === "record-1"));
  fixtures.excludedMembershipRecordIds = [{ record_id: "record-1" }, { record_id: "historic-1" }];
  const after = await loadPlacePublicRecordsAndPhotos(db, "plc_list");
  assert.ok(!after.records.some((record) => record.observationId.includes("historic-1")));
  assert.ok(!after.photos.some((photo) => photo.observationId.includes("historic-1")));
  assert.equal(after.records.length, full.records.length - 1);
});

function membershipLedger(row: {
  membershipState: string;
  reviewedState: string;
  removedAt: string | null;
}): DatabaseSync {
  const ledger = new DatabaseSync(":memory:");
  ledger.exec(`
    CREATE TABLE record_place_memberships (
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      membership_state TEXT NOT NULL,
      reviewed_state TEXT NOT NULL,
      removed_at TEXT
    );
    CREATE TABLE production_import_visits (visit_id TEXT PRIMARY KEY, public_visibility TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT, withdrawal_status TEXT, record_consent TEXT);
    INSERT INTO production_import_visits VALUES ('record-2', 'public');
    INSERT INTO observation_data_rights VALUES ('record-2', 'active', 'public_summary');
  `);
  ledger.prepare("INSERT INTO record_place_memberships VALUES ('record-2', 'plc_list', ?, ?, ?)")
    .run(row.membershipState, row.reviewedState, row.removedAt);
  return ledger;
}

for (const { name, row, visible } of [
  {
    name: "an unreviewed candidate keeps the record in the place set",
    row: { membershipState: "candidate", reviewedState: "unreviewed", removedAt: null },
    visible: true,
  },
  {
    name: "a rejected membership removes the record from the place set",
    row: { membershipState: "candidate", reviewedState: "rejected", removedAt: null },
    visible: false,
  },
  {
    name: "a removed membership removes the record from the place set",
    row: { membershipState: "candidate", reviewedState: "unreviewed", removedAt: "2026-07-22T00:00:00Z" },
    visible: false,
  },
]) {
  test(name, async () => {
    const fixtures = registeredListFixtures();
    fixtures.membershipLedger = membershipLedger(row);
    const db = new FixtureDb(fixtures);
    const list = await loadPlacePublicRecordsAndPhotos(db, "plc_list");
    assert.equal(list.records.some((record) => record.observationId.includes("record-2")), visible);
    const profile = await loadCloudflarePlaceAtlasProfile({
      db,
      placeRef: { kind: "registered_place", placeId: "plc_list" },
      generatedAt: "2026-07-23T00:00:00Z",
    });
    assert.ok(profile);
    assert.equal(profile.recentRecords.some((record) => record.recordId === "record-2"), visible);
  });
}

test("place list paging reaches every record and photo exactly once", async () => {
  const db = new FixtureDb(registeredListFixtures());
  const counts = await countPlacePublicRecordsAndPhotos(db, "plc_list");
  for (const pageSize of [1, 2, 3]) {
    const recordIds = await allPages(db, "records", pageSize);
    assert.equal(recordIds.length, counts.records);
    assert.equal(new Set(recordIds).size, counts.records);
    const photoIds = await allPages(db, "photos", pageSize);
    assert.equal(photoIds.length, counts.photos);
    assert.equal(new Set(photoIds).size, counts.photos);
  }
});

test("place list is empty and not complete for a place without a registered boundary", async () => {
  const db = new FixtureDb({ registeredPlace: null });
  const counts = await countPlacePublicRecordsAndPhotos(db, "plc_missing");
  assert.deepEqual(counts, { records: 0, photos: 0, complete: false });
});
