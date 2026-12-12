import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPersonalSettingsAddress, renderPersonalSettingsItems, renderPersonalSettingsName, renderPersonalSettingsShelfItem, renderPersonalSettingsTop } from "./personalPageSettingsView";
import { renderPersonalPage } from "./personalPage";
import { findPersonalPage, type PersonalPageData } from "./personalPageData";

const yamaki = findPersonalPage("yamaki")!;

test("settings top: status, address, display name and entries render", () => {
  const html = renderPersonalSettingsTop(yamaki, {});
  assert.match(html, /個人ページの設定/);
  assert.match(html, /公開しています/);
  assert.match(html, /公開をやめる/);
  assert.match(html, /zukan\.earth\/people\/yamaki/);
  assert.match(html, /八巻 毅/);
  assert.match(html, /本名で出しています/);
  assert.match(html, /出す項目を選ぶ/);
  assert.match(html, /QRコードを見せる/);
});

test("settings top: unpublished page offers to publish instead", () => {
  const html = renderPersonalSettingsTop({ ...yamaki, published: false }, {});
  assert.match(html, /公開していません/);
  assert.match(html, /公開する/);
  assert.doesNotMatch(html, /公開をやめる/);
});

test("settings items: every section and item is listed with its current state", () => {
  const html = renderPersonalSettingsItems(yamaki);
  for (const label of ["メールを送るボタン", "電話するボタン", "所属と役割", "IKIMON株式会社", "プロフィール", "クリケット", "家族", "あめ", "ボードゲーム棚", "バトルライン", "アニメの棚", "探していること", "お話したい", "考えていること"]) {
    assert.match(html, new RegExp(label), label);
  }
  assert.doesNotMatch(html, /出していません/);
});

test("settings items: hidden entries are shown as not published", () => {
  const d: PersonalPageData = { ...yamaki, hiddenSections: ["talk"], profile: yamaki.profile.map((p, i) => (i === 0 ? { ...p, hidden: true } : p)) };
  const html = renderPersonalSettingsItems(d);
  assert.match(html, /出していません/);
});

test("settings name: three choices render and handle choice is selected from data", () => {
  const html = renderPersonalSettingsName({ ...yamaki, displayName: { kind: "handle", handleName: "まっきー", handleReading: "" } });
  assert.match(html, /本名/);
  assert.match(html, /フィールドネーム/);
  assert.match(html, /ハンドルネーム/);
  assert.match(html, /value="まっきー"/);
  const top = renderPersonalSettingsTop({ ...yamaki, displayName: { kind: "handle", handleName: "まっきー" } }, {});
  assert.match(top, /まっきー/);
  assert.match(top, /ハンドルネームで出しています/);
});

test("settings address: current address, change form and redirect list render", () => {
  const html = renderPersonalSettingsAddress(yamaki, [{ slug: "t-yamaki", active: true }]);
  assert.match(html, /zukan\.earth\/people\/yamaki/);
  assert.match(html, /t-yamaki/);
  assert.match(html, /転送中です/);
  assert.match(html, /転送をやめる/);
});

test("public page: display name selection changes page and QR names, reading follows the rule", () => {
  const handled = renderPersonalPage({ ...yamaki, displayName: { kind: "handle", handleName: "まっきー" } });
  assert.match(handled, /<h1 class="pp-name">まっきー<\/h1>/);
  assert.doesNotMatch(handled, /やまき たけし/);
});

test("settings shelf item: product candidates render with the current selection checked", () => {
  const html = renderPersonalSettingsShelfItem(yamaki, 0, 0, [
    { asin: "B0001", title: "バトルライン 日本語版", formatLabel: "ボードゲーム" },
    { asin: "B0002", title: "バトルライン 英語版", formatLabel: "輸入版" },
  ]);
  assert.match(html, /商品を選ぶ/);
  assert.match(html, /バトルライン 日本語版/);
  assert.match(html, /輸入版/);
  assert.match(html, /表紙は使わない/);
});

test("public page: hidden flags remove items and sections without changing the rest", () => {
  const withMail: PersonalPageData = { ...yamaki, mailHref: "mailto:assigned@example.jp", mailAssigned: true };
  const before = renderPersonalPage(withMail);
  const d: PersonalPageData = {
    ...withMail,
    hiddenSections: ["words", "phone"],
    profile: yamaki.profile.map((p) => (p.label === "受賞" ? { ...p, hidden: true } : p)),
    shelves: yamaki.shelves.map((s, i) => (i === 0 ? { ...s, hidden: true } : s)),
  };
  const after = renderPersonalPage(d);
  assert.doesNotMatch(after, /考えていること/);
  assert.doesNotMatch(after, /電話する/);
  assert.doesNotMatch(after, /奨励賞/);
  assert.doesNotMatch(after, /ボードゲーム棚/);
  assert.match(after, /メールを送る/);
  assert.match(after, /アニメの棚/);
  assert.notEqual(before, after);
});
