import assert from "node:assert/strict";
import test from "node:test";
import { extractHamamatsuRohsaiJobs, FACILITY_HOSPITAL_SOURCE_ADAPTERS } from "./extractFacilityHospitalJobs";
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
