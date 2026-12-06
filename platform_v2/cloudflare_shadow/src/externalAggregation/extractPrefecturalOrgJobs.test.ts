import assert from "node:assert/strict";
import test from "node:test";
import {
  extractShizuokaPhoKodomoDoctorJobs,
  extractShizuokaPhoKokoroDoctorJobs,
  extractShizuokaPhoKodomoFellow2027Jobs,
  PHO_SOURCE_ADAPTERS,
  PHO_KODOMO_DOCTOR_URL,
  PHO_KOKORO_DOCTOR_URL,
  PHO_KODOMO_FELLOW_2027_URL,
} from "./extractPrefecturalOrgJobs";
import type { FetchImpl } from "./fetchSource";
import { SOURCE_ADAPTERS } from "./sourceAdapters";

const T0 = "2026-12-06T00:00:00.000Z";
const OPERATOR = "地方独立行政法人静岡県立病院機構";
const KODOMO_VENUE = "静岡県立こども病院";
const KOKORO_VENUE = "静岡県立こころの医療センター";
const ADDRESS = "静岡県静岡市葵区";

const page = (inner: string): string => `<!DOCTYPE html><html lang="ja"><body>${inner}</body></html>`;

const table = (rows: Array<[string, string]>): string =>
  `<div class="table-area"><table>${rows.map(([th, td]) => `<tr><th width="%">${th}</th><td width="%">${td}</td></tr>`).join("")}</table></div>`;

const kodomoLeafUrl = (path: string): string => new URL(path, PHO_KODOMO_DOCTOR_URL).toString();

// Trimmed copies of the eleven real Kodomo doctor leaves (materials-pho1).
// Each keeps only the 募集要項 table rows the extractor reads; picu keeps both
// requirement blocks (正規 / 有期).
const KODOMO_LEAF_HTML: Record<string, string> = {
  "neurosurgery/": page(`<h2>募集要項</h2>${table([
    ["募集区分", "常勤および非常勤医師（卒業年数、経験年数により決定します）"],
    ["募集人員", "若干名"],
    ["募集期間", "随時受付"],
    ["待遇", "地方独立行政法人静岡県立病院機構の規定による"],
  ])}`),
  "newborn/": page(`<h2>募集要項</h2>${table([
    ["募集区分・人数", "新生児科 常勤医師・若干名"],
    ["勤務内容", "新生児科外来・病棟"],
    ["待遇", "静岡県立病院機構職員待遇に準ずる。"],
  ])}`),
  "general/": page(`<h2>総合診療科 小児科医（常勤医）の募集概要</h2>${table([
    ["募集区分", "小児科医"],
    ["募集人員", "若干名"],
    ["身分・待遇", "地方独立行政法人静岡県立病院機構の規定による"],
  ])}`),
  "emergency/": page(`<h2>小児医療センター 小児科医・救急医（常勤医）の募集概要</h2>${table([
    ["募集区分", "小児科医または救急医"],
    ["募集人員", "若干名"],
    ["身分・待遇", "地方独立行政法人静岡県立病院機構の規定による"],
  ])}`),
  "anesthesiology/": page(`<h2>募集要項</h2>${table([
    ["応募資格", "望ましくは麻酔科専門医以上"],
    ["勤務内容", "小児麻酔、産科麻酔"],
    ["募集人数", "若干名"],
    ["任用予定日", "応相談"],
  ])}`),
  "picu/": page(`<h2>集中治療科 医師募集の概要（正規医師）</h2>${table([
    ["募集区分・人数", "集中治療科 医師・若干名"],
    ["勤務内容", "集中治療センター（PICU）にて交替制勤務"],
    ["募集締切", "随時"],
  ])}<h2>集中治療科 医師募集の概要（有期医師）</h2>${table([
    ["募集区分・人数", "集中治療科 医師・若干名"],
    ["勤務内容", "集中治療センター（PICU）にて交替制勤務"],
    ["募集締切", "随時"],
  ])}`),
  "obstetrics/": page(`<h2>周産期センター 産科医（常勤医）の募集概要</h2>${table([
    ["募集区分", "常勤"],
    ["募集人員", "1名"],
    ["募集期間", "随時受付"],
    ["待遇", "地方独立行政法人静岡県立病院機構の給与規定等による"],
  ])}`),
  "cardiovascular/": page(`<h2>心臓血管外科 医師募集の概要</h2>${table([
    ["募集区分", "心臓血管外科レジデント"],
    ["募集人員", "1名"],
    ["応募資格", "医師免許取得後5年目～"],
    ["身分待遇", "有期雇用職員、地方独立行政法人静岡県立病院機構の規程による"],
  ])}`),
  "oncology/": page(`<h2>血液腫瘍科医師 募集概要</h2>${table([
    ["募集区分", "血液腫瘍科 医師"],
    ["募集人員", "若干名"],
    ["募集期間", "随時応相談"],
    ["身分・待遇", "地方独立行政法人静岡県立病院機構の規定による"],
  ])}`),
  "plastic-surgery/": page(`<h2>形成外科（フェロー）の募集概要</h2>${table([
    ["募集区分", "形成外科フェロー（小児形成外科分野指導医の取得を目的とする）"],
    ["募集人員", "1名"],
    ["採用時期", "随時"],
    ["身分待遇", "有期雇用職員、地方独立行政法人静岡県立病院機構の規程による"],
  ])}`),
  "cardiology/": page(`<h2>プログラム内容</h2>${table([
    ["対象", "小児科後期研修修了後の医師(上限はない)"],
    ["期間", "2年を基本とするが、応相談"],
    ["定員", "数名（短期間の研修に関しては随時受け付けます）"],
    ["待遇", "静岡県立こども病院 有期雇用職員"],
  ])}`),
};

