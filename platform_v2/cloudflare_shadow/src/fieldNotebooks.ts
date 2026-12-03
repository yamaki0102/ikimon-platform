import type { D1PreparedStatement, Env } from "./core/env";
import { json, newId } from "./core/http";
import { isMunicipalWalkMapAdminRole, type SessionSnapshot } from "./core/shared";
import { containsDiscoveryPersonalInformation } from "./eventDiscoveryPrivacy";
import { nameKeyOf } from "./gbifTaxonMatch";
import {
  evaluatePublicSafetyGate,
  loadActiveSensitiveListVersion,
  type PublicSafetySpeciesTier,
} from "./publicSafetyGate";

type ObsDb = Env["OBS_DB"];
type CoreDb = Env["CORE_DB"];

export type NotebookLang = "ja" | "en" | "es" | "pt-br";
export type NotebookDatePrecision = "day" | "month" | "year";
export type NotebookIntakeChannel = "manual_form" | "scan_upload" | "json_api" | "paper_archive_migration";
export type NotebookPublicationState = "draft" | "published" | "withdrawn";
export type NotebookVisibilityScope = "private" | "event_participants" | "public";
export type NotebookPiiCheckStatus = "pending" | "clear" | "flagged";
export type NotebookSensitiveSpeciesTier = "unknown" | "none" | "fine" | "coarse" | "withhold";
export type NotebookSafetyGateStatus = "pending" | "pass" | "restrict_event_only" | "hold";
export type NotebookAuditAction =
  | "create"
  | "edit"
  | "attach_page"
  | "remove_page"
  | "verify_image_privacy"
  | "publish"
  | "unpublish"
  | "withdraw"
  | "safety_downgrade";

export type NotebookSessionLike =
  | (Pick<SessionSnapshot, "userId" | "banned"> & Partial<Pick<SessionSnapshot, "displayName" | "roleName" | "rankLabel">>)
  | null;

export type NotebookProvenanceInput = {
  observedDate: string;
  datePrecision?: NotebookDatePrecision | null;
  notebookTitle: string;
  notebookPageRef?: string | null;
  recorderLabel?: string | null;
  sourceProvenanceText?: string | null;
};

export type NotebookPiiResult = {
  status: "clear" | "flagged";
  flaggedFields: string[];
};

export type NotebookSafetyGateResult = {
  tier: NotebookSensitiveSpeciesTier;
  listVersion: string | null;
  status: NotebookSafetyGateStatus;
  reason: string | null;
};

export type FieldNotebookEntryView = {
  entryId: string;
  ownerUserId: string;
  eventSessionId: string | null;
  placeId: string | null;
  placeNameSnapshot: string;
  observedDate: string;
  datePrecision: NotebookDatePrecision;
  observedYear: number;
  observedTimeLabel: string;
  visitHintKey: string | null;
  notebookTitle: string;
  notebookPageRef: string;
  sourceRecordedOn: string;
  recorderLabel: string;
  sourceProvenanceText: string;
  provenanceLine: string;
  intakeChannel: NotebookIntakeChannel;
  bodyText: string;
  weatherNote: string;
  speciesList: string[];
  participantCount: number | null;
  publicationState: NotebookPublicationState;
  visibilityScope: NotebookVisibilityScope;
  publishedAt: string | null;
  publishedByUserId: string | null;
  withdrawnAt: string | null;
  piiCheckStatus: NotebookPiiCheckStatus;
  sensitiveSpeciesTier: NotebookSensitiveSpeciesTier;
  sensitiveSpeciesListVersion: string | null;
  sensitiveSpeciesFlag: boolean;
  safetyGateStatus: NotebookSafetyGateStatus;
  safetyGateReason: string | null;
  lastCorrectedByUserId: string | null;
  lastCorrectedByLabel: string;
  correctionCount: number;
  createdAt: string;
  updatedAt: string;
};

type FieldNotebookEntryRow = {
  entry_id: string;
  owner_user_id: string;
  event_session_id: string | null;
  place_id: string | null;
  place_name_snapshot: string;
  observed_date: string;
  date_precision: NotebookDatePrecision;
  observed_year: number;
  observed_time_label: string;
  visit_hint_key: string | null;
  notebook_title: string;
  notebook_page_ref: string;
  source_recorded_on: string;
  recorder_label: string;
  source_provenance_text: string;
  intake_channel: NotebookIntakeChannel;
  body_text: string;
  weather_note: string;
  species_json: string;
  participant_count: number | null;
  raw_ocr_text: string | null;
  publication_state: NotebookPublicationState;
  visibility_scope: NotebookVisibilityScope;
  published_at: string | null;
  published_by_user_id: string | null;
  withdrawn_at: string | null;
  pii_check_status: NotebookPiiCheckStatus;
  sensitive_species_tier: NotebookSensitiveSpeciesTier;
  sensitive_species_list_version: string | null;
  sensitive_species_flag: number;
  safety_gate_status: NotebookSafetyGateStatus;
  safety_gate_reason: string | null;
  last_corrected_by_user_id: string | null;
  last_corrected_by_label: string;
  correction_count: number;
  created_at: string;
  updated_at: string;
};

type EventSessionRow = {
  session_id: string;
  title: string;
  organizer_user_id: string;
  field_id: string | null;
  started_at: string;
  ended_at: string | null;
};

type EventRoles = {
  isAdmin: boolean;
  isEventOrganizer: boolean;
  isAcceptedGuide: boolean;
  isAcceptedEventHost: boolean;
  isEventParticipant: boolean;
  isEventMember: boolean;
};

const NO_STORE = { "cache-control": "no-store" } as const;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MONTH_NAMES_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MAX_TITLE = 100;
const MAX_PAGE_REF = 40;
const MAX_RECORDER_LABEL = 40;
const MAX_PROVENANCE_TEXT = 200;
const MAX_RECORDED_ON = 80;
const MAX_TIME_LABEL = 40;
const MAX_PLACE_NAME = 120;
const MAX_WEATHER_NOTE = 120;
const MAX_VISIT_HINT_KEY = 120;
const MAX_BODY_TEXT = 10_000;
const MAX_RAW_OCR_TEXT = 20_000;
const MAX_SPECIES_ITEMS = 200;
const MAX_SPECIES_LENGTH = 100;
const MAX_PARTICIPANT_COUNT = 100_000;
const SPECIES_QUERY_CHUNK = 80;

const TIER_RANK: Record<PublicSafetySpeciesTier, number> = {
  none: 0,
  fine: 1,
  coarse: 2,
  withhold: 3,
};

const INTAKE_CHANNELS = new Set<NotebookIntakeChannel>([
  "manual_form",
  "scan_upload",
  "json_api",
  "paper_archive_migration",
]);

const ENTRY_SELECT_COLUMNS = `
  entry_id, owner_user_id, event_session_id, place_id, place_name_snapshot,
  observed_date, date_precision, observed_year, observed_time_label, visit_hint_key,
  notebook_title, notebook_page_ref, source_recorded_on, recorder_label, source_provenance_text, intake_channel,
  body_text, weather_note, species_json, participant_count, raw_ocr_text,
  publication_state, visibility_scope, published_at, published_by_user_id, withdrawn_at,
  pii_check_status, sensitive_species_tier, sensitive_species_list_version, sensitive_species_flag,
  safety_gate_status, safety_gate_reason,
  last_corrected_by_user_id, last_corrected_by_label, correction_count, created_at, updated_at
`;

