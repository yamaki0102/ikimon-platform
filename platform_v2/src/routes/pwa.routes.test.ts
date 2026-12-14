import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "@playwright/test";
import { buildApp } from "../app.js";

test("manifest is app-first and localized from device or query language", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "GET",
      url: "/manifest.webmanifest?lang=en",
      headers: { accept: "application/manifest+json" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] as string, /application\/manifest\+json/);
    const manifest = JSON.parse(response.body) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      background_color: string;
      theme_color: string;
      shortcuts: Array<{ url: string; icons: Array<{ src: string; sizes: string; type: string }> }>;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    assert.equal(manifest.name, "ZUKAN");
    assert.equal(manifest.short_name, "ZUKAN");
    assert.equal(manifest.start_url, "/en/?source=pwa");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.background_color, "#fff9ec");
    assert.equal(manifest.theme_color, "#245c3a");
    assert.deepEqual(
      manifest.shortcuts.map((shortcut) => shortcut.url),
      ["/en/record", "/en/community/events", "/en/map?tab=places", "/en/records?view=mine"],
    );
    assert.deepEqual(
      manifest.icons.map(({ src, sizes, type, purpose }) => ({ src, sizes, type, purpose })),
      [
        { src: "/assets/brand/zukan-app-icon-192-v2.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/assets/brand/zukan-app-icon-512-v2.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/assets/brand/zukan-app-icon-192-maskable-v2.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
        { src: "/assets/brand/zukan-app-icon-512-maskable-v2.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    );
    assert.ok(manifest.shortcuts.every((shortcut) => shortcut.icons.every((icon) => icon.sizes === "192x192" && icon.type === "image/png")));
  } finally {
    await app.close();
  }
});

test("app service worker keeps authenticated navigation out of shared caches without activate-time self-navigation", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({ method: "GET", url: "/app-sw.js" });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["content-type"] as string, /application\/javascript/);
    assert.equal(response.headers["service-worker-allowed"], "/");
    assert.match(response.body, /zukan-app-v1/);
    assert.match(response.body, /ikimon-app-/);
    assert.match(response.body, /networkFirstNavigation/);
    assert.doesNotThrow(() => new Function(response.body));
    assert.doesNotMatch(response.body, /APP_NAV_RE|SHELL_CACHE/);
    assert.match(response.body, /OFFLINE_URLS/);
    assert.match(response.body, /offline\.html\?lang=en/);
    assert.match(response.body, /\/assets\/brand\/zukan-app-icon-192-v2\.png/);
    assert.match(response.body, /\/assets\/brand\/zukan-favicon-32-v2\.png/);
    assert.match(response.body, /MAP_NAV_RE/);
    assert.match(response.body, /PERSONAL_NAV_RE/);
    assert.doesNotMatch(response.body, /REFRESH_NAV_RE/);
    const navigationPattern = (name: "PERSONAL_NAV_RE"): RegExp => {
      const declaration = response.body
        .split("\n")
        .find((line) => line.startsWith(`const ${name} = `));
      assert.ok(declaration, `${name} declaration should be present`);
      const expression = declaration.slice(`const ${name} = `.length).replace(/;$/, "");
      return new Function(`return ${expression}`)() as RegExp;
    };
    const personalNavigation = navigationPattern("PERSONAL_NAV_RE");
    assert.equal(personalNavigation.test("/record"), true);
    assert.equal(personalNavigation.test("/ja/record"), true);
    assert.equal(personalNavigation.test("/records"), true);
    assert.equal(personalNavigation.test("/ja/records"), true);
    assert.match(response.body, /profile(?:\\\/settings)?/);
    assert.match(response.body, /cache: 'no-store'/);
    assert.match(response.body, /self\.clients\.claim/);
    assert.match(response.body, /clients\.matchAll/);
    assert.doesNotMatch(response.body, /client\.navigate/);
    assert.doesNotMatch(response.body, /searchParams\.set\('sw', VERSION\)/);
    assert.match(response.body, /request\.mode === 'navigate'/);
    assert.match(response.body, /ikimon-app-outbox-sync/);
    assert.match(response.body, /self\.addEventListener\('sync'/);
    assert.doesNotMatch(response.body, /registration\.unregister/);
  } finally {
    await app.close();
  }
});

