import assert from "node:assert/strict";
import test from "node:test";
import { deriveTownLabel } from "./facilityTown";

test("deriveTownLabel matches required Shizuoka address examples", () => {
  assert.equal(deriveTownLabel("静岡県浜松市中央区富塚町328"), "富塚町");
  assert.equal(deriveTownLabel("静岡県静岡市葵区追手町8番1号"), "追手町");
  assert.equal(deriveTownLabel("静岡県磐田市国府台57-1"), "国府台");
  assert.equal(deriveTownLabel("静岡県島田市金谷本町2050"), "金谷本町");
  assert.equal(deriveTownLabel("静岡県浜松市中央区東伊場一丁目5"), "東伊場");
  assert.equal(deriveTownLabel("静岡県浜松市"), null);
});

test("deriveTownLabel normalizes NFKC, handles chome markers, punctuation, and bounds", () => {
  assert.equal(deriveTownLabel("静岡県浜松市中央区富塚町３２８"), "富塚町");
  assert.equal(deriveTownLabel("静岡県静岡市葵区追手町１０－９３"), "追手町");
  assert.equal(deriveTownLabel("静岡県浜松市中央区広沢二丁目５６－１"), "広沢");
  assert.equal(deriveTownLabel("静岡県下田市六丁目４－１０"), null);
  assert.equal(deriveTownLabel("静岡県磐田市国府台・57-1"), "国府台");
  assert.equal(deriveTownLabel("静岡県磐田市国府台－57-1"), "国府台");
  assert.equal(deriveTownLabel("静岡県磐田市国府台、57-1"), "国府台");
  assert.equal(deriveTownLabel("静岡県浜松市中央区"), null);
  assert.equal(deriveTownLabel("静岡県賀茂郡河津町見高178"), null);
  assert.equal(deriveTownLabel(""), null);
  assert.equal(deriveTownLabel("京都府京都市左京区聖護院川原町54"), "聖護院川原町");
  assert.equal(deriveTownLabel("北海道札幌市中央区北一条西13"), "北一条西");
  assert.equal(deriveTownLabel("静岡県磐田市あいうえおかきくけこさし1"), "あいうえおかきくけこさし");
  assert.equal(deriveTownLabel("静岡県磐田市あいうえおかきくけこさしす1"), null);
});
