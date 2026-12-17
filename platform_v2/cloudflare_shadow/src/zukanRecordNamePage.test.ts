import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { buildObservationAiDualWritePlan, guardObservationAiMutation } from "./cloudflareObservationAiDualWrite.js";
import { buildIdentificationClaimDualWritePlan } from "./cloudflareObservationDualWrite.js";
import type { ObservationAiCandidate } from "./cloudflareObservationAi.js";
import { submitReadingProposal, type ProposalDb, type ProposalDeps } from "./recordProposals.js";
import { loadRecordNamePageData, renderRecordNamePageBody } from "./zukanRecordNamePage.js";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";

const RECORD = "record-1";
const OWNER = "owner-1";
const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");

function d1(db: DatabaseSync): ProposalDb {
  const prepare = (sql: string) => ({
    bind(...values: unknown[]) {
      const params = values as Array<string | number | null>;
      return {
        sql,
        values: params,
        first: async <T,>() => (db.prepare(sql).get(...params) as T | undefined) ?? null,
        all: async <T,>() => ({ results: db.prepare(sql).all(...params) as T[] }),
        run: () => db.prepare(sql).run(...params),
      };
    },
  });
  return {
    prepare,
    batch: async (statements) => {
      db.exec("BEGIN");
      try {
        const results = (statements as Array<{ run(): { changes: number | bigint } }>).map((statement) => ({ meta: { changes: Number(statement.run().changes) } }));
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as ProposalDb;
}

const coreStub = {
  prepare: () => ({
    bind: () => ({
      all: async () => ({ results: [] }),
      first: async () => null,
    }),
  }),
} as unknown as Env["CORE_DB"];

function coreWithNames(names: Record<string, string>): Env["CORE_DB"] {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT)");
  for (const [userId, displayName] of Object.entries(names)) db.prepare("INSERT INTO auth_users (user_id, display_name) VALUES (?, ?)").run(userId, displayName);
  return d1(db) as unknown as Env["CORE_DB"];
}

async function openFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of ["0001_observation_write_contract.sql", "0053_observation_public_area_label.sql", "0067_record_observation_foundation.sql", "0081_record_reading_items.sql", "0084_record_proposals.sql", "0116_record_reading_void_self_withdrawn.sql"]) {
    db.exec(migration(file));
  }
  db.exec("CREATE TABLE IF NOT EXISTS zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0, updated_at TEXT)");
  db.exec("CREATE TABLE observation_reassessment_requests (request_id TEXT PRIMARY KEY, request_state TEXT, source_payload_json TEXT)");
  db.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, public_area_label) VALUES (?, 'draft-1', ?, '2026-11-20T00:00:00Z', 'cell:35.00,139.00', 'public', '東川の河川敷')").run(RECORD, OWNER);
  db.prepare("INSERT INTO record_observation_policies (record_runtime, record_id, owner_user_id, visibility, accepts_identification_proposals) VALUES ('cloudflare_d1', ?, ?, 'public', 1)").run(RECORD, OWNER);
  db.prepare(`INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, processing_state, created_at)
    VALUES ('a1', 'draft-1', ?, ?, 'key/a1', 'image/jpeg', 10, 'uploaded', '2026-11-20T00:00:00Z')`).run(RECORD, OWNER);
  const candidate: ObservationAiCandidate = {
    candidateKey: "heron", vernacularName: "コサギ", scientificName: null, rank: "species", confidence: 0.8, visualEvidence: [], needsMoreEvidence: [], subjectLocator: {},
    assetIndex: 0, nonBiological: false, coexistingSubjects: [],
  } as ObservationAiCandidate;
  const plan = await buildObservationAiDualWritePlan({ recordId: RECORD, ownerUserId: OWNER, mediaIds: ["a1"], legacyOccurrenceId: `occ:${RECORD}:0`, requestId: "ai-run-2", aiRunId: "run-2", candidate, features: undefined, place: undefined });
  db.prepare("INSERT INTO observation_reassessment_requests VALUES ('ai-run-2', 'completed', 'done')").run();
  const guard = "EXISTS (SELECT 1 FROM observation_reassessment_requests WHERE request_id = ? AND request_state = 'completed' AND source_payload_json = ?)";
  for (const mutation of plan.mutations) {
    const guarded = guardObservationAiMutation(mutation.sql, mutation.values, guard, "ai-run-2", "done");
    db.prepare(guarded.sql).run(...guarded.values);
  }
  const handle = d1(db);
  const deps: ProposalDeps = {
    db: handle,
    now: () => new Date("2026-11-25T10:00:00Z"),
    organismClaim: async (input) => (await buildIdentificationClaimDualWritePlan({
      recordId: input.recordId, targetObservationId: input.observationId, legacyIdentificationId: `record-ui:${input.requestId}`,
      actorUserId: input.actorUserId, actorKind: input.owner ? "owner" : "community_member", proposedName: input.name, sourcePayload: { source: "test" },
    })).mutations,
  };
  return { db, handle, deps };
}

