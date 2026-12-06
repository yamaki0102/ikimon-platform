import assert from "node:assert/strict";
import test from "node:test";
import { migratedDb } from "./sqliteDb.testkit";
import { getFacilityPage } from "./facilityPage";

const TODAY = "2026-01-15";
const LAST_SEEN = "2026-01-15T00:00:00Z";

function seeded() {
  const { sqlite, db } = migratedDb();
  sqlite.exec(`
    INSERT INTO ext_orgs (org_id, org_type, display_name, identity_level, created_at, updated_at) VALUES
      ('org_unit3_op', 'operator', 'テスト運営法人', 'registry', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('org_unit3_other', 'operator', '別法人', 'registry', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

    INSERT INTO ext_facilities (facility_id, facility_kind, name, operator_org_id, registry_key, registry_source, address_text, prefecture, city_name, city_unit_id, town_label, phone, attributes_json, status, created_at, updated_at) VALUES
      ('fac_unit3_1', 'hospital', 'テスト施設1', 'org_unit3_op', 'rk_unit3_1', 'shizuoka_medical_institution_list', '静岡県テスト市1-1', '静岡県', 'テスト市', '22100', 'テスト町', '000-0000-0001', '{"beds":120}', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('fac_unit3_2', 'hospital', 'テスト施設2', 'org_unit3_op', 'rk_unit3_2', 'test', '静岡県テスト市2-2', '静岡県', 'テスト市', '22100', 'テスト町', '000-0000-0002', '{"beds":80}', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('fac_unit3_3', 'clinic', 'テスト施設3', NULL, 'rk_unit3_3', 'test', '静岡県テスト市3-3', '静岡県', 'テスト市', '22100', 'テスト町', '000-0000-0003', '{}', 'active', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

    UPDATE ext_facilities
       SET source_url = 'https://example.com/facilities/unit3_1', confirmed_at = '2026-01-05T00:00:00Z'
     WHERE facility_id = 'fac_unit3_1';

    INSERT INTO ext_sources (source_id, name, operator, listing_url, method, terms_status, enabled, facility_id) VALUES
      ('src_unit3_fac', '施設1採用ページ', 'テスト', 'https://example.com/facilities/unit3_1/careers', 'manual', 'conditional', 1, 'fac_unit3_1');

    INSERT INTO ext_places (place_id, zukan_place_id, name, lat, lng, city_unit_id, created_at, address_text) VALUES
      ('pl_unit3_1', NULL, 'テスト施設1', 34.7, 137.7, '22100', '2026-01-01T00:00:00Z', '静岡県テスト市1-1');

    INSERT INTO ext_sources (source_id, name, operator, listing_url, method, terms_status, enabled) VALUES
      ('src_unit3', 'テスト求人', 'テスト', 'https://example.com/jobs', 'csv', 'conditional', 1);

    INSERT INTO ext_source_records (record_id, source_id, external_ref, url, kind, raw_json, content_hash, first_seen_at, last_seen_at) VALUES
      ('rec_unit3_1', 'src_unit3', 'unit3-1', 'https://example.com/jobs/j1', 'job', '{}', 'h1', '2026-01-01T00:00:00Z', '${LAST_SEEN}'),
      ('rec_unit3_2', 'src_unit3', 'unit3-2', 'https://example.com/jobs/j2', 'job', '{}', 'h2', '2026-01-01T00:00:00Z', '${LAST_SEEN}'),
      ('rec_unit3_3', 'src_unit3', 'unit3-3', 'https://example.com/jobs/j3', 'job', '{}', 'h3', '2026-01-01T00:00:00Z', '${LAST_SEEN}'),
      ('rec_unit3_4', 'src_unit3', 'unit3-4', 'https://example.com/jobs/j4', 'job', '{}', 'h4', '2026-01-01T00:00:00Z', '${LAST_SEEN}'),
      ('rec_unit3_5', 'src_unit3', 'unit3-5', 'https://example.com/jobs/j5', 'job', '{}', 'h5', '2026-01-01T00:00:00Z', '${LAST_SEEN}');

    INSERT INTO ext_item_sources (item_kind, item_id, record_id, role) VALUES
      ('job', 'J1', 'rec_unit3_1', 'listing'),
      ('job', 'J2', 'rec_unit3_2', 'listing'),
      ('job', 'J3', 'rec_unit3_3', 'listing'),
      ('job', 'J4', 'rec_unit3_4', 'listing'),
      ('job', 'J5', 'rec_unit3_5', 'listing');

    INSERT INTO ext_jobs (job_id, org_id, title, category, employment_type, pay_text, deadline_at, summary_short, status, city_unit_id, updated_at) VALUES
      ('J1', 'org_unit3_op', '看護師募集', '医療', '正社員', '月給30万円', '2026-02-28', '病棟での看護業務', 'active', '22100', '2026-01-10T00:00:00Z'),
      ('J2', 'org_unit3_op', '事務員募集', '事務', 'パート', '時給1200円', NULL, '受付事務', 'active', '22100', '2026-01-12T00:00:00Z'),
      ('J3', 'org_unit3_op', '施設2の求人', '医療', '正社員', '月給28万円', NULL, '施設2の業務', 'active', '22100', '2026-01-11T00:00:00Z'),
      ('J4', 'org_unit3_op', 'ゲート外の求人', '医療', '契約社員', '月給25万円', NULL, 'ゲート外', 'active', NULL, '2026-01-13T00:00:00Z'),
      ('J5', 'org_unit3_other', '別法人の求人', '事務', '正社員', '月給22万円', NULL, '別法人の業務', 'active', '22100', '2026-01-14T00:00:00Z');

    UPDATE ext_jobs SET place_id = 'pl_unit3_1' WHERE job_id = 'J1';

    INSERT INTO ext_job_facilities (job_id, facility_id, match_basis, created_at) VALUES
      ('J1', 'fac_unit3_1', 'name', '2026-01-01T00:00:00Z'),
      ('J3', 'fac_unit3_2', 'name', '2026-01-01T00:00:00Z');
  `);
  return { sqlite, db };
}

