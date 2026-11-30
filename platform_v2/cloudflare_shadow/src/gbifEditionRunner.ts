import type { Env, R2Bucket, ScheduledController } from "./core/env";
import { gbifDbFromD1, isMissingSchema, type GbifD1Like, type GbifDb } from "./gbifDb";
import { buildGbifEdition, loadActiveSensitiveList, recordEdition, zipStore } from "./gbifDwcaExport";

export type GbifEditionBuildRunResult = {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  source: "cron" | "manual";
  editionId: string | null;
  builtAtIso: string | null;
  ruleVersion: string | null;
  sensitiveListVersion: string | null;
  candidateCount: number;
  occurrenceCount: number;
  mediaCount: number;
  heldCount: number;
  heldByReason: Record<string, number>;
  withdrawnCount: number;
  r2ArchiveKey: string;
  r2SummaryKey: string;
  archiveDigest: string | null;
};

export function shouldRunMonthlyGbifEditionSchedule(scheduledTime: number): boolean {
  const scheduledAt = new Date(scheduledTime);
  return scheduledAt.getUTCDate() === 1 && scheduledAt.getUTCHours() === 1 && scheduledAt.getUTCMinutes() < 5;
}

function monthStartIso(nowMs: number): string {
  const d = new Date(nowMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01T00:00:00.000Z`;
}

function emptyResult(source: "cron" | "manual", reason: string, editionId: string | null = null): GbifEditionBuildRunResult {
  return {
    ok: true,
    skipped: true,
    reason,
    source,
    editionId,
    builtAtIso: null,
    ruleVersion: null,
    sensitiveListVersion: null,
    candidateCount: 0,
    occurrenceCount: 0,
    mediaCount: 0,
    heldCount: 0,
    heldByReason: {},
    withdrawnCount: 0,
    r2ArchiveKey: "",
    r2SummaryKey: "",
    archiveDigest: null,
  };
}

async function alreadyBuiltThisMonth(db: GbifDb, nowMs: number): Promise<string | null> {
  const rows = await db.query(
    "SELECT edition_id FROM gbif_editions WHERE status = 'built' AND built_at >= ? LIMIT 1",
    [monthStartIso(nowMs)],
  );
  return rows[0]?.edition_id ? String(rows[0].edition_id) : null;
}

export async function runMonthlyGbifEditionBuild(
  env: { OBS_DB: GbifD1Like; ASSET_BUCKET?: Pick<R2Bucket, "put"> },
  options: { nowMs?: number; source?: "cron" | "manual"; force?: boolean } = {},
): Promise<GbifEditionBuildRunResult> {
  const source = options.source ?? "manual";
  const nowMs = options.nowMs ?? Date.now();
  const db = gbifDbFromD1(env.OBS_DB);

  try {
    if (source === "cron" && !options.force) {
      const existing = await alreadyBuiltThisMonth(db, nowMs);
      if (existing) return emptyResult(source, "already_built_this_month", existing);
    }

    const sensitive = await loadActiveSensitiveList(db);
    const build = await buildGbifEdition({ db, nowMs, sensitive });
    const heldByReason: Record<string, number> = {};
    for (const row of build.held) {
      heldByReason[row.reason] = (heldByReason[row.reason] ?? 0) + 1;
    }

    const r2ArchiveKey = `private/gbif-editions/${build.editionId}/dwca.zip`;
    const r2SummaryKey = `private/gbif-editions/${build.editionId}/summary.json`;
    const zipBytes = zipStore(build.files);
    const zipBuffer = zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) as ArrayBuffer;

    if (!env.ASSET_BUCKET) throw new Error("asset_bucket_unavailable");
    await env.ASSET_BUCKET.put(r2ArchiveKey, zipBuffer, {
      httpMetadata: { contentType: "application/zip", cacheControl: "private, no-store" },
    });

    const recorded = await recordEdition(db, build);
    const summaryPayload = {
      editionId: build.editionId,
      builtAtIso: build.builtAtIso,
      ruleVersion: build.ruleVersion,
      sensitiveListVersion: build.sensitiveListVersion,
      candidateCount: build.candidateCount,
      occurrenceCount: build.rows.length,
      mediaCount: build.mediaRows.length,
      heldCount: build.held.length,
      heldByReason,
      withdrawnCount: recorded.withdrawnOccurrenceIds.length,
      archiveDigest: build.archiveDigest,
      r2ArchiveKey,
    };
    await env.ASSET_BUCKET.put(r2SummaryKey, JSON.stringify(summaryPayload), {
      httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
    });

    return {
      ok: true,
      skipped: false,
      source,
      editionId: build.editionId,
      builtAtIso: build.builtAtIso,
      ruleVersion: build.ruleVersion,
      sensitiveListVersion: build.sensitiveListVersion,
      candidateCount: build.candidateCount,
      occurrenceCount: build.rows.length,
      mediaCount: build.mediaRows.length,
      heldCount: build.held.length,
      heldByReason,
      withdrawnCount: recorded.withdrawnOccurrenceIds.length,
      r2ArchiveKey,
      r2SummaryKey,
      archiveDigest: build.archiveDigest,
    };
  } catch (error) {
    if (source === "cron" && isMissingSchema(error)) {
      return emptyResult(source, "schema_unavailable");
    }
    throw error;
  }
}

export async function runScheduledMonthlyGbifEdition(env: Env, controller: ScheduledController): Promise<void> {
  if (!shouldRunMonthlyGbifEditionSchedule(controller.scheduledTime ?? Date.now())) return;
  try {
    await runMonthlyGbifEditionBuild(env, {
      nowMs: controller.scheduledTime ?? Date.now(),
      source: "cron",
    });
  } catch (error) {
    console.error("gbif_monthly_edition_scheduled_failed", error);
  }
}
