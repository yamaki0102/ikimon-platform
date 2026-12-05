import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENT_V2_CSS, renderTitleUnits } from "./externalAggregation/eventCardV2";
import { renderRegionInvasivePage } from "./invasiveMapV1";

// Regression guard for the 2026-12-06 user report: on a 390px phone the
// region column and event cards rendered 760px wide (page scrollWidth 780),
// because .iv-col sized to fit-content under auto margins and a single
// nowrap title unit could be wider than the card. The fix keeps the
// no-mid-word-break CSS contract (eventV2Ui) and caps unit length instead.
test("region column takes the available width instead of its max-width", () => {
  const html = renderRegionInvasivePage({ area: "Hamamatsu", records: [], lang: "ja", authenticated: false });
  assert.ok(html.includes(".iv-col{width:100%;max-width:760px;"), "iv-col must be width:100% capped by max-width");
});

test("event card CSS keeps the nowrap contract without mid-word breaking", () => {
  assert.ok(EVENT_V2_CSS.includes(".ev2-nw{white-space:nowrap}"));
  assert.doesNotMatch(EVENT_V2_CSS, /overflow-wrap:\s*anywhere|word-break:\s*break-all/);
});

test("no nowrap unit is wider than a narrow card body", () => {
  const spans = (html: string) => [...html.matchAll(/<span class="ev2-nw">([^<]*)<\/span>/g)].map((m) => m[1]!);
  const title = renderTitleUnits("浜松市オープンデータイベント情報提供元連携記念特別企画展覧会開催中");
  assert.ok(spans(title).length > 1);
  for (const u of spans(title)) assert.ok([...u].length <= 8, u);
});
