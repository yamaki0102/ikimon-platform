import assert from "node:assert/strict";
import test from "node:test";
import { extractHamamatsuOdpf, HAMAMATSU_ODPF_URL } from "./extractHamamatsuOdpf";

export const HEADER = ["都道府県コード又は市区町村コード", "NO", "イベント名", "開始日", "終了日", "開始時間", "終了時間", "説明", "連絡先名称", "連絡先電話番号", "主催者", "場所名称", "住所", "緯度", "経度", "URL", "カテゴリー", "参加申込方法"];
const row = (no: string, title: string, start: string, end: string, st: string, cat: string, lat = "34.84", lng = "137.73", url = "https://ex.jp/a") =>
  ["221309", no, title, start, end, st, "", "説明本文", "秘密課", "(053)428-5211", end ? "" : "主催X", "会場A", "浜松市浜名区都田町1", lat, lng, url, cat, "電話で申込"];
export const SAMPLE = [
  HEADER,
  row("1", "通常", "2026-12-26", "", "", "イベント"),
  row("2", "曜日付き", "2027-2-24(水曜日)", "2027-2-25(木曜日)", "", "講座・教室"),
  row("3", "相談", "2026-12-26", "", "", "そうだん"),
  row("4", "緯度なし", "2026-12-27", "", "", "おんがく", "", ""),
  row("5", "時間あり", "2026-12-28", "", "10:00", "スポーツ", "34.8", "137.7", ""),
  row("6", "過去", "2026-11-01", "", "", "イベント"),
];

test("hamamatsu odpf extraction", async () => {
  const facts = await extractHamamatsuOdpf("﻿" + JSON.stringify(SAMPLE), "E1", "2026-11-28T00:00:00.000Z");
  assert.deepEqual(facts.map(f => f.external_ref), ["1", "2", "4", "5"]);
  assert.equal(facts[0]!.starts_at, "2026-12-26");
  assert.equal(facts[0]!.all_day, true);
  assert.equal(facts[0]!.organizer_name, "主催X");
  assert.equal(facts[1]!.starts_at, "2027-02-24");
  assert.equal(facts[1]!.ends_at, "2027-02-25");
  assert.equal(facts[2]!.lat, null);
  assert.equal(facts[2]!.lng, null);
  assert.equal(facts[3]!.starts_at, "2026-12-28T10:00:00+09:00");
  assert.equal(facts[3]!.all_day, false);
  assert.equal(facts[3]!.url, HAMAMATSU_ODPF_URL);
  assert.equal(facts[0]!.url, "https://ex.jp/a");
  const dump = JSON.stringify(facts);
  for (const s of ["説明本文", "秘密課", "428-5211", "電話で申込"]) assert.ok(!dump.includes(s));
  assert.deepEqual(await extractHamamatsuOdpf("not json", "E1", "2026-11-28T00:00:00.000Z"), []);
});

