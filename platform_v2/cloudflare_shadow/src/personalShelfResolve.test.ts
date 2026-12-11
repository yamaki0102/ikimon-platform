import { test } from "node:test";
import assert from "node:assert/strict";
import type { Env } from "./core/env";
import { renderPersonalPage } from "./personalPage";
import type { PersonalPageData, PersonalShelfItem } from "./personalPageData";
import { isbn13ToIsbn10, resolvePersonalShelves } from "./personalShelfResolve";

const TOKEN_URL = "https://api.amazon.co.jp/auth/o2/token";
const CATALOG_URL = "https://creatorsapi.amazon/catalog/v1/getItems";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pageWith(items: PersonalShelfItem[]): PersonalPageData {
  return {
    slug: "sample",
    published: true,
    name: "山田 花",
    catchphrase: "山と川が好きです",
    faceUrl: "/assets/people/sample-face.jpg",
    affiliations: [],
    profile: [],
    family: [],
    shelves: [{ name: "本棚", items }],
    qrImageUrl: "/assets/people/sample-qr.png",
    addressLabel: "zukan.earth/people/sample",
  };
}

test("personal shelf resolve: no secrets leaves the page untouched and never calls fetch", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return json({});
  }) as unknown as typeof fetch;
  const page = pageWith([{ title: "バトルライン", asin: "B0NOCRED01" }]);
  const result = await resolvePersonalShelves({} as Env, page, fetchImpl);
  assert.equal(result, page);
  assert.equal(calls, 0);
});

test("personal shelf resolve: happy path maps cover art and detail URLs for found items only", async () => {
  const requests: { url: string; body: Record<string, unknown> | null }[] = [];
  const catalogItems = [
    {
      asin: "B0HAPPY001",
      detailPageURL: "https://www.amazon.co.jp/dp/B0HAPPY001?tag=zukan.earth-22",
      images: { primary: { large: { url: "https://img.example/large-1.jpg" }, medium: { url: "https://img.example/medium-1.jpg" }, small: { url: "https://img.example/small-1.jpg" } } },
    },
    {
      asin: "B0HAPPY002",
      detailPageURL: "https://www.amazon.co.jp/dp/B0HAPPY002?tag=zukan.earth-22",
      images: { primary: { small: { url: "https://img.example/small-2.jpg" } } },
    },
  ];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    requests.push({ url, body });
    if (url === TOKEN_URL) return json({ access_token: "happy-token", expires_in: 3600 });
    assert.equal(url, CATALOG_URL);
    return json({ itemsResult: { items: catalogItems } });
  }) as unknown as typeof fetch;
  const env = { AMAZON_CREATORS_CLIENT_ID: "happy-client", AMAZON_CREATORS_CLIENT_SECRET: "happy-secret" } as Env;
  const page = pageWith([
    { title: "A", asin: "B0HAPPY001" },
    { title: "B", asin: "B0HAPPY002" },
    { title: "C", asin: "B0HAPPY003" },
  ]);

  const result = await resolvePersonalShelves(env, page, fetchImpl);

  const tokenRequest = requests.find((r) => r.url === TOKEN_URL);
  assert.ok(tokenRequest, "token request missing");
  assert.deepEqual(tokenRequest.body, { grant_type: "client_credentials", client_id: "happy-client", client_secret: "happy-secret", scope: "creatorsapi::default" });
  const catalogRequest = requests.find((r) => r.url === CATALOG_URL);
  assert.ok(catalogRequest, "catalog request missing");
  assert.equal(catalogRequest.body?.partnerTag, "zukan.earth-22");
  assert.equal(catalogRequest.body?.itemIdType, "ASIN");
  assert.deepEqual(catalogRequest.body?.itemIds, ["B0HAPPY001", "B0HAPPY002", "B0HAPPY003"]);

  const items = result.shelves[0]!.items;
  assert.equal(items[0]!.coverUrl, "https://img.example/large-1.jpg");
  assert.equal(items[0]!.href, "https://www.amazon.co.jp/dp/B0HAPPY001?tag=zukan.earth-22");
  assert.equal(items[1]!.coverUrl, "https://img.example/small-2.jpg");
  assert.equal(items[1]!.href, "https://www.amazon.co.jp/dp/B0HAPPY002?tag=zukan.earth-22");
  assert.equal(items[2]!.coverUrl, undefined);
  assert.equal(items[2]!.href, undefined);
  assert.equal(items[2]!.title, "C");
});

