import assert from "node:assert/strict";
import test from "node:test";
import { applyAudioDecision, buildWalkCandidates, handleWalkRoute, loadWalkCandidates, renderCandidatesPage, WALK_AUDIO_SQL, WALK_PHOTO_SQL } from "./monitoringCandidatesPage";
import { handleMonitoringRoute } from "./monitoringRoutes";
import { loadMonitoringSiteByPlaceId, type MonitoringSiteDb } from "./monitoringSiteStore";
import { WALK_CLIENT_LIB, WALK_CLIENT_SCRIPT, renderWalkPage } from "./monitoringWalkPage";

const PLACE = "plc_98aaae2aa4bd02fa";
const OWNER = "user_69bc926c2eca4";

const storeRows = (sql: string, binds: unknown[]): unknown[] | null => {
  if (sql.includes("FROM place_monitoring_settings s")) return binds[0] === PLACE ? [{ place_id: PLACE, canonical_name: "連理", allow_baseline_from_first_shot: 0 }] : [];
  if (sql.includes("FROM place_monitoring_settings")) return binds.length === 0 || binds[0] === PLACE ? [{ place_id: PLACE }] : [];
  if (sql.includes("FROM place_areas")) return [{ area_id: "pla_1" }];
  if (sql.includes("FROM monitoring_points")) return [
    { point_id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
    { point_id: "p2", label: "畑の縁", lat: null, lng: null, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
  ];
  return null;
};

const storeDb: MonitoringSiteDb = {
  prepare(sql: string) {
    return { bind(...binds: unknown[]) { return { async all<T>() { return { results: (storeRows(sql, binds) ?? []) as T[] }; } }; } };
  },
};

const SITE = (await loadMonitoringSiteByPlaceId(storeDb, PLACE))!;
const rollout = (allow: string[]) => ({ ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ MONITORING_V1_ENABLED: { state: "allowlist", allowlist: allow, expiresOn: "2026-12-31", removeBy: "2027-01-07" } }) });
const NOW = new Date("2026-11-30T00:00:00Z");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ZW: any = new Function(`${WALK_CLIENT_LIB}; return ZW;`)();

test("track payload: field=site, walk flags, distance from points", () => {
  const pts = [{ latitude: 34.81435, longitude: 137.7327 }, { latitude: 34.81445, longitude: 137.7327 }];
  const p = ZW.trackPayload({ sessionId: "w1", userId: OWNER, siteId: SITE.siteId, startedAt: "a", updatedAt: "b", points: pts, underwater: true, intervalSec: 30, triggers: ["motion"] });
  assert.equal(p.sessionId, "w1");
  assert.equal(p.fieldId, SITE.siteId);
  assert.equal(p.sourcePayload.walk_v1, true);
  assert.equal(p.sourcePayload.underwater, true);
  assert.equal(p.sourcePayload.interval_sec, 30);
  assert.ok(p.distanceMeters >= 10 && p.distanceMeters <= 12);
});

test("audio payload: onset clip only, vad attached, idempotent externalId, placeId=site", () => {
  const a = ZW.audioPayload({ sessionId: "w1", userId: OWNER, siteId: SITE.siteId, seq: 3, recordedAt: "t", mimeType: "audio/webm", base64Data: "AAA", bytes: 3, durationSec: 8, lat: 1, lng: 2, vad: ZW.vad(0.2), underwater: false });
  assert.equal(a.externalId, "w1-a3");
  assert.equal(a.placeId, SITE.siteId);
  assert.equal(a.meta.walk.trigger, "onset");
  assert.equal(a.meta.clientVadResult.speechLikely, false);
  assert.equal(ZW.vad(0.9).speechLikely, true);
  assert.equal(a.durationSec, 8);
});

test("photo payload: private, mesh precision, walk session in civic context, no monitoring.v", () => {
  const p = ZW.photoPayload({ sessionId: "w1", userId: OWNER, siteId: SITE.siteId, seq: 2, observedAt: "t", lat: 1, lng: 2, accuracy: 5, trigger: "motion", underwater: false });
  assert.equal(p.visibility, "private");
  assert.equal(p.clientSubmissionId, "w1-p2");
  assert.equal(p.civicContext.publicPrecision, "mesh");
  assert.equal(p.civicContext.sourcePayload.walk.session, "w1");
  assert.equal(p.civicContext.sourcePayload.monitoring, undefined);
});

