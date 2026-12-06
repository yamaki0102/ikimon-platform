import assert from "node:assert/strict";
import test from "node:test";
import {
  extractShimadaMedicalCenterJobs,
  extractShizuokaRedCrossJobs,
  extractSuzuyoJobs,
  PREFECTURE_SOURCE_ADAPTERS,
} from "./extractPrefectureJobs";
import { SOURCE_ADAPTERS } from "./sourceAdapters";

const T0 = "2026-12-06T00:00:00.000Z";

const SUZUYO_HTML = `<!DOCTYPE html><html><body>
<section class="mcg-Section">
  <h2 class="mcg-Section_Header">募集職種</h2>
  <p class="mcg-Section_Text">募集要項は各職種ページをご覧ください。</p>
  <nav class="mcg-Section_Nav">
    <ul class="mcg-Section_Nav_Lists">
      <li class="mcg-Section_Nav_List"><a href="#warehouse" class="mcg-Section_Nav_Anchor">DC・倉庫事業<i class="fa-regular fa-circle-chevron-down"></i></a></li>
    </ul>
  </nav>
  <section id="warehouse" class="mcg-Section_Group">
    <h3 class="mcg-Section_Group_Name">DC・倉庫事業</h3>
    <ul class="mcg-Section_List">
      <li>
        <a href="./warehouse_cs.html">
          <i class="fa-light fa-file-lines"></i>
          カスタマーサービス／オペレーションマネジメント（応募締切：2026年12月25日）
          <i class="fa-regular fa-angle-right"></i>
        </a>
      </li>
      <li>
        <a href="./warehouse_solution.html">
          <i class="fa-light fa-file-lines"></i>
          ソリューション営業
          <i class="fa-regular fa-angle-right"></i>
        </a>
      </li>
    </ul>
  </section>
  <section id="port" class="mcg-Section_Group">
    <h3 class="mcg-Section_Group_Name">港湾運送事業</h3>
    <ul class="mcg-Section_List">
      <li>
        <a href="./port_management.html">
          <i class="fa-light fa-file-lines"></i>
          オペレーションマネジメント（ステベドア）
          <i class="fa-regular fa-angle-right"></i>
        </a>
      </li>
    </ul>
  </section>
</section>
<footer class="st-Footer">
  <ul><li><a href="/recruit/faq/">FAQ</a></li></ul>
</footer>
</body></html>`;

const SHIMADA_HTML = `<!DOCTYPE html><html><body>
<div class="category-pages pages">
  <article class="item-279817  ">
    <header>
      <time datetime="2026-12-04">2026年12月4日</time>
      <h2><a href="/saiyou-docs/279817.html">【募集】令和8年度 第6回会計年度任用職員募集（言語聴覚士）（応募締切：令和8年12月19日）</a></h2>
    </header>
  </article>
  <article class="item-277383  ">
    <header>
      <time datetime="2026-12-04">2026年12月4日</time>
      <h2><a href="/saiyou-docs/277383.html">【受付終了】令和９年度採用  会計年度任用職員募集（看護師、医療技術、一般事務、技能労務）</a></h2>
    </header>
  </article>
  <article class="item-278576  ">
    <header>
      <time datetime="2026-11-30">2026年11月30日</time>
      <h2><a href="/saiyou-docs/278576.html">【試験結果】（言語聴覚士）第９回職員採用試験 ２次試験結果を掲載しました</a></h2>
    </header>
  </article>
  <article class="item-278339  ">
    <header>
      <time datetime="2026-11-20">2026年11月20日</time>
      <h2><a href="/saiyou-docs/278339.html">【募集】（薬剤師）令和8年度中採用及び令和9年4月1日採用職員募集</a></h2>
    </header>
  </article>
  <article class="item-277628  ">
    <header>
      <time datetime="2026-11-16">2026年11月16日</time>
      <h2><a href="/saiyou-docs/277628.html">【募集】（病院一般事務）令和9年4月採用職員募集</a></h2>
    </header>
  </article>
  <article class="item-266732  ">
    <header>
      <time datetime="2026-11-02">2026年11月2日</time>
      <h2><a href="/rinsyo-docs/266732.html">令和9年度 新専門医制度専攻医募集要項</a></h2>
    </header>
  </article>
  <article class="item-258641  ">
    <header>
      <time datetime="2026-10-02">2026年10月2日</time>
      <h2><a href="/saiyou-docs/258641.html">【募集終了】（令和9年4月1日採用）臨床研修医募集要項</a></h2>
    </header>
  </article>
  <article class="item-222697  ">
    <header>
      <time datetime="2026-09-15">2026年9月15日</time>
      <h2><a href="/saiyou-docs/222697.html">【内定者】令和9年度第1回会計年度任用職員内定者（医師事務作業補助）を掲載しました</a></h2>
    </header>
  </article>
  <article class="item-saiyou-dr  ">
    <header>
      <time datetime="2026-08-19">2026年8月19日</time>
      <h2><a href="/saiyou-docs/saiyou-dr.html">医師の採用情報を更新しました</a></h2>
    </header>
  </article>
  <article class="item-222569  ">
    <header>
      <time datetime="2025-08-13">2025年8月13日</time>
      <h2><a href="/rinsyo-docs/222569.html">令和8年度 新専門医制度専攻医募集要項</a></h2>
    </header>
  </article>
  <article class="item-175971  ">
    <header>
      <time datetime="2024-07-30">2024年7月30日</time>
      <h2><a href="/rinsyo-docs/175971.html">令和7年度 新専門医制度専攻医募集要項</a></h2>
    </header>
  </article>
</div>
</body></html>`;