function isMissingSchemaError(error: unknown): boolean {
  return error instanceof Error && /no such (?:table|column):/i.test(error.message);
}

function activeUserId(session: NotebookSessionLike): string | null {
  if (!session?.userId || session.banned) return null;
  return session.userId;
}

function unauthorized(session: NotebookSessionLike): Response {
  return session?.userId
    ? json({ ok: false, error: "account_unavailable" }, 403, NO_STORE)
    : json({ ok: false, error: "login_required" }, 401, NO_STORE);
}

function isGlobalAdmin(session: NotebookSessionLike): boolean {
  if (!session?.userId || session.banned) return false;
  return isMunicipalWalkMapAdminRole({
    tokenHash: "",
    userId: session.userId,
    displayName: session.displayName ?? "",
    roleName: session.roleName ?? "",
    rankLabel: session.rankLabel ?? null,
    banned: false,
    expiresAt: "",
  });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

function resolveLang(request?: Request): NotebookLang {
  if (!request) return "ja";
  const raw = new URL(request.url).searchParams.get("lang")?.trim().toLowerCase();
  if (raw === "en" || raw === "es" || raw === "pt-br" || raw === "ja") return raw;
  return "ja";
}

function cleanOptionalString(value: unknown, maxLen: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > maxLen) return null;
  return trimmed;
}

function cleanNullableId(value: unknown, maxLen = 128): string | null | "invalid" {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return "invalid";
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) return "invalid";
  return trimmed;
}

function parseDatePrecision(value: unknown): NotebookDatePrecision | null {
  if (value === undefined || value === null || value === "") return "day";
  if (value === "day" || value === "month" || value === "year") return value;
  return null;
}

function parseObservedDate(
  rawDate: unknown,
  precision: NotebookDatePrecision
): { observedDate: string; observedYear: number } | null {
  if (typeof rawDate !== "string") return null;
  const trimmed = rawDate.trim();
  let candidate = trimmed;
  if (precision === "year" && /^\d{4}$/.test(trimmed)) {
    candidate = `${trimmed}-01-01`;
  } else if (precision === "month" && /^\d{4}-\d{2}$/.test(trimmed)) {
    candidate = `${trimmed}-01`;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(candidate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1800 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  const yyyy = String(year).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  if (precision === "year") return { observedDate: `${yyyy}-01-01`, observedYear: year };
  if (precision === "month") return { observedDate: `${yyyy}-${mm}-01`, observedYear: year };
  return { observedDate: `${yyyy}-${mm}-${dd}`, observedYear: year };
}

function parseSpeciesList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  if (value.length > MAX_SPECIES_ITEMS) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_SPECIES_LENGTH) return null;
    out.push(trimmed);
  }
  return out;
}

function parseParticipantCount(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isInteger(value)) return "invalid";
  if (value < 0 || value > MAX_PARTICIPANT_COUNT) return "invalid";
  return value;
}

function parseSensitiveFlag(value: unknown): 0 | 1 | "invalid" {
  if (value === undefined || value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === 0 || value === 1) return value;
  return "invalid";
}

function parseIntakeChannel(value: unknown): NotebookIntakeChannel | null {
  if (value === undefined || value === null || value === "") return "manual_form";
  if (typeof value === "string" && INTAKE_CHANNELS.has(value as NotebookIntakeChannel)) {
    return value as NotebookIntakeChannel;
  }
  return null;
}

function parseSpeciesJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  } catch {
    return [];
  }
}

