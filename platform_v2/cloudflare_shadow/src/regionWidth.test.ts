import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENT_V2_CSS } from "./externalAggregation/eventCardV2";
import { renderRegionInvasivePage } from "./invasiveMapV1";

// Regression guard for the 2026-12-06 user report: on a 390px phone the
// region column and event cards rendered 760px wide (page scrollWidth 780),
// because .iv-col sized to fit-content under auto margins and the nowrap
// title units could not wrap. These pins keep the two CSS-level fixes.
test("region column takes the available width instead of its max-width", () => {
  const html = renderRegionInvasivePage({ area: "Hamamatsu", records: [], lang: "ja", authenticated: false });
  assert.ok(html.includes(".iv-col{width:100%;max-width:760px;"), "iv-col must be width:100% capped by max-width");
});

test("event card title units and source line may wrap instead of overflowing", () => {
  assert.ok(EVENT_V2_CSS.includes(".ev2-nw{white-space:nowrap;overflow-wrap:anywhere}"), "title units keep nowrap breaks but allow emergency wrapping");
  assert.ok(/\.ev2-src\{[^}]*overflow-wrap:anywhere/.test(EVENT_V2_CSS), "source line may wrap");
});
