import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  extractShizuokaPhoKodomoDoctorJobs,
  extractShizuokaPhoKokoroDoctorJobs,
  extractShizuokaPhoKodomoFellow2027Jobs,
  extractShizuokaPhoSogoFixedTermJobs,
  extractShizuokaPhoKodomoFixedTermJobs,
  extractShizuokaPhoKokoroFixedTermJobs,
  extractShizuokaPhoNursingMonthlyJobs,
  extractShizuokaPhoSogoFellowJobs,
  extractShizuokaPhoCoMedicalJobs,
  extractPdfText,
  PHO_SOURCE_ADAPTERS,
  PHO_KODOMO_DOCTOR_URL,
  PHO_KOKORO_DOCTOR_URL,
  PHO_KODOMO_FELLOW_2027_URL,
  PHO_SOGO_FIXED_TERM_URL,
  PHO_KODOMO_FIXED_TERM_URL,
  PHO_KODOMO_NURSING_FIXED_TERM_URL,
  PHO_KOKORO_FIXED_TERM_URL,
  PHO_NURSING_EXAM_INDEX_URL,
  PHO_SOGO_FELLOW_RECRUIT_URL,
  PHO_CO_MEDICAL_URL,
  PHO_SOGO_FELLOW_YOUKOU_PDF_URL,
  PHO_SOGO_FELLOW_SCHEDULE_PDF_URL,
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

const material = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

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

const block = (id: string, heading: string, rows: Array<[string, string]>, extra = ""): string =>
  `<h2 id="${id}">${heading}</h2>${table(rows)}${extra}`;

const pdfLink = (label: string): string =>
  `<div class="file-download-area"><ul class="download"><li class="pdf"><a href="https://www.shizuoka-pho.jp/media/1.pdf" target="_blank">${label}</a></li></ul></div>`;

const SOGO_HTML = page(
  block("7126f738", "医療技術者", [
    ["募集職種", "薬剤師、薬剤師（パート）、診療放射線技師、診療放射線技師（産育休代替）、臨床工学技士（産育休代替）、臨床検査技師（産育休代替）、言語聴覚士（産育休等代替）、医療ソーシャルワーカー（産育休代替）"],
    ["雇用期間", "採用日～令和9年3月31日（更新の可能性あり）"],
    ["給与", "募集職種、職歴年数等による"],
  ]) + block("2c814fe6", "事務職員", [
    ["募集職種", "一般事務<br />医師事務作業補助、入院会計"],
    ["給与", "時給1,159円～1,396円<br />※職歴年数等による"],
  ], pdfLink("【有期】一般事務職員（医師事務作業補助者）") + pdfLink("【有期】一般事務職員（入院会計）") + pdfLink("【有期】一般事務職員（障害者雇用）")) +
  block("badd242c", "ナースエイド", [
    ["給与", "時給1,127円～1,385円（経験年数等による）"],
  ]) + block("ce0ee28c", "ナースエイド（短時間勤務）", [
    ["給与", "時給1,127円～1,385円（経験年数等による）"],
  ]) + block("7e36b8af", "医療技術助手", [
    ["給与", "時給1,127円～1,385円<br />※職歴年数等による"],
  ]) + block("976972eb", "給食業務職員", [
    ["募集職種", "調理補助"],
    ["給与", "勤務時間によって異なります。<br />詳細はPDFを御確認ください。"],
  ]),
);

const SOGO_TITLES = [
  "薬剤師",
  "薬剤師（パート）",
  "診療放射線技師",
  "診療放射線技師（産育休代替）",
  "臨床工学技士（産育休代替）",
  "臨床検査技師（産育休代替）",
  "言語聴覚士（産育休等代替）",
  "医療ソーシャルワーカー（産育休代替）",
  "医師事務作業補助",
  "入院会計",
  "一般事務職員（障害者雇用）",
  "ナースエイド",
  "ナースエイド（短時間勤務）",
  "医療技術助手",
  "給食業務職員（調理補助）",
];

