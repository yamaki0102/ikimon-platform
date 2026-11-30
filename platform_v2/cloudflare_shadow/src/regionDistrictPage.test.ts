import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import type { Env } from "./core/env";
import * as flagDef from "./flags/REGION_PAGE_V1_ENABLED";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { seedExt } from "./externalAggregation/regionShelf.testkit";
import { renderDistrictPage, type DistrictPageData } from "./regionDistrictPage";

test("REGION_PAGE_V1_ENABLED flag registered off by default in zukan_region", () => {
  assert.equal(flagDef.flag, "REGION_PAGE_V1_ENABLED");
  assert.equal(flagDef.lane, "zukan_region");
  assert.equal(flagDef.staging, false);
  assert.equal(flagDef.production, false);
  assert.ok(PROTOTYPE_FLAGS.some((f) => f.flag === "REGION_PAGE_V1_ENABLED"));
});

test("renderDistrictPage renders all shelves, quotes external events without images, deduplicates photos, and matches zero-state copy", () => {
  const fullData: DistrictPageData = {
    prefLabel: "静岡県",
    cityLabel: "浜松市",
    cityHref: "/ja/regions/jp/shizuoka/hamamatsu",
    wardLabel: "浜名区",
    districtLabel: "都田",
    districtFullLabel: "浜松市浜名区都田町",
    photos: [
      { observationId: "obs_1", photoUrl: "https://zukan.earth/derived/a.webp", placeName: "連理の木の下で", dateLabel: "11月30日" },
      { observationId: "obs_2", photoUrl: "https://zukan.earth/derived/b.webp", placeName: "都田川の近く", dateLabel: "11月24日" },
    ],
    places: [
      { id: "plc_renri", name: "連理の木の下で", primaryCategory: "nature", summary: "自然共生サイト ・ 大きな連理の木がある場所", photoUrl: "https://zukan.earth/derived/p1.webp" },
      { id: "plc_cafe", name: "Cafe LENRI", primaryCategory: "eat", summary: "カフェ", photoUrl: null },
    ],
    events: [
      { id: "ev_1", title: "冬の観察会", dateText: "12月21日（土）10:00", metaText: "連理の木の下で", href: "/ja/events/ev_1/preview" },
    ],
    extEvents: [
      {
        event_id: "xe_1",
        title: "都田の朝市",
        starts_at: "2026-12-14T09:30:00+09:00",
        ends_at: null,
        all_day: false,
        venue_name: "都田町",
        organizer_name: "都田町内会",
        url: "https://example.jp/ev/1",
        source_name: "浜松市の行事一覧",
        fetched_at: "2026-11-30T08:00:00Z",
      },
    ],
    jobs: [
      {
        job_id: "xj_1",
        title: "れんり農園の収穫の手伝い",
        employer_name: "愛管株式会社",
        work_place_label: "都田町",
        employment_type: null,
        deadline_at: "2027-01-10",
        deadline_conflict: false,
        source_names: ["事業者公式", "ハローワーク"],
        href: "/ja/regions/jp/shizuoka/hamamatsu/jobs/xj_1",
      },
    ],
    orgs: [
      { id: "org_1", name: "愛管株式会社", summary: "都田町", href: "/ja/places/plc_renri" },
    ],
  };

  const fullHtml = renderDistrictPage({
    data: fullData,
    lang: "ja",
    authenticated: false,
    pathname: "/ja/regions/jp/shizuoka/hamamatsu/hamana/miyakoda",
    cspNonce: "nonce-1",
  });
  assert.match(fullHtml, /都田で集まった場所と行事、募集をまとめています。/);
  assert.doesNotMatch(fullHtml, /上の階層は浜松市の面です/);
  assert.match(fullHtml, /data-district-photos="1"/);
  assert.match(fullHtml, /data-district-places="1"/);
  assert.match(fullHtml, /自然を歩く/);
  assert.match(fullHtml, /食べる・飲む/);
  assert.match(fullHtml, /出典：浜松市の行事一覧/);
  assert.match(fullHtml, /元のページへ/);
  assert.match(fullHtml, /掲載元 2つ：事業者公式・ハローワーク/);
  assert.match(fullHtml, /応募は元のページ/);

  const zeroHtml = renderDistrictPage({
    data: { ...fullData, photos: [], events: [], extEvents: [], jobs: [], orgs: [] },
    lang: "ja",
    authenticated: false,
    pathname: "/ja/regions/jp/shizuoka/hamamatsu/hamana/miyakoda",
    cspNonce: "nonce-2",
  });
  assert.match(zeroHtml, /都田で集まった場所をまとめています。/);
  assert.doesNotMatch(zeroHtml, /data-district-photos/);
  assert.doesNotMatch(zeroHtml, /data-district-events/);
  assert.doesNotMatch(zeroHtml, /data-district-ext-events/);
  assert.doesNotMatch(zeroHtml, /data-district-jobs/);
  assert.doesNotMatch(zeroHtml, /data-district-orgs/);
});

test("district route returns 404 when REGION_PAGE_V1_ENABLED is off and 200 with real data when on", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  sqlite.exec(`
    INSERT INTO places (place_id, canonical_name, canonical_name_normalized, place_kind, public_profile_status, municipality, prefecture, locality_label, public_summary)
    VALUES ('plc_m1', '連理の木の下で', '連理の木の下で', 'nature_area', 'published', '浜松市', '静岡県', '浜松市浜名区都田町', '自然共生サイト');
    INSERT INTO place_category_assignments (place_id, primary_category, status, source, rule_id, decided_at)
    VALUES ('plc_m1', 'nature', 'confirmed', 'rule', 'z-nature', '2026-11-30T00:00:00Z');
  `);
  const envBase = { ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db } as unknown as Env;
  const get = (path: string, rollouts: Record<string, unknown>) =>
    worker.fetch(
      new Request(`https://zukan.earth${path}`),
      { ...envBase, ZUKAN_FEATURE_ROLLOUTS: JSON.stringify(rollouts) } as unknown as Env,
      undefined as never,
    );

  const offRes = await get("/ja/regions/jp/shizuoka/hamamatsu/hamana/miyakoda", { REGION_SURFACE_V1_ENABLED: { state: "all" }, REGION_PAGE_V1_ENABLED: { state: "off" } });
  assert.equal(offRes.status, 404);

  const onRes = await get("/ja/regions/jp/shizuoka/hamamatsu/hamana/miyakoda", { REGION_SURFACE_V1_ENABLED: { state: "all" }, REGION_PAGE_V1_ENABLED: { state: "all" } });
  assert.equal(onRes.status, 200);
  const html = await onRes.text();
  assert.match(html, /連理の木の下で/);
  assert.match(html, /自然を歩く/);
});
