import assert from "node:assert/strict";
import test from "node:test";
import { handleMonitoringRoute } from "./monitoringRoutes";
import { loadMonitoringSiteByPlaceId, type MonitoringSiteDb } from "./monitoringSiteStore";
import { chooseReference, pickCompare, remainingTypes, renderPointPage, loadPointPageData, resolveBaselineFromShots } from "./monitoringPointPage";
import { SHOOT_CLIENT, buildMonitoringUpsert, renderShootPage } from "./monitoringShootPage";
import { buildStampRows, seasonCycle, seasonOf, seasonOfIso, type MonitoringDb, type MonitoringShot } from "./monitoringStamps";

const PLACE = "plc_98aaae2aa4bd02fa";
const MAEHARA_PLACE = "plc_edcb66566db21c35";
const point = (point_id: string, label: string, lat: number | null = null, lng: number | null = null) => ({ point_id, label, lat, lng, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" });

const storeRows = (sql: string, binds: unknown[]): unknown[] | null => {
  const id = binds[0];
  if (sql.includes("FROM place_monitoring_settings s")) {
    if (id === PLACE) return [{ place_id: PLACE, canonical_name: "連理", allow_baseline_from_first_shot: 0 }];
    if (id === MAEHARA_PLACE) return [{ place_id: MAEHARA_PLACE, canonical_name: "前原", allow_baseline_from_first_shot: 1 }];
    return [];
  }
  if (sql.includes("FROM place_monitoring_settings")) return [PLACE, MAEHARA_PLACE].filter((place) => binds.length === 0 || place === id).map((place_id) => ({ place_id }));
  if (sql.includes("FROM place_areas")) return id === PLACE ? [{ area_id: "pla_r" }] : id === MAEHARA_PLACE ? [{ area_id: "pla_m" }] : [];
  if (sql.includes("FROM monitoring_points")) {
    if (id === "pla_r") return [point("p1", "連理の木", 34.81435, 137.7327), point("p2", "畑の縁")];
    if (id === "pla_m") return [point("p1", "入口"), point("p2", "林の中央"), point("p3", "林縁"), point("p4", "奥")];
    return [];
  }
  return null;
};

const storeDb: MonitoringSiteDb = {
  prepare(sql: string) {
    return { bind(...binds: unknown[]) { return { async all<T>() { return { results: (storeRows(sql, binds) ?? []) as T[] }; } }; } };
  },
};

const SITE = (await loadMonitoringSiteByPlaceId(storeDb, PLACE))!;
const MAEHARA = (await loadMonitoringSiteByPlaceId(storeDb, MAEHARA_PLACE))!;
const P1 = SITE.points[0]!;
const P2 = SITE.points[1]!;
const OWNER = "user_69bc926c2eca4";
const env = { ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ MONITORING_V1_ENABLED: { state: "allowlist", allowlist: [OWNER], expiresOn: "2026-12-31", removeBy: "2027-01-07" } }) };
const NOW = new Date("2026-11-30T00:00:00Z");
const shot = (id: string, at: string, type: MonitoringShot["shotType"] = "overview", pointId = "p1"): MonitoringShot => ({ observationId: id, pointId, shotType: type, observedAt: at, overlap: "matched" });

test("季節の判定は regionSeason と同じ区切り、冬は12月を翌年にまとめる", () => {
  assert.deepEqual([3, 5, 6, 8, 9, 11, 12, 1, 2].map(seasonOf), [0, 0, 1, 1, 2, 2, 3, 3, 3]);
  assert.equal(seasonOfIso("2026-11-21T03:00:00Z"), 2);
  assert.equal(seasonCycle("2026-12-05T03:00:00Z"), seasonCycle("2027-01-10T03:00:00Z"));
  assert.notEqual(seasonCycle("2026-11-21T03:00:00Z"), seasonCycle("2027-11-21T03:00:00Z"));
});

test("残りの型は今季まだ撮っていない型だけ", () => {
  const p = { ...P1, shotTypes: ["overview", "ground", "canopy"] as const };
  assert.deepEqual(remainingTypes(p, [], NOW), ["overview", "ground", "canopy"]);
  assert.deepEqual(remainingTypes(p, [shot("a", "2026-11-27T01:00:00Z")], NOW), ["ground", "canopy"]);
  assert.deepEqual(remainingTypes(p, [shot("a", "2025-11-27T01:00:00Z"), shot("b", "2026-06-01T01:00:00Z", "ground")], NOW), ["overview", "ground", "canopy"]);
});