test("hamamatsu odpf B1 extracts extended structured facts without copying description, contacts, or full application text", async () => {
  const header = [
    ...HEADER,
    "料金(基本)",
    "料金(詳細)",
    "参加申込終了日",
    "定員",
    "アクセス方法",
  ];
  const data = [
    header,
    [
      "221309", "10", "親子自然教室", "2026-12-26", "", "10:00", "12:00",
      "説明本文は転載禁止です", "秘密担当課", "053-000-0000", "環境学習課",
      "浜松科学館", "浜松市中央区", "34.70", "137.73", "https://ex.jp/10", "こそだて",
      "申込不要・当日会場へ直接お越しください",
      "0円", "", "2026-12-20", "30名（先着順・要保護者同伴）", "JR浜松駅からバス15分",
    ],
    [
      "221309", "11", "野鳥観察ウォーク", "2026-12-27", "", "09:00", "",
      "説明本文2", "別担当課", "053-111-1111", "公園協会",
      "浜松城公園", "浜松市中央区", "34.71", "137.72", "https://ex.jp/11", "かんきょう",
      "往復はがきで要申込（必着）",
      "500円", "未就学児無料", "", "先着 20人", "",
    ],
    [
      "221309", "12", "料金空欄の催し", "2026-12-28", "", "", "",
      "説明本文3", "空欄課", "053-222-2222", "主催Z",
      "市民会館ホール", "浜松市中央区", "34.72", "137.74", "https://ex.jp/12", "イベント",
      "",
      "", "一般無料", "", "100名", "",
    ],
    [
      "221309", "13", "完全に空欄", "2026-12-29", "", "", "",
      "", "", "", "主催W",
      "屋外広場", "浜松市中央区", "34.73", "137.75", "https://ex.jp/13", "イベント",
      "",
      "", "", "", "", "",
    ],
  ];
  const facts = await extractHamamatsuOdpf(JSON.stringify(data), "E1", "2026-11-28T00:00:00.000Z");
  assert.equal(facts.length, 4);

  assert.equal(facts[0]!.fee_basic, "0円");
  assert.equal(facts[0]!.fee_free, true);
  assert.equal(facts[0]!.apply_required, false);
  assert.equal(facts[0]!.apply_deadline, "2026-12-20");
  assert.equal(facts[0]!.capacity_text, "30名（先着順）");
  assert.equal(facts[0]!.kids, true);
  assert.equal(facts[0]!.access_text, "JR浜松駅からバス15分");
  assert.equal(facts[0]!.indoor, true);
  assert.equal(facts[0]!.quote, undefined);

  assert.equal(facts[1]!.fee_basic, "500円");
  assert.equal(facts[1]!.fee_free, false);
  assert.equal(facts[1]!.apply_required, true);
  assert.equal(facts[1]!.capacity_text, "20人（先着順）");
  assert.equal(facts[1]!.kids, false);
  assert.equal(facts[1]!.access_text, null);
  assert.equal(facts[1]!.indoor, null);

  assert.equal(facts[2]!.fee_basic, null);
  assert.equal(facts[2]!.fee_free, true);
  assert.equal(facts[2]!.apply_required, null);
  assert.equal(facts[2]!.capacity_text, "100名");
  assert.equal(facts[2]!.indoor, true);

  assert.equal(facts[3]!.fee_basic, null);
  assert.equal(facts[3]!.fee_free, null);
  assert.equal(facts[3]!.apply_required, null);
  assert.equal(facts[3]!.capacity_text, null);

  const dump = JSON.stringify(facts);
  for (const s of [
    "説明本文は転載禁止です",
    "説明本文2",
    "秘密担当課",
    "053-000-0000",
    "当日会場へ直接お越しください",
    "往復はがきで要申込",
    "要保護者同伴",
  ]) {
    assert.ok(!dump.includes(s), `must not retain raw text: ${s}`);
  }
});

test("extractHamamatsuOdpf treats 料金(詳細)='0' or '0円' as fee_free=true when 料金(基本) is blank and stamps extract_v", async () => {
  const data = [
    ["NO", "イベント名", "開始日", "終了日", "開始時間", "終了時間", "場所名称", "住所", "緯度", "経度", "URL", "カテゴリー", "参加申込方法", "料金(基本)", "料金(詳細)"],
    ["50", "自然観察会", "2026/12/20(日)", "", "", "", "佐鳴湖公園", "浜松市", "34.7", "137.7", "https://ex.jp/50", "かんきょう", "申込不要", "", "0"],
    ["51", "星空案内", "2026/12/21(月)", "", "", "", "浜松科学館", "浜松市", "34.7", "137.7", "https://ex.jp/51", "こそだて", "申込必要", "", "0円"],
  ];
  const facts = await extractHamamatsuOdpf(JSON.stringify(data), "E1", "2026-11-28T00:00:00.000Z");
  assert.equal(facts.length, 2);
  assert.equal(facts[0]!.fee_free, true);
  assert.equal(facts[0]!.apply_required, false);
  assert.equal(facts[0]!.extract_v, 2);
  assert.equal(facts[1]!.fee_free, true);
  assert.equal(facts[1]!.kids, true);
});