function jstDayKey(isoOrSqlDate: string | null | undefined): string | null {
  if (!isoOrSqlDate) return null;
  const ms = Date.parse(isoOrSqlDate.includes("T") ? isoOrSqlDate : `${isoOrSqlDate.replace(" ", "T")}Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function formatNotebookProvenance(
  entry: NotebookProvenanceInput,
  lang: NotebookLang = "ja"
): string {
  const precision: NotebookDatePrecision =
    entry.datePrecision === "month" || entry.datePrecision === "year" ? entry.datePrecision : "day";
  const rawDate = (entry.observedDate ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  let dateText = rawDate;
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (lang === "ja") {
      if (precision === "year") dateText = `${year}年`;
      else if (precision === "month") dateText = `${year}年${month}月`;
      else dateText = `${year}年${month}月${day}日`;
    } else {
      const monthName = MONTH_NAMES_EN[month - 1] ?? "";
      if (precision === "year") dateText = `${year}`;
      else if (precision === "month") dateText = monthName ? `${monthName} ${year}` : `${year}-${String(month).padStart(2, "0")}`;
      else dateText = monthName ? `${monthName} ${day}, ${year}` : rawDate;
    }
  }

  const title = (entry.notebookTitle ?? "").trim();
  const pageRef = (entry.notebookPageRef ?? "").trim();
  const recorder = (entry.recorderLabel ?? "").trim();
  const provenance = (entry.sourceProvenanceText ?? "").trim();

  if (lang === "ja") {
    const details: string[] = [];
    if (pageRef) details.push(pageRef);
    if (recorder) details.push(`記録：${recorder}`);
    const detailText = details.length > 0 ? `（${details.join("・")}）` : "";
    const base = `${dateText}「${title}」${detailText}より`;
    return provenance ? `${base} — ${provenance}` : base;
  }

  const details: string[] = [];
  if (pageRef) details.push(pageRef);
  if (recorder) details.push(`Recorded by ${recorder}`);
  const detailText = details.length > 0 ? ` (${details.join(", ")})` : "";
  const base = `From "${title}"${detailText}, ${dateText}`;
  return provenance ? `${base} — ${provenance}` : base;
}

export function evaluateNotebookPii(fields: {
  notebookTitle: string;
  notebookPageRef: string;
  sourceRecordedOn: string;
  recorderLabel: string;
  sourceProvenanceText: string;
  placeNameSnapshot: string;
  observedTimeLabel: string;
  weatherNote: string;
  bodyText: string;
  speciesList: readonly string[];
}): NotebookPiiResult {
  const flaggedFields: string[] = [];
  const checkText = (name: string, value: string) => {
    if (value && containsDiscoveryPersonalInformation(value)) {
      flaggedFields.push(name);
    }
  };
  checkText("notebookTitle", fields.notebookTitle);
  checkText("notebookPageRef", fields.notebookPageRef);
  checkText("sourceRecordedOn", fields.sourceRecordedOn);
  checkText("recorderLabel", fields.recorderLabel);
  checkText("sourceProvenanceText", fields.sourceProvenanceText);
  checkText("placeNameSnapshot", fields.placeNameSnapshot);
  checkText("observedTimeLabel", fields.observedTimeLabel);
  checkText("weatherNote", fields.weatherNote);
  checkText("bodyText", fields.bodyText);
  if (fields.speciesList.some((name) => Boolean(name) && containsDiscoveryPersonalInformation(name))) {
    flaggedFields.push("speciesList");
  }
  return {
    status: flaggedFields.length > 0 ? "flagged" : "clear",
    flaggedFields,
  };
}

function stricterTier(a: PublicSafetySpeciesTier, b: PublicSafetySpeciesTier): PublicSafetySpeciesTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

function tierFromSensitiveRow(raw: string): PublicSafetySpeciesTier {
  if (raw === "withhold") return "withhold";
  if (raw === "fine") return "fine";
  return "coarse";
}

async function hasActiveWithholdOverrideForNotebook(
  obsDb: ObsDb,
  nameKeys: readonly string[],
  placeId: string | null
): Promise<boolean> {
  try {
    for (let offset = 0; offset < nameKeys.length; offset += SPECIES_QUERY_CHUNK) {
      const chunk = nameKeys.slice(offset, offset + SPECIES_QUERY_CHUNK);
      const placeholders = chunk.map(() => "?").join(", ");
      const hit = await obsDb
        .prepare(
          `SELECT 1 AS hit
             FROM public_safety_overrides
            WHERE lifted_at IS NULL AND effect = 'withhold'
              AND target_type = 'name_key' AND target_key IN (${placeholders})
            LIMIT 1`
        )
        .bind(...chunk)
        .first<{ hit: number }>();
      if (hit) return true;
    }
    if (placeId) {
      const hit = await obsDb
        .prepare(
          `SELECT 1 AS hit
             FROM public_safety_overrides
            WHERE lifted_at IS NULL AND effect = 'withhold'
              AND target_type = 'place' AND target_key = ?
            LIMIT 1`
        )
        .bind(placeId)
        .first<{ hit: number }>();
      if (hit) return true;
    }
    return false;
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

export async function evaluateNotebookSafetyGate(
  obsDb: ObsDb,
  input: {
    speciesList: readonly string[];
    sensitiveSpeciesFlag: number | boolean;
    eventSessionId: string | null;
    placeId: string | null;
  }
): Promise<NotebookSafetyGateResult> {
  const manualFlag = input.sensitiveSpeciesFlag === true || input.sensitiveSpeciesFlag === 1;
  const nameKeys = Array.from(new Set(input.speciesList.map((s) => nameKeyOf(s)).filter(Boolean)));

  let listVersion: string | null = null;
  let unavailable = false;
  let tier: PublicSafetySpeciesTier = "none";

  try {
    listVersion = await loadActiveSensitiveListVersion(obsDb);
    if (!listVersion) {
      unavailable = true;
    } else if (nameKeys.length === 0) {
      await obsDb
        .prepare("SELECT 1 FROM gbif_sensitive_taxa WHERE list_version = ? LIMIT 1")
        .bind(listVersion)
        .first();
    } else {
      for (let offset = 0; offset < nameKeys.length; offset += SPECIES_QUERY_CHUNK) {
        const chunk = nameKeys.slice(offset, offset + SPECIES_QUERY_CHUNK);
        const placeholders = chunk.map(() => "?").join(", ");
        const res = await obsDb
          .prepare(
            `SELECT name_key, tier
               FROM gbif_sensitive_taxa
              WHERE list_version = ? AND name_key IN (${placeholders})`
          )
          .bind(listVersion, ...chunk)
          .all<{ name_key: string; tier: string }>();
        for (const row of res.results ?? []) {
          tier = stricterTier(tier, tierFromSensitiveRow(row.tier));
        }
      }
    }
  } catch {
    unavailable = true;
  }

  let overrideWithhold = false;
  if (!unavailable) {
    try {
      overrideWithhold = await hasActiveWithholdOverrideForNotebook(obsDb, nameKeys, input.placeId);
    } catch {
      unavailable = true;
    }
  }

  const decision = evaluatePublicSafetyGate({
    context: null,
    speciesTier: tier,
    hasPendingFacePrivacy: false,
    overrideWithhold,
    sensitiveListUnavailable: unavailable,
  });

  if (decision.action === "hold") {
    return {
      tier: "unknown",
      listVersion: null,
      status: "hold",
      reason: decision.reason ?? "sensitive_list_unavailable",
    };
  }

  if (decision.action === "withhold" || decision.coarsen === "10km" || manualFlag) {
    const effectiveTier: NotebookSensitiveSpeciesTier = decision.action === "withhold" ? "withhold" : tier;
    const reason =
      decision.action === "withhold"
        ? (decision.reason ?? "sensitive_species:withhold")
        : decision.coarsen === "10km"
          ? (decision.reason ?? "sensitive_species:coarse")
          : "manual_sensitive_species";
    return {
      tier: effectiveTier,
      listVersion,
      status: input.eventSessionId ? "restrict_event_only" : "hold",
      reason,
    };
  }

  return {
    tier,
    listVersion,
    status: "pass",
    reason: decision.reason,
  };
}

async function loadEventSession(obsDb: ObsDb, eventSessionId: string): Promise<EventSessionRow | null> {
  return obsDb
    .prepare(
      `SELECT session_id, title, organizer_user_id, field_id, started_at, ended_at
         FROM observation_event_sessions
        WHERE session_id = ?
        LIMIT 1`
    )
    .bind(eventSessionId)
    .first<EventSessionRow>();
}

async function resolveEventRoles(
  obsDb: ObsDb,
  session: NotebookSessionLike,
  event: EventSessionRow | null
): Promise<EventRoles> {
  const isAdmin = isGlobalAdmin(session);
  const userId = activeUserId(session);
  if (!userId || !event) {
    return {
      isAdmin,
      isEventOrganizer: false,
      isAcceptedGuide: false,
      isAcceptedEventHost: false,
      isEventParticipant: false,
      isEventMember: isAdmin,
    };
  }

  let isEventOrganizer = event.organizer_user_id === userId;
  let isAcceptedGuide = false;

  try {
    const hostRows = await obsDb
      .prepare(
        `SELECT host_role
           FROM observation_event_hosts
          WHERE session_id = ? AND user_id = ? AND consent_status = 'accepted'`
      )
      .bind(event.session_id, userId)
      .all<{ host_role: string }>();
    for (const row of hostRows.results ?? []) {
      if (row.host_role === "organizer") isEventOrganizer = true;
      if (row.host_role === "guide") isAcceptedGuide = true;
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  let isEventParticipant = false;
  try {
    const participantRow = await obsDb
      .prepare(
        `SELECT status
           FROM observation_event_participants
          WHERE session_id = ? AND user_id = ?
          LIMIT 1`
      )
      .bind(event.session_id, userId)
      .first<{ status: string | null }>();
    const status = (participantRow?.status ?? "").trim().toLowerCase();
    if (participantRow && status !== "cancelled" && status !== "left") {
      isEventParticipant = true;
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }

  const isAcceptedEventHost = isEventOrganizer || isAcceptedGuide;
  const isEventMember = isEventParticipant || isAcceptedEventHost || isAdmin;
  return {
    isAdmin,
    isEventOrganizer,
    isAcceptedGuide,
    isAcceptedEventHost,
    isEventParticipant,
    isEventMember,
  };
}

async function loadEntryRow(obsDb: ObsDb, entryId: string): Promise<FieldNotebookEntryRow | null> {
  return obsDb
    .prepare(`SELECT ${ENTRY_SELECT_COLUMNS} FROM field_notebook_entries WHERE entry_id = ? LIMIT 1`)
    .bind(entryId)
    .first<FieldNotebookEntryRow>();
}

async function resolveProfileDisplayNames(
  coreDb: CoreDb | undefined,
  userIds: readonly string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!coreDb || userIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  try {
    for (let offset = 0; offset < uniqueIds.length; offset += SPECIES_QUERY_CHUNK) {
      const chunk = uniqueIds.slice(offset, offset + SPECIES_QUERY_CHUNK);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = await coreDb
        .prepare(`SELECT user_id, display_name FROM user_profiles WHERE user_id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ user_id: string; display_name: string | null }>();
      for (const row of rows.results ?? []) {
        const displayName = (row.display_name ?? "").trim();
        if (displayName && !containsDiscoveryPersonalInformation(displayName)) {
          result.set(row.user_id, displayName);
        }
      }
    }
  } catch (error) {
    if (!isMissingSchemaError(error)) return result;
  }
  return result;
}