test("J12-04 extracts the fifteen Sogo fixed-term postings", async () => {
  const facts = await extractShizuokaPhoSogoFixedTermJobs(SOGO_HTML, "J12-04", T0);
  assert.equal(facts.length, 15);
  assert.deepEqual(facts.map(fact => fact.title), SOGO_TITLES);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 15);
  assert.equal(new Set(facts.map(fact => fact.url)).size, 15);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-04");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, "静岡県立総合病院");
    assert.equal(fact.venue_address, ADDRESS);
    assert.equal(fact.employment_type, "有期雇用職員");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(PHO_SOGO_FIXED_TERM_URL), 0);
  }

  assert.ok(facts.slice(0, 8).every(fact => fact.pay_text === null));

  const clerical = facts.filter(fact => fact.url.indexOf("#2c814fe6") >= 0);
  assert.equal(clerical.length, 3);
  for (const fact of clerical) assert.ok(fact.pay_text?.includes("時給1,159円～1,396円"));

  for (const title of ["ナースエイド", "ナースエイド（短時間勤務）", "医療技術助手"]) {
    assert.ok(facts.find(fact => fact.title === title)?.pay_text?.includes("時給1,127円～1,385円"), title);
  }
  assert.equal(facts.find(fact => fact.title === "給食業務職員（調理補助）")?.pay_text, null);
});

const KODOMO_FIXED_TERM_HTML = page(
  block("e3abe0ed", "言語聴覚士", [["給与", "時給1,340円 ～ 1,575円（職歴年数等による)"]], "<h3>求人情報（詳細）</h3>") +
  block("59694794", "心理療法士", [["給与", "時給1,159円～1,396円（職歴年数等による）"]], "<h3>求人情報（詳細）</h3>") +
  block("9638156e", "医療ソーシャルワーカー", [["給与", "時給1,159円～1,396円（職歴年数等による)"]], "<h3>求人情報（詳細）</h3>") +
  block("5d8fe495", "薬剤助手", [["給与", "時給 1,127円 ～ 1,385円（職歴年数等による)"]], "<h3>求人情報（詳細）</h3>") +
  block("f786cb0c", "調理スタッフ(調理補助)", [["給与", "早朝時給 1,357円 ～ 1,586円（職歴年数等による）<br />基本時給 1,157円 ～ 1,385円（職歴年数等による）"]], "<h3>求人情報（詳細）</h3>") +
  block("8913fbc5", "視能訓練士", [["給与", "時給 1,289円 ～ 1,575円（職歴年数等による)"]], "<h3>求人情報（詳細）</h3>") +
  block("ec80ec29", "看護師", [["給与", "時給1,000円"]]),
);

const KODOMO_NURSING_HTML = page(
  block("8aedeb34", "［有期］看護助手", [["給与", "時給1,157円 ～ 1,385円（職歴年数等による)"]], "<h3>求人情報</h3>"),
);

const fixedTermFetch: FetchImpl = async (input) => {
  if (input === PHO_KODOMO_NURSING_FIXED_TERM_URL) {
    return new Response(KODOMO_NURSING_HTML, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
  }
  return new Response("not found", { status: 404 });
};

const KODOMO_FIXED_TERM_TITLES = [
  "言語聴覚士",
  "心理療法士",
  "医療ソーシャルワーカー",
  "薬剤助手",
  "調理スタッフ（調理補助）",
  "視能訓練士",
  "看護助手",
];

test("J12-05 extracts the six Kodomo postings and the nursing-department helper posting", async () => {
  const facts = await extractShizuokaPhoKodomoFixedTermJobs(KODOMO_FIXED_TERM_HTML, "J12-05", T0, fixedTermFetch);
  assert.equal(facts.length, 7);
  assert.deepEqual(facts.map(fact => fact.title), KODOMO_FIXED_TERM_TITLES);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 7);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-05");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, KODOMO_VENUE);
    assert.equal(fact.venue_address, ADDRESS);
    assert.equal(fact.employment_type, "有期雇用職員");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.fetched_at, T0);
    assert.ok(fact.pay_text);
  }

  const kodomoFacts = facts.filter(fact => fact.url.indexOf(PHO_KODOMO_FIXED_TERM_URL) === 0);
  assert.equal(kodomoFacts.length, 6);
  assert.ok(facts.find(fact => fact.title === "言語聴覚士")?.pay_text?.includes("1,340"));
  assert.ok(facts.find(fact => fact.title === "調理スタッフ（調理補助）")?.pay_text?.includes("1,357"));

  const nursing = facts.find(fact => fact.title === "看護助手");
  assert.equal(nursing?.url, PHO_KODOMO_NURSING_FIXED_TERM_URL);
  assert.ok(nursing?.pay_text?.includes("1,157"));
});

test("J12-05 keeps the six Kodomo postings when the nursing page fails", async () => {
  const noNursing: FetchImpl = async () => new Response("not found", { status: 404 });
  const facts = await extractShizuokaPhoKodomoFixedTermJobs(KODOMO_FIXED_TERM_HTML, "J12-05", T0, noNursing);
  assert.equal(facts.length, 6);
  assert.ok(!facts.some(fact => fact.title === "看護助手"));
});