test("personal shelf resolve: the access token is reused across resolve calls", async () => {
  let tokenCalls = 0;
  let catalogCalls = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === TOKEN_URL) {
      tokenCalls += 1;
      return json({ access_token: "reused-token", expires_in: 3600 });
    }
    catalogCalls += 1;
    const body = JSON.parse(String(init?.body)) as { itemIds: string[] };
    assert.equal(url, CATALOG_URL);
    return json({
      itemsResult: {
        items: body.itemIds.map((id) => ({
          asin: id,
          detailPageURL: `https://www.amazon.co.jp/dp/${id}?tag=zukan.earth-22`,
          images: { primary: { large: { url: `https://img.example/${id}.jpg` } } },
        })),
      },
    });
  }) as unknown as typeof fetch;
  const env = { AMAZON_CREATORS_CLIENT_ID: "reuse-client", AMAZON_CREATORS_CLIENT_SECRET: "reuse-secret" } as Env;

  const first = await resolvePersonalShelves(env, pageWith([{ title: "A", asin: "B0REUSE001" }]), fetchImpl);
  const second = await resolvePersonalShelves(env, pageWith([{ title: "B", asin: "B0REUSE002" }]), fetchImpl);

  assert.equal(first.shelves[0]!.items[0]!.coverUrl, "https://img.example/B0REUSE001.jpg");
  assert.equal(second.shelves[0]!.items[0]!.coverUrl, "https://img.example/B0REUSE002.jpg");
  assert.equal(tokenCalls, 1);
  assert.equal(catalogCalls, 2);
});

test("personal shelf resolve: a 403 from getItems leaves the page unchanged without throwing", async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === TOKEN_URL) return json({ access_token: "forbidden-token", expires_in: 3600 });
    assert.equal(url, CATALOG_URL);
    return new Response("forbidden", { status: 403 });
  }) as unknown as typeof fetch;
  const env = { AMAZON_CREATORS_CLIENT_ID: "forbidden-client", AMAZON_CREATORS_CLIENT_SECRET: "forbidden-secret" } as Env;
  const page = pageWith([{ title: "A", asin: "B0FORBID01" }]);

  const result = await resolvePersonalShelves(env, page, fetchImpl);

  assert.equal(result, page);
  assert.deepEqual(result, page);
});

test("personal shelf resolve: ISBN-13 converts to ISBN-10 and invalid inputs return null", () => {
  assert.equal(isbn13ToIsbn10("9784098500648"), "4098500647");
  assert.equal(isbn13ToIsbn10("978-4-09-850064-8"), "4098500647");
  for (const invalid of ["", "978409850064", "9794098500648", "abcdefghijklm", "978409850064X"]) {
    assert.equal(isbn13ToIsbn10(invalid), null);
  }
});

test("personal page renderer: linked shelf art is sponsored and carries the ad note", () => {
  const linked = renderPersonalPage(
    pageWith([{ title: "山の本", coverUrl: "https://img.example/cover.jpg", href: "https://www.amazon.co.jp/dp/B0LINK0001?tag=zukan.earth-22" }]),
  );
  assert.ok(linked.includes('<a class="pp-shelf-link" href="https://www.amazon.co.jp/dp/B0LINK0001?tag=zukan.earth-22" target="_blank" rel="sponsored nofollow noopener">'));
  assert.match(linked, /<p class="pp-shelf-ad">広告：Amazonアソシエイトリンクを含みます<\/p>/);

  const plain = renderPersonalPage(pageWith([{ title: "山の本", coverUrl: "https://img.example/cover.jpg" }]));
  assert.doesNotMatch(plain, /<p class="pp-shelf-ad">/);
  assert.doesNotMatch(plain, /pp-shelf-link/);
});
