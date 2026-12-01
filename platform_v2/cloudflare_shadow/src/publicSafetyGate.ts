import { nameKeyOf } from "./gbifTaxonMatch";
import { publicSafetyDecisionForContext, type PublicSafetyContextRow } from "./publicAreaLabel";
import { facePrivacyStatusFromMetadata } from "./publicMediaRepair";
import { disclosePublicLocation, type LocationProtection } from "./recordPublicLocation";

export const PUBLIC_SAFETY_GATE_VERSION = 1;

export function publicReadmodelGateSql(obsAlias = "o", rmAlias = "psg_r"): string {
  const col = obsAlias ? `${obsAlias}.observation_id` : "observation_id";
  const vis = obsAlias ? `${obsAlias}.visibility` : "visibility";
  return `${vis} = 'public' AND EXISTS (SELECT 1 FROM readmodel_public_observations ${rmAlias} WHERE ${rmAlias}.observation_id = ${col})`;
}

export type PublicSafetyAction = "publish" | "withhold" | "hold";
export type PublicSafetyCoarsen = "none" | "10km";
export type PublicSafetyGeneralization = {
  dataGeneralizations: string;
  coordinateUncertaintyInMeters: number;
};
export type PublicSafetyGateDecision = {
  action: PublicSafetyAction;
  coarsen: PublicSafetyCoarsen;
  generalization: PublicSafetyGeneralization | null;
  reason: string | null;
};

export type PublicSafetyGateInput = {
  context: PublicSafetyContextRow | null;
  speciesTier: LocationProtection;
  hasPendingFacePrivacy: boolean;
  publicCell?: string | null;
};

export type PublicSafetyGateStatement = {
  bind(...values: unknown[]): {
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run?(): Promise<unknown>;
  };
};

export type PublicSafetyGateDb = {
  prepare(sql: string): PublicSafetyGateStatement;
};

const isMissingSchemaError = (error: unknown): boolean =>
  error instanceof Error && /no such (?:table|column):/i.test(error.message);

const strictTier = (a: LocationProtection, b: LocationProtection): LocationProtection =>
  a === "withhold" || b === "withhold" ? "withhold" : a === "coarse" || b === "coarse" ? "coarse" : "none";

const PREFECTURE_LABEL_RE = /^(?:東京都|北海道|京都府|大阪府|.+県)$/u;

export function coarsenPublicAreaLabelForSafety(
  areaLabel: string | null,
  coarsen: PublicSafetyCoarsen
): string | null {
  if (!areaLabel) return null;
  if (coarsen !== "10km") return areaLabel;
  return PREFECTURE_LABEL_RE.test(areaLabel) ? areaLabel : null;
}

export function applyCoarsenedPublicCell(publicCell: string, coarsen: PublicSafetyCoarsen): string {
  if (coarsen !== "10km") return publicCell;
  const disclosed = disclosePublicLocation({
    publicCell,
    observedAt: "2000-01-01T00:00:00Z",
    nowMs: Date.now(),
    protection: "coarse",
  });
  if (disclosed.status === "point") {
    return disclosed.cell.replace(/^cell:/, "");
  }
  return publicCell;
}

export function buildCoarseGeneralization(publicCell?: string | null): PublicSafetyGeneralization {
  let coordinateUncertaintyInMeters = 10000;
  if (publicCell) {
    const disclosed = disclosePublicLocation({
      publicCell,
      observedAt: "2000-01-01T00:00:00Z",
      nowMs: Date.now(),
      protection: "coarse",
    });
    if (disclosed.status === "point") {
      coordinateUncertaintyInMeters = disclosed.radiusM;
    }
  }
  return {
    dataGeneralizations: "Coordinates replaced by the center of a public grid cell (about 10 km) due to sensitive species protection.",
    coordinateUncertaintyInMeters,
  };
}

