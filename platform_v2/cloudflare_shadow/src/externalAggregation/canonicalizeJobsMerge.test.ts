import assert from "node:assert/strict";
import test from "node:test";
import { jobTitlesMatch, runCanonicalizeJobs } from "./canonicalizeJobs";
import { ingestFacts } from "./ingest";
import { migratedDb } from "./sqliteDb.testkit";
import type { ExtractedFact } from "./types";

const T0 = "2026-11-30T00:00:00Z";
const NOW = Date.parse("2026-11-30T03:00:00Z");
const fact = (src: string, ref: string, title: string, deadline: string, o: Partial<ExtractedFact> = {}): ExtractedFact => ({
  kind: "job", source_id: src, external_ref: ref, url: `https://j.example/${ref}`, title, starts_at: "2026-11-20", ends_at: null, all_day: true,
  venue_name: null, venue_address: "静岡県浜松市", lat: null, lng: null, organizer_name: "浜松市", category: "職員募集", apply_deadline: deadline, fetched_at: T0, ...o,
});
const e1 = (ref: string, title: string, deadline: string) => fact("E1", ref, title, deadline, { organizer_name: "浜松市 健康福祉部", venue_address: "静岡県浜松市中央区1-1" });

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

test("J3 job gets the city id and merges into the same E1 job with both sources", async (t) => {
  const { db, sqlite } = await setup(t);
  await ingestFacts(db, "E1", [e1("a", "会計年度任用職員(看護師)の募集", "2027-02-26"), e1("b", "会計年度任用職員(保育士)の募集", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  await ingestFacts(db, "J3", [fact("J3", "/n", "看護師（会計年度任用職員）募集のお知らせ", "2027-02-26"), fact("J3", "/x", "消防職員採用試験", "2027-02-26")], T0);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT job_id,title,city_unit_id FROM ext_jobs ORDER BY title").all() as any[];
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.city_unit_id === "22130"));
  const nurse = rows.find(r => /看護師/.test(r.title));
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job' AND item_id=?").get(nurse.job_id) as any).n, 2);
});

test("existing J3 rows without a city self-heal and merge on the next tick", async (t) => {
  const { db, sqlite } = await setup(t);
  const title = "看護師（会計年度任用職員）募集のお知らせ";
  await ingestFacts(db, "E1", [e1("a", "会計年度任用職員(看護師)の募集", "2027-02-26")], T0);
  await ingestFacts(db, "J3", [fact("J3", "/n", title, "2027-02-26", { venue_address: null })], T0);
  await runCanonicalizeJobs(db, NOW);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs WHERE city_unit_id IS NULL").get() as any).n, 1);
  await ingestFacts(db, "J3", [fact("J3", "/n", title, "2027-02-26")], "2026-11-30T01:00:00Z");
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
