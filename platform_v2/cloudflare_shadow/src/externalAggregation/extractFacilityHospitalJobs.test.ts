import assert from "node:assert/strict";
import test from "node:test";
import { extractHamamatsuRohsaiJobs, extractMatsudaHospitalJobs, FACILITY_HOSPITAL_SOURCE_ADAPTERS } from "./extractFacilityHospitalJobs";
import type { FetchImpl } from "./fetchSource";
import { SOURCE_ADAPTERS } from "./sourceAdapters";

const T0 = "2026-12-06T00:00:00.000Z";

// Cut from the real https://hamamatsuh.johas.go.jp/recruit/application page
// (fetched 2026-12-06): the 看護師 and 医療職 sections only, with the site
// header, navigation, filter form and footer removed.
const ROHSAI_HTML = `<!DOCTYPE html><html lang="ja"><body>
<div id="result"><div class="recruit-job">
<section id="nurse"> 
<h3 id="kango">看護師</h3>
<ul class="application-list"> 
<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/intern.html" target="_self"></a>
<p class="ttl">インターンシップ・病院見学</p>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/2027nendokangosyoku.html" target="_self"></a>
<p class="ttl">2027年度 看護職</p>

<ul class="application-tag">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit03">正規職員</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/yakankangozyosyu.html" target="_self"></a>
<p class="ttl">夜間看護助手</p>

<ul class="application-tag">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit04">嘱託職員</li>

<li class="tag -recruit06">急募</li>
</ul>
</li>
</ul>
</section>
<section id="medical"> 
<h3>医療職</h3>
<ul class="application-list"> 
<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/reiwa9nendoyakuzaishi.html" target="_self"></a>
<p class="ttl">令和9年度 薬剤師</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit03">正規職員</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/yakugakuseiarbeit.html" target="_self"></a>
<p class="ttl">薬剤助手（薬学生アルバイト）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit04">嘱託職員</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/reiwa6nendoyakuzaishirousaigroup.html" target="_self"></a>
<p class="ttl">令和9年度 薬剤師（労災病院グループ採用情報）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit03">正規職員</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/rinsyoukougakugishi.html" target="_self"></a>
<p class="ttl">臨床工学技士</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit03">正規職員</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/shinryouhousyasengishisyougaisya.html" target="_self"></a>
<p class="ttl">診療放射線技師（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/sagyouryouhoushisyougaisya.html" target="_self"></a>
<p class="ttl">作業療法士（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/rinsyoukougakugishisyougaisya.html" target="_self"></a>
<p class="ttl">臨床工学技士（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/rigakuryouhoushisyougaisya.html" target="_self"></a>
<p class="ttl">理学療法士（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/gengochoukakushisyougaisya.html" target="_self"></a>
<p class="ttl">言語聴覚士（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/recruit/application/yakuzaishisyougaisyasyokutaku.html" target="_self"></a>
<p class="ttl">薬剤師（障害者・嘱託）</p>

<ul class="application-tag mb10">
<li class="tag-ttl">募集形態</li>

<li class="tag -recruit05">嘱託職員（障害者枠）</li>
</ul>
</li>

<li class="item hover-all"><a href="https://hamamatsuh.johas.go.jp/volunteer.html" target="_blank"></a>
<p class="ttl">ボランティア募集</p>
</li>
</ul>
</section>
</div></div>
</body></html>`;

test("extracts only the 募集形態 postings from the 看護師 and 医療職 sections", async () => {
  const facts = await extractHamamatsuRohsaiJobs(ROHSAI_HTML, "J11-01", T0);
  assert.equal(facts.length, 12);
  const titles = facts.map(fact => fact.title);
  assert.ok(titles.includes("2027年度 看護職"));
  assert.ok(titles.includes("夜間看護助手"));
  assert.ok(titles.includes("臨床工学技士"));
  assert.ok(!titles.includes("インターンシップ・病院見学"));
  assert.ok(!titles.includes("ボランティア募集"));
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, facts.length);
  assert.equal(facts[0]!.venue_name, "浜松労災病院");
  assert.equal(facts[0]!.venue_address, "静岡県浜松市");
  assert.equal(facts[0]!.organizer_name, "浜松労災病院");
  assert.equal(facts[0]!.starts_at, "2026-12-06");
  assert.equal(facts[0]!.ends_at, null);
  assert.equal(facts[0]!.all_day, true);
  assert.equal(facts[0]!.apply_deadline, null);
  assert.equal(facts[0]!.pay_text, null);
  assert.equal(facts[0]!.apply_required, true);
  assert.equal(facts[0]!.fetched_at, T0);
  assert.equal(facts[0]!.url, "https://hamamatsuh.johas.go.jp/recruit/application/2027nendokangosyoku.html");
  assert.equal(facts[0]!.external_ref, "/recruit/application/2027nendokangosyoku.html");

  const nurse = facts.find(fact => fact.title === "2027年度 看護職");
  assert.equal(nurse?.employment_type, "正規職員");
  const helper = facts.find(fact => fact.title === "夜間看護助手");
  assert.equal(helper?.employment_type, "嘱託職員");
  assert.equal(helper?.category, "看護師");
  assert.equal(facts.find(fact => fact.title === "臨床工学技士")?.category, "医療職");
});

