import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import { handleDecidePlaceV4CorrectionProposal, handleListPlaceV4CorrectionProposals } from "./placeV4CorrectionProposals";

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
    async first<T>() { return ((raw.prepare(sql).get(...(args as any[])) as T | undefined) ?? null); },
    async all<T>() { return { success: true, results: raw.prepare(sql).all(...(args as any[])) as T[], meta: {} }; },
    async run() { return { success: true, results: [], meta: raw.prepare(sql).run(...(args as any[])) }; },
    __raw: () => ({ sql, args }),
  });
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) { return execStmt(sql, args); },
        ...execStmt(sql, []),
      };
    },
    async batch(stmts: Array<{ run?: () => Promise<unknown> }>) {
      const out = [];
      for (const st of stmts) out.push(st.run ? await st.run() : { success: true, results: [] });
      return out;
    },
    async exec(sql: string) { raw.exec(sql); return { count: 1, duration: 0 }; },
  };
}

function createHarness() {
  const core = new DatabaseSync(":memory:");
  const obs = new DatabaseSync(":memory:");
  const migRoot = path.resolve(import.meta.dirname, "../migrations");
  applySqlDir(core, path.join(migRoot, "core"));
  applySqlDir(obs, path.join(migRoot, "observations"));

  const mintUser = (userId: string, roleName = "Observer", banned = 0) => {
    const token = createHmac("sha256", "test-secret").update(userId).digest("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, '2026-11-30T00:00:00Z')").run(userId);
    core
      .prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(userId, `${userId}@example.invalid`, null, userId, roleName, banned, "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at, created_at) VALUES (?,?,?,?,?,?,?)")
      .run(tokenHash, userId, userId, roleName, banned, "2099-01-01T00:00:00.000Z", "2026-11-30T00:00:00Z");
    return `ikimon_v2_session=${token}`;
  };

  const visitorCookie = mintUser("user_69bc926c2eca4");
  const recorderCookie = mintUser("user_recorder_1");
  const ownerCookie = mintUser("user_owner_1");
  const stewardCookie = mintUser("user_steward_1");
  const thirdPartyCookie = mintUser("user_third_1");
  const expiredManagerCookie = mintUser("user_expired_mgr_1");
  const otherCookie = mintUser("user_other_1");
  const bannedCookie = mintUser("user_banned_1", "Observer", 1);

  obs
    .prepare("INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, public_profile_status) VALUES (?,?,?,?,?)")
    .run("plc_ownerless", "park", "あおぞら公園", "あおぞら公園", "published");
  obs
    .prepare("INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, public_profile_status) VALUES (?,?,?,?,?)")
    .run("plc_owned", "park", "連理", "連理", "published");
  obs
    .prepare("INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, public_profile_status) VALUES (?,?,?,?,?)")
    .run("plc_private", "park", "非公開場所", "非公開場所", "private");

  obs
    .prepare(
      "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id) VALUES (?,?,?,?,?,?,?,?,?,1,?)",
    )
    .run(
      "bnd_ownerless",
      "plc_ownerless",
      "polygon",
      JSON.stringify({ type: "Polygon", coordinates: [[[137.73, 34.70], [137.74, 34.70], [137.74, 34.71], [137.73, 34.71], [137.73, 34.70]]] }),
      "manual",
      137.73,
      137.74,
      34.70,
      34.71,
      "sr_ownerless",
    );

  // Recorder has a membership record and a coordinate-matched record at plc_ownerless
  obs
    .prepare("INSERT INTO draft_observations (draft_id, owner_user_id, public_cell, visibility, processing_state) VALUES ('d_rec_1', 'user_recorder_1', '34.70,137.73', 'public', 'finalized')")
    .run();
  obs
    .prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, exact_lat, exact_lng, public_cell, visibility, emergency_hidden, processing_state) VALUES ('obs_rec_1', 'd_rec_1', 'user_recorder_1', '2026-11-30T01:00:00Z', 'メジロ', 34.705, 137.735, '34.70,137.73', 'public', 0, 'accepted')")
    .run();
  obs
    .prepare("INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, processing_state) VALUES ('asset_rec_1', 'd_rec_1', 'obs_rec_1', 'user_recorder_1', 'uploads/1.webp', 'image/webp', 1200, 'public', 'uploaded')")
    .run();

  // Separate user record belonging to user_other_1 (at plc_owned)
  obs
    .prepare("INSERT INTO draft_observations (draft_id, owner_user_id, public_cell, visibility, processing_state) VALUES ('d_other_1', 'user_other_1', '34.81,137.73', 'private', 'finalized')")
    .run();
  obs
    .prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden, processing_state) VALUES ('obs_other_1', 'd_other_1', 'user_other_1', '2026-11-30T01:00:00Z', 'カワセミ', '34.81,137.73', 'private', 0, 'accepted')")
    .run();
  obs
    .prepare("INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, derivation_source, calculation_version, membership_state, is_primary, public_precision) VALUES ('mem_other_1', 'obs_other_1', 'plc_owned', 'within', 'boundary_match', 'place_membership/v1', 'confirmed', 1, 'place')")
    .run();
  obs
    .prepare("INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, processing_state) VALUES ('asset_other_1', 'd_other_1', 'obs_other_1', 'user_other_1', 'uploads/2.webp', 'image/webp', 1200, 'private', 'uploaded')")
    .run();

  // Active owner and owner-set classification on plc_owned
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
    .prepare("INSERT INTO place_category_assignments (place_id, primary_category, status, source, decided_at) VALUES ('plc_owned', 'nature', 'confirmed', 'human', '2026-11-30T00:00:00Z')")
    .run();

  const future = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const removeBy = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const allowRollout = JSON.stringify({
    PLACE_PAGE_V4_ENABLED: {
      state: "allowlist",
      allowlist: ["user_69bc926c2eca4", "user_recorder_1", "user_owner_1", "user_steward_1", "user_third_1", "user_expired_mgr_1", "user_journey_synthetic"],
      expiresOn: future,
      removeBy,
    },
  });
  const envWithV4 = {
    ENVIRONMENT: "production",
    ZUKAN_FEATURE_ROLLOUTS: allowRollout,
    CORE_DB: wrapDb(core),
    OBS_DB: wrapDb(obs),
  } as unknown as Env;
  const envV4Off = {
    ENVIRONMENT: "production",
    ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ PLACE_PAGE_V4_ENABLED: { state: "off", allowlist: [], expiresOn: future, removeBy } }),
    CORE_DB: wrapDb(core),
    OBS_DB: wrapDb(obs),
  } as unknown as Env;

  return {
    core,
    obs,
    visitorCookie,
    recorderCookie,
    ownerCookie,
    stewardCookie,
    thirdPartyCookie,
    expiredManagerCookie,
    otherCookie,
    bannedCookie,
    envWithV4,
    envV4Off,
  };
}

