import assert from "node:assert/strict";
import test from "node:test";
import { readPlaceFixedPoints, type FixedPointDeps, type FixedPointRecord } from "./placeFixedPoint";

const METERS_PER_LAT_DEGREE = 111_194.9;

const latOffset = (meters: number): number => meters / METERS_PER_LAT_DEGREE;

const at = (recordId: string, observedAt: string, lat: number, lng: number): FixedPointRecord => ({ recordId, observedAt, lat, lng });

const depsFor = (records: FixedPointRecord[], photos: Record<string, string | null> = {}): FixedPointDeps => ({
  records: async () => records,
  photoUrls: async (ids) => new Map(ids.map((id) => [id, photos[id] ?? null])),
});

test("joins points 10 metres apart and keeps a point 100 metres away in its own series", async () => {
  const records = [
    at("x1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("x2", "2026-03-02T09:00:00+09:00", 35 + latOffset(10), 139),
    at("x3", "2026-03-03T09:00:00+09:00", 35 + latOffset(5), 139),
    at("y1", "2026-03-01T09:00:00+09:00", 35 + latOffset(100), 139),
    at("y2", "2026-03-02T09:00:00+09:00", 35 + latOffset(100), 139),
    at("y3", "2026-03-03T09:00:00+09:00", 35 + latOffset(100), 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 2);
  assert.deepEqual(result.series.map((series) => series.recordCount).sort(), [3, 3]);
  const frameGroups = result.series.map((series) => series.frames.map((frame) => frame.recordId).sort().join(",")).sort();
  assert.deepEqual(frameGroups, ["x1,x2,x3", "y1,y2,y3"]);
});

test("single-linkage joins a chain whose endpoints are 24 metres apart", async () => {
  const records = [
    at("a", "2026-03-01T09:00:00+09:00", 35, 139),
    at("b", "2026-03-02T09:00:00+09:00", 35 + latOffset(12), 139),
    at("c", "2026-03-03T09:00:00+09:00", 35 + latOffset(24), 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0]!.recordCount, 3);
  assert.equal(result.series[0]!.dayCount, 3);
});

test("does not qualify three records on two distinct days", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-01T10:00:00+09:00", 35, 139),
    at("r3", "2026-03-02T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.deepEqual(result.series, []);
});

test("qualifies three records on three distinct days", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
    at("r3", "2026-03-03T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0]!.recordCount, 3);
  assert.equal(result.series[0]!.dayCount, 3);
});

test("never qualifies two records", async () => {
  const records = [
    at("r1", "2026-03-01T09:00:00+09:00", 35, 139),
    at("r2", "2026-03-02T09:00:00+09:00", 35, 139),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.deepEqual(result.series, []);
});

test("collapses a day to its earliest record and orders frames by day", async () => {
  const photoCalls: string[][] = [];
  const deps: FixedPointDeps = {
    records: async () => [
      at("late", "2026-03-01T12:00:00+09:00", 35, 139),
      at("early-b", "2026-03-01T08:00:00+09:00", 35, 139),
      at("early-a", "2026-03-01T08:00:00+09:00", 35, 139),
      at("d2", "2026-03-02T20:00:00+09:00", 35, 139),
      at("d3", "2026-03-03T07:00:00+09:00", 35, 139),
    ],
    photoUrls: async (ids) => {
      photoCalls.push([...ids]);
      return new Map([["early-a", "https://cdn.example/early-a.jpg"]]);
    },
  };
  const result = await readPlaceFixedPoints(deps, "place-1");
  const series = result.series[0]!;
  assert.deepEqual(series.frames.map((frame) => frame.dayKey), ["2026-03-01", "2026-03-02", "2026-03-03"]);
  assert.deepEqual(series.frames.map((frame) => frame.recordId), ["early-a", "d2", "d3"]);
  assert.equal(series.frames[0]!.href, "/ja/observations/early-a");
  assert.equal(series.frames[0]!.thumbnailUrl, "https://cdn.example/early-a.jpg");
  assert.equal(series.frames[1]!.thumbnailUrl, null);
  assert.equal(series.dayCount, 3);
  assert.equal(series.recordCount, 5);
  assert.deepEqual(photoCalls, [["early-a", "d2", "d3"]]);
});

test("orders series by day count, record count, then earliest frame and caps the list at five", async () => {
  const group = (prefix: string, lng: number, days: string[], lat: number): FixedPointRecord[] =>
    days.map((observedAt, index) => at(`${prefix}${index}`, observedAt, lat, lng));
  const records = [
    ...group("a", 139.01, ["2026-04-01T00:00:00+09:00", "2026-04-02T00:00:00+09:00", "2026-04-03T00:00:00+09:00", "2026-04-04T00:00:00+09:00"], 35.1),
    ...group("b", 139.02, ["2026-04-01T00:30:00+09:00", "2026-04-01T06:00:00+09:00", "2026-04-02T00:30:00+09:00", "2026-04-02T06:00:00+09:00", "2026-04-03T00:30:00+09:00"], 35.2),
    at("c0", "2026-04-01T01:00:00+09:00", 35.0000006, 139.03),
    at("c1", "2026-04-02T01:00:00+09:00", 35.0000005, 139.03),
    at("c2", "2026-04-03T01:00:00+09:00", 35.0000005, 139.03),
    ...group("d", 139.04, ["2026-04-01T02:00:00+09:00", "2026-04-02T02:00:00+09:00", "2026-04-03T02:00:00+09:00"], 35.3),
    ...group("e", 139.05, ["2026-04-01T03:00:00+09:00", "2026-04-02T03:00:00+09:00", "2026-04-03T03:00:00+09:00"], 35.4),
    ...group("f", 139.06, ["2026-04-01T04:00:00+09:00", "2026-04-02T04:00:00+09:00", "2026-04-03T04:00:00+09:00"], 35.5),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.placeId, "place-1");
  assert.equal(result.approximate, true);
  assert.equal(result.series.length, 5);
  assert.deepEqual(result.series.map((series) => series.recordCount), [4, 5, 3, 3, 3]);
  assert.deepEqual(result.series.map((series) => series.frames[0]!.recordId), ["a0", "b0", "c0", "d0", "e0"]);
  assert.equal(result.series[2]!.centerLat, 35.000001);
  assert.equal(result.series[0]!.frames.length, 4);
});

test("rounds the center to six decimals from the cluster mean", async () => {
  const records = [
    at("m1", "2026-03-01T09:00:00+09:00", 35.1234561, 139.9876541),
    at("m2", "2026-03-02T09:00:00+09:00", 35.1234562, 139.9876542),
    at("m3", "2026-03-03T09:00:00+09:00", 35.1234564, 139.9876544),
  ];
  const result = await readPlaceFixedPoints(depsFor(records), "place-1");
  assert.equal(result.series[0]!.centerLat, 35.123456);
  assert.equal(result.series[0]!.centerLng, 139.987654);
});