test("registers the J11-01 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-01"]);
  assert.equal(SOURCE_ADAPTERS["J11-01"]!.url, "https://hamamatsuh.johas.go.jp/recruit/application");
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-01"]!.extract, extractHamamatsuRohsaiJobs);
});

// Trimmed copies of the four https://matsuda-hp.or.jp/recruit/ profession
// pages (fetched 2026-12-06): breadcrumb, profession heading and the
// definition table rows the extractor reads.
const MATSUDA_INDEX_HTML = `<!DOCTYPE html><html lang="ja"><body>
<ul class="menu">
<li><a href="/recruit/">採用情報</a></li>
<li><a href="/recruit/entry/">お問い合わせ・応募はこちら</a></li>
<li><a href="/recruit/feed/">フィード</a></li>
</ul>
<table class="table02">
<tr><th>大腸肛門病研修医師</th><td><a href="https://matsuda-hp.or.jp/recruit/%e5%a4%a7%e8%85%b8%e8%82%9b%e9%96%80%e7%97%85%e7%a0%94%e4%bf%ae%e5%8c%bb%e5%b8%ab/">詳しくみる</a></td></tr>
<tr><th>医師</th><td><a href="https://matsuda-hp.or.jp/recruit/doctor/">詳しくみる</a></td></tr>
<tr><th>看護師</th><td><a href="/recruit/%e7%9c%8b%e8%ad%b7%e5%b8%ab/">詳しくみる</a></td></tr>
<tr><th>薬剤師</th><td><a href="/recruit/%e8%96%ac%e5%89%a4%e5%b8%ab/">詳しくみる</a></td></tr>
<tr><th>掲載終了</th><td><a href="/recruit/missing/">詳しくみる</a></td></tr>
</table>
</body></html>`;

const MATSUDA_DOCTOR_URL = "https://matsuda-hp.or.jp/recruit/doctor/";
const MATSUDA_DOCTOR_HTML = `<!DOCTYPE html><html lang="ja"><head><title>医師</title></head><body>
<div class="breadcrumb box1000"><ol itemscope itemtype="https://schema.org/BreadcrumbList">
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/"><span itemprop="name">ホーム</span></a></li>
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/recruit"><span itemprop="name">採用情報</span></a></li>
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="${MATSUDA_DOCTOR_URL}"><span itemprop="name">医師</span></a></li>
</ol></div>
<div id="main_contents" class="box1000"><section class="content_recruit">
<h2 class="b_pink"><i><img src="/img/common/i_matuda_pink.png" alt="アイコン"></i><span>医師</span></h2>
<div class="table_wrap pl68 tL"><table class="table02 mb30"><tbody>
<tr><th>募集内容</th><td>・消化器内科医（ IBD・内視鏡に興味をお持ちの方）<br />
・消化器外科医</td></tr>
<tr><th>病院概要</th><td>【病床】60床<br />【医師】常勤医10名・非常勤医15名</td></tr>
</tbody></table></div>
</section></div></body></html>`;

const MATSUDA_NURSE_URL = "https://matsuda-hp.or.jp/recruit/%e7%9c%8b%e8%ad%b7%e5%b8%ab/";
const MATSUDA_NURSE_HTML = `<!DOCTYPE html><html lang="ja"><head><title>看護師</title></head><body>
<div class="breadcrumb box1000"><ol itemscope itemtype="https://schema.org/BreadcrumbList">
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/recruit"><span itemprop="name">採用情報</span></a></li>
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="${MATSUDA_NURSE_URL}"><span itemprop="name">看護師</span></a></li>
</ol></div>
<div id="main_contents" class="box1000"><section class="content_recruit">
<h2 class="b_pink"><i><img src="/img/common/i_matuda_pink.png" alt="アイコン"></i><span>看護師</span></h2>
<div class="table_wrap pl68 tL"><table class="table02 mb30"><tbody>
<tr><th><span style="font-weight: 400;">募集内容</span></th><td>・看護師</td></tr>
<tr><th><span style="font-weight: 400;">病院概要</span></th><td>胃腸・肛門専門病院<br />【病床数】60床</td></tr>
<tr><th><span style="font-weight: 400;">勤務条件</span></th><td>＜勤務体制＞夜勤可能常勤や日勤＋遅番常勤、日勤常勤など<br />
＜待遇＞<br />
初任給（病棟）　287,000円（夜間勤務手当を含む）</td></tr>
</tbody></table></div>
</section></div></body></html>`;

