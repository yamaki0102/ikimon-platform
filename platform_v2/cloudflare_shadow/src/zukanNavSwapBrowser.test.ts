import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import * as playwrightModule from "@playwright/test";
import worker from "./index";
import type { Env } from "./core/env";
import { ACCEPTANCE_USER_ID } from "./journeyAuth";

const chromium = ((playwrightModule as any).chromium ?? (playwrightModule as any).default?.chromium) as typeof import("@playwright/test").chromium;

const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "/home/nexus/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].filter((p): p is string => Boolean(p && existsSync(p)));

function applyDirMigrations(sqlite: DatabaseSync, relDir: string) {
  const dir = new URL(relDir, import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  }
}

function wrapDb(sqlite: DatabaseSync) {
  const mk = (sql: string, vals: SQLInputValue[] = []): any => ({
    bind: (...next: SQLInputValue[]) => mk(sql, next),
    async first() {
      try {
        return sqlite.prepare(sql).get(...vals) ?? null;
      } catch {
        return null;
      }
    },
    async all() {
      try {
        return { results: sqlite.prepare(sql).all(...vals) };
      } catch {
        return { results: [] };
      }
    },
    async run() {
      const res = sqlite.prepare(sql).run(...vals);
      return { success: true, meta: { changes: Number(res.changes) } };
    },
  });
  return {
    prepare: (sql: string) => mk(sql),
    async batch(stmts: any[]) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

test(
  "nav router swaps library, events, and owner record detail without full reload or zk-nav-fall; profile swaps via the topbar avatar",
  { skip: CHROME_CANDIDATES.length === 0 && "Chromium unavailable" },
  async (t) => {
    const core = new DatabaseSync(":memory:");
    const obs = new DatabaseSync(":memory:");
    t.after(() => {
      core.close();
      obs.close();
    });
    applyDirMigrations(core, "../migrations/core/");
    applyDirMigrations(obs, "../migrations/observations/");

    const token = "tok-acceptance-nav-swap";
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, ?)").run(ACCEPTANCE_USER_ID, "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(ACCEPTANCE_USER_ID, "acceptance@zukan.invalid", null, "受け入れ確認", "Observer", 0, "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, expires_at, created_at) VALUES (?,?,?,?,?,?)")
      .run(tokenHash, ACCEPTANCE_USER_ID, "受け入れ確認", "Observer", "2099-01-01T00:00:00.000Z", "2026-11-30T00:00:00Z");

    for (const [idx, [taxon, vis]] of ([
      ["カワセミ", "public"],
      ["メジロ", "private"],
      ["シジュウカラ", "public"],
      ["アオサギ", "private"],
    ] as const).entries()) {
      const n = idx + 1;
      const obsId = `obs-nav-${n}`;
      const draftId = `draft-nav-${n}`;
      obs
        .prepare("INSERT INTO draft_observations (draft_id, owner_user_id, public_cell, visibility, processing_state) VALUES (?,?,?,?,?)")
        .run(draftId, ACCEPTANCE_USER_ID, "34.70,137.73", vis, "finalized");
      obs
        .prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden, processing_state) VALUES (?,?,?,?,?,?,?,0,'accepted')")
        .run(obsId, draftId, ACCEPTANCE_USER_ID, `2026-11-2${n}T01:00:00Z`, taxon, "34.70,137.73", vis);
      obs
        .prepare("INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, processing_state, exif_scrub_state, public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(`asset-nav-${n}`, draftId, obsId, ACCEPTANCE_USER_ID, `orig/${n}.webp`, "image/webp", 100, vis, "uploaded", "scrubbed", `pub/${n}.webp`);
    }

    const recordHtml = `<!doctype html><html lang="ja"><head><title>撮る | ZUKAN</title></head><body><main><div data-capture-shell="1">記録する</div></main></body></html>`;
    const manifestHash = "c".repeat(64);
    const versionPrefix = `original-ui/versions/${manifestHash}`;
    const htmlSha = createHash("sha256").update(recordHtml).digest("hex");
    const bucket = {
      async get(key: string) {
        if (key === `${versionPrefix}/manifest.json`) {
          return {
            body: new Response(JSON.stringify({ items: [{ key: "html/ja/record.html", sha256: htmlSha, version_prefix: versionPrefix }] })).body,
            httpMetadata: { contentType: "application/json" },
          };
        }
        if (key === `${versionPrefix}/html/ja/record.html`) {
          return {
            body: new Response(recordHtml).body,
            httpMetadata: { contentType: "text/html; charset=utf-8" },
            checksums: { sha256: htmlSha },
          };
        }
        return null;
      },
    };

    const rollouts = JSON.stringify({
      LIBRARY_V2_ENABLED: { state: "all" },
      EVENTS_V2_ENABLED: { state: "all" },
      MAP_V2_ENABLED: { state: "all" },
      REGION_SURFACE_V1_ENABLED: { state: "all" },
    });
    const env = {
      ENVIRONMENT: "production",
      IKIMON_UI_MANIFEST_HASH: manifestHash,
      ZUKAN_FEATURE_ROLLOUTS: rollouts,
      ZUKAN_QUIET_HOME_MODE: "enabled",
      OBSERVATION_DUAL_WRITE_MODE: "on",
      OBSERVATION_READ_CUTOVER_MODE: "on",
      CORE_DB: wrapDb(core),
      OBS_DB: wrapDb(obs),
      ASSET_BUCKET: bucket,
    } as unknown as Env;

    const server = createServer(async (req, res) => {
      try {
        const u = new URL(req.url ?? "/", `http://${req.headers.host}`);
        if (u.pathname.startsWith("/assets/") || u.pathname.startsWith("/thumb/") || u.pathname.startsWith("/derived/") || u.pathname.startsWith("/pub/")) {
          res.statusCode = 200;
          const ct = u.pathname.endsWith(".js")
            ? "application/javascript; charset=utf-8"
            : u.pathname.endsWith(".css")
              ? "text/css; charset=utf-8"
              : u.pathname.endsWith(".svg")
                ? "image/svg+xml"
                : "image/webp";
          res.setHeader("content-type", ct);
          res.end("");
          return;
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === "string") headers.set(k, v);
        }
        const wfRes = await worker.fetch(new Request(`https://zukan.earth${u.pathname}${u.search}`, { method: req.method, headers }), env);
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

    const browser = await chromium.launch({
      executablePath: CHROME_CANDIDATES[0],
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    t.after(() => browser.close());
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
      baseURL,
    });
    await context.addCookies([{ name: "ikimon_v2_session", value: token, domain: "127.0.0.1", path: "/" }]);
    const page = await context.newPage();

    const falls: string[] = [];
    const errs: string[] = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    page.on("response", (r) => {
      if (r.status() >= 400) errs.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
    });
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("ERR_") && !m.text().includes("status of 404")) errs.push(m.text());
      if (m.text().includes("zk-nav-fall")) falls.push(m.text());
    });

    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => {
      (window as any).__zkMarker = 42;
    });
    const to = await page.evaluate(() => performance.timeOrigin);
    assert.equal(await page.locator("script[data-zk-nav-router]").count(), 1);

    // 1. Bottom nav tabs swap without full reload (library -> events -> library)
    for (const tabHref of ["/ja/community/events", "/ja/library"]) {
      await page.locator(`.zt-bottom-nav a[href="${tabHref}"]`).tap();
      await page.waitForURL(`**${tabHref}`);
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, tabHref);
      assert.equal(await page.evaluate(() => performance.timeOrigin), to, tabHref);
      assert.equal(await page.evaluate(() => Boolean((window as any).__zkNav)), true, tabHref);
    }

    // 2. Library owner record link -> detail -> profile -> profile owner record link -> detail -> library
    const libLink = page.locator('main a[href*="/observations/"]:visible').first();
    assert.ok((await libLink.count()) > 0, "library must link to owner observation");
    const libHref = await libLink.getAttribute("href");
    await libLink.tap();
    await page.waitForURL("**/observations/**");
    assert.deepEqual(falls, [], `library->detail (${libHref}) zk-nav-fall`);
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `library->detail (${libHref})`);
    assert.equal(await page.evaluate(() => performance.timeOrigin), to, "library->detail timeOrigin");
    assert.equal(await page.evaluate(() => Boolean((window as any).__zkNav)), true, "detail must keep router");

    // Profile is not in the bottom nav: go back to the library, then swap to the profile via the topbar avatar.
    await page.locator('.zt-bottom-nav a[href="/ja/library"], .zukan-app-nav.is-bottom a[href="/ja/library"]').first().tap();
    await page.waitForURL("**/ja/library");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "detail->library before profile");
    assert.equal(await page.evaluate(() => performance.timeOrigin), to, "detail->library before profile timeOrigin");
    await page.locator('.zt-topbar a.zt-avatar[href="/ja/profile"]').first().tap();
    await page.waitForURL("**/ja/profile");
    assert.deepEqual(falls, [], "library->profile zk-nav-fall");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "library->profile");
    assert.equal(await page.evaluate(() => performance.timeOrigin), to, "library->profile timeOrigin");

    const profLink = page.locator('main a[href*="/observations/"]:visible').first();
    assert.ok((await profLink.count()) > 0, "profile must link to owner observation");
    const profHref = await profLink.getAttribute("href");
    await profLink.tap();
    await page.waitForURL("**/observations/**");
    assert.deepEqual(falls, [], `profile->detail (${profHref}) zk-nav-fall`);
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "profile->detail");
    assert.equal(await page.evaluate(() => performance.timeOrigin), to, "profile->detail timeOrigin");
    assert.equal(await page.evaluate(() => Boolean((window as any).__zkNav)), true, "profile->detail keeps router");

    await page.locator('.zt-bottom-nav a[href="/ja/library"], .zukan-app-nav.is-bottom a[href="/ja/library"]').first().tap();
    await page.waitForURL("**/ja/library");
    assert.deepEqual(falls, [], "detail->library zk-nav-fall");
    assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, "detail->library");
    assert.equal(await page.evaluate(() => performance.timeOrigin), to, "detail->library timeOrigin");

    // 3. Places (/ja/map) and record (/ja/record) swap in-document
    for (const tabHref of ["/ja/map", "/ja/record"]) {
      await page.goto("/ja/library", { waitUntil: "load" });
      await page.evaluate(() => { (window as any).__zkMarker = 42; });
      const beforeOrigin = await page.evaluate(() => performance.timeOrigin);
      await page.locator(`.zt-bottom-nav a[href="${tabHref}"], .zukan-app-nav.is-bottom a[href="${tabHref}"]`).first().tap();
      await page.waitForURL(`**${tabHref}**`);
      assert.equal(await page.evaluate(() => (window as any).__zkMarker), 42, `${tabHref} swap`);
      assert.equal(await page.evaluate(() => performance.timeOrigin), beforeOrigin, `${tabHref} same timeOrigin`);
    }

    assert.deepEqual(falls, []);
    assert.deepEqual(errs, []);
  },
);
