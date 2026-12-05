import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  READING_BACKFILL_MAX_PER_TICK,
  READING_BACKFILL_SELECT_SQL,
  READING_BACKFILL_VERSION,
  buildReadingBackfillPayload,
  buildReadingOnlyMutations,
  isPublicOnlyReassessmentPayload,
  isReadingOnlyPayload,
  readingBackfillEnabled,
} from "./readingBackfill";
import { buildObservationAiDualWritePlan } from "./cloudflareObservationAiDualWrite";
import { buildReadingReplay, inlineSql, replayTableCounts } from "./readingReplay";

const MIGRATIONS = [
  "0001_observation_write_contract.sql",
  "0004_public_derivative_gate.sql",
  "0012_public_derivative_binary_verification.sql",
  "0022_observation_identifications.sql",
  "0023_observation_identification_disputes.sql",
  "0026_observation_reassessment_requests.sql",
  "0030_observation_data_rights.sql",
  "0035_observation_record_ai_reviews.sql",
  "0043_civic_observation_contexts.sql",
  "0067_record_observation_foundation.sql",
  "0081_record_reading_items.sql",
];

function database(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) db.exec(readFileSync(path.join(process.cwd(), "migrations", "observations", migration), "utf8"));
  return db;
}

function addRecord(db: DatabaseSync, id: string, options: { request?: { state: string; payload: string }; humanIdentified?: boolean; observedAt?: string } = {}): void {
  db.prepare(`INSERT INTO observations
    (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state, created_at)
    VALUES (?, ?, 'owner-' || ?, ?, 'cell', 'public', 'accepted', '2025-01-01T00:00:00Z')`)
    .run(id, `draft-${id}`, id, options.observedAt ?? "2025-01-01T00:00:00Z");
  db.prepare(`INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, withdrawal_status)
    VALUES (?, ?, 'public_summary', 'active')`).run(id, `occ:${id}:0`);
  db.prepare(`INSERT INTO asset_ledger
    (asset_id, draft_id, observation_id, owner_user_id, object_key, sha256, mime, bytes, visibility,
     processing_state, created_at, uploaded_at, public_derivative_key, public_derivative_sha256,
     public_derivative_verified_at, public_derivative_metadata_json, public_ready_at, exif_scrub_state)
    VALUES (?, ?, ?, 'owner-' || ?, ?, 'source-sha', 'image/jpeg', 100, 'public', 'uploaded',
     '2025-01-02T00:00:00Z', '2025-01-02T00:00:00Z', 'public.webp', 'derivative-sha',
     '2025-01-02T00:01:00Z', '{"verified":true}', '2025-01-02T00:01:00Z', 'scrubbed')`)
    .run(`asset-${id}`, `draft-${id}`, id, id, `original/${id}`);
  if (options.humanIdentified) {
    db.prepare(`INSERT INTO observation_identifications (identification_id, occurrence_id, actor_user_id, proposed_name, source_key)
      VALUES (?, ?, 'human', 'Species', ?)`).run(`ident-${id}`, `occ:${id}:0`, `src-${id}`);
  }
  if (options.request) {
    db.prepare(`INSERT INTO observation_reassessment_requests
      (request_id, observation_id, request_kind, actor_user_id, request_state, source_payload_json)
      VALUES (?, ?, 'standard', 'owner-' || ?, ?, ?)`).run(`request-${id}`, id, id, options.request.state, options.request.payload);
  }
}

const select = (db: DatabaseSync, limit = 100) => db.prepare(READING_BACKFILL_SELECT_SQL).all(limit) as Array<{ observation_id: string }>;

