import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { extractHamamatsuRohsaiJobs, extractMatsudaHospitalJobs, extractSeireiHamamatsuHospitalJobs, extractSeireiHamamatsuRecruitSiteJobs, extractSeireiMikataharaHospitalJobs, extractHamamatsuRedCrossHospitalJobs, extractJuzenMemorialHospitalJobs, extractNishiyamaHospitalJobs, extractHamamatsuRehabHospitalJobs, extractTokohaRehabilitationHospitalJobs, extractAsayamaHospitalJobs, extractShinhamaHospitalJobs, extractTenryuHospitalJobs, extractAzumaKaiHeianNoMoriHospitalJobs, extractSakumaHospitalJobs, extractHamamatsuUniversityHospitalJobs, extractIwataMunicipalHospitalJobs, extractShizuokamindEpilepsyCenterJobs, extractKenseikaiShizuokaAoiHospitalJobs, extractTsubasaShizuokaJobs, FACILITY_HOSPITAL_SOURCE_ADAPTERS, extractShizuokaCityHospitalJobs, extractShizuokaRedCrossHospitalJobs, extractShinseikaiHattoriHospitalJobs, extractShintoshiHospitalJobs } from "./extractFacilityHospitalJobs";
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

const SEIREI_BASE = "https://www.seirei.or.jp/hamamatsu/recruit/joblist/";

// Trimmed copy of https://www.seirei.or.jp/hamamatsu/recruit/joblist/index.html
// (fetched 2026-12-06): both category links, every leaf link, a duplicate, a
// removed leaf and an off-site link. The category indexes and the top index
// must stay navigation.
const SEIREI_INDEX_HTML = `<!DOCTYPE html><html lang="ja"><body>
<nav>
<a href="${SEIREI_BASE}index.html">求人情報</a>
<a href="${SEIREI_BASE}nurse/index.html">看護師・助産師</a>
<a href="${SEIREI_BASE}nurse/new-graduates/index.html">新卒採用情報（2028年4月採用）</a>
<a href="${SEIREI_BASE}nurse/new-graduates/index.html">新卒採用情報</a>
<a href="${SEIREI_BASE}nurse/already-graduates/index.html">既卒採用情報</a>
<a href="${SEIREI_BASE}nurse/kangojyosyu/index.html">看護助手（パート・アルバイト）</a>
<a href="${SEIREI_BASE}nurse/gakuaru/index.html">学生アルバイト</a>
<a href="${SEIREI_BASE}nurse/missing/index.html">掲載終了</a>
<a href="${SEIREI_BASE}office/index.html">事務職・その他</a>
<a href="${SEIREI_BASE}office/jouhou/index.html">情報システム運用管理（正職員）</a>
<a href="${SEIREI_BASE}office/yakuzaijoshu/index.html">薬剤助手（アルバイト）</a>
<a href="${SEIREI_BASE}office/driver/index.html">緊急車両運転手（パート・アルバイト）</a>
<a href="https://example.com/hamamatsu/recruit/joblist/nurse/other/index.html">外部</a>
</nav>
</body></html>`;

// The new-graduate page has no 雇用形態 line; its employment is the source's
// 正職員 label. The pay table is a rowspan 給与 block and the deadline table
// has a 応募締切日 column that is earlier than the exam dates.
const SEIREI_NEWGRAD_HTML = `<!DOCTYPE html><html lang="ja"><head><title>新卒採用情報（2028年4月採用） | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h2>募集職種</h2><p>看護師・助産師 80名（助産師含む）</p>
<div class="table-area"><table>
<tr><th></th><th>試験日</th><th>応募締切日</th><th>会場</th></tr>
<tr><td>1</td><td>2027年4月24日（土）</td><td>2027年3月30日（火）</td><td>聖隷浜松病院</td></tr>
<tr><td>2</td><td>2027年5月15日（土）</td><td>2027年4月22日（木）</td></tr>
<tr><td>3</td><td>2027年6月26日（土）（予備日）</td><td>2027年6月3日（木）</td></tr>
</table></div>
<div class="table-area"><table>
<tr><th rowspan="4">給与<br />基本賃金（本給・調整・本給加算）<br />主要手当（平均的な夜勤手当・住宅手当：上限28,000円）</th><td>助産師</td><td>366,260円</td></tr>
<tr><td>看護師（4大卒）</td><td>364,050円</td></tr>
<tr><td>看護師（短専3卒）</td><td>360,280円</td></tr>
<tr><td>看護師（短専2卒）</td><td>355,136円</td></tr>
</table></div>
<p>マイナビ2028にてエントリーください（2027/3/1～エントリー受付開始）</p>
<!--==//Main Contents End================-->
</article></div>
<div class="footer"><a href="${SEIREI_BASE}office/yakuzaijoshu/index.html">薬剤助手（アルバイト）</a></div>
</body></html>`;

const SEIREI_ALREADY_HTML = `<!DOCTYPE html><html lang="ja"><head><title>既卒採用情報 | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h2>既卒採用情報</h2>
<p>現在、募集を行っておりません。</p>
<!--==//Main Contents End================-->
</article></div>
</body></html>`;

const SEIREI_KANGOJYOSYU_HTML = `<!DOCTYPE html><html lang="ja"><head><title>看護助手（パート・アルバイト） | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h3>パート・アルバイト</h3>
<div class="table-area"><table>
<tr><th>勤務時間</th><td>日勤：8時30分～17時00分</td></tr>
<tr><th>給与（基本賃金・手当等）</th><td>【基本賃金】<br />1,160円～1,240円（経験年数に応じて加算あり）<br /><br />【手当等】<br />・通勤手当（上限150,000円　※規定あり）</td></tr>
</table></div>
<!--==//Main Contents End================-->
</article></div>
<div class="footer"><a href="${SEIREI_BASE}office/jouhou/index.html">情報システム運用管理（正職員）</a></div>
</body></html>`;

const SEIREI_GAKUARU_HTML = `<!DOCTYPE html><html lang="ja"><head><title>学生アルバイト | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h2>学生アルバイト</h2>
<div class="table-area"><table>
<tr><th>勤務時間</th><td>17時00分～<br />※勤務時間については面接時に要相談</td></tr>
<tr><th>時給</th><td>1,160円～（夜間手当別途支給有り）<br />実働 5時間 8,540円／回</td></tr>
</table></div>
<!--==//Main Contents End================-->
</article></div>
</body></html>`;

const SEIREI_JOUHOU_HTML = `<!DOCTYPE html><html lang="ja"><head><title>情報システム運用管理（正職員） | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h3>正職員（地域総合職）</h3>
<div class="table-area"><table>
<tr><th>給与・賞与</th><td>【給与概算】<br />高 卒：月給223,530円～<br />専門卒：月給237,410円～<br />大 卒：月給256,180円～<br />※給与は経験・資格等に応じて決定します。</td></tr>
</table></div>
<!--==//Main Contents End================-->
</article></div>
</body></html>`;

const SEIREI_YAKUZAIJOSHU_HTML = `<!DOCTYPE html><html lang="ja"><head><title>薬剤助手（アルバイト） | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h3>アルバイト</h3>
<div class="table-area"><table>
<tr><th>勤務時間</th><td>8時30分～17時00分</td></tr>
<tr><th>給与（基本賃金・手当等）</th><td>【基本賃金】<br />1,160円～1,240円（経験年数に応じて加算あり）<br /><br />【手当等】<br />・通勤手当（上限150,000円　※規定あり）</td></tr>
</table></div>
<!--==//Main Contents End================-->
</article></div>
</body></html>`;

const SEIREI_DRIVER_HTML = `<!DOCTYPE html><html lang="ja"><head><title>緊急車両運転手（パート・アルバイト） | 採用情報 | 聖隷浜松病院</title></head><body>
<div id="main"><article>
<h3>パート・アルバイト</h3>
<div class="table-area"><table>
<tr><th>勤務時間</th><td>8時30分～17時00分</td></tr>
<tr><th>給与</th><td>★日給イメージ★<br />①勤務時日給：20,355円<br />②勤務時日給：31,418円<br />③勤務時日給：27,361円<br />★月給イメージ★<br />月額321,108円</td></tr>
</table></div>
<!--==//Main Contents End================-->
</article></div>
</body></html>`;

const SEIREI_PAGES: Record<string, string> = {
  [`${SEIREI_BASE}nurse/new-graduates/`]: SEIREI_NEWGRAD_HTML,
  [`${SEIREI_BASE}nurse/already-graduates/`]: SEIREI_ALREADY_HTML,
  [`${SEIREI_BASE}nurse/kangojyosyu/`]: SEIREI_KANGOJYOSYU_HTML,
  [`${SEIREI_BASE}nurse/gakuaru/`]: SEIREI_GAKUARU_HTML,
  [`${SEIREI_BASE}office/jouhou/`]: SEIREI_JOUHOU_HTML,
  [`${SEIREI_BASE}office/yakuzaijoshu/`]: SEIREI_YAKUZAIJOSHU_HTML,
  [`${SEIREI_BASE}office/driver/`]: SEIREI_DRIVER_HTML,
};

const seireiFetch: FetchImpl = async (input) => {
  const body = SEIREI_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts the six active Seirei Hamamatsu postings from the joblist leaves", async () => {
  const facts = await extractSeireiHamamatsuHospitalJobs(SEIREI_INDEX_HTML, "J11-03", T0, seireiFetch);
  assert.equal(facts.length, 6);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 6);
  assert.ok(!facts.some(fact => fact.url.includes("already-graduates")));
  assert.ok(!facts.some(fact => fact.url.includes("missing")));
  assert.ok(!facts.some(fact => fact.url.includes("index.html")));
  assert.deepEqual(
    facts.map(fact => fact.title).sort(),
    ["看護師・助産師（新卒採用）", "看護助手", "学生アルバイト", "情報システム運用管理", "薬剤助手", "緊急車両運転手"].sort(),
  );

  const newgrad = facts.find(fact => fact.title === "看護師・助産師（新卒採用）");
  assert.ok(newgrad);
  assert.equal(newgrad.url, `${SEIREI_BASE}nurse/new-graduates/`);
  assert.equal(newgrad.employment_type, "正職員");
  assert.equal(newgrad.apply_deadline, "2027-03-30");
  assert.ok(newgrad.pay_text?.includes("364,050"));

  const kangojyosyu = facts.find(fact => fact.title === "看護助手");
  assert.ok(kangojyosyu);
  assert.ok(kangojyosyu.pay_text?.includes("1,160"));
  assert.equal(kangojyosyu.employment_type, "パート・アルバイト");

  const gakuaru = facts.find(fact => fact.title === "学生アルバイト");
  assert.ok(gakuaru);
  assert.ok(gakuaru.pay_text?.includes("1,160"));
  assert.equal(gakuaru.employment_type, "アルバイト");

  const jouhou = facts.find(fact => fact.title === "情報システム運用管理");
  assert.ok(jouhou);
  assert.ok(jouhou.pay_text?.includes("223,530"));
  assert.equal(jouhou.employment_type, "正職員");

  const yakuzaijoshu = facts.find(fact => fact.title === "薬剤助手");
  assert.ok(yakuzaijoshu);
  assert.ok(yakuzaijoshu.pay_text?.includes("1,160"));
  assert.equal(yakuzaijoshu.employment_type, "アルバイト");

  const driver = facts.find(fact => fact.title === "緊急車両運転手");
  assert.ok(driver);
  assert.ok(driver.pay_text?.includes("20,355"));
  assert.equal(driver.employment_type, "パート・アルバイト");

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-03");
    assert.equal(fact.organizer_name, "社会福祉法人 聖隷福祉事業団");
    assert.equal(fact.venue_name, "総合病院聖隷浜松病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区住吉2-12-12");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-03 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-03"]);
  assert.equal(SOURCE_ADAPTERS["J11-03"]!.url, "https://www.seirei.or.jp/hamamatsu/recruit/joblist/index.html");
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-03"]!.extract, extractSeireiHamamatsuHospitalJobs);
});

const RS = "https://www.seirei.or.jp/hamamatsu/recruit-site/";

// Trimmed copies of the eleven recruit-site leaves (fetched from the real
// pages in materials-j1104): the posting marker plus the employment and pay
// rows the extractor reads. The top page links the five postings that J11-03
// already covers; the registry must never fetch them.
const RS_TOP_HTML = `<!DOCTYPE html><html lang="ja"><body>
<nav>
<a href="${RS}doctor/">医師</a>
<a href="${RS}nurse/kangojyosyu/index.html">看護助手（パート・アルバイト）</a>
<a href="${RS}office/jouhou/index.html">情報システム運用管理（正職員）</a>
<a href="${RS}office/yakuzaijoshu/index.html">薬剤助手（アルバイト）</a>
<a href="${RS}office/driver/index.html">緊急車両運転手（パート・アルバイト）</a>
<a href="${RS}nurse/gakuaru/index.html">学生アルバイト</a>
</nav>
</body></html>`;

const RS_DOCTOR_URL = `${RS}doctor/`;
const RS_DOCTOR_HTML = `<!DOCTYPE html><html lang="ja"><head><title>医師 | 聖隷浜松病院 採用情報サイト</title></head><body>
<h3>募集要項</h3>
<div class="table-area"><table>
<tr><td>雇用形態</td><td>正職員</td></tr>
<tr><td>給　与</td><td>当院規定による。<br />年1回昇給あり<br />例）10年目年収　約1,400万円</td></tr>
</table></div>
</body></html>`;

const RS_ANESTHESIA_URL = `${RS}doctor/specialty/anesthesiologist/index.html`;
const RS_ANESTHESIA_HTML = `<!DOCTYPE html><html lang="ja"><head><title>麻酔科医師募集（非常勤） | 聖隷浜松病院 採用情報サイト</title></head><body>
<h2>短日勤務募集要項</h2>
<div class="table-area"><table>
<tr><td>雇用形態</td><td>非常勤</td></tr>
<tr><td>給　与</td><td>当院規定による昇給あり<br />例）10年目年収　約　1,200万円<br />15年目年収　約　1,400万円</td></tr>
</table></div>
</body></html>`;

const RS_HAND_URL = `${RS}doctor/surgery/hand-surgery/index.html`;
const RS_HAND_HTML = `<!DOCTYPE html><html lang="ja"><head><title>手外科・マイクロサージャリー クリニカルフェロー募集 | 聖隷浜松病院 採用情報サイト</title></head><body>
<h2>募集要項</h2>
<div class="table-area"><table>
<tr><th>研修期間</th><td>12カ月間（希望により延長可）</td></tr>
<tr><th>給与</th><td>クリニカルフェローの規定給与</td></tr>
</table></div>
</body></html>`;

const RS_OBSTETRICIAN_URL = `${RS}doctor/surgery/obstetrician/index.html`;
const RS_OBSTETRICIAN_HTML = `<!DOCTYPE html><html lang="ja"><head><title>産婦人科 医師募集 | 聖隷浜松病院 採用情報サイト</title></head><body>
<h2>募集要項</h2>
<div class="table-area"><table>
<tr><th>期間</th><td>3〜4年。</td></tr>
<tr><th>待遇</th><td>当院医師給与規定による</td></tr>
</table></div>
</body></html>`;

