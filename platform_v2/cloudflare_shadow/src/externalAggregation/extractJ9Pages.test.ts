import assert from "node:assert/strict";
import test from "node:test";
import {
  extractCsletsRecruitment,
  extractEventMedicVolunteers,
  extractExoticClubNews,
  extractHamaSvgTraining,
  extractHiceVolunteerBanks,
  extractNPocketContribution,
  extractNorderstadtRecruit,
  extractSanctuaryActivity,
  J9_CATEGORY,
  J9_CSLETS_URL,
  J9_EVENT_MEDIC_URL,
  J9_EXOTIC_CLUB_URL,
  J9_HAMASVG_URL,
  J9_HICE_URL,
  J9_NORDERSTADT_URL,
  J9_NPOCKET_URL,
  J9_SANCTUARY_URL,
  J9_SOURCE_ADAPTERS,
} from "./extractJ9Pages";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { migratedDb } from "./sqliteDb.testkit";

const T0 = "2026-12-02T00:00:00.000Z";

const HICE_HTML = `<!DOCTYPE html><html><body>
<h4 class="wp-block-heading">1. <ruby>出前<rt>でまえ</rt></ruby>講師<rt>こうし</rt></ruby>　ボランティア・バンク</h4>
<h4 class="wp-block-heading">2. <ruby>通訳<rt>つうやく</rt></ruby>　/　<ruby>翻訳<rt>ほんやく</rt></ruby>　ボランティア・バンク</h4>
<h4 class="wp-block-heading">3. ホームステイボランティア・バンク</h4>
<h4 class="wp-block-heading">4.<ruby>情報<rt>じょうほう</rt></ruby>カウンター<rt>カウンター</rt></ruby>ボランティア・バンク</h4>
<h4 class="wp-block-heading">5. <ruby>日本語<rt>にほんご</rt></ruby>教師<rt>きょうし</rt></ruby>ボランティア・バンク</h4>
<h4 class="wp-block-heading">6. イベントボランティア・バンク</h4>
<h5 class="wp-block-heading">◆HICEボランティアバンクの申込について</h5>
<p>本文コピー禁止のダミー文章です。</p>
</body></html>`;

const SANCTUARY_HTML = `<!DOCTYPE html><html><body>
<div class="section">
  <h3 class="icon_tl">観察会へのお誘い</h3>
  <div class="ph_box"><h4 class="tl_sub">一般公開自然観察会</h4><p>本文コピー禁止のダミー。</p></div>
  <div class="ph_box"><h4 class="tl_sub">会員限定公開親ガメ産卵調査</h4></div>
</div>
<div class="section">
  <h3 class="icon_tl">海洋ごみ削減活動へのお誘い</h3>
  <div class="ph_box"><h4 class="tl_sub">マイクロプラスチックゼロプロジェクト</h4></div>
</div>
<div class="section">
  <h3 class="icon_tl">ボランティア活動へのお誘い</h3>
  <div class="ph_box"><h4 class="tl_sub">砂浜回復活動「一人一袋（ひとりいったい）運動」</h4></div>
</div>
<div class="section">
  <h3 class="icon_tl icon_tl02">安全・安心について</h3>
  <h4 class="tl_sub">対象外の項目</h4>
</div>
</body></html>`;

const EXOTIC_CLUB_HTML = `<!DOCTYPE html><html><body>
<div id="cc-m-1" class="j-module n j-header "><h1 id="cc-m-header-111">最新ニュース</h1></div>
<div id="cc-m-2" class="j-module n j-header "><h1 id="cc-m-header-222">｢第25回魅惑的生人四季」募集始まりました。</h1></div>
<div id="cc-m-3" class="j-module n j-textWithImage"><p>本文コピー禁止のダミー。申込締切：2026年1月20日</p></div>
<div id="cc-m-4" class="j-module n j-header "><h2 id="cc-m-header-333">令和8年度人財育成講座 開催しています。</h2></div>
<div id="cc-m-5" class="j-module n j-header "><h2 id="cc-m-header-444">入会＆ボランティア案内</h2></div>
</body></html>`;

const NPOCKET_HTML = `<!DOCTYPE html><html><body>
<h1>寄付・会員・ボランティア</h1>
<h2>寄付をお考えの方へ</h2>
<h2>「こんなことでも？」…やりたいことでボランティア</h2>
<h3>ボランティアに興味のある方へ…人の数だけ関わり方があります。</h3>
<p>本文コピー禁止のダミー。</p>
<h2>N-Pocketの会員は、志の共有者…会員になりませんか？</h2>
<h2>地域の他の活動でもボランティアや参加者を募集しています。</h2>
</body></html>`;