test("capture decision is event driven; interval is not a trigger on land", () => {
  const base = { now: 100000, lastShotAt: 0, cooldownMs: 15000, onset: false, motion: 0, motionThreshold: 0.12, scene: 0, sceneThreshold: 0.3 };
  assert.equal(ZW.decide(base), null);
  assert.equal(ZW.decide({ ...base, motion: 0.2 }), "motion");
  assert.equal(ZW.decide({ ...base, scene: 0.5 }), "scene");
  assert.equal(ZW.decide({ ...base, onset: true }), "onset");
  assert.equal(ZW.decide({ ...base, motion: 0.5, lastShotAt: 95000 }), null);
  assert.equal(ZW.isOnset(0.1, 0.01), true);
  assert.equal(ZW.isOnset(0.02, 0.001), false);
  assert.ok(ZW.diff(new Uint8ClampedArray([0, 0, 0, 255]), new Uint8ClampedArray([255, 0, 0, 255])) > 0.9);
});

test("client script: no continuous recording, wake lock, endpoints", () => {
  assert.match(WALK_CLIENT_SCRIPT, /\/api\/v1\/tracks\/upsert/);
  assert.match(WALK_CLIENT_SCRIPT, /\/api\/v1\/fieldscan\/audio\/submit/);
  assert.match(WALK_CLIENT_SCRIPT, /wakeLock\.request\('screen'\)/);
  assert.match(WALK_CLIENT_SCRIPT, /setTimeout\(function\(\)\{try\{mr\.stop\(\)/);
  assert.doesNotMatch(WALK_CLIENT_SCRIPT, /mr\.start\(\d+\)/);
  assert.match(WALK_CLIENT_SCRIPT, /if\(st\.underwater&&st\.intervalSec>0\)/);
  assert.doesNotMatch(WALK_CLIENT_SCRIPT, /\\'/);
});

test("walk page: guide card, map, actions and 404 for non-allowlisted", async () => {
  const html = renderWalkPage({ site: SITE, userId: OWNER, lang: "ja", authenticated: true });
  assert.match(html, /data-monitoring-walk="1"/);
  assert.match(html, /data-walk-experience="1"/);
  assert.match(html, /data-walk-state="walk"/);
  assert.match(html, /連理 を歩く/);
  assert.match(html, /class="guide-card"/);
  assert.match(html, /class="guide-map"/);
  assert.match(html, /次の止まり木：連理の木（定点）/);
  assert.match(html, /ついでに撮る/);
  assert.match(html, /音声メモを残す/);
  assert.match(html, /ポケットに入れたままで大丈夫です。止まり木が近づくと、音で知らせます/);
  assert.match(html, /<p class="zk-closing">ここまで<\/p>/);
  assert.doesNotMatch(html, /ZUKANの|ズカン/);
  const path = `/sites/${SITE.siteId}/walk`;
  const run = (userId: string | null, allow: string[]) => handleMonitoringRoute(new Request(`https://example.invalid${path}`), path, { env: rollout(allow), readSession: async () => (userId ? { userId } : null), headers: () => ({}), now: NOW, obsDb: storeDb as never });
  assert.equal((await run(OWNER, [OWNER]))?.status, 200);
  assert.equal((await run("user_other", [OWNER]))?.status, 404);
  assert.equal((await run(null, [OWNER]))?.status, 404);
});

test("candidates never surface human voice or discarded audio, no storage key leaked", () => {
  const items = buildWalkCandidates(
    [
      { segment_id: "a1", recorded_at: "2026-11-28T10:12:00Z", duration_sec: 8, meta_json: "{}", privacy_status: "clean", voice_flag: 0 },
      { segment_id: "voice", recorded_at: "2026-11-28T10:13:00Z", duration_sec: 8, meta_json: "{}", privacy_status: "deleted_human_voice", voice_flag: 1 },
      { segment_id: "flagged", recorded_at: "2026-11-28T10:14:00Z", duration_sec: 8, meta_json: "{}", privacy_status: "clean", voice_flag: 1 },
      { segment_id: "dropped", recorded_at: "2026-11-28T10:15:00Z", duration_sec: 8, meta_json: JSON.stringify({ monitoringWalk: { decision: "drop" } }), privacy_status: "clean", voice_flag: 0, storage_key: "private-audio/secret.webm" },
    ],
    [{ observation_id: "o1", observed_at: "2026-11-28T10:16:00Z", trigger: "motion" }, { observation_id: "o1", observed_at: "2026-11-28T10:16:00Z", trigger: "motion" }, { observation_id: "o2", observed_at: "2026-11-28T10:17:00Z", trigger: "scene", emergency_hidden: 1 }],
    "/ja",
  );
  assert.deepEqual(items.map((i) => i.id), ["a1", "o1"]);
  const html = renderCandidatesPage({ site: SITE, sessionId: "w1", items, lang: "ja", authenticated: true });
  assert.match(html, /data-zc-card="a1"/);
  assert.doesNotMatch(html, /voice|flagged|dropped|private-audio/);
  assert.match(html, /未確認は2件/);
  assert.match(html, /\/api\/v1\/fieldscan\/audio\/segment\/a1/);
});

type Call = { sql: string; binds: unknown[] };
const fakeDb = (rows: { audio?: unknown[]; photo?: unknown[] }, calls: Call[]) => ({
  prepare: (sql: string) => ({
    bind: (...binds: unknown[]) => {
      const store = storeRows(sql, binds);
      if (store === null) calls.push({ sql, binds });
      return { all: async () => ({ results: (store ?? (sql === WALK_AUDIO_SQL ? rows.audio : sql === WALK_PHOTO_SQL ? rows.photo : [])) ?? [] }), run: async () => ({}) };
    },
  }),
});

test("candidates are scoped to own session: queries bind session and user, filter clean/no-voice", async () => {
  const calls: Call[] = [];
  await loadWalkCandidates(fakeDb({}, calls) as never, OWNER, "w1", "/ja");
  assert.equal(calls.length, 2);
  for (const c of calls) assert.deepEqual(c.binds, ["w1", OWNER]);
  assert.match(WALK_AUDIO_SQL, /user_id = \?2/);
  assert.match(WALK_AUDIO_SQL, /privacy_status = 'clean'/);
  assert.match(WALK_AUDIO_SQL, /voice_flag, 0\) = 0/);
  assert.match(WALK_PHOTO_SQL, /owner_user_id = \?2/);
  assert.match(WALK_PHOTO_SQL, /emergency_hidden/);
});

test("decision route: other users see 404, decision scoped to own segment", async () => {
  const calls: Call[] = [];
  const db = fakeDb({}, calls) as never;
  const mk = (path: string, method: string, userId: string | null, body?: unknown, allow = [OWNER]) =>
    handleWalkRoute(new Request(`https://example.invalid${path}`, { method, body: body ? JSON.stringify(body) : undefined }), path, { env: rollout(allow), readSession: async () => (userId ? { userId } : null), headers: () => ({}), obsDb: db, now: NOW });
  const dp = "/api/v1/monitoring/walks/segments/seg1/decision";
  assert.equal((await mk(dp, "POST", "user_other", { decision: "drop" }))?.status, 404);
  assert.equal((await mk(dp, "POST", null, { decision: "drop" }))?.status, 404);
  assert.equal(calls.length, 0);
  assert.equal((await mk(dp, "POST", OWNER, { decision: "bogus" }))?.status, 400);
  assert.equal((await mk(dp, "POST", OWNER, { decision: "drop" }))?.status, 200);
  assert.deepEqual(calls[0]!.binds.slice(2), ["seg1", OWNER]);
  assert.equal(await applyAudioDecision(db, OWNER, "s", "keep", NOW), true);
  const page = await mk("/walks/w1/candidates", "GET", "user_other");
  assert.equal(page?.status, 404);
  const own = await mk("/walks/w1/candidates", "GET", OWNER);
  assert.equal(own?.status, 200);
  assert.match(await own!.text(), /data-monitoring-candidates="w1"/);
  assert.equal(await mk("/places/x", "GET", OWNER), null);
});
