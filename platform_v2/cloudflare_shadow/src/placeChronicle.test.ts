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
  assert.deepEqual(limited.items.map((item) => item.recordId), ["r2", "r3", "r1"]);
  assert.deepEqual(namesCalls, [["r2", "r3", "r1"]]);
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
  assert.equal(page.items.length, 3);
  assert.deepEqual(
    page.items.map((item) => [item.recordId, item.firstDiscovery]),
    [
      ["r3", false],
      ["r2", false],
      ["r1", true],
    ],
  );
});

test("appends the first-discovery record at the end when the page cuts it", async () => {
  const deps = makeDeps(
    [
      { id: "r1", observedAt: "2026-03-01T09:00:00+09:00" },
      { id: "r2", observedAt: "2026-03-02T09:00:00+09:00" },
      { id: "r3", observedAt: "2026-03-03T09:00:00+09:00" },
      { id: "r4", observedAt: "2026-03-04T09:00:00+09:00" },
    ],
    [],
    {
      names: async () =>
        new Map<string, Name>([
          ["r1", { effectiveTaxonLabel: "アオサギ", displayName: "アオサギ", isAwaitingId: false }],
        ]),
      photoUrls: async () => new Map([["r1", "https://cdn.example/r1.jpg"]]),
    },
  );
  const page = await readPlaceChronicle(deps, "place-1", 2);
  assert.equal(page.count, 4);
  assert.equal(page.items.length, 3);
  assert.deepEqual(page.items.map((item) => item.recordId), ["r4", "r3", "r1"]);
  const appended = page.items.at(-1)!;
  assert.equal(appended.firstDiscovery, true);
  assert.equal(appended.title, "アオサギ");
  assert.equal(appended.href, "/ja/observations/r1");
  assert.equal(appended.thumbnailUrl, "https://cdn.example/r1.jpg");
  assert.equal(page.items[0]!.firstDiscovery, false);
  assert.equal(page.items[1]!.firstDiscovery, false);

  const covered = await readPlaceChronicle(deps, "place-1", 10);
  assert.equal(covered.items.length, 4);
  assert.deepEqual(covered.items.map((item) => item.recordId), ["r4", "r3", "r2", "r1"]);
  assert.deepEqual(covered.items.map((item) => item.firstDiscovery), [false, false, false, true]);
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

test("collapses same-day unidentified records into one row at the latest member's position", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "org1", observedAt: "2026-03-02T11:00:00+09:00", dayKey: "2026-03-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "u3", observedAt: "2026-03-02T10:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u3", thumbnailUrl: "https://cdn.example/u3.jpg" }),
    makeChronicleItem({ recordId: "u2", observedAt: "2026-03-02T09:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u2", thumbnailUrl: "https://cdn.example/u2.jpg" }),
    makeChronicleItem({ recordId: "u1", observedAt: "2026-03-02T08:00:00+09:00", dayKey: "2026-03-02", kind: "unidentified", href: "/ja/observations/u1", thumbnailUrl: "https://cdn.example/u1.jpg" }),
    makeChronicleItem({ recordId: "u4", observedAt: "2026-03-01T10:00:00+09:00", dayKey: "2026-03-01", kind: "unidentified", title: "未同定", href: "/ja/observations/u4", thumbnailUrl: "https://cdn.example/u4.jpg", firstDiscovery: true }),
  ]);
  assert.equal(view.length, 3);
  assert.equal(view[0]!.kind, "organism");
  assert.equal(view[0]!.title, "アオサギ");
  assert.deepEqual(view[1], {
    observedAt: "2026-03-02T10:00:00+09:00",
    title: "未同定の記録（この日3件）",
    href: "/ja/observations/u3",
    thumbUrl: "https://cdn.example/u3.jpg",
    kind: "unidentified",
    tags: [],
  });
  assert.ok(!view.some((item) => item.href === "/ja/observations/u2" || item.href === "/ja/observations/u1"));
  assert.equal(view[2]!.kind, "unidentified");
  assert.equal(view[2]!.title, "未同定");
  assert.equal(view[2]!.href, "/ja/observations/u4");
  assert.deepEqual(view[2]!.tags, ["第一発見"]);
});

test("groups same-day unidentified records even when an organism sits between them", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "u1", observedAt: "2026-05-02T10:00:00+09:00", dayKey: "2026-05-02", kind: "unidentified", href: "/ja/observations/u1", thumbnailUrl: "https://cdn.example/u1.jpg" }),
    makeChronicleItem({ recordId: "org", observedAt: "2026-05-02T09:00:00+09:00", dayKey: "2026-05-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "u2", observedAt: "2026-05-02T08:00:00+09:00", dayKey: "2026-05-02", kind: "unidentified", href: "/ja/observations/u2" }),
  ]);
  assert.equal(view.length, 2);
  assert.equal(view[0]!.title, "未同定の記録（この日2件）");
  assert.equal(view[0]!.href, "/ja/observations/u1");
  assert.equal(view[0]!.thumbUrl, "https://cdn.example/u1.jpg");
  assert.equal(view[1]!.kind, "organism");
  assert.equal(view[1]!.title, "アオサギ");
});

test("never groups organism or kindless records sharing a day", () => {
  const view = toChronicleViewItems([
    makeChronicleItem({ recordId: "o1", observedAt: "2026-06-02T10:00:00+09:00", dayKey: "2026-06-02", kind: "organism", title: "アオサギ" }),
    makeChronicleItem({ recordId: "o2", observedAt: "2026-06-02T09:00:00+09:00", dayKey: "2026-06-02", kind: "organism", title: "ヒヨドリ" }),
    makeChronicleItem({ recordId: "r1", observedAt: "2026-06-02T08:00:00+09:00", dayKey: "2026-06-02", kind: "record", title: "6月2日の記録" }),
    makeChronicleItem({ recordId: "r2", observedAt: "2026-06-02T07:00:00+09:00", dayKey: "2026-06-02", kind: "record", title: "6月2日の記録" }),
  ]);
  assert.deepEqual(view.map((item) => item.kind), ["organism", "organism", null, null]);
  assert.deepEqual(view.map((item) => item.title), ["アオサギ", "ヒヨドリ", "6月2日の記録", "6月2日の記録"]);
});
