import assert from "node:assert/strict";
import test from "node:test";
import type { PlaceAtlasProfile } from "../../src/services/placeAtlasContract";
import { buildPlaceEDiscovery } from "./placeDetailE";
import { renderGlobalPlaceDetailPage } from "./placeDetailPage";
import { renderRecordPlaceAndTimeHtml } from "./zukanRecordPlaceAndTime";

const NOW = new Date("2026-11-27T03:00:00Z");

function record(n: number, name: string, mediaUrl: string | null = `https://img.example/${n}.jpg`) {
  return { recordId: `rec_${n}`, observedAt: `2026-11-${10 + n}T01:00:00Z`, displayName: name, href: `/ja/observations/rec_${n}`, mediaUrl, mediaKind: "photo" as const, taxonGroup: null, themes: [], identificationStatus: "confirmed" as const };
}

function profile(over: Partial<PlaceAtlasProfile> = {}): PlaceAtlasProfile {
  return {
    version: 1,
    placeRef: { kind: "osm_area", entityKey: "osm:way:1", osmType: "way", osmId: 1 },
    place: { name: "連理の木の下で", type: "park", localityLabel: "浜松市中央区", description: null, representativeMedia: [{ url: "https://img.example/rep.jpg" }], canonicalPlaceId: "plc_etest" },
    summary: { recordCount: 128, contributorCount: null, firstRecordedAt: "2024-04-01T00:00:00Z", latestRecordedAt: "2026-11-24T00:00:00Z" },
    facets: [], highlights: [],
    recentRecords: [1, 2, 3, 4, 5, 6].map((n) => record(n, `クスノキ${n}`)),
    guide: null, memories: [], facilities: [],
    policy: { placeVisibility: "public", recordingPolicy: "check_rules", publicLocationMode: "place", contributionCtaMode: "check_rules", ruleSource: "official", ruleUrl: null, reason: "recording_rule" },
    dataGaps: [],
    publication: { status: "published", suppressedSections: [], locationMode: "osm_area" },
    provenance: { generatedAt: "2026-11-01T00:00:00Z", profileVersion: "place_atlas_profile/v1", sources: ["place_registry"], sourceReferences: [{ sourceType: "osm_way", sourceId: "1" }, { sourceType: "hamamatsu_cultural_property", sourceId: "x" }] },
    ...over,
  } as unknown as PlaceAtlasProfile;
}

function empty(): PlaceAtlasProfile {
  return profile({ summary: { recordCount: 0, contributorCount: null, firstRecordedAt: null, latestRecordedAt: null }, recentRecords: [] });
}

const render = (p: PlaceAtlasProfile, extra: Record<string, unknown> = {}) =>
  renderGlobalPlaceDetailPage({ profile: p, lang: "ja", viewerAuthenticated: true, savedStateAvailable: false, now: NOW, ...extra });

const mainOf = (html: string) => html.slice(html.indexOf("data-place-e-v2"), html.indexOf('id="gpd-details"'));

test("switch off and e2:false render identical legacy page", () => {
  assert.equal(render(profile()), render(profile(), { e2: false }));
  assert.doesNotMatch(render(profile()), /data-place-e-v2/);
});

test("E1: hero title, action row, supported stats, mosaic, record rows and details", () => {
  const html = render(profile(), { e2: true });
  const main = mainOf(html);
  assert.match(main, /data-pe-hero/);
  assert.match(main, /<h1 id="gpd-title" class="pe-name">連理の木の下で<\/h1>/);
  assert.match(main, /data-pe-hero>[\s\S]*<h1[\s\S]*浜松市中央区/);
  assert.match(main, /class="pe-actions"[\s\S]*data-pe-record[\s\S]*data-pe-stats><div><dd>128<\/dd><dt>記録/);
  assert.match(main, /<dd>2024<\/dd><dt>記録の始まり/);
  assert.doesNotMatch(main, /図鑑に掲載|data-pe-chips/);
  assert.match(main, /href="\/ja\/places\/plc_etest\/records">すべて見る/);
  assert.match(main, /クスノキ1[\s\S]*11月11日 ・ 確認済み/);
  assert.match(main, /data-pe-strip/);
  assert.equal((main.match(/class="pe-row"/g) ?? []).length, 2);
  assert.equal((main.match(/data-pe-record[ >]/g) ?? []).length, 1);
  assert.match(main, /この場所で記録する/);
  assert.match(html, /<details class="pv3-details" id="gpd-details"><summary>場所について詳しく見る<\/summary>/);
  assert.match(main, /placeId=plc_etest&amp;placeName=/);
  assert.match(main, /rep\.jpg/);
});

