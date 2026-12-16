import type { D1PreparedStatement, Env } from "./core/env";
import { json, newId } from "./core/http";
import { isMunicipalWalkMapAdminRole, type SessionSnapshot } from "./core/shared";
import { removePhotoMetadata } from "./biosecurityMedia";
import {
  containsDiscoveryPersonalInformation,
  DISCOVERY_AUTO_PRIVACY_METHOD,
  screenDiscoveryPhoto,
} from "./eventDiscoveryPrivacy";
import { nameKeyOf } from "./gbifTaxonMatch";
import { inspectPublicDerivativeMetadata } from "./publicDerivativeMetadata";
import { isCurrentPublicImageDerivativeMetadata } from "./publicMediaRepair";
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
  | (Pick<SessionSnapshot, "userId" | "banned"> & Partial<Pick<SessionSnapshot, "displayName" | "roleName" | "rankLabel" | "hasAvatar">>)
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

export type NotebookImagePrivacyStatus =
  | "pending"
  | "no_person_verified"
  | "redacted_verified"
  | "flagged"
  | "withheld";

export type FieldNotebookPageView = {
  pageAssetId: string;
  entryId: string;
  pageOrder: number;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  exifScrubState: "scrubbed";
  imagePrivacyStatus: NotebookImagePrivacyStatus;
  imagePrivacyMethod: string | null;
  imagePrivacyVerifiedBy: string | null;
  imagePrivacyVerifiedAt: string | null;
  publicDisplayConsent: boolean;
  hasPublicDerivative: boolean;
  publiclyDeliverable: boolean;
  imageUrl: string;
  createdAt: string;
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
  pages?: FieldNotebookPageView[];
};

export type FieldNotebookPageRow = {
  page_asset_id: string;
  entry_id: string;
  page_order: number;
  original_object_key: string;
  public_derivative_key: string | null;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  exif_scrub_state: "scrubbed";
  image_privacy_status: NotebookImagePrivacyStatus;
  image_privacy_method: string | null;
  image_privacy_verified_by: string | null;
  image_privacy_verified_at: string | null;
  public_display_consent: number;
  created_at: string;
  deleted_at: string | null;
};

export type NotebookPageImageDelivery =
  | { allowed: false }
  | {
      allowed: true;
      variant: "original" | "public_derivative";
      objectKey: string;
      contentType: string;
      cacheControl: string;
    };