test("スタンプは定点×季節で最も早い日、自分の分だけを渡された範囲で", () => {
  const rows = buildStampRows(SITE, [shot("a", "2026-11-27T01:00:00Z"), shot("b", "2026-11-21T01:00:00Z"), shot("c", "2026-06-02T01:00:00Z", "overview", "p2")]);
  assert.equal(rows[0]!.cells[2]!.date, "11/21");
  assert.equal(rows[0]!.cells[0]!.got, false);
  assert.equal(rows[1]!.cells[1]!.got, true);
});

test("比較は見本と別の写真、同じ写真は2回出さない", () => {
  const photos = new Map([["ref", "/u/ref.jpg"], ["a", "/u/a.jpg"], ["b", "/u/b.jpg"], ["dup", "/u/a.jpg"]]);
  const shots = [shot("a", "2026-11-27T01:00:00Z"), shot("ref", "2026-11-26T01:00:00Z"), shot("dup", "2026-11-25T01:00:00Z"), shot("b", "2026-11-21T01:00:00Z")];
  const c = pickCompare(shots, photos, { observationId: "ref", url: "/u/ref.jpg" })!;
  assert.equal(c.current.observationId, "a");
  assert.equal(c.prev.observationId, "b");
  assert.notEqual(c.prev.url, "/u/ref.jpg");
  assert.notEqual(c.current.url, c.prev.url);
  assert.equal(pickCompare([shot("ref", "2026-11-26T01:00:00Z"), shot("a", "2026-11-27T01:00:00Z")], photos, { observationId: "ref", url: "/u/ref.jpg" }), null);
});

test("見本は1番の近くの本人の最新の写真つき記録、無ければ最初の1枚が見本", () => {
  const near = { lat: P1.lat!, lng: P1.lng! };
  const cands = [
    { observationId: "far", lat: P1.lat! + 0.01, lng: P1.lng!, observedAt: "2026-11-28T00:00:00Z" },
    { observationId: "nophoto", ...near, observedAt: "2026-11-27T00:00:00Z" },
    { observationId: "old", ...near, observedAt: "2026-05-01T00:00:00Z" },
    { observationId: "new", ...near, observedAt: "2026-10-01T00:00:00Z" },
  ];
  const photos = new Map([["far", "/f"], ["old", "/o"], ["new", "/n"]]);
  assert.equal(chooseReference(undefined, cands, P1, photos)?.observationId, "new");
  assert.equal(chooseReference(undefined, [], P1, photos), null);
  assert.equal(chooseReference(undefined, cands, P2, photos), null);
});

test("civicContext の形と clientSubmissionId", () => {
  const body = buildMonitoringUpsert({ userId: OWNER, site: SITE, point: P1, shotType: "overview", observedAt: "2026-11-30T01:00:00.000Z", latitude: 34.81435, longitude: 137.7327, accuracyM: 8, clientSubmissionId: "sub-1", revisitOfVisitId: "obs-prev", ghostMode: "lines", overlap: "scene_changed", headingDeg: 90 }) as Record<string, any>;
  assert.equal(body.clientSubmissionId, "sub-1");
  assert.equal(body.siteId, SITE.siteId);
  assert.equal(body.visibility, "public");
  const c = body.civicContext;
  assert.equal(c.contextKind, "monitoring");
  assert.equal(c.activityIntent, "revisit");
  assert.equal(c.fieldId, SITE.siteId);
  assert.equal(c.plotId, "p1");
  assert.equal(c.revisitOfVisitId, "obs-prev");
  assert.equal(c.publicPrecision, "mesh");
  assert.equal(c.audienceScope, "public");
  assert.equal(c.riskLane, "normal");
  assert.deepEqual(c.sourcePayload.monitoring, { v: 1, siteId: SITE.siteId, pointId: "p1", shotType: "overview", headingDeg: 90, ghostMode: "lines", overlap: "scene_changed" });
  const first = buildMonitoringUpsert({ userId: OWNER, site: SITE, point: P1, shotType: "overview", observedAt: "x", latitude: null, longitude: null, accuracyM: null, clientSubmissionId: "s", revisitOfVisitId: null, ghostMode: "off", overlap: "matched", headingDeg: null }) as Record<string, any>;
  assert.equal(first.civicContext.activityIntent, "discover");
});