test("E1: no photo appears twice on the page main", () => {
  const main = mainOf(render(profile(), { e2: true }));
  const urls = [...main.matchAll(/https:\/\/img\.example\/(\d+)\.jpg/g)].map((m) => m[1]);
  const base = new Set(urls);
  const byImg = [...main.matchAll(/<img [^>]*?(?:src|srcset)="[^"]*?img\.example\/(\d+)\.jpg/g)].map((m) => m[1]);
  assert.equal(new Set(byImg).size, byImg.length);
  assert.ok(base.size >= 4);
});

test("E1: with few photos no strip, still no duplicates", () => {
  const p = profile({ recentRecords: [record(1, "クスノキ1"), record(2, "池の鯉")] });
  const main = mainOf(render(p, { e2: true }));
  assert.doesNotMatch(main, /data-pe-strip/);
  const byImg = [...main.matchAll(/<img [^>]*?(?:src|srcset)="[^"]*?img\.example\/(\d+)\.jpg/g)].map((m) => m[1]);
  assert.equal(new Set(byImg).size, byImg.length);
});

test("E3: the known empty state invites a first record and uses available place photography", () => {
  const main = mainOf(render(empty(), { e2: true }));
  assert.match(main, /data-pe-hero[\s\S]*rep\.jpg/);
  assert.match(main, /data-pe-record[\s\S]*この場所で記録する[\s\S]*data-pe-empty/);
  assert.match(main, /この場所の記録は、まだありません/);
  assert.match(main, /最初に見つけたものを残すと、この場所の図鑑がここから始まります。/);
  assert.match(main, /href="\/ja\/record\?placeId=plc_etest&amp;placeName=/);
  assert.doesNotMatch(main, /0件|data-pe-stats|data-pe-strip|data-pe-records|data-pe-seasonal|data-pe-nearby/);
  assert.equal((main.match(/data-pe-record[ >]/g) ?? []).length, 1);
});

test("E3: seasonal hints and nearby rows use public observations and complete counts", () => {
  const nearby = profile({
    recentRecords: [
      { ...record(15, "アオサギ"), taxonGroup: "bird" },
      { ...record(16, "ツバメ"), taxonGroup: "bird" },
      { ...record(17, "候補"), taxonGroup: "insect", identificationStatus: "awaiting_identification" },
      { ...record(18, "サクラ"), taxonGroup: "plant", observedAt: "2026-04-01T00:00:00Z" },
    ],
  });
  nearby.place.canonicalPlaceId = "plc_nearby";
  nearby.place.name = "東川の河川敷";
  const hidden = profile();
  hidden.policy = { ...nearby.policy!, publicLocationMode: "hidden" };
  const e2Discovery = buildPlaceEDiscovery([nearby, hidden], NOW);
  const main = mainOf(render(empty(), { e2: true, e2Discovery }));
  assert.match(main, /data-pe-seasonal[\s\S]*いまの季節に見つかるかも[\s\S]*鳥の仲間[\s\S]*この季節に見つかっています/);
  assert.match(main, /data-pe-nearby[\s\S]*近くの場所の記録[\s\S]*東川の河川敷[\s\S]*記録 128件/);
  assert.doesNotMatch(main, /昆虫の仲間|植物/);
  assert.equal(e2Discovery.seasonal.length, 1);
  assert.equal(e2Discovery.nearby.length, 1);
});

test("E3: a missing record count and suppressed records are distinct from zero", () => {
  const p = empty();
  p.summary.recordCount = null;
  p.publication.status = "partial";
  const unavailable = mainOf(render(p, { e2: true }));
  assert.match(unavailable, /data-pe-unavailable[^>]*>この場所の記録を読み込めませんでした/);
  assert.doesNotMatch(unavailable, /data-pe-empty|まだありません|0件/);
  p.publication.status = "suppressed";
  const suppressed = mainOf(render(p, { e2: true }));
  assert.match(suppressed, /data-pe-pending/);
  assert.doesNotMatch(suppressed, /data-pe-empty|data-pe-unavailable|まだありません|0件/);
});

test("E8: saved control, notice and removal use the authenticated saved state", () => {
  const savedItem = { kind: "place", objectId: "plc_etest", path: "/places/plc_etest", title: "連理の木の下で", state: "saved", revision: 4, savedAt: NOW.toISOString(), updatedAt: NOW.toISOString() };
  const saved = render(profile(), { e2: true, savedStateAvailable: true, savedItem });
  assert.match(mainOf(saved), /data-zukan-save[^>]*data-saved-revision="4" aria-pressed="true"[\s\S]*<span>保存済み<\/span>/);
  assert.match(mainOf(saved), /data-pe-saved-notice>保存した場所です。/);
  assert.match(saved, /data-pe-remove-save>保存をやめる<\/button>/);
  assert.doesNotMatch(mainOf(saved), /今週/);
  const unsaved = mainOf(render(profile(), { e2: true, savedStateAvailable: true }));
  assert.match(unsaved, /data-zukan-save[^>]*aria-pressed="false"[\s\S]*<span>保存する<\/span>/);
  const anonymous = render(profile(), { e2: true, viewerAuthenticated: false });
  assert.match(mainOf(anonymous), /login\?redirect=[^"]+">ログインして保存/);
  assert.doesNotMatch(mainOf(anonymous), /data-zukan-save|data-pe-saved-notice/);
  assert.doesNotMatch(anonymous, /data-pe-remove-save>/);
});

test("events only when supplied; credits kept", () => {
  assert.doesNotMatch(mainOf(render(profile(), { e2: true })), /data-pe-events/);
  const html = render(profile(), { e2: true, e2Events: [{ title: "冬の自然観察会", href: "/ja/events/e1", whenLabel: "12月20日（日）10:00〜" }] });
  assert.match(mainOf(html), /data-pe-events[\s\S]*冬の自然観察会/);
  assert.match(html, /data-osm-attribution/);
  assert.match(html, /出典：浜松市オープンデータ/);
});

test("record page keeps the place and shows its name", () => {
  const html = renderRecordPlaceAndTimeHtml({ lang: "ja", initialPlaceId: "plc_etest", initialPlaceName: "連理の木の下で", defaultObservedAtLocal: "" });
  assert.match(html, /name="placeId" id="record-place-id" value="plc_etest"/);
  assert.match(html, /選んだ場所: 連理の木の下で/);
});

test("escapes dynamic text", () => {
  const p = profile({ place: { name: '<script>x</script>', type: "park", localityLabel: "<b>y</b>", description: null, representativeMedia: [], canonicalPlaceId: "plc_etest" } as never });
  const main = mainOf(render(p, { e2: true }));
  assert.doesNotMatch(main, /<script>x|<b>y/);
});

test("invasive section only for confirmed invasive names; omitted otherwise", () => {
  const none = mainOf(render(profile(), { e2: true }));
  assert.doesNotMatch(none, /data-pe-invasive|外来種/);
  const recs = [record(1, "ナガエツルノゲイトウ"), record(2, "クスノキ")];
  const html = mainOf(render(profile({ recentRecords: recs }), { e2: true }));
  assert.match(html, /data-pe-invasive[\s\S]*ナガエツルノゲイトウ[\s\S]*名前が確認されています/);
  assert.doesNotMatch(html, /いません/);
  const unconfirmed = [{ ...record(1, "ナガエツルノゲイトウ"), identificationStatus: "unconfirmed" }];
  assert.doesNotMatch(mainOf(render(profile({ recentRecords: unconfirmed as never }), { e2: true })), /data-pe-invasive/);
});

test("loadPlaceLinkedEvents maps rows by field_id and tolerates failure", async () => {
  const { loadPlaceLinkedEvents } = await import("./placeInvasive");
  let bound: unknown;
  const db = { prepare: () => ({ bind: (v: unknown) => { bound = v; return { all: async () => ({ results: [{ session_id: "s1", title: "観察会", started_at: "2026-12-20T01:00:00Z", ended_at: null }] }) }; } }) };
  const out = await loadPlaceLinkedEvents(db as never, "plc_etest", "ja", () => ({ whenLabel: "12月20日" }));
  assert.equal(bound, "plc_etest");
  assert.deepEqual(out, [{ title: "観察会", href: "/ja/events/s1/preview", whenLabel: "12月20日" }]);
  const bad = { prepare: () => { throw new Error("x"); } };
  assert.deepEqual(await loadPlaceLinkedEvents(bad as never, "p", "ja", () => ({ whenLabel: "" })), []);
});

test("NOCOSIL event link hidden when flag off", () => {
  const html = render(profile(), { e2: true });
  assert.doesNotMatch(html, /data-pe-host-event|nocosil\.com/);
});

test("NOCOSIL event link shows encoded place name only when on", () => {
  const p = profile();
  p.place.name = "連理の木&下<で>";
  const main = mainOf(render(p, { e2: true, nocosilEventLink: true } as any));
  const url = "https://nocosil.com/app/start/zukan?place=" + encodeURIComponent("連理の木&下<で>");
  assert.ok(main.includes(`<a class="pe-host-btn" href="${url}" rel="noopener">ここで観察会を開く</a>`));
  assert.ok(main.includes(`<h2>観察会を開く</h2>`));
  assert.ok(main.includes(`参加する人をつのるのも、当日の連絡も、ノコシルでできます。`));
  assert.equal((main.match(/class="gpd-primary"/g) ?? []).length, 1);
  assert.doesNotMatch(main, /target="_blank"/);
});

test("region link shows only when regionLink given", () => {
  const link = { href: "/ja/regions/%E6%B5%9C%E6%9D%BE", label: "浜松の地域ページ" };
  const on = mainOf(render(profile(), { e2: true, regionLink: link }));
  assert.ok(on.includes(`<a href="${link.href}">${link.label}</a>`));
  assert.equal((on.match(/data-pe-region/g) ?? []).length, 1);
  const off = mainOf(render(profile(), { e2: true }));
  assert.doesNotMatch(off, /data-pe-region/);
  const emptyOn = mainOf(render(empty(), { e2: true, regionLink: link }));
  assert.ok(emptyOn.includes(link.label));
});

test("region events link label follows the page language", () => {
  const link = { href: "/ja/regions/%E6%B5%9C%E6%9D%BE", label: "浜松の地域ページ" };
  const on = mainOf(render(profile(), { e2: true, regionLink: link }));
  assert.ok(on.includes("この地域のイベント"));
  assert.doesNotMatch(on, /Events in this region/);
});

test("owner line shows only when ownerRecords is given and links to the latest own observation", () => {
  const on = mainOf(render(profile(), { e2: true, ownerRecords: { count: 3, latestObservationId: "obs_mine" } }));
  assert.equal((on.match(/data-pe-own/g) ?? []).length, 1);
  assert.ok(on.includes('href="/ja/observations/obs_mine"'));
  assert.ok(on.includes("あなたの記録 3件"));
  const off = mainOf(render(profile(), { e2: true }));
  assert.doesNotMatch(off, /data-pe-own/);
  const zero = mainOf(render(profile(), { e2: true, ownerRecords: { count: 0, latestObservationId: null } }));
  assert.doesNotMatch(zero, /data-pe-own/);
});
