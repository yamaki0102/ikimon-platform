import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { extractJsonLd } from "./extractJsonLd";
import { J2_SOURCE_ADAPTERS } from "./extractJ2Jobs";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { runCanonicalizeJobs } from "./canonicalizeJobs";
import { ingestFacts } from "./ingest";
import { loadRegionJobShelf } from "./jobs";
import { migratedDb } from "./sqliteDb.testkit";
import { resolveVenue } from "./venueResolve";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const T0 = "2026-12-02T00:00:00.000Z";
const REGISTERED = ["J2-01", "J2-02", "J2-03", "J2-04", "J2-05", "J2-07", "J2-08", "J2-09", "J2-10", "J2-13", "J2-14", "J2-15", "J2-16", "J2-102", "J2-112", "J2-117", "J2-122", "J2-148", "J2-123", "J2-156", "J2-185"];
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

const hamaMedTable = (rows: string): string =>
  `<html><head><title>採用情報｜国立大学法人 浜松医科大学</title></head><body><main><table><tbody>${rows}</tbody></table></main></body></html>`;

test("Hamamatsu Medical University reads the employment form and Reiwa deadline from its row", async () => {
  const html = hamaMedTable(`
<tr>
  <td><a href="/jobs/seizinkangojyunkyo.html">臨床看護学講座（成人看護学）</a></td>
  <td>常勤</td>
  <td>令和9年1月18日(月)正午【必着】</td>
</tr>`);
  const facts = await run("J2-07", "inline-hama-med.html", html);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "臨床看護学講座（成人看護学）");
  assert.equal(facts[0]!.employment_type, "常勤");
  assert.equal(facts[0]!.apply_deadline, "2027-01-18");
  assert.equal(facts[0]!.ends_at, null);
});

test("Hamamatsu Medical University keeps the whole part-timer employment text and no date for rolling recruitment", async () => {
  const html = hamaMedTable(`
<tr>
  <td><a href="/jobs/kangojosyu.html">看護部看護助手</a></td>
  <td>非常勤（パートタイマー職員）</td>
  <td>随時募集※定員に達し次第終了</td>
</tr>`);
  const facts = await run("J2-07", "inline-hama-med.html", html);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.employment_type, "非常勤（パートタイマー職員）");
  assert.equal(facts[0]!.apply_deadline, null);
});

test("Hamamatsu Medical University accepts the hospital nursing vacancy path", async () => {
  const html = hamaMedTable(`
<tr>
  <td><a href="https://www.hama-med.ac.jp/hos/vacancies/nursing/nursing5.html">看護部看護師</a></td>
</tr>`);
  const facts = await run("J2-07", "inline-hama-med.html", html);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.url, "https://www.hama-med.ac.jp/hos/vacancies/nursing/nursing5.html");
  assert.equal(facts[0]!.external_ref, "/hos/vacancies/nursing/nursing5.html");
  assert.equal(facts[0]!.title, "看護部看護師");
  assert.equal(facts[0]!.category, "大学職員");
  assert.equal(facts[0]!.employment_type, null);
  assert.equal(facts[0]!.apply_deadline, null);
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

test("Fukusenkai JobPosting yields the Hamamatsu support-staff opening", async () => {
  const facts = await run("J2-117", "j2-117-fukusenkai.html");
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.kind, "job");
  assert.equal(job.url, "https://wagasyade-saiyo.jp/fukusenkai/recruitment/detail/4277974/");
  assert.equal(job.external_ref, "7e975640f5165a5e002d0ba68339429d");
  assert.equal(job.title, "介護・福祉・ヘルパー");
  assert.equal(job.organizer_name, "社会福祉法人復泉会");
  assert.equal(job.venue_address, "静岡県浜松市中央区南浅田2-12-26くるみ作業所");
  assert.equal(job.employment_type, "正社員");
  assert.equal(job.starts_at, "2026-11-13T08:26:34.000Z");
});

test("Kuretakeso JobPosting yields the Hamamatsu manager candidate opening", async () => {
  const facts = await run("J2-122", "j2-122-kuretakeso.html");
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.external_ref, "f90122d2e5866572a51e82ff2ca06493");
  assert.equal(job.title, "ホテル・ブライダル・旅館・旅行・リゾート");
  assert.equal(job.organizer_name, "呉竹荘 本館");
  assert.equal(job.venue_address, "静岡県浜松市中央区東伊場1-1-26");
  assert.equal(job.employment_type, "正社員");
});

