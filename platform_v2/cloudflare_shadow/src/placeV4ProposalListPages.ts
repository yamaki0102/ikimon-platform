import {
  APP_EXPERIENCE_STYLES,
  renderAppExperienceHeader,
  renderAppExperienceNavigation,
  renderAppExperienceQuickCamera,
} from "../../src/ui/appExperience";
import { escapeHtml } from "../../src/ui/siteShell";
import type { Env } from "./core/env";
import {
  HIDDEN_CATEGORY,
  PLACE_CATEGORIES,
  classifyPlace,
  isPlaceCategoryId,
  placeCategoryDef,
} from "./placeCategories";
import {
  PLACE_V4_FACILITY_GROUPS,
  buildPlaceV4Facilities,
  type PlaceV4FacilityRow,
} from "./placeDetailV4Data";
import type { PlaceV4ProposalType } from "./placeV4CorrectionProposals";
import {
  placeV4MyProposalsPath,
  placeV4ProposePath,
  placeV4ReviewPath,
  type PlaceV4ProposeCurrentValues,
} from "./placeV4ProposePage";

export { placeV4MyProposalsPath, placeV4ReviewPath };

export type PlaceV4ProposalStatus = "pending" | "applied" | "dismissed";

export const PLACE_V4_PROPOSAL_STATUS_LABELS: Readonly<Record<PlaceV4ProposalStatus, string>> = {
  pending: "確認待ち",
  applied: "反映されました",
  dismissed: "見送り",
};

export type PlaceV4RawProposalRow = {
  proposal_id: string;
  proposal_type: string;
  proposed_payload_json: string;
  proposal_status: string;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  proposer_user_id?: string | null;
};

export type PlaceV4ProposalDisplayRow = {
  label: string;
  value: string;
};

export type PlaceV4FormattedProposal = {
  proposalId: string;
  proposalType: string;
  status: PlaceV4ProposalStatus;
  statusLabel: string;
  title: string;
  proposerLabel: string | null;
  createdDateLabel: string;
  reviewedDateLabel: string | null;
  diffMode: "before_after" | "rows";
  beforeValue: string | null;
  afterValue: string | null;
  detailRows: PlaceV4ProposalDisplayRow[];
  evidenceSummary: string | null;
  evidenceUrl: string | null;
  hasPhotoRef: boolean;
  reviewNote: string | null;
};

export type PlaceV4ProposalEntrySummary = {
  isManager: boolean;
  pendingCount: number;
  ownProposalCount: number;
};

export type PlaceV4ReviewPageData = {
  placeId: string;
  placeName: string;
  isManager: boolean;
  managerRole: "owner" | "steward" | null;
  currentValues: PlaceV4ProposeCurrentValues;
  exposeLocation: boolean;
  proposals: PlaceV4FormattedProposal[];
};

export type PlaceV4MyProposalsPageData = {
  placeId: string;
  placeName: string;
  isManager: boolean;
  currentValues: PlaceV4ProposeCurrentValues;
  exposeLocation: boolean;
  proposals: PlaceV4FormattedProposal[];
};

const FACILITY_CONFIRMED = ["confirmed", "available", "verified"];
const FACILITY_LABEL_BY_KIND = new Map(
  PLACE_V4_FACILITY_GROUPS.flatMap((g) => g.items.map((item) => [item.kind, item.label] as const)),
);

const e = escapeHtml;

export function normalizePlaceV4ProposalStatus(raw: string | null | undefined): PlaceV4ProposalStatus {
  if (raw === "applied" || raw === "dismissed") return raw;
  return "pending";
}

export function placeV4ProposalStatusLabel(raw: string | null | undefined): string {
  return PLACE_V4_PROPOSAL_STATUS_LABELS[normalizePlaceV4ProposalStatus(raw)];
}

export function placeV4DecisionErrorMessage(status: number, errorCode: string | null | undefined): string {
  const code = typeof errorCode === "string" ? errorCode.trim() : "";
  if (status === 409 || code === "proposal_already_decided") {
    return "この提案はすでに判断済みです。最新の状態を読み直して確認してください。";
  }
  if (status === 401 || code === "authentication_required") {
    return "操作するにはログインが必要です。";
  }
  if (code === "review_note_required") {
    return "見送る理由を入力してください。";
  }
  if (code === "place_manager_required") {
    return "この場所の持ち主・管理者だけが判断できます。";
  }
  if (code === "same_origin_required") {
    return "ページを開き直してから、もう一度お試しください。";
  }
  if (code === "proposal_not_found") {
    return "この提案が見つかりませんでした。";
  }
  if (code === "place_not_found") {
    return "この場所が見つかりませんでした。";
  }
  if (code === "invalid_decision" || status === 400) {
    return "入力した内容を確かめて、もう一度お試しください。";
  }
  if (status === 403) {
    return "この操作を行う権限がありません。";
  }
  if (status === 404) {
    return "対象の提案が見つかりませんでした。";
  }
  return "記録できませんでした。通信を確かめて、もう一度お試しください。";
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return NaN;
  const s = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
  return Date.parse(normalized);
}

