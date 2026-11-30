export const EVENTS_TOPICS_V1_FLAG = "EVENTS_TOPICS_V1_ENABLED";

export type EventTopicKey = "nature" | "kids" | "craft" | "exhibit" | "festival" | "culture" | "history" | "learn" | "sports" | "health" | "food" | "other";

export const EVENT_TOPICS: readonly { key: EventTopicKey; ja: string; en: string }[] = [
  { key: "nature", ja: "自然・生きもの", en: "Nature & wildlife" },
  { key: "kids", ja: "子育て・親子", en: "Kids & family" },
  { key: "craft", ja: "体験・工作", en: "Hands-on & crafts" },
  { key: "exhibit", ja: "展示・展覧会", en: "Exhibitions" },
  { key: "festival", ja: "祭り・催し", en: "Festivals" },
  { key: "culture", ja: "映画・音楽・文化", en: "Film, music & culture" },
  { key: "history", ja: "歴史・まち", en: "History & town" },
  { key: "learn", ja: "講座・学び", en: "Courses & learning" },
  { key: "sports", ja: "スポーツ・運動", en: "Sports & exercise" },
  { key: "health", ja: "健康・福祉", en: "Health & welfare" },
  { key: "food", ja: "食・料理", en: "Food & cooking" },
  { key: "other", ja: "その他", en: "Other" },
];

const TOPIC_KEYS = new Set<string>(EVENT_TOPICS.map((t) => t.key));

export function parseEventTopic(raw: string | null | undefined): EventTopicKey | null {
  const v = (raw ?? "").trim();
  return TOPIC_KEYS.has(v) ? (v as EventTopicKey) : null;
}

type Rule = { topic: EventTopicKey; re: RegExp };

