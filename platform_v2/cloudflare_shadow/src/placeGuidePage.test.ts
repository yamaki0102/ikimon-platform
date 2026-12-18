import assert from "node:assert/strict";
import test from "node:test";
import { renderPlaceGuidePage } from "./placeGuidePage";
import type { PublicGuideSpot } from "./placeGuideSpots";

const spot = (spotNo: number, visibility: "A" | "B", extra: Partial<PublicGuideSpot> = {}): PublicGuideSpot => ({
  spotId: `spot_${spotNo}`,
  spotNo,
  name: `スポット${spotNo}`,
  body: `本文${spotNo}`,
  lat: visibility === "A" ? 34.8135 + spotNo * 0.0001 : null,
  lng: visibility === "A" ? 137.733 + spotNo * 0.0001 : null,
  visibility,
  basis: "owner_statement",
  photos: [{ photoId: `gphoto_${spotNo}`, url: `/media/guide/gphoto_${spotNo}` }],
  ...extra,
});

const spots: PublicGuideSpot[] = [
  spot(30, "A", { name: "「連理の木の下で」の門" }),
  spot(29, "A", { name: "木のトンネルと、連理の木の下の直売所" }),
  spot(37, "A", { name: "連理の木（レンリボク）", basis: "owner_statement" }),
  spot(31, "A", { name: "廃材で作った馬車のオブジェ" }),
  spot(40, "A", { name: "パティスリー連理（ル・パティスリー・レンリ）", basis: "verified" }),
  spot(14, "B", { name: "コンポスト" }),
  spot(15, "B", { name: "菌床の山と、カブトムシの幼虫" }),
  spot(16, "B", { name: "ブルーベリーのポット栽培エリア" }),
  spot(35, "B", { name: "水のエリア（ビオトープ）" }),
  spot(20, "B", { name: "芝生エリアに来る野鳥（観察記録）" }),
  spot(21, "A", { name: "木の椅子・ベンチ" }),
];

const base = { placeId: "plc_test", placeName: "連理の木の下で", spots, officialUrl: "https://lenrinokinoshitade.com/" };

test("toc guide renders route in fixed order with numbers, then reading section", () => {
  const html = renderPlaceGuidePage({ ...base, version: "toc" });
  const order = [30, 29, 37, 31, 40].map((n) => html.indexOf(spots.find((s) => s.spotNo === n)!.name));
  for (let i = 1; i < order.length; i++) assert.ok(order[i]! > order[i - 1]!, `route order at ${i}`);
  assert.ok(html.includes("歩く順路"));
  // 見取り図は模式図（座標プロットではない）：注記と目印が出る
  assert.ok(html.includes("見取り図です（距離は実際と異なります）"));
  assert.ok(html.includes("駐車場"));
  assert.ok(html.includes("レストラン連理"));
  assert.ok(html.includes("読む図鑑"));
  assert.ok(html.indexOf("読む図鑑") > order[order.length - 1]!);
  // 第1弾の選定外のAスポットは出ない
  assert.ok(!html.includes("木の椅子・ベンチ"));
});

test("toc guide shows practical info, basis labels and official link; no volatile hours", () => {
  const html = renderPlaceGuidePage({ ...base, version: "toc" });
  assert.ok(html.includes("EV充電"));
  assert.ok(html.includes("駐車場"));
  // 根拠区分は内部管理用で、公開画面には出さない（2026-12-18 本人指示）
  assert.ok(!html.includes("根拠："));
  assert.ok(html.includes("https://lenrinokinoshitade.com/"));
  assert.ok(!html.includes("営業時間は"));
});

test("reading items never expose coordinates", () => {
  const html = renderPlaceGuidePage({ ...base, version: "toc" });
  assert.ok(!html.includes("34.815"));
  assert.ok(!html.includes("137.734"));
});

test("business version is a container that points to toc", () => {
  const html = renderPlaceGuidePage({ ...base, version: "business" });
  assert.ok(html.includes("準備中です"));
  assert.ok(html.includes("/ja/places/plc_test/guide"));
  assert.ok(!html.includes("歩く順路"));
});

test("guide href builder", async () => {
  const { placeGuideHref } = await import("./placeGuidePage");
  assert.equal(placeGuideHref("plc_x"), "/ja/places/plc_x/guide");
  assert.equal(placeGuideHref("plc_x", "education"), "/ja/places/plc_x/guide/education");
});
