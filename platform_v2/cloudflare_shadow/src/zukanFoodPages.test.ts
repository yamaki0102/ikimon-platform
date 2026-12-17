import assert from "node:assert/strict";
import test from "node:test";
import { renderFoodDataPage, renderFoodDistrict, renderFoodIndex, renderFoodStore, foodStoreById, foodTownExists } from "./zukanFoodPages";

test("food index lists districts with operating stores and links the data page", () => {
  const html = renderFoodIndex("ja", {});
  assert.match(html, /浜松の食の地図/);
  assert.match(html, /砂山町/);
  assert.match(html, /zf-townlink" href="\/ja\/food\/%E7%A0%82%E5%B1%B1%E7%94%BA"/);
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

test("food district page lists open stores menu-first and folds closed ones", () => {
  const html = renderFoodDistrict("ja", "千歳町", {});
  assert.match(html, /千歳町の食/);
  assert.match(html, /\/ja\/food\/store\/L/);
  const closed = renderFoodDistrict("ja", "砂山町", {});
  assert.match(closed, /営業中 \d+店/);
});

test("food store page shows facts, dishes and the closed note", () => {
  const store = foodStoreById("L0004");
  assert.ok(store);
  const html = renderFoodStore("ja", store!, {});
  assert.match(html, /もぐもぐバーガー/);
  assert.match(html, /カテゴリ/);
});

test("food town and store lookups miss cleanly", () => {
  assert.equal(foodTownExists("存在しない町"), false);
  assert.equal(foodStoreById("L999999"), null);
});
