import assert from "node:assert/strict";
import test from "node:test";
import { APP_EXPERIENCE_LAYOUT_STYLES, ZUKAN_DESIGN_FOUNDATION_STYLES, isAppExperiencePath, renderAppExperienceHeader, renderAppExperienceNavigation } from "./appExperience.js";

const styles = APP_EXPERIENCE_LAYOUT_STYLES;

test("guest composition is state-scoped and collapses to one column", () => {
  assert.match(styles, /\.home-state-view\.is-guest\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.home-state-view\.is-guest\{grid-template-columns:1fr/);
  assert.match(styles, /\.home-guest-hero:has\(\[data-home-empty-proof\]\)/);
  assert.match(styles, /\.home-guest-proof\.is-empty\{[^}]*aspect-ratio:auto/);
  assert.match(styles, /\[hidden\]\{display:none!important\}/);
});

test("guest controls reuse canonical shape and touch targets", () => {
  assert.match(styles, /\.home-state-view\.is-guest :is\(\.home-primary-button,\.home-secondary-button\)\{[^}]*min-height:48px[^}]*border-radius:var\(--zukan-radius-control\)/);
  assert.match(styles, /\.home-state-view\.is-guest \.home-secondary-link\{[^}]*min-height:44px/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /--zukan-radius-control:4px/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /:focus-visible/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /prefers-reduced-motion:reduce/);
});

test("visited links stay on the palette green in both themes", () => {
  assert.ok(!ZUKAN_DESIGN_FOUNDATION_STYLES.includes("#663399"), "no off-palette purple anywhere in the foundation styles");
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /--zukan-link:#143f2e;\s*\n\s*--zukan-link-visited:#143f2e;/);
});

