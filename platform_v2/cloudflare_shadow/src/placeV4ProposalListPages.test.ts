import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import {
  PLACE_V4_PROPOSAL_LIST_STYLES,
  PLACE_V4_PROPOSAL_STATUS_LABELS,
  formatPlaceV4ProposalCard,
  loadPlaceV4MyProposalsPageData,
  loadPlaceV4ReviewPageData,
  placeV4DecisionErrorMessage,
  placeV4MyProposalsPath,
  placeV4ProposalStatusLabel,
  placeV4ReviewPath,
  renderPlaceV4MyProposalsPage,
  renderPlaceV4ReviewPage,
} from "./placeV4ProposalListPages";
import { placeV4ProposePath } from "./placeV4ProposePage";

function applySqlDir(db: DatabaseSync, dir: string) {
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const raw = readFileSync(path.join(dir, name), "utf8");
    const cleaned = raw
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    db.exec(cleaned);
  }
}

function wrapDb(raw: DatabaseSync) {
  const execStmt = (sql: string, args: unknown[]) => ({
    async first<T>() {
      return (raw.prepare(sql).get(...(args as any[])) as T | undefined) ?? null;
    },
    async all<T>() {
      return { success: true, results: raw.prepare(sql).all(...(args as any[])) as T[], meta: {} };
    },
    async run() {
      return { success: true, results: [], meta: raw.prepare(sql).run(...(args as any[])) };
    },
  });
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return execStmt(sql, args);
        },
        ...execStmt(sql, []),
      };
    },
    async batch(stmts: Array<{ run?: () => Promise<unknown> }>) {
      const out = [];
      for (const st of stmts) out.push(st.run ? await st.run() : { success: true, results: [] });
      return out;
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
}

