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

test("timeout measured from click, 10s, fall carries reason", () => {
  const js = ZUKAN_NAV_ROUTER_JS;
  assert.ok(/function go\(u,push,y\)\{[\s\S]*?setTimeout\(function\(\)\{no\("timeout"\)\},10000\)/.test(js));
  assert.ok(!js.includes("},4000)"));
  assert.ok(js.includes("function fall(u,why)"));
  for (const r of ["timeout", "fetch_error", "no_router", "bad_type", "status"]) assert.ok(js.includes(`"${r}"`), r);
});

test("observation detail page emits router with page nonce", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(src.includes('navRouterHtml: session && !session.banned ? zukanNavRouterScriptHtml(cspNonce) : ""'));
  assert.ok(!src.includes("savedScriptHtml: `${savedContinuity.scriptHtml}${session"));
});
