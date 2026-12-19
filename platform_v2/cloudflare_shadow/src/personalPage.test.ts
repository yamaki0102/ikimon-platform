import { test } from "node:test";
import assert from "node:assert/strict";
import { personalTrailingSlashRedirect, renderPersonalNotPublicPage, renderPersonalPage, renderPersonalQrPage } from "./personalPage";
import { findPersonalPage, type PersonalPageData } from "./personalPageData";

const base: PersonalPageData = {
  slug: "sample",
  published: true,
  name: "山田 花",
  reading: "やまだ はな",
  catchphrase: "山と川が好きです",
  faceUrl: "/assets/people/sample-face.jpg",
  affiliations: [{ name: "株式会社サンプル", role: "代表" }, { name: "山の会" }],
  profile: [{ label: "仕事", value: "ガイド" }],
  family: [{ name: "もも", kind: "柴犬", photos: [] }],
  shelves: [{ name: "本棚", items: [{ title: "山の本" }] }],
  qrImageUrl: "/assets/people/sample-qr.png",
  addressLabel: "zukan.earth/people/sample",
};

test("personal page: chosen sections render, unchosen sections stay absent", () => {
  const html = renderPersonalPage(base);
  assert.match(html, /山田 花/);
  assert.match(html, /やまだ はな/);
  assert.match(html, /所属と役割/);
  assert.match(html, /株式会社サンプル/);
  assert.match(html, /プロフィール/);
  assert.match(html, /家族/);
  assert.match(html, /もも/);
  assert.match(html, /本棚/);
  assert.match(html, /山の本/);
  assert.doesNotMatch(html, /探していること/);
  assert.doesNotMatch(html, /お話したい/);
  assert.doesNotMatch(html, /考えていること/);
  assert.doesNotMatch(html, /メールを送る/);
  assert.doesNotMatch(html, /電話する/);
});

test("personal page: affiliation without a role renders the name only, without a chevron", () => {
  const html = renderPersonalPage(base);
  assert.match(html, /<div class="pp-prow"><div class="pt">山の会<\/div><\/div>/);
});

test("personal page: contacts render only the chosen channels", () => {
  const html = renderPersonalPage({ ...base, mailHref: "mailto:a@example.jp", mailAssigned: true });
  assert.match(html, /メールを送る/);
  assert.doesNotMatch(html, /電話する/);
});

test("personal page: a real mail address in the document never reaches the public output", () => {
  const withReal = { ...base, mailHref: "mailto:real@example.jp" };
  const html = renderPersonalPage(withReal);
  assert.doesNotMatch(html, /メールを送る/);
  assert.doesNotMatch(html, /mailto:/);
  assert.doesNotMatch(html, /real@example\.jp/);
  const qr = renderPersonalQrPage(withReal);
  assert.doesNotMatch(qr, /メールを送る/);
  assert.doesNotMatch(qr, /mailto:/);
  assert.doesNotMatch(qr, /real@example\.jp/);
});

test("personal page: a phone number in the document never reaches the public output", () => {
  const html = renderPersonalPage({ ...base, phoneHref: "tel:+819000000000" });
  assert.doesNotMatch(html, /電話する/);
  assert.doesNotMatch(html, /tel:/);
  assert.doesNotMatch(html, /\+819000000000/);
  const qr = renderPersonalQrPage({ ...base, phoneHref: "tel:+819000000000" });
  assert.doesNotMatch(qr, /tel:/);
  assert.doesNotMatch(qr, /\+819000000000/);
});

test("personal page: a pet without photos renders name and kind only", () => {
  const html = renderPersonalPage(base);
  assert.doesNotMatch(html, /<div class="pp-petphotos">/);
  assert.match(html, /柴犬/);
});

test("personal page: shelf covers fall back to title tiles without invented art", () => {
  const html = renderPersonalPage(base);
  assert.match(html, /<div class="ct">山の本<\/div>/);
});

test("personal page: values are escaped", () => {
  const html = renderPersonalPage({ ...base, name: "<b>悪</b>" });
  assert.doesNotMatch(html, /<b>悪<\/b>/);
  assert.match(html, /&lt;b&gt;悪&lt;\/b&gt;/);
});

test("personal qr page: face, qr image, address and print affordance", () => {
  const html = renderPersonalQrPage(base);
  assert.match(html, /QRコード/);
  assert.match(html, /sample-qr\.png/);
  assert.match(html, /zukan\.earth\/people\/sample/);
  assert.match(html, /画像で保存/);
  assert.match(html, /印刷する/);
  assert.doesNotMatch(html, /見本/);
});

test("personal not-public page: no personal information leaks", () => {
  const html = renderPersonalNotPublicPage();
  assert.match(html, /ページが見つかりません/);
  assert.match(html, /指定されたページは表示できません。/);
  assert.doesNotMatch(html, /山田/);
  assert.doesNotMatch(html, /sample/);
});

test("personal page data: yamaki is published, unknown slugs are not found", () => {
  const yamaki = findPersonalPage("yamaki");
  assert.ok(yamaki);
  assert.equal(yamaki.name, "八巻 毅");
  assert.equal(findPersonalPage("nobody"), null);
});

test("personal and qr pages render the handle name, not the real name, for a handle display name", () => {
  const doc: PersonalPageData = { ...base, displayName: { kind: "handle", handleName: "まっきー", handleReading: "まっきー" } };
  const page = renderPersonalPage(doc);
  assert.match(page, /まっきー/);
  assert.doesNotMatch(page, /山田 花/);
  assert.doesNotMatch(page, /やまだ はな/);
  const qr = renderPersonalQrPage(doc);
  assert.match(qr, /まっきー/);
  assert.doesNotMatch(qr, /山田 花/);
  assert.doesNotMatch(qr, /やまだ はな/);
});

test("personalTrailingSlashRedirect: 末尾スラッシュを正規URLへ寄せる", () => {
  assert.equal(personalTrailingSlashRedirect("/people/yamaki/", ""), "/people/yamaki");
  assert.equal(personalTrailingSlashRedirect("/people/yamaki/qr/", ""), "/people/yamaki/qr");
  assert.equal(personalTrailingSlashRedirect("/people/yamaki/settings/", ""), "/people/yamaki/settings");
  assert.equal(personalTrailingSlashRedirect("/people/yamaki/", "?saved=1"), "/people/yamaki?saved=1");
  assert.equal(personalTrailingSlashRedirect("/people/yamaki", ""), null);
  assert.equal(personalTrailingSlashRedirect("/people/", ""), null);
  assert.equal(personalTrailingSlashRedirect("/ja/library/", ""), null);
});