export function formatProposalDateJa(iso: string | null | undefined): string {
  const ms = parseTimestampMs(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("ja", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(ms));
}

function safePayloadObject(rawJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function safeHttpUrl(value: unknown): string | null {
  const str = nonEmptyString(value);
  if (!str) return null;
  try {
    const u = new URL(str);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function proposalTitle(type: string, payload: Record<string, unknown>): string {
  const action = nonEmptyString(payload.action);
  switch (type) {
    case "hours":
      return "利用時間の変更";
    case "classification":
      return "分類の変更";
    case "facility":
      if (action === "remove") return "この場所にあるものの削除";
      if (action === "update") return "この場所にあるものの変更";
      return "この場所にあるものの追加";
    case "parking":
      if (action === "add") return "駐車場の追加";
      if (action === "remove") return "駐車場の削除";
      return "駐車場の変更";
    case "address":
      return "住所の変更";
    case "link":
      return "リンクの提案";
    case "access":
      return "行き方の変更";
    case "typo":
      return "誤字などの直し";
    default:
      return "情報の提案";
  }
}

function hasPhotoReference(payload: Record<string, unknown>): boolean {
  if (nonEmptyString(payload.photoAssetId)) return true;
  const ref = payload.photoRef;
  if (ref && typeof ref === "object" && !Array.isArray(ref)) {
    const assetId = nonEmptyString((ref as Record<string, unknown>).assetId);
    if (assetId) return true;
  }
  return false;
}

function formatEvidence(
  payload: Record<string, unknown>,
  perspective: "manager" | "proposer",
): { summary: string | null; url: string | null } {
  const raw = payload.evidence;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { summary: null, url: null };
  }
  const ev = raw as Record<string, unknown>;
  const kind = nonEmptyString(ev.kind);
  const note = nonEmptyString(ev.note);
  const url = safeHttpUrl(ev.url);
  if (kind === "on_site") {
    return { summary: note ? `現地で確認（${note}）` : "現地で確認", url: null };
  }
  if (kind === "official") {
    return { summary: note ? `公式の案内（${note}）` : "公式の案内", url };
  }
  if (kind === "my_record") {
    const obsId = nonEmptyString(ev.observationId);
    const prefix = perspective === "manager" ? "提案した人の記録" : "自分の記録";
    const parts = [prefix, obsId ? `ID：${obsId}` : "", note ?? ""].filter(Boolean);
    return { summary: parts.join("・"), url: null };
  }
  return { summary: note, url };
}

export function formatPlaceV4ProposalCard(
  row: PlaceV4RawProposalRow,
  currentValues: PlaceV4ProposeCurrentValues,
  options: {
    perspective: "manager" | "proposer";
    proposerLabel?: string | null;
    exposeLocation?: boolean;
  },
): PlaceV4FormattedProposal {
  const payload = safePayloadObject(row.proposed_payload_json);
  const status = normalizePlaceV4ProposalStatus(row.proposal_status);
  const type = row.proposal_type;
  const title = proposalTitle(type, payload);
  const hideCurrent = options.exposeLocation === false && type === "address";
  const currentFromPayload = hideCurrent ? null : nonEmptyString(payload.currentValue);
  const currentFromPlace = hideCurrent ? null : ((currentValues as Record<string, string | undefined>)[type] ?? null);
  const currentVal = currentFromPayload ?? currentFromPlace ?? null;
  const note = nonEmptyString(payload.note);
  const detailRows: PlaceV4ProposalDisplayRow[] = [];

  let diffMode: "before_after" | "rows" = "before_after";
  let beforeValue: string | null = currentVal ?? "未登録";
  let afterValue: string | null = null;

  if (type === "facility") {
    diffMode = "rows";
    beforeValue = null;
    const action = nonEmptyString(payload.action) ?? "add";
    const rowLabel = action === "remove" ? "なくなるもの" : action === "update" ? "変更するもの" : "追加するもの";
    const kind = nonEmptyString(payload.facilityKind);
    const knownLabel = kind ? FACILITY_LABEL_BY_KIND.get(kind) ?? null : null;
    const count = typeof payload.count === "number" && Number.isInteger(payload.count) ? payload.count : null;
    if (knownLabel) {
      detailRows.push({ label: rowLabel, value: count !== null ? `${knownLabel}（${count}か所）` : knownLabel });
      if (note) detailRows.push({ label: "場所のメモ", value: note });
    } else if (kind === "other" && note) {
      detailRows.push({ label: rowLabel, value: count !== null ? `${note}（${count}か所）` : note });
    } else {
      const fallback = note ?? kind ?? "内容なし";
      detailRows.push({ label: rowLabel, value: count !== null ? `${fallback}（${count}か所）` : fallback });
    }
  } else if (type === "classification") {
    const rawCat = nonEmptyString(payload.primaryCategory) ?? nonEmptyString(payload.proposedValue);
    afterValue = rawCat && isPlaceCategoryId(rawCat) ? placeCategoryDef(rawCat).label : (rawCat ?? "未指定");
    if (note) detailRows.push({ label: "メモ", value: note });
  } else if (type === "parking") {
    const proposedText = nonEmptyString(payload.proposedValue);
    const cap = typeof payload.capacity === "number" && Number.isInteger(payload.capacity) ? payload.capacity : null;
    const parts = [proposedText, cap !== null ? `${cap}台` : null, !proposedText && note ? note : null].filter(
      (x): x is string => Boolean(x),
    );
    afterValue = parts.join("・") || "内容なし";
    if (proposedText && note) detailRows.push({ label: "メモ", value: note });
  } else if (type === "link") {
    afterValue = nonEmptyString(payload.url) ?? nonEmptyString(payload.proposedValue) ?? "内容なし";
    if (note) detailRows.push({ label: "メモ", value: note });
  } else {
    afterValue = nonEmptyString(payload.proposedValue) ?? "内容なし";
    if (note) detailRows.push({ label: "メモ", value: note });
  }

  const ev = formatEvidence(payload, options.perspective);

  return {
    proposalId: String(row.proposal_id),
    proposalType: type,
    status,
    statusLabel: PLACE_V4_PROPOSAL_STATUS_LABELS[status],
    title,
    proposerLabel: options.perspective === "manager" ? (options.proposerLabel ?? "利用者") : null,
    createdDateLabel: formatProposalDateJa(row.created_at),
    reviewedDateLabel: row.reviewed_at ? formatProposalDateJa(row.reviewed_at) : null,
    diffMode,
    beforeValue,
    afterValue,
    detailRows,
    evidenceSummary: ev.summary,
    evidenceUrl: ev.url,
    hasPhotoRef: hasPhotoReference(payload),
    reviewNote: nonEmptyString(row.review_note),
  };
}

function resolveCategory(
  stored: string | null | undefined,
  name: string,
  kind: string,
  metadataJson: string | null | undefined,
): string | null {
  const id: string | null =
    stored ?? classifyPlace({ canonical_name: name, place_kind: kind, metadata_json: metadataJson })?.primary ?? null;
  if (!id || id === HIDDEN_CATEGORY || !isPlaceCategoryId(id)) return null;
  return placeCategoryDef(id).label;
}

async function loadVisiblePlaceAndContext(
  obsDb: Env["OBS_DB"],
  placeId: string,
  viewerUserId: string | null,
  nowIso: string,
): Promise<{
  placeId: string;
  placeName: string;
  isManager: boolean;
  managerRole: "owner" | "steward" | null;
  currentValues: PlaceV4ProposeCurrentValues;
  exposeLocation: boolean;
} | null> {
  const place = await obsDb
    .prepare(
      `SELECT place_id, canonical_name, place_kind, locality_label, public_profile_status, superseded_by_place_id, metadata_json
         FROM places
        WHERE place_id = ?
        LIMIT 1`,
    )
    .bind(placeId)
    .first<{
      place_id: string;
      canonical_name: string;
      place_kind: string;
      locality_label: string | null;
      public_profile_status: string;
      superseded_by_place_id: string | null;
      metadata_json: string | null;
    }>()
    .catch(() => null);

  if (!place || place.superseded_by_place_id || place.public_profile_status === "private") {
    return null;
  }

  const policy = await obsDb
    .prepare(
      `SELECT place_visibility, public_location_mode
         FROM place_policies
        WHERE place_id = ? AND valid_to IS NULL
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(placeId)
    .first<{ place_visibility: string; public_location_mode: string | null }>()
    .catch(() => null);

  if (policy && policy.place_visibility !== "public") {
    return null;
  }
  const exposeLocation = policy?.public_location_mode === "place";

  const [managerRow, existingCat, facilityRows] = await Promise.all([
    viewerUserId
      ? obsDb
          .prepare(
            `SELECT role
               FROM field_managers
              WHERE field_id = ?
                AND user_id = ?
                AND role IN ('owner', 'steward')
                AND (expires_at IS NULL OR expires_at > ?)
              LIMIT 1`,
          )
          .bind(placeId, viewerUserId, nowIso)
          .first<{ role: string }>()
          .catch(() => null)
      : Promise.resolve(null),
    obsDb
      .prepare("SELECT primary_category, status FROM place_category_assignments WHERE place_id = ? LIMIT 1")
      .bind(placeId)
      .first<{ primary_category: string; status: string }>()
      .catch(() => null),
    obsDb
      .prepare(
        `SELECT pf.facility_kind, pf.label, pf.details_json
           FROM place_facilities pf
           JOIN place_source_references ps ON ps.source_reference_id = pf.source_reference_id
          WHERE pf.place_id = ?
            AND pf.valid_to IS NULL
            AND pf.availability_status IN (${FACILITY_CONFIRMED.map(() => "?").join(",")})
          ORDER BY pf.facility_kind, pf.place_facility_id
          LIMIT 100`,
      )
      .bind(placeId, ...FACILITY_CONFIRMED)
      .all<PlaceV4FacilityRow>()
      .catch(() => ({ results: [] })),
  ]);

  const managerRole =
    managerRow?.role === "owner" ? "owner" : managerRow?.role === "steward" ? "steward" : null;
  const isManager = managerRole !== null;

  const storedCatId = existingCat?.status === "confirmed" ? existingCat.primary_category : null;
  const categoryLabel = resolveCategory(storedCatId, place.canonical_name, place.place_kind, place.metadata_json);
  const locality = exposeLocation && place.locality_label ? place.locality_label.trim() : "";
  const builtFacilities = buildPlaceV4Facilities(facilityRows.results ?? [], {
    address: locality,
    boundary: null,
    exposeLocation,
  });

  const currentValues: PlaceV4ProposeCurrentValues = {};
  if (categoryLabel) currentValues.classification = categoryLabel;
  if (locality) currentValues.address = locality;
  if (builtFacilities.facilities.length > 0) {
    currentValues.facility = builtFacilities.facilities
      .map((f) => (f.count ? `${f.label}（${f.count}か所）` : f.label))
      .join("、");
  }
  if (builtFacilities.parking.length > 0) {
    const caps = builtFacilities.parking.map((p) => p.capacity);
    const total = caps.every((c): c is number => c !== null) ? (caps as number[]).reduce((a, b) => a + b, 0) : null;
    currentValues.parking =
      total !== null
        ? `${builtFacilities.parking.length}か所（あわせて${total}台）`
        : `${builtFacilities.parking.length}か所`;
  }
  if (builtFacilities.access) currentValues.access = builtFacilities.access;

  return {
    placeId: place.place_id,
    placeName: place.canonical_name,
    isManager,
    managerRole,
    currentValues,
    exposeLocation,
  };
}

async function lookupProposerNames(
  coreDb: Env["CORE_DB"],
  userIds: readonly string[],
): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter((id) => typeof id === "string" && id.trim() !== "")));
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  try {
    const placeholders = unique.map(() => "?").join(", ");
    const res = await coreDb
      .prepare(`SELECT user_id, display_name FROM auth_users WHERE user_id IN (${placeholders})`)
      .bind(...unique)
      .all<{ user_id: string; display_name: string | null }>();
    for (const row of res.results ?? []) {
      const name = nonEmptyString(row.display_name);
      if (name) out.set(String(row.user_id), name);
    }
  } catch {
    return out;
  }
  return out;
}

export async function loadPlaceV4ProposalEntrySummary(input: {
  db: Env["OBS_DB"];
  placeId: string;
  viewerUserId: string | null;
  now?: Date;
}): Promise<PlaceV4ProposalEntrySummary | null> {
  if (!input.viewerUserId) return null;
  const nowIso = (input.now ?? new Date()).toISOString();
  try {
    const [mgr, own] = await Promise.all([
      input.db
        .prepare(
          `SELECT 1 AS hit
             FROM field_managers
            WHERE field_id = ?
              AND user_id = ?
              AND role IN ('owner', 'steward')
              AND (expires_at IS NULL OR expires_at > ?)
            LIMIT 1`,
        )
        .bind(input.placeId, input.viewerUserId, nowIso)
        .first<{ hit: number }>()
        .catch(() => null),
      input.db
        .prepare(
          `SELECT COUNT(*) AS cnt
             FROM place_correction_proposals
            WHERE place_id = ?
              AND proposer_user_id = ?`,
        )
        .bind(input.placeId, input.viewerUserId)
        .first<{ cnt: number }>()
        .catch(() => null),
    ]);
    const isManager = Boolean(mgr);
    const pendingRow = isManager
      ? await input.db
          .prepare(
            `SELECT COUNT(*) AS cnt
               FROM place_correction_proposals
              WHERE place_id = ?
                AND proposal_status = 'pending'`,
          )
          .bind(input.placeId)
          .first<{ cnt: number }>()
          .catch(() => null)
      : null;
    return {
      isManager,
      pendingCount: Number(pendingRow?.cnt ?? 0),
      ownProposalCount: Number(own?.cnt ?? 0),
    };
  } catch {
    return null;
  }
}

export async function loadPlaceV4ReviewPageData(input: {
  obsDb: Env["OBS_DB"];
  coreDb: Env["CORE_DB"];
  placeId: string;
  viewerUserId: string | null;
  now?: Date;
}): Promise<PlaceV4ReviewPageData | null> {
  const nowIso = (input.now ?? new Date()).toISOString();
  const ctx = await loadVisiblePlaceAndContext(input.obsDb, input.placeId, input.viewerUserId, nowIso);
  if (!ctx) return null;

  if (!ctx.isManager) {
    return {
      placeId: ctx.placeId,
      placeName: ctx.placeName,
      isManager: false,
      managerRole: null,
      currentValues: ctx.currentValues,
      exposeLocation: ctx.exposeLocation,
      proposals: [],
    };
  }

  const res = await input.obsDb
    .prepare(
      `SELECT proposal_id, proposer_user_id, proposal_type, proposed_payload_json,
              proposal_status, review_note, reviewed_at, created_at
         FROM place_correction_proposals
        WHERE place_id = ?
          AND proposal_status = 'pending'
        ORDER BY created_at DESC, rowid DESC
        LIMIT 100`,
    )
    .bind(input.placeId)
    .all<PlaceV4RawProposalRow>()
    .catch(() => ({ results: [] }));

  const rows = res.results ?? [];
  const names = await lookupProposerNames(
    input.coreDb,
    rows.map((r) => String(r.proposer_user_id ?? "")),
  );

  const proposals = rows.map((row) =>
    formatPlaceV4ProposalCard(row, ctx.currentValues, {
      perspective: "manager",
      proposerLabel: (row.proposer_user_id ? names.get(String(row.proposer_user_id)) : null) ?? "利用者",
      exposeLocation: ctx.exposeLocation,
    }),
  );

  return {
    placeId: ctx.placeId,
    placeName: ctx.placeName,
    isManager: true,
    managerRole: ctx.managerRole,
    currentValues: ctx.currentValues,
    exposeLocation: ctx.exposeLocation,
    proposals,
  };
}

export async function loadPlaceV4MyProposalsPageData(input: {
  obsDb: Env["OBS_DB"];
  placeId: string;
  viewerUserId: string | null;
  now?: Date;
}): Promise<PlaceV4MyProposalsPageData | null> {
  const nowIso = (input.now ?? new Date()).toISOString();
  const ctx = await loadVisiblePlaceAndContext(input.obsDb, input.placeId, input.viewerUserId, nowIso);
  if (!ctx) return null;

  if (!input.viewerUserId) {
    return {
      placeId: ctx.placeId,
      placeName: ctx.placeName,
      isManager: false,
      currentValues: ctx.currentValues,
      exposeLocation: ctx.exposeLocation,
      proposals: [],
    };
  }

  const res = await input.obsDb
    .prepare(
      `SELECT proposal_id, proposal_type, proposed_payload_json,
              proposal_status, review_note, reviewed_at, created_at
         FROM place_correction_proposals
        WHERE place_id = ?
          AND proposer_user_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT 100`,
    )
    .bind(input.placeId, input.viewerUserId)
    .all<PlaceV4RawProposalRow>()
    .catch(() => ({ results: [] }));

  const proposals = (res.results ?? []).map((row) =>
    formatPlaceV4ProposalCard(row, ctx.currentValues, { perspective: "proposer", exposeLocation: ctx.exposeLocation }),
  );

  return {
    placeId: ctx.placeId,
    placeName: ctx.placeName,
    isManager: ctx.isManager,
    currentValues: ctx.currentValues,
    exposeLocation: ctx.exposeLocation,
    proposals,
  };
}

const BACK_ICON =
  '<svg class="pv4r-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5.5-6 6.5 6 6.5"/></svg>';
const PHOTO_ICON =
  '<svg class="pv4r-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17.5 4.5-4 3.5 3 2.5-2.2 3.5 3.2"/></svg>';

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function renderDiffBoxHtml(item: PlaceV4FormattedProposal): string {
  if (item.diffMode === "rows") {
    const rowsHtml = item.detailRows
      .map(
        (r, i) =>
          `<div class="pv4r-row${i > 0 ? " pv4r-row-gap" : ""}"><div class="pv4r-lab">${e(r.label)}</div><div class="pv4r-val">${e(r.value)}</div></div>`,
      )
      .join("");
    return `<div class="pv4r-ba">${rowsHtml}</div>`;
  }
  const extraRows = item.detailRows
    .map(
      (r) =>
        `<div class="pv4r-row pv4r-row-gap"><div class="pv4r-lab">${e(r.label)}</div><div class="pv4r-val">${e(r.value)}</div></div>`,
    )
    .join("");
  return `<div class="pv4r-ba"><div class="pv4r-row"><div class="pv4r-lab">変更前</div><div class="pv4r-val">${e(item.beforeValue ?? "未登録")}</div></div><div class="pv4r-arr" aria-hidden="true">↓</div><div class="pv4r-row"><div class="pv4r-lab">変更後</div><div class="pv4r-val">${e(item.afterValue ?? "")}</div></div>${extraRows}</div>`;
}

function renderEvidenceRowHtml(item: PlaceV4FormattedProposal): string {
  if (!item.evidenceSummary && !item.evidenceUrl) return "";
  const urlPart = item.evidenceUrl
    ? `<span class="pv4r-ev-url"><a class="pv4r-inline-link" href="${e(item.evidenceUrl)}" target="_blank" rel="noopener noreferrer">${e(item.evidenceUrl)}</a></span>`
    : "";
  const textPart = item.evidenceSummary ? `<span>${e(item.evidenceSummary)}</span>` : "";
  return `<div class="pv4r-kv"><div class="pv4r-k">根拠</div><div class="pv4r-v">${textPart}${urlPart}</div></div>`;
}

function renderPhotoLineHtml(hasPhotoRef: boolean): string {
  if (!hasPhotoRef) return "";
  return `<div class="pv4r-photoline" data-pv4r-photo-ref><span class="pv4r-thumb" aria-hidden="true">${PHOTO_ICON}</span><span class="pv4r-pt">写真が<span class="pv4r-nb">1枚</span>付いています</span></div>`;
}

function renderReviewCardHtml(item: PlaceV4FormattedProposal, loginHref: string): string {
  const noteId = `pv4r-note-${item.proposalId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  const whoParts = [
    `提案した人：${e(item.proposerLabel ?? "利用者")}`,
    item.createdDateLabel ? `<span class="pv4r-nb">${e(item.createdDateLabel)}</span>` : "",
  ]
    .filter(Boolean)
    .join(" ・ ");

  return `<article class="pv4r-card" data-pv4r-card="${e(item.proposalId)}" data-pv4r-status="pending">
    <h2 class="pv4r-ct">${e(item.title)}</h2>
    <div class="pv4r-who">${whoParts}</div>
    ${renderDiffBoxHtml(item)}
    ${renderEvidenceRowHtml(item)}
    ${renderPhotoLineHtml(item.hasPhotoRef)}
    <div class="pv4r-alert" data-pv4r-error role="alert" aria-live="assertive" tabindex="-1" hidden>
      <div data-pv4r-error-text></div>
      <div class="pv4r-alert-actions" data-pv4r-error-login hidden><a class="pv4r-link-btn" href="${e(loginHref)}">ログインする</a></div>
    </div>
    <div class="pv4r-btns" data-pv4r-actions>
      <button type="button" class="pv4r-btn-primary" data-pv4r-action="apply">認める</button>
      <div class="pv4r-btnrow">
        <button type="button" class="pv4r-btn-line pv4r-btn-gray" data-pv4r-action="open-dismiss" aria-expanded="false" aria-controls="${e(noteId)}-panel">見送る</button>
      </div>
    </div>
    <div class="pv4r-dismiss-panel" id="${e(noteId)}-panel" data-pv4r-dismiss-panel hidden>
      <label class="pv4r-flabel" for="${e(noteId)}">見送る理由（必須）</label>
      <textarea class="pv4r-textarea" id="${e(noteId)}" data-pv4r-note rows="3" maxlength="500" placeholder="例：現地の案内と異なっていたため"></textarea>
      <p class="pv4r-hint">入力した理由は、提案した人の一覧に表示されます。</p>
      <div class="pv4r-btnrow">
        <button type="button" class="pv4r-btn-dark" data-pv4r-action="submit-dismiss">見送りを記録する</button>
        <button type="button" class="pv4r-btn-line pv4r-btn-gray" data-pv4r-action="cancel-dismiss">やめる</button>
      </div>
    </div>
    <div class="pv4r-result" data-pv4r-result role="status" aria-live="polite" tabindex="-1" hidden>
      <div class="pv4r-result-head"><span class="pv4r-badge" data-pv4r-result-badge></span></div>
      <p class="pv4r-result-body" data-pv4r-result-body></p>
      <p class="pv4r-result-note" data-pv4r-result-note hidden></p>
      <div class="pv4r-result-actions" data-pv4r-result-reload hidden>
        <button type="button" class="pv4r-btn-line pv4r-btn-gray" data-pv4r-action="reload">最新の状態を読み込む</button>
      </div>
    </div>
  </article>`;
}

function renderOwnProposalCardHtml(item: PlaceV4FormattedProposal): string {
  const statusClass =
    item.status === "applied" ? "is-applied" : item.status === "dismissed" ? "is-dismissed" : "is-pending";
  const dateParts = [
    item.createdDateLabel ? `提案日：<span class="pv4r-nb">${e(item.createdDateLabel)}</span>` : "",
    item.reviewedDateLabel ? `確認日：<span class="pv4r-nb">${e(item.reviewedDateLabel)}</span>` : "",
  ]
    .filter(Boolean)
    .join(" ・ ");
  const reviewNoteHtml = item.reviewNote
    ? `<div class="pv4r-review-note" data-pv4r-review-note><div class="pv4r-rn-k">${item.status === "dismissed" ? "見送りの理由" : "確認メモ"}</div><div class="pv4r-rn-v">${e(item.reviewNote)}</div></div>`
    : "";

  return `<article class="pv4r-card" data-pv4r-own-card="${e(item.proposalId)}" data-pv4r-status="${item.status}">
    <div class="pv4r-card-head">
      <h2 class="pv4r-ct">${e(item.title)}</h2>
      <span class="pv4r-badge ${statusClass}" data-pv4r-status-badge="${item.status}">${e(item.statusLabel)}</span>
    </div>
    ${dateParts ? `<div class="pv4r-who">${dateParts}</div>` : ""}
    ${renderDiffBoxHtml(item)}
    ${renderEvidenceRowHtml(item)}
    ${renderPhotoLineHtml(item.hasPhotoRef)}
    ${reviewNoteHtml}
  </article>`;
}

export const PLACE_V4_PROPOSAL_LIST_STYLES = `
:root{
  color-scheme:light;
  --pv4r-bg:#FFFFFF;
  --pv4r-subtle:#F7F7F3;
  --pv4r-ink:#17211B;
  --pv4r-muted:#55615A;
  --pv4r-brand:#143F2E;
  --pv4r-brand-hover:#0F3023;
  --pv4r-brand-active:#0A241A;
  --pv4r-on-brand:#FFFFFF;
  --pv4r-border:#DDE2DC;
  --pv4r-control:#68746C;
  --pv4r-link:#143F2E;
  --pv4r-ok:#146C43;
  --pv4r-warn:#8A4B00;
  --pv4r-err:#B42318;
}
:root[data-zukan-theme="dark"]{
  color-scheme:dark;
  --pv4r-bg:var(--zukan-surface-base);
  --pv4r-subtle:var(--zukan-surface-subtle);
  --pv4r-ink:var(--zukan-text-primary);
  --pv4r-muted:var(--zukan-text-secondary);
  --pv4r-brand:var(--zukan-action-primary);
  --pv4r-brand-hover:var(--zukan-action-hover);
  --pv4r-brand-active:var(--zukan-action-active);
  --pv4r-on-brand:var(--zukan-on-action-primary);
  --pv4r-border:var(--zukan-border-decorative);
  --pv4r-control:var(--zukan-border-control);
  --pv4r-link:var(--zukan-link);
  --pv4r-ok:var(--zukan-status-success);
  --pv4r-warn:var(--zukan-status-warning);
  --pv4r-err:var(--zukan-status-error);
}
:root[data-zukan-theme="dark"] .zukan-app-nav.is-bottom{background:var(--zukan-surface-base);border-top-color:var(--zukan-border-decorative)}
:root[data-zukan-theme="dark"] .zukan-app-nav.is-bottom .global-record-choice.is-capture .global-record-choice-icon{border-color:var(--zukan-surface-base)}
html,body{margin:0;padding:0;background:var(--pv4r-bg);color:var(--pv4r-ink);font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,BlinkMacSystemFont,sans-serif;-webkit-font-smoothing:antialiased}
.pv4r{color:var(--pv4r-ink);background:var(--pv4r-bg);max-width:680px;margin:0 auto;padding:0 20px 116px;min-width:0;letter-spacing:.01em;box-sizing:border-box}
.pv4r *{box-sizing:border-box}
.pv4r-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.pv4r-topbar{display:flex;align-items:center;justify-content:space-between;padding:12px 0 4px}
.pv4r-back,.pv4r-back:visited{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;margin-left:-10px;border-radius:50%;color:var(--pv4r-ink);text-decoration:none}
.pv4r-back:hover{background:var(--pv4r-subtle)}
.pv4r-pname{font-size:15px;font-weight:700;color:var(--pv4r-muted);margin:14px 0 0;line-height:1.5;overflow-wrap:anywhere}
.pv4r-title{font-size:26px;font-weight:800;letter-spacing:-.01em;line-height:1.35;margin:2px 0 0;color:var(--pv4r-ink)}
.pv4r-nb{display:inline-block;white-space:nowrap}
.pv4r-filters{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.pv4r-chip{border:1.5px solid var(--pv4r-control);border-radius:999px;padding:9px 14px;font:inherit;font-size:14.5px;font-weight:700;min-height:44px;display:inline-flex;align-items:center;justify-content:center;background:var(--pv4r-bg);color:var(--pv4r-ink);cursor:pointer}
.pv4r-chip.sel{background:var(--pv4r-brand);border-color:var(--pv4r-brand);color:var(--pv4r-on-brand)}
.pv4r-card{border:1px solid var(--pv4r-border);border-radius:16px;padding:18px;margin-top:16px;background:var(--pv4r-bg)}
.pv4r-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.pv4r-ct{margin:0;font-size:18px;font-weight:800;line-height:1.4;color:var(--pv4r-ink);min-width:0;flex:1;overflow-wrap:anywhere}
.pv4r-who{font-size:14px;color:var(--pv4r-muted);font-weight:600;margin-top:5px;line-height:1.6}
.pv4r-badge{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:999px;padding:4px 12px;font-size:13.5px;font-weight:800;line-height:1.4;border:1.5px solid currentColor;white-space:nowrap}
.pv4r-badge.is-pending{color:var(--pv4r-warn);background:var(--pv4r-bg)}
.pv4r-badge.is-applied{color:var(--pv4r-ok);background:var(--pv4r-bg)}
.pv4r-badge.is-dismissed{color:var(--pv4r-muted);background:var(--pv4r-subtle)}
.pv4r-badge.is-conflict{color:var(--pv4r-warn);background:var(--pv4r-subtle)}
.pv4r-ba{margin-top:14px;background:var(--pv4r-subtle);border-radius:12px;padding:13px 14px}
.pv4r-row{display:flex;align-items:baseline;gap:12px}
.pv4r-row-gap{margin-top:8px}
.pv4r-lab{width:92px;flex:none;font-size:13.5px;font-weight:700;color:var(--pv4r-muted);line-height:1.5}
.pv4r-val{flex:1;min-width:0;font-size:16px;font-weight:800;line-height:1.5;color:var(--pv4r-ink);overflow-wrap:anywhere}
.pv4r-arr{color:var(--pv4r-brand);font-weight:800;font-size:16px;padding:3px 0 3px 104px;line-height:1.2}
.pv4r-kv{display:flex;gap:8px;padding:12px 0 0;font-size:15px}
.pv4r-k{width:64px;flex:none;color:var(--pv4r-muted);font-weight:600;line-height:1.6}
.pv4r-v{flex:1;min-width:0;font-weight:600;line-height:1.6;color:var(--pv4r-ink);overflow-wrap:anywhere}
.pv4r-ev-url{display:block;margin-top:4px;font-size:14px;overflow-wrap:anywhere}
.pv4r-inline-link,.pv4r-inline-link:visited{color:var(--pv4r-link);font-weight:700;text-decoration:underline;text-underline-offset:3px}
.pv4r-photoline{display:flex;align-items:center;gap:10px;margin-top:12px;border:1px solid var(--pv4r-border);border-radius:12px;padding:10px 12px;background:var(--pv4r-bg)}
.pv4r-thumb{width:44px;height:44px;border-radius:8px;background:var(--pv4r-subtle);border:1px solid var(--pv4r-border);display:flex;align-items:center;justify-content:center;color:var(--pv4r-brand);flex:none}
.pv4r-pt{font-size:14.5px;font-weight:700;color:var(--pv4r-ink);line-height:1.5}
.pv4r-review-note{margin-top:12px;border-top:1px solid var(--pv4r-border);padding-top:12px}
.pv4r-rn-k{font-size:13.5px;font-weight:700;color:var(--pv4r-muted);line-height:1.5}
.pv4r-rn-v{margin-top:4px;font-size:15px;font-weight:600;line-height:1.65;color:var(--pv4r-ink);overflow-wrap:anywhere}
.pv4r-btns{margin-top:16px}
.pv4r-btnrow{display:flex;gap:10px;margin-top:10px}
.pv4r-btn-primary,.pv4r-btn-primary:visited{display:flex;align-items:center;justify-content:center;width:100%;border:0;background:var(--pv4r-brand);color:var(--pv4r-on-brand);font:inherit;font-size:16.5px;font-weight:800;border-radius:14px;min-height:54px;padding:14px 12px;cursor:pointer;text-decoration:none}
.pv4r-btn-primary:hover{background:var(--pv4r-brand-hover)}
.pv4r-btn-primary:active{background:var(--pv4r-brand-active)}
.pv4r-btn-primary:disabled{opacity:.65;cursor:wait}
.pv4r-btn-dark{flex:1;display:flex;align-items:center;justify-content:center;border:0;background:var(--pv4r-ink);color:var(--pv4r-bg);font:inherit;font-size:15px;font-weight:800;border-radius:14px;min-height:48px;padding:11px 12px;cursor:pointer}
.pv4r-btn-dark:disabled{opacity:.65;cursor:wait}
.pv4r-btn-line,.pv4r-btn-line:visited{flex:1;display:flex;align-items:center;justify-content:center;width:100%;border:1.5px solid var(--pv4r-brand);color:var(--pv4r-brand);font:inherit;font-size:15px;font-weight:700;border-radius:14px;min-height:48px;padding:11px 12px;background:var(--pv4r-bg);cursor:pointer;text-decoration:none}
.pv4r-btn-line:hover{background:var(--pv4r-subtle)}
.pv4r-btn-line.pv4r-btn-gray,.pv4r-btn-line.pv4r-btn-gray:visited{border-color:var(--pv4r-control);color:var(--pv4r-ink)}
.pv4r-btn-line:disabled{opacity:.65;cursor:wait}
.pv4r-dismiss-panel{margin-top:14px;padding:14px;border-radius:12px;background:var(--pv4r-subtle);border:1px solid var(--pv4r-border)}
.pv4r-dismiss-panel[hidden]{display:none}
.pv4r-flabel{display:block;font-size:14px;font-weight:700;color:var(--pv4r-ink);line-height:1.5}
.pv4r-textarea{display:block;width:100%;margin-top:8px;border:1.5px solid var(--pv4r-control);border-radius:12px;background:var(--pv4r-bg);color:var(--pv4r-ink);padding:12px 14px;font:inherit;font-size:16px;font-weight:500;line-height:1.55;min-height:84px;resize:vertical}
.pv4r-textarea::placeholder{color:var(--pv4r-muted);opacity:1}
.pv4r-hint{margin:8px 0 0;font-size:14px;color:var(--pv4r-muted);line-height:1.6}
.pv4r-alert{margin-top:14px;padding:12px 14px;border:1.5px solid var(--pv4r-err);border-radius:12px;background:var(--pv4r-bg);color:var(--pv4r-err);font-size:14.5px;font-weight:700;line-height:1.6}
.pv4r-alert[hidden]{display:none}
.pv4r-alert-actions{margin-top:10px}
.pv4r-link-btn,.pv4r-link-btn:visited{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 16px;border-radius:12px;border:1.5px solid var(--pv4r-brand);background:var(--pv4r-bg);color:var(--pv4r-brand);font-size:14.5px;font-weight:700;text-decoration:none}
.pv4r-result{margin-top:16px;padding:14px;border-radius:12px;background:var(--pv4r-subtle);border:1px solid var(--pv4r-border)}
.pv4r-result[hidden]{display:none}
.pv4r-result-head{display:flex;align-items:center;gap:8px}
.pv4r-result-body{margin:8px 0 0;font-size:15px;font-weight:700;color:var(--pv4r-ink);line-height:1.6}
.pv4r-result-note{margin:6px 0 0;font-size:14.5px;color:var(--pv4r-muted);line-height:1.6;overflow-wrap:anywhere}
.pv4r-result-actions{margin-top:12px}
.pv4r-empty{margin-top:20px;padding:22px 18px;border-radius:16px;background:var(--pv4r-subtle);border:1px solid var(--pv4r-border)}
.pv4r-empty[hidden]{display:none}
.pv4r-empty-title{margin:0;font-size:18px;font-weight:800;color:var(--pv4r-ink);line-height:1.45}
.pv4r-empty-body{margin:8px 0 0;font-size:15px;color:var(--pv4r-muted);line-height:1.7}
.pv4r-empty-actions{margin-top:16px;display:flex;flex-direction:column;gap:10px}
.pv4r-note{font-size:14px;color:var(--pv4r-muted);line-height:1.7;margin:18px 0 0}
.pv4r-footer-actions{margin-top:20px;display:flex;flex-direction:column;gap:10px}
.pv4r-loading{margin-top:16px;padding:16px;border-radius:12px;background:var(--pv4r-subtle);font-size:15px;font-weight:600;color:var(--pv4r-muted)}
.pv4r-loading[hidden]{display:none}
.pv4r a:focus-visible,.pv4r button:focus-visible,.pv4r textarea:focus-visible{outline:3px solid var(--pv4r-link);outline-offset:3px}
@media(max-width:359px){.pv4r-lab{width:76px}.pv4r-arr{padding-left:88px}}
@media(min-width:768px){.pv4r{padding:16px 28px 116px}}
@media(min-width:1161px){.pv4r{padding:24px 40px 80px}}
@media(prefers-reduced-motion:reduce){.pv4r *{scroll-behavior:auto!important;transition-duration:.01ms!important}}
`;

const REVIEW_CLIENT_SCRIPT = `(() => {
  const cfgEl = document.getElementById("pv4r-review-config");
  if (!cfgEl) return;
  let cfg;
  try { cfg = JSON.parse(cfgEl.textContent || "{}"); } catch { return; }

  const countEl = document.getElementById("pv4r-count");
  let remaining = Number(cfg.pendingCount || 0);

  function updateCount() {
    if (countEl) countEl.textContent = String(Math.max(0, remaining)) + "件";
  }

  function errorMessage(status, code) {
    const c = typeof code === "string" ? code.trim() : "";
    if (status === 409 || c === "proposal_already_decided") {
      return "この提案はすでに判断済みです。最新の状態を読み直して確認してください。";
    }
    if (status === 401 || c === "authentication_required") return "操作するにはログインが必要です。";
    if (c === "review_note_required") return "見送る理由を入力してください。";
    if (c === "place_manager_required") return "この場所の持ち主・管理者だけが判断できます。";
    if (c === "same_origin_required") return "ページを開き直してから、もう一度お試しください。";
    if (c === "proposal_not_found") return "この提案が見つかりませんでした。";
    if (c === "place_not_found") return "この場所が見つかりませんでした。";
    if (c === "invalid_decision" || status === 400) return "入力した内容を確かめて、もう一度お試しください。";
    if (status === 403) return "この操作を行う権限がありません。";
    if (status === 404) return "対象の提案が見つかりませんでした。";
    return "記録できませんでした。通信を確かめて、もう一度お試しください。";
  }

  const cards = Array.from(document.querySelectorAll("[data-pv4r-card]"));
  cards.forEach((card) => {
    const proposalId = card.getAttribute("data-pv4r-card");
    if (!proposalId) return;

    const actionsWrap = card.querySelector("[data-pv4r-actions]");
    const applyBtn = card.querySelector('[data-pv4r-action="apply"]');
    const openDismissBtn = card.querySelector('[data-pv4r-action="open-dismiss"]');
    const dismissPanel = card.querySelector("[data-pv4r-dismiss-panel]");
    const noteInput = card.querySelector("[data-pv4r-note]");
    const submitDismissBtn = card.querySelector('[data-pv4r-action="submit-dismiss"]');
    const cancelDismissBtn = card.querySelector('[data-pv4r-action="cancel-dismiss"]');
    const errBox = card.querySelector("[data-pv4r-error]");
    const errText = card.querySelector("[data-pv4r-error-text]");
    const errLogin = card.querySelector("[data-pv4r-error-login]");
    const resultBox = card.querySelector("[data-pv4r-result]");
    const resultBadge = card.querySelector("[data-pv4r-result-badge]");
    const resultBody = card.querySelector("[data-pv4r-result-body]");
    const resultNote = card.querySelector("[data-pv4r-result-note]");
    const resultReload = card.querySelector("[data-pv4r-result-reload]");
    const reloadBtn = card.querySelector('[data-pv4r-action="reload"]');

    function clearError() {
      if (errBox) errBox.hidden = true;
      if (errText) errText.textContent = "";
      if (errLogin) errLogin.hidden = true;
    }

    function showError(msg, showLogin) {
      if (errText) errText.textContent = msg;
      if (errLogin) errLogin.hidden = !showLogin;
      if (errBox) {
        errBox.hidden = false;
        errBox.focus();
      }
    }

    function setBusy(busy, activeBtn, busyLabel) {
      [applyBtn, openDismissBtn, submitDismissBtn, cancelDismissBtn].forEach((b) => {
        if (!b) return;
        if (busy) {
          if (!b.dataset.origLabel) b.dataset.origLabel = b.textContent || "";
          b.disabled = true;
        } else {
          b.disabled = false;
          if (b.dataset.origLabel) b.textContent = b.dataset.origLabel;
        }
      });
      if (busy && activeBtn && busyLabel) activeBtn.textContent = busyLabel;
    }

    function finalizeCard(kind, badgeText, bodyText, noteText, showReload) {
      clearError();
      if (card.getAttribute("data-pv4r-status") === "pending") {
        remaining = Math.max(0, remaining - 1);
        updateCount();
      }
      card.setAttribute("data-pv4r-status", kind);
      if (actionsWrap) actionsWrap.hidden = true;
      if (dismissPanel) dismissPanel.hidden = true;
      if (resultBadge) {
        resultBadge.textContent = badgeText;
        resultBadge.className = "pv4r-badge " + (kind === "applied" ? "is-applied" : kind === "dismissed" ? "is-dismissed" : "is-conflict");
      }
      if (resultBody) resultBody.textContent = bodyText;
      if (resultNote) {
        if (noteText) {
          resultNote.textContent = "理由：" + noteText;
          resultNote.hidden = false;
        } else {
          resultNote.textContent = "";
          resultNote.hidden = true;
        }
      }
      if (resultReload) resultReload.hidden = !showReload;
      if (resultBox) {
        resultBox.hidden = false;
        resultBox.focus();
      }
    }

    async function sendDecision(decision, note, triggerBtn) {
      clearError();
      const endpoint = cfg.decisionEndpointBase + "/" + encodeURIComponent(proposalId) + "/decision";
      const payload = decision === "dismissed" ? { decision, note } : { decision };
      setBusy(true, triggerBtn, "記録しています…");
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(payload)
        });
        const body = await res.json().catch(() => null);
        if (res.status === 409 || (body && body.error === "proposal_already_decided")) {
          finalizeCard(
            "conflict",
            "判断済み",
            errorMessage(409, "proposal_already_decided"),
            "",
            true
          );
          return;
        }
        if (!res.ok || !body || body.ok !== true) {
          const code = body && typeof body.error === "string" ? body.error : "";
          setBusy(false, null, "");
          showError(errorMessage(res.status, code), res.status === 401 || code === "authentication_required");
          return;
        }
        if (decision === "applied") {
          finalizeCard(
            "applied",
            "反映されました",
            "認めた記録を保存しました。場所ページの表示は自動では変わりません。",
            "",
            false
          );
        } else {
          finalizeCard(
            "dismissed",
            "見送り",
            "見送りの記録を保存しました。",
            note || "",
            false
          );
        }
      } catch {
        setBusy(false, null, "");
        showError(errorMessage(0, ""), false);
      }
    }

    if (applyBtn) {
      applyBtn.addEventListener("click", () => {
        sendDecision("applied", "", applyBtn);
      });
    }

    if (openDismissBtn && dismissPanel) {
      openDismissBtn.addEventListener("click", () => {
        clearError();
        const willOpen = dismissPanel.hidden;
        dismissPanel.hidden = !willOpen;
        openDismissBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        if (willOpen && noteInput) noteInput.focus();
      });
    }

    if (cancelDismissBtn && dismissPanel && openDismissBtn) {
      cancelDismissBtn.addEventListener("click", () => {
        clearError();
        dismissPanel.hidden = true;
        openDismissBtn.setAttribute("aria-expanded", "false");
        openDismissBtn.focus();
      });
    }

    if (submitDismissBtn && noteInput) {
      submitDismissBtn.addEventListener("click", () => {
        const reason = String(noteInput.value || "").trim();
        if (!reason) {
          showError("見送る理由を入力してください。", false);
          noteInput.focus();
          return;
        }
        sendDecision("dismissed", reason.slice(0, 500), submitDismissBtn);
      });
    }

    if (reloadBtn) {
      reloadBtn.addEventListener("click", () => {
        window.location.reload();
      });
    }
  });
})();`;

const MY_PROPOSALS_CLIENT_SCRIPT = `(() => {
  const cfgEl = document.getElementById("pv4r-my-config");
  if (!cfgEl) return;
  let cfg;
  try { cfg = JSON.parse(cfgEl.textContent || "{}"); } catch { return; }

  const listEl = document.getElementById("pv4r-own-list");
  const emptyAllEl = document.getElementById("pv4r-empty-all");
  const emptyFilteredEl = document.getElementById("pv4r-empty-filtered");
  const loadingEl = document.getElementById("pv4r-loading");
  const errBox = document.getElementById("pv4r-fetch-error");
  const errText = document.getElementById("pv4r-fetch-error-text");
  const retryBtn = document.getElementById("pv4r-retry");
  const resetFilterBtn = document.getElementById("pv4r-reset-filter");
  const countEl = document.getElementById("pv4r-my-count");
  const filterBtns = Array.from(document.querySelectorAll("[data-pv4r-filter]"));
  if (!listEl || filterBtns.length === 0) return;

  let activeFilter = "all";
  let reqSeq = 0;

  const STATUS_LABELS = { pending: "確認待ち", applied: "反映されました", dismissed: "見送り" };
  const FACILITY_LABELS = cfg.facilityLabels || {};
  const CATEGORY_LABELS = cfg.categoryLabels || {};
  const CURRENT_VALUES = cfg.currentValues || {};

  function nonEmpty(v) {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t ? t : null;
  }

  function safeUrl(v) {
    const s = nonEmpty(v);
    if (!s) return null;
    try {
      const u = new URL(s);
      return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
    } catch { return null; }
  }

  function formatDate(raw) {
    if (!raw) return "";
    const s = String(raw).trim();
    const norm = /^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}$/.test(s) ? s.replace(" ", "T") + "Z" : s;
    const ms = Date.parse(norm);
    if (!Number.isFinite(ms)) return "";
    return new Intl.DateTimeFormat("ja", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(ms));
  }

  function titleOf(type, payload) {
    const action = nonEmpty(payload.action);
    if (type === "hours") return "利用時間の変更";
    if (type === "classification") return "分類の変更";
    if (type === "facility") {
      if (action === "remove") return "この場所にあるものの削除";
      if (action === "update") return "この場所にあるものの変更";
      return "この場所にあるものの追加";
    }
    if (type === "parking") {
      if (action === "add") return "駐車場の追加";
      if (action === "remove") return "駐車場の削除";
      return "駐車場の変更";
    }
    if (type === "address") return "住所の変更";
    if (type === "link") return "リンクの提案";
    if (type === "access") return "行き方の変更";
    if (type === "typo") return "誤字などの直し";
    return "情報の提案";
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function renderCardFromRaw(raw) {
    let payload = {};
    try {
      const parsed = JSON.parse(raw.proposed_payload_json || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
    } catch {}

    const status = raw.proposal_status === "applied" || raw.proposal_status === "dismissed" ? raw.proposal_status : "pending";
    const type = String(raw.proposal_type || "");
    const article = el("article", "pv4r-card");
    article.setAttribute("data-pv4r-own-card", String(raw.proposal_id || ""));
    article.setAttribute("data-pv4r-status", status);

    const head = el("div", "pv4r-card-head");
    head.appendChild(el("h2", "pv4r-ct", titleOf(type, payload)));
    const badge = el("span", "pv4r-badge " + (status === "applied" ? "is-applied" : status === "dismissed" ? "is-dismissed" : "is-pending"), STATUS_LABELS[status]);
    badge.setAttribute("data-pv4r-status-badge", status);
    head.appendChild(badge);
    article.appendChild(head);

    const created = formatDate(raw.created_at);
    const reviewed = formatDate(raw.reviewed_at);
    if (created || reviewed) {
      const who = el("div", "pv4r-who");
      const parts = [];
      if (created) parts.push("提案日：" + created);
      if (reviewed) parts.push("確認日：" + reviewed);
      who.textContent = parts.join(" ・ ");
      article.appendChild(who);
    }

    const ba = el("div", "pv4r-ba");
    const addRow = (lab, val, gap) => {
      const r = el("div", gap ? "pv4r-row pv4r-row-gap" : "pv4r-row");
      r.appendChild(el("div", "pv4r-lab", lab));
      r.appendChild(el("div", "pv4r-val", val));
      ba.appendChild(r);
    };

    const note = nonEmpty(payload.note);
    if (type === "facility") {
      const action = nonEmpty(payload.action) || "add";
      const rowLab = action === "remove" ? "なくなるもの" : action === "update" ? "変更するもの" : "追加するもの";
      const kind = nonEmpty(payload.facilityKind);
      const known = kind && FACILITY_LABELS[kind] ? FACILITY_LABELS[kind] : null;
      const count = typeof payload.count === "number" && Number.isInteger(payload.count) ? payload.count : null;
      if (known) {
        addRow(rowLab, count !== null ? known + "（" + count + "か所）" : known, false);
        if (note) addRow("場所のメモ", note, true);
      } else if (kind === "other" && note) {
        addRow(rowLab, count !== null ? note + "（" + count + "か所）" : note, false);
      } else {
        const fb = note || kind || "内容なし";
        addRow(rowLab, count !== null ? fb + "（" + count + "か所）" : fb, false);
      }
    } else {
      const cur = type === "address" && cfg.exposeLocation === false ? (CURRENT_VALUES[type] || "未登録") : (nonEmpty(payload.currentValue) || CURRENT_VALUES[type] || "未登録");
      let after = "";
      if (type === "classification") {
        const cid = nonEmpty(payload.primaryCategory) || nonEmpty(payload.proposedValue);
        after = (cid && CATEGORY_LABELS[cid]) || cid || "未指定";
      } else if (type === "parking") {
        const pt = nonEmpty(payload.proposedValue);
        const cap = typeof payload.capacity === "number" && Number.isInteger(payload.capacity) ? payload.capacity : null;
        after = [pt, cap !== null ? cap + "台" : null, !pt && note ? note : null].filter(Boolean).join("・") || "内容なし";
      } else if (type === "link") {
        after = nonEmpty(payload.url) || nonEmpty(payload.proposedValue) || "内容なし";
      } else {
        after = nonEmpty(payload.proposedValue) || "内容なし";
      }
      addRow("変更前", cur, false);
      const arr = el("div", "pv4r-arr", "↓");
      arr.setAttribute("aria-hidden", "true");
      ba.appendChild(arr);
      addRow("変更後", after, false);
      if (note && (type !== "parking" || nonEmpty(payload.proposedValue))) {
        addRow("メモ", note, true);
      }
    }
    article.appendChild(ba);

    const ev = payload.evidence && typeof payload.evidence === "object" && !Array.isArray(payload.evidence) ? payload.evidence : null;
    if (ev) {
      const kind = nonEmpty(ev.kind);
      const evNote = nonEmpty(ev.note);
      const evUrl = safeUrl(ev.url);
      let summary = null;
      if (kind === "on_site") summary = evNote ? "現地で確認（" + evNote + "）" : "現地で確認";
      else if (kind === "official") summary = evNote ? "公式の案内（" + evNote + "）" : "公式の案内";
      else if (kind === "my_record") {
        const obsId = nonEmpty(ev.observationId);
        summary = ["自分の記録", obsId ? "ID：" + obsId : "", evNote || ""].filter(Boolean).join("・");
      } else {
        summary = evNote;
      }
      if (summary || evUrl) {
        const kv = el("div", "pv4r-kv");
        kv.appendChild(el("div", "pv4r-k", "根拠"));
        const v = el("div", "pv4r-v");
        if (summary) v.appendChild(el("span", "", summary));
        if (evUrl) {
          const wrap = el("span", "pv4r-ev-url");
          const a = el("a", "pv4r-inline-link", evUrl);
          a.href = evUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          wrap.appendChild(a);
          v.appendChild(wrap);
        }
        kv.appendChild(v);
        article.appendChild(kv);
      }
    }

    const hasPhoto = Boolean(nonEmpty(payload.photoAssetId) || (payload.photoRef && typeof payload.photoRef === "object" && nonEmpty(payload.photoRef.assetId)));
    if (hasPhoto) {
      const pl = el("div", "pv4r-photoline");
      pl.setAttribute("data-pv4r-photo-ref", "");
      const thumb = el("span", "pv4r-thumb");
      thumb.setAttribute("aria-hidden", "true");
      const svgNs = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNs, "svg");
      svg.setAttribute("class", "pv4r-ic");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      const rect = document.createElementNS(svgNs, "rect");
      rect.setAttribute("x", "3.5");
      rect.setAttribute("y", "5");
      rect.setAttribute("width", "17");
      rect.setAttribute("height", "14");
      rect.setAttribute("rx", "2.5");
      const circle = document.createElementNS(svgNs, "circle");
      circle.setAttribute("cx", "9");
      circle.setAttribute("cy", "10");
      circle.setAttribute("r", "1.6");
      const path = document.createElementNS(svgNs, "path");
      path.setAttribute("d", "m5 17.5 4.5-4 3.5 3 2.5-2.2 3.5 3.2");
      svg.appendChild(rect);
      svg.appendChild(circle);
      svg.appendChild(path);
      thumb.appendChild(svg);
      pl.appendChild(thumb);
      pl.appendChild(el("span", "pv4r-pt", "写真が1枚付いています"));
      article.appendChild(pl);
    }

    const reviewNote = nonEmpty(raw.review_note);
    if (reviewNote) {
      const rn = el("div", "pv4r-review-note");
      rn.setAttribute("data-pv4r-review-note", "");
      rn.appendChild(el("div", "pv4r-rn-k", status === "dismissed" ? "見送りの理由" : "確認メモ"));
      rn.appendChild(el("div", "pv4r-rn-v", reviewNote));
      article.appendChild(rn);
    }

    return article;
  }

  function updateFilterButtons(next) {
    activeFilter = next;
    filterBtns.forEach((btn) => {
      const sel = btn.getAttribute("data-pv4r-filter") === next;
      btn.classList.toggle("sel", sel);
      btn.setAttribute("aria-pressed", sel ? "true" : "false");
    });
  }

  function applyLocalManagerFilter(next) {
    const cards = Array.from(listEl.querySelectorAll("[data-pv4r-own-card]"));
    let visible = 0;
    cards.forEach((card) => {
      const show = next === "all" || card.getAttribute("data-pv4r-status") === next;
      card.hidden = !show;
      if (show) visible += 1;
    });
    if (countEl) countEl.textContent = String(visible) + "件";
    if (emptyAllEl) emptyAllEl.hidden = cards.length > 0;
    if (emptyFilteredEl) emptyFilteredEl.hidden = !(cards.length > 0 && visible === 0);
  }

  async function loadFromApi(next) {
    const mySeq = ++reqSeq;
    if (errBox) errBox.hidden = true;
    if (loadingEl) loadingEl.hidden = false;
    const url = next === "all" ? cfg.listEndpoint : cfg.listEndpoint + "?proposal_status=" + encodeURIComponent(next);
    try {
      const res = await fetch(url, { headers: { accept: "application/json" }, credentials: "same-origin" });
      const body = await res.json().catch(() => null);
      if (mySeq !== reqSeq) return;
      if (loadingEl) loadingEl.hidden = true;
      if (!res.ok || !body || body.ok !== true || !Array.isArray(body.proposals)) {
        if (errText) errText.textContent = "提案の一覧を読み込めませんでした。もう一度お試しください。";
        if (errBox) errBox.hidden = false;
        return;
      }
      listEl.textContent = "";
      body.proposals.forEach((p) => listEl.appendChild(renderCardFromRaw(p)));
      const n = body.proposals.length;
      if (countEl) countEl.textContent = String(n) + "件";
      if (emptyAllEl) emptyAllEl.hidden = !(next === "all" && n === 0);
      if (emptyFilteredEl) emptyFilteredEl.hidden = !(next !== "all" && n === 0);
    } catch {
      if (mySeq !== reqSeq) return;
      if (loadingEl) loadingEl.hidden = true;
      if (errText) errText.textContent = "通信エラーのため読み込めませんでした。もう一度お試しください。";
      if (errBox) errBox.hidden = false;
    }
  }

  function selectFilter(next) {
    updateFilterButtons(next);
    if (cfg.isManager) {
      applyLocalManagerFilter(next);
    } else {
      loadFromApi(next);
    }
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-pv4r-filter");
      if (next) selectFilter(next);
    });
  });

  if (retryBtn) {
    retryBtn.addEventListener("click", () => selectFilter(activeFilter));
  }
  if (resetFilterBtn) {
    resetFilterBtn.addEventListener("click", () => selectFilter("all"));
  }
})();`;

export function renderPlaceV4ReviewPage(input: {
  data: PlaceV4ReviewPageData;
  viewerAuthenticated: boolean;
  prefix?: string;
}): string {
  const { data } = input;
  const prefix = input.prefix ?? "/ja";
  const encodedPlaceId = encodeURIComponent(data.placeId);
  const placeHref = `${prefix}/places/${encodedPlaceId}`;
  const myProposalsHref = placeV4MyProposalsPath(data.placeId, prefix);
  const currentPath = placeV4ReviewPath(data.placeId, prefix);
  const loginHref = `${prefix}/login?redirect=${encodeURIComponent(currentPath)}`;
  const roleLabel = data.managerRole === "steward" ? "管理者の画面" : "持ち主の画面";

  let mainContent = "";
  let scriptHtml = "";

  if (!input.viewerAuthenticated) {
    mainContent = `
      <div class="pv4r-pname">${e(data.placeName)} ・ ${e(roleLabel)}</div>
      <h1 class="pv4r-title">確認待ちの提案</h1>
      <section class="pv4r-empty" data-pv4r-guest-notice>
        <h2 class="pv4r-empty-title">ログインが必要です</h2>
        <p class="pv4r-empty-body">確認画面を開くには、この場所の持ち主・管理者アカウントでログインしてください。</p>
        <div class="pv4r-empty-actions">
          <a class="pv4r-btn-primary" href="${e(loginHref)}">ログインする</a>
          <a class="pv4r-btn-line pv4r-btn-gray" href="${e(placeHref)}">場所ページに戻る</a>
        </div>
      </section>`;
  } else if (!data.isManager) {
    mainContent = `
      <div class="pv4r-pname">${e(data.placeName)}</div>
      <h1 class="pv4r-title">確認待ちの提案</h1>
      <section class="pv4r-empty" data-pv4r-forbidden>
        <h2 class="pv4r-empty-title">この画面は開けません</h2>
        <p class="pv4r-empty-body">確認画面は、この場所の持ち主・管理者だけが開けます。</p>
        <div class="pv4r-empty-actions">
          <a class="pv4r-btn-primary" href="${e(myProposalsHref)}">あなたの提案を見る</a>
          <a class="pv4r-btn-line pv4r-btn-gray" href="${e(placeHref)}">場所ページに戻る</a>
        </div>
      </section>`;
  } else {
    const pendingCount = data.proposals.length;
    const cardsHtml =
      pendingCount > 0
        ? `<div data-pv4r-list>${data.proposals.map((item) => renderReviewCardHtml(item, loginHref)).join("")}</div>`
        : `<section class="pv4r-empty" data-pv4r-empty>
            <h2 class="pv4r-empty-title">確認待ちの提案はありません</h2>
            <p class="pv4r-empty-body">新しい提案が届くと、ここに表示されます。</p>
            <div class="pv4r-empty-actions">
              <a class="pv4r-btn-line" href="${e(placeHref)}">場所ページに戻る</a>
            </div>
          </section>`;
    const honestNote =
      '<p class="pv4r-note" data-pv4r-honest-note>「認める」「見送る」の判断は提案の記録として残ります。場所ページの表示は自動では変わりません。見送るときは理由を入力してください（提案した人の一覧に表示されます）。</p>';

    mainContent = `
      <div class="pv4r-pname">${e(data.placeName)} ・ ${e(roleLabel)}</div>
      <h1 class="pv4r-title">確認待ちの提案 <span class="pv4r-nb" id="pv4r-count">${pendingCount}件</span></h1>
      ${cardsHtml}
      ${honestNote}`;

    const clientConfig = {
      placeId: data.placeId,
      pendingCount,
      decisionEndpointBase: `/api/v1/places/${encodedPlaceId}/correction-proposals`,
    };
    scriptHtml = `<script type="application/json" id="pv4r-review-config">${safeJsonForScript(clientConfig)}</script><script>${REVIEW_CLIENT_SCRIPT}</script>`;
  }

  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(data.placeName)} — 確認待ちの提案 | ZUKAN</title><style>
${APP_EXPERIENCE_STYLES}
${PLACE_V4_PROPOSAL_LIST_STYLES}</style></head><body data-zukan-app-experience="place-v4-review">${renderAppExperienceHeader("ja", 3, input.viewerAuthenticated, "place-v4-review-main", { currentPath })}<main id="place-v4-review-main" tabindex="-1" class="pv4r" data-place-v4-review="${e(data.placeId)}">
  <div class="pv4r-topbar"><a class="pv4r-back" href="${e(placeHref)}" aria-label="場所に戻る">${BACK_ICON}</a></div>
  ${mainContent}
</main>${renderAppExperienceNavigation("ja", 3, "bottom", input.viewerAuthenticated)}${renderAppExperienceQuickCamera("ja")}${scriptHtml}</body></html>`;
}

export function renderPlaceV4MyProposalsPage(input: {
  data: PlaceV4MyProposalsPageData;
  viewerAuthenticated: boolean;
  prefix?: string;
}): string {
  const { data } = input;
  const prefix = input.prefix ?? "/ja";
  const encodedPlaceId = encodeURIComponent(data.placeId);
  const placeHref = `${prefix}/places/${encodedPlaceId}`;
  const proposeHref = placeV4ProposePath(data.placeId, prefix);
  const reviewHref = placeV4ReviewPath(data.placeId, prefix);
  const currentPath = placeV4MyProposalsPath(data.placeId, prefix);
  const loginHref = `${prefix}/login?redirect=${encodeURIComponent(currentPath)}`;

  let mainContent = "";
  let scriptHtml = "";

  if (!input.viewerAuthenticated) {
    mainContent = `
      <div class="pv4r-pname">${e(data.placeName)}</div>
      <h1 class="pv4r-title">あなたの提案</h1>
      <section class="pv4r-empty" data-pv4r-guest-notice>
        <h2 class="pv4r-empty-title">ログインが必要です</h2>
        <p class="pv4r-empty-body">あなたの提案を見るにはログインしてください。</p>
        <div class="pv4r-empty-actions">
          <a class="pv4r-btn-primary" href="${e(loginHref)}">ログインする</a>
          <a class="pv4r-btn-line pv4r-btn-gray" href="${e(placeHref)}">場所ページに戻る</a>
        </div>
      </section>`;
  } else {
    const count = data.proposals.length;
    const filterChips = [
      { value: "all", label: "すべて" },
      { value: "pending", label: PLACE_V4_PROPOSAL_STATUS_LABELS.pending },
      { value: "applied", label: PLACE_V4_PROPOSAL_STATUS_LABELS.applied },
      { value: "dismissed", label: PLACE_V4_PROPOSAL_STATUS_LABELS.dismissed },
    ]
      .map(
        (chip, idx) =>
          `<button type="button" class="pv4r-chip${idx === 0 ? " sel" : ""}" data-pv4r-filter="${chip.value}" aria-pressed="${idx === 0 ? "true" : "false"}">${e(chip.label)}</button>`,
      )
      .join("");

    const filtersHtml = count > 0 ? `<div class="pv4r-filters" role="group" aria-label="状態で絞り込む">${filterChips}</div>` : "";
    const cardsHtml = data.proposals.map((item) => renderOwnProposalCardHtml(item)).join("");
    const managerLinkHtml = data.isManager
      ? `<a class="pv4r-btn-line" href="${e(reviewHref)}" data-pv4r-to-review>持ち主の確認画面を見る</a>`
      : "";

    mainContent = `
      <div class="pv4r-pname">${e(data.placeName)}</div>
      <h1 class="pv4r-title">あなたの提案 <span class="pv4r-nb" id="pv4r-my-count">${count}件</span></h1>
      ${filtersHtml}
      <div class="pv4r-loading" id="pv4r-loading" role="status" aria-live="polite" hidden>読み込んでいます…</div>
      <div class="pv4r-alert" id="pv4r-fetch-error" role="alert" aria-live="assertive" hidden>
        <div id="pv4r-fetch-error-text"></div>
        <div class="pv4r-alert-actions"><button type="button" class="pv4r-btn-line pv4r-btn-gray" id="pv4r-retry">もう一度読み込む</button></div>
      </div>
      <div id="pv4r-own-list" data-pv4r-own-list>${cardsHtml}</div>
      <section class="pv4r-empty" id="pv4r-empty-all" data-pv4r-empty${count > 0 ? " hidden" : ""}>
        <h2 class="pv4r-empty-title">この場所への提案はまだありません</h2>
        <p class="pv4r-empty-body">情報の直しや追加を提案すると、ここに状態が表示されます。</p>
        <div class="pv4r-empty-actions">
          <a class="pv4r-btn-primary" href="${e(proposeHref)}">情報を提案する</a>
          <a class="pv4r-btn-line pv4r-btn-gray" href="${e(placeHref)}">場所ページに戻る</a>
        </div>
      </section>
      <section class="pv4r-empty" id="pv4r-empty-filtered" data-pv4r-empty-filtered hidden>
        <h2 class="pv4r-empty-title">該当する提案はありません</h2>
        <p class="pv4r-empty-body">ほかの状態に切り替えると、提出済みの提案を確認できます。</p>
        <div class="pv4r-empty-actions">
          <button type="button" class="pv4r-btn-line" id="pv4r-reset-filter">すべて表示する</button>
        </div>
      </section>
      <p class="pv4r-note" data-pv4r-own-note>確認の結果がここに記録されます。分類以外の項目は、場所ページの表示へ自動では切り替わりません。</p>
      <div class="pv4r-footer-actions">
        ${count > 0 ? `<a class="pv4r-btn-primary" href="${e(proposeHref)}">新しく情報を提案する</a>` : ""}
        ${managerLinkHtml}
      </div>`;

    const categoryLabels: Record<string, string> = Object.fromEntries(
      PLACE_CATEGORIES.map((cat) => [cat.id, cat.label]),
    );
    const clientConfig = {
      placeId: data.placeId,
      isManager: data.isManager,
      listEndpoint: `/api/v1/places/${encodedPlaceId}/correction-proposals`,
      currentValues: data.currentValues,
      exposeLocation: data.exposeLocation,
      facilityLabels: Object.fromEntries(FACILITY_LABEL_BY_KIND.entries()),
      categoryLabels,
    };
    scriptHtml = `<script type="application/json" id="pv4r-my-config">${safeJsonForScript(clientConfig)}</script><script>${MY_PROPOSALS_CLIENT_SCRIPT}</script>`;
  }

  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(data.placeName)} — あなたの提案 | ZUKAN</title><style>
${APP_EXPERIENCE_STYLES}
${PLACE_V4_PROPOSAL_LIST_STYLES}</style></head><body data-zukan-app-experience="place-v4-proposals">${renderAppExperienceHeader("ja", 3, input.viewerAuthenticated, "place-v4-proposals-main", { currentPath })}<main id="place-v4-proposals-main" tabindex="-1" class="pv4r" data-place-v4-proposals="${e(data.placeId)}">
  <div class="pv4r-topbar"><a class="pv4r-back" href="${e(placeHref)}" aria-label="場所に戻る">${BACK_ICON}</a></div>
  ${mainContent}
</main>${renderAppExperienceNavigation("ja", 3, "bottom", input.viewerAuthenticated)}${renderAppExperienceQuickCamera("ja")}${scriptHtml}</body></html>`;
}