function createHarness() {
  const core = new DatabaseSync(":memory:");
  const obs = new DatabaseSync(":memory:");
  const migRoot = path.resolve(import.meta.dirname, "../migrations");
  applySqlDir(core, path.join(migRoot, "core"));
  applySqlDir(obs, path.join(migRoot, "observations"));

  const mintUser = (userId: string, displayName: string, roleName = "Observer", banned = 0) => {
    const token = createHmac("sha256", "test-secret").update(userId).digest("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, '2026-12-01T00:00:00Z')").run(userId);
    core
      .prepare(
        "INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(userId, `${userId}@example.invalid`, null, displayName, roleName, banned, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");
    core
      .prepare(
        "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at, created_at) VALUES (?,?,?,?,?,?,?)",
      )
      .run(tokenHash, userId, displayName, roleName, banned, "2099-01-01T00:00:00.000Z", "2026-12-01T00:00:00Z");
    return `ikimon_v2_session=${token}`;
  };

  const allowlistedCookie = mintUser("user_69bc926c2eca4", "みなと");
  const ownerCookie = mintUser("user_owner_1", "はな");
  const stewardCookie = mintUser("user_steward_1", "たろう");
  const expiredMgrCookie = mintUser("user_expired_mgr_1", "きゅう");
  const recorderCookie = mintUser("user_recorder_1", "そら");
  const outsiderCookie = mintUser("user_outsider_1", "そと");

  const polygon = JSON.stringify({
    type: "Polygon",
    coordinates: [[[137.73, 34.7], [137.74, 34.7], [137.74, 34.71], [137.73, 34.71], [137.73, 34.7]]],
  });

  const seedPlace = (id: string, name: string, locality: string | null, status = "published", locMode = "place") => {
    obs
      .prepare(
        "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
      )
      .run(id, "park", name, name, locality, status);
    obs
      .prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility, public_location_mode) VALUES (?,?,?,?)")
      .run(`pol_${id}`, id, status === "private" ? "private" : "public", locMode);
    if (status === "published") {
      obs
        .prepare(
          "INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?,?,?,?,?)",
        )
        .run(`sr_${id}`, id, "owner_registered", `src_${id}`, "verified");
      obs
        .prepare(
          "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id, validation_state) VALUES (?,?,?,?,?,?,?,?,?,1,?,'verified')",
        )
        .run(`bnd_${id}`, id, "Polygon", polygon, "owner_registered", 137.73, 137.74, 34.7, 34.71, `sr_${id}`);
    }
  };

  seedPlace("plc_owned", "みどりの広場", "静岡県浜松市浜名区");
  seedPlace("plc_empty", "しずかな公園", "静岡県浜松市中央区");
  seedPlace("plc_hidden_loc", "ひみつの湿地", "秘密の番地9-9-9", "published", "hidden");
  seedPlace("plc_private", "非公開場所", null, "private");

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
    )
    .run("plc_nopolicy_loc", "park", "ポリシーの無い公園", "ポリシーの無い公園", "無ポリシーの番地7-7-7", "published");
  obs
    .prepare(
      "INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?,?,?,?,?)",
    )
    .run("sr_plc_nopolicy_loc", "plc_nopolicy_loc", "owner_registered", "src_plc_nopolicy_loc", "verified");
  obs
    .prepare(
      "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id, validation_state) VALUES (?,?,?,?,?,?,?,?,?,1,?,'verified')",
    )
    .run("bnd_plc_nopolicy_loc", "plc_nopolicy_loc", "Polygon", polygon, "owner_registered", 137.73, 137.74, 34.7, 34.71, "sr_plc_nopolicy_loc");
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_nopolicy', 'plc_nopolicy_loc', 'user_owner_1', 'owner')")
    .run();

  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_1', 'plc_owned', 'user_owner_1', 'owner')")
    .run();
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_2', 'plc_owned', 'user_steward_1', 'steward')")
    .run();
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role, expires_at) VALUES ('mgr_3', 'plc_owned', 'user_expired_mgr_1', 'owner', '2020-01-01T00:00:00.000Z')")
    .run();
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_4', 'plc_empty', 'user_owner_1', 'owner')")
    .run();
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_5', 'plc_hidden_loc', 'user_owner_1', 'owner')")
    .run();
  obs
    .prepare("INSERT INTO place_category_assignments (place_id, primary_category, status, source, decided_at) VALUES ('plc_owned', 'nature', 'confirmed', 'owner', '2026-12-01T00:00:00Z')")
    .run();

  const insertProposal = obs.prepare(
    `INSERT INTO place_correction_proposals (
       proposal_id, place_id, proposer_user_id, proposal_type, proposed_payload_json,
       proposal_status, review_note, reviewed_by_user_id, reviewed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  insertProposal.run(
    "prop_hours_pending",
    "plc_owned",
    "user_69bc926c2eca4",
    "hours",
    JSON.stringify({
      currentValue: "9時から17時まで",
      proposedValue: "9時から18時まで",
      evidence: { kind: "on_site", note: "現地の案内板を見た" },
      photoRef: { assetId: "asset_1", observationId: "obs_1" },
    }),
    "pending",
    null,
    null,
    null,
    "2026-11-29T02:00:00.000Z",
    "2026-11-29T02:00:00.000Z",
  );
  insertProposal.run(
    "prop_nopolicy_address",
    "plc_nopolicy_loc",
    "user_69bc926c2eca4",
    "address",
    JSON.stringify({ currentValue: "無ポリシーの番地7-7-7", proposedValue: "新しい住所1-1" }),
    "pending",
    null,
    null,
    null,
    "2026-11-29T02:00:00.000Z",
    "2026-11-29T02:00:00.000Z",
  );
  insertProposal.run(
    "prop_facility_pending",
    "plc_owned",
    "user_recorder_1",
    "facility",
    JSON.stringify({
      facilityKind: "toilet",
      action: "add",
      note: "入口のそば",
      evidence: { kind: "on_site", note: "現地で見た" },
    }),
    "pending",
    null,
    null,
    null,
    "2026-11-28T02:00:00.000Z",
    "2026-11-28T02:00:00.000Z",
  );
  insertProposal.run(
    "prop_applied_self",
    "plc_owned",
    "user_69bc926c2eca4",
    "classification",
    JSON.stringify({
      primaryCategory: "play",
      evidence: { kind: "official", url: "https://example.com/park", note: "市の公園案内" },
    }),
    "applied",
    "確認して記録しました",
    "user_owner_1",
    "2026-11-30T03:00:00.000Z",
    "2026-11-27T02:00:00.000Z",
    "2026-11-30T03:00:00.000Z",
  );
  insertProposal.run(
    "prop_dismissed_self",
    "plc_owned",
    "user_69bc926c2eca4",
    "typo",
    JSON.stringify({
      currentValue: "みどりの広場",
      proposedValue: "緑の広場",
      evidence: { kind: "my_record", observationId: "obs_rec_99" },
    }),
    "dismissed",
    "正式表記はひらがなの「みどりの広場」です",
    "user_steward_1",
    "2026-11-30T04:00:00.000Z",
    "2026-11-26T02:00:00.000Z",
    "2026-11-30T04:00:00.000Z",
  );
  insertProposal.run(
    "prop_owner_own",
    "plc_owned",
    "user_owner_1",
    "access",
    JSON.stringify({
      proposedValue: "東口から徒歩5分",
      evidence: { kind: "on_site", note: "現地で確認" },
    }),
    "applied",
    null,
    "user_owner_1",
    "2026-11-30T05:00:00.000Z",
    "2026-11-25T02:00:00.000Z",
    "2026-11-30T05:00:00.000Z",
  );
  insertProposal.run(
    "prop_other_place",
    "plc_hidden_loc",
    "user_69bc926c2eca4",
    "typo",
    JSON.stringify({ proposedValue: "ひみつ湿地" }),
    "pending",
    null,
    null,
    null,
    "2026-11-30T06:00:00.000Z",
    "2026-11-30T06:00:00.000Z",
  );

  const future = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const removeBy = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const makeEnv = (rollout: unknown): Env =>
    ({
      ENVIRONMENT: "production",
      ZUKAN_FEATURE_ROLLOUTS: JSON.stringify(rollout),
      CORE_DB: wrapDb(core),
      OBS_DB: wrapDb(obs),
    }) as unknown as Env;

  const envAllowlist = makeEnv({
    PLACE_PAGE_V4_ENABLED: {
      state: "allowlist",
      allowlist: ["user_69bc926c2eca4", "user_owner_1", "user_steward_1", "user_expired_mgr_1", "user_recorder_1", "user_journey_synthetic"],
      expiresOn: future,
      removeBy,
    },
  });
  const envAll = makeEnv({
    PLACE_PAGE_V4_ENABLED: { state: "all", expiresOn: future, removeBy },
  });
  const envOff = makeEnv({
    PLACE_PAGE_V4_ENABLED: { state: "off", allowlist: [], expiresOn: future, removeBy },
  });

  return {
    obs,
    allowlistedCookie,
    ownerCookie,
    stewardCookie,
    expiredMgrCookie,
    recorderCookie,
    outsiderCookie,
    envAllowlist,
    envAll,
    envOff,
  };
}

test("switch gating and access control: review and proposals pages respect flag, locale, place visibility, and manager role", async () => {
  const h = createHarness();
  const reviewPath = placeV4ReviewPath("plc_owned");
  const myPath = placeV4MyProposalsPath("plc_owned");

  // Flag OFF -> 404
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${reviewPath}`, { headers: { cookie: h.ownerCookie } }), h.envOff)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${myPath}`, { headers: { cookie: h.allowlistedCookie } }), h.envOff)).status, 404);

  // Non-allowlisted / guest under allowlist -> 404
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${reviewPath}`, { headers: { cookie: h.outsiderCookie } }), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${myPath}`, { headers: { cookie: h.outsiderCookie } }), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${reviewPath}`), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${myPath}`), h.envAllowlist)).status, 404);

  // Non-ja -> 404
  assert.equal((await worker.fetch(new Request("https://zukan.earth/en/places/plc_owned/edit-review", { headers: { cookie: h.ownerCookie } }), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request("https://zukan.earth/en/places/plc_owned/proposals", { headers: { cookie: h.allowlistedCookie } }), h.envAllowlist)).status, 404);

  // Private or missing place -> 404
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${placeV4ReviewPath("plc_private")}`, { headers: { cookie: h.ownerCookie } }), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${placeV4MyProposalsPath("plc_private")}`, { headers: { cookie: h.allowlistedCookie } }), h.envAllowlist)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://zukan.earth${placeV4ReviewPath("plc_missing")}`, { headers: { cookie: h.ownerCookie } }), h.envAllowlist)).status, 404);

  // Non-manager and expired manager on /edit-review -> 403 and zero proposal leakage
  for (const cookie of [h.allowlistedCookie, h.expiredMgrCookie]) {
    const res = await worker.fetch(new Request(`https://zukan.earth${reviewPath}`, { headers: { cookie } }), h.envAllowlist);
    assert.equal(res.status, 403);
    const html = await res.text();
    assert.match(html, /data-pv4r-forbidden/);
    assert.match(html, /この場所の持ち主・管理者だけが開けます/);
    assert.doesNotMatch(html, /prop_hours_pending|9時から18時まで|入口のそば/);
  }

  // Unauthenticated under rollout=all renders clean login prompt with redirect
  const guestRev = await worker.fetch(new Request(`https://zukan.earth${reviewPath}`), h.envAll);
  assert.equal(guestRev.status, 200);
  const guestRevHtml = await guestRev.text();
  assert.match(guestRevHtml, /data-pv4r-guest-notice/);
  assert.match(guestRevHtml, /\/ja\/login\?redirect=%2Fja%2Fplaces%2Fplc_owned%2Fedit-review/);
  assert.doesNotMatch(guestRevHtml, /prop_hours_pending/);

  const guestMy = await worker.fetch(new Request(`https://zukan.earth${myPath}`), h.envAll);
  assert.equal(guestMy.status, 200);
  const guestMyHtml = await guestMy.text();
  assert.match(guestMyHtml, /data-pv4r-guest-notice/);
  assert.match(guestMyHtml, /\/ja\/login\?redirect=%2Fja%2Fplaces%2Fplc_owned%2Fproposals/);
});

