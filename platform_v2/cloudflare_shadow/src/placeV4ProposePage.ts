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
  type PlaceCategoryId,
} from "./placeCategories";
import { buildPlaceV4Facilities, type PlaceV4FacilityRow } from "./placeDetailV4Data";
import type { PlaceV4ProposalType } from "./placeV4CorrectionProposals";

export type PlaceV4ProposeCurrentValues = Partial<Record<PlaceV4ProposalType, string>>;

export type PlaceV4ProposePageData = {
  placeId: string;
  placeName: string;
  hasOwner: boolean;
  isManager: boolean;
  classificationImmediate: boolean;
  currentCategoryId: PlaceCategoryId | null;
  currentValues: PlaceV4ProposeCurrentValues;
};

export type PlaceV4ProposeTypeMeta = {
  readonly type: PlaceV4ProposalType;
  readonly label: string;
  readonly sectionTitle: string;
  readonly fieldLabel: string;
};

export const PLACE_V4_PROPOSE_TYPE_META: readonly PlaceV4ProposeTypeMeta[] = [
  { type: "hours", label: "利用時間", sectionTitle: "利用時間の提案", fieldLabel: "新しい利用時間" },
  { type: "classification", label: "分類", sectionTitle: "分類の提案", fieldLabel: "新しい分類" },
  { type: "facility", label: "この場所にあるもの", sectionTitle: "この場所にあるものの提案", fieldLabel: "この場所にあるものの名前" },
  { type: "parking", label: "駐車場", sectionTitle: "駐車場の提案", fieldLabel: "新しい駐車場の情報" },
  { type: "address", label: "住所", sectionTitle: "住所の提案", fieldLabel: "新しい住所" },
  { type: "link", label: "リンク", sectionTitle: "リンクの提案", fieldLabel: "新しいリンク（URL）" },
  { type: "access", label: "行き方", sectionTitle: "行き方の提案", fieldLabel: "新しい行き方" },
  { type: "typo", label: "誤字などの直し", sectionTitle: "誤字などの直しの提案", fieldLabel: "直したい内容" },
];

export const PLACE_V4_PROPOSE_EVIDENCE_CHIPS = [
  { kind: "on_site", label: "現地の案内板を見た" },
  { kind: "official", label: "公式の案内" },
  { kind: "my_record", label: "自分の記録" },
] as const;

export const PLACE_V4_FACILITY_ACTIONS = [
  { value: "add", label: "追加する" },
  { value: "update", label: "変更する" },
  { value: "remove", label: "なくなった" },
] as const;

const OWNER_CATEGORY_SOURCES = new Set(["human", "manual", "owner"]);
const FACILITY_CONFIRMED = ["confirmed", "available", "verified"];

const e = escapeHtml;

export function placeV4ProposePath(placeId: string, prefix = "/ja"): string {
  return `${prefix}/places/${encodeURIComponent(placeId)}/edit-propose`;
}

export function placeV4ReviewPath(placeId: string, prefix = "/ja"): string {
  return `${prefix}/places/${encodeURIComponent(placeId)}/edit-review`;
}

export function placeV4MyProposalsPath(placeId: string, prefix = "/ja"): string {
  return `${prefix}/places/${encodeURIComponent(placeId)}/proposals`;
}

export function placeV4ProposalErrorMessage(status: number, errorCode: string | null | undefined): string {
  const code = typeof errorCode === "string" ? errorCode.trim() : "";
  if (status === 401 || code === "authentication_required") {
    return "提案を送るにはログインが必要です。";
  }
  if (status === 429 || code === "proposal_rate_limited") {
    return "同じ場所への提案は10分に1回までです。時間をおいてからもう一度送ってください。";
  }
  switch (code) {
    case "observation_at_place_required":
      return "この項目は、この場所で記録を残した人だけが出せます。分類と誤字の直しは記録がなくても送れます。";
    case "observation_not_owned":
      return "自分で残した記録のIDを入れてください。";
    case "phone_proposal_not_supported":
      return "電話番号は持ち主だけが変えられます。";
    case "invalid_category":
      return "分類を選び直してください。";
    case "invalid_facility_kind":
      return "この場所にあるものの内容を入れてください。";
    case "invalid_facility_action":
      return "追加・変更・なくなったのどれかを選んでください。";
    case "invalid_parking_action":
      return "駐車場の内容を入れ直してください。";
    case "invalid_proposal_url":
      return "http:// または https:// で始まるURLを入れてください。";
    case "invalid_proposal_payload":
      return "新しい内容を入れてください。";
    case "invalid_proposal_type":
      return "直す項目を選び直してください。";
    case "evidence_required":
    case "invalid_evidence_kind":
      return "どこで確認したかを選んでください。";
    case "evidence_note_required":
      return "現地で確認した内容を2文字以上で入れてください。";
    case "invalid_evidence_url":
      return "公式のURLは http:// または https:// で始まる形で入れてください。";
    case "evidence_detail_required":
      return "公式のURLか、確認した内容を2文字以上で入れてください。";
    case "evidence_observation_required":
      return "自分の記録IDを入れてください。";
    case "observation_not_found":
      return "その記録IDが見つかりませんでした。自分の記録IDを確かめてください。";
    case "same_origin_required":
      return "ページを開き直してから、もう一度送ってください。";
    default:
      break;
  }
  if (status === 403) return "この提案を送る権限がありません。";
  if (status === 404) return "この場所には今、提案を送れません。";
  if (status === 400) return "入力した内容を確かめてください。";
  return "送れませんでした。通信を確かめて、もう一度送ってください。";
}

