export type Seg = { t: string; nb?: boolean };

export type PersonalAffiliation = {
  hidden?: boolean;
  name: string;
  role?: string;
  roleParts?: Seg[];
  href?: string;
};

export type PersonalProfileItem = {
  hidden?: boolean;
  label: string;
  value?: string;
  valueParts?: Seg[];
  lines?: string[];
  lineParts?: Seg[][];
  stack?: boolean;
};

export type PersonalShelfItem = {
  hidden?: boolean;
  title: string;
  titleParts?: Seg[];
  coverUrl?: string;
  asin?: string;
  isbn?: string;
  category?: string;
  href?: string;
};

export type PersonalPageSection = "seeking" | "talk" | "words" | "affiliations" | "profile" | "family" | "mail" | "phone";

export type PersonalDisplayName = {
  kind: "real" | "field" | "handle";
  fieldName?: string;
  fieldReading?: string;
  handleName?: string;
  handleReading?: string;
};

export type PersonalPageData = {
  slug: string;
  published: boolean;
  ownerUserId?: string;
  displayName?: PersonalDisplayName;
  hiddenSections?: PersonalPageSection[];
  name: string;
  reading?: string;
  catchphrase: string;
  catchParts?: Seg[];
  faceUrl: string;
  mailHref?: string;
  phoneHref?: string;
  affiliations: PersonalAffiliation[];
  profile: PersonalProfileItem[];
  family: { hidden?: boolean; name: string; kind: string; photos: string[] }[];
  shelves: { hidden?: boolean; name: string; items: PersonalShelfItem[] }[];
  seeking?: { title: string; body: string; bodyParts?: Seg[] };
  talk?: { title: string; body: string; bodyParts?: Seg[]; peopleLabel: string; people: string; peopleParts?: Seg[] };
  words?: { quote: string; quoteParts?: Seg[]; sourceLabel: string; href: string; linkLabel: string };
  qrImageUrl: string;
  addressLabel: string;
};

export function personalDisplayName(d: PersonalPageData): { name: string; reading?: string } {
  const dn = d.displayName;
  if (dn?.kind === "field" && dn.fieldName) return { name: dn.fieldName, reading: dn.fieldReading };
  if (dn?.kind === "handle" && dn.handleName) return { name: dn.handleName, reading: dn.handleReading };
  return { name: d.name, reading: d.reading };
}