test("Suzukaku JobPosting parses even with raw newlines in the description", async () => {
  const facts = await run("J2-123", "j2-123-suzukaku.html");
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.external_ref, "1434384");
  assert.equal(job.title, "「バイク・車部品等」の営業・調達推進スタッフ");
  assert.equal(job.organizer_name, "鈴覚株式会社 求人採用サイト");
  assert.equal(job.venue_address, "静岡県浜松市中央区大柳町727");
  assert.equal(job.employment_type, "正社員");
  assert.equal(job.starts_at, "2025-05-21");
});

test("HMI JobPosting keeps the Hamamatsu Marriott facility-management opening", async () => {
  const facts = await run("J2-185", "j2-185-hmi.html");
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.external_ref, "bbf646e20054178e76b22bd8f22e5a80");
  assert.equal(job.title, "ホテル・ブライダル・旅館・旅行・リゾート");
  assert.equal(job.organizer_name, "浜松マリオットホテル");
  assert.equal(job.venue_address, "静岡県浜松市中央区東伊場1-3-1");
  assert.equal(job.employment_type, "業務委託");
});

test("JSON-LD sources drop postings whose location is not Hamamatsu", async () => {
  for (const [id, file] of [["J2-117", "j2-117-fukusenkai.html"], ["J2-122", "j2-122-kuretakeso.html"], ["J2-123", "j2-123-suzukaku.html"], ["J2-185", "j2-185-hmi.html"]] as const) {
    assert.deepEqual(await run(id, file, fx(file).replace(/浜松市/g, "千代田区")), [], id);
  }
});

test("J2 JSON-LD job resolves to the Hamamatsu ward and leaves the shelf after its deadline", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.exec("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t'),('22131','ward','22130','中央区','t')");
  const [extracted] = await run("J2-117", "j2-117-fukusenkai.html");
  const fact = { ...extracted!, venue_name: "くるみ作業所", apply_deadline: "2026-12-31" };
  const venue = await resolveVenue(db, fact, null);
  assert.deepEqual([venue.city_unit_id, venue.admin_unit_id], ["22130", "22131"]);
  await ingestFacts(db, "J2-117", [fact], T0);
  await runCanonicalizeJobs(db, Date.parse("2026-12-02T03:00:00Z"));
  const shelf = await loadRegionJobShelf(db, "浜松市", new Date("2026-12-02T03:00:00Z"), { hrefBase: "/x" });
  assert.equal(shelf.total, 1);
  assert.equal(shelf.items[0]!.place_label, "中央区");
  assert.equal(shelf.items[0]!.deadline_at, "2026-12-31");
  await runCanonicalizeJobs(db, Date.parse("2027-01-05T00:00:00Z"));
  assert.equal((sqlite.prepare("SELECT status FROM ext_jobs").get() as { status: string }).status, "expired");
  assert.equal((await loadRegionJobShelf(db, "浜松市", new Date("2027-01-05T00:00:00Z"), { hrefBase: "/x" })).total, 0);
});

test("Asahi Denso new-graduate guide keeps both Hamamatsu courses", async () => {
  const facts = await run("J2-102", "j2-102-asahidenso.html");
  assert.equal(facts.length, 2);
  const technical = facts.find(f => f.title.startsWith("技術系"))!;
  assert.equal(technical.title, "技術系（新卒採用・2027年卒業）");
  assert.equal(technical.category, "製品設計、生産技術、品質保証、社内SE 等");
  assert.equal(technical.employment_type, "新卒採用");
  assert.equal(technical.venue_address, "静岡県浜松市");
  assert.equal(technical.external_ref, "/guide/#技術系");
  assert.equal(facts.find(f => f.title.startsWith("事務系"))!.category, "営業、資材調達、品質保証、社内SE 等");
  assert.deepEqual(await run("J2-102", "j2-102-asahidenso.html", fx("j2-102-asahidenso.html").replace(/浜松市/g, "千代田区")), []);
});