export function evaluatePublicSafetyGate(input: PublicSafetyGateInput): PublicSafetyGateDecision {
  const contextDecision = publicSafetyDecisionForContext(input.context);
  if (contextDecision.blocked) {
    return {
      action: "withhold",
      coarsen: "none",
      generalization: null,
      reason: contextDecision.reason,
    };
  }

  if (input.speciesTier === "withhold") {
    return {
      action: "withhold",
      coarsen: "none",
      generalization: null,
      reason: "sensitive_species:withhold",
    };
  }

  const coarsen: PublicSafetyCoarsen = input.speciesTier === "coarse" ? "10km" : "none";
  const generalization = coarsen === "10km" ? buildCoarseGeneralization(input.publicCell) : null;

  if (input.hasPendingFacePrivacy) {
    return {
      action: "hold",
      coarsen,
      generalization,
      reason: "face_privacy:pending",
    };
  }

  if (coarsen === "10km") {
    return {
      action: "publish",
      coarsen,
      generalization,
      reason: "sensitive_species:coarse",
    };
  }

  return {
    action: "publish",
    coarsen: "none",
    generalization: null,
    reason: null,
  };
}

async function loadCivicContext(db: PublicSafetyGateDb, observationId: string): Promise<PublicSafetyContextRow | null> {
  try {
    return await db.prepare(
      `SELECT audience_scope, public_precision, risk_lane
       FROM civic_observation_contexts
       WHERE visit_id = ?
       LIMIT 1`
    ).bind(observationId).first<PublicSafetyContextRow>();
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

async function hasPendingFacePrivacyPhoto(db: PublicSafetyGateDb, observationId: string): Promise<boolean> {
  try {
    const rows = await db.prepare(
      `SELECT public_derivative_metadata_json
       FROM asset_ledger
       WHERE observation_id = ?
         AND mime LIKE 'image/%'
         AND processing_state = 'uploaded'
         AND public_derivative_metadata_json IS NOT NULL`
    ).bind(observationId).all<{ public_derivative_metadata_json: string | null }>();
    for (const row of rows.results) {
      if (!row.public_derivative_metadata_json) continue;
      try {
        const parsed: unknown = JSON.parse(row.public_derivative_metadata_json);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          if (facePrivacyStatusFromMetadata(parsed as Record<string, unknown>) === "pending") {
            return true;
          }
        }
      } catch {
        // Ignore unparseable metadata JSON here; handled by asset verification.
      }
    }
    return false;
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

async function collectObservationNameKeys(
  db: PublicSafetyGateDb,
  observationId: string,
  taxonLabel: string | null | undefined
): Promise<string[]> {
  const keys = new Set<string>();
  const add = (value: string | null | undefined) => {
    const key = nameKeyOf(value);
    if (key) keys.add(key);
  };
  add(taxonLabel);

  const occurrenceId = `occ:${observationId}:0`;
  try {
    const idents = await db.prepare(
      `SELECT proposed_name
       FROM observation_identifications
       WHERE occurrence_id IN (?, ?) AND is_current = 1`
    ).bind(observationId, occurrenceId).all<{ proposed_name: string | null }>();
    for (const row of idents.results) add(row.proposed_name);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  try {
    const claims = await db.prepare(
      `SELECT proposed_name, proposed_scientific_name, accepted_name
       FROM observation_identification_claims
       WHERE observation_id = ?`
    ).bind(observationId).all<{
      proposed_name: string | null;
      proposed_scientific_name: string | null;
      accepted_name: string | null;
    }>();
    for (const row of claims.results) {
      add(row.proposed_name);
      add(row.proposed_scientific_name);
      add(row.accepted_name);
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  try {
    const aiTargets = await db.prepare(
      `SELECT scientific_name, vernacular_name, candidate_scientific_name, candidate_vernacular_name, ai_recommended_taxon_name
       FROM observation_ai_review_targets
       WHERE occurrence_id IN (?, ?)`
    ).bind(observationId, occurrenceId).all<{
      scientific_name: string | null;
      vernacular_name: string | null;
      candidate_scientific_name: string | null;
      candidate_vernacular_name: string | null;
      ai_recommended_taxon_name: string | null;
    }>();
    for (const row of aiTargets.results) {
      add(row.scientific_name);
      add(row.vernacular_name);
      add(row.candidate_scientific_name);
      add(row.candidate_vernacular_name);
      add(row.ai_recommended_taxon_name);
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  return [...keys];
}

async function resolveSensitiveSpeciesTier(
  db: PublicSafetyGateDb,
  nameKeys: readonly string[]
): Promise<LocationProtection> {
  if (nameKeys.length === 0) return "none";
  try {
    const version = await db.prepare(
      "SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1"
    ).bind().first<{ list_version: string }>();
    if (!version?.list_version) return "none";
    const placeholders = nameKeys.map(() => "?").join(", ");
    const rows = await db.prepare(
      `SELECT name_key, tier FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${placeholders})`
    ).bind(version.list_version, ...nameKeys).all<{ name_key: string; tier: string }>();
    let tier: LocationProtection = "none";
    for (const row of rows.results) {
      const rowTier: LocationProtection = row.tier === "withhold" ? "withhold" : "coarse";
      tier = strictTier(tier, rowTier);
    }
    return tier;
  } catch (error) {
    if (isMissingSchemaError(error)) return "none";
    throw error;
  }
}

export async function resolvePublicSafetyGateForObservation(
  db: PublicSafetyGateDb,
  observationId: string,
  options: { taxonLabel?: string | null; publicCell?: string | null } = {}
): Promise<PublicSafetyGateDecision> {
  const [context, hasPendingFace, nameKeys] = await Promise.all([
    loadCivicContext(db, observationId),
    hasPendingFacePrivacyPhoto(db, observationId),
    collectObservationNameKeys(db, observationId, options.taxonLabel),
  ]);
  const speciesTier = await resolveSensitiveSpeciesTier(db, nameKeys);
  return evaluatePublicSafetyGate({
    context,
    speciesTier,
    hasPendingFacePrivacy: hasPendingFace,
    publicCell: options.publicCell,
  });
}

export async function markPublicSafetyGateEvaluated(
  db: PublicSafetyGateDb,
  observationId: string,
  version = PUBLIC_SAFETY_GATE_VERSION
): Promise<void> {
  try {
    const existing = await db.prepare(
      "SELECT source_payload_json FROM observation_data_rights WHERE visit_id = ? LIMIT 1"
    ).bind(observationId).first<{ source_payload_json: string | null }>();
    if (!existing) {
      const stmt = db.prepare(
        `INSERT INTO observation_data_rights (visit_id, occurrence_id, record_consent, source_payload_json, updated_at)
         VALUES (?, ?, 'public', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(visit_id) DO UPDATE SET
           source_payload_json = excluded.source_payload_json,
           updated_at = CURRENT_TIMESTAMP`
      ).bind(observationId, `occ:${observationId}:0`, JSON.stringify({ publicSafetyGateVersion: version }));
      if (stmt.run) await stmt.run();
      return;
    }
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(existing.source_payload_json ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      payload = {};
    }
    if (Number(payload.publicSafetyGateVersion ?? 0) >= version) return;
    payload.publicSafetyGateVersion = version;
    const stmt = db.prepare(
      "UPDATE observation_data_rights SET source_payload_json = ?, updated_at = CURRENT_TIMESTAMP WHERE visit_id = ?"
    ).bind(JSON.stringify(payload), observationId);
    if (stmt.run) await stmt.run();
  } catch (error) {
    if (isMissingSchemaError(error)) return;
    throw error;
  }
}

export async function backfillPublicSafetyGateBatch(
  db: PublicSafetyGateDb,
  refreshFn: (observationId: string) => Promise<void>,
  limit = 200
): Promise<{ processed: number }> {
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
  let rows: Array<{ observation_id: string }> = [];
  try {
    const res = await db.prepare(
      `SELECT o.observation_id
         FROM observations o
         LEFT JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
        WHERE (o.visibility = 'public' OR EXISTS (SELECT 1 FROM readmodel_public_observations r WHERE r.observation_id = o.observation_id))
          AND (
            rights.visit_id IS NULL
            OR rights.source_payload_json IS NULL
            OR json_valid(rights.source_payload_json) = 0
            OR COALESCE(CAST(json_extract(rights.source_payload_json, '$.publicSafetyGateVersion') AS INTEGER), 0) < ?
          )
        ORDER BY o.observed_at DESC, o.observation_id ASC
        LIMIT ?`
    ).bind(PUBLIC_SAFETY_GATE_VERSION, safeLimit).all<{ observation_id: string }>();
    rows = res.results ?? [];
  } catch (error) {
    if (isMissingSchemaError(error)) return { processed: 0 };
    throw error;
  }
  let processed = 0;
  for (const row of rows) {
    await refreshFn(row.observation_id);
    await markPublicSafetyGateEvaluated(db, row.observation_id, PUBLIC_SAFETY_GATE_VERSION);
    processed += 1;
  }
  return { processed };
}
