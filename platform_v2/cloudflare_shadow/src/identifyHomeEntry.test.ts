import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import { injectIdentifyHomeEntry, renderIdentifyHomeEntry, resolvePreviewIdentCount } from "./identifyHomeEntry";
import worker, { injectStateSplitHome } from "./index";
import { ACCEPTANCE_USER_ID, JOURNEY_USER_ID } from "./journeyAuth";

const page = `<!-- ikimon-home-section:member-next:start --><section data-existing>x</section><!-- ikimon-home-section:member-next:end -->`;

test("count>=1 renders link and count", () => {
  const html = renderIdentifyHomeEntry(7, "ja");
  assert.match(html, /href="\/ja\/identify"/);
  assert.match(html, /同定を手伝う/);
  assert.match(html, /名前がまだの記録が7件/);
  const out = injectIdentifyHomeEntry(page, 7, "ja");
  assert.match(out, /data-home-identify-entry/);
  assert.match(out, /data-existing/);
});

test("count 0 renders nothing and leaves html unchanged", () => {
  assert.equal(renderIdentifyHomeEntry(0, "ja"), "");
  assert.equal(injectIdentifyHomeEntry(page, 0, "ja"), page);
  assert.equal(injectIdentifyHomeEntry(page, Number.NaN, "ja"), page);
});

test("flag off path (count 0) is unchanged html", () => {
  assert.equal(injectIdentifyHomeEntry(page, 0, "en"), page);
});

test("en copy and prefix", () => {
  const html = renderIdentifyHomeEntry(1, "en");
  assert.match(html, /href="\/en\/identify"/);
  assert.match(html, /Help identify/);
  assert.match(html, /1 record still without a name/);
});

test("output is escaped", () => {
  const html = renderIdentifyHomeEntry(3, "es");
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /data-home-identify-count="3"/);
});

test("preview_ident_count is ignored for general users and invalid values, and accepted for admin/journey/acceptance", () => {
  const u3 = new URL("https://ikimon.life/ja/?preview_ident_count=3");
  const u0 = new URL("https://ikimon.life/ja/?preview_ident_count=0");
  assert.equal(resolvePreviewIdentCount(u3, null), null);
  assert.equal(resolvePreviewIdentCount(u3, { userId: "user_regular", roleName: "user", banned: false }), null);
  assert.equal(resolvePreviewIdentCount(u3, { userId: "user_regular", roleName: "Observer", banned: false }), null);
  assert.equal(resolvePreviewIdentCount(u3, { userId: "user_admin", roleName: "admin", banned: true }), null);
  assert.equal(resolvePreviewIdentCount(u3, { userId: "user_admin", roleName: "admin", banned: false }), 3);
  assert.equal(resolvePreviewIdentCount(u0, { userId: "user_admin", roleName: "admin", banned: false }), 0);
  assert.equal(resolvePreviewIdentCount(u3, { userId: JOURNEY_USER_ID, roleName: "Observer", banned: false }), 3);
  assert.equal(resolvePreviewIdentCount(u0, { userId: ACCEPTANCE_USER_ID, roleName: "Observer", banned: false }), 0);
  for (const bad of ["", "-1", "abc", "1.5"]) {
    assert.equal(resolvePreviewIdentCount(new URL(`https://ikimon.life/ja/?preview_ident_count=${bad}`), { userId: "user_admin", roleName: "admin", banned: false }), null);
  }
});

