import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { extractJsonLd } from "./extractJsonLd";
import { J2_SOURCE_ADAPTERS } from "./extractJ2Jobs";
import { SOURCE_ADAPTERS } from "./sourceAdapters";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const T0 = "2026-12-02T00:00:00.000Z";
const REGISTERED = ["J2-01", "J2-03", "J2-04", "J2-05", "J2-07", "J2-08", "J2-09", "J2-10", "J2-13", "J2-14", "J2-15", "J2-16"];
const run = (id: string, file: string, html = fx(file)) => J2_SOURCE_ADAPTERS[id]!.extract(html, id, T0);

test("J2 adapters are registered with their source URLs", () => {
  for (const id of REGISTERED) {
    assert.ok(SOURCE_ADAPTERS[id], id);
    assert.equal(SOURCE_ADAPTERS[id]!.url, J2_SOURCE_ADAPTERS[id]!.url);
  }
});

test("extractJsonLd maps JobPosting", async () => {
  const facts = await extractJsonLd(fx("j2-10-hamakyorex.html"), "J2-10", J2_SOURCE_ADAPTERS["J2-10"]!.url, T0);
  assert.equal(facts.length, 2);
  const job = facts.find(f => f.external_ref === "jobgear_AE0310205459")!;
  assert.equal(job.kind, "job");
  assert.equal(job.title, "新卒採用 総合職（倉庫内マネージャー）（入出庫・商品管理・検品・検査）");
  assert.equal(job.venue_address, "静岡県浜松市中央区");
  assert.equal(job.organizer_name, "株式会社ハマキョウレックス 新卒採用");
  assert.equal(job.employment_type, "正社員");
  assert.equal(job.pay_text, "月給250,000円");
  assert.equal(job.starts_at, "2026-03-10");
  assert.equal(job.apply_deadline, "2030-03-31");
  assert.equal(job.category, "入出庫・商品管理・検品・検査");
});