test("place page entry gating: switch OFF stays free of stage-3 entries and byte-identical; switch ON exposes role-scoped entries", async () => {
  const h = createHarness();

  const offRes1 = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_owned", { headers: { cookie: h.ownerCookie } }), h.envOff);
  const offRes2 = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_owned", { headers: { cookie: h.outsiderCookie } }), h.envAllowlist);
  assert.equal(offRes1.status, 200);
  assert.equal(offRes2.status, 200);
  const offHtml1 = await offRes1.text();
  const offHtml2 = await offRes2.text();
  assert.doesNotMatch(offHtml1, /edit-review|\/proposals|確認待ちの提案を見る|あなたの提案を見る|data-pv4-review-entry|data-pv4-my-proposals-entry/);
  assert.doesNotMatch(offHtml2, /edit-review|\/proposals|確認待ちの提案を見る|あなたの提案を見る|data-pv4-review-entry|data-pv4-my-proposals-entry/);
  assert.equal(offHtml1, offHtml2);

  // Switch ON for owner: sees both review entry with pending count (2) and own proposals entry (1)
  const ownerRes = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_owned", { headers: { cookie: h.ownerCookie } }), h.envAllowlist);
  assert.equal(ownerRes.status, 200);
  const ownerHtml = await ownerRes.text();
  assert.match(ownerHtml, /data-pv4-review-entry[^>]*>確認待ちの提案を見る（2件）<\/a>/);
  assert.match(ownerHtml, /href="\/ja\/places\/plc_owned\/edit-review"/);
  assert.match(ownerHtml, /data-pv4-my-proposals-entry[^>]*>あなたの提案を見る（1件）<\/a>/);

  // Switch ON for non-manager proposer: sees own proposals entry (3) and NO manager review entry
  const proposerRes = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_owned", { headers: { cookie: h.allowlistedCookie } }), h.envAllowlist);
  assert.equal(proposerRes.status, 200);
  const proposerHtml = await proposerRes.text();
  assert.doesNotMatch(proposerHtml, /data-pv4-review-entry|確認待ちの提案を見る/);
  assert.match(proposerHtml, /data-pv4-my-proposals-entry[^>]*>あなたの提案を見る（3件）<\/a>/);
});