const RULES: readonly Rule[] = [
  { topic: "exhibit", re: /展示|展覧会|企画展|特別展|所蔵品展|収蔵品展|テーマ展|常設展|平常展|作品展|写真展|画展|ギャラリー|[^\s「『（(]展(?![開望])(?=[\s」』）)～―ー]|$)|^展/u },
  { topic: "craft", re: /押し花|プリザーブド|アレンジメント|フラワーアレンジ|リース|オーナメント|しめ飾り|しめ縄|門松|キャンドル|水引|ひな飾り|雛飾り|五月飾り|干支飾り|糸鋸|染め|さき織|ロケット作り|ロケットを作/u },
  { topic: "nature", re: /自然|生き物|生きもの|生物|野鳥|鳥|バードウォッチ|昆虫|虫|里山|森|植物|草花|花|桜|梅|椿|樹|剪定|栽培|農|いちご|海苔|干潟|海岸|湖|ネイチャー|星(?!クラス)|天文|観望|プラネタリウム|流星|化石|恐竜|動物|魚|きのこ|ハーブ|バラ|竹|庭園|園芸|盆栽|フルーツパーク|環境|エコ|SDGs|エネルギー/u },
  { topic: "kids", re: /親子|子育て|乳幼児|赤ちゃん|ベビー|[0-2]歳|ママ|パパ|読み聞かせ|おはなし会|絵本|リトミック|不登校|託児|ひろば|広場|ファミサポ/u },
  { topic: "culture", re: /コンサート|演奏会|映画|上映|演劇|劇場|バレエ|ミュージカル|オーケストラ|吹奏楽|落語|ライブ|ステージ/u },
  { topic: "history", re: /歴史|史跡|遺跡|古墳|探訪|文化財|発掘|郷土|地域遺産|木簡/u },
  { topic: "festival", re: /まつり|祭|フェス|マルシェ|朝市|イルミネーション|フェア|サミット|ショー|ふれあいデイ|市民大会|抽選会|お年玉|無料接待|福豆|謎解き|アドベンチャー|ブース|縁日|大会|マーケット/u },
  { topic: "food", re: /料理|食|ケーキ|スイーツ|菓子|そば打ち|そば|味噌|みそ|寿司|コーヒー|茶菓|クッキング|牡蠣|豚汁|粥|チョコ|グルメ|ランチ|パン作り|餅|試食|膳|おやつ|パフェ|ほうじ茶|紅茶/u },
  { topic: "sports", re: /スポーツ|運動|体操|体育|ヨガ|ピラティス|ストレッチ|バレトン|エクササイズ|エアロ|ダンス|テニス|バドミントン|サッカー|バスケ|野球|ソフトボール|ゴルフ|水泳|スイミング|プール|マラソン|ランニング|ウォーキング|ウォーク|モルック|ボール|ゴールキーパー|クリニック|柔道|剣道|空手|合気道|相撲|レスリング|卓球|新体操|フラメンコ|ビクス|フィットネス|トレーニング|おにごっこ|キャンプ|ハイキング|トランポリン|陸上|ズンバ|ピックル|コンディショニング|体力|一般開放|太極拳|乗馬|Vリーグ|少林寺/u },
  { topic: "health", re: /健康|検診|健診|医療|がん|認知症|福祉|介護|障がい|障害|高齢|シニア|救命|応急|こころ|メンタル|予防|ケア|ヘルス|ウェルネス|看護|薬物|難病|感染|ワクチン|献血|人権|権利擁護|男女共同参画|就労支援|自死|診療|不妊|保健師|栄養|禁煙|発達|ひきこもり|家族教室|統合失調症|グリーフ/u },
  { topic: "kids", re: /こども|子ども|キッズ|KIDS|児童|小学|中学生|ジュニア|幼児|幼稚園|ようちえん|年少|年中|年長|ちびっこ/u },
  { topic: "culture", re: /音楽|演奏|歌|楽器|三味線|箏|ピアノ|ギター|ジャズ|舞踊|落語|茶会|茶道|書道|いけばな|着付|きもの|アート|美術|絵画|写真|文化|芸術|音読|朗読|アーティスト|トーク|パネルシアター|ウクレレ|DTM|万葉|俳句|短歌|文学|読書|図書館|演劇|劇|映像|レジデンス/u },
  { topic: "history", re: /史料|真淵|開拓|造船|天竜|浜松城|禅|写経|防災|災害|避難|防犯|交通|消防|平和|散策|まち歩き|街歩き|町歩き|ゆかり|城|(?<!少林)寺|神社/u },
  { topic: "craft", re: /体験|ワークショップ|作ろう|つくろう|づくり|作り|工作|クラフト|手作り|制作|あそび|遊び/u },
  { topic: "learn", re: /講座|講習|講演|セミナー|研修|教室|ガイダンス|説明会|相談|学習|学ぼう|学ぶ|勉強|スクール|シンポジウム|フォーラム|カレッジ|就職|起業|創業|採用|募集|英語|日本語|パソコン|プログラミング|会計|決算|申告|入門|基礎|交流会|研究|ボランティア|ライフプラン|発表会|検定|試験|会議|サロン|クラス|レッスン/u },
];

const CATEGORY_FALLBACK: Readonly<Record<string, EventTopicKey>> = {
  "かんきょう": "nature",
  "こそだて": "kids",
  "スポーツ": "sports",
  "けんこう": "health",
  "おんがく": "culture",
  "講座・教室": "learn",
  "講座": "learn",
};

export function classifyEventTopic(input: { title: string; summary?: string | null; category?: string | null; audience?: string | null }): EventTopicKey {
  const cat = (input.category ?? "").trim();
  const text = `${input.title ?? ""} ${input.summary ?? ""}`.normalize("NFKC");
  for (const r of RULES) if (r.re.test(text)) return r.topic;
  return CATEGORY_FALLBACK[cat] ?? (input.audience && /子ども/u.test(input.audience) ? "kids" : "other");
}

export function topicLabel(lang: string, key: EventTopicKey): string {
  const t = EVENT_TOPICS.find((x) => x.key === key)!;
  return lang === "ja" ? t.ja : t.en;
}

export function rankEventTopics(counts: ReadonlyMap<EventTopicKey, number>): { key: EventTopicKey; count: number }[] {
  const order = new Map(EVENT_TOPICS.map((t, i) => [t.key, i] as const));
  return [...counts.entries()]
    .filter(([, n]) => n > 0)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => (a.key === "nature" ? -1 : b.key === "nature" ? 1 : 0) || (a.key === "other" ? 1 : b.key === "other" ? -1 : 0) || b.count - a.count || order.get(a.key)! - order.get(b.key)!);
}
