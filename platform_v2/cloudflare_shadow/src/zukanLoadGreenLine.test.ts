import assert from "node:assert/strict";
import test from "node:test";
import { isZukanSwapEligible, ZUKAN_NAV_ROUTER_JS } from "./zukanNavRouter.js";
import { renderZukanChrome } from "./zukanShellChrome.js";

test("bottom nav tabs other than record and map are swap-eligible", () => {
  for (const lang of ["ja", "en"] as const) {
    const c = renderZukanChrome({ lang, activeNav: "library", authenticated: true, nonce: "n", pathname: `/${lang}/library` });
    const hrefs = [...c.bottomNavHtml.matchAll(/<nav class="zt-bottom-nav"[\s\S]*?<\/nav>/g)][0]![0].match(/href="([^"]+)"/g)!.map((h) => h.slice(6, -1));
    assert.equal(hrefs.length, 5);
    const full = hrefs.filter((h) => !isZukanSwapEligible(h, `https://zukan.earth/${lang}/library`));
    assert.deepEqual(full, [`/${lang}/record`, `/${lang}/map`]);
  }
});

test("router never aborts a nav fetch at 4s and limits wait to 10s from click", () => {
  assert.ok(!ZUKAN_NAV_ROUTER_JS.includes("},4000)"));
  assert.ok(/function go\(u,push,y\)\{[\s\S]*?setTimeout\(function\(\)\{no\("timeout"\)\},10000\)/.test(ZUKAN_NAV_ROUTER_JS));
});

test("no full-width fixed green top bar in shell chrome", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, nonce: "n", pathname: "/ja/library" });
  const all = c.sidebarHtml + c.topbarHtml + c.bottomNavHtml;
  assert.ok(!/position:fixed;top:0[^}]*(height:[1-4]px)/.test(all));
});
