import assert from "node:assert/strict";
import test from "node:test";
import { renderZukanChrome } from "./zukanShellChrome.js";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile.js";
import { renderLibraryV2Page } from "./zukanLibraryV2.js";

const rulesOf = (h: string, nonce: string | null) => {
  const re = /<script type="speculationrules"(?: nonce="([^"]*)")?>([\s\S]*?)<\/script>/;
  const m = h.match(re);
  assert.ok(m, "speculationrules missing");
  assert.equal(m![1] ?? null, nonce);
  return JSON.parse(m![2]!);
};

test("speculationrules prerender moderate with eager prefetch fallback, excludes current page and record prerender", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, nonce: "abc", pathname: "/ja/library" });
  const rules = rulesOf(c.bottomNavHtml, "abc");
  assert.equal(rules.prerender[0].eagerness, "moderate");
  assert.deepEqual(rules.prerender[0].urls, ["/ja/community/events", "/ja/map", "/ja/profile"]);
  assert.equal(rules.prefetch[0].eagerness, "eager");
  assert.deepEqual(rules.prefetch[0].urls, ["/ja/community/events", "/ja/map", "/ja/profile", "/ja/record"]);
  const noNonce = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, pathname: "/ja/library" });
  assert.ok(rulesOf(noNonce.bottomNavHtml, null).prerender);
});

test("shell pages emit speculationrules with the CSP nonce", () => {
  const lib = renderLibraryV2Page({ lang: "ja", visits: [], authenticated: true, cspNonce: "n1" } as never);
  assert.ok(rulesOf(lib, "n1").prerender);
  for (const activeNav of ["events", "places", "profile"] as const) {
    const h = renderZukanCommonShell({ lang: "ja", title: "t", activeNav, authenticated: true, bodyHtml: "", pathname: `/ja/${activeNav}`, cspNonce: "n2" });
    assert.ok(rulesOf(h, "n2").prerender);
  }
  const plain = renderZukanCommonShell({ lang: "ja", title: "t", activeNav: "profile", authenticated: true, bodyHtml: "", pathname: "/ja/profile" });
  assert.ok(rulesOf(plain, null).prerender);
});
