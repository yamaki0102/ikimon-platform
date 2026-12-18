import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import type { PlaceAtlasProfile } from "../../src/services/placeAtlasContract";
import { buildPlaceAtlasProfile, type PlaceAtlasSourceRecord } from "../../src/services/placeAtlasContract";
import type { SavedItem } from "./savedItems";
import { isPublicGlobalPlaceDetailProfile, renderGlobalPlaceDetailPage } from "./placeDetailPage";

function fixture(): PlaceAtlasProfile {
  return {
    version: 1,
    placeRef: { kind: "osm_area", entityKey: "osm:way:125727939", osmType: "way", osmId: 125727939 },
    place: {
      name: "常磐公園",
      type: "park",
      localityLabel: "静岡県 静岡市",
      description: "まちなかの公園です。",
      representativeMedia: [],
      canonicalPlaceId: "plc_e3293ec4bb9288a0",
      aliases: ["Tokiwa Park"],
      multilingualNames: { ja: "常磐公園", en: "Tokiwa Park" },
      verificationStatus: "source_verified",
      officialStatus: "official",
    },
    summary: { recordCount: 1, contributorCount: null, firstRecordedAt: "2026-01-01T00:00:00Z", latestRecordedAt: "2026-09-01T00:00:00Z" },
    facets: [],
    highlights: [],
    recentRecords: [],
    guide: null,
    memories: [],
    facilities: [],
    policy: { placeVisibility: "public", recordingPolicy: "check_rules", publicLocationMode: "place", contributionCtaMode: "check_rules", ruleSource: "official", ruleUrl: null, reason: "recording_rules_unverified" },
    dataGaps: [],
    publication: { status: "partial", suppressedSections: [], locationMode: "osm_area" },
    provenance: {
      generatedAt: "2026-10-03T00:00:00Z",
      profileVersion: "place_atlas_profile/v1",
      sources: ["place_registry"],
      sourceReferences: [
        { sourceType: "osm", sourceId: "way:125727939", sourceUrl: "https://www.openstreetmap.org/way/125727939", confidence: 0.9, verificationStatus: "source_verified", lastCheckedAt: "2026-10-02T00:00:00Z" },
      ],
    },
  };
}

test("global Place detail keeps local script visible while rendering selected-language identity", () => {
  const html = renderGlobalPlaceDetailPage({ profile: fixture(), lang: "en", viewerAuthenticated: false });
  assert.match(html, /<h1 id="gpd-title">Tokiwa Park<\/h1>/);
  assert.match(html, /lang="und">常磐公園/);
  assert.match(html, /Show locally/);
  assert.match(html, /Local name:<\/strong> <span[^>]*>常磐公園/);
  assert.match(html, /Open external map/);
  assert.match(html, /query=%E5%B8%B8%E7%A3%90%E5%85%AC%E5%9C%92%20%E9%9D%99%E5%B2%A1%E7%9C%8C%20%E9%9D%99%E5%B2%A1%E5%B8%82/);
  assert.match(html, /Last checked: 2026\/10\/02/);
  assert.doesNotMatch(html, /Latest source check/);
  assert.doesNotMatch(html, /exactLat|exactLng|exact_lat|exact_lng/);
});

test("global Place detail hides the boundary section unless the location mode is place", () => {
  const boundary = { type: "Polygon" as const, coordinates: [[[138.376, 34.966], [138.385, 34.966], [138.385, 34.975], [138.376, 34.975], [138.376, 34.966]]] };
  const shown = renderGlobalPlaceDetailPage({ profile: fixture(), lang: "ja", viewerAuthenticated: false, boundary });
  assert.match(shown, /data-place-boundary/);
  const hiddenProfile = fixture();
  if (hiddenProfile.policy) hiddenProfile.policy.publicLocationMode = "hidden";
  const hidden = renderGlobalPlaceDetailPage({ profile: hiddenProfile, lang: "ja", viewerAuthenticated: false, boundary });
  assert.doesNotMatch(hidden, /data-place-boundary/);
});