const RS_DIGESTIVE_URL = `${RS}doctor/surgery/hand-surgery_6260a354f3d34/index.html`;
const RS_DIGESTIVE_HTML = `<!DOCTYPE html><html lang="ja"><head><title>消化器外科fellowshipプログラム | 聖隷浜松病院 採用情報サイト</title></head><body>
<h2>応募資格</h2>
<p>外科専門医を取得している、または外科専門医取得に必要な研修を修了予定であること</p>
</body></html>`;

const RS_RESIDENCY_URL = `${RS}residency/recruitmenttest/index.html`;
const RS_RESIDENCY_HTML = `<!DOCTYPE html><html lang="ja"><head><title>☆☆ 募集要項・待遇 ☆☆ | 聖隷浜松病院 採用情報サイト</title></head><body>
<h1>☆☆ 募集要項・待遇 ☆☆</h1>
<h3>2027年度採用　聖隷浜松病院卒後臨床研修医募集要項</h3>
<div class="table-area"><table>
<tr><td>8. 試験日・応募締切</td><td>2026年8月に開催します。<br />8月1日(土)　【応募締切　7月17日（金)】</td></tr>
<tr><th>身分</th><td>聖隷浜松病院研修医（正職員）</td></tr>
</table></div>
</body></html>`;

const RS_FELLOWSHIP_URL = `${RS}fellowship/new_requirement/index.html`;
const RS_FELLOWSHIP_HTML = `<!DOCTYPE html><html lang="ja"><head><title>★★2027年度専攻医募集要項★★ | 聖隷浜松病院 採用情報サイト</title></head><body>
<h1>★★2027年度専攻医募集要項★★</h1>
<div class="table-area"><table>
<tr><td>待遇</td><td>身分　聖隷浜松病院 　正職員<br />卒後3年目（基本給/月）\\445,240　（年収）約　920万円</td></tr>
</table></div>
</body></html>`;

const RS_MSW_URL = `${RS}office/msw/7_5696ecde87cdd_56b03a158c5b1/index.html`;
const RS_MSW_HTML = `<!DOCTYPE html><html lang="ja"><head><title>◆医療ソーシャルワーカー募集（正職員） | 聖隷浜松病院 採用情報サイト</title></head><body>
<h1>◆医療ソーシャルワーカー募集（正職員）</h1>
<div class="table-area"><table>
<tr><th>応募資格</th><td>免許･資格：社会福祉士</td></tr>
<tr><th>給与</th><td>【基本給】<br />地区限定職：196,200円～246,700円<br />※経験による加算有り</td></tr>
</table></div>
</body></html>`;

const RS_PHARM_URL = `${RS}co-medical/pharmaceutical/bosyu1/index.html`;
const RS_PHARM_HTML = `<!DOCTYPE html><html lang="ja"><head><title>薬剤師募集（正職員） | 聖隷浜松病院 採用情報サイト</title></head><body>
<h2>募集要項</h2>
<h3>◆正職員（地域総合職員）</h3>
<div class="table-area"><table>
<tr><th>雇用形態</th><td>正職員</td></tr>
<tr><th>給与・賞与</th><td>277,950円～321,240円<br />（経験年数による）</td></tr>
</table></div>
</body></html>`;

const RS_DENTAL_URL = `${RS}co-medical/rehabilitation/6_562aedb8182a9_5fc8946d63bf5/index.html`;
const RS_DENTAL_HTML = `<!DOCTYPE html><html lang="ja"><head><title>歯科衛生士募集（正職員） | 聖隷浜松病院 採用情報サイト</title></head><body>
<h3>◆正職員（地区限定職員）</h3>
<div class="table-area"><table>
<tr><th>応募資格</th><td>歯科衛生士資格保有者</td></tr>
<tr><th>給与（基本賃金・手当等）</th><td>基本給：209,300円～253,900円</td></tr>
</table></div>
</body></html>`;

const RS_COOKING_URL = `${RS}co-medical/nutrition/cooking_assistant/index.html`;
const RS_COOKING_HTML = `<!DOCTYPE html><html lang="ja"><head><title>◆調理助手募集◆ | 聖隷浜松病院 採用情報サイト</title></head><body>
<h3>◆パート・アルバイト</h3>
<div class="table-area"><table>
<tr><th>応募資格</th><td>年齢・経験は問いません</td></tr>
<tr><th>給与（基本賃金・手当等）</th><td>【基本賃金】<br />　1,160円～1,240円（経験年数に応じて加算あり）</td></tr>
</table></div>
</body></html>`;

const RS_PAGES: Record<string, string> = {
  [RS_DOCTOR_URL]: RS_DOCTOR_HTML,
  [RS_ANESTHESIA_URL]: RS_ANESTHESIA_HTML,
  [RS_HAND_URL]: RS_HAND_HTML,
  [RS_OBSTETRICIAN_URL]: RS_OBSTETRICIAN_HTML,
  [RS_DIGESTIVE_URL]: RS_DIGESTIVE_HTML,
  [RS_RESIDENCY_URL]: RS_RESIDENCY_HTML,
  [RS_FELLOWSHIP_URL]: RS_FELLOWSHIP_HTML,
  [RS_MSW_URL]: RS_MSW_HTML,
  [RS_PHARM_URL]: RS_PHARM_HTML,
  [RS_DENTAL_URL]: RS_DENTAL_HTML,
  [RS_COOKING_URL]: RS_COOKING_HTML,
};

const rsFetch: FetchImpl = async (input) => {
  const body = RS_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts exactly the eleven recruit-site postings", async () => {
  const facts = await extractSeireiHamamatsuRecruitSiteJobs(RS_TOP_HTML, "J11-04", T0, rsFetch);
  assert.equal(facts.length, 11);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 11);
  assert.deepEqual(facts.map(fact => fact.title), [
    "医師",
    "麻酔科医師（非常勤）",
    "手外科クリニカルフェロー",
    "産婦人科専攻医",
    "消化器外科フェロー",
    "卒後臨床研修医（2027年度採用）",
    "専攻医（2027年度）",
    "医療ソーシャルワーカー",
    "薬剤師",
    "歯科衛生士",
    "調理助手",
  ]);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const doctor = byTitle.get("医師");
  assert.ok(doctor);
  assert.equal(doctor.url, RS_DOCTOR_URL);
  assert.equal(doctor.employment_type, "正職員");
  assert.ok(doctor.pay_text?.includes("1,400万円"));

  const anesthesia = byTitle.get("麻酔科医師（非常勤）");
  assert.ok(anesthesia);
  assert.equal(anesthesia.url, RS_ANESTHESIA_URL);
  assert.equal(anesthesia.employment_type, "非常勤");
  assert.ok(anesthesia.pay_text?.includes("1,200万円"));

  const hand = byTitle.get("手外科クリニカルフェロー");
  assert.ok(hand);
  assert.equal(hand.url, RS_HAND_URL);
  assert.equal(hand.employment_type, null);
  assert.equal(hand.pay_text, null);

  const obstetrician = byTitle.get("産婦人科専攻医");
  assert.ok(obstetrician);
  assert.equal(obstetrician.url, RS_OBSTETRICIAN_URL);
  assert.equal(obstetrician.pay_text, null);

  const digestive = byTitle.get("消化器外科フェロー");
  assert.ok(digestive);
  assert.equal(digestive.url, RS_DIGESTIVE_URL);

  const residency = byTitle.get("卒後臨床研修医（2027年度採用）");
  assert.ok(residency);
  assert.equal(residency.url, RS_RESIDENCY_URL);
  assert.equal(residency.apply_deadline, null);
  assert.equal(residency.employment_type, null);
  assert.equal(residency.pay_text, null);

  const fellowship = byTitle.get("専攻医（2027年度）");
  assert.ok(fellowship);
  assert.equal(fellowship.employment_type, null);
  assert.equal(fellowship.pay_text, null);

  const msw = byTitle.get("医療ソーシャルワーカー");
  assert.ok(msw);
  assert.equal(msw.employment_type, "正職員");
  assert.ok(msw.pay_text?.includes("196,200"));

  const pharmacist = byTitle.get("薬剤師");
  assert.ok(pharmacist);
  assert.equal(pharmacist.employment_type, "正職員");
  assert.ok(pharmacist.pay_text?.includes("277,950"));

  const dental = byTitle.get("歯科衛生士");
  assert.ok(dental);
  assert.equal(dental.employment_type, "正職員");
  assert.ok(dental.pay_text?.includes("209,300"));

  const cooking = byTitle.get("調理助手");
  assert.ok(cooking);
  assert.equal(cooking.employment_type, "パート・アルバイト");
  assert.ok(cooking.pay_text?.includes("1,160"));

  const excluded = ["情報システム運用管理", "薬剤助手", "緊急車両運転手", "看護助手", "学生アルバイト"];
  for (const title of excluded) assert.ok(!facts.some(fact => fact.title === title));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-04");
    assert.equal(fact.organizer_name, "社会福祉法人 聖隷福祉事業団");
    assert.equal(fact.venue_name, "総合病院聖隷浜松病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区住吉2-12-12");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(RS), 0);
  }
});

test("skips a recruit-site leaf that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input) => {
    if (input === RS_DOCTOR_URL) return new Response("not found", { status: 404 });
    return rsFetch(input);
  };
  const facts = await extractSeireiHamamatsuRecruitSiteJobs(RS_TOP_HTML, "J11-04", T0, partialFetch);
  assert.equal(facts.length, 10);
  assert.ok(!facts.some(fact => fact.title === "医師"));
});

test("ignores a recruit-site leaf without a posting marker", async () => {
  const noMarkerFetch: FetchImpl = async (input) => {
    if (input === RS_MSW_URL) {
      return new Response("<!DOCTYPE html><html lang=\"ja\"><body><p>準備中です。</p></body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=UTF-8" },
      });
    }
    return rsFetch(input);
  };
  const facts = await extractSeireiHamamatsuRecruitSiteJobs(RS_TOP_HTML, "J11-04", T0, noMarkerFetch);
  assert.equal(facts.length, 10);
  assert.ok(!facts.some(fact => fact.title === "医療ソーシャルワーカー"));
});

test("registers the J11-04 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-04"]);
  assert.equal(SOURCE_ADAPTERS["J11-04"]!.url, RS);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-04"]!.extract, extractSeireiHamamatsuRecruitSiteJobs);
});

const MJ = "https://www.seirei.or.jp/mikatahara/recruit/";

const page = (inner: string): string => `<!DOCTYPE html><html lang="ja"><body>${inner}</body></html>`;

// Trimmed copies of the eighteen Seirei Mikatahara recruit leaves (fetched from
// the real pages in materials-j1105): the 募集要項 block with the 身分/雇用形態
// and 給与 rows the extractor reads. The top page is only the adapter URL, so
// nothing is crawled from it.
const MJ_DOCTOR_REQ_URL = `${MJ}doctor/requirement/`;
const MJ_DOCTOR_GERIATRICS_URL = `${MJ}doctor/geriatrics/`;
const MJ_DOCTOR_ENDO_URL = `${MJ}doctor/endocrinology%20&%20metabolism/`;
const MJ_DOCTOR_RADIOLOGY_URL = `${MJ}doctor/radiology/`;
const MJ_DOCTOR_OOZORA_URL = `${MJ}doctor/oozora-neurology/`;
const MJ_DOCTOR_REHAB_URL = `${MJ}doctor/rehabilitation/`;
const MJ_INTERN_URL = `${MJ}medical-intern/requirement/`;
const MJ_SPECIALIST_URL = `${MJ}specialist/requirement/`;
const MJ_NURSE_NEW_URL = `${MJ}nurse/new-graduated-requirement/`;
const MJ_NURSE_MID_URL = `${MJ}nurse/already-graduated-requirement/`;
const MJ_NURSE_PART_URL = `${MJ}nurse/nurse-part%20timer/`;
const MJ_CARE_URL = `${MJ}care/care-worker/`;
const MJ_OFFICE_MAINT_URL = `${MJ}office/Maintenance-staff/`;
const MJ_OFFICE_JIMU_URL = `${MJ}office/jimu_iji-worker/`;
const MJ_OFFICE_CLERK_URL = `${MJ}office/medical_clerk-worker/`;
const MJ_SUP_PHARM_URL = `${MJ}support/pharmacist/`;
const MJ_SUP_REHAB_URL = `${MJ}support/rehabilitation/`;
const MJ_SUP_NUTRITION_URL = `${MJ}support/nutrition/`;

