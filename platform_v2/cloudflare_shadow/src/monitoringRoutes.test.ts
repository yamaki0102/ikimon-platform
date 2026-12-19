import assert from "node:assert/strict";
import test from "node:test";
import { handleMonitoringRoute } from "./monitoringRoutes";
import type { MonitoringDb } from "./monitoringSiteData";

const PLACE = "plc_98aaae2aa4bd02fa";
const OWNER = "user_69bc926c2eca4";
const rollout = (state: string, allow: string[]) => JSON.stringify({ MONITORING_V1_ENABLED: { state, allowlist: allow, expiresOn: "2026-12-31", removeBy: "2027-01-07" } });

const storeDb = (): MonitoringDb => ({
  prepare(sql: string) {
    return {
      bind(...binds: unknown[]) {
        return {
          async all<T>() {
            let results: unknown[] = [];
            if (sql.includes("FROM place_monitoring_settings s")) results = binds[0] === PLACE ? [{ place_id: PLACE, canonical_name: "連理", allow_baseline_from_first_shot: 0 }] : [];
            else if (sql.includes("FROM place_monitoring_settings")) results = binds[0] === PLACE ? [{ place_id: PLACE }] : [];
            else if (sql.includes("FROM place_areas")) results = [{ area_id: "pla_1" }];
            else if (sql.includes("FROM monitoring_points")) results = [
              { point_id: "p1", label: "連理の木", lat: 34.81435, lng: 137.7327, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
              { point_id: "p2", label: "畑の縁", lat: null, lng: null, heading_deg: null, shot_types_json: '["overview"]', reference_observation_ids_json: "{}" },
            ];
            return { results: results as T[] };
          },
        };
      },
    };
  },
}) as unknown as MonitoringDb;

const run = (env: { ZUKAN_FEATURE_ROLLOUTS?: string }, userId: string | null, path = `/sites/${PLACE}`) =>
  handleMonitoringRoute(new Request(`https://example.invalid${path}`), path, { env, readSession: async () => (userId ? { userId } : null), headers: () => ({}), now: new Date("2026-11-30T00:00:00Z"), obsDb: storeDb() });

test("switch off -> 404", async () => {
  assert.equal((await run({ ZUKAN_FEATURE_ROLLOUTS: rollout("off", []) }, OWNER))?.status, 404);
  assert.equal((await run({}, OWNER))?.status, 404);
});
test("not allowlisted -> 404", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  assert.equal((await run(env, "user_other"))?.status, 404);
  assert.equal((await run(env, null))?.status, 404);
});
test("owner -> 200, unregistered points are not listed and the place stays shootable", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  const res = await run(env, OWNER);
  assert.equal(res?.status, 200);
  const html = await res!.text();
  assert.ok(!html.includes("連理の木"));
  assert.ok(!html.includes("畑の縁"));
  assert.ok(!html.includes("小川の橋"));
  assert.ok(!html.includes("森の入口"));
  assert.doesNotMatch(html, /位置未設定/);
  assert.match(html, /data-ms-nopoints="1"/);
  assert.match(html, /data-ms-shoot-place="1"[^>]*href="\/ja\/record\?placeId=plc_98aaae2aa4bd02fa"[^>]*>この場所で撮る/);
  assert.match(html, /data-ms-empty="species"/);
  assert.match(html, /定点は、同じ場所・同じ向きで撮り続ける場所です。/);
  assert.doesNotMatch(html, /モニタリング/);
});
test("unknown site -> 404, other path -> null, missing db -> 404", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  assert.equal((await run(env, OWNER, "/sites/unknown"))?.status, 404);
  assert.equal(await run(env, OWNER, "/places/x"), null);
  const noDb = await handleMonitoringRoute(new Request(`https://example.invalid/sites/${PLACE}`), `/sites/${PLACE}`, { env, readSession: async () => ({ userId: OWNER }), headers: () => ({}), now: new Date("2026-11-30T00:00:00Z") });
  assert.equal(noDb?.status, 404);
});
