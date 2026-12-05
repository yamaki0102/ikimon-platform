import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import {
  handleGetObservationCorrections,
  handlePostObservationCorrection,
  renderObservationEditAndCorrectionHtml,
} from "./zukanObservationEditAndCorrection";

test("renderObservationEditAndCorrectionHtml renders D3 edit and D7 correction history with a corrected marker", () => {
  const html = renderObservationEditAndCorrectionHtml({
    observationId: "obs_1",
    lang: "ja",
    isOwner: true,
    currentNote: "元のメモ",
    currentTaxon: "アゲハ",
    history: [
      {
        correctionId: "corr_1",
        observationId: "obs_1",
        editorUserId: "user_1",
        field: "taxon_name",
        previousValue: "チョウ",
        nextValue: "アゲハ",
        reason: "翅の模様を確認",
        createdAt: "2026-11-25T10:00:00Z",
      },
    ],
  });
  assert.match(html, /data-detail-edit="d3-d4-d7"/);
  assert.match(html, /id="obs-edit-form"/);
  assert.match(html, /id="obs-correction-history"/);
  assert.match(html, /アゲハ/);
  assert.match(html, /訂正あり/);
  assert.match(html, /<strong>名前<\/strong>: チョウ → アゲハ/);
  assert.doesNotMatch(html, /obs-delete-confirm-btn/);
});

test("POST /api/v1/observations/:id/corrections enforces 401/403 and saves correction history", async () => {
  const post = () => new Request("https://shadow.test/api/v1/observations/obs_1/corrections", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ field: "note", nextValue: "訂正後" }),
  });
  assert.equal((await worker.fetch(post(), {} as any)).status, 404);
  const onEnv = { ZUKAN_FEATURE_ROLLOUTS: JSON.stringify({ OBSERVATION_CORRECTION_PROTOTYPE_ENABLED: { state: "all", allowlist: [] } }) };
  const unauthRes = await worker.fetch(post(), onEnv as any);
  assert.equal(unauthRes.status, 401);

  const r2Store = new Map<string, string>();
  const updates: unknown[][] = [];
  const fakeEnv = {
    OBS_DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (sql.includes("FROM observations")) {
                  return {
                    observation_id: "obs_1",
                    user_id: "owner_1",
                    visibility: "private",
                    note: "元のメモ",
                    observed_at: "2026-11-25T10:00:00Z",
                  };
                }
                return null;
              },
              async run() {
                updates.push(args);
                return { success: true };
              },
            };
          },
        };
      },
    },
    ASSET_BUCKET: {
      async get(key: string) {
        const val = r2Store.get(key);
        return val ? { body: new Response(val).body } : null;
      },
      async put(key: string, val: string) {
        r2Store.set(key, val);
      },
    },
  };

  const otherUserRes = await handlePostObservationCorrection(
    "obs_1",
    new Request("https://shadow.test/api/v1/observations/obs_1/corrections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field: "note", nextValue: "乗っ取り" }),
    }),
    { userId: "other_user", banned: false },
    fakeEnv as any
  );
  assert.equal(otherUserRes.status, 403);

  const okRes = await handlePostObservationCorrection(
    "obs_1",
    new Request("https://shadow.test/api/v1/observations/obs_1/corrections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field: "note", nextValue: "訂正後メモ", reason: "現地で再確認" }),
    }),
    { userId: "owner_1", banned: false },
    fakeEnv as any
  );
  assert.equal(okRes.status, 200);
  const body = (await okRes.json()) as { ok: boolean; history: Array<{ nextValue: string }> };
  assert.equal(body.ok, true);
  assert.equal(body.history.length, 1);
  assert.equal(body.history[0]?.nextValue, "訂正後メモ");
  assert.equal(updates.length, 1);

  const getForbidden = await handleGetObservationCorrections(
    "obs_1",
    { userId: "other_user", banned: false },
    fakeEnv as any
  );
  assert.equal(getForbidden.status, 403);

  const getOk = await handleGetObservationCorrections(
    "obs_1",
    { userId: "owner_1", banned: false },
    fakeEnv as any
  );
  assert.equal(getOk.status, 200);
});