test("manager review screen matches mock skeleton, excludes unbacked actions, renders honest copy and photo indicator", async () => {
  const h = createHarness();

  // Owner view
  const ownerRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ReviewPath("plc_owned")}`, { headers: { cookie: h.ownerCookie } }),
    h.envAllowlist,
  );
  assert.equal(ownerRes.status, 200);
  const html = await ownerRes.text();
  const dom = html.replace(/<script\b[\s\S]*?<\/script>/g, "");

  assert.match(dom, /みどりの広場 ・ 持ち主の画面/);
  assert.match(dom, /確認待ちの提案 <span class="pv4r-nb" id="pv4r-count">2件<\/span>/);
  assert.match(dom, /data-pv4r-card="prop_hours_pending"/);
  assert.match(dom, /data-pv4r-card="prop_facility_pending"/);
  // Already-decided proposals must not appear in pending review list
  assert.doesNotMatch(dom, /prop_applied_self|prop_dismissed_self|prop_owner_own|prop_other_place/);

  // Card 1: hours with before/after, proposer + date, evidence, photo indicator
  assert.match(dom, /利用時間の変更/);
  assert.match(dom, /提案した人：みなと ・ <span class="pv4r-nb">11月29日<\/span>/);
  assert.match(dom, /変更前<\/div><div class="pv4r-val">9時から17時まで/);
  assert.match(dom, /変更後<\/div><div class="pv4r-val">9時から18時まで/);
  assert.match(dom, /現地で確認（現地の案内板を見た）/);
  assert.equal((dom.match(/data-pv4r-photo-ref/g) ?? []).length, 1);
  assert.match(dom, /写真が<span class="pv4r-nb">1枚<\/span>付いています/);

  // Card 2: facility addition with rows
  assert.match(dom, /この場所にあるものの追加/);
  assert.match(dom, /提案した人：そら ・ <span class="pv4r-nb">11月28日<\/span>/);
  assert.match(dom, /追加するもの<\/div><div class="pv4r-val">トイレ/);
  assert.match(dom, /場所のメモ<\/div><div class="pv4r-val">入口のそば/);

  // Actions: 認める / 見送る (with required reason)
  assert.match(dom, /data-pv4r-action="apply">認める<\/button>/);
  assert.match(dom, /data-pv4r-action="open-dismiss"[^>]*>見送る<\/button>/);
  assert.match(dom, /見送る理由（必須）/);

  // Honesty & exclusions: no unbacked features or false auto-publish promises
  assert.match(dom, /判断は提案の記録として残ります。場所ページの表示は自動では変わりません。/);
  assert.doesNotMatch(dom, /直して認める|これまでの変更と履歴を見る|認めて出す|仮のものです|実在のものではありません|履歴からいつでも前に戻せます/);

  // Steward view
  const stewardRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ReviewPath("plc_owned")}`, { headers: { cookie: h.stewardCookie } }),
    h.envAllowlist,
  );
  assert.equal(stewardRes.status, 200);
  assert.match(await stewardRes.text(), /みどりの広場 ・ 管理者の画面/);
});

