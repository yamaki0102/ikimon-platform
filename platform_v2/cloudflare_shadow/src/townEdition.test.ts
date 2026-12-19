import assert from "node:assert/strict";
import test from "node:test";
import {
  composeTownEdition,
  loadTownEditionData,
  renderTownEditionPage,
  type TownEditionData,
  type TownEditionRecord,
} from "./townEdition";
import type { RegionSurfaceData } from "./regionSurfaceV1";

const NOW = new Date("2026-12-13T03:00:00Z");
const MOCK_NOW = new Date("2026-12-19T03:00:00Z");
const rec = (id: string, daysAgo: number, photo = true, label: string | null = "スズメ"): TownEditionRecord => ({
  id,
  label,
  observedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  photoUrl: photo ? `/photos/${id}.webp` : null,
});

const recordAt = (id: string, observedAt: string, over: Partial<TownEditionRecord> = {}): TownEditionRecord => ({
  id,
  label: null,
  title: null,
  placeName: null,
  placeId: null,
  observedAt,
  photoUrl: null,
  areaLabel: null,
  ...over,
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

test("render: normal paper has masthead, today quote, hero caption, this week rows, feature, places and listings", () => {
  const recent: TownEditionRecord[] = [
    recordAt("tunnel", "2026-12-19T03:00:00Z", { title: "木のトンネルの入口に朝日が差している", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_29.webp" }),
    recordAt("tracks", "2026-12-19T02:00:00Z", { title: "砂地に残るサギの足跡", placeName: "都田川", placeId: "plc_miyako", areaLabel: "都田町" }),
    recordAt("wagtail", "2026-12-18T03:00:00Z", { title: "芝生の上を歩くハクセキレイ", placeName: "都田川", placeId: "plc_miyako", photoUrl: "/media/gphoto_20.webp" }),
    recordAt("catbami", "2026-12-18T02:00:00Z", { title: "鉢の脇にカタバミの葉が広がっている", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_16.webp" }),
    recordAt("tracks2", "2026-12-17T03:00:00Z", { title: "門の前の砂利に車の轍がついている", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_30.webp" }),
    recordAt("older", "2026-12-10T03:00:00Z", { title: "先週の記録", placeName: "都田川", placeId: "plc_miyako" }),
  ];
  const data = surfaceData({
    recordTotal: 6,
    places: [
      { id: "plc_renri", name: "連理の木の下で", locality: "都田町", kind: "park", reading: "れんりのきのしたで", summary: "農園とレストランと洋菓子店と認可保育園が、ひとつの敷地に集まった場所です。", photoUrl: "/media/gphoto_37.webp" },
      { id: "plc_miyako", name: "都田川", locality: "浜名区", kind: "river", reading: "みやこだがわ", summary: null, photoUrl: null },
      { id: "plc_sanaru", name: "佐鳴湖公園", locality: "中央区", kind: "park", reading: "さなるここうえん", summary: "湖のまわりを歩ける公園です。", photoUrl: null },
      { id: "plc_ryuyo", name: "竜洋昆虫自然観察公園", locality: "磐田市", kind: "park", reading: "りゅうようこんちゅうしぜんかんさつこうえん", summary: "昆虫の展示と、野外の観察池がある公園です。", photoUrl: null },
      { id: "plc_hamamatsu", name: "浜松城公園", locality: "中央区", kind: "park", reading: "はままつじょうこうえん", summary: "浜松城のある公園です。", photoUrl: null },
    ],
    placeTotal: 5,
    eventTotal: 1,
    extEvents: [{ event_id: "e-town", title: "冬の観察会", starts_at: "2027-02-13T09:30:00+09:00", ends_at: null, all_day: false, venue_name: "連理の木の下で", organizer_name: null, url: "https://src.example/e-town", source_name: "S", fetched_at: "2026-12-01" }],
  });
  const composition = composeTownEdition({
    recent, seasonalCandidates: [], neighborRecords: [],
    recordTotal: 6, placeTotal: 5, jobCount: 0, eventCount: 1, now: MOCK_NOW,
  });
  const edition: TownEditionData = {
    area: "浜松市",
    prefecture: "静岡県",
    recent,
    seasonalCandidates: [],
    neighborAreas: [],
    neighborRecords: [],
    features: [{ slug: "winter-miyako", title: "冬の都田川を歩く", lead: "都田川の川沿いの記録を辿りながら、冬の様子をまとめました。", publishedAt: "2026-12-15T00:00:00+09:00" }],
  };
  const html = renderTownEditionPage({ data, edition, composition, lang: "ja", authenticated: false, now: MOCK_NOW });
  assert.match(html, /<h1 class="zk-masthead-name">浜松市<\/h1>/);
  assert.match(html, /<span class="zk-date-num">2026\.12\.19<\/span><br>土曜日/);

  const todayStart = html.indexOf('data-region-edition-today="1"');
  assert.ok(todayStart > 0);
  const todayLine = html.slice(todayStart, html.indexOf("</p>", todayStart));
  assert.match(todayLine, /今日の記録から：/);
  assert.match(todayLine, /砂地に残るサギの足跡/);
  assert.match(todayLine, /\/ja\/observations\/tracks/);
  assert.match(todayLine, /都田川/);
  assert.doesNotMatch(todayLine, /木のトンネル/);

  assert.match(html, /<figure class="zk-hero-photo" data-region-edition-hero="1"><img src="\/media\/gphoto_29\.webp"/);
  assert.match(html, /木のトンネルの入口に朝日が差している。2026\.12\.19 撮影。/);
  assert.match(html, /href="\/ja\/observations\/tunnel">この写真の記録を見る<\/a>/);
  assert.match(html, /（<a class="zk-link" href="\/ja\/places\/plc_renri">連理の木の下で<\/a>）/);

  assert.match(html, /<h2 class="zk-h">今週の記録（12月14日〜20日）<\/h2>/);
  const weekStart = html.indexOf('data-region-edition-section="week"');
  assert.ok(weekStart > 0);
  const weekSection = html.slice(weekStart, html.indexOf("</section>", weekStart));
  const weekRows = [...weekSection.matchAll(/data-region-edition-record="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(weekRows, ["tracks", "wagtail", "catbami", "tracks2"]);
  assert.ok(!weekSection.includes('data-region-edition-record="tunnel"'));
  assert.match(weekSection, /href="\/ja\/records\?view=public">今週の記録をすべて見る<\/a>/);

  assert.match(html, /<h2 class="zk-h">特集<\/h2>/);
  assert.match(html, /data-region-edition-feature="winter-miyako"/);
  assert.match(html, /冬の都田川を歩く/);
  assert.match(html, /都田川の川沿いの記録を辿りながら、冬の様子をまとめました。/);
  assert.match(html, /公開日 2026\.12\.15/);
  assert.match(html, /href="\/ja\/features">特集の一覧を見る<\/a>/);

  assert.match(html, /<h2 class="zk-h">浜松市の場所<\/h2>/);
  const placeIds = [...html.matchAll(/data-region-edition-place="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(placeIds, ["plc_sanaru", "plc_hamamatsu", "plc_miyako", "plc_ryuyo", "plc_renri"]);
  assert.match(html, /<img class="zk-thumb" src="\/media\/gphoto_37\.webp"/);
  assert.match(html, /zk-nophoto-tile">写真なし<\/span>/);
  assert.match(html, /湖のまわりを歩ける公園です。/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/places">場所をすべて見る<\/a>/);

  assert.match(html, /<h2 class="zk-h">催し・募集<\/h2>/);
  assert.match(html, /data-region-edition-listing="event:e-town"/);
  assert.match(html, /zk-nophoto-tile">行事<\/span>/);
  assert.match(html, /冬の観察会/);
  assert.match(html, /2027\.02\.13・連理の木の下で/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/events">催し・募集をすべて見る<\/a>/);

  const closing = html.indexOf("今日の紙面はここまで");
  const back = html.indexOf("ほかの地域を見る");
  const band = html.indexOf('<div class="zk-signup-band"');
  assert.ok(closing > 0 && back > closing && band > back);
  assert.match(html, /href="\/ja\/regions">ほかの地域を見る<\/a>/);
  assert.equal((html.match(/class="zk-signup-band"/g) ?? []).length, 1);
  assert.match(html, /記録を残すには、アカウントが必要です/);
  assert.match(html, /<a class="zk-btn zk-btn-primary" href="\/ja\/register">アカウントを作る<\/a>/);

  const authed = renderTownEditionPage({ data, edition, composition, lang: "ja", authenticated: true, now: MOCK_NOW });
  assert.doesNotMatch(authed, /<div class="zk-signup-band"/);
  assert.match(authed, /今日の紙面はここまで/);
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
  assert.match(html, /2025\.12\.13/);
});

test("render: a few-record paper uses recent records without a see-all link, and hides this week", () => {
  const recent: TownEditionRecord[] = [
    recordAt("tunnel", "2026-12-19T03:00:00Z", { title: "木のトンネルの入口に朝日が差している", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_29.webp" }),
    recordAt("tracks", "2026-12-19T02:00:00Z", { title: "砂地に残るサギの足跡", placeName: "都田川", placeId: "plc_miyako" }),
    recordAt("wagtail", "2026-12-18T03:00:00Z", { title: "芝生の上を歩くハクセキレイ", placeName: "都田川", placeId: "plc_miyako", photoUrl: "/media/gphoto_20.webp" }),
  ];
  const composition = composeTownEdition({ recent, seasonalCandidates: [], neighborRecords: [], recordTotal: 3, placeTotal: 1, jobCount: 0, eventCount: 0, now: MOCK_NOW });
  const html = renderTownEditionPage({
    data: surfaceData({ recordTotal: 3 }),
    edition: { area: "浜松市", prefecture: "静岡県", recent, seasonalCandidates: [], neighborAreas: [], neighborRecords: [] },
    composition,
    lang: "ja",
    authenticated: false,
    now: MOCK_NOW,
  });
  assert.match(html, /<h2 class="zk-h">最近の記録<\/h2>/);
  assert.doesNotMatch(html, /今週の記録/);
  const section = html.slice(html.indexOf('data-region-edition-section="recent"'), html.indexOf("</section>", html.indexOf('data-region-edition-section="recent"')));
  assert.deepEqual([...section.matchAll(/data-region-edition-record="([^"]+)"/g)].map((m) => m[1]), ["tracks", "wagtail"]);
  assert.doesNotMatch(section, /記録をすべて見る/);
});

test("render: this week zero with cumulative records shows recent records and a see-all link", () => {
  const weekZeroNow = new Date("2026-12-26T03:00:00Z");
  const recent: TownEditionRecord[] = [
    recordAt("catbami", "2026-12-18T03:00:00Z", { title: "鉢の脇にカタバミの葉が広がっている", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_16.webp" }),
    recordAt("wagtail", "2026-12-18T02:00:00Z", { title: "芝生の上を歩くハクセキレイ", placeName: "都田川", placeId: "plc_miyako", photoUrl: "/media/gphoto_20.webp" }),
    recordAt("tracks2", "2026-12-17T03:00:00Z", { title: "門の前の砂利に車の轍がついている", placeName: "連理の木の下で", placeId: "plc_renri", photoUrl: "/media/gphoto_30.webp" }),
    recordAt("tracks", "2026-12-16T03:00:00Z", { title: "砂地に残るサギの足跡", placeName: "都田川", placeId: "plc_miyako" }),
  ];
  const composition = composeTownEdition({ recent, seasonalCandidates: [], neighborRecords: [], recordTotal: 5, placeTotal: 1, jobCount: 0, eventCount: 0, now: weekZeroNow });
  const html = renderTownEditionPage({
    data: surfaceData({ recordTotal: 5 }),
    edition: { area: "浜松市", prefecture: "静岡県", recent, seasonalCandidates: [], neighborAreas: [], neighborRecords: [] },
    composition,
    lang: "ja",
    authenticated: false,
    now: weekZeroNow,
  });
  assert.match(html, /<span class="zk-date-num">2026\.12\.26<\/span><br>土曜日/);
  assert.doesNotMatch(html, /data-region-edition-today/);
  assert.match(html, /<h2 class="zk-h">最近の記録<\/h2>/);
  assert.doesNotMatch(html, /今週の記録/);
  assert.match(html, /href="\/ja\/records\?view=public">記録をすべて見る<\/a>/);
  assert.match(html, /data-region-edition-hero="1"><img src="\/media\/gphoto_16\.webp"/);
});

test("render: zero records shows a place-led opening and the neighbor frame without records", () => {
  const neighbor = { ...rec("n1", 4), label: null, areaLabel: "都田町" };
  const composition = composeTownEdition({
    recent: [], seasonalCandidates: [], neighborRecords: [neighbor],
    recordTotal: 0, placeTotal: 1, jobCount: 0, eventCount: 0, now: NOW,
  });
  const html = renderTownEditionPage({
    data: surfaceData({ area: "引佐町", recordTotal: 0, places: [{ id: "plc_1", name: "連理の木の下で", kind: "park", locality: "都田町", reading: "れんりのきのしたで", photoUrl: "/media/renri.webp", summary: "農園とレストランが集まった場所です。" }] }),
    edition: { area: "引佐町", prefecture: "静岡県", recent: [], seasonalCandidates: [], neighborAreas: ["都田町"], neighborRecords: [neighbor] },
    composition,
    lang: "ja",
    authenticated: false,
    now: NOW,
  });
  assert.doesNotMatch(html, /data-region-edition-hero=/);
  assert.match(html, /<figure class="zk-hero-photo" data-region-edition-place-hero="1"><img src="\/media\/renri\.webp"/);
  assert.match(html, /<figcaption><a class="zk-link" href="\/ja\/places\/plc_1">連理の木の下で<\/a><\/figcaption>/);
  assert.match(html, /data-region-edition-lede="1"/);
  assert.match(html, /引佐町の記録は、まだ集まっていません。見つけたものに題と日付を付けて残すと、ここに集まります。/);
  assert.match(html, /となり町から/);
  assert.match(html, /都田町（となり町）/);
  assert.doesNotMatch(html, /data-region-edition-section="(week|recent)"/);
  assert.match(html, /今日の紙面はここまで/);
});

test("render: no events or jobs hides the listings section entirely", () => {
  const recent = [recordAt("tunnel", "2026-12-19T03:00:00Z", { title: "木のトンネルの入口に朝日が差している", placeName: "連理の木の下で", photoUrl: "/media/gphoto_29.webp" })];
  const composition = composeTownEdition({ recent, seasonalCandidates: [], neighborRecords: [], recordTotal: 30, placeTotal: 1, jobCount: 0, eventCount: 0, now: MOCK_NOW });
  const html = renderTownEditionPage({
    data: surfaceData({ eventTotal: 0, events: [], extEvents: [] }),
    edition: { area: "浜松市", prefecture: "静岡県", recent, seasonalCandidates: [], neighborAreas: [], neighborRecords: [] },
    composition,
    lang: "ja",
    authenticated: false,
    now: MOCK_NOW,
  });
  assert.doesNotMatch(html, /催し・募集/);
  assert.doesNotMatch(html, /data-region-edition-section="listings"/);
  assert.match(html, /今日の紙面はここまで/);
});

// --- loader with a fake Db -------------------------------------------------

type Row = Record<string, unknown>;
function fakeDb(fixtures: {
  recordsByArea: Map<string, Row[]>;
  areaCounts: Row[];
  placeRows: Row[];
  linkedRows?: Row[];
  titleRows?: Row[];
  noteRows?: Row[];
  featureRows?: Row[];
}) {
  const prepare = (sql: string) => {
    const runAll = async <T>(binds: unknown[]) => {
      if (sql.includes("WITH pub AS")) return { results: fixtures.areaCounts as T[] };
      if (sql.includes("FROM record_title_index")) return { results: (fixtures.titleRows ?? []) as T[] };
      if (sql.includes("FROM observations WHERE observation_id IN")) return { results: (fixtures.noteRows ?? []) as T[] };
      if (sql.includes("FROM public_feature_entries")) return { results: (fixtures.featureRows ?? []) as T[] };
      if (sql.includes("JOIN places p")) return { results: (fixtures.linkedRows ?? []) as T[] };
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
    };
    return {
      bind: (...binds: unknown[]) => ({ all: () => runAll(binds), first: async <T>() => null as T | null }),
      all: () => runAll([]),
      first: async <T>() => null as T | null,
    };
  };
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

test("loader: record titles, place links and published features are attached to the edition", async () => {
  const rows: Row[] = [
    { observation_id: "n1", taxon_label: "スズメ", observed_at: "2026-12-11T00:00:00Z", area_label: "浜松市" },
    { observation_id: "n2", taxon_label: null, observed_at: "2026-12-10T00:00:00Z", area_label: "浜松市" },
  ];
  const config = JSON.stringify({
    schema: "zukan.public-program-receiver/v1",
    source: "nocosil",
    profile: "feature",
    publicProgramSchema: "ikimon.public-program/v3",
    public_listed: true,
    feature: {
      slug: "winter-miyako",
      lead: "都田川の冬をまとめました。",
      body: [{ type: "paragraph", text: "本文です。" }],
      author: "ZUKAN編集部",
      status: "published",
      publishedAt: "2026-12-15T00:00:00.000Z",
      sortOrder: 0,
      references: { places: [], records: [], species: [] },
    },
  });
  const db = fakeDb({
    recordsByArea: new Map([["浜松市", rows]]),
    areaCounts: [{ area: "浜松市", label: "スズメ", n: 2 }],
    placeRows: [{ municipality: "浜松市", prefecture: "静岡県", locality_label: "静岡県浜松市", metadata_json: null }],
    linkedRows: [{ rid: "n1", lbl: "浜松市", pid: "plc_1", pname: "連理の木の下で" }],
    titleRows: [{ observation_id: "n1", custom_title: "門の前の砂利に車の轍がついている", signboard_title: null }],
    noteRows: [{ observation_id: "n2", note: "朝の光の中の記録\n二行目" }],
    featureRows: [{ session_id: "fs1", title: "冬の都田川を歩く", started_at: "2026-12-15T00:00:00Z", config_json: config }],
  });
  const photoLoader = async (ids: readonly string[]) => new Map(ids.map((id) => [id, `/photos/${id}.webp`]));
  const data = await loadTownEditionData(db, "浜松市", photoLoader, 2, MOCK_NOW);
  assert.equal(data.recent[0]?.title, "門の前の砂利に車の轍がついている");
  assert.equal(data.recent[0]?.placeName, "連理の木の下で");
  assert.equal(data.recent[0]?.placeId, "plc_1");
  assert.equal(data.recent[1]?.title, "朝の光の中の記録 二行目");
  assert.equal(data.features?.[0]?.slug, "winter-miyako");
  assert.equal(data.features?.[0]?.title, "冬の都田川を歩く");
});