test("capture navigation uses its dedicated deep-green action with white text", () => {
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /--zukan-action-primary:#143f2e/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /--zukan-action-capture:#143f2e/);
  assert.match(styles, /\.zukan-app-nav a\.is-capture\{background:var\(--zukan-action-capture\);color:#fff\}/);
  assert.match(styles, /\.zukan-app-nav a\.is-capture:hover\{background:var\(--zukan-action-capture-hover\)\}/);
  assert.match(styles, /\.zukan-app-nav a\.is-capture:active\{background:var\(--zukan-action-capture-active\)\}/);
});

test("guest Home capture action uses the capture color while the secondary action stays neutral", () => {
  assert.match(styles, /\.home-state-view\.is-guest \.home-primary-button\{background:var\(--zukan-action-capture\);color:#fff\}/);
  assert.match(styles, /\.home-state-view\.is-guest \.home-primary-button:hover\{background:var\(--zukan-action-capture-hover\)\}/);
  assert.match(styles, /\.home-state-view\.is-guest \.home-secondary-button\{[^}]*background:var\(--zukan-surface-base\)/);
});

test("dark semantic roles are explicit opt-in and preserve readable focus treatment", () => {
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /:root\[data-zukan-theme="dark"\]\{[\s\S]*?--zukan-text-primary:#f2f8f3;[\s\S]*?--zukan-surface-base:#111a14;[\s\S]*?--zukan-status-error:#ff8b82;[\s\S]*?--zukan-focus-outline:#66e6f2/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /\[data-zukan-theme="dark"\] :is\(\.zukan-app-brand img,\.brand-lockup-img\)\{content:url\("\/assets\/brand\/zukan-lockup-dark\.svg"\)\}/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /\[data-zukan-theme="dark"\] :is\(\.site-header,\.zukan-app-header\)\{background:var\(--zukan-surface-base\)!important\}/);
  assert.doesNotMatch(ZUKAN_DESIGN_FOUNDATION_STYLES, /prefers-color-scheme:\s*dark/);
});

test("app header uses the outlined brand lockup at its compact shell size", () => {
  assert.match(renderAppExperienceHeader("ja", 0), /zukan-lockup\.svg" alt="" width="132" height="32"/);
});

test("member thumbnails and navigation breakpoint are not redesigned", () => {
  assert.match(styles, /\.home-recent-card \.home-card-media\{aspect-ratio:4\/3(?:;|\})/);
  assert.match(styles, /\.home-recent-card \.home-card-media\{aspect-ratio:1\}/);
  assert.match(styles, /@media\(min-width:1161px\)/);
  assert.match(styles, /@media\(max-width:1160px\)/);
  assert.doesNotMatch(styles, /MutationObserver|requestAnimationFrame|@import|animation-name/);
});

for (const language of ["ja", "en", "es", "pt-br"]) {
  test(`${language} navigation keeps the same five destinations and member scope`, () => {
    for (const placement of ["header", "bottom"] as const) {
      const guest = renderAppExperienceNavigation(language, 0, placement, false);
      const member = renderAppExperienceNavigation(language, 0, placement, true);
      assert.equal((guest.match(/<a /g) ?? []).length, 5);
      assert.equal((guest.match(/aria-current="page"/g) ?? []).length, 1);
      assert.ok(guest.includes(`/${language}/`));
      assert.ok(member.includes(`/${language}/library`));
      assert.ok(member.includes(`/${language}/regions`));
      assert.ok(!member.includes(`/${language}/profile`));
      assert.ok(guest.includes(`/${language}/map?tab=places`));
      assert.ok(guest.includes(`/${language}/community/events`));
      assert.ok(guest.includes(`/${language}/record`));
      const order = [...guest.matchAll(/\shref="([^"]+)"/g)].map((match) => match[1]);
      assert.equal(order[placement === "header" ? 4 : 2], `/${language}/record`);
    }
    assert.ok(renderAppExperienceHeader(language, 0, false, "main-content").includes('href="#main-content"'));
  });
}

test("route admission and fallback language stay bounded", () => {
  for (const path of ["/", "/ja/records?view=public", "/map?tab=places", "/community/events", "/profile"]) assert.equal(isAppExperiencePath(path), true);
  for (const path of ["/records-external", "/admin", "/other"]) assert.equal(isAppExperiencePath(path), false);
  assert.ok(renderAppExperienceNavigation("unknown", 0, "bottom").includes('href="/ja/"'));
});

test("shared top bar renders no language switch across locales", () => {
  for (const language of ["ja", "en", "es", "pt-br"]) {
    const header = renderAppExperienceHeader(language, 0, false, "main-content", { currentPath: `/${language}/records?view=public` });
    assert.doesNotMatch(header, /lang-switch/);
  }
});

test("shared top bar shows localized login action when signed out and profile action when signed in", () => {
  const expectedLogin: Record<string, string> = {
    ja: "ログイン",
    en: "Sign in",
    es: "Iniciar sesión",
    "pt-br": "Entrar",
  };
  for (const language of ["ja", "en", "es", "pt-br"]) {
    const guestHeader = renderAppExperienceHeader(language, 4, false, "main-content", { currentPath: `/${language}/community/events` });
    assert.ok(guestHeader.includes(`href="/${language}/login?redirect=`));
    assert.ok(guestHeader.includes(`>${expectedLogin[language]}</a>`));
    assert.doesNotMatch(guestHeader, /zukan-app-account" href="[^"]*\/profile"/);

    const memberHeader = renderAppExperienceHeader(language, 4, true, "main-content", { currentPath: `/${language}/community/events` });
    assert.ok(memberHeader.includes(`href="/${language}/profile"`));
    assert.doesNotMatch(memberHeader, /site-login-link/);
  }
});

test("hidden status and alert regions stay hidden under the design foundation", () => {
  assert.ok(ZUKAN_DESIGN_FOUNDATION_STYLES.includes(":is([role=status],[role=alert],[data-zukan-ui-state])[hidden]{display:none}"));
});

test("empty status/alert regions are hidden so no empty accent bar shows under forms", () => {
  assert.ok(ZUKAN_DESIGN_FOUNDATION_STYLES.includes(":is([role=status],[role=alert],[data-zukan-ui-state]):empty{display:none}"));
});