test("proposer own proposals list scopes to place+self, shows all 3 statuses with dismissal reason, and handles manager-as-proposer", async () => {
  const h = createHarness();

  const res = await worker.fetch(
    new Request(`https://zukan.earth${placeV4MyProposalsPath("plc_owned")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(res.status, 200);
  const html = await res.text();
  const dom = html.replace(/<script\b[\s\S]*?<\/script>/g, "");

  assert.match(dom, /<div class="pv4r-pname">みどりの広場<\/div>/);
  assert.match(dom, /あなたの提案 <span class="pv4r-nb" id="pv4r-my-count">3件<\/span>/);
  assert.match(dom, /data-pv4r-own-card="prop_hours_pending"/);
  assert.match(dom, /data-pv4r-own-card="prop_applied_self"/);
  assert.match(dom, /data-pv4r-own-card="prop_dismissed_self"/);
  // Must not include other users' proposals or other places' proposals
  assert.doesNotMatch(dom, /prop_facility_pending|prop_owner_own|prop_other_place|ひみつ湿地/);

  // Status labels match the 3 API states
  assert.match(dom, /data-pv4r-status-badge="pending">確認待ち<\/span>/);
  assert.match(dom, /data-pv4r-status-badge="applied">反映されました<\/span>/);
  assert.match(dom, /data-pv4r-status-badge="dismissed">見送り<\/span>/);

  // Dismissal reason and review note rendered
  assert.match(dom, /見送りの理由<\/div><div class="pv4r-rn-v">正式表記はひらがなの「みどりの広場」です<\/div>/);
  assert.match(dom, /確認メモ<\/div><div class="pv4r-rn-v">確認して記録しました<\/div>/);
  assert.match(dom, /分類の変更/);
  assert.match(dom, /変更後<\/div><div class="pv4r-val">遊ぶ/);
  assert.match(dom, /自分の記録・ID：obs_rec_99/);
  assert.doesNotMatch(dom, /data-pv4r-to-review/);

  // Manager viewing own proposals sees only own proposal (1), plus link to review screen
  const mgrRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4MyProposalsPath("plc_owned")}`, { headers: { cookie: h.ownerCookie } }),
    h.envAllowlist,
  );
  assert.equal(mgrRes.status, 200);
  const mgrDom = (await mgrRes.text()).replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.match(mgrDom, /あなたの提案 <span class="pv4r-nb" id="pv4r-my-count">1件<\/span>/);
  assert.match(mgrDom, /data-pv4r-own-card="prop_owner_own"/);
  assert.doesNotMatch(mgrDom, /prop_hours_pending|prop_facility_pending/);
  assert.match(mgrDom, /data-pv4r-to-review[^>]*>持ち主の確認画面を見る<\/a>/);
});