const MJ_PAGES: Record<string, string> = {
  [MJ_DOCTOR_REQ_URL]: page(`<h2>募集要項</h2><table>
<tr><th>給与</th><td>年収～1,800万円（金額は目安で、経験・年齢等によって異なります）</td></tr>
<tr><th>募集資格</th><td>年齢不問</td></tr>
</table>`),
  [MJ_DOCTOR_GERIATRICS_URL]: page(`<h2>■募集要項</h2><table>
<tr><td>募集診療科</td><td>老年内科</td></tr>
<tr><td>勤務条件</td><td>勤務日数、勤務時間、給与、当直等については、経験・希望を踏まえて相談させていただきます。</td></tr>
</table>`),
  [MJ_DOCTOR_ENDO_URL]: page(`<h2>募集要項</h2><div class="cms_text">採用日：応相談<br />
身　分：常勤職員<br />
給　与：規定に応じて支給（給与試算可能）<br />
その他：健康保険、厚生年金、雇用保険、退職金制度あり</div>`),
  [MJ_DOCTOR_RADIOLOGY_URL]: page(`<h2>募集要項</h2><div class="cms_text">採用日：応相談<br />
身　分：常勤職員<br />
給　与：規定に応じて支給（給与試算可能）<br />
タスクシフトを取り入れ放射線科医の負担軽減を図っています</div>`),
  [MJ_DOCTOR_OOZORA_URL]: page(`<h1>療育神経科（おおぞら療育センター）</h1><h2>非常勤医師募集</h2>
<p>おおぞら療育センターでは、レスパイトやショートステイの受入の際やリハビリテーション前の診察を担当していただける非常勤医師を募集します。</p>`),
  [MJ_DOCTOR_REHAB_URL]: page(`<h1>リハビリテーション科</h1><h2>非常勤医師募集（リハビリテーション前診察）</h2>
<p>当院では、リハビリテーション前診察を担当していただける非常勤医師を募集しています。</p>`),
  [MJ_INTERN_URL]: page(`<h2>2027年度採用 初期研修医募集要項</h2>
<p>2027年度採用 初期研修医の募集は終了いたしました。</p>
<h4>待遇</h4><table>
<tr><th>身分</th><td>常勤職員</td></tr>
<tr><th>給与</th><td>1年目　約6,300,000円／年　・　2年目　約7,000,000円／年</td></tr>
</table>`),
  [MJ_SPECIALIST_URL]: page(`<h2>募集要項</h2><table>
<tr><th>待遇</th><td><ul>
<li><strong>身分</strong>：常勤医師</li>
<li><strong>給与</strong>：<br />
卒後3年目　445,240円（基本給）7,257,412円（年収）<br />
卒後4年目　527,140円（基本給）8,389,078円（年収）</li>
</ul></td></tr>
</table>`),
  [MJ_NURSE_NEW_URL]: page(`<h2>募集要項</h2><table>
<tr><th>募集職種</th><td>2027年3月看護師、助産師養成機関卒業見込みの方（看護師：70名、助産師：若干名）</td></tr>
<tr><th>採用日</th><td>2027年4月1日</td></tr>
</table><h2>給与</h2><table>
<tr><th>募集職種</th><th>基本賃金</th><th>主要手当</th><th>合計</th></tr>
<tr><th>助産師</th><td>294,330円</td><td>71,930円</td><td>366,260円</td></tr>
<tr><th>看護師　4大卒</th><td>292,230円</td><td>71,820円</td><td>364,050円</td></tr>
</table>`),
  [MJ_NURSE_MID_URL]: page(`<h2>募集要項</h2><table>
<tr><th>募集職種</th><td>看護師（聖隷三方原病院おおぞら療育センター）</td></tr>
<tr><th>給与</th><td><strong>月給301,000～365,000円以上</strong><br />
※経験年数によって金額は異なります。</td></tr>
</table>`),
  [MJ_NURSE_PART_URL]: page(`<h2>募集要項</h2><table>
<tr><th>雇用形態</th><td>パート（勤務時間は相談可）</td></tr>
<tr><th>給与</th><td>時間給：1,420円～1,560円（日祝加算、処遇改善手当含む）</td></tr>
<tr><th>勤務地</th><td>聖隷おおぞら療育センター（静岡県浜松市浜名区細江町中川7448）</td></tr>
</table>`),
  [MJ_CARE_URL]: page(`<h1>生活支援員（正職員地域総合職・地域限定職）募集【聖隷おおぞら療育センター】</h1>
<h2>生活支援員（正職員地域総合）募集</h2><table>
<tr><th>職種</th><td>生活支援員</td></tr>
<tr><th>雇用形態</th><td>正職員（地域総合）</td></tr>
<tr><th>給与</th><td><strong>基本給：227,530円～262,580円</strong><br />
※学歴・職務歴によって金額は異なります。</td></tr>
</table>`),
  [MJ_OFFICE_MAINT_URL]: page(`<h2>募集要項</h2><table>
<tr><th>職種</th><td>事務職（施設員）</td></tr>
<tr><th>雇用形態</th><td>正職員（地域総合職）</td></tr>
<tr><th>給与</th><td>基本給：200,300 円 〜 259,900 円</td></tr>
</table>`),
  [MJ_OFFICE_JIMU_URL]: page(`<h2>募集要項</h2><table>
<tr><th>職種</th><td>事務職（医事課）</td></tr>
<tr><th>雇用形態</th><td>アルバイト／パート</td></tr>
<tr><th>給与</th><td>時間給：1,160円～1,230円<br />※賞与無し</td></tr>
</table>`),
  [MJ_OFFICE_CLERK_URL]: page(`<h2>募集要項</h2><table>
<tr><th>職種</th><td>事務職（メディカルクラーク）</td></tr>
<tr><th>雇用形態</th><td>アルバイト／パート</td></tr>
<tr><th>給与</th><td>時間給：1,160円～1,230円<br />※賞与無し</td></tr>
</table>`),
  [MJ_SUP_PHARM_URL]: page(`<h2>薬剤師（正職員地域総合）募集</h2><table>
<tr><th>職種</th><td>薬剤師</td></tr>
<tr><th>雇用形態</th><td>正職員（地域総合）</td></tr>
<tr><th>給与</th><td>基本給：257,120～310,170円<br />※学歴・職務歴によって金額は異なります。</td></tr>
</table>`),
  [MJ_SUP_REHAB_URL]: page(`<h2>作業療法士（正職員地域総合）募集</h2><table>
<tr><th>職種</th><td>作業療法士</td></tr>
<tr><th>雇用形態</th><td>正職員（地域総合）</td></tr>
<tr><th>給与</th><td>基本給：下限263,700円（専門3年制1年目）～上限314,370円（大卒13年目）</td></tr>
</table>`),
  [MJ_SUP_NUTRITION_URL]: page(`<h2>調理助手（アルバイト/パート）募集</h2><table>
<tr><th>職種</th><td>調理助手</td></tr>
<tr><th>雇用形態</th><td>アルバイト/パート（勤務時間は相談可）</td></tr>
<tr><th>給与</th><td>時間給：1,130円～1,240円（日祝加算含む）</td></tr>
</table>`),
};

const mjFetch: FetchImpl = async (input) => {
  const body = MJ_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const MJ_TITLES = [
  "医師",
  "老年内科医師",
  "内分泌代謝科医師",
  "放射線科医師",
  "非常勤医師（療育神経科）",
  "非常勤医師（リハビリテーション科）",
  "初期研修医",
  "専攻医（2027年度）",
  "看護師・助産師（新卒）",
  "看護師（中途）",
  "看護師（パート）",
  "生活支援員",
  "施設員",
  "医事課事務職",
  "メディカルクラーク",
  "薬剤師",
  "作業療法士",
  "栄養課スタッフ（調理・盛り付け）",
];

test("extracts exactly the eighteen Seirei Mikatahara postings", async () => {
  const facts = await extractSeireiMikataharaHospitalJobs(page("<h1>採用情報</h1>"), "J11-05", T0, mjFetch);
  assert.equal(facts.length, 18);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 18);
  assert.deepEqual(facts.map(fact => fact.title), MJ_TITLES);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const doctor = byTitle.get("医師");
  assert.ok(doctor);
  assert.equal(doctor.url, MJ_DOCTOR_REQ_URL);
  assert.equal(doctor.employment_type, null);
  assert.ok(doctor.pay_text?.includes("1,800万円"));

  const geriatrics = byTitle.get("老年内科医師");
  assert.ok(geriatrics);
  assert.equal(geriatrics.employment_type, null);
  assert.equal(geriatrics.pay_text, null);

  const endocrinology = byTitle.get("内分泌代謝科医師");
  assert.ok(endocrinology);
  assert.equal(endocrinology.url, MJ_DOCTOR_ENDO_URL);
  assert.equal(endocrinology.employment_type, "常勤職員");
  assert.equal(endocrinology.pay_text, null);

  const radiology = byTitle.get("放射線科医師");
  assert.ok(radiology);
  assert.equal(radiology.employment_type, "常勤職員");

  const oozoraDoctor = byTitle.get("非常勤医師（療育神経科）");
  assert.ok(oozoraDoctor);
  assert.equal(oozoraDoctor.employment_type, "非常勤");

  const rehabDoctor = byTitle.get("非常勤医師（リハビリテーション科）");
  assert.ok(rehabDoctor);
  assert.equal(rehabDoctor.employment_type, "非常勤");

  const intern = byTitle.get("初期研修医");
  assert.ok(intern);
  assert.equal(intern.employment_type, "常勤職員");
  assert.ok(intern.pay_text?.includes("6,300,000"));

  const specialist = byTitle.get("専攻医（2027年度）");
  assert.ok(specialist);
  assert.equal(specialist.employment_type, "常勤医師");
  assert.ok(specialist.pay_text?.includes("7,257,412"));

  const nurseNew = byTitle.get("看護師・助産師（新卒）");
  assert.ok(nurseNew);
  assert.equal(nurseNew.employment_type, "正職員");
  assert.ok(nurseNew.pay_text?.includes("364,050"));

  const nurseMid = byTitle.get("看護師（中途）");
  assert.ok(nurseMid);
  assert.equal(nurseMid.employment_type, "正職員");
  assert.ok(nurseMid.pay_text?.includes("301,000"));

  const nursePart = byTitle.get("看護師（パート）");
  assert.ok(nursePart);
  assert.equal(nursePart.url, MJ_NURSE_PART_URL);
  assert.equal(nursePart.employment_type, "パート");
  assert.ok(nursePart.pay_text?.includes("1,420"));

  const care = byTitle.get("生活支援員");
  assert.ok(care);
  assert.equal(care.employment_type, "正職員");
  assert.ok(care.pay_text?.includes("227,530"));

  const maintenance = byTitle.get("施設員");
  assert.ok(maintenance);
  assert.equal(maintenance.employment_type, "正職員");
  assert.ok(maintenance.pay_text?.includes("200,300"));

  const jimu = byTitle.get("医事課事務職");
  assert.ok(jimu);
  assert.equal(jimu.employment_type, "アルバイト／パート");
  assert.ok(jimu.pay_text?.includes("1,160"));

  const clerk = byTitle.get("メディカルクラーク");
  assert.ok(clerk);
  assert.equal(clerk.employment_type, "アルバイト／パート");
  assert.ok(clerk.pay_text?.includes("1,160"));

  const pharmacist = byTitle.get("薬剤師");
  assert.ok(pharmacist);
  assert.equal(pharmacist.employment_type, "正職員");
  assert.ok(pharmacist.pay_text?.includes("257,120"));

  const ot = byTitle.get("作業療法士");
  assert.ok(ot);
  assert.equal(ot.employment_type, "正職員");
  assert.ok(ot.pay_text?.includes("263,700"));

  const nutrition = byTitle.get("栄養課スタッフ（調理・盛り付け）");
  assert.ok(nutrition);
  assert.equal(nutrition.employment_type, "アルバイト/パート");
  assert.ok(nutrition.pay_text?.includes("1,130"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-05");
    assert.equal(fact.organizer_name, "社会福祉法人 聖隷福祉事業団");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(MJ), 0);
  }

  // The two leaves whose real hrefs contain spaces are fetched and stored encoded.
  assert.ok(endocrinology.external_ref.includes("endocrinology%20&%20metabolism"));
  assert.ok(nursePart.external_ref.includes("nurse-part%20timer"));
});

test("gives the three Oozora postings the Oozora venue", async () => {
  const facts = await extractSeireiMikataharaHospitalJobs(page("<h1>採用情報</h1>"), "J11-05", T0, mjFetch);
  const oozoraTitles = ["非常勤医師（療育神経科）", "看護師（パート）", "生活支援員"];
  assert.equal(facts.filter(fact => oozoraTitles.includes(fact.title)).length, 3);
  for (const fact of facts) {
    if (!oozoraTitles.includes(fact.title)) {
      assert.equal(fact.venue_name, "総合病院聖隷三方原病院");
      assert.equal(fact.venue_address, "静岡県浜松市中央区三方原町3453");
      continue;
    }
    assert.equal(fact.venue_name, "聖隷おおぞら療育センター");
    assert.equal(fact.venue_address, "静岡県浜松市浜名区細江町中川7448");
  }
});

test("skips a Mikatahara leaf that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input) => {
    if (input === MJ_DOCTOR_REQ_URL) return new Response("not found", { status: 404 });
    return mjFetch(input);
  };
  const facts = await extractSeireiMikataharaHospitalJobs(page("<h1>採用情報</h1>"), "J11-05", T0, partialFetch);
  assert.equal(facts.length, 17);
  assert.ok(!facts.some(fact => fact.title === "医師"));
});

test("drops a Mikatahara leaf that is no longer recruiting", async () => {
  const closedFetch: FetchImpl = async (input) => {
    if (input === MJ_DOCTOR_GERIATRICS_URL) {
      return new Response(page("<p>このページの募集は現在は募集しておりません。</p>"), {
        status: 200,
        headers: { "content-type": "text/html; charset=UTF-8" },
      });
    }
    if (input === MJ_CARE_URL) {
      return new Response(page("<p>現在募集は行っておりません。</p>"), {
        status: 200,
        headers: { "content-type": "text/html; charset=UTF-8" },
      });
    }
    return mjFetch(input);
  };
  const facts = await extractSeireiMikataharaHospitalJobs(page("<h1>採用情報</h1>"), "J11-05", T0, closedFetch);
  assert.equal(facts.length, 16);
  assert.ok(!facts.some(fact => fact.title === "老年内科医師"));
  assert.ok(!facts.some(fact => fact.title === "生活支援員"));
});

test("registers the J11-05 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-05"]);
  assert.equal(SOURCE_ADAPTERS["J11-05"]!.url, MJ);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-05"]!.extract, extractSeireiMikataharaHospitalJobs);
});

const hamamatsuRedCrossFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/jrc-${name}`, import.meta.url), "utf8");

const HR = "http://recruit.hamamatsu.jrc.or.jp/";
const HR_DOCTOR_HUB = `${HR}doctor/`;
const HR_NURSE_HUB = `${HR}nurse/`;
const HR_DOCTOR_LEAF = `${HR_DOCTOR_HUB}standing-doctor/index.html`;
const HR_NS01_LEAF = `${HR_NURSE_HUB}ns01/index.html`;
const HR_NS_PART_LEAF = `${HR_NURSE_HUB}recruit-ns_job2023-part/index.html`;
const HR_NS2025_LEAF = `${HR_NURSE_HUB}recruit-ns_job2025/index.html`;
const HR_PHARM2024_LEAF = `${HR_NURSE_HUB}pharmacist-2024/index.html`;
const HR_PHARM2025_LEAF = `${HR_NURSE_HUB}pharmacist-2025/index.html`;
const HR_OT_LEAF = `${HR_NURSE_HUB}rra-64292-58495/index.html`;
const HR_ST_LEAF = `${HR_NURSE_HUB}rra-64292-58495-95277/index.html`;
const HR_CAREERNS_INFO = `${HR_NURSE_HUB}careerns/index.html`;
const HR_FAQ_INFO = `${HR_NURSE_HUB}nurse-faq/index.html`;
const HR_INTERNSHIP_INFO = `${HR_NURSE_HUB}nurse-internship2024/index.html`;
const HR_KENGAKUKAI_INFO = `${HR_NURSE_HUB}nurse-kengakukai/index.html`;
const HR_SYOUGAKUKIN_INFO = `${HR_NURSE_HUB}recruit-syougakukin/index.html`;

const HR_PAGES: Record<string, string> = {
  [HR_DOCTOR_HUB]: hamamatsuRedCrossFixture("hub-doctor.html"),
  [HR_NURSE_HUB]: hamamatsuRedCrossFixture("hub-nurse.html"),
  [HR_DOCTOR_LEAF]: hamamatsuRedCrossFixture("leaf-doctor.html"),
  [HR_NS01_LEAF]: hamamatsuRedCrossFixture("leaf-ns01.html"),
  [HR_NS_PART_LEAF]: hamamatsuRedCrossFixture("leaf-ns-part.html"),
  [HR_NS2025_LEAF]: hamamatsuRedCrossFixture("leaf-ns2025.html"),
  [HR_PHARM2024_LEAF]: hamamatsuRedCrossFixture("leaf-pharm2024.html"),
  [HR_PHARM2025_LEAF]: hamamatsuRedCrossFixture("leaf-pharm2025.html"),
  [HR_OT_LEAF]: hamamatsuRedCrossFixture("leaf-ot.html"),
  [HR_ST_LEAF]: hamamatsuRedCrossFixture("leaf-st.html"),
  [HR_CAREERNS_INFO]: hamamatsuRedCrossFixture("junk-careerns.html"),
  [HR_FAQ_INFO]: hamamatsuRedCrossFixture("junk-faq.html"),
  [HR_INTERNSHIP_INFO]: hamamatsuRedCrossFixture("junk-internship.html"),
  [HR_KENGAKUKAI_INFO]: hamamatsuRedCrossFixture("junk-kengakukai.html"),
  [HR_SYOUGAKUKIN_INFO]: hamamatsuRedCrossFixture("junk-syougakukin.html"),
};

const HR_JUNK_URLS = [
  HR_CAREERNS_INFO,
  HR_FAQ_INFO,
  HR_INTERNSHIP_INFO,
  HR_KENGAKUKAI_INFO,
  HR_SYOUGAKUKIN_INFO,
];

const HR_JUNK_TITLES = [
  "看護部だより",
  "看護師採用 よくある質問",
  "看護師就業体験会参加",
  "看護部 病院説明見学会の参加者を",
  "看護学生奨学金制度",
];

const hrFetch: FetchImpl = async (input) => {
  const body = HR_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const HR_TOP_HTML = "<!DOCTYPE html><html lang=\"ja\"><body><h1>浜松赤十字病院 リクルートサイト</h1></body></html>";

const HR_TITLES: Record<string, number> = {
  "女性乳腺外科医（正規職員）": 1,
  "女性乳腺外科医（嘱託職員）": 1,
  "常勤医師": 1,
  "看護師": 3,
  "薬剤師": 2,
  "作業療法士": 1,
  "言語聴覚士": 1,
};

test("extracts exactly the ten Hamamatsu Red Cross postings from the two hubs", async () => {
  const facts = await extractHamamatsuRedCrossHospitalJobs(HR_TOP_HTML, "J11-06", T0, hrFetch);
  assert.equal(facts.length, 10);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 10);

  const titles: Record<string, number> = {};
  for (const fact of facts) titles[fact.title] = (titles[fact.title] ?? 0) + 1;
  assert.deepEqual(titles, HR_TITLES);
  for (const junkUrl of HR_JUNK_URLS) {
    assert.ok(!facts.some(fact => fact.url === junkUrl));
  }
  for (const junkTitle of HR_JUNK_TITLES) {
    assert.ok(!facts.some(fact => fact.title === junkTitle));
  }

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-06");
    assert.equal(fact.organizer_name, "日本赤十字社");
    assert.equal(fact.venue_name, "浜松赤十字病院");
    assert.equal(fact.venue_address, "静岡県浜松市浜名区小林1088-1");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.notEqual(fact.url, HR_DOCTOR_HUB);
    assert.notEqual(fact.url, HR_NURSE_HUB);
    assert.equal(fact.url.indexOf(`${HR}other/`), -1);
  }

  const doctorFacts = facts.filter(fact => fact.url === HR_DOCTOR_LEAF);
  assert.equal(doctorFacts.length, 3);

  const regular = doctorFacts.find(fact => fact.title === "女性乳腺外科医（正規職員）");
  assert.ok(regular);
  assert.equal(regular.employment_type, "正規職員");
  assert.ok(regular.pay_text?.includes("1,000万円"));

  const contract = doctorFacts.find(fact => fact.title === "女性乳腺外科医（嘱託職員）");
  assert.ok(contract);
  assert.equal(contract.employment_type, "嘱託職員");
  assert.ok(contract.pay_text?.includes("740万円"));

  const fullTime = doctorFacts.find(fact => fact.title === "常勤医師");
  assert.ok(fullTime);
  assert.equal(fullTime.employment_type, "正規職員");
  assert.equal(fullTime.pay_text, null);

  const nursePart = facts.find(fact => fact.url === HR_NS_PART_LEAF);
  assert.ok(nursePart);
  assert.ok(nursePart.pay_text?.includes("時給"));
  assert.equal(nursePart.employment_type, "パート");

  const pharmacistTemp = facts.find(fact => fact.url === HR_PHARM2024_LEAF);
  assert.ok(pharmacistTemp);
  assert.ok(pharmacistTemp.pay_text?.includes("月給"));
  assert.equal(pharmacistTemp.employment_type, "臨時職員");

  const pharmacistRegular = facts.find(fact => fact.url === HR_PHARM2025_LEAF);
  assert.ok(pharmacistRegular);
  assert.ok(pharmacistRegular.pay_text?.includes("303,472"));
  assert.equal(pharmacistRegular.employment_type, "正規職員");
});

test("skips a Hamamatsu Red Cross leaf that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input) => {
    if (input === HR_DOCTOR_LEAF) return new Response("not found", { status: 404 });
    return hrFetch(input);
  };
  const facts = await extractHamamatsuRedCrossHospitalJobs(HR_TOP_HTML, "J11-06", T0, partialFetch);
  assert.equal(facts.length, 7);
  assert.ok(!facts.some(fact => fact.url === HR_DOCTOR_LEAF));
});

test("ignores a Hamamatsu Red Cross leaf without a posting marker", async () => {
  const noMarkerFetch: FetchImpl = async (input) => {
    if (input === HR_NS01_LEAF) {
      return new Response("<!DOCTYPE html><html lang=\"ja\"><body><p>準備中です。</p></body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=UTF-8" },
      });
    }
    return hrFetch(input);
  };
  const facts = await extractHamamatsuRedCrossHospitalJobs(HR_TOP_HTML, "J11-06", T0, noMarkerFetch);
  assert.equal(facts.length, 9);
  assert.ok(!facts.some(fact => fact.url === HR_NS01_LEAF));
});

test("registers the J11-06 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-06"]);
  assert.equal(SOURCE_ADAPTERS["J11-06"]!.url, HR);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-06"]!.extract, extractHamamatsuRedCrossHospitalJobs);
});

const juzenFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/jz-${name}`, import.meta.url), "utf8");

const JZ = "https://www.jyuzen-byouin.com/recruit/";
const JZ_DOCTOR = `${JZ}doctor/`;
const JZ_NURS = `${JZ}nurs/`;
const JZ_COMEDICAL = `${JZ}comedical/`;
const JZ_OTHER = `${JZ}other/`;

const JZ_PAGES: Record<string, string> = {
  [JZ_DOCTOR]: juzenFixture("doctor.html"),
  [JZ_NURS]: juzenFixture("nurs.html"),
  [JZ_COMEDICAL]: juzenFixture("comedical.html"),
  [JZ_OTHER]: juzenFixture("other.html"),
};

const jzFetch: FetchImpl = async (input) => {
  const body = JZ_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const JZ_TITLES: Record<string, number> = {
  "医師": 1,
  "手術室看護師": 1,
  "病棟看護師・外来看護師": 1,
  "ケアスタッフ": 1,
  "リハビリテーション部（作業療法士・言語聴覚士）": 1,
  "臨床検査技師": 1,
  "視能訓練士": 1,
  "薬剤師": 1,
  "事務職 予防健診センター": 1,
  "パート事務職 予防健診センター": 1,
  "事務職 医事課": 1,
  "事務職 病棟クラーク": 1,
};

test("extracts exactly the twelve Juzen Memorial Hospital postings", async () => {
  const facts = await extractJuzenMemorialHospitalJobs("<html></html>", "J11-07", T0, jzFetch);
  assert.equal(facts.length, 12);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 12);

  const titles: Record<string, number> = {};
  for (const fact of facts) titles[fact.title] = (titles[fact.title] ?? 0) + 1;
  assert.deepEqual(titles, JZ_TITLES);

  const care = facts.find(fact => fact.url === JZ_NURS && fact.title === "ケアスタッフ");
  assert.ok(care);
  assert.ok(care.pay_text?.includes("166,410"));
  assert.equal(facts.filter(fact => fact.title === "手術室看護師").length, 1);

  const doctor = facts.find(fact => fact.url === JZ_DOCTOR);
  assert.ok(doctor);
  assert.equal(doctor.title, "医師");
  assert.equal(doctor.pay_text, null);

  const orthoptist = facts.find(fact => fact.title === "視能訓練士");
  assert.ok(orthoptist);
  assert.equal(orthoptist.url, JZ_COMEDICAL);
  assert.equal(orthoptist.pay_text, null);

  const pharmacist = facts.find(fact => fact.title === "薬剤師");
  assert.ok(pharmacist);
  assert.equal(pharmacist.url, JZ_COMEDICAL);
  assert.ok(pharmacist.pay_text?.includes("410万円"));

  const partOffice = facts.find(fact => fact.title === "パート事務職 予防健診センター");
  assert.ok(partOffice);
  assert.equal(partOffice.employment_type, "パート");
  assert.equal(partOffice.pay_text, null);

  const nurse = facts.find(fact => fact.title === "病棟看護師・外来看護師");
  assert.ok(nurse);
  assert.equal(nurse.employment_type, "正社員");
  assert.ok(nurse.pay_text?.includes("438万円"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-07");
    assert.equal(fact.organizer_name, "医療法人社団明徳会");
    assert.equal(fact.venue_name, "十全記念病院");
    assert.equal(fact.venue_address, "静岡県浜松市浜名区小松1700");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-07 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-07"]);
  assert.equal(SOURCE_ADAPTERS["J11-07"]!.url, JZ);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-07"]!.extract, extractJuzenMemorialHospitalJobs);
});

const nishiyamaFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/ny-${name}`, import.meta.url), "utf8");

const NY = "https://www.nishiyama.or.jp/job/";

const NY_PAGES: Record<string, string> = {
  [`${NY}category/1`]: nishiyamaFixture("cat-1.html"),
  [`${NY}category/2`]: nishiyamaFixture("cat-2.html"),
  [`${NY}category/4`]: nishiyamaFixture("cat-4.html"),
  [`${NY}category/5`]: nishiyamaFixture("cat-5.html"),
  [`${NY}category/21`]: nishiyamaFixture("cat-21.html"),
  [`${NY}category/26`]: nishiyamaFixture("cat-26.html"),
  [`${NY}category/32`]: nishiyamaFixture("cat-32.html"),
};

const nyFetch: FetchImpl = async (input) => {
  const body = NY_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const NY_CAT2_TITLES = [
  "介護職員【正職員】※夜勤あり",
  "介護職員【パート】※日勤のみ",
  "介護職員【正職員】※日勤のみ",
  "入浴介助職員【パート】※日勤のみ",
];

test("extracts exactly the thirteen Nishiyama Hospital postings", async () => {
  const facts = await extractNishiyamaHospitalJobs("<html></html>", "J11-08", T0, nyFetch);
  assert.equal(facts.length, 13);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 13);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const nurseNight = byTitle.get("看護師【正職員】※夜勤あり");
  assert.ok(nurseNight);
  assert.equal(nurseNight.url, `${NY}category/1`);
  assert.equal(nurseNight.employment_type, "正職員");
  assert.ok(nurseNight.pay_text?.includes("295,500"));
  assert.ok(nurseNight.pay_text?.includes("370,500"));

  const nursePart = byTitle.get("看護師【パート】");
  assert.ok(nursePart);
  assert.equal(nursePart.url, `${NY}category/1`);
  assert.equal(nursePart.employment_type, "パート");
  assert.ok(nursePart.pay_text?.includes("1,659"));

  const nurseDay = byTitle.get("看護師【正職員】※日勤のみ");
  assert.ok(nurseDay);
  assert.equal(nurseDay.employment_type, "正職員");
  assert.ok(nurseDay.pay_text?.includes("239,500"));

  const cat2Facts = facts.filter(fact => fact.url === `${NY}category/2`);
  assert.equal(cat2Facts.length, 4);
  assert.equal(new Set(cat2Facts.map(fact => fact.title)).size, 4);
  for (const title of NY_CAT2_TITLES) assert.ok(cat2Facts.some(fact => fact.title === title));

  const carerPart = byTitle.get("介護職員【パート】※日勤のみ");
  assert.ok(carerPart);
  assert.equal(carerPart.employment_type, "パート");
  assert.ok(carerPart.pay_text?.includes("1,381"));

  const bathPart = byTitle.get("入浴介助職員【パート】※日勤のみ");
  assert.ok(bathPart);
  assert.equal(bathPart.employment_type, "パート");

  const physio = byTitle.get("理学療法士【正職員】");
  assert.ok(physio);
  assert.equal(physio.url, `${NY}category/4`);
  assert.equal(physio.employment_type, "正職員");
  assert.ok(physio.pay_text?.includes("235,000"));

  const occupational = byTitle.get("作業療法士【正職員】");
  assert.ok(occupational);
  assert.equal(occupational.url, `${NY}category/5`);
  assert.equal(occupational.employment_type, "正職員");
  assert.ok(occupational.pay_text?.includes("235,000"));

  const careManager = byTitle.get("居宅ケアマネジャー【正職員】");
  assert.ok(careManager);
  assert.equal(careManager.url, `${NY}category/21`);
  assert.equal(careManager.employment_type, "正職員");
  assert.ok(careManager.pay_text?.includes("241,000"));

  const chiefCareManager = byTitle.get("主任ケアマネジャー【正職員】");
  assert.ok(chiefCareManager);
  assert.equal(chiefCareManager.url, `${NY}category/21`);
  assert.ok(chiefCareManager.pay_text?.includes("251,000"));

  const nishiyamaNoMori = byTitle.get("看護師【正職員】※夜勤なし");
  assert.ok(nishiyamaNoMori);
  assert.equal(nishiyamaNoMori.url, `${NY}category/26`);
  assert.equal(nishiyamaNoMori.venue_name, "西山の杜");
  assert.equal(nishiyamaNoMori.venue_address, "静岡県浜松市中央区西山町93-1");
  assert.equal(nishiyamaNoMori.organizer_name, "社会福祉法人西山福祉事業団");
  assert.equal(nishiyamaNoMori.employment_type, "正職員");
  assert.ok(nishiyamaNoMori.pay_text?.includes("231,300"));
  assert.ok(nishiyamaNoMori.pay_text?.includes("306,300"));

  const hamanakoen = byTitle.get("看護職員【正職員・パート職員】※夜勤・オンコールなし");
  assert.ok(hamanakoen);
  assert.equal(hamanakoen.url, `${NY}category/32`);
  assert.equal(hamanakoen.venue_name, "浜名湖園");
  assert.equal(hamanakoen.venue_address, "静岡県浜松市中央区古人見町1212番地");
  assert.equal(hamanakoen.organizer_name, "社会福祉法人茗荷会");
  assert.equal(hamanakoen.employment_type, "正職員");
  assert.ok(hamanakoen.pay_text?.includes("185,000"));
  assert.ok(hamanakoen.pay_text?.includes("270,000"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-08");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(NY), 0);
  }

  for (const fact of facts) {
    if (fact.venue_name === "西山の杜" || fact.venue_name === "浜名湖園") continue;
    assert.equal(fact.organizer_name, "医療法人社団一穂会");
    assert.equal(fact.venue_name, "西山病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区西山町500番地");
  }
});

test("registers the J11-08 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-08"]);
  assert.equal(SOURCE_ADAPTERS["J11-08"]!.url, "https://www.nishiyama.or.jp/job/");
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-08"]!.extract, extractNishiyamaHospitalJobs);
});

const hrihaFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/hr-${name}`, import.meta.url), "utf8");