test("global Place detail hides the region link unless the location mode is place", () => {
  const regionLink = { href: "/ja/regions/hamamatsu", label: "浜松市の地域ページ" };
  const shown = renderGlobalPlaceDetailPage({ profile: fixture(), lang: "ja", viewerAuthenticated: false, v3: true, regionLink });
  assert.match(shown, /\/ja\/regions\/hamamatsu/);
  const hiddenProfile = fixture();
  if (hiddenProfile.policy) hiddenProfile.policy.publicLocationMode = "hidden";
  const hidden = renderGlobalPlaceDetailPage({ profile: hiddenProfile, lang: "ja", viewerAuthenticated: false, v3: true, regionLink });
  assert.doesNotMatch(hidden, /\/ja\/regions\/hamamatsu/);
});

test("authenticated Place detail binds the existing Saved control to the stable canonical path", () => {
  const saved: SavedItem = {
    kind: "place", objectId: "plc_e3293ec4bb9288a0", path: "/places/plc_e3293ec4bb9288a0", title: "常磐公園",
    state: "saved", revision: 3, savedAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z",
  };
  const html = renderGlobalPlaceDetailPage({ profile: fixture(), lang: "ja", savedItem: saved, viewerAuthenticated: true });
  assert.match(html, /data-zukan-save/);
  assert.match(html, /data-saved-revision="3"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /\/places\/plc_e3293ec4bb9288a0/);
  assert.match(html, /保存済み/);
  assert.match(html, /\/api\/v1\/me\/saved/);
});