test("empty states on review and own proposals pages render cleanly without placeholder copy", async () => {
  const h = createHarness();

  const revEmptyRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ReviewPath("plc_empty")}`, { headers: { cookie: h.ownerCookie } }),
    h.envAllowlist,
  );
  assert.equal(revEmptyRes.status, 200);
  const revDom = (await revEmptyRes.text()).replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.match(revDom, /確認待ちの提案 <span class="pv4r-nb" id="pv4r-count">0件<\/span>/);
  assert.match(revDom, /data-pv4r-empty/);
  assert.match(revDom, /確認待ちの提案はありません/);
  assert.doesNotMatch(revDom, /TODO|Lorem|仮の|サンプル/);

  const myEmptyRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4MyProposalsPath("plc_empty")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(myEmptyRes.status, 200);
  const myDom = (await myEmptyRes.text()).replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.match(myDom, /あなたの提案 <span class="pv4r-nb" id="pv4r-my-count">0件<\/span>/);
  assert.match(myDom, /この場所への提案はまだありません/);
  assert.match(myDom, /href="\/ja\/places\/plc_empty\/edit-propose"[^>]*>情報を提案する<\/a>/);
  assert.doesNotMatch(myDom, /TODO|Lorem|仮の|サンプル/);
});

test("creation form restores 結果は、あなたの提案の一覧で見られます。 linking to per-place proposals list", async () => {
  const h = createHarness();
  const res = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_owned")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(res.status, 200);
  const html = await res.text();
  const dom = html.replace(/<script\b[\s\S]*?<\/script>/g, "");
  const plain = dom.replace(/<[^>]+>/g, "");
  assert.ok(plain.includes("結果は、あなたの提案の一覧で見られます。"), "missing restored status list guidance");
  assert.match(
    dom,
    /<a class="pv4p-inline-link" href="\/ja\/places\/plc_owned\/proposals" data-pv4p-my-proposals-link>あなたの提案の一覧<\/a>で見られます。/,
  );
  assert.match(dom, /href="\/ja\/places\/plc_owned\/proposals" data-pv4p-done-proposals>あなたの提案の一覧を見る<\/a>/);
});

test("CSP nonce, zero inline handlers or style attrs, canonical palette, and location privacy", async () => {
  const h = createHarness();
  for (const [url, cookie] of [
    [`https://zukan.earth${placeV4ReviewPath("plc_owned")}`, h.ownerCookie],
    [`https://zukan.earth${placeV4MyProposalsPath("plc_owned")}`, h.allowlistedCookie],
  ] as const) {
    const res = await worker.fetch(new Request(url, { headers: { cookie } }), h.envAllowlist);
    assert.equal(res.status, 200);
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    assert.ok(nonceMatch?.[1], `expected CSP nonce header for ${url}`);
    const nonce = nonceMatch[1];
    const html = await res.text();

    const scriptTags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    assert.ok(scriptTags.length >= 2, `expected config and behavior scripts for ${url}`);
    for (const tag of scriptTags) {
      assert.ok(tag.includes(`nonce="${nonce}"`), `script tag missing CSP nonce: ${tag}`);
    }
    const stripped = html.replace(/<script\b[\s\S]*?<\/script>/g, "").replace(/<style\b[\s\S]*?<\/style>/g, "");
    assert.doesNotMatch(stripped, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(stripped, /javascript:/i);
    assert.doesNotMatch(stripped, /\sstyle="/i);
  }

  const allowed = new Set([
    "#143F2E",
    "#0F3023",
    "#0A241A",
    "#17211B",
    "#55615A",
    "#FFFFFF",
    "#F7F7F3",
    "#68746C",
    "#DDE2DC",
    "#0055AD",
    "#146C43",
    "#8A4B00",
    "#B42318",
  ]);
  const used = [...PLACE_V4_PROPOSAL_LIST_STYLES.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0].toUpperCase());
  assert.deepEqual([...new Set(used)].filter((c) => !allowed.has(c)), []);

  // Hidden location must not leak locality_label into review or my-proposals pages
  const hiddenReview = await loadPlaceV4ReviewPageData({
    obsDb: h.envAllowlist.OBS_DB,
    coreDb: h.envAllowlist.CORE_DB,
    placeId: "plc_hidden_loc",
    viewerUserId: "user_owner_1",
  });
  assert.ok(hiddenReview);
  assert.equal(hiddenReview.currentValues.address, undefined);
  assert.doesNotMatch(renderPlaceV4ReviewPage({ data: hiddenReview, viewerAuthenticated: true }), /秘密の番地/);

  const hiddenMy = await loadPlaceV4MyProposalsPageData({
    obsDb: h.envAllowlist.OBS_DB,
    placeId: "plc_hidden_loc",
    viewerUserId: "user_69bc926c2eca4",
  });
  assert.ok(hiddenMy);
  assert.equal(hiddenMy.currentValues.address, undefined);
  assert.doesNotMatch(renderPlaceV4MyProposalsPage({ data: hiddenMy, viewerAuthenticated: true }), /秘密の番地/);
});

