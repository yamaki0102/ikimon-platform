import { isWeakTaxonLabel } from "./taxonNameResolver";

export const SURVEY_TENANT_ID = "zukan";

export type SurveyTaxonInput = {
  readonly scientificName?: string | null;
  readonly vernacularName?: string | null;
};

export type SurveyWriteInput = {
  readonly visitId: string;
  readonly placeId: string;
  readonly fieldId: string | null;
  readonly siteName: string | null;
  readonly observedAt: string;
  readonly completeChecklistFlag: boolean;
  readonly effortMinutes: number | null;
  readonly taxonLabel: string | null;
  readonly taxon?: SurveyTaxonInput | null;
  readonly subjects?: readonly SurveyTaxonInput[];
};

type BatchStmt = { bind(...values: unknown[]): BatchStmt };
export type SurveyWriteDb = {
  prepare(sql: string): BatchStmt;
  batch(statements: BatchStmt[]): Promise<unknown>;
};

/**
 * Collects unique normalized, non-weak taxon names recorded in an observation save.
 */
export function collectRecordedSurveyTaxa(
  taxonLabel: string | null,
  taxon?: SurveyTaxonInput | null,
  subjects?: readonly SurveyTaxonInput[],
): string[] {
  const unique = new Set<string>();
  const push = (raw: string | null | undefined) => {
    if (isWeakTaxonLabel(raw)) return;
    const normalized = raw!.normalize("NFKC").trim();
    if (normalized) unique.add(normalized);
  };
  push(taxonLabel);
  if (taxon) {
    push(taxon.vernacularName);
    push(taxon.scientificName);
  }
  for (const subj of subjects ?? []) {
    push(subj.vernacularName ?? subj.scientificName);
  }
  return [...unique];
}

/**
 * Persists a zukan_survey_events row and detected taxon outcomes when completeChecklistFlag is true.
 */
export async function writeSurveyEventIfCompleteChecklist(
  db: SurveyWriteDb,
  input: SurveyWriteInput,
): Promise<{ written: boolean; surveyEventId: string | null; taxonCount: number }> {
  if (!input.completeChecklistFlag) {
    return { written: false, surveyEventId: null, taxonCount: 0 };
  }
  const surveyEventId = `survey:${input.visitId}`;
  const parsedMs = Date.parse(input.observedAt);
  const startMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  const startedAt = new Date(startMs).toISOString();
  const effortMinutes = typeof input.effortMinutes === "number" && Number.isFinite(input.effortMinutes) && input.effortMinutes > 0
    ? Math.round(input.effortMinutes)
    : null;
  const endedAt = effortMinutes !== null ? new Date(startMs + effortMinutes * 60_000).toISOString() : startedAt;

  const subjectScopeJson = JSON.stringify({
    placeId: input.placeId,
    fieldId: input.fieldId,
    siteName: input.siteName,
    completeChecklist: true,
  });
  const methodJson = JSON.stringify({
    completeChecklist: true,
    source: "record_save",
  });
  const effortJson = JSON.stringify({
    effortMinutes,
  });

  const taxa = collectRecordedSurveyTaxa(input.taxonLabel, input.taxon, input.subjects);
  const statements: BatchStmt[] = [
    db.prepare(
      `INSERT OR IGNORE INTO zukan_survey_events (
         survey_event_id, tenant_id, workspace_id, subject_scope_json, method_json, effort_json, started_at, ended_at
       ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
    ).bind(
      surveyEventId,
      SURVEY_TENANT_ID,
      subjectScopeJson,
      methodJson,
      effortJson,
      startedAt,
      endedAt,
    ),
  ];

  for (const name of taxa) {
    const subjectId = `taxon:${name}`;
    const outcomeId = `det:${input.visitId}:${name}`;
    statements.push(
      db.prepare(
        `INSERT OR IGNORE INTO zukan_subject_identities (subject_id, tenant_id, workspace_id, subject_kind)
         VALUES (?, ?, NULL, 'taxon')`,
      ).bind(subjectId, SURVEY_TENANT_ID),
      db.prepare(
        `INSERT OR IGNORE INTO zukan_detection_outcomes (
           detection_outcome_id, survey_event_id, subject_id, outcome, evidence_content_object_id, recorded_at
         ) VALUES (?, ?, ?, 'detected', NULL, ?)`,
      ).bind(outcomeId, surveyEventId, subjectId, startedAt),
    );
  }

  await db.batch(statements);
  return { written: true, surveyEventId, taxonCount: taxa.length };
}