test("backlog includes human-identified records lacking readings and excludes ones that already have readings", () => {
  const db = database();
  addRecord(db, "plain");
  addRecord(db, "human", { humanIdentified: true });
  addRecord(db, "done-ai", { request: { state: "completed", payload: "{}" } });
  addRecord(db, "has-reading");
  db.prepare(`INSERT INTO record_reading_items (item_id, record_runtime, record_id, kind, slot, source_key, anchor_locator_key, anchor_locator_json, display_order)
    VALUES ('00000000-0000-4000-8000-000000000001', 'cloudflare_d1', 'has-reading', 'feature', 'feature_kind', 'k', 'record', '{}', 0)`).run();
  assert.deepEqual(select(db).map((row) => row.observation_id).sort(), ["done-ai", "human", "plain"]);
  db.close();
});

test("backlog skips in-flight, failed and already reading-only requests, private and withdrawn records", () => {
  const db = database();
  addRecord(db, "pending", { request: { state: "pending", payload: "{}" } });
  addRecord(db, "processing", { request: { state: "processing", payload: "{}" } });
  addRecord(db, "failed", { request: { state: "failed", payload: "{}" } });
  addRecord(db, "ro-done", { request: { state: "completed", payload: JSON.stringify({ readingOnly: true, readingBackfillVersion: READING_BACKFILL_VERSION }) } });
  addRecord(db, "private");
  db.prepare("UPDATE observations SET visibility = 'private' WHERE observation_id = 'private'").run();
  addRecord(db, "withdrawn");
  db.prepare("UPDATE observation_data_rights SET withdrawal_status = 'withdrawn' WHERE visit_id = 'withdrawn'").run();
  addRecord(db, "ok");
  assert.deepEqual(select(db).map((row) => row.observation_id), ["ok"]);
  db.close();
});

test("records processed by the old reading-only pass without an organism row are queued again, once", () => {
  const db = database();
  const old = JSON.stringify({ readingOnly: true, readingBackfillVersion: "reading-backfill/v1" });
  addRecord(db, "old-no-organism", { request: { state: "completed", payload: old } });
  addRecord(db, "old-with-organism", { request: { state: "completed", payload: old } });
  db.prepare(`INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, assertion_status, verification_status, lifecycle_status, data_use_scope, subject_type, individual_certainty, captive_context, count_mode, display_order, context_json, provenance_json)
    VALUES ('00000000-0000-4000-8000-0000000000aa', 'cloudflare_d1', 'old-with-organism', 'owner-old-with-organism', 'k', 'ai', 'provisional', 'unreviewed', 'active', 'personal_only', 'organism', 'unknown', 'unknown', 'unknown', 0, '{}', '{}')`).run();
  addRecord(db, "new-pass", { request: { state: "completed", payload: JSON.stringify({ readingOnly: true, readingBackfillVersion: READING_BACKFILL_VERSION }) } });
  assert.deepEqual(select(db).map((row) => row.observation_id), ["old-no-organism"]);
  const row = select(db)[0] as unknown as { source_payload_json: string };
  const requeued = buildReadingBackfillPayload(row.source_payload_json, "2026-11-29T00:00:00Z");
  assert.equal((JSON.parse(requeued) as Record<string, unknown>).readingBackfillVersion, READING_BACKFILL_VERSION);
  assert.ok(isPublicOnlyReassessmentPayload(old, "other"));
  db.close();
});

test("backlog respects the limit and per-tick maximum is 10", () => {
  const db = database();
  for (let i = 0; i < 15; i += 1) addRecord(db, `r${String(i).padStart(2, "0")}`, { observedAt: `2025-02-${String(i + 1).padStart(2, "0")}T00:00:00Z` });
  assert.equal(select(db, READING_BACKFILL_MAX_PER_TICK).length, 10);
  assert.equal(READING_BACKFILL_MAX_PER_TICK, 10);
  db.close();
});

