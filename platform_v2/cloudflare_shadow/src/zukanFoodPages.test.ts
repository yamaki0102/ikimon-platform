import assert from "node:assert/strict";
import test from "node:test";
import { renderFoodDataPage, renderFoodIndex } from "./zukanFoodPages";

test("food index lists districts with operating stores and links the data page", () => {
  const html = renderFoodIndex("ja", {});
  assert.match(html, /浜松の食の地図/);
  assert.match(html, /砂山町/);
  assert.match(html, /\/ja\/food\/data/);
  assert.doesNotMatch(html, /特定できず/);
});

test("food data page carries the Shizuoka credit, license and downloads", () => {
  const html = renderFoodDataPage("ja", {});
  assert.match(html, /新規食品衛生台帳（2024年1月〜）、静岡県/);
  assert.match(html, /hamamatsu-restaurant-menu-20261210\.csv/);
  assert.match(html, /hamamatsu-restaurant-menu-20261210\.json/);
  assert.match(html, /hamamatsu-restaurant-districts-20261210\.csv/);
  assert.match(html, /浜松市飲食店メニューデータ、ZUKAN/);
});
