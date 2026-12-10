import assert from "node:assert/strict";
import test from "node:test";
import { NEUTRAL_TAXON_FALLBACK_JA } from "./taxonNameResolver";
import { readPlaceChronicle, toChronicleViewItems, type ChronicleDeps, type ChronicleItem } from "./placeChronicle";

type Row = { id: string; observedAt: string };
type Name = { effectiveTaxonLabel: string | null; displayName: string; isAwaitingId: boolean };

function makeDeps(candidates: Row[], confirmed: Row[], overrides: Partial<ChronicleDeps> = {}): ChronicleDeps {
  return {
    candidates: async () => candidates,
    confirmed: async () => confirmed,
    names: async () => new Map<string, Name>(),
    photoUrls: async () => new Map<string, string | null>(),
    recordTitles: async () => ({ customTitle: null, signboardTitle: null }),
    ...overrides,
  };
}

test("unions candidates and confirmed, dedupes by id, orders newest first, and counts before limiting", async () => {
  const namesCalls: string[][] = [];
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-03T09:00:00+09:00" },
    ],
    [
      { id: "r2", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-02T09:00:00+09:00" },
    ],
    {
      names: async (items) => {
        namesCalls.push(items.map((item) => item.observationId));
        return new Map<string, Name>();
      },
      photoUrls: async () => new Map([["r2", "https://cdn.example/r2.jpg"]]),
    },
  );
  const limited = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(limited.placeId, "place-1");
  assert.equal(limited.count, 3);
  assert.deepEqual(limited.items.map((item) => item.recordId), ["r2", "r3"]);
  assert.deepEqual(namesCalls, [["r2", "r3"]]);
  assert.equal(limited.items[0]!.thumbnailUrl, "https://cdn.example/r2.jpg");
  assert.equal(limited.items[1]!.thumbnailUrl, null);

  const full = await readPlaceChronicle(deps, "place-1");
  assert.equal(full.count, 3);
  assert.deepEqual(full.items.map((item) => item.recordId), ["r2", "r3", "r1"]);
  assert.deepEqual(full.items.map((item) => item.dayKey), ["2026-03-03", "2026-03-02", "2026-03-01"]);
  assert.equal(full.items[0]!.href, "/ja/observations/r2");
});

test("classifies organism, unidentified, and record kinds", async () => {
  const deps = makeDeps(
    [
      { id: "organism", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "awaiting", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "record", observedAt: "2026-03-01T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["organism", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["awaiting", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["record", { effectiveTaxonLabel: null, displayName: "ヒヨドリ", isAwaitingId: false }],
        ]),
    },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    result.items.map((item) => [item.recordId, item.kind]),
    [
      ["organism", "organism"],
      ["awaiting", "unidentified"],
      ["record", "record"],
    ],
  );
});

test("resolves title precedence with fallback-literal normalization and date-form last resort", async () => {
  const deps = makeDeps(
    [
      { id: "custom", observedAt: "2026-04-06T09:00:00+09:00" },
      { id: "effective", observedAt: "2026-04-05T09:00:00+09:00" },
      { id: "signboard", observedAt: "2026-04-04T09:00:00+09:00" },
      { id: "display", observedAt: "2026-04-03T09:00:00+09:00" },
      { id: "date", observedAt: "2026-04-02T09:00:00+09:00" },
      { id: "empty", observedAt: "2026-04-01T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["custom", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["effective", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
          ["signboard", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["display", { effectiveTaxonLabel: null, displayName: "ヒヨドリ", isAwaitingId: false }],
          ["date", { effectiveTaxonLabel: null, displayName: NEUTRAL_TAXON_FALLBACK_JA, isAwaitingId: true }],
          ["empty", { effectiveTaxonLabel: null, displayName: "", isAwaitingId: true }],
        ]),
      recordTitles: async (recordId) => {
        if (recordId === "custom") return { customTitle: "カスタム題名", signboardTitle: "看板の題" };
        if (recordId === "signboard") return { customTitle: null, signboardTitle: "看板の題" };
        return { customTitle: null, signboardTitle: null };
      },
    },
  );
  const result = await readPlaceChronicle(deps, "place-1");
  const titles = new Map(result.items.map((item) => [item.recordId, item.title]));
  assert.equal(titles.get("custom"), "カスタム題名");
  assert.equal(titles.get("effective"), "アオサギ");
  assert.equal(titles.get("signboard"), "看板の題");
  assert.equal(titles.get("display"), "ヒヨドリ");
  assert.equal(titles.get("date"), "4月2日の記録");
  assert.equal(titles.get("empty"), "4月1日の記録");
});

test("flags only the earliest record of the full set as first discovery", async () => {
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-03T09:00:00+09:00" },
    ],
    [],
  );
  const full = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    full.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["r3", false],
      ["r2", false],
      ["r1", true],
    ],
  );
  const page = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(page.count, 3);
  assert.deepEqual(page.items.map((item) => item.recordId), ["r3", "r2"]);
  assert.ok(page.items.every((item) => !item.firstDiscovery));
});

test("breaks the earliest tie by smallest record id", async () => {
  const deps = makeDeps(
    [
      { id: "b", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "a", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "c", observedAt: "2026-03-02T09:00:00+09:00" },
    ],
    [],
  );
  const result = await readPlaceChronicle(deps, "place-1");
  assert.deepEqual(
    result.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["c", false],
      ["a", true],
      ["b", false],
    ],
  );
});

function makeChronicleItem(overrides: Partial<ChronicleItem> = {}): ChronicleItem {
  return {
    recordId: "r1",
    observedAt: "2026-03-01T09:00:00+09:00",
    dayKey: "2026-03-01",
    title: "アオサギ",
    kind: "organism",
    thumbnailUrl: null,
    href: "/ja/observations/r1",
    firstDiscovery: false,
    ...overrides,
  };
}

test("maps every chronicle kind to the view kind, with record becoming null", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "r1", kind: "organism" }),
    makeChronicleItem({ recordId: "r2", kind: "unidentified" }),
    makeChronicleItem({ recordId: "r3", kind: "record" }),
  ]);
  assert.deepEqual(
    view.map((item) => item.kind),
    ["organism", "unidentified", null],
  );
});

test("maps firstDiscovery to the discovery tag and otherwise emits no tags", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "r1", firstDiscovery: true }),
    makeChronicleItem({ recordId: "r2", firstDiscovery: false }),
  ]);
  assert.deepEqual(view[0]!.tags, ["第一発見"]);
  assert.deepEqual(view[1]!.tags, []);
});

test("renames thumbnailUrl to thumbUrl and passes the remaining fields through", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({
      observedAt: "2026-04-06T09:00:00+09:00",
      title: "カスタム題名",
      href: "/ja/observations/r9",
      thumbnailUrl: "https://cdn.example/r9.jpg",
    }),
  ]);
  assert.deepEqual(view, [
    {
      observedAt: "2026-04-06T09:00:00+09:00",
      title: "カスタム題名",
      href: "/ja/observations/r9",
      thumbUrl: "https://cdn.example/r9.jpg",
      kind: "organism",
      tags: [],
    },
  ]);
});

test("maps an empty chronicle to an empty view list", () => {
  assert.deepEqual(toChronicleViewItems([]), []);
});