async function openTaxonFixture(options: { aiName?: string } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { buildObservationAiDualWritePlan, guardObservationAiMutation } = await import("./cloudflareObservationAiDualWrite");
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");
  for (const file of ["0001_observation_write_contract.sql", "0067_record_observation_foundation.sql", "0081_record_reading_items.sql", "0084_record_proposals.sql"]) db.exec(migration(file));
  db.exec("CREATE TABLE observation_reassessment_requests (request_id TEXT PRIMARY KEY, request_state TEXT, source_payload_json TEXT)");
  db.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, note) VALUES ('rec_1', 'draft-1', 'owner_1', '2026-11-20T00:00:00Z', 'cell:35.00,139.00', 'public', '元のメモ')").run();
  db.prepare("INSERT INTO record_observation_policies (record_runtime, record_id, owner_user_id, visibility, accepts_identification_proposals) VALUES ('cloudflare_d1', 'rec_1', 'owner_1', 'public', 0)").run();
  db.prepare(`INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, processing_state, created_at)
    VALUES ('a1', 'draft-1', 'rec_1', 'owner_1', 'key/a1', 'image/jpeg', 10, 'uploaded', '2026-11-20T00:00:00Z')`).run();
  const candidate = {
    candidateKey: "heron", vernacularName: options.aiName ?? "コサギ", scientificName: null, rank: "species", confidence: 0.8, visualEvidence: [], needsMoreEvidence: [], subjectLocator: {},
    assetIndex: 0, nonBiological: false, coexistingSubjects: [],
  } as any;
  const plan = await buildObservationAiDualWritePlan({ recordId: "rec_1", ownerUserId: "owner_1", mediaIds: ["a1"], legacyOccurrenceId: "occ:rec_1:0", requestId: "ai-run-2", aiRunId: "run-2", candidate, features: undefined, place: undefined });
  db.prepare("INSERT INTO observation_reassessment_requests VALUES ('ai-run-2', 'completed', 'done')").run();
  const guard = "EXISTS (SELECT 1 FROM observation_reassessment_requests WHERE request_id = ? AND request_state = 'completed' AND source_payload_json = ?)";
  for (const mutation of plan.mutations) {
    const guarded = guardObservationAiMutation(mutation.sql, mutation.values, guard, "ai-run-2", "done");
    db.prepare(guarded.sql).run(...guarded.values);
  }
  let failBatch = false;
  const wrap = (sql: string) => ({
    bind(...values: unknown[]) {
      const params = values as Array<string | number | null>;
      return {
        sql,
        values: params,
        first: async () => (db.prepare(sql).get(...params) as any) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...params) as any[] }),
        run: async () => db.prepare(sql).run(...params),
        exec: () => db.prepare(sql).run(...params),
      };
    },
  });
  const OBS_DB = {
    prepare: wrap,
    batch: async (statements: Array<{ exec(): { changes: number | bigint } }>) => {
      if (failBatch && statements.some((statement: any) => String(statement.sql).includes("claim_status = 'accepted'"))) throw new Error("boom");
      db.exec("BEGIN");
      try {
        const out = statements.map((statement) => ({ meta: { changes: Number(statement.exec().changes) } }));
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const r2Store = new Map<string, string>();
  const env = {
    OBS_DB,
    ASSET_BUCKET: {
      async get(key: string) {
        const val = r2Store.get(key);
        return val ? { body: new Response(val).body } : null;
      },
      async put(key: string, val: string) {
        r2Store.set(key, val);
      },
    },
  };
  return { db, env, setFailBatch: (value: boolean) => { failBatch = value; } };
}

const taxonRequest = (nextValue: string, reason = "") => new Request("https://shadow.test/api/v1/observations/rec_1/corrections", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ field: "taxon_name", nextValue, reason }),
});

