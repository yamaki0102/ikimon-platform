import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { findPersonalPage } from "./personalPageData";
import { worker } from "./index";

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

type GateBehavior = "blocked" | "allowed" | "unavailable";

function gateDb(behavior: GateBehavior): unknown {
  return {
    prepare() {
      const statement = {
        bind() {
          return statement;
        },
        async first() {
          if (behavior === "unavailable") throw new Error("d1 read failed");
          return behavior === "blocked" ? { found: 1 } : null;
        },
      };
      return statement;
    },
  };
}

function assetBucket(): unknown {
  return {
    async get(key: string) {
      if (key === "original-ui/static/assets/people/verify-u4-face-v1.jpg") {
        return { body: "image-bytes", httpMetadata: { contentType: "image/jpeg" } };
      }
      return null;
    },
  };
}

function fetchPeopleAsset(behavior: GateBehavior): Promise<Response> {
  return worker.fetch(
    new Request("https://zukan.test/assets/people/verify-u4-face-v1.jpg"),
    { ENVIRONMENT: "test", CORE_DB: gateDb(behavior), ASSET_BUCKET: assetBucket() } as never,
  );
}

test("personal page asset gate: a DB lookup error fails closed with 503 no-store", async () => {
  const response = await fetchPeopleAsset("unavailable");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
});

test("personal page asset gate: an unpublished page reference is blocked with 404 no-store", async () => {
  const response = await fetchPeopleAsset("blocked");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await response.text(), "");
});

test("personal page asset gate: a confirmed unreferenced asset is served normally", async () => {
  const response = await fetchPeopleAsset("allowed");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "image-bytes");
  assert.equal(response.headers.get("content-type"), "image/jpeg");
});
