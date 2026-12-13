import assert from "node:assert/strict";
import test from "node:test";
import {
  composeTownEdition,
  loadTownEditionData,
  renderTownEditionPage,
  type TownEditionRecord,
} from "./townEdition";
import type { RegionSurfaceData } from "./regionSurfaceV1";

const NOW = new Date("2026-12-13T03:00:00Z");
const rec = (id: string, daysAgo: number, photo = true, label: string | null = "スズメ"): TownEditionRecord => ({
  id,
  label,
  observedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  photoUrl: photo ? `/photos/${id}.webp` : null,
});

test("compose: a fresh photo record becomes the hero and the rest are arrivals", () => {
  const c = composeTownEdition({
    recent: [rec("a", 2), rec("b", 5), rec("c", 9)],
    seasonalCandidates: [],
    neighborRecords: [],
    recordTotal: 30, placeTotal: 3, jobCount: 1, eventCount: 0, now: NOW,
  });
  assert.equal(c.hero?.id, "a");
  assert.equal(c.hero?.seasonal, false);
  assert.deepEqual(c.arrivals.map((r) => r.id), ["b", "c"]);
  assert.equal(c.showNeighbor, false);
  assert.equal(c.inviteFirst, false);
});

test("compose: when nothing is fresh, the hero falls back to this season's own past record", () => {
  const c = composeTownEdition({
    recent: [rec("a", 100), rec("b", 120)],
    seasonalCandidates: [rec("s1", 380)],
    neighborRecords: [],
    recordTotal: 30, placeTotal: 3, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.hero?.id, "s1");
  assert.equal(c.hero?.seasonal, true);
});

test("compose: without a seasonal candidate, an old own record still leads with its true date", () => {
  const c = composeTownEdition({
    recent: [rec("a", 100)],
    seasonalCandidates: [],
    neighborRecords: [],
    recordTotal: 5, placeTotal: 0, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.hero?.id, "a");
  assert.equal(c.hero?.seasonal, false);
});

test("compose: a record without a photo never becomes the hero", () => {
  const c = composeTownEdition({
    recent: [rec("a", 1, false), rec("b", 3)],
    seasonalCandidates: [],
    neighborRecords: [],
    recordTotal: 5, placeTotal: 0, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.hero?.id, "b");
  assert.deepEqual(c.arrivals.map((r) => r.id), ["a"]);
});

test("compose: a zero-record town invites the first photo and shows the neighbor frame", () => {
  const c = composeTownEdition({
    recent: [],
    seasonalCandidates: [],
    neighborRecords: [{ ...rec("n1", 4), areaLabel: "都田町" }],
    recordTotal: 0, placeTotal: 2, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.hero, null);
  assert.equal(c.inviteFirst, true);
  assert.equal(c.showNeighbor, true);
});

test("compose: a stale town shows the neighbor frame even with records of its own", () => {
  const c = composeTownEdition({
    recent: [rec("a", 200)],
    seasonalCandidates: [],
    neighborRecords: [{ ...rec("n1", 4), areaLabel: "都田町" }],
    recordTotal: 12, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.showNeighbor, true);
  assert.equal(c.inviteFirst, false);
});

test("compose: a thin paper promotes the basics", () => {
  const c = composeTownEdition({
    recent: [rec("a", 2)],
    seasonalCandidates: [],
    neighborRecords: [],
    recordTotal: 1, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  assert.equal(c.promoteBasics, true);
});

const surfaceData = (over: Partial<RegionSurfaceData> = {}): RegionSurfaceData => ({
  area: "浜松市",
  recordTotal: 30,
  species: [],
  places: [{ id: "plc_1", name: "連理の木の下で", locality: "都田町", kind: "park" }],
  placeTotal: 1,
  events: [],
  eventTotal: 0,
  ...over,
});

test("render: the edition carries the masthead, hero, arrivals, places and basics", () => {
  const recent = [rec("a", 2), rec("b", 5)];
  const composition = composeTownEdition({
    recent, seasonalCandidates: [], neighborRecords: [],
    recordTotal: 30, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  const html = renderTownEditionPage({
    data: surfaceData(),
    edition: { area: "浜松市", prefecture: "静岡県", recent, seasonalCandidates: [], neighborAreas: [], neighborRecords: [] },
    composition,
    lang: "ja",
    authenticated: false,
    now: NOW,
  });
  assert.match(html, /地方版・静岡県/);
  assert.match(html, /<h1 class="te-title">浜松市<\/h1>/);
  assert.match(html, /te-hero/);
  assert.match(html, /町の新着/);
  assert.match(html, /連理の木の下で/);
  assert.match(html, /町のきほん/);
  assert.doesNotMatch(html, /季節の記録/);
});

test("render: a seasonal hero is labeled and dated truthfully", () => {
  const seasonal = rec("s1", 365);
  const composition = composeTownEdition({
    recent: [rec("a", 100)], seasonalCandidates: [seasonal], neighborRecords: [],
    recordTotal: 30, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  const html = renderTownEditionPage({
    data: surfaceData(),
    edition: { area: "浜松市", prefecture: "静岡県", recent: [], seasonalCandidates: [seasonal], neighborAreas: [], neighborRecords: [] },
    composition,
    lang: "ja",
    authenticated: false,
    now: NOW,
  });
  assert.match(html, /季節の記録/);
  assert.match(html, /2025年12月/);
});

test("render: a zero-record town has no hero and names the neighbor area on borrowed rows", () => {
  const neighbor = { ...rec("n1", 4), areaLabel: "都田町" };
  const composition = composeTownEdition({
    recent: [], seasonalCandidates: [], neighborRecords: [neighbor],
    recordTotal: 0, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  const html = renderTownEditionPage({
    data: surfaceData({ recordTotal: 0 }),
    edition: { area: "引佐町", prefecture: "静岡県", recent: [], seasonalCandidates: [], neighborAreas: ["都田町"], neighborRecords: [neighbor] },
    composition,
    lang: "ja",
    authenticated: false,
    now: NOW,
  });
  assert.doesNotMatch(html, /<article class="te-hero">/);
  assert.match(html, /となり町から/);
  assert.match(html, /都田町（となり町）/);
  assert.match(html, /この町の最初の1枚を/);
});

// --- loader with a fake Db -------------------------------------------------

type Row = Record<string, unknown>;
function fakeDb(fixtures: {
  recordsByArea: Map<string, Row[]>;
  areaCounts: Row[];
  placeRows: Row[];
  cityPlaceRows?: Row[];
  linkedRows?: Row[];
}) {
  const prepare = (sql: string) => ({
    bind: (...binds: unknown[]) => ({
      all: async <T>() => {
        if (sql.includes("WITH pub AS")) return { results: fixtures.areaCounts as T[] };
        if (sql.includes("locality_label LIKE")) return { results: (fixtures.cityPlaceRows ?? []) as T[] };
        if (sql.includes("JOIN readmodel_public_observations")) return { results: (fixtures.linkedRows ?? []) as T[] };
        if (sql.includes("FROM places WHERE public_profile_status")) return { results: fixtures.placeRows as T[] };
        if (sql.includes("public_area_label IN")) {
          const wanted = new Set(binds.map((b) => String(b)));
          let rows = [...fixtures.recordsByArea.values()].flat().filter((r) => wanted.has(String(r.area_label ?? "")) || wanted.has(String(r.observation_id)));
          rows.sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at)));
          const monthMatch = /IN \((\d+(?:, \d+)*)\)/.exec(sql.slice(sql.indexOf("substr")));
          if (monthMatch) {
            const months = monthMatch[1]!.split(", ").map(Number);
            rows = rows.filter((r) => months.includes(Number(String(r.observed_at).slice(5, 7))));
          }
          const limitMatch = /LIMIT (\d+)/.exec(sql);
          if (limitMatch) rows = rows.slice(0, Number(limitMatch[1]));
          return { results: rows as T[] };
        }
        if (sql.includes("public_area_label = ?1")) {
          const area = String(binds[0]);
          let rows = fixtures.recordsByArea.get(area) ?? [];
          const monthMatch = /IN \((\d+(?:, \d+)*)\)/.exec(sql);
          if (monthMatch) {
            const months = monthMatch[1]!.split(", ").map(Number);
            rows = rows.filter((r) => months.includes(Number(String(r.observed_at).slice(5, 7))));
          }
          const limitMatch = /LIMIT (\d+)/.exec(sql);
          if (limitMatch) rows = rows.slice(0, Number(limitMatch[1]));
          return { results: rows as T[] };
        }
        return { results: [] as T[] };
      },
      first: async <T>() => null as T | null,
    }),
  });
  return { prepare } as never;
}

test("render: neighbor rows are titled with the neighbor area, never the page area", () => {
  const data = surfaceData({ area: "引佐町", recordTotal: 0, placeTotal: 0, places: [] });
  const neighbor = { ...rec("n1", 5), label: null, areaLabel: "浜松市" };
  const composition = composeTownEdition({ recent: [], seasonalCandidates: [], neighborRecords: [neighbor], recordTotal: 0, placeTotal: 0, jobCount: 0, eventCount: 0, now: NOW });
  const html = renderTownEditionPage({ data, edition: { area: "引佐町", prefecture: "静岡県", recent: [], seasonalCandidates: [], neighborAreas: ["浜松市"], neighborRecords: [neighbor] }, composition, lang: "ja", authenticated: false, now: NOW });
  const start = html.indexOf("となり町から");
  const section = html.slice(start, html.indexOf("</section>", start));
  assert.match(section, /浜松市の記録/);
  assert.doesNotMatch(section, /引佐町の記録/);
});

test("render: rows use the place name when there is no species label, and never repeat the area name as a title", () => {
  const withPlace = { ...rec("p1", 2), label: null, placeName: "連理の木の下で" };
  const bare = { ...rec("p2", 4), label: null, placeName: null };
  const hero = { ...rec("p0", 1), label: null, placeName: "連理の木の下で" };
  const composition = composeTownEdition({ recent: [hero, withPlace, bare], seasonalCandidates: [], neighborRecords: [], recordTotal: 30, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW });
  const html = renderTownEditionPage({ data: surfaceData(), edition: { area: "浜松市", prefecture: "静岡県", recent: [hero, withPlace, bare], seasonalCandidates: [], neighborAreas: [], neighborRecords: [] }, composition, lang: "ja", authenticated: false, now: NOW });
  const body = html.slice(html.indexOf("<main"));
  assert.doesNotMatch(body, /浜松市の記録/);
  assert.match(body, /連理の木の下で/);
});

test("render: a hero without a label or place is headlined by its date", () => {
  const bare = { ...rec("h0", 2), label: null, placeName: null };
  const composition = composeTownEdition({ recent: [bare], seasonalCandidates: [], neighborRecords: [], recordTotal: 5, placeTotal: 0, jobCount: 0, eventCount: 0, now: NOW });
  const html = renderTownEditionPage({ data: surfaceData(), edition: { area: "浜松市", prefecture: "静岡県", recent: [bare], seasonalCandidates: [], neighborAreas: [], neighborRecords: [] }, composition, lang: "ja", authenticated: false, now: NOW });
  const body = html.slice(html.indexOf("<main"));
  assert.match(body, /12月11日の記録/);
  assert.doesNotMatch(body, /浜松市の記録/);
});

test("render: the record CTA anchor carries a class so the app-experience link rule cannot recolor it", () => {
  const recent = [rec("a", 2)];
  const composition = composeTownEdition({ recent, seasonalCandidates: [], neighborRecords: [], recordTotal: 30, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW });
  const html = renderTownEditionPage({ data: surfaceData(), edition: { area: "浜松市", prefecture: "静岡県", recent, seasonalCandidates: [], neighborAreas: [], neighborRecords: [] }, composition, lang: "ja", authenticated: false, now: NOW });
  assert.match(html, /<a class="te-cta-btn" href="\/ja\/record">この地域で記録する<\/a>/);
});

test("loader: recent and seasonal records come from the town itself, photos attached", async () => {
  const rows: Row[] = [
    { observation_id: "new1", taxon_label: "スズメ", observed_at: "2026-12-11T00:00:00Z" },
    { observation_id: "old1", taxon_label: "リュウノウギク", observed_at: "2025-12-05T00:00:00Z" },
    { observation_id: "sum1", taxon_label: "アジサイ", observed_at: "2026-06-05T00:00:00Z" },
  ];
  const db = fakeDb({
    recordsByArea: new Map([["浜松市", rows]]),
    areaCounts: [{ area: "浜松市", label: "スズメ", n: 3 }],
    placeRows: [{ municipality: "浜松市", prefecture: "静岡県", locality_label: "静岡県浜松市", metadata_json: null }],
  });
  const photoLoader = async (ids: readonly string[]) => new Map(ids.map((id) => [id, `/photos/${id}.webp`]));
  const data = await loadTownEditionData(db, "浜松市", photoLoader, 3, NOW);
  assert.deepEqual(data.recent.map((r) => r.id), ["new1", "old1", "sum1"]);
  assert.equal(data.recent[0]?.photoUrl, "/photos/new1.webp");
  // December is winter: the seasonal window is 12/1/2, so only December rows qualify.
  assert.deepEqual(data.seasonalCandidates.map((r) => r.id), ["new1", "old1"]);
  assert.equal(data.prefecture, "静岡県");
  assert.deepEqual(data.neighborRecords, []);
});

test("loader: a city's pool includes records labeled with its towns and records linked to its places", async () => {
  const cityRows: Row[] = [
    { observation_id: "c1", taxon_label: "スズメ", observed_at: "2026-12-10T00:00:00Z", area_label: "浜松市" },
  ];
  const townRows: Row[] = [
    { observation_id: "t1", taxon_label: null, observed_at: "2026-12-11T00:00:00Z", area_label: "都田町" },
    { observation_id: "t2", taxon_label: null, observed_at: "2026-12-09T00:00:00Z", area_label: null },
  ];
  const db = fakeDb({
    recordsByArea: new Map([["浜松市", cityRows], ["都田町", townRows]]),
    areaCounts: [{ area: "浜松市", label: "スズメ", n: 3 }],
    placeRows: [{ municipality: "浜松市", prefecture: "静岡県", locality_label: "静岡県浜松市", metadata_json: null }],
    cityPlaceRows: [{ place_id: "plc1" }],
    linkedRows: [{ rid: "t1", lbl: "都田町" }, { rid: "t2", lbl: null }],
  });
  const photoLoader = async (ids: readonly string[]) => new Map(ids.map((id) => [id, `/photos/${id}.webp`]));
  const data = await loadTownEditionData(db, "浜松市", photoLoader, 3, NOW);
  assert.deepEqual(data.recent.map((r) => r.id), ["t1", "c1", "t2"]);
  assert.equal(data.recent[0]?.areaLabel, "都田町");
  assert.equal(data.recent[1]?.areaLabel, null);
  assert.equal(data.recent[2]?.areaLabel, null);
});

test("loader: place names and the area scope only follow confirmed, place-precision memberships", async () => {
  const sqls: string[] = [];
  const db = {
    prepare: (sql: string) => {
      sqls.push(sql);
      return {
        bind: (...binds: unknown[]) => ({
          all: async <T>() => {
            if (sql.includes("public_area_label = ?1")) {
              return { results: [{ observation_id: "x1", taxon_label: null, observed_at: "2026-12-11T00:00:00Z", area_label: "浜松市" }] as T[] };
            }
            return { results: [] as T[] };
          },
          first: async <T>() => null as T | null,
        }),
      };
    },
  } as never;
  const photoLoader = async (ids: readonly string[]) => new Map<string, string>();
  await loadTownEditionData(db, "浜松市", photoLoader, 1, NOW);
  const membershipSqls = sqls.filter((s) => s.includes("record_place_memberships"));
  assert.ok(membershipSqls.length >= 2);
  for (const s of membershipSqls) {
    assert.match(s, /membership_state = 'confirmed'/);
    assert.match(s, /public_precision = 'place'/);
  }
});
