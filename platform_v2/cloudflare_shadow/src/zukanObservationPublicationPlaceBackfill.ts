import type { Env } from "./core/env";

export type PublicationNullPlaceRow = {
  user_id: string;
  observation_id: string;
  legacy_group_key: string | null;
  published: number;
};

export type ObservationPlaceEvidence = {
  civicPlaceIds: string[];
  membershipPlaceIds: string[];
};

export type PlaceBackfillDecision = {
  userId: string;
  observationId: string;
  action: "fill" | "skip";
  reason: "civic_context" | "primary_membership" | "civic_and_membership" | "ambiguous" | "unresolved";
  placeId: string | null;
};

export type PlaceBackfillSummary = {
  scanned: number;
  filled: number;
  skippedAmbiguous: number;
  skippedUnresolved: number;
};

export const CORE_NULL_PLACE_PUBLICATIONS_SQL = `
SELECT user_id, observation_id, legacy_group_key, published
  FROM zukan_observation_publications
 WHERE place_id IS NULL
 ORDER BY updated_at ASC, user_id ASC, observation_id ASC
`.trim();

const PLACE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{2,159}$/u;

export function isValidPlaceId(value: unknown): value is string {
  return typeof value === "string" && PLACE_ID_RE.test(value.trim());
}

export function decideObservationPublicationPlaceBackfill(
  rows: readonly PublicationNullPlaceRow[],
  evidenceByObs: ReadonlyMap<string, ObservationPlaceEvidence>,
): { decisions: PlaceBackfillDecision[]; summary: PlaceBackfillSummary } {
  const decisions: PlaceBackfillDecision[] = [];
  let filled = 0;
  let skippedAmbiguous = 0;
  let skippedUnresolved = 0;

  for (const row of rows) {
    const ev = evidenceByObs.get(row.observation_id);
    const civic = [...new Set((ev?.civicPlaceIds ?? []).map((id) => id.trim()).filter(isValidPlaceId))];
    const membership = [...new Set((ev?.membershipPlaceIds ?? []).map((id) => id.trim()).filter(isValidPlaceId))];
    const combined = [...new Set([...civic, ...membership])];

    if (combined.length === 0) {
      skippedUnresolved += 1;
      decisions.push({
        userId: row.user_id,
        observationId: row.observation_id,
        action: "skip",
        reason: "unresolved",
        placeId: null,
      });
      continue;
    }

    if (combined.length > 1) {
      skippedAmbiguous += 1;
      decisions.push({
        userId: row.user_id,
        observationId: row.observation_id,
        action: "skip",
        reason: "ambiguous",
        placeId: null,
      });
      continue;
    }

    filled += 1;
    const reason = civic.length > 0 && membership.length > 0
      ? "civic_and_membership"
      : civic.length > 0
        ? "civic_context"
        : "primary_membership";
    decisions.push({
      userId: row.user_id,
      observationId: row.observation_id,
      action: "fill",
      reason,
      placeId: combined[0]!,
    });
  }

  return {
    decisions,
    summary: {
      scanned: rows.length,
      filled,
      skippedAmbiguous,
      skippedUnresolved,
    },
  };
}

function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildObservationPublicationPlaceBackfillSql(
  decisions: readonly PlaceBackfillDecision[],
  nowMs: number,
): string {
  const statements: string[] = [];
  for (const d of decisions) {
    if (d.action !== "fill" || !d.placeId) continue;
    statements.push(
      `UPDATE zukan_observation_publications SET place_id = ${sqlStringLiteral(d.placeId)}, updated_at = ${Math.floor(nowMs)} WHERE user_id = ${sqlStringLiteral(d.userId)} AND observation_id = ${sqlStringLiteral(d.observationId)} AND place_id IS NULL;`,
    );
  }
  return statements.length > 0 ? `${statements.join("\n")}\n` : "";
}

