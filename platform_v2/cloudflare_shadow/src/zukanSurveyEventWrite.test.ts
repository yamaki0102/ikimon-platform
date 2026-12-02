import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { worker } from "./index";

function createSurveyTestEnv(options?: { failSurveyDb?: boolean }) {
  const coreSqlite = new DatabaseSync(":memory:");
  coreSqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE area_watch_subscriptions (subscription_id TEXT PRIMARY KEY, user_id TEXT, target_type TEXT, target_id TEXT, label TEXT, href TEXT, active INTEGER);
  `);
  if (!options?.failSurveyDb) {
    for (const filename of [
      "0009_zukan_foundation_v2_source_identity.sql",
      "0010_zukan_foundation_v2_predicate_claims.sql",
      "0011_zukan_foundation_v2_authority_resolution.sql",
      "0012_zukan_foundation_v2_governance_rights.sql",
      "0013_zukan_foundation_v2_disputes_coverage.sql",
      "0014_zukan_foundation_v2_integrity_hardening.sql",
    ]) {
      coreSqlite.exec(readFileSync(new URL(`../migrations/core/${filename}`, import.meta.url), "utf8"));
    }
  }

  const obsSqlite = new DatabaseSync(":memory:");
  obsSqlite.exec(`
    CREATE TABLE draft_observations (draft_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, partition_month TEXT, processing_state TEXT, finalized_at TEXT);
    CREATE TABLE rollback_write_ledger (ledger_id TEXT PRIMARY KEY, event_type TEXT, target_id TEXT, partition_month TEXT, source_endpoint TEXT, payload_json TEXT, replay_sql TEXT);
    CREATE TABLE observation_write_idempotency (client_submission_id TEXT PRIMARY KEY, user_id TEXT, request_fingerprint TEXT, source_payload TEXT, write_status TEXT, visit_id TEXT, occurrence_id TEXT, occurrence_ids TEXT, place_id TEXT, created_at TEXT, updated_at TEXT, last_seen_at TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, draft_id TEXT, owner_user_id TEXT, observed_at TEXT, partition_month TEXT, taxon_label TEXT, note TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, emergency_hidden INTEGER, processing_state TEXT, public_area_label TEXT, updated_at TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, draft_id TEXT, observation_id TEXT, owner_user_id TEXT, object_key TEXT, mime TEXT, bytes INTEGER, processing_state TEXT, public_derivative_key TEXT, exif_scrub_state TEXT, public_ready_at TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT);
    CREATE TABLE public_safety_gate_marks (observation_id TEXT PRIMARY KEY, gate_version INTEGER, evaluated_at TEXT);
    CREATE TABLE observation_occurrences (occurrence_id TEXT PRIMARY KEY, observation_id TEXT, ordinal INTEGER, display_order INTEGER, taxon_label TEXT, scientific_name TEXT, taxon_rank TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, occurrence_id TEXT, owner_user_id TEXT, record_consent TEXT, research_use_consent TEXT, enterprise_report_consent TEXT, dataset_license TEXT, media_license TEXT, external_export_allowed INTEGER, withdrawal_status TEXT, source_payload_json TEXT, updated_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT, asset_count INTEGER, partition_month TEXT, public_area_label TEXT, updated_at TEXT);
    CREATE TABLE civic_observation_contexts (context_id TEXT, visit_id TEXT PRIMARY KEY, occurrence_id TEXT, context_kind TEXT, activity_label TEXT, activity_intent TEXT, participant_role TEXT, audience_scope TEXT, public_precision TEXT, risk_lane TEXT, report_consent TEXT, revisit_of_visit_id TEXT, field_id TEXT, route_id TEXT, plot_id TEXT, source_payload_json TEXT, updated_at TEXT);
    CREATE TABLE place_memory_entries (entry_id TEXT, visit_id TEXT, occurrence_id TEXT, user_id TEXT, public_cell TEXT, observed_at TEXT, place_name TEXT, summary_text TEXT, taxon_label TEXT, source_payload_json TEXT);
    CREATE TABLE place_memory_user_preferences (user_id TEXT PRIMARY KEY, auto_record_enabled INTEGER);
    CREATE TABLE area_owner_labels (visit_id TEXT PRIMARY KEY, area_label TEXT, updated_at TEXT);
  `);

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
          return { meta: { changes: Number(res.changes) } };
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

  const token = "survey-writer-tok";
  const hash = createHash("sha256").update(token).digest("hex");
  coreSqlite.prepare("INSERT INTO auth_sessions VALUES (?, 'user-survey-1', 'Survey User', 'Observer', NULL, 0, '2099-01-01T00:00:00Z', NULL)").run(hash);

  const env = {
    ENVIRONMENT: "staging",
    CORE_DB: wrapD1(coreSqlite),
    OBS_DB: wrapD1(obsSqlite),
    ASSET_BUCKET: { async get() { return null; }, async put() {} },
  } as unknown as Parameters<typeof worker.fetch>[1];

  return { coreSqlite, obsSqlite, env, cookie: `ikimon_v2_session=${token}` };
}

test("survey event write persists zukan_survey_events and detected taxa when complete_checklist_flag is true", async () => {
  const { coreSqlite, env, cookie } = createSurveyTestEnv();

  const res = await worker.fetch(
    new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        observationId: "obs-survey-true-1",
        clientSubmissionId: "sub-survey-true-1",
        userId: "user-survey-1",
        siteId: "place-maehara-1",
        siteName: "前原の雑木林",
        observedAt: "2026-11-30T01:00:00.000Z",
        latitude: 34.81,
        longitude: 137.73,
        taxon: { vernacularName: "ヤマガラ", rank: "species" },
        subjects: [
          { vernacularName: "ヤマガラ", rank: "species" },
          { vernacularName: "シロハラ", rank: "species" },
          { vernacularName: "未同定", rank: "unknown" },
        ],
        sourcePayload: {
          complete_checklist_flag: true,
          effort_minutes: 35,
        },
      }),
    }),
    env,
  );
  assert.equal(res.status, 201);

  const events = coreSqlite.prepare("SELECT * FROM zukan_survey_events").all() as Array<Record<string, unknown>>;
  assert.equal(events.length, 1);
  assert.equal(events[0]!.survey_event_id, "survey:obs-survey-true-1");
  assert.equal(events[0]!.started_at, "2026-11-30T01:00:00.000Z");
  assert.equal(events[0]!.ended_at, "2026-11-30T01:35:00.000Z");
  const scope = JSON.parse(String(events[0]!.subject_scope_json));
  assert.equal(scope.placeId, "place-maehara-1");
  assert.equal(scope.completeChecklist, true);
  const effort = JSON.parse(String(events[0]!.effort_json));
  assert.equal(effort.effortMinutes, 35);

  const outcomes = coreSqlite.prepare("SELECT * FROM zukan_detection_outcomes ORDER BY subject_id").all() as Array<Record<string, unknown>>;
  assert.equal(outcomes.length, 2);
  assert.deepEqual(
    outcomes.map((o) => ({ subject: o.subject_id, outcome: o.outcome })),
    [
      { subject: "taxon:シロハラ", outcome: "detected" },
      { subject: "taxon:ヤマガラ", outcome: "detected" },
    ],
  );
  coreSqlite.close();
});

test("survey event write skips survey tables when complete_checklist_flag is false", async () => {
  const { coreSqlite, env, cookie } = createSurveyTestEnv();

  const res = await worker.fetch(
    new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        observationId: "obs-survey-false-1",
        clientSubmissionId: "sub-survey-false-1",
        userId: "user-survey-1",
        siteId: "place-maehara-1",
        observedAt: "2026-11-30T02:00:00.000Z",
        latitude: 34.81,
        longitude: 137.73,
        taxon: { vernacularName: "スズメ", rank: "species" },
        sourcePayload: {
          complete_checklist_flag: false,
          effort_minutes: 20,
        },
      }),
    }),
    env,
  );
  assert.equal(res.status, 201);
  assert.equal((coreSqlite.prepare("SELECT COUNT(*) AS cnt FROM zukan_survey_events").get() as { cnt: number }).cnt, 0);
  assert.equal((coreSqlite.prepare("SELECT COUNT(*) AS cnt FROM zukan_detection_outcomes").get() as { cnt: number }).cnt, 0);
  coreSqlite.close();
});

test("survey event write persists survey event without effortMinutes and never fails observation save on DB error", async () => {
  const { coreSqlite, env, cookie } = createSurveyTestEnv();

  const res = await worker.fetch(
    new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        observationId: "obs-survey-no-min-1",
        clientSubmissionId: "sub-survey-no-min-1",
        userId: "user-survey-1",
        siteId: "place-maehara-1",
        observedAt: "2026-11-30T03:00:00.000Z",
        latitude: 34.81,
        longitude: 137.73,
        taxon: { vernacularName: "カラスノエンドウ", rank: "species" },
        sourcePayload: {
          complete_checklist_flag: true,
        },
      }),
    }),
    env,
  );
  assert.equal(res.status, 201);

  const ev = coreSqlite.prepare("SELECT * FROM zukan_survey_events").get() as Record<string, unknown>;
  assert.equal(JSON.parse(String(ev.effort_json)).effortMinutes, null);
  assert.equal(ev.ended_at, "2026-11-30T03:00:00.000Z");
  const det = coreSqlite.prepare("SELECT * FROM zukan_detection_outcomes").all() as Array<Record<string, unknown>>;
  assert.equal(det.length, 1);
  assert.equal(det[0]!.outcome, "detected");
  coreSqlite.close();

  const failing = createSurveyTestEnv({ failSurveyDb: true });
  const resFail = await worker.fetch(
    new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: failing.cookie },
      body: JSON.stringify({
        observationId: "obs-survey-db-err-1",
        clientSubmissionId: "sub-survey-db-err-1",
        userId: "user-survey-1",
        observedAt: "2026-11-30T04:00:00.000Z",
        latitude: 34.81,
        longitude: 137.73,
        taxon: { vernacularName: "スズメ", rank: "species" },
        sourcePayload: { complete_checklist_flag: true, effort_minutes: 10 },
      }),
    }),
    failing.env,
  );
  assert.equal(resFail.status, 201);
  failing.coreSqlite.close();
});