test("Hamakyorex keeps only the Hamamatsu posting", async () => {
  const facts = await run("J2-10", "j2-10-hamakyorex.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.external_ref, "jobgear_AE0310205459");
  assert.ok(facts[0]!.venue_address!.includes("浜松市"));
});

test("Suzuki keeps only listings whose title confirms Hamamatsu", async () => {
  const facts = await run("J2-01", "j2-01-suzuki.html");
  assert.equal(facts.length, 3);
  assert.ok(facts.every(f => f.title.startsWith("【浜松】")));
  assert.ok(facts.every(f => !f.title.includes("湖西")));
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市"));
  assert.equal(facts[0]!.organizer_name, "スズキ株式会社");
});

test("Hamamatsu Photonics detail is extracted from the work-location field", async () => {
  const facts = await run("J2-03", "j2-03-photonics.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "画像処理応用装置の回路設計");
  assert.equal(facts[0]!.venue_address, "静岡県浜松市");
  assert.equal(facts[0]!.organizer_name, "浜松ホトニクス株式会社");
  assert.equal(facts[0]!.kind, "job");
});

test("Seirei Hamamatsu new-graduate nursing page yields one located job", async () => {
  const facts = await run("J2-04", "j2-04-seirei-hamamatsu.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "看護師・助産師（新卒採用・2027年4月採用）");
  assert.equal(facts[0]!.venue_name, "聖隷浜松病院");
  assert.ok(facts[0]!.venue_address!.includes("浜松市中央区住吉"));
});

test("Hamamatsu Medical Center list excludes navigation and non-job links", async () => {
  const facts = await run("J2-05", "j2-05-hmedc.html");
  assert.equal(facts.length, 3);
  assert.deepEqual(facts.map(f => f.title).sort(), ["保育士（正職員）", "医師（心臓血管外科）", "学生看護助手（アルバイト）"].sort());
  assert.ok(facts.every(f => f.venue_address!.includes("浜松市中央区富塚町")));
  assert.equal(facts.find(f => f.title.includes("保育士"))!.employment_type, "正職員");
  assert.equal(facts.find(f => f.title.includes("学生"))!.employment_type, "アルバイト");
  assert.equal(new Set(facts.map(f => f.external_ref)).size, 3);
});

test("Hamamatsu Medical University list dedupes and stays on its own host", async () => {
  const facts = await run("J2-07", "j2-07-hama-med.html");
  assert.equal(facts.length, 2);
  assert.ok(facts.every(f => f.url.startsWith("https://www.hama-med.ac.jp/jobs/")));
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市"));
  assert.equal(new Set(facts.map(f => f.external_ref)).size, 2);
});

test("Tenryu Kohseikai list keeps only cards located in Hamamatsu", async () => {
  const facts = await run("J2-08", "j2-08-tenryu.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "障がい者支援施設の生活支援員");
  assert.equal(facts[0]!.venue_name, "天竜厚生会 赤石寮");
  assert.equal(facts[0]!.venue_address, "〒431-3423 静岡県浜松市天竜区渡ヶ島３２４");
  assert.equal(facts[0]!.employment_type, "正社員");
  assert.ok(!facts.some(f => f.venue_address!.includes("掛川市")));
});

test("Somic detail exposes location, employment and pay", async () => {
  const facts = await run("J2-09", "j2-09-somic.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "自動車部品の製造(マシンオペレーター)");
  assert.equal(facts[0]!.venue_name, "鶴見工場");
  assert.equal(facts[0]!.venue_address, "静岡県浜松市中央区鶴見町2702-16 鶴見工場");
  assert.equal(facts[0]!.employment_type, "正社員");
  assert.ok(facts[0]!.pay_text!.includes("月給205,000"));
});

test("Seirei Christopher faculty PDFs keep their deadline", async () => {
  const facts = await run("J2-13", "j2-13-seirei-christopher.html");
  assert.equal(facts.length, 2);
  assert.equal(facts[0]!.title, "看護学部 成人看護学領域（准教授）");
  assert.equal(facts[0]!.employment_type, "准教授");
  assert.equal(facts[0]!.apply_deadline, "2026-12-04");
  assert.ok(facts.every(f => f.url.endsWith(".pdf")));
  assert.ok(facts.every(f => f.venue_address!.includes("浜松市中央区三方原町")));
});

test("Hamamatsu Red Cross doctor page yields two doctor postings", async () => {
  const facts = await run("J2-14", "j2-14-hamamatsu-jrc.html");
  assert.equal(facts.length, 2);
  const female = facts.find(f => f.title === "女性乳腺外科医")!;
  assert.equal(female.employment_type, "正規職員（常勤）");
  assert.equal(facts.find(f => f.title === "常勤医師")!.employment_type, "正規職員");
  assert.ok(facts.every(f => f.venue_address === "〒434-8533 静岡県浜松市浜名区小林1088-1"));
});

test("Hamamatsu Shakyou news list dedupes the same announcement", async () => {
  const facts = await run("J2-15", "j2-15-hamamatsu-syakyou.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "令和９年度正規職員募集のお知らせ");
  assert.equal(facts[0]!.starts_at, "2026-11-26");
  assert.equal(facts[0]!.external_ref, "/2026/11/post-26158/");
  assert.equal(facts[0]!.employment_type, "正規職員");
});

test("HCF keeps the current temporary-contract announcement", async () => {
  const facts = await run("J2-16", "j2-16-hcf.html");
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.venue_name, "浜松市秋野不矩美術館");
  assert.equal(facts[0]!.employment_type, "臨時契約員");
  assert.equal(facts[0]!.starts_at, "2026-12-01");
  assert.equal(facts[0]!.external_ref, "/aboutus/recruit/contractor/");
});

test("sources without a confirmed Hamamatsu work location yield no jobs", async () => {
  assert.deepEqual(await run("J2-03", "j2-03-photonics.html", fx("j2-03-photonics.html").replace("静岡県浜松市", "東京都千代田区")), []);
  assert.deepEqual(await run("J2-14", "j2-14-hamamatsu-jrc.html", fx("j2-14-hamamatsu-jrc.html").replace("静岡県浜松市浜名区", "東京都千代田区")), []);
  assert.deepEqual(await run("J2-16", "j2-16-hcf.html", fx("j2-16-hcf.html").replace("静岡県浜松市中央区", "東京都千代田区")), []);
});
