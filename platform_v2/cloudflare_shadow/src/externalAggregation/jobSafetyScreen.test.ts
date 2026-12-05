import assert from "node:assert/strict";
import test from "node:test";
import { runCanonicalizeJobs } from "./canonicalizeJobs";
import { ingestFacts } from "./ingest";
import { blockedJobPattern } from "./jobSafetyScreen";
import { migratedDb } from "./sqliteDb.testkit";
import type { ExtractedFact } from "./types";

const T0 = "2026-11-30T00:00:00Z";
const NOW = Date.parse("2026-11-30T03:00:00Z");
const fact = (title: string, o: Partial<ExtractedFact> = {}): ExtractedFact => ({
  kind: "job", source_id: "E1", external_ref: title, url: "https://j.example/x", title, starts_at: "2026-11-20", ends_at: null, all_day: true,
  venue_name: null, venue_address: "静岡県浜松市", lat: null, lng: null, organizer_name: "浜松市", category: "職員募集", apply_deadline: "2027-02-26", fetched_at: T0, ...o,
});

test("the screen catches clearly illegal solicitations and leaves ordinary openings alone", () => {
  assert.equal(blockedJobPattern("闇バイト募集 高額報酬"), "闇バイト");
  assert.equal(blockedJobPattern("受け子を募集します"), "特殊詐欺の役割名");
  assert.equal(blockedJobPattern("違法カジノのスタッフ募集"), "違法カジノ");
  assert.equal(blockedJobPattern("銀行口座の買取をします"), "口座・通帳の売買");
  assert.equal(blockedJobPattern("看護師（会計年度任用職員）の募集"), null);
  assert.equal(blockedJobPattern("大麻取締法に関する講演会の案内"), null);
});

test("a blocked opening is materialized hidden, and returns when the text is fixed", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id IN ('E1')");
  await ingestFacts(db, "E1", [fact("闇バイト募集"), fact("事務職員募集")], T0);
  await runCanonicalizeJobs(db, NOW);
  const rows = sqlite.prepare("SELECT title,status FROM ext_jobs ORDER BY title").all() as { title: string; status: string }[];
  assert.equal(rows.find(r => r.title === "闇バイト募集")?.status, "hidden");
  assert.equal(rows.find(r => r.title === "事務職員募集")?.status, "active");
  await ingestFacts(db, "E1", [{ ...fact("配送スタッフ募集"), external_ref: "闇バイト募集" }], "2026-12-01T00:00:00Z");
  await runCanonicalizeJobs(db, Date.parse("2026-12-01T03:00:00Z"));
  const fixed = sqlite.prepare("SELECT status FROM ext_jobs WHERE title='配送スタッフ募集'").get() as { status: string } | undefined;
  assert.equal(fixed?.status, "active");
});