function resolveCategory(
  stored: string | null | undefined,
  name: string,
  kind: string,
  metadataJson: string | null | undefined,
): { id: PlaceCategoryId; label: string } | null {
  const id: string | null =
    stored ?? classifyPlace({ canonical_name: name, place_kind: kind, metadata_json: metadataJson })?.primary ?? null;
  if (!id || id === HIDDEN_CATEGORY || !isPlaceCategoryId(id)) return null;
  return { id, label: placeCategoryDef(id).label };
}

export async function loadPlaceV4ProposePageData(input: {
  db: Env["OBS_DB"];
  placeId: string;
  viewerUserId: string | null;
  now?: Date;
}): Promise<PlaceV4ProposePageData | null> {
  const place = await input.db
    .prepare(
      `SELECT place_id, canonical_name, place_kind, locality_label, public_profile_status, superseded_by_place_id, metadata_json
         FROM places
        WHERE place_id = ?
        LIMIT 1`,
    )
    .bind(input.placeId)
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

  const policy = await input.db
    .prepare(
      `SELECT place_visibility, public_location_mode
         FROM place_policies
        WHERE place_id = ? AND valid_to IS NULL
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(input.placeId)
    .first<{ place_visibility: string; public_location_mode: string | null }>()
    .catch(() => null);

  if (policy && policy.place_visibility !== "public") {
    return null;
  }
  const exposeLocation = !policy || policy.public_location_mode === "place";
  const nowIso = (input.now ?? new Date()).toISOString();

  const [managersRes, existingCat, facilityRows] = await Promise.all([
    input.db
      .prepare(
        `SELECT user_id, role
           FROM field_managers
          WHERE field_id = ?
            AND role IN ('owner', 'steward')
            AND (expires_at IS NULL OR expires_at > ?)
          LIMIT 20`,
      )
      .bind(input.placeId, nowIso)
      .all<{ user_id: string; role: string }>()
      .catch(() => ({ results: [] })),
    input.db
      .prepare("SELECT primary_category, status, source FROM place_category_assignments WHERE place_id = ? LIMIT 1")
      .bind(input.placeId)
      .first<{ primary_category: string; status: string; source: string }>()
      .catch(() => null),
    input.db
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
      .bind(input.placeId, ...FACILITY_CONFIRMED)
      .all<PlaceV4FacilityRow>()
      .catch(() => ({ results: [] })),
  ]);

  const managers = (managersRes.results ?? []).map((r) => ({ userId: String(r.user_id), role: String(r.role) }));
  const hasOwner = managers.length > 0;
  const isManager = Boolean(input.viewerUserId && managers.some((m) => m.userId === input.viewerUserId));
  const ownerPlacedCategory =
    hasOwner && Boolean(existingCat && existingCat.status === "confirmed" && OWNER_CATEGORY_SOURCES.has(existingCat.source));
  const classificationImmediate = isManager || !ownerPlacedCategory;

  const storedCatId = existingCat?.status === "confirmed" ? existingCat.primary_category : null;
  const category = resolveCategory(storedCatId, place.canonical_name, place.place_kind, place.metadata_json);

  const locality = exposeLocation && place.locality_label ? place.locality_label.trim() : "";
  const builtFacilities = buildPlaceV4Facilities(facilityRows.results ?? [], {
    address: locality,
    boundary: null,
    exposeLocation,
  });

  const currentValues: PlaceV4ProposeCurrentValues = {};
  if (category) {
    currentValues.classification = category.label;
  }
  if (locality) {
    currentValues.address = locality;
  }
  if (builtFacilities.facilities.length > 0) {
    currentValues.facility = builtFacilities.facilities
      .map((f) => (f.count ? `${f.label}（${f.count}か所）` : f.label))
      .join("、");
  }
  if (builtFacilities.parking.length > 0) {
    const caps = builtFacilities.parking.map((p) => p.capacity);
    const total = caps.every((c): c is number => c !== null) ? (caps as number[]).reduce((a, b) => a + b, 0) : null;
    currentValues.parking = total !== null ? `${builtFacilities.parking.length}か所（あわせて${total}台）` : `${builtFacilities.parking.length}か所`;
  }
  if (builtFacilities.access) {
    currentValues.access = builtFacilities.access;
  }

  return {
    placeId: place.place_id,
    placeName: place.canonical_name,
    hasOwner,
    isManager,
    classificationImmediate,
    currentCategoryId: category?.id ?? null,
    currentValues,
  };
}

export type PlaceV4ProposeRenderInput = {
  data: PlaceV4ProposePageData;
  viewerAuthenticated: boolean;
  prefix?: string;
};

const BACK_ICON = '<svg class="pv4p-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5.5-6 6.5 6 6.5"/></svg>';

function handlingMeta(type: PlaceV4ProposalType, data: PlaceV4ProposePageData): {
  immediate: boolean;
  condClass: "ok" | "chk";
  condHtml: string;
  statusText: string;
} {
  const immediate = type === "classification" && data.classificationImmediate;
  const reviewer = data.hasOwner ? "持ち主" : "運営";
  if (immediate) {
    return {
      immediate: true,
      condClass: "ok",
      condHtml: '<span class="pv4p-nb">送ると</span><span class="pv4p-nb">すぐに出ます</span>',
      statusText: "送るとすぐに出ます",
    };
  }
  return {
    immediate: false,
    condClass: "chk",
    condHtml: `<span class="pv4p-nb">${reviewer}の確認の</span><span class="pv4p-nb">あとに出ます</span>`,
    statusText: `${reviewer}の確認待ち`,
  };
}

function renderConfirmationNoteHtml(type: PlaceV4ProposalType, data: PlaceV4ProposePageData, proposalsHref: string): string {
  const immediate = type === "classification" && data.classificationImmediate;
  const listTail = `結果は、<a class="pv4p-inline-link" href="${e(proposalsHref)}" data-pv4p-my-proposals-link>あなたの提案の一覧</a>で見られます。`;
  if (immediate) {
    return data.hasOwner
      ? `この提案は<b>送るとすぐ</b>に、ページへ出ます。${listTail}`
      : `この場所には、持ち主がまだ登録されていません。この提案は<b>送るとすぐ</b>に、ページへ出ます。${listTail}`;
  }
  if (data.hasOwner) {
    return `この提案は<b>持ち主の確認のあと</b>に、ページへ出ます。${listTail}`;
  }
  return `この場所には、持ち主がまだ登録されていません。提案は<b>運営の確認のあと</b>に、ページへ出ます。${listTail}`;
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export const PLACE_V4_PROPOSE_STYLES = `
:root{color-scheme:light}
html,body{margin:0;padding:0;background:#FFFFFF;color:#17211B;font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,BlinkMacSystemFont,sans-serif;-webkit-font-smoothing:antialiased}
.pv4p{color:#17211B;background:#FFFFFF;max-width:680px;margin:0 auto;padding:0 20px 116px;min-width:0;letter-spacing:.01em;box-sizing:border-box}
.pv4p *{box-sizing:border-box}
.pv4p-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.pv4p-topbar{display:flex;align-items:center;justify-content:space-between;padding:12px 0 4px}
.pv4p-back,.pv4p-back:visited{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;margin-left:-10px;border-radius:50%;color:#17211B;text-decoration:none}
.pv4p-back:hover{background:#F7F7F3}
.pv4p-pname{font-size:15px;font-weight:700;color:#55615A;margin:14px 0 0;line-height:1.5;overflow-wrap:anywhere}
.pv4p-title{font-size:26px;font-weight:800;letter-spacing:-.01em;line-height:1.35;margin:2px 0 0;color:#17211B}
.pv4p-h{font-size:19px;font-weight:800;letter-spacing:-.01em;line-height:1.4;margin:32px 0 12px;color:#17211B}
.pv4p-login-banner{margin-top:16px;padding:14px 16px;border:1.5px solid #68746C;border-radius:14px;background:#F7F7F3;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.pv4p-login-banner p{margin:0;font-size:15px;font-weight:600;color:#17211B;line-height:1.6}
.pv4p-login-link,.pv4p-login-link:visited{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 16px;border-radius:12px;border:1.5px solid #143F2E;background:#FFFFFF;color:#143F2E;font-size:14.5px;font-weight:700;text-decoration:none}
.pv4p-type-list{display:flex;flex-direction:column;gap:10px}
.pv4p-itemrow{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;border:1px solid #DDE2DC;border-radius:14px;padding:14px 16px;min-height:56px;background:#FFFFFF;color:#17211B;font:inherit;text-align:left;cursor:pointer}
.pv4p-itemrow:hover{border-color:#68746C}
.pv4p-itemrow.sel{border:1.5px solid #143F2E;background:#F7F7F3}
.pv4p-itemrow.is-disabled{cursor:default;background:#FFFFFF;border-color:#DDE2DC}
.pv4p-itemrow.is-disabled:hover{border-color:#DDE2DC}
.pv4p-itemrow .it{flex:1;min-width:0;font-size:16px;font-weight:700;line-height:1.45;color:#17211B}
.pv4p-itemrow.is-disabled .it{color:#55615A}
.pv4p-cond{flex:none;max-width:48%;font-size:14px;font-weight:700;text-align:right;line-height:1.45}
.pv4p-nb{display:inline-block;white-space:nowrap}
.pv4p-cond.ok{color:#146C43}
.pv4p-cond.chk{color:#8A4B00}
.pv4p-cond.own{color:#55615A}
.pv4p-panel{background:#F7F7F3;border-radius:16px;padding:16px 18px;margin-top:6px}
.pv4p-kv{display:flex;gap:12px;padding:11px 0;border-bottom:1px solid #DDE2DC;font-size:15.5px;line-height:1.6}
.pv4p-kv:last-child{border-bottom:none}
.pv4p-kv[hidden]{display:none}
.pv4p-kv .k{width:96px;flex:none;color:#55615A;font-weight:600}
.pv4p-kv .v{flex:1;min-width:0;font-weight:700;color:#17211B;overflow-wrap:anywhere}
.pv4p-group[hidden]{display:none}
.pv4p-flabel{display:block;font-size:14px;font-weight:700;color:#55615A;margin:18px 0 0;line-height:1.5}
.pv4p-field{display:block;width:100%;border:1.5px solid #68746C;border-radius:12px;background:#FFFFFF;color:#17211B;padding:13px 14px;font:inherit;font-size:16px;font-weight:600;line-height:1.5;margin-top:8px;min-height:48px}
.pv4p-field::placeholder{color:#55615A;font-weight:400;opacity:1}
.pv4p-select{appearance:auto}
.pv4p-textarea{resize:vertical;min-height:84px}
.pv4p-hint{margin:8px 0 0;font-size:14px;color:#55615A;line-height:1.6}
.pv4p-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.pv4p-chip{border:1.5px solid #68746C;border-radius:999px;padding:9px 14px;font:inherit;font-size:14.5px;font-weight:700;min-height:44px;display:inline-flex;align-items:center;justify-content:center;background:#FFFFFF;color:#17211B;cursor:pointer}
.pv4p-chip.sel{background:#143F2E;border-color:#143F2E;color:#FFFFFF}
.pv4p-note{font-size:14px;color:#55615A;line-height:1.7;margin:16px 0 0}
.pv4p-note b{color:#8A4B00;font-weight:700}
.pv4p-note.is-immediate b{color:#146C43}
.pv4p-inline-link,.pv4p-inline-link:visited{color:#0055AD;font-weight:700;text-decoration:underline;text-underline-offset:3px}
.pv4p-error{margin-top:16px;padding:14px 16px;border:1.5px solid #B42318;border-radius:12px;background:#FFFFFF;color:#B42318;font-size:15px;font-weight:700;line-height:1.6}
.pv4p-error[hidden]{display:none}
.pv4p-error-actions{margin-top:10px}
.pv4p-btn-primary,.pv4p-btn-primary:visited{display:flex;align-items:center;justify-content:center;width:100%;border:0;background:#143F2E;color:#FFFFFF;font:inherit;font-size:16.5px;font-weight:800;border-radius:14px;min-height:54px;padding:14px 16px;margin-top:16px;cursor:pointer;text-decoration:none}
.pv4p-btn-primary:hover{background:#0F3023}
.pv4p-btn-primary:active{background:#0A241A}
.pv4p-btn-primary:disabled{opacity:.65;cursor:wait}
.pv4p-btn-line,.pv4p-btn-line:visited{display:flex;align-items:center;justify-content:center;gap:7px;width:100%;border:1.5px solid #143F2E;color:#143F2E;font:inherit;font-size:15px;font-weight:700;border-radius:14px;min-height:48px;padding:12px 14px;background:#FFFFFF;margin-top:12px;cursor:pointer;text-decoration:none}
.pv4p-btn-line:hover{background:#F7F7F3}
.pv4p-done{margin-top:24px;background:#F7F7F3;border:1.5px solid #146C43;border-radius:16px;padding:22px 18px}
.pv4p-done[hidden]{display:none}
.pv4p-done-title{margin:0;font-size:21px;font-weight:800;color:#146C43;line-height:1.4}
.pv4p-done-body{margin:10px 0 0;font-size:15.5px;color:#17211B;line-height:1.7}
.pv4p-claim{border:1px solid #DDE2DC;border-radius:14px;padding:16px;margin-top:36px;background:#FFFFFF}
.pv4p-claim .ct{font-size:16px;font-weight:800;color:#17211B;line-height:1.45}
.pv4p-claim .cb{font-size:14.5px;line-height:1.7;margin:8px 0 0;color:#17211B}
.pv4p a:focus-visible,.pv4p button:focus-visible,.pv4p input:focus-visible,.pv4p select:focus-visible,.pv4p textarea:focus-visible{outline:3px solid #0055AD;outline-offset:3px}
@media(min-width:768px){.pv4p{padding:16px 28px 116px}}
@media(min-width:1161px){.pv4p{padding:24px 40px 80px}}
@media(prefers-reduced-motion:reduce){.pv4p *{scroll-behavior:auto!important;transition-duration:.01ms!important}}
`;

const PROPOSE_CLIENT_SCRIPT = `(() => {
  const cfgEl = document.getElementById("pv4p-config");
  if (!cfgEl) return;
  let cfg;
  try { cfg = JSON.parse(cfgEl.textContent || "{}"); } catch { return; }

  const form = document.getElementById("pv4p-form");
  const formWrap = document.getElementById("pv4p-form-wrap");
  const doneBox = document.getElementById("pv4p-done");
  const doneTitle = document.getElementById("pv4p-done-title");
  const doneBody = document.getElementById("pv4p-done-body");
  const resetBtn = document.getElementById("pv4p-reset");
  const sectHeading = document.getElementById("pv4p-form-heading");
  const currentRow = document.getElementById("pv4p-current-row");
  const currentVal = document.getElementById("pv4p-current-val");
  const statusVal = document.getElementById("pv4p-status-val");
  const noteEl = document.getElementById("pv4p-confirm-note");
  const errBox = document.getElementById("pv4p-error");
  const errText = document.getElementById("pv4p-error-text");
  const errLogin = document.getElementById("pv4p-error-login");
  const submitBtn = document.getElementById("pv4p-submit");
  if (!form || !submitBtn) return;

  let selectedType = cfg.defaultType || "hours";
  let selectedEvidence = "on_site";
  let selectedFacilityAction = "add";

  const typeButtons = Array.from(document.querySelectorAll("[data-pv4p-type]"));
  const typeGroups = Array.from(document.querySelectorAll("[data-pv4p-type-group]"));
  const evChips = Array.from(document.querySelectorAll("[data-pv4p-evidence]"));
  const evGroups = Array.from(document.querySelectorAll("[data-pv4p-evidence-group]"));
  const facActionChips = Array.from(document.querySelectorAll("[data-pv4p-facility-action]"));

  function clearError() {
    if (errBox) errBox.hidden = true;
    if (errText) errText.textContent = "";
    if (errLogin) errLogin.hidden = true;
  }

  function showError(message, showLoginLink) {
    if (errText) errText.textContent = message;
    if (errLogin) errLogin.hidden = !showLoginLink;
    if (errBox) {
      errBox.hidden = false;
      errBox.focus();
    }
  }

  function errorMessage(status, code) {
    const c = typeof code === "string" ? code.trim() : "";
    if (status === 401 || c === "authentication_required") return "提案を送るにはログインが必要です。";
    if (status === 429 || c === "proposal_rate_limited") return "同じ場所への提案は10分に1回までです。時間をおいてからもう一度送ってください。";
    const map = {
      observation_at_place_required: "この項目は、この場所で記録を残した人だけが出せます。分類と誤字の直しは記録がなくても送れます。",
      observation_not_owned: "自分で残した記録のIDを入れてください。",
      phone_proposal_not_supported: "電話番号は持ち主だけが変えられます。",
      invalid_category: "分類を選び直してください。",
      invalid_facility_kind: "この場所にあるものの内容を入れてください。",
      invalid_facility_action: "追加・変更・なくなったのどれかを選んでください。",
      invalid_parking_action: "駐車場の内容を入れ直してください。",
      invalid_proposal_url: "http:// または https:// で始まるURLを入れてください。",
      invalid_proposal_payload: "新しい内容を入れてください。",
      invalid_proposal_type: "直す項目を選び直してください。",
      evidence_required: "どこで確認したかを選んでください。",
      invalid_evidence_kind: "どこで確認したかを選んでください。",
      evidence_note_required: "現地で確認した内容を2文字以上で入れてください。",
      invalid_evidence_url: "公式のURLは http:// または https:// で始まる形で入れてください。",
      evidence_detail_required: "公式のURLか、確認した内容を2文字以上で入れてください。",
      evidence_observation_required: "自分の記録IDを入れてください。",
      observation_not_found: "その記録IDが見つかりませんでした。自分の記録IDを確かめてください。",
      same_origin_required: "ページを開き直してから、もう一度送ってください。"
    };
    if (map[c]) return map[c];
    if (status === 403) return "この提案を送る権限がありません。";
    if (status === 404) return "この場所には今、提案を送れません。";
    if (status === 400) return "入力した内容を確かめてください。";
    return "送れませんでした。通信を確かめて、もう一度送ってください。";
  }

  function setNote(immediate) {
    if (!noteEl) return;
    noteEl.textContent = "";
    noteEl.classList.toggle("is-immediate", immediate);
    const hasOwner = Boolean(cfg.hasOwner);
    const addText = (t) => noteEl.appendChild(document.createTextNode(t));
    const addBold = (t) => {
      const b = document.createElement("b");
      b.textContent = t;
      noteEl.appendChild(b);
    };
    const addListLink = () => {
      if (!cfg.proposalsHref) return;
      addText("結果は、");
      const a = document.createElement("a");
      a.className = "pv4p-inline-link";
      a.setAttribute("href", cfg.proposalsHref);
      a.setAttribute("data-pv4p-my-proposals-link", "");
      a.textContent = "あなたの提案の一覧";
      noteEl.appendChild(a);
      addText("で見られます。");
    };
    if (immediate) {
      if (!hasOwner) addText("この場所には、持ち主がまだ登録されていません。");
      addText("この提案は");
      addBold("送るとすぐ");
      addText("に、ページへ出ます。");
      addListLink();
      return;
    }
    if (hasOwner) {
      addText("この提案は");
      addBold("持ち主の確認のあと");
      addText("に、ページへ出ます。");
      addListLink();
    } else {
      addText("この場所には、持ち主がまだ登録されていません。提案は");
      addBold("運営の確認のあと");
      addText("に、ページへ出ます。");
      addListLink();
    }
  }

  function selectType(nextType) {
    selectedType = nextType;
    clearError();
    typeButtons.forEach((btn) => {
      const active = btn.getAttribute("data-pv4p-type") === nextType;
      btn.classList.toggle("sel", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    typeGroups.forEach((grp) => {
      grp.hidden = grp.getAttribute("data-pv4p-type-group") !== nextType;
    });
    const meta = (cfg.types && cfg.types[nextType]) || null;
    if (meta && sectHeading) sectHeading.textContent = meta.sectionTitle;
    const cur = (cfg.currentValues && cfg.currentValues[nextType]) || "";
    if (currentRow && currentVal) {
      if (cur) {
        currentVal.textContent = cur;
        currentRow.hidden = false;
      } else {
        currentVal.textContent = "";
        currentRow.hidden = true;
      }
    }
    const immediate = nextType === "classification" && Boolean(cfg.classificationImmediate);
    if (statusVal) {
      statusVal.textContent = immediate ? "送るとすぐに出ます" : (cfg.hasOwner ? "持ち主の確認待ち" : "運営の確認待ち");
    }
    setNote(immediate);
  }

  function selectEvidence(kind) {
    selectedEvidence = kind;
    clearError();
    evChips.forEach((chip) => {
      const active = chip.getAttribute("data-pv4p-evidence") === kind;
      chip.classList.toggle("sel", active);
      chip.setAttribute("aria-pressed", active ? "true" : "false");
    });
    evGroups.forEach((grp) => {
      grp.hidden = grp.getAttribute("data-pv4p-evidence-group") !== kind;
    });
  }

  function selectFacilityAction(action) {
    selectedFacilityAction = action;
    clearError();
    facActionChips.forEach((chip) => {
      const active = chip.getAttribute("data-pv4p-facility-action") === action;
      chip.classList.toggle("sel", active);
      chip.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function isValidHttpUrl(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  function buildPayload() {
    const cur = (cfg.currentValues && cfg.currentValues[selectedType]) || "";
    if (selectedType === "classification") {
      const val = String((document.getElementById("pv4p-classification") || {}).value || "").trim();
      if (!val) return { error: "分類を選んでください。" };
      return { payload: { proposedValue: val } };
    }
    if (selectedType === "facility") {
      const name = String((document.getElementById("pv4p-facility") || {}).value || "").trim();
      if (!name) return { error: "この場所にあるものの名前を入れてください。" };
      return { payload: { facilityKind: "other", action: selectedFacilityAction, note: name.slice(0, 200) } };
    }
    if (selectedType === "parking") {
      const text = String((document.getElementById("pv4p-parking-text") || {}).value || "").trim();
      const capRaw = String((document.getElementById("pv4p-parking-cap") || {}).value || "").trim();
      const payload = {};
      if (text) payload.proposedValue = text.slice(0, 200);
      if (capRaw !== "") {
        const cap = Number(capRaw);
        if (!Number.isInteger(cap) || cap < 0 || cap > 10000) {
          return { error: "台数は0以上の整数で入れてください。" };
        }
        payload.capacity = cap;
      }
      if (!payload.proposedValue && payload.capacity === undefined) {
        return { error: "駐車場の内容か台数を入れてください。" };
      }
      return { payload };
    }
    if (selectedType === "link") {
      const url = String((document.getElementById("pv4p-link") || {}).value || "").trim();
      if (!url || !isValidHttpUrl(url)) {
        return { error: "http:// または https:// で始まるURLを入れてください。" };
      }
      return { payload: { url } };
    }
    const idMap = { hours: "pv4p-hours", address: "pv4p-address", access: "pv4p-access", typo: "pv4p-typo" };
    const field = document.getElementById(idMap[selectedType]);
    const val = String((field && field.value) || "").trim();
    if (!val) return { error: "新しい内容を入れてください。" };
    const payload = { proposedValue: val.slice(0, 500) };
    if (cur) payload.currentValue = cur.slice(0, 300);
    return { payload };
  }

  function buildEvidence() {
    if (selectedEvidence === "on_site") {
      const note = String((document.getElementById("pv4p-ev-onsite") || {}).value || "").trim();
      if (note.length < 2) return { error: "現地で確認した内容を2文字以上で入れてください。" };
      return { evidence: { kind: "on_site", note: note.slice(0, 400) } };
    }
    if (selectedEvidence === "official") {
      const url = String((document.getElementById("pv4p-ev-official-url") || {}).value || "").trim();
      const note = String((document.getElementById("pv4p-ev-official-note") || {}).value || "").trim();
      if (url && !isValidHttpUrl(url)) {
        return { error: "公式のURLは http:// または https:// で始まる形で入れてください。" };
      }
      if (!url && note.length < 2) {
        return { error: "公式のURLか、確認した内容を2文字以上で入れてください。" };
      }
      const ev = { kind: "official" };
      if (url) ev.url = url;
      if (note) ev.note = note.slice(0, 400);
      return { evidence: ev };
    }
    const obsId = String((document.getElementById("pv4p-ev-record-id") || {}).value || "").trim();
    if (!obsId) return { error: "自分の記録IDを入れてください。" };
    return { evidence: { kind: "my_record", observationId: obsId.slice(0, 128) } };
  }

  typeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.getAttribute("data-pv4p-type");
      if (t) selectType(t);
    });
  });
  evChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const k = chip.getAttribute("data-pv4p-evidence");
      if (k) selectEvidence(k);
    });
  });
  facActionChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const a = chip.getAttribute("data-pv4p-facility-action");
      if (a) selectFacilityAction(a);
    });
  });

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      form.reset();
      if (doneBox) doneBox.hidden = true;
      if (formWrap) formWrap.hidden = false;
      selectType(selectedType);
      selectEvidence(selectedEvidence);
      selectFacilityAction("add");
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const payloadResult = buildPayload();
    if (payloadResult.error) {
      showError(payloadResult.error, false);
      return;
    }
    const evidenceResult = buildEvidence();
    if (evidenceResult.error) {
      showError(evidenceResult.error, false);
      return;
    }
    submitBtn.disabled = true;
    const prevLabel = submitBtn.textContent;
    submitBtn.textContent = "送信しています…";
    try {
      const res = await fetch(cfg.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          proposalType: selectedType,
          proposedPayload: payloadResult.payload,
          evidence: evidenceResult.evidence
        })
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || body.ok !== true) {
        const code = body && typeof body.error === "string" ? body.error : "";
        showError(errorMessage(res.status, code), res.status === 401 || code === "authentication_required");
        submitBtn.disabled = false;
        submitBtn.textContent = prevLabel;
        return;
      }
      const proposal = body.proposal || {};
      const immediate = Boolean(proposal.directMutation) || proposal.status === "applied";
      if (doneTitle) doneTitle.textContent = "受け付けました";
      if (doneBody) {
        if (immediate) {
          doneBody.textContent = "提案を受け付けました。変更はページにすぐ反映されました。結果は、あなたの提案の一覧で見られます。";
        } else if (proposal.reviewTarget === "owner" || (proposal.reviewTarget !== "moderator" && cfg.hasOwner)) {
          doneBody.textContent = "提案を受け付けました。持ち主の確認のあとに結果が記録されます。結果は、あなたの提案の一覧で見られます。";
        } else {
          doneBody.textContent = "提案を受け付けました。運営の確認のあとに結果が記録されます。結果は、あなたの提案の一覧で見られます。";
        }
      }
      if (formWrap) formWrap.hidden = true;
      if (doneBox) {
        doneBox.hidden = false;
        if (doneTitle) doneTitle.focus();
      }
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel;
    } catch {
      showError(errorMessage(0, ""), false);
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel;
    }
  });
})();`;

export function renderPlaceV4ProposePage(input: PlaceV4ProposeRenderInput): string {
  const { data } = input;
  const prefix = input.prefix ?? "/ja";
  const encodedPlaceId = encodeURIComponent(data.placeId);
  const placeHref = `${prefix}/places/${encodedPlaceId}`;
  const currentPath = placeV4ProposePath(data.placeId, prefix);
  const proposalsHref = placeV4MyProposalsPath(data.placeId, prefix);
  const loginHref = `${prefix}/login?redirect=${encodeURIComponent(currentPath)}`;
  const ownerClaimHref = `${prefix}/otayori?from=${encodeURIComponent(placeHref)}`;
  const defaultType: PlaceV4ProposalType = "hours";
  const defaultMeta = PLACE_V4_PROPOSE_TYPE_META[0]!;
  const defaultHandling = handlingMeta(defaultType, data);
  const defaultCurrentValue = data.currentValues[defaultType] ?? "";

  const typeRowsHtml = PLACE_V4_PROPOSE_TYPE_META.map((item) => {
    const h = handlingMeta(item.type, data);
    const isSelected = item.type === defaultType;
    return `<button type="button" class="pv4p-itemrow${isSelected ? " sel" : ""}" data-pv4p-type="${item.type}" aria-pressed="${isSelected ? "true" : "false"}"><span class="it">${e(item.label)}</span><span class="pv4p-cond ${h.condClass}">${h.condHtml}</span></button>`;
  }).join("");

  const phoneDisabledRowHtml = `<div class="pv4p-itemrow is-disabled" data-pv4p-disabled="phone" aria-disabled="true"><span class="it">電話番号</span><span class="pv4p-cond own"><span class="pv4p-nb">持ち主だけが</span><span class="pv4p-nb">変えられます</span></span></div>`;

  const categoryOptionsHtml = PLACE_CATEGORIES.map((cat) => {
    const selected = data.currentCategoryId === cat.id ? " selected" : "";
    return `<option value="${e(cat.id)}"${selected}>${e(`${cat.label}（${cat.examples.join("・")}）`)}</option>`;
  }).join("");

  const facilityActionChipsHtml = PLACE_V4_FACILITY_ACTIONS.map((act, index) => {
    const isSel = index === 0;
    return `<button type="button" class="pv4p-chip${isSel ? " sel" : ""}" data-pv4p-facility-action="${act.value}" aria-pressed="${isSel ? "true" : "false"}">${e(act.label)}</button>`;
  }).join("");

  const evidenceChipsHtml = PLACE_V4_PROPOSE_EVIDENCE_CHIPS.map((chip, index) => {
    const isSel = index === 0;
    return `<button type="button" class="pv4p-chip${isSel ? " sel" : ""}" data-pv4p-evidence="${chip.kind}" aria-pressed="${isSel ? "true" : "false"}">${e(chip.label)}</button>`;
  }).join("");

  const guestBannerHtml = input.viewerAuthenticated
    ? ""
    : `<div class="pv4p-login-banner" data-pv4p-guest-notice><p>提案を送るにはログインが必要です。</p><a class="pv4p-login-link" href="${e(loginHref)}">ログインする</a></div>`;

  const ownerlessCardHtml = data.hasOwner
    ? ""
    : `<section class="pv4p-claim" data-pv4p-ownerless-card aria-labelledby="pv4p-claim-title"><h2 class="ct" id="pv4p-claim-title">この場所の関係者の方へ</h2><p class="cb">この場所の持ち主・管理者の方は、持ち主として登録すると、この場所の情報を管理できます。</p><a class="pv4p-btn-line" href="${e(ownerClaimHref)}" data-pv4p-owner-claim>持ち主として登録する</a></section>`;

  const clientConfig = {
    placeId: data.placeId,
    endpoint: `/api/v1/places/${encodedPlaceId}/correction-proposals`,
    proposalsHref,
    defaultType,
    hasOwner: data.hasOwner,
    classificationImmediate: data.classificationImmediate,
    currentValues: data.currentValues,
    types: Object.fromEntries(
      PLACE_V4_PROPOSE_TYPE_META.map((m) => [m.type, { label: m.label, sectionTitle: m.sectionTitle }]),
    ),
  };

  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(data.placeName)} — 情報を提案する | ZUKAN</title><style>
${APP_EXPERIENCE_STYLES}
${PLACE_V4_PROPOSE_STYLES}</style></head><body data-zukan-app-experience="place-v4-propose">${renderAppExperienceHeader("ja", 3, input.viewerAuthenticated, "place-v4-propose-main", { currentPath })}<main id="place-v4-propose-main" tabindex="-1" class="pv4p" data-place-v4-propose="${e(data.placeId)}" data-place-has-owner="${data.hasOwner ? "true" : "false"}">
  <div class="pv4p-topbar"><a class="pv4p-back" href="${e(placeHref)}" aria-label="場所に戻る">${BACK_ICON}</a></div>
  <div class="pv4p-pname">${e(data.placeName)}</div>
  <h1 class="pv4p-title">情報を提案する</h1>
  ${guestBannerHtml}
  <div id="pv4p-form-wrap">
    <h2 class="pv4p-h" id="pv4p-types-heading">何を直しますか</h2>
    <div class="pv4p-type-list" role="group" aria-labelledby="pv4p-types-heading">${typeRowsHtml}${phoneDisabledRowHtml}</div>

    <h2 class="pv4p-h" id="pv4p-form-heading">${e(defaultMeta.sectionTitle)}</h2>
    <div class="pv4p-panel" data-pv4p-summary-panel>
      <div class="pv4p-kv" id="pv4p-current-row"${defaultCurrentValue ? "" : " hidden"}><div class="k">いまの表示</div><div class="v" id="pv4p-current-val">${e(defaultCurrentValue)}</div></div>
      <div class="pv4p-kv"><div class="k">提案の状態</div><div class="v" id="pv4p-status-val">${e(defaultHandling.statusText)}</div></div>
    </div>

    <form id="pv4p-form" novalidate>
      <div class="pv4p-group" data-pv4p-type-group="hours">
        <label class="pv4p-flabel" for="pv4p-hours">新しい利用時間</label>
        <input class="pv4p-field" id="pv4p-hours" name="hoursValue" type="text" maxlength="500" placeholder="例：9時から18時まで">
      </div>

      <div class="pv4p-group" data-pv4p-type-group="classification" hidden>
        <label class="pv4p-flabel" for="pv4p-classification">新しい分類</label>
        <select class="pv4p-field pv4p-select" id="pv4p-classification" name="classificationValue">
          <option value="">選んでください</option>
          ${categoryOptionsHtml}
        </select>
      </div>

      <div class="pv4p-group" data-pv4p-type-group="facility" hidden>
        <span class="pv4p-flabel" id="pv4p-facility-action-label">提案の内容</span>
        <div class="pv4p-chips" role="group" aria-labelledby="pv4p-facility-action-label">${facilityActionChipsHtml}</div>
        <label class="pv4p-flabel" for="pv4p-facility">この場所にあるものの名前</label>
        <input class="pv4p-field" id="pv4p-facility" name="facilityName" type="text" maxlength="200" placeholder="例：トイレ、ベンチ、水飲み場">
      </div>

      <div class="pv4p-group" data-pv4p-type-group="parking" hidden>
        <label class="pv4p-flabel" for="pv4p-parking-text">新しい駐車場の情報</label>
        <input class="pv4p-field" id="pv4p-parking-text" name="parkingValue" type="text" maxlength="200" placeholder="例：入口の横に10台分あります">
        <label class="pv4p-flabel" for="pv4p-parking-cap">台数（わかるとき）</label>
        <input class="pv4p-field" id="pv4p-parking-cap" name="parkingCapacity" type="number" min="0" max="10000" step="1" inputmode="numeric" placeholder="例：10">
      </div>

      <div class="pv4p-group" data-pv4p-type-group="address" hidden>
        <label class="pv4p-flabel" for="pv4p-address">新しい住所</label>
        <input class="pv4p-field" id="pv4p-address" name="addressValue" type="text" maxlength="500" placeholder="例：静岡県浜松市中央区…">
      </div>

      <div class="pv4p-group" data-pv4p-type-group="link" hidden>
        <label class="pv4p-flabel" for="pv4p-link">新しいリンク（URL）</label>
        <input class="pv4p-field" id="pv4p-link" name="linkValue" type="url" maxlength="500" placeholder="https://example.com">
      </div>

      <div class="pv4p-group" data-pv4p-type-group="access" hidden>
        <label class="pv4p-flabel" for="pv4p-access">新しい行き方</label>
        <textarea class="pv4p-field pv4p-textarea" id="pv4p-access" name="accessValue" rows="3" maxlength="500" placeholder="例：東口から歩いて5分、案内板の横から入れます"></textarea>
      </div>

      <div class="pv4p-group" data-pv4p-type-group="typo" hidden>
        <label class="pv4p-flabel" for="pv4p-typo">直したい内容</label>
        <textarea class="pv4p-field pv4p-textarea" id="pv4p-typo" name="typoValue" rows="3" maxlength="500" placeholder="例：「みどり広場」→「みどりの広場」"></textarea>
      </div>

      <span class="pv4p-flabel" id="pv4p-evidence-label">どこで確認しましたか</span>
      <div class="pv4p-chips" role="group" aria-labelledby="pv4p-evidence-label">${evidenceChipsHtml}</div>

      <div class="pv4p-group" data-pv4p-evidence-group="on_site">
        <label class="pv4p-flabel" for="pv4p-ev-onsite">現地で確認した内容</label>
        <textarea class="pv4p-field pv4p-textarea" id="pv4p-ev-onsite" name="evidenceOnSiteNote" rows="2" maxlength="400" placeholder="例：入口の案内板に9時から18時と書いてあった"></textarea>
      </div>

      <div class="pv4p-group" data-pv4p-evidence-group="official" hidden>
        <label class="pv4p-flabel" for="pv4p-ev-official-url">公式ページのURL</label>
        <input class="pv4p-field" id="pv4p-ev-official-url" name="evidenceOfficialUrl" type="url" maxlength="500" placeholder="https://example.com">
        <label class="pv4p-flabel" for="pv4p-ev-official-note">確認した案内やメモ</label>
        <input class="pv4p-field" id="pv4p-ev-official-note" name="evidenceOfficialNote" type="text" maxlength="400" placeholder="例：公式ホームページの施設案内">
        <p class="pv4p-hint">URLか確認した内容のどちらかを入れてください。</p>
      </div>

      <div class="pv4p-group" data-pv4p-evidence-group="my_record" hidden>
        <label class="pv4p-flabel" for="pv4p-ev-record-id">自分の記録ID</label>
        <input class="pv4p-field" id="pv4p-ev-record-id" name="evidenceObservationId" type="text" maxlength="128" placeholder="例：obs_...">
        <p class="pv4p-hint">この場所で残した自分の記録のIDを入れてください。</p>
      </div>

      <p class="pv4p-note" id="pv4p-confirm-note">${renderConfirmationNoteHtml(defaultType, data, proposalsHref)}</p>

      <div class="pv4p-error" id="pv4p-error" role="alert" aria-live="assertive" tabindex="-1" hidden>
        <div id="pv4p-error-text"></div>
        <div class="pv4p-error-actions" id="pv4p-error-login" hidden><a class="pv4p-login-link" href="${e(loginHref)}">ログインする</a></div>
      </div>

      <button type="submit" class="pv4p-btn-primary" id="pv4p-submit" data-pv4p-submit>提案を送る</button>
    </form>
  </div>

  <section class="pv4p-done" id="pv4p-done" data-pv4p-done aria-labelledby="pv4p-done-title" hidden>
    <h2 class="pv4p-done-title" id="pv4p-done-title" tabindex="-1">受け付けました</h2>
    <p class="pv4p-done-body" id="pv4p-done-body"></p>
    <a class="pv4p-btn-primary" href="${e(proposalsHref)}" data-pv4p-done-proposals>あなたの提案の一覧を見る</a>
    <a class="pv4p-btn-line" href="${e(placeHref)}">場所ページに戻る</a>
    <button type="button" class="pv4p-btn-line" id="pv4p-reset">別の項目を提案する</button>
  </section>

  ${ownerlessCardHtml}
</main>${renderAppExperienceNavigation("ja", 3, "bottom", input.viewerAuthenticated)}${renderAppExperienceQuickCamera("ja")}<script type="application/json" id="pv4p-config">${safeJsonForScript(clientConfig)}</script><script>${PROPOSE_CLIENT_SCRIPT}</script></body></html>`;
}