test("guest Place detail never claims a private Save succeeded", () => {
  for (const lang of ["ja", "en", "es", "pt-br"] as const) {
    const html = renderGlobalPlaceDetailPage({ profile: fixture(), lang, viewerAuthenticated: false });
    const localizedPlacePath = `/${lang}/places/plc_e3293ec4bb9288a0`;
    assert.ok(html.includes(`href="/${lang}/login?redirect=${encodeURIComponent(localizedPlacePath)}"`));
    assert.doesNotMatch(html, /href="\/auth\?redirect=/);
    assert.doesNotMatch(html, /<button\b[^>]*data-zukan-save/);
    assert.doesNotMatch(html, /ZUKANに保存しました/);
  }
  assert.match(renderGlobalPlaceDetailPage({ profile: fixture(), lang: "ja", viewerAuthenticated: false }), /ログインして保存/);
});

test("detail rendering rejects a Place without a stable canonical identity", () => {
  const invalid = fixture();
  (invalid.place as PlaceAtlasProfile["place"] & { canonicalPlaceId?: string }).canonicalPlaceId = "";
  assert.throws(() => renderGlobalPlaceDetailPage({ profile: invalid, lang: "ja" }), /canonical_place_id_required/);
});

test("public Place detail stays available for 0–3 Records while suppressed summaries remain empty", () => {
  const states = ["published", "suppressed", "suppressed", "published"] as const;
  for (let count = 0; count <= 3; count += 1) {
    const records: PlaceAtlasSourceRecord[] = Array.from({ length: count }, (_, index) => ({
      recordId: `record-${index + 1}`,
      observedAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      contributorKey: `contributor-${index + 1}`,
      displayName: `Record ${index + 1}`,
      identificationStatus: "confirmed",
    }));
    const profile = buildPlaceAtlasProfile({
      placeRef: { kind: "osm_area", entityKey: "osm:way:125727939", osmType: "way", osmId: 125727939 },
      place: {
        name: "常磐公園", type: "park", localityLabel: "静岡県 静岡市", description: "まちなかの公園です。",
        canonicalPlaceId: "plc_e3293ec4bb9288a0", multilingualNames: { ja: "常磐公園", en: "Tokiwa Park" },
      },
      records,
      recordSetComplete: true,
      locationMode: "osm_area",
      minimumPublicRecords: 3,
      contributorCountAllowed: false,
      policy: {
        placeVisibility: "public", recordingPolicy: "check_rules", publicLocationMode: "place",
        contributionCtaMode: "check_rules", ruleSource: "official", ruleUrl: null, reason: "recording_rules_unverified",
      },
      sources: ["canonical_place_registry"],
      generatedAt: "2026-09-15T00:00:00.000Z",
    });
    assert.equal(profile.publication.status, states[count]);
    assert.equal(isPublicGlobalPlaceDetailProfile(profile, "plc_e3293ec4bb9288a0"), true);
    const html = renderGlobalPlaceDetailPage({ profile, lang: "en", viewerAuthenticated: false });
    assert.match(html, /<h1 id="gpd-title">Tokiwa Park<\/h1>/);
    assert.match(html, new RegExp(`data-place-atlas-status="${states[count]}"`));
    if (count === 0) assert.match(html, /data-place-atlas-state="empty"/);
    if (count === 1 || count === 2) {
      assert.match(html, /data-place-atlas-state="suppressed"/);
      assert.equal(profile.summary.recordCount, null);
      assert.equal(profile.recentRecords.length, 0);
      assert.doesNotMatch(html, /Record 1|Record 2/);
      const savedHtml = renderGlobalPlaceDetailPage({
        profile,
        lang: "en",
        viewerAuthenticated: true,
        savedItem: {
          kind: "place", objectId: "plc_e3293ec4bb9288a0", path: "/places/plc_e3293ec4bb9288a0", title: "常磐公園",
          state: "saved", revision: 3, savedAt: "2026-09-15T00:00:00Z", updatedAt: "2026-09-15T00:00:00Z",
        },
      });
      assert.match(savedHtml, /data-saved-revision="3"/);
    }
    if (count === 3) assert.equal(profile.summary.recordCount, 3);
  }
});

test("global Place detail continues to reject non-public registered policies", () => {
  for (const placeVisibility of ["limited", "hidden"] as const) {
    const profile = fixture();
    profile.policy = { ...profile.policy!, placeVisibility };
    assert.equal(isPublicGlobalPlaceDetailProfile(profile, "plc_e3293ec4bb9288a0"), false);
  }
});


test("authenticated detail never turns a Saved read failure into a false unsaved state", () => {
  const html = renderGlobalPlaceDetailPage({
    profile: fixture(), lang: "en", viewerAuthenticated: true, savedStateAvailable: false,
  });
  assert.match(html, /Saved state unavailable/);
  assert.doesNotMatch(html, /<button\b[^>]*data-zukan-save/);
  assert.match(html, /aria-disabled="true"/);
});


test("location-suppressed Place keeps its name but withholds locality and external directions", () => {
  const profile = fixture();
  profile.policy = {
    ...profile.policy!,
    publicLocationMode: "hidden",
  };
  const html = renderGlobalPlaceDetailPage({ profile, lang: "en", viewerAuthenticated: false });
  assert.match(html, /Tokiwa Park/);
  assert.match(html, /常磐公園/);
  assert.doesNotMatch(html, /Open external map/);
  assert.doesNotMatch(html, /静岡県 静岡市/);
  assert.doesNotMatch(html, /google\.com\/maps\/search/);
});

test("coarse public location mode never upgrades itself to a precise map handoff", () => {
  const profile = fixture();
  profile.policy = {
    ...profile.policy!,
    publicLocationMode: "public_cell",
  };
  const html = renderGlobalPlaceDetailPage({ profile, lang: "ja", viewerAuthenticated: false });
  assert.doesNotMatch(html, /外部地図で開く/);
  assert.doesNotMatch(html, /静岡県 静岡市/);
  assert.doesNotMatch(html, /現地名/);
});

test("detail page scripts bind Atlas themes for click and keyboard and recover failed images", () => {
  const profile = fixture();
  profile.place.representativeMedia = [{ url: "/derived/park.jpg" }];
  profile.facets = [{ key: "nature", label: "自然・生きもの", count: 3 }];
  const html = renderGlobalPlaceDetailPage({ profile, lang: "ja", viewerAuthenticated: false });
  assert.match(html, /data-place-atlas-theme="nature"/);
  assert.match(html, /data-place-atlas-image/);

  type Listener = (event: { key?: string; preventDefault(): void }) => void;
  const themeListeners = new Map<string, Listener>();
  const imageListeners = new Map<string, Listener>();
  const attributes = new Map([ ["aria-pressed", "false"], ["data-place-atlas-theme", "nature"] ]);
  const selectedClasses = new Set<string>();
  const figureClasses = new Set<string>();
  const themeEvents: Array<{ type: string; detail: { theme: string; open: boolean } }> = [];
  const imageEvents: Array<{ type: string; detail: { src: string } }> = [];
  let imageRemoved = false;
  const theme = {
    addEventListener: (type: string, listener: Listener) => themeListeners.set(type, listener),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    classList: {
      toggle(name: string, enabled: boolean) {
        if (enabled) selectedClasses.add(name);
        else selectedClasses.delete(name);
      },
    },
    dispatchEvent: (event: typeof themeEvents[number]) => themeEvents.push(event),
  };
  const image = {
    currentSrc: "/derived/park.jpg",
    addEventListener: (type: string, listener: Listener) => imageListeners.set(type, listener),
    dispatchEvent: (event: typeof imageEvents[number]) => imageEvents.push(event),
    closest: (selector: string) => selector === "figure" ? { classList: { add: (name: string) => figureClasses.add(name) } } : null,
    remove: () => { imageRemoved = true; },
  };
  const root = {
    querySelectorAll: (selector: string) => selector === "[data-place-atlas-theme]" ? [theme] : selector === "[data-place-atlas-image]" ? [image] : [],
  };
  const context = vm.createContext({
    URL,
    window: {},
    document: {
      getElementById: (id: string) => id === "global-place-detail" ? root : null,
      querySelectorAll: () => [],
      querySelector: () => null,
    },
    CustomEvent: class {
      constructor(public type: string, public options: { detail: unknown }) {}
      get detail() { return this.options.detail; }
    },
  });
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/gu)) {
    new vm.Script(match[1]!).runInContext(context);
  }

  const click = themeListeners.get("click");
  const keydown = themeListeners.get("keydown");
  const imageError = imageListeners.get("error");
  assert.ok(click, "the emitted detail page must bind theme clicks");
  assert.ok(keydown, "the emitted detail page must bind keyboard activation");
  assert.ok(imageError, "the emitted detail page must bind image recovery");
  click({ preventDefault() {} });
  assert.equal(attributes.get("aria-pressed"), "true");
  assert.equal(selectedClasses.has("is-selected"), true);

  let prevented = 0;
  keydown({ key: "Enter", preventDefault: () => { prevented += 1; } });
  assert.equal(attributes.get("aria-pressed"), "false");
  keydown({ key: " ", preventDefault: () => { prevented += 1; } });
  assert.equal(attributes.get("aria-pressed"), "true");
  keydown({ key: "ArrowDown", preventDefault: () => { prevented += 1; } });
  assert.equal(attributes.get("aria-pressed"), "true");
  assert.equal(prevented, 2);
  assert.equal(themeEvents.length, 3);
  assert.equal(themeEvents[0]?.type, "ikimon:place-atlas-theme-open");
  assert.equal(themeEvents[0]?.detail.theme, "nature");
  assert.equal(themeEvents[0]?.detail.open, true);

  imageError({ preventDefault() {} });
  assert.equal(imageRemoved, true);
  assert.equal(figureClasses.has("is-image-error"), true);
  assert.equal(imageEvents[0]?.type, "ikimon:place-atlas-image-error");
  assert.equal(imageEvents[0]?.detail.src, "/derived/park.jpg");
});

