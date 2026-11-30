import { expect, test, type Page } from "@playwright/test";

const SS = process.env.ZUKAN_STORAGE_STATE;
const BASE = process.env.ZUKAN_BASE_URL ?? "https://zukan.earth";

test.describe("zukan in-document tab swap", () => {
  test.skip(!SS, "ZUKAN_STORAGE_STATE unset");
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, storageState: SS, baseURL: BASE });

  const track = (page: Page) => {
    const errs: string[] = [];
    const falls: string[] = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errs.push(m.text());
      if (m.text().includes("zk-nav-fall")) falls.push(m.text());
    });
    return { errs, falls };
  };
  const origin = (page: Page) => page.evaluate(() => performance.timeOrigin);
  const tap = (page: Page, href: string) =>
    page.locator(`.zt-bottom-nav a[href="${href}"], .zv2-tabbar a[href="${href}"], .zukan-app-nav.is-bottom a[href="${href}"]`).first().tap();
  const assertDocNotReloaded = async (page: Page, to: number) => {
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBe(42);
    expect(await origin(page)).toBe(to);
    expect(await page.evaluate(() => Boolean((window as any).__zkNav))).toBe(true);
    expect((await page.locator("main, [role='main']").first().innerText()).length).toBeGreaterThan(5);
  };
  const assertSwapped = async (page: Page, path: string, to: number, title: string) => {
    await page.waitForURL(`**${path}**`);
    await expect.poll(() => page.evaluate(() => document.title)).not.toBe(title);
    await assertDocNotReloaded(page, to);
    const activeTab = page.locator(`.zt-bottom-nav a[href="${path}"], .zv2-tabbar a[href="${path}"]`).first();
    if ((await activeTab.count()) > 0) {
      await expect(activeTab).toHaveAttribute("aria-current", "page");
    }
  };

  test("tabs swap without document navigation including places and record", async ({ page }) => {
    const { errs, falls } = track(page);
    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    expect(await page.locator("script[data-zk-nav-router]").count()).toBe(1);
    const navHrefs = await page.locator(".zt-bottom-nav a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
    for (const required of ["/ja/library", "/ja/community/events", "/ja/record", "/ja/map", "/ja/profile"]) {
      expect(navHrefs).toContain(required);
    }
    const to = await origin(page);
    let title = await page.title();
    await tap(page, "/ja/community/events");
    await assertSwapped(page, "/ja/community/events", to, title);
    title = await page.title();
    await tap(page, "/ja/map");
    await assertSwapped(page, "/ja/map", to, title);
    await expect(page.locator('[data-map-v2="1"]')).toBeVisible();
    title = await page.title();
    await tap(page, "/ja/profile");
    await assertSwapped(page, "/ja/profile", to, title);
    await page.goBack();
    await page.waitForURL("**/ja/map**");
    await assertDocNotReloaded(page, to);
    title = await page.title();
    await tap(page, "/ja/library");
    await assertSwapped(page, "/ja/library", to, title);
    expect(falls).toEqual([]);
    expect(errs).toEqual([]);
  });

  test("record entry swaps in and closing returns without reload", async ({ page }) => {
    const { errs, falls } = track(page);
    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const to = await origin(page);
    const libTitle = await page.title();
    await tap(page, "/ja/record");
    await assertSwapped(page, "/ja/record", to, libTitle);
    await expect(page.locator("[data-zukan-capture-stage]")).toBeVisible();
    await page.locator("[data-zt-close]").tap();
    await page.waitForURL("**/ja/library**");
    await assertDocNotReloaded(page, to);
    expect(falls).toEqual([]);
    expect(errs).toEqual([]);
  });

  test("library and profile owner record links swap to detail with router and swap back to tabs without reload", async ({ page }) => {
    const { errs, falls } = track(page);
    const transitions: Array<{ from: string; toHref: string; returnTab: string }> = [
      { from: "/ja/library", toHref: "", returnTab: "/ja/profile" },
      { from: "/ja/profile", toHref: "", returnTab: "/ja/community/events" },
    ];

    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const to = await origin(page);
    expect(await page.locator("script[data-zk-nav-router]").count()).toBe(1);

    for (const step of transitions) {
      await expect(page.locator(`.zt-bottom-nav a[href="${step.from}"]`)).toHaveAttribute("aria-current", "page");
      const recordLink = page.locator('main a[href*="/observations/"]:visible').first();
      expect(await recordLink.count(), `visible owner record link on ${step.from}`).toBeGreaterThan(0);
      const href = await recordLink.getAttribute("href");
      expect(href).toBeTruthy();
      step.toHref = href!;
      const beforeTitle = await page.title();
      await recordLink.tap();
      await page.waitForURL("**/observations/**");
      await expect.poll(() => page.evaluate(() => document.title)).not.toBe(beforeTitle);
      await assertDocNotReloaded(page, to);

      const detailTitle = await page.title();
      await tap(page, step.returnTab);
      await assertSwapped(page, step.returnTab, to, detailTitle);
      if (step.returnTab === "/ja/community/events") {
        const eventsTitle = await page.title();
        await tap(page, "/ja/library");
        await assertSwapped(page, "/ja/library", to, eventsTitle);
      }
    }

    expect(falls).toEqual([]);
    expect(errs).toEqual([]);
  });

  test("500 on swap fetch falls back to full navigation", async ({ page }) => {
    await page.route("**/ja/profile", (route) => {
      if (route.request().headers()["x-zukan-nav"] === "1") return route.fulfill({ status: 500, body: "x" });
      return route.continue();
    });
    await page.goto("/ja/library");
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    await tap(page, "/ja/profile");
    await page.waitForURL("**/ja/profile");
    await expect.poll(() => page.evaluate(() => (window as any).__zkMarker)).toBeUndefined();
    expect((await page.locator("main").innerText()).length).toBeGreaterThan(50);
  });

  test("10 round trips through library, map, record, events, and profile keep listeners bounded", async ({ page }) => {
    const { errs, falls } = track(page);
    await page.goto("/ja/library", { waitUntil: "load" });
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const to = await origin(page);
    const counts: number[] = [];
    for (let i = 0; i < 10; i++) {
      for (const p of ["/ja/map", "/ja/community/events", "/ja/profile", "/ja/library"]) {
        await tap(page, p);
        await page.waitForURL(`**${p}**`);
        counts.push(await page.evaluate(() => (window as any).__zkNav.listenerCount()));
      }
      await tap(page, "/ja/record");
      await page.waitForURL("**/ja/record**");
      await page.locator("[data-zt-close]").tap();
      await page.waitForURL("**/ja/library**");
      counts.push(await page.evaluate(() => (window as any).__zkNav.listenerCount()));
    }
    expect(counts[counts.length - 1]).toBeLessThanOrEqual(counts[4]! + 8);
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBe(42);
    expect(await origin(page)).toBe(to);
    expect(falls).toEqual([]);
    expect(errs).toEqual([]);
  });
});