test("flag defaults off and the scheduled handler only enqueues when it is on", () => {
  assert.equal(readingBackfillEnabled({}), false);
  assert.equal(readingBackfillEnabled({ READING_BACKFILL_ENABLED: "off" }), false);
  assert.equal(readingBackfillEnabled({ READING_BACKFILL_ENABLED: "on" }), true);
  assert.equal(readingBackfillEnabled({ READING_BACKFILL_ENABLED: "1" }), true);
  const source = readFileSync(path.join(process.cwd(), "src", "index.ts"), "utf8");
  assert.match(source, /if \(readingBackfillEnabled\(env\)\) await requeueReadingBackfill\(env\);/u);
  const handler = source.slice(source.indexOf("async function runScheduledObservationReassessments"));
  assert.ok(handler.indexOf("readingBackfillEnabled(env)") < handler.indexOf("resumeGeminiObservationBatchGroups"));
  assert.match(readFileSync(path.join(process.cwd(), "wrangler.jsonc"), "utf8"), /"READING_BACKFILL_ENABLED": "(on|off)"/u);
});

test("payload marks reading-only, drops error state, and is recognized as public-only", () => {
  const payload = buildReadingBackfillPayload(JSON.stringify({ errorCode: "x", attemptCount: 2, keep: 1 }), "2026-11-29T00:00:00Z");
  const parsed = JSON.parse(payload) as Record<string, unknown>;
  assert.equal(parsed.readingOnly, true);
  assert.equal(parsed.attemptCount, 0);
  assert.equal(parsed.errorCode, undefined);
  assert.equal(parsed.keep, 1);
  assert.ok(isReadingOnlyPayload(payload));
  assert.ok(isPublicOnlyReassessmentPayload(payload, "other"));
  assert.ok(!isReadingOnlyPayload("{}"));
});

const environment = {
  assessment_state: "informative" as const,
  fields: { place_type: "forest" },
  cues: [{ slot: "place_type", label: "木", evidence: "e", asset_index: 0, confidence: 0.8 }],
  uncertain_cues: [],
};