const HRIHA = "https://www.hriha.jp/recruit/";
const HRIHA_HUB_HTML = hrihaFixture("hub.html");
const HRIHA_DOCTOR_REHAB = `${HRIHA}doctor/rehabilitation/`;
const HRIHA_DOCTOR_INTERNAL = `${HRIHA}doctor/internal-department/`;
const HRIHA_DOCTOR_PLASTIC = `${HRIHA}doctor/plastic-surgery/`;
const HRIHA_SENIOR = `${HRIHA}senior-resident_5b7133c29e73a/`;
const HRIHA_NURSE_NEWGRAD = `${HRIHA}nurse/newgraduate_62ba68715fd74/newgraduate_62ba68715fd74_634759df7fdd8/`;
const HRIHA_NURSE_OUTLINE = `${HRIHA}nurse/newgraduate_62ba68715fd74/outline_68df1bdb0745e_68ed97dd05e2b/`;
const HRIHA_NURSE_AIDE = `${HRIHA}nurse/7_5a124f2dc8e96_63475b970bff8/`;
const HRIHA_STAFF = `${HRIHA}staff/7_4f1fd590db61e/`;

const HRIHA_PAGES: Record<string, string> = {
  [HRIHA_DOCTOR_REHAB]: hrihaFixture("leaf-doctor-rehab.html"),
  [HRIHA_DOCTOR_INTERNAL]: hrihaFixture("leaf-doctor-internal.html"),
  [HRIHA_DOCTOR_PLASTIC]: hrihaFixture("leaf-doctor-plastic.html"),
  [HRIHA_SENIOR]: hrihaFixture("leaf-senior.html"),
  [HRIHA_NURSE_NEWGRAD]: hrihaFixture("leaf-nurse-newgrad.html"),
  [HRIHA_NURSE_OUTLINE]: hrihaFixture("leaf-nurse-outline.html"),
  [HRIHA_NURSE_AIDE]: hrihaFixture("leaf-nurse-aide.html"),
  [HRIHA_STAFF]: hrihaFixture("leaf-staff.html"),
};

const hrihaFetch: FetchImpl = async (input) => {
  const body = HRIHA_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts exactly the seven active Hamamatsu City Rehabilitation Hospital postings", async () => {
  const requested: string[] = [];
  const trackingFetch: FetchImpl = async (input, init) => {
    requested.push(input);
    return hrihaFetch(input, init);
  };
  const facts = await extractHamamatsuRehabHospitalJobs(HRIHA_HUB_HTML, "J11-09", T0, trackingFetch);
  assert.equal(facts.length, 7);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 7);

  assert.ok(requested.includes(HRIHA_NURSE_NEWGRAD));
  assert.ok(!facts.some(fact => fact.url === HRIHA_NURSE_NEWGRAD));
  assert.ok(!requested.some(url => url === HRIHA));
  assert.ok(!requested.some(url => url.indexOf("/volunteer") >= 0));
  assert.ok(!requested.some(url => url.indexOf("/section/") >= 0));
  assert.ok(!facts.some(fact => fact.title.indexOf("ボランティア") >= 0));

  const byUrl = new Map(facts.map(fact => [fact.url, fact]));

  const doctorRehab = byUrl.get(HRIHA_DOCTOR_REHAB);
  assert.ok(doctorRehab);
  assert.equal(doctorRehab.title, "リハビリテーション科 医師");
  assert.equal(doctorRehab.employment_type, "正職員");
  assert.equal(doctorRehab.pay_text, null);

  const doctorInternal = byUrl.get(HRIHA_DOCTOR_INTERNAL);
  assert.ok(doctorInternal);
  assert.equal(doctorInternal.title, "内科 医師");
  assert.equal(doctorInternal.employment_type, "正職員");
  assert.equal(doctorInternal.pay_text, null);

  const doctorPlastic = byUrl.get(HRIHA_DOCTOR_PLASTIC);
  assert.ok(doctorPlastic);
  assert.equal(doctorPlastic.title, "整形外科 医師");
  assert.equal(doctorPlastic.employment_type, "正職員");
  assert.equal(doctorPlastic.pay_text, null);

  const senior = byUrl.get(HRIHA_SENIOR);
  assert.ok(senior);
  assert.ok(senior.title.indexOf("専門医") >= 0);
  assert.equal(senior.employment_type, "正職員");
  assert.ok(senior.pay_text?.indexOf("年収7,400,000円〜") !== undefined && senior.pay_text.indexOf("年収7,400,000円〜") >= 0);

  const nurseOutline = byUrl.get(HRIHA_NURSE_OUTLINE);
  assert.ok(nurseOutline);
  assert.equal(nurseOutline.title, "既卒看護師");
  assert.equal(nurseOutline.employment_type, "正職員");
  assert.equal(nurseOutline.pay_text, "月給 約307,150円〜");

  const nurseAide = byUrl.get(HRIHA_NURSE_AIDE);
  assert.ok(nurseAide);
  assert.equal(nurseAide.title, "看護助手");
  assert.equal(nurseAide.employment_type, "正職員");
  assert.equal(nurseAide.pay_text, "基本給 184,600〜238,200円");

  const staff = byUrl.get(HRIHA_STAFF);
  assert.ok(staff);
  assert.ok(staff.title.indexOf("リハビリスタッフ") >= 0);
  assert.equal(staff.employment_type, "正職員");
  assert.equal(staff.pay_text, "基本給 220,950円〜226,700円");

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-09");
    assert.equal(fact.organizer_name, "社会福祉法人 聖隷福祉事業団");
    assert.equal(fact.venue_name, "浜松市リハビリテーション病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区和合北1丁目6番1号");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(HRIHA), 0);
  }
});

test("skips a Hamamatsu City Rehabilitation Hospital leaf that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input, init) => {
    if (input === HRIHA_STAFF) return new Response("not found", { status: 404 });
    return hrihaFetch(input, init);
  };
  const facts = await extractHamamatsuRehabHospitalJobs(HRIHA_HUB_HTML, "J11-09", T0, partialFetch);
  assert.equal(facts.length, 6);
  assert.ok(!facts.some(fact => fact.url === HRIHA_STAFF));
});

test("registers the J11-09 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-09"]);
  assert.equal(SOURCE_ADAPTERS["J11-09"]!.url, HRIHA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-09"]!.extract, extractHamamatsuRehabHospitalJobs);
});

const tkFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/tk-${name}`, import.meta.url), "utf8");

const TOKOHA = "https://www.tokoha-u.ac.jp/headquarters/rehabilitation/recruit/";
const TOKOHA_RECRUIT_HTML = tkFixture("recruit.html");

test("extracts exactly the two Tokoha University Rehabilitation Hospital postings", async () => {
  const facts = await extractTokohaRehabilitationHospitalJobs(TOKOHA_RECRUIT_HTML, "J11-10", T0);
  assert.equal(facts.length, 2);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 2);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const nurse = byTitle.get("看護師・准看護師");
  assert.ok(nurse);
  assert.equal(nurse.employment_type, "正職員");
  assert.equal(nurse.pay_text, "月給190,000円〜327,000円");

  const therapist = byTitle.get("理学療法士");
  assert.ok(therapist);
  assert.equal(therapist.employment_type, "正職員");
  assert.equal(therapist.pay_text, "月給193,200円〜306,600円");

  assert.ok(!facts.some(fact => fact.title.indexOf("医師") >= 0));
  assert.ok(!facts.some(fact => fact.title.indexOf("ボランティア") >= 0));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-10");
    assert.equal(fact.url, TOKOHA);
    assert.equal(fact.organizer_name, "学校法人常葉大学");
    assert.equal(fact.venue_name, "常葉大学リハビリテーション病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区大山町3805");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-10 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-10"]);
  assert.equal(SOURCE_ADAPTERS["J11-10"]!.url, TOKOHA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-10"]!.extract, extractTokohaRehabilitationHospitalJobs);
});

const asFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/as-${name}`, import.meta.url), "utf8");

const ASAYAMA = "https://asayama-hospital.com/recruit/";
const ASAYAMA_RECRUIT_HTML = asFixture("recruit.html");

test("extracts the six open Asayama Hospital professions and ignores the commented-out blocks", async () => {
  const facts = await extractAsayamaHospitalJobs(ASAYAMA_RECRUIT_HTML, "J11-11", T0);
  assert.equal(facts.length, 6);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 6);

  assert.deepEqual(
    facts.map(fact => fact.title),
    ["医師", "看護師", "看護補助者", "精神保健福祉士", "作業療法士", "病院事務"],
  );
  assert.equal(facts.filter(fact => fact.title === "作業療法士").length, 1);
  assert.ok(!facts.some(fact => fact.title === "事務職員"));
  assert.ok(!facts.some(fact => fact.title === "医療事務"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-11");
    assert.equal(fact.url, ASAYAMA);
    assert.equal(fact.organizer_name, "医療法人社団種光会");
    assert.equal(fact.venue_name, "朝山病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区東三方町476-1");
    assert.equal(fact.employment_type, "常勤");
    assert.equal(fact.pay_text, null);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-11 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-11"]);
  assert.equal(SOURCE_ADAPTERS["J11-11"]!.url, ASAYAMA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-11"]!.extract, extractAsayamaHospitalJobs);
});

const shFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/sh-${name}`, import.meta.url), "utf8");

const SHINHAMA = "https://www.shinhama.or.jp/recruit/index.html";
const SHINHAMA_RECRUIT_HTML = shFixture("recruit.html");

const SHINHAMA_TITLES = [
  "正看護師・准看護師（新卒）",
  "精神保健福祉士（新卒）",
  "看護助手（新卒）",
  "正看護師・准看護師（既卒）",
  "看護助手（既卒）",
  "薬剤師（既卒）",
];

test("extracts the six open Shinkeika Hamamatsu Hospital professions", async () => {
  const facts = await extractShinhamaHospitalJobs(SHINHAMA_RECRUIT_HTML, "J11-12", T0);
  assert.equal(facts.length, 6);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 6);
  assert.deepEqual(facts.map(fact => fact.title), SHINHAMA_TITLES);

  assert.ok(!facts.some(fact => fact.title.indexOf("作業療法士") >= 0));
  assert.ok(!facts.some(fact => fact.title.indexOf("精神科医師") >= 0));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-12");
    assert.equal(fact.url, SHINHAMA);
    assert.equal(fact.organizer_name, "医療法人社団澤記念会");
    assert.equal(fact.venue_name, "神経科浜松病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区広沢二丁目56番1号");
    assert.equal(fact.employment_type, null);
    assert.equal(fact.pay_text, null);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J11-12 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-12"]);
  assert.equal(SOURCE_ADAPTERS["J11-12"]!.url, SHINHAMA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-12"]!.extract, extractShinhamaHospitalJobs);
});

const trFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/tr-${name}`, import.meta.url), "utf8");
const trFixtureBytes = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`./fixtures/tr-${name}`, import.meta.url)));

const TENRYU = "https://tenryu.hosp.go.jp/recruit/";
const TENRYU_ASSISTANT = `${TENRYU}joblist/assistant/`;
const TENRYU_GUIDELINES = `${TENRYU}joblist/nurse/guidelines/`;
const TENRYU_OTHERS = `${TENRYU}joblist/others/`;
const TENRYU_HOIKUSHI_PDF = `${TENRYU}joblist/others/file/707/r8%20hijoukinnhoikusi%20bosyuuyouou.pdf`;

const trFetch: FetchImpl = async (input) => {
  if (input === TENRYU_ASSISTANT) return new Response(trFixture("assistant.html"), { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
  if (input === TENRYU_GUIDELINES) return new Response(trFixture("guidelines.html"), { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
  if (input === TENRYU_OTHERS) return new Response(trFixture("others.html"), { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
  if (input === TENRYU_HOIKUSHI_PDF) return new Response(trFixtureBytes("hoikushi.pdf"), { status: 200, headers: { "content-type": "application/pdf" } });
  return new Response("not found", { status: 404 });
};

test("extracts exactly the six Tenryu Hospital postings", async () => {
  const facts = await extractTenryuHospitalJobs("<html></html>", "J11-13", T0, trFetch);
  assert.equal(facts.length, 6);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 6);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const assistant = byTitle.get("看護助手");
  assert.ok(assistant);
  assert.equal(assistant.employment_type, "非常勤");
  assert.equal(assistant.pay_text, "時給1,330円");
  assert.equal(assistant.apply_deadline, null);
  assert.equal(assistant.url, TENRYU_ASSISTANT);

  const newGraduate = byTitle.get("看護師（令和9年度4月採用）");
  assert.ok(newGraduate);
  assert.equal(newGraduate.employment_type, "常勤");
  assert.equal(newGraduate.pay_text, "基本給225,800円程度〜");
  assert.equal(newGraduate.apply_deadline, "2026-04-13");
  assert.equal(newGraduate.url, TENRYU_GUIDELINES);

  const midCareer = byTitle.get("看護師（令和7年度中途・令和8年度新採用）");
  assert.ok(midCareer);
  assert.equal(midCareer.employment_type, "常勤");
  assert.equal(midCareer.pay_text, "基本給225,800円程度〜");
  assert.equal(midCareer.apply_deadline, null);

  const partTimeNurse = byTitle.get("看護師（令和8年度非常勤）");
  assert.ok(partTimeNurse);
  assert.equal(partTimeNurse.employment_type, "非常勤");
  assert.equal(partTimeNurse.pay_text, null);
  assert.equal(partTimeNurse.apply_deadline, null);

  const clerk = byTitle.get("（障）事務助手");
  assert.ok(clerk);
  assert.equal(clerk.employment_type, "非常勤");
  assert.equal(clerk.pay_text, null);
  assert.equal(clerk.apply_deadline, null);
  assert.equal(clerk.url, TENRYU_OTHERS);

  const hoikushi = byTitle.get("保育士");
  assert.ok(hoikushi);
  assert.equal(hoikushi.employment_type, "非常勤");
  assert.equal(hoikushi.pay_text, "時給1,500円");
  assert.equal(hoikushi.apply_deadline, null);
  assert.equal(hoikushi.url, TENRYU_OTHERS);

  const excluded = ["薬剤師", "作業療法士", "児童指導員", "医師"];
  assert.ok(!facts.some(fact => excluded.some(word => fact.title.indexOf(word) >= 0)));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-13");
    assert.equal(fact.organizer_name, "独立行政法人国立病院機構");
    assert.equal(fact.venue_name, "天竜病院");
    assert.equal(fact.venue_address, "静岡県浜松市浜名区於呂4201-2");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("keeps the Tenryu nursery posting when its PDF cannot be fetched", async () => {
  const noPdfFetch: FetchImpl = async (input, init) => {
    if (input === TENRYU_HOIKUSHI_PDF) return new Response("not found", { status: 404 });
    return trFetch(input, init);
  };
  const facts = await extractTenryuHospitalJobs("<html></html>", "J11-13", T0, noPdfFetch);
  assert.equal(facts.length, 6);
  const hoikushi = facts.find(fact => fact.title === "保育士");
  assert.ok(hoikushi);
  assert.equal(hoikushi.pay_text, null);
});

test("registers the J11-13 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-13"]);
  assert.equal(SOURCE_ADAPTERS["J11-13"]!.url, TENRYU);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-13"]!.extract, extractTenryuHospitalJobs);
});

const hmFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/hm-${name}`, import.meta.url), "utf8");

const HEIAN_NO_MORI = "https://azumakai.or.jp/%e6%8e%a1%e7%94%a8%e6%83%85%e5%a0%b1";

test("extracts exactly the three Heian no Mori Memorial Hospital postings", async () => {
  const facts = await extractAzumaKaiHeianNoMoriHospitalJobs(hmFixture("recruit.html"), "J11-14", T0);
  assert.equal(facts.length, 3);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 3);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));

  const nurse = byTitle.get("看護師");
  assert.ok(nurse);
  assert.equal(nurse.employment_type, "正社員");
  assert.equal(nurse.pay_text, "年俸制3,560,000円〜4,520,000円");

  const assistantNurse = byTitle.get("准看護師");
  assert.ok(assistantNurse);
  assert.equal(assistantNurse.employment_type, "正社員");
  assert.equal(assistantNurse.pay_text, "年俸制3,090,000円〜4,110,000円");

  const nightShift = byTitle.get("看護師・准看護師（夜勤専従）");
  assert.ok(nightShift);
  assert.equal(nightShift.employment_type, "パート");
  assert.equal(nightShift.pay_text, "1夜勤につき28,000円");

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-14");
    assert.equal(fact.url, HEIAN_NO_MORI);
    assert.equal(fact.organizer_name, "医療法人社団あずま会");
    assert.equal(fact.venue_name, "平安の森記念病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区八幡町181");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("does not extract the care home or support center blocks", async () => {
  const html = hmFixture("recruit.html")
    .replace("［正社員］介護老人保健施設 平安の森の看護師", "［正社員］介護老人保健施設 平安の森の看護師（老健）");
  const facts = await extractAzumaKaiHeianNoMoriHospitalJobs(html, "J11-14", T0);
  assert.equal(facts.length, 3);
  for (const fact of facts) {
    assert.equal(fact.venue_name, "平安の森記念病院");
    assert.ok(fact.title.indexOf("老健") < 0);
    assert.ok(fact.title.indexOf("社会福祉士") < 0);
    assert.ok(fact.title.indexOf("主任ケアマネージャー") < 0);
  }
});

test("registers the J11-14 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-14"]);
  assert.equal(SOURCE_ADAPTERS["J11-14"]!.url, HEIAN_NO_MORI);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-14"]!.extract, extractAzumaKaiHeianNoMoriHospitalJobs);
});

const skFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/sk-${name}`, import.meta.url), "utf8");
const skFixtureBytes = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`./fixtures/sk-${name}`, import.meta.url)));