const KOKORO_FIXED_TERM_HTML = page(
  block("5bf07445", "作業療法士", [
    ["募集人数", "1名"],
    ["時給", "1,108円～1,270円"],
  ]) + block("f8cc93ca", "精神科救急ダイヤル電話対応（有期雇用、更新の可能性あり）", [
    ["募集人数", "1名"],
    ["時給", "1,108円～1,270円"],
  ]) + block("ec80ec29", "看護師", [
    ["募集人数", "1名"],
  ]),
);

test("J12-06 extracts the two Kokoro fixed-term postings with their hourly wage", async () => {
  const facts = await extractShizuokaPhoKokoroFixedTermJobs(KOKORO_FIXED_TERM_HTML, "J12-06", T0);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(fact => fact.title), ["作業療法士", "精神科救急ダイヤル電話対応"]);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 2);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-06");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, KOKORO_VENUE);
    assert.equal(fact.venue_address, ADDRESS);
    assert.equal(fact.employment_type, "有期雇用職員");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.fetched_at, T0);
    assert.ok(fact.pay_text?.includes("時給1,108円～1,270円"));
    assert.equal(fact.url.indexOf(PHO_KOKORO_FIXED_TERM_URL), 0);
  }
});

const NURSING_INDEX_HTML = material("pho-nursing-exam-index.html");
const NURSING_R9_HTML = material("pho-nursing-r9.html");
const NURSING_R9_OPEN_HTML = material("pho-nursing-r9-open.html");
const NURSING_R9_URL = "https://www.shizuoka-pho.jp/nursing/exam-info/r9/";
const NURSING_R8_URL = "https://www.shizuoka-pho.jp/nursing/exam-info/r8/";
const NURSING_OPEN_NOW = "2026-02-01T00:00:00.000Z";

const nursingFetch = (pages: Record<string, string>, requested?: string[]): FetchImpl => async (input) => {
  requested?.push(input);
  const body = pages[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("J12-07 discovers the highest-numbered year page and fetches it", async () => {
  const requested: string[] = [];
  const index = page(
    `<a href="${NURSING_R8_URL}index.html">令和8年度</a>` +
    `<a href="${NURSING_R9_URL}index.html">令和9年度</a>`,
  );
  const facts = await extractShizuokaPhoNursingMonthlyJobs(index, "J12-07", T0, nursingFetch({
    [NURSING_R8_URL]: NURSING_R9_HTML,
    [NURSING_R9_URL]: NURSING_R9_HTML,
  }, requested));
  assert.deepEqual(requested, [NURSING_R9_URL]);
  assert.equal(facts.length, 0);
});

test("J12-07 does not treat the r801goukaku result page as a year page", async () => {
  const requested: string[] = [];
  const index = page(`<a href="https://www.shizuoka-pho.jp/nursing/exam-info/r801goukaku/index.html">合格発表</a>`);
  const facts = await extractShizuokaPhoNursingMonthlyJobs(index, "J12-07", T0, nursingFetch({}, requested));
  assert.equal(facts.length, 0);
  assert.deepEqual(requested, []);
});

test("J12-07 yields no facts on the current r9 page because every period is closed", async () => {
  const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", T0, nursingFetch({
    [NURSING_R9_URL]: NURSING_R9_HTML,
  }));
  assert.equal(facts.length, 0);
});

test("J12-07 extracts the monthly experienced-nurse posting while the r9 period is open", async () => {
  const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", NURSING_OPEN_NOW, nursingFetch({
    [NURSING_R9_URL]: NURSING_R9_OPEN_HTML,
  }));
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.kind, "job");
  assert.equal(fact.source_id, "J12-07");
  assert.equal(fact.title, "看護師（経験者・月次募集）");
  assert.equal(fact.organizer_name, OPERATOR);
  assert.equal(fact.venue_name, "静岡県立総合病院");
  assert.equal(fact.venue_address, ADDRESS);
  assert.equal(fact.employment_type, "正規職員");
  assert.equal(fact.apply_deadline, "2026-04-15");
  assert.equal(fact.pay_text, null);
  assert.equal(fact.url, NURSING_R9_URL);
  assert.equal(fact.external_ref, "/nursing/exam-info/r9/");
  assert.equal(fact.starts_at, "2026-02-01");
  assert.equal(fact.ends_at, null);
  assert.equal(fact.all_day, true);
  assert.equal(fact.apply_required, true);
  assert.equal(fact.fetched_at, NURSING_OPEN_NOW);
});

