import assert from "node:assert/strict";
import test from "node:test";
import { jobTitlesMatch, runCanonicalizeJobs } from "./canonicalizeJobs";
import { ingestFacts } from "./ingest";
import { loadExtJobDetail, loadPrefectureJobList, loadRegionJobList, loadRegionJobShelf } from "./jobs";
import { migratedDb } from "./sqliteDb.testkit";
import type { ExtractedFact } from "./types";

const T0 = "2026-11-30T00:00:00Z";
const NOW = Date.parse("2026-11-30T03:00:00Z");
const fact = (src: string, ref: string, title: string, deadline: string, o: Partial<ExtractedFact> = {}): ExtractedFact => ({
  kind: "job", source_id: src, external_ref: ref, url: `https://j.example/${ref}`, title, starts_at: "2026-11-20", ends_at: null, all_day: true,
  venue_name: null, venue_address: "静岡県浜松市", lat: null, lng: null, organizer_name: "浜松市", category: "職員募集", apply_deadline: deadline, fetched_at: T0, ...o,
});
const e1 = (ref: string, title: string, deadline: string) => fact("E1", ref, title, deadline, { organizer_name: "浜松市 健康福祉部", venue_address: "静岡県浜松市中央区1-1" });

type Sqlite = ReturnType<typeof migratedDb>["sqlite"];

function linkFacility(sqlite: Sqlite): void {
  sqlite.exec("INSERT INTO ext_facilities (facility_id,facility_kind,name,registry_key,registry_source,created_at,updated_at) VALUES ('fac_src_link','hospital','連携施設','rk_src_link','test','2026-11-01T00:00:00Z','2026-11-01T00:00:00Z')");
  sqlite.prepare("UPDATE ext_sources SET facility_id='fac_src_link' WHERE source_id='E1'").run();
}

async function setup(t: { after: (f: () => void) => void }) {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id IN ('E1','J3')");
  return { db, sqlite };
}

test("title matcher", () => {
  assert.equal(jobTitlesMatch("会計年度任用職員(看護師)の募集", "看護師（会計年度任用職員）募集のお知らせ"), true);
  assert.equal(jobTitlesMatch("外国人児童生徒相談員", "会計年度任用職員（外国人児童生徒相談員）の募集"), true);
  assert.equal(jobTitlesMatch("会計年度任用職員(看護師)の募集", "会計年度任用職員(保育士)の募集"), false);
});

test("J3 job with the same detail URL gets the city id and merges into the same E1 job with both sources", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("a", "会計年度任用職員(看護師)の募集", "2027-02-26"), e1("b", "会計年度任用職員(保育士)の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  await ingestFacts(db, "J3", [fact("J3", "/n", "看護師（会計年度任用職員）募集のお知らせ", "2027-02-26", { url: "https://j.example/a" }), fact("J3", "/x", "消防職員採用試験", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT job_id,title,city_unit_id FROM ext_jobs ORDER BY title").all() as any[];
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.city_unit_id === "22130"));
  const nurse = rows.find(r => /看護師/.test(r.title));
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job' AND item_id=?").get(nurse.job_id) as any).n, 2);
});

test("existing J3 rows without a city self-heal and merge on the next tick when the detail URL is shared", async (t) => {
  const { db, sqlite } = await setup(t);
  const title = "看護師（会計年度任用職員）募集のお知らせ";
  await ingestFacts(db, "E1", [e1("a", "会計年度任用職員(看護師)の募集", "2027-02-26")], T0);
  await ingestFacts(db, "J3", [fact("J3", "/n", title, "2027-02-26", { venue_address: null, url: "https://j.example/a" })], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs WHERE city_unit_id IS NULL").get() as any).n, 1);
  await ingestFacts(db, "J3", [fact("J3", "/n", title, "2027-02-26", { url: "https://j.example/a" })], "2026-11-30T01:00:00Z");
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT job_id,city_unit_id FROM ext_jobs").all() as any[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].city_unit_id, "22130");
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job' AND item_id=?").get(rows[0].job_id) as any).n, 2);
});

test("different deadline stays separate", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("a", "会計年度任用職員(看護師)の募集", "2027-02-26")], T0);
  await ingestFacts(db, "J3", [fact("J3", "/n", "看護師（会計年度任用職員）募集のお知らせ", "2027-03-31")], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs").get() as any).n, 2);
});

