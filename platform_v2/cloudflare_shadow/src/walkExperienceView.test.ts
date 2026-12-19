import assert from "node:assert/strict";
import test from "node:test";
import { handleMonitoringRoute } from "./monitoringRoutes";
import { renderWalkPage } from "./monitoringWalkPage";
import { buildWalkCandidates, renderCandidatesPage } from "./monitoringCandidatesPage";
import { loadWalkExperienceView, walkExperienceClient, type WalkExperienceView } from "./walkExperienceView";
import type { MonitoringSite } from "./monitoringSites";
import type { SiteData } from "./monitoringSiteData";

const OWNER = "user_69bc926c2eca4";
const PLACE = "plc_98aaae2aa4bd02fa";

const SITE: MonitoringSite = {
  siteId: PLACE,
  label: "連理の木の下で",
  allowBaselineFromFirstShot: false,
  points: [
    { id: "p1", seq: 1, label: "連理の木", lat: 34.81435, lng: 137.7327, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: { overview: "obs-ref" } },
    { id: "p2", seq: 2, label: "畑の縁", lat: 34.8145, lng: 137.7328, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: {} },
    { id: "p3", seq: 3, label: "森の入口", lat: null, lng: null, headingDeg: null, shotTypes: ["overview"], referenceObservationIds: { overview: "obs-3" } },
  ],
};

const SAMPLE_VIEW: WalkExperienceView = {
  guideSpots: [{ spotNo: 29, name: "木のトンネル", script: "まっすぐ進んで、木のトンネルの先です。", lat: 34.814, lng: 137.733 }],
  stops: [{
    id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327,
    baselineObservationId: "obs-ref", baselinePhotoUrl: "/media/guide/gphoto_37_renri_tree_s2",
    baselineObservedAt: "2026-12-18T00:00:00Z", baselineAuthorName: "まっきー",
    todayPhotoUrl: "/media/today.jpg", todayObservedAt: "2026-12-19T00:00:00Z",
  }],
  after: {
    dateIso: "2026-12-19",
    stop: {
      id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327,
      baselinePhotoUrl: "/media/guide/gphoto_37_renri_tree_s2", baselineObservedAt: "2026-12-18T00:00:00Z", baselineAuthorName: "まっきー",
    },
    photoRow: { title: "木のトンネル", observedAt: "2026-12-19T00:00:00Z", photoUrl: "/media/guide/gphoto_29_tree_tunnel_entrance_s2" },
    audioMemo: { placeLabel: "畑の縁", durationSec: 42 },
    prevAuthorName: "まっきー",
  },
  quietRecords: [
    { title: "芝生の上を歩くハクセキレイ", placeName: "都田川", observedAt: "2026-12-18T00:00:00Z", photoUrl: "/media/guide/gphoto_20_wagtail_on_lawn_blueberry_s2" },
    { title: "サギの足跡", placeName: "都田川", observedAt: "2026-12-19T00:00:00Z", photoUrl: null },
  ],
  progress: 0.38,
  remainingSec: 40,
};

const render = (state: "walk" | "point" | "after" | "quiet", site: MonitoringSite = SITE) =>
  renderWalkPage({ site, userId: OWNER, lang: "ja", authenticated: true, view: SAMPLE_VIEW, state, now: new Date("2026-12-19T00:00:00Z") });

test("walk state: guide card, route map, next stop chip, actions and closing match the confirmed design", () => {
  const html = render("walk");
  assert.match(html, /data-walk-state="walk"/);
  assert.match(html, /<h2 class="zk-h">連理の木の下で を歩く<\/h2>/);
  assert.match(html, /<div class="g-title"[^>]*>木のトンネルについて<\/div>/);
  assert.match(html, /音声ガイド ・ あと約40秒 ・ 画面を消しても続きます（ロック画面から操作できます）/);
  assert.match(html, /class="guide-bar"[^>]*><i[^>]*style="width:38%"/);
  assert.match(html, /ポケットに入れたままで大丈夫です。止まり木が近づくと、音で知らせます/);
  assert.match(html, /aria-label="歩行の経路と次の止まり木を示す地図"/);
  assert.match(html, /次の止まり木：連理の木（定点）まで あと約\d+m/);
  assert.match(html, /まっすぐ進んで、木のトンネルの先です。/);
  assert.match(html, />ついでに撮る<\/a>/);
  assert.match(html, />音声メモを残す<\/a>/);
  assert.match(html, /音声メモは、押したときだけ録ります。人の声が入ったものは、公開しない形が既定です。/);
  assert.match(html, /<p class="zk-closing">ここまで<\/p>/);
  assert.match(html, /mediaSession/);
  assert.match(html, /navigator\.geolocation\.watchPosition/);
  assert.doesNotMatch(html, /畑の縁|森の入口/);
  assert.match(html, /data-ms-pin="p1"/);
  assert.match(html, /fill="rgba\(36,92,58,0\.05\)" stroke="#245C3A" stroke-width="1\.5"/);
});