test("injectStateSplitHome overrides identify entry only for preview viewers without writing DB", async () => {
  const stateSplitPage = `<!doctype html><html lang="ja"><body><header data-home-header data-home-auth-state="guest"></header><div data-home-contract="state-split-v1" data-home-auth-state="guest"><div class="home-state-view is-member" data-home-view="member" data-home-draft-owner=""><!-- ikimon-home-section:member-primary:start --><!-- ikimon-home-section:member-primary:end --><!-- ikimon-home-section:member-recent:start --><!-- ikimon-home-section:member-recent:end --><!-- ikimon-home-section:member-next:start --><!-- ikimon-home-section:member-next:end --></div></div></body></html>`;
  let writes = 0;
  const db = {
    prepare() {
      const st = {
        bind: () => st,
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => { writes += 1; throw new Error("unexpected write"); },
      };
      return st;
    },
  };
  const env = { CORE_DB: db, OBS_DB: db, ZUKAN_QUIET_HOME_MODE: "enabled" } as never;

  const regular = await injectStateSplitHome(stateSplitPage, { userId: "user_member", roleName: "user", banned: false } as never, new URL("https://ikimon.life/ja/?preview_ident_count=3"), env);
  assert.doesNotMatch(regular, /data-home-identify-entry|同定を手伝う/);

  for (const viewer of [
    { userId: "user_admin", roleName: "admin", banned: false },
    { userId: JOURNEY_USER_ID, roleName: "Observer", banned: false },
    { userId: ACCEPTANCE_USER_ID, roleName: "Observer", banned: false },
  ]) {
    const zero = await injectStateSplitHome(stateSplitPage, viewer as never, new URL("https://ikimon.life/ja/?preview_ident_count=0"), env);
    assert.doesNotMatch(zero, /data-home-identify-entry|同定を手伝う/, viewer.userId);
    const three = await injectStateSplitHome(stateSplitPage, viewer as never, new URL("https://ikimon.life/ja/?preview_ident_count=3"), env);
    assert.match(three, /data-home-identify-count="3"/, viewer.userId);
    assert.match(three, /同定を手伝う[\s\S]*名前がまだの記録が3件/, viewer.userId);
  }
  assert.equal(writes, 0);
});