const KODOMO_PAGES: Record<string, string> = Object.fromEntries(
  Object.entries(KODOMO_LEAF_HTML).map(([path, body]) => [kodomoLeafUrl(path), body]),
);

const kodomoFetch: FetchImpl = async (input) => {
  const body = KODOMO_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const EXPECTED_TITLES = [
  "脳神経外科 医師",
  "新生児科 医師",
  "総合診療科 小児科医",
  "小児救急センター 小児科医・救急医",
  "麻酔科 医師",
  "集中治療科 医師（正規）",
  "集中治療科 医師（有期）",
  "周産期センター 産科医",
  "心臓血管外科 医師（レジデント）",
  "血液腫瘍科 医師",
  "形成外科 医師（フェロー）",
  "循環器フェローシッププログラム",
];

test("J12-01 extracts the twelve Kodomo doctor postings", async () => {
  const facts = await extractShizuokaPhoKodomoDoctorJobs("", "J12-01", T0, kodomoFetch);
  assert.equal(facts.length, 12);
  assert.deepEqual(facts.map(fact => fact.title), EXPECTED_TITLES);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 12);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-01");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, KODOMO_VENUE);
    assert.equal(fact.venue_address, ADDRESS);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.pay_text, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(PHO_KODOMO_DOCTOR_URL), 0);
  }

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));
  const employment = (title: string): string | null | undefined => byTitle.get(title)?.employment_type;

  assert.equal(employment("脳神経外科 医師"), "常勤および非常勤");
  assert.equal(employment("新生児科 医師"), "常勤医師");
  assert.equal(employment("総合診療科 小児科医"), null);
  assert.equal(employment("小児救急センター 小児科医・救急医"), null);
  assert.equal(employment("麻酔科 医師"), null);
  assert.equal(employment("集中治療科 医師（正規）"), null);
  assert.equal(employment("集中治療科 医師（有期）"), null);
  assert.equal(employment("周産期センター 産科医"), "常勤");
  assert.equal(employment("心臓血管外科 医師（レジデント）"), "有期雇用職員");
  assert.equal(employment("血液腫瘍科 医師"), null);
  assert.equal(employment("形成外科 医師（フェロー）"), "有期雇用職員");
  assert.equal(employment("循環器フェローシッププログラム"), "有期雇用職員");

  const picu = facts.filter(fact => fact.title.indexOf("集中治療科") === 0);
  assert.equal(picu.length, 2);
  assert.equal(picu[0]!.url, kodomoLeafUrl("picu/"));
  assert.equal(picu[1]!.url, kodomoLeafUrl("picu/"));
});

test("J12-01 skips a leaf that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input) => {
    if (input === kodomoLeafUrl("newborn/")) return new Response("not found", { status: 404 });
    return kodomoFetch(input);
  };
  const facts = await extractShizuokaPhoKodomoDoctorJobs("", "J12-01", T0, partialFetch);
  assert.equal(facts.length, 11);
  assert.ok(!facts.some(fact => fact.title === "新生児科 医師"));
});

// Trimmed copy of the real Kokoro doctor page (materials-pho1): the 募集概要
// table only.
const KOKORO_HTML = page(`<h2>募集概要</h2>${table([
  ["診療科", "精神科"],
  ["募集人数", "6名"],
  ["勤務形態", "常勤職員（有期）"],
  ["宿日直", "月3回から4回程度"],
  ["その他", "医師公舎あり"],
])}`);