const JRC_HTML = `<!DOCTYPE html><html><body>
<header class="contentsHeader">
  <nav>
    <ul>
      <li><a href="/recruitment/nursing/">看護職</a></li>
      <li><a href="/recruitment/doctor/">医師</a></li>
      <li><a href="/recruitment/co-medical/">医療技術者</a></li>
      <li><a href="/recruitment/staff/">その他職員</a></li>
    </ul>
  </nav>
</header>
<main class="contentsHome">
  <section class="newsBlock mb100">
    <div class="inBlock frameBox01"><div class="frameBox02">
      <div class="newsBox">
        <h2 class="f24 bold">採用に関するお知らせ</h2>
        <ul class="newsList">
          <li>
            <div class="boxText01 flexBox mb5">
              <p class="cate">採用情報</p>
              <p class="date">2026年11月11日</p>
            </div>
            <div class="boxText02">
              <a href="https://www.shizuoka-med.jrc.or.jp/recruitment/staff/medicalsecretary2026/" target="_blank">
                医療秘書（医師事務作業補助者）（臨時職員）募集
              </a>
            </div>
          </li>
          <li>
            <div class="boxText01 flexBox mb5">
              <p class="cate">採用情報</p>
              <p class="date">2026年11月6日</p>
            </div>
            <div class="boxText02">
              <a href="https://www.shizuoka-med.jrc.or.jp/recruitment/staff/medicaljjyouhou%20%20administration2027/" target="_blank">
                令和9年度　静岡赤十字病院事務職員の募集について
              </a>
            </div>
          </li>
          <li>
            <div class="boxText01 flexBox mb5">
              <p class="cate">採用情報</p>
              <p class="date">2026年10月28日</p>
            </div>
            <div class="boxText02">
              <a href="https://www.shizuoka-med.jrc.or.jp/recruitment/co-medical/pt/" target="_blank">
                令和９年度新規採用　理学療法士
              </a>
            </div>
          </li>
          <li>
            <div class="boxText01 flexBox mb5">
              <p class="cate">採用情報</p>
              <p class="date">2026年10月28日</p>
            </div>
            <div class="boxText02">
              <a href="/recruitment/nursing/requirements/career/" target="_blank">
                キャリア看護師募集
              </a>
            </div>
          </li>
          <li>
            <div class="boxText01 flexBox mb5">
              <p class="cate">採用情報</p>
              <p class="date">2026年6月26日</p>
            </div>
            <div class="boxText02">
              <a href="https://www.shizuoka-med.jrc.or.jp/recruitment/staff/office_work/" target="_blank">
                事務職員の先輩の声を掲載しました
              </a>
            </div>
          </li>
        </ul>
      </div>
    </div></div>
  </section>
  <section class="pickupBlock mb100">
    <div class="inBlock">
      <div class="pickupBox">
        <div class="articleBox">
          <a href="/recruitment/training/attraction/"  >
            <div class="imgBox"><img src="./file/1357/picup_attraction.jpg" alt="" /></div>
            <div class="textBox">
              静岡赤十字病院のココが魅力
            </div>
          </a>
        </div>
        <div class="articleBox">
          <a href="https://www.shizuoka-med.jrc.or.jp/recruitment/doctor/requirements03/"  >
            <div class="imgBox"><img src="./file/1012/kensa.jpg" alt="" /></div>
            <div class="textBox">
              内科医師を募集しています
            </div>
          </a>
        </div>
        <div class="articleBox">
          <a href="/recruitment/doctor/#label2"  >
            <div class="imgBox"><img src="./file/3715/麻酔dr.jpg" alt="" /></div>
            <div class="textBox">
              麻酔科医を募集しています
            </div>
          </a>
        </div>
      </div>
    </div>
  </section>
</main>
</body></html>`;

