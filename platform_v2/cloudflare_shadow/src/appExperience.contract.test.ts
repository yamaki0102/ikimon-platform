import { recordPageScriptAsset } from "./recordPageScriptAsset";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { observationEventPageHtml, renderCloudflareRecordHtml, renderRecordsProductSection } from "./index";
import { APP_EXPERIENCE_STYLES, ZUKAN_DESIGN_FOUNDATION_STYLES, appExperienceActiveIndex, isAppExperiencePath, renderAppExperienceNavigation } from "../../src/ui/appExperience";

test("shared design foundation keeps semantic visual roles and accessibility invariants", () => {
  for (const token of [
    "--zukan-action-primary:#143f2e",
    "--zukan-action-capture:#143f2e",
    "--zukan-text-primary:#17251b",
    "--zukan-text-secondary:#40564a",
    "--zukan-surface-base:#ffffff",
    "--zukan-border-control:#52685a",
    "--zukan-link:#143f2e",
    "--zukan-status-error:#b42318",
    "--zukan-control-min:44px",
    "--zukan-radius-control:4px",
    "--zukan-radius-content:8px",
    "--zukan-content-max:1200px",
  ]) assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /@media\(forced-colors:active\)/);
  assert.match(ZUKAN_DESIGN_FOUNDATION_STYLES, /\[data-zukan-ui-state=permission\]/);
});

test("shared chrome preserves language and guest/member record destinations without owner controls", () => {
  for (const lang of ["ja", "en", "es", "pt-br"]) {
    for (const member of [false, true]) {
      const nav = renderAppExperienceNavigation(lang, 4, "bottom", member);
      assert.equal((nav.match(/<a /g) ?? []).length, 5);
      assert.ok(nav.includes(`href="/${lang}/${member ? "library" : ""}"`));
      assert.match(nav, new RegExp(`href="/${lang}/community/events" aria-current="page"`));
      assert.doesNotMatch(nav, /console|organizer|admin/);
    }
  }
  assert.equal(isAppExperiencePath("/ja/records?view=mine"), true);
  assert.equal(isAppExperiencePath("/ja/admin"), false);
  assert.equal(isAppExperiencePath("/ja/learn"), false);
});

test("app experience nav offers regions instead of me, profile stays on the account link", () => {
  for (const lang of ["ja", "en", "es", "pt-br"]) {
    const nav = renderAppExperienceNavigation(lang, 5, "bottom", true);
    assert.match(nav, new RegExp(`href="/${lang}/regions" aria-current="page"`));
    assert.doesNotMatch(nav, new RegExp(`href="/${lang}/profile"`));
  }
  const jaNav = renderAppExperienceNavigation("ja", -1, "bottom", true);
  assert.match(jaNav, />地域<\/span><\/a>/);
  assert.doesNotMatch(jaNav, />自分<\/span><\/a>/);
  assert.equal(appExperienceActiveIndex("/ja/regions"), 5);
  assert.equal(appExperienceActiveIndex("/ja/regions/jp/shizuoka/hamamatsu"), 5);
  assert.equal(appExperienceActiveIndex("/ja/profile"), -1);
});

