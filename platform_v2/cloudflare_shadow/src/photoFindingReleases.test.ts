import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  isPhotoFindingQuestionReleased,
  listReleasedFindingsForPhoto,
  listReleasedFindingsForRecord,
} from "./photoFindingReleases";

function wrapSqlite(db: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (db.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: db.prepare(query).all(...(values as never[])) as T[] };
        },
        async run() {
          const info = db.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(info.changes) } };
        },
      };
      return stmt;
    },
  } as unknown as import("./core/env").Env["OBS_DB"];
}

const SHA_OK = "a".repeat(64);
const SHA_HELD = "b".repeat(64);
const SHA_REVIEW = "c".repeat(64);
const SHA_PII = "d".repeat(64);
const SHA_NOTADOPTED = "e".repeat(64);

function seed() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/observations/0148_photo_findings.sql", import.meta.url), "utf8"));
  db.exec(readFileSync(new URL("../migrations/observations/0150_photo_finding_releases.sql", import.meta.url), "utf8"));
  db.prepare(
    "INSERT INTO photo_finding_runs (run_id, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, started_at) VALUES ('run-t', 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')",
  ).run();
  const finding = db.prepare(
    "INSERT INTO photo_findings (run_id, sha256, asset_id, record_id, question_id, status, top_label, top_p, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, created_at) VALUES ('run-t', ?, 'asset-t', ?, ?, ?, ?, ?, ?, 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')",
  );
  const adopt = db.prepare(
    "INSERT INTO photo_finding_adoptions (sha256, question_id, rule_version, adopted, needs_review, review_reason, decided_at) VALUES (?, ?, 'utsurikomi-rules-v1', ?, ?, ?, '2026-12-18T00:00:00Z')",
  );
  finding.run(SHA_OK, "record-1", "Q46", "positive", "daylight", 0.91, SHA_OK);
  adopt.run(SHA_OK, "Q46", 1, 0, null);
  finding.run(SHA_OK, "record-1", "Q33", "positive", "grass", 0.93, SHA_OK);
  adopt.run(SHA_OK, "Q33", 1, 0, null);
  finding.run(SHA_HELD, "record-1", "Q02", "positive", null, 0.88, SHA_HELD);
  adopt.run(SHA_HELD, "Q02", 1, 1, "q02_overadoption_caution");
  finding.run(SHA_REVIEW, "record-1", "Q25", "positive", null, 0.9, SHA_REVIEW);
  adopt.run(SHA_REVIEW, "Q25", 1, 1, "conflict_pair");
  finding.run(SHA_PII, "record-1", "Q25", "positive", null, 0.9, SHA_PII);
  adopt.run(SHA_PII, "Q25", 1, 0, null);
  db.prepare(
    "INSERT INTO photo_pii_flags (flag_id, sha256, asset_id, record_id, run_id, p, queue, status, created_at) VALUES ('flag-t', ?, 'asset-t', 'record-1', 'run-t', 0.95, 'priority', 'pending', '2026-12-18T00:00:00Z')",
  ).run(SHA_PII);
  finding.run(SHA_NOTADOPTED, "record-1", "Q25", "positive", null, 0.7, SHA_NOTADOPTED);
  return { raw: db, db: wrapSqlite(db) };
}

test("migration seeds exactly the 22 tranche-1 questions as released", async () => {
  const { raw } = seed();
  const rows = raw
    .prepare("SELECT question_id, rule_version, released FROM photo_finding_question_releases ORDER BY question_id")
    .all() as unknown as { question_id: string; rule_version: string; released: number }[];
  assert.deepEqual(
    rows.map((r) => r.question_id),
    ["Q01", "Q03", "Q04", "Q05", "Q06", "Q09", "Q11", "Q12", "Q14", "Q15", "Q16", "Q18", "Q23", "Q25", "Q26", "Q32", "Q34", "Q42", "Q43", "Q45", "Q46", "Q49"],
  );
  assert.ok(rows.every((r) => r.rule_version === "utsurikomi-rules-v1" && r.released === 1));
});

