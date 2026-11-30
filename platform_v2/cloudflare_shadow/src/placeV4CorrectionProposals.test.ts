import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";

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
    .prepare("INSERT INTO place_category_assignments (place_id, primary_category, status, source, decided_at) VALUES ('plc_owned', 'nature', 'confirmed', 'human', '2026-11-30T00:00:00Z')")
    .run();

  const future = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const removeBy = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const allowRollout = JSON.stringify({
    PLACE_PAGE_V4_ENABLED: {
      state: "allowlist",
      allowlist: ["user_69bc926c2eca4", "user_recorder_1", "user_owner_1", "user_journey_synthetic"],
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
