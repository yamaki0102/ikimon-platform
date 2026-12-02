import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { MAPLIBRE_SELF_HOSTED_CSS_PATH, MAPLIBRE_SELF_HOSTED_JS_PATH } from "../../src/ui/mapExplorerAssetPaths.js";
import { globalRecordEntryAsset } from "../../src/ui/siteShell.js";
import type { Env } from "./core/env";
import worker from "./index";
import { ACCEPTANCE_USER_ID } from "./journeyAuth";
import { recordPageScriptAsset } from "./recordPageScriptAsset";

const CHROME_CANDIDATES = [
  "/home/nexus/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
];

function applySqlDir(db: DatabaseSync, dir: string) {
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const raw = readFileSync(path.join(dir, name), "utf8");
    const cleaned = raw
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    db.exec(cleaned);
  }
}

function wrapDb(raw: DatabaseSync) {
  const execStmt = (sql: string, args: unknown[]) => ({
    async first<T>() { return ((raw.prepare(sql).get(...(args as any[])) as T | undefined) ?? null); },
    async all<T>() { return { success: true, results: raw.prepare(sql).all(...(args as any[])) as T[], meta: {} }; },
    async run() { return { success: true, results: [], meta: raw.prepare(sql).run(...(args as any[])) }; },
    __raw: () => ({ sql, args }),
  });
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) { return execStmt(sql, args); },
        ...execStmt(sql, []),
      };
    },
    async batch(stmts: Array<{ run?: () => Promise<unknown> }>) {
      const out = [];
      for (const st of stmts) out.push(st.run ? await st.run() : { success: true, results: [] });
      return out;
    },
    async exec(sql: string) { raw.exec(sql); return { count: 1, duration: 0 }; },
  };
}

const MAPLIBRE_SPY_JS = `
(function () {
  var spy = window.__zkMapSpy = window.__zkMapSpy || { created: 0, removed: 0, active: 0 };
  window.maplibregl = {
    Map: function () {
      spy.created += 1;
      spy.active += 1;
      var removed = false;
      var handlers = {};
      var map = {
        on: function (ev, a, b) {
          var fn = typeof a === "function" ? a : b;
          if (!handlers[ev]) handlers[ev] = [];
          if (typeof fn === "function") handlers[ev].push(fn);
          if (ev === "load" && typeof fn === "function") setTimeout(fn, 0);
        },
        getStyle: function () { return { layers: [] }; },
        setLayoutProperty: function () {},
        addImage: function () {},
        addSource: function () {},
        addLayer: function () {},
        getSource: function () { return { setData: function () {} }; },
        getLayer: function () { return null; },
        setFilter: function () {},
        moveLayer: function () {},
        getCenter: function () { return { lat: 34.7038, lng: 137.7347 }; },
        getBounds: function () { return { getWest: function(){return 137}, getEast: function(){return 138}, getSouth: function(){return 34}, getNorth: function(){return 35} }; },
        getZoom: function () { return 13; },
        zoomIn: function () {},
        zoomOut: function () {},
        easeTo: function () {},
        jumpTo: function () {},
        project: function () { return { x: 100, y: 100 }; },
        queryRenderedFeatures: function () { return []; },
        remove: function () {
          if (removed) return;
          removed = true;
          spy.removed += 1;
          spy.active -= 1;
        }
      };
      return map;
    },
    Marker: function () {
      return { setLngLat: function () { return this; }, addTo: function () { return this; }, remove: function () {} };
    }
  };
})();
`;