test("place without a policy row does not expose its location on review or my-proposals pages", async () => {
  const h = createHarness();
  const review = await loadPlaceV4ReviewPageData({
    obsDb: h.envAllowlist.OBS_DB,
    coreDb: h.envAllowlist.CORE_DB,
    placeId: "plc_nopolicy_loc",
    viewerUserId: "user_owner_1",
  });
  assert.ok(review);
  assert.equal(review.currentValues.address, undefined);
  assert.doesNotMatch(renderPlaceV4ReviewPage({ data: review, viewerAuthenticated: true }), /無ポリシーの番地/);

  const my = await loadPlaceV4MyProposalsPageData({
    obsDb: h.envAllowlist.OBS_DB,
    placeId: "plc_nopolicy_loc",
    viewerUserId: "user_69bc926c2eca4",
  });
  assert.ok(my);
  assert.equal(my.currentValues.address, undefined);
  assert.doesNotMatch(renderPlaceV4MyProposalsPage({ data: my, viewerAuthenticated: true }), /無ポリシーの番地/);

  const reviewCard = review.proposals.find((p) => p.proposalId === "prop_nopolicy_address");
  assert.ok(reviewCard);
  assert.equal(reviewCard.beforeValue, "未登録");
  assert.equal(reviewCard.afterValue, "新しい住所1-1");
  assert.match(renderPlaceV4ReviewPage({ data: review, viewerAuthenticated: true }), /新しい住所1-1/);
  const myCard = my.proposals.find((p) => p.proposalId === "prop_nopolicy_address");
  assert.ok(myCard);
  assert.equal(myCard.beforeValue, "未登録");
  assert.match(renderPlaceV4MyProposalsPage({ data: my, viewerAuthenticated: true }), /新しい住所1-1/);

  const shownCard = formatPlaceV4ProposalCard(
    {
      proposal_id: "prop_nopolicy_address",
      proposal_type: "address",
      proposed_payload_json: JSON.stringify({ currentValue: "無ポリシーの番地7-7-7", proposedValue: "新しい住所1-1" }),
      proposal_status: "pending",
      review_note: null,
      reviewed_at: null,
      created_at: "2026-11-29T02:00:00.000Z",
    },
    {},
    { perspective: "manager", exposeLocation: true },
  );
  assert.equal(shownCard.beforeValue, "無ポリシーの番地7-7-7");
});