test("point state: baseline overlay, sender and date, rule, shoot and voice memo actions", () => {
  const html = render("point");
  assert.match(html, /<h2 class="zk-h"[^>]*>連理の木（定点）<\/h2>/);
  assert.match(html, /着きました。ガイドは止まっています/);
  assert.match(html, /<div class="shoot-frame" data-walk-point-moment="1"/);
  assert.match(html, /<img class="base" src="\/media\/guide\/gphoto_37_renri_tree_s2" alt="前の人が撮った基準の写真"/);
  assert.equal((html.match(/class="corner"/g) ?? []).length, 4);
  assert.match(html, /前の人の1枚を重ねています/);
  assert.match(html, /この写真は、まっきーさんが 2026年12月18日に撮った1枚です。/);
  assert.match(html, /同じ場所・同じ向きで重ねて撮ると、その1枚が次の人の基準になります。変わっていなくても、それ自体が記録です。/);
  assert.match(html, /href="\/ja\/sites\/plc_98aaae2aa4bd02fa\/points\/p1\/shoot\?type=overview"[^>]*>ここで撮る/);
  assert.match(html, />音声メモを残す<\/a>/);
  const noPhoto = renderWalkPage({ site: SITE, userId: OWNER, lang: "ja", authenticated: true, state: "point", now: new Date("2026-12-19T00:00:00Z"), view: { ...SAMPLE_VIEW, stops: [{ ...SAMPLE_VIEW.stops![0]!, baselinePhotoUrl: null }] } });
  assert.match(noPhoto, /写真なし/);
});

test("after state: flipbook comparison, walk rows, audio memo privacy, handoff and nav spacing", () => {
  const html = render("after");
  assert.match(html, /<h2 class="zk-h">今日の歩行<\/h2>/);
  assert.match(html, /連理の木の下で ・ 2026年12月19日/);
  assert.match(html, /<h3 class="zk-h-small">連理の木（定点）：前と今日<\/h3>/);
  assert.match(html, /<figcaption[^>]*>前 ・ 2026\.12\.18（まっきーさん）<\/figcaption>/);
  assert.match(html, /<figcaption[^>]*>今日 ・ 2026\.12\.19（あなた）<\/figcaption>/);
  assert.match(html, /切り替えて比べられます。今日の1枚が、この定点の次の基準になります。/);
  assert.match(html, />木のトンネルの記録<\/div>/);
  assert.match(html, /歩きながら撮影 ・ 2026\.12\.19/);
  assert.match(html, /音声メモ（0:42）/);
  assert.match(html, /畑の縁で録音 ・ 非公開で残しています（公開は自分で選べます）/);
  assert.match(html, /今日は、まっきーさんの記録の続きを歩きました。今日の1枚は、次の人の歩行につながります。/);
  assert.match(html, /\.wk-after\{padding-bottom:110px\}/);
  assert.match(html, /\.wk-page\{[^}]*padding-bottom:96px/);
  assert.match(html, /<p class="zk-closing">ここまで<\/p>/);
});

test("quiet state: no-guide place shows records with honest no-photo state and no guide card", () => {
  const quietSite: MonitoringSite = { ...SITE, siteId: "plc_miyako", label: "都田川", points: [] };
  const html = render("quiet", quietSite);
  assert.match(html, /data-walk-state="quiet"/);
  assert.match(html, /<h2 class="zk-h">都田川 を歩く<\/h2>/);
  assert.match(html, /この場所には音声ガイドがありません。これまでの記録が、代わりの案内になります/);
  assert.match(html, />芝生の上を歩くハクセキレイの記録<\/div>/);
  assert.match(html, /都田川 ・ 2026\.12\.18 ・ この近くで見つかりました/);
  assert.match(html, />サギの足跡の記録<\/div>/);
  assert.match(html, /都田川 ・ 2026\.12\.19 ・ この近くで見つかりました/);
  assert.match(html, /写真なし/);
  assert.match(html, /近づくと知らせます。見つけたら、撮って残してください。ガイドがなくても、歩行はできます。/);
  assert.doesNotMatch(html, /class="guide-card"/);
});

