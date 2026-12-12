import assert from "node:assert/strict";
import test from "node:test";
import {
  anotherEraHeading,
  countSameSeasonRecords,
  pickAnotherEraRecord,
  seasonLabelForObservedAt,
} from "./recordFourway";
import type { PlaceAtlasSourceRecord } from "../../src/services/placeAtlasContract";

const rec = (partial: Partial<PlaceAtlasSourceRecord>): PlaceAtlasSourceRecord => ({
  recordId: "r1",
  observedAt: "2026-12-10T01:00:00.000Z",
  mediaUrl: "https://example.com/a.jpg",
  mediaKind: "photo",
  displayName: "記録A",
  ...partial,
});

test("seasonLabelForObservedAt maps months to Japanese season names", () => {
  assert.equal(seasonLabelForObservedAt("2026-04-01T00:00:00.000Z"), "春");
  assert.equal(seasonLabelForObservedAt("2026-07-01T00:00:00.000Z"), "夏");
  assert.equal(seasonLabelForObservedAt("2026-10-01T00:00:00.000Z"), "秋");
  assert.equal(seasonLabelForObservedAt("2026-01-15T00:00:00.000Z"), "冬");
  assert.equal(seasonLabelForObservedAt(null), null);
  assert.equal(seasonLabelForObservedAt("not-a-date"), null);
});

test("countSameSeasonRecords counts deduped records in the current record's season", () => {
  const records = [
    rec({ recordId: "a", observedAt: "2026-12-01T00:00:00.000Z" }),
    rec({ recordId: "b", observedAt: "2025-01-20T00:00:00.000Z" }),
    rec({ recordId: "b", observedAt: "2025-01-20T00:00:00.000Z" }),
    rec({ recordId: "c", observedAt: "2026-05-01T00:00:00.000Z" }),
  ];
  assert.equal(countSameSeasonRecords(records, "2026-12-10T00:00:00.000Z"), 2);
  assert.equal(countSameSeasonRecords(records, null), 0);
});

test("pickAnotherEraRecord prefers a different season over a different year", () => {
  const records = [
    rec({ recordId: "current", observedAt: "2026-12-10T00:00:00.000Z" }),
    rec({ recordId: "last-winter", observedAt: "2025-12-05T00:00:00.000Z", displayName: "去年の冬" }),
    rec({ recordId: "spring", observedAt: "2026-04-03T00:00:00.000Z", displayName: "春の記録" }),
  ];
  const picked = pickAnotherEraRecord(records, "current", "2026-12-10T00:00:00.000Z");
  assert.equal(picked?.recordId, "spring");
  assert.equal(picked?.heading, "同じ場所、春");
});

test("pickAnotherEraRecord falls back to a different year in the same season", () => {
  const records = [
    rec({ recordId: "current", observedAt: "2026-12-10T00:00:00.000Z" }),
    rec({ recordId: "last-winter", observedAt: "2025-12-05T00:00:00.000Z", displayName: "去年の冬" }),
  ];
  const picked = pickAnotherEraRecord(records, "current", "2026-12-10T00:00:00.000Z");
  assert.equal(picked?.recordId, "last-winter");
  assert.equal(picked?.heading, "同じ場所、去年の冬");
  assert.equal(picked?.href, "/ja/observations/last-winter");
});

test("pickAnotherEraRecord returns null when only same-season same-year material exists", () => {
  const records = [
    rec({ recordId: "current", observedAt: "2026-12-10T00:00:00.000Z" }),
    rec({ recordId: "same-day", observedAt: "2026-12-10T05:00:00.000Z" }),
    rec({ recordId: "same-season", observedAt: "2026-01-05T00:00:00.000Z" }),
  ];
  assert.equal(pickAnotherEraRecord(records, "current", "2026-12-10T00:00:00.000Z"), null);
});

test("pickAnotherEraRecord requires a photo and excludes the current record", () => {
  const records = [
    rec({ recordId: "current", observedAt: "2026-12-10T00:00:00.000Z" }),
    rec({ recordId: "no-photo", observedAt: "2026-04-03T00:00:00.000Z", mediaUrl: null }),
    rec({ recordId: "video", observedAt: "2026-04-04T00:00:00.000Z", mediaKind: "video" }),
  ];
  assert.equal(pickAnotherEraRecord(records, "current", "2026-12-10T00:00:00.000Z"), null);
});

test("anotherEraHeading covers last year, two years ago, older years and the same year", () => {
  assert.equal(anotherEraHeading("2025-02-01T00:00:00.000Z", "2026-12-10T00:00:00.000Z"), "同じ場所、去年の冬");
  assert.equal(anotherEraHeading("2024-08-01T00:00:00.000Z", "2026-12-10T00:00:00.000Z"), "同じ場所、おととしの夏");
  assert.equal(anotherEraHeading("2020-05-01T00:00:00.000Z", "2026-12-10T00:00:00.000Z"), "同じ場所、2020年の春");
  assert.equal(anotherEraHeading("2026-04-01T00:00:00.000Z", "2026-12-10T00:00:00.000Z"), "同じ場所、春");
});