test("taxon_name correction composes an owner candidate and acceptance: display name changes, history keeps the previous name", async () => {
  const f = await openTaxonFixture();
  const res = await handlePostObservationCorrection("rec_1", taxonRequest("ダイサギ", "翅を確認"), { userId: "owner_1" }, f.env as any);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { history: Array<{ field: string; previousValue: string; nextValue: string; reason: string }> };
  assert.equal(body.history.length, 1);
  assert.equal(body.history[0]?.field, "taxon_name");
  assert.equal(body.history[0]?.previousValue, "コサギ");
  assert.equal(body.history[0]?.nextValue, "ダイサギ");
  assert.equal(body.history[0]?.reason, "翅を確認");

  const { organismNameFromRow } = await import("./recordProposals");
  const target = (f.db.prepare("SELECT observation_id FROM record_observations WHERE record_id = 'rec_1'").get() as { observation_id: string }).observation_id;
  assert.equal((await organismNameFromRow(f.env.OBS_DB as any, target))?.vernacular, "ダイサギ");

  const claim = f.db.prepare("SELECT identification_id, claim_status, accepted_name, actor_kind, decided_by_actor_kind, decision_reason FROM observation_identification_claims WHERE proposed_name = 'ダイサギ'").all() as Array<Record<string, string>>;
  assert.equal(claim.length, 1);
  assert.equal(claim[0]?.claim_status, "accepted");
  assert.equal(claim[0]?.accepted_name, "ダイサギ");
  assert.equal(claim[0]?.actor_kind, "owner");
  assert.equal(claim[0]?.decided_by_actor_kind, "owner");
  assert.equal(claim[0]?.decision_reason, "explicit_record_owner_decision");
  const row = f.db.prepare("SELECT accepted_identification_id, verification_status FROM record_observations WHERE observation_id = ?").get(target) as Record<string, string>;
  assert.equal(row.accepted_identification_id, claim[0]?.identification_id);
  assert.equal(row.verification_status, "owner_confirmed");
  const ledger = f.db.prepare("SELECT COUNT(*) AS c FROM record_observation_consistency_ledger WHERE operation_key LIKE 'record_observation_accept:corr_%'").get() as { c: number };
  assert.equal(Number(ledger.c), 1);
  const direct = f.db.prepare("SELECT COUNT(*) AS c FROM observation_identification_claims").get() as { c: number };
  assert.equal(Number(direct.c), 1);
});

type TaxonFixture = Awaited<ReturnType<typeof openTaxonFixture>>;

const targetObservation = (f: TaxonFixture) =>
  (f.db.prepare("SELECT observation_id FROM record_observations WHERE record_id = 'rec_1'").get() as { observation_id: string }).observation_id;

const acceptanceState = (f: TaxonFixture) => ({
  pointer: (f.db.prepare("SELECT accepted_identification_id AS id FROM record_observations WHERE record_id = 'rec_1'").get() as { id: string | null }).id,
  claims: (f.db.prepare("SELECT identification_id, proposed_name, accepted_name, claim_status, supersedes_identification_id FROM observation_identification_claims ORDER BY rowid").all() as Array<Record<string, string | null>>)
    .map((row) => ({ ...row })),
});