const skEncode = (() => {
  const decoder = new TextDecoder("shift_jis", { fatal: true });
  const table = new Map<string, Uint8Array>();
  for (let byte = 0; byte < 0x80; byte++) table.set(String.fromCharCode(byte), Uint8Array.of(byte));
  for (let byte = 0x80; byte < 0x100; byte++) {
    try {
      const ch = decoder.decode(Uint8Array.of(byte));
      if (ch.length === 1 && !table.has(ch)) table.set(ch, Uint8Array.of(byte));
    } catch {}
  }
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      try {
        const ch = decoder.decode(Uint8Array.of(lead, trail));
        if (ch.length === 1 && !table.has(ch)) table.set(ch, Uint8Array.of(lead, trail));
      } catch {}
    }
  }
  table.set("¥", Uint8Array.of(0x5c));
  return (text: string): Uint8Array => {
    const bytes: number[] = [];
    for (const ch of text) {
      const encoded = table.get(ch);
      if (!encoded) throw new Error(`shift_jis encode missing: ${ch}`);
      for (const byte of encoded) bytes.push(byte);
    }
    return new Uint8Array(bytes);
  };
})();

const SAKUMA = "http://www.sakumahp.com/recruitment2.html";
const SAKUMA_PDF = "http://www.sakumahp.com/file/%E5%8B%9F%E9%9B%86%E6%A1%88%E5%86%85.pdf";
const SAKUMA_RECRUIT_HTML = skFixture("recruitment2.html");

const skPageResponse = (text: string): Response =>
  new Response(skEncode(text), { status: 200, headers: { "content-type": "text/html" } });

const skFetchFor = (pageText: string, withPdf: boolean): FetchImpl => async (input) => {
  if (input === SAKUMA) return skPageResponse(pageText);
  if (withPdf && input === SAKUMA_PDF) {
    return new Response(skFixtureBytes("boshu.pdf"), { status: 200, headers: { "content-type": "application/pdf" } });
  }
  return new Response("not found", { status: 404 });
};

const skFetch = skFetchFor(SAKUMA_RECRUIT_HTML, true);
const skNoPdfFetch = skFetchFor(SAKUMA_RECRUIT_HTML, false);

test("extracts the two Sakuma Hospital fiscal-year staff categories from the PDF", async () => {
  const facts = await extractSakumaHospitalJobs("", "J11-15", T0, skFetch);
  assert.equal(facts.length, 2);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 2);
  assert.deepEqual(
    facts.map(fact => fact.title),
    ["会計年度任用職員（医療補助業務）", "会計年度任用職員（データ入力等業務）"],
  );
  assert.deepEqual(facts.map(fact => fact.pay_text), ["月額164,900円", "月額162,400円"]);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-15");
    assert.equal(fact.url, SAKUMA);
    assert.equal(fact.organizer_name, "浜松市");
    assert.equal(fact.venue_name, "浜松市国民健康保険佐久間病院");
    assert.equal(fact.venue_address, "静岡県浜松市天竜区佐久間町中部18-5");
    assert.equal(fact.employment_type, "会計年度任用職員");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("falls back to one Sakuma Hospital fact when the PDF fetch fails", async () => {
  const facts = await extractSakumaHospitalJobs("", "J11-15", T0, skNoPdfFetch);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "会計年度任用職員随時募集");
  assert.equal(facts[0]!.employment_type, "会計年度任用職員");
  assert.equal(facts[0]!.pay_text, null);
  assert.equal(facts[0]!.apply_deadline, null);
  assert.equal(facts[0]!.url, SAKUMA);
});

test("returns no Sakuma Hospital facts when the page does not announce the opening", async () => {
  const noOpening = "<html><body><h1>職員募集</h1></body></html>";
  const facts = await extractSakumaHospitalJobs("", "J11-15", T0, skFetchFor(noOpening, true));
  assert.equal(facts.length, 0);
});

test("parses the provided body when no fetch implementation is supplied", async () => {
  const facts = await extractSakumaHospitalJobs("<html><body>会計年度任用職員随時募集</body></html>", "J11-15", T0);
  assert.equal(facts.length, 1);
  assert.equal(facts[0]!.title, "会計年度任用職員随時募集");
});

test("registers the J11-15 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-15"]);
  assert.equal(SOURCE_ADAPTERS["J11-15"]!.url, SAKUMA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-15"]!.extract, extractSakumaHospitalJobs);
});

const huFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/hu-${name}`, import.meta.url), "utf8");

const HU_HUB = "https://www.hama-med.ac.jp/jobs/index.html";
const HU_LEAF_BASE = "https://www.hama-med.ac.jp/jobs/";
const HU_LEAF_NAMES = [
  "kangojosyu",
  "rehabili_kangoshi",
  "kensabugishi2",
  "crc2",
  "crc3",
  "rihabirijun",
  "tyourisi",
  "byouribu_rinsyoukensa",
  "kensabu_rinsyoukensa_r3",
  "sikaeisei",
  "kangobu_hoikusi",
  "ijika_junnsyoku_jimuhosa_isijimu3",
];
const huLeafUrl = (name: string): string => `${HU_LEAF_BASE}${name}.html`;

const HU_PAGES: Record<string, string> = {};
for (const name of HU_LEAF_NAMES) HU_PAGES[huLeafUrl(name)] = huFixture(`${name}.html`);

const huFetchFor = (onRequest?: (url: string) => void): FetchImpl => async (input) => {
  onRequest?.(input);
  const body = HU_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts exactly the twelve Hamamatsu University Hospital postings from the hub", async () => {
  const requested: string[] = [];
  const facts = await extractHamamatsuUniversityHospitalJobs(huFixture("hub.html"), "J11-16", T0, huFetchFor(url => requested.push(url)));
  assert.equal(facts.length, 12);
  assert.equal(new Set(facts.map(fact => fact.url)).size, 12);
  assert.equal(requested.length, 12);
  assert.equal(new Set(requested).size, 12);

  const expectedTitles = [
    "看護部看護助手",
    "リハビリテーション科",
    "検査部 主任臨床検査技師／臨床検査技師",
    "臨床研究センター（臨床研究サポート部） 臨床研究コーディネーター",
    "臨床研究センター（治験部） 臨床研究コーディネーター",
    "リハビリテーション部 理学療法士",
    "栄養部 調理師",
    "病理部 臨床検査技師",
    "検査部 臨床検査技師",
    "歯科口腔外科 歯科衛生士",
    "看護部保育士",
    "医事課医療支援係",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);

  const byUrl = new Map(facts.map(fact => [fact.url, fact]));
  assert.equal(byUrl.get(huLeafUrl("kangojosyu"))!.pay_text, "時間給1,154円～1,500円");
  assert.equal(byUrl.get(huLeafUrl("kangobu_hoikusi"))!.pay_text, "年俸制240万円（月額20万円）");

  for (const fact of facts) {
    assert.ok(HU_LEAF_NAMES.some(name => fact.url === huLeafUrl(name)), `unexpected url ${fact.url}`);
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J11-16");
    assert.equal(fact.organizer_name, "国立大学法人浜松医科大学");
    assert.equal(fact.venue_name, "浜松医科大学医学部附属病院");
    assert.equal(fact.venue_address, "静岡県浜松市中央区半田山一丁目20番1号");
    assert.equal(fact.employment_type, null);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(HU_LEAF_BASE), 0);
  }

  // 教員募集, 講座等補佐員 rows, /hos/ pages and PDFs are other sections.
  assert.ok(!requested.some(url => url.indexOf("kyouinsenkouhousin") >= 0));
  assert.ok(!requested.some(url => url.indexOf("saiboubunsi_kensagishi") >= 0));
  assert.ok(!requested.some(url => url.indexOf("seizinkangojyunkyo") >= 0));
  assert.ok(!requested.some(url => url.indexOf("bunsibyoutai_gijutuhosa") >= 0));
  assert.ok(!requested.some(url => url.indexOf("/hos/") >= 0));
  assert.ok(!requested.some(url => url.slice(-4) === ".pdf"));
});

test("skips a Hamamatsu University Hospital leaf that announces the opening is closed", async () => {
  const closed = `${huFixture("kangojosyu.html")}<p>募集終了</p>`;
  const fetchImpl = huFetchFor();
  const facts = await extractHamamatsuUniversityHospitalJobs(huFixture("hub.html"), "J11-16", T0, async (input) => {
    if (input === huLeafUrl("kangojosyu")) return new Response(closed, { status: 200 });
    return fetchImpl(input);
  });
  assert.equal(facts.length, 11);
  assert.ok(!facts.some(fact => fact.url === huLeafUrl("kangojosyu")));
});

test("registers the J11-16 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J11-16"]);
  assert.equal(SOURCE_ADAPTERS["J11-16"]!.url, HU_HUB);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J11-16"]!.extract, extractHamamatsuUniversityHospitalJobs);
});

const j13Fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const IWATA = "https://www.hospital.iwata.shizuoka.jp/recruit/";
const IWATA_SITEMAP = `${IWATA}sitemap.html`;
const IWATA_NEWS = `${IWATA}news/`;
const IWATA_BREAST = `${IWATA}occupation/doctor/breast-surgery/`;
const IWATA_EMERGENCY = `${IWATA}occupation/doctor/emergency/`;
const IWATA_REQUIREMENTS = `${IWATA}occupation/doctor/requirements/`;
const IWATA_TRAINING = `${IWATA}occupation/specialized-doctor/training/`;
const IWATA_DENTIST = `${IWATA}occupation/specialized-doctor/dentist/`;
const IWATA_SPECIALIST = `${IWATA}occupation/specialized-doctor/specialist/`;
const IWATA_CLINICAL_ENGINEER = `${IWATA}occupation/technician/paramedic-part-time-worker-ce/`;
const IWATA_NURSING_ASSISTANT = `${IWATA}nurse/part-time/assistant/`;
const IWATA_NURSING_STUDENT = `${IWATA}nurse/part-time/part-time/`;
const IWATA_CLEAN = `${IWATA}nurse/part-time/clean/`;
const IWATA_CLERK = `${IWATA}nurse/part-time/clerk/`;
const IWATA_FISCAL = `${IWATA}occupation/office-worker/fiscal-year/`;
const IWATA_RAD = `${IWATA}occupation/technician/radiological-technologist-part-time-worker/`;
const IWATA_PARAMEDIC = `${IWATA}occupation/office-worker/paramedic-part-time-worker-40240-24430-10002-15880/`;

const IWATA_PAGES: Record<string, string> = {
  [IWATA_SITEMAP]: j13Fixture("j13-05-iwata-sitemap.html"),
  [IWATA_NEWS]: j13Fixture("j13-05-iwata-news-index.html"),
  [IWATA_BREAST]: j13Fixture("j13-05-iwata-doctor-breast-surgery.html"),
  [IWATA_EMERGENCY]: j13Fixture("j13-05-iwata-doctor-emergency.html"),
  [IWATA_REQUIREMENTS]: j13Fixture("j13-05-iwata-doctor-requirements.html"),
  [IWATA_TRAINING]: j13Fixture("j13-05-iwata-initial-training.html"),
  [IWATA_DENTIST]: j13Fixture("j13-05-iwata-dental-resident.html"),
  [IWATA_SPECIALIST]: j13Fixture("j13-05-iwata-specialist.html"),
  [IWATA_CLINICAL_ENGINEER]: j13Fixture("j13-05-iwata-clinical-engineer.html"),
  [IWATA_NURSING_ASSISTANT]: j13Fixture("j13-05-iwata-nursing-assistant.html"),
  [IWATA_NURSING_STUDENT]: j13Fixture("j13-05-iwata-nursing-student-part-time.html"),
  [IWATA_CLEAN]: j13Fixture("j13-05-iwata-clean-mate.html"),
  [IWATA_CLERK]: j13Fixture("j13-05-iwata-clerk.html"),
  [IWATA_FISCAL]: j13Fixture("j13-05-iwata-fiscal-year.html"),
};

const iwataFetch: FetchImpl = async (input) => {
  const body = IWATA_PAGES[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

test("extracts the eleven Iwata Municipal Hospital postings discovered from the root, sitemap and news index", async () => {
  const requested: string[] = [];
  const trackingFetch: FetchImpl = async (input, init) => {
    requested.push(input);
    return iwataFetch(input, init);
  };
  const facts = await extractIwataMunicipalHospitalJobs(j13Fixture("j13-05-iwata-recruit-root.html"), "J13-05", T0, trackingFetch);
  assert.equal(facts.length, 11);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 11);
  assert.equal(new Set(facts.map(fact => fact.url)).size, 11);
  assert.ok(requested.includes(IWATA_SITEMAP));
  assert.ok(requested.includes(IWATA_NEWS));
  assert.ok(requested.includes(IWATA_REQUIREMENTS));
  assert.ok(requested.includes(IWATA_RAD));
  assert.ok(requested.includes(IWATA_PARAMEDIC));

  const expectedTitles = [
    "乳腺外科医師",
    "救急科医師",
    "初期研修医",
    "歯科研修医",
    "専攻医募集案内",
    "臨床工学技士（会計年度任用職員）",
    "看護補助員",
    "看護学生アルバイト",
    "クリーンメイト",
    "診療クラーク",
    "会計年度任用職員",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);

  const byTitle = new Map(facts.map(fact => [fact.title, fact]));
  assert.equal(byTitle.get("乳腺外科医師")!.pay_text, null);
  assert.equal(byTitle.get("乳腺外科医師")!.employment_type, null);
  assert.equal(byTitle.get("救急科医師")!.pay_text, null);
  assert.equal(byTitle.get("初期研修医")!.pay_text, "1年目年収目安8,000,000円");
  assert.equal(byTitle.get("初期研修医")!.employment_type, "会計年度任用職員");
  assert.equal(byTitle.get("歯科研修医")!.pay_text, "1年目年収目安8,000,000円");
  assert.equal(byTitle.get("専攻医募集案内")!.pay_text, "報酬月額362,400円～");
  assert.equal(byTitle.get("臨床工学技士（会計年度任用職員）")!.pay_text, "時給1,537円～1,679円");
  assert.equal(byTitle.get("看護補助員")!.pay_text, "時給1,415円～1,589円");
  assert.equal(byTitle.get("看護学生アルバイト")!.pay_text, "時給1,250円～1,450円");
  assert.equal(byTitle.get("看護学生アルバイト")!.employment_type, "アルバイト");
  assert.equal(byTitle.get("クリーンメイト")!.pay_text, "時給1,397円～1,589円");
  assert.equal(byTitle.get("クリーンメイト")!.employment_type, "会計年度任用職員");
  assert.equal(byTitle.get("診療クラーク")!.employment_type, null);
  assert.equal(byTitle.get("会計年度任用職員")!.pay_text, null);
  assert.equal(byTitle.get("会計年度任用職員")!.employment_type, "会計年度任用職員");

  assert.ok(!facts.some(fact => fact.url === IWATA_REQUIREMENTS));
  assert.ok(!facts.some(fact => fact.url === IWATA_RAD));
  assert.ok(!facts.some(fact => fact.url === IWATA_PARAMEDIC));
  assert.ok(!facts.some(fact => fact.title.indexOf("募集要項") >= 0));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-05");
    assert.equal(fact.organizer_name, "磐田市立総合病院");
    assert.equal(fact.venue_name, "磐田市立総合病院");
    assert.equal(fact.venue_address, "静岡県磐田市大久保512番地3");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(IWATA), 0);
  }
});

test("skips an Iwata posting page that fails to fetch", async () => {
  const partialFetch: FetchImpl = async (input, init) => {
    if (input === IWATA_BREAST) return new Response("not found", { status: 404 });
    return iwataFetch(input, init);
  };
  const facts = await extractIwataMunicipalHospitalJobs(j13Fixture("j13-05-iwata-recruit-root.html"), "J13-05", T0, partialFetch);
  assert.equal(facts.length, 10);
  assert.ok(!facts.some(fact => fact.url === IWATA_BREAST));
});

test("registers the J13-05 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-05"]);
  assert.equal(SOURCE_ADAPTERS["J13-05"]!.url, IWATA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-05"]!.extract, extractIwataMunicipalHospitalJobs);
});

const SHIZUOKAMIND = "https://shizuokamind.hosp.go.jp/recruitinfo/news/";

test("extracts the five Shizuoka epilepsy center listing entries as anchored postings", async () => {
  const facts = await extractShizuokamindEpilepsyCenterJobs(j13Fixture("j13-06-shizuokamind-news.html"), "J13-06", T0);
  assert.equal(facts.length, 5);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 5);
  assert.deepEqual(facts.map(fact => fact.title), [
    "看護師（非常勤職員）募集",
    "事務助手（非常勤職員）募集",
    "理学療法士（非常勤職員募集）",
    "令和6年度 看護師（常勤職員）追加募集",
    "心理療法士（休業代替職員）募集",
  ]);
  assert.deepEqual(facts.map(fact => fact.url), [
    `${SHIZUOKAMIND}#collapse1`,
    `${SHIZUOKAMIND}#collapse2`,
    `${SHIZUOKAMIND}#collapse3`,
    `${SHIZUOKAMIND}#collapse4`,
    `${SHIZUOKAMIND}#collapse5`,
  ]);
  assert.deepEqual(facts.map(fact => fact.pay_text), [
    "時給1,690円",
    "時給1,100円",
    "月給213,600円",
    null,
    "月給240,800円",
  ]);
  assert.deepEqual(facts.map(fact => fact.employment_type), ["非常勤", "非常勤", "非常勤", "常勤", null]);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-06");
    assert.equal(fact.organizer_name, "独立行政法人国立病院機構");
    assert.equal(fact.venue_name, "静岡てんかん・神経医療センター");
    assert.equal(fact.venue_address, "静岡県静岡市葵区漆山886");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(SHIZUOKAMIND), 0);
  }
});