test("撮影ページ: 3つの見せ方・濃さ・再送で同じ送信ID・\\'なし", () => {
  const html = renderShootPage({ site: SITE, point: P1, shotType: "overview", userId: OWNER, referenceUrl: "/u/ref.jpg", revisitOfVisitId: null, remaining: ["overview"], allTypes: ["overview"] }, "/ja");
  for (const s of ["data-mode=\"photo\"", "data-mode=\"lines\"", "data-mode=\"off\"", "id=\"opa\"", "id=\"refimg\""]) assert.ok(html.includes(s), s);
  assert.ok(!SHOOT_CLIENT.includes("\\'"));
  assert.match(SHOOT_CLIENT, /clientSubmissionId:p\.id/);
  assert.match(SHOOT_CLIENT, /if\(!p\.body\)/);
  assert.match(SHOOT_CLIENT, /publicPrecision:'mesh'/);
  assert.match(SHOOT_CLIENT, /contextKind:'monitoring'/);
  assert.match(SHOOT_CLIENT, /monitoring:\{v:1/);
  assert.doesNotMatch(html, /ZUKAN[ァ-ヶ]|ズカン/);
  const none = renderShootPage({ site: SITE, point: P1, shotType: "overview", userId: OWNER, referenceUrl: null, revisitOfVisitId: null, remaining: ["overview"], allTypes: ["overview"] }, "");
  assert.match(none, /最初の1枚が見本になります/);
  assert.ok(!none.includes("data-mode=\"photo\""));
});

type Row = Record<string, unknown>;
const fakeDb = (handlers: { match: RegExp; rows: Row[] }[], log: { sql: string; binds: unknown[] }[] = []) => ({
  prepare: (sql: string) => ({ bind: (...binds: unknown[]) => ({ all: async () => { log.push({ sql, binds }); return { results: storeRows(sql, binds) ?? handlers.find((h) => h.match.test(sql))?.rows ?? [] }; } }) }),
}) as unknown as MonitoringDb;

test("定点ページ: 本人の記録だけ読み、見本と前回/今回は別の写真", async () => {
  const log: { sql: string; binds: unknown[] }[] = [];
  const payload = (t: string) => JSON.stringify({ monitoring: { v: 1, shotType: t, pointId: "p1" } });
  const db = fakeDb([
    { match: /FROM civic_observation_contexts c JOIN/, rows: [
      { observation_id: "s2", point_id: "p1", observed_at: "2026-11-27T01:00:00Z", payload: payload("overview") },
      { observation_id: "s1", point_id: "p1", observed_at: "2026-11-21T01:00:00Z", payload: payload("overview") },
    ] },
    { match: /FROM observations o/, rows: [{ id: "ref", lat: P1.lat, lng: P1.lng, at: "2026-10-01T00:00:00Z" }] },
  ], log);
  const photos = new Map([["ref", "/u/ref.jpg"], ["s2", "/u/s2.jpg"], ["s1", "/u/s1.jpg"]]);
  const data = await loadPointPageData(db, async () => photos, SITE, P1, OWNER, NOW);
  assert.equal(data.reference?.observationId, "ref");
  assert.equal(data.compare?.prev.observationId, "s1");
  assert.equal(data.compare?.current.observationId, "s2");
  assert.ok(log.some((l) => l.binds.includes(OWNER) && l.binds.includes(SITE.siteId)));
  const html = renderPointPage(data, "/ja");
  const imgs = [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(imgs).size, imgs.length);
  assert.match(html, /定点1/);
  assert.match(html, /width="120" height="90"/);
  assert.match(html, /\.thumb\{flex:none;width:120px;height:90px/);
  assert.doesNotMatch(html, /モニタリング/);
});

test("ルート: 定点・撮影・スタンプ帳。許可外は404、座標なしの定点は撮影404", async () => {
  const run = (path: string, userId: string | null) => handleMonitoringRoute(new Request(`https://example.invalid/ja${path}`), path.split("?")[0]!, { env, readSession: async () => (userId ? { userId } : null), headers: () => ({}), now: NOW, obsDb: fakeDb([]), photoLoader: async () => new Map() });
  const base = `/sites/${SITE.siteId}`;
  assert.equal((await run(`${base}/points/p1`, "user_other"))?.status, 404);
  assert.equal((await run(`${base}/stamps`, null))?.status, 404);
  const point = await run(`${base}/points/p1`, OWNER);
  assert.equal(point?.status, 200);
  assert.match(await point!.text(), /最初の1枚が見本になります/);
  const stamps = await run(`${base}/stamps`, OWNER);
  assert.equal(stamps?.status, 200);
  const sbHtml = await stamps!.text();
  assert.match(sbHtml, /data-stamp-book/);
  assert.match(sbHtml, /href="\/ja\/sites\//);
  assert.equal((await run(`${base}/points/p1/shoot?type=overview`, OWNER))?.status, 200);
  assert.equal((await run(`${base}/points/p2/shoot`, OWNER))?.status, 404);
  const p2 = await run(`${base}/points/p2`, OWNER);
  assert.match(await p2!.text(), /位置未設定/);
  assert.equal((await run(`${base}/points/zz`, OWNER))?.status, 404);
});

test("前原の雑木林（2つめの場所）は位置空の4地点で /sites /points /shoot が200、初回撮影が基準になる", async () => {
  const maehara = MAEHARA;
  assert.ok(maehara, "前原が登録されていること");
  assert.match(maehara.siteId, /^plc_/);
  assert.deepEqual(maehara.points.map((p) => p.label), ["入口", "林の中央", "林縁", "奥"]);
  assert.equal(maehara.points.every((p) => p.lat === null && p.lng === null), true);

  const run = (path: string, userId: string | null, db: MonitoringDb = fakeDb([]), photos = new Map<string, string>()) =>
    handleMonitoringRoute(new Request(`https://example.invalid/ja${path}`), path.split("?")[0]!, {
      env,
      readSession: async () => (userId ? { userId } : null),
      headers: () => ({}),
      now: NOW,
      obsDb: db,
      photoLoader: async () => photos,
    });
  const base = `/sites/${maehara.siteId}`;
  assert.equal((await run(base, null))?.status, 404);
  assert.equal((await run(base, "user_other"))?.status, 404);
  const siteRes = await run(base, OWNER);
  assert.equal(siteRes?.status, 200);
  const siteHtml = await siteRes!.text();
  assert.match(siteHtml, /前原/);
  assert.match(siteHtml, /data-ms-nopoints="1"/);
  for (const label of ["入口", "林の中央", "林縁", "奥"]) assert.ok(!siteHtml.includes(label));

  for (const pt of maehara.points) {
    const ptRes = await run(`${base}/points/${pt.id}`, OWNER);
    assert.equal(ptRes?.status, 200);
    const ptHtml = await ptRes!.text();
    assert.match(ptHtml, /data-cta/);
    const shRes = await run(`${base}/points/${pt.id}/shoot`, OWNER);
    assert.equal(shRes?.status, 200);
    assert.match(await shRes!.text(), /最初の1枚が見本になります/);
  }

  const firstPayload = JSON.stringify({ monitoring: { v: 1, pointId: "p1", shotType: "overview", headingDeg: 135 } });
  const revisitPayload = JSON.stringify({ monitoring: { v: 1, pointId: "p1", shotType: "overview", headingDeg: 138 } });
  const seededDb = fakeDb([
    {
      match: /FROM civic_observation_contexts c JOIN/,
      rows: [
        { observation_id: "obs-3", point_id: "p1", observed_at: "2026-11-30T01:00:00Z", payload: revisitPayload, lat: 34.8152, lng: 137.7342 },
        { observation_id: "obs-2", point_id: "p1", observed_at: "2026-11-28T01:00:00Z", payload: revisitPayload, lat: 34.8151, lng: 137.7341 },
        { observation_id: "obs-1", point_id: "p1", observed_at: "2026-11-25T01:00:00Z", payload: firstPayload, lat: 34.815, lng: 137.734 },
      ],
    },
  ]);
  const photos = new Map([["obs-1", "/u/obs1.jpg"], ["obs-2", "/u/obs2.jpg"], ["obs-3", "/u/obs3.jpg"]]);
  const ptData = await loadPointPageData(seededDb, async () => photos, maehara, maehara.points[0]!, OWNER, NOW);
  assert.equal(ptData.point.lat, 34.815);
  assert.equal(ptData.point.lng, 137.734);
  assert.equal(ptData.point.headingDeg, 135);
  assert.equal(ptData.reference?.observationId, "obs-1");
  assert.equal(ptData.reference?.url, "/u/obs1.jpg");
  assert.equal(ptData.compare?.prev.observationId, "obs-2");
  assert.equal(ptData.compare?.current.observationId, "obs-3");

  const shootAfter = await run(`${base}/points/p1/shoot?type=overview`, OWNER, seededDb, photos);
  assert.equal(shootAfter?.status, 200);
  const shootHtml = await shootAfter!.text();
  assert.match(shootHtml, /id="refimg"[^>]*src="\/u\/obs1\.jpg"/);
  assert.match(shootHtml, /data-mode="photo"/);
  const cfgMatch = shootHtml.match(/<script id="shoot-cfg" type="application\/json">([^<]+)<\/script>/);
  assert.ok(cfgMatch);
  const cfg = JSON.parse(cfgMatch[1]!);
  assert.equal(cfg.lat, 34.815);
  assert.equal(cfg.lng, 137.734);
  assert.equal(cfg.headingDeg, 135);
  assert.equal(cfg.referenceUrl, "/u/obs1.jpg");
});

test("resolveBaselineFromShots: 初回位置・向き・見本写真を基準化し、向きの欠損は最古の有効値で補う。連理の木は変えない", () => {
  const maehara = MAEHARA;
  const p1 = maehara.points[0]!;
  const shots: MonitoringShot[] = [
    { observationId: "m2", pointId: "p1", shotType: "overview", observedAt: "2026-11-28T01:00:00Z", overlap: "matched", lat: 34.8159, lng: 137.7349, headingDeg: 210 },
    { observationId: "m1", pointId: "p1", shotType: "overview", observedAt: "2026-11-25T01:00:00Z", overlap: "matched", lat: 34.815, lng: 137.734, headingDeg: null },
  ];
  const photos = new Map([["m1", "/u/m1.jpg"], ["m2", "/u/m2.jpg"]]);
  const res = resolveBaselineFromShots(maehara, p1, shots, photos);
  assert.equal(res.point.lat, 34.815);
  assert.equal(res.point.lng, 137.734);
  assert.equal(res.point.headingDeg, 210);
  assert.equal(res.reference?.observationId, "m1");
  assert.equal(res.reference?.url, "/u/m1.jpg");

  const renriP2 = resolveBaselineFromShots(SITE, P2, [{ ...shots[0]!, pointId: "p2" }], photos);
  assert.equal(renriP2.point.lat, null);
  assert.equal(renriP2.reference, null);

  const renriP1 = resolveBaselineFromShots(SITE, P1, shots, photos);
  assert.equal(renriP1.point.lat, P1.lat);
  assert.equal(renriP1.reference, null);
});

test("前原の雑木林: 17件以上の再訪があっても初回撮影の写真が見本として読み込まれ、ミニ地図に基準点が描かれる", async () => {
  const maehara = MAEHARA;
  const rows = Array.from({ length: 20 }, (_, i) => {
    const n = 20 - i;
    const day = String(n).padStart(2, "0");
    return {
      observation_id: `obs-${day}`,
      point_id: "p1",
      observed_at: `2026-11-${day}T01:00:00Z`,
      payload: JSON.stringify({ monitoring: { v: 1, pointId: "p1", shotType: "overview", headingDeg: 100 + n } }),
      lat: 34.815 + n * 0.0001,
      lng: 137.734 + n * 0.0001,
    };
  });
  const requestedIds: string[] = [];
  const db = fakeDb([{ match: /FROM civic_observation_contexts c JOIN/, rows }]);
  const data = await loadPointPageData(
    db,
    async (ids) => {
      requestedIds.push(...ids);
      return new Map(ids.map((id) => [id, `/u/${id}.jpg`]));
    },
    maehara,
    maehara.points[0]!,
    OWNER,
    NOW,
  );
  assert.ok(requestedIds.includes("obs-01"));
  assert.equal(data.reference?.observationId, "obs-01");
  assert.equal(data.reference?.url, "/u/obs-01.jpg");
  assert.equal(data.point.lat, 34.8151);
  assert.equal(data.point.lng, 137.7341);
  assert.equal(data.point.headingDeg, 101);
  const html = renderPointPage(data, "/ja");
  assert.match(html, /role="img" aria-label="範囲の中の定点1の位置"/);
  assert.match(html, /<circle /);
  assert.match(html, /向き目安 101°/);
  assert.doesNotMatch(html, /位置未設定/);
});
