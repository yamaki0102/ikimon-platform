import type { ScheduledController } from "../core/env";
import { runCanonicalize } from "./canonicalize";
import { runCanonicalizeJobs } from "./canonicalizeJobs";
import { extractCsv } from "./extractCsv";
import { HAMAMATSU_ODPF_EXTRACT_V } from "./extractHamamatsuOdpf";
import { extractJsonLd } from "./extractJsonLd";
import { extractRss } from "./extractRss";
import { fetchSource, type FetchImpl, type FetchOutcome } from "./fetchSource";
import { enrichJobDetails, enrichStoredJobDetails } from "./detailEnrich";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { ingestFacts, touchSourceRecords } from "./ingest";
import type { ExternalAggregationEnv, ExtractedFact, ExtSourceRow } from "./types";

export const MAX_SOURCES_PER_TICK = 2;
export const MAX_FACILITY_SOURCES_PER_TICK = 18;
export const CANONICALIZE_LIMIT = 500;
export const MIN_REFETCH_MS = 6 * 60 * 60 * 1000;
export const FACILITY_MIN_REFETCH_MS = 24 * 60 * 60 * 1000;

export interface TickDeps {
  fetchImpl?: FetchImpl;
  now?: number;
}

async function extract(source: ExtSourceRow, out: FetchOutcome, fetchedAt: string, fetchImpl: FetchImpl): Promise<ExtractedFact[]> {
  const adapter = SOURCE_ADAPTERS[source.source_id];
  if (adapter) return adapter.extract(out.body, source.source_id, fetchedAt, fetchImpl);
  const { body, contentType } = out;
  const path = new URL(source.listing_url).pathname.toLowerCase();
  if (source.method === "rss" || /xml|rss|atom/i.test(contentType) || /^\s*<\?xml|^\s*<rss|^\s*<feed/i.test(body)) {
    return extractRss(body, source.source_id, source.listing_url, fetchedAt);
  }
  if (/csv/i.test(contentType) || path.endsWith(".csv")) return extractCsv(body, source.source_id, source.listing_url, fetchedAt);
  return extractJsonLd(body, source.source_id, source.listing_url, fetchedAt);
}

export async function runExternalAggregationTick(env: ExternalAggregationEnv, _controller?: ScheduledController, deps: TickDeps = {}): Promise<void> {
  if (env.EXTERNAL_FETCH_ENABLED !== "on") return;
  try {
    const nowMs = deps.now ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cutoff = new Date(nowMs - MIN_REFETCH_MS).toISOString();
    const facilityCutoff = new Date(nowMs - FACILITY_MIN_REFETCH_MS).toISOString();
    const dayCutoff = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
    const weekCutoff = new Date(nowMs - 168 * 60 * 60 * 1000).toISOString();
    const fetchImpl: FetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    const adapterIds = Object.keys(SOURCE_ADAPTERS).map((id) => `'${id.replace(/'/g, "''")}'`).join(",");
    const staleExpr = adapterIds
      ? `s.source_id IN (${adapterIds}) AND EXISTS (SELECT 1 FROM ext_source_records r WHERE r.source_id=s.source_id AND r.kind='event' AND r.gone_at IS NULL AND json_valid(r.raw_json) AND COALESCE(json_extract(r.raw_json,'$.extract_v'),0)<${HAMAMATSU_ODPF_EXTRACT_V})`
      : "0";
    const due: Array<ExtSourceRow & { force_refresh?: number }> = [];
    for (const cadence of [
      { class: "standard", cutoff, limit: MAX_SOURCES_PER_TICK },
      { class: "facility", cutoff: facilityCutoff, limit: MAX_FACILITY_SOURCES_PER_TICK },
    ]) {
      due.push(...(await env.OBS_DB.prepare(
        `SELECT s.source_id,s.listing_url,s.method,f.etag,f.last_modified,(${staleExpr}) AS force_refresh FROM ext_sources s
         LEFT JOIN ext_fetch_state f ON f.source_id=s.source_id
         WHERE s.enabled=1 AND s.terms_status IN ('allowed','conditional') AND (CASE WHEN s.cadence_class='facility' THEN 'facility' ELSE 'standard' END)=?
           AND (f.last_fetched_at IS NULL OR datetime(f.last_fetched_at)<=datetime(CASE WHEN COALESCE(f.consecutive_errors,0)<=2 THEN ? WHEN COALESCE(f.consecutive_errors,0)<=5 THEN ? ELSE ? END) OR (${staleExpr}))
         ORDER BY (${staleExpr}) DESC, f.last_fetched_at IS NOT NULL, f.last_fetched_at, s.source_id LIMIT ?`,
      ).bind(cadence.class, cadence.cutoff, dayCutoff, weekCutoff, cadence.limit).all<ExtSourceRow & { force_refresh?: number }>()).results);
    }
    for (const source of due) {
      let status = "error";
      let etag: string | null = source.etag;
      let lastModified: string | null = source.last_modified;
      try {
        const adapter = SOURCE_ADAPTERS[source.source_id];
        const reqSource: ExtSourceRow = {
          ...source,
          ...(adapter ? { listing_url: adapter.url } : {}),
          ...(source.force_refresh ? { etag: null, last_modified: null } : {}),
        };
        const out = await fetchSource(reqSource, fetchImpl);
        status = out.status === "ok" ? "ok" : out.status === "not_modified" ? "not_modified" : out.status === "robots_blocked" ? "robots_blocked" : `error:${out.httpStatus ?? "network"}`;
        if (out.status === "ok") {
          etag = out.etag;
          lastModified = out.lastModified;
          const extracted = await extract(source, out, nowIso, fetchImpl);
          const facts = await enrichJobDetails(env.OBS_DB, reqSource, extracted, fetchImpl, nowIso);
          await ingestFacts(env.OBS_DB, source.source_id, facts, nowIso);
        } else if (out.status === "not_modified") {
          await touchSourceRecords(env.OBS_DB, source.source_id, nowIso);
          const caughtUp = await enrichStoredJobDetails(env.OBS_DB, reqSource, fetchImpl, nowIso).catch(() => []);
          if (caughtUp.length) await ingestFacts(env.OBS_DB, source.source_id, caughtUp, nowIso);
        }
      } catch {
        status = "error:exception";
      }
      const succeeded = status === "ok" || status === "not_modified" ? nowIso : null;
      await env.OBS_DB.prepare(
        `INSERT INTO ext_fetch_state (source_id,last_fetched_at,etag,last_modified,last_status,last_success_at,consecutive_errors) VALUES (?,?,?,?,?,?,CASE WHEN ? LIKE 'error%' OR ?='robots_blocked' THEN 1 ELSE 0 END)
         ON CONFLICT(source_id) DO UPDATE SET last_fetched_at=excluded.last_fetched_at,etag=excluded.etag,last_modified=excluded.last_modified,last_status=excluded.last_status,last_success_at=COALESCE(excluded.last_success_at,ext_fetch_state.last_success_at),consecutive_errors=CASE WHEN excluded.last_status LIKE 'error%' OR excluded.last_status='robots_blocked' THEN ext_fetch_state.consecutive_errors+1 ELSE 0 END`,
      ).bind(source.source_id, nowIso, etag, lastModified, status, succeeded, status, status).run();
    }
    await runCanonicalize(env.OBS_DB, nowMs, CANONICALIZE_LIMIT);
    await runCanonicalizeJobs(env.OBS_DB, nowMs, CANONICALIZE_LIMIT).catch(() => undefined);
  } catch {
    console.warn("external_aggregation_tick_pending");
  }
}