test("J12-07 suppresses periods whose 受付状況 is 受付終了 or 募集中止", async () => {
  for (const status of ["受付終了", "募集中止"]) {
    const closed = NURSING_R9_OPEN_HTML.replace(">募集中<", `>${status}<`);
    const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", NURSING_OPEN_NOW, nursingFetch({
      [NURSING_R9_URL]: closed,
    }));
    assert.equal(facts.length, 0, status);
  }
});

test("J12-07 emits nothing after the open period deadline", async () => {
  const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", "2026-05-01T00:00:00.000Z", nursingFetch({
    [NURSING_R9_URL]: NURSING_R9_OPEN_HTML,
  }));
  assert.equal(facts.length, 0);
});

test("J12-07 emits nothing when the targeting statement is removed", async () => {
  const withoutTarget = NURSING_R9_OPEN_HTML.replace("静岡県立総合病院を対象に募集をしています。", "");
  const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", NURSING_OPEN_NOW, nursingFetch({
    [NURSING_R9_URL]: withoutTarget,
  }));
  assert.equal(facts.length, 0);
});

test("J12-07 emits nothing when the year page fetch fails", async () => {
  const facts = await extractShizuokaPhoNursingMonthlyJobs(NURSING_INDEX_HTML, "J12-07", NURSING_OPEN_NOW, nursingFetch({}));
  assert.equal(facts.length, 0);
});

const PHO_FELLOW_PROGRAMS = [
  "内科",
  "外科",
  "整形外科",
  "産婦人科",
  "耳鼻咽喉科",
  "泌尿器科",
  "脳神経外科",
  "放射線科",
  "麻酔科",
  "救急科",
  "形成外科",
  "総合診療",
];

const PHO_FELLOW_LIST_HTML = page(
  `<h1>募集診療科</h1>` +
  PHO_FELLOW_PROGRAMS.map(name =>
    `<div class="junction"><h2 class="junction-h2"><a href="https://www.shizuoka-pho.jp/fellow/sogo/recruit/program/index.html">${name}【令和9年度】</a></h2></div>`,
  ).join(""),
);

const fixturePdf = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const PHO_YOUKOU_PDF = fixturePdf("pho-r9-youkou.pdf");
const PHO_SCHEDULE_PDF = fixturePdf("pho-r9-schedule.pdf");

const phoFellowFetch: FetchImpl = async (input) => {
  if (input === PHO_SOGO_FELLOW_RECRUIT_URL) {
    return new Response(PHO_FELLOW_LIST_HTML, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
  }
  if (input === PHO_SOGO_FELLOW_YOUKOU_PDF_URL) {
    return new Response(PHO_YOUKOU_PDF, { status: 200, headers: { "content-type": "application/pdf" } });
  }
  if (input === PHO_SOGO_FELLOW_SCHEDULE_PDF_URL) {
    return new Response(PHO_SCHEDULE_PDF, { status: 200, headers: { "content-type": "application/pdf" } });
  }
  return new Response("not found", { status: 404 });
};

const PHO_FELLOW_PAY = "年収1,119万円（後期研修医平均支給見込・諸手当含む）";
const PHO_FELLOW_TITLES = PHO_FELLOW_PROGRAMS.map(name => `専攻医（${name}）`);

test("J12-09 extracts the program and round text from the requirement and schedule PDFs", async () => {
  const youkou = (await extractPdfText(PHO_YOUKOU_PDF)).normalize("NFKC");
  assert.ok(youkou.includes("内科15名"));
  assert.ok(youkou.includes("年収1,119万円"));
  assert.ok(youkou.includes("出願締切令和8年10月31日"));
  const schedule = (await extractPdfText(PHO_SCHEDULE_PDF)).normalize("NFKC");
  assert.ok(schedule.includes("2次募集時期(12月1日~12月12日)"));
  assert.ok(schedule.includes("3次募集時期(1月9日~1月23日)"));
});

test("J12-09 emits the twelve fellowship postings with the 2次募集 round deadline", async () => {
  const facts = await extractShizuokaPhoSogoFellowJobs(PHO_FELLOW_LIST_HTML, "J12-09", "2026-12-07T00:00:00.000Z", phoFellowFetch);
  assert.equal(facts.length, 12);
  assert.deepEqual(facts.map(fact => fact.title).sort(), [...PHO_FELLOW_TITLES].sort());
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 12);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-09");
    assert.equal(fact.apply_deadline, "2026-12-12");
    assert.equal(fact.pay_text, PHO_FELLOW_PAY);
    assert.equal(fact.employment_type, "有期雇用職員");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, "静岡県立総合病院");
    assert.equal(fact.venue_address, "静岡県静岡市葵区北安東4丁目27番1号");
    assert.equal(fact.starts_at, "2026-12-07");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, "2026-12-07T00:00:00.000Z");
    assert.equal(fact.url.indexOf(`${PHO_SOGO_FELLOW_YOUKOU_PDF_URL}#`), 0);
  }
});