test("record page location actions form a styled wrapping row", () => {
  const pageHtml = renderCloudflareRecordHtml({ userId: "fixture", displayName: "fixture" } as never, new URL("https://zukan.earth/ja/record"), "fixture");
  assert.match(pageHtml, /\.record-loc-actions\{display:flex;flex-wrap:wrap/);
  assert.match(pageHtml, /\.record-loc-actions #record-use-location\{min-height:44px/);
  assert.match(pageHtml, /\.record-loc-actions a\{white-space:nowrap\}/);
});

test("event shell navigation uses the request language and membership", async () => {
  const response = observationEventPageHtml("Join", "<h1>Join</h1>", "test", 200, "en", true);
  const html = await response.text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /href="\/en\/library"/);
  const navBlocks = html.match(/<nav\b[\s\S]*?<\/nav>/g) ?? [];
  assert.ok(navBlocks.length >= 1);
  for (const navBlock of navBlocks) {
    assert.doesNotMatch(navBlock, /\shref="\/ja\//);
  }
  assert.doesNotMatch(html, /class="lang-switch-link"/);
  assert.match(html, /body\[data-zukan-app-experience\] main\{padding-bottom:calc\(92px \+ env\(safe-area-inset-bottom,0px\)\)\}/);
});

test("signed-out event shell top bar shows localized login instead of profile link", async () => {
  const guestJa = await observationEventPageHtml("参加", "<h1>参加</h1>", "test", 200, "ja", false).text();
  assert.match(guestJa, /class="ik-ui-action zukan-app-account home-header-login site-login-link" href="\/ja\/login\?redirect=[^"]*">ログイン<\/a>/);
  assert.doesNotMatch(guestJa, /zukan-app-account" href="\/ja\/profile">自分<\/a>/);

  const guestEn = await observationEventPageHtml("Join", "<h1>Join</h1>", "test", 200, "en", false).text();
  assert.match(guestEn, /class="ik-ui-action zukan-app-account home-header-login site-login-link" href="\/en\/login\?redirect=[^"]*">Sign in<\/a>/);
});

test("unavailable records are not reported as an empty collection", () => {
  const url = new URL("https://zukan.earth/ja/records?view=public&q=bird");
  const failed = renderRecordsProductSection([], url, "public", null, true);
  assert.match(failed, /記録を読み込めませんでした/);
  assert.doesNotMatch(failed, /まだ記録はありません|見つかりませんでした|写真から記録する/);
  const empty = renderRecordsProductSection([], url, "public", null);
  assert.match(empty, /検索を解除/);
  assert.doesNotMatch(empty, /記録を読み込めませんでした/);
});

test("native capture has no fabricated coordinates and its browser script parses", () => {
  const pageHtml = renderCloudflareRecordHtml({ userId: "fixture", displayName: "fixture" } as never, new URL("https://zukan.earth/ja/record"), "fixture");
  const assetScript = recordPageScriptAsset().content.toString("utf8");
  const html = pageHtml + assetScript;
  assert.match(html, /--zukan-action-primary:#143f2e/);
  assert.match(html, /--zukan-focus-outline:#087f7c/);
  assert.match(html, /--ink:var\(--zukan-text-primary\)/);
  assert.match(html, /box-shadow:0 0 0 4px var\(--zukan-focus-yellow-300\)/);
  assert.match(html, /name="latitude"[^>]*value=""/);
  assert.match(html, /name="longitude"[^>]*value=""/);
  assert.match(html, /ownerKey: draftOwnerKey/);
  assert.match(html, /const draftStorageKey = "latest:" \+ draftOwnerKey/);
  assert.match(html, /revision !== draftRevision/);
  assert.match(html, /submitRequested = true;[\s\S]*await flushDraftSave/);
  assert.match(html, /form\?\.addEventListener\("input", queueDraftSave\)/);
  assert.match(html, /await draftWrites/);
  assert.match(html, /visibility: "public"/);
  assert.match(html, /setStatus\(savedOutcomeMessage\(publicOutcome\), false\)/);
  assert.doesNotMatch(html, /lang === "ja" \? copy\.saved/);
  assert.doesNotMatch(html, /value="34\.710800"|value="137\.726100"/);
  for (const match of pageHtml.matchAll(/<script\b(?![^>]*application\/json)[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]!);
  new vm.Script(assetScript);
  assert.match(pageHtml, /<script src="\/assets\/ui\/record-page\.[a-f0-9]{12}\.js" defer><\/script>/);
});

test("bottom app nav capture glyph matches the shell nav at 24px", () => {
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom a\.is-capture svg\{width:24px;height:24px\}/);
});

test("bottom app nav metrics match the shell bottom nav", () => {
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom \.global-record-choice-icon\{[^}]*width:26px;height:26px\}/);
  assert.match(APP_EXPERIENCE_STYLES, /a\.is-capture \.global-record-choice-icon\{[^}]*margin-top:-25.8px/);
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom svg\{stroke-width:1\.9\}/);
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom a\[aria-current=page\] svg\{stroke-width:2\.2\}/);
  assert.match(APP_EXPERIENCE_STYLES, /padding:6px 4px calc\(6px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom a\{color:#55615A\}/);
  assert.match(APP_EXPERIENCE_STYLES, /\.zukan-app-nav\.is-bottom a,\.zukan-app-nav\.is-bottom \.global-record-choice\{[^}]*font-size:12px[^}]*line-height:1\.2/);
});