export async function loadDeterministicObservationPlaceEvidence(
  obsDb: Env["OBS_DB"],
  observationIds: readonly string[],
): Promise<Map<string, ObservationPlaceEvidence>> {
  const map = new Map<string, ObservationPlaceEvidence>();
  const uniqueIds = [...new Set(observationIds.filter((id) => typeof id === "string" && id.trim().length > 0))];
  if (uniqueIds.length === 0) return map;

  const ensure = (obsId: string): ObservationPlaceEvidence => {
    let entry = map.get(obsId);
    if (!entry) {
      entry = { civicPlaceIds: [], membershipPlaceIds: [] };
      map.set(obsId, entry);
    }
    return entry;
  };

  const CHUNK_SIZE = 80;
  for (let offset = 0; offset < uniqueIds.length; offset += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");

    try {
      const civicRes = await obsDb.prepare(
        `SELECT c.visit_id AS observation_id, p.place_id AS place_id
           FROM civic_observation_contexts c
           JOIN places p ON p.place_id = c.field_id
          WHERE c.visit_id IN (${placeholders})
            AND p.valid_to IS NULL
            AND p.superseded_by_place_id IS NULL`,
      ).bind(...chunk).all<{ observation_id: string; place_id: string }>();
      for (const row of civicRes.results ?? []) {
        if (row.observation_id && isValidPlaceId(row.place_id)) {
          ensure(row.observation_id).civicPlaceIds.push(row.place_id.trim());
        }
      }
    } catch {
      try {
        const civicFallback = await obsDb.prepare(
          `SELECT c.visit_id AS observation_id, p.place_id AS place_id
             FROM civic_observation_contexts c
             JOIN places p ON p.place_id = c.field_id
            WHERE c.visit_id IN (${placeholders})`,
        ).bind(...chunk).all<{ observation_id: string; place_id: string }>();
        for (const row of civicFallback.results ?? []) {
          if (row.observation_id && isValidPlaceId(row.place_id)) {
            ensure(row.observation_id).civicPlaceIds.push(row.place_id.trim());
          }
        }
      } catch {
      }
    }

    try {
      const memRes = await obsDb.prepare(
        `SELECT m.record_id AS observation_id, p.place_id AS place_id
           FROM record_place_memberships m
           JOIN places p ON p.place_id = m.place_id
          WHERE m.record_id IN (${placeholders})
            AND m.membership_state = 'confirmed'
            AND m.is_primary = 1
            AND m.removed_at IS NULL
            AND p.valid_to IS NULL
            AND p.superseded_by_place_id IS NULL`,
      ).bind(...chunk).all<{ observation_id: string; place_id: string }>();
      for (const row of memRes.results ?? []) {
        if (row.observation_id && isValidPlaceId(row.place_id)) {
          ensure(row.observation_id).membershipPlaceIds.push(row.place_id.trim());
        }
      }
    } catch {
    }
  }

  return map;
}

export async function resolveDeterministicObservationPlaceIds(
  obsDb: Env["OBS_DB"],
  observationIds: readonly string[],
): Promise<Map<string, string>> {
  const evidence = await loadDeterministicObservationPlaceEvidence(obsDb, observationIds);
  const resolved = new Map<string, string>();
  for (const [obsId, ev] of evidence.entries()) {
    const combined = [...new Set([...ev.civicPlaceIds, ...ev.membershipPlaceIds].filter(isValidPlaceId))];
    if (combined.length === 1) resolved.set(obsId, combined[0]!);
  }
  return resolved;
}

export async function backfillObservationPublicationPlaceIds(
  env: Pick<Env, "CORE_DB" | "OBS_DB">,
  options: { limit?: number; dryRun?: boolean; nowMs?: number } = {},
): Promise<{
  summary: PlaceBackfillSummary;
  updated: number;
  decisions: PlaceBackfillDecision[];
  sql: string;
}> {
  const limit = Math.max(1, Math.min(5000, Math.floor(options.limit ?? 500)));
  const nowMs = options.nowMs ?? Date.now();
  const rowsRes = await env.CORE_DB.prepare(`${CORE_NULL_PLACE_PUBLICATIONS_SQL} LIMIT ?1`)
    .bind(limit)
    .all<PublicationNullPlaceRow>();
  const rows = rowsRes.results ?? [];
  if (rows.length === 0) {
    return {
      summary: { scanned: 0, filled: 0, skippedAmbiguous: 0, skippedUnresolved: 0 },
      updated: 0,
      decisions: [],
      sql: "",
    };
  }

  const evidence = await loadDeterministicObservationPlaceEvidence(
    env.OBS_DB,
    rows.map((r) => r.observation_id),
  );
  const { decisions, summary } = decideObservationPublicationPlaceBackfill(rows, evidence);
  const sql = buildObservationPublicationPlaceBackfillSql(decisions, nowMs);

  let updated = 0;
  if (!options.dryRun) {
    for (const d of decisions) {
      if (d.action !== "fill" || !d.placeId) continue;
      const res = await env.CORE_DB.prepare(
        `UPDATE zukan_observation_publications
            SET place_id = ?1, updated_at = ?2
          WHERE user_id = ?3 AND observation_id = ?4 AND place_id IS NULL`,
      ).bind(d.placeId, Math.floor(nowMs), d.userId, d.observationId).run();
      const changes = Number((res as { meta?: { changes?: number } } | null)?.meta?.changes ?? 1);
      if (changes > 0) updated += changes;
    }
  }

  return { summary, updated, decisions, sql };
}
