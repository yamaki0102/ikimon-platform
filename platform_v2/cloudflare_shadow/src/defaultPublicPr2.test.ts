import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { worker } from "./index";
import { recordPageScriptAsset } from "./recordPageScriptAsset";
import { renderCloudflareRecordRecoverySignedHtml, resolveCloudflareRecordRecoveryState } from "./recordRecoveryHtml";
import { renderLibraryV2VisitDetailPage } from "./zukanLibraryV2";
import { recordCaptureCopy, renderRecordEntryStageHtml } from "./zukanRecordEntry";
import { recordCaptureCameraCopy } from "../../src/ui/siteShell";
import { ZUKAN_RECORD_MEMO_ONLY_SCRIPT } from "./zukanRecordMemoOnly";

function createPr2TestEnv() {
  const coreSqlite = new DatabaseSync(":memory:");
  coreSqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE area_watch_subscriptions (subscription_id TEXT PRIMARY KEY, user_id TEXT, target_type TEXT, target_id TEXT, label TEXT, href TEXT, active INTEGER);
    CREATE TABLE zukan_book_publications (group_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, place_name TEXT, observation_ids_json TEXT, published INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
    CREATE TABLE zukan_observation_publications (user_id TEXT NOT NULL, observation_id TEXT NOT NULL, place_id TEXT, legacy_group_key TEXT, published INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, observation_id));
  `);

  const obsSqlite = new DatabaseSync(":memory:");
  obsSqlite.exec(`
    CREATE TABLE draft_observations (draft_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, partition_month TEXT, processing_state TEXT, finalized_at TEXT);
    CREATE TABLE rollback_write_ledger (ledger_id TEXT PRIMARY KEY, event_type TEXT, target_id TEXT, partition_month TEXT, source_endpoint TEXT, payload_json TEXT, replay_sql TEXT);
    CREATE TABLE observation_write_idempotency (client_submission_id TEXT PRIMARY KEY, user_id TEXT, request_fingerprint TEXT, source_payload TEXT, write_status TEXT, visit_id TEXT, occurrence_id TEXT, occurrence_ids TEXT, place_id TEXT, created_at TEXT, updated_at TEXT, last_seen_at TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, draft_id TEXT, owner_user_id TEXT, observed_at TEXT, partition_month TEXT, taxon_label TEXT, note TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0, processing_state TEXT DEFAULT 'accepted', public_area_label TEXT, updated_at TEXT);
    CREATE TABLE observation_occurrences (occurrence_id TEXT PRIMARY KEY, observation_id TEXT, ordinal INTEGER, display_order INTEGER, taxon_label TEXT, scientific_name TEXT, taxon_rank TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, occurrence_id TEXT, owner_user_id TEXT, record_consent TEXT DEFAULT 'private', research_use_consent TEXT DEFAULT 'none', enterprise_report_consent TEXT DEFAULT 'none', dataset_license TEXT, media_license TEXT, external_export_allowed INTEGER DEFAULT 0, withdrawal_status TEXT DEFAULT 'active', source_payload_json TEXT DEFAULT '{}', updated_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0, partition_month TEXT, public_area_label TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE civic_observation_contexts (context_id TEXT, visit_id TEXT PRIMARY KEY, occurrence_id TEXT, context_kind TEXT, activity_label TEXT, activity_intent TEXT, participant_role TEXT, audience_scope TEXT, public_precision TEXT, risk_lane TEXT, report_consent TEXT, revisit_of_visit_id TEXT, field_id TEXT, route_id TEXT, plot_id TEXT, source_payload_json TEXT, updated_at TEXT);
    CREATE TABLE place_memory_entries (entry_id TEXT, visit_id TEXT, occurrence_id TEXT, user_id TEXT, public_cell TEXT, observed_at TEXT, place_name TEXT, summary_text TEXT, taxon_label TEXT, source_payload_json TEXT);
    CREATE TABLE place_memory_user_preferences (user_id TEXT PRIMARY KEY, auto_record_enabled INTEGER);
    CREATE TABLE area_owner_labels (visit_id TEXT PRIMARY KEY, area_label TEXT, updated_at TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, draft_id TEXT, observation_id TEXT, owner_user_id TEXT, object_key TEXT, sha256 TEXT, mime TEXT, bytes INTEGER, width INTEGER, height INTEGER, visibility TEXT, processing_state TEXT, uploaded_at TEXT, partition_month TEXT, duration_ms INTEGER, public_derivative_key TEXT, public_derivative_sha256 TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE outbox (outbox_id TEXT PRIMARY KEY, topic TEXT, target_id TEXT, payload_json TEXT, partition_month TEXT, dispatch_state TEXT DEFAULT 'pending', dispatched_at TEXT, attempts INTEGER DEFAULT 0, last_error TEXT);
    CREATE TABLE observation_reassessment_requests (request_id TEXT, observation_id TEXT, request_kind TEXT, actor_user_id TEXT, request_state TEXT, source_payload_json TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (observation_id, request_kind, actor_user_id));
    CREATE TABLE record_media_order (observation_id TEXT, asset_id TEXT, position INTEGER, PRIMARY KEY (observation_id, asset_id));
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    CREATE TABLE observation_identifications (identification_id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, actor_user_id TEXT NOT NULL, proposed_name TEXT, stance TEXT, is_current INTEGER NOT NULL DEFAULT 1, updated_at TEXT, created_at TEXT);
    CREATE TABLE observation_ai_review_targets (occurrence_id TEXT PRIMARY KEY, ai_assessment_status TEXT, candidate_vernacular_name TEXT, candidate_scientific_name TEXT, ai_recommended_taxon_name TEXT, candidate_taxon_rank TEXT, ai_recommended_rank TEXT, source_payload_json TEXT);
    CREATE TABLE record_containers (record_runtime TEXT NOT NULL, record_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, visibility TEXT NOT NULL, primary_source_type TEXT, source_record_key TEXT, title TEXT, summary_note TEXT, observed_at TEXT, public_cell TEXT, public_area_label TEXT, row_version INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (record_runtime, record_id));
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'ミゾゴイ', 'withhold');
  `);
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0017_public_map_snapshot_records.sql", import.meta.url), "utf8"));
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0067_record_observation_foundation.sql", import.meta.url), "utf8"));
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0081_record_reading_items.sql", import.meta.url), "utf8"));

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };
  const wrapD1 = (db: DatabaseSync) => ({
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = db.prepare(sql).get(...(binds as never[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = db.prepare(sql).all(...(binds as never[]));
          return { results: rows as T[] };
        },
        async run() {
          const res = db.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
    async batch(statements: WrappedStmt[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
  });

  const token = "pr2-test-session";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  coreSqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run("user-pr2");
  coreSqlite.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, rank_label, banned, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)"
  ).run(tokenHash, "user-pr2", "Tester", "member", "member", expiresAt, new Date().toISOString());

  const r2Objects = new Map<string, Uint8Array>();
  const env = {
    ENVIRONMENT: "test",
    OBSERVATION_DUAL_WRITE_MODE: "on",
    OBSERVATION_READ_CUTOVER_MODE: "on",
    CORE_DB: wrapD1(coreSqlite),
    OBS_DB: wrapD1(obsSqlite),
    MEDIA_QUEUE: { async send() {} },
    ASSET_BUCKET: {
      async put(key: string, value: ArrayBuffer | Uint8Array) {
        r2Objects.set(key, value instanceof Uint8Array ? value : new Uint8Array(value));
      },
      async get(key: string) {
        const data = r2Objects.get(key);
        return data ? { body: data } : null;
      },
      async head(key: string) {
        const data = r2Objects.get(key);
        return data ? { size: data.byteLength } : null;
      },
      async delete(key: string) {
        r2Objects.delete(key);
      },
    },
  } as unknown as Parameters<typeof worker.fetch>[1];

  return { coreSqlite, obsSqlite, env, token };
}

test("PR2: new record defaults to public with readmodel row, CC0/CC-BY licenses, and public-detail license exposure", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  // Existing private record must remain untouched
  obsSqlite.prepare(
    "INSERT INTO observations (observation_id, owner_user_id, observed_at, public_cell, visibility, emergency_hidden) VALUES (?, ?, ?, ?, ?, 0)"
  ).run("existing-priv", "user-pr2", "2026-10-01T00:00:00Z", "34.97_138.38", "private");
  obsSqlite.prepare(
    "INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, dataset_license, media_license) VALUES (?, ?, 'private', NULL, NULL)"
  ).run("existing-priv", "occ:existing-priv:0");

  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: JSON.stringify({
      observationId: "pr2-new-public",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  assert.equal(res.status, 201);
  const body = await res.json() as { ok: boolean; publicOutcome?: string };
  assert.equal(body.ok, true);
  assert.equal(body.publicOutcome, "public");

  const obs = obsSqlite.prepare("SELECT visibility FROM observations WHERE observation_id = ?").get("pr2-new-public") as { visibility: string } | undefined;
  assert.equal(obs?.visibility, "public");
  const rm = obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-new-public") as { observation_id: string } | undefined;
  assert.equal(rm?.observation_id, "pr2-new-public");
  const rights = obsSqlite.prepare("SELECT record_consent, dataset_license, media_license, research_use_consent, enterprise_report_consent, external_export_allowed FROM observation_data_rights WHERE visit_id = ?").get("pr2-new-public") as Record<string, unknown> | undefined;
  assert.equal(rights?.dataset_license, "CC0-1.0");
  assert.equal(rights?.record_consent, "public_summary");
  assert.equal(rights?.media_license, "CC-BY-4.0");
  assert.equal(rights?.research_use_consent, "none");
  assert.equal(rights?.enterprise_report_consent, "none");
  assert.equal(rights?.external_export_allowed, 0);

  const detailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/pr2-new-public/public-detail"), env);
  assert.equal(detailRes.status, 200);
  const detailJson = await detailRes.json() as { observation: { datasetLicense: string | null; mediaLicense: string | null; licenseText: string | null } };
  assert.equal(detailJson.observation.datasetLicense, "CC0-1.0");
  assert.equal(detailJson.observation.mediaLicense, "CC-BY-4.0");
  assert.equal(detailJson.observation.licenseText, "data CC0 / photo CC BY");

  // Existing private record untouched
  const existingObs = obsSqlite.prepare("SELECT visibility FROM observations WHERE observation_id = ?").get("existing-priv") as { visibility: string } | undefined;
  assert.equal(existingObs?.visibility, "private");
  const existingRm = obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("existing-priv");
  assert.equal(existingRm, undefined);
  const existingRights = obsSqlite.prepare("SELECT record_consent, dataset_license, media_license FROM observation_data_rights WHERE visit_id = ?").get("existing-priv") as { record_consent: string; dataset_license: string | null; media_license: string | null } | undefined;
  assert.equal(existingRights?.dataset_license, null);
  assert.equal(existingRights?.record_consent, "private");
  assert.equal(existingRights?.media_license, null);
});

test("PR2: withheld species saves with visibility public, no readmodel row, and outcome 'held'", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: JSON.stringify({
      observationId: "pr2-withheld",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "ミゾゴイ", rank: "species" },
    }),
  }), env);

  assert.equal(res.status, 201);
  const body = await res.json() as { publicOutcome?: string };
  assert.equal(body.publicOutcome, "held");
  const obs = obsSqlite.prepare("SELECT visibility FROM observations WHERE observation_id = ?").get("pr2-withheld") as { visibility: string } | undefined;
  assert.equal(obs?.visibility, "public");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-withheld"), undefined);
});

test("PR2: facePrivacy pending_review holds photo upload and returns publicOutcome 'held'", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "pr2-face-hold",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const uploadRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/pr2-face-hold/photos/upload", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      filename: "face.jpg",
      mimeType: "image/jpeg",
      base64Data: jpegBytes.toString("base64"),
      facePrivacy: "pending",
    }),
  }), env);

  assert.equal(uploadRes.status, 200);
  const uploadBody = await uploadRes.json() as { ok: boolean; publicOutcome?: string };
  assert.equal(uploadBody.ok, true);
  assert.equal(uploadBody.publicOutcome, "held");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-face-hold"), undefined);
});

test("PR2: locationUnset stays visibility private and publicOutcome 'private'", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "pr2-no-loc",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: null,
      longitude: null,
      taxon: { vernacularName: "メジロ", rank: "species" },
    }),
  }), env);

  assert.equal(res.status, 201);
  const body = await res.json() as { publicOutcome?: string };
  assert.equal(body.publicOutcome, "private");
  const obs = obsSqlite.prepare("SELECT visibility FROM observations WHERE observation_id = ?").get("pr2-no-loc") as { visibility: string } | undefined;
  assert.equal(obs?.visibility, "private");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-no-loc"), undefined);
  const rights = obsSqlite.prepare("SELECT record_consent, dataset_license, media_license FROM observation_data_rights WHERE visit_id = ?").get("pr2-no-loc") as { record_consent: string; dataset_license: string | null; media_license: string | null } | undefined;
  assert.equal(rights?.dataset_license, null);
  assert.equal(rights?.record_consent, "private");
  assert.equal(rights?.media_license, null);
});

test("PR2: toggle to private removes readmodel and zukan layer entry; toggle back to public does not re-add to zukan layer", async () => {
  const { coreSqlite, obsSqlite, env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "pr2-toggle",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  // Publish to zukan layer
  const pubRes = await worker.fetch(new Request("https://zukan.earth/api/v1/zukan-top/publish", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({ groupKey: "2026-12-01__place-1", placeId: "place_1", placeName: "連理の木", observationIds: ["pr2-toggle"] }),
  }), env);
  assert.equal(pubRes.status, 200);
  assert.equal((coreSqlite.prepare("SELECT published FROM zukan_observation_publications WHERE observation_id = ?").get("pr2-toggle") as { published: number } | undefined)?.published, 1);
  assert.equal((coreSqlite.prepare("SELECT COUNT(*) AS n FROM zukan_book_publications").get() as { n: number }).n, 0);

  // Toggle to private ("自分のみに戻す")
  const fdPriv = new FormData();
  fdPriv.set("action", "set_visibility");
  fdPriv.set("visibility", "private");
  fdPriv.set("operation_id", "op-priv-1");
  const privRes = await worker.fetch(new Request("https://zukan.earth/api/v1/records/pr2-toggle/observation-actions", {
    method: "POST",
    headers: { origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: fdPriv,
  }), env);
  assert.equal(privRes.status, 303);
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-toggle"), undefined);
  assert.equal((coreSqlite.prepare("SELECT published FROM zukan_observation_publications WHERE observation_id = ?").get("pr2-toggle") as { published: number } | undefined)?.published, 0);
  assert.equal((coreSqlite.prepare("SELECT COUNT(*) AS n FROM zukan_book_publications").get() as { n: number }).n, 0);

  // Toggle back to public
  const fdPub = new FormData();
  fdPub.set("action", "set_visibility");
  fdPub.set("visibility", "public");
  fdPub.set("operation_id", "op-pub-1");
  const backPubRes = await worker.fetch(new Request("https://zukan.earth/api/v1/records/pr2-toggle/observation-actions", {
    method: "POST",
    headers: { origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: fdPub,
  }), env);
  assert.equal(backPubRes.status, 303);
  assert.equal((obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("pr2-toggle") as { observation_id: string } | undefined)?.observation_id, "pr2-toggle");
  assert.equal((coreSqlite.prepare("SELECT published FROM zukan_observation_publications WHERE observation_id = ?").get("pr2-toggle") as { published: number } | undefined)?.published, 0);
  assert.equal((coreSqlite.prepare("SELECT COUNT(*) AS n FROM zukan_book_publications").get() as { n: number }).n, 0);
});

test("PR2: client payloads default to public and UI copy matches specification", () => {
  assert.match(recordPageScriptAsset().content.toString("utf8"), /visibility:\s*"public"/);
  assert.match(ZUKAN_RECORD_MEMO_ONLY_SCRIPT, /visibility:\s*"public"/);
  const recUrl = new URL("https://zukan.earth/ja/record/recover");
  const recoveryHtml = renderCloudflareRecordRecoverySignedHtml(
    { userId: "user-pr2", displayName: "Tester" },
    recUrl,
    "nonce",
    resolveCloudflareRecordRecoveryState(recUrl),
  );
  assert.match(recoveryHtml, /visibility:\s*"public"/);
  assert.match(recoveryHtml, /場所のページに載りました/);
  assert.match(recoveryHtml, /自分のみで保存しました/);
  assert.match(recoveryHtml, /確認が終わるまで公開されません/);

  const stageCopy = recordCaptureCopy("ja");
  const stageHtml = renderRecordEntryStageHtml({
    lang: "ja",
    prefix: "/ja",
    copy: stageCopy,
    engineCopy: recordCaptureCameraCopy("ja"),
    startMode: "photo",
    voiceButtonHtml: "",
  });
  assert.match(stageHtml, /保存すると、安全の確認を通った記録は場所のページに載ります。名前や場所は、あとから付けられます。/);
  assert.equal(stageCopy.savedHoldNote, "確認が必要な写真は、確認が終わるまで公開されません");

  const libHtml = renderLibraryV2VisitDetailPage({
    visitKey: "v1",
    headingTitle: "場所",
    dateLabel: "2026-12-01",
    areaLabel: null,
    timeRangeLabel: null,
    placeId: null,
    placeName: "場所",
    isPublic: false,
    zukanPublished: false,
    zukanEligibleObservationIds: [],
    observationIds: ["o1"],
    photos: [],
    videos: [],
    audios: [],
  } as never, { lang: "ja", displayName: "Tester" });
  assert.match(libHtml, /いまは自分のみです。公開すると、この場所の記録として載ります。/);
});

test("gate-once: photo upload runs civic_observation_contexts gate and readmodel delete only on first photo per observation", async () => {
  const { env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "pr2-gate-once",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const civicContextQueries: string[] = [];
  const readmodelDeleteQueries: string[] = [];
  const originalPrepare = env.OBS_DB.prepare.bind(env.OBS_DB);
  env.OBS_DB.prepare = ((sql: string) => {
    if (sql.includes("FROM civic_observation_contexts")) {
      civicContextQueries.push(sql);
    }
    if (sql.includes("DELETE FROM readmodel_public_observations")) {
      readmodelDeleteQueries.push(sql);
    }
    return originalPrepare(sql);
  }) as typeof env.OBS_DB.prepare;

  const uploadPhoto = async (tag: number, facePrivacy: string) => {
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, tag]);
    const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/pr2-gate-once/photos/upload", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
      body: JSON.stringify({
        filename: `photo-${tag}.jpg`,
        mimeType: "image/jpeg",
        base64Data: jpegBytes.toString("base64"),
        facePrivacy,
      }),
    }), env);
    assert.equal(res.status, 200);
    return await res.json() as { ok: boolean; publicOutcome?: string };
  };

  const first = await uploadPhoto(1, "no_faces");
  assert.equal(first.ok, true);
  assert.equal(first.publicOutcome, "public");
  assert.equal(civicContextQueries.length, 1);
  assert.equal(readmodelDeleteQueries.length, 0);

  const second = await uploadPhoto(2, "no_faces");
  assert.equal(second.ok, true);
  assert.equal(second.publicOutcome, "public");
  assert.equal(civicContextQueries.length, 1);
  assert.equal(readmodelDeleteQueries.length, 0);

  const third = await uploadPhoto(3, "pending");
  assert.equal(third.ok, true);
  assert.equal(third.publicOutcome, "held");
  assert.equal(civicContextQueries.length, 1);
  assert.equal(readmodelDeleteQueries.length, 0);
});

test("dual-accept: binary image upload matches JSON response shape", async () => {
  const { env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "dual-accept-shape",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x11]);
  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-shape/photos/upload?mediaRole=primary&position=0", {
    method: "POST",
    headers: {
      "content-type": "image/jpeg",
      "x-face-privacy": JSON.stringify({ detector: "mediapipe", status: "no_faces", faceCount: 0, error: null }),
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: jpegBytes,
  }), env);

  assert.equal(res.status, 200);
  const body = await res.json() as Record<string, unknown>;
  assert.equal(body.ok, true);
  assert.equal(body.visitId, "dual-accept-shape");
  assert.equal(body.occurrenceId, "occ:dual-accept-shape:0");
  assert.equal(typeof body.relativePath, "string");
  assert.equal(body.publicUrl, `/${body.relativePath}`);
  assert.equal(body.publicOutcome, "public");
  assert.deepEqual(body.compatibility, { attempted: false, succeeded: false });
  assert.equal(body.facePrivacy, "no_faces");
  assert.deepEqual(Object.keys(body.idempotency as Record<string, unknown>).sort(), ["key", "reused"]);
  assert.equal((body.idempotency as { reused: boolean }).reused, false);
  assert.deepEqual(body.reassessment, {
    state: "pending",
    kind: "standard",
    source: "cloudflare_photo_upload_atomic_reassessment",
  });
  assert.ok(body.dispatch && typeof body.dispatch === "object");
});

test("dual-accept: same image bytes via JSON and binary converge to one asset", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "dual-accept-idempotent",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x22]);
  const jsonRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-idempotent/photos/upload", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      filename: "bird.jpg",
      mimeType: "image/jpeg",
      base64Data: jpegBytes.toString("base64"),
      facePrivacy: "no_faces",
    }),
  }), env);
  assert.equal(jsonRes.status, 200);
  const jsonBody = await jsonRes.json() as { ok: boolean; relativePath: string; idempotency: { key: string; reused: boolean } };
  assert.equal(jsonBody.ok, true);
  assert.equal(jsonBody.idempotency.reused, false);

  const binRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-idempotent/photos/upload", {
    method: "POST",
    headers: {
      "content-type": "image/jpeg",
      "x-face-privacy": JSON.stringify({ status: "no_faces" }),
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: jpegBytes,
  }), env);
  assert.equal(binRes.status, 200);
  const binBody = await binRes.json() as { ok: boolean; relativePath: string; idempotency: { key: string; reused: boolean } };
  assert.equal(binBody.ok, true);
  assert.equal(binBody.idempotency.reused, true);
  assert.equal(binBody.idempotency.key, jsonBody.idempotency.key);
  assert.equal(binBody.relativePath, jsonBody.relativePath);

  const countRow = obsSqlite.prepare("SELECT COUNT(*) AS count FROM asset_ledger WHERE observation_id = ?").get("dual-accept-idempotent") as { count: number };
  assert.equal(countRow.count, 1);
});

test("dual-accept: x-face-privacy pending summary holds upload like JSON pending", async () => {
  const { obsSqlite, env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "dual-accept-face-pending",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x33]);
  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-face-pending/photos/upload", {
    method: "POST",
    headers: {
      "content-type": "image/jpeg",
      "x-face-privacy": JSON.stringify({ detector: "mediapipe", status: "pending", faceCount: 0, error: null }),
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: jpegBytes,
  }), env);

  assert.equal(res.status, 200);
  const body = await res.json() as { ok: boolean; publicOutcome?: string; facePrivacy?: string };
  assert.equal(body.ok, true);
  assert.equal(body.facePrivacy, "pending");
  assert.equal(body.publicOutcome, "held");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("dual-accept-face-pending"), undefined);
});

test("dual-accept: missing or malformed x-face-privacy falls back to default without throwing", async () => {
  const { env, token } = createPr2TestEnv();

  for (const [idx, headerValue] of [[1, null], [2, "{broken-json"]] as const) {
    const obsId = `dual-accept-face-fallback-${idx}`;
    await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
      body: JSON.stringify({
        observationId: obsId,
        userId: "user-pr2",
        observedAt: "2026-12-01T09:00:00Z",
        latitude: 34.9706,
        longitude: 138.3806,
        taxon: { vernacularName: "カワセミ", rank: "species" },
      }),
    }), env);

    const headers: Record<string, string> = {
      "content-type": "image/jpeg",
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    };
    if (headerValue !== null) {
      headers["x-face-privacy"] = headerValue;
    }
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x40 + idx]);
    const res = await worker.fetch(new Request(`https://zukan.earth/api/v1/observations/${obsId}/photos/upload?position=bad`, {
      method: "POST",
      headers,
      body: jpegBytes,
    }), env);

    assert.equal(res.status, 200);
    const body = await res.json() as { ok: boolean; facePrivacy?: string; publicOutcome?: string };
    assert.equal(body.ok, true);
    assert.equal(body.facePrivacy, "pending");
    assert.equal(body.publicOutcome, "held");
  }
});

test("dual-accept: binary upload enforces magic-byte validation like JSON", async () => {
  const { env, token } = createPr2TestEnv();

  await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      observationId: "dual-accept-magic",
      userId: "user-pr2",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x55]);
  const jsonRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-magic/photos/upload", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: `ikimon_v2_session=${token}` },
    body: JSON.stringify({
      filename: "mismatch.png",
      mimeType: "image/png",
      base64Data: jpegBytes.toString("base64"),
    }),
  }), env);
  assert.equal(jsonRes.status, 415);
  assert.deepEqual(await jsonRes.json(), { ok: false, error: "image_content_type_mismatch" });

  const binRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/dual-accept-magic/photos/upload", {
    method: "POST",
    headers: {
      "content-type": "image/png",
      origin: "https://zukan.earth",
      cookie: `ikimon_v2_session=${token}`,
    },
    body: jpegBytes,
  }), env);
  assert.equal(binRes.status, 415);
  assert.deepEqual(await binRes.json(), { ok: false, error: "image_content_type_mismatch" });
});