test("same title, organizer and venue on different detail pages stay two jobs", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [
    fact("E1", "d1", "事務補佐員の募集", "2027-02-26", { venue_name: "浜松医科大学", url: "https://j.example/d1" }),
    fact("E1", "d2", "事務補佐員の募集", "2027-02-26", { venue_name: "浜松医科大学", url: "https://j.example/d2" }),
  ], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs").get() as any).n, 2);
  assert.equal((sqlite.prepare("SELECT COUNT(DISTINCT item_id) n FROM ext_item_sources WHERE item_kind='job'").get() as any).n, 2);
});

test("same title, organizer, venue and detail URL become one job even with a trailing slash", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [
    fact("E1", "s1", "事務補佐員の募集", "2027-02-26", { venue_name: "浜松医科大学", url: "https://j.example/same" }),
    fact("E1", "s2", "事務補佐員の募集", "2027-02-26", { venue_name: "浜松医科大学", url: "https://j.example/same/" }),
  ], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs").get() as any).n, 1);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job'").get() as any).n, 2);
});

test("slightly different titles merge across sources when deadline, city and detail URL match", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("c1", "会計年度任用職員(看護師)の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  await ingestFacts(db, "J3", [fact("J3", "/c1", "看護師（会計年度任用職員）募集のお知らせ", "2027-02-26", { url: "https://j.example/c1" })], T0);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT job_id,city_unit_id FROM ext_jobs").all() as Array<{ job_id: string; city_unit_id: string | null }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.city_unit_id, "22130");
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job' AND item_id=?").get(rows[0]!.job_id) as any).n, 2);
});

test("fuzzy-matching titles with the same deadline and city but different detail URLs stay two jobs", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("f1", "会計年度任用職員(看護師)の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  await ingestFacts(db, "J3", [fact("J3", "/f1", "看護師（会計年度任用職員）募集のお知らせ", "2027-02-26", { url: "https://j.example/f1-j3" })], T0);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT city_unit_id FROM ext_jobs").all() as Array<{ city_unit_id: string | null }>;
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.city_unit_id === "22130"));
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job'").get() as any).n, 2);
});

test("place address_text is set from venue_address, never shortened, and left null when absent", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [
    fact("E1", "p1", "臨床検査技師の募集", "2027-02-26", { venue_name: "浜松医科大学", venue_address: "静岡県浜松市中央区半田山一丁目20番1号" }),
    fact("E1", "p2", "事務補佐員の募集", "2027-02-26", { venue_name: "浜松医科大学", venue_address: "静岡県浜松市" }),
    fact("E1", "p3", "看護助手の募集", "2027-02-26", { venue_name: "浜松医療センター", venue_address: "静岡県浜松市" }),
    fact("E1", "p4", "薬剤師の募集", "2027-02-26", { venue_name: "浜松医療センター", venue_address: "静岡県浜松市中央区富塚町328" }),
    fact("E1", "p5", "清掃員の募集", "2027-02-26", { venue_name: "未設定会場", venue_address: null }),
  ], T0);
  await runCanonicalizeJobs(db, NOW);
  const places = Object.fromEntries(
    (sqlite.prepare("SELECT name,address_text FROM ext_places").all() as Array<{ name: string; address_text: string | null }>)
      .map((p) => [p.name, p.address_text]),
  );
  assert.equal(places["浜松医科大学"], "静岡県浜松市中央区半田山一丁目20番1号");
  assert.equal(places["浜松医療センター"], "静岡県浜松市中央区富塚町328");
  assert.equal(places["未設定会場"], null);
  const samePlaceJobs = sqlite.prepare("SELECT DISTINCT place_id FROM ext_jobs WHERE title IN ('臨床検査技師の募集','事務補佐員の募集')").all() as Array<{ place_id: string }>;
  assert.equal(samePlaceJobs.length, 1);
});