test(
  "map and record swap in-document for 10 round trips with zero MapLibre/camera leaks and fallback on cleanup failure",
  { skip: !CHROME_CANDIDATES.some((p) => existsSync(p)) },
  async (t) => {
    const exe = CHROME_CANDIDATES.find((p) => existsSync(p))!;
    const core = new DatabaseSync(":memory:");
    const obs = new DatabaseSync(":memory:");
    const migRoot = path.resolve(import.meta.dirname, "../migrations");
    applySqlDir(core, path.join(migRoot, "core"));
    applySqlDir(obs, path.join(migRoot, "observations"));

    const token = createHmac("sha256", "test").update(ACCEPTANCE_USER_ID).digest("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, ?)").run(ACCEPTANCE_USER_ID, "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(ACCEPTANCE_USER_ID, "acceptance@zukan.invalid", null, "受け入れ確認", "Observer", 0, "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, expires_at, created_at) VALUES (?,?,?,?,?,?)")
      .run(tokenHash, ACCEPTANCE_USER_ID, "受け入れ確認", "Observer", "2099-01-01T00:00:00.000Z", "2026-11-30T00:00:00Z");

    const globalAsset = globalRecordEntryAsset();
    const recordAsset = recordPageScriptAsset();
    const rollouts = JSON.stringify({
      LIBRARY_V2_ENABLED: { state: "all" },
      EVENTS_V2_ENABLED: { state: "all" },
      MAP_V2_ENABLED: { state: "all" },
      REGION_SURFACE_V1_ENABLED: { state: "all" },
    });
    const env = {
      ENVIRONMENT: "production",
      ZUKAN_FEATURE_ROLLOUTS: rollouts,
      ZUKAN_QUIET_HOME_MODE: "enabled",
      OBSERVATION_DUAL_WRITE_MODE: "on",
      OBSERVATION_READ_CUTOVER_MODE: "on",
      CORE_DB: wrapDb(core),
      OBS_DB: wrapDb(obs),
      ASSET_BUCKET: { async get() { return null; } },
    } as unknown as Env;

    const falls: string[] = [];
    const errs: string[] = [];
    const server = createServer(async (req, res) => {
      try {
        const u = new URL(req.url ?? "/", `http://${req.headers.host}`);
        if (u.pathname === globalAsset.path) {
          res.statusCode = 200;
          res.setHeader("content-type", globalAsset.contentType);
          res.end(globalAsset.content);
          return;
        }
        if (u.pathname === recordAsset.path) {
          res.statusCode = 200;
          res.setHeader("content-type", recordAsset.contentType);
          res.end(recordAsset.content);
          return;
        }
        if (u.pathname === MAPLIBRE_SELF_HOSTED_JS_PATH) {
          res.statusCode = 200;
          res.setHeader("content-type", "application/javascript; charset=utf-8");
          res.end(MAPLIBRE_SPY_JS);
          return;
        }
        if (u.pathname === MAPLIBRE_SELF_HOSTED_CSS_PATH) {
          res.statusCode = 200;
          res.setHeader("content-type", "text/css; charset=utf-8");
          res.end("");
          return;
        }
        if (u.pathname.startsWith("/assets/") || u.pathname.startsWith("/thumb/")) {
          res.statusCode = 200;
          res.setHeader("content-type", u.pathname.endsWith(".js") ? "application/javascript" : u.pathname.endsWith(".css") ? "text/css" : "image/svg+xml");
          res.end("");
          return;
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v !== "string") continue;
          if (k.toLowerCase() === "host") headers.set(k, "zukan.earth");
          else if (k.toLowerCase() === "origin") headers.set(k, "https://zukan.earth");
          else if (k.toLowerCase() === "referer") headers.set(k, v.replace(/^https?:\/\/127\.0\.0\.1:\d+/, "https://zukan.earth"));
          else headers.set(k, v);
        }
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(Buffer.from(ch));
        const body = req.method !== "GET" && req.method !== "HEAD" && chunks.length ? Buffer.concat(chunks) : undefined;
        const wfRes = await worker.fetch(new Request(`https://zukan.earth${u.pathname}${u.search}`, { method: req.method, headers, body }), env);
        if (wfRes.status >= 500) errs.push(`WF500 ${u.pathname}: ${await wfRes.clone().text()}`);
        res.statusCode = wfRes.status;
        for (const [k, v] of wfRes.headers.entries()) {
          if (k.toLowerCase() !== "content-security-policy") res.setHeader(k, v);
        }
        res.end(Buffer.from(await wfRes.arrayBuffer()));
      } catch (err) {
        res.statusCode = 500;
        res.end(String(err));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    t.after(() => server.close());
    const port = (server.address() as any).port;
    const baseURL = `http://127.0.0.1:${port}`;

    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      executablePath: exe,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    });
    t.after(() => browser.close());

    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      baseURL,
    });
    await context.addCookies([{ name: "ikimon_v2_session", value: token, domain: "127.0.0.1", path: "/" }]);
    await context.addInitScript(`
      (() => {
        var spy = window.__zkCamSpy = { started: 0, stopped: 0, active: 0 };
        try {
          localStorage.setItem("zv2-last-fix", JSON.stringify({ lat: 34.7038, lng: 137.7347, t: Date.now() }));
        } catch (_) {}
        function fakeStream() {
          var canvas = document.createElement("canvas");
          canvas.width = 64;
          canvas.height = 48;
          var ctx = canvas.getContext("2d");
          if (ctx) ctx.fillRect(0, 0, 64, 48);
          var stream = canvas.captureStream(5);
          var track = stream.getVideoTracks()[0];
          var trackStopped = false;
          track.getCapabilities = function () { return { focusMode: ["continuous"] }; };
          track.getSettings = function () { return { width: 64, height: 48, zoom: 1 }; };
          var nativeStop = track.stop.bind(track);
          track.stop = function () {
            if (!trackStopped) {
              trackStopped = true;
              spy.stopped += 1;
              spy.active -= 1;
            }
            nativeStop();
          };
          spy.started += 1;
          spy.active += 1;
          return stream;
        }
        if (navigator.mediaDevices) {
          navigator.mediaDevices.getUserMedia = async function () { return fakeStream(); };
        } else {
          Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: {
              getUserMedia: async function () { return fakeStream(); }
            }
          });
        }
      })();
    `);

    const page = await context.newPage();
    page.on("pageerror", (e) => errs.push(String(e)));
    page.on("response", (r) => {
      const p = new URL(r.url()).pathname;
      if (r.status() >= 400 && p !== "/api/v1/ui-kpi/events") errs.push(`HTTP ${r.status()} ${p}`);
    });
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("ERR_") && !m.text().includes("status of ")) errs.push(m.text());
      if (m.text().includes("zk-nav-fall")) falls.push(m.text());
    });

    const tapTab = (href: string) =>
      page.locator(`.zt-bottom-nav a[href="${href}"], .zv2-tabbar a[href="${href}"], .zukan-app-nav.is-bottom a[href="${href}"]`).first().tap();

    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const to = await page.evaluate(() => performance.timeOrigin);

    const listenerCounts: number[] = [];
    for (let i = 1; i <= 10; i++) {
      await tapTab("/ja/map");
      await page.waitForURL("**/ja/map**");
      await page.waitForFunction((n) => (window as any).__zkMapSpy?.created === n && (window as any).__zkMapSpy?.active === 1, i);
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `round ${i} map marker`);
      assert.equal(await page.evaluate(() => performance.timeOrigin), to, `round ${i} map timeOrigin`);

      await tapTab("/ja/community/events");
      await page.waitForURL("**/ja/community/events**");
      await page.waitForFunction((n) => (window as any).__zkMapSpy?.removed === n && (window as any).__zkMapSpy?.active === 0, i);
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `round ${i} events marker`);

      await tapTab("/ja/record");
      await page.waitForURL("**/ja/record**");
      try {
        await page.waitForFunction((n) => (window as any).__zkCamSpy?.started === n && (window as any).__zkCamSpy?.active === 1, i, { timeout: 3000 });
      } catch (e) {
        const diag = await page.evaluate(() => ({
          url: location.href,
          cam: (window as any).__zkCamSpy,
          hasEngine: Boolean((window as any).ikimonCaptureEngine),
          engineState: (window as any).ikimonCaptureEngine?.state?.(),
          cleanups: (window as any).__zkNav?.cleanupCount?.(),
          stage: Boolean(document.querySelector("[data-zukan-capture-stage]")),
          card: document.querySelector("[data-zt-card]")?.textContent,
        }));
        throw new Error(`Cam start failed round ${i}: diag=${JSON.stringify(diag)} errs=${JSON.stringify(errs)} falls=${JSON.stringify(falls)}`);
      }
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `round ${i} record marker`);
      assert.equal(await page.evaluate(() => performance.timeOrigin), to, `round ${i} record timeOrigin`);

      await page.locator("[data-zt-close]").tap();
      await page.waitForURL("**/ja/community/events**");
      const camAfterClose = await page.evaluate(() => (window as any).__zkCamSpy);
      assert.deepEqual(camAfterClose, { started: i, stopped: i, active: 0 }, `round ${i} cam after close (falls=${JSON.stringify(falls)}, errs=${JSON.stringify(errs)})`);

      await tapTab("/ja/library");
      await page.waitForURL("**/ja/library**");
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `round ${i} library marker`);
      assert.equal(await page.evaluate(() => performance.timeOrigin), to, `round ${i} library timeOrigin`);
      listenerCounts.push(await page.evaluate(() => (window as any).__zkNav.listenerCount()));
    }

    assert.ok(
      listenerCounts[listenerCounts.length - 1]! <= listenerCounts[0]! && Math.max(...listenerCounts) <= 8,
      `listeners must stay bounded: ${listenerCounts.join(",")}`,
    );
    assert.deepEqual([...falls], []);
    assert.deepEqual([...errs], []);

    // Safety fallback: cleanup returning false on /ja/map triggers full reload (zk-nav-fall cleanup_failed)
    await tapTab("/ja/map");
    await page.waitForURL("**/ja/map**");
    await page.evaluate(() => { (window as any).__zkNav.onLeave(() => false); });
    await tapTab("/ja/library");
    await page.waitForURL("**/ja/library**");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), undefined, "map cleanup failure must full-reload");
    assert.ok((await page.evaluate(() => performance.timeOrigin)) > to);
    assert.ok(falls.some((f) => f.includes("cleanup_failed")), `expected cleanup_failed in ${JSON.stringify(falls)}`);

    // Profile is not in the bottom nav: it swaps in-document via the topbar avatar.
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const toProfileBase = await page.evaluate(() => performance.timeOrigin);
    const fallsBeforeProfile = falls.length;
    await page.locator('.zt-topbar a.zt-avatar[href="/ja/profile"]').first().tap();
    await page.waitForURL("**/ja/profile**");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "profile swap keeps the marker");
    assert.equal(await page.evaluate(() => performance.timeOrigin), toProfileBase, "profile swap keeps timeOrigin");
    assert.equal(falls.length, fallsBeforeProfile, "profile swap must not emit zk-nav-fall");
    await tapTab("/ja/library");
    await page.waitForURL("**/ja/library**");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "profile->library swap keeps the marker");

    // Safety fallback: cleanup throwing on /ja/record triggers full reload (zk-nav-fall cleanup_failed)
    await page.evaluate(() => { (window as any).__zkMarker = 99; });
    const to2 = await page.evaluate(() => performance.timeOrigin);
    await tapTab("/ja/record");
    await page.waitForURL("**/ja/record**");
    await page.evaluate(() => {
      (window as any).__zkNav.onLeave(() => {
        throw new Error("cleanup_boom");
      });
    });
    const fallCountBefore = falls.length;
    await page.locator("[data-zt-close]").tap();
    await page.waitForURL("**/ja/library**");
    await page.waitForFunction(() => (window as any).__zkMarker === undefined, undefined, { timeout: 5000 });
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), undefined, "record cleanup failure must full-reload");
    assert.ok((await page.evaluate(() => performance.timeOrigin)) > to2);
    assert.ok(falls.slice(fallCountBefore).some((f) => f.includes("cleanup_failed")));
  },
);