test("Hamamatsu Iwata Shinkin new-graduate outline keeps both courses in Hamamatsu", async () => {
  const facts = await run("J2-148", "j2-148-hamamatsu-iwata.html");
  assert.equal(facts.length, 2);
  const general = facts.find(f => f.title === "総合職（新卒採用）")!;
  assert.equal(general.category, "総合職");
  assert.equal(general.venue_name, "浜松いわた信用金庫");
  assert.equal(general.venue_address, "浜松市、湖西市、磐田市、袋井市、掛川市、菊川市、森町");
  assert.equal(general.external_ref, "/recruit/outline/#総合職");
  assert.ok(facts.some(f => f.title === "総合職（IT人財コース）（新卒採用）"));
  assert.deepEqual(await run("J2-148", "j2-148-hamamatsu-iwata.html", fx("j2-148-hamamatsu-iwata.html").replace(/浜松市/g, "千代田区")), []);
});

test("Sekisui Heim Tokai keeps the five roles whose work area includes Hamamatsu", async () => {
  const facts = await run("J2-156", "j2-156-sekisuiheim.html");
  assert.equal(facts.length, 5);
  assert.deepEqual(facts.map(f => f.title).sort(), ["エクステリアコーディネーター", "ハウジングアドバイザー", "住宅営業", "施工管理", "設計"].sort());
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市"));
  assert.ok(facts.every(f => f.employment_type === "正社員"));
  assert.equal(facts.find(f => f.title === "住宅営業")!.external_ref, "/tokai/recruit/#住宅営業");
  assert.deepEqual(await run("J2-156", "j2-156-sekisuiheim.html", fx("j2-156-sekisuiheim.html").replace(/浜松/g, "名古屋")), []);
});

test("migration 0112 seeds the batch2 sources enabled with their adapter URLs", () => {
  const { sqlite } = migratedDb();
  const ids = ["J2-102", "J2-112", "J2-117", "J2-122", "J2-123", "J2-148", "J2-156", "J2-185"];
  for (const id of ids) {
    const row = sqlite.prepare("SELECT source_id,name,operator,listing_url,method,terms_status,terms_note,enabled FROM ext_sources WHERE source_id=?").get(id) as Record<string, unknown> | undefined;
    assert.ok(row, id);
    assert.equal(row!.listing_url, J2_SOURCE_ADAPTERS[id]!.url, id);
    assert.equal(row!.method, "selector", id);
    assert.equal(row!.terms_status, "conditional", id);
    assert.equal(row!.terms_note, "職種・勤務地・締切などの事実項目とリンクのみ。本文複製しない", id);
    assert.equal(row!.enabled, 1, id);
    assert.ok(String(row!.name).length > 0, id);
    assert.ok(String(row!.operator).length > 0, id);
  }
});

test("Shunkado ATS list keeps only postings located in Hamamatsu", async () => {
  const facts = await run("J2-112", "j2-112-shunkado.html");
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title).sort(), ["クリスマスケーキの製造サポートスタッフ：短期アルバイト", "営業スタッフ"].sort());
  const xmas = facts.find(f => f.external_ref === "11724453")!;
  assert.equal(xmas.url, "https://hr-hacker.com/shunkado/job-offers/show/11724453");
  assert.equal(xmas.venue_name, "春華堂");
  assert.equal(xmas.venue_address, "〒434-0046 静岡県浜松市浜名区染地台6-8-7");
  assert.equal(xmas.employment_type, "アルバイト・パート");
  assert.equal(xmas.pay_text, "時給1,500円");
  assert.equal(xmas.category, "クリスマスケーキ製造サポートスタッフ：短期アルバイト");
  assert.ok(!facts.some(f => f.venue_address!.includes("磐田市")));
});

const BATCH3: Record<string, string> = {
  "J2-104": "j2-104-shoda.html",
  "J2-105": "j2-105-seirei-mikatahara.html",
  "J2-114": "j2-114-suzuki-jihan.html",
  "J2-115": "j2-115-tokiwa.html",
  "J2-129": "j2-129-suzukigumi.html",
  "J2-133": "j2-133-seirei-christopher.html",
  "J2-144": "j2-144-gomihattin.html",
  "J2-145": "j2-145-nakamura.html",
  "J2-146": "j2-146-suyama.html",
  "J2-147": "j2-147-jatopia.html",
  "J2-152": "j2-152-winde.html",
  "J2-162": "j2-162-ammic.html",
  "J2-163": "j2-163-entstore.html",
  "J2-164": "j2-164-mikkabi.html",
  "J2-166": "j2-166-rhythm.html",
  "J2-174": "j2-174-suzuki-business.html",
  "J2-177": "j2-177-nittai.html",
  "J2-180": "j2-180-entetsu-kensetsu.html",
};