test("a second and third taxon_name correction replace the accepted identification and keep every previous value", async () => {
  const f = await openTaxonFixture();
  assert.equal((await handlePostObservationCorrection("rec_1", taxonRequest("ダイサギ"), { userId: "owner_1" }, f.env as any)).status, 200);
  const second = await handlePostObservationCorrection("rec_1", taxonRequest("アオサギ", "再確認"), { userId: "owner_1" }, f.env as any);
  assert.equal(second.status, 200);
  assert.equal((await handlePostObservationCorrection("rec_1", taxonRequest("ゴイサギ"), { userId: "owner_1" }, f.env as any)).status, 200);

  const { pointer, claims } = acceptanceState(f);
  assert.deepEqual(claims.map((claim) => [claim.accepted_name, claim.claim_status]), [["ダイサギ", "superseded"], ["アオサギ", "superseded"], ["ゴイサギ", "accepted"]]);
  assert.deepEqual(claims.map((claim) => claim.supersedes_identification_id), [null, claims[0]!.identification_id, claims[1]!.identification_id]);
  assert.equal(pointer, claims[2]!.identification_id);
  const { organismNameFromRow } = await import("./recordProposals");
  assert.equal((await organismNameFromRow(f.env.OBS_DB as any, targetObservation(f)))?.vernacular, "ゴイサギ");

  const history = await handleGetObservationCorrections("rec_1", { userId: "owner_1" }, f.env as any);
  const entries = ((await history.json()) as { history: Array<{ previousValue: string; nextValue: string }> }).history;
  assert.deepEqual(entries.map((entry) => [entry.previousValue, entry.nextValue]), [["コサギ", "ダイサギ"], ["ダイサギ", "アオサギ"], ["アオサギ", "ゴイサギ"]]);
  assert.deepEqual(f.db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("when replacing an accepted identification fails midway the previous acceptance is kept", async () => {
  const f = await openTaxonFixture();
  await handlePostObservationCorrection("rec_1", taxonRequest("ダイサギ"), { userId: "owner_1" }, f.env as any);
  const before = acceptanceState(f);
  f.db.exec("CREATE TRIGGER fail_accept BEFORE INSERT ON record_observation_consistency_ledger WHEN NEW.operation_key LIKE 'record_observation_accept:%' BEGIN SELECT RAISE(ABORT, 'boom'); END");
  const res = await handlePostObservationCorrection("rec_1", taxonRequest("アオサギ"), { userId: "owner_1" }, f.env as any);
  assert.equal(res.status, 500);
  const after = acceptanceState(f);
  assert.equal(after.pointer, before.pointer);
  assert.deepEqual(after.claims[0], before.claims[0]);
  assert.equal(after.claims[1]?.claim_status, "candidate");
  const history = await handleGetObservationCorrections("rec_1", { userId: "owner_1" }, f.env as any);
  assert.equal(((await history.json()) as { history: unknown[] }).history.length, 1);
});

test("an accepted record that is hidden, excluded or owned by someone else still refuses a correction without any write", async () => {
  const cases: Array<{ block: (f: TaxonFixture) => void; userId: string; status: number }> = [
    { block: (f) => f.db.exec("UPDATE observations SET emergency_hidden = 1 WHERE observation_id = 'rec_1'"), userId: "owner_1", status: 404 },
    { block: (f) => f.db.exec("UPDATE record_observations SET lifecycle_status = 'excluded', excluded_reason = 'owner_excluded' WHERE record_id = 'rec_1'"), userId: "owner_1", status: 404 },
    { block: () => {}, userId: "other_user", status: 403 },
  ];
  for (const { block, userId, status } of cases) {
    const f = await openTaxonFixture();
    await handlePostObservationCorrection("rec_1", taxonRequest("ダイサギ"), { userId: "owner_1" }, f.env as any);
    block(f);
    const revisions = () => Number((f.db.prepare("SELECT COUNT(*) AS c FROM record_reading_revisions").get() as { c: number }).c);
    const before = acceptanceState(f);
    const revisionsBefore = revisions();
    const res = await handlePostObservationCorrection("rec_1", taxonRequest("アオサギ"), { userId }, f.env as any);
    assert.equal(res.status, status);
    assert.deepEqual(acceptanceState(f), before);
    assert.equal(revisions(), revisionsBefore);
  }
});

test("taxon_name correction by a non-owner is 403 and writes nothing", async () => {
  const f = await openTaxonFixture();
  const count = (table: string) => Number((f.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
  const claimsBefore = count("observation_identification_claims");
  const revisionsBefore = count("record_reading_revisions");
  const res = await handlePostObservationCorrection("rec_1", taxonRequest("乗っ取り"), { userId: "other_user" }, f.env as any);
  assert.equal(res.status, 403);
  assert.equal(count("observation_identification_claims"), claimsBefore);
  assert.equal(count("record_reading_revisions"), revisionsBefore);
});

test("when the acceptance stage fails no history is written and the display name does not change", async () => {
  const f = await openTaxonFixture();
  f.setFailBatch(true);
  const res = await handlePostObservationCorrection("rec_1", taxonRequest("ダイサギ"), { userId: "owner_1" }, f.env as any);
  assert.equal(res.status, 500);
  const history = await handleGetObservationCorrections("rec_1", { userId: "owner_1" }, f.env as any);
  assert.deepEqual(((await history.json()) as { history: unknown[] }).history, []);
  const target = (f.db.prepare("SELECT observation_id FROM record_observations WHERE record_id = 'rec_1'").get() as { observation_id: string }).observation_id;
  const { organismNameFromRow } = await import("./recordProposals");
  assert.equal((await organismNameFromRow(f.env.OBS_DB as any, target))?.vernacular, "コサギ");
});

test("note correction on the same record keeps the previous direct behavior and creates no identification", async () => {
  const f = await openTaxonFixture();
  const res = await handlePostObservationCorrection("rec_1", new Request("https://shadow.test/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ field: "note", nextValue: "訂正後メモ" }),
  }), { userId: "owner_1" }, f.env as any);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { history: Array<{ previousValue: string }> };
  assert.equal(body.history[0]?.previousValue, "元のメモ");
  assert.equal((f.db.prepare("SELECT note FROM observations WHERE observation_id = 'rec_1'").get() as { note: string }).note, "訂正後メモ");
  assert.equal(Number((f.db.prepare("SELECT COUNT(*) AS c FROM observation_identification_claims").get() as { c: number }).c), 0);
});