export type NotebookEntryAccess = {
  userId: string | null;
  isOwner: boolean;
  isAdmin: boolean;
  isEventOrganizer: boolean;
  isAcceptedEventHost: boolean;
  isEventMember: boolean;
  isPlaceSteward: boolean;
  canViewEntry: boolean;
  canManageEntry: boolean;
  isPrivilegedImageViewer: boolean;
  canVisualVerify: boolean;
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
export const NOTEBOOK_MAX_PAGES_PER_ENTRY = 8;
export const NOTEBOOK_MAX_PAGE_BYTES = 10 * 1024 * 1024;
export const NOTEBOOK_DERIVATIVE_MAX_LONG_EDGE = 1600;
export const NOTEBOOK_ORGANIZER_VISUAL_PRIVACY_METHOD = "metadata-scrub+organizer-visual/v1";
export const NOTEBOOK_OWNER_VISUAL_PRIVACY_METHOD = "metadata-scrub+owner-visual/v1";
export const NOTEBOOK_MEDIAPIPE_GEMINI_PRIVACY_METHOD = "mediapipe-redact+gemini-privacy/v1";
export const NOTEBOOK_WITHHOLD_PRIVACY_METHOD = "manual-withhold/v1";

const ALLOWED_PAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const PAGE_SELECT_COLUMNS = `
  page_asset_id, entry_id, page_order, original_object_key, public_derivative_key,
  mime, bytes, width, height, sha256, exif_scrub_state,
  image_privacy_status, image_privacy_method, image_privacy_verified_by, image_privacy_verified_at,
  public_display_consent, created_at, deleted_at
`;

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
  obsDb: ObsDb,
  coreDb: CoreDb | undefined,
  userIds: readonly string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (userIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return result;
  const publicIds = new Set<string>();
  try {
    for (let offset = 0; offset < uniqueIds.length; offset += SPECIES_QUERY_CHUNK) {
      const chunk = uniqueIds.slice(offset, offset + SPECIES_QUERY_CHUNK);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = await obsDb
        .prepare(`SELECT user_id FROM zukan_profile_visibility WHERE is_public = 1 AND user_id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ user_id: string }>();
      for (const row of rows.results ?? []) publicIds.add(row.user_id);
    }
  } catch {
    return result;
  }
  if (!coreDb || publicIds.size === 0) return result;
  try {
    for (let offset = 0; offset < uniqueIds.length; offset += SPECIES_QUERY_CHUNK) {
      const chunk = uniqueIds.slice(offset, offset + SPECIES_QUERY_CHUNK).filter((id) => publicIds.has(id));
      if (chunk.length === 0) continue;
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

type NotebookCreateOutcome = { status: number; payload: Record<string, unknown> };

type NotebookCreateScopeCheck = (context: {
  userId: string;
  event: EventSessionRow | null;
  roles: EventRoles | null;
  requestedPlaceId: string | null;
  placeId: string | null;
}) => Promise<{ status: number; error: string } | null>;

function createFailure(status: number, error: string): NotebookCreateOutcome {
  return { status, payload: { ok: false, error } };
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
  const outcome = await createFieldNotebookFromBody(body, session, userId, obsDb, coreDb, resolveLang(request));
  return json(outcome.payload, outcome.status, NO_STORE);
}

async function createFieldNotebookFromBody(
  body: Record<string, unknown>,
  session: NotebookSessionLike,
  userId: string,
  obsDb: ObsDb,
  coreDb: CoreDb | undefined,
  lang: NotebookLang,
  options: { defaultIntakeChannel?: NotebookIntakeChannel; scopeCheck?: NotebookCreateScopeCheck; importBatchId?: string } = {}
): Promise<NotebookCreateOutcome> {
  const eventSessionId = cleanNullableId(body.eventSessionId);
  if (eventSessionId === "invalid") return createFailure(400, "invalid_event_session_id");
  const requestedPlaceId = cleanNullableId(body.placeId);
  if (requestedPlaceId === "invalid") return createFailure(400, "invalid_place_id");

  let event: EventSessionRow | null = null;
  let roles: EventRoles | null = null;
  if (eventSessionId) {
    event = await loadEventSession(obsDb, eventSessionId);
    if (!event) return createFailure(404, "event_not_found");
    roles = await resolveEventRoles(obsDb, session, event);
    if (!roles.isEventMember) {
      return createFailure(403, "forbidden_event_scope");
    }
  }

  const datePrecision = parseDatePrecision(body.datePrecision);
  if (!datePrecision) return createFailure(400, "invalid_date_precision");
  if (body.observedDate === undefined || body.observedDate === null || body.observedDate === "") {
    return createFailure(400, "observed_date_required");
  }
  const parsedDate = parseObservedDate(body.observedDate, datePrecision);
  if (!parsedDate) return createFailure(400, "invalid_observed_date");

  if (typeof body.notebookTitle !== "string" || body.notebookTitle.trim() === "") {
    return createFailure(400, "notebook_title_required");
  }
  const notebookTitle = body.notebookTitle.trim();
  if (notebookTitle.length > MAX_TITLE) {
    return createFailure(400, "notebook_title_too_long");
  }

  const notebookPageRef = cleanOptionalString(body.notebookPageRef, MAX_PAGE_REF);
  if (notebookPageRef === null) return createFailure(400, "invalid_notebook_page_ref");
  const sourceRecordedOn = cleanOptionalString(body.sourceRecordedOn, MAX_RECORDED_ON);
  if (sourceRecordedOn === null) return createFailure(400, "invalid_source_recorded_on");
  const recorderLabel = cleanOptionalString(body.recorderLabel, MAX_RECORDER_LABEL);
  if (recorderLabel === null) return createFailure(400, "invalid_recorder_label");
  const sourceProvenanceText = cleanOptionalString(body.sourceProvenanceText, MAX_PROVENANCE_TEXT);
  if (sourceProvenanceText === null) return createFailure(400, "invalid_source_provenance_text");
  const placeNameSnapshot = cleanOptionalString(body.placeNameSnapshot, MAX_PLACE_NAME);
  if (placeNameSnapshot === null) return createFailure(400, "invalid_place_name_snapshot");
  const observedTimeLabel = cleanOptionalString(body.observedTimeLabel, MAX_TIME_LABEL);
  if (observedTimeLabel === null) return createFailure(400, "invalid_observed_time_label");
  const visitHintKey = cleanNullableId(body.visitHintKey, MAX_VISIT_HINT_KEY);
  if (visitHintKey === "invalid") return createFailure(400, "invalid_visit_hint_key");
  const weatherNote = cleanOptionalString(body.weatherNote, MAX_WEATHER_NOTE);
  if (weatherNote === null) return createFailure(400, "invalid_weather_note");
  const bodyText = cleanOptionalString(body.bodyText, MAX_BODY_TEXT);
  if (bodyText === null) return createFailure(400, "invalid_body_text");
  const rawOcrText =
    body.rawOcrText === undefined || body.rawOcrText === null
      ? null
      : cleanOptionalString(body.rawOcrText, MAX_RAW_OCR_TEXT);
  if (body.rawOcrText !== undefined && body.rawOcrText !== null && rawOcrText === null) {
    return createFailure(400, "invalid_raw_ocr_text");
  }
  const intakeChannel =
    options.defaultIntakeChannel && (body.intakeChannel === undefined || body.intakeChannel === null || body.intakeChannel === "")
      ? options.defaultIntakeChannel
      : parseIntakeChannel(body.intakeChannel);
  if (!intakeChannel) return createFailure(400, "invalid_intake_channel");
  const speciesList = parseSpeciesList(body.speciesList);
  if (speciesList === null) return createFailure(400, "invalid_species_list");
  const participantCount = parseParticipantCount(body.participantCount);
  if (participantCount === "invalid") return createFailure(400, "invalid_participant_count");
  const sensitiveSpeciesFlag = parseSensitiveFlag(body.sensitiveSpeciesFlag);
  if (sensitiveSpeciesFlag === "invalid") {
    return createFailure(400, "invalid_sensitive_species_flag");
  }

  if (speciesList.length === 0 && bodyText.length === 0 && intakeChannel !== "scan_upload") {
    return createFailure(400, "content_required");
  }

  const placeId = requestedPlaceId ?? (event?.field_id?.trim() || null);
  if (options.scopeCheck) {
    const denied = await options.scopeCheck({ userId, event, roles, requestedPlaceId, placeId });
    if (denied) return createFailure(denied.status, denied.error);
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
      ...(options.importBatchId ? { importBatchId: options.importBatchId } : {}),
    }),
  ]);

  const saved = await loadEntryRow(obsDb, entryId);
  if (!saved) return createFailure(500, "notebook_unavailable");
  const profiles = saved.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(obsDb, coreDb, [saved.owner_user_id]);
  return {
    status: 201,
    payload: {
      ok: true,
      entry: toEntryView(saved, lang, profiles.get(saved.owner_user_id) ?? ""),
      piiFlaggedFields: pii.flaggedFields,
    },
  };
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
  const profiles = updated.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(obsDb, coreDb, [updated.owner_user_id]);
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
  if (publicationState === "published" && speciesList.length === 0 && existing.body_text.trim().length === 0) {
    const activePages = await countActivePages(obsDb, entryId);
    if (activePages === 0) {
      return json({ ok: false, error: "content_required" }, 400, NO_STORE);
    }
  }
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
  const profiles = updated.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(obsDb, coreDb, [updated.owner_user_id]);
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

  const access = await resolveEntryAccess(obsDb, session, row);
  if (!access.canViewEntry) {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const lang = resolveLang(request);
  const profiles = row.recorder_label ? new Map<string, string>() : await resolveProfileDisplayNames(obsDb, coreDb, [row.owner_user_id]);
  const rawPages = await loadActivePagesForEntry(obsDb, row.entry_id);
  const pages = filterPagesForViewer(row, rawPages, access);
  return json(
    {
      ok: true,
      entry: {
        ...toEntryView(row, lang, profiles.get(row.owner_user_id) ?? ""),
        pages,
      },
      viewerAccess: {
        canManage: access.canManageEntry,
        canVisualVerify: access.canVisualVerify,
      },
    },
    200,
    NO_STORE
  );
}

export async function loadOwnFieldNotebookEntries(
  obsDb: ObsDb,
  userId: string,
  options: {
    lang?: NotebookLang;
    coreDb?: CoreDb;
    eventSessionId?: string | null;
    placeId?: string | null;
    limit?: number;
  } = {}
): Promise<FieldNotebookEntryView[]> {
  const where: string[] = ["owner_user_id = ?", "publication_state <> 'withdrawn'"];
  const binds: Array<string | number> = [userId];
  if (options.eventSessionId) {
    where.push("event_session_id = ?");
    binds.push(options.eventSessionId);
  }
  if (options.placeId) {
    where.push("place_id = ?");
    binds.push(options.placeId);
  }
  const limit = options.limit ?? 100;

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
  const needsProfile = rows.filter((r) => !r.recorder_label).map((r) => r.owner_user_id);
  const profiles = await resolveProfileDisplayNames(obsDb, options.coreDb, needsProfile);
  return rows.map((row) => toEntryView(row, options.lang ?? "ja", profiles.get(row.owner_user_id) ?? ""));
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

  const entries = await loadOwnFieldNotebookEntries(obsDb, userId, {
    lang: resolveLang(request),
    coreDb,
    eventSessionId,
    placeId,
    limit,
  });
  return json({ ok: true, count: entries.length, entries }, 200, NO_STORE);
}

const PLACE_TIMELINE_LIMIT = 200;

export async function listPublicFieldNotebooksForPlace(
  obsDb: ObsDb,
  placeId: string,
  options: { lang?: NotebookLang; coreDb?: CoreDb; limit?: number } = {}
): Promise<FieldNotebookEntryView[]> {
  const trimmed = placeId.trim();
  if (!trimmed) return [];
  let rows: FieldNotebookEntryRow[] = [];
  try {
    const res = await obsDb
      .prepare(
        `SELECT ${ENTRY_SELECT_COLUMNS}
           FROM field_notebook_entries
          WHERE place_id = ?
            AND publication_state = 'published'
            AND visibility_scope = 'public'
            AND safety_gate_status = 'pass'
            AND EXISTS (
              SELECT 1 FROM places p
               WHERE p.place_id = field_notebook_entries.place_id
                 AND p.public_profile_status = 'published'
            )
          ORDER BY observed_year DESC, observed_date DESC, created_at DESC
          LIMIT ?`
      )
      .bind(trimmed, Math.min(Math.max(Math.trunc(options.limit ?? PLACE_TIMELINE_LIMIT), 1), PLACE_TIMELINE_LIMIT))
      .all<FieldNotebookEntryRow>();
    rows = res.results ?? [];
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  const needsProfile = rows.filter((r) => !r.recorder_label).map((r) => r.owner_user_id);
  const profiles = await resolveProfileDisplayNames(obsDb, options.coreDb, needsProfile);
  const pagesByEntry = await loadActivePagesForEntries(obsDb, rows.map((r) => r.entry_id));
  return rows.map((row) => ({
    ...toEntryView(row, options.lang ?? "ja", profiles.get(row.owner_user_id) ?? ""),
    pages: filterPublicSurfacePages(row, pagesByEntry.get(row.entry_id) ?? []),
  }));
}

export function toPublicNotebookTimelineItem(entry: FieldNotebookEntryView): Record<string, unknown> {
  return {
    entryId: entry.entryId,
    eventSessionId: entry.eventSessionId,
    placeId: entry.placeId,
    placeNameSnapshot: entry.placeNameSnapshot,
    observedDate: entry.observedDate,
    datePrecision: entry.datePrecision,
    observedYear: entry.observedYear,
    observedTimeLabel: entry.observedTimeLabel,
    notebookTitle: entry.notebookTitle,
    notebookPageRef: entry.notebookPageRef,
    recorderLabel: entry.recorderLabel,
    sourceProvenanceText: entry.sourceProvenanceText,
    provenanceLine: entry.provenanceLine,
    bodyText: entry.bodyText,
    weatherNote: entry.weatherNote,
    speciesList: entry.speciesList,
    participantCount: entry.participantCount,
    publishedAt: entry.publishedAt,
    pages: entry.pages ?? [],
  };
}

export async function handlePlaceFieldNotebooksList(
  request: Request,
  obsDb: ObsDb,
  placeId: string,
  coreDb?: CoreDb
): Promise<Response> {
  const entries = await listPublicFieldNotebooksForPlace(obsDb, placeId, { lang: resolveLang(request), coreDb });
  const years = new Map<number, number>();
  const distinctSpecies = new Set<string>();
  for (const entry of entries) {
    years.set(entry.observedYear, (years.get(entry.observedYear) ?? 0) + 1);
    for (const species of entry.speciesList) {
      const key = nameKeyOf(species);
      if (key) distinctSpecies.add(key);
    }
  }
  return json(
    {
      ok: true,
      placeId,
      count: entries.length,
      speciesCount: distinctSpecies.size,
      years: Array.from(years.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([year, count]) => ({ year, count })),
      entries: entries.map(toPublicNotebookTimelineItem),
    },
    200,
    NO_STORE
  );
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
  const profiles = await resolveProfileDisplayNames(obsDb, coreDb, needsProfile);
  const pagesByEntry = await loadActivePagesForEntries(obsDb, rows.map((r) => r.entry_id));
  const entries = rows.map((row) => {
    const publicPages = filterPublicSurfacePages(row, pagesByEntry.get(row.entry_id) ?? []);
    return {
      ...toEntryView(row, lang, profiles.get(row.owner_user_id) ?? ""),
      pages: publicPages,
    };
  });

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

// ---------------------------------------------------------------------------
// Scan page image pipeline (PR3: attach, remove, privacy-verify, gated image)

export function notebookPrivatePageKey(entryId: string, pageAssetId: string, ext: string): string {
  return `notebooks/private/${entryId}/${pageAssetId}.${ext}`;
}

export function notebookPublicDerivativeKey(entryId: string, pageAssetId: string): string {
  return `notebooks/public/${entryId}/${pageAssetId}.webp`;
}

export function notebookPageImageUrl(entryId: string, pageAssetId: string): string {
  return `/api/v1/notebooks/${encodeURIComponent(entryId)}/pages/${encodeURIComponent(pageAssetId)}/image`;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readImageDimensions(buffer: ArrayBuffer, mime: string): { width: number | null; height: number | null } {
  const b = new Uint8Array(buffer);
  const view = new DataView(buffer);
  try {
    if (mime === "image/png" && b.length >= 24) {
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      return width > 0 && height > 0 ? { width, height } : { width: null, height: null };
    }
    if (mime === "image/jpeg" && b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
      let offset = 2;
      while (offset + 4 <= b.length) {
        if (b[offset] !== 0xff) break;
        while (offset < b.length && b[offset] === 0xff) offset++;
        if (offset >= b.length) break;
        const marker = b[offset++]!;
        if (marker === 0xd9 || marker === 0xda) break;
        if (offset + 2 > b.length) break;
        const length = view.getUint16(offset, false);
        if (length < 2 || offset + length > b.length) break;
        if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && length >= 7) {
          const height = view.getUint16(offset + 3, false);
          const width = view.getUint16(offset + 5, false);
          return width > 0 && height > 0 ? { width, height } : { width: null, height: null };
        }
        offset += length;
      }
      return { width: null, height: null };
    }
    if (mime === "image/webp" && b.length >= 20) {
      let offset = 12;
      while (offset + 8 <= b.length) {
        const kind = String.fromCharCode(b[offset]!, b[offset + 1]!, b[offset + 2]!, b[offset + 3]!);
        const size = view.getUint32(offset + 4, true);
        const end = offset + 8 + size + (size % 2);
        if (end > b.length) break;
        if (kind === "VP8 " && size >= 10) {
          const width = view.getUint16(offset + 14, true) & 0x3fff;
          const height = view.getUint16(offset + 16, true) & 0x3fff;
          return width > 0 && height > 0 ? { width, height } : { width: null, height: null };
        }
        if (kind === "VP8L" && size >= 5) {
          const bits = view.getUint32(offset + 9, true);
          const width = (bits & 0x3fff) + 1;
          const height = ((bits >>> 14) & 0x3fff) + 1;
          return width > 0 && height > 0 ? { width, height } : { width: null, height: null };
        }
        if (kind === "VP8X" && size === 10) {
          const width = 1 + b[offset + 12]! + (b[offset + 13]! << 8) + (b[offset + 14]! << 16);
          const height = 1 + b[offset + 15]! + (b[offset + 16]! << 8) + (b[offset + 17]! << 16);
          return width > 0 && height > 0 ? { width, height } : { width: null, height: null };
        }
        offset = end;
      }
    }
  } catch {
    return { width: null, height: null };
  }
  return { width: null, height: null };
}

async function isPlaceOwnerOrSteward(obsDb: ObsDb, placeId: string | null, userId: string | null): Promise<boolean> {
  if (!placeId || !userId) return false;
  try {
    const row = await obsDb
      .prepare(
        `SELECT role
           FROM field_managers
          WHERE field_id = ?
            AND user_id = ?
            AND role IN ('owner', 'steward')
            AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
          LIMIT 1`
      )
      .bind(placeId, userId)
      .first<{ role: string }>();
    return Boolean(row);
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

async function resolveEntryAccess(
  obsDb: ObsDb,
  session: NotebookSessionLike,
  entry: FieldNotebookEntryRow
): Promise<NotebookEntryAccess> {
  const userId = activeUserId(session);
  const event = entry.event_session_id ? await loadEventSession(obsDb, entry.event_session_id) : null;
  const roles = await resolveEventRoles(obsDb, session, event);
  const isOwner = Boolean(userId && entry.owner_user_id === userId);
  const isPlaceSteward = await isPlaceOwnerOrSteward(obsDb, entry.place_id, userId);

  const withdrawn = entry.publication_state === "withdrawn";
  const isPubliclyVisible =
    !withdrawn &&
    entry.publication_state === "published" &&
    entry.visibility_scope === "public" &&
    entry.safety_gate_status === "pass";
  const isParticipantVisible =
    !withdrawn &&
    entry.publication_state === "published" &&
    entry.visibility_scope === "event_participants" &&
    (entry.safety_gate_status === "pass" || entry.safety_gate_status === "restrict_event_only") &&
    (isOwner || roles.isEventMember);
  const isPrivileged =
    !withdrawn &&
    (isOwner || (Boolean(entry.event_session_id) && roles.isEventOrganizer) || roles.isAdmin);

  const canVisualVerify =
    !withdrawn &&
    ((Boolean(entry.event_session_id) && roles.isEventOrganizer) ||
      roles.isAdmin ||
      isPlaceSteward ||
      (!entry.event_session_id && isOwner));

  return {
    userId,
    isOwner,
    isAdmin: roles.isAdmin,
    isEventOrganizer: roles.isEventOrganizer,
    isAcceptedEventHost: roles.isAcceptedEventHost,
    isEventMember: roles.isEventMember,
    isPlaceSteward,
    canViewEntry: isPubliclyVisible || isParticipantVisible || isPrivileged,
    canManageEntry: isPrivileged,
    isPrivilegedImageViewer: isPrivileged,
    canVisualVerify,
  };
}

function isValidPrivateOriginalKey(entryId: string, pageAssetId: string, key: string): boolean {
  const prefix = `notebooks/private/${entryId}/${pageAssetId}.`;
  return key.startsWith(prefix) && ["jpg", "png", "webp"].includes(key.slice(prefix.length));
}

export function isFieldNotebookPagePubliclyDeliverable(
  page: Pick<
    FieldNotebookPageRow,
    | "entry_id"
    | "page_asset_id"
    | "deleted_at"
    | "public_display_consent"
    | "image_privacy_status"
    | "image_privacy_method"
    | "image_privacy_verified_at"
    | "public_derivative_key"
  >
): boolean {
  if (page.deleted_at !== null) return false;
  if (Number(page.public_display_consent) !== 1) return false;
  if (page.image_privacy_status !== "no_person_verified" && page.image_privacy_status !== "redacted_verified") {
    return false;
  }
  if (!page.image_privacy_method || !page.image_privacy_verified_at) return false;
  if (!page.public_derivative_key) return false;
  return page.public_derivative_key === notebookPublicDerivativeKey(page.entry_id, page.page_asset_id);
}

/**
 * Single source of truth for notebook scan image delivery and thumbnail visibility.
 * - Withdrawn entry or deleted page -> denied (404) for ALL subjects.
 * - Privileged viewer (entry owner, event organizer, global admin) -> original with `private, no-store`.
 * - General / participant viewer -> public WebP derivative ONLY when entry is viewable AND
 *   public_display_consent=1 AND verified status AND public_derivative_key present; otherwise 404.
 */
export function resolveFieldNotebookPageImageAccess(
  entry: Pick<FieldNotebookEntryRow, "entry_id" | "publication_state" | "visibility_scope">,
  page: FieldNotebookPageRow,
  access: Pick<NotebookEntryAccess, "canViewEntry" | "isPrivilegedImageViewer">
): NotebookPageImageDelivery {
  if (entry.publication_state === "withdrawn") return { allowed: false };
  if (page.deleted_at !== null || page.entry_id !== entry.entry_id) return { allowed: false };
  if (!access.canViewEntry) return { allowed: false };

  if (access.isPrivilegedImageViewer) {
    if (!page.original_object_key || !isValidPrivateOriginalKey(entry.entry_id, page.page_asset_id, page.original_object_key)) {
      return { allowed: false };
    }
    return {
      allowed: true,
      variant: "original",
      objectKey: page.original_object_key,
      contentType: ALLOWED_PAGE_MIMES.has(page.mime) ? page.mime : "application/octet-stream",
      cacheControl: "private, no-store",
    };
  }

  if (!isFieldNotebookPagePubliclyDeliverable(page)) {
    return { allowed: false };
  }
  return {
    allowed: true,
    variant: "public_derivative",
    objectKey: page.public_derivative_key!,
    contentType: "image/webp",
    cacheControl: "private, no-store",
  };
}

function toPageView(
  entry: Pick<FieldNotebookEntryRow, "entry_id" | "publication_state" | "visibility_scope">,
  page: FieldNotebookPageRow
): FieldNotebookPageView {
  const publicDelivery = resolveFieldNotebookPageImageAccess(entry, page, {
    canViewEntry: entry.publication_state !== "withdrawn",
    isPrivilegedImageViewer: false,
  });
  return {
    pageAssetId: page.page_asset_id,
    entryId: page.entry_id,
    pageOrder: Number(page.page_order),
    mime: page.mime,
    bytes: Number(page.bytes),
    width: page.width === null || page.width === undefined ? null : Number(page.width),
    height: page.height === null || page.height === undefined ? null : Number(page.height),
    sha256: page.sha256,
    exifScrubState: page.exif_scrub_state,
    imagePrivacyStatus: page.image_privacy_status,
    imagePrivacyMethod: page.image_privacy_method,
    imagePrivacyVerifiedBy: page.image_privacy_verified_by,
    imagePrivacyVerifiedAt: page.image_privacy_verified_at,
    publicDisplayConsent: Number(page.public_display_consent) === 1,
    hasPublicDerivative: Boolean(page.public_derivative_key),
    publiclyDeliverable: publicDelivery.allowed,
    imageUrl: notebookPageImageUrl(page.entry_id, page.page_asset_id),
    createdAt: page.created_at,
  };
}

function filterPagesForViewer(
  entry: Pick<FieldNotebookEntryRow, "entry_id" | "publication_state" | "visibility_scope">,
  pages: readonly FieldNotebookPageRow[],
  access: Pick<NotebookEntryAccess, "canViewEntry" | "isPrivilegedImageViewer">
): FieldNotebookPageView[] {
  const out: FieldNotebookPageView[] = [];
  for (const page of pages) {
    const delivery = resolveFieldNotebookPageImageAccess(entry, page, access);
    if (delivery.allowed) {
      out.push(toPageView(entry, page));
    }
  }
  return out;
}

function filterPublicSurfacePages(
  entry: Pick<FieldNotebookEntryRow, "entry_id" | "publication_state" | "visibility_scope">,
  pages: readonly FieldNotebookPageRow[]
): FieldNotebookPageView[] {
  return filterPagesForViewer(entry, pages, {
    canViewEntry: entry.publication_state !== "withdrawn",
    isPrivilegedImageViewer: false,
  });
}

async function loadActivePageRow(
  obsDb: ObsDb,
  entryId: string,
  pageAssetId: string
): Promise<FieldNotebookPageRow | null> {
  return obsDb
    .prepare(
      `SELECT ${PAGE_SELECT_COLUMNS}
         FROM field_notebook_pages
        WHERE entry_id = ? AND page_asset_id = ? AND deleted_at IS NULL
        LIMIT 1`
    )
    .bind(entryId, pageAssetId)
    .first<FieldNotebookPageRow>();
}

async function loadActivePagesForEntry(obsDb: ObsDb, entryId: string): Promise<FieldNotebookPageRow[]> {
  try {
    const res = await obsDb
      .prepare(
        `SELECT ${PAGE_SELECT_COLUMNS}
           FROM field_notebook_pages
          WHERE entry_id = ? AND deleted_at IS NULL
          ORDER BY page_order ASC, created_at ASC, page_asset_id ASC`
      )
      .bind(entryId)
      .all<FieldNotebookPageRow>();
    return res.results ?? [];
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

async function loadActivePagesForEntries(
  obsDb: ObsDb,
  entryIds: readonly string[]
): Promise<Map<string, FieldNotebookPageRow[]>> {
  const map = new Map<string, FieldNotebookPageRow[]>();
  const uniqueIds = Array.from(new Set(entryIds.filter(Boolean)));
  if (uniqueIds.length === 0) return map;
  try {
    for (let offset = 0; offset < uniqueIds.length; offset += SPECIES_QUERY_CHUNK) {
      const chunk = uniqueIds.slice(offset, offset + SPECIES_QUERY_CHUNK);
      const placeholders = chunk.map(() => "?").join(", ");
      const res = await obsDb
        .prepare(
          `SELECT ${PAGE_SELECT_COLUMNS}
             FROM field_notebook_pages
            WHERE entry_id IN (${placeholders}) AND deleted_at IS NULL
            ORDER BY entry_id ASC, page_order ASC, created_at ASC, page_asset_id ASC`
        )
        .bind(...chunk)
        .all<FieldNotebookPageRow>();
      for (const row of res.results ?? []) {
        const list = map.get(row.entry_id) ?? [];
        list.push(row);
        map.set(row.entry_id, list);
      }
    }
  } catch (error) {
    if (isMissingSchemaError(error)) return map;
    throw error;
  }
  return map;
}

export async function handleFieldNotebookPageAttach(
  request: Request,
  session: NotebookSessionLike,
  env: Pick<Env, "OBS_DB" | "ASSET_BUCKET">,
  entryId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);

  const entry = await loadEntryRow(env.OBS_DB, entryId);
  if (!entry || entry.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const access = await resolveEntryAccess(env.OBS_DB, session, entry);
  if (!access.canManageEntry) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return json({ ok: false, error: "multipart_required" }, 400, NO_STORE);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ ok: false, error: "invalid_multipart" }, 400, NO_STORE);
  }

  const uploadedBlobs: Blob[] = [];
  for (const fieldName of ["file", "files", "image"]) {
    for (const item of formData.getAll(fieldName)) {
      if (item && typeof item === "object" && typeof (item as Blob).arrayBuffer === "function") {
        uploadedBlobs.push(item as Blob);
      }
    }
  }
  if (uploadedBlobs.length === 0) {
    return json({ ok: false, error: "file_required" }, 400, NO_STORE);
  }

  const existingPages = await loadActivePagesForEntry(env.OBS_DB, entryId);
  if (existingPages.length + uploadedBlobs.length > NOTEBOOK_MAX_PAGES_PER_ENTRY) {
    return json(
      { ok: false, error: "max_pages_exceeded", maxPages: NOTEBOOK_MAX_PAGES_PER_ENTRY },
      400,
      NO_STORE
    );
  }

  let basePageOrder = existingPages.reduce((max, row) => Math.max(max, Number(row.page_order) + 1), 0);
  const rawPageOrder = formData.get("pageOrder");
  if (uploadedBlobs.length === 1 && typeof rawPageOrder === "string" && rawPageOrder.trim() !== "") {
    const parsedOrder = Number(rawPageOrder.trim());
    if (!Number.isInteger(parsedOrder) || parsedOrder < 0) {
      return json({ ok: false, error: "invalid_page_order" }, 400, NO_STORE);
    }
    basePageOrder = parsedOrder;
  }

  type PreparedPage = {
    pageAssetId: string;
    pageOrder: number;
    originalObjectKey: string;
    mime: string;
    bytes: ArrayBuffer;
    width: number | null;
    height: number | null;
    sha256: string;
  };

  // Validate and strip metadata for ALL files before writing anything to R2 or D1 (no partial saves).
  const prepared: PreparedPage[] = [];
  for (let i = 0; i < uploadedBlobs.length; i++) {
    const blob = uploadedBlobs[i]!;
    const declaredMime = (blob.type || "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
    if (!ALLOWED_PAGE_MIMES.has(declaredMime)) {
      return json({ ok: false, error: "unsupported_media_type" }, 400, NO_STORE);
    }
    if (blob.size <= 0) {
      return json({ ok: false, error: "empty_file" }, 400, NO_STORE);
    }
    if (blob.size > NOTEBOOK_MAX_PAGE_BYTES) {
      return json(
        { ok: false, error: "file_too_large", maxBytes: NOTEBOOK_MAX_PAGE_BYTES },
        400,
        NO_STORE
      );
    }

    const rawBytes = await blob.arrayBuffer();
    if (rawBytes.byteLength <= 0) {
      return json({ ok: false, error: "empty_file" }, 400, NO_STORE);
    }
    if (rawBytes.byteLength > NOTEBOOK_MAX_PAGE_BYTES) {
      return json(
        { ok: false, error: "file_too_large", maxBytes: NOTEBOOK_MAX_PAGE_BYTES },
        400,
        NO_STORE
      );
    }

    let scrubbed: { bytes: ArrayBuffer; mime: string };
    try {
      scrubbed = removePhotoMetadata(rawBytes, declaredMime);
    } catch {
      return json({ ok: false, error: "photo_format_invalid" }, 400, NO_STORE);
    }
    if (!ALLOWED_PAGE_MIMES.has(scrubbed.mime) || scrubbed.bytes.byteLength <= 0 || scrubbed.bytes.byteLength > NOTEBOOK_MAX_PAGE_BYTES) {
      return json({ ok: false, error: "photo_format_invalid" }, 400, NO_STORE);
    }

    const ext = MIME_TO_EXT[scrubbed.mime];
    if (!ext) {
      return json({ ok: false, error: "photo_format_invalid" }, 400, NO_STORE);
    }
    const pageAssetId = newId("nbp");
    const sha256 = await sha256Hex(scrubbed.bytes);
    const dims = readImageDimensions(scrubbed.bytes, scrubbed.mime);
    prepared.push({
      pageAssetId,
      pageOrder: basePageOrder + i,
      originalObjectKey: notebookPrivatePageKey(entryId, pageAssetId, ext),
      mime: scrubbed.mime,
      bytes: scrubbed.bytes,
      width: dims.width,
      height: dims.height,
      sha256,
    });
  }

  const uploadedKeys: string[] = [];
  const cleanupR2 = async () => {
    for (const key of uploadedKeys) {
      await env.ASSET_BUCKET.delete(key).catch(() => undefined);
    }
  };

  try {
    for (const item of prepared) {
      await env.ASSET_BUCKET.put(item.originalObjectKey, item.bytes, {
        httpMetadata: {
          contentType: item.mime,
          cacheControl: "private, no-store",
        },
        customMetadata: {
          entryId,
          pageAssetId: item.pageAssetId,
          exifScrubState: "scrubbed",
          sha256: item.sha256,
        },
      });
      uploadedKeys.push(item.originalObjectKey);
    }
  } catch {
    await cleanupR2();
    return json({ ok: false, error: "storage_unavailable" }, 503, NO_STORE);
  }

  const actorLabel = (session?.displayName ?? "").trim();
  const statements: D1PreparedStatement[] = [];
  for (const item of prepared) {
    statements.push(
      env.OBS_DB
        .prepare(
          `INSERT INTO field_notebook_pages (
             page_asset_id, entry_id, page_order, original_object_key, public_derivative_key,
             mime, bytes, width, height, sha256,
             exif_scrub_state, image_privacy_status, public_display_consent
           )
           SELECT ?, ?, ?, ?, NULL,
                  ?, ?, ?, ?, ?,
                  'scrubbed', 'pending', 0
            WHERE (SELECT COUNT(*) FROM field_notebook_pages WHERE entry_id = ? AND deleted_at IS NULL) < ?
              AND EXISTS (SELECT 1 FROM field_notebook_entries WHERE entry_id = ? AND publication_state <> 'withdrawn')`
        )
        .bind(
          item.pageAssetId,
          entryId,
          item.pageOrder,
          item.originalObjectKey,
          item.mime,
          item.bytes.byteLength,
          item.width,
          item.height,
          item.sha256,
          entryId,
          NOTEBOOK_MAX_PAGES_PER_ENTRY,
          entryId
        )
    );
  }

  try {
    await env.OBS_DB.batch(statements);
  } catch {
    await cleanupR2();
    return json({ ok: false, error: "page_save_failed" }, 500, NO_STORE);
  }

  const savedRows: FieldNotebookPageRow[] = [];
  for (const item of prepared) {
    const saved = await loadActivePageRow(env.OBS_DB, entryId, item.pageAssetId);
    if (saved) savedRows.push(saved);
  }
  if (savedRows.length !== prepared.length) {
    // Concurrent limit hit or entry withdrawn in flight: clean up any partial inserts and R2 objects.
    const rollbackStmts = savedRows.map((row) =>
      env.OBS_DB
        .prepare("DELETE FROM field_notebook_pages WHERE entry_id = ? AND page_asset_id = ?")
        .bind(entryId, row.page_asset_id)
    );
    if (rollbackStmts.length > 0) {
      await env.OBS_DB.batch(rollbackStmts).catch(() => undefined);
    }
    await cleanupR2();
    const currentEntry = await loadEntryRow(env.OBS_DB, entryId);
    if (!currentEntry || currentEntry.publication_state === "withdrawn") {
      return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
    }
    return json(
      { ok: false, error: "max_pages_exceeded", maxPages: NOTEBOOK_MAX_PAGES_PER_ENTRY },
      400,
      NO_STORE
    );
  }

  const auditStmts = savedRows.map((row) =>
    auditStatement(env.OBS_DB, entryId, userId, actorLabel, "attach_page", {
      pageAssetId: row.page_asset_id,
      pageOrder: Number(row.page_order),
      mime: row.mime,
      bytes: Number(row.bytes),
      width: row.width,
      height: row.height,
      sha256: row.sha256,
      exifScrubState: row.exif_scrub_state,
    })
  );
  await env.OBS_DB.batch(auditStmts);

  const views = savedRows.map((row) => toPageView(entry, row));
  return json(
    {
      ok: true,
      page: views[0],
      pages: views,
    },
    201,
    NO_STORE
  );
}

export async function handleFieldNotebookPageRemove(
  _request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string,
  pageAssetId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);

  const entry = await loadEntryRow(obsDb, entryId);
  if (!entry || entry.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const access = await resolveEntryAccess(obsDb, session, entry);
  if (!access.canManageEntry) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  const page = await loadActivePageRow(obsDb, entryId, pageAssetId);
  if (!page) {
    return json({ ok: false, error: "page_not_found" }, 404, NO_STORE);
  }

  const actorLabel = (session?.displayName ?? "").trim();
  // Logical delete only; never physically delete R2 objects.
  await obsDb.batch([
    obsDb
      .prepare(
        `UPDATE field_notebook_pages
            SET deleted_at = CURRENT_TIMESTAMP
          WHERE entry_id = ? AND page_asset_id = ? AND deleted_at IS NULL`
      )
      .bind(entryId, pageAssetId),
    auditStatement(obsDb, entryId, userId, actorLabel, "remove_page", {
      pageAssetId,
      pageOrder: Number(page.page_order),
      hadPublicDerivative: Boolean(page.public_derivative_key),
    }),
  ]);

  return json({ ok: true, entryId, pageAssetId, deleted: true }, 200, NO_STORE);
}

async function renderVerifiedPublicWebpDerivative(
  env: Pick<Env, "ASSET_BUCKET"> & Partial<Pick<Env, "IMAGES">>,
  page: FieldNotebookPageRow
): Promise<
  | { ok: true; bytes: ArrayBuffer; inspectionVersion: string }
  | { ok: false; status: number; error: string }
> {
  const images = env.IMAGES;
  if (!images) {
    return { ok: false, status: 503, error: "images_binding_unavailable" };
  }
  const original = await env.ASSET_BUCKET.get(page.original_object_key);
  if (!original?.body) {
    return { ok: false, status: 422, error: "private_media_unavailable" };
  }
  const originalBytes = await new Response(original.body).arrayBuffer();
  if (originalBytes.byteLength <= 0 || originalBytes.byteLength > NOTEBOOK_MAX_PAGE_BYTES) {
    return { ok: false, status: 422, error: "private_media_invalid" };
  }
  if ((await sha256Hex(originalBytes)) !== page.sha256) {
    return { ok: false, status: 409, error: "source_media_changed" };
  }

  let outputResponse: Response;
  try {
    const output = await images
      .input(new Response(originalBytes.slice(0)).body!)
      .transform({
        width: NOTEBOOK_DERIVATIVE_MAX_LONG_EDGE,
        height: NOTEBOOK_DERIVATIVE_MAX_LONG_EDGE,
        fit: "scale-down",
      })
      .output({ format: "image/webp", quality: 82, anim: false });
    outputResponse = output.response();
  } catch {
    return { ok: false, status: 503, error: "image_transform_failed" };
  }

  const contentType = ((outputResponse.headers.get("content-type") ?? "").split(";", 1)[0] ?? "")
    .trim()
    .toLowerCase();
  if (!outputResponse.ok || contentType !== "image/webp") {
    return { ok: false, status: 502, error: "image_transform_invalid_response" };
  }

  const derivativeBytes = await outputResponse.arrayBuffer();
  if (derivativeBytes.byteLength <= 0 || derivativeBytes.byteLength > NOTEBOOK_MAX_PAGE_BYTES) {
    return { ok: false, status: 502, error: "image_transform_empty_output" };
  }

  const inspection = inspectPublicDerivativeMetadata(derivativeBytes, contentType);
  const verifiedMeta = {
    ...inspection,
    tool: "cloudflare-images-public-derivative-v1",
  };
  if (
    !isCurrentPublicImageDerivativeMetadata(verifiedMeta) ||
    inspection.gpsExifPresent ||
    inspection.exifPresent ||
    inspection.gpsPresent ||
    inspection.xmpPresent ||
    inspection.exactCoordinateLiteralPresent
  ) {
    return { ok: false, status: 422, error: "derivative_privacy_check_failed" };
  }

  return { ok: true, bytes: derivativeBytes, inspectionVersion: inspection.inspectionVersion };
}

export async function handleFieldNotebookPagePrivacyVerify(
  request: Request,
  session: NotebookSessionLike,
  env: Pick<Env, "OBS_DB" | "ASSET_BUCKET"> & Partial<Pick<Env, "IMAGES" | "GEMINI_API_KEY">>,
  entryId: string,
  pageAssetId: string,
  options: { fetcher?: typeof fetch } = {}
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);

  const entry = await loadEntryRow(env.OBS_DB, entryId);
  if (!entry || entry.publication_state === "withdrawn") {
    return json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE);
  }

  const access = await resolveEntryAccess(env.OBS_DB, session, entry);
  if (!access.canManageEntry && !access.isPlaceSteward) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);

  const rawMode = body.mode;
  let mode: "auto" | "visual" | "withhold";
  if (rawMode === undefined || rawMode === null || rawMode === "") {
    mode = body.privacyConfirmed !== undefined || body.rightsConfirmed !== undefined ? "visual" : "auto";
  } else if (rawMode === "auto" || rawMode === "visual" || rawMode === "withhold") {
    mode = rawMode;
  } else {
    return json({ ok: false, error: "invalid_verification_mode" }, 400, NO_STORE);
  }

  if (body.publicDisplayConsent !== undefined && typeof body.publicDisplayConsent !== "boolean") {
    return json({ ok: false, error: "invalid_public_display_consent" }, 400, NO_STORE);
  }

  if (
    body.status !== undefined &&
    body.status !== "no_person_verified" &&
    body.status !== "redacted_verified"
  ) {
    return json({ ok: false, error: "invalid_privacy_status" }, 400, NO_STORE);
  }

  const clientFacePrivacy =
    typeof body.clientFacePrivacy === "string" ? body.clientFacePrivacy.trim() : "";
  const targetStatus: "no_person_verified" | "redacted_verified" =
    body.status === "no_person_verified" || body.status === "redacted_verified"
      ? body.status
      : clientFacePrivacy === "redacted"
        ? "redacted_verified"
        : "no_person_verified";

  const note = cleanOptionalString(body.note, 500);
  if (note === null) {
    return json({ ok: false, error: "invalid_note" }, 400, NO_STORE);
  }

  const page = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
  if (!page) {
    return json({ ok: false, error: "page_not_found" }, 404, NO_STORE);
  }

  const actorLabel = (session?.displayName ?? "").trim();

  if (mode === "withhold") {
    await env.OBS_DB.batch([
      env.OBS_DB
        .prepare(
          `UPDATE field_notebook_pages
              SET image_privacy_status = 'withheld',
                  image_privacy_method = ?,
                  image_privacy_verified_by = ?,
                  image_privacy_verified_at = CURRENT_TIMESTAMP,
                  public_derivative_key = NULL,
                  public_display_consent = 0
            WHERE entry_id = ? AND page_asset_id = ? AND deleted_at IS NULL`
        )
        .bind(NOTEBOOK_WITHHOLD_PRIVACY_METHOD, userId, entryId, pageAssetId),
      auditStatement(env.OBS_DB, entryId, userId, actorLabel, "verify_image_privacy", {
        pageAssetId,
        mode: "withhold",
        status: "withheld",
        method: NOTEBOOK_WITHHOLD_PRIVACY_METHOD,
        verifiedBy: userId,
        publicDisplayConsent: false,
        ...(note ? { note } : {}),
      }),
    ]);
    const updated = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
    if (!updated) return json({ ok: false, error: "page_not_found" }, 404, NO_STORE);
    return json({ ok: true, page: toPageView(entry, updated) }, 200, NO_STORE);
  }

  let method: string;
  if (mode === "visual") {
    if (!access.canVisualVerify) {
      return json(
        { ok: false, error: access.isOwner ? "organizer_approval_required" : "forbidden" },
        403,
        NO_STORE
      );
    }
    if (body.privacyConfirmed !== true || body.rightsConfirmed !== true) {
      return json(
        { ok: false, error: "rights_and_visual_privacy_confirmation_required" },
        400,
        NO_STORE
      );
    }
    const isOrganizerOrAdminOrSteward =
      (Boolean(entry.event_session_id) && access.isEventOrganizer) ||
      access.isAdmin ||
      access.isPlaceSteward;
    method = isOrganizerOrAdminOrSteward
      ? NOTEBOOK_ORGANIZER_VISUAL_PRIVACY_METHOD
      : NOTEBOOK_OWNER_VISUAL_PRIVACY_METHOD;
  } else {
    if (!access.canManageEntry) {
      return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
    }
    method =
      targetStatus === "redacted_verified"
        ? NOTEBOOK_MEDIAPIPE_GEMINI_PRIVACY_METHOD
        : DISCOVERY_AUTO_PRIVACY_METHOD;
  }

  // Generate and inspect WebP derivative in memory BEFORE persisting anything to R2 or DB.
  const derivative = await renderVerifiedPublicWebpDerivative(env, page);
  if (!derivative.ok) {
    return json({ ok: false, error: derivative.error }, derivative.status, NO_STORE);
  }

  if (mode === "auto") {
    const verdict = await screenDiscoveryPhoto(
      env.GEMINI_API_KEY,
      derivative.bytes,
      "",
      options.fetcher
    );
    if (!verdict.clear || verdict.reason !== "clear") {
      if (verdict.reason === "unavailable") {
        return json(
          { ok: false, error: "privacy_screening_unavailable", reason: verdict.reason },
          503,
          NO_STORE
        );
      }
      if (verdict.reason === "uncertain") {
        return json(
          { ok: false, error: "privacy_screening_uncertain", reason: verdict.reason },
          409,
          NO_STORE
        );
      }
      await env.OBS_DB.batch([
        env.OBS_DB
          .prepare(
            `UPDATE field_notebook_pages
                SET image_privacy_status = 'flagged',
                    image_privacy_method = ?,
                    image_privacy_verified_by = ?,
                    image_privacy_verified_at = CURRENT_TIMESTAMP,
                    public_derivative_key = NULL,
                    public_display_consent = 0
              WHERE entry_id = ? AND page_asset_id = ? AND deleted_at IS NULL`
          )
          .bind(method, userId, entryId, pageAssetId),
        auditStatement(env.OBS_DB, entryId, userId, actorLabel, "verify_image_privacy", {
          pageAssetId,
          mode: "auto",
          status: "flagged",
          reason: verdict.reason,
          method,
          verifiedBy: userId,
          publicDisplayConsent: false,
          ...(note ? { note } : {}),
        }),
      ]);
      const flaggedRow = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
      return json(
        {
          ok: false,
          error: "image_privacy_flagged",
          reason: verdict.reason,
          ...(flaggedRow ? { page: toPageView(entry, flaggedRow) } : {}),
        },
        422,
        NO_STORE
      );
    }
  }

  const publicDerivativeKey = notebookPublicDerivativeKey(entryId, pageAssetId);
  const derivativeSha256 = await sha256Hex(derivative.bytes);
  try {
    await env.ASSET_BUCKET.put(publicDerivativeKey, derivative.bytes, {
      httpMetadata: {
        contentType: "image/webp",
        cacheControl: "private, no-store",
      },
      customMetadata: {
        entryId,
        pageAssetId,
        tool: "cloudflare-images-public-derivative-v1",
        inspectionVersion: derivative.inspectionVersion,
        scannedContainer: "webp",
        privacyStatus: targetStatus,
        privacyMethod: method,
        sha256: derivativeSha256,
      },
    });
  } catch {
    return json({ ok: false, error: "storage_unavailable" }, 503, NO_STORE);
  }

  const nextConsent =
    typeof body.publicDisplayConsent === "boolean"
      ? body.publicDisplayConsent
        ? 1
        : 0
      : Number(page.public_display_consent) === 1
        ? 1
        : 0;

  try {
    await env.OBS_DB.batch([
      env.OBS_DB
        .prepare(
          `UPDATE field_notebook_pages
              SET image_privacy_status = ?,
                  image_privacy_method = ?,
                  image_privacy_verified_by = ?,
                  image_privacy_verified_at = CURRENT_TIMESTAMP,
                  public_derivative_key = ?,
                  public_display_consent = ?
            WHERE entry_id = ? AND page_asset_id = ? AND deleted_at IS NULL
              AND EXISTS (SELECT 1 FROM field_notebook_entries WHERE entry_id = ? AND publication_state <> 'withdrawn')`
        )
        .bind(
          targetStatus,
          method,
          userId,
          publicDerivativeKey,
          nextConsent,
          entryId,
          pageAssetId,
          entryId
        ),
      auditStatement(env.OBS_DB, entryId, userId, actorLabel, "verify_image_privacy", {
        pageAssetId,
        mode,
        status: targetStatus,
        method,
        verifiedBy: userId,
        publicDisplayConsent: nextConsent === 1,
        publicDerivativeKey,
        derivativeBytes: derivative.bytes.byteLength,
        derivativeSha256,
        inspectionVersion: derivative.inspectionVersion,
        ...(note ? { note } : {}),
      }),
    ]);
  } catch {
    await env.ASSET_BUCKET.delete(publicDerivativeKey).catch(() => undefined);
    return json({ ok: false, error: "privacy_verify_save_failed" }, 500, NO_STORE);
  }

  const updated = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
  const currentEntry = await loadEntryRow(env.OBS_DB, entryId);
  if (
    !updated ||
    !currentEntry ||
    currentEntry.publication_state === "withdrawn" ||
    updated.public_derivative_key !== publicDerivativeKey
  ) {
    await env.ASSET_BUCKET.delete(publicDerivativeKey).catch(() => undefined);
    return json({ ok: false, error: "page_state_changed" }, 409, NO_STORE);
  }

  return json({ ok: true, page: toPageView(currentEntry, updated) }, 200, NO_STORE);
}

export async function handleFieldNotebookPageImageGet(
  _request: Request,
  session: NotebookSessionLike,
  env: Pick<Env, "OBS_DB" | "ASSET_BUCKET">,
  entryId: string,
  pageAssetId: string
): Promise<Response> {
  const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });

  const entry = await loadEntryRow(env.OBS_DB, entryId);
  if (!entry || entry.publication_state === "withdrawn") return notFound();

  const page = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
  if (!page || page.deleted_at !== null) return notFound();

  const access = await resolveEntryAccess(env.OBS_DB, session, entry);
  const delivery = resolveFieldNotebookPageImageAccess(entry, page, access);
  if (!delivery.allowed) return notFound();

  const object = await env.ASSET_BUCKET.get(delivery.objectKey);
  if (!object?.body) return notFound();

  // Re-check entry/page state after R2 retrieval to prevent stale delivery on concurrent withdraw/delete.
  const latestEntry = await loadEntryRow(env.OBS_DB, entryId);
  const latestPage = await loadActivePageRow(env.OBS_DB, entryId, pageAssetId);
  if (!latestEntry || !latestPage) return notFound();
  const latestAccess = await resolveEntryAccess(env.OBS_DB, session, latestEntry);
  const latestDelivery = resolveFieldNotebookPageImageAccess(latestEntry, latestPage, latestAccess);
  if (!latestDelivery.allowed || latestDelivery.objectKey !== delivery.objectKey) {
    return notFound();
  }

  return new Response(object.body, {
    status: 200,
    headers: {
      "content-type": delivery.contentType,
      "cache-control": delivery.cacheControl,
      "x-content-type-options": "nosniff",
      "x-notebook-image-variant": delivery.variant,
    },
  });
}

export const NOTEBOOK_IMPORT_MAX_ENTRIES = 50;

export async function handleFieldNotebooksImport(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  coreDb?: CoreDb
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  const items = body.entries;
  if (!Array.isArray(items) || items.length === 0) {
    return json({ ok: false, error: "entries_required" }, 400, NO_STORE);
  }
  if (items.length > NOTEBOOK_IMPORT_MAX_ENTRIES) {
    return json(
      { ok: false, error: "too_many_entries", maxEntries: NOTEBOOK_IMPORT_MAX_ENTRIES },
      400,
      NO_STORE
    );
  }

  const lang = resolveLang(request);
  const isAdmin = isGlobalAdmin(session);
  const stewardCache = new Map<string, boolean>();
  const scopeCheck: NotebookCreateScopeCheck = async ({ event, roles, requestedPlaceId }) => {
    if (isAdmin) return null;
    if (event && !roles?.isEventOrganizer) {
      return { status: 403, error: "forbidden_event_scope" };
    }
    if (requestedPlaceId && requestedPlaceId !== (event?.field_id?.trim() || null)) {
      let allowed = stewardCache.get(requestedPlaceId);
      if (allowed === undefined) {
        allowed = await isPlaceOwnerOrSteward(obsDb, requestedPlaceId, userId);
        stewardCache.set(requestedPlaceId, allowed);
      }
      if (!allowed) return { status: 403, error: "forbidden_place_scope" };
    }
    return null;
  };

  const importBatchId = newId("nbi");
  const results: Array<Record<string, unknown>> = [];
  let created = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      results.push({ index, ok: false, status: 400, error: "invalid_entry" });
      continue;
    }
    let outcome: NotebookCreateOutcome;
    try {
      outcome = await createFieldNotebookFromBody(item as Record<string, unknown>, session, userId, obsDb, coreDb, lang, {
        defaultIntakeChannel: "json_api",
        scopeCheck,
        importBatchId,
      });
    } catch {
      outcome = createFailure(500, "notebook_unavailable");
    }
    if (outcome.status === 201) {
      created += 1;
      const entry = outcome.payload.entry as FieldNotebookEntryView;
      results.push({
        index,
        ok: true,
        status: 201,
        entryId: entry.entryId,
        entry,
        piiFlaggedFields: outcome.payload.piiFlaggedFields,
      });
    } else {
      results.push({ index, ok: false, status: outcome.status, error: outcome.payload.error });
    }
  }

  return json(
    {
      ok: true,
      importBatchId,
      summary: { total: items.length, created, failed: items.length - created },
      results,
    },
    200,
    NO_STORE
  );
}

export async function handleFieldNotebooksImportRevert(
  _request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  importBatchId: string
): Promise<Response> {
  const userId = activeUserId(session);
  if (!userId) return unauthorized(session);

  const found = await obsDb
    .prepare(
      `SELECT entry_id, actor_user_id
         FROM field_notebook_audit
        WHERE action = 'create' AND json_extract(detail_json, '$.importBatchId') = ?
        ORDER BY entry_id ASC`
    )
    .bind(importBatchId)
    .all<{ entry_id: string; actor_user_id: string }>();
  const imported = found.results ?? [];
  if (imported.length === 0) return json({ ok: false, error: "import_not_found" }, 404, NO_STORE);
  if (imported.some((row) => row.actor_user_id !== userId)) {
    return json({ ok: false, error: "forbidden" }, 403, NO_STORE);
  }

  const actorLabel = (session?.displayName ?? "").trim();
  const statements = imported.flatMap(({ entry_id: entryId }) => {
    const auditId = newId("nba");
    return [
      obsDb
        .prepare(
          `INSERT INTO field_notebook_audit (audit_id, entry_id, actor_user_id, actor_label, action, detail_json)
           SELECT ?, e.entry_id, ?, ?, 'withdraw', ?
             FROM field_notebook_entries e
            WHERE e.entry_id = ?
              AND e.publication_state = 'draft'
              AND NOT EXISTS (SELECT 1 FROM field_notebook_audit a WHERE a.entry_id = e.entry_id AND a.action <> 'create')
              AND NOT EXISTS (SELECT 1 FROM field_notebook_pages p WHERE p.entry_id = e.entry_id)
              AND NOT EXISTS (SELECT 1 FROM field_notebook_observation_links l WHERE l.entry_id = e.entry_id)`
        )
        .bind(auditId, userId, actorLabel, JSON.stringify({ operation: "import_revert", importBatchId }), entryId),
      obsDb
        .prepare(
          `UPDATE field_notebook_entries
              SET publication_state = 'withdrawn',
                  visibility_scope = 'private',
                  withdrawn_at = CURRENT_TIMESTAMP,
                  updated_at = CURRENT_TIMESTAMP
            WHERE entry_id = ?
              AND EXISTS (SELECT 1 FROM field_notebook_audit WHERE audit_id = ?)`
        )
        .bind(entryId, auditId),
    ];
  });
  const outcomes = await obsDb.batch(statements);

  const results: Array<{ entryId: string; outcome: "withdrawn" | "already_withdrawn" | "kept_modified" }> = [];
  for (let index = 0; index < imported.length; index += 1) {
    const entryId = imported[index]!.entry_id;
    const updateResult = outcomes[index * 2 + 1] as { meta?: { changes?: number } } | undefined;
    if (Number(updateResult?.meta?.changes ?? 0) > 0) {
      results.push({ entryId, outcome: "withdrawn" });
      continue;
    }
    const current = await loadEntryRow(obsDb, entryId);
    results.push({ entryId, outcome: current?.publication_state === "withdrawn" ? "already_withdrawn" : "kept_modified" });
  }
  const count = (outcome: (typeof results)[number]["outcome"]) => results.filter((r) => r.outcome === outcome).length;

  return json(
    {
      ok: true,
      importBatchId,
      summary: {
        total: results.length,
        withdrawn: count("withdrawn"),
        alreadyWithdrawn: count("already_withdrawn"),
        keptModified: count("kept_modified"),
      },
      results,
    },
    200,
    NO_STORE
  );
}

export type FieldNotebookObservationLinkKind = "promoted_observation" | "co_recorded_observation";

export type FieldNotebookObservationLinkView = {
  linkId: string;
  entryId: string;
  observationId: string;
  linkKind: FieldNotebookObservationLinkKind;
  speciesName: string;
  createdByUserId: string;
  createdAt: string;
};

type FieldNotebookObservationLinkRow = {
  link_id: string;
  entry_id: string;
  observation_id: string;
  link_kind: FieldNotebookObservationLinkKind;
  species_name: string;
  created_by_user_id: string;
  created_at: string;
};

const MAX_LINK_SPECIES_NAME = MAX_SPECIES_LENGTH;

function toLinkView(row: FieldNotebookObservationLinkRow): FieldNotebookObservationLinkView {
  return {
    linkId: row.link_id,
    entryId: row.entry_id,
    observationId: row.observation_id,
    linkKind: row.link_kind,
    speciesName: row.species_name,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
  };
}

async function resolveLinkManager(
  obsDb: ObsDb,
  session: NotebookSessionLike,
  entryId: string
): Promise<{ ok: true; userId: string; entry: FieldNotebookEntryRow } | { ok: false; response: Response }> {
  const userId = activeUserId(session);
  if (!userId) return { ok: false, response: unauthorized(session) };
  const entry = await loadEntryRow(obsDb, entryId);
  if (!entry || entry.publication_state === "withdrawn") {
    return { ok: false, response: json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE) };
  }
  if (entry.owner_user_id === userId) return { ok: true, userId, entry };
  if (entry.event_session_id) {
    const event = await loadEventSession(obsDb, entry.event_session_id);
    const roles = await resolveEventRoles(obsDb, session, event);
    if (roles.isEventOrganizer) return { ok: true, userId, entry };
  }
  const access = await resolveEntryAccess(obsDb, session, entry);
  return {
    ok: false,
    response: access.canViewEntry
      ? json({ ok: false, error: "forbidden" }, 403, NO_STORE)
      : json({ ok: false, error: "notebook_not_found" }, 404, NO_STORE),
  };
}

async function listObservationLinks(obsDb: ObsDb, entryId: string): Promise<FieldNotebookObservationLinkView[]> {
  const res = await obsDb
    .prepare(
      `SELECT link_id, entry_id, observation_id, link_kind, species_name, created_by_user_id, created_at
         FROM field_notebook_observation_links
        WHERE entry_id = ?
        ORDER BY created_at ASC, link_id ASC`
    )
    .bind(entryId)
    .all<FieldNotebookObservationLinkRow>();
  return (res.results ?? []).map(toLinkView);
}

export async function handleFieldNotebookObservationLinksList(
  _request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string
): Promise<Response> {
  const manager = await resolveLinkManager(obsDb, session, entryId);
  if (!manager.ok) return manager.response;
  const links = await listObservationLinks(obsDb, entryId);
  return json({ ok: true, entryId, count: links.length, links }, 200, NO_STORE);
}

export async function handleFieldNotebookObservationLinkCreate(
  request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string
): Promise<Response> {
  const manager = await resolveLinkManager(obsDb, session, entryId);
  if (!manager.ok) return manager.response;
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);

  const observationId = cleanNullableId(body.observationId);
  if (!observationId || observationId === "invalid") {
    return json({ ok: false, error: "invalid_observation_id" }, 400, NO_STORE);
  }
  const rawKind = body.linkKind ?? "co_recorded_observation";
  if (rawKind !== "co_recorded_observation" && rawKind !== "promoted_observation") {
    return json({ ok: false, error: "invalid_link_kind" }, 400, NO_STORE);
  }
  const linkKind: FieldNotebookObservationLinkKind = rawKind;
  const speciesName = cleanOptionalString(body.speciesName, MAX_LINK_SPECIES_NAME);
  if (speciesName === null) return json({ ok: false, error: "invalid_species_name" }, 400, NO_STORE);

  const observation = await obsDb
    .prepare("SELECT observation_id, owner_user_id FROM observations WHERE observation_id = ? LIMIT 1")
    .bind(observationId)
    .first<{ observation_id: string; owner_user_id: string | null }>();
  if (!observation) return json({ ok: false, error: "observation_not_found" }, 404, NO_STORE);
  const observationOwner = observation.owner_user_id ?? "";
  if (observationOwner !== manager.entry.owner_user_id && observationOwner !== manager.userId) {
    return json({ ok: false, error: "forbidden_observation_scope" }, 403, NO_STORE);
  }

  const existing = await obsDb
    .prepare(
      `SELECT link_id FROM field_notebook_observation_links
        WHERE entry_id = ? AND observation_id = ? AND link_kind = ?
        LIMIT 1`
    )
    .bind(entryId, observationId, linkKind)
    .first<{ link_id: string }>();
  if (existing) {
    return json({ ok: false, error: "link_already_exists", linkId: existing.link_id }, 409, NO_STORE);
  }

  const linkId = newId("nbl");
  const actorLabel = (session?.displayName ?? "").trim();
  await obsDb.batch([
    obsDb
      .prepare(
        `INSERT INTO field_notebook_observation_links
           (link_id, entry_id, observation_id, link_kind, species_name, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(linkId, entryId, observationId, linkKind, speciesName, manager.userId),
    auditStatement(obsDb, entryId, manager.userId, actorLabel, "edit", {
      operation: "link_observation",
      linkId,
      observationId,
      linkKind,
    }),
  ]);

  const saved = await obsDb
    .prepare(
      `SELECT link_id, entry_id, observation_id, link_kind, species_name, created_by_user_id, created_at
         FROM field_notebook_observation_links
        WHERE link_id = ?
        LIMIT 1`
    )
    .bind(linkId)
    .first<FieldNotebookObservationLinkRow>();
  if (!saved) return json({ ok: false, error: "link_unavailable" }, 500, NO_STORE);
  return json({ ok: true, link: toLinkView(saved) }, 201, NO_STORE);
}

export async function handleFieldNotebookObservationLinkRemove(
  _request: Request,
  session: NotebookSessionLike,
  obsDb: ObsDb,
  entryId: string,
  linkId: string
): Promise<Response> {
  const manager = await resolveLinkManager(obsDb, session, entryId);
  if (!manager.ok) return manager.response;
  const link = await obsDb
    .prepare(
      `SELECT link_id, entry_id, observation_id, link_kind, species_name, created_by_user_id, created_at
         FROM field_notebook_observation_links
        WHERE link_id = ? AND entry_id = ?
        LIMIT 1`
    )
    .bind(linkId, entryId)
    .first<FieldNotebookObservationLinkRow>();
  if (!link) return json({ ok: false, error: "link_not_found" }, 404, NO_STORE);

  const actorLabel = (session?.displayName ?? "").trim();
  await obsDb.batch([
    obsDb
      .prepare("DELETE FROM field_notebook_observation_links WHERE link_id = ? AND entry_id = ?")
      .bind(linkId, entryId),
    auditStatement(obsDb, entryId, manager.userId, actorLabel, "edit", {
      operation: "unlink_observation",
      linkId,
      observationId: link.observation_id,
      linkKind: link.link_kind,
      speciesName: link.species_name,
      linkCreatedByUserId: link.created_by_user_id,
    }),
  ]);
  return json({ ok: true, entryId, linkId, removed: true }, 200, NO_STORE);
}