function toEntryView(
  row: FieldNotebookEntryRow,
  lang: NotebookLang,
  fallbackRecorderLabel = ""
): FieldNotebookEntryView {
  const speciesList = parseSpeciesJson(row.species_json);
  const effectiveRecorder = row.recorder_label.trim() || fallbackRecorderLabel.trim();
  const provenanceLine = formatNotebookProvenance(
    {
      observedDate: row.observed_date,
      datePrecision: row.date_precision,
      notebookTitle: row.notebook_title,
      notebookPageRef: row.notebook_page_ref,
      recorderLabel: effectiveRecorder,
      sourceProvenanceText: row.source_provenance_text,
    },
    lang
  );
  return {
    entryId: row.entry_id,
    ownerUserId: row.owner_user_id,
    eventSessionId: row.event_session_id,
    placeId: row.place_id,
    placeNameSnapshot: row.place_name_snapshot,
    observedDate: row.observed_date,
    datePrecision: row.date_precision,
    observedYear: Number(row.observed_year),
    observedTimeLabel: row.observed_time_label,
    visitHintKey: row.visit_hint_key,
    notebookTitle: row.notebook_title,
    notebookPageRef: row.notebook_page_ref,
    sourceRecordedOn: row.source_recorded_on,
    recorderLabel: effectiveRecorder,
    sourceProvenanceText: row.source_provenance_text,
    provenanceLine,
    intakeChannel: row.intake_channel,
    bodyText: row.body_text,
    weatherNote: row.weather_note,
    speciesList,
    participantCount: row.participant_count === null || row.participant_count === undefined ? null : Number(row.participant_count),
    publicationState: row.publication_state,
    visibilityScope: row.visibility_scope,
    publishedAt: row.published_at,
    publishedByUserId: row.published_by_user_id,
    withdrawnAt: row.withdrawn_at,
    piiCheckStatus: row.pii_check_status,
    sensitiveSpeciesTier: row.sensitive_species_tier,
    sensitiveSpeciesListVersion: row.sensitive_species_list_version,
    sensitiveSpeciesFlag: Number(row.sensitive_species_flag) === 1,
    safetyGateStatus: row.safety_gate_status,
    safetyGateReason: row.safety_gate_reason,
    lastCorrectedByUserId: row.last_corrected_by_user_id,
    lastCorrectedByLabel: row.last_corrected_by_label,
    correctionCount: Number(row.correction_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function auditStatement(
  obsDb: ObsDb,
  entryId: string,
  actorUserId: string,
  actorLabel: string,
  action: NotebookAuditAction,
  detail: Record<string, unknown>
): D1PreparedStatement {
  return obsDb
    .prepare(
      `INSERT INTO field_notebook_audit (audit_id, entry_id, actor_user_id, actor_label, action, detail_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(newId("nba"), entryId, actorUserId, actorLabel, action, JSON.stringify(detail));
}

async function countActivePages(obsDb: ObsDb, entryId: string): Promise<number> {
  try {
    const row = await obsDb
      .prepare("SELECT COUNT(*) AS n FROM field_notebook_pages WHERE entry_id = ? AND deleted_at IS NULL")
      .bind(entryId)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  } catch (error) {
    if (isMissingSchemaError(error)) return 0;
    throw error;
  }
}

async function hasUnverifiedPublicConsentedPages(obsDb: ObsDb, entryId: string): Promise<boolean> {
  try {
    const row = await obsDb
      .prepare(
        `SELECT 1 AS hit
           FROM field_notebook_pages
          WHERE entry_id = ?
            AND deleted_at IS NULL
            AND public_display_consent = 1
            AND (
              image_privacy_status NOT IN ('no_person_verified', 'redacted_verified')
              OR public_derivative_key IS NULL
            )
          LIMIT 1`
      )
      .bind(entryId)
      .first<{ hit: number }>();
    return Boolean(row);
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

export async function handleFieldNotebookCreate(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  coreDb?: CoreDb
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);

  const eventSessionId = cleanNullableId(body.eventSessionId);
  if (eventSessionId === "invalid") return json({ ok: false, error: "invalid_event_session_id" }, 400, NO_STORE);
  const requestedPlaceId = cleanNullableId(body.placeId);
  if (requestedPlaceId === "invalid") return json({ ok: false, error: "invalid_place_id" }, 400, NO_STORE);

  let event: EventSessionRow | null = null;
  if (eventSessionId) {
    event = await loadEventSession(obsDb, eventSessionId);
    if (!event) return json({ ok: false, error: "event_not_found" }, 404, NO_STORE);
    const roles = await resolveEventRoles(obsDb, session, event);
    if (!roles.isEventMember) {
      return json({ ok: false, error: "forbidden_event_scope" }, 403, NO_STORE);
    }
  }

  const datePrecision = parseDatePrecision(body.datePrecision);
  if (!datePrecision) return json({ ok: false, error: "invalid_date_precision" }, 400, NO_STORE);
  if (body.observedDate === undefined || body.observedDate === null || body.observedDate === "") {
    return json({ ok: false, error: "observed_date_required" }, 400, NO_STORE);
  }
  const parsedDate = parseObservedDate(body.observedDate, datePrecision);
  if (!parsedDate) return json({ ok: false, error: "invalid_observed_date" }, 400, NO_STORE);

  if (typeof body.notebookTitle !== "string" || body.notebookTitle.trim() === "") {
    return json({ ok: false, error: "notebook_title_required" }, 400, NO_STORE);
  }
  const notebookTitle = body.notebookTitle.trim();
  if (notebookTitle.length > MAX_TITLE) {
    return json({ ok: false, error: "notebook_title_too_long" }, 400, NO_STORE);
  }

  const notebookPageRef = cleanOptionalString(body.notebookPageRef, MAX_PAGE_REF);
  if (notebookPageRef === null) return json({ ok: false, error: "invalid_notebook_page_ref" }, 400, NO_STORE);
  const sourceRecordedOn = cleanOptionalString(body.sourceRecordedOn, MAX_RECORDED_ON);
  if (sourceRecordedOn === null) return json({ ok: false, error: "invalid_source_recorded_on" }, 400, NO_STORE);
  const recorderLabel = cleanOptionalString(body.recorderLabel, MAX_RECORDER_LABEL);
  if (recorderLabel === null) return json({ ok: false, error: "invalid_recorder_label" }, 400, NO_STORE);
  const sourceProvenanceText = cleanOptionalString(body.sourceProvenanceText, MAX_PROVENANCE_TEXT);
  if (sourceProvenanceText === null) return json({ ok: false, error: "invalid_source_provenance_text" }, 400, NO_STORE);
  const placeNameSnapshot = cleanOptionalString(body.placeNameSnapshot, MAX_PLACE_NAME);
  if (placeNameSnapshot === null) return json({ ok: false, error: "invalid_place_name_snapshot" }, 400, NO_STORE);
  const observedTimeLabel = cleanOptionalString(body.observedTimeLabel, MAX_TIME_LABEL);
  if (observedTimeLabel === null) return json({ ok: false, error: "invalid_observed_time_label" }, 400, NO_STORE);
  const visitHintKey = cleanNullableId(body.visitHintKey, MAX_VISIT_HINT_KEY);
  if (visitHintKey === "invalid") return json({ ok: false, error: "invalid_visit_hint_key" }, 400, NO_STORE);
  const weatherNote = cleanOptionalString(body.weatherNote, MAX_WEATHER_NOTE);
  if (weatherNote === null) return json({ ok: false, error: "invalid_weather_note" }, 400, NO_STORE);
  const bodyText = cleanOptionalString(body.bodyText, MAX_BODY_TEXT);
  if (bodyText === null) return json({ ok: false, error: "invalid_body_text" }, 400, NO_STORE);
  const rawOcrText =
    body.rawOcrText === undefined || body.rawOcrText === null
      ? null
      : cleanOptionalString(body.rawOcrText, MAX_RAW_OCR_TEXT);
  if (body.rawOcrText !== undefined && body.rawOcrText !== null && rawOcrText === null) {
    return json({ ok: false, error: "invalid_raw_ocr_text" }, 400, NO_STORE);
  }
  const intakeChannel = parseIntakeChannel(body.intakeChannel);
  if (!intakeChannel) return json({ ok: false, error: "invalid_intake_channel" }, 400, NO_STORE);
  const speciesList = parseSpeciesList(body.speciesList);
  if (speciesList === null) return json({ ok: false, error: "invalid_species_list" }, 400, NO_STORE);
  const participantCount = parseParticipantCount(body.participantCount);
  if (participantCount === "invalid") return json({ ok: false, error: "invalid_participant_count" }, 400, NO_STORE);
  const sensitiveSpeciesFlag = parseSensitiveFlag(body.sensitiveSpeciesFlag);
  if (sensitiveSpeciesFlag === "invalid") {
    return json({ ok: false, error: "invalid_sensitive_species_flag" }, 400, NO_STORE);
  }

  if (speciesList.length === 0 && bodyText.length === 0) {
    return json({ ok: false, error: "content_required" }, 400, NO_STORE);
  }

  const placeId = requestedPlaceId ?? (event?.field_id?.trim() || null);
  const pii = evaluateNotebookPii({
    notebookTitle,
    notebookPageRef,
    sourceRecordedOn,
    recorderLabel,
    sourceProvenanceText,
    placeNameSnapshot,
    observedTimeLabel,
    weatherNote,
    bodyText,
    speciesList,
  });

  const safety = await evaluateNotebookSafetyGate(obsDb, {
    speciesList,
    sensitiveSpeciesFlag,
    eventSessionId,
    placeId,
  });

  const entryId = newId("nbk");
  const actorLabel = (session?.displayName ?? "").trim();

  await obsDb.batch([
    obsDb
      .prepare(
        `INSERT INTO field_notebook_entries (
           entry_id, owner_user_id, event_session_id, place_id, place_name_snapshot,
           observed_date, date_precision, observed_year, observed_time_label, visit_hint_key,
           notebook_title, notebook_page_ref, source_recorded_on, recorder_label, source_provenance_text, intake_channel,
           body_text, weather_note, species_json, participant_count, raw_ocr_text,
           publication_state, visibility_scope,
           pii_check_status, sensitive_species_tier, sensitive_species_list_version, sensitive_species_flag,
           safety_gate_status, safety_gate_reason
         ) VALUES (
           ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?,
           'draft', 'private',
           ?, ?, ?, ?,
           ?, ?
         )`
      )
      .bind(
        entryId,
        userId,
        eventSessionId,
        placeId,
        placeNameSnapshot,
        parsedDate.observedDate,
        datePrecision,
        parsedDate.observedYear,
        observedTimeLabel,
        visitHintKey,
        notebookTitle,
        notebookPageRef,
        sourceRecordedOn,
        recorderLabel,
        sourceProvenanceText,
        intakeChannel,
        bodyText,
        weatherNote,
        JSON.stringify(speciesList),
        participantCount,
        rawOcrText,
        pii.status,
        safety.tier,
        safety.listVersion,
        sensitiveSpeciesFlag,
        safety.status,
        safety.reason
      ),
    auditStatement(obsDb, entryId, userId, actorLabel, "create", {
      eventSessionId,
      placeId,
      observedDate: parsedDate.observedDate,
      piiCheckStatus: pii.status,
      safetyGateStatus: safety.status,
      sensitiveSpeciesTier: safety.tier,
    }),
  ]);

  const saved = await loadEntryRow(obsDb, entryId);
  if (!saved) return json({ ok: false, error: "notebook_unavailable" }, 500, NO_STORE);
  const lang = resolveLang(request);
  const profiles = saved.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(coreDb, [saved.owner_user_id]);
  return json(
    {
      ok: true,
      entry: toEntryView(saved, lang, profiles.get(saved.owner_user_id) ?? ""),
      piiFlaggedFields: pii.flaggedFields,
    },
    201,
    NO_STORE
  );
}

export async function handleFieldNotebookUpdate(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string,
  coreDb?: CoreDb
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const existing = await loadEntryRow(obsDb, entryId);
  if (!existing || existing.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const event = existing.event_session_id ? await loadEventSession(obsDb, existing.event_session_id) : null;
  const roles = await resolveEventRoles(obsDb, session, event);
  const isOwner = existing.owner_user_id === userId;
  if (!isOwner && !(existing.event_session_id && roles.isEventOrganizer) && !roles.isAdmin) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);

  const datePrecision =
    body.datePrecision === undefined ? existing.date_precision : parseDatePrecision(body.datePrecision);
  if (!datePrecision) return json({ ok: false, error: "invalid_date_precision" }, 400, NO_STORE);
  const observedDateRaw = body.observedDate === undefined ? existing.observed_date : body.observedDate;
  const parsedDate = parseObservedDate(observedDateRaw, datePrecision);
  if (!parsedDate) return json({ ok: false, error: "invalid_observed_date" }, 400, NO_STORE);

  let notebookTitle = existing.notebook_title;
  if (body.notebookTitle !== undefined) {
    if (typeof body.notebookTitle !== "string" || body.notebookTitle.trim() === "") {
      return json({ ok: false, error: "notebook_title_required" }, 400, NO_STORE);
    }
    notebookTitle = body.notebookTitle.trim();
    if (notebookTitle.length > MAX_TITLE) {
      return json({ ok: false, error: "notebook_title_too_long" }, 400, NO_STORE);
    }
  }

  const placeId =
    body.placeId === undefined ? existing.place_id : cleanNullableId(body.placeId);
  if (placeId === "invalid") return json({ ok: false, error: "invalid_place_id" }, 400, NO_STORE);

  const notebookPageRef =
    body.notebookPageRef === undefined
      ? existing.notebook_page_ref
      : cleanOptionalString(body.notebookPageRef, MAX_PAGE_REF);
  if (notebookPageRef === null) return json({ ok: false, error: "invalid_notebook_page_ref" }, 400, NO_STORE);

  const sourceRecordedOn =
    body.sourceRecordedOn === undefined
      ? existing.source_recorded_on
      : cleanOptionalString(body.sourceRecordedOn, MAX_RECORDED_ON);
  if (sourceRecordedOn === null) return json({ ok: false, error: "invalid_source_recorded_on" }, 400, NO_STORE);

  const recorderLabel =
    body.recorderLabel === undefined
      ? existing.recorder_label
      : cleanOptionalString(body.recorderLabel, MAX_RECORDER_LABEL);
  if (recorderLabel === null) return json({ ok: false, error: "invalid_recorder_label" }, 400, NO_STORE);

  const sourceProvenanceText =
    body.sourceProvenanceText === undefined
      ? existing.source_provenance_text
      : cleanOptionalString(body.sourceProvenanceText, MAX_PROVENANCE_TEXT);
  if (sourceProvenanceText === null) return json({ ok: false, error: "invalid_source_provenance_text" }, 400, NO_STORE);

  const placeNameSnapshot =
    body.placeNameSnapshot === undefined
      ? existing.place_name_snapshot
      : cleanOptionalString(body.placeNameSnapshot, MAX_PLACE_NAME);
  if (placeNameSnapshot === null) return json({ ok: false, error: "invalid_place_name_snapshot" }, 400, NO_STORE);

  const observedTimeLabel =
    body.observedTimeLabel === undefined
      ? existing.observed_time_label
      : cleanOptionalString(body.observedTimeLabel, MAX_TIME_LABEL);
  if (observedTimeLabel === null) return json({ ok: false, error: "invalid_observed_time_label" }, 400, NO_STORE);

  const visitHintKey =
    body.visitHintKey === undefined ? existing.visit_hint_key : cleanNullableId(body.visitHintKey, MAX_VISIT_HINT_KEY);
  if (visitHintKey === "invalid") return json({ ok: false, error: "invalid_visit_hint_key" }, 400, NO_STORE);

  const weatherNote =
    body.weatherNote === undefined ? existing.weather_note : cleanOptionalString(body.weatherNote, MAX_WEATHER_NOTE);
  if (weatherNote === null) return json({ ok: false, error: "invalid_weather_note" }, 400, NO_STORE);

  const bodyText =
    body.bodyText === undefined ? existing.body_text : cleanOptionalString(body.bodyText, MAX_BODY_TEXT);
  if (bodyText === null) return json({ ok: false, error: "invalid_body_text" }, 400, NO_STORE);

  const rawOcrText =
    body.rawOcrText === undefined
      ? existing.raw_ocr_text
      : body.rawOcrText === null
        ? null
        : cleanOptionalString(body.rawOcrText, MAX_RAW_OCR_TEXT);
  if (body.rawOcrText !== undefined && body.rawOcrText !== null && rawOcrText === null) {
    return json({ ok: false, error: "invalid_raw_ocr_text" }, 400, NO_STORE);
  }

  const speciesList =
    body.speciesList === undefined ? parseSpeciesJson(existing.species_json) : parseSpeciesList(body.speciesList);
  if (speciesList === null) return json({ ok: false, error: "invalid_species_list" }, 400, NO_STORE);

  const participantCount =
    body.participantCount === undefined ? existing.participant_count : parseParticipantCount(body.participantCount);
  if (participantCount === "invalid") return json({ ok: false, error: "invalid_participant_count" }, 400, NO_STORE);

  const sensitiveSpeciesFlag =
    body.sensitiveSpeciesFlag === undefined
      ? (Number(existing.sensitive_species_flag) === 1 ? 1 : 0)
      : parseSensitiveFlag(body.sensitiveSpeciesFlag);
  if (sensitiveSpeciesFlag === "invalid") {
    return json({ ok: false, error: "invalid_sensitive_species_flag" }, 400, NO_STORE);
  }

  if (speciesList.length === 0 && bodyText.length === 0) {
    const activePages = await countActivePages(obsDb, entryId);
    if (activePages === 0) {
      return json({ ok: false, error: "content_required" }, 400, NO_STORE);
    }
  }

  const pii = evaluateNotebookPii({
    notebookTitle,
    notebookPageRef,
    sourceRecordedOn,
    recorderLabel,
    sourceProvenanceText,
    placeNameSnapshot,
    observedTimeLabel,
    weatherNote,
    bodyText,
    speciesList,
  });

  if (
    pii.status === "flagged" &&
    existing.publication_state === "published" &&
    existing.visibility_scope !== "private"
  ) {
    return json({ ok: false, error: "pii_detected_in_notebook", fields: pii.flaggedFields }, 400, NO_STORE);
  }

  const safety = await evaluateNotebookSafetyGate(obsDb, {
    speciesList,
    sensitiveSpeciesFlag,
    eventSessionId: existing.event_session_id,
    placeId,
  });

  let nextVisibilityScope: NotebookVisibilityScope = existing.visibility_scope;
  let safetyDowngraded = false;
  if (existing.publication_state === "published") {
    if (existing.visibility_scope === "public" && safety.status !== "pass") {
      nextVisibilityScope =
        safety.status === "restrict_event_only" && existing.event_session_id ? "event_participants" : "private";
      safetyDowngraded = true;
    } else if (existing.visibility_scope === "event_participants" && safety.status === "hold") {
      nextVisibilityScope = "private";
      safetyDowngraded = true;
    }
  }

  const actorLabel = (session?.displayName ?? "").trim();
  const statements: D1PreparedStatement[] = [
    obsDb
      .prepare(
        `UPDATE field_notebook_entries
            SET place_id = ?,
                place_name_snapshot = ?,
                observed_date = ?,
                date_precision = ?,
                observed_year = ?,
                observed_time_label = ?,
                visit_hint_key = ?,
                notebook_title = ?,
                notebook_page_ref = ?,
                source_recorded_on = ?,
                recorder_label = ?,
                source_provenance_text = ?,
                body_text = ?,
                weather_note = ?,
                species_json = ?,
                participant_count = ?,
                raw_ocr_text = ?,
                visibility_scope = ?,
                pii_check_status = ?,
                sensitive_species_tier = ?,
                sensitive_species_list_version = ?,
                sensitive_species_flag = ?,
                safety_gate_status = ?,
                safety_gate_reason = ?,
                last_corrected_by_user_id = ?,
                last_corrected_by_label = ?,
                correction_count = correction_count + 1,
                updated_at = CURRENT_TIMESTAMP
          WHERE entry_id = ?`
      )
      .bind(
        placeId,
        placeNameSnapshot,
        parsedDate.observedDate,
        datePrecision,
        parsedDate.observedYear,
        observedTimeLabel,
        visitHintKey,
        notebookTitle,
        notebookPageRef,
        sourceRecordedOn,
        recorderLabel,
        sourceProvenanceText,
        bodyText,
        weatherNote,
        JSON.stringify(speciesList),
        participantCount,
        rawOcrText,
        nextVisibilityScope,
        pii.status,
        safety.tier,
        safety.listVersion,
        sensitiveSpeciesFlag,
        safety.status,
        safety.reason,
        userId,
        actorLabel,
        entryId
      ),
    auditStatement(obsDb, entryId, userId, actorLabel, "edit", {
      changedFields: Object.keys(body).sort(),
      piiCheckStatus: pii.status,
      safetyGateStatus: safety.status,
      sensitiveSpeciesTier: safety.tier,
    }),
  ];

  if (safetyDowngraded) {
    statements.push(
      auditStatement(obsDb, entryId, userId, actorLabel, "safety_downgrade", {
        fromVisibility: existing.visibility_scope,
        toVisibility: nextVisibilityScope,
        sensitiveSpeciesTier: safety.tier,
        safetyGateStatus: safety.status,
        safetyGateReason: safety.reason,
      })
    );
  }

  await obsDb.batch(statements);

  const updated = await loadEntryRow(obsDb, entryId);
  if (!updated) return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  const lang = resolveLang(request);
  const profiles = updated.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(coreDb, [updated.owner_user_id]);
  return json(
    {
      ok: true,
      entry: toEntryView(updated, lang, profiles.get(updated.owner_user_id) ?? ""),
      safetyDowngraded,
      piiFlaggedFields: pii.flaggedFields,
    },
    200,
    NO_STORE
  );
}

export async function handleFieldNotebookPublicationUpdate(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string,
  coreDb?: CoreDb
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const existing = await loadEntryRow(obsDb, entryId);
  if (!existing || existing.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);

  const publicationState = body.publicationState;
  const visibilityScope = body.visibilityScope;
  if (publicationState === "withdrawn") {
    return json({ ok: false, error: "use_withdraw_endpoint" }, 400, NO_STORE);
  }
  if (publicationState !== "draft" && publicationState !== "published") {
    return json({ ok: false, error: "invalid_publication_state" }, 400, NO_STORE);
  }
  if (visibilityScope !== "private" && visibilityScope !== "event_participants" && visibilityScope !== "public") {
    return json({ ok: false, error: "invalid_visibility_scope" }, 400, NO_STORE);
  }
  if (publicationState === "draft" && visibilityScope !== "private") {
    return json({ ok: false, error: "draft_must_be_private" }, 400, NO_STORE);
  }
  if (visibilityScope === "event_participants" && !existing.event_session_id) {
    return json({ ok: false, error: "event_session_required" }, 400, NO_STORE);
  }

  const event = existing.event_session_id ? await loadEventSession(obsDb, existing.event_session_id) : null;
  const roles = await resolveEventRoles(obsDb, session, event);
  const isOwner = existing.owner_user_id === userId;

  if (publicationState === "draft" && visibilityScope === "private") {
    if (!isOwner && !(existing.event_session_id && roles.isEventOrganizer) && !roles.isAdmin) {
      return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    }
  } else if (publicationState === "published" && visibilityScope === "private") {
    if (!isOwner) {
      return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    }
  } else if (publicationState === "published" && visibilityScope === "event_participants") {
    const canShareWithParticipants =
      (isOwner && roles.isEventMember) ||
      (Boolean(existing.event_session_id) && roles.isEventOrganizer) ||
      roles.isAdmin;
    if (!canShareWithParticipants) {
      return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    }
  } else if (publicationState === "published" && visibilityScope === "public") {
    if (existing.event_session_id) {
      const canPublishEventPublic =
        roles.isEventOrganizer ||
        roles.isAdmin ||
        (isOwner && roles.isAcceptedEventHost);
      if (!canPublishEventPublic) {
        return json(
          { ok: false, error: isOwner ? "organizer_approval_required" : "forbidden" },
          403,
          NO_STORE
        );
      }
    } else if (!isOwner && !roles.isAdmin) {
      return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    }
  }

  const speciesList = parseSpeciesJson(existing.species_json);
  const pii = evaluateNotebookPii({
    notebookTitle: existing.notebook_title,
    notebookPageRef: existing.notebook_page_ref,
    sourceRecordedOn: existing.source_recorded_on,
    recorderLabel: existing.recorder_label,
    sourceProvenanceText: existing.source_provenance_text,
    placeNameSnapshot: existing.place_name_snapshot,
    observedTimeLabel: existing.observed_time_label,
    weatherNote: existing.weather_note,
    bodyText: existing.body_text,
    speciesList,
  });

  const safety = await evaluateNotebookSafetyGate(obsDb, {
    speciesList,
    sensitiveSpeciesFlag: existing.sensitive_species_flag,
    eventSessionId: existing.event_session_id,
    placeId: existing.place_id,
  });

  const persistGateEvaluation = () =>
    obsDb
      .prepare(
        `UPDATE field_notebook_entries
            SET pii_check_status = ?,
                sensitive_species_tier = ?,
                sensitive_species_list_version = ?,
                safety_gate_status = ?,
                safety_gate_reason = ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE entry_id = ?`
      )
      .bind(pii.status, safety.tier, safety.listVersion, safety.status, safety.reason, entryId)
      .run();

  if (publicationState === "published" && visibilityScope !== "private") {
    if (pii.status === "flagged") {
      await persistGateEvaluation();
      return json({ ok: false, error: "pii_detected_in_notebook", fields: pii.flaggedFields }, 400, NO_STORE);
    }
  }

  if (publicationState === "published" && visibilityScope === "public") {
    if (safety.status !== "pass") {
      await persistGateEvaluation();
      if (safety.status === "hold") {
        return json(
          {
            ok: false,
            error: "safety_gate_hold",
            reason: safety.reason,
            safetyGateStatus: safety.status,
            maxVisibilityScope: "private",
          },
          409,
          NO_STORE
        );
      }
      return json(
        {
          ok: false,
          error: "sensitive_species_public_blocked",
          reason: safety.reason,
          safetyGateStatus: safety.status,
          maxVisibilityScope: "event_participants",
        },
        409,
        NO_STORE
      );
    }

    if (await hasUnverifiedPublicConsentedPages(obsDb, entryId)) {
      await persistGateEvaluation();
      return json({ ok: false, error: "image_privacy_verification_required" }, 409, NO_STORE);
    }
  }

  const actorLabel = (session?.displayName ?? "").trim();
  const auditAction: NotebookAuditAction = publicationState === "published" ? "publish" : "unpublish";
  const approvedByOrganizerOrAdmin =
    publicationState === "published" &&
    visibilityScope === "public" &&
    !isOwner &&
    (roles.isEventOrganizer || roles.isAdmin);

  await obsDb.batch([
    obsDb
      .prepare(
        `UPDATE field_notebook_entries
            SET publication_state = ?,
                visibility_scope = ?,
                published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, CURRENT_TIMESTAMP) ELSE NULL END,
                published_by_user_id = CASE WHEN ? = 'published' THEN ? ELSE NULL END,
                pii_check_status = ?,
                sensitive_species_tier = ?,
                sensitive_species_list_version = ?,
                safety_gate_status = ?,
                safety_gate_reason = ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE entry_id = ?`
      )
      .bind(
        publicationState,
        visibilityScope,
        publicationState,
        publicationState,
        userId,
        pii.status,
        safety.tier,
        safety.listVersion,
        safety.status,
        safety.reason,
        entryId
      ),
    auditStatement(obsDb, entryId, userId, actorLabel, auditAction, {
      fromState: existing.publication_state,
      toState: publicationState,
      fromVisibility: existing.visibility_scope,
      toVisibility: visibilityScope,
      safetyGateStatus: safety.status,
      sensitiveSpeciesTier: safety.tier,
      approvedByOrganizerOrAdmin,
    }),
  ]);

  const updated = await loadEntryRow(obsDb, entryId);
  if (!updated) return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  const lang = resolveLang(request);
  const profiles = updated.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(coreDb, [updated.owner_user_id]);
  return json(
    {
      ok: true,
      entry: toEntryView(updated, lang, profiles.get(updated.owner_user_id) ?? ""),
    },
    200,
    NO_STORE
  );
}

export async function handleFieldNotebookWithdraw(
  _request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const existing = await loadEntryRow(obsDb, entryId);
  if (!existing) return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);

  const event = existing.event_session_id ? await loadEventSession(obsDb, existing.event_session_id) : null;
  const roles = await resolveEventRoles(obsDb, session, event);
  const isOwner = existing.owner_user_id === userId;
  if (!isOwner && !(existing.event_session_id && roles.isEventOrganizer) && !roles.isAdmin) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  if (existing.publication_state === "withdrawn") {
    return json(
      { ok: true, entryId, publicationState: "withdrawn", visibilityScope: "private" },
      200,
      NO_STORE
    );
  }

  const actorLabel = (session?.displayName ?? "").trim();
  await obsDb.batch([
    obsDb
      .prepare(
        `UPDATE field_notebook_entries
            SET publication_state = 'withdrawn',
                visibility_scope = 'private',
                withdrawn_at = COALESCE(withdrawn_at, CURRENT_TIMESTAMP),
                updated_at = CURRENT_TIMESTAMP
          WHERE entry_id = ?`
      )
      .bind(entryId),
    auditStatement(obsDb, entryId, userId, actorLabel, "withdraw", {
      fromState: existing.publication_state,
      fromVisibility: existing.visibility_scope,
    }),
  ]);

  return json(
    { ok: true, entryId, publicationState: "withdrawn", visibilityScope: "private" },
    200,
    NO_STORE
  );
}

export async function handleFieldNotebookGet(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string,
  coreDb?: CoreDb
): Promise<Response> {
  const row = await loadEntryRow(obsDb, entryId);
  if (!row || row.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const userId = activeUserId(session);
  const event = row.event_session_id ? await loadEventSession(obsDb, row.event_session_id) : null;
  const roles = await resolveEventRoles(obsDb, session, event);
  const isOwner = Boolean(userId && row.owner_user_id === userId);

  const isPubliclyVisible =
    row.publication_state === "published" &&
    row.visibility_scope === "public" &&
    row.safety_gate_status === "pass";
  const isParticipantVisible =
    row.publication_state === "published" &&
    row.visibility_scope === "event_participants" &&
    (row.safety_gate_status === "pass" || row.safety_gate_status === "restrict_event_only") &&
    (isOwner || roles.isEventMember);
  const isPrivilegedVisible =
    isOwner || (Boolean(row.event_session_id) && roles.isEventOrganizer) || roles.isAdmin;

  if (!isPubliclyVisible && !isParticipantVisible && !isPrivilegedVisible) {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const lang = resolveLang(request);
  const profiles = row.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(coreDb, [row.owner_user_id]);
  return json(
    {
      ok: true,
      entry: toEntryView(row, lang, profiles.get(row.owner_user_id) ?? ""),
    },
    200,
    NO_STORE
  );
}

export async function handleFieldNotebooksMineList(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  coreDb?: CoreDb
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);

  const url = new URL(request.url);
  const eventSessionId = url.searchParams.get("eventSessionId")?.trim() || null;
  const placeId = url.searchParams.get("placeId")?.trim() || null;
  const limitRaw = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 100;

  const where: string[] = ["owner_user_id = ?", "publication_state <> 'withdrawn'"];
  const binds: Array<string | number> = [userId];
  if (eventSessionId) {
    where.push("event_session_id = ?");
    binds.push(eventSessionId);
  }
  if (placeId) {
    where.push("place_id = ?");
    binds.push(placeId);
  }

  const res = await obsDb
    .prepare(
      `SELECT ${ENTRY_SELECT_COLUMNS}
         FROM field_notebook_entries
        WHERE ${where.join(" AND ")}
        ORDER BY observed_date DESC, created_at DESC
        LIMIT ?`
    )
    .bind(...binds, limit)
    .all<FieldNotebookEntryRow>();

  const rows = res.results ?? [];
  const lang = resolveLang(request);
  const needsProfile = rows.filter((r) => !r.recorder_label).map((r) => r.owner_user_id);
  const profiles = await resolveProfileDisplayNames(coreDb, needsProfile);
  const entries = rows.map((row) => toEntryView(row, lang, profiles.get(row.owner_user_id) ?? ""));
  return json({ ok: true, count: entries.length, entries }, 200, NO_STORE);
}

export async function handleEventFieldNotebooksList(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  eventId: string,
  coreDb?: CoreDb
): Promise<Response> {
  const event = await loadEventSession(obsDb, eventId);
  if (!event) return json({ ok: false, error: "event_not_found" }, 404, NO_STORE);

  const userId = activeUserId(session);
  const roles = await resolveEventRoles(obsDb, session, event);
  const eventJstDay = jstDayKey(event.started_at);

  const scopeClauses = ["event_session_id = ?"];
  const scopeBinds: Array<string | number> = [event.session_id];
  if (event.field_id && eventJstDay) {
    scopeClauses.push("(event_session_id IS NULL AND place_id = ? AND observed_date = ?)");
    scopeBinds.push(event.field_id, eventJstDay);
  }

  let visibilitySql = "(publication_state = 'published' AND visibility_scope = 'public' AND safety_gate_status = 'pass')";
  const visibilityBinds: Array<string | number> = [];
  if (roles.isEventMember) {
    const memberClauses = [
      visibilitySql,
      "(publication_state = 'published' AND visibility_scope = 'event_participants' AND safety_gate_status IN ('pass', 'restrict_event_only'))",
    ];
    if (userId) {
      memberClauses.push("owner_user_id = ?");
      visibilityBinds.push(userId);
    }
    visibilitySql = `(${memberClauses.join(" OR ")})`;
  }

  const res = await obsDb
    .prepare(
      `SELECT ${ENTRY_SELECT_COLUMNS}
         FROM field_notebook_entries
        WHERE publication_state <> 'withdrawn'
          AND (${scopeClauses.join(" OR ")})
          AND ${visibilitySql}
        ORDER BY observed_date DESC, created_at DESC`
    )
    .bind(...scopeBinds, ...visibilityBinds)
    .all<FieldNotebookEntryRow>();

  const rows = res.results ?? [];
  const lang = resolveLang(request);
  const needsProfile = rows.filter((r) => !r.recorder_label).map((r) => r.owner_user_id);
  const profiles = await resolveProfileDisplayNames(coreDb, needsProfile);
  const entries = rows.map((row) => toEntryView(row, lang, profiles.get(row.owner_user_id) ?? ""));

  const distinctSpecies = new Set<string>();
  for (const entry of entries) {
    for (const species of entry.speciesList) {
      const key = nameKeyOf(species);
      if (key) distinctSpecies.add(key);
    }
  }

  return json(
    {
      ok: true,
      eventId: event.session_id,
      count: entries.length,
      speciesCount: distinctSpecies.size,
      entries,
    },
    200,
    NO_STORE
  );
}