const CSLETS_JSON = JSON.stringify([
  {
    id: 9712,
    date: "2026-11-20T17:30:35",
    link: "https://cslets.net/wp/hotnews/news-9712",
    title: { rendered: "【アルバイト説明会】ヘルパー事業所アルス・ノヴァULTRA" },
    "news-category": [7, 9],
  },
  {
    id: 1371,
    date: "2021-11-15T16:16:51",
    link: "https://cslets.net/wp/hotnews/news-1371",
    title: { rendered: "<span>スタッフ募集中！&amp;（正社員）</span>" },
    "news-category": [9],
  },
  {
    id: 500,
    date: "2024-01-01T09:00:00",
    link: "https://cslets.net/wp/hotnews/news-500",
    title: { rendered: "カテゴリ違いのお知らせ" },
    "news-category": [7],
  },
]);

const HAMASVG_JSON = JSON.stringify([
  {
    id: 219,
    date: "2026-10-04T20:06:22",
    link: "https://www.hama-svg.jp/2026/10/04/shinjin-bosyu/",
    title: { rendered: "「新人養成講座」受講者を募集します" },
    content: {
      rendered: "<p>令和8年度の受講者を募集します。</p><p>申込締切：2026年9月20日</p><p>本文コピー禁止のダミー。</p>",
    },
  },
  {
    id: 220,
    date: "2026-10-05T10:00:00",
    link: "https://www.hama-svg.jp/2026/10/05/oshirase/",
    title: { rendered: "お知らせ" },
    content: { rendered: "<p>新人養成講座の追加募集を行います。先着順です。</p><p>本文コピー禁止のダミー。</p>" },
  },
  {
    id: 221,
    date: "2026-10-06T10:00:00",
    link: "https://www.hama-svg.jp/2026/10/06/kaiho/",
    title: { rendered: "会報10月号" },
    content: { rendered: "<p>活動報告を掲載しました。</p>" },
  },
]);

const EVENT_MEDIC_HTML = `<!DOCTYPE html><html><body>
<h1>ボランティア募集</h1>
<h2>募集要項</h2>
<h3>資格・参加条件</h3>
<p>本文コピー禁止のダミー。</p>
</body></html>`;

const NORDERSTADT_RECRUIT_HTML = `<!DOCTYPE html><html><body>
<h2>選手・スタッフ募集</h2>
<p>随時募集しています。申込締切：2027年3月31日</p>
<p>本文コピー禁止のダミー。</p>
</body></html>`;

const NORDERSTADT_CLUB_HTML = `<!DOCTYPE html><html><body>
<h1>サッカーに関する事業</h1>
<p>地域の子どもたちにサッカーを教えています。</p>
</body></html>`;

test("J9-01 HICE extracts all six volunteer banks with stable refs and no body copy", async () => {
  const facts = await extractHiceVolunteerBanks(HICE_HTML, "J9-01", T0);
  assert.equal(facts.length, 6);
  assert.deepEqual(
    facts.map((fact) => fact.title),
    [
      "出前講師 ボランティア・バンク",
      "通訳 / 翻訳 ボランティア・バンク",
      "ホームステイボランティア・バンク",
      "情報カウンターボランティア・バンク",
      "日本語教師ボランティア・バンク",
      "イベントボランティア・バンク",
    ],
  );
  assert.deepEqual(
    facts.map((fact) => fact.external_ref),
    [1, 2, 3, 4, 5, 6].map((n) => `${new URL(J9_HICE_URL).pathname}#bank-${n}`),
  );
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J9-01");
    assert.equal(fact.url, J9_HICE_URL);
    assert.equal(fact.category, J9_CATEGORY);
    assert.equal(fact.organizer_name, "浜松国際交流協会（HICE）");
    assert.equal(fact.apply_deadline, null);
    assert.equal(fact.starts_at, "2026-12-02");
    assert.ok(!JSON.stringify(fact).includes("本文コピー禁止"));
  }
});

