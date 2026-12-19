import assert from "node:assert/strict";
import test from "node:test";
import { renderZukanChrome } from "./zukanShellChrome";
import { renderProfileHub, renderProfileSettingsHub } from "./zukanProfileHub";
import { PROFILE_AVATAR_LOADER_JS } from "./zukanProfileAvatar";

const AVATAR_URL = "/api/v1/profile/avatar/me";

test("chrome: avatarUrl set renders the image without the initial and without the loader", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, displayName: "まっきー", avatarUrl: AVATAR_URL });
  const html = c.sidebarHtml + c.topbarHtml + c.feedbackFootHtml;
  assert.match(html, /zt-avatar-img/);
  assert.match(html, /background-image:url\(&quot;\/api\/v1\/profile\/avatar\/me&quot;\)/);
  assert.doesNotMatch(html, /<span class="zt-avatar" aria-hidden="true">ま<\/span>/);
  assert.doesNotMatch(c.bottomNavHtml + html, /avatar\/loader\.js/);
});

test("chrome: avatarUrl null renders the initial and no loader", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, displayName: "まっきー", avatarUrl: null });
  assert.match(c.topbarHtml, /<span class="zt-avatar" aria-hidden="true">ま<\/span>/);
  assert.doesNotMatch(c.bottomNavHtml, /avatar\/loader\.js/);
});

test("chrome: avatarUrl undefined keeps the legacy loader fallback", () => {
  const c = renderZukanChrome({ lang: "ja", activeNav: "library", authenticated: true, displayName: "まっきー" });
  assert.match(c.topbarHtml, /<span class="zt-avatar" aria-hidden="true">ま<\/span>/);
  assert.match(c.bottomNavHtml, /avatar\/loader\.js/);
});

test("profile hub: avatar state stays inside the shared chrome without the hub-only avatar", () => {
  const base = { displayName: "まっきー", bio: "", recordCount: 0, publicRecordCount: 0, savedPlaceCount: 0, joinedEventCount: 0, unreadCount: 0, records: [] };
  const withAvatar = renderProfileHub("ja", { ...base, hasAvatar: true });
  assert.match(withAvatar, /zt-avatar/);
  assert.doesNotMatch(withAvatar, /zt-ph-av/);
  assert.doesNotMatch(withAvatar, /avatar\/loader\.js/);
  const without = renderProfileHub("ja", { ...base, hasAvatar: false });
  assert.match(without, /zt-avatar/);
  assert.doesNotMatch(without, /avatar\/loader\.js/);
});

test("settings hub: hasAvatar renders the image, otherwise the initial", () => {
  const withAvatar = renderProfileSettingsHub("ja", { displayName: "まっきー", email: null, recordCount: 0, flash: null, hasAvatar: true });
  assert.match(withAvatar, /zt-avatar-img/);
  assert.match(withAvatar, /background-image:url\(&quot;\/api\/v1\/profile\/avatar\/me&quot;\)/);
  const without = renderProfileSettingsHub("ja", { displayName: "まっきー", email: null, recordCount: 0, flash: null });
  assert.match(without, /<span class="zt-avatar" aria-hidden="true">ま<\/span>/);
});

test("profile hub document: no loader script once the avatar state is known", () => {
  const base = { displayName: "まっきー", bio: "", recordCount: 0, publicRecordCount: 0, savedPlaceCount: 0, joinedEventCount: 0, unreadCount: 0, records: [] };
  assert.doesNotMatch(renderProfileHub("ja", { ...base, hasAvatar: true }), /avatar\/loader\.js/);
  assert.doesNotMatch(renderProfileHub("ja", { ...base, hasAvatar: false }), /avatar\/loader\.js/);
  assert.doesNotMatch(renderProfileSettingsHub("ja", { displayName: "まっきー", email: null, recordCount: 0, flash: null, hasAvatar: true }), /avatar\/loader\.js/);
});

test("every authenticated shell call site passes avatarUrl (no threading omissions)", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const files = (await readdir(new URL(".", import.meta.url))).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const offenders: string[] = [];
  for (const f of files) {
    const src = await readFile(new URL(f, import.meta.url), "utf8");
    for (const fn of ["renderZukanCommonShell({", "renderZukanShellDocument({"]) {
      let i = src.indexOf(fn);
      while (i !== -1) {
        const block = src.slice(i, i + 900);
        // Exception: the not-found renderer (zt-nf) never resolves a session, so it cannot know the avatar state.
        if (!block.includes("avatarUrl") && !block.includes("authenticated: false") && !block.includes("zt-nf")) offenders.push(`${f}: ${fn} @${i}`);
        i = src.indexOf(fn, i + 1);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("loader no longer targets the hub or settings avatars", () => {
  assert.doesNotMatch(PROFILE_AVATAR_LOADER_JS, /zt-ph-av/);
  assert.doesNotMatch(PROFILE_AVATAR_LOADER_JS, /zt-ps-av/);
  assert.match(PROFILE_AVATAR_LOADER_JS, /zt-avatar-img/);
});