test("reading-only mutations touch only reading tables and never taxon, assertion or identification", async () => {
  const mutations = await buildReadingOnlyMutations({
    recordId: "rec", requestId: "req", aiRunId: "run", mediaIds: ["a1"],
    merged: { recordClass: "organism", environment, featureKinds: ["rock"] } as never,
    cueIndexUnknown: true, model: "m", promptVersion: "p",
  });
  assert.ok(mutations.length > 0);
  for (const mutation of mutations) {
    assert.match(mutation.sql, /record_reading_(items|revisions)/u);
    assert.doesNotMatch(mutation.sql, /record_observations|observation_ai_suggestions|observation_identifications|assertion_status|accepted_identification|observation_ai_review_targets/u);
  }
  const source = readFileSync(path.join(process.cwd(), "src", "index.ts"), "utf8");
  const body = source.slice(source.indexOf("async function finalizeReadingOnlyReassessment"), source.indexOf("async function finalizeGeminiObservationReassessment"));
  assert.ok(body.length > 200);
  assert.doesNotMatch(body, /observation_ai_review_targets|observation_environment_records|identification|taxon_label|UPDATE observations/u);
  assert.match(body, /buildObservationAiDualWritePlan\(\{[\s\S]*candidate: merged\.candidate,[\s\S]*features: photo\.features,[\s\S]*place: photo\.place/u);
});

test("reading-only now saves the organism candidate as an AI-provisional row plus suggestion, and never touches human identification, taxon_label or accepted assertions", async () => {
  const plan = await buildObservationAiDualWritePlan({
    recordId: "rec", ownerUserId: "owner", mediaIds: ["a1"], legacyOccurrenceId: "occ:rec:0", requestId: "req", aiRunId: "run",
    candidate: { candidateKey: null, vernacularName: "アオサギ", scientificName: "Ardea cinerea", rank: "species", confidence: 0.7, visualEvidence: ["青灰色の羽"], needsMoreEvidence: [], subjectLocator: {}, nonBiological: false, coexistingSubjects: [] } as never,
    features: [{ kind: "rock" }],
    place: [],
  });
  assert.equal(plan.observationIds.length, 1);
  const sql = plan.mutations.map((mutation) => mutation.sql).join(" ");
  assert.match(sql, /INSERT INTO record_observations[\s\S]*'ai', 'provisional'/u);
  assert.match(sql, /INSERT INTO observation_ai_suggestions/u);
  assert.match(sql, /INSERT INTO record_reading_items/u);
  assert.doesNotMatch(sql, /observation_identifications|observation_identification_claims|taxon_label|UPDATE observations\b|DELETE FROM/u);
  const updates = plan.mutations.map((mutation) => mutation.sql).filter((statement) => /UPDATE record_observations/u.test(statement));
  for (const statement of updates) assert.match(statement, /origin = 'ai'[\s\S]*assertion_status = 'provisional'[\s\S]*accepted_identification_id IS NULL/u);
});

const fixtureRow = (patch: Record<string, unknown> = {}) => ({
  observation_id: "obs-1",
  ai_run_id: "run-1",
  record_class: "organism",
  environment_json: JSON.stringify({ assessment_state: "informative", fields: { place_type: "forest" }, cues: [] }),
  asset_ids_json: JSON.stringify(["a1"]),
  provider_mode: "batch",
  prompt_version: "p1",
  environment_model: "m1",
  ...patch,
});

test("replay builds idempotent reading rows from a stored payload and never touches organisms or identifications", async () => {
  const result = await buildReadingReplay(fixtureRow(), ["a1", "a2"]);
  assert.ok(result.ok);
  if (!result.ok) return;
  const counts = replayTableCounts(result.statements);
  assert.deepEqual(Object.keys(counts).sort(), ["record_reading_items", "record_reading_revisions"]);
  assert.equal(counts.record_reading_items, 5);
  assert.equal(counts.record_reading_revisions, 5);
  for (const statement of result.statements) {
    assert.doesNotMatch(statement, /\?|DO UPDATE|UPDATE |record_observations|identification/u);
  }
  assert.ok(result.statements.filter((s) => s.includes("INTO record_reading_items")).every((s) => s.endsWith("DO NOTHING;")));

  const db = database();
  addRecord(db, "obs-1");
  for (let pass = 0; pass < 2; pass += 1) for (const statement of result.statements) db.exec(statement);
  const stored = db.prepare("SELECT COUNT(*) AS n FROM record_reading_items WHERE record_id = 'obs-1'").get() as { n: number };
  const revisions = db.prepare("SELECT COUNT(*) AS n FROM record_reading_revisions").get() as { n: number };
  assert.equal(stored.n, 5);
  assert.equal(revisions.n, 5);
  assert.equal((db.prepare("SELECT row_version AS v FROM record_reading_items LIMIT 1").get() as { v: number }).v, 1);
  db.close();
});

test("replay skips records with missing stored environment or assets, and tolerates cues without a photo index", async () => {
  assert.deepEqual(await buildReadingReplay(fixtureRow({ environment_json: null }), ["a1"]), { ok: false, observationId: "obs-1", reason: "no_stored_environment" });
  assert.deepEqual(await buildReadingReplay(fixtureRow(), []), { ok: false, observationId: "obs-1", reason: "stored_asset_missing" });
  const env = { assessment_state: "informative", fields: {}, cues: [{ slot: "place_type", label: "木", evidence: "", confidence: 0.5 }] };
  const multi = await buildReadingReplay(fixtureRow({ environment_json: JSON.stringify(env), asset_ids_json: JSON.stringify(["a1", "a2"]), provider_mode: "batch" }), ["a1", "a2"]);
  assert.ok(multi.ok);
});

test("inlineSql escapes quotes and rejects placeholder mismatches", () => {
  assert.equal(inlineSql("SELECT ?, ?, ?", ["it's", 3, null]), "SELECT 'it''s', 3, NULL");
  assert.throws(() => inlineSql("SELECT ?", []), /placeholder_mismatch/u);
});