function postReq(placeId: string, body: unknown, cookie?: string, origin = "https://zukan.earth") {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin,
  };
  if (cookie) headers.cookie = cookie;
  return new Request(`https://zukan.earth/api/v1/places/${placeId}/correction-proposals`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

test("read-only principals list every proposal for a place; an ordinary non-manager sees only their own", async () => {
  const h = createHarness();
  const created = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(created.status, 202);
  const listed = async (userId: string) => {
    const response = await handleListPlaceV4CorrectionProposals(
      "plc_ownerless",
      new URL("https://zukan.earth/api/v1/places/plc_ownerless/correction-proposals"),
      { userId },
      h.envWithV4,
    );
    assert.equal(response.status, 200);
    return (await response.json() as { proposals: unknown[] }).proposals.length;
  };
  assert.equal(await listed("user_third_1"), 0);
  assert.equal(await listed("user_journey_synthetic"), 1);
  assert.equal(await listed("user_acceptance_verifier"), 1);
});

test("auth, CSRF, and feature flag boundary: unauthenticated=401, flag-off/non-allowlisted=404, cross-origin=403", async () => {
  const h = createHarness();
  const resNoAuth = await worker.fetch(postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }), h.envWithV4);
  assert.equal(resNoAuth.status, 401);

  const resBanned = await worker.fetch(postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.bannedCookie), h.envWithV4);
  assert.equal(resBanned.status, 401);

  const resCsrf = await worker.fetch(postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.visitorCookie, "https://evil.example"), h.envWithV4);
  assert.equal(resCsrf.status, 403);

  const resFlagOff = await worker.fetch(postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.visitorCookie), h.envV4Off);
  assert.equal(resFlagOff.status, 404);

  const resNotAllowlisted = await worker.fetch(postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "青空公園" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.otherCookie), h.envWithV4);
  assert.equal(resNotAllowlisted.status, 404);
});

