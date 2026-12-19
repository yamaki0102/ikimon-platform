import assert from "node:assert/strict";
import test from "node:test";
import { renderZukanFeedbackUi } from "./zukanFeedbackUi";

test("feedback ui renders the pill, the sheet and the four categories for a member", () => {
  const html = renderZukanFeedbackUi({ lang: "ja", authenticated: true, nonce: "n-1" });
  assert.ok(html.includes("報告・要望"));
  assert.ok(html.includes("報告・要望を送る"));
  assert.ok(html.includes("いまのページ（自動で付きます）"));
  for (const cat of ["bug", "improvement", "question", "other"]) {
    assert.ok(html.includes(`data-fb-cat="${cat}"`), cat);
  }
  assert.ok(html.includes("短くて大丈夫です"));
  assert.ok(!html.includes('class="zt-fb-email"'), "members do not see the email field");
  assert.ok(html.includes('nonce="n-1"'));
  assert.ok(html.includes("/api/v1/contact/proof"));
  assert.ok(html.includes("/api/v1/contact/submit"));
  assert.ok(html.includes("送りました"));
});

test("feedback ui shows the optional email field to guests and localises to English", () => {
  const html = renderZukanFeedbackUi({ lang: "en", authenticated: false });
  assert.ok(html.includes('class="zt-fb-email"'));
  assert.ok(html.includes("Report / Request"));
  assert.ok(html.includes("This page (attached automatically)"));
});

test("unit 2: the sheet carries the photo control, the 10MB note and the attach flow", () => {
  const html = renderZukanFeedbackUi({ lang: "ja", authenticated: false });
  assert.match(html, /data-fb-photo/);
  assert.match(html, /写真を付ける/);
  assert.match(html, /写真は1枚まで（10MBまで）/);
  assert.match(html, /data-fb-photo-name/);
  assert.match(html, /data-fb-photo-clear/);
  assert.match(html, /\/attachment/);
  assert.match(html, /報告は送りました。写真は付けられませんでした。/);
});

test("map variant lifts the pill above the map control column on wide screens only", () => {
  const mapHtml = renderZukanFeedbackUi({ lang: "ja", authenticated: true, variant: "map" });
  assert.ok(mapHtml.includes('class="zt-fb-pill zt-fb-pill--map"'));
  assert.match(mapHtml, /@media \(min-width:960px\)\{\.zt-fb-pill--map\{right:18px;bottom:176px\}\}/);
  const plainHtml = renderZukanFeedbackUi({ lang: "ja", authenticated: true });
  assert.ok(plainHtml.includes('class="zt-fb-pill"'));
  assert.ok(!plainHtml.includes("zt-fb-pill--map"), "non-map pages stay byte-identical: no map rule, no map class");
});

test("the pill steps aside while scrolling down and returns on scroll up, at the top and near the bottom", () => {
  const html = renderZukanFeedbackUi({ lang: "ja", authenticated: true });
  assert.match(html, /\.zt-fb-pill\.is-away\{transform:translateY\(160%\);opacity:0;pointer-events:none\}/);
  assert.match(html, /prefers-reduced-motion:reduce/);
  assert.ok(html.includes('pill.classList.add("is-away")'));
  assert.ok(html.includes('pill.classList.remove("is-away")'));
  assert.ok(html.includes("nearBottom"));
});

test("feedback form uses labels, error wiring, submit typing and re-validates fields on resend", () => {
  const html = renderZukanFeedbackUi({ lang: "ja", authenticated: false });
  assert.match(html, /<label class="zt-fb-label" for="zt-fb-msg-input">内容<\/label>/);
  assert.match(html, /<label class="zt-fb-label" for="zt-fb-email-input">返信先のメールアドレス（任意）<\/label>/);
  assert.match(html, /id="zt-fb-msg-input"[^>]*aria-describedby="zt-fb-error" aria-invalid="false"/);
  assert.match(html, /id="zt-fb-email-input"[^>]*aria-describedby="zt-fb-error" aria-invalid="false"/);
  assert.match(html, /<button type="submit" class="zt-fb-send"/);
  assert.match(html, /<p class="zt-fb-error" id="zt-fb-error" data-fb-error role="alert" hidden><\/p>/);
  assert.match(html, /showError\(T\.tooShort,"msg"\)/);
  assert.match(html, /aria-invalid/);
});
