import assert from "node:assert/strict";
import test from "node:test";
import { renderFrontPageMain, type FrontPageInput } from "./zukanFrontPage";
import { buildFrontPageInput, type ZukanTopPageData } from "./zukanTopPage";

const baseInput: FrontPageInput = {
  prefix: "/ja",
  lang: "ja",
  editionLabel: "浜松市版",
  dateLabel: "2026年12月12日（土）",
  hero: {
    photoUrl: "https://example.invalid/hero.webp",
    headline: "クロロウタケ",
    lead: "連理の木の下でで見つけた、クロロウタケの記録です。",
    meta: "連理の木の下で・12月9日の記録から",
    href: "/ja/observations/rec1",
  },
  slots: [
    { label: "見かけた", photoUrl: "https://example.invalid/a.webp", caption: "アオサギ", href: "/ja/observations/rec2" },
    { label: "なつかしい", photoUrl: "https://example.invalid/b.webp", caption: "連理の木の下で・去年の12月", href: "/ja/observations/rec3" },
  ],
  basic: { title: "駅前の朝市", sub: "12月13日", href: "/ja/community/events/ev1" },
  todayRecords: [{ dateLabel: "12月9日", headline: "クロロウタケ", href: "/ja/observations/rec1" }],
};

test("front page renders the masthead, hero, filled slots, basic row and today's records", () => {
  const html = renderFrontPageMain(baseInput);
  assert.match(html, /浜松市版/);
  assert.match(html, /2026年12月12日（土）/);
  assert.match(html, /クロロウタケ/);
  assert.match(html, /見かけた/);
  assert.match(html, /なつかしい/);
  assert.match(html, /町のきほん/);
  assert.match(html, /駅前の朝市/);
  assert.match(html, /きょうの記録/);
  assert.doesNotMatch(html, /たべた/);
  assert.doesNotMatch(html, /天気|晴れ|雨/);
});

test("zero front page leads with the blank, stands on town basics, and names the neighbor town", () => {
  const html = renderFrontPageMain({
    ...baseInput,
    hero: null,
    slots: [],
    basic: null,
    todayRecords: [],
    zero: {
      townLabel: "春野町",
      basicsRows: [
        { kind: "place", title: "気田川", sub: "川の場所", href: "/ja/places/keta" },
        { kind: "event", title: "春野の朝市", sub: "日曜 9時〜", href: "/ja/community/events" },
        { kind: "job", title: "お茶の収穫の手伝い", sub: "春野町", href: "/ja/regions/jp/shizuoka/hamamatsu/haruno/jobs" },
      ],
      neighbor: { fromLabel: "となりの町から（水窪町）", photoUrl: "https://example.invalid/n.webp", caption: "朝のあおさぎ", sub: "水窪川・となり町の記録から", href: "/ja/observations/n1" },
    },
  });
  assert.match(html, /data-zk-front-page="zero"/);
  assert.match(html, /この町の1面は、まだ空いています。/);
  assert.match(html, /最初の1枚を記録する/);
  assert.match(html, /気田川/);
  assert.match(html, /お茶の収穫の手伝い/);
  assert.match(html, /となりの町から（水窪町）/);
  assert.doesNotMatch(html, /zfp-hero-band|きょうの記録/);
});

test("front page omits empty blocks instead of filling them", () => {
  const html = renderFrontPageMain({ ...baseInput, hero: null, slots: [], basic: null, todayRecords: [] });
  assert.doesNotMatch(html, /zfp-hero|zfp-slots|zfp-basic|zfp-today/);
  assert.match(html, /浜松市版/);
});

test("front page renders the jobs column only when the shelf has items", () => {
  const withJobs = buildFrontPageInput(topData({
    frontJobs: {
      total: 12,
      items: [{
        job_id: "xj_1", title: "浜松の畑の手伝い", organizer_name: "れんり農園", place_label: "浜松市",
        place_address: null, employment_type: "パート", pay_text: "時給1,100円", deadline_at: "2026-12-31",
        category: null, source_names: ["れんり農園"], last_seen_at: "2026-12-17T00:00:00Z", conflicts: [],
        href: "/ja/regions/jp/shizuoka/hamamatsu/jobs/xj_1",
      }],
    },
  }), "/ja", false);
  const html = renderFrontPageMain(withJobs);
  assert.match(html, /仕事欄/);
  assert.match(html, /data-job-id="xj_1"/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/jobs\/xj_1"/);
  const without = renderFrontPageMain(buildFrontPageInput(topData({ frontJobs: { items: [], total: 0 } }), "/ja", false));
  assert.doesNotMatch(without, /仕事欄/);
});

const topData = (over: Partial<ZukanTopPageData>): ZukanTopPageData => ({
  heroPhotos: [],
  eventSectionHeading: "",
  eventFallbackTier: "recent_records",
  upcomingEvents: [],
  pastEventCards: [],
  recentPublicRecords: [],
  frontJobs: null,
  placesStrip: [],
  libraryGroups: [],
  oneYearPair: null,
  ...over,
});

test("builder fills the spotted slot from a taxon record and never invents a food slot", () => {
  const input = buildFrontPageInput(
    topData({
      recentPublicRecords: [
        { observationId: "r1", title: "連理の木の下で", placeName: "連理の木の下で", taxonLabel: "クロロウタケ", photoUrl: "https://example.invalid/1.webp", dateLabel: "12月9日", href: "/ja/observations/r1" },
        { observationId: "r2", title: "佐鳴湖", placeName: "佐鳴湖", taxonLabel: "アオサギ", photoUrl: "https://example.invalid/2.webp", dateLabel: "12月9日", href: "/ja/observations/r2" },
      ],
    }),
    "/ja",
    false,
  );
  assert.equal(input.hero?.headline, "クロロウタケ");
  assert.deepEqual(input.slots.map((s) => s.label), ["見かけた"]);
  assert.equal(input.basic?.href, "/ja/regions/jp/shizuoka/hamamatsu");
});

test("builder uses the year-ago pair for the nostalgic slot and the first event for the basic row", () => {
  const input = buildFrontPageInput(
    topData({
      upcomingEvents: [{ sessionId: "e1", title: "駅前の朝市", dateLabel: "12月13日", organizerLabel: "", href: "/ja/community/events/e1" }],
      oneYearPair: {
        kind: "year_ago",
        placeName: "連理の木の下で",
        photos: [{ observationId: "y1", photoUrl: "https://example.invalid/y.webp", monthLabel: "去年の12月", href: "/ja/observations/y1" }],
      },
    }),
    "/ja",
    false,
  );
  assert.deepEqual(input.slots.map((s) => s.label), ["なつかしい"]);
  assert.equal(input.basic?.title, "駅前の朝市");
});
