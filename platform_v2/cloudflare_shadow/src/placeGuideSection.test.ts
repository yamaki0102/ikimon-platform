import assert from "node:assert/strict";
import test from "node:test";
import { placeGuideLead, renderPlaceGuideLeadHtml, renderPlaceGuideSectionHtml } from "./placeGuideSection";
import type { PublicGuideSpot } from "./placeGuideSpots";

const spot = (spotNo: number, visibility: "A" | "B"): PublicGuideSpot => ({
  spotId: `s${spotNo}`,
  spotNo,
  name: `スポット${spotNo}`,
  body: `本文${spotNo}`,
  lat: visibility === "A" ? 34.81 : null,
  lng: visibility === "A" ? 137.73 : null,
  visibility,
  basis: "verified",
  photos: [{ photoId: `p${spotNo}`, url: `/media/guide/p${spotNo}` }],
});

const routeSpots = [30, 29, 37, 31, 40].map((n) => spot(n, "A"));
const readingSpots = [14, 15, 16, 35, 20].map((n) => spot(n, "B"));

test("integrated section: full route renders schematic, cards, reading, and no basis", () => {
  const html = renderPlaceGuideSectionHtml([...routeSpots, ...readingSpots]);
  assert.ok(html.includes("見どころと順路"));
  assert.ok(html.includes("見取り図です（距離は実際と異なります）"));
  assert.ok(html.includes("読む図鑑"));
  assert.ok(html.includes("スポット30"));
  assert.ok(html.includes("スポット14"));
  assert.ok(!html.includes("根拠"));
  assert.ok(html.includes("?w=800"), "photos use the light variant");
  assert.ok(!html.includes("本人談"));
});

test("integrated section: short route renders cards only, without route wording or map", () => {
  const html = renderPlaceGuideSectionHtml([spot(30, "A"), spot(29, "A")]);
  assert.ok(html.includes(">見どころ<"));
  assert.ok(!html.includes("見取り図です"));
  assert.ok(!html.includes("順路"));
});

test("integrated section: reading only renders under the reading title", () => {
  const html = renderPlaceGuideSectionHtml(readingSpots);
  assert.ok(html.includes(">読む図鑑<"));
  assert.ok(html.includes("スポット16"));
});

test("integrated section: no spots renders nothing", () => {
  assert.equal(renderPlaceGuideSectionHtml([]), "");
  assert.equal(renderPlaceGuideSectionHtml([spot(1, "A")]), "");
});

test("lead: short description becomes the lead, long or empty does not", () => {
  assert.equal(placeGuideLead("農園と、レストランが集まった場所です。"), "農園と、レストランが集まった場所です。");
  assert.equal(placeGuideLead(""), null);
  assert.equal(placeGuideLead(null), null);
  assert.equal(placeGuideLead("あ".repeat(141)), null);
  assert.ok(renderPlaceGuideLeadHtml("短い説明文です。").includes("pv4-guide-lead"));
  assert.equal(renderPlaceGuideLeadHtml(null), "");
});