test("J9-02 Sanctuary extracts each item under the お誘い sections and ignores other sections", async () => {
  const facts = await extractSanctuaryActivity(SANCTUARY_HTML, "J9-02", T0);
  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["一般公開自然観察会", "会員限定公開親ガメ産卵調査", "マイクロプラスチックゼロプロジェクト", "砂浜回復活動「一人一袋（ひとりいったい）運動」"],
  );
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J9-02");
    assert.equal(fact.url, J9_SANCTUARY_URL);
    assert.equal(fact.category, J9_CATEGORY);
    assert.equal(fact.organizer_name, "サンクチュアリエヌピーオー");
    assert.ok(fact.external_ref.startsWith(`${new URL(J9_SANCTUARY_URL).pathname}#`));
  }
  assert.ok(!facts.some((fact) => fact.title === "対象外の項目"));
  assert.ok(!JSON.stringify(facts).includes("本文コピー禁止"));
});

test("J9-03 Exotic Club extracts only recruitment news headings and reads the deadline", async () => {
  const facts = await extractExoticClubNews(EXOTIC_CLUB_HTML, "J9-03", T0);
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.title, "｢第25回魅惑的生人四季」募集始まりました。");
  assert.equal(fact.external_ref, `${new URL(J9_EXOTIC_CLUB_URL).pathname}#cc-m-header-222`);
  assert.equal(fact.url, J9_EXOTIC_CLUB_URL);
  assert.equal(fact.category, J9_CATEGORY);
  assert.equal(fact.organizer_name, "認定NPO法人魅惑的倶楽部");
  assert.equal(fact.apply_deadline, "2026-01-20");
  assert.ok(!JSON.stringify(fact).includes("本文コピー禁止"));
});

test("J9-04 N-Pocket extracts the volunteer involvement and membership calls only", async () => {
  const facts = await extractNPocketContribution(NPOCKET_HTML, "J9-04", T0);
  assert.deepEqual(
    facts.map((fact) => fact.title),
    ["「こんなことでも？」…やりたいことでボランティア", "N-Pocketの会員は、志の共有者…会員になりませんか？"],
  );
  for (const fact of facts) {
    assert.equal(fact.kind, "job");
    assert.equal(fact.source_id, "J9-04");
    assert.equal(fact.url, J9_NPOCKET_URL);
    assert.equal(fact.category, J9_CATEGORY);
    assert.equal(fact.organizer_name, "浜松NPOネットワークセンター（N-Pocket）");
  }
});

test("J9-05 cslets reads WP REST recruitment posts and ignores other categories", async () => {
  const facts = await extractCsletsRecruitment(CSLETS_JSON, "J9-05", T0);
  assert.equal(facts.length, 2);
  const [first, second] = facts;
  assert.equal(first!.external_ref, "9712");
  assert.equal(first!.title, "【アルバイト説明会】ヘルパー事業所アルス・ノヴァULTRA");
  assert.equal(first!.url, "https://cslets.net/wp/hotnews/news-9712");
  assert.equal(first!.starts_at, "2026-11-20T17:30:00+09:00");
  assert.equal(first!.category, J9_CATEGORY);
  assert.equal(first!.organizer_name, "認定NPO法人クリエイティブサポートレッツ");

  assert.equal(second!.external_ref, "1371");
  assert.equal(second!.title, "スタッフ募集中！&（正社員）");
  assert.equal(second!.starts_at, "2021-11-15T16:16:00+09:00");
  assert.equal(second!.apply_deadline, null);

  assert.deepEqual(await extractCsletsRecruitment("[]", "J9-05", T0), []);
  assert.deepEqual(await extractCsletsRecruitment("<html>503</html>", "J9-05", T0), []);
  assert.equal(J9_CSLETS_URL, J9_SOURCE_ADAPTERS["J9-05"]!.url);
});