const session = (userId: string) => ({ userId, banned: false, displayName: null }) as unknown as SessionSnapshot;
let seq = 0;
const rid = (): string => `request-${String(++seq).padStart(6, "0")}`;

test("the name page data carries the AI name, a community candidate and its agree count", async () => {
  const f = await openFixture();
  const target = f.db.prepare("SELECT item_id, observation_id FROM record_reading_items WHERE kind = 'organism' AND status = 'active'").get() as { item_id: string; observation_id: string };
  const proposed = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-2" }, body: { requestId: rid(), op: "propose", observationId: target.observation_id, name: "アオサギ" } });
  assert.equal(proposed.status, 200);
  const itemId = target.item_id;
  const agreed = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-3" }, body: { requestId: rid(), op: "agree", itemId, name: "アオサギ" } });
  assert.equal(agreed.status, 200);

  const data = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session("user-9"));
  assert.ok(data);
  assert.equal(data.items.length, 1);
  const item = data.items[0]!;
  assert.equal(item.currentName, "アオサギ");
  assert.equal(item.communityCandidates.length, 0);
  assert.equal(item.agreeCount, 1);
  assert.deepEqual(item.aiCandidates, ["コサギ"]);

  const html = renderRecordNamePageBody({ prefix: "/ja", data });
  assert.match(html, /名前について/);
  assert.match(html, /アオサギ/);
  assert.match(html, /1人が「合っている」と言っています/);
  assert.match(html, /コサギ/);
  assert.match(html, /data-np-form/);
  assert.equal(item.currentNameFromAi, false);
  assert.doesNotMatch(html, /AIの候補から入れました/);
});

test("the name page notes when the current name came from an AI candidate", async () => {
  const f = await openFixture();
  const data = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session("user-9"));
  assert.ok(data);
  const item = data.items[0]!;
  assert.equal(item.currentName, "コサギ");
  assert.equal(item.currentNameFromAi, true);
  const html = renderRecordNamePageBody({ prefix: "/ja", data });
  assert.match(html, /AIの候補から入れました。違うと思ったら直せます。/);
});

