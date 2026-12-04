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
