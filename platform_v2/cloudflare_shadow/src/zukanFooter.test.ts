import assert from "node:assert/strict";
import test from "node:test";
import { renderZukanFooter } from "./zukanFooter";
import { shell } from "./invasiveMapV1";

test("public footer carries the decided guide links and the catch copy", () => {
  const ja = renderZukanFooter("ja");
  assert.match(ja, /みんなでつくる、地域の図鑑。/);
  for (const href of [
    "/ja/about",
    "/ja/guide",
    "/ja/faq",
    "/ja/impact",
    "/ja/cases",
    "/ja/for-business",
    "/ja/community/events",
    "/ja/biosecurity/inbox",
    "/ja/contact",
    "/ja/terms",
    "/ja/privacy",
  ]) {
    assert.ok(ja.includes(`href="${href}"`), href);
  }
  assert.match(ja, /zukan-symbol-v2\.svg/);
  assert.match(ja, /IKIMON株式会社/);
  const en = renderZukanFooter("en");
  assert.ok(en.includes('href="/en/about"'));
  assert.ok(en.includes('href="/en/privacy"'));
});

test("shared shell renders the footer only for anonymous public faces that opt in", () => {
  const base = {
    title: "t",
    lang: "ja" as const,
    displayName: null,
    pathname: "/ja/regions/x",
    body: "<p>b</p>",
  };
  const withFooter = shell({ ...base, authenticated: false, footer: true });
  assert.match(withFooter, /<footer class="zkf">/);
  const signedIn = shell({ ...base, authenticated: true, footer: true });
  assert.doesNotMatch(signedIn, /<footer class="zkf">/);
  const notOptedIn = shell({ ...base, authenticated: false });
  assert.doesNotMatch(notOptedIn, /<footer class="zkf">/);
});