test("the name page offers withdrawal on the viewer's own live revisions and labels self-withdrawn rows", async () => {
  const f = await openFixture();
  const target = f.db.prepare("SELECT item_id, observation_id FROM record_reading_items WHERE kind = 'organism' AND status = 'active'").get() as { item_id: string; observation_id: string };
  const proposed = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-2" }, body: { requestId: rid(), op: "propose", observationId: target.observation_id, name: "アオサギ" } });
  assert.equal(proposed.status, 200);
  const agreed = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-3" }, body: { requestId: rid(), op: "agree", itemId: target.item_id, name: "アオサギ" } });
  assert.equal(agreed.status, 200);

  const proposerData = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session("user-2"));
  assert.ok(proposerData);
  const proposerHtml = renderRecordNamePageBody({ prefix: "/ja", data: proposerData });
  assert.match(proposerHtml, /data-np-withdraw data-rev=/);
  assert.match(proposerHtml, /取り下げる/);
  assert.doesNotMatch(proposerHtml, /賛成を取り消す/, "another person's agreement has no withdrawal for the proposer");

  const agreerData = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session("user-3"));
  assert.ok(agreerData);
  const agreerHtml = renderRecordNamePageBody({ prefix: "/ja", data: agreerData });
  assert.match(agreerHtml, /賛成を取り消す/);
  assert.doesNotMatch(agreerHtml, />取り下げる</, "another person's proposal has no withdrawal for the agreer");

  const withdrawn = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-2" }, body: { requestId: rid(), op: "withdraw", revisionId: proposed.body.revisionId } });
  assert.equal(withdrawn.status, 200);
  const afterData = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session("user-2"));
  assert.ok(afterData);
  const afterHtml = renderRecordNamePageBody({ prefix: "/ja", data: afterData });
  assert.match(afterHtml, /すでに取り下げられています/, "a repeated withdrawal is answered with the already-withdrawn wording");
  assert.match(afterHtml, /（取り下げました）/);
  assert.doesNotMatch(afterHtml, /data-np-withdraw data-rev=/, "a withdrawn revision offers no further withdrawal");
});

test("the name page is hidden for a private record and for a missing record", async () => {
  const f = await openFixture();
  f.db.prepare("UPDATE observations SET visibility = 'private' WHERE observation_id = ?").run(RECORD);
  assert.equal(await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, null), null);
  assert.equal(await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, "record-404", session("user-9")), null);
  const ownerData = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, session(OWNER));
  assert.ok(ownerData);
  assert.equal(ownerData.owner, true);
});

test("a guest sees the login invitation instead of the proposal form", async () => {
  const f = await openFixture();
  const data = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreStub, RECORD, null);
  assert.ok(data);
  const html = renderRecordNamePageBody({ prefix: "/ja", data });
  assert.match(html, /ログインして名前を提案する/);
  assert.doesNotMatch(html, /<form class="np-form"/);
});

async function proposeAndReadActorLabel(f: Awaited<ReturnType<typeof openFixture>>, coreDb: Env["CORE_DB"]) {
  const target = f.db.prepare("SELECT item_id, observation_id FROM record_reading_items WHERE kind = 'organism' AND status = 'active'").get() as { item_id: string; observation_id: string };
  const proposed = await submitReadingProposal(f.deps, { recordId: RECORD, actor: { userId: "user-2" }, body: { requestId: rid(), op: "propose", observationId: target.observation_id, name: "アオサギ" } });
  assert.equal(proposed.status, 200);
  const data = await loadRecordNamePageData(f.handle as unknown as Env["OBS_DB"], coreDb, RECORD, session("user-9"));
  assert.ok(data);
  const revision = data.items[0]!.revisions.find((entry) => entry.action === "propose");
  assert.ok(revision);
  return { revision, html: renderRecordNamePageBody({ prefix: "/ja", data }) };
}

test("the name page shows a public actor's field name in the history", async () => {
  const f = await openFixture();
  f.db.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('user-2', 1)").run();
  const { revision, html } = await proposeAndReadActorLabel(f, coreWithNames({ "user-2": "公開ユーザー" }));
  assert.equal(revision.actorLabel, "公開ユーザー");
  assert.match(html, /公開ユーザー/);
});

test("the name page hides the field name of an actor whose profile is private", async () => {
  const f = await openFixture();
  f.db.prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('user-2', 0)").run();
  const { revision, html } = await proposeAndReadActorLabel(f, coreWithNames({ "user-2": "非公開ユーザー" }));
  assert.equal(revision.actorLabel, "利用者");
  assert.doesNotMatch(html, /非公開ユーザー/);
});

test("the name page hides the field name of an actor with no visibility row", async () => {
  const f = await openFixture();
  const { revision, html } = await proposeAndReadActorLabel(f, coreWithNames({ "user-2": "未設定ユーザー" }));
  assert.equal(revision.actorLabel, "利用者");
  assert.doesNotMatch(html, /未設定ユーザー/);
});
