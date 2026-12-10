import assert from "node:assert/strict";
import test from "node:test";
import { handleMonitoringRoute } from "./monitoringRoutes";
import { MONITORING_SITES } from "./monitoringSites";

const SITE = MONITORING_SITES[0]!.siteId;
const OWNER = "user_69bc926c2eca4";
const rollout = (state: string, allow: string[]) => JSON.stringify({ MONITORING_V1_ENABLED: { state, allowlist: allow, expiresOn: "2026-12-31", removeBy: "2027-01-07" } });
const run = (env: { ZUKAN_FEATURE_ROLLOUTS?: string }, userId: string | null, path = `/sites/${SITE}`) =>
  handleMonitoringRoute(new Request(`https://example.invalid${path}`), path, { env, readSession: async () => (userId ? { userId } : null), headers: () => ({}), now: new Date("2026-11-30T00:00:00Z") });

test("switch off -> 404", async () => {
  assert.equal((await run({ ZUKAN_FEATURE_ROLLOUTS: rollout("off", []) }, OWNER))?.status, 404);
  assert.equal((await run({}, OWNER))?.status, 404);
});
test("not allowlisted -> 404", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  assert.equal((await run(env, "user_other"))?.status, 404);
  assert.equal((await run(env, null))?.status, 404);
});
test("owner -> 200, unset points listed without position", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  const res = await run(env, OWNER);
  assert.equal(res?.status, 200);
  const html = await res!.text();
  assert.match(html, /連理の木/);
  assert.match(html, /畑の縁/);
  assert.ok(!html.includes("小川の橋"));
  assert.ok(!html.includes("森の入口"));
  assert.match(html, /位置未設定/);
  assert.match(html, /data-ms-empty="species"/);
});
test("unknown site -> 404, other path -> null", async () => {
  const env = { ZUKAN_FEATURE_ROLLOUTS: rollout("allowlist", [OWNER]) };
  assert.equal((await run(env, OWNER, "/sites/unknown"))?.status, 404);
  assert.equal(await run(env, OWNER, "/places/x"), null);
});
