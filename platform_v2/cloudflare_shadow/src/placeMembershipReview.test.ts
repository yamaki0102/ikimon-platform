import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import { deriveRecordPlaceMemberships, type PlaceMembershipDb } from "./placeMembershipDerivation";

function applySqlDir(db: DatabaseSync, dir: string) {
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const cleaned = readFileSync(path.join(dir, name), "utf8")
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    db.exec(cleaned);
  }
}

function wrapDb(raw: DatabaseSync) {
  const execStmt = (sql: string, args: unknown[]) => ({
    async first<T>() { return ((raw.prepare(sql).get(...(args as never[])) as T | undefined) ?? null); },
    async all<T>() { return { success: true, results: raw.prepare(sql).all(...(args as never[])) as T[], meta: {} }; },
    async run() { return { success: true, results: [], meta: raw.prepare(sql).run(...(args as never[])) }; },
  });
  return {
    prepare(sql: string) {
      return { bind(...args: unknown[]) { return execStmt(sql, args); }, ...execStmt(sql, []) };
    },
  };
}

async function createHarness() {
  const core = new DatabaseSync(":memory:");
  const obs = new DatabaseSync(":memory:");
  const migRoot = path.resolve(import.meta.dirname, "../migrations");
  applySqlDir(core, path.join(migRoot, "core"));
  applySqlDir(obs, path.join(migRoot, "observations"));

  const mintUser = (userId: string, displayName: string) => {
    const token = createHmac("sha256", "test-secret").update(userId).digest("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, '2026-11-30T00:00:00Z')").run(userId);
    core
      .prepare("INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,0,?,?)")
      .run(userId, `${userId}@example.invalid`, null, displayName, "Observer", "2026-11-30T00:00:00Z", "2026-11-30T00:00:00Z");
    core
      .prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at, created_at) VALUES (?,?,?,?,0,?,?)")
      .run(tokenHash, userId, displayName, "Observer", "2099-01-01T00:00:00.000Z", "2026-11-30T00:00:00Z");
    return `ikimon_v2_session=${token}`;
  };

  const ownerCookie = mintUser("user_owner_1", "管理者");
  const stewardCookie = mintUser("user_steward_1", "世話人");
  const expiredCookie = mintUser("user_expired_1", "期限切れ");
  const otherManagerCookie = mintUser("user_other_mgr_1", "別の管理者");
  const visitorCookie = mintUser("user_visitor_1", "通りすがり");
  mintUser("user_recorder_1", "記録した人");
  const readOnlyCookies = [mintUser("user_journey_synthetic", "巡回"), mintUser("user_acceptance_verifier", "検証")];

  for (const [placeId, name] of [["plc_a", "公園A"], ["plc_b", "公園B"], ["plc_c", "公園C"]] as const) {
    obs
      .prepare("INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, public_profile_status) VALUES (?, 'park', ?, ?, 'published')")
      .run(placeId, name, name);
    obs
      .prepare("INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id) VALUES (?, ?, 'polygon', ?, 'manual', 137, 138, 34, 35, 1, ?)")
      .run(`bnd_${placeId}`, placeId, JSON.stringify({ type: "Polygon", coordinates: [[[137, 34], [138, 34], [138, 35], [137, 35], [137, 34]]] }), `sr_${placeId}`);
  }

  for (const [managerId, placeId, userId, role, expiresAt] of [
    ["mgr_1", "plc_a", "user_owner_1", "owner", null],
    ["mgr_2", "plc_a", "user_steward_1", "steward", "2099-01-01T00:00:00.000Z"],
    ["mgr_3", "plc_a", "user_expired_1", "owner", "2020-01-01T00:00:00.000Z"],
    ["mgr_4", "plc_b", "user_other_mgr_1", "owner", null],
  ] as const) {
    obs
      .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role, expires_at) VALUES (?,?,?,?,?)")
      .run(managerId, placeId, userId, role, expiresAt);
  }

  const wrappedObs = wrapDb(obs);
  const env = { ENVIRONMENT: "production", CORE_DB: wrapDb(core), OBS_DB: wrappedObs } as unknown as Env;
  const derive = (recordId: string) => deriveRecordPlaceMemberships(wrappedObs as unknown as PlaceMembershipDb, recordId);

  const addRecord = async (recordId: string, taxonLabel: string | null, observedAt: string, createdAt: string) => {
    obs
      .prepare("INSERT INTO draft_observations (draft_id, owner_user_id, public_cell, visibility, processing_state) VALUES (?, 'user_recorder_1', '34.50,137.50', 'public', 'finalized')")
      .run(`d_${recordId}`);
    obs
      .prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, exact_lat, exact_lng, public_cell, visibility, emergency_hidden, processing_state) VALUES (?, ?, 'user_recorder_1', ?, ?, 34.5, 137.5, '34.50,137.50', 'public', 0, 'accepted')")
      .run(recordId, `d_${recordId}`, observedAt, taxonLabel);
    obs
      .prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count) VALUES (?, '34.50,137.50', ?, ?, 0)")
      .run(recordId, observedAt, taxonLabel);
    await derive(recordId);
    obs.prepare("UPDATE record_place_memberships SET created_at = ? WHERE record_id = ?").run(createdAt, recordId);
  };

  const addPhoto = (recordId: string, assetId: string, createdAt: string) => {
    obs
      .prepare(
        `INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, visibility, processing_state,
           public_derivative_key, exif_scrub_state, public_ready_at, public_derivative_verified_at, public_derivative_metadata_json, created_at)
         VALUES (?, ?, ?, 'user_recorder_1', ?, 'image/webp', 50000, 'public', 'uploaded', ?, 'scrubbed', ?, ?, '{"contentType":"image/webp","scannedContainer":"webp"}', ?)`,
      )
      .run(assetId, `d_${recordId}`, recordId, `uploads/${assetId}.webp`, `derived/${assetId}/display.webp`, createdAt, createdAt, createdAt);
  };

  const rows = (recordId: string) =>
    obs.prepare("SELECT * FROM record_place_memberships WHERE record_id = ? ORDER BY place_id").all(recordId) as Array<Record<string, string | null>>;
  const membershipId = (recordId: string, placeId: string) =>
    String(rows(recordId).find((row) => row.place_id === placeId)!.membership_id);

  await addRecord("obs_old", null, "2026-11-01T00:00:00Z", "2026-11-01 00:00:00");
  await addRecord("obs_new", "メジロ", "2026-11-02T00:00:00Z", "2026-11-02 00:00:00");
  addPhoto("obs_new", "asset_second", "2026-11-02 00:00:02");
  addPhoto("obs_new", "asset_first", "2026-11-02 00:00:01");

  const list = (placeId: string, cookie?: string) =>
    worker.fetch(
      new Request(`https://zukan.earth/api/v1/places/${placeId}/membership-candidates`, { headers: cookie ? { cookie } : {} }),
      env,
    );
  const review = (placeId: string, id: string, action: "promote" | "reject", cookie?: string, origin = "https://zukan.earth") =>
    worker.fetch(
      new Request(`https://zukan.earth/api/v1/places/${placeId}/membership-candidates/${id}/${action}`, {
        method: "POST",
        headers: { origin, ...(cookie ? { cookie } : {}) },
      }),
      env,
    );

  return { obs, derive, rows, membershipId, list, review, ownerCookie, stewardCookie, expiredCookie, otherManagerCookie, visitorCookie, readOnlyCookies };
}