test("registers the J13-06 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-06"]);
  assert.equal(SOURCE_ADAPTERS["J13-06"]!.url, SHIZUOKAMIND);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-06"]!.extract, extractShizuokamindEpilepsyCenterJobs);
});

const KENSEIKAI = "https://www.kenseikai.or.jp/shizuoka/s_recruit/";

test("extracts the five Kenseikai Shizuoka Aoi Hospital panels with their anchors", async () => {
  const facts = await extractKenseikaiShizuokaAoiHospitalJobs(j13Fixture("j13-07-kenseikai-recruit.html"), "J13-07", T0);
  assert.equal(facts.length, 5);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 5);
  assert.deepEqual(facts.map(fact => fact.title), ["看護師", "介護福祉士 （看護補助者）", "総務経理課", "医療相談員", "入浴介助係"]);
  assert.deepEqual(facts.map(fact => fact.url), [
    `${KENSEIKAI}#panel1`,
    `${KENSEIKAI}#panel2`,
    `${KENSEIKAI}#panel3`,
    `${KENSEIKAI}#panel4`,
    `${KENSEIKAI}#panel5`,
  ]);
  assert.deepEqual(facts.map(fact => fact.employment_type), ["正社員", "正社員", "正社員", "正社員", "パート"]);
  assert.deepEqual(facts.map(fact => fact.pay_text), [
    "月給319,500円～364,500円",
    "月給231,500円～261,500円",
    "月給193,000円～203,000円",
    "月給200,000円～250,000円",
    "時給1,200円",
  ]);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-07");
    assert.equal(fact.organizer_name, "医療法人社団健正会");
    assert.equal(fact.venue_name, "静岡アオイ病院");
    assert.equal(fact.venue_address, "静岡県静岡市葵区吉津190-1");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(KENSEIKAI), 0);
  }
});

test("registers the J13-07 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-07"]);
  assert.equal(SOURCE_ADAPTERS["J13-07"]!.url, KENSEIKAI);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-07"]!.extract, extractKenseikaiShizuokaAoiHospitalJobs);
});

const TSUBASA = "https://www.tsubasa-szok.net/topics/1724.html";

test("extracts the five Tsubasa Shizuoka profession titles from the single page", async () => {
  const facts = await extractTsubasaShizuokaJobs(j13Fixture("j13-08-tsubasa-recruit.html"), "J13-08", T0);
  assert.equal(facts.length, 5);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 5);
  assert.deepEqual(facts.map(fact => fact.title), ["看護師", "生活支援員", "相談員", "業務員（運転手）", "理学療法士"]);
  assert.deepEqual(facts.map(fact => fact.employment_type), [null, null, "常勤", "非常勤", "常勤"]);
  assert.ok(facts.every(fact => fact.url === TSUBASA));
  assert.ok(facts.every(fact => fact.pay_text === null));
  assert.ok(facts.every(fact => fact.external_ref.indexOf("#") >= 0));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-08");
    assert.equal(fact.organizer_name, "社会福祉法人 小羊学園");
    assert.equal(fact.venue_name, "重症心身障害児施設つばさ静岡");
    assert.equal(fact.venue_address, "静岡県静岡市葵区城北117");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
  }
});

test("registers the J13-08 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-08"]);
  assert.equal(SOURCE_ADAPTERS["J13-08"]!.url, TSUBASA);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-08"]!.extract, extractTsubasaShizuokaJobs);
});

