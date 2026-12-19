import assert from "node:assert/strict";
import test from "node:test";
import { loadSiteData, type MonitoringDb } from "./monitoringSiteData";
import { renderMonitoringSitePage } from "./monitoringSitePage";
import { loadMonitoringSiteByPlaceId, type MonitoringSiteDb } from "./monitoringSiteStore";

const PLACE = "plc_98aaae2aa4bd02fa";
const MAEHARA_PLACE = "plc_edcb66566db21c35";
const NOW = new Date("2026-11-30T00:00:00Z");
const geometry = { type: "Polygon", coordinates: [[[137.730, 34.812], [137.735, 34.812], [137.730, 34.816], [137.730, 34.812]]] };
const rec = (id: string, lng: number, lat: number, label = "x") => ({ observation_id: id, observed_at: `2026-0${id.length}-05T00:00:00Z`, taxon_label: label, exact_lat: lat, exact_lng: lng });
const point = (point_id: string, label: string, lat: number | null, lng: number | null) => ({ point_id, label, lat, lng, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" });

const storeDb: MonitoringSiteDb = {
  prepare(sql: string) {
    return {
      bind(...binds: unknown[]) {
        return {
          async all<T>() {
            const id = binds[0];
            let results: unknown[] = [];
            if (sql.includes("FROM place_monitoring_settings s")) {
              if (id === PLACE) results = [{ place_id: PLACE, canonical_name: "連理", allow_baseline_from_first_shot: 0 }];
              else if (id === MAEHARA_PLACE) results = [{ place_id: MAEHARA_PLACE, canonical_name: "前原", allow_baseline_from_first_shot: 1 }];
            } else if (sql.includes("FROM place_monitoring_settings")) {
              results = [PLACE, MAEHARA_PLACE].filter((place) => binds.length === 0 || place === id).map((place_id) => ({ place_id }));
            } else if (sql.includes("FROM place_areas")) {
              results = id === PLACE ? [{ area_id: "pla_r" }] : id === MAEHARA_PLACE ? [{ area_id: "pla_m" }] : [];
            } else if (sql.includes("FROM monitoring_points")) {
              if (id === "pla_r") results = [point("p1", "連理の木", 34.81435, 137.7327), point("p2", "畑の縁", null, null)];
              else if (id === "pla_m") results = [point("p1", "入口", null, null), point("p2", "林の中央", null, null), point("p3", "林縁", null, null), point("p4", "奥", null, null)];
            }
            return { results: results as T[] };
          },
        };
      },
    };
  },
};

const SITE = (await loadMonitoringSiteByPlaceId(storeDb, PLACE))!;
const MAEHARA = (await loadMonitoringSiteByPlaceId(storeDb, MAEHARA_PLACE))!;

function fake(opts: { records: unknown[]; votes?: Record<string, string[]>; disputes?: string[]; sensitive?: string[]; shots?: unknown[] }) {
  const sqls: string[] = [];
  const db: MonitoringDb = {
    prepare(sql: string) {
      sqls.push(sql);
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              if (sql.includes("FROM place_boundaries")) results = [];
              else if (sql.includes("production_import_area_polygon_readmodel")) results = [{ field_id: binds[0], entity_key: null, geometry_json: JSON.stringify(geometry) }];
              else if (sql.includes("plot_id")) results = opts.shots ?? [];
              else if (sql.includes("readmodel_public_observations")) results = opts.records;
              else if (sql.includes("FROM observation_identifications")) results = Object.entries(opts.votes ?? {}).filter(([id]) => binds.includes(id)).flatMap(([id, names]) => names.map((n, i) => ({ occurrence_id: id, actor_user_id: `u${i}`, proposed_name: n })));
              else if (sql.includes("observation_identification_disputes")) results = (opts.disputes ?? []).filter((id) => binds.includes(id)).map((id) => ({ occurrence_id: id }));
              else if (sql.includes("gbif_sensitive_taxa")) results = (opts.sensitive ?? []).map((name_key) => ({ name_key }));
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
  return { db, sqls };
}

const two = (n: string) => [n, n];

test("in-range confirmed only: outside polygon, AI-only and disputed are excluded", async () => {
  const { db } = fake({
    records: [rec("a1", 137.731, 34.8125, "アジサイ"), rec("a22", 137.7345, 34.8155, "ツバキ"), rec("a333", 137.731, 34.813, "AIだけ"), rec("a4444", 137.731, 34.8128, "異議"), rec("a55555", 137.7312, 34.8126, "未確認")],
    votes: { a1: two("アジサイ"), a22: two("ツバキ"), a4444: two("ササ"), a55555: ["ヒノキ"] },
    disputes: ["a4444"],
  });
  const data = await loadSiteData(db, SITE, NOW);
  assert.deepEqual(data.species.map((s) => s.name), ["アジサイ"]);
  assert.equal(data.species[0]!.evidenceId, "a1");
  assert.ok(data.boundary);
});

test("public and protected gates are in the records query", async () => {
  const { db, sqls } = fake({ records: [] });
  await loadSiteData(db, SITE, NOW);
  const q = sqls.find((s) => s.includes("readmodel_public_observations"))!;
  assert.match(q, /visibility = 'public'/);
  assert.match(q, /emergency_hidden = 0/);
  assert.match(q, /withdrawal_status/);
  assert.match(q, /risk_lane <> 'normal'/);
  assert.match(q, /audience_scope <> 'public'/);
  const shots = fake({ records: [] });
  await loadSiteData(shots.db, SITE, NOW);
  const s = shots.sqls.find((x) => x.includes("plot_id"))!;
  assert.match(s, /risk_lane = 'normal'/);
  assert.match(s, /visibility = 'public'/);
});

test("rare species is listed without any location", async () => {
  const { db } = fake({ records: [rec("r1", 137.7311, 34.8127, "ヤマトサンショウウオ")], votes: { r1: two("ヤマトサンショウウオ") }, sensitive: ["ヤマトサンショウウオ"] });
  const data = await loadSiteData(db, SITE, NOW);
  assert.equal(data.species.length, 1);
  assert.equal(data.species[0]!.locationHidden, true);
  const html = renderMonitoringSitePage({ site: SITE, data, lang: "ja", authenticated: true });
  assert.match(html, /ヤマトサンショウウオ/);
  assert.ok(!html.includes("34.8127") && !html.includes("137.7311"));
  assert.match(html, /根拠の記録/);
});

test("same photo is never shown twice", async () => {
  const shots = [
    { plot_id: "p1", observation_id: "s1", observed_at: "2026-11-27T00:00:00Z", overlap: null, derivative_key: "derived/a.jpg" },
    { plot_id: "p1", observation_id: "s0", observed_at: "2026-11-21T00:00:00Z", overlap: null, derivative_key: "derived/a.jpg" },
    { plot_id: "p2", observation_id: "s2", observed_at: "2026-11-26T00:00:00Z", overlap: "scene_changed", derivative_key: "derived/a.jpg" },
    { plot_id: "p2", observation_id: "s3", observed_at: "2026-11-20T00:00:00Z", overlap: null, derivative_key: "derived/b.jpg" },
  ];
  const { db } = fake({ records: [], shots });
  const data = await loadSiteData(db, SITE, NOW);
  const html = renderMonitoringSitePage({ site: SITE, data, lang: "ja", authenticated: true });
  const srcs = [...html.matchAll(/<div class="ms-thumb"><img src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(srcs).size, srcs.length);
  assert.deepEqual(srcs, ["/derived-transform/w360/derived/a.jpg", "/derived-transform/w360/derived/b.jpg"]);
  assert.equal(data.points.find((p) => p.id === "p1")!.lastShotAt, "2026-11-27T00:00:00Z");
});

test("no records: empty sections, no invented numbers, unregistered points are hidden as no fixed points", async () => {
  const { db } = fake({ records: [] });
  const data = await loadSiteData(db, SITE, NOW);
  const html = renderMonitoringSitePage({ site: SITE, data, lang: "ja", authenticated: false });
  assert.match(html, /data-ms-empty="species"/);
  assert.match(html, /data-ms-empty="changes"/);
  assert.match(html, /data-ms-empty="timeline"/);
  assert.match(html, /data-ms-nopoints="1"/);
  assert.match(html, /この場所には、まだ定点がありません。/);
  assert.match(html, /data-ms-shoot-place="1"[^>]*href="\/ja\/record\?placeId=plc_98aaae2aa4bd02fa"[^>]*>この場所で撮る/);
  assert.doesNotMatch(html, /data-ms-point="/);
  assert.doesNotMatch(html, /data-ms-pin="/);
  assert.doesNotMatch(html, /位置未設定/);
  assert.match(html, /確認済みの種<span class="ms-count">0種/);
  const none = await loadSiteData(null, SITE, NOW);
  assert.equal(none.boundary, null);
  assert.match(renderMonitoringSitePage({ site: SITE, data: none, lang: "en", authenticated: false }), /not been registered/);
});

test("boundary map is drawn thin and light, and the legend uses 場所の範囲 without 囲い", async () => {
  const shots = [{ plot_id: "p1", observation_id: "s1", observed_at: "2026-12-18T00:00:00Z", overlap: null, derivative_key: "derived/a.jpg" }];
  const { db } = fake({ records: [], shots });
  const data = await loadSiteData(db, SITE, NOW);
  const html = renderMonitoringSitePage({ site: SITE, data, lang: "ja", authenticated: true });
  assert.match(html, /fill="rgba\(36,92,58,0\.05\)" stroke="#245C3A" stroke-width="1\.5"/);
  assert.match(html, /<b>場所の範囲<\/b>/);
  assert.match(html, /data-ms-boundary-note="1">線の内側が、この場所の範囲です。/);
  assert.doesNotMatch(html, /囲い/);
});

test("only fixed points with a position and baseline photo are listed and pinned", async () => {
  const refSite = { ...SITE, points: SITE.points.map((p) => (p.id === "p2" ? { ...p, lat: 34.814, lng: 137.733, referenceObservationIds: { overview: "ref-2" } } : p)) };
  const shots = [{ plot_id: "p1", observation_id: "s1", observed_at: "2026-12-18T00:00:00Z", overlap: null, derivative_key: "derived/a.jpg" }];
  const { db } = fake({ records: [], shots });
  const data = await loadSiteData(db, refSite, NOW);
  const html = renderMonitoringSitePage({ site: refSite, data, lang: "ja", authenticated: true });
  assert.match(html, /data-ms-point="p1"/);
  assert.match(html, /data-ms-pin="p1"/);
  assert.match(html, /data-ms-point="p2"/);
  assert.match(html, /data-ms-pin="p2"/);
  const noBaseline = await loadSiteData(fake({ records: [], shots: [] }).db, SITE, NOW);
  const hidden = renderMonitoringSitePage({ site: SITE, data: noBaseline, lang: "ja", authenticated: true });
  assert.doesNotMatch(hidden, /data-ms-point="p1"/);
  assert.match(hidden, /data-ms-nopoints="1"/);
});

test("site page states put the definition first, link every visit newest-first with 元の記録, use 120x90 photos and offer shoot CTAs", async () => {
  const definition = "定点は、同じ場所・同じ向きで撮り続ける場所です。前回と同じように撮ると、あとから比べられます。変わっていなくても、それ自体が記録です。";
  const shots = [
    { plot_id: "p1", observation_id: "v-old", observed_at: "2026-11-30T00:00:00Z", overlap: null, derivative_key: "derived/old.jpg", taxon_label: "紅葉の終わりごろ" },
    { plot_id: "p1", observation_id: "v-new", observed_at: "2026-12-18T00:00:00Z", overlap: "scene_changed", derivative_key: "derived/new.jpg", taxon_label: "落葉が進んだ状態" },
  ];
  const { db } = fake({ records: [], shots });
  const normalData = await loadSiteData(db, SITE, NOW);
  const normal = renderMonitoringSitePage({ site: SITE, data: normalData, lang: "ja", authenticated: true });
  const defIdx = normal.indexOf(definition);
  assert.ok(defIdx >= 0);
  assert.ok(defIdx < normal.indexOf('class="ms-point-block"'));
  assert.match(normal, /data-ms-definition="1"/);
  assert.match(normal, /<img class="ms-visit-img" src="\/derived-transform\/w360\/derived\/new\.jpg"[^>]*width="120" height="90"/);
  assert.match(normal, /\.ms-visit-img,\.ms-visit-ph\{width:120px;height:90px/);
  const newIdx = normal.indexOf('data-ms-visit="v-new"');
  const oldIdx = normal.indexOf('data-ms-visit="v-old"');
  assert.ok(newIdx > 0 && oldIdx > newIdx);
  assert.match(normal, /href="\/ja\/observations\/v-new"[^>]*>|data-ms-visit="v-new" data-ms-point="p1" href="\/ja\/observations\/v-new"/);
  assert.match(normal, /落葉が進んだ状態/);
  assert.ok((normal.match(/ms-visit-cue/g) ?? []).length >= 2);
  assert.match(normal, /元の記録 ›/);
  assert.match(normal, /data-ms-all-visits="p1"/);
  assert.match(normal, /すべての訪問を見る/);
  assert.match(normal, /data-ms-shoot="p1"[^>]*href="\/ja\/sites\/plc_98aaae2aa4bd02fa\/points\/p1\/shoot\?type=overview"[^>]*>この場所で撮る/);
  assert.doesNotMatch(normal, /モニタリング/);

  const refSite = { ...SITE, points: SITE.points.map((p) => (p.id === "p1" ? { ...p, referenceObservationIds: { overview: "ref-1" } } : p)) };
  const firstData = await loadSiteData(fake({ records: [] }).db, refSite, NOW);
  const first = renderMonitoringSitePage({ site: refSite, data: firstData, lang: "ja", authenticated: true });
  assert.ok(first.indexOf(definition) >= 0);
  assert.ok(first.indexOf(definition) < first.indexOf('class="ms-point-block"'));
  assert.match(first, /まだ撮影がありません。最初の1枚が、この場所の基準になります。/);
  assert.match(first, /最初の1枚を撮る/);
  assert.doesNotMatch(first, /モニタリング/);
  assert.doesNotMatch(first, /data-ms-point="p2"/);

  const noPointsSite = { ...SITE, points: [] };
  const noPointsData = await loadSiteData(fake({ records: [] }).db, noPointsSite, NOW);
  const noPoints = renderMonitoringSitePage({ site: noPointsSite, data: noPointsData, lang: "ja", authenticated: true });
  assert.ok(noPoints.indexOf(definition) >= 0);
  assert.ok(noPoints.indexOf(definition) < noPoints.indexOf("data-ms-nopoints"));
  assert.match(noPoints, /この場所には、まだ定点がありません。/);
  assert.match(noPoints, /data-ms-shoot-place="1"[^>]*href="\/ja\/record\?placeId=plc_98aaae2aa4bd02fa"[^>]*>この場所で撮る/);
  assert.doesNotMatch(noPoints, /モニタリング/);
});

test("前原の雑木林の初回公開撮影でサイト点の位置が有効になり、連理の木の未設定点は変わらない", async () => {
  const maehara = MAEHARA;
  assert.ok(maehara.label);
  const shots = [
    { plot_id: "p1", observation_id: "m2", observed_at: "2026-11-29T00:00:00Z", overlap: null, lat: 34.816, lng: 137.735, derivative_key: "derived/m2.jpg" },
    { plot_id: "p1", observation_id: "m1", observed_at: "2026-11-25T00:00:00Z", overlap: null, lat: 34.815, lng: 137.734, derivative_key: "derived/m1.jpg" },
  ];
  const mData = await loadSiteData(fake({ records: [], shots }).db, maehara, NOW);
  assert.equal(mData.points.find((p) => p.id === "p1")?.hasPosition, true);
  assert.equal(mData.points.find((p) => p.id === "p1")?.lat, 34.815);
  assert.equal(mData.points.find((p) => p.id === "p1")?.lng, 137.734);
  assert.equal(mData.points.find((p) => p.id === "p1")?.lastShotAt, "2026-11-29T00:00:00Z");
  assert.equal(mData.points.find((p) => p.id === "p2")?.hasPosition, false);

  const renriData = await loadSiteData(fake({ records: [], shots: [{ plot_id: "p2", observation_id: "r2", observed_at: "2026-11-25T00:00:00Z", overlap: null, lat: 34.81, lng: 137.73, derivative_key: "derived/r2.jpg" }] }).db, SITE, NOW);
  assert.equal(renriData.points.find((p) => p.id === "p2")?.hasPosition, false);
});