test("J12-09 advances to the 3次募集 deadline after the 2次募集 round closes", async () => {
  const facts = await extractShizuokaPhoSogoFellowJobs(PHO_FELLOW_LIST_HTML, "J12-09", "2026-12-13T00:00:00.000Z", phoFellowFetch);
  assert.equal(facts.length, 12);
  for (const fact of facts) assert.equal(fact.apply_deadline, "2027-01-23");
});

test("J12-09 emits nothing after the final round closes", async () => {
  const facts = await extractShizuokaPhoSogoFellowJobs(PHO_FELLOW_LIST_HTML, "J12-09", "2027-01-24T00:00:00.000Z", phoFellowFetch);
  assert.equal(facts.length, 0);
});

test("J12-09 emits nothing when the requirements PDF cannot be read", async () => {
  const missing: FetchImpl = async () => new Response("not found", { status: 404 });
  const facts = await extractShizuokaPhoSogoFellowJobs(PHO_FELLOW_LIST_HTML, "J12-09", "2026-12-07T00:00:00.000Z", missing);
  assert.equal(facts.length, 0);
});

test("registers the J12 adapters", () => {
  const expected: Array<[string, string]> = [
    ["J12-01", PHO_KODOMO_DOCTOR_URL],
    ["J12-02", PHO_KOKORO_DOCTOR_URL],
    ["J12-03", PHO_KODOMO_FELLOW_2027_URL],
    ["J12-04", PHO_SOGO_FIXED_TERM_URL],
    ["J12-05", PHO_KODOMO_FIXED_TERM_URL],
    ["J12-06", PHO_KOKORO_FIXED_TERM_URL],
    ["J12-07", PHO_NURSING_EXAM_INDEX_URL],
    ["J12-09", PHO_SOGO_FELLOW_RECRUIT_URL],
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
  assert.equal(SOURCE_ADAPTERS["J12-04"]!.extract, extractShizuokaPhoSogoFixedTermJobs);
  assert.equal(SOURCE_ADAPTERS["J12-05"]!.extract, extractShizuokaPhoKodomoFixedTermJobs);
  assert.equal(SOURCE_ADAPTERS["J12-06"]!.extract, extractShizuokaPhoKokoroFixedTermJobs);
  assert.equal(SOURCE_ADAPTERS["J12-07"]!.extract, extractShizuokaPhoNursingMonthlyJobs);
  assert.equal(SOURCE_ADAPTERS["J12-09"]!.extract, extractShizuokaPhoSogoFellowJobs);
});


const CO_MEDICAL_INDEX_HTML = material("cm-top.html");
const CE_PROFESSION_URL = "https://www.shizuoka-pho.jp/co-medical/ce/";
const PHARM_PROFESSION_URL = "https://www.shizuoka-pho.jp/co-medical/pharmacist/";
const CE_LEAF_URL = "https://www.shizuoka-pho.jp/co-medical/ce/kougakugishi08-83976/";
const PHARM_LEAF_URL = "https://www.shizuoka-pho.jp/co-medical/pharmacist/yakkuzai09-74106/";
const CLOSED_CO_MEDICAL_LEAF_URL = "https://www.shizuoka-pho.jp/co-medical/st/closed/";

const coMedicalProfessionStub = (leafUrl: string): string =>
  page(`<h1>医療技術者</h1><ul><li><a href="${leafUrl}index.html">募集情報</a></li></ul>`);

const CO_MEDICAL_LEAF_FIXTURES: Array<[string, string]> = [
  ["https://www.shizuoka-pho.jp/co-medical/st/genngotyoukaku08/", "cm-st.html"],
  ["https://www.shizuoka-pho.jp/co-medical/psw/psw/", "cm-psw.html"],
  ["https://www.shizuoka-pho.jp/co-medical/cgc/genngotyoukaku08-93538-96939/", "cm-cgc.html"],
  ["https://www.shizuoka-pho.jp/co-medical/ot/sagyo08-42186/", "cm-ot.html"],
  [CE_LEAF_URL, "cm-ce.html"],
  [PHARM_LEAF_URL, "cm-pharm.html"],
];

const CO_MEDICAL_PAGES: Record<string, string> = Object.fromEntries([
  ...CO_MEDICAL_LEAF_FIXTURES.map(([url, name]) => [url, material(name)] as [string, string]),
  [CE_PROFESSION_URL, coMedicalProfessionStub(CE_LEAF_URL)] as [string, string],
  [PHARM_PROFESSION_URL, coMedicalProfessionStub(PHARM_LEAF_URL)] as [string, string],
]);

const coMedicalFetch: FetchImpl = async (input) => {
  const body = CO_MEDICAL_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const CO_MEDICAL_EXPECTED: Array<[string, string]> = [
  ["遺伝カウンセラー", "2026-12-07"],
  ["作業療法士", "2026-12-07"],
  ["臨床工学技士", "2026-12-07"],
  ["薬剤師", "2026-12-07"],
  ["精神保健福祉士", "2026-12-25"],
  ["言語聴覚士", "2027-01-07"],
];

const CO_MEDICAL_TITLE_URL: Record<string, string> = {
  "遺伝カウンセラー": "https://www.shizuoka-pho.jp/co-medical/cgc/genngotyoukaku08-93538-96939/",
  "作業療法士": "https://www.shizuoka-pho.jp/co-medical/ot/sagyo08-42186/",
  "臨床工学技士": CE_LEAF_URL,
  "薬剤師": PHARM_LEAF_URL,
  "精神保健福祉士": "https://www.shizuoka-pho.jp/co-medical/psw/psw/",
  "言語聴覚士": "https://www.shizuoka-pho.jp/co-medical/st/genngotyoukaku08/",
};

test("J12-08 extracts the six co-medical postings discovered from the index", async () => {
  const fetchedAt = "2026-12-07T00:00:00.000Z";
  const facts = await extractShizuokaPhoCoMedicalJobs(CO_MEDICAL_INDEX_HTML, "J12-08", fetchedAt, coMedicalFetch);
  assert.equal(facts.length, 6);
  assert.deepEqual(
    facts.map(fact => `${fact.title}|${fact.apply_deadline}`).sort(),
    CO_MEDICAL_EXPECTED.map(([title, deadline]) => `${title}|${deadline}`).sort(),
  );
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 6);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J12-08");
    assert.equal(fact.organizer_name, OPERATOR);
    assert.equal(fact.venue_name, "静岡県立病院機構");
    assert.equal(fact.venue_address, ADDRESS);
    assert.equal(fact.employment_type, "正規職員");
    assert.equal(fact.pay_text, null);
    assert.equal(fact.starts_at, "2026-12-07");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, fetchedAt);
    assert.equal(fact.url, CO_MEDICAL_TITLE_URL[fact.title]);
  }
});