test("J12-02 extracts the single Kokoro doctor posting", async () => {
  const facts = await extractShizuokaPhoKokoroDoctorJobs(KOKORO_HTML, "J12-02", T0);
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.kind, "job");
  assert.equal(fact.source_id, "J12-02");
  assert.equal(fact.title, "精神科 医師");
  assert.equal(fact.employment_type, "常勤職員（有期）");
  assert.equal(fact.apply_deadline, null);
  assert.equal(fact.pay_text, null);
  assert.equal(fact.organizer_name, OPERATOR);
  assert.equal(fact.venue_name, KOKORO_VENUE);
  assert.equal(fact.venue_address, ADDRESS);
  assert.equal(fact.url, PHO_KOKORO_DOCTOR_URL);
  assert.equal(fact.starts_at, "2026-12-06");
  assert.equal(fact.fetched_at, T0);
});

test("J12-02 falls back to the fixed employment label without a 勤務形態 row", async () => {
  const facts = await extractShizuokaPhoKokoroDoctorJobs(page(`<h2>募集概要</h2>${table([
    ["診療科", "精神科"],
    ["募集人数", "6名"],
  ])}`), "J12-02", T0);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.employment_type, "常勤職員（有期）");
});

// Trimmed copy of the real 2027 Kodomo fellow page (materials-pho1): the
// 2次募集 heading and the 応募書類締切 row.
const FELLOW_2027_HTML = page(`<h2 id="0e44ff13">2027年度 小児科専攻医採用試験（2次募集）</h2>${table([
  ["試験日", "2026年12月21日（月）13：30～15：30"],
  ["選考方法", "書類審査及び面接"],
  ["採用日", "令和9年 4月 1日"],
])}<h3>応募手続</h3>${table([
  ["応募書類締切", "2026年12月11日（金）<span class=\"color-06\">必着</span>"],
  ["提出書類", "履歴書（様式は任意）"],
  ["応募書類の送付先", "静岡県立こども病院 総務課総務係"],
])}`);

test("J12-03 extracts the 2027 fellow 2次募集 posting with its document deadline", async () => {
  const facts = await extractShizuokaPhoKodomoFellow2027Jobs(FELLOW_2027_HTML, "J12-03", T0);
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.kind, "job");
  assert.equal(fact.source_id, "J12-03");
  assert.equal(fact.title, "小児科専攻医（2次募集）");
  assert.equal(fact.apply_deadline, "2026-12-11");
  assert.equal(fact.employment_type, null);
  assert.equal(fact.pay_text, null);
  assert.equal(fact.organizer_name, OPERATOR);
  assert.equal(fact.venue_name, KODOMO_VENUE);
  assert.equal(fact.venue_address, ADDRESS);
  assert.equal(fact.url, PHO_KODOMO_FELLOW_2027_URL);
  assert.equal(fact.starts_at, "2026-12-06");
  assert.equal(fact.fetched_at, T0);
});

test("J12-03 reads a month-day deadline against the JST year of fetchedAt", async () => {
  const monthDayHtml = page(`<h2>2027年度 小児科専攻医採用試験（2次募集）</h2>${table([
    ["応募書類締切", "12月11日（金）必着"],
  ])}`);
  const facts = await extractShizuokaPhoKodomoFellow2027Jobs(monthDayHtml, "J12-03", T0);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.apply_deadline, "2026-12-11");
});

test("registers the J12 adapters", () => {
  const expected: Array<[string, string]> = [
    ["J12-01", PHO_KODOMO_DOCTOR_URL],
    ["J12-02", PHO_KOKORO_DOCTOR_URL],
    ["J12-03", PHO_KODOMO_FELLOW_2027_URL],
  ];
  for (const [id, url] of expected) {
    assert.ok(SOURCE_ADAPTERS[id], id);
    assert.equal(SOURCE_ADAPTERS[id]!.url, url);
    assert.ok(PHO_SOURCE_ADAPTERS[id], id);
    assert.equal(PHO_SOURCE_ADAPTERS[id]!.url, url);
  }
  assert.equal(SOURCE_ADAPTERS["J12-01"]!.extract, extractShizuokaPhoKodomoDoctorJobs);
  assert.equal(SOURCE_ADAPTERS["J12-02"]!.extract, extractShizuokaPhoKokoroDoctorJobs);
  assert.equal(SOURCE_ADAPTERS["J12-03"]!.extract, extractShizuokaPhoKodomoFellow2027Jobs);
});