const j13aFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/j13a-${name}.html`, import.meta.url), "utf8");

const j13aFetch = (pages: Record<string, string>): FetchImpl => async (input) => {
  const body = pages[input];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8" } });
};

const SZ = "https://www.shizuokahospital.jp/recruit/";
const SZ_DOCTOR = `${SZ}doctor/index.html`;
const SZ_PHARMACIST = `${SZ}pharmacist/index.html`;
const SZ_COMEDICAL = `${SZ}co-medical/`;
const SZ_OFFICE = `${SZ}officework/`;
const SZ_NURSE = "https://www.shizuokahospital.jp/nurse/recruit/";
const SZ_SHORT_TIME = `${SZ}doctor/short-time/index.html`;
const SZ_OFFICE_PART = `${SZ}officework/officework-33733/index.html`;
const SZ_NURSE_REGULAR = `${SZ_NURSE}regular-staff-2026/index.html`;
const SZ_NURSE_PART = `${SZ_NURSE}part-timer-67995/index.html`;
const SZ_NURSE_STUDENT = `${SZ_NURSE}part-timer-67995-74108/index.html`;

const SZ_PAGES: Record<string, string> = {
  [SZ_DOCTOR]: j13aFixture("sz-doctor"),
  [SZ_PHARMACIST]: j13aFixture("sz-pharmacist"),
  [SZ_COMEDICAL]: j13aFixture("sz-comedical"),
  [SZ_OFFICE]: j13aFixture("sz-officework"),
  [SZ_NURSE]: j13aFixture("sz-nurse"),
  [SZ_SHORT_TIME]: j13aFixture("sz-doctor-short-time"),
  [SZ_OFFICE_PART]: j13aFixture("sz-officework-parttime"),
  [SZ_NURSE_REGULAR]: j13aFixture("sz-nurse-regular"),
  [SZ_NURSE_PART]: j13aFixture("sz-nurse-parttime"),
  [SZ_NURSE_STUDENT]: j13aFixture("sz-nurse-student"),
};

test("extracts exactly the nineteen Shizuoka City Hospital postings from the hub categories", async () => {
  const facts = await extractShizuokaCityHospitalJobs(j13aFixture("sz-hub"), "J13-01", T0, j13aFetch(SZ_PAGES));
  assert.equal(facts.length, 19);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 19);

  const expectedTitles = [
    "循環器内科医師",
    "心臓血管外科医師",
    "外科・消化器外科医師",
    "脳神経内科医師",
    "精神科医師",
    "リハビリテーション科医師",
    "救急科医師",
    "病理診断科医師",
    "短時間勤務職員の募集",
    "令和8年度実施 薬剤師（正規職員）募集",
    "令和９年４月採用 診療放射線技師（正規職員）募集",
    "令和９年４月採用 臨床検査技師（正規職員）募集",
    "令和９年４月採用 管理栄養士（正規職員）募集",
    "令和９年４月採用 歯科衛生士（正規職員）募集",
    "令和8年度実施 総合事務 （正規職員）募集",
    "事務職員（パートタイマー）",
    "令和8年度実施 看護師・助産師（正規職員） 募集",
    "ナーシングアシスタント（パートタイマー）募集",
    "学生アルバイト募集",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-01");
    assert.equal(fact.organizer_name, "地方独立行政法人 静岡市立静岡病院");
    assert.equal(fact.venue_name, "静岡市立静岡病院");
    assert.equal(fact.venue_address, "静岡県静岡市葵区追手町10番93号");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.lat, null);
    assert.equal(fact.lng, null);
    assert.equal(fact.url.indexOf("https://www.shizuokahospital.jp/"), 0);
    assert.notEqual(fact.url, SZ);
  }

  const doctorFacts = facts.filter(fact => fact.url === SZ_DOCTOR);
  assert.equal(doctorFacts.length, 8);
  for (const fact of doctorFacts) {
    assert.equal(fact.employment_type, "常勤");
    assert.equal(fact.title.slice(-2), "医師");
    assert.equal(fact.pay_text, null);
  }

  const pharmacist = facts.find(fact => fact.url === SZ_PHARMACIST);
  assert.ok(pharmacist);
  assert.equal(pharmacist.employment_type, "正規職員");
  assert.equal(pharmacist.apply_deadline, null);
  assert.equal(pharmacist.pay_text, null);

  const coMedical = facts.filter(fact => fact.url === SZ_COMEDICAL);
  assert.equal(coMedical.length, 4);
  for (const fact of coMedical) assert.equal(fact.employment_type, "正規職員");

  const officeRegular = facts.find(fact => fact.url === SZ_OFFICE);
  assert.ok(officeRegular);
  assert.equal(officeRegular.employment_type, "正規職員");

  const officePart = facts.find(fact => fact.url === SZ_OFFICE_PART);
  assert.ok(officePart);
  assert.equal(officePart.employment_type, "パート");

  const shortTime = facts.find(fact => fact.url === SZ_SHORT_TIME);
  assert.ok(shortTime);
  assert.equal(shortTime.employment_type, "正規職員");

  const nurseRegular = facts.find(fact => fact.url === SZ_NURSE_REGULAR);
  assert.ok(nurseRegular);
  assert.equal(nurseRegular.employment_type, "正規職員");
  assert.equal(nurseRegular.apply_deadline, null);

  const nursePart = facts.find(fact => fact.url === SZ_NURSE_PART);
  assert.ok(nursePart);
  assert.equal(nursePart.employment_type, "パート");
  assert.equal(nursePart.pay_text, "時間給1,181円～1,323円");

  const nurseStudent = facts.find(fact => fact.url === SZ_NURSE_STUDENT);
  assert.ok(nurseStudent);
  assert.equal(nurseStudent.employment_type, "アルバイト");
  assert.equal(nurseStudent.pay_text, "時間給1,181円～");
});

test("skips a Shizuoka City Hospital category that fails to fetch", async () => {
  const baseFetch = j13aFetch(SZ_PAGES);
  const partialFetch: FetchImpl = async (input) => {
    if (input === SZ_DOCTOR) return new Response("not found", { status: 404 });
    return baseFetch(input);
  };
  const facts = await extractShizuokaCityHospitalJobs(j13aFixture("sz-hub"), "J13-01", T0, partialFetch);
  assert.equal(facts.length, 10);
  assert.ok(!facts.some(fact => fact.url === SZ_DOCTOR));
  assert.ok(!facts.some(fact => fact.url === SZ_SHORT_TIME));
});

test("registers the J13-01 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-01"]);
  assert.equal(SOURCE_ADAPTERS["J13-01"]!.url, SZ);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-01"]!.extract, extractShizuokaCityHospitalJobs);
});

const JRC = "https://www.shizuoka-med.jrc.or.jp/recruitment/";
const JRC_DOCTOR = `${JRC}doctor/`;
const JRC_NURSING = `${JRC}nursing/`;
const JRC_COMEDICAL = `${JRC}co-medical/`;
const JRC_REQ04PED = `${JRC_DOCTOR}requirements04_pediatrics/`;
const JRC_REQ02 = `${JRC_DOCTOR}requirements02/`;
const JRC_REQ14 = `${JRC_DOCTOR}requirements14/`;
const JRC_REQ04 = `${JRC_DOCTOR}requirements04/`;
const JRC_REQ05 = `${JRC_DOCTOR}requirements05/`;
const JRC_REQ06K = `${JRC_DOCTOR}requirements06_kenshin/`;
const JRC_REQ06 = `${JRC_DOCTOR}requirements06/`;
const JRC_REQ07 = `${JRC_DOCTOR}requirements07/`;
const JRC_REQ08 = `${JRC_DOCTOR}requirements08/`;
const JRC_REQ09 = `${JRC_DOCTOR}requirements09/`;
const JRC_REQ11 = `${JRC_DOCTOR}requirements11/`;
const JRC_REQ12 = `${JRC_DOCTOR}requirements12/`;
const JRC_REQ13 = `${JRC_DOCTOR}requirements13/`;
const JRC_REQ15 = `${JRC_DOCTOR}requirements15/`;
const JRC_REQ16 = `${JRC_DOCTOR}requirements16/`;
const JRC_NURSE_NEW = `${JRC_NURSING}requirements/new_graduate_Ns09/`;
const JRC_NURSE_CAREER = `${JRC_NURSING}requirements/career/`;

const JRC_PAGES: Record<string, string> = {
  [JRC_DOCTOR]: j13aFixture("jrc-doctor"),
  [JRC_NURSING]: j13aFixture("jrc-nursing"),
  [JRC_COMEDICAL]: j13aFixture("jrc-comedical"),
  [JRC_REQ04PED]: j13aFixture("jrc-doctor-req04ped"),
  [JRC_REQ02]: j13aFixture("jrc-doctor-req02"),
  [JRC_REQ14]: j13aFixture("jrc-doctor-req14"),
  [JRC_NURSE_NEW]: j13aFixture("jrc-nurse-newgrad"),
  [JRC_NURSE_CAREER]: j13aFixture("jrc-nurse-career"),
};
for (const url of [JRC_REQ04, JRC_REQ05, JRC_REQ06K, JRC_REQ06, JRC_REQ07, JRC_REQ08, JRC_REQ09, JRC_REQ11, JRC_REQ12, JRC_REQ13, JRC_REQ15, JRC_REQ16]) {
  JRC_PAGES[url] = j13aFixture("jrc-doctor-req02");
}

test("extracts exactly the seventeen Shizuoka Red Cross postings from the hub categories", async () => {
  const requested: string[] = [];
  const baseFetch = j13aFetch(JRC_PAGES);
  const facts = await extractShizuokaRedCrossHospitalJobs(j13aFixture("jrc-hub"), "J13-02", T0, async (input) => {
    requested.push(input);
    return baseFetch(input);
  });
  assert.equal(facts.length, 17);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 17);
  assert.equal(requested.filter(url => url === JRC_REQ04PED).length, 1);

  const expectedTitles = [
    "小児科医師",
    "消化器内科医師",
    "総合内科医師",
    "産婦人科医師",
    "健診センター医師募集（常勤医師・非常勤医師）",
    "健診センター医師（人間ドック認定医等の資格取得者）",
    "救命救急センター医師",
    "脳神経内科医師",
    "脳神経外科医師/血管内治療専門医",
    "外科医師",
    "耳鼻咽喉科医師",
    "病理診断科医師",
    "麻酔科医師（正職員）",
    "麻酔科医師・嘱託職員（常勤・週5日勤務）",
    "麻酔科医師・嘱託職員（非常勤・週4日勤務）",
    "令和9年度新規採用 看護師",
    "キャリア看護師",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);
  assert.ok(!facts.some(fact => fact.url === JRC_COMEDICAL));
  assert.ok(!facts.some(fact => fact.title === "小児科医師 （短時間勤務・パートタイマー勤務も可）"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-02");
    assert.equal(fact.organizer_name, "日本赤十字社");
    assert.equal(fact.venue_name, "静岡赤十字病院");
    assert.equal(fact.venue_address, "静岡県静岡市葵区追手町8番2号");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(JRC), 0);
    assert.notEqual(fact.url, JRC);
  }

  const doctorFacts = facts.filter(fact => fact.url.indexOf(JRC_DOCTOR) === 0);
  assert.equal(doctorFacts.length, 15);
  const nursingFacts = facts.filter(fact => fact.url.indexOf(JRC_NURSING) === 0);
  assert.equal(nursingFacts.length, 2);

  const gastroenterology = facts.find(fact => fact.url === JRC_REQ02);
  assert.ok(gastroenterology);
  assert.equal(gastroenterology.employment_type, "正職員");
  assert.equal(gastroenterology.pay_text, null);

  const anesthesia = facts.find(fact => fact.url === JRC_REQ14);
  assert.ok(anesthesia);
  assert.equal(anesthesia.employment_type, "正職員");

  const career = facts.find(fact => fact.url === JRC_NURSE_CAREER);
  assert.ok(career);
  assert.equal(career.pay_text, "基本給272,526円");
  assert.equal(career.apply_deadline, "2027-01-25");

  const newGraduate = facts.find(fact => fact.url === JRC_NURSE_NEW);
  assert.ok(newGraduate);
  assert.equal(newGraduate.pay_text, "基本給272,526円");
  assert.equal(newGraduate.apply_deadline, null);
});

test("skips a Shizuoka Red Cross requirement page that fails to fetch", async () => {
  const baseFetch = j13aFetch(JRC_PAGES);
  const partialFetch: FetchImpl = async (input) => {
    if (input === JRC_REQ02) return new Response("not found", { status: 404 });
    return baseFetch(input);
  };
  const facts = await extractShizuokaRedCrossHospitalJobs(j13aFixture("jrc-hub"), "J13-02", T0, partialFetch);
  assert.equal(facts.length, 16);
  assert.ok(!facts.some(fact => fact.url === JRC_REQ02));
});

test("registers the J13-02 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-02"]);
  assert.equal(SOURCE_ADAPTERS["J13-02"]!.url, JRC);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-02"]!.extract, extractShizuokaRedCrossHospitalJobs);
});

const HATTORI = "https://www.shinseikai-shizuoka.com/recruit/";
const HATTORI_SLUGS = [
  "registered_nurse",
  "practical_nurse",
  "auxiliary_nurse",
  "pharmacist",
  "occupational-therapist",
  "service-manager-group-home",
  "fulltime-group-home-staff",
  "parttime-group-home-staff",
  "temporary-group-home-staff",
  "parttime-mt",
];
const hattoriUrl = (slug: string): string => `${HATTORI}${slug}/`;
const HATTORI_PAGES: Record<string, string> = {};
for (const slug of HATTORI_SLUGS) HATTORI_PAGES[hattoriUrl(slug)] = j13aFixture(`hattori-${slug}`);

test("extracts every Hattori Hospital leaf linked from the recruit hub", async () => {
  const facts = await extractShinseikaiHattoriHospitalJobs(j13aFixture("hattori-hub"), "J13-03", T0, j13aFetch(HATTORI_PAGES));
  assert.equal(facts.length, 10);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 10);
  assert.equal(new Set(facts.map(fact => fact.url)).size, 10);

  const expectedTitles = [
    "正看護師",
    "准看護師",
    "補助看護師",
    "薬剤師",
    "作業療法士",
    "サービス管理責任者常勤（夜勤なし・オンコールあり）",
    "グループホーム世話人（常勤）",
    "グループホーム世話人（非常勤）",
    "グループホーム世話人（期間限定・半年間）",
    "臨床検査技師（アルバイト）",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);
  assert.ok(!facts.some(fact => fact.url === HATTORI));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-03");
    assert.equal(fact.organizer_name, "医療法人社団 進正会");
    assert.equal(fact.venue_name, "服部病院");
    assert.equal(fact.venue_address, "静岡県磐田市西貝塚3781-2");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(HATTORI), 0);
  }

  const registered = facts.find(fact => fact.url === hattoriUrl("registered_nurse"));
  assert.ok(registered);
  assert.equal(registered.title, "正看護師");
  assert.equal(registered.employment_type, "常勤");

  const auxiliary = facts.find(fact => fact.url === hattoriUrl("auxiliary_nurse"));
  assert.ok(auxiliary);
  assert.equal(auxiliary.pay_text, "基本給170,000円");

  const pharmacist = facts.find(fact => fact.url === hattoriUrl("pharmacist"));
  assert.ok(pharmacist);
  assert.equal(pharmacist.pay_text, "給与50万円");

  const fulltime = facts.find(fact => fact.url === hattoriUrl("fulltime-group-home-staff"));
  assert.ok(fulltime);
  assert.equal(fulltime.title, "グループホーム世話人（常勤）");
  assert.equal(fulltime.pay_text, "基本給175,725円");

  const parttime = facts.find(fact => fact.url === hattoriUrl("parttime-group-home-staff"));
  assert.ok(parttime);
  assert.equal(parttime.employment_type, "非常勤");

  const parttimeMt = facts.find(fact => fact.url === hattoriUrl("parttime-mt"));
  assert.ok(parttimeMt);
  assert.equal(parttimeMt.employment_type, "アルバイト");
});

test("skips a Hattori Hospital leaf that fails to fetch", async () => {
  const baseFetch = j13aFetch(HATTORI_PAGES);
  const partialFetch: FetchImpl = async (input) => {
    if (input === hattoriUrl("registered_nurse")) return new Response("not found", { status: 404 });
    return baseFetch(input);
  };
  const facts = await extractShinseikaiHattoriHospitalJobs(j13aFixture("hattori-hub"), "J13-03", T0, partialFetch);
  assert.equal(facts.length, 9);
  assert.ok(!facts.some(fact => fact.url === hattoriUrl("registered_nurse")));
});

test("registers the J13-03 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-03"]);
  assert.equal(SOURCE_ADAPTERS["J13-03"]!.url, HATTORI);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-03"]!.extract, extractShinseikaiHattoriHospitalJobs);
});

const SHINTOSHI = "https://www.shintoshi-hosp.com/recruit/";
const SHINTOSHI_DOCTOR = `${SHINTOSHI}doctor/`;
const SHINTOSHI_NURS = `${SHINTOSHI}nurs/`;
const SHINTOSHI_OTHER = `${SHINTOSHI}other/`;

const SHINTOSHI_PAGES: Record<string, string> = {
  [SHINTOSHI_DOCTOR]: j13aFixture("shintoshi-doctor"),
  [SHINTOSHI_NURS]: j13aFixture("shintoshi-nurs"),
  [SHINTOSHI_OTHER]: j13aFixture("shintoshi-other"),
};

test("extracts exactly the seven Shintoshi Hospital postings from the three leaf pages", async () => {
  const facts = await extractShintoshiHospitalJobs(SHINTOSHI, "J13-04", T0, j13aFetch(SHINTOSHI_PAGES));
  assert.equal(facts.length, 7);
  assert.equal(new Set(facts.map(fact => fact.external_ref)).size, 7);

  const expectedTitles = [
    "婦人科医師",
    "内科医師（消化器・循環器・呼吸器）",
    "健診医師",
    "看護師（正・准）（正・パ）",
    "放射線部 診療放射線技師 マンモグラフィ認定技師優遇",
    "事務職 健診センター",
    "事務職 医事課（パート）",
  ].sort();
  assert.deepEqual(facts.map(fact => fact.title).sort(), expectedTitles);
  assert.ok(!facts.some(fact => fact.title === "泌尿器科医師"));

  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J13-04");
    assert.equal(fact.organizer_name, "新都市病院");
    assert.equal(fact.venue_name, "新都市病院");
    assert.equal(fact.venue_address, "静岡県磐田市中泉御殿703番地");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.ends_at, null);
    assert.equal(fact.all_day, true);
    assert.equal(fact.apply_required, true);
    assert.equal(fact.fetched_at, T0);
    assert.equal(fact.url.indexOf(SHINTOSHI), 0);
  }

  const doctorFacts = facts.filter(fact => fact.url === SHINTOSHI_DOCTOR);
  assert.equal(doctorFacts.length, 3);
  assert.equal(new Set(doctorFacts.map(fact => fact.external_ref)).size, 3);

  const nurse = facts.find(fact => fact.url === SHINTOSHI_NURS);
  assert.ok(nurse);
  assert.equal(nurse.employment_type, "正社員");
  assert.equal(nurse.pay_text, "年俸385万円");

  const radiology = facts.find(fact => fact.title.indexOf("放射線部") === 0);
  assert.ok(radiology);
  assert.equal(radiology.employment_type, null);
  assert.equal(radiology.pay_text, "時給1,400円～");

  const healthCheck = facts.find(fact => fact.title === "事務職 健診センター");
  assert.ok(healthCheck);
  assert.equal(healthCheck.employment_type, null);
  assert.equal(healthCheck.pay_text, null);

  const medicalClerk = facts.find(fact => fact.title.indexOf("事務職 医事課") === 0);
  assert.ok(medicalClerk);
  assert.equal(medicalClerk.employment_type, "パート");
  assert.equal(medicalClerk.pay_text, "時給985円");
});

test("skips a Shintoshi Hospital leaf that fails to fetch", async () => {
  const baseFetch = j13aFetch(SHINTOSHI_PAGES);
  const partialFetch: FetchImpl = async (input) => {
    if (input === SHINTOSHI_OTHER) return new Response("not found", { status: 404 });
    return baseFetch(input);
  };
  const facts = await extractShintoshiHospitalJobs(SHINTOSHI, "J13-04", T0, partialFetch);
  assert.equal(facts.length, 4);
  assert.ok(!facts.some(fact => fact.url === SHINTOSHI_OTHER));
});

test("registers the J13-04 adapter", () => {
  assert.ok(SOURCE_ADAPTERS["J13-04"]);
  assert.equal(SOURCE_ADAPTERS["J13-04"]!.url, SHINTOSHI);
  assert.equal(FACILITY_HOSPITAL_SOURCE_ADAPTERS["J13-04"]!.extract, extractShintoshiHospitalJobs);
});