function profileWithRecords(count: number) {
  const records: PlaceAtlasSourceRecord[] = Array.from({ length: count }, (_, index) => ({
    recordId: `record-${index + 1}`,
    observedAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    contributorKey: `contributor-${index + 1}`,
    displayName: `クスノキ ${index + 1}`,
    mediaUrl: `/thumb/400/asset-${index + 1}`,
    mediaKind: "photo",
    identificationStatus: "confirmed",
  }));
  return buildPlaceAtlasProfile({
    placeRef: { kind: "osm_area", entityKey: "osm:way:125727939", osmType: "way", osmId: 125727939 },
    place: { name: "常磐公園", type: "park", localityLabel: "静岡県 静岡市", description: "まちなかの公園です。", canonicalPlaceId: "plc_e3293ec4bb9288a0", multilingualNames: { ja: "常磐公園", en: "Tokiwa Park" } },
    records,
    recordSetComplete: true,
    locationMode: "osm_area",
    minimumPublicRecords: 3,
    contributorCountAllowed: false,
    policy: { placeVisibility: "public", recordingPolicy: "check_rules", publicLocationMode: "place", contributionCtaMode: "check_rules", ruleSource: "official", ruleUrl: null, reason: "recording_rules_unverified" },
    sources: ["canonical_place_registry"],
    generatedAt: "2026-09-15T00:00:00.000Z",
  });
}

