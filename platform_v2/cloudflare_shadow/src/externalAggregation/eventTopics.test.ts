import assert from "node:assert/strict";
import test from "node:test";
import { EVENT_TOPICS, classifyEventTopic, parseEventTopic, rankEventTopics, topicLabel, type EventTopicKey } from "./eventTopics";

const FIXTURES: [string, string, EventTopicKey][] = [
  ["星空観望会", "イベント", "other"],
  ["郷土研究講座「遠江地方の野鳥」", "講座・教室", "nature"],
  ["ブルーベリー剪定教室", "講座・教室", "nature"],
  ["浜松城公園の桜を知って、桜を守る「桜守り体験会」", "イベント", "nature"],
  ["里山体験教室「森の不思議探検隊」", "イベント", "nature"],
  ["やさしいピラティス 星クラス", "スポーツ", "sports"],
  ["親子でクリスマスケーキを作ろう", "講座・教室", "kids"],
  ["親子であそぼう「ははは広場」", "こそだて", "kids"],
  ["ブックスタート", "こそだて", "kids"],
  ["キッズテニス", "スポーツ", "sports"],
  ["子ども講座 表現の面白さを体験しよう(3)", "講座・教室", "kids"],
  ["ミニ門松作り教室", "イベント", "craft"],
  ["押し花でひな飾りづくり", "イベント", "craft"],
  ["ワークショップ「空気でふわふわパラシュート」", "イベント", "craft"],
  ["企画展「イナサのはじまりー北岡大塚古墳から井通遺跡へー」", "イベント", "exhibit"],
  ["所蔵品展 慈愛の心Ⅳ ～ 捨 ～", "イベント", "exhibit"],
  ["クリエートの冬まつり", "イベント", "festival"],
  ["天竜二俣駅前マルシェ", "イベント", "festival"],
  ["ウィンターイルミネーション", "イベント", "festival"],
  ["クリスマスコンサート", "イベント", "culture"],
  ["木下惠介記念館映画上映会『永遠の人』", "イベント", "culture"],
  ["チャイコフスキー・バレエ劇場「くるみ割り人形」", "スポーツ", "culture"],
  ["講座「伊場遺跡群出土木簡を語る」", "講座・教室", "history"],
  ["天竜の歴史探訪ウォーキング「田代家ゆかりの地と史跡・地域遺産を巡る」", "イベント", "history"],
  ["初心者向け手話講座(5回)", "講座・教室", "learn"],
  ["パソコン教室 PowerPoint基礎講座", "講座・教室", "learn"],
  ["女性のための起業支援セミナー", "講座・教室", "learn"],
  ["リラックスヨガ", "スポーツ", "sports"],
  ["【イベント】Vリーグボランティア", "イベント", "sports"],
  ["認知症サポーター養成講座", "けんこう", "health"],
  ["休日検診(子宮頸がん検診、乳がん検診、浜松市国保特定健診)", "イベント", "health"],
  ["そば打ち体験講座 2コース", "講座・教室", "food"],
  ["離乳食教室", "けんこう", "food"],
  ["HAMAMATSU Chrisitmas Matching Party", "イベント", "other"],
];

test("topic classifier matches real prod titles", () => {
  for (const [title, category, want] of FIXTURES) assert.equal(classifyEventTopic({ title, category }), want, title);
});

test("source category is the fallback when no keyword matches", () => {
  assert.equal(classifyEventTopic({ title: "あいうえお", category: "こそだて" }), "kids");
  assert.equal(classifyEventTopic({ title: "あいうえお", category: "スポーツ" }), "sports");
  assert.equal(classifyEventTopic({ title: "あいうえお", category: "イベント" }), "other");
  assert.equal(classifyEventTopic({ title: "あいうえお", category: "イベント", audience: "子ども向け" }), "kids");
  assert.equal(classifyEventTopic({ title: "あいうえお", category: null }), "other");
});

test("topic list has 12 keys including nature and other; parse and labels", () => {
  assert.equal(EVENT_TOPICS.length, 12);
  assert.equal(EVENT_TOPICS[0]!.key, "nature");
  assert.equal(parseEventTopic("nature"), "nature");
  assert.equal(parseEventTopic("かんきょう"), null);
  assert.equal(parseEventTopic(null), null);
  assert.equal(topicLabel("ja", "nature"), "自然・生きもの");
  assert.equal(topicLabel("en", "kids"), "Kids & family");
});

test("rank sorts by count descending, ties by EVENT_TOPICS order, other last", () => {
  const r = rankEventTopics(new Map<EventTopicKey, number>([["kids", 50], ["nature", 2], ["sports", 80], ["other", 90], ["food", 0]]));
  assert.deepEqual(r.map((x) => x.key), ["sports", "kids", "nature", "other"]);
});

test("narrowed nature rules exclude astronomy, fruit park, and bare flower words", () => {
  assert.equal(classifyEventTopic({ title: "プラネタリウム イルミネーション", category: "イベント" }), "festival");
  assert.equal(classifyEventTopic({ title: "フルーツパーク イルミネーション", category: "イベント" }), "festival");
  assert.equal(classifyEventTopic({ title: "星空観察会", category: "イベント" }), "other");
  assert.equal(classifyEventTopic({ title: "天文講座", category: "講座・教室" }), "learn");
  assert.equal(classifyEventTopic({ title: "花まつり", category: "イベント" }), "festival");
  assert.equal(classifyEventTopic({ title: "自然観察会", category: "イベント" }), "nature");
  assert.equal(classifyEventTopic({ title: "野鳥観察会", category: "イベント" }), "nature");
  assert.equal(classifyEventTopic({ title: "昆虫採集体験", category: "イベント" }), "nature");
  assert.equal(classifyEventTopic({ title: "草花観察会", category: "イベント" }), "nature");
  assert.equal(classifyEventTopic({ title: "身近な花と植物の観察会", category: "イベント" }), "nature");
});

test("rank orders ties by EVENT_TOPICS definition order and keeps other last even when largest", () => {
  const tied = rankEventTopics(new Map<EventTopicKey, number>([["food", 10], ["nature", 10], ["festival", 10], ["kids", 10]]));
  assert.deepEqual(tied.map((x) => x.key), ["nature", "kids", "festival", "food"]);

  const otherMax = rankEventTopics(new Map<EventTopicKey, number>([["other", 999], ["learn", 1], ["nature", 5]]));
  assert.deepEqual(otherMax.map((x) => x.key), ["nature", "learn", "other"]);
});
