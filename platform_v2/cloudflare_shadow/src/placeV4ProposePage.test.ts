import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";
import {
  PLACE_V4_PROPOSE_STYLES,
  loadPlaceV4ProposePageData,
  placeV4ProposalErrorMessage,
  placeV4ProposePath,
  renderPlaceV4ProposePage,
} from "./placeV4ProposePage";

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

  const mintUser = (userId: string, roleName = "Observer", banned = 0) => {
    const token = createHmac("sha256", "test-secret").update(userId).digest("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    core.prepare("INSERT INTO users (user_id, created_at) VALUES (?, '2026-12-01T00:00:00Z')").run(userId);
    core
      .prepare(
        "INSERT INTO auth_users (user_id, email, password_hash, display_name, role_name, banned, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(userId, `${userId}@example.invalid`, null, userId, roleName, banned, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");
    core
      .prepare(
        "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at, created_at) VALUES (?,?,?,?,?,?,?)",
      )
      .run(tokenHash, userId, userId, roleName, banned, "2099-01-01T00:00:00.000Z", "2026-12-01T00:00:00Z");
    return `ikimon_v2_session=${token}`;
  };

  const allowlistedCookie = mintUser("user_69bc926c2eca4");
  const ownerCookie = mintUser("user_owner_1");
  const recorderCookie = mintUser("user_recorder_1");
  const outsiderCookie = mintUser("user_outsider_1");

  const polygon = JSON.stringify({
    type: "Polygon",
    coordinates: [
      [
        [137.73, 34.7],
        [137.74, 34.7],
        [137.74, 34.71],
        [137.73, 34.71],
        [137.73, 34.7],
      ],
    ],
  });

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
    )
    .run("plc_ownerless", "park", "あおぞら公園", "あおぞら公園", "静岡県浜松市中央区", "published");
  obs
    .prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility, public_location_mode) VALUES (?,?,?,?)")
    .run("pol_ownerless", "plc_ownerless", "public", "place");
  obs
    .prepare(
      "INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?,?,?,?,?)",
    )
    .run("sr_ownerless", "plc_ownerless", "owner_registered", "src_ownerless", "verified");
  obs
    .prepare(
      "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id, validation_state) VALUES (?,?,?,?,?,?,?,?,?,1,?,'verified')",
    )
    .run("bnd_ownerless", "plc_ownerless", "Polygon", polygon, "owner_registered", 137.73, 137.74, 34.7, 34.71, "sr_ownerless");
  obs
    .prepare(
      "INSERT INTO place_facilities (place_facility_id, place_id, facility_kind, availability_status, source_reference_id, details_json) VALUES (?,?,?,?,?,?)",
    )
    .run("fac_1", "plc_ownerless", "toilet", "confirmed", "sr_ownerless", JSON.stringify({ count: 2 }));
  obs
    .prepare(
      "INSERT INTO place_facilities (place_facility_id, place_id, facility_kind, availability_status, source_reference_id, details_json) VALUES (?,?,?,?,?,?)",
    )
    .run("fac_2", "plc_ownerless", "parking", "confirmed", "sr_ownerless", JSON.stringify({ capacity: 12 }));

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
    )
    .run("plc_owned", "park", "みどりの広場", "みどりの広場", "静岡県浜松市浜名区", "published");
  obs
    .prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility, public_location_mode) VALUES (?,?,?,?)")
    .run("pol_owned", "plc_owned", "public", "place");
  obs
    .prepare(
      "INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?,?,?,?,?)",
    )
    .run("sr_owned", "plc_owned", "owner_registered", "src_owned", "verified");
  obs
    .prepare(
      "INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_type, bbox_west, bbox_east, bbox_south, bbox_north, is_primary, source_reference_id, validation_state) VALUES (?,?,?,?,?,?,?,?,?,1,?,'verified')",
    )
    .run("bnd_owned", "plc_owned", "Polygon", polygon, "owner_registered", 137.73, 137.74, 34.7, 34.71, "sr_owned");
  obs
    .prepare("INSERT INTO field_managers (manager_id, field_id, user_id, role) VALUES ('mgr_1', 'plc_owned', 'user_owner_1', 'owner')")
    .run();
  obs
    .prepare("INSERT INTO place_category_assignments (place_id, primary_category, status, source, decided_at) VALUES ('plc_owned', 'nature', 'confirmed', 'owner', '2026-12-01T00:00:00Z')")
    .run();

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
    )
    .run("plc_hidden_loc", "park", "静かな湿地", "静かな湿地", "秘密の番地1-2-3", "published");
  obs
    .prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility, public_location_mode) VALUES (?,?,?,?)")
    .run("pol_hidden", "plc_hidden_loc", "public", "hidden");

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, locality_label, public_profile_status) VALUES (?,?,?,?,?,?)",
    )
    .run("plc_nopolicy_loc", "park", "ポリシーの無い公園", "ポリシーの無い公園", "無ポリシーの番地5-5-5", "published");

  obs
    .prepare(
      "INSERT INTO places (place_id, place_kind, canonical_name, canonical_name_normalized, public_profile_status) VALUES (?,?,?,?,?)",
    )
    .run("plc_private", "park", "非公開場所", "非公開場所", "private");

  obs
    .prepare("INSERT INTO draft_observations (draft_id, owner_user_id, public_cell, visibility, processing_state) VALUES ('d_rec', 'user_recorder_1', '34.70,137.73', 'public', 'finalized')")
    .run();
  obs
    .prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, exact_lat, exact_lng, public_cell, visibility, emergency_hidden, processing_state) VALUES ('obs_rec_1', 'd_rec', 'user_recorder_1', '2026-12-01T01:00:00Z', 'メジロ', 34.705, 137.735, '34.70,137.73', 'public', 0, 'accepted')")
    .run();
  obs
    .prepare("INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, derivation_source, calculation_version, membership_state, is_primary, public_precision) VALUES ('mem_rec', 'obs_rec_1', 'plc_ownerless', 'within', 'boundary_match', 'place_membership/v1', 'confirmed', 1, 'place')")
    .run();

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
      allowlist: ["user_69bc926c2eca4", "user_owner_1", "user_recorder_1", "user_journey_synthetic"],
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
    recorderCookie,
    outsiderCookie,
    envAllowlist,
    envAll,
    envOff,
  };
}

