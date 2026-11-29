import { expect, test, type Page } from "@playwright/test";

const SS = process.env.ZUKAN_STORAGE_STATE;
const BASE = process.env.ZUKAN_BASE_URL ?? "https://zukan.earth";

test.describe("zukan in-document tab swap", () => {
  test.skip(!SS, "ZUKAN_STORAGE_STATE unset");
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, storageState: SS, baseURL: BASE });

  const track = (page: Page) => {
    const errs: string[] = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    return errs;
  };
  const origin = (page: Page) => page.evaluate(() => performance.timeOrigin);
  const tap = (page: Page, href: string) => page.locator(`.zt-bottom-nav a[href="${href}"]`).tap();
  const assertSwapped = async (page: Page, path: string, to: number, title: string) => {
    await page.waitForURL(`**${path}`);
    await expect.poll(() => page.evaluate(() => document.title)).not.toBe(title);
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBe(42);
    expect(await origin(page)).toBe(to);
    expect((await page.locator("main").innerText()).length).toBeGreaterThan(50);
    await expect(page.locator(`.zt-bottom-nav a[href="${path}"]`)).toHaveAttribute("aria-current", "page");
  };

  test("tabs swap without document navigation; places/record/fallback navigate normally", async ({ page }) => {
    const errs = track(page);
    await page.goto("/ja/library");
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const to = await origin(page);
    let title = await page.title();
    await tap(page, "/ja/community/events");
    await assertSwapped(page, "/ja/community/events", to, title);
    title = await page.title();
    await tap(page, "/ja/profile");
    await assertSwapped(page, "/ja/profile", to, title);
    await page.goBack();
    await page.waitForURL("**/ja/community/events");
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBe(42);
    expect((await page.locator("main").innerText()).length).toBeGreaterThan(50);
    title = await page.title();
    await tap(page, "/ja/library");
    await assertSwapped(page, "/ja/library", to, title);
    await tap(page, "/ja/map");
    await page.waitForURL("**/ja/map");
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBeUndefined();
    await expect(page.locator("body")).not.toBeEmpty();
    expect(errs).toEqual([]);
  });

  test("record entry navigates normally", async ({ page }) => {
    await page.goto("/ja/library");
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    await page.locator('.zt-bottom-nav a[href="/ja/record"]').tap();
    await page.waitForURL("**/ja/record**");
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBeUndefined();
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

  test("10 swaps keep listeners bounded", async ({ page }) => {
    const errs = track(page);
    await page.goto("/ja/library");
    await page.evaluate(() => { (window as any).__zkMarker = 42; });
    const counts: number[] = [];
    const paths = ["/ja/community/events", "/ja/profile", "/ja/library"];
    for (let i = 0; i < 10; i++) {
      const p = paths[i % 3]!;
      await tap(page, p);
      await page.waitForURL(`**${p}`);
      await expect(page.locator(`.zt-bottom-nav a[href="${p}"]`)).toHaveAttribute("aria-current", "page");
      counts.push(await page.evaluate(() => (window as any).__zkNav.listenerCount()));
    }
    expect(Math.max(...counts)).toBeLessThanOrEqual(8);
    expect(await page.evaluate(() => (window as any).__zkMarker)).toBe(42);
    expect(errs).toEqual([]);
  });
});