test("permissions and resource ownership: visitor can only propose typo/classification; facility/parking/hours require own record at place and photo/record must be own resource (403)", async () => {
  const h = createHarness();

  // Visitor WITHOUT record at plc_ownerless cannot propose facility, parking, hours, address, link, access -> 403
  for (const type of ["facility", "parking", "hours", "address", "link", "access"]) {
    const res = await worker.fetch(
      postReq(
        "plc_ownerless",
        {
          proposalType: type,
          proposedPayload: type === "facility" ? { facilityKind: "toilet", action: "add" } : type === "link" ? { url: "https://example.com" } : { proposedValue: "確認値" },
          evidence: { kind: "on_site", note: "現地を見て確認" },
        },
        h.visitorCookie,
      ),
      h.envWithV4,
    );
    assert.equal(res.status, 403, `expected 403 for visitor proposing ${type}`);
  }

  // Recorder WITH boundary-matched observation at plc_ownerless referencing OTHER user's photo asset -> 403
  const resOtherPhoto = await worker.fetch(
    postReq(
      "plc_ownerless",
      {
        proposalType: "facility",
        proposedPayload: { facilityKind: "toilet", action: "add", photoAssetId: "asset_other_1" },
        evidence: { kind: "on_site", note: "案内板を確認" },
      },
      h.recorderCookie,
    ),
    h.envWithV4,
  );
  assert.equal(resOtherPhoto.status, 403);

  // Recorder using OTHER user's observationId as my_record evidence -> 403
  const resOtherObs = await worker.fetch(
    postReq(
      "plc_ownerless",
      {
        proposalType: "facility",
        proposedPayload: { facilityKind: "toilet", action: "add" },
        evidence: { kind: "my_record", observationId: "obs_other_1" },
      },
      h.recorderCookie,
    ),
    h.envWithV4,
  );
  assert.equal(resOtherObs.status, 403);

  // Recorder WITH own record + own photo at plc_ownerless -> 202 and ignores forged IDs/status/coords
  const resOk = await worker.fetch(
    postReq(
      "plc_ownerless",
      {
        proposalId: "forged-id",
        proposerUserId: "forged-user",
        authorName: "偽装ユーザー",
        proposalStatus: "accepted",
        publicStatus: "published",
        lat: 99.9,
        lng: 99.9,
        proposalType: "facility",
        proposedPayload: { facilityKind: "toilet", action: "add", note: "入口横に1か所", photoAssetId: "asset_rec_1", lat: 12.3, lng: 45.6 },
        evidence: { kind: "my_record", observationId: "obs_rec_1" },
      },
      h.recorderCookie,
    ),
    h.envWithV4,
  );
  const body = await resOk.json() as any;
  assert.equal(resOk.status, 202, JSON.stringify(body));
  assert.equal(body.proposal.status, "pending");
  assert.notEqual(body.proposal.proposalId, "forged-id");
  const row = h.obs.prepare("SELECT * FROM place_correction_proposals WHERE proposal_id = ?").get(body.proposal.proposalId) as any;
  assert.equal(row.proposer_user_id, "user_recorder_1");
  assert.equal(row.proposal_status, "pending");
  const stored = JSON.parse(row.proposed_payload_json);
  assert.equal(stored.photoRef.assetId, "asset_rec_1");
  assert.equal(stored.photoRef.observationId, "obs_rec_1");
  assert.equal(stored.lat, undefined);
  assert.equal(stored.lng, undefined);
});