test("view loader: only registered fixed points become stops; route guide spots only; baseline photo, quiet records and private memo load", async () => {
  const data: SiteData = {
    boundary: null,
    points: [
      { id: "p1", seq: 1, label: "連理の木", lat: 34.81435, lng: 137.7327, hasPosition: true, shotTypes: ["overview"], lastShotAt: "2026-12-18T00:00:00Z" },
      { id: "p2", seq: 2, label: "畑の縁", lat: 34.8145, lng: 137.7328, hasPosition: true, shotTypes: ["overview"], lastShotAt: null },
      { id: "p3", seq: 3, label: "森の入口", lat: null, lng: null, hasPosition: false, shotTypes: ["overview"], lastShotAt: null },
    ],
    species: [], changes: [], timeline: [],
    visits: [
      { observationId: "obs-ref", pointId: "p1", observedAt: "2026-12-18T00:00:00Z", photoUrl: "/derived/ref.jpg", note: "落葉が進んだ状態" },
      { observationId: "obs-today", pointId: "p1", observedAt: "2026-12-19T00:00:00Z", photoUrl: "/derived/today.jpg", note: "今日の様子" },
    ],
  };
  const sqlLog: string[] = [];
  const db = {
    prepare(sql: string) {
      sqlLog.push(sql);
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              if (sql.includes("FROM place_guide_spots") && sql.includes("ORDER BY sort_order")) {
                const all = [
                  { spot_id: "s30", spot_no: 30, name: "門", body: "門の前です。", lat: 34.813, lng: 137.732, visibility: "A" },
                  { spot_id: "s29", spot_no: 29, name: "木のトンネル", body: "まっすぐ進んで、木のトンネルの先です。", lat: 34.814, lng: 137.733, visibility: "A" },
                  { spot_id: "s37", spot_no: 37, name: "連理の木", body: "太い木です。", lat: 34.8143, lng: 137.7327, visibility: "A" },
                  { spot_id: "s14", spot_no: 14, name: "コンポスト", body: "読む図鑑です。", lat: null, lng: null, visibility: "B" },
                ];
                results = all.filter((s) => (binds[0] === PLACE || binds[0] === "plc_miyako") && (s.visibility === "A" || s.visibility === "B"));
              } else if (sql.includes("FROM place_guide_spot_photos")) {
                results = [{ photo_id: "gphoto_29_tree_tunnel_entrance_s2", spot_id: "s29" }];
              } else if (sql.includes("FROM readmodel_public_observations")) {
                results = [{ observation_id: "q1", observed_at: "2026-12-18T00:00:00Z", taxon_label: "ハクセキレイ", public_area_label: "連理の木の下で" }];
              } else if (sql.includes("FROM record_title_index")) {
                results = [{ observation_id: "q1", custom_title: "芝生の上を歩くハクセキレイ", signboard_title: null }];
              } else if (sql.includes("FROM fieldscan_audio_segments")) {
                results = [{ segment_id: "a1", recorded_at: "2026-12-19T01:00:00Z", duration_sec: 42, meta_json: JSON.stringify({ placeLabel: "畑の縁" }) }];
              }
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
  const photos = new Map<string, string>([["obs-ref", "/media/guide/gphoto_37_renri_tree_s2"], ["obs-today", "/media/today.jpg"], ["q1", "/media/guide/gphoto_20"]]);
  const view = await loadWalkExperienceView({
    db,
    site: SITE,
    data,
    photoLoader: async () => photos,
    userId: OWNER,
    now: new Date("2026-12-19T00:00:00Z"),
  });
  assert.deepEqual(view.guideSpots?.map((s) => s.name), ["門", "木のトンネル", "連理の木"]);
  assert.deepEqual(view.stops?.map((s) => s.id), ["p1"]);
  assert.equal(view.stops?.[0]?.baselinePhotoUrl, "/media/guide/gphoto_37_renri_tree_s2");
  assert.equal(view.stops?.[0]?.baselineObservedAt, "2026-12-18T00:00:00Z");
  assert.equal(view.stops?.[0]?.todayPhotoUrl, "/media/today.jpg");
  assert.equal(view.quietRecords?.[0]?.title, "芝生の上を歩くハクセキレイ");
  assert.equal(view.quietRecords?.[0]?.photoUrl, "/media/guide/gphoto_20");
  assert.equal(view.after?.audioMemo?.durationSec, 42);
  assert.equal(view.after?.audioMemo?.placeLabel, "畑の縁");
  assert.equal(view.after?.photoRow?.title, "木のトンネル");
});

function routeDb(rows: { guides?: unknown[]; photos?: unknown[]; quiet?: unknown[]; audio?: unknown[]; shots?: unknown[] }) {
  return {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              const id = binds[0];
              let results: unknown[] = [];
              if (sql.includes("FROM place_monitoring_settings s")) results = id === PLACE ? [{ place_id: PLACE, canonical_name: "連理の木の下で", allow_baseline_from_first_shot: 0 }] : [];
              else if (sql.includes("FROM place_monitoring_settings")) results = id === PLACE ? [{ place_id: PLACE }] : [];
              else if (sql.includes("FROM place_areas")) results = id === PLACE ? [{ area_id: "pla_r" }] : [];
              else if (sql.includes("FROM monitoring_points")) results = id === "pla_r" ? [
                { point_id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: '{"overview":"obs-ref"}' },
                { point_id: "p2", label: "畑の縁", lat: 34.8145, lng: 137.7328, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
              ] : [];
              else if (sql.includes("FROM place_guide_spots") && sql.includes("ORDER BY sort_order")) results = rows.guides ?? [];
              else if (sql.includes("FROM place_guide_spot_photos")) results = rows.photos ?? [];
              else if (sql.includes("FROM civic_observation_contexts c JOIN")) results = rows.shots ?? [];
              else if (sql.includes("readmodel_public_observations")) results = rows.quiet ?? [];
              else if (sql.includes("record_title_index")) results = [];
              else if (sql.includes("fieldscan_audio_segments")) results = rows.audio ?? [];
              else if (sql.includes("FROM place_boundaries")) results = [];
              else if (sql.includes("FROM observations o WHERE o.owner_user_id")) results = [];
              else if (sql.includes("observation_identifications")) results = [];
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
}

const GUIDES = [
  { spot_id: "s30", spot_no: 30, name: "門", body: "門の前です。", lat: 34.813, lng: 137.732, visibility: "A" },
  { spot_id: "s29", spot_no: 29, name: "木のトンネル", body: "まっすぐ進んで、木のトンネルの先です。", lat: 34.814, lng: 137.733, visibility: "A" },
  { spot_id: "s37", spot_no: 37, name: "連理の木", body: "太い木です。", lat: 34.8143, lng: 137.7327, visibility: "A" },
];
const SHOTS = [{ plot_id: "p1", observation_id: "obs-ref", observed_at: "2026-12-18T00:00:00Z", overlap: null, taxon_label: null, lat: 34.81435, lng: 137.7327, derivative_key: "derived/ref.jpg" }];
const AUDIO = [{ segment_id: "a1", recorded_at: "2026-12-19T01:00:00Z", duration_sec: 42, meta_json: JSON.stringify({ placeLabel: "畑の縁" }) }];

test("route: /sites/:id/walk renders the walk experience and only registered stops; point/after routes render the flow", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ MONITORING_V1_ENABLED: { state: "allowlist", allowlist: [OWNER], expiresOn: "2026-12-31", removeBy: "2027-01-07" } }) };
  const db = routeDb({ guides: GUIDES, photos: [{ photo_id: "gphoto_29_tree_tunnel_entrance_s2", spot_id: "s29" }], shots: SHOTS, audio: AUDIO });
  const photos = new Map<string, string>([["obs-ref", "/media/guide/gphoto_37_renri_tree_s2"]]);
  const call = (path: string) => handleMonitoringRoute(new Request(`https://example.invalid/ja${path}`), path.split("?")[0]!, {
    env, readSession: async () => ({ userId: OWNER }), headers: () => ({}), now: new Date("2026-12-19T00:00:00Z"), obsDb: db as never, photoLoader: async () => photos,
  });
  const walkRes = await call(`/sites/${PLACE}/walk`);
  assert.equal(walkRes?.status, 200);
  const walkHtml = await walkRes!.text();
  assert.match(walkHtml, /data-walk-state="walk"/);
  assert.match(walkHtml, /木のトンネルについて/);
  assert.match(walkHtml, /連理の木（定点）まで あと約/);
  assert.match(walkHtml, /音声ガイド ・ あと約40秒/);
  assert.ok(walkHtml.includes("連理の木"), "registered stop appears");
  assert.ok(!walkHtml.includes("畑の縁"), "unregistered point is not a stop");

  const pointHtml = await (await call(`/sites/${PLACE}/walk/point`))!.text();
  assert.match(pointHtml, /着きました。ガイドは止まっています/);
  assert.match(pointHtml, /前の人の1枚を重ねています/);
  assert.match(pointHtml, /この写真は、前の人が 2026年12月18日に撮った1枚です。/);

  const afterHtml = await (await call(`/sites/${PLACE}/walk/after`))!.text();
  assert.match(afterHtml, /今日の歩行/);
  assert.match(afterHtml, /前 ・ 2026\.12\.18/);
  assert.match(afterHtml, /今日 ・ 2026\.12\.19（あなた）/);
  assert.match(afterHtml, /音声メモ（0:42）/);
  assert.match(afterHtml, /畑の縁で録音 ・ 非公開で残しています（公開は自分で選べます）/);

  const siteHtml = await (await call(`/sites/${PLACE}`))!.text();
  assert.match(siteHtml, /data-walk-experience="1"/);
  assert.match(siteHtml, /data-walk-state="walk"/);
  assert.match(siteHtml, /木のトンネルについて/);
  assert.ok(!siteHtml.includes('data-ms-point="p2"'), "unregistered point is hidden from the site page");

  const pointPageHtml = await (await call(`/sites/${PLACE}/points/p1`))!.text();
  assert.match(pointPageHtml, /data-walk-state="point"/);
  assert.match(pointPageHtml, /着きました。ガイドは止まっています/);
  assert.match(pointPageHtml, /前の人の1枚を重ねています/);
  assert.match(pointPageHtml, /ここで撮る/);

  const afterSiteHtml = await (await call(`/sites/${PLACE}?state=after`))!.text();
  assert.match(afterSiteHtml, /data-walk-state="after"/);
  assert.match(afterSiteHtml, /連理の木（定点）：前と今日/);
});


