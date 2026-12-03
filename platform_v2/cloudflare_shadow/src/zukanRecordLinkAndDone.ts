import type { Env } from "./core/env";
import { assertSameOriginRequest } from "./core/http";
import type { LinkEventCandidate, LinkLedgerRecord } from "./zukanLinkFlow";
import { isValidPlaceId, resolveDeterministicObservationPlaceIds } from "./zukanObservationPublicationPlaceBackfill";
import {
  ZUKAN_OBSERVATION_PUBLICATIONS_CREATE_SQL,
  buildUserBundleKey,
  canonicalLinkLedgerKey,
  groupAnchorObservationId,
  resolveUserLibraryGroup,
  type TopLibraryGroup,
} from "./zukanTopPage";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type RecordLinkTarget = "mine_only" | "place_zukan" | "event";

const ALLOWED_LINK_TARGETS = new Set<RecordLinkTarget>(["mine_only", "place_zukan", "event"]);

export type ApplyRecordLinkTargetsOptions = {
  userId: string;
  observationId: string;
  observedAt: string | null;
  targets: readonly RecordLinkTarget[];
  explicitPlaceId?: string | null;
  legacyGroupKey?: string | null;
  eventCode?: string | null;
  eventSessionId?: string | null;
  allowPlacePublication: boolean;
  placeBlockedReason?: string | null;
  writeMineOnlyPublicationRow: boolean;
  nowMs?: number;
};

export type ApplyRecordLinkTargetsResult = {
  requestedTargets: RecordLinkTarget[];
  targets: RecordLinkTarget[];
  published: boolean;
  placeId: string | null;
  eventLinked: boolean;
  eventCode: string | null;
  eventLedgerKey: string | null;
  skippedTargets: Partial<Record<RecordLinkTarget, string>>;
};

export function normalizeRecordLinkTargets(raw: unknown): RecordLinkTarget[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((t): t is RecordLinkTarget => typeof t === "string" && ALLOWED_LINK_TARGETS.has(t as RecordLinkTarget)))];
}

export function normalizeExplicitPlaceId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidPlaceId(trimmed) ? trimmed.slice(0, 128) : null;
}