const MATSUDA_PHARM_URL = "https://matsuda-hp.or.jp/recruit/%e8%96%ac%e5%89%a4%e5%b8%ab/";
const MATSUDA_PHARM_HTML = `<!DOCTYPE html><html lang="ja"><head><title>薬剤師</title></head><body>
<div class="breadcrumb box1000"><ol itemscope itemtype="https://schema.org/BreadcrumbList">
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/recruit"><span itemprop="name">採用情報</span></a></li>
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="${MATSUDA_PHARM_URL}"><span itemprop="name">薬剤師</span></a></li>
</ol></div>
<div id="main_contents" class="box1000"><section class="content_recruit">
<h2 class="b_pink"><i><img src="/img/common/i_matuda_pink.png" alt="アイコン"></i><span>薬剤師</span></h2>
<div class="table_wrap pl68 tL"><table class="table02 mb30"><tbody>
<tr><th>募集内容</th><td>1名（年齢不問）</td></tr>
<tr><th>業務内容</th><td>薬剤業務一般</td></tr>
<tr><th>勤務内容</th><td>【雇用形態】正職員<br />【勤務時間】平日：8:30～17:15</td></tr>
</tbody></table></div>
</section></div></body></html>`;

const MATSUDA_RESIDENT_URL = "https://matsuda-hp.or.jp/recruit/%e5%a4%a7%e8%85%b8%e8%82%9b%e9%96%80%e7%97%85%e7%a0%94%e4%bf%ae%e5%8c%bb%e5%b8%ab/";
const MATSUDA_RESIDENT_HTML = `<!DOCTYPE html><html lang="ja"><head><title>大腸肛門病研修医師</title></head><body>
<div class="breadcrumb box1000"><ol itemscope itemtype="https://schema.org/BreadcrumbList">
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="/recruit"><span itemprop="name">採用情報</span></a></li>
<li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><a itemprop="item" href="${MATSUDA_RESIDENT_URL}"><span itemprop="name">大腸肛門病研修医師</span></a></li>
</ol></div>
<div id="main_contents" class="box1000"><section class="content_recruit">
<h2 class="b_pink"><i><img src="/img/common/i_matuda_pink.png" alt="アイコン"></i><span>大腸肛門病研修医師</span></h2>
<div class="table_wrap pl68 tL"><table class="table02 mb30"><tbody>
<tr><th>募集内容</th><td>当院では今年も大腸肛門病および消化器内視鏡の研修を希望される医師を募集しております。</td></tr>
<tr><th>施設認定</th><td>・日本大腸肛門病学会認定修練施設</td></tr>
<tr><th>期間</th><td>約半年〜1年</td></tr>
</tbody></table></div>
</section></div></body></html>`;

const MATSUDA_PAGES: Record<string, string> = {
  [MATSUDA_DOCTOR_URL]: MATSUDA_DOCTOR_HTML,
  [MATSUDA_NURSE_URL]: MATSUDA_NURSE_HTML,
  [MATSUDA_PHARM_URL]: MATSUDA_PHARM_HTML,
  [MATSUDA_RESIDENT_URL]: MATSUDA_RESIDENT_HTML,
};

const matsudaFetch: FetchImpl = async (input) => {
  const body = MATSUDA_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts the five Matsuda Hospital postings from the profession pages", async () => {
  const facts = await extractMatsudaHospitalJobs(MATSUDA_INDEX_HTML, "J11-02", T0, matsudaFetch);
  assert.equal(facts.length, 5);

  const doctors = facts.filter(fact => fact.url === MATSUDA_DOCTOR_URL);
  assert.equal(doctors.length, 2);
  assert.deepEqual(doctors.map(fact => fact.title), ["消化器内科医", "消化器外科医"]);
  assert.equal(new Set(doctors.map(fact => fact.external_ref)).size, 2);

  const nurse = facts.find(fact => fact.title === "看護師");
  assert.ok(nurse);
  assert.equal(nurse.url, MATSUDA_NURSE_URL);
  assert.ok(nurse.pay_text?.includes("287,000"));

  const pharmacist = facts.find(fact => fact.title === "薬剤師");
  assert.ok(pharmacist);
  assert.equal(pharmacist.url, MATSUDA_PHARM_URL);
  assert.ok(pharmacist.employment_type?.includes("正職員"));

  const resident = facts.find(fact => fact.title === "研修医（大腸肛門病）");
  assert.ok(resident);
  assert.equal(resident.url, MATSUDA_RESIDENT_URL);

  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, facts.length);
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-02");
    assert.equal(fact.organizer_name, "医療法人社団松愛会松田病院");
    assert.equal(fact.venue_name, "松田病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区入野町753");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-02 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-02"]);
  assert.equal(SOURCE_ADAPTERS["J11-02"]!.url, "https://matsuda-hp.or.jp/recruit/");
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-02"]!.extract, extractMatsudaHospitalJobs);
});