test("J2 batch3 adapters are registered with their source URLs", () => {
  for (const id of Object.keys(BATCH3)) {
    assert.ok(SOURCE_ADAPTERS[id], id);
    assert.equal(SOURCE_ADAPTERS[id]!.url, J2_SOURCE_ADAPTERS[id]!.url, id);
  }
});

test("Shoda recruitment outline exposes new-graduate and career tracks in Hamamatsu", async () => {
  const facts = await run("J2-104", BATCH3["J2-104"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["新卒採用（製造・技術・営業・総務）", "キャリア採用（製造・技術・営業・総務）"]);
  assert.ok(facts.every(f => f.venue_address === "浜松市浜名区新都田1-9-2"));
  assert.equal(facts[0]!.external_ref, "/recruit/outline#graduate");
  assert.equal(facts[1]!.employment_type, "キャリア採用");
});

test("Seirei Mikatahara pharmacist page yields both Hamamatsu postings", async () => {
  const facts = await run("J2-105", BATCH3["J2-105"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["薬剤師", "薬剤助手"]);
  assert.equal(facts[0]!.venue_address, "静岡県浜松市中央区三方原町3453");
  assert.ok(facts[1]!.venue_address!.includes("三方原町3453"));
  assert.equal(facts[0]!.employment_type, "正職員（地域総合）");
  assert.equal(facts[1]!.employment_type, "フルタイムパート");
});

test("Suzuki Jihan new-graduate guideline keeps the roles whose offices include Hamamatsu", async () => {
  const facts = await run("J2-114", BATCH3["J2-114"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["営業職", "整備職"]);
  assert.ok(facts.every(f => f.venue_address!.includes("浜松市")));
  assert.ok(facts.every(f => f.employment_type === "新卒採用"));
});

test("Tokiwa requirements list keeps only the three Hamamatsu mid-career cards", async () => {
  const facts = await run("J2-115", BATCH3["J2-115"]!);
  assert.equal(facts.length, 3);
  assert.deepEqual(facts.map(f => f.title), ["【静岡県浜松市】建築施工管理", "【静岡県浜松市】建築設計", "【静岡県浜松市】土木施工管理"]);
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市"));
  assert.ok(facts.every(f => f.employment_type === "中途採用"));
  assert.ok(!facts.some(f => f.title.includes("東京都港区")));
  assert.equal(facts[0]!.external_ref, "/recruit/requirements/page.php?id=2");
});

test("Suzukigumi career page yields both Hamamatsu construction-management tracks", async () => {
  const facts = await run("J2-129", BATCH3["J2-129"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["土木・建築施工管理技術者（経験者）", "土木・建築施工管理技術者（未経験者）"]);
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市中央区"));
  assert.ok(facts.every(f => f.employment_type === "キャリア採用"));
});

test("Seirei Christopher global-school teacher page confirms its Hamamatsu location", async () => {
  const facts = await run("J2-133", BATCH3["J2-133"]!);
  assert.equal(facts.length, 1);
  assert.ok(facts[0]!.title.includes("Immersion & IB DP Teachers"));
  assert.equal(facts[0]!.venue_address, "静岡県浜松市中央区三方原町3453番地");
  assert.equal(facts[0]!.employment_type, "Full-time Teacher / Part-time Teacher");
  assert.equal(facts[0]!.category, "教員");
});

test("Gomihattin ATS posting keeps the Hamamatsu Chuo-ku restaurant job", async () => {
  const facts = await run("J2-144", BATCH3["J2-144"]!);
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.kind, "job");
  assert.equal(job.title, "レストラン・ファミレス・飲食店");
  assert.equal(job.organizer_name, "五味八珍 メイワン店");
  assert.equal(job.venue_address, "静岡県浜松市中央区砂山町6-1メイワン7F");
  assert.equal(job.employment_type, "パート");
  assert.equal(job.url, "https://wagasyade-saiyo.jp/gomihattin-recruit/recruitment/detail/4134495/");
});

test("Nakamura new-graduate outline confirms the Hamamatsu head office", async () => {
  const facts = await run("J2-145", BATCH3["J2-145"]!);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "総合職（土木技術職・建築技術職・営業職・事務職）");
  assert.ok(facts[0]!.venue_address!.includes("本社（浜松市）"));
  assert.equal(facts[0]!.employment_type, "新卒採用");
});

test("Suyama recruitment outline resolves the head office to its Hamamatsu address", async () => {
  const facts = await run("J2-146", BATCH3["J2-146"]!);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "総合職（建築施工管理、土木施工管理、設計、総務、営業）");
  assert.ok(facts[0]!.venue_address!.includes("静岡県浜松市中央区布橋2-6-1"));
});

test("JA Topia information page yields both Hamamatsu recruitment tracks", async () => {
  const facts = await run("J2-147", BATCH3["J2-147"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["総合職", "一般職"]);
  assert.ok(facts.every(f => f.venue_address === "浜松市（三ヶ日町・天竜区を除く）・湖西市"));
});

test("Winde career outline keeps the Hamamatsu head-office generalist job", async () => {
  const facts = await run("J2-152", BATCH3["J2-152"]!);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "総合職");
  assert.ok(facts[0]!.venue_address!.includes("本社（浜松市）"));
  assert.equal(facts[0]!.employment_type, "正社員");
});

test("Ammic career page keeps both roles in its Hamamatsu head office", async () => {
  const facts = await run("J2-162", BATCH3["J2-162"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["システムコンサルタント", "システムエンジニア"]);
  assert.ok(facts.every(f => f.venue_address!.includes("静岡県浜松市（本社）")));
});

test("Entstore ATS posting keeps the Hamamatsu Tateno store job", async () => {
  const facts = await run("J2-163", BATCH3["J2-163"]!);
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.title, "スーパーの惣菜スタッフ");
  assert.equal(job.organizer_name, "遠鉄ストア 立野店");
  assert.equal(job.venue_address, "静岡県浜松市中央区立野町543");
  assert.equal(job.employment_type, "パート");
  assert.equal(job.pay_text, "時給1,180円");
  assert.equal(job.starts_at, "2026-10-05");
});

test("Mikkabi recruitment page confirms the Hamamatsu Mihama-ku head office", async () => {
  const facts = await run("J2-164", BATCH3["J2-164"]!);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "令和9年度（2027）職員採用（中途採用含む）");
  assert.ok(facts[0]!.venue_address!.includes("静岡県浜松市浜名区三ヶ日町"));
  assert.equal(facts[0]!.category, "事務系・技術系");
});