test("candidates page carries the after-walk flipbook and explicit private voice memo without leaking discarded audio", () => {
  const items = buildWalkCandidates(
    [
      { segment_id: "a1", recorded_at: "2026-12-19T01:00:00Z", duration_sec: 42, meta_json: JSON.stringify({ monitoringWalk: { placeLabel: "畑の縁" } }), privacy_status: "clean", voice_flag: 0 },
      { segment_id: "discarded", recorded_at: "2026-12-19T01:01:00Z", duration_sec: 10, meta_json: JSON.stringify({ placeLabel: "畑の縁" }), privacy_status: "clean", voice_flag: 1 },
    ],
    [{ observation_id: "o1", observed_at: "2026-12-19T01:02:00Z", trigger: "motion" }],
    "/ja",
  );
  const html = renderCandidatesPage({ site: SITE, sessionId: "w1", items, lang: "ja", authenticated: true });
  assert.match(html, /data-walk-state="after"/);
  assert.match(html, /<h2 class="zk-h">今日の歩行<\/h2>/);
  assert.match(html, /音声メモ（0:42）/);
  assert.match(html, /畑の縁で録音 ・ 非公開で残しています（公開は自分で選べます）/);
  assert.match(html, /\.wk-after\{padding-bottom:110px\}/);
  assert.ok(!html.includes("discarded"));
  assert.match(html, /data-monitoring-candidates="w1"/);
});


test("walk guide client script parses and wires lock-screen controls, GPS cue and explicit voice memo", () => {
  const script = walkExperienceClient({
    lang: "ja", siteId: PLACE, siteLabel: "連理の木の下で", nextStopId: "p1", nextStopLat: 34.81435, nextStopLng: 137.7327,
    guideTitle: "木のトンネルについて", guideScript: "まっすぐ進んで、木のトンネルの先です。", totalSec: 120, remainingSec: 40, audioUrl: "/media/guide/guide.mp3",
    nextStopLabel: "連理の木（定点）",
  });
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /mediaSession/);
  assert.match(script, /setActionHandler\('play'/);
  assert.match(script, /speechSynthesis/);
  assert.match(script, /watchPosition/);
  assert.match(script, /function bearing\(/);
  assert.match(script, /data-walk-direction/);
  assert.match(script, /Notification/);
  assert.match(script, /MediaRecorder/);
  assert.match(script, /\/api\/v1\/fieldscan\/audio\/submit/);
  assert.match(script, /音声メモ|voice/);
});