test("J9-06 hama-svg reads WP REST posts and extracts the training announcement with its deadline, or nothing", async () => {
  const facts = await extractHamaSvgTraining(HAMASVG_JSON, "J9-06", T0);
  assert.equal(facts.length, 2);
  const [first, second] = facts;
  assert.equal(first!.title, "「新人養成講座」受講者を募集します");
  assert.equal(first!.external_ref, "https://www.hama-svg.jp/2026/10/04/shinjin-bosyu/");
  assert.equal(first!.url, "https://www.hama-svg.jp/2026/10/04/shinjin-bosyu/");
  assert.equal(first!.category, J9_CATEGORY);
  assert.equal(first!.organizer_name, "浜松観光ボランティアガイドの会");
  assert.equal(first!.apply_deadline, "2026-09-20");
  assert.equal(first!.starts_at, "2026-12-02");

  assert.equal(second!.title, "お知らせ");
  assert.equal(second!.url, "https://www.hama-svg.jp/2026/10/05/oshirase/");
  assert.equal(second!.apply_deadline, null);

  assert.ok(!JSON.stringify(facts).includes("本文コピー禁止"));
  assert.equal(J9_HAMASVG_URL, "https://www.hama-svg.jp/wp-json/wp/v2/posts?per_page=20");
  assert.equal(J9_SOURCE_ADAPTERS["J9-06"]!.url, J9_HAMASVG_URL);

  assert.deepEqual(await extractHamaSvgTraining("[]", "J9-06", T0), []);
  assert.deepEqual(
    await extractHamaSvgTraining(
      JSON.stringify([{ id: 1, link: "https://www.hama-svg.jp/2026/09/25/news/", title: { rendered: "会報10月号" }, content: { rendered: "<p>活動報告</p>" } }]),
      "J9-06",
      T0,
    ),
    [],
  );
  assert.deepEqual(await extractHamaSvgTraining("<html>503</html>", "J9-06", T0), []);
});

test("J9-07 event-medic extracts the volunteer recruitment page as one opening", async () => {
  const facts = await extractEventMedicVolunteers(EVENT_MEDIC_HTML, "J9-07", T0);
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.title, "ボランティア募集");
  assert.equal(fact.url, J9_EVENT_MEDIC_URL);
  assert.equal(fact.category, J9_CATEGORY);
  assert.equal(fact.organizer_name, "一般社団法人イベントメディック");
  assert.equal(fact.apply_deadline, null);
  assert.ok(!JSON.stringify(fact).includes("本文コピー禁止"));

  assert.deepEqual(
    await extractEventMedicVolunteers("<html><body><h1>活動報告</h1><p>終了しました。</p></body></html>", "J9-07", T0),
    [],
  );
});

test("J9-08 SV Norderstadt returns one opening only while the player/staff call is present", async () => {
  const facts = await extractNorderstadtRecruit(NORDERSTADT_RECRUIT_HTML, "J9-08", T0);
  assert.equal(facts.length, 1);
  const fact = facts[0]!;
  assert.equal(fact.title, "選手・スタッフ募集");
  assert.equal(fact.external_ref, `${new URL(J9_NORDERSTADT_URL).pathname}#recruit`);
  assert.equal(fact.url, J9_NORDERSTADT_URL);
  assert.equal(fact.category, J9_CATEGORY);
  assert.equal(fact.organizer_name, "NPO法人SV norderstadt");
  assert.equal(fact.venue_name, "浜松市北区");
  assert.equal(fact.apply_deadline, "2027-03-31");

  assert.deepEqual(await extractNorderstadtRecruit(NORDERSTADT_CLUB_HTML, "J9-08", T0), []);
});

test("J9 adapters are registered and migration 0119 seeds all eight sources", () => {
  const ids = ["J9-01", "J9-02", "J9-03", "J9-04", "J9-05", "J9-06", "J9-07", "J9-08"];
  assert.deepEqual(Object.keys(J9_SOURCE_ADAPTERS).sort(), ids);

  const { sqlite } = migratedDb();
  const rows = sqlite
    .prepare(
      "SELECT source_id, name, operator, listing_url, method, terms_status, terms_note, enabled FROM ext_sources WHERE source_id LIKE 'J9-%' ORDER BY source_id",
    )
    .all() as Array<Record<string, unknown>>;
  assert.equal(rows.length, 8);
  for (const id of ids) {
    const adapter = J9_SOURCE_ADAPTERS[id]!;
    assert.ok(SOURCE_ADAPTERS[id], id);
    assert.equal(SOURCE_ADAPTERS[id]!.url, adapter.url, id);

    const row = rows.find((candidate) => candidate.source_id === id);
    assert.ok(row, id);
    assert.equal(row!.listing_url, adapter.url, id);
    assert.equal(row!.method, "selector", id);
    assert.equal(row!.terms_status, "conditional", id);
    assert.equal(row!.enabled, 1, id);
    assert.ok(String(row!.name).length > 0, id);
    assert.ok(String(row!.operator).length > 0, id);
    assert.ok(String(row!.terms_note).includes("本文複製しない"), id);
  }
});