export async function upsertObservationPublicationRow(
  coreDb: Env["CORE_DB"],
  input: {
    userId: string;
    observationId: string;
    placeId: string | null;
    legacyGroupKey: string | null;
    published: 0 | 1;
    updatedAt?: number;
    ensureTable?: boolean;
  }
): Promise<void> {
  const updatedAt = input.updatedAt ?? Date.now();
  if (input.ensureTable !== false) {
    await coreDb.prepare(ZUKAN_OBSERVATION_PUBLICATIONS_CREATE_SQL).run().catch(() => undefined);
  }
  await coreDb
    .prepare(
      `INSERT INTO zukan_observation_publications (user_id, observation_id, place_id, legacy_group_key, published, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(user_id, observation_id) DO UPDATE SET
         place_id = COALESCE(excluded.place_id, zukan_observation_publications.place_id),
         legacy_group_key = COALESCE(excluded.legacy_group_key, zukan_observation_publications.legacy_group_key),
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(input.userId, input.observationId, input.placeId, input.legacyGroupKey, input.published, updatedAt)
    .run();
}

async function resolveObservationPlaceContext(
  env: Env,
  userId: string,
  observationId: string,
  explicitPlaceId: string | null
): Promise<{ placeId: string | null; group: TopLibraryGroup | null }> {
  const group = await resolveUserLibraryGroup(env, userId, {
    observationId,
    placeId: explicitPlaceId,
  }).catch(() => null);
  if (explicitPlaceId) {
    return { placeId: explicitPlaceId, group };
  }
  if (group?.placeId && isValidPlaceId(group.placeId)) {
    return { placeId: group.placeId, group };
  }
  const deterministic = await resolveDeterministicObservationPlaceIds(env.OBS_DB, [observationId]).catch(
    () => new Map<string, string>()
  );
  const resolved = deterministic.get(observationId) ?? null;
  return { placeId: resolved && isValidPlaceId(resolved) ? resolved : null, group };
}

async function findEventCandidateForObservation(
  env: Env,
  userId: string,
  options: {
    observedAt?: string | null;
    eventCode?: string | null;
    eventSessionId?: string | null;
  }
): Promise<LinkEventCandidate | null> {
  const eventSessionId = typeof options.eventSessionId === "string" ? options.eventSessionId.trim() : "";
  const eventCode = typeof options.eventCode === "string" ? options.eventCode.trim() : "";
  if (eventSessionId || eventCode) {
    try {
      let row: { code: string | null; title: string | null } | null = null;
      if (eventSessionId && eventCode) {
        row = await env.OBS_DB.prepare(
          `SELECT s.event_code AS code, s.title AS title
             FROM observation_event_sessions s
            WHERE s.session_id = ?1
              AND UPPER(s.event_code) = UPPER(?2)
              AND (s.organizer_user_id = ?3
                   OR EXISTS (SELECT 1 FROM observation_event_participants p WHERE p.session_id = s.session_id AND p.user_id = ?3))
            LIMIT 1`
        ).bind(eventSessionId, eventCode, userId).first<{ code: string | null; title: string | null }>();
      } else if (eventSessionId) {
        row = await env.OBS_DB.prepare(
          `SELECT s.event_code AS code, s.title AS title
             FROM observation_event_sessions s
            WHERE s.session_id = ?1
              AND (s.organizer_user_id = ?2
                   OR EXISTS (SELECT 1 FROM observation_event_participants p WHERE p.session_id = s.session_id AND p.user_id = ?2))
            LIMIT 1`
        ).bind(eventSessionId, userId).first<{ code: string | null; title: string | null }>();
      } else {
        row = await env.OBS_DB.prepare(
          `SELECT s.event_code AS code, s.title AS title
             FROM observation_event_sessions s
            WHERE UPPER(s.event_code) = UPPER(?1)
              AND (s.organizer_user_id = ?2
                   OR EXISTS (SELECT 1 FROM observation_event_participants p WHERE p.session_id = s.session_id AND p.user_id = ?2))
            ORDER BY s.started_at DESC
            LIMIT 1`
        ).bind(eventCode, userId).first<{ code: string | null; title: string | null }>();
      }
      if (row?.code && row.title) return { code: row.code, title: row.title };
    } catch {
    }
    return null;
  }
  const day = typeof options.observedAt === "string" ? options.observedAt.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  try {
    const row = await env.OBS_DB.prepare(
      `SELECT s.event_code AS code, s.title AS title
         FROM observation_event_sessions s
        WHERE substr(s.started_at, 1, 10) <= ?1
          AND substr(COALESCE(s.ended_at, s.started_at), 1, 10) >= ?1
          AND (s.organizer_user_id = ?2
               OR EXISTS (SELECT 1 FROM observation_event_participants p WHERE p.session_id = s.session_id AND p.user_id = ?2))
        ORDER BY s.started_at DESC
        LIMIT 1`
    ).bind(day, userId).first<{ code: string | null; title: string | null }>();
    if (row?.code && row.title) return { code: row.code, title: row.title };
  } catch {
  }
  return null;
}

export async function applyRecordLinkTargets(
  env: Env,
  options: ApplyRecordLinkTargetsOptions
): Promise<ApplyRecordLinkTargetsResult> {
  const nowMs = options.nowMs ?? Date.now();
  const requestedTargets = [...new Set(options.targets)];
  const wantsMineOnly = requestedTargets.includes("mine_only");
  const wantsPlaceZukan = requestedTargets.includes("place_zukan");
  const wantsEvent = requestedTargets.includes("event");

  const appliedTargets: RecordLinkTarget[] = [];
  const skippedTargets: Partial<Record<RecordLinkTarget, string>> = {};

  if (wantsMineOnly) {
    appliedTargets.push("mine_only");
  }

  let resolvedPlaceId: string | null = normalizeExplicitPlaceId(options.explicitPlaceId);
  let resolvedGroup: TopLibraryGroup | null = null;

  if (wantsPlaceZukan || wantsEvent) {
    const placeContext = await resolveObservationPlaceContext(
      env,
      options.userId,
      options.observationId,
      resolvedPlaceId
    );
    resolvedPlaceId = placeContext.placeId;
    resolvedGroup = placeContext.group;
  }

  let published = false;
  if (wantsPlaceZukan) {
    if (!options.allowPlacePublication) {
      skippedTargets.place_zukan = options.placeBlockedReason ?? "safety_gate_held";
    } else if (!resolvedPlaceId) {
      skippedTargets.place_zukan = "place_not_resolved";
    } else {
      await upsertObservationPublicationRow(env.CORE_DB, {
        userId: options.userId,
        observationId: options.observationId,
        placeId: resolvedPlaceId,
        legacyGroupKey: resolvedGroup?.groupKey ?? options.legacyGroupKey ?? null,
        published: 1,
        updatedAt: nowMs,
      });
      published = true;
      appliedTargets.push("place_zukan");
    }
  } else if (wantsMineOnly && options.writeMineOnlyPublicationRow) {
    await upsertObservationPublicationRow(env.CORE_DB, {
      userId: options.userId,
      observationId: options.observationId,
      placeId: resolvedPlaceId,
      legacyGroupKey: options.legacyGroupKey ?? null,
      published: 0,
      updatedAt: nowMs,
    });
  }

  let eventLinked = false;
  let eventCode: string | null = null;
  let eventLedgerKey: string | null = null;

  if (wantsEvent) {
    const candidate = await findEventCandidateForObservation(env, options.userId, {
      observedAt: options.observedAt,
      eventCode: options.eventCode,
      eventSessionId: options.eventSessionId,
    });
    if (!candidate) {
      skippedTargets.event = "event_candidate_not_found";
    } else if (!env.ASSET_BUCKET || typeof env.ASSET_BUCKET.put !== "function") {
      skippedTargets.event = "event_ledger_unavailable";
    } else {
      const dateDayRaw = typeof options.observedAt === "string" ? options.observedAt.slice(0, 10) : "";
      const dateDay = /^\d{4}-\d{2}-\d{2}$/.test(dateDayRaw)
        ? dateDayRaw
        : new Date(nowMs).toISOString().slice(0, 10);
      const ledgerGroup: Pick<TopLibraryGroup, "groupKey" | "placeId" | "photos"> = {
        groupKey:
          resolvedGroup?.groupKey ??
          buildUserBundleKey({
            userId: options.userId,
            dateDay,
            placeId: resolvedPlaceId,
            anchorObservationId: options.observationId,
          }),
        placeId: resolvedPlaceId,
        photos: [
          {
            observationId: options.observationId,
            photoUrl: null,
            title: "",
            observedAt: options.observedAt ?? new Date(nowMs).toISOString(),
          },
        ],
      };
      const key = canonicalLinkLedgerKey(options.userId, ledgerGroup);
      const record: LinkLedgerRecord = {
        groupKey: ledgerGroup.groupKey,
        placeId: resolvedPlaceId,
        anchorObservationId: groupAnchorObservationId(ledgerGroup) ?? options.observationId,
        target: "event",
        targetLabel: `${candidate.title} のアルバム`,
        targetRef: candidate.code,
        visibility: "named",
        photoCount: 1,
        observationIds: [options.observationId],
        linkedAt: new Date(nowMs).toISOString(),
      };
      await env.ASSET_BUCKET.put(key, JSON.stringify(record), {
        httpMetadata: { contentType: "application/json; charset=utf-8" },
      });
      eventLinked = true;
      eventCode = candidate.code;
      eventLedgerKey = key;
      appliedTargets.push("event");
    }
  }

  return {
    requestedTargets,
    targets: appliedTargets,
    published,
    placeId: resolvedPlaceId,
    eventLinked,
    eventCode,
    eventLedgerKey,
    skippedTargets,
  };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export const ZUKAN_RECORD_LINK_DONE_STYLES = `
  .zt-link-targets{display:grid;gap:0;margin:0 0 12px;padding:4px 14px;border:1px solid var(--line);border-radius:16px;background:#fff;min-width:0}
  .zt-link-targets-title{margin:0;padding:0 4px;font-size:16px;font-weight:700}
  .zt-link-option{display:flex;align-items:center;gap:14px;min-height:56px;padding:10px 0;border:0;border-bottom:1px solid var(--line);background:transparent;cursor:pointer;font-weight:700;font-size:16px}
  .zt-link-option:last-of-type{border-bottom:0}
  .zt-link-option input{width:24px;height:24px;accent-color:var(--teal)}
  .zt-done-card{display:grid;gap:12px;margin-top:12px;padding:0;border:0;background:transparent}
  .zt-done-card[hidden]{display:none}
  .zt-done-card a,.zt-done-card a:visited{min-height:44px}
  @media (prefers-reduced-motion:reduce){
    .zt-link-targets,.zt-link-targets *,.zt-done-card,.zt-done-card *{transition:none!important;animation:none!important}
  }
`;

export function renderRecordLinkSelectorHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  hasEventContext: boolean;
}): string {
  const isEn = options.lang === "en";
  return `<fieldset class="zt-link-targets" data-record-link-targets="c7">
    <legend class="zt-link-targets-title">${isEn ? "Where to link this record" : "この記録をつなぐ先"}</legend>
    <label class="zt-link-option">
      <input type="checkbox" name="linkTarget" value="mine_only" checked>
      <span>${isEn ? "Keep in my library (private)" : "自分だけの記録に残す"}</span>
    </label>
    <label class="zt-link-option">
      <input type="checkbox" name="linkTarget" value="place_zukan">
      <span>${isEn ? "Link to this place's field guide" : "この場所の図鑑にもつなぐ"}</span>
    </label>
    ${
      options.hasEventContext
        ? `<label class="zt-link-option">
      <input type="checkbox" name="linkTarget" value="event" checked>
      <span>${isEn ? "Share with this event's participants" : "参加中の観察会のみんなにも見せる"}</span>
    </label>`
        : ""
    }
  </fieldset>`;
}

export function renderRecordDoneCardHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  prefix: string;
}): string {
  const isEn = options.lang === "en";
  return `<div id="record-saved-links" class="cf-record-saved-links zt-done-card" data-record-saved-links hidden aria-label="${escapeHtml(
    isEn ? "Saved record actions" : "保存後の移動先"
  )}">
    <a href="${escapeHtml(`${options.prefix}/record`)}" class="zt-done-again">${isEn ? "Record another" : "続けて記録する"}</a>
  </div>`;
}

export async function handleSaveRecordLinks(
  request: Request,
  userId: string,
  env: Env
): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;

  const payload = await request.json().catch(() => null) as {
    observationId?: unknown;
    targets?: unknown;
    placeId?: unknown;
    eventCode?: unknown;
    eventSessionId?: unknown;
  } | null;

  const observationId = typeof payload?.observationId === "string" ? payload.observationId.trim() : "";
  if (!observationId || observationId.length > 128) {
    return jsonResponse({ ok: false, error: "invalid_observation_id" }, 400);
  }

  const parsedTargets = normalizeRecordLinkTargets(payload?.targets);
  const requestedTargets: RecordLinkTarget[] = parsedTargets.length > 0 ? parsedTargets : ["mine_only"];
  const explicitPlaceId = normalizeExplicitPlaceId(payload?.placeId);

  let obs: { owner_user_id: string; observed_at?: string | null } | null = null;
  try {
    obs = await env.OBS_DB
      .prepare("SELECT owner_user_id, observed_at FROM observations WHERE observation_id = ?")
      .bind(observationId)
      .first<{ owner_user_id: string; observed_at?: string | null }>();
  } catch {
    obs = await env.OBS_DB
      .prepare("SELECT owner_user_id FROM observations WHERE observation_id = ?")
      .bind(observationId)
      .first<{ owner_user_id: string }>();
  }

  if (!obs) {
    return jsonResponse({ ok: false, error: "observation_not_found" }, 404);
  }
  if (obs.owner_user_id !== userId) {
    return jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const result = await applyRecordLinkTargets(env, {
    userId,
    observationId,
    observedAt: typeof obs.observed_at === "string" ? obs.observed_at : null,
    targets: requestedTargets,
    explicitPlaceId,
    eventCode: typeof payload?.eventCode === "string" ? payload.eventCode : null,
    eventSessionId: typeof payload?.eventSessionId === "string" ? payload.eventSessionId : null,
    allowPlacePublication: true,
    writeMineOnlyPublicationRow: true,
  });

  return jsonResponse(
    {
      ok: true,
      observationId,
      ...result,
    },
    200
  );
}