test("offline page displays its precached brand mark without caching private navigation", { skip: !existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath()) && "Playwright Chromium is unavailable" }, async () => {
  const app = buildApp();
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  const unsafeRequests: string[] = [];
  try {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    context = await browser.newContext({ viewport: { width: 320, height: 720 }, serviceWorkers: "allow" });
    await context.route("**/*", (route) => {
      const method = route.request().method().toUpperCase();
      if (["GET", "HEAD", "OPTIONS"].includes(method)) return route.continue();
      unsafeRequests.push(`${method} ${route.request().url()}`);
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    const failedRequests: Array<{ url: string; reason: string }> = [];
    page.on("requestfailed", (request) => failedRequests.push({ url: request.url(), reason: request.failure()?.errorText ?? "unknown" }));
    await page.goto(`${origin}/?lang=ja`, { waitUntil: "load", timeout: 45000 });
    const waitForWorker = new Function(`return async () => {
      const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('service worker readiness timeout')), 20000)),
      ]);
      const active = ready.active;
      if (!active) throw new Error('service worker has no active worker');
      if (active.state !== 'activated') await Promise.race([
        new Promise((resolve, reject) => {
          const check = () => {
            if (active.state === 'activated') resolve();
            else if (active.state === 'redundant') reject(new Error('service worker became redundant'));
          };
          active.addEventListener('statechange', check);
          check();
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('service worker activation timeout')), 10000)),
      ]);
      if (!navigator.serviceWorker.controller) await Promise.race([
        new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })),
        new Promise((_, reject) => setTimeout(() => reject(new Error('service worker control timeout')), 10000)),
      ]);
      return {
        scope: ready.scope,
        scriptUrl: active.scriptURL,
        state: active.state,
        controllerScriptUrl: navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL,
        offlineShellCached: Boolean(await caches.match('/offline.html?lang=ja')),
        brandMarkCached: Boolean(await caches.match('/assets/brand/zukan-app-icon-192-v2.png')),
      };
    }`)() as () => Promise<{ scope: string; scriptUrl: string; state: string; controllerScriptUrl: string | null; offlineShellCached: boolean; brandMarkCached: boolean }>;
    const registration = await page.evaluate(waitForWorker);
    assert.equal(registration.scope, `${origin}/`);
    assert.equal(registration.scriptUrl, `${origin}/app-sw.js`);
    assert.equal(registration.state, "activated");
    assert.equal(registration.controllerScriptUrl, `${origin}/app-sw.js`);
    assert.equal(registration.offlineShellCached, true);
    assert.equal(registration.brandMarkCached, true);

    await context.setOffline(true);
    await page.goto(`${origin}/ja/records?view=public`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.locator("body").getByText("オフラインです", { exact: true }).waitFor({ state: "visible" });
    const inspectOfflinePage = new Function(`return async () => ({
      offlineShellVisible: document.body.innerText.includes('オフラインです'),
      image: Array.from(document.images).map((image) => ({ src: new URL(image.src).pathname, complete: image.complete, naturalWidth: image.naturalWidth })),
      privatePageCached: Boolean(await caches.match('/ja/records?view=public')),
    })`)() as () => Promise<{ offlineShellVisible: boolean; image: Array<{ src: string; complete: boolean; naturalWidth: number }>; privatePageCached: boolean }>;
    const offlineState = await page.evaluate(inspectOfflinePage);
    assert.equal(offlineState.offlineShellVisible, true);
    assert.deepEqual(offlineState.image, [{ src: "/assets/brand/zukan-app-icon-192-v2.png", complete: true, naturalWidth: 192 }]);
    assert.equal(offlineState.privatePageCached, false);
    assert.deepEqual(unsafeRequests, []);
    assert.equal(failedRequests.some(({ url }) => url.includes("/assets/brand/zukan-app-icon-192-v2.png")), false);
  } finally {
    if (context) await context.close();
    await browser.close();
    await app.close();
  }
});

test("app refresh page unregisters stale service workers without clearing client data stores", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "GET",
      url: "/app-refresh?to=%2Fmap%3Flang%3Dja%26tab%3Dplaces",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["cache-control"] as string, /no-store/);
    assert.match(response.headers["x-robots-tag"] as string, /noindex/);
    assert.match(response.body, /navigator\.serviceWorker\.getRegistrations/);
    assert.match(response.body, /registration\.unregister/);
    assert.match(response.body, /caches\.keys/);
    assert.match(response.body, /\^ikimon-app-/);
    assert.match(response.body, /\^zukan-app-/);
    assert.match(response.body, /zukan-app-v1/);
    assert.match(response.body, /URLSearchParams\(window\.location\.search\)/);
    assert.match(response.body, /"\/map\?lang=ja&tab=places"/);
    assert.doesNotMatch(response.body, /indexedDB\.deleteDatabase/);
    assert.doesNotMatch(response.body, /localStorage\.clear/);
  } finally {
    await app.close();
  }
});

test("app refresh page rejects external redirect targets", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "GET",
      url: "/app-refresh?to=https%3A%2F%2Fevil.example%2Fmap",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /"\/map"/);
    assert.doesNotMatch(response.body, /evil\.example/);
  } finally {
    await app.close();
  }
});

test("offline fallback page links the primary app surfaces", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "GET",
      url: "/offline.html?lang=pt-BR",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /<html lang="pt-BR">/);
    assert.match(response.body, /href="\/pt-br\/record"/);
    assert.match(response.body, /href="\/pt-br\/community\/events"/);
    assert.match(response.body, /href="\/pt-br\/map\?tab=places"/);
    assert.match(response.body, /href="\/pt-br\/records\?view=mine"/);
    assert.match(response.body, /href="\/pt-br\/profile"/);
    assert.match(response.body, /alt="ZUKAN"/);
  } finally {
    await app.close();
  }
});

test("app outbox debug page is noindexed and reads the client outbox", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "GET",
      url: "/ja/debug/app-outbox",
      headers: { accept: "text/html" },
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers["x-robots-tag"] as string, /noindex/);
    assert.match(response.body, /data-outbox-debug/);
    assert.match(response.body, /window\.ikimonAppOutbox\.all/);
    assert.match(response.body, /ikimonRequestAppOutboxSync/);
    assert.match(response.body, /App outbox debug \| ZUKAN/);
  } finally {
    await app.close();
  }
});