test("facility F1 returns its own job and the operator's unattributed job", async () => {
  const { db } = seeded();
  const page = await getFacilityPage(db, "fac_unit3_1", TODAY);
  assert.ok(page);
  assert.equal(page.facility.facilityId, "fac_unit3_1");
  assert.equal(page.facility.name, "テスト施設1");
  assert.deepEqual(page.facility.operator, { orgId: "org_unit3_op", displayName: "テスト運営法人" });
  assert.equal(page.facility.attributes?.beds, 120);
  assert.equal(page.facility.registrySource, "静岡県オープンデータ「医療機関一覧」");
  assert.equal(page.facility.sourceUrl, "https://example.com/facilities/unit3_1");
  assert.equal(page.facility.confirmedAt, "2026-01-05T00:00:00Z");
  assert.equal(page.facility.zukanPlaceId, null);
  assert.equal(page.facility.careersUrl, "https://example.com/facilities/unit3_1/careers");

  assert.deepEqual(page.ownJobs.map((c) => c.jobId), ["J1"]);
  assert.ok(page.operatorJobs);
  assert.deepEqual(page.operatorJobs.map((c) => c.jobId), ["J2"]);
  assert.equal(page.operatorJobs[0]!.operatorName, "テスト運営法人");
  assert.equal(page.operatorJobs[0]!.sourceId, "src_unit3");

  const visible = [...page.ownJobs, ...page.operatorJobs].map((c) => c.jobId);
  assert.ok(!visible.includes("J3"));
  assert.ok(!visible.includes("J4"));
  assert.ok(!visible.includes("J5"));
});

test("facility without an operator returns null operatorJobs and empty ownJobs", async () => {
  const { db } = seeded();
  const page = await getFacilityPage(db, "fac_unit3_3", TODAY);
  assert.ok(page);
  assert.equal(page.facility.operator, null);
  assert.equal(page.operatorJobs, null);
  assert.deepEqual(page.ownJobs, []);
});

test("unknown facility id returns null", async () => {
  const { db } = seeded();
  assert.equal(await getFacilityPage(db, "fac_unit3_missing", TODAY), null);
});

test("job card fields pass through from the job row", async () => {
  const { db } = seeded();
  const page = await getFacilityPage(db, "fac_unit3_1", TODAY);
  assert.ok(page);
  assert.deepEqual(page.ownJobs[0], {
    jobId: "J1",
    title: "看護師募集",
    category: "医療",
    employmentType: "正社員",
    payText: "月給30万円",
    deadlineAt: "2026-02-28",
    summaryShort: "病棟での看護業務",
    updatedAt: "2026-01-10T00:00:00Z",
    placeName: "テスト施設1",
    placeAddress: "静岡県テスト市1-1",
    sourceId: "src_unit3",
    sourceName: "テスト求人",
    sourceUrl: "https://example.com/jobs",
    lastSeenAt: LAST_SEEN,
    jobCityName: null,
  });
});

test("unknown registry source key passes through unchanged", async () => {
  const { db } = seeded();
  const page = await getFacilityPage(db, "fac_unit3_2", TODAY);
  assert.equal(page?.facility.registrySource, "test");
});