const YAMAKI: PersonalPageData = {
  slug: "yamaki",
  published: true,
  name: "八巻 毅",
  reading: "やまき たけし",
  catchphrase: "ボタンインコとお酒とゲーム、元Vtuber",
  catchParts: [{ t: "ボタンインコとお酒とゲーム、" }, { t: "元Vtuber", nb: true }],
  faceUrl: "/assets/people/yamaki-face-v1.jpg",
  mailHref: "mailto:takeshi.yamaki@ikimon.co.jp",
  phoneHref: "tel:+819089060904",
  affiliations: [
    { name: "IKIMON株式会社", role: "代表取締役社長。NOCOSILとZUKANを作っています", roleParts: [{ t: "代表取締役社長。NOCOSILとZUKANを" }, { t: "作っています", nb: true }] },
    { name: "愛管株式会社", role: "ネイチャーポジティブ室 室長" },
    { name: "はままつネイチャークラブ" },
    { name: "浜松クリケットクラブ", role: "日本人コーチ" },
  ],
  profile: [
    { label: "仕事", value: "0→1＆1→10" },
    { label: "経歴", value: "WEBメディアで事業立ち上げと売却を経験", valueParts: [{ t: "WEBメディアで事業立ち上げと" }, { t: "売却を経験", nb: true }] },
    { label: "受賞", value: "静岡県SDGsビジネスアワード2023 奨励賞", valueParts: [{ t: "静岡県SDGsビジネスアワード2023 " }, { t: "奨励賞", nb: true }] },
    { label: "採択", stack: true, lineParts: [[{ t: "JSS（日本スタートアップ" }, { t: "セレクション", nb: true }, { t: "選出：" }, { t: "浜松チャレンジ枠", nb: true }, { t: "）" }], [{ t: "HSI（浜松スタートアップ" }, { t: "支援プログラム", nb: true }, { t: "）" }]] },
    { label: "趣味", value: "鳥、ゲーム、お酒、美味しいものを食べる", valueParts: [{ t: "鳥、ゲーム、お酒、" }, { t: "美味しいものを食べる", nb: true }] },
    { label: "特技", value: "タッチタイピング（全国上位1〜2%）", valueParts: [{ t: "タッチタイピング（" }, { t: "全国上位1〜2%", nb: true }, { t: "）" }] },
    { label: "クリケット", value: "U-19日本代表。学生選手権日本2位、キャプテン。全国大会の企画運営も", valueParts: [{ t: "U-19日本代表。学生選手権" }, { t: "日本2位", nb: true }, { t: "、" }, { t: "キャプテン", nb: true }, { t: "。全国大会の" }, { t: "企画運営", nb: true }, { t: "も" }] },
    { label: "そのほか", value: "有名ゲームの日本一を決めるイベントで、実況と解説をしたことがあります", valueParts: [{ t: "有名ゲームの日本一を決める" }, { t: "イベントで", nb: true }, { t: "、" }, { t: "実況と解説", nb: true }, { t: "をしたことがあります" }] },
  ],
  family: [{ name: "あめ", kind: "ボタンインコ", photos: [] }],
  shelves: [
    {
      name: "ボードゲーム棚",
      items: [
        { title: "バトルライン", titleParts: [{ t: "バトルライン", nb: true }], asin: "B0CJHY9LPP", category: "boardgame" },
        { title: "バトルライン 中世版", titleParts: [{ t: "バトルライン", nb: true }, { t: "中世版", nb: true }], asin: "B082XMD15S", category: "boardgame" },
        { title: "ウイングスパン", titleParts: [{ t: "ウイングスパン", nb: true }], asin: "B0BYMTNTK2", category: "boardgame" },
        { title: "カタン", titleParts: [{ t: "カタン", nb: true }], asin: "B017SB7QLO", category: "boardgame" },
        { title: "パンデミック", titleParts: [{ t: "パンデミック", nb: true }], asin: "B00DKSX2TK", category: "boardgame" },
      ],
    },
    {
      name: "アニメの棚",
      items: [{ title: "プラネテス", titleParts: [{ t: "プラネテス", nb: true }], asin: "B0021ZMHTE", category: "anime" }, { title: "葬送のフリーレン", titleParts: [{ t: "葬送の", nb: true }, { t: "フリーレン", nb: true }], asin: "B0CK8BJP9Z", category: "anime" }],
    },
  ],
  seeking: {
    title: "地球のプレゼント",
    body: "この曲をリメイクしたものを、IKIMONの社歌にしたい。音楽作成に知見のある方、探しております！",
    bodyParts: [{ t: "この曲をリメイクしたものを、" }, { t: "IKIMONの社歌", nb: true }, { t: "にしたい。音楽作成に" }, { t: "知見", nb: true }, { t: "のある方、" }, { t: "探しております！", nb: true }],
  },
  talk: {
    title: "こんな話、歓迎です",
    body: "地域の生きものや場所を、一緒に残していく話。AIを使って、日々の仕事を楽にする話。",
    bodyParts: [{ t: "地域の生きものや場所を、" }, { t: "一緒に残していく話", nb: true }, { t: "。AIを使って、" }, { t: "日々の仕事", nb: true }, { t: "を楽にする話。" }],
    peopleLabel: "お話したい人",
    people: "浜松・東海で地域の活動をしている方、自然や生きものに関わる仕事をしている方",
    peopleParts: [{ t: "浜松・東海で" }, { t: "地域の活動", nb: true }, { t: "をしている方、" }, { t: "自然や生きもの", nb: true }, { t: "に関わる仕事をしている方" }],
  },
  words: {
    quote: "「一つになる必要はない。違うまま、つながればいい。」",
    quoteParts: [{ t: "「一つになる必要はない。" }, { t: "違うまま、つながればいい", nb: true }, { t: "。」" }],
    sourceLabel: "IKIMONの代表メッセージから",
    href: "https://ikimon.co.jp/message/",
    linkLabel: "代表メッセージを読む",
  },
  qrImageUrl: "/assets/people/yamaki-qr-v1.png",
  addressLabel: "zukan.earth/people/yamaki",
};

const PAGES: Record<string, PersonalPageData> = { [YAMAKI.slug]: YAMAKI };

export function findPersonalPage(slug: string): PersonalPageData | null {
  const page = PAGES[slug];
  if (!page || !page.published) return null;
  return page;
}
