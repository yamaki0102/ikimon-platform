import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { findPersonalPage } from "./personalPageData";

const repoRoot = new URL("../../../", import.meta.url);

test("personal page static assets are committed and materialized with the same exact paths the Worker serves", () => {
  const materializer = readFileSync(new URL("../scripts/materialize-original-ui-html.mjs", import.meta.url), "utf8");
  const materialized = new Set([...materializer.matchAll(/"(\/assets\/[^"]+)"/g)].map((match) => match[1]));
  const page = findPersonalPage("yamaki");
  assert.ok(page, "missing personal page yamaki");
  const referenced = [page.faceUrl, page.qrImageUrl];
  for (const pathname of referenced) {
    assert.ok(materialized.has(pathname), `not materialized ${pathname}`);
    assert.ok(existsSync(new URL(`upload_package/public_html${pathname}`, repoRoot)), `missing ${pathname}`);
  }
});

test("acceptance fixture assets for the seeded verification page are committed and materialized", () => {
  const materializer = readFileSync(new URL("../scripts/materialize-original-ui-html.mjs", import.meta.url), "utf8");
  const materialized = new Set([...materializer.matchAll(/"(\/assets\/[^"]+)"/g)].map((match) => match[1]));
  for (const pathname of ["/assets/people/verify-u4-face-v1.jpg", "/assets/people/verify-u4-qr-v1.png"]) {
    assert.ok(materialized.has(pathname), `not materialized ${pathname}`);
    assert.ok(existsSync(new URL(`upload_package/public_html${pathname}`, repoRoot)), `missing ${pathname}`);
  }
});
