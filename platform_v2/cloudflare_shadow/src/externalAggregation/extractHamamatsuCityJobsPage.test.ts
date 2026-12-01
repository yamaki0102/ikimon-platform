import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { extractHamamatsuCityJobsPage, MAX_DETAIL_FETCHES, parseHamamatsuCityJobDetail, parseHamamatsuCityJobsList } from "./extractHamamatsuCityJobsPage";
import { SOURCE_ADAPTERS } from "./sourceAdapters";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), "utf8");
const LIST = fx("hamamatsu_jobs_list");
const BASE = "https://www.city.hamamatsu.shizuoka.jp";
const OPEN = `${BASE}/u-youho/syokuinbosyu/index.html`;
const RANGE = `${BASE}/sogo/bosyuu/gaikokujinsoudaninr7.html`;
const DEAD = `${BASE}/sogo/bosyuu/sc2025.html`;
const PAGES: Record<string, string> = { [OPEN]: fx("hamamatsu_job_detail_open"), [RANGE]: fx("hamamatsu_job_detail_range"), [DEAD]: fx("hamamatsu_job_detail_deadline") };
const fetchImpl = async (u: string) => (PAGES[u] ? new Response(PAGES[u]) : new Response("", { status: 404 }));
const wrap = (s: string) => `<div id="tmp_contents">${s}</div>`;

test("list parse", () => {
  const items = parseHamamatsuCityJobsList(LIST);
  assert.equal(items.length, 8);
  assert.equal(items[1]!.url, RANGE);
  assert.equal(items[1]!.title, "会計年度任用職員（外国人児童生徒相談業務）の募集");
});

test("detail deadline parse", () => {
  assert.equal(parseHamamatsuCityJobDetail(PAGES[RANGE]!).deadline, "2027-01-08");
  assert.equal(parseHamamatsuCityJobDetail(PAGES[DEAD]!).deadline, "2027-01-13");
  const open = parseHamamatsuCityJobDetail(PAGES[OPEN]!);
  assert.equal(open.deadline, null);
  assert.equal(open.updated, "2026-12-01");
  assert.equal(parseHamamatsuCityJobDetail(wrap("受付期間 令和8年11月5日（木曜日）から11月26日（木曜日）まで")).deadline, "2026-11-26");
  assert.equal(parseHamamatsuCityJobDetail(wrap("受付期間 令和8年12月20日から1月10日まで")).deadline, "2027-01-10");
});

test("facts: shape, expiry, bounded fetches, no body text", async () => {
  const facts = await extractHamamatsuCityJobsPage(LIST, "J3", "2026-12-02T00:00:00.000Z", fetchImpl);
  assert.equal(facts.length, 8);
  const range = facts.find(f => f.url === RANGE)!;
  assert.equal(range.source_id, "J3");
  assert.equal(range.kind, "job");
  assert.equal(range.apply_deadline, "2027-01-08");
  assert.equal(range.organizer_name, "浜松市");
  assert.equal(range.category, "職員募集");
  assert.equal(range.employment_type, "会計年度任用職員");
  assert.equal(facts[0]!.apply_deadline, null);
  assert.equal(facts[0]!.starts_at, "2026-12-01");
  const json = JSON.stringify(facts);
  assert.ok(!json.includes("日本国憲法"));
  assert.ok(!json.includes("勤務条件"));
  assert.equal(facts.every(f => f.quote == null && f.pay_text == null && f.work_hours == null), true);
  const expired = await extractHamamatsuCityJobsPage(LIST, "J3", "2027-02-01T00:00:00.000Z", fetchImpl);
  assert.ok(!expired.some(f => f.url === DEAD));
  let n = 0;
  const many = LIST.replace("<li><a href=\"/hfdsoum/31.html\">", Array.from({ length: 40 }, (_, i) => `<li><a href="/x/${i}.html">t${i}</a></li>`).join("") + "<li><a href=\"/hfdsoum/31.html\">");
  await extractHamamatsuCityJobsPage(many, "J3", "2026-12-02T00:00:00.000Z", async () => { n++; return new Response("", { status: 404 }); });
  assert.equal(n, MAX_DETAIL_FETCHES);
});

test("J3 registered", () => {
  assert.ok(SOURCE_ADAPTERS.J3);
});
