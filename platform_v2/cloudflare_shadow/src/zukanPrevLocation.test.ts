import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import worker, { renderCloudflareRecordHtml } from "./index";
import { recordPageScriptAsset } from "./recordPageScriptAsset";
import { ZUKAN_PREV_LOCATION_SCRIPT, findPrevLocation, handlePrevLocation, renderPrevLocationSlotHtml } from "./zukanPrevLocation";
import { ZUKAN_RECORD_CAPTURE_SCRIPT } from "./zukanRecordEntry";

function fixture(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, exact_lat REAL, exact_lng REAL, public_area_label TEXT, emergency_hidden INTEGER DEFAULT 0);
    CREATE TABLE observation_write_idempotency (client_submission_id TEXT PRIMARY KEY, user_id TEXT, visit_id TEXT, place_id TEXT, last_seen_at TEXT DEFAULT '');
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, superseded_by_place_id TEXT, public_profile_status TEXT DEFAULT 'published');
  `);
  const db = {
    prepare(sql: string) {
      return {
        bind(...v: unknown[]) {
          return { async all<T>() { return { results: sqlite.prepare(sql).all(...(v as never[])) as T[] }; } };
        },
      };
    },
  };
  const obs = (id: string, user: string, at: string, lat: number | null, lng: number | null, placeId?: string, label: string | null = null) => {
    sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, exact_lat, exact_lng, public_area_label) VALUES (?,?,?,?,?,?)").run(id, user, at, lat, lng, label);
    if (placeId) sqlite.prepare("INSERT INTO observation_write_idempotency (client_submission_id, user_id, visit_id, place_id) VALUES (?,?,?,?)").run(`c-${id}`, user, id, placeId);
  };
  sqlite.prepare("INSERT INTO places (place_id, canonical_name) VALUES ('plc_park', '浜松城公園')").run();
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES ('plc_priv', '非公開の庭', 'private')").run();
  return { db, obs };
}

test("no previous located record returns null prev", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-30T01:00:00.000Z", null, null);
  assert.equal(await findPrevLocation(db, "u1"), null);
  const res = await handlePrevLocation("u1", db);
  assert.deepEqual(await res.json(), { ok: true, prev: null });
});

test("skips unlocated latest record and uses latest located one", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-01T01:00:00.000Z", 34.7, 137.7, undefined, "浜松市");
  obs("o2", "u1", "2026-11-30T01:00:00.000Z", null, null);
  const prev = await findPrevLocation(db, "u1");
  assert.equal(prev?.lat, 34.7);
  assert.equal(prev?.name, "浜松市");
  assert.equal(prev?.placeId, null);
  assert.equal(prev?.recordedAt, "2026-11-01T01:00:00.000Z");
  assert.equal(prev?.sameAsPrevCount, 1);
});

test("only own records are returned", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "other", "2026-11-30T01:00:00.000Z", 35, 139);
  assert.equal(await findPrevLocation(db, "u1"), null);
  obs("o2", "u1", "2026-11-01T01:00:00.000Z", 34, 137);
  assert.equal((await findPrevLocation(db, "u1"))?.lat, 34);
});

test("registered place link is inherited; private place falls back to coordinates", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-30T01:00:00.000Z", 34.71, 137.72, "plc_park");
  const prev = await findPrevLocation(db, "u1");
  assert.equal(prev?.placeId, "plc_park");
  assert.equal(prev?.name, "浜松城公園");
  obs("o2", "u2", "2026-11-30T01:00:00.000Z", 34.71, 137.72, "plc_priv");
  const priv = await findPrevLocation(db, "u2");
  assert.equal(priv?.placeId, null);
  assert.equal(priv?.lat, 34.71);
});

test("sameAsPrevCount counts consecutive same-place records", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-01T00:00:00.000Z", 34.7000, 137.7000, "plc_park");
  obs("o2", "u1", "2026-11-02T00:00:00.000Z", 34.7001, 137.7001, "plc_park");
  obs("o3", "u1", "2026-11-03T00:00:00.000Z", 34.7000, 137.7000, "plc_park");
  assert.equal((await findPrevLocation(db, "u1"))?.sameAsPrevCount, 3);
  obs("o4", "u1", "2026-11-04T00:00:00.000Z", 35.5, 138.5);
  assert.equal((await findPrevLocation(db, "u1"))?.sameAsPrevCount, 1);
  obs("o5", "u3", "2026-11-01T00:00:00.000Z", 34.7000, 137.7000);
  obs("o6", "u3", "2026-11-02T00:00:00.000Z", 34.7005, 137.7005);
  assert.equal((await findPrevLocation(db, "u3"))?.sameAsPrevCount, 2);
});

test("API requires auth", async () => {
  const res = await worker.fetch(new Request("https://shadow.test/api/v1/record/prev-location"), {} as any);
  assert.equal(res.status, 401);
});

test("slot is hidden by default and card applies only via explicit apply button", () => {
  const html = renderPrevLocationSlotHtml({ surface: "record", latSelector: "#a" });
  assert.match(html, /^<span class="zt-pl"[^>]*\shidden>/);
  assert.match(html, /data-zt-pl-open[^>]*>前回の場所を使う</);
  assert.match(html, /data-zt-pl-card[^>]*hidden/);
  assert.match(html, /data-zt-pl-apply>この場所にする</);
  const s = ZUKAN_PREV_LOCATION_SCRIPT;
  assert.match(s, /いつもの場所を使う/);
  assert.match(s, /d >= 10/);
  const openIdx = s.indexOf('open.addEventListener("click"');
  assert.ok(openIdx > 0);
  const openBody = s.slice(openIdx, s.indexOf('slot.querySelector("[data-zt-pl-apply]")'));
  assert.doesNotMatch(openBody, /zt-prevloc-apply/);
  assert.match(s, /slot\.dispatchEvent\(new CustomEvent\("zt-prevloc-apply"/);
  assert.match(s, /if \(!prev\) return;/);
});

test("record page renders slot next to current-location button and script wires apply to form fields", () => {
  const html = renderCloudflareRecordHtml({ userId: "u1", displayName: "t", banned: false } as any, new URL("https://ikimon.life/ja/record"), "n");
  assert.match(html, /id="record-use-location"[^]*?data-zt-prev-loc="record"/);
  assert.match(html, /\.zt-pl-open\{min-height:44px/);
  assert.match(html, /\.zt-pl-row button\{min-height:44px/);
  const js = recordPageScriptAsset().content.toString("utf8");
  assert.match(js, /zt-prevloc-apply/);
  assert.match(js, /form\.elements\.latitude\.value = String\(prev\.lat\)/);
  assert.match(js, /record-place-id/);
});

test("post-save card applies location and link only after apply event", () => {
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /zt-prevloc-apply/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /\/location"/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /\/api\/v1\/record\/links/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /pl\.hidden = placed/);
});