type ListBody = { ok: boolean; candidates: Array<Record<string, unknown>> };

test("read-only principals can list candidates but cannot review them; ordinary non-managers still fail", async () => {
  const h = await createHarness();
  const id = h.membershipId("obs_new", "plc_a");
  const before = JSON.stringify(h.rows("obs_new"));
  assert.equal((await h.list("plc_a", h.visitorCookie)).status, 403);
  for (const cookie of h.readOnlyCookies) {
    const listed = await h.list("plc_a", cookie);
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json() as ListBody).candidates.map((item) => item.recordId), ["obs_new", "obs_old"]);
    for (const action of ["promote", "reject"] as const) {
      const response = await h.review("plc_a", id, action, cookie);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: "journey_read_only" });
    }
  }
  assert.equal(JSON.stringify(h.rows("obs_new")), before);
});

test("only an active owner or steward of the place can list or review", async () => {
  const h = await createHarness();
  const id = h.membershipId("obs_new", "plc_a");
  const before = JSON.stringify(h.rows("obs_new"));

  assert.equal((await h.list("plc_a")).status, 401);
  for (const cookie of [h.visitorCookie, h.expiredCookie, h.otherManagerCookie]) {
    assert.equal((await h.list("plc_a", cookie)).status, 403);
  }
  for (const action of ["promote", "reject"] as const) {
    assert.equal((await h.review("plc_a", id, action)).status, 401);
    assert.equal((await h.review("plc_a", id, action, h.visitorCookie)).status, 403);
    assert.equal((await h.review("plc_a", id, action, h.expiredCookie)).status, 403);
    assert.equal((await h.review("plc_a", id, action, h.ownerCookie, "https://evil.example")).status, 403);
  }
  assert.equal(JSON.stringify(h.rows("obs_new")), before);
  assert.equal((await h.list("plc_a", h.ownerCookie)).status, 200);
  assert.equal((await h.list("plc_a", h.stewardCookie)).status, 200);
});