test("evidence required, phone rejected, and raw photo URLs/data URLs rejected", async () => {
  const h = createHarness();

  // Phone type rejected
  for (const badType of ["phone", "tel", "telephone", "phone_number"]) {
    const res = await worker.fetch(
      postReq("plc_ownerless", { proposalType: badType, proposedPayload: { proposedValue: "053-000-0000" }, evidence: { kind: "official", url: "https://example.com" } }, h.recorderCookie),
      h.envWithV4,
    );
    const j = await res.json().catch(() => ({})) as any;
    assert.equal(res.status, 400, JSON.stringify(j));
    assert.equal(j.error, "phone_proposal_not_supported");
  }

  // Missing evidence -> 400
  const resNoEvidence = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "あおぞら公園（修正）" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(resNoEvidence.status, 400);

  // Official evidence with bad URL scheme -> 400
  const resBadUrl = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "修正" }, evidence: { kind: "official", url: "javascript:alert(1)" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(resBadUrl.status, 400);

  // Raw photo data URL rejected -> 400
  const resRawPhoto = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "facility", proposedPayload: { facilityKind: "bench", photoDataUrl: "data:image/png;base64,AAA" }, evidence: { kind: "on_site", note: "ベンチ確認" } }, h.recorderCookie),
    h.envWithV4,
  );
  assert.equal(resRawPhoto.status, 400);
});