test("J10-01 Suzuyo extracts every posting by business group from the guideline listing", async () => {
  const facts = await extractSuzuyoJobs(SUZUYO_HTML, "J10-01", T0);
  assert.equal(facts.length, 3);
  assert.deepEqual(facts.map((fact) => fact.title), [
    "カスタマーサービス／オペレーションマネジメント（応募締切：2026年12月25日）",
    "ソリューション営業",
    "オペレーションマネジメント（ステベドア）",
  ]);
  assert.deepEqual(facts.map((fact) => fact.category), ["DC・倉庫事業", "DC・倉庫事業", "港湾運送事業"]);
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J10-01");
    assert.equal(fact.organizer_name, "鈴与株式会社");
    assert.ok(fact.venue_address?.includes("静岡市"), fact.venue_address ?? "");
    assert.equal(fact.starts_at, "2026-12-06");
    assert.equal(fact.url, `https://www.suzuyo.co.jp${fact.external_ref}`);
  }
  assert.equal(facts[0]!.apply_deadline, "2026-12-25");
  assert.equal(facts[1]!.apply_deadline, null);
  assert.equal(facts[2]!.apply_deadline, null);
  assert.ok(!facts.some((fact) => fact.title === "FAQ"));
});

test("J10-02 Shimada extracts only recruitment notices and skips results, appointments and closed items", async () => {
  const facts = await extractShimadaMedicalCenterJobs(SHIMADA_HTML, "J10-02", T0);
  assert.equal(facts.length, 6);
  assert.deepEqual(facts.map((fact) => fact.title), [
    "【募集】令和8年度 第6回会計年度任用職員募集（言語聴覚士）（応募締切：令和8年12月19日）",
    "【募集】（薬剤師）令和8年度中採用及び令和9年4月1日採用職員募集",
    "【募集】（病院一般事務）令和9年4月採用職員募集",
    "令和9年度 新専門医制度専攻医募集要項",
    "令和8年度 新専門医制度専攻医募集要項",
    "令和7年度 新専門医制度専攻医募集要項",
  ]);
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J10-02");
    assert.equal(fact.organizer_name, "島田市立総合医療センター");
    assert.ok(fact.venue_address?.includes("島田市"), fact.venue_address ?? "");
    assert.equal(fact.url, `https://www.shimada-hp.shizuoka.jp${fact.external_ref}`);
  }
  assert.equal(facts[0]!.apply_deadline, "2026-12-19");
  assert.equal(facts[0]!.employment_type, "会計年度任用職員");
  // "令和9年4月1日採用" is a start date, not a deadline.
  assert.equal(facts[1]!.apply_deadline, null);
  assert.ok(!facts.some((fact) => fact.title.includes("受付終了")));
  assert.ok(!facts.some((fact) => fact.title.includes("募集終了")));
  assert.ok(!facts.some((fact) => fact.title.includes("試験結果")));
  assert.ok(!facts.some((fact) => fact.title.includes("内定者")));
});

test("J10-03 Shizuoka Red Cross extracts news notices and PICK UP openings with stable refs", async () => {
  const facts = await extractShizuokaRedCrossJobs(JRC_HTML, "J10-03", T0);
  assert.equal(facts.length, 6);
  assert.deepEqual(facts.map((fact) => fact.title), [
    "医療秘書（医師事務作業補助者）（臨時職員）募集",
    "令和9年度 静岡赤十字病院事務職員の募集について",
    "令和９年度新規採用 理学療法士",
    "キャリア看護師募集",
    "内科医師を募集しています",
    "麻酔科医を募集しています",
  ]);
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J10-03");
    assert.equal(fact.organizer_name, "日本赤十字社 静岡赤十字病院");
    assert.ok(fact.venue_address?.includes("静岡市"), fact.venue_address ?? "");
    assert.equal(fact.apply_deadline, null);
  }
  assert.equal(facts[0]!.category, "採用情報");
  assert.equal(facts[0]!.employment_type, "臨時職員");
  assert.equal(facts[0]!.external_ref, "/recruitment/staff/medicalsecretary2026/");
  assert.equal(facts[3]!.external_ref, "/recruitment/nursing/requirements/career/");
  assert.equal(facts[4]!.external_ref, "/recruitment/doctor/requirements03/");
  assert.equal(facts[5]!.external_ref, "/recruitment/doctor/#label2");
  assert.equal(facts[5]!.url, "https://www.shizuoka-med.jrc.or.jp/recruitment/doctor/#label2");
  assert.ok(!facts.some((fact) => fact.title.includes("先輩の声")));
  assert.ok(!facts.some((fact) => fact.title === "静岡赤十字病院のココが魅力"));
});

test("J10 adapters are registered under the prefecture source ids", () => {
  assert.deepEqual(Object.keys(PREFECTURE_SOURCE_ADAPTERS).sort(), ["J10-01", "J10-02", "J10-03"]);
  for (const [sourceId, adapter] of Object.entries(PREFECTURE_SOURCE_ADAPTERS)) {
    assert.ok(SOURCE_ADAPTERS[sourceId], sourceId);
    assert.equal(SOURCE_ADAPTERS[sourceId]!.url, adapter.url, sourceId);
  }
});