test("Rhythm new-graduate page keeps both clerical and technical tracks in Hamamatsu", async () => {
  const facts = await run("J2-166", BATCH3["J2-166"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["文科系（事務系）", "理工系（技術系）"]);
  assert.ok(facts[0]!.category!.includes("事務系"));
  assert.ok(facts[1]!.category!.includes("技術系"));
  assert.ok(facts.every(f => f.venue_address === "静岡県浜松市（本社）"));
});

test("Suzuki Business new-graduate page keeps both Hamamatsu sales and specialist roles", async () => {
  const facts = await run("J2-174", BATCH3["J2-174"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["営業職", "専門職 コース管理"]);
  assert.ok(facts.every(f => f.venue_address!.includes("静岡県浜松市中央区篠原町21339")));
  assert.ok(facts.every(f => f.employment_type === "新卒採用"));
});

test("Hamamatsu Nittai recruit article keeps the Hamamatsu school office job", async () => {
  const facts = await run("J2-177", BATCH3["J2-177"]!);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "事務嘱託職員");
  assert.ok(facts[0]!.venue_address!.includes("静岡県浜松市中央区半田山3-30-1"));
  assert.equal(facts[0]!.employment_type, "嘱託職員");
});

test("Entetsu Kensetsu guide yields both new-graduate and mid-career Hamamatsu roles", async () => {
  const facts = await run("J2-180", BATCH3["J2-180"]!);
  assert.equal(facts.length, 2);
  assert.deepEqual(facts.map(f => f.title), ["建設総合職", "建設技術職（建築施工・ 土木施工・ 設備施工・ 設計）"]);
  assert.ok(facts.every(f => f.venue_address!.includes("浜松市中央区下池川町60-1")));
  assert.deepEqual(facts.map(f => f.employment_type), ["新卒採用", "中途採用"]);
});

test("batch3 sources without a confirmed Hamamatsu work location yield no jobs", async () => {
  for (const [id, file] of Object.entries(BATCH3)) {
    const html = fx(file).replace(/浜松市/gu, "千代田区").replace(/Hamamatsu/gu, "Chiyoda");
    assert.deepEqual(await run(id, file, html), [], id);
  }
});

test("migration 0117 seeds the batch3 sources enabled with their adapter URLs", () => {
  const { sqlite } = migratedDb();
  for (const id of Object.keys(BATCH3)) {
    const row = sqlite.prepare("SELECT source_id,name,operator,listing_url,method,terms_status,terms_note,enabled FROM ext_sources WHERE source_id=?").get(id) as Record<string, unknown> | undefined;
    assert.ok(row, id);
    assert.equal(row!.listing_url, J2_SOURCE_ADAPTERS[id]!.url, id);
    assert.equal(row!.method, "selector", id);
    assert.equal(row!.terms_status, "conditional", id);
    assert.equal(row!.terms_note, "職種・勤務地・締切などの事実項目とリンクのみ。本文複製しない", id);
    assert.equal(row!.enabled, 1, id);
    assert.ok(String(row!.name).length > 0, id);
    assert.ok(String(row!.operator).length > 0, id);
  }
});

const YAMAHA_HTML = `
<div id="rpt_GroupItem_customBg_0" class="greyBg">
<div class="inner clearfix">
<h3 class="tit">
    <a id="rpt_GroupItem_lkb_Title_0" href="javascript:__doPostBack(&#39;rpt_GroupItem$ctl00$lkb_Title&#39;,&#39;&#39;)">ヤマハグローバルウェブプラットフォームの開発推進エンジニア</a></h3>
<dl class="guidelines clearfix">
<dt>職種</dt><dd class="non-displayPc"><dd>マーケティング・セールス ＞デジタルプラットフォーム</dd>
<dt>勤務地</dt><dd class="non-displayPc"><dd>静岡県 ＞浜松市（本社地区）</dd><dd>神奈川県 ＞横浜市（みなとみらい）</dd>
</dl>
</div>
</div>

<div id="rpt_GroupItem_customBg_1" class="whiteBg">
<div class="inner clearfix">
<h3 class="tit">
    <a id="rpt_GroupItem_lkb_Title_1" href="javascript:__doPostBack(&#39;rpt_GroupItem$ctl01$lkb_Title&#39;,&#39;&#39;)">横浜拠点のセールスエンジニア</a></h3>
<dl class="guidelines clearfix">
<dt>職種</dt><dd class="non-displayPc"><dd>営業 ＞法人営業</dd>
<dt>勤務地</dt><dd class="non-displayPc"><dd>神奈川県 ＞横浜市（みなとみらい）</dd>
</dl>
</div>
</div>`;

test("Yamaha sonar list keeps only the card whose work location includes Hamamatsu", async () => {
  const facts = await run("J2-02", "", YAMAHA_HTML);
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.kind, "job");
  assert.equal(job.title, "ヤマハグローバルウェブプラットフォームの開発推進エンジニア");
  assert.equal(job.category, "マーケティング・セールス ＞デジタルプラットフォーム");
  assert.equal(job.venue_address, "静岡県 ＞浜松市（本社地区）");
  assert.equal(job.url, "https://yamaha-recruiting.snar.jp/index.aspx");
  assert.ok(job.external_ref.startsWith("snar_"));
  assert.equal(job.apply_deadline, null);
  assert.equal(job.ends_at, null);
  assert.equal(job.organizer_name, "ヤマハ株式会社");
  assert.equal(job.venue_name, "ヤマハ株式会社");
  assert.equal(job.pay_text, null);
  assert.equal(job.work_hours, null);
  assert.equal(job.apply_required, true);
});