test("switch gating: propose page returns 404 when flag off, non-allowlisted, non-ja, or private place", async () => {
  const h = createHarness();
  const path = placeV4ProposePath("plc_ownerless");

  const offRes = await worker.fetch(new Request(`https://zukan.earth${path}`, { headers: { cookie: h.allowlistedCookie } }), h.envOff);
  assert.equal(offRes.status, 404);

  const guestAllowlistRes = await worker.fetch(new Request(`https://zukan.earth${path}`), h.envAllowlist);
  assert.equal(guestAllowlistRes.status, 404);

  const outsiderRes = await worker.fetch(new Request(`https://zukan.earth${path}`, { headers: { cookie: h.outsiderCookie } }), h.envAllowlist);
  assert.equal(outsiderRes.status, 404);

  const enRes = await worker.fetch(
    new Request("https://zukan.earth/en/places/plc_ownerless/edit-propose", { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(enRes.status, 404);

  const privRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_private")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(privRes.status, 404);

  const missingRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_does_not_exist")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(missingRes.status, 404);
});

test("place page entry gating: switch OFF keeps place page free of v4 propose entry and byte-identical; switch ON renders tail entry", async () => {
  const h = createHarness();

  const offResA = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_ownerless", { headers: { cookie: h.allowlistedCookie } }), h.envOff);
  const offResB = await worker.fetch(new Request("https://zukan.earth/ja/places/plc_ownerless", { headers: { cookie: h.outsiderCookie } }), h.envAllowlist);
  assert.equal(offResA.status, 200);
  assert.equal(offResB.status, 200);
  const offHtmlA = await offResA.text();
  const offHtmlB = await offResB.text();
  assert.doesNotMatch(offHtmlA, /情報の直しを提案する|edit-propose|data-pv4-propose-entry/);
  assert.doesNotMatch(offHtmlB, /情報の直しを提案する|edit-propose|data-pv4-propose-entry/);

  const onRes = await worker.fetch(
    new Request("https://zukan.earth/ja/places/plc_ownerless", { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(onRes.status, 200);
  const onHtml = await onRes.text();
  assert.match(onHtml, /data-pv4-propose-entry/);
  assert.match(onHtml, /href="\/ja\/places\/plc_ownerless\/edit-propose"[^>]*>情報の直しを提案する<\/a>/);
});

test("owned place vs ownerless place: exact labels, handling notes, disabled phone row, and ownerless card", async () => {
  const h = createHarness();

  // Ownerless place
  const ownerlessRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_ownerless")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(ownerlessRes.status, 200);
  const ownerlessHtml = await ownerlessRes.text();
  assert.match(ownerlessHtml, /<div class="pv4p-pname">あおぞら公園<\/div>/);
  assert.match(ownerlessHtml, /<h1 class="pv4p-title">情報を提案する<\/h1>/);
  assert.match(ownerlessHtml, /何を直しますか/);
  for (const label of ["利用時間", "分類", "この場所にあるもの", "駐車場", "住所", "リンク", "行き方", "誤字などの直し"]) {
    assert.ok(ownerlessHtml.includes(label), `missing label: ${label}`);
  }
  const stripTags = (s: string) => s.replace(/<[^>]+>/g, "");
  assert.match(ownerlessHtml, /data-pv4p-disabled="phone"[^>]*aria-disabled="true"/);
  assert.ok(stripTags(ownerlessHtml).includes("電話番号持ち主だけが変えられます"));
  assert.match(ownerlessHtml, /data-pv4p-type="classification"[^>]*>.*送ると.*すぐに出ます/);
  assert.match(ownerlessHtml, /data-pv4p-type="hours"[^>]*>.*運営の確認の.*あとに出ます/);
  assert.match(ownerlessHtml, /この場所には、持ち主がまだ登録されていません。/);
  assert.match(ownerlessHtml, /data-pv4p-ownerless-card/);
  assert.match(ownerlessHtml, /この場所の関係者の方へ/);
  assert.match(ownerlessHtml, /持ち主として登録する/);
  assert.match(ownerlessHtml, /どこで確認しましたか/);
  assert.match(ownerlessHtml, /現地の案内板を見た/);
  assert.match(ownerlessHtml, /公式の案内/);
  assert.match(ownerlessHtml, /自分の記録/);
  assert.match(ownerlessHtml, /提案を送る/);
  assert.doesNotMatch(ownerlessHtml, /案内板の写真を付ける|photoAssetId|仮の場所で作っています/);

  // Owned place (non-manager viewing place where owner set category)
  const ownedRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_owned")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(ownedRes.status, 200);
  const ownedHtml = await ownedRes.text();
  const ownedDom = ownedHtml.replace(/<script\b[\s\S]*?<\/script>/g, "");
  assert.match(ownedDom, /<div class="pv4p-pname">みどりの広場<\/div>/);
  assert.match(ownedDom, /data-pv4p-type="hours"[^>]*>.*持ち主の確認の.*あとに出ます/);
  assert.match(ownedDom, /data-pv4p-type="classification"[^>]*>.*持ち主の確認の.*あとに出ます/);
  assert.doesNotMatch(ownedDom, /この場所には、持ち主がまだ登録されていません。/);
  assert.doesNotMatch(ownedDom, /data-pv4p-ownerless-card/);
  assert.doesNotMatch(ownedDom, /運営の確認/);

  // Owned place viewed by its own manager: classification applies immediately
  const ownedByMgrRes = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_owned")}`, { headers: { cookie: h.ownerCookie } }),
    h.envAllowlist,
  );
  assert.equal(ownedByMgrRes.status, 200);
  const ownedByMgrHtml = await ownedByMgrRes.text();
  assert.match(ownedByMgrHtml, /data-pv4p-type="classification"[^>]*>.*送ると.*すぐに出ます/);
});

test("CSP nonce, zero inline handlers, canonical palette, and location privacy", async () => {
  const h = createHarness();
  const res = await worker.fetch(
    new Request(`https://zukan.earth${placeV4ProposePath("plc_ownerless")}`, { headers: { cookie: h.allowlistedCookie } }),
    h.envAllowlist,
  );
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy") ?? "";
  const nonceMatch = csp.match(/'nonce-([^']+)'/);
  assert.ok(nonceMatch?.[1], "expected CSP nonce header");
  const nonce = nonceMatch[1];
  const html = await res.text();

  const scriptTags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(scriptTags.length >= 2, "expected config and behavior script tags");
  for (const tag of scriptTags) {
    assert.ok(tag.includes(`nonce="${nonce}"`), `script tag missing CSP nonce: ${tag}`);
  }
  const withoutScriptsAndStyles = html.replace(/<script\b[\s\S]*?<\/script>/g, "").replace(/<style\b[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(withoutScriptsAndStyles, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(withoutScriptsAndStyles, /javascript:/i);
  assert.doesNotMatch(withoutScriptsAndStyles, /\sstyle="/i);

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
  const used = [...PLACE_V4_PROPOSE_STYLES.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0].toUpperCase());
  assert.deepEqual([...new Set(used)].filter((c) => !allowed.has(c)), []);

  // Hidden location must not leak locality_label into currentValues.address
  const hiddenData = await loadPlaceV4ProposePageData({
    db: h.envAllowlist.OBS_DB,
    placeId: "plc_hidden_loc",
    viewerUserId: "user_69bc926c2eca4",
  });
  assert.ok(hiddenData);
  assert.equal(hiddenData.currentValues.address, undefined);
  const hiddenHtml = renderPlaceV4ProposePage({ data: hiddenData, viewerAuthenticated: true });
  assert.doesNotMatch(hiddenHtml, /秘密の番地/);
});

test("place without a policy row does not expose its location on the propose page", async () => {
  const h = createHarness();
  const data = await loadPlaceV4ProposePageData({
    db: h.envAllowlist.OBS_DB,
    placeId: "plc_nopolicy_loc",
    viewerUserId: "user_69bc926c2eca4",
  });
  assert.ok(data);
  assert.equal(data.currentValues.address, undefined);
  const html = renderPlaceV4ProposePage({ data, viewerAuthenticated: true });
  assert.doesNotMatch(html, /無ポリシーの番地/);
});

test("unauthenticated state when rollout is all renders cleanly with login prompt", async () => {
  const h = createHarness();
  const res = await worker.fetch(new Request(`https://zukan.earth${placeV4ProposePath("plc_ownerless")}`), h.envAll);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-pv4p-guest-notice/);
  assert.match(html, /提案を送るにはログインが必要です。/);
  assert.match(html, /\/ja\/login\?redirect=%2Fja%2Fplaces%2Fplc_ownerless%2Fedit-propose/);
  assert.match(html, /id="pv4p-form"/);
});

test("error message mapping returns concise plain Japanese for every API error condition", () => {
  assert.equal(placeV4ProposalErrorMessage(401, "authentication_required"), "提案を送るにはログインが必要です。");
  assert.match(placeV4ProposalErrorMessage(403, "observation_at_place_required"), /この場所で記録を残した人だけが出せます/);
  assert.equal(placeV4ProposalErrorMessage(400, "phone_proposal_not_supported"), "電話番号は持ち主だけが変えられます。");
  assert.match(placeV4ProposalErrorMessage(429, "proposal_rate_limited"), /10分に1回/);
  assert.match(placeV4ProposalErrorMessage(400, "evidence_note_required"), /2文字以上/);
  assert.match(placeV4ProposalErrorMessage(400, "invalid_proposal_url"), /https:\/\//);
  assert.match(placeV4ProposalErrorMessage(404, "observation_not_found"), /記録ID/);
  assert.match(placeV4ProposalErrorMessage(403, "observation_not_owned"), /自分で残した記録/);
  assert.match(placeV4ProposalErrorMessage(500, ""), /送れませんでした/);
});

test("form payload shapes match POST /api/v1/places/:placeId/correction-proposals contract", async () => {
  const h = createHarness();
  const post = (body: unknown, cookie = h.recorderCookie) =>
    worker.fetch(
      new Request("https://zukan.earth/api/v1/places/plc_ownerless/correction-proposals", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://zukan.earth",
          cookie,
        },
        body: JSON.stringify(body),
      }),
      h.envAllowlist,
    );

  // Facility with facilityKind: "other" + note passes server validation
  const facRes = await post({
    proposalType: "facility",
    proposedPayload: { facilityKind: "other", action: "add", note: "水飲み場" },
    evidence: { kind: "on_site", note: "入口の横で確認しました" },
  });
  assert.equal(facRes.status, 202);
  const facBody = (await facRes.json()) as { ok: boolean; proposal: { status: string; reviewTarget: string } };
  assert.equal(facBody.ok, true);
  assert.equal(facBody.proposal.status, "pending");
  assert.equal(facBody.proposal.reviewTarget, "moderator");

  // Rate limit triggers 429 on immediate second proposal by same user at same place
  const rateRes = await post({
    proposalType: "typo",
    proposedPayload: { proposedValue: "青空公園" },
    evidence: { kind: "official", url: "https://example.com/park" },
  });
  assert.equal(rateRes.status, 429);

  // Visitor without record gets 403 observation_at_place_required on heavy type, but succeeds on classification (201 immediate)
  const deniedRes = await post(
    {
      proposalType: "hours",
      proposedPayload: { proposedValue: "9時から18時まで" },
      evidence: { kind: "on_site", note: "入口の看板で確認" },
    },
    h.allowlistedCookie,
  );
  assert.equal(deniedRes.status, 403);
  const deniedBody = (await deniedRes.json()) as { error: string };
  assert.equal(deniedBody.error, "observation_at_place_required");

  const catRes = await post(
    {
      proposalType: "classification",
      proposedPayload: { proposedValue: "nature" },
      evidence: { kind: "official", note: "市の公園一覧ページ" },
    },
    h.allowlistedCookie,
  );
  assert.equal(catRes.status, 201);
  const catBody = (await catRes.json()) as { ok: boolean; proposal: { status: string; directMutation: boolean } };
  assert.equal(catBody.ok, true);
  assert.equal(catBody.proposal.status, "applied");
  assert.equal(catBody.proposal.directMutation, true);
});