test("decision API integration, 409 conflict handling, status labels, and card formatter edge cases", async () => {
  const h = createHarness();
  assert.deepEqual(PLACE_V4_PROPOSAL_STATUS_LABELS, {
    pending: "確認待ち",
    applied: "反映されました",
    dismissed: "見送り",
  });
  assert.equal(placeV4ProposalStatusLabel("pending"), "確認待ち");
  assert.equal(placeV4ProposalStatusLabel("applied"), "反映されました");
  assert.equal(placeV4ProposalStatusLabel("dismissed"), "見送り");

  assert.match(placeV4DecisionErrorMessage(409, "proposal_already_decided"), /すでに判断済み/);
  assert.match(placeV4DecisionErrorMessage(400, "review_note_required"), /見送る理由を入力/);
  assert.match(placeV4DecisionErrorMessage(401, "authentication_required"), /ログインが必要/);
  assert.match(placeV4DecisionErrorMessage(403, "place_manager_required"), /持ち主・管理者だけ/);
  assert.match(placeV4DecisionErrorMessage(500, ""), /記録できませんでした/);

  const decide = (proposalId: string, body: unknown, cookie = h.ownerCookie) =>
    worker.fetch(
      new Request(`https://zukan.earth/api/v1/places/plc_owned/correction-proposals/${proposalId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
        body: JSON.stringify(body),
      }),
      h.envAllowlist,
    );

  // Dismiss without reason -> 400
  const noNoteRes = await decide("prop_facility_pending", { decision: "dismissed" });
  assert.equal(noNoteRes.status, 400);

  // Apply -> 200, then re-decide -> 409
  const applyRes = await decide("prop_hours_pending", { decision: "applied" });
  assert.equal(applyRes.status, 200);
  const conflictRes = await decide("prop_hours_pending", { decision: "dismissed", note: "やはり見送り" });
  assert.equal(conflictRes.status, 409);
  assert.equal(((await conflictRes.json()) as { error: string }).error, "proposal_already_decided");

  // Dismiss with reason -> 200, and proposer page reflects updated status + reason
  const dismissRes = await decide("prop_facility_pending", { decision: "dismissed", note: "現在は利用停止中です" });
  assert.equal(dismissRes.status, 200);

  // Review page now shows 0 pending cleanly
  const revAfter = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ReviewPath("plc_owned")}`, { headers: { cookie: h.ownerCookie } }),
    h.envAllowlist,
  );
  assert.equal(revAfter.status, 200);
  assert.match(await revAfter.text(), /確認待ちの提案はありません/);

  // Proposer page for recorder now shows dismissed status and reason
  const recAfter = await worker.fetch(
    new Request(`https://zukan.earth${placeV4MyProposalsPath("plc_owned")}`, { headers: { cookie: h.recorderCookie } }),
    h.envAllowlist,
  );
  assert.equal(recAfter.status, 200);
  const recDom = (await recAfter.text()).replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.match(recDom, /data-pv4r-status-badge="dismissed">見送り<\/span>/);
  assert.match(recDom, /現在は利用停止中です/);

  // Formatter handles photoAssetId directly, parking capacity, link, facility other, and malformed JSON safely
  const formattedOtherFac = formatPlaceV4ProposalCard(
    {
      proposal_id: "p_fac_other",
      proposal_type: "facility",
      proposed_payload_json: JSON.stringify({ facilityKind: "other", action: "add", note: "水飲み場", photoAssetId: "ast_9" }),
      proposal_status: "pending",
      review_note: null,
      reviewed_at: null,
      created_at: "2026-12-01T00:00:00Z",
    },
    {},
    { perspective: "manager", proposerLabel: "テスト" },
  );
  assert.equal(formattedOtherFac.title, "この場所にあるものの追加");
  assert.equal(formattedOtherFac.hasPhotoRef, true);
  assert.deepEqual(formattedOtherFac.detailRows, [{ label: "追加するもの", value: "水飲み場" }]);

  const formattedBadJson = formatPlaceV4ProposalCard(
    {
      proposal_id: "p_bad",
      proposal_type: "parking",
      proposed_payload_json: "{invalid",
      proposal_status: "pending",
      review_note: null,
      reviewed_at: null,
      created_at: "2026-12-01T00:00:00Z",
    },
    {},
    { perspective: "proposer" },
  );
  assert.equal(formattedBadJson.title, "駐車場の変更");
  assert.equal(formattedBadJson.hasPhotoRef, false);
});