test("place detail reaches the mock layout: photo hero, record and save buttons, stats card, record mosaic", () => {
  const html = renderGlobalPlaceDetailPage({ profile: profileWithRecords(3), lang: "ja", viewerAuthenticated: true });
  assert.match(html, /class="gpd-hero has-photo"/);
  assert.match(html, /<h1 id="gpd-title">常磐公園<\/h1>/);
  assert.match(html, /この場所で記録する/);
  assert.match(html, /href="\/ja\/record\?placeId=plc_e3293ec4bb9288a0"/);
  assert.match(html, /data-zukan-save/);
  assert.match(html, /class="gpd-stats"/);
  assert.match(html, /<strong>3<\/strong><span>記録<\/span>/);
  assert.match(html, /この場所の記録<\/h2><a href="\/ja\/records\?view=public">すべて見る/);
  assert.match(html, /gpd-mosaic gpd-mosaic-3/);
  assert.match(html, /場所について詳しく見る/);
  assert.match(html, /確認済み/);
  assert.match(html, /<dialog class="gpd-sheet" id="gpd-share-sheet"/);
  assert.match(html, /リンクをコピーする/);
  assert.match(html, /メールで送る/);
  assert.match(html, /リンクを知っている人は、このページを見られます。/);
});

test("place detail CTA row wraps into equal columns so the primary label stays on one line at 375px", () => {
  const html = renderGlobalPlaceDetailPage({ profile: profileWithRecords(3), lang: "ja", viewerAuthenticated: false });
  assert.ok(html.includes(".gpd-cta{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))"));
  assert.ok(!html.includes(".gpd-cta{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px}"));
});

test("place detail with no records shows the invitation instead of zero counts", () => {
  const html = renderGlobalPlaceDetailPage({ profile: profileWithRecords(0), lang: "ja", viewerAuthenticated: false });
  assert.match(html, /この場所の記録は、まだありません/);
  assert.match(html, /この場所の図鑑がここから始まります/);
  assert.doesNotMatch(html, /class="gpd-stats"/);
  assert.doesNotMatch(html, /class="gpd-mosaic/);
  assert.match(html, /この場所で記録する/);
});

test("place detail does not claim zero records while public records are suppressed for privacy", () => {
  const html = renderGlobalPlaceDetailPage({ profile: profileWithRecords(2), lang: "ja", viewerAuthenticated: false });
  assert.match(html, /記録が集まり始めています/);
  assert.doesNotMatch(html, /この場所の記録は、まだありません/);
  assert.doesNotMatch(html, /class="gpd-stats"/);
});
