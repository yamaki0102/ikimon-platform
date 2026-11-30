import assert from "node:assert/strict";
import test from "node:test";
import { groupObservationsIntoVisitsV2, renderLibraryV2Page, type LibraryV2ObservationInput } from "./zukanLibraryV2";

function obs(i: number, withPhoto: boolean, extra: Partial<LibraryV2ObservationInput> = {}): LibraryV2ObservationInput {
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
    mediaKind: withPhoto ? "photo" : null,
    photoUrl: withPhoto ? `/img/${i}.webp` : null,
    durationMs: null,
    visibility: "private",
    zukanPublished: false,
    eventSession: null,
    ...extra,
  };
}

function render(items: LibraryV2ObservationInput[]): string {
  return renderLibraryV2Page({ visits: groupObservationsIntoVisitsV2(items), lang: "ja", authenticated: true });
}

test("thumbnails carry a load-failure fallback hook", () => {
  const html = render([obs(1, true), obs(2, true)]);
  assert.ok(!/\sonerror=/.test(html), "inline handlers are blocked by CSP");
  assert.match(html, /<img src="\/img\/1\.webp" width="400" height="300" alt="" decoding="async" loading="eager" fetchpriority="high" data-zv2l-img>/);
  assert.match(html, /<script[^>]*>[^<]*zv2l-imgfail[^<]*zv2l-grid[^<]*zv2l-nophoto/);
  assert.match(html, /\.zv2l-nophoto \.zv2l-fb\{display:block\}/);
});

test("visit with zero photos renders no grid element", () => {
  const html = render([obs(1, false, { reportTitle: "メモ", reportBody: "本文" })]);
  assert.doesNotMatch(html, /<div class="zv2l-grid"/);
});

test("visit with 23 photos renders exactly 3 thumbs and a remainder tile", () => {
  const html = render(Array.from({ length: 23 }, (_, i) => obs(i + 1, true)));
  const grid = html.match(/<div class="zv2l-grid"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.equal((grid.match(/<img /g) ?? []).length, 3);
  assert.match(grid, /あと20枚/);
});