test("worker.fetch enforces preview_ident_count rules against real session and DB count without writing", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE auth_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,display_name TEXT,role_name TEXT,rank_label TEXT,banned INTEGER,expires_at TEXT,last_used_at TEXT)");
  sqlite.exec("CREATE TABLE user_profiles(user_id TEXT PRIMARY KEY,display_name TEXT,avatar_object_key TEXT)");
  sqlite.exec("CREATE TABLE observations(observation_id TEXT PRIMARY KEY,owner_user_id TEXT,observed_at TEXT,taxon_label TEXT,public_area_label TEXT,public_cell TEXT,exact_lat REAL,exact_lng REAL,location_accuracy_m REAL,note TEXT,visibility TEXT,emergency_hidden INTEGER DEFAULT 0,ai_candidate_label TEXT,ai_assessment_status TEXT,ai_request_status TEXT)");
  sqlite.exec("CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, asset_count INTEGER NOT NULL DEFAULT 0);");
  sqlite.exec("CREATE TABLE asset_ledger(asset_id TEXT PRIMARY KEY,observation_id TEXT,exif_scrub_state TEXT,public_derivative_key TEXT,uploaded_at TEXT)");
  sqlite.exec("CREATE TABLE observation_ai_review_targets(occurrence_id TEXT PRIMARY KEY,vernacular_name TEXT,scientific_name TEXT,ai_recommended_taxon_name TEXT,source_payload_json TEXT)");
  sqlite.exec("CREATE TABLE observation_identifications(identification_id TEXT PRIMARY KEY,occurrence_id TEXT,actor_user_id TEXT,proposed_name TEXT,is_current INTEGER DEFAULT 1,updated_at TEXT)");
  sqlite.exec("CREATE TABLE observation_data_rights(visit_id TEXT PRIMARY KEY,withdrawal_status TEXT)");
  sqlite.exec("CREATE TABLE user_saved_items(user_id TEXT,object_kind TEXT,object_id TEXT,display_title TEXT,state TEXT,updated_at TEXT)");
  for (const [id, role] of [["user_regular", "user"], ["user_admin", "admin"], [JOURNEY_USER_ID, "Observer"], [ACCEPTANCE_USER_ID, "Observer"]] as const) {
    sqlite.prepare("INSERT INTO auth_sessions VALUES(?,?,?,?,?,?,?,NULL)").run(
      createHash("sha256").update(`tok-${id}`).digest("hex"), id, id, role, null, 0, "2099-01-01T00:00:00.000Z",
    );
  }
  sqlite.prepare("INSERT INTO user_saved_items VALUES('user_regular','identify_v3_skill','bird',?,'active','2026-11-29T00:00:00Z')").run(
    JSON.stringify({ level: "general", source: "declared" }),
  );
  sqlite.prepare("INSERT INTO observations VALUES('obs-need-1','other-owner','2026-11-29T00:00:00Z','スズメ','浜松市','34.70,137.70',NULL,NULL,NULL,NULL,'public',0,NULL,NULL,NULL)").run();
  sqlite.prepare("INSERT INTO observation_ai_review_targets VALUES('obs-need-1','スズメ','Passer montanus','スズメ',NULL)").run();
  sqlite.prepare("INSERT INTO asset_ledger VALUES('a1','obs-need-1','scrubbed','public/obs-need-1.webp','2026-11-29T00:00:00Z')").run();
  let dbWrites = 0;
  const db = {
    prepare(sql: string) {
      const st = (vals: SQLInputValue[] = []) => ({
        bind: (...next: SQLInputValue[]) => st(next),
        async first() { try { return sqlite.prepare(sql).get(...vals) ?? null; } catch { return null; } },
        async all() { try { return { results: sqlite.prepare(sql).all(...vals) }; } catch { return { results: [] }; } },
        async run() {
          if (/UPDATE auth_sessions/u.test(sql)) {
            const res = sqlite.prepare(sql).run(...vals);
            return { success: true, meta: { changes: Number(res.changes) } };
          }
          dbWrites += 1;
          throw new Error(`unexpected write: ${sql}`);
        },
      });
      return st();
    },
  };
  const homeHtml = `<!doctype html><html lang="ja"><head></head><body><header class="site-header"><div class="site-header-actions"></div></header><main><div data-home-contract="state-split-v1" data-home-auth-state="guest"><div class="home-state-view is-member" data-home-view="member" data-home-draft-owner=""><!-- ikimon-home-section:member-primary:start --><!-- ikimon-home-section:member-primary:end --><!-- ikimon-home-section:member-recent:start --><!-- ikimon-home-section:member-recent:end --><!-- ikimon-home-section:member-next:start --><!-- ikimon-home-section:member-next:end --></div></div></main></body></html>`;
  const manifestHash = "b".repeat(64);
  const versionPrefix = `original-ui/versions/${manifestHash}`;
  const htmlKey = "html/ja.html";
  const htmlSha = createHash("sha256").update(homeHtml).digest("hex");
  const manifestBody = JSON.stringify({ items: [{ key: htmlKey, sha256: htmlSha, version_prefix: versionPrefix }] });
  const bucket = {
    async get(key: string) {
      if (key === `${versionPrefix}/manifest.json`) return { body: new Response(manifestBody).body, httpMetadata: { contentType: "application/json" } };
      if (key === `${versionPrefix}/${htmlKey}`) return { body: new Response(homeHtml).body, httpMetadata: { contentType: "text/html; charset=utf-8" }, checksums: { sha256: htmlSha } };
      return null;
    },
  };
  const env = { ENVIRONMENT: "production", IKIMON_UI_MANIFEST_HASH: manifestHash, IDENTIFY_V3_ENABLED: "true", ZUKAN_QUIET_HOME_MODE: "enabled", CORE_DB: db, OBS_DB: db, ASSET_BUCKET: bucket } as never;
  const get = async (user: string, query: string) => {
    const res = await worker.fetch(new Request(`https://ikimon.life/ja/${query}`, { headers: { cookie: `ikimon_v2_session=tok-${user}` } }), env);
    assert.equal(res.status, 200);
    return res.text();
  };
  try {
    const regZero = await get("user_regular", "?preview_ident_count=0");
    assert.match(regZero, /data-home-identify-count="1"/);
    const regThree = await get("user_regular", "?preview_ident_count=3");
    assert.match(regThree, /data-home-identify-count="1"/);

    for (const viewer of ["user_admin", JOURNEY_USER_ID, ACCEPTANCE_USER_ID]) {
      assert.doesNotMatch(await get(viewer, "?preview_ident_count=0"), /data-home-identify-entry|同定を手伝う/);
      const html3 = await get(viewer, "?preview_ident_count=3");
      assert.match(html3, /data-home-identify-count="3"/);
      assert.match(html3, /名前がまだの記録が3件/);
    }
    assert.equal(dbWrites, 0);
  } finally { sqlite.close(); }
});
