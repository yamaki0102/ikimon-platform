import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { enrichJobDetails, enrichStoredJobDetails, parseJobDetail } from "./detailEnrich";
import { migratedDb } from "./sqliteDb.testkit";
import type { ExtractedFact, ExtSourceRow } from "./types";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const DETAIL_HTML = `<html><body>
<h1>臨床検査技師の募集</h1>
<table>
<tr><th>給与</th><td>本学給与規程による 本給：大学 255,800～353,200円 賞与／年2回</td></tr>
<tr><th>職務内容</th><td>検体検査、微生物検査、遺伝子検査など、臨床検査業務全般</td></tr>
<tr><th>勤務時間</th><td>38時間45分／週（夜勤有）</td></tr>
<tr><th>勤務地</th><td>静岡県浜松市中央区半田山一丁目20番1号</td></tr>
<tr><th>応募締切</th><td>令和9年1月15日</td></tr>
</table>
</body></html>`;

test("the detail parser reads the labelled rows", () => {
  const d = parseJobDetail(DETAIL_HTML);
  assert.ok(d.pay_text?.includes("255,800～353,200円"));
  assert.ok(d.quote?.includes("臨床検査業務全般"));
  assert.ok(d.work_hours?.includes("38時間45分"));
  assert.ok(d.venue_address?.includes("浜松市"));
  assert.equal(d.apply_deadline, "2027-01-15");
});

test("pay without a yen amount falls back to the stated pay system", () => {
  const d = parseJobDetail(`<html><body><p>給与は年俸制を適用します。</p><p>勤務時間 8時30分から17時15分まで</p></body></html>`);
  assert.equal(d.pay_text, "給与は年俸制を適用します。");
  assert.ok(d.work_hours?.includes("8時30分"));
});

test("a prose-style public recruitment page yields pay, deadline and a verbatim duties quote", () => {
  const d = parseJobDetail(fixture("fixture-hama-med-koubo.html"));
  assert.equal(d.apply_deadline, "2027-01-18");
  assert.ok(d.pay_text?.includes("給与"));
  assert.ok(d.pay_text?.includes("年俸制を適用します"));
  assert.ok((d.pay_text?.length ?? 0) <= 120);
  assert.ok(d.quote?.includes("講義、演習、実習を担当いただく予定です"));
  assert.ok((d.quote?.length ?? 0) <= 300);
});

test("a stub page whose posting body is absent yields null fields, not navigation boilerplate", () => {
  const d = parseJobDetail(fixture("fixture-hmedc-stub.html"));
  assert.deepEqual(d, {
    pay_text: null,
    work_hours: null,
    quote: null,
    venue_address: null,
    apply_deadline: null,
  });
});

const SRC: ExtSourceRow = { source_id: "J2-07", listing_url: "https://www.hama-med.ac.jp/jobs/index.html", method: "selector", etag: null, last_modified: null } as ExtSourceRow;
const NOW = "2026-12-06T00:00:00Z";
const jobFact = (ref: string, title: string): ExtractedFact => ({
  kind: "job", source_id: "J2-07", external_ref: ref, url: `https://www.hama-med.ac.jp/jobs/${ref}.html`, title,
  starts_at: "2026-11-20", ends_at: null, all_day: true, venue_name: null, venue_address: "静岡県浜松市", lat: null, lng: null,
  organizer_name: "浜松医科大学", category: "職員募集", apply_deadline: "2027-02-26", fetched_at: NOW,
});

