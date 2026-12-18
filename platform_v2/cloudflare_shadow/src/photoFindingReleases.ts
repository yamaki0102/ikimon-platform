import type { Env } from "./core/env";

export const PHOTO_FINDING_RULE_VERSION = "utsurikomi-rules-v1";

export interface ReleasedPhotoFinding {
  runId: string;
  sha256: string;
  assetId: string | null;
  recordId: string | null;
  questionId: string;
  topLabel: string | null;
  topP: number | null;
  ruleVersion: string;
}

interface ReleasedRow {
  run_id: string;
  sha256: string;
  asset_id: string | null;
  record_id: string | null;
  question_id: string;
  top_label: string | null;
  top_p: number | null;
  rule_version: string;
}

function toFinding(row: ReleasedRow): ReleasedPhotoFinding {
  return {
    runId: row.run_id,
    sha256: row.sha256,
    assetId: row.asset_id,
    recordId: row.record_id,
    questionId: row.question_id,
    topLabel: row.top_label,
    topP: row.top_p,
    ruleVersion: row.rule_version,
  };
}

export async function isPhotoFindingQuestionReleased(
  db: Env["OBS_DB"],
  questionId: string,
  ruleVersion: string = PHOTO_FINDING_RULE_VERSION,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT released FROM photo_finding_question_releases WHERE question_id = ? AND rule_version = ?")
    .bind(questionId, ruleVersion)
    .first<{ released: number }>();
  return row?.released === 1;
}

export async function listReleasedFindingsForRecord(
  db: Env["OBS_DB"],
  recordId: string,
): Promise<ReleasedPhotoFinding[]> {
  const { results } = await db
    .prepare(
      "SELECT run_id, sha256, asset_id, record_id, question_id, top_label, top_p, rule_version FROM released_photo_findings WHERE record_id = ? ORDER BY question_id, sha256",
    )
    .bind(recordId)
    .all<ReleasedRow>();
  return results.map(toFinding);
}

export async function listReleasedFindingsForPhoto(
  db: Env["OBS_DB"],
  sha256: string,
): Promise<ReleasedPhotoFinding[]> {
  const { results } = await db
    .prepare(
      "SELECT run_id, sha256, asset_id, record_id, question_id, top_label, top_p, rule_version FROM released_photo_findings WHERE sha256 = ? ORDER BY question_id",
    )
    .bind(sha256)
    .all<ReleasedRow>();
  return results.map(toFinding);
}

export async function listReleasedQuestionIds(
  db: Env["OBS_DB"],
  ruleVersion: string = PHOTO_FINDING_RULE_VERSION,
): Promise<string[]> {
  const { results } = await db
    .prepare(
      "SELECT question_id FROM photo_finding_question_releases WHERE rule_version = ? AND released = 1 ORDER BY question_id",
    )
    .bind(ruleVersion)
    .all<{ question_id: string }>();
  return results.map((row) => row.question_id);
}

export async function hasPendingPiiFlagForRecord(
  db: Env["OBS_DB"],
  recordId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS hit FROM photo_pii_flags WHERE record_id = ? AND status = 'pending' LIMIT 1")
    .bind(recordId)
    .first<{ hit: number }>();
  return row !== null;
}
