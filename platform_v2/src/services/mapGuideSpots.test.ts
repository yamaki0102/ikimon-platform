import assert from "node:assert/strict";
import test from "node:test";
import { listMapGuideSpotsForBbox, MAP_GUIDE_PROGRAMS, MAP_GUIDE_SPOTS } from "./mapGuideSpots.js";

test("map guide spots can appear without registered area polygons", () => {
  const locationModes = new Map(
    MAP_GUIDE_SPOTS
      .filter((spot) => spot.placeId)
      .map((spot) => [spot.placeId as string, "place"]),
  );
  const collection = listMapGuideSpotsForBbox({
    bbox: [137.55, 34.67, 137.75, 34.84],
    locationModes,
  });

  assert.ok(collection.features.length >= 5);
  assert.ok(collection.features.some((feature) => feature.properties.id === "aikan-renri-lenri-tree"));
  assert.ok(collection.features.some((feature) => feature.properties.id === "hamamatsu-shijimizuka-site"));
  assert.ok(collection.features.every((feature) => feature.geometry.type === "Point"));
  assert.ok(collection.features.every((feature) => feature.properties.sourceLinks.length > 0));
  assert.ok(collection.features.every((feature) => !("placeId" in feature.properties)));
});

test("map guide spots exclude coordinates for non-place policies and place-less spots", () => {
  const locationModes = new Map<string, string | null>([
    ["plc_98aaae2aa4bd02fa", "hidden"],
    ["plc_63feda2dc103f6a8", "area"],
    ["plc_2bed946617d0d889", "place"],
  ]);
  const collection = listMapGuideSpotsForBbox({
    bbox: [137.55, 34.67, 137.75, 34.84],
    locationModes,
  });
  assert.deepEqual(
    collection.features.map((feature) => feature.properties.id),
    ["hamamatsu-castle-ruins"],
  );
  const serialized = JSON.stringify(collection);
  assert.match(serialized, /34\.7117306/);
  assert.doesNotMatch(serialized, /34\.81435|137\.7327|34\.713292|137\.7031213|34\.6974944|137\.6336934|34\.68472|137\.6087012|34\.8286004|137\.6679167|34\.8176672|137\.5568322|34\.8170097|137\.6917906|34\.710834|137\.726126/);
});

test("guide spot copy is sourced and summarized instead of copied as long official text", () => {
  for (const spot of MAP_GUIDE_SPOTS) {
    assert.ok(spot.script.length > 50);
    assert.ok(spot.script.length < 360);
    assert.ok(spot.sourceLinks.every((link) => /^https:\/\/www\.city\.hamamatsu\.shizuoka\.jp\//.test(link.url) || /^https:\/\/i-kan\.co\.jp\//.test(link.url)));
  }
});

test("guide spots carry P0 unlock safety and relay program metadata", () => {
  const lenri = MAP_GUIDE_SPOTS.find((spot) => spot.id === "aikan-renri-lenri-tree");
  assert.ok(lenri);
  assert.equal(lenri.visibilityStatus, "published");
  assert.equal(lenri.safetyStatus, "active");
  assert.equal(lenri.landownerConsent, true);
  assert.equal(lenri.distanceDisplayPolicy, "coarse");
  assert.equal(lenri.locationPrecision, "exact");
  assert.equal(lenri.publicLocationMode, "exact");
  assert.equal(lenri.subjectLocationMode, "same_as_visit_anchor");
  assert.equal(lenri.sensitiveReviewStatus, "cleared");
  assert.ok(lenri.visitAnchorLabel.includes("来訪地点"));
  assert.ok(lenri.guideProgramIds?.includes("aikan-renri-guide-relay"));
  assert.ok(MAP_GUIDE_SPOTS.every((spot) => spot.publicLocationMode !== "hidden" || spot.locationPrecision !== "exact"));
  assert.ok(MAP_GUIDE_SPOTS.every((spot) => spot.subjectLocationMode !== "hidden" || spot.locationPrecision !== "exact"));

  const program = MAP_GUIDE_PROGRAMS.find((item) => item.id === "aikan-renri-guide-relay");
  assert.ok(program);
  assert.equal(program.participationMode, "any_order");
  assert.deepEqual(program.guideSpotIds, ["aikan-renri-lenri-tree"]);
});