test("released question flag reads back per question", async () => {
  const { db } = seed();
  assert.equal(await isPhotoFindingQuestionReleased(db, "Q46"), true);
  assert.equal(await isPhotoFindingQuestionReleased(db, "Q33"), false);
  assert.equal(await isPhotoFindingQuestionReleased(db, "Q02"), false);
  assert.equal(await isPhotoFindingQuestionReleased(db, "Q51"), false);
});

test("record read returns only released, adopted, non-review findings", async () => {
  const { db } = seed();
  const rows = await listReleasedFindingsForRecord(db, "record-1");
  assert.deepEqual(
    rows.map((r) => [r.sha256, r.questionId]),
    [[SHA_OK, "Q46"]],
  );
  assert.equal(rows[0]?.topLabel, "daylight");
});

test("photo with a pending PII flag contributes nothing until the flag clears", async () => {
  const { raw, db } = seed();
  assert.deepEqual(await listReleasedFindingsForPhoto(db, SHA_PII), []);
  raw.prepare("UPDATE photo_pii_flags SET status = 'cleared' WHERE flag_id = 'flag-t'").run();
  const rows = await listReleasedFindingsForPhoto(db, SHA_PII);
  assert.deepEqual(rows.map((r) => r.questionId), ["Q25"]);
});

test("held questions stay shadow even when adopted", async () => {
  const { db } = seed();
  const rows = await listReleasedFindingsForPhoto(db, SHA_OK);
  assert.deepEqual(rows.map((r) => r.questionId), ["Q46"]);
  assert.deepEqual(await listReleasedFindingsForPhoto(db, SHA_NOTADOPTED), []);
});

test("explicit adopted=0, a disabled release row, and non-positive runs never surface", async () => {
  const { raw, db } = seed();
  const SHA_REJECTED = "f".repeat(64);
  raw
    .prepare(
      "INSERT INTO photo_findings (run_id, sha256, asset_id, record_id, question_id, status, top_label, top_p, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, created_at) VALUES ('run-t', ?, 'asset-t', 'record-1', 'Q25', 'positive', NULL, 0.9, ?, 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')",
    )
    .run(SHA_REJECTED, SHA_REJECTED);
  raw
    .prepare(
      "INSERT INTO photo_finding_adoptions (sha256, question_id, rule_version, adopted, needs_review, review_reason, decided_at) VALUES (?, 'Q25', 'utsurikomi-rules-v1', 0, 0, NULL, '2026-12-18T00:00:00Z')",
    )
    .run(SHA_REJECTED);
  assert.deepEqual(await listReleasedFindingsForPhoto(db, SHA_REJECTED), []);
  raw
    .prepare(
      "INSERT INTO photo_finding_runs (run_id, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, started_at) VALUES ('run-t2', 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')",
    )
    .run();
  raw
    .prepare(
      "INSERT INTO photo_findings (run_id, sha256, asset_id, record_id, question_id, status, top_label, top_p, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, created_at) VALUES ('run-t2', ?, 'asset-t', 'record-1', 'Q46', 'negative', NULL, 0.9, ?, 'm', 'q', 'p', 'webp', 'medium', 'none', '2026-12-18T00:00:00Z')",
    )
    .run(SHA_OK, SHA_OK + "-neg");
  const rows = await listReleasedFindingsForRecord(db, "record-1");
  assert.deepEqual(rows.map((r) => [r.sha256, r.questionId, r.runId]), [[SHA_OK, "Q46", "run-t"]]);
  raw.prepare("UPDATE photo_finding_question_releases SET released = 0 WHERE question_id = 'Q46'").run();
  assert.equal(await isPhotoFindingQuestionReleased(db, "Q46"), false);
  assert.deepEqual(await listReleasedFindingsForPhoto(db, SHA_OK), []);
});