test("Yamaha sonar list without cards yields no jobs", async () => {
  assert.deepEqual(await run("J2-02", "", "<html><body></body></html>"), []);
});

const KAWAI_HTML = `<!DOCTYPE html><html><body>
<dl class="jobList">
  <dt class="category" id="category01">中途採用</dt>
  <dd class="dataArea">
    <a class="linkKoma js_acceptLink" href="/kawai_saiyo/work_15772266/?via_recruit_page=1" target="_parent" rel="nofollow">
      <div class="headArea jobTitle">
        <h2 class="catch">電子楽器製品の生産技術担当</h2>
      </div>
      <div class="jobDataArea">
        <div>
          <dl class="dataSet">
            <dt class="label label--income"><span class="text"></span></dt>
            <dd class="data"><span class="index">月給&ensp;243,000円～<br/></span></dd>
          </dl>
          <dl class="dataSet">
            <dt class="label label--area"><span class="text"></span></dt>
            <dd class="data"><span class="index">静岡県浜松市<br/></span></dd>
          </dl>
          <dl class="dataSet">
            <dt class="label label--time"><span class="text"></span></dt>
            <dd class="data"><span class="index">09:00～17:45<br/></span></dd>
          </dl>
        </div>
        <div class="date">最終更新日：2026/10/22<br/></div>
      </div>
    </a>
  </dd>
  <dd class="dataArea">
    <a class="linkKoma js_acceptLink" href="/kawai_saiyo/work_18571162/?via_recruit_page=1" target="_parent" rel="nofollow">
      <div class="headArea jobTitle">
        <h2 class="catch">ピアノ・電子ピアノ販売業務&ensp;カワイショップ(青森県)</h2>
      </div>
      <div class="jobDataArea">
        <div>
          <dl class="dataSet">
            <dt class="label label--income"><span class="text"></span></dt>
            <dd class="data"><span class="index">月給&ensp;243,000円～<br/></span></dd>
          </dl>
          <dl class="dataSet">
            <dt class="label label--area"><span class="text"></span></dt>
            <dd class="data"><span class="index">青森県青森市<br/></span></dd>
          </dl>
          <dl class="dataSet">
            <dt class="label label--time"><span class="text"></span></dt>
            <dd class="data"><span class="index">09:00～17:45<br/></span></dd>
          </dl>
        </div>
        <div class="date">最終更新日：2026/10/22<br/></div>
      </div>
    </a>
  </dd>
</dl>
</body></html>`;