test("list returns record, evidence and review fields, newest first, without removed rows", async () => {
  const h = await createHarness();
  const res = await h.list("plc_a", h.ownerCookie);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json() as ListBody;
  assert.equal(body.ok, true);
  assert.deepEqual(body.candidates.map((item) => item.recordId), ["obs_new", "obs_old"]);
  assert.deepEqual(body.candidates[0], {
    membershipId: h.membershipId("obs_new", "plc_a"),
    recordId: "obs_new",
    thumbnailUrl: "/derived-transform/w320/derived/asset_first/display.webp",
    recordName: "メジロ",
    observedAt: "2026-11-02T00:00:00Z",
    recorderName: "記録した人",
    basis: "boundary_containment",
    confidence: 0.5,
    ambiguous: true,
    otherCandidatePlaces: [{ placeId: "plc_b", name: "公園B" }, { placeId: "plc_c", name: "公園C" }],
    membershipState: "candidate",
    reviewedState: "unreviewed",
    reviewedBy: null,
    reviewedAt: null,
  });
  assert.equal(body.candidates[1]?.thumbnailUrl, null);
  assert.equal(body.candidates[1]?.recordName, null);

  h.obs.prepare("UPDATE record_place_memberships SET removed_at = CURRENT_TIMESTAMP WHERE membership_id = ?").run(h.membershipId("obs_old", "plc_a"));
  const after = await (await h.list("plc_a", h.ownerCookie)).json() as ListBody;
  assert.deepEqual(after.candidates.map((item) => item.recordId), ["obs_new"]);
});

test("list hides record details once the record is no longer public", async () => {
  const h = await createHarness();
  h.obs.exec("UPDATE record_place_memberships SET reviewed_state = 'rejected' WHERE record_id = 'obs_new'");
  h.obs.exec("UPDATE observations SET visibility = 'private' WHERE observation_id = 'obs_new'");
  const body = await (await h.list("plc_a", h.ownerCookie)).json() as ListBody;
  const item = body.candidates.find((entry) => entry.recordId === "obs_new")!;
  assert.deepEqual(
    [item.thumbnailUrl, item.recordName, item.observedAt, item.recorderName, item.reviewedState],
    [null, null, null, null, "rejected"],
  );
});

test("promote confirms the candidate, lowers the others and records the reviewer", async () => {
  const h = await createHarness();
  const id = h.membershipId("obs_new", "plc_a");
  const res = await h.review("plc_a", id, "promote", h.stewardCookie);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, membershipId: id, state: "confirmed", demotedCount: 2 });

  const body = await (await h.list("plc_a", h.ownerCookie)).json() as ListBody;
  const item = body.candidates.find((entry) => entry.membershipId === id)!;
  assert.equal(item.membershipState, "confirmed");
  assert.equal(item.reviewedState, "approved");
  assert.equal(item.reviewedBy, "user_steward_1");
  assert.ok(Number.isFinite(Date.parse(String(item.reviewedAt))));
  assert.deepEqual(item.otherCandidatePlaces, []);
  assert.equal(h.rows("obs_new").filter((row) => row.removed_at !== null).length, 2);
  assert.equal(h.rows("obs_old").filter((row) => row.removed_at !== null).length, 0);
});