test("new openings get their detail fetched and merged; unchanged ones are carried without a fetch", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  let calls = 0;
  const fetchImpl = async (input: unknown) => {
    calls++;
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
    return new Response(DETAIL_HTML, { status: 200, headers: { "content-type": "text/html" } });
  };
  const first = await enrichJobDetails(db as never, SRC, [jobFact("a", "臨床検査技師")], fetchImpl as never, NOW);
  assert.equal(calls, 2);
  assert.ok(first[0]!.pay_text?.includes("255,800"));
  assert.equal(first[0]!.detail_fetched_at, NOW);
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at,gone_at) VALUES ('xr_a','J2-07','a',?,'job',?,'h',?, ?, NULL)")
    .run(first[0]!.url, JSON.stringify(first[0]), NOW, NOW);
  const second = await enrichJobDetails(db as never, SRC, [jobFact("a", "臨床検査技師")], fetchImpl as never, "2026-12-07T00:00:00Z");
  assert.equal(calls, 2);
  assert.ok(second[0]!.pay_text?.includes("255,800"));
  const third = await enrichJobDetails(db as never, SRC, [jobFact("a", "臨床検査技師（変更）")], fetchImpl as never, "2026-12-07T00:00:00Z");
  assert.equal(calls, 4);
  assert.ok(third[0]!.pay_text?.includes("255,800"));
});

test("the per-run budget caps detail fetches and failures leave the fact untouched", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  let detailCalls = 0;
  const fetchImpl = async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
    detailCalls++;
    if (url.includes("bad")) return new Response("nope", { status: 500 });
    return new Response(DETAIL_HTML, { status: 200 });
  };
  const facts = Array.from({ length: 12 }, (_, i) => jobFact(`r${i}`, `募集${i}`));
  const out = await enrichJobDetails(db as never, SRC, facts, fetchImpl as never, NOW, 3);
  assert.equal(detailCalls, 3);
  assert.equal(out.filter((f) => f.detail_fetched_at).length, 3);
  const bad = await enrichJobDetails(db as never, SRC, [jobFact("bad", "落ちる募集")], fetchImpl as never, NOW, 3);
  assert.equal(bad[0]!.detail_fetched_at, undefined);
  assert.equal(bad[0]!.pay_text, undefined);
});

test("stored openings without details are caught up even when the listing is unchanged", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const plain = jobFact("s1", "看護師");
  const done = { ...jobFact("s2", "事務員"), detail_fetched_at: NOW, listing_key: "x" };
  for (const f of [plain, done]) {
    sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at,gone_at) VALUES (?,?,?,?,?,?,?,?,?,NULL)")
      .run(`xr_${f.external_ref}`, "J2-07", f.external_ref, f.url, "job", JSON.stringify(f), "h", NOW, NOW);
  }
  let detailCalls = 0;
  const fetchImpl = async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
    detailCalls++;
    return new Response(DETAIL_HTML, { status: 200 });
  };
  const out = await enrichStoredJobDetails(db as never, SRC, fetchImpl as never, "2026-12-07T00:00:00Z");
  assert.equal(detailCalls, 1);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.external_ref, "s1");
  assert.ok(out[0]!.pay_text?.includes("255,800"));
});

test("enrichJobDetails attempts fetch for J10-02 and skips J2-02", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  let calls = 0;
  const fetchImpl = async (input: unknown) => {
    calls++;
    const url = String(input);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /", { status: 200 });
    return new Response(DETAIL_HTML, { status: 200, headers: { "content-type": "text/html" } });
  };
  const j10Src: ExtSourceRow = { ...SRC, source_id: "J10-02", listing_url: "https://example.jp/j10-02/index.html" };
  const j10Fact: ExtractedFact = { ...jobFact("j10", "看護師"), source_id: "J10-02", url: "https://example.jp/j10-02/1.html" };
  const enriched = await enrichJobDetails(db as never, j10Src, [j10Fact], fetchImpl as never, NOW);
  assert.ok(calls > 0);
  assert.equal(enriched[0]!.detail_fetched_at, NOW);
  assert.ok(enriched[0]!.venue_address?.includes("半田山"));
  const before = calls;
  const j202Src: ExtSourceRow = { ...SRC, source_id: "J2-02", listing_url: "https://example.jp/j2-02/index.html" };
  const j202Fact: ExtractedFact = { ...jobFact("j202", "技術職"), source_id: "J2-02", url: "https://example.jp/j2-02/1.html" };
  const skipped = await enrichJobDetails(db as never, j202Src, [j202Fact], fetchImpl as never, NOW);
  assert.equal(calls, before);
  assert.equal(skipped[0]!.detail_fetched_at, undefined);
});