test("Kawai en-gage cards keep only Hamamatsu postings with their list fields", async () => {
  const facts = await run("J2-06", "", KAWAI_HTML);
  assert.equal(facts.length, 1);
  const job = facts[0]!;
  assert.equal(job.kind, "job");
  assert.equal(job.title, "電子楽器製品の生産技術担当");
  assert.equal(job.venue_address, "静岡県浜松市");
  assert.equal(job.pay_text, "月給 243,000円～");
  assert.equal(job.work_hours, "09:00～17:45");
  assert.equal(job.url, "https://en-gage.net/kawai_saiyo/work_15772266/");
  assert.equal(job.external_ref, "work_15772266");
  assert.equal(job.category, "中途採用");
  assert.equal(job.organizer_name, "株式会社河合楽器製作所");
  assert.equal(job.apply_deadline, null);
  assert.equal(job.ends_at, null);
  assert.equal(SOURCE_ADAPTERS["J2-06"]!.url, "https://en-gage.net/kawai_saiyo/");
});

test("Kawai en-gage page without cards yields no jobs", async () => {
  assert.deepEqual(await run("J2-06", "", `<html><body><dl class="jobList"></dl></body></html>`), []);
});

test("migration 0123 seeds the Kawai source enabled with its adapter URL", () => {
  const { sqlite } = migratedDb();
  const row = sqlite.prepare("SELECT source_id,name,operator,listing_url,method,terms_status,terms_note,enabled FROM ext_sources WHERE source_id=?").get("J2-06") as Record<string, unknown> | undefined;
  assert.ok(row);
  assert.equal(row!.listing_url, J2_SOURCE_ADAPTERS["J2-06"]!.url);
  assert.equal(row!.method, "selector");
  assert.equal(row!.terms_status, "conditional");
  assert.equal(row!.terms_note, "職種・勤務地・締切などの事実項目とリンクのみ。本文複製しない");
  assert.equal(row!.enabled, 1);
  assert.equal(row!.name, "株式会社河合楽器製作所");
  assert.equal(row!.operator, "株式会社河合楽器製作所");
});
