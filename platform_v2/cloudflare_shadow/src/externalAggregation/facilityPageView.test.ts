import assert from "node:assert/strict";
import { test } from "node:test";
import { expandDepartments, formatPayHtml, renderFacilityPage } from "./facilityPageView";
import type { FacilityPage, FacilityPageJobCard } from "./facilityPage";

test("departments expand only unambiguous abbreviations and keep the total", () => {
  const { names, total } = expandDepartments("内;精;神内;リハ;透内;脳心内");
  assert.deepEqual(names, ["内科", "精神科", "神経内科", "リハビリテーション科"]);
  assert.equal(total, 6);
});

test("pay text breaks at education segments and year-income, bolds amounts, separates the trailing condition", () => {
  const html = formatPayHtml("高卒／月給205,000～255,000円 大卒／月給235,000～255,000円 年収例530万円 35歳入社1年目 (残業20時間､夜勤交替手当含む)");
  assert.ok(html.includes("高卒／<b>月給205,000～255,000円</b><br>大卒／<b>月給235,000～255,000円</b><br>年収例<b>530万円</b> 35歳入社1年目"));
  assert.ok(html.includes('<br><span class="cond">(残業20時間､夜勤交替手当含む)</span>'));
});

const card = (over: Partial<FacilityPageJobCard>): FacilityPageJobCard => ({
  jobId: "job_1",
  title: "薬剤師（臨時職員・育休代替）",
  category: null,
  employmentType: "臨時職員",
  payText: null,
  deadlineAt: null,
  summaryShort: null,
  updatedAt: "2026-12-06T00:00:00Z",
  placeName: "浜松医療センター",
  placeAddress: "浜松市中央区富塚町328",
  sourceId: "J2-05",
  sourceName: "浜松市医療公社",
  sourceUrl: "https://example.jp/recruit",
  lastSeenAt: "2026-12-06T01:00:00Z",
  jobCityName: "浜松市",
  ...over,
});

const basePage = (over: Partial<FacilityPage>): FacilityPage => ({
  facility: {
    facilityId: "fac_c31d5b53d8fe0f53",
    name: "浜松医療センター",
    facilityKind: "hospital",
    addressText: "静岡県浜松市中央区富塚町328",
    cityName: "浜松市",
    townLabel: "富塚町",
    phone: "053-453-7111",
    attributes: { departments: "内;リハ", beds: 606 },
    registrySource: "静岡県オープンデータ「医療機関一覧」",
    sourceUrl: "https://example.jp/list",
    confirmedAt: "2026-12-06",
    zukanPlaceId: null,
    careersUrl: "https://www.hmedc.or.jp/recruit/",
    operator: { orgId: "org_1", displayName: "公益財団法人 浜松市医療公社" },
  },
  ownJobs: [card({})],
  operatorJobs: null,
  ...over,
});

test("facility page renders facts, careers link, own jobs with address and fetched date", () => {
  const html = renderFacilityPage({ page: basePage({}), authenticated: false });
  assert.ok(html.includes("浜松医療センター"));
  assert.ok(html.includes("静岡県浜松市中央区富塚町328"));
  assert.ok(html.includes("053-453-7111"));
  assert.ok(html.includes("リハビリテーション科"));
  assert.ok(html.includes("606床"));
  assert.ok(html.includes("https://www.hmedc.or.jp/recruit/"));
  assert.ok(html.includes("現在の募集（1件）"));
  assert.ok(html.includes("浜松市中央区富塚町328"));
  assert.ok(html.includes("取得日："));
  assert.ok(html.includes(">2026年12月6日<"));
  assert.ok(html.includes("給与などの条件は出典で確認できます"));
  assert.ok(html.includes("/ja/regions/jp/shizuoka/hamamatsu/jobs/job_1") || html.includes("jobs/job_1"));
  assert.ok(!html.includes("運営法人（"));
});

test("operator jobs render in their own section, not counted as the facility's", () => {
  const page = basePage({
    operatorJobs: [{ ...card({ jobId: "job_2", title: "事務職員" }), operatorName: "公益財団法人 浜松市医療公社" }],
  });
  const html = renderFacilityPage({ page, authenticated: false });
  assert.ok(html.includes("運営法人（公益財団法人 浜松市医療公社）の募集（1件）"));
  assert.ok(html.includes("勤務先の施設は特定されていません"));
  assert.ok(html.includes("現在の募集（1件）"));
});

test("a facility without jobs or careers link renders basic info only", () => {
  const page = basePage({ ownJobs: [], facility: { ...basePage({}).facility, careersUrl: null } });
  const html = renderFacilityPage({ page, authenticated: false });
  assert.ok(!html.includes("現在の募集（"));
  assert.ok(!html.includes("採用ページを見る"));
  assert.ok(html.includes("施設情報の出典"));
});