test("per-user per-place cooldown interval limit enforced (429 within 10m; allowed at different place or after cooldown)", async () => {
  const h = createHarness();
  const res1 = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "あおぞら公園" }, evidence: { kind: "on_site", note: "現地表示を確認" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(res1.status, 202);

  // Same user + same place immediately -> 429
  const res2 = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "別の誤字修正" }, evidence: { kind: "on_site", note: "再度確認" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(res2.status, 429);
  assert.ok(Number(res2.headers.get("retry-after")) > 0);

  // Same user + different place -> allowed
  const resOtherPlace = await worker.fetch(
    postReq("plc_owned", { proposalType: "typo", proposedPayload: { proposedValue: "誤字" }, evidence: { kind: "on_site", note: "現地看板を確認" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(resOtherPlace.status, 202);

  // Backdate previous proposal timestamp > 10 minutes ago -> same user + same place allowed again
  h.obs.prepare("UPDATE place_correction_proposals SET created_at = '2026-01-01T00:00:00.000Z' WHERE place_id = 'plc_ownerless'").run();
  const res3 = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "typo", proposedPayload: { proposedValue: "再提案" }, evidence: { kind: "on_site", note: "十分経過後に再確認" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(res3.status, 202);
});

test("classification: immediate on ownerless place; review-required (pending) when active owner/steward set value", async () => {
  const h = createHarness();

  // Ownerless place: visitor classification applies immediately and updates place_category_assignments
  const resOwnerless = await worker.fetch(
    postReq("plc_ownerless", { proposalType: "classification", proposedPayload: { proposedValue: "eat" }, evidence: { kind: "official", url: "https://example.com/menu" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(resOwnerless.status, 201);
  const j1 = await resOwnerless.json() as any;
  assert.equal(j1.proposal.status, "applied");
  const ownerlessCat = h.obs.prepare("SELECT primary_category, source FROM place_category_assignments WHERE place_id = 'plc_ownerless'").get() as any;
  assert.equal(ownerlessCat.primary_category, "eat");
  assert.equal(ownerlessCat.source, "proposal");

  // Owner-managed place with human value: visitor classification stays pending and preserves owner's value
  const resOwnedVisitor = await worker.fetch(
    postReq("plc_owned", { proposalType: "classification", proposedPayload: { proposedValue: "play" }, evidence: { kind: "on_site", note: "遊具があると感じた" } }, h.visitorCookie),
    h.envWithV4,
  );
  assert.equal(resOwnedVisitor.status, 202);
  const j2 = await resOwnedVisitor.json() as any;
  assert.equal(j2.proposal.status, "pending");
  assert.equal(j2.proposal.reviewTarget, "owner");
  const ownedCatAfterVisitor = h.obs.prepare("SELECT primary_category, source FROM place_category_assignments WHERE place_id = 'plc_owned'").get() as any;
  assert.equal(ownedCatAfterVisitor.primary_category, "nature");
  assert.equal(ownedCatAfterVisitor.source, "human");

  // Active owner updating classification -> applied with source = 'owner'
  const resOwnerUpdate = await worker.fetch(
    postReq("plc_owned", { proposalType: "classification", proposedPayload: { proposedValue: "play" }, evidence: { kind: "official", note: "管理者が登録" } }, h.ownerCookie),
    h.envWithV4,
  );
  assert.equal(resOwnerUpdate.status, 201);
  const ownedCatAfterOwner = h.obs.prepare("SELECT primary_category, source FROM place_category_assignments WHERE place_id = 'plc_owned'").get() as any;
  assert.equal(ownedCatAfterOwner.primary_category, "play");
  assert.equal(ownedCatAfterOwner.source, "owner");
});

function getListReq(placeId: string, query = "", cookie?: string) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const qs = query ? `?${query}` : "";
  return new Request(`https://zukan.earth/api/v1/places/${placeId}/correction-proposals${qs}`, {
    method: "GET",
    headers,
  });
}

function postDecisionReq(placeId: string, proposalId: string, body: unknown, cookie?: string, origin = "https://zukan.earth") {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin,
  };
  if (cookie) headers.cookie = cookie;
  return new Request(`https://zukan.earth/api/v1/places/${placeId}/correction-proposals/${proposalId}/decision`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

test("GET correction-proposals auth, feature flag, and place visibility boundary", async () => {
  const h = createHarness();
  assert.equal((await worker.fetch(getListReq("plc_owned"), h.envWithV4)).status, 401);
  assert.equal((await worker.fetch(getListReq("plc_owned", "", h.bannedCookie), h.envWithV4)).status, 401);
  assert.equal((await worker.fetch(getListReq("plc_owned", "", h.visitorCookie), h.envV4Off)).status, 404);
  assert.equal((await worker.fetch(getListReq("plc_owned", "", h.otherCookie), h.envWithV4)).status, 404);
  assert.equal((await worker.fetch(getListReq("plc_private", "", h.ownerCookie), h.envWithV4)).status, 404);
  assert.equal((await worker.fetch(getListReq("plc_missing", "", h.ownerCookie), h.envWithV4)).status, 404);
});

test("GET correction-proposals scopes visibility (self / owner / steward / third-party), orders newest first, and filters by proposal_status", async () => {
  const h = createHarness();
  const insert = h.obs.prepare(
    `INSERT INTO place_correction_proposals (
       proposal_id, place_id, proposer_user_id, proposal_type, proposed_payload_json,
       proposal_status, review_note, reviewed_by_user_id, reviewed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insert.run(
    "prop_v_old",
    "plc_owned",
    "user_69bc926c2eca4",
    "typo",
    JSON.stringify({ proposedValue: "連理公園" }),
    "pending",
    null,
    null,
    null,
    "2026-11-30T01:00:00.000Z",
    "2026-11-30T01:00:00.000Z",
  );
  insert.run(
    "prop_r_mid",
    "plc_owned",
    "user_recorder_1",
    "hours",
    JSON.stringify({ proposedValue: "9:00-17:00" }),
    "applied",
    "確認して反映しました",
    "user_owner_1",
    "2026-11-30T02:30:00.000Z",
    "2026-11-30T02:00:00.000Z",
    "2026-11-30T02:30:00.000Z",
  );
  insert.run(
    "prop_v_new",
    "plc_owned",
    "user_69bc926c2eca4",
    "classification",
    JSON.stringify({ primaryCategory: "play" }),
    "dismissed",
    "自然観察エリアのため見送りました",
    "user_steward_1",
    "2026-11-30T03:30:00.000Z",
    "2026-11-30T03:00:00.000Z",
    "2026-11-30T03:30:00.000Z",
  );
  insert.run(
    "prop_other_place",
    "plc_ownerless",
    "user_69bc926c2eca4",
    "typo",
    JSON.stringify({ proposedValue: "青空公園" }),
    "pending",
    null,
    null,
    null,
    "2026-11-30T04:00:00.000Z",
    "2026-11-30T04:00:00.000Z",
  );

  const resSelf = await worker.fetch(getListReq("plc_owned", "", h.visitorCookie), h.envWithV4);
  assert.equal(resSelf.status, 200);
  const selfBody = await resSelf.json() as any;
  assert.equal(selfBody.ok, true);
  assert.deepEqual(selfBody.proposals.map((p: any) => p.proposal_id), ["prop_v_new", "prop_v_old"]);
  assert.deepEqual(Object.keys(selfBody.proposals[0]).sort(), [
    "created_at",
    "proposal_id",
    "proposal_status",
    "proposal_type",
    "proposed_payload_json",
    "review_note",
    "reviewed_at",
  ]);
  assert.equal(selfBody.proposals[0].proposal_status, "dismissed");
  assert.equal(selfBody.proposals[0].review_note, "自然観察エリアのため見送りました");
  assert.equal(selfBody.proposals[0].reviewed_at, "2026-11-30T03:30:00.000Z");
  assert.equal(selfBody.proposals[1].proposal_status, "pending");
  assert.equal(selfBody.proposals[1].review_note, null);
  assert.equal(selfBody.proposals[1].reviewed_at, null);

  const resOwner = await worker.fetch(getListReq("plc_owned", "", h.ownerCookie), h.envWithV4);
  assert.equal(resOwner.status, 200);
  const ownerBody = await resOwner.json() as any;
  assert.deepEqual(ownerBody.proposals.map((p: any) => p.proposal_id), ["prop_v_new", "prop_r_mid", "prop_v_old"]);

  const resSteward = await worker.fetch(getListReq("plc_owned", "", h.stewardCookie), h.envWithV4);
  assert.equal(resSteward.status, 200);
  const stewardBody = await resSteward.json() as any;
  assert.deepEqual(stewardBody.proposals.map((p: any) => p.proposal_id), ["prop_v_new", "prop_r_mid", "prop_v_old"]);

  const resThirdParty = await worker.fetch(getListReq("plc_owned", "", h.thirdPartyCookie), h.envWithV4);
  assert.equal(resThirdParty.status, 200);
  const thirdBody = await resThirdParty.json() as any;
  assert.deepEqual(thirdBody.proposals, []);

  const resExpiredMgr = await worker.fetch(getListReq("plc_owned", "", h.expiredManagerCookie), h.envWithV4);
  assert.equal(resExpiredMgr.status, 200);
  const expiredBody = await resExpiredMgr.json() as any;
  assert.deepEqual(expiredBody.proposals, []);

  const resFilterPending = await worker.fetch(getListReq("plc_owned", "proposal_status=pending", h.ownerCookie), h.envWithV4);
  assert.equal(resFilterPending.status, 200);
  assert.deepEqual(((await resFilterPending.json()) as any).proposals.map((p: any) => p.proposal_id), ["prop_v_old"]);

  const resFilterApplied = await worker.fetch(getListReq("plc_owned", "proposal_status=applied", h.ownerCookie), h.envWithV4);
  assert.equal(resFilterApplied.status, 200);
  assert.deepEqual(((await resFilterApplied.json()) as any).proposals.map((p: any) => p.proposal_id), ["prop_r_mid"]);

  const resFilterDismissed = await worker.fetch(getListReq("plc_owned", "status=dismissed", h.visitorCookie), h.envWithV4);
  assert.equal(resFilterDismissed.status, 200);
  assert.deepEqual(((await resFilterDismissed.json()) as any).proposals.map((p: any) => p.proposal_id), ["prop_v_new"]);

  const resBadFilter = await worker.fetch(getListReq("plc_owned", "proposal_status=invalid", h.ownerCookie), h.envWithV4);
  assert.equal(resBadFilter.status, 400);
});

test("POST correction-proposals decision enforces permissions, note requirement, updates without mutating place, rejects re-decision (409) and wrong place (404)", async () => {
  const h = createHarness();
  const insert = h.obs.prepare(
    `INSERT INTO place_correction_proposals (
       proposal_id, place_id, proposer_user_id, proposal_type, proposed_payload_json,
       proposal_status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'pending', '2026-11-30T01:00:00.000Z', '2026-11-30T01:00:00.000Z')`,
  );
  insert.run("prop_owned_1", "plc_owned", "user_69bc926c2eca4", "typo", JSON.stringify({ proposedValue: "連理（新）" }));
  insert.run("prop_owned_2", "plc_owned", "user_69bc926c2eca4", "classification", JSON.stringify({ primaryCategory: "play" }));
  insert.run("prop_owned_3", "plc_owned", "user_recorder_1", "hours", JSON.stringify({ proposedValue: "10:00-18:00" }));
  insert.run("prop_other_1", "plc_ownerless", "user_69bc926c2eca4", "typo", JSON.stringify({ proposedValue: "青空公園" }));

  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }), h.envWithV4)).status, 401);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.bannedCookie), h.envWithV4)).status, 401);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.ownerCookie, "https://evil.example"), h.envWithV4)).status, 403);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.ownerCookie), h.envV4Off)).status, 404);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.otherCookie), h.envWithV4)).status, 404);

  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.visitorCookie), h.envWithV4)).status, 403);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.recorderCookie), h.envWithV4)).status, 403);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.thirdPartyCookie), h.envWithV4)).status, 403);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.expiredManagerCookie), h.envWithV4)).status, 403);
  assert.equal((await worker.fetch(postDecisionReq("plc_ownerless", "prop_other_1", { decision: "applied" }, h.ownerCookie), h.envWithV4)).status, 403);

  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "approved" }, h.ownerCookie), h.envWithV4)).status, 400);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "dismissed" }, h.ownerCookie), h.envWithV4)).status, 400);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_owned_1", { decision: "dismissed", note: "   " }, h.ownerCookie), h.envWithV4)).status, 400);

  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_other_1", { decision: "applied" }, h.ownerCookie), h.envWithV4)).status, 404);
  assert.equal((await worker.fetch(postDecisionReq("plc_owned", "prop_nonexistent", { decision: "applied" }, h.ownerCookie), h.envWithV4)).status, 404);

  const placeBefore = h.obs.prepare("SELECT canonical_name, updated_at FROM places WHERE place_id = 'plc_owned'").get() as any;
  const catBefore = h.obs.prepare("SELECT primary_category, source FROM place_category_assignments WHERE place_id = 'plc_owned'").get() as any;

  const resApplyNoNote = await worker.fetch(
    postDecisionReq("plc_owned", "prop_owned_2", { decision: "applied" }, h.ownerCookie),
    h.envWithV4,
  );
  assert.equal(resApplyNoNote.status, 200);
  const applyBody = await resApplyNoNote.json() as any;
  assert.equal(applyBody.ok, true);
  assert.equal(applyBody.proposal.proposal_status, "applied");
  assert.equal(applyBody.proposal.review_note, null);
  assert.equal(applyBody.proposal.reviewed_by_user_id, "user_owner_1");
  assert.ok(applyBody.proposal.reviewed_at);

  const rowApplied = h.obs.prepare("SELECT * FROM place_correction_proposals WHERE proposal_id = 'prop_owned_2'").get() as any;
  assert.equal(rowApplied.proposal_status, "applied");
  assert.equal(rowApplied.review_note, null);
  assert.equal(rowApplied.reviewed_by_user_id, "user_owner_1");
  assert.ok(rowApplied.reviewed_at);
  assert.notEqual(rowApplied.updated_at, "2026-11-30T01:00:00.000Z");

  const placeAfter = h.obs.prepare("SELECT canonical_name, updated_at FROM places WHERE place_id = 'plc_owned'").get() as any;
  const catAfter = h.obs.prepare("SELECT primary_category, source FROM place_category_assignments WHERE place_id = 'plc_owned'").get() as any;
  assert.deepEqual(placeAfter, placeBefore);
  assert.deepEqual(catAfter, catBefore);

  const resApplyWithNote = await worker.fetch(
    postDecisionReq("plc_owned", "prop_owned_3", { decision: "applied", note: "営業時間を確認済み" }, h.stewardCookie),
    h.envWithV4,
  );
  assert.equal(resApplyWithNote.status, 200);
  const rowAppliedNote = h.obs.prepare("SELECT * FROM place_correction_proposals WHERE proposal_id = 'prop_owned_3'").get() as any;
  assert.equal(rowAppliedNote.proposal_status, "applied");
  assert.equal(rowAppliedNote.review_note, "営業時間を確認済み");
  assert.equal(rowAppliedNote.reviewed_by_user_id, "user_steward_1");

  const resDismiss = await worker.fetch(
    postDecisionReq("plc_owned", "prop_owned_1", { decision: "dismissed", note: "正式名称は連理のままです" }, h.stewardCookie),
    h.envWithV4,
  );
  assert.equal(resDismiss.status, 200);
  const rowDismissed = h.obs.prepare("SELECT * FROM place_correction_proposals WHERE proposal_id = 'prop_owned_1'").get() as any;
  assert.equal(rowDismissed.proposal_status, "dismissed");
  assert.equal(rowDismissed.review_note, "正式名称は連理のままです");
  assert.equal(rowDismissed.reviewed_by_user_id, "user_steward_1");
  assert.ok(rowDismissed.reviewed_at);

  const resProposerList = await worker.fetch(getListReq("plc_owned", "", h.visitorCookie), h.envWithV4);
  assert.equal(resProposerList.status, 200);
  const proposerListBody = await resProposerList.json() as any;
  const dismissedItem = proposerListBody.proposals.find((p: any) => p.proposal_id === "prop_owned_1");
  assert.equal(dismissedItem.proposal_status, "dismissed");
  assert.equal(dismissedItem.review_note, "正式名称は連理のままです");

  const resRedecideApplied = await worker.fetch(
    postDecisionReq("plc_owned", "prop_owned_2", { decision: "dismissed", note: "取り消し" }, h.ownerCookie),
    h.envWithV4,
  );
  assert.equal(resRedecideApplied.status, 409);

  const resRedecideDismissed = await worker.fetch(
    postDecisionReq("plc_owned", "prop_owned_1", { decision: "applied" }, h.ownerCookie),
    h.envWithV4,
  );
  assert.equal(resRedecideDismissed.status, 409);

  const rowStillDismissed = h.obs.prepare("SELECT proposal_status, review_note, reviewed_by_user_id FROM place_correction_proposals WHERE proposal_id = 'prop_owned_1'").get() as any;
  assert.equal(rowStillDismissed.proposal_status, "dismissed");
  assert.equal(rowStillDismissed.review_note, "正式名称は連理のままです");
  assert.equal(rowStillDismissed.reviewed_by_user_id, "user_steward_1");
});

function seedAddressProposal(h: ReturnType<typeof createHarness>, mode: string | null) {
  if (mode !== null) {
    h.obs
      .prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility, public_location_mode, valid_to, created_at) VALUES ('pol_gate_1', 'plc_owned', 'public', ?, NULL, '2026-12-01T00:00:00Z')")
      .run(mode);
  }
  h.obs
    .prepare("INSERT INTO place_correction_proposals (proposal_id, place_id, proposer_user_id, proposal_type, proposed_payload_json, proposal_status, created_at, updated_at) VALUES ('prop_addr_1', 'plc_owned', 'user_other_1', 'address', ?, 'pending', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')")
    .run(JSON.stringify({ proposedValue: "新しい住所1-1", currentValue: "秘匿の番地7-7-7" }));
}

async function listPayloads(h: ReturnType<typeof createHarness>) {
  const response = await handleListPlaceV4CorrectionProposals(
    "plc_owned",
    new URL("https://zukan.earth/api/v1/places/plc_owned/correction-proposals"),
    { userId: "user_owner_1" },
    h.envWithV4,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { proposals: Array<{ proposed_payload_json: string }> };
  assert.equal(body.proposals.length, 1);
  return body.proposals[0]!.proposed_payload_json;
}

test("proposal list API withholds the saved current address when the place location mode is not place", async () => {
  const h = createHarness();
  seedAddressProposal(h, "hidden");
  const payload = await listPayloads(h);
  assert.ok(!payload.includes("秘匿の番地7-7-7"));
  assert.ok(payload.includes("新しい住所1-1"));
});

test("proposal list API withholds the saved current address when the place has no policy", async () => {
  const h = createHarness();
  seedAddressProposal(h, null);
  const payload = await listPayloads(h);
  assert.ok(!payload.includes("秘匿の番地7-7-7"));
  assert.ok(payload.includes("新しい住所1-1"));
});

test("proposal list API returns the saved current address when the place location mode is place", async () => {
  const h = createHarness();
  seedAddressProposal(h, "place");
  const payload = await listPayloads(h);
  assert.ok(payload.includes("秘匿の番地7-7-7"));
  assert.ok(payload.includes("新しい住所1-1"));
});

test("proposal decision response withholds the saved current address when the place location mode is not place", async () => {
  const h = createHarness();
  seedAddressProposal(h, "hidden");
  const request = new Request("https://zukan.earth/api/v1/places/plc_owned/correction-proposals/prop_addr_1/decision", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "dismissed", note: "根拠が不足しています" }),
  });
  const response = await handleDecidePlaceV4CorrectionProposal("plc_owned", "prop_addr_1", request, { userId: "user_owner_1" }, h.envWithV4);
  assert.equal(response.status, 200);
  const body = await response.json() as { proposal: { proposed_payload_json: string } };
  assert.ok(!body.proposal.proposed_payload_json.includes("秘匿の番地7-7-7"));
  assert.ok(body.proposal.proposed_payload_json.includes("新しい住所1-1"));
});
