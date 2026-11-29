import assert from "node:assert/strict";
import test from "node:test";
import { isZukanSwapEligible, ZUKAN_NAV_ROUTER_JS } from "./zukanNavRouter.js";
import { renderZukanChrome } from "./zukanShellChrome.js";

const CUR = "https://zukan.earth/ja/library";
test("eligibility table", () => {
  assert.equal(isZukanSwapEligible("/ja/library", CUR), true);
  assert.equal(isZukanSwapEligible("/ja/community/events", CUR), true);
  assert.equal(isZukanSwapEligible("https://zukan.earth/en/profile?x=1", CUR), true);
  for (const h of ["/ja/map", "/ja/record", "/ja/login", "/ja/logout", "/api/x", "/__journey/x", "https://example.com/ja/library", "/ja/a.jpg", "/ja/library#top", "/other", "mailto:a@b.c"]) {
    assert.equal(isZukanSwapEligible(h, CUR), false, h);
  }
  assert.equal(isZukanSwapEligible("/ja/profile", CUR, { target: "_blank" }), false);
  assert.equal(isZukanSwapEligible("/ja/profile", CUR, { download: true }), false);
  assert.equal(isZukanSwapEligible("/ja/profile", CUR, { dataNoSwap: true }), false);
  assert.equal(isZukanSwapEligible("/ja/profile#x", CUR), true);
});

test("router emitted once with nonce, only when authenticated", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, nonce: "abc", pathname: "/ja/library" });
  assert.equal((c.bottomNavHtml.match(/<script data-zk-nav-router/g) ?? []).length, 1);
  assert.ok(c.bottomNavHtml.includes('<script data-zk-nav-router nonce="abc">'));
  const anon = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: false, nonce: "abc", pathname: "/ja/library" });
  assert.ok(!anon.bottomNavHtml.includes("data-zk-nav-router"));
});

test("router js parses and has no keepNames artifacts", () => {
  assert.doesNotThrow(() => new Function(ZUKAN_NAV_ROUTER_JS));
  assert.ok(!ZUKAN_NAV_ROUTER_JS.includes("__name"));
  assert.ok(!ZUKAN_NAV_ROUTER_JS.includes("__ELIG__"));
});
