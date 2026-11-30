import assert from "node:assert/strict";
import test from "node:test";
import { groupObservationsIntoVisitsV2, renderLibraryV2Page, type LibraryV2ObservationInput } from "./zukanLibraryV2";
import { resolvePreviewIdentCount } from "./identifyHomeEntry";

function obs(i: number): LibraryV2ObservationInput {
  return {
    observationId: `o${i}`,
    observedAt: `2026-11-22T07:${String(i % 60).padStart(2, "0")}:00Z`,
    placeId: "p1",
    placeName: "四日市",
    areaLabel: "四日市市",
    lat: 35.0,
    lng: 136.4,
    reportTitle: null,
    reportBody: null,
    mediaKind: "photo",
    photoUrl: `/img/${i}.webp`,
    durationMs: null,
    visibility: "private",
    zukanPublished: false,
    eventSession: null,
  };
}

function render(n: number, identifyCount?: number | null): string {
  return renderLibraryV2Page({ visits: groupObservationsIntoVisitsV2(Array.from({ length: n }, (_, i) => obs(i + 1))), lang: "ja", authenticated: true, identifyCount });
}

test("each thumb links to its own observation, remainder tile links to group", () => {
  const html = render(6);
  const grid = html.match(/<div class="zv2l-grid"[\s\S]*?<\/div>/)?.[0] ?? "";
  const hrefs = [...grid.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(hrefs.length, 4);
  assert.ok(hrefs.slice(0, 3).every((h) => /^\/ja\/observations\/o\d+$/.test(h ?? "")));
  assert.match(hrefs[3]!, /^\/ja\/library\/group\?group=/);
  assert.match(grid, /あと3枚/);
  assert.match(html, /<a class="zv2l-visit-link" href="\/ja\/library\/group\?group=/);
});

test("single record thumb and card link to the observation", () => {
  const html = render(1);
  assert.equal((html.match(/href="\/ja\/observations\/o1"/g) ?? []).length, 2);
});

test("no nested anchors", () => {
  for (const n of [1, 3, 9]) {
    const html = render(n, 3);
    assert.ok(!/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<a\b/.test(html), `n=${n}`);
  }
});

test("identify entry: 0/null renders nothing, 3 renders count and link", () => {
  assert.doesNotMatch(render(2, 0), /data-library-identify-entry/);
  assert.doesNotMatch(render(2, null), /data-library-identify-entry/);
  assert.doesNotMatch(render(2), /data-library-identify-entry/);
  const html = render(2, 3);
  assert.match(html, /data-library-identify-count="3" href="\/ja\/identify"/);
  assert.match(html, /同定を手伝う/);
  assert.ok(html.indexOf("data-library-identify-entry") < html.indexOf("data-library-feed"));
});

test("preview param only honored for preview viewers", () => {
  const url = new URL("https://x.test/ja/library?preview_ident_count=3");
  assert.equal(resolvePreviewIdentCount(url, { userId: "u1", roleName: "admin" }), 3);
  assert.equal(resolvePreviewIdentCount(url, { userId: "u1", roleName: "member" }), null);
});