test("J12-08 keeps a leaf whose deadline equals the fetch date and drops expired leaves", async () => {
  const facts = await extractShizuokaPhoCoMedicalJobs(CO_MEDICAL_INDEX_HTML, "J12-08", "2026-12-08T00:00:00.000Z", coMedicalFetch);
  assert.equal(facts.length, 2);
  assert.deepEqual(
    facts.map(fact => `${fact.title}|${fact.apply_deadline}`).sort(),
    ["精神保健福祉士|2026-12-25", "言語聴覚士|2027-01-07"].sort(),
  );
});

test("J12-08 emits nothing for a leaf that announces no recruitment", async () => {
  const closedLeaf = page(`<h1>【令和9年1月7日締切】言語聴覚士　募集！！</h1><h3>申込受付期間</h3><p>令和9年1月7日まで</p><p>現在、募集はございません</p>`);
  const closedIndex = page(`<h1>医療技術者</h1><a href="${CLOSED_CO_MEDICAL_LEAF_URL}">募集情報</a>`);
  const closedFetch: FetchImpl = async (input) => {
    if (input === CLOSED_CO_MEDICAL_LEAF_URL) {
      return new Response(closedLeaf, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
    }
    return new Response("not found", { status: 404 });
  };
  const facts = await extractShizuokaPhoCoMedicalJobs(closedIndex, "J12-08", "2026-12-07T00:00:00.000Z", closedFetch);
  assert.equal(facts.length, 0);
});