test("job shelf, region list, prefecture list and detail return trimmed place_address without changing place_label", async (t) => {
  const { db, sqlite } = await setup(t);
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22','pref',NULL,'静岡県','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  await ingestFacts(db, "E1", [
    fact("E1", "r_addr", "住所あり募集", "2027-02-26", { venue_name: "浜松医科大学", venue_address: "静岡県浜松市中央区半田山一丁目20番1号" }),
    fact("E1", "r_blank", "住所なし募集", "2027-02-26", { venue_name: "無住所会場", venue_address: "静岡県浜松市中央区" }),
  ], T0);
  await runCanonicalizeJobs(db, NOW);
  sqlite.prepare("UPDATE ext_places SET address_text=' 静岡県浜松市中央区半田山一丁目20番1号 ' WHERE name='浜松医科大学'").run();
  sqlite.prepare("UPDATE ext_places SET address_text='   ' WHERE name='無住所会場'").run();
  const nowDate = new Date(NOW);
  const shelf = await loadRegionJobShelf(db, "浜松市", nowDate, { hrefBase: "/ja/regions/jp/shizuoka/hamamatsu" });
  const addrCard = shelf.items.find((x) => x.title === "住所あり募集");
  const blankCard = shelf.items.find((x) => x.title === "住所なし募集");
  assert.equal(addrCard?.place_address, "静岡県浜松市中央区半田山一丁目20番1号");
  assert.equal(addrCard?.place_label, "中央区");
  assert.equal(blankCard?.place_address, null);
  const regList = await loadRegionJobList(db, "浜松市", nowDate, { hrefBase: "/ja/regions/jp/shizuoka/hamamatsu" });
  assert.equal(regList.items.find((x) => x.title === "住所あり募集")?.place_address, "静岡県浜松市中央区半田山一丁目20番1号");
  assert.equal(regList.items.find((x) => x.title === "住所なし募集")?.place_address, null);
  const prefList = await loadPrefectureJobList(db, "静岡県", nowDate, { hrefFor: () => "/ja/regions/jp/shizuoka/hamamatsu" });
  assert.equal(prefList.items.find((x) => x.title === "住所あり募集")?.place_address, "静岡県浜松市中央区半田山一丁目20番1号");
  assert.equal(prefList.items.find((x) => x.title === "住所あり募集")?.place_label, "浜松市・中央区");
  assert.equal(prefList.items.find((x) => x.title === "住所なし募集")?.place_address, null);
  const detail = await loadExtJobDetail(db, addrCard!.job_id, nowDate);
  assert.equal(detail?.place_address, "静岡県浜松市中央区半田山一丁目20番1号");
  const detailBlank = await loadExtJobDetail(db, blankCard!.job_id, nowDate);
  assert.equal(detailBlank?.place_address, null);
});

test("facility-linked source attributes the upserted job with match_basis source_link", async (t) => {
  const { db, sqlite } = await setup(t);
  linkFacility(sqlite);
  await ingestFacts(db, "E1", [e1("fac_link", "理学療法士の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  const job = sqlite.prepare("SELECT job_id FROM ext_jobs").get() as { job_id: string };
  const rows = sqlite.prepare("SELECT job_id,facility_id,match_basis,created_at FROM ext_job_facilities").all() as Array<{ job_id: string; facility_id: string; match_basis: string; created_at: string }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.job_id, job.job_id);
  assert.equal(rows[0]!.facility_id, "fac_src_link");
  assert.equal(rows[0]!.match_basis, "source_link");
  assert.equal(rows[0]!.created_at, new Date(NOW).toISOString());
});

test("source without facility_id attributes nothing", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("fac_null", "作業療法士の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_job_facilities").get() as { n: number }).n, 0);
});

test("running canonicalizeJobs twice does not duplicate the source_link attribution", async (t) => {
  const { db, sqlite } = await setup(t);
  linkFacility(sqlite);
  await ingestFacts(db, "E1", [e1("fac_twice", "言語聴覚士の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT facility_id,match_basis FROM ext_job_facilities").all() as Array<{ facility_id: string; match_basis: string }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.facility_id, "fac_src_link");
  assert.equal(rows[0]!.match_basis, "source_link");
});
