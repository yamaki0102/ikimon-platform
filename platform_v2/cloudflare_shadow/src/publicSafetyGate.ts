import { nameKeyOf } from "./gbifTaxonMatch";
import { publicSafetyDecisionForContext, type PublicSafetyContextRow } from "./publicAreaLabel";
import { facePrivacyStatusFromMetadata } from "./publicMediaRepair";
import { disclosePublicLocation, formatPublicLocationPolicyVersion, type LocationProtection } from "./recordPublicLocation";

export const PUBLIC_SAFETY_GATE_VERSION = 3;

export function publicLocationPolicyVersion(sensitiveListVersion?: string | null): string {
  return formatPublicLocationPolicyVersion(PUBLIC_SAFETY_GATE_VERSION, sensitiveListVersion);
}

export async function loadActiveSensitiveListVersion(db: PublicSafetyGateDb): Promise<string | null> {
  try {
    const version = await db.prepare(
      "SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1"
    ).bind().first<{ list_version: string }>();
    const value = version?.list_version?.trim() ?? "";
    return value || null;
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

export async function resolvePublicLocationPolicyVersion(db: PublicSafetyGateDb): Promise<string> {
  return publicLocationPolicyVersion(await loadActiveSensitiveListVersion(db));
}

export function publicReadmodelGateSql(obsAlias = "o", rmAlias = "psg_r"): string {
  const col = obsAlias ? `${obsAlias}.observation_id` : "observation_id";
  const vis = obsAlias ? `${obsAlias}.visibility` : "visibility";
  return `${vis} = 'public' AND EXISTS (SELECT 1 FROM readmodel_public_observations ${rmAlias} WHERE ${rmAlias}.observation_id = ${col})`;
}

export const PUBLIC_MEDIA_WITHHELD_ASSET_COUNT = -1;

export function publicMediaNotWithheldSql(observationIdExpr = "o.observation_id", rmAlias = "pmw_r"): string {
  return `NOT EXISTS (SELECT 1 FROM readmodel_public_observations ${rmAlias} WHERE ${rmAlias}.observation_id = ${observationIdExpr} AND ${rmAlias}.asset_count < 0)`;
}

export type PublicSafetyAction = "publish" | "withhold" | "hold";
export type PublicSafetyCoarsen = "none" | "100m" | "10km";
export type PublicSafetySpeciesTier = LocationProtection | "fine";
export type PublicSafetyGeneralization = {
  dataGeneralizations: string;
  coordinateUncertaintyInMeters: number;
};
export type PublicSafetyGateDecision = {
  action: PublicSafetyAction;
  coarsen: PublicSafetyCoarsen;
  generalization: PublicSafetyGeneralization | null;
  reason: string | null;
  mediaWithheld: boolean;
};

export type PublicSafetySensitiveLookup = {
  listVersion: string;
  tierOf(nameKey: string): PublicSafetySpeciesTier;
};

export type PublicSafetyGateInput = {
  context: PublicSafetyContextRow | null;
  speciesTier: PublicSafetySpeciesTier;
  hasPendingFacePrivacy: boolean;
  hasUnavailableFacePrivacy?: boolean;
  publicCell?: string | null;
  collectionRisk?: boolean;
  overrideWithhold?: boolean;
  sensitiveListUnavailable?: boolean;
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

const SPECIES_TIER_RANK: Record<PublicSafetySpeciesTier, number> = { none: 0, fine: 1, coarse: 2, withhold: 3 };

const strictTier = (a: PublicSafetySpeciesTier, b: PublicSafetySpeciesTier): PublicSafetySpeciesTier =>
  SPECIES_TIER_RANK[a] >= SPECIES_TIER_RANK[b] ? a : b;

const speciesTierFromListValue = (value: string): PublicSafetySpeciesTier =>
  value === "withhold" ? "withhold" : value === "fine" ? "fine" : "coarse";

const coarsenForSpeciesTier = (tier: PublicSafetySpeciesTier): PublicSafetyCoarsen =>
  tier === "coarse" ? "10km" : tier === "fine" ? "100m" : "none";

const PREFECTURE_LABEL_RE = /^(?:東京都|北海道|京都府|大阪府|.+県)$/u;

export function coarsenPublicAreaLabelForSafety(
  areaLabel: string | null,
  coarsen: PublicSafetyCoarsen
): string | null {
  if (!areaLabel) return null;
  if (coarsen !== "10km") return areaLabel;
  return PREFECTURE_LABEL_RE.test(areaLabel) ? areaLabel : null;
}

const FINE_CELL_DECIMALS = 3;

function publicCellDecimals(publicCell: string | null | undefined): number | null {
  const [latRaw, lngRaw] = (publicCell ?? "").trim().replace(/^cell:/, "").split(",");
  const lat = /^-?\d+(?:\.(\d+))?$/.exec((latRaw ?? "").trim());
  const lng = /^-?\d+(?:\.(\d+))?$/.exec((lngRaw ?? "").trim());
  if (!lat || !lng) return null;
  return Math.max(lat[1]?.length ?? 0, lng[1]?.length ?? 0);
}

function snapPublicCellToFineGrid(publicCell: string): string {
  const decimals = publicCellDecimals(publicCell);
  if (decimals === null || decimals <= FINE_CELL_DECIMALS) return publicCell;
  const trimmed = publicCell.trim();
  const prefix = trimmed.startsWith("cell:") ? "cell:" : "";
  const [latRaw, lngRaw] = trimmed.replace(/^cell:/, "").split(",");
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return publicCell;
  const factor = 10 ** FINE_CELL_DECIMALS;
  const snap = (value: number) => (Math.round(value * factor) / factor).toFixed(FINE_CELL_DECIMALS);
  return `${prefix}${snap(lat)},${snap(lng)}`;
}

export function generalizationForPublishedCell(
  decision: Pick<PublicSafetyGateDecision, "coarsen" | "generalization">,
  publishedCell: string | null | undefined
): PublicSafetyGeneralization | null {
  if (decision.coarsen !== "100m") return decision.generalization;
  return publicCellDecimals(publishedCell) === FINE_CELL_DECIMALS ? decision.generalization : null;
}

export function applyCoarsenedPublicCell(publicCell: string, coarsen: PublicSafetyCoarsen): string {
  if (coarsen === "100m") return snapPublicCellToFineGrid(publicCell);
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

export function buildCoarseGeneralization(
  publicCell?: string | null,
  coarsen: Exclude<PublicSafetyCoarsen, "none"> = "10km"
): PublicSafetyGeneralization {
  if (coarsen === "100m") {
    return {
      dataGeneralizations: "Coordinates replaced by the center of a public grid cell (about 100 m) due to sensitive species protection.",
      coordinateUncertaintyInMeters: 100,
    };
  }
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
      mediaWithheld: false,
    };
  }

  if (input.overrideWithhold === true) {
    return {
      action: "withhold",
      coarsen: "none",
      generalization: null,
      reason: "override:withhold",
      mediaWithheld: false,
    };
  }

  if (input.sensitiveListUnavailable === true) {
    return {
      action: "hold",
      coarsen: "none",
      generalization: null,
      reason: "sensitive_list_unavailable",
      mediaWithheld: false,
    };
  }

  if (input.speciesTier === "withhold") {
    return {
      action: "withhold",
      coarsen: "none",
      generalization: null,
      reason: "sensitive_species:withhold",
      mediaWithheld: false,
    };
  }

  const coarsen = coarsenForSpeciesTier(input.speciesTier);
  const generalization = coarsen === "none" ? null : buildCoarseGeneralization(input.publicCell, coarsen);

  if (input.hasPendingFacePrivacy) {
    return {
      action: "hold",
      coarsen,
      generalization,
      reason: "face_privacy:pending",
      mediaWithheld: false,
    };
  }

  if (input.hasUnavailableFacePrivacy) {
    return {
      action: "hold",
      coarsen,
      generalization,
      reason: "face_privacy:unavailable",
      mediaWithheld: false,
    };
  }

  return {
    action: "publish",
    coarsen,
    generalization,
    reason: coarsen === "10km" ? "sensitive_species:coarse" : coarsen === "100m" ? "sensitive_species:fine" : null,
    mediaWithheld: input.collectionRisk === true,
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

async function facePrivacyBlockForObservation(
  db: PublicSafetyGateDb,
  observationId: string
): Promise<"pending" | "unavailable" | null> {
  try {
    const rows = await db.prepare(
      `SELECT public_derivative_metadata_json
       FROM asset_ledger
       WHERE observation_id = ?
         AND mime LIKE 'image/%'
         AND processing_state = 'uploaded'
         AND public_derivative_metadata_json IS NOT NULL`
    ).bind(observationId).all<{ public_derivative_metadata_json: string | null }>();
    let unavailable = false;
    for (const row of rows.results) {
      if (!row.public_derivative_metadata_json) continue;
      try {
        const parsed: unknown = JSON.parse(row.public_derivative_metadata_json);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const status = facePrivacyStatusFromMetadata(parsed as Record<string, unknown>);
          if (status === "pending") return "pending";
          if (status === "unavailable") unavailable = true;
        }
      } catch {
        // Ignore unparseable metadata JSON here; handled by asset verification.
      }
    }
    return unavailable ? "unavailable" : null;
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

async function collectObservationNameKeys(
  db: PublicSafetyGateDb,
  observationId: string,
  taxonLabel: string | null | undefined,
  additionalNames: ReadonlyArray<string | null | undefined> = []
): Promise<string[]> {
  const keys = new Set<string>();
  const add = (value: string | null | undefined) => {
    const key = nameKeyOf(value);
    if (key) keys.add(key);
  };
  add(taxonLabel);
  for (const value of additionalNames) add(value);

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

  const claimObservationIds = new Set<string>([observationId]);
  try {
    const siblings = await db.prepare(
      `SELECT observation_id
       FROM record_observations
       WHERE record_id = ? AND lifecycle_status = 'active'`
    ).bind(observationId).all<{ observation_id: string | null }>();
    for (const row of siblings.results) {
      if (row.observation_id) claimObservationIds.add(row.observation_id);
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  const claimIds = [...claimObservationIds];
  const claimPlaceholders = claimIds.map(() => "?").join(", ");

  try {
    const claims = await db.prepare(
      `SELECT proposed_name, proposed_scientific_name, accepted_name
       FROM observation_identification_claims
       WHERE observation_id IN (${claimPlaceholders})`
    ).bind(...claimIds).all<{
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
    const aiSuggestions = await db.prepare(
      `SELECT proposed_name, proposed_scientific_name
       FROM observation_ai_suggestions
       WHERE suggestion_status IN ('active', 'rejected_by_owner', 'superseded', 'hidden')
         AND observation_id IN (${claimPlaceholders})`
    ).bind(...claimIds).all<{
      proposed_name: string | null;
      proposed_scientific_name: string | null;
    }>();
    for (const row of aiSuggestions.results) {
      add(row.proposed_name);
      add(row.proposed_scientific_name);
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

type SensitiveTaxonRow = { name_key: string; tier: string; collection_risk?: number | null };

async function loadSensitiveTaxonRows(
  db: PublicSafetyGateDb,
  listVersion: string,
  nameKeys: readonly string[]
): Promise<SensitiveTaxonRow[]> {
  const placeholders = nameKeys.map(() => "?").join(", ");
  const where = `FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${placeholders})`;
  try {
    const rows = await db.prepare(`SELECT name_key, tier, collection_risk ${where}`)
      .bind(listVersion, ...nameKeys).all<SensitiveTaxonRow>();
    return rows.results;
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }
  const rows = await db.prepare(`SELECT name_key, tier ${where}`)
    .bind(listVersion, ...nameKeys).all<SensitiveTaxonRow>();
  return rows.results;
}

async function resolveSensitiveSpecies(
  db: PublicSafetyGateDb,
  nameKeys: readonly string[],
  sensitiveLookup?: PublicSafetySensitiveLookup | null
): Promise<{ tier: PublicSafetySpeciesTier; collectionRisk: boolean; unavailable: boolean }> {
  let listVersion: string | null = null;
  let dbAvailable = true;
  try {
    const version = await db.prepare(
      "SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1"
    ).bind().first<{ list_version: string }>();
    listVersion = version?.list_version?.trim() || null;
  } catch (error) {
    if (isMissingSchemaError(error)) dbAvailable = false;
    else throw error;
  }

  let tier: PublicSafetySpeciesTier = "none";
  let collectionRisk = false;
  let resolvedFromDb = false;

  if (dbAvailable && listVersion) {
    try {
      if (nameKeys.length === 0) {
        await db.prepare(
          "SELECT 1 FROM gbif_sensitive_taxa WHERE list_version = ? LIMIT 1"
        ).bind(listVersion).first();
      } else {
        const rows = await loadSensitiveTaxonRows(db, listVersion, nameKeys);
        for (const row of rows) {
          tier = strictTier(tier, speciesTierFromListValue(row.tier));
          if (Number(row.collection_risk ?? 0) === 1) collectionRisk = true;
        }
      }
      resolvedFromDb = true;
    } catch (error) {
      if (!isMissingSchemaError(error)) throw error;
    }
  }

  if (!resolvedFromDb && !sensitiveLookup) {
    return { tier: "none", collectionRisk: false, unavailable: true };
  }

  if (sensitiveLookup) {
    for (const key of nameKeys) {
      tier = strictTier(tier, sensitiveLookup.tierOf(key));
    }
  }

  return { tier, collectionRisk, unavailable: false };
}

export async function resolveSensitiveTierForObservation(
  db: PublicSafetyGateDb,
  observationId: string,
  options: { taxonLabel?: string | null; additionalNames?: readonly string[] } = {}
): Promise<{ tier: PublicSafetySpeciesTier; listVersion: string | null; unavailable: boolean }> {
  const nameKeys = await collectObservationNameKeys(db, observationId, options.taxonLabel, options.additionalNames);
  const [resolved, listVersion] = await Promise.all([
    resolveSensitiveSpecies(db, nameKeys),
    loadActiveSensitiveListVersion(db),
  ]);
  return { tier: resolved.tier, listVersion, unavailable: resolved.unavailable };
}

async function loadObservationPlaceIds(db: PublicSafetyGateDb, observationId: string): Promise<string[]> {
  try {
    const rows = await db.prepare(
      `SELECT DISTINCT place_id
       FROM record_place_memberships
       WHERE record_id = ? AND membership_state = 'confirmed' AND removed_at IS NULL`
    ).bind(observationId).all<{ place_id: string | null }>();
    return rows.results.map((row) => row.place_id).filter((id): id is string => typeof id === "string" && id !== "");
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

async function hasActiveWithholdOverride(
  db: PublicSafetyGateDb,
  nameKeys: readonly string[],
  placeIds: readonly string[]
): Promise<boolean> {
  const targets: Array<[string, readonly string[]]> = [["name_key", nameKeys], ["place", placeIds]];
  try {
    for (const [targetType, targetKeys] of targets) {
      if (targetKeys.length === 0) continue;
      const placeholders = targetKeys.map(() => "?").join(", ");
      const row = await db.prepare(
        `SELECT 1 AS hit
         FROM public_safety_overrides
         WHERE lifted_at IS NULL AND effect = 'withhold'
           AND target_type = ? AND target_key IN (${placeholders})
         LIMIT 1`
      ).bind(targetType, ...targetKeys).first<{ hit: number }>();
      if (row) return true;
    }
    return false;
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

export async function resolvePublicSafetyGateForObservation(
  db: PublicSafetyGateDb,
  observationId: string,
  options: {
    taxonLabel?: string | null;
    publicCell?: string | null;
    additionalNames?: ReadonlyArray<string | null | undefined>;
    sensitiveLookup?: PublicSafetySensitiveLookup | null;
  } = {}
): Promise<PublicSafetyGateDecision> {
  const [context, facePrivacyBlock, nameKeys, placeIds] = await Promise.all([
    loadCivicContext(db, observationId),
    facePrivacyBlockForObservation(db, observationId),
    collectObservationNameKeys(db, observationId, options.taxonLabel, options.additionalNames),
    loadObservationPlaceIds(db, observationId),
  ]);
  const [species, overrideWithhold] = await Promise.all([
    resolveSensitiveSpecies(db, nameKeys, options.sensitiveLookup),
    hasActiveWithholdOverride(db, nameKeys, placeIds),
  ]);
  return evaluatePublicSafetyGate({
    context,
    speciesTier: species.tier,
    hasPendingFacePrivacy: facePrivacyBlock === "pending",
    hasUnavailableFacePrivacy: facePrivacyBlock === "unavailable",
    publicCell: options.publicCell,
    collectionRisk: species.collectionRisk,
    overrideWithhold,
    sensitiveListUnavailable: species.unavailable,
  });
}

async function markPublicSafetyGateEvaluatedWithoutRightsRow(
  db: PublicSafetyGateDb,
  observationId: string,
  version: number
): Promise<void> {
  const stmt = db.prepare(
    `INSERT INTO public_safety_gate_marks (observation_id, gate_version, evaluated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(observation_id) DO UPDATE SET
       gate_version = excluded.gate_version,
       evaluated_at = excluded.evaluated_at
     WHERE public_safety_gate_marks.gate_version < excluded.gate_version`
  ).bind(observationId, version);
  if (stmt.run) await stmt.run();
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
      await markPublicSafetyGateEvaluatedWithoutRightsRow(db, observationId, version);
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

const PUBLIC_SURFACE_CANDIDATE_SQL = "(o.visibility = 'public' OR EXISTS (SELECT 1 FROM readmodel_public_observations r WHERE r.observation_id = o.observation_id))";

const PENDING_GATE_BACKFILL_FROM = `FROM observations o
         LEFT JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
         LEFT JOIN public_safety_gate_marks marks ON marks.observation_id = o.observation_id
        WHERE ${PUBLIC_SURFACE_CANDIDATE_SQL}
          AND COALESCE(marks.gate_version, 0) < ?
          AND (
            rights.visit_id IS NULL
            OR rights.source_payload_json IS NULL
            OR json_valid(rights.source_payload_json) = 0
            OR COALESCE(CAST(json_extract(rights.source_payload_json, '$.publicSafetyGateVersion') AS INTEGER), 0) < ?
          )`;

const PENDING_GATE_BACKFILL_FROM_RIGHTS_ONLY = `FROM observations o
         JOIN observation_data_rights rights ON rights.visit_id = o.observation_id
        WHERE ${PUBLIC_SURFACE_CANDIDATE_SQL}
          AND (
            rights.source_payload_json IS NULL
            OR json_valid(rights.source_payload_json) = 0
            OR COALESCE(CAST(json_extract(rights.source_payload_json, '$.publicSafetyGateVersion') AS INTEGER), 0) < ?
          )`;

export async function backfillPublicSafetyGateBatch(
  db: PublicSafetyGateDb,
  refreshFn: (observationId: string) => Promise<void>,
  limit = 200
): Promise<{ processed: number; remaining: number }> {
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
  const hasMarks = await isReadable(db, "SELECT 1 FROM public_safety_gate_marks LIMIT 1");
  const from = hasMarks ? PENDING_GATE_BACKFILL_FROM : PENDING_GATE_BACKFILL_FROM_RIGHTS_ONLY;
  const versionBinds = hasMarks ? [PUBLIC_SAFETY_GATE_VERSION, PUBLIC_SAFETY_GATE_VERSION] : [PUBLIC_SAFETY_GATE_VERSION];
  let rows: Array<{ observation_id: string }> = [];
  try {
    const res = await db.prepare(
      `SELECT o.observation_id
         ${from}
        ORDER BY o.observed_at DESC, o.observation_id ASC
        LIMIT ?`
    ).bind(...versionBinds, safeLimit).all<{ observation_id: string }>();
    rows = res.results ?? [];
  } catch (error) {
    if (isMissingSchemaError(error)) return { processed: 0, remaining: 0 };
    throw error;
  }
  let processed = 0;
  for (const row of rows) {
    await refreshFn(row.observation_id);
    await markPublicSafetyGateEvaluated(db, row.observation_id, PUBLIC_SAFETY_GATE_VERSION);
    processed += 1;
  }
  const pending = await db.prepare(`SELECT COUNT(*) AS count ${from}`)
    .bind(...versionBinds).first<{ count: number }>();
  return { processed, remaining: Number(pending?.count ?? 0) };
}

export type PublicSafetyOverrideTarget = { targetType: "name_key" | "place"; targetKey: string };
export type PublicSafetyOverrideBatchOptions = { limit?: number; cursor?: string | null };
export type PublicSafetyOverrideBatchResult = { processed: number; remaining: number; nextCursor: string | null };

function normalizeOverrideTarget(target: PublicSafetyOverrideTarget): PublicSafetyOverrideTarget {
  if (target.targetType !== "name_key" && target.targetType !== "place") {
    throw new Error("public_safety_override_target_type_invalid");
  }
  const targetKey = target.targetType === "name_key" ? nameKeyOf(target.targetKey) : String(target.targetKey ?? "").trim();
  if (!targetKey) throw new Error("public_safety_override_target_key_required");
  return { targetType: target.targetType, targetKey };
}

async function isReadable(db: PublicSafetyGateDb, sql: string): Promise<boolean> {
  try {
    await db.prepare(sql).bind().first();
    return true;
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

const looseNameSql = (column: string): string => `REPLACE(REPLACE(LOWER(COALESCE(${column}, '')), ' ', ''), '　', '')`;

async function overrideTargetScope(
  db: PublicSafetyGateDb,
  target: PublicSafetyOverrideTarget
): Promise<{ where: string; binds: unknown[] }> {
  if (target.targetType === "place") {
    return {
      where: `EXISTS (SELECT 1 FROM record_place_memberships m
                WHERE m.record_id = o.observation_id AND m.place_id = ?
                  AND m.membership_state = 'confirmed' AND m.removed_at IS NULL)`,
      binds: [target.targetKey],
    };
  }
  const hasRecordObservations = await isReadable(db, "SELECT 1 FROM record_observations LIMIT 1");
  const claimScopeSql = (alias: string) => hasRecordObservations
    ? `(${alias}.observation_id = o.observation_id OR EXISTS (SELECT 1 FROM record_observations ro WHERE ro.record_id = o.observation_id AND ro.lifecycle_status = 'active' AND ro.observation_id = ${alias}.observation_id))`
    : `${alias}.observation_id = o.observation_id`;
  const occurrenceIds = "(o.observation_id, 'occ:' || o.observation_id || ':0')";
  const sources: Array<{ probe: string; sql: (match: (column: string) => string) => string; columns: number }> = [
    {
      probe: "SELECT 1 FROM observation_identifications LIMIT 1",
      sql: (match) => `EXISTS (SELECT 1 FROM observation_identifications i WHERE i.occurrence_id IN ${occurrenceIds} AND i.is_current = 1 AND ${match("i.proposed_name")})`,
      columns: 1,
    },
    {
      probe: "SELECT 1 FROM observation_identification_claims LIMIT 1",
      sql: (match) => `EXISTS (SELECT 1 FROM observation_identification_claims c WHERE ${claimScopeSql("c")} AND (${match("c.proposed_name")} OR ${match("c.proposed_scientific_name")} OR ${match("c.accepted_name")}))`,
      columns: 3,
    },
    {
      probe: "SELECT 1 FROM observation_ai_suggestions LIMIT 1",
      sql: (match) => `EXISTS (SELECT 1 FROM observation_ai_suggestions s WHERE ${claimScopeSql("s")} AND s.suggestion_status IN ('active', 'rejected_by_owner', 'superseded', 'hidden') AND (${match("s.proposed_name")} OR ${match("s.proposed_scientific_name")}))`,
      columns: 2,
    },
    {
      probe: "SELECT 1 FROM observation_ai_review_targets LIMIT 1",
      sql: (match) => `EXISTS (SELECT 1 FROM observation_ai_review_targets t WHERE t.occurrence_id IN ${occurrenceIds} AND (${match("t.scientific_name")} OR ${match("t.vernacular_name")} OR ${match("t.candidate_scientific_name")} OR ${match("t.candidate_vernacular_name")} OR ${match("t.ai_recommended_taxon_name")}))`,
      columns: 5,
    },
  ];
  const match = (column: string) => `${looseNameSql(column)} = ?`;
  const looseKey = target.targetKey.replace(/\s+/gu, "");
  const clauses = [match("o.taxon_label")];
  const binds: unknown[] = [looseKey];
  for (const source of sources) {
    if (!(await isReadable(db, source.probe))) continue;
    clauses.push(source.sql(match));
    for (let i = 0; i < source.columns; i += 1) binds.push(looseKey);
  }
  return { where: `(${clauses.join(" OR ")})`, binds };
}

export async function reevaluatePublicSafetyOverrideTarget(
  db: PublicSafetyGateDb,
  target: PublicSafetyOverrideTarget,
  refreshFn: (observationId: string) => Promise<void>,
  options: PublicSafetyOverrideBatchOptions = {}
): Promise<PublicSafetyOverrideBatchResult> {
  const normalized = normalizeOverrideTarget(target);
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(options.limit ?? 200)));
  const scope = await overrideTargetScope(db, normalized);
  const from = `FROM observations o
      WHERE (o.visibility = 'public' OR EXISTS (SELECT 1 FROM readmodel_public_observations r WHERE r.observation_id = o.observation_id))
        AND ${scope.where}
        AND o.observation_id > ?`;
  const rows = await db.prepare(
    `SELECT o.observation_id ${from} ORDER BY o.observation_id ASC LIMIT ?`
  ).bind(...scope.binds, options.cursor ?? "", safeLimit).all<{ observation_id: string }>();
  let processed = 0;
  let lastId: string | null = null;
  for (const row of rows.results ?? []) {
    await refreshFn(row.observation_id);
    await markPublicSafetyGateEvaluated(db, row.observation_id, PUBLIC_SAFETY_GATE_VERSION);
    lastId = row.observation_id;
    processed += 1;
  }
  if (lastId === null) return { processed: 0, remaining: 0, nextCursor: null };
  const pending = await db.prepare(`SELECT COUNT(*) AS count ${from}`)
    .bind(...scope.binds, lastId).first<{ count: number }>();
  const remaining = Number(pending?.count ?? 0);
  return { processed, remaining, nextCursor: remaining > 0 ? lastId : null };
}

export async function removePublicSafetyOverrideScopeFromMapSurfaces(
  db: PublicSafetyGateDb,
  target: PublicSafetyOverrideTarget
): Promise<void> {
  const normalized = normalizeOverrideTarget(target);
  const scope = await overrideTargetScope(db, normalized);
  const scopeIds = `SELECT o.observation_id FROM observations o WHERE ${scope.where}`;
  const runDelete = async (sql: string) => {
    try {
      const stmt = db.prepare(sql).bind(...scope.binds);
      if (stmt.run) await stmt.run();
    } catch (error) {
      if (!isMissingSchemaError(error)) throw error;
    }
  };
  await runDelete(
    `DELETE FROM public_map_snapshot_records_v1
      WHERE snapshot_key = 'public-map:v1:global'
        AND occurrence_id IN (SELECT 'occ:' || o.observation_id || ':0' FROM observations o WHERE ${scope.where})`
  );
  await runDelete(
    `DELETE FROM readmodel_public_observations WHERE observation_id IN (${scopeIds})`
  );
  try {
    const stmt = db.prepare(
      `INSERT INTO public_map_snapshot_meta (
         snapshot_key, generated_at, source_sample_size, public_record_count, refreshed_by, policy_json
       )
       VALUES (
         'public-map:v1:global',
         CURRENT_TIMESTAMP,
         (SELECT COUNT(*) FROM readmodel_public_observations),
         (SELECT COUNT(*) FROM public_map_snapshot_records_v1 WHERE snapshot_key = 'public-map:v1:global'),
         'public_safety_override',
         '{"minCellRecords":3,"sensitiveMinCellMeters":5000,"municipalityMinCellMeters":20000,"bboxScope":"fixed_public_cell_cover","policy":"k_anonymous_cell_aggregate","exposesSuppressedCounts":false}'
       )
       ON CONFLICT(snapshot_key) DO UPDATE SET
         generated_at = excluded.generated_at,
         source_sample_size = excluded.source_sample_size,
         public_record_count = excluded.public_record_count,
         refreshed_by = excluded.refreshed_by`
    ).bind();
    if (stmt.run) await stmt.run();
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }
}

export async function addPublicSafetyOverride(
  db: PublicSafetyGateDb,
  input: PublicSafetyOverrideTarget & { reason: string; createdBy: string; nowSec?: number; overrideId?: string },
  refreshFn: (observationId: string) => Promise<void>,
  options: PublicSafetyOverrideBatchOptions = {}
): Promise<PublicSafetyOverrideBatchResult & { overrideId: string; created: boolean }> {
  const target = normalizeOverrideTarget(input);
  const reason = String(input.reason ?? "").trim();
  const createdBy = String(input.createdBy ?? "").trim();
  if (!reason) throw new Error("public_safety_override_reason_required");
  if (!createdBy) throw new Error("public_safety_override_actor_required");
  const existing = await db.prepare(
    `SELECT id FROM public_safety_overrides
      WHERE lifted_at IS NULL AND effect = 'withhold' AND target_type = ? AND target_key = ?
      ORDER BY created_at ASC, id ASC
      LIMIT 1`
  ).bind(target.targetType, target.targetKey).first<{ id: string }>();
  let overrideId = existing?.id ?? null;
  const created = overrideId === null;
  if (overrideId === null) {
    overrideId = input.overrideId ?? `pso_${crypto.randomUUID()}`;
    const stmt = db.prepare(
      `INSERT INTO public_safety_overrides (id, target_type, target_key, effect, reason, created_by, created_at)
       VALUES (?, ?, ?, 'withhold', ?, ?, ?)`
    ).bind(overrideId, target.targetType, target.targetKey, reason, createdBy, Math.trunc(input.nowSec ?? Date.now() / 1000));
    if (!stmt.run) throw new Error("public_safety_override_write_unavailable");
    await stmt.run();
  }
  await removePublicSafetyOverrideScopeFromMapSurfaces(db, target);
  const batch = await reevaluatePublicSafetyOverrideTarget(db, target, refreshFn, options);
  return { ...batch, overrideId, created };
}

export async function liftPublicSafetyOverride(
  db: PublicSafetyGateDb,
  input: PublicSafetyOverrideTarget & { liftedBy: string; nowSec?: number },
  refreshFn: (observationId: string) => Promise<void>,
  options: PublicSafetyOverrideBatchOptions = {}
): Promise<PublicSafetyOverrideBatchResult & { lifted: number }> {
  const target = normalizeOverrideTarget(input);
  const liftedBy = String(input.liftedBy ?? "").trim();
  if (!liftedBy) throw new Error("public_safety_override_actor_required");
  const active = await db.prepare(
    `SELECT COUNT(*) AS count FROM public_safety_overrides
      WHERE lifted_at IS NULL AND effect = 'withhold' AND target_type = ? AND target_key = ?`
  ).bind(target.targetType, target.targetKey).first<{ count: number }>();
  const lifted = Number(active?.count ?? 0);
  if (lifted > 0) {
    const stmt = db.prepare(
      `UPDATE public_safety_overrides SET lifted_at = ?, lifted_by = ?
        WHERE lifted_at IS NULL AND effect = 'withhold' AND target_type = ? AND target_key = ?`
    ).bind(Math.trunc(input.nowSec ?? Date.now() / 1000), liftedBy, target.targetType, target.targetKey);
    if (!stmt.run) throw new Error("public_safety_override_write_unavailable");
    await stmt.run();
  }
  const batch = await reevaluatePublicSafetyOverrideTarget(db, target, refreshFn, options);
  return { ...batch, lifted };
}