test("rows that are confirmed, rejected or lowered cannot be promoted", async () => {
  const h = await createHarness();
  const confirmed = h.membershipId("obs_new", "plc_a");
  assert.equal((await h.review("plc_a", confirmed, "promote", h.ownerCookie)).status, 200);
  const rejected = h.membershipId("obs_old", "plc_a");
  assert.equal((await h.review("plc_a", rejected, "reject", h.ownerCookie)).status, 200);
  const lowered = h.membershipId("obs_new", "plc_b");

  for (const [placeId, id, cookie] of [
    ["plc_a", confirmed, h.ownerCookie],
    ["plc_a", rejected, h.ownerCookie],
    ["plc_b", lowered, h.otherManagerCookie],
  ] as const) {
    const res = await h.review(placeId, id, "promote", cookie);
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { ok: false, error: "not_promotable" });
  }
});

test("reject is idempotent, keeps the row and survives re-derivation", async () => {
  const h = await createHarness();
  const id = h.membershipId("obs_new", "plc_a");
  const expected = { ok: true, membershipId: id, state: "rejected" };
  const first = await h.review("plc_a", id, "reject", h.ownerCookie);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), expected);
  const stored = h.rows("obs_new").find((row) => row.membership_id === id)!;
  assert.equal(stored.reviewed_state, "rejected");
  assert.equal(stored.removed_at, null);
  const details = JSON.parse(String(stored.derivation_details_json));
  assert.equal(details.reviewedBy, "user_owner_1");
  assert.ok(Number.isFinite(Date.parse(details.reviewedAt)));

  const second = await h.review("plc_a", id, "reject", h.stewardCookie);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), expected);
  assert.deepEqual(h.rows("obs_new").find((row) => row.membership_id === id), stored);

  await h.derive("obs_new");
  assert.deepEqual(h.rows("obs_new").find((row) => row.membership_id === id), stored);
  h.obs.exec("UPDATE observations SET exact_lat = 10, exact_lng = 10 WHERE observation_id = 'obs_new'");
  await h.derive("obs_new");
  h.obs.exec("UPDATE observations SET exact_lat = 34.5, exact_lng = 137.5 WHERE observation_id = 'obs_new'");
  await h.derive("obs_new");
  assert.deepEqual(h.rows("obs_new").find((row) => row.membership_id === id), stored);
  assert.equal(h.rows("obs_new").length, 3);
});

test("confirmed and lowered rows cannot be rejected", async () => {
  const h = await createHarness();
  const confirmed = h.membershipId("obs_new", "plc_a");
  await h.review("plc_a", confirmed, "promote", h.ownerCookie);
  const before = JSON.stringify(h.rows("obs_new"));
  for (const [placeId, id, cookie] of [
    ["plc_a", confirmed, h.ownerCookie],
    ["plc_b", h.membershipId("obs_new", "plc_b"), h.otherManagerCookie],
  ] as const) {
    const res = await h.review(placeId, id, "reject", cookie);
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { ok: false, error: "not_rejectable" });
  }
  assert.equal(JSON.stringify(h.rows("obs_new")), before);
});

test("rows of another place cannot be operated through this place", async () => {
  const h = await createHarness();
  const foreign = h.membershipId("obs_new", "plc_b");
  const before = JSON.stringify(h.rows("obs_new"));
  for (const action of ["promote", "reject"] as const) {
    assert.equal((await h.review("plc_a", foreign, action, h.ownerCookie)).status, 404);
    assert.equal((await h.review("plc_a", "rpm_missing", action, h.ownerCookie)).status, 404);
  }
  assert.equal(JSON.stringify(h.rows("obs_new")), before);
});
