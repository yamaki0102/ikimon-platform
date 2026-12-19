import { withBasePath } from "../httpBasePath.js";
import { BRAND_ASSETS } from "../brandAssets.js";
import { appendLangToHref, type SiteLang } from "../i18n.js";
import { MAPLIBRE_SELF_HOSTED_CSS_PATH, MAPLIBRE_SELF_HOSTED_JS_PATH } from "./mapExplorerAssetPaths.js";
import { MONITORING_GUIDE_CLIENT_JS } from "../monitoringGuideClient.js";

const MAP_STANDARD_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type MapV2TaxonChip = {
  value: "" | "plant" | "bird" | "insect" | "water" | "invasive";
  label: string;
};

export const MAP_V2_CHIP_ITEMS: readonly MapV2TaxonChip[] = [
  { value: "", label: "すべて" },
  { value: "plant", label: "植物" },
  { value: "bird", label: "鳥" },
  { value: "insect", label: "虫" },
  { value: "water", label: "水の生きもの" },
  { value: "invasive", label: "外来種" },
] as const;

export const MAP_V2_CHIP_LABELS_EN: Record<MapV2TaxonChip["value"], string> = {
  "": "All",
  plant: "Plants",
  bird: "Birds",
  insect: "Insects",
  water: "Aquatic life",
  invasive: "Invasive species",
};

export type MapV2PlaceCategoryChip = {
  id: string;
  label: string;
  labelEn?: string;
};

export const MAP_V2_PLACE_CATEGORY_LABELS_EN: Record<string, string> = {
  nature: "Nature walks",
  eat: "Eat & drink",
  buy: "Shop",
  care: "Care & relax",
  medical: "Medical",
  learn: "Learn",
  play: "Play & visit",
  pray: "Shrines & temples",
  stay: "Stay",
  service: "Services",
  admin: "Civic & errands",
  transit: "Transit",
};

export const MAP_V2_PLACE_CATEGORY_ITEMS: readonly MapV2PlaceCategoryChip[] = [
  { id: "nature", label: "自然を歩く", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.nature },
  { id: "eat", label: "食べる・飲む", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.eat },
  { id: "buy", label: "買う", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.buy },
  { id: "care", label: "整える・癒やす", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.care },
  { id: "medical", label: "診てもらう", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.medical },
  { id: "learn", label: "学ぶ・通う", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.learn },
  { id: "play", label: "遊ぶ・観る", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.play },
  { id: "pray", label: "祈る・弔う", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.pray },
  { id: "stay", label: "泊まる", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.stay },
  { id: "service", label: "頼む・直す", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.service },
  { id: "admin", label: "手続き・用事", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.admin },
  { id: "transit", label: "移動する", labelEn: MAP_V2_PLACE_CATEGORY_LABELS_EN.transit },
] as const;

export type MapV2SummaryCopyInput = {
  recordedCount: number;
  zeroCount: number;
  taxonGroup: string;
  lang?: SiteLang;
};

export function buildMapV2PlaceSummaryCopy(input: MapV2SummaryCopyInput): string {
  const isEn = Boolean(input.lang) && input.lang !== "ja";
  if (input.taxonGroup) {
    return isEn ? `${input.recordedCount} matches` : `該当 ${input.recordedCount}件`;
  }
  if (input.recordedCount === 0) {
    return isEn
      ? `${input.zeroCount} places with no records yet`
      : `まだ記録のない場所 ${input.zeroCount}件`;
  }
  return isEn
    ? `${input.recordedCount} recorded · ${input.zeroCount} unrecorded`
    : `記録あり ${input.recordedCount}件 ・ まだ ${input.zeroCount}件`;
}

export type PanOnSelectionInput = {
  pinX: number;
  pinY: number;
  viewportWidth: number;
  viewportHeight: number;
  isDesktop: boolean;
  leftPanelRight: number;
  topbarBottom: number;
  sheetTop: number;
};

/** Move viewport on pin selection only if pin would be covered by sheet/panel or offscreen. */
export function shouldPanOnSelection(input: PanOnSelectionInput): boolean {
  const margin = 24;
  if (input.isDesktop) {
    return (
      input.pinX < input.leftPanelRight + margin ||
      input.pinX > input.viewportWidth - margin ||
      input.pinY < input.topbarBottom + margin ||
      input.pinY > input.viewportHeight - margin
    );
  }
  return (
    input.pinX < margin ||
    input.pinX > input.viewportWidth - margin ||
    input.pinY < input.topbarBottom + margin ||
    input.pinY > input.sheetTop - margin
  );
}

export type MapExplorerV2Options = {
  lang: SiteLang | "pt-br";
  authenticated: boolean;
  displayName?: string | null;
  basePath: string;
  cspNonce?: string | null;
  initialPlaceId?: string | null;
  invasiveCellsApi?: string | null;
  monitoringMapApi?: string | null;
  placeTab?: boolean;
  navRouterHtml?: string | null;
  placeCategories?: readonly MapV2PlaceCategoryChip[];
};

const ICON_SEARCH =
  '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>';
const ICON_LOCATE =
  '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>';
const ICON_CHEV =
  '<svg class="zv2-ic zv2-ic-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
const ICON_BACK =
  '<svg class="zv2-ic zv2-ic-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
const ICON_PIN =
  '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>';
const TAB_ICONS = {
  home: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.6"/><path d="m4 17 5-4.5 3.5 3L15 13.5l5 4.5"/></svg>',
  events: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>',
  camera: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5h-5L8 7H5.5A2.5 2.5 0 0 0 3 9.5v8A2.5 2.5 0 0 0 5.5 20h13a2.5 2.5 0 0 0 2.5-2.5v-8A2.5 2.5 0 0 0 18.5 7H16z"/><circle cx="12" cy="13" r="3.4"/></svg>',
  places: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 10.2c0 5-7 10.8-7 10.8S5 15.2 5 10.2a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  profile: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.2" r="3.6"/><path d="M5 20c.6-3.7 3.4-5.6 7-5.6s6.4 1.9 7 5.6"/></svg>',
  regions: '<svg class="zv2-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z"/><path d="M9 4v14M15 6v14"/></svg>',
};

const MAP_V2_CSS = `
*{box-sizing:border-box}
html,body{height:100%;margin:0;padding:0;font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",system-ui,-apple-system,sans-serif;background:#fff;color:#17211B;font-size:16px;-webkit-font-smoothing:antialiased}
.zv2-app{position:relative;width:100%;height:100vh;height:100dvh;overflow:hidden;background:#eff2ea}
svg.zv2-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
svg.zv2-ic-sm{width:17px;height:17px}
a,button{font:inherit;color:inherit}

/* Header (PC) */
.zv2-pchead{display:none}

/* Full-bleed Map Canvas */
.zv2-mapwrap{position:absolute;top:0;left:0;right:0;bottom:calc(70px + env(safe-area-inset-bottom));z-index:1;background:#eff2ea}
#zv2-map-canvas{position:absolute;inset:0;width:100%;height:100%}
.zv2-locating{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;color:#55615A;font-size:15px;font-weight:600;pointer-events:none}
.zv2-locating[hidden]{display:none}
.zv2-pin-photo{display:flex;flex-direction:column;align-items:center;pointer-events:auto;cursor:pointer}
.zv2-pin-photo img{width:52px;height:52px;border-radius:50%;border:3px solid #143F2E;object-fit:cover;background:#e8efea;box-shadow:0 2px 8px rgba(9,25,16,.4)}
.zv2-pin-photo::after{content:"";border:7px solid transparent;border-top:9px solid #143F2E;margin-top:-2px}

/* Mobile Top Search + Chips Overlay */
.zv2-topbar{position:absolute;top:0;left:0;right:0;z-index:20;padding:10px 12px 0;pointer-events:none}
.zv2-topbar>*{pointer-events:auto}
.zv2-sfield{display:flex;align-items:center;gap:8px;min-height:48px;background:#fff;border-radius:999px;padding:6px 14px;box-shadow:0 2px 10px rgba(9,25,16,.22)}
.zv2-sfield svg{color:#55615A}
.zv2-sinput{flex:1;min-width:0;border:0;outline:none;background:transparent;color:#17211B;font:inherit;font-size:16px}
.zv2-sdrop{position:absolute;left:12px;right:12px;top:64px;z-index:25;background:#fff;border-radius:16px;box-shadow:0 4px 18px rgba(9,25,16,.28);overflow-y:auto;overscroll-behavior:contain;max-height:40vh}
.zv2-sdrop[hidden]{display:none}
.zv2-sdrop-row{display:flex;flex-direction:column;justify-content:center;gap:2px;width:100%;min-height:48px;padding:6px 16px;border:0;border-bottom:1px solid #EEF0EC;background:#fff;text-align:left;font:inherit;color:#17211B;cursor:pointer}
.zv2-sdrop-row b{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.zv2-sdrop-row span{font-size:12px;color:#55615A}
.zv2-sdrop-empty{padding:14px 16px;font-size:14px;color:#55615A}
.zv2-sinput::placeholder{color:#55615A;opacity:1}
.zv2-chips{display:flex;flex-wrap:nowrap;align-items:center;gap:7px;margin-top:9px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
.zv2-chips-div{flex:none;width:1px;height:24px;background:#B9C4BB}
.zv2-regions-m{pointer-events:auto;flex:none;display:inline-flex;align-items:center;min-height:44px;margin-top:9px;padding:0 14px;border-radius:999px;background:#fff;color:#143F2E;font-size:14px;font-weight:700;text-decoration:none;white-space:nowrap;box-shadow:0 1px 6px rgba(9,25,16,.2)}
.zv2-chips::-webkit-scrollbar{display:none}
.zv2-fchip{flex:none;display:inline-flex;align-items:center;gap:5px;min-height:44px;padding:0 14px;border:0;border-radius:999px;background:#fff;color:#17211B;font-size:14px;font-weight:700;cursor:pointer;white-space:nowrap;box-shadow:0 1px 6px rgba(9,25,16,.2)}
.zv2-fchip.on{background:#143F2E;color:#fff}
.zv2-fchip[data-taxon="invasive"]{color:#8A4B00}
.zv2-fchip[data-taxon="invasive"].on{background:#8A4B00;color:#fff}

/* Map controls */
.zv2-mapbtns{position:absolute;right:12px;bottom:calc(168px + env(safe-area-inset-bottom));z-index:20;display:flex;flex-direction:column;gap:9px;align-items:flex-end;transition:bottom 240ms cubic-bezier(.2,.8,.2,1)}
.zv2-mbtn{width:46px;height:46px;border-radius:50%;border:0;background:#fff;color:#143F2E;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(9,25,16,.28)}
.zv2-zoombox{display:none;background:#fff;border-radius:14px;box-shadow:0 2px 8px rgba(9,25,16,.28);overflow:hidden;flex-direction:column}
.zv2-zb{width:46px;height:44px;border:0;background:#fff;color:#143F2E;font-size:20px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center}
.zv2-zb+.zv2-zb{border-top:1px solid #E4E9E4}
.zv2-inv-legend{position:absolute;left:12px;top:116px;z-index:18;background:rgba(255,255,255,.96);color:#8A4B00;border:1px solid #e6c9a8;border-radius:12px;padding:8px 12px;font-size:14px;font-weight:700;box-shadow:0 2px 8px rgba(9,25,16,.18)}
.zv2-inv-legend[hidden]{display:none}
.zv2-mz-chips{position:absolute;left:12px;right:12px;top:124px;z-index:22;display:flex;align-items:center;gap:7px;overflow-x:auto;scrollbar-width:none;pointer-events:auto;touch-action:manipulation}
.zv2-mz-site{flex:none;max-width:70vw;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,.92);color:#143F2E;font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 6px rgba(9,25,16,.2)}
.zv2-mz-chips::-webkit-scrollbar{display:none}
.zv2-mz-chips[hidden],.zv2-mz-card[hidden]{display:none}
.zv2-mz-card{position:absolute;left:12px;right:12px;bottom:84px;z-index:25;background:#fff;border-radius:16px;box-shadow:0 4px 18px rgba(23,33,27,.18);padding:14px 16px;color:#17211B}
.zv2-mz-t{display:flex;align-items:center;gap:10px}
.zv2-mz-n{flex:none;width:28px;height:28px;border-radius:50%;background:#143F2E;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:14.5px}
.zv2-mz-h{flex:1;min-width:0;font-size:17px;font-weight:800;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zv2-mz-d{flex:none;text-align:right;color:#143F2E;font-weight:800;font-size:15px;white-space:nowrap}
.zv2-mz-d small{display:block;color:#44546E;font-weight:600;font-size:12px}
.zv2-mz-p{color:#44546E;font-size:13.5px;margin:6px 0 0}
.zv2-mz-arrow{display:inline-block;width:18px;height:18px;vertical-align:-3px;margin-right:4px;transition:transform .2s}
.zv2-mz-acts{display:flex;gap:8px;margin-top:10px}
.zv2-mz-go,.zv2-mz-sub{flex:1;min-height:44px;border:0;border-radius:12px;font-size:15px;font-weight:800;white-space:nowrap;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.zv2-mz-go{background:#143F2E;color:#fff}
.zv2-mz-sub{background:#EDF1EA;color:#143F2E;flex:none;padding:0 16px}
.zv2-inv-sheet{padding:4px 16px 20px}
.zv2-inv-h{font-size:13px;font-weight:800;letter-spacing:.08em;color:#8A4B00;margin:4px 0 10px}
.zv2-inv-sp{padding:12px 0;border-top:1px solid #E4E9E4}
.zv2-inv-sp:first-of-type{border-top:0}
.zv2-inv-n{font-size:17px;font-weight:800;color:#17211B}
.zv2-inv-b{display:inline-flex;align-items:center;min-height:26px;padding:0 10px;margin-top:6px;border-radius:999px;background:#FBEBD6;color:#6B3A00;border:1px solid #E6C9A8;font-size:13px;font-weight:800;white-space:nowrap}
.zv2-inv-p{margin:8px 0 0;font-size:15px;line-height:1.7;color:#17211B}
.zv2-inv-a{display:flex;align-items:center;min-height:44px;margin-top:6px;color:#143F2E;font-weight:700;font-size:15px;text-decoration:none;border-top:1px solid #E4E9E4;padding-top:2px}
.zv2-inv-note{margin:10px 0 0;font-size:13.5px;color:#55615A;line-height:1.6}
.zv2-inv-close{min-height:44px;padding:0 20px;margin-top:12px;border-radius:999px;border:1.5px solid #143F2E;background:#fff;color:#143F2E;font-weight:800;font-size:15px;white-space:nowrap;cursor:pointer}
.zv2-inv-legend a{display:block;margin-top:2px;font-size:14px;color:#143F2E;text-decoration:underline}
.zv2-attrib{position:absolute;left:10px;bottom:calc(168px + env(safe-area-inset-bottom));z-index:15;font-size:12px;color:#3d4a42;background:rgba(255,255,255,.88);border-radius:6px;padding:2px 8px;pointer-events:none}

/* Desktop left panel */
.zv2-panel{display:none}

/* Mobile bottom sheet: collapsed -> half (<=45vh) -> full */
.zv2-sheet{position:absolute;left:0;right:0;bottom:calc(70px + env(safe-area-inset-bottom));z-index:30;background:#fff;border-radius:20px 20px 0 0;box-shadow:0 -3px 18px rgba(9,25,16,.22);display:flex;flex-direction:column;overflow:hidden;max-height:84px;transition:max-height 240ms cubic-bezier(.2,.8,.2,1)}
.zv2-sheet[data-sheet-state="half"]{max-height:44vh}
.zv2-sheet[data-sheet-state="full"]{max-height:calc(100vh - 144px);transition-duration:360ms}
.zv2-sheet-head{touch-action:none;user-select:none;-webkit-user-select:none;width:100%;border:0;background:#fff;text-align:left;padding:10px 18px 8px;cursor:pointer;display:grid;gap:6px;flex:none}
.zv2-grab{width:44px;height:5px;border-radius:3px;background:#DDE2DC;margin:0 auto 2px}
.zv2-peek{display:flex;align-items:center;gap:10px;min-height:28px}
.zv2-peek-ttl{font-size:16px;font-weight:800;white-space:nowrap}
.zv2-peek-sub{margin-left:auto;font-size:14px;font-weight:600;color:#55615A;text-align:right}
.zv2-sheet-body{flex:1;min-height:0;overflow-y:auto;padding:4px 18px 18px}
.zv2-sheet[data-sheet-state="collapsed"] .zv2-sheet-body{display:none}
.zv2-sheet[data-sheet-state="selected-low"]{max-height:380px}
.zv2-sheet[data-dragging="1"] .zv2-sheet-body{display:block}
@media (prefers-reduced-motion:reduce){.zv2-sheet{transition:none}}
.zv2-sheet[data-sheet-state="selected-low"] .zv2-sheet-body{display:block;overflow:hidden;padding:0 18px 14px}

/* Shared list & selected card */
.zv2-st{margin:4px 0 2px;font-size:18px;font-weight:800}
.zv2-note{font-size:14px;color:#55615A;line-height:1.55;margin-bottom:8px}
.zv2-mapnote{font-size:13px;color:#55615A;line-height:1.55;margin:8px 0 0;padding:8px 12px;border-radius:10px;background:rgba(255,255,255,.94);box-shadow:0 1px 4px rgba(9,25,16,.16)}
.zv2-closing{margin:14px 0 2px;font-size:13px;color:#55615A}
.zv2-sr-h1{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.zv2-prow{width:100%;border:0;background:transparent;text-align:left;display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid #EDF0EC;cursor:pointer;min-height:44px}
.zv2-prow img,.zv2-thumb-ph{width:56px;height:56px;border-radius:10px;object-fit:cover;background:#e8efea;flex:none;display:block} .zv2-thumb-ph{display:flex;align-items:center;justify-content:center;text-align:center;font-size:11.5px;color:#55615A;line-height:1.3;background:#F7F7F3;border:1px solid #DDE2DC}
.zv2-pmain{flex:1;min-width:0}
.zv2-pn{font-size:16px;font-weight:800;line-height:1.35;color:#17211B}
.zv2-pm{font-size:14px;color:#55615A;margin-top:2px}
.zv2-chev{margin-left:auto;color:#9DB4A6}
.zv2-zero-toggle{width:100%;display:flex;align-items:center;justify-content:space-between;min-height:48px;padding:10px 14px;margin-top:10px;border:1px solid #DDE2DC;border-radius:12px;background:#F7F7F3;color:#17211B;font-size:14px;font-weight:700;cursor:pointer}
.zv2-zmark{width:34px;height:34px;border-radius:50%;border:2px solid #DDE2DC;display:flex;align-items:center;justify-content:center;color:#9DB4A6;flex:none}
.zv2-zero-nearest .zv2-pn{font-size:15px;font-weight:700}

/* Filter accordion inside full list (never on map) */
.zv2-refine{margin-top:16px;padding-top:12px;border-top:1px solid #EDF0EC}
.zv2-refine-btn{width:100%;min-height:44px;border:1.5px solid #DDE2DC;border-radius:12px;background:#fff;font-size:14px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:space-between;padding:0 14px}
.zv2-refine-panel{margin-top:10px;display:grid;gap:10px;padding:12px;border-radius:12px;background:#F7F7F3}
.zv2-refine-panel[hidden]{display:none}
.zv2-refine-row{display:flex;gap:8px;flex-wrap:wrap}

/* Selected detail (replaces list completely) */
.zv2-backrow{display:inline-flex;align-items:center;gap:5px;min-height:44px;border:0;background:transparent;padding:0;font-size:14px;font-weight:700;color:#143F2E;cursor:pointer}
.zv2-pname{margin:2px 0 0;font-size:21px;font-weight:800;line-height:1.35}
.zv2-pmeta{font-size:14px;color:#55615A;margin-top:4px;line-height:1.5}
.zv2-sstrip{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:10px}
.zv2-sstrip a{display:block;border-radius:8px;overflow:hidden;background:#e8efea;aspect-ratio:1/1}
.zv2-sstrip img{width:100%;height:100%;object-fit:cover;display:block}
.zv2-schips{display:flex;gap:6px;margin-top:10px;overflow:hidden;flex-wrap:wrap;max-height:34px}
.zv2-schip{white-space:nowrap;font-size:13px;font-weight:700;color:#143F2E;background:#F7F7F3;border:1px solid #dfe5dd;border-radius:999px;padding:4px 10px;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.zv2-skel{display:block;background:#eef1ec;border-radius:8px;height:56px;margin-top:10px}
.zv2-pphotos{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-top:14px}
.zv2-pphotos img{width:100%;height:88px;object-fit:cover;border-radius:8px;background:#e8efea}
.zv2-btnrow{display:flex;gap:9px;margin-top:12px;flex-wrap:wrap}
.zv2-btn-main{flex:1 1 auto;white-space:nowrap;min-height:46px;padding:10px 14px;border-radius:999px;background:#143F2E;color:#fff;font-size:15px;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;border:0;cursor:pointer}
.zv2-btn-sub{flex:1 1 auto;white-space:nowrap;min-height:46px;padding:10px 14px;border-radius:999px;background:#fff;color:#143F2E;border:1.5px solid #143F2E;font-size:15px;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.zv2-ownrow{display:flex;gap:10px;align-items:center;background:#F7F7F3;border-radius:12px;padding:11px 13px;margin-top:14px;font-size:14px;font-weight:700}
.zv2-sheet[data-has-detail="1"] .zv2-peek{display:none}
.zv2-sheet[data-has-detail="1"] .zv2-sheet-head{padding-bottom:0}
.zv2-panel .zv2-btn-main,.zv2-panel .zv2-btn-sub{flex:1 1 100%}
.zv2-psec{margin:14px 0 2px;font-size:14px;font-weight:700;color:#55615A}
.zv2-pcount{font-size:14px;color:#55615A;margin:0 0 4px}
.zv2-zerobox{background:#F7F7F3;border-radius:14px;padding:14px;margin-top:12px;font-size:14px;line-height:1.65;color:#17211B}

/* Mobile bottom nav */
.zv2-tabbar{position:fixed;left:0;right:0;bottom:0;z-index:40;background:#fff;border-top:1px solid #DDE2DC;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:end;padding:6px 4px calc(6px + env(safe-area-inset-bottom))}
.zv2-tab{min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:3px;text-decoration:none;color:#55615A;font-size:12px;line-height:1.2;font-weight:500;padding:4px 2px;white-space:nowrap}
.zv2-tab span{white-space:nowrap}
.zv2-tab svg{width:26px;height:26px;stroke-width:1.9}
.zv2-tab[aria-current="page"]{color:#143F2E;font-weight:700}
.zv2-tab[aria-current="page"] svg{stroke-width:2.2}
.zv2-tab-cap .zv2-shutter{width:52px;height:52px;border-radius:50%;background:#143F2E;color:#fff;display:flex;align-items:center;justify-content:center;margin-top:-24px;border:4px solid #fff;box-shadow:0 2px 10px rgba(20,63,46,.28)}
.zv2-tab-cap .zv2-shutter svg{width:24px;height:24px}

/* Desktop (>= 960px): single 372px left panel + full remaining canvas */
@media(min-width:960px){
  .zv2-pchead{position:absolute;top:0;left:0;right:0;height:64px;z-index:40;background:#fff;border-bottom:1px solid #E4E9E4;display:flex;align-items:center;gap:22px;padding:0 22px}
  .zv2-logo{display:flex;align-items:center;min-height:44px;text-decoration:none}
  .zv2-logo img{display:block;height:30px;width:auto}
  .zv2-pcnav{display:flex;gap:6px;margin-left:8px}
  .zv2-pcnav a{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:700;color:#55615A;padding:0 14px;border-radius:999px;text-decoration:none}
  .zv2-pcnav a:visited{color:#55615A}
  .zv2-pcnav a[aria-current="page"]:visited{color:#143F2E}
  .zv2-pcnav a[aria-current="page"]{background:#EFF3EE;color:#143F2E}
  .zv2-grow{flex:1}
  .zv2-login{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:700;color:#143F2E;text-decoration:none;padding:0 14px;border-radius:999px}
  .zv2-shoot{background:#143F2E;color:#fff;font-size:15px;font-weight:800;border-radius:999px;padding:10px 20px;text-decoration:none}
  .zv2-panel{display:flex;flex-direction:column;position:absolute;top:64px;left:0;bottom:0;width:372px;z-index:30;background:#fff;border-right:1px solid #E4E9E4;padding:18px 20px;overflow-y:auto}
  .zv2-regions{display:inline-block;margin:0 0 12px;font-size:14.5px;font-weight:700;color:#143F2E;text-decoration:none}
.zv2-pc-search{margin-bottom:12px}
  .zv2-pc-search .zv2-sfield{box-shadow:none;border:1.5px solid #DDE2DC;background:#F7F7F3}
  .zv2-pc-chips{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:8px}
  .zv2-pc-chips .zv2-fchip{box-shadow:none;border:1.5px solid #DDE2DC}
  .zv2-pc-chips .zv2-fchip.on{border-color:#143F2E}
  .zv2-pc-chips .zv2-chips-div{flex-basis:100%;width:auto;height:1px;background:#E4E9E4;margin:2px 0}
  .zv2-mapwrap{top:64px;left:372px;right:0;bottom:0}
  .zv2-topbar,.zv2-sheet,.zv2-tabbar{display:none}
  .zv2-zoombox{display:flex}
  .zv2-mapbtns{bottom:18px;right:18px}
  .zv2-attrib{left:384px;bottom:14px}
  .zv2-inv-legend{top:16px;left:16px}
  .zv2-mz-chips{top:80px;left:388px;right:auto;max-width:calc(100% - 500px)}
  .zv2-mz-card{left:16px;right:auto;bottom:18px;width:360px}
}

/* Place tab (G1): map then nearby-places list */
.zv2-plist{display:none}
a.zv2-prow{text-decoration:none;color:inherit}
@media(max-width:959px){
  .zv2-pt{display:flex;flex-direction:column}
  .zv2-pt .zv2-stage{display:block;position:relative;flex:none;height:52vh;height:52dvh;min-height:300px;overflow:hidden}
  .zv2-pt .zv2-mapwrap{top:0;bottom:0}
  .zv2-pt .zv2-mapbtns{bottom:12px}
  .zv2-pt .zv2-attrib{bottom:4px}
  .zv2-pt .zv2-plist{display:block;flex:1;min-height:0;overflow-y:auto;background:#fff;padding:12px 16px calc(84px + env(safe-area-inset-bottom))}
  .zv2-pt .zv2-sheet{position:fixed}
  .zv2-pt .zv2-sheet:not([data-has-detail="1"]){display:none}
}
@media(max-width:767px){
  .zv2-pt .zv2-stage{height:calc(100vh - 166px - env(safe-area-inset-bottom));height:calc(100dvh - 166px - env(safe-area-inset-bottom));min-height:300px}
  .zv2-pt .zv2-plist{position:fixed;left:0;right:0;bottom:calc(70px + env(safe-area-inset-bottom));z-index:28;flex:none;height:96px;overflow:hidden;padding:0 16px;border-radius:20px 20px 0 0;box-shadow:0 -3px 18px rgba(9,25,16,.22);transition:height 240ms cubic-bezier(.2,.8,.2,1)}
  .zv2-pt .zv2-plist[data-open="1"]{height:52vh;height:52dvh;overflow-y:auto;padding-bottom:16px}
  .zv2-pt .zv2-plist:not([data-open="1"]) .zv2-pcount,.zv2-pt .zv2-plist:not([data-open="1"]) .zv2-prow,.zv2-pt .zv2-plist:not([data-open="1"]) .zv2-psec{display:none}
  .zv2-plgrab{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;border:0;background:#fff;padding:0;cursor:pointer}
  .zv2-plgrab::before{content:"";width:44px;height:5px;border-radius:3px;background:#DDE2DC}
  .zv2-chips{flex-wrap:nowrap;align-items:center}
  .zv2-chips-div{flex:none;width:1px;height:24px;background:#B9C4BB}
  .zv2-mz-chips.zv2-mz-merged{display:none}
}
.zv2-stage{display:contents}
`;

export function renderMapExplorerV2Document(options: MapExplorerV2Options): string {
  const prefix = options.lang === "ja" ? "/ja" : `/${options.lang}`;
  const isEn = options.lang !== "ja";
  const nonceAttr = options.cspNonce ? ` nonce="${escapeHtml(options.cspNonce)}"` : "";
  const homeHref = options.authenticated ? `${prefix}/library` : `${prefix}/`;
  const homeLabel = options.authenticated ? (isEn ? "Library" : "ライブラリ") : (isEn ? "Home" : "ホーム");
  const meHref = `${prefix}/profile`;
  const meLabel = isEn ? "Me" : "自分";
  const eventsHref = `${prefix}/community/events`;
  const eventsLabel = isEn ? "Events" : "イベント";
  const recordHref = `${prefix}/record`;
  const recordLabel = isEn ? "Capture" : "撮る";
  const mapHref = `${prefix}/map`;
  const placesLabel = isEn ? "Places" : "場所";

  const chipsHtml = MAP_V2_CHIP_ITEMS.map(
    (c, idx) =>
      `<button type="button" class="zv2-fchip${idx === 0 ? " on" : ""}" data-taxon="${escapeHtml(c.value)}" aria-pressed="${idx === 0 ? "true" : "false"}">${escapeHtml(isEn ? MAP_V2_CHIP_LABELS_EN[c.value] : c.label)}</button>`,
  ).join("");

  const authControl = options.authenticated
    ? `<a class="zv2-login" href="${escapeHtml(meHref)}">${escapeHtml(options.displayName || meLabel)}</a>`
    : `<a class="zv2-login" href="${escapeHtml(`${prefix}/login`)}">${isEn ? "Sign in" : "ログイン"}</a>`;

  const rawPlaceCategories = options.placeCategories?.length ? options.placeCategories : MAP_V2_PLACE_CATEGORY_ITEMS;
  const placeCategories = rawPlaceCategories.map((c) => ({
    id: c.id,
    label: isEn ? (c.labelEn ?? MAP_V2_PLACE_CATEGORY_LABELS_EN[c.id] ?? c.label) : c.label,
  }));

  const clientConfig = JSON.stringify({
    placesApi: withBasePath(options.basePath, "/api/v1/map/places"),
    areaPolygonsApi: withBasePath(options.basePath, "/api/v1/map/area-polygons"),
    placeHrefTemplate: appendLangToHref(withBasePath(options.basePath, "/places/__ID__"), options.lang as SiteLang),
    recordHref,
    invasiveLearnHref: "/ja/learn/invasive-species",
    invasiveCellsApi: options.invasiveCellsApi ?? null,
    monitoringMapApi: options.monitoringMapApi ?? null,
    maplibreCss: withBasePath(options.basePath, MAPLIBRE_SELF_HOSTED_CSS_PATH),
    maplibreJs: withBasePath(options.basePath, MAPLIBRE_SELF_HOSTED_JS_PATH),
    styleUrl: MAP_STANDARD_STYLE_URL,
    authenticated: options.authenticated,
    lang: options.lang,
    initialPlaceId: options.initialPlaceId ?? null,
    placeTab: Boolean(options.placeTab),
    placeSummaryApi: withBasePath(options.basePath, "/api/v1/map/places/__ID__/summary"),
    defaultCenter: [137.7347, 34.7038],
    defaultZoom: 13,
    placeCategories,
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="${escapeHtml(options.lang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${isEn ? "Explore map" : "探検の地図"} — ZUKAN</title>
  <link rel="stylesheet" href="${escapeHtml(withBasePath(options.basePath, MAPLIBRE_SELF_HOSTED_CSS_PATH))}" data-maplibre="1" />
  <style${nonceAttr}>${MAP_V2_CSS}</style>
</head>
<body>
<div class="zv2-app${options.placeTab ? " zv2-pt" : ""}" role="main" data-map-v2="1"${options.placeTab ? ' data-place-tab="1"' : ""}>
  <h1 class="zv2-sr-h1">${escapeHtml(isEn ? "Explore map" : "探検の地図")}</h1>
  <header class="zv2-pchead">
    ${options.authenticated ? "" : `<a class="zv2-logo" href="${escapeHtml(`${prefix}/`)}"><img src="${escapeHtml(withBasePath(options.basePath, BRAND_ASSETS.mark))}" alt="ZUKAN" width="30" height="30"></a>`}
    <nav class="zv2-pcnav" aria-label="${isEn ? "Primary" : "メインナビ"}">
      <a href="${escapeHtml(homeHref)}">${escapeHtml(homeLabel)}</a>
      <a href="${escapeHtml(eventsHref)}">${escapeHtml(eventsLabel)}</a>
      <a href="${escapeHtml(mapHref)}" aria-current="page">${escapeHtml(placesLabel)}</a>
      <a href="${escapeHtml(`${prefix}/regions`)}">${isEn ? "Regions" : "地域から探す"}</a>
    </nav>
    <div class="zv2-grow"></div>
    ${authControl}
    <a class="zv2-shoot" href="${escapeHtml(recordHref)}">${escapeHtml(recordLabel)}</a>
  </header>

  <aside class="zv2-panel" id="zv2-panel" aria-label="${isEn ? "Nearby places" : "近くの場所"}">
    <p class="zv2-mapnote" data-map-note="1">${isEn ? "Round marks show only the approximate location of a place. Exact locations are not shown." : "丸い印は、場所のおおまかな位置だけを示します。正確な位置は表示しません。"}</p>
    <div class="zv2-pc-search">
      <label class="zv2-sfield">
        ${ICON_SEARCH}
        <input id="zv2-search-pc" class="zv2-sinput" type="search" placeholder="${isEn ? "Search places or records" : "場所や記録を探す"}" aria-label="${isEn ? "Search places or records" : "場所や記録を探す"}" />
      </label>
    </div>
    <a class="zv2-regions" href="${escapeHtml(`${prefix}/regions`)}">${isEn ? "Explore by region" : "地域から探す"} ›</a>
    <div class="zv2-pc-chips" role="group" aria-label="${isEn ? "Filter by type" : "分類で絞る"}">${chipsHtml}<span class="zv2-pcat-chips" style="display:contents"></span></div>
    <div id="zv2-panel-content"></div>
  </aside>

  <div class="zv2-stage">
  <div class="zv2-mapwrap" id="zv2-mapwrap">
    <div id="zv2-map-canvas" aria-label="${isEn ? "Wildlife map" : "生きものマップ"}"></div>
    <div class="zv2-locating" id="zv2-locating" hidden>${isEn ? "Finding your location…" : "現在地を確認中…"}</div>
    <div class="zv2-inv-legend" id="zv2-inv-legend" hidden>
      <div>${isEn ? "Records that include designated invasive species (do not take them home or move them)" : "特定外来生物を含む記録（持ち帰らない・動かさない）"}</div>
      <a href="${options.lang === "en" ? "/en" : "/ja"}/learn/invasive-species">${isEn ? "How to identify invasive species and what to watch for" : "外来種の見分け方と注意点"}</a>
    </div>
    <div class="zv2-mz-card" id="zv2-mz-card" hidden></div>
  </div>
    <div class="zv2-mz-chips" id="zv2-mz-chips" role="group" aria-label="${isEn ? "Site layers" : "サイトの表示"}" hidden></div>

  <div class="zv2-topbar" id="zv2-topbar">
    <p class="zv2-mapnote" data-map-note="1">${isEn ? "Round marks show only the approximate location of a place. Exact locations are not shown." : "丸い印は、場所のおおまかな位置だけを示します。正確な位置は表示しません。"}</p>
    <label class="zv2-sfield">
      ${ICON_SEARCH}
      <input id="zv2-search-m" class="zv2-sinput" type="search" placeholder="${isEn ? "Search places or records" : "場所や記録を探す"}" aria-label="${isEn ? "Search places or records" : "場所や記録を探す"}" />
    </label>
    <div class="zv2-chips" id="zv2-chips-m" role="group" aria-label="${isEn ? "Filter by type" : "分類で絞る"}">${chipsHtml}<span class="zv2-pcat-chips" style="display:contents"></span></div>
    <a class="zv2-regions-m" href="${escapeHtml(`${prefix}/regions`)}">${isEn ? "Explore by region" : "地域から探す"} ›</a>
    <div class="zv2-sdrop" id="zv2-sdrop" role="listbox" hidden></div>
  </div>

  <div class="zv2-mapbtns" id="zv2-mapbtns">
    <div class="zv2-zoombox">
      <button type="button" class="zv2-zb" id="zv2-zoom-in" aria-label="${isEn ? "Zoom in" : "拡大"}">＋</button>
      <button type="button" class="zv2-zb" id="zv2-zoom-out" aria-label="${isEn ? "Zoom out" : "縮小"}">−</button>
    </div>
    <button type="button" class="zv2-mbtn" id="zv2-geoloc-btn" aria-label="${isEn ? "Go to my location" : "現在地へ移動"}">${ICON_LOCATE}</button>
  </div>

  <div class="zv2-attrib">OpenFreeMap © OpenStreetMap contributors</div>
  </div>

  <section class="zv2-plist" id="zv2-plist" aria-label="${isEn ? "Nearby places" : "近くの場所"}"></section>

  <section class="zv2-sheet" id="zv2-sheet" data-sheet-state="collapsed" aria-label="${isEn ? "Nearby places" : "近くの場所"}">
    <button type="button" class="zv2-sheet-head" id="zv2-sheet-head" aria-expanded="false">
      <span class="zv2-grab" aria-hidden="true"></span>
      <span class="zv2-peek">
        <span class="zv2-peek-ttl" id="zv2-peek-ttl">${isEn ? "Nearby places" : "近くの場所"}</span>
        <span class="zv2-peek-sub" id="zv2-peek-sub">${isEn ? "Loading…" : "読み込み中…"}</span>
      </span>
    </button>
    <div class="zv2-sheet-body" id="zv2-sheet-body"></div>
  </section>

  <nav class="zv2-tabbar" aria-label="${isEn ? "Menu" : "メニュー"}">
    <a class="zv2-tab" href="${escapeHtml(homeHref)}">${TAB_ICONS.home}<span>${escapeHtml(homeLabel)}</span></a>
    <a class="zv2-tab" href="${escapeHtml(eventsHref)}">${TAB_ICONS.events}<span>${escapeHtml(eventsLabel)}</span></a>
    <a class="zv2-tab zv2-tab-cap" href="${escapeHtml(recordHref)}"><span class="zv2-shutter">${TAB_ICONS.camera}</span><span>${escapeHtml(recordLabel)}</span></a>
    <a class="zv2-tab" href="${escapeHtml(mapHref)}" aria-current="page">${TAB_ICONS.places}<span>${escapeHtml(placesLabel)}</span></a>
    <a class="zv2-tab" href="${escapeHtml(`${prefix}/regions`)}">${TAB_ICONS.regions}<span>${isEn ? "Regions" : "地域"}</span></a>
  </nav>
</div>

<script${nonceAttr} id="zv2-config" type="application/json">${clientConfig}</script>
<script${nonceAttr}>
(function () {
  var cfgEl = document.getElementById('zv2-config');
  var CFG = {};
  try { CFG = cfgEl ? JSON.parse(cfgEl.textContent || '{}') : {}; } catch (_) {}

  var EN = CFG.lang !== 'ja';
  var LP = CFG.lang === 'en' ? '/en' : '/ja';
  function t(a, b) { return EN ? b : a; }
  function recLabel(n) { return EN ? n + (n === 1 ? ' record' : ' records') : '記録 ' + n + '件'; }

  var appEl = document.querySelector('.zv2-app');
  var sheetEl = document.getElementById('zv2-sheet');
  var locatingEl = document.getElementById('zv2-locating');
  var sheetHeadEl = document.getElementById('zv2-sheet-head');
  var peekTtlEl = document.getElementById('zv2-peek-ttl');
  var peekSubEl = document.getElementById('zv2-peek-sub');
  var sheetBodyEl = document.getElementById('zv2-sheet-body');
  var panelContentEl = document.getElementById('zv2-panel-content');
  var plistEl = document.getElementById('zv2-plist');
  var invLegendEl = document.getElementById('zv2-inv-legend');
  var searchM = document.getElementById('zv2-search-m');
  var searchPc = document.getElementById('zv2-search-pc');
  var sdropEl = document.getElementById('zv2-sdrop');
  var zoomInBtn = document.getElementById('zv2-zoom-in');
  var zoomOutBtn = document.getElementById('zv2-zoom-out');
  var geoBtn = document.getElementById('zv2-geoloc-btn');

  var state = {
    places: [],
    nearestRecorded: null,
    selectedId: CFG.initialPlaceId || null,
    selectedExpanded: false,
    sheetState: 'collapsed',
    showZeroRows: false,
    refineOpen: false,
    placeKindFilter: '',
    onlyRecordedFilter: false,
    taxonGroup: '',
    placeCategory: '',
    invCells: [],
    invSel: null,
    invSpecies: '',
    invSeq: 0,
    searchQuery: '',
    userCenter: null,
    summaries: {},
    map: null,
    selectedMarker: null,
    moveTimer: null,
    areaTimer: null,
    blurTimer: null,
    geoBuildTimer: null,
    geoWatchId: null,
    geoWatchTimer: null,
    docClickHandler: null,
    vpResizeHandler: null,
    disposed: false,
    fetchSeq: 0,
    lazyObserver: null
  };

  function renderPlaceCategoryChips() {
    var defs = Array.isArray(CFG.placeCategories) ? CFG.placeCategories : [];
    var counts = {};
    for (var i = 0; i < state.places.length; i++) {
      var cats = state.places[i] && state.places[i].placeCategories;
      if (!Array.isArray(cats)) continue;
      for (var j = 0; j < cats.length; j++) {
        counts[cats[j]] = (counts[cats[j]] || 0) + 1;
      }
    }
    var visible = defs.filter(function (c) { return (counts[c.id] || 0) > 0; });
    var html = visible.length
      ? '<span class="zv2-chips-div" aria-hidden="true"></span>' + visible.map(function (c) {
          var on = state.placeCategory === c.id;
          return '<button type="button" class="zv2-fchip' + (on ? ' on' : '') + '" data-place-category="' + esc(c.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(c.label) + '</button>';
        }).join('')
      : '';
    document.querySelectorAll('.zv2-pcat-chips').forEach(function (el) {
      el.innerHTML = html;
    });
  }

  function syncChipUi() {
    document.querySelectorAll('[data-taxon]').forEach(function (btn) {
      var val = btn.getAttribute('data-taxon') || '';
      var on = val === '' ? (!state.taxonGroup && !state.placeCategory) : (val === state.taxonGroup);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on && state.taxonGroup === 'invasive' && btn.scrollIntoView) { try { btn.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }
    });
    document.querySelectorAll('[data-place-category]').forEach(function (btn) {
      var on = (btn.getAttribute('data-place-category') || '') === state.placeCategory && Boolean(state.placeCategory);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function isDesktop() {
    return window.innerWidth >= 960;
  }

  function placeHref(id) {
    return (CFG.placeHrefTemplate || '/ja/places/__ID__').replace('__ID__', encodeURIComponent(id));
  }

  function kindLabel(k) {
    var labels = EN ? { park: 'Park', school: 'School', temple_shrine: 'Shrine or temple', nature_area: 'Nature area', museum: 'Museum' } : { park: '公園', school: '学校', temple_shrine: '神社・お寺', nature_area: '自然エリア', museum: '博物館' };
    return labels[k] || t('スポット', 'Spot');
  }

  function haversineSq(aLat, aLng, bLat, bLng) {
    var dLat = aLat - bLat;
    var dLng = (aLng - bLng) * Math.max(Math.cos(aLat * Math.PI / 180), 0.1);
    return dLat * dLat + dLng * dLng;
  }

  function rcOf(p) { return typeof p.recordCount === 'number' ? p.recordCount : null; }

  function filteredPlaces() {
    var q = (state.searchQuery || '').trim().toLowerCase();
    return state.places.filter(function (p) {
      var rc = rcOf(p);
      if (state.placeKindFilter && p.placeKind !== state.placeKindFilter) return false;
      if (state.placeCategory && (!Array.isArray(p.placeCategories) || p.placeCategories.indexOf(state.placeCategory) < 0)) return false;
      if (state.onlyRecordedFilter && rc === 0) return false;
      if (state.taxonGroup && !rc && !q) return false;
      if (q && String(p.name || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function summaryCopy(recLen, zeroLen) {
    if (EN) {
      if (state.taxonGroup) return recLen + ' matches';
      if (recLen === 0) return zeroLen + ' places with no records yet';
      return recLen + ' recorded · ' + zeroLen + ' unrecorded';
    }
    if (state.taxonGroup) return '該当 ' + recLen + '件';
    if (recLen === 0) return 'まだ記録のない場所 ' + zeroLen + '件';
    return '記録あり ' + recLen + '件 ・ まだ ' + zeroLen + '件';
  }

  function setupLazyImages(rootEl) {
    if (!rootEl) return;
    var imgs = rootEl.querySelectorAll('img[data-src]');
    if (!imgs.length) return;
    if (typeof IntersectionObserver !== 'function') {
      imgs.forEach(function (img) {
        img.src = img.getAttribute('data-src');
        img.removeAttribute('data-src');
      });
      return;
    }
    if (state.lazyObserver) state.lazyObserver.disconnect();
    state.lazyObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var im = entry.target;
        var s = im.getAttribute('data-src');
        if (s) {
          im.setAttribute('src', s);
          im.removeAttribute('data-src');
        }
        state.lazyObserver.unobserve(im);
      });
    }, { root: isDesktop() ? document.getElementById('zv2-panel') : sheetBodyEl, rootMargin: '80px' });
    imgs.forEach(function (img) { state.lazyObserver.observe(img); });
  }

  function fmtDist(m) {
    if (!isFinite(m)) return '';
    if (m < 1000) return Math.max(0, Math.round(m / 10) * 10) + 'm';
    return (Math.round(m / 100) / 10).toFixed(1) + 'km';
  }

  function renderPlaceTabList(rec, zero) {
    if (!CFG.placeTab || !plistEl) return;
    var all = rec.concat(zero);
    if (all.length === 0) { plistEl.innerHTML = renderListHtml(rec, zero); return; }
    var ref = state.userCenter || (state.map ? state.map.getCenter() : { lat: CFG.defaultCenter[1], lng: CFG.defaultCenter[0] });
    var rows = all.map(function (p) { return { p: p, d: distMeters(ref.lat, ref.lng, p.lat, p.lng) }; });
    rows.sort(function (a, b) { return a.d - b.d; });
    var used = {};
    var top = rows.slice(0, 20);
    var recRows = top.filter(function (r) { return rcOf(r.p) !== 0; });
    var zeroRows = top.filter(function (r) { return rcOf(r.p) === 0; });
    function dist(r) { return '<span style="white-space:nowrap">' + (EN ? fmtDist(r.d) + ' away' : 'ここから ' + fmtDist(r.d)) + '</span>'; }
    function href(p) { return esc(placeHref(p.placeId)); }
    var plLbl = t('近くの場所を開閉', 'Toggle nearby places');
    var h = '<button type="button" class="zv2-plgrab" data-zv2-pl-toggle="1" aria-label="' + plLbl + '"></button><h2 class="zv2-st">' + (recRows.length ? t('このあたりの場所', 'Places around here') : t('近くの場所', 'Nearby places')) + '</h2>';
    h += '<div class="zv2-pcount">' + t('地図に出ている場所です。近い順に並んでいます。', 'Places shown on the map, nearest first.') + '</div>';
    h += recRows.map(function (r) {
      var p = r.p;
      var img = p.photoUrl && !used[p.photoUrl];
      if (img) used[p.photoUrl] = 1;
      var thumb = img ? '<img src="' + esc(p.photoUrl) + '" alt="" loading="lazy" decoding="async" />' : '<span class="zv2-thumb-ph">' + t('写真なし', 'No photo') + '</span>';
      var meta = (rcOf(p) === null ? esc(kindLabel(p.placeKind)) : recLabel(p.recordCount)) + t(' ・ ', ' · ') + dist(r);
      return '<a class="zv2-prow" data-zv2-place-row="' + esc(p.placeId) + '" href="' + href(p) + '">' + thumb
        + '<span class="zv2-pmain"><span class="zv2-pn">' + esc(p.name) + '</span><br><span class="zv2-pm">' + meta + '</span></span>'
        + '<span class="zv2-chev">' + ${JSON.stringify(ICON_CHEV)} + '</span></a>';
    }).join('');
    if (zeroRows.length) {
      h += '<div class="zv2-psec">' + t('まだ記録のない場所', 'Places without records yet') + '</div>';
      h += zeroRows.map(function (r) {
        var p = r.p;
        return '<a class="zv2-prow zv2-zero-nearest" data-zv2-place-row="' + esc(p.placeId) + '" href="' + href(p) + '">'
          + '<span class="zv2-thumb-ph">' + t('写真なし', 'No photo') + '</span>'
          + '<span class="zv2-pmain"><span class="zv2-pn">' + esc(p.name) + '</span><br><span class="zv2-pm">' + esc(kindLabel(p.placeKind)) + t(' ・ ', ' · ') + dist(r) + '</span></span>'
          + '<span class="zv2-chev">' + ${JSON.stringify(ICON_CHEV)} + '</span></a>';
      }).join('');
    }
    h += '<p class="zv2-closing">' + t('このあたりの場所はここまで', 'That is all for places around here') + '</p>';
    plistEl.innerHTML = h;
  }

  function renderSelectedHtml(p, mobileLow, noPhotos) {
    var rc = rcOf(p);
    var isZero = rc === 0;
    var isUnk = rc === null;
    var own = CFG.authenticated && typeof p.ownCount === 'number' && p.ownCount > 0 ? p.ownCount : 0;
    var h = '<button type="button" class="zv2-backrow" data-zv2-back="1">' + ${JSON.stringify(ICON_BACK)} + '<span>' + t('近くの場所へ戻る', 'Back to nearby places') + '</span></button>';
    h += '<h2 class="zv2-pname">' + esc(p.name) + '</h2>';
    if (isZero) {
      h += '<div class="zv2-pmeta">' + esc(kindLabel(p.placeKind)) + t(' ・ まだ記録がありません', ' · No records yet') + '</div>';
      h += '<div class="zv2-zerobox">' + t('まだ記録がありません。最初の記録を残すと、この場所の図鑑が始まります。', 'No records yet. Add the first one to start this place’s field guide.') + '</div>';
      h += '<div class="zv2-btnrow">';
      h += '<a class="zv2-btn-main" href="' + esc(CFG.recordHref + '?placeId=' + encodeURIComponent(p.placeId)) + '">' + t('ここで最初の記録を', 'Add the first record here') + '</a>';
      if (!mobileLow) {
        h += '<a class="zv2-btn-sub" href="' + esc(placeHref(p.placeId)) + '">' + t('この場所を見る', 'View this place') + '</a>';
      }
      h += '</div>';
      return h;
    }

    var sum = state.summaries[p.placeId] || null;
    var sumOk = sum && sum !== 'loading' && sum !== 'error' ? sum : null;
    var sumLoading = sum === 'loading';
    var spN = sumOk && typeof sumOk.speciesCount === 'number' ? sumOk.speciesCount : (typeof p.speciesCount === 'number' ? p.speciesCount : null);
    var loc = sumOk && sumOk.locality ? String(sumOk.locality) : '';
    var kd = sumOk && sumOk.kind ? sumOk.kind : p.placeKind;
    var dm = '';
    if (state.userCenter && typeof p.lat === 'number' && typeof p.lng === 'number') {
      dm = fmtDist(distMeters(state.userCenter.lat, state.userCenter.lng, p.lat, p.lng));
    }
    var metaParts = [esc(kindLabel(kd))];
    if (loc) metaParts.push(esc(loc));
    if (dm) metaParts.push(EN ? esc(dm) + ' away' : 'ここから ' + esc(dm));
    h += '<div class="zv2-pmeta">' + metaParts.join(t(' ・ ', ' · ')) + '</div>';
    if (!isUnk) {
      var cp = [recLabel(rc)];
      if (spN && spN > 0) cp.push(EN ? 'Species ' + spN : '見つけた種類 ' + spN);
      var lastTxt = sumOk && sumOk.lastObservedAt ? relDays(sumOk.lastObservedAt) : '';
      if (lastTxt) cp.push(EN ? 'Last record ' + lastTxt : '最後の記録 ' + lastTxt);
      h += '<div class="zv2-pmeta">' + cp.join(t(' ・ ', ' · ')) + '</div>';
    }
    var sp = sumOk && Array.isArray(sumOk.recentPhotos) ? sumOk.recentPhotos.slice(0, 4) : [];
    if (sp.length) {
      h += '<div class="zv2-sstrip" data-zv2-strip="1">' + sp.map(function (ph) {
        return '<a href="' + esc(LP + '/observations/' + encodeURIComponent(ph.observationId)) + '"><img src="' + esc(ph.photoUrl) + '" alt="' + esc(ph.label || '') + '" loading="lazy" decoding="async" /></a>';
      }).join('') + '</div>';
    } else if (sumLoading && !isUnk) {
      h += '<span class="zv2-skel" data-zv2-skel="1"></span>';
    } else if (!mobileLow && !noPhotos) {
      var photos = Array.isArray(p.photos) && p.photos.length ? p.photos.slice(0, 3) : (p.photoUrl ? [p.photoUrl] : []);
      if (photos.length) {
        h += '<div class="zv2-pphotos">' + photos.map(function (u) {
          return '<img src="' + esc(u) + '" alt="" loading="lazy" decoding="async" />';
        }).join('') + '</div>';
      }
    }
    var st = sumOk && Array.isArray(sumOk.recentTaxa) ? sumOk.recentTaxa.slice(0, 5) : [];
    if (st.length) {
      h += '<div class="zv2-schips" data-zv2-chips="1" aria-label="' + t('最近見つかったもの', 'Recently found') + '">' + st.map(function (n) {
        return '<span class="zv2-schip">' + esc(n) + '</span>';
      }).join('') + '</div>';
    }
    h += '<div class="zv2-btnrow">';
    h += '<a class="zv2-btn-main" href="' + esc(placeHref(p.placeId)) + '">' + t('この場所を見る', 'View this place') + '</a>';
    if (!mobileLow) {
      h += '<a class="zv2-btn-sub" href="' + esc(CFG.recordHref + '?placeId=' + encodeURIComponent(p.placeId)) + '">' + t('ここで記録する', 'Record here') + '</a>';
    }
    h += '</div>';
    if (!mobileLow && own > 0) {
      h += '<div class="zv2-ownrow">' + (EN ? 'Your captures: ' + own + ' (only visible to you)' : 'あなたの撮影 ' + own + '件（自分だけに表示）') + '</div>';
    }
    return h;
  }

  function relDays(iso) {
    var ts = Date.parse(String(iso || '').replace(' ', 'T'));
    if (!isFinite(ts)) return '';
    var d = Math.floor((Date.now() - ts) / 86400000);
    if (d < 1) return t('今日', 'today');
    if (d < 31) return EN ? d + (d === 1 ? ' day ago' : ' days ago') : d + '日前';
    if (d < 365) { var m = Math.floor(d / 30); return EN ? m + (m === 1 ? ' month ago' : ' months ago') : m + 'か月前'; }
    var y = Math.floor(d / 365);
    return EN ? y + (y === 1 ? ' year ago' : ' years ago') : y + '年前';
  }

  function loadPlaceSummary(placeId) {
    if (!CFG.placeSummaryApi || !placeId || state.summaries[placeId]) return;
    state.summaries[placeId] = 'loading';
    fetch(CFG.placeSummaryApi.replace('__ID__', encodeURIComponent(placeId)), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        state.summaries[placeId] = j && j.ok && j.summary ? j.summary : 'error';
        if (state.selectedId === placeId) renderUI();
      })
      .catch(function () {
        state.summaries[placeId] = 'error';
        if (state.selectedId === placeId) renderUI();
      });
  }

  function renderListHtml(rec, zero) {
    function href(p) { return esc(placeHref(p.placeId)); }
    var h = '<h2 class="zv2-st">' + (rec.length ? t('このあたりの場所', 'Places around here') : t('近くの場所', 'Nearby places')) + '</h2>';
    if (rec.length === 0) {
      h += '<p style="margin:0 0 6px;font-size:16px">' + t('このあたりには、記録がありません。', 'There are no records around here.') + '</p>';
      h += '<p style="margin:0 0 10px;font-size:14px;color:#55615A">' + t('このあたりに記録がないことは、生きものがいないことを示しません。', 'A lack of records around here does not mean the living things are absent.') + '</p>';
      if (state.nearestRecorded) {
        h += '<div class="zv2-btnrow" style="margin:6px 0 12px;"><button type="button" class="zv2-btn-main" data-zv2-nearest-recorded="1">' + t('記録のある最寄りへ', 'Go to nearest recorded place') + '</button></div>';
      }
      var refCenter = state.userCenter || (state.map ? state.map.getCenter() : { lat: CFG.defaultCenter[1], lng: CFG.defaultCenter[0] });
      var nearZeros = zero.slice().sort(function (a, b) {
        return haversineSq(refCenter.lat, refCenter.lng, a.lat, a.lng) - haversineSq(refCenter.lat, refCenter.lng, b.lat, b.lng);
      }).slice(0, 5);
      h += nearZeros.map(function (p) {
        return '<a class="zv2-prow zv2-zero-nearest" data-zv2-place-row="' + esc(p.placeId) + '" href="' + href(p) + '">'
          + '<span class="zv2-thumb-ph">' + t('写真なし', 'No photo') + '</span>'
          + '<span class="zv2-pmain"><span class="zv2-pn">' + esc(p.name) + '</span><br><span class="zv2-pm">' + esc(kindLabel(p.placeKind)) + t(' ・ まだ記録がありません', ' · No records yet') + '</span></span>'
          + '<span class="zv2-chev">' + ${JSON.stringify(ICON_CHEV)} + '</span></a>';
      }).join('');
      h += '<p class="zv2-closing">' + t('このあたりの場所はここまで', 'That is all for places around here') + '</p>';
      return h;
    }

    h += '<div class="zv2-note">' + t('地図に出ている場所です。近い順に並んでいます。', 'Places shown on the map, nearest first.') + '</div>';
    h += rec.map(function (p) {
      var imgHtml = p.photoUrl
        ? '<img data-src="' + esc(p.photoUrl) + '" alt="" loading="lazy" decoding="async" />'
        : '<span class="zv2-thumb-ph">' + t('写真なし', 'No photo') + '</span>';
      return '<a class="zv2-prow" data-zv2-place-row="' + esc(p.placeId) + '" href="' + href(p) + '">'
        + imgHtml
        + '<span class="zv2-pmain"><span class="zv2-pn">' + esc(p.name) + '</span><br><span class="zv2-pm">' + (rcOf(p) === null ? esc(kindLabel(p.placeKind)) : recLabel(p.recordCount)) + '</span></span>'
        + '<span class="zv2-chev">' + ${JSON.stringify(ICON_CHEV)} + '</span></a>';
    }).join('');

    if (zero.length > 0 && !state.taxonGroup) {
      h += '<button type="button" class="zv2-zero-toggle" data-zv2-zero-toggle="1" aria-expanded="' + (state.showZeroRows ? 'true' : 'false') + '">'
        + '<span>' + (EN ? zero.length + ' places with no records yet' : 'まだ記録のない場所 ' + zero.length + 'か所') + '</span>'
        + '<span>' + (state.showZeroRows ? t('閉じる', 'Hide') : t('開く', 'Show')) + '</span></button>';
      if (state.showZeroRows) {
        h += zero.slice(0, 30).map(function (p) {
          return '<a class="zv2-prow zv2-zero-nearest" data-zv2-place-row="' + esc(p.placeId) + '" href="' + href(p) + '">'
            + '<span class="zv2-thumb-ph">' + t('写真なし', 'No photo') + '</span>'
            + '<span class="zv2-pmain"><span class="zv2-pn">' + esc(p.name) + '</span><br><span class="zv2-pm">' + esc(kindLabel(p.placeKind)) + t(' ・ まだ記録がありません', ' · No records yet') + '</span></span>'
            + '<span class="zv2-chev">' + ${JSON.stringify(ICON_CHEV)} + '</span></a>';
        }).join('');
      }
    }

    if (state.sheetState === 'full' || isDesktop()) {
      h += '<div class="zv2-refine"><button type="button" class="zv2-refine-btn" data-zv2-refine-toggle="1" aria-expanded="' + (state.refineOpen ? 'true' : 'false') + '"><span>' + t('詳しく絞り込む', 'More filters') + '</span><span>' + (state.refineOpen ? '−' : '＋') + '</span></button>'
        + '<div class="zv2-refine-panel"' + (state.refineOpen ? '' : ' hidden') + '>'
        + '<div class="zv2-refine-row">'
        + '<button type="button" class="zv2-fchip' + (state.placeKindFilter === '' ? ' on' : '') + '" data-zv2-kind="">' + t('すべて', 'All') + '</button>'
        + '<button type="button" class="zv2-fchip' + (state.placeKindFilter === 'park' ? ' on' : '') + '" data-zv2-kind="park">' + t('公園', 'Parks') + '</button>'
        + '<button type="button" class="zv2-fchip' + (state.placeKindFilter === 'temple_shrine' ? ' on' : '') + '" data-zv2-kind="temple_shrine">' + t('神社・お寺', 'Shrines and temples') + '</button>'
        + '</div>'
        + '<div class="zv2-refine-row">'
        + '<button type="button" class="zv2-fchip' + (state.onlyRecordedFilter ? ' on' : '') + '" data-zv2-only-recorded="1">' + t('記録ありのみ', 'With records only') + '</button>'
        + '</div></div></div>';
    }
    h += '<p class="zv2-closing">' + t('このあたりの場所はここまで', 'That is all for places around here') + '</p>';
    return h;
  }

  function invActive() { return Boolean(CFG.invasiveCellsApi) && state.taxonGroup === 'invasive'; }

  function invCellById(id) {
    for (var i = 0; i < state.invCells.length; i++) { if (state.invCells[i].cellId === id) return state.invCells[i]; }
    return null;
  }

  function renderInvCellHtml(cell) {
    var h = '<div class="zv2-inv-sheet" data-zv2-inv-sheet="1"><div class="zv2-inv-h">' + t('この範囲で見つかっている外来種', 'Invasive species found in this area') + '</div>';
    cell.species.forEach(function (sp) {
      var range = sp.first && sp.last ? (sp.first === sp.last ? sp.first : sp.first + t('〜', ' – ') + sp.last) : '';
      h += '<div class="zv2-inv-sp"><div class="zv2-inv-n">' + esc(sp.name) + '</div><span class="zv2-inv-b">' + esc(sp.categoryLabel) + '</span>'
        + '<p class="zv2-inv-p">' + (EN ? 'Confirmed in ' + sp.records + (sp.records === 1 ? ' record' : ' records') + ' in this area' + (range ? ' (' + esc(range) + ')' : '') + '.' : 'この範囲の記録 ' + sp.records + '件で確認されています' + (range ? '（' + esc(range) + '）' : '') + '。') + '</p>'
        + '<a class="zv2-inv-a" href="' + esc(LP + '/invasive/' + encodeURIComponent(sp.slug)) + '">' + t('この種について見る', 'About this species') + '</a></div>';
    });
    h += '<p class="zv2-inv-note">' + t('場所は大まかに表示しています。新しい記録は、名前の確認が済んでから出ます。', 'Locations are approximate. New records appear after the name is confirmed.') + '</p>'
      + '<button type="button" class="zv2-inv-close" data-zv2-inv-close="1">' + t('閉じる', 'Close') + '</button></div>';
    return h;
  }

  function invCellPolygon(c) {
    var d = c.halfStep;
    return [[c.lng - d, c.lat - d], [c.lng + d, c.lat - d], [c.lng + d, c.lat + d], [c.lng - d, c.lat + d], [c.lng - d, c.lat - d]];
  }

  function syncInvLayers() {
    var m = state.map;
    if (!m || typeof m.getSource !== 'function') return;
    var src = m.getSource('zv2-inv');
    if (!src) return;
    var cells = invActive() ? state.invCells : [];
    src.setData({
      type: 'FeatureCollection',
      features: cells.map(function (c) {
        return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [invCellPolygon(c)] }, properties: { cellId: c.cellId, count: c.count, label: EN ? 'Invasive species: ' + c.count : '外来種 ' + c.count + '件' } };
      })
    });
    if (m.getLayer('zv2-inv-sel')) m.setFilter('zv2-inv-sel', ['==', ['get', 'cellId'], state.invSel || '']);
  }

  function fetchInvCells() {
    if (!invActive()) {
      state.invCells = [];
      state.invSel = null;
      syncInvLayers();
      return;
    }
    var seq = ++state.invSeq;
    var q = state.invSpecies ? '?species=' + encodeURIComponent(state.invSpecies) : '';
    fetch(CFG.invasiveCellsApi + q, { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (seq !== state.invSeq || !d || !Array.isArray(d.cells)) return;
        state.invCells = d.cells;
        if (state.invSel && !invCellById(state.invSel)) state.invSel = null;
        renderUI();
      })
      .catch(function () {});
  }

  function selectInvCell(id) {
    state.invSel = id;
    state.selectedId = null;
    state.selectedExpanded = false;
    renderUI();
  }

  function renderUI() {
    var list = filteredPlaces();
    var rec = list.filter(function (p) { return rcOf(p) !== 0; });
    var zero = list.filter(function (p) { return rcOf(p) === 0; });
    var sel = state.selectedId ? state.places.find(function (p) { return p.placeId === state.selectedId; }) || null : null;

    if (typeof mzMaybeAutoShow === 'function') mzMaybeAutoShow();
    if (invLegendEl) invLegendEl.hidden = state.taxonGroup !== 'invasive';
    renderPlaceTabList(rec, zero);

    var invCell = invActive() && state.invSel && !sel ? invCellById(state.invSel) : null;
    if (invCell) {
      var invState = state.sheetState === 'collapsed' ? 'half' : state.sheetState;
      if (sheetEl) { sheetEl.setAttribute('data-sheet-state', invState); sheetEl.setAttribute('data-has-detail', '1'); }
      if (peekTtlEl) peekTtlEl.textContent = EN ? 'Invasive species: ' + invCell.count : '外来種 ' + invCell.count + '件';
      if (peekSubEl) peekSubEl.textContent = t('この範囲で見つかっている外来種', 'Invasive species found in this area');
      if (sheetHeadEl) sheetHeadEl.setAttribute('aria-expanded', 'true');
      var invHtml = renderInvCellHtml(invCell);
      if (sheetBodyEl) sheetBodyEl.innerHTML = invHtml;
      if (panelContentEl) panelContentEl.innerHTML = invHtml;
      syncMapData(rec, zero, null);
      return;
    }

    if (sel) {
      var mobileLow = !state.selectedExpanded;
      if (sheetEl) {
        sheetEl.setAttribute('data-sheet-state', mobileLow ? 'selected-low' : 'half');
        sheetEl.setAttribute('data-has-detail', '1');
      }
      if (peekTtlEl) peekTtlEl.textContent = sel.name;
      if (peekSubEl) peekSubEl.textContent = mobileLow ? t('引き上げて詳しく見る', 'Pull up for details') : t('閉じて一覧へ', 'Close and return to list');
      if (sheetHeadEl) sheetHeadEl.setAttribute('aria-expanded', mobileLow ? 'false' : 'true');
      if (sheetBodyEl) sheetBodyEl.innerHTML = renderSelectedHtml(sel, mobileLow, CFG.placeTab);
      if (panelContentEl) panelContentEl.innerHTML = renderSelectedHtml(sel, false);
    } else {
      if (sheetEl) { sheetEl.setAttribute('data-sheet-state', state.sheetState); sheetEl.setAttribute('data-has-detail', '0'); }
      if (peekTtlEl) peekTtlEl.textContent = t('近くの場所', 'Nearby places');
      if (peekSubEl) peekSubEl.textContent = summaryCopy(rec.length, zero.length);
      if (sheetHeadEl) sheetHeadEl.setAttribute('aria-expanded', state.sheetState === 'collapsed' ? 'false' : 'true');
      var listHtml = renderListHtml(rec, zero);
      if (sheetBodyEl) sheetBodyEl.innerHTML = listHtml;
      if (panelContentEl) panelContentEl.innerHTML = listHtml;
    }

    setupLazyImages(isDesktop() ? panelContentEl : sheetBodyEl);
    syncMapData(rec, zero, sel);
  }

  function syncSelectedMarker(sel) {
    if (state.selectedMarker) {
      state.selectedMarker.remove();
      state.selectedMarker = null;
    }
    if (CFG.placeTab || !sel || !sel.photoUrl || !state.map || !window.maplibregl) return;
    var el = document.createElement('div');
    el.className = 'zv2-pin-photo';
    el.setAttribute('data-zv2-photo-pin', sel.placeId);
    var im = document.createElement('img');
    im.src = sel.photoUrl;
    im.alt = sel.name || '';
    el.appendChild(im);
    state.selectedMarker = new window.maplibregl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([sel.lng, sel.lat])
      .addTo(state.map);
  }

  function fetchAreaPolygons() {
    var map = state.map;
    if (!map || !CFG.areaPolygonsApi) return;
    var src = map.getSource('zv2-area');
    if (!src) return;
    if (state.areaAbort) { try { state.areaAbort.abort(); } catch (_) {} state.areaAbort = null; }
    var z = map.getZoom();
    if (z < 13) { src.setData({ type: 'FeatureCollection', features: [] }); return; }
    var b = map.getBounds();
    var bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(function (n) { return n.toFixed(5); }).join(',');
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    state.areaAbort = ctl;
    fetch(CFG.areaPolygonsApi + '?bbox=' + encodeURIComponent(bbox) + '&zoom=' + encodeURIComponent(String(Math.floor(z))), ctl ? { signal: ctl.signal } : undefined)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (fc) {
        if (!fc || fc.type !== 'FeatureCollection' || !state.map) return;
        var s2 = state.map.getSource('zv2-area');
        if (s2) s2.setData(fc);
      })
      .catch(function () {});
  }

  function mzRangeCovers(placeId) {
    if (typeof MZ === 'undefined' || !MZ || !MZ.show || !MZ.show.range) return false;
    return (MZ.sites || []).some(function (s) { return s.siteId === placeId; });
  }

  function syncBoundaryLayer() {
    if (!state.map || typeof MZ === 'undefined' || !MZ || !MZ.lastPlaces) return;
    var bndSrc = state.map.getSource('zv2-bnd');
    if (!bndSrc) return;
    bndSrc.setData({
      type: 'FeatureCollection',
      features: MZ.lastPlaces.filter(function (p) { return p && p.boundary && !mzRangeCovers(p.placeId); }).map(function (p) {
        return { type: 'Feature', geometry: p.boundary, properties: { placeId: p.placeId } };
      })
    });
  }

  function syncMapData(rec, zero, sel) {
    syncSelectedMarker(sel);
    syncInvLayers();
    if (!state.map) return;
    if (typeof MZ !== 'undefined' && MZ) MZ.lastPlaces = rec.concat(zero);
    syncBoundaryLayer();
    var recSrc = state.map.getSource('zv2-recorded');
    if (recSrc) {
      recSrc.setData({
        type: 'FeatureCollection',
        features: rec.map(function (p) {
          return {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
            properties: {
              placeId: p.placeId,
              name: p.name,
              recordCount: rcOf(p) === null ? '' : p.recordCount,
              sortKey: -(p.recordCount || 0)
            }
          };
        })
      });
    }
    var zeroSrc = state.map.getSource('zv2-zero');
    if (zeroSrc) {
      zeroSrc.setData({
        type: 'FeatureCollection',
        features: zero.map(function (p) {
          return {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
            properties: { placeId: p.placeId, name: p.name }
          };
        })
      });
    }
    var nearSrc = CFG.placeTab ? state.map.getSource('zv2-near') : null;
    if (nearSrc) {
      var nref = state.userCenter || state.map.getCenter();
      var nearest = rec.concat(zero).map(function (p) { return { p: p, d: distMeters(nref.lat, nref.lng, p.lat, p.lng) }; })
        .sort(function (a, b) { return a.d - b.d; }).slice(0, 8);
      nearSrc.setData({
        type: 'FeatureCollection',
        features: nearest.map(function (r, i) {
          return { type: 'Feature', geometry: { type: 'Point', coordinates: [r.p.lng, r.p.lat] }, properties: { placeId: r.p.placeId, name: r.p.name, sortKey: i } };
        })
      });
    }
    var selId = sel ? sel.placeId : '';
    if (state.map.getLayer('zv2-zero-sel')) state.map.setFilter('zv2-zero-sel', ['==', ['get', 'placeId'], selId]);
    if (state.map.getLayer('zv2-sel-label')) state.map.setFilter('zv2-sel-label', ['==', ['get', 'placeId'], selId]);
  }

  function enrichPlace(sel) {
    sel.enrichTried = true;
    var params = new URLSearchParams();
    params.set('v2', '1');
    params.set('limit', '3');
    params.set('radiusKm', '0.05');
    params.set('lat', Number(sel.lat).toFixed(6));
    params.set('lng', Number(sel.lng).toFixed(6));
    fetch(CFG.placesApi + '?' + params.toString(), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.places)) return;
        var got = d.places.find(function (p) { return p.placeId === sel.placeId; });
        if (!got || typeof got.recordCount !== 'number') return;
        var cur = state.places.find(function (p) { return p.placeId === sel.placeId; });
        if (!cur) return;
        cur.recordCount = got.recordCount;
        cur.photoUrl = got.photoUrl || cur.photoUrl || null;
        cur.photos = got.photos && got.photos.length ? got.photos : (cur.photos || []);
        cur.latestRecord = got.latestRecord || cur.latestRecord || null;
        renderUI();
      })
      .catch(function () {});
  }

  function selectPlace(placeId) {
    state.selectedId = placeId;
    state.selectedExpanded = false;
    var sel = state.places.find(function (p) { return p.placeId === placeId; });
    renderUI();
    loadPlaceSummary(placeId);
    if (sel && rcOf(sel) === null && !sel.enrichTried) enrichPlace(sel);
    if (sel && state.map && typeof state.map.project === 'function') {
      var pt = state.map.project([sel.lng, sel.lat]);
      var sheetRect = sheetEl ? sheetEl.getBoundingClientRect() : { top: window.innerHeight };
      var topRect = document.getElementById('zv2-topbar') ? document.getElementById('zv2-topbar').getBoundingClientRect() : { bottom: 64 };
      var pan = (function () {
        if (isDesktop()) {
          return pt.x < 396 || pt.x > window.innerWidth - 24 || pt.y < 88 || pt.y > window.innerHeight - 24;
        }
        var lowTop = sheetRect.bottom - 380;
        return pt.x < 24 || pt.x > window.innerWidth - 24 || pt.y < topRect.bottom + 24 || pt.y > Math.max(sheetRect.top, lowTop) - 24;
      })();
      if (pan) {
        state.map.easeTo({ center: [sel.lng, sel.lat] });
      }
    }
  }

  function fetchPlaces() {
    var center = state.map ? state.map.getCenter() : { lat: CFG.defaultCenter[1], lng: CFG.defaultCenter[0] };
    var seq = ++state.fetchSeq;
    var params = new URLSearchParams();
    params.set('v2', '1');
    params.set('limit', '400');
    params.set('lat', Number(center.lat).toFixed(5));
    params.set('lng', Number(center.lng).toFixed(5));
    params.set('radiusKm', '15');
    if (state.taxonGroup) params.set('taxon_group', state.taxonGroup);
    if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
    fetch(CFG.placesApi + '?' + params.toString(), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (state.disposed || seq !== state.fetchSeq || !d || !Array.isArray(d.places)) return;
        state.places = d.places;
        state.nearestRecorded = d.nearestRecorded || null;
        if (appEl) appEl.setAttribute('data-zv2-loaded', '1');
        renderPlaceCategoryChips();
        syncChipUi();
        renderUI();
        if (state.renderSearchDrop) state.renderSearchDrop();
      })
      .catch(function () {});
  }

  function bindUiEvents() {
    if (sheetHeadEl) {
      var drag = null;
      function snapTargets() {
        var headH = sheetHeadEl.offsetHeight;
        var vh = window.innerHeight;
        if (state.selectedId) {
          var lowH = Math.min(320, headH + sheetBodyEl.scrollHeight);
          return { cur: state.selectedExpanded ? 2 : 1, list: [{ h: headH, act: 'close' }, { h: lowH, act: 'low' }, { h: Math.max(lowH + 40, vh * 0.44), act: 'expanded' }] };
        }
        return { cur: Math.max(0, ['collapsed', 'half', 'full'].indexOf(state.sheetState)), list: [{ h: headH, act: 'collapsed' }, { h: vh * 0.44, act: 'half' }, { h: vh - 144, act: 'full' }] };
      }
      function applySnap(act) {
        if (act === 'close') {
          state.selectedId = null;
          state.selectedExpanded = false;
          state.sheetState = 'collapsed';
        } else if (act === 'low') {
          state.selectedExpanded = false;
        } else if (act === 'expanded') {
          state.selectedExpanded = true;
        } else {
          state.sheetState = act;
        }
        renderUI();
      }
      function beginDrag(y) {
        drag = { y0: y, h0: sheetEl.getBoundingClientRect().height, active: false, dy: 0, last: [{ t: Date.now(), y: y }] };
      }
      function moveDrag(y) {
        if (!drag) return false;
        var dy = y - drag.y0;
        if (!drag.active) {
          if (Math.abs(dy) < 8) return false;
          drag.active = true;
          sheetEl.setAttribute('data-dragging', '1');
          sheetEl.style.transition = 'none';
        }
        drag.dy = dy;
        drag.last.push({ t: Date.now(), y: y });
        if (drag.last.length > 6) drag.last.shift();
        var h = Math.max(sheetHeadEl.offsetHeight, Math.min(window.innerHeight - 144, drag.h0 - dy));
        sheetEl.style.maxHeight = h + 'px';
        return true;
      }
      function finishDrag(cancel) {
        if (!drag) return;
        var d = drag;
        drag = null;
        if (!d.active) return;
        state.dragEndAt = Date.now();
        var curH = sheetEl.getBoundingClientRect().height;
        var first = d.last[0];
        var lastS = d.last[d.last.length - 1];
        var vel = lastS.t > first.t ? (lastS.y - first.y) / (lastS.t - first.t) : 0;
        var snaps = snapTargets();
        var idx = snaps.cur;
        if (!cancel) {
          var bestD = Infinity;
          snaps.list.forEach(function (sp, i) {
            var dd = Math.abs(sp.h - curH);
            if (dd < bestD) { bestD = dd; idx = i; }
          });
          if (Math.abs(vel) > 0.35 && Math.abs(d.dy) >= 8) {
            var dir = vel < 0 ? 1 : -1;
            if ((idx - snaps.cur) * dir <= 0) idx = Math.max(0, Math.min(snaps.list.length - 1, snaps.cur + dir));
          }
        }
        sheetEl.removeAttribute('data-dragging');
        sheetEl.style.transition = '';
        sheetEl.style.maxHeight = '';
        applySnap(snaps.list[idx].act);
      }
      sheetHeadEl.addEventListener('pointerdown', function (ev) {
        if (!sheetEl || (typeof ev.button === 'number' && ev.button > 0)) return;
        beginDrag(ev.clientY);
        drag.id = ev.pointerId;
        try { sheetHeadEl.setPointerCapture(ev.pointerId); } catch (_) {}
      });
      sheetHeadEl.addEventListener('pointermove', function (ev) {
        if (!drag || ev.pointerId !== drag.id) return;
        if (moveDrag(ev.clientY)) ev.preventDefault();
      });
      function endPointer(ev, cancel) {
        if (drag && drag.id === ev.pointerId) {
          try { sheetHeadEl.releasePointerCapture(ev.pointerId); } catch (_) {}
          finishDrag(cancel);
        }
      }
      sheetHeadEl.addEventListener('pointerup', function (ev) { endPointer(ev, false); });
      sheetHeadEl.addEventListener('pointercancel', function (ev) { endPointer(ev, true); });
      if (sheetBodyEl) {
        var bodyTouch = false;
        sheetBodyEl.addEventListener('touchstart', function (ev) {
          if (!ev.touches || ev.touches.length !== 1) { bodyTouch = false; return; }
          bodyTouch = true;
          beginDrag(ev.touches[0].clientY);
          drag.id = 'body';
        }, { passive: true });
        sheetBodyEl.addEventListener('touchmove', function (ev) {
          if (!bodyTouch || !drag || drag.id !== 'body' || !ev.touches || !ev.touches.length) return;
          var y = ev.touches[0].clientY;
          if (!drag.active) {
            var dy0 = y - drag.y0;
            if (Math.abs(dy0) < 8) return;
            var snaps0 = snapTargets();
            var downAtTop = dy0 > 0 && sheetBodyEl.scrollTop <= 0;
            var upToExpand = dy0 < 0 && snaps0.cur < snaps0.list.length - 1;
            if (!downAtTop && !upToExpand) { drag = null; bodyTouch = false; return; }
          }
          if (moveDrag(y) && ev.cancelable) ev.preventDefault();
        }, { passive: false });
        var endBody = function (cancel) {
          if (bodyTouch && drag && drag.id === 'body') finishDrag(cancel);
          bodyTouch = false;
        };
        sheetBodyEl.addEventListener('touchend', function () { endBody(false); });
        sheetBodyEl.addEventListener('touchcancel', function () { endBody(true); });
      }
      sheetHeadEl.addEventListener('click', function () {
        if (Date.now() - (state.dragEndAt || 0) < 400) return;
        if (state.selectedId) {
          state.selectedExpanded = !state.selectedExpanded;
        } else {
          state.sheetState = state.sheetState === 'collapsed' ? 'half' : (state.sheetState === 'half' ? 'full' : 'collapsed');
        }
        renderUI();
      });
    }

    state.docClickHandler = function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-zv2-inv-close')) {
        state.invSel = null;
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-back')) {
        state.selectedId = null;
        state.selectedExpanded = false;
        state.sheetState = 'half';
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-pl-toggle') && plistEl) {
        plistEl.setAttribute('data-open', plistEl.getAttribute('data-open') === '1' ? '0' : '1');
        return;
      }
      var selId = t.getAttribute('data-zv2-select-place');
      if (selId) { selectPlace(selId); return; }
      if (t.hasAttribute('data-zv2-zero-toggle')) {
        state.showZeroRows = !state.showZeroRows;
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-refine-toggle')) {
        state.refineOpen = !state.refineOpen;
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-kind')) {
        state.placeKindFilter = t.getAttribute('data-zv2-kind') || '';
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-only-recorded')) {
        state.onlyRecordedFilter = !state.onlyRecordedFilter;
        renderUI();
        return;
      }
      if (t.hasAttribute('data-zv2-nearest-recorded') && state.nearestRecorded) {
        if (state.map) state.map.easeTo({ center: [state.nearestRecorded.lng, state.nearestRecorded.lat], zoom: 14 });
        selectPlace(state.nearestRecorded.placeId);
        return;
      }
      if (t.hasAttribute('data-taxon')) {
        var next = t.getAttribute('data-taxon') || '';
        state.taxonGroup = next;
        if (next === '') state.placeCategory = '';
        state.invSel = null;
        state.invSpecies = '';
        syncChipUi();
        fetchPlaces();
        fetchInvCells();
        return;
      }
      if (t.hasAttribute('data-place-category')) {
        var nextCat = t.getAttribute('data-place-category') || '';
        state.placeCategory = state.placeCategory === nextCat ? '' : nextCat;
        state.selectedId = null;
        state.selectedExpanded = false;
        syncChipUi();
        renderUI();
      }
    };
    document.addEventListener('click', state.docClickHandler);

    function renderSearchDrop() {
      if (!sdropEl || !searchM) return;
      var q = (state.searchQuery || '').trim();
      if (isDesktop() || !q || document.activeElement !== searchM) { sdropEl.hidden = true; return; }
      var ref = state.userCenter || (state.map ? state.map.getCenter() : { lat: CFG.defaultCenter[1], lng: CFG.defaultCenter[0] });
      var rows = filteredPlaces().map(function (p) { return { p: p, d: distMeters(ref.lat, ref.lng, p.lat, p.lng) }; });
      rows.sort(function (a, b) { return a.d - b.d; });
      rows = rows.slice(0, 8);
      sdropEl.innerHTML = rows.length === 0
        ? '<div class="zv2-sdrop-empty">' + t('見つかりません', 'No matches') + '</div>'
        : rows.map(function (r) {
            return '<button type="button" class="zv2-sdrop-row" role="option" data-zv2-drop-place="' + esc(r.p.placeId) + '"><b>' + esc(r.p.name) + '</b><span>' + esc(kindLabel(r.p.placeKind)) + ' ・ ' + fmtDist(r.d) + '</span></button>';
          }).join('');
      sdropEl.hidden = false;
      var vv = window.visualViewport;
      var vh = vv ? vv.height : window.innerHeight;
      var vt = vv ? vv.offsetTop : 0;
      var top = sdropEl.getBoundingClientRect().top;
      sdropEl.style.maxHeight = Math.max(96, Math.floor(vh + vt - top - 8)) + 'px';
    }
    state.renderSearchDrop = renderSearchDrop;
    if (sdropEl) {
      sdropEl.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      sdropEl.addEventListener('touchstart', function () { state.dropTouchAt = Date.now(); }, { passive: true });
      sdropEl.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-zv2-drop-place]') : null;
        if (!b) return;
        ev.stopPropagation();
        var id = b.getAttribute('data-zv2-drop-place');
        var pl = state.places.find(function (p) { return p.placeId === id; });
        if (searchM) searchM.blur();
        sdropEl.hidden = true;
        selectPlace(id);
        if (pl && state.map) state.map.easeTo({ center: [pl.lng, pl.lat], zoom: Math.max(state.map.getZoom(), 15) });
      });
    }
    function flyToSearchHit() {
      if (!state.map) return;
      var ref = state.userCenter || state.map.getCenter();
      var hits = filteredPlaces().filter(function (p) { return typeof p.lat === 'number' && typeof p.lng === 'number'; })
        .map(function (p) { return { p: p, d: distMeters(ref.lat, ref.lng, p.lat, p.lng) }; });
      if (hits.length === 0) return;
      hits.sort(function (a, b) { return a.d - b.d; });
      var top = hits[0].p;
      if (hits.length === 1) selectPlace(top.placeId);
      state.map.easeTo({ center: [top.lng, top.lat], zoom: Math.max(state.map.getZoom(), 15) });
    }
    if (searchPc) {
      searchPc.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        flyToSearchHit();
      });
    }
    if (searchM) {
      searchM.addEventListener('focus', renderSearchDrop);
      searchM.addEventListener('blur', function () {
        clearTimeout(state.blurTimer);
        state.blurTimer = setTimeout(function () { if (!state.disposed && document.activeElement !== searchM && sdropEl) sdropEl.hidden = true; }, 0);
      });
      searchM.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        searchM.blur();
        if (sdropEl) sdropEl.hidden = true;
        state.selectedId = null;
        state.selectedExpanded = false;
        state.sheetState = 'half';
        renderUI();
        flyToSearchHit();
      });
      state.vpResizeHandler = renderSearchDrop;
      if (window.visualViewport) window.visualViewport.addEventListener('resize', state.vpResizeHandler);
    }

    function onSearch(val) {
      state.searchQuery = val;
      renderSearchDrop();
      if (searchM && searchM.value !== val) searchM.value = val;
      if (searchPc && searchPc.value !== val) searchPc.value = val;
      clearTimeout(state.moveTimer);
      state.moveTimer = setTimeout(fetchPlaces, 250);
    }
    if (searchM) searchM.addEventListener('input', function () { onSearch(searchM.value); });
    if (searchPc) searchPc.addEventListener('input', function () { onSearch(searchPc.value); });

    if (zoomInBtn) zoomInBtn.addEventListener('click', function () { if (state.map) state.map.zoomIn(); });
    if (zoomOutBtn) zoomOutBtn.addEventListener('click', function () { if (state.map) state.map.zoomOut(); });
    if (geoBtn) {
      geoBtn.addEventListener('click', function () {
        if (!navigator.geolocation) return;
        navigator.geolocation.getCurrentPosition(function (pos) {
          state.userCenter = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          if (state.map) state.map.easeTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14 });
        });
      });
    }
  }

  var GEO_KEY = 'zv2-last-fix';
  function readStoredFix() {
    try {
      var o = JSON.parse(window.localStorage.getItem(GEO_KEY) || 'null');
      if (!o || !isFinite(o.lat) || !isFinite(o.lng) || !o.t || Date.now() - o.t > 86400000) return null;
      return o;
    } catch (_) { return null; }
  }
  function storeFix(lat, lng) {
    try { window.localStorage.setItem(GEO_KEY, JSON.stringify({ lat: lat, lng: lng, t: Date.now() })); } catch (_) {}
  }
  function distMeters(aLat, aLng, bLat, bLng) {
    var dy = (aLat - bLat) * 111320;
    var dx = (aLng - bLng) * 111320 * Math.cos(aLat * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  }

  ${MONITORING_GUIDE_CLIENT_JS}

  var MZ = { sites: [], show: { range: false, points: false }, sel: null, loaded: false, autoSiteId: null, lastPlaces: null };

  function mzData() {
    var range = [], pts = [];
    MZ.sites.forEach(function (s) {
      if (s.boundary) range.push({ type: 'Feature', geometry: s.boundary, properties: { siteId: s.siteId } });
      (s.points || []).forEach(function (p) {
        pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { siteId: s.siteId, pid: p.id, seq: String(p.seq), sel: MZ.sel && MZ.sel.id === p.id ? 1 : 0 } });
      });
    });
    return { range: range, pts: pts };
  }

  function mzSync() {
    var m = state.map;
    if (!m || typeof m.getSource !== 'function' || MZ.sites.length === 0) return;
    var d = mzData();
    var set = function (id, feats) { var src = m.getSource(id); if (src) src.setData({ type: 'FeatureCollection', features: feats }); };
    set('zv2-mz-range', MZ.show.range ? d.range : []);
    set('zv2-mz-pts', MZ.show.points ? d.pts : []);
    ['zv2-mz-pt-hit', 'zv2-mz-pt', 'zv2-mz-pt-num'].forEach(function (id) { try { if (m.getLayer(id)) m.moveLayer(id); } catch (_) {} });
  }

  function mzAddLayers() {
    var m = state.map;
    if (!m || m.getSource('zv2-mz-range')) return;
    var empty = { type: 'FeatureCollection', features: [] };
    m.addSource('zv2-mz-range', { type: 'geojson', data: empty });
    m.addSource('zv2-mz-pts', { type: 'geojson', data: empty });
    m.addLayer({ id: 'zv2-mz-range-fill', type: 'fill', source: 'zv2-mz-range', paint: { 'fill-color': '#245C3A', 'fill-opacity': 0.14 } });
    m.addLayer({ id: 'zv2-mz-range-line', type: 'line', source: 'zv2-mz-range', paint: { 'line-color': '#245C3A', 'line-width': 2.5 } });
    m.addLayer({ id: 'zv2-mz-pt-hit', type: 'circle', source: 'zv2-mz-pts', paint: { 'circle-radius': 24, 'circle-opacity': 0.001 } });
    m.addLayer({ id: 'zv2-mz-pt', type: 'circle', source: 'zv2-mz-pts', paint: { 'circle-color': ['case', ['==', ['get', 'sel'], 1], '#0B2A1E', '#143F2E'], 'circle-radius': ['case', ['==', ['get', 'sel'], 1], 17, 14], 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff' } });
    m.addLayer({ id: 'zv2-mz-pt-num', type: 'symbol', source: 'zv2-mz-pts', layout: { 'text-field': ['get', 'seq'], 'text-size': 14, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#ffffff' } });
    m.on('click', 'zv2-mz-pt-hit', function (ev) {
      var f = ev.features && ev.features[0];
      if (!f || !f.properties) return;
      mzSelect(f.properties.siteId, f.properties.pid);
    });
  }

  function mzChipsHtml() {
    var items = [['range', t('範囲', 'Range')], ['points', t('重なりポイント', 'Spots')]];
    return items.map(function (it) {
      return '<button type="button" class="zv2-fchip' + (MZ.show[it[0]] ? ' on' : '') + '" data-zv2-mz="' + it[0] + '" aria-pressed="' + (MZ.show[it[0]] ? 'true' : 'false') + '" style="white-space:nowrap">' + it[1] + '</button>';
    }).join('');
  }

  function mzVisibleSite() {
    var m = state.map;
    if (!m || typeof m.getBounds !== 'function') return null;
    var b = m.getBounds();
    var w = b.getWest(), e = b.getEast(), so = b.getSouth(), n = b.getNorth();
    var inBox = function (lng, lat) { return lng >= w && lng <= e && lat >= so && lat <= n; };
    for (var i = 0; i < MZ.sites.length; i++) {
      var s = MZ.sites[i];
      var hit = (s.points || []).some(function (p) { return inBox(p.lng, p.lat); });
      if (!hit && s.boundary) {
        var rings = s.boundary.type === 'Polygon' ? [s.boundary.coordinates] : (s.boundary.coordinates || []);
        var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        rings.forEach(function (poly) { (poly[0] || []).forEach(function (c) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }); });
        hit = x0 <= e && x1 >= w && y0 <= n && y1 >= so;
      }
      if (hit) return s;
    }
    return null;
  }

  function mzRenderChips() {
    var el = document.getElementById('zv2-mz-chips');
    if (!el) return;
    var cm = document.getElementById('zv2-chips-m');
    var mob = !!(window.matchMedia && window.matchMedia('(max-width:767px)').matches) && !!cm;
    if (cm) cm.querySelectorAll('.zv2-mzin').forEach(function (n) { n.remove(); });
    var vis = mzVisibleSite();
    el.classList.toggle('zv2-mz-merged', mob);
    el.hidden = !vis;
    if (!vis) { el.innerHTML = ''; return; }
    var rcN = typeof vis.recordCount === 'number' ? vis.recordCount : 0;
    var rcTxt = rcN > 0 ? (EN ? ' · ' + rcN + (vis.recordsCapped ? '+' : '') + ' records' : '・記録' + rcN + (vis.recordsCapped ? '件以上' : '件')) : '';
    var host = mob ? cm : el;
    if (mob) {
      el.innerHTML = '';
      var wrap = document.createElement('span');
      wrap.className = 'zv2-mzin';
      wrap.style.display = 'contents';
      wrap.innerHTML = '<span class="zv2-chips-div" aria-hidden="true"></span>' + mzChipsHtml();
      cm.appendChild(wrap);
      host = wrap;
    } else {
      el.innerHTML = '<span class="zv2-mz-site">' + esc((vis.label || vis.name || '') + rcTxt) + '</span>' + mzChipsHtml();
    }
    host.querySelectorAll('[data-zv2-mz]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-zv2-mz');
        MZ.show[k] = !MZ.show[k];
        if (k === 'points' && !MZ.show.points) mzClose();
        mzRenderChips();
        mzSync();
        syncBoundaryLayer();
      });
    });
  }

  function mzMaybeAutoShow() {
    var selId = state.selectedId || '';
    if (!selId) { MZ.autoSiteId = null; return; }
    var site = null;
    for (var i = 0; i < MZ.sites.length; i++) if (MZ.sites[i].siteId === selId) { site = MZ.sites[i]; break; }
    if (!site) { MZ.autoSiteId = null; return; }
    if (MZ.autoSiteId === site.siteId) return;
    MZ.autoSiteId = site.siteId;
    MZ.show.range = true;
    MZ.show.points = true;
    mzRenderChips();
    mzSync();
    syncBoundaryLayer();
  }

  function mzFindPoint(siteId, pid) {
    for (var i = 0; i < MZ.sites.length; i++) {
      if (MZ.sites[i].siteId !== siteId) continue;
      var ps = MZ.sites[i].points || [];
      for (var j = 0; j < ps.length; j++) if (ps[j].id === pid) return { site: MZ.sites[i], point: ps[j] };
    }
    return null;
  }

  function mzClose() {
    MZG.stop();
    MZ.sel = null;
    var card = document.getElementById('zv2-mz-card');
    if (card) { card.hidden = true; card.innerHTML = ''; }
    mzSync();
  }

  function mzSelect(siteId, pid) {
    var hit = mzFindPoint(siteId, pid);
    if (!hit) return;
    MZG.stop();
    MZ.sel = { id: hit.point.id, siteId: siteId, lat: hit.point.lat, lng: hit.point.lng };
    var card = document.getElementById('zv2-mz-card');
    if (!card) return;
    card.hidden = false;
    card.innerHTML = '<div class="zv2-mz-t"><span class="zv2-mz-n">' + esc(hit.point.seq) + '</span><h2 class="zv2-mz-h">' + esc(hit.point.label) + '</h2><div class="zv2-mz-d" id="zv2-mz-dist"></div></div>'
      + '<p class="zv2-mz-p" id="zv2-mz-msg">' + t('見本の写真に重ねて撮れる場所です。', 'A spot you can shoot again over the sample photo.') + '</p>'
      + '<div class="zv2-mz-acts"><button type="button" class="zv2-mz-go" id="zv2-mz-go">' + t('ここへ行く（誘導をはじめる）', 'Guide me here') + '</button>'
      + '<a class="zv2-mz-sub" href="' + esc(LP + '/sites/' + encodeURIComponent(siteId)) + '">' + t('サイト', 'Site') + '</a></div>';
    document.getElementById('zv2-mz-go').addEventListener('click', function () { mzGuide(); });
    if (state.map && typeof state.map.easeTo === 'function') state.map.easeTo({ center: [hit.point.lng, hit.point.lat], zoom: Math.max(state.map.getZoom(), 16) });
    mzSync();
  }

  function mzGuide() {
    var sel = MZ.sel;
    if (!sel) return;
    var go = document.getElementById('zv2-mz-go');
    var asked = MZG.askCompass();
    if (go) go.textContent = t('誘導中…', 'Guiding…');
    var distEl = document.getElementById('zv2-mz-dist');
    var msgEl = document.getElementById('zv2-mz-msg');
    asked.then(function () {}, function () {});
    MZG.start(sel.lat, sel.lng, function (g) {
      if (!MZ.sel || MZ.sel.id !== sel.id) return;
      if (distEl) distEl.innerHTML = esc(g.text) + '<small>' + (g.arrived ? t('到着', 'Arrived') : t('あと', 'About ') + g.minutes + t('分', ' min')) + '</small>';
      if (!msgEl) return;
      if (g.arrived) { msgEl.textContent = t('着きました。見本に重ねて撮れます。', 'You are here. You can shoot now.'); return; }
      var arrow = g.compass && g.relDeg !== null ? '<svg class="zv2-mz-arrow" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(' + Math.round(g.relDeg) + 'deg)"><path d="M12 3l6 15-6-3-6 3z" fill="#143F2E"/></svg>' : '';
      msgEl.innerHTML = arrow + (g.compass ? (EN ? 'Follow the arrow: ' : esc(g.dir) + 'の方向に ') + g.text : t('向きが分からないので、距離だけ表示しています。近づくと数字が小さくなります。', 'Direction is unavailable. Distance only: it shrinks as you get closer.'));
    });
  }

  function fetchMonitoringSites() {
    if (!CFG.monitoringMapApi || MZ.loaded) return;
    MZ.loaded = true;
    fetch(CFG.monitoringMapApi, { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.sites) || d.sites.length === 0) return;
        MZ.sites = d.sites;
        mzAddLayers();
        mzRenderChips();
        mzSync();
        syncBoundaryLayer();
        mzMaybeAutoShow();
      })
      .catch(function () {});
  }

  function initMap() {
    if (state.disposed || !window.maplibregl) return;
    var sp = new URLSearchParams(window.location.search);
    var qLat = parseFloat(sp.get('lat') || '');
    var qLng = parseFloat(sp.get('lng') || '');
    var qZoom = parseFloat(sp.get('z') || '');
    var hasUrlCenter = isFinite(qLat) && isFinite(qLng) && Math.abs(qLat) <= 90 && Math.abs(qLng) <= 180;
    var zoomParam = isFinite(qZoom) && qZoom >= 0 && qZoom <= 22 ? qZoom : null;
    var created = false;
    function build(center, zoom) {
      if (state.disposed || created) return;
      created = true;
      if (locatingEl) locatingEl.hidden = true;
      createMap(center, zoom);
    }
    if (hasUrlCenter) {
      build([qLng, qLat], zoomParam !== null ? zoomParam : CFG.defaultZoom);
      return;
    }
    function applyFix(pos) {
      if (state.disposed) return;
      var lat = pos.coords.latitude;
      var lng = pos.coords.longitude;
      if (!isFinite(lat) || !isFinite(lng)) return;
      storeFix(lat, lng);
      state.userCenter = { lat: lat, lng: lng };
      if (!created) {
        build([lng, lat], zoomParam !== null ? zoomParam : 15);
        return;
      }
      var m = state.map;
      if (!m || state.userMoved) return;
      var c = m.getCenter();
      if (distMeters(c.lat, c.lng, lat, lng) > 150) m.jumpTo({ center: [lng, lat] });
    }
    var stored = readStoredFix();
    if (stored) {
      state.userCenter = { lat: stored.lat, lng: stored.lng };
      build([stored.lng, stored.lat], zoomParam !== null ? zoomParam : 15);
    } else if (navigator.geolocation) {
      if (locatingEl) locatingEl.hidden = false;
      state.geoBuildTimer = setTimeout(function () { build(CFG.defaultCenter, zoomParam !== null ? zoomParam : CFG.defaultZoom); }, 1500);
    } else {
      build(CFG.defaultCenter, zoomParam !== null ? zoomParam : CFG.defaultZoom);
    }
    if (navigator.geolocation) {
      var onErr = function () { if (!state.disposed && !created) build(CFG.defaultCenter, zoomParam !== null ? zoomParam : CFG.defaultZoom); };
      navigator.geolocation.getCurrentPosition(applyFix, onErr, { enableHighAccuracy: false, maximumAge: 60000, timeout: 4000 });
      try {
        var wid = navigator.geolocation.watchPosition(function (pos) {
          navigator.geolocation.clearWatch(wid);
          state.geoWatchId = null;
          applyFix(pos);
        }, function () {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 });
        state.geoWatchId = wid;
        state.geoWatchTimer = setTimeout(function () {
          navigator.geolocation.clearWatch(wid);
          if (state.geoWatchId === wid) state.geoWatchId = null;
        }, 9000);
      } catch (_) {}
    }
  }

  function applyJapaneseMapLabels(targetMap) {
    if (!targetMap || typeof targetMap.getStyle !== 'function' || typeof targetMap.setLayoutProperty !== 'function') return;
    var style = targetMap.getStyle();
    var layers = style && Array.isArray(style.layers) ? style.layers : [];
    for (var i = 0; i < layers.length; i++) {
      var layer = layers[i];
      if (!layer || !layer.id || layer.id.indexOf('zv2-') === 0) continue;
      if (layer.type !== 'symbol') continue;
      if (!layer.layout || !layer.layout['text-field']) continue;
      try {
        targetMap.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:ja'], ['get', 'name']]);
      } catch (_) {}
    }
  }

  function createMap(startCenter, startZoom) {
    var map = new window.maplibregl.Map({
      container: 'zv2-map-canvas',
      style: CFG.styleUrl,
      center: startCenter,
      zoom: startZoom,
      attributionControl: false
    });
    state.map = map;
    map.on('dragstart', function () { state.userMoved = true; });
    map.on('load', function () {
      applyJapaneseMapLabels(map);
      try {
        var cv = document.createElement('canvas');
        cv.width = 58; cv.height = 34;
        var ctx = cv.getContext && cv.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#2E6B4C';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') { ctx.roundRect(2, 2, 54, 30, 12); } else { ctx.rect(2, 2, 54, 30); }
          ctx.fill();
          ctx.stroke();
          var imgData = ctx.getImageData(0, 0, 58, 34);
          if (imgData && typeof map.addImage === 'function') map.addImage('zv2-cluster-badge', imgData);
        }
      } catch (_) {}
      map.addSource('zv2-recorded', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 48
      });
      map.addSource('zv2-zero', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        cluster: false
      });
      map.addSource('zv2-area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'zv2-area-fill', type: 'fill', source: 'zv2-area', paint: { 'fill-color': '#143f2e', 'fill-opacity': 0.06 } });
      map.addLayer({ id: 'zv2-area-line', type: 'line', source: 'zv2-area', paint: { 'line-color': '#143f2e', 'line-width': 1.5 } });
      map.addSource('zv2-bnd', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'zv2-bnd-fill', type: 'fill', source: 'zv2-bnd', paint: { 'fill-color': '#143f2e', 'fill-opacity': 0.08 } });
      map.addLayer({ id: 'zv2-bnd-line', type: 'line', source: 'zv2-bnd', paint: { 'line-color': '#143f2e', 'line-width': 2 } });
      map.addSource('zv2-inv', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'zv2-inv-fill', type: 'fill', source: 'zv2-inv', paint: { 'fill-color': '#C9731A', 'fill-opacity': 0.3, 'fill-opacity-transition': { duration: 240 } } });
      map.addLayer({ id: 'zv2-inv-line', type: 'line', source: 'zv2-inv', paint: { 'line-color': '#8A4B00', 'line-width': 1.5 } });
      map.addLayer({ id: 'zv2-inv-sel', type: 'line', source: 'zv2-inv', filter: ['==', ['get', 'cellId'], ''], paint: { 'line-color': '#8A4B00', 'line-width': 4 } });
      map.addLayer({ id: 'zv2-inv-label', type: 'symbol', source: 'zv2-inv', layout: { 'text-field': ['get', 'label'], 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#6B3A00', 'text-halo-color': '#ffffff', 'text-halo-width': 2 } });
      map.addLayer({
        id: 'zv2-clusters',
        type: 'symbol',
        source: 'zv2-recorded',
        filter: ['has', 'point_count'],
        layout: {
          'icon-image': 'zv2-cluster-badge',
          'icon-allow-overlap': true,
          'text-field': ['concat', ['to-string', ['get', 'point_count']], EN ? '' : 'か所'],
          'text-size': 13,
          'text-allow-overlap': true
        },
        paint: { 'text-color': '#ffffff' }
      });
      map.addLayer({
        id: 'zv2-rec-pin',
        type: 'circle',
        source: 'zv2-recorded',
        filter: ['!', ['has', 'point_count']],
        paint: { 'circle-color': '#143F2E', 'circle-radius': 17, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' }
      });
      map.addLayer({
        id: 'zv2-rec-count',
        type: 'symbol',
        source: 'zv2-recorded',
        filter: ['!', ['has', 'point_count']],
        layout: { 'text-field': ['to-string', ['get', 'recordCount']], 'text-size': 13, 'text-allow-overlap': true },
        paint: { 'text-color': '#ffffff' }
      });
      map.addLayer({
        id: 'zv2-rec-label',
        type: 'symbol',
        source: 'zv2-recorded',
        filter: ['!', ['has', 'point_count']],
        layout: { 'text-field': ['get', 'name'], 'text-size': 13, 'text-offset': [0, 1.8], 'symbol-sort-key': ['get', 'sortKey'], 'text-allow-overlap': false },
        paint: { 'text-color': '#17211B', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
      });
      map.addLayer({
        id: 'zv2-zero-hit',
        type: 'circle',
        source: 'zv2-zero',
        paint: { 'circle-radius': 22, 'circle-opacity': 0.001 }
      });
      map.addLayer({
        id: 'zv2-zero-dot',
        type: 'circle',
        source: 'zv2-zero',
        minzoom: 12,
        paint: { 'circle-color': '#ffffff', 'circle-radius': 6, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#9DB4A6' }
      });
      if (CFG.placeTab) {
        map.addSource('zv2-near', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({
          id: 'zv2-near-label',
          type: 'symbol',
          source: 'zv2-near',
          layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.9], 'text-anchor': 'top', 'symbol-sort-key': ['get', 'sortKey'], 'text-allow-overlap': false, 'text-optional': true },
          paint: { 'text-color': '#17211B', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
        });
        map.addLayer({
          id: 'zv2-zero-label',
          type: 'symbol',
          source: 'zv2-zero',
          minzoom: 14,
          layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-allow-overlap': false, 'text-optional': true },
          paint: { 'text-color': '#55615A', 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
        });
      }
      map.addLayer({
        id: 'zv2-zero-sel',
        type: 'circle',
        source: 'zv2-zero',
        filter: ['==', ['get', 'placeId'], ''],
        paint: { 'circle-color': '#ffffff', 'circle-radius': 9, 'circle-stroke-width': 3.5, 'circle-stroke-color': '#143F2E' }
      });
      map.addLayer({
        id: 'zv2-sel-label',
        type: 'symbol',
        source: 'zv2-zero',
        filter: ['==', ['get', 'placeId'], ''],
        layout: { 'text-field': ['get', 'name'], 'text-size': 13, 'text-offset': [0, 1.4], 'text-allow-overlap': true }
      });
      map.on('click', function (e) {
        var rad = 24;
        var fs = map.queryRenderedFeatures([[e.point.x - rad, e.point.y - rad], [e.point.x + rad, e.point.y + rad]], { layers: ['zv2-clusters', 'zv2-rec-pin', 'zv2-rec-label', 'zv2-zero-hit', 'zv2-zero-label'] });
        var best = null;
        var bestD = Infinity;
        fs.forEach(function (f) {
          var c = f.geometry && f.geometry.coordinates;
          if (!c) return;
          var pp = map.project(c);
          var d = Math.hypot(pp.x - e.point.x, pp.y - e.point.y);
          var w = f.layer.id === 'zv2-zero-hit' ? d + 6 : d;
          if (w < bestD) { bestD = w; best = f; }
        });
        if (!best || !best.properties) {
          if (invActive()) {
            var invHits = map.queryRenderedFeatures(e.point, { layers: ['zv2-inv-fill'] });
            if (invHits.length > 0 && invHits[0].properties && invHits[0].properties.cellId) selectInvCell(invHits[0].properties.cellId);
          }
          return;
        }
        if (best.layer.id === 'zv2-clusters') {
          var cid = best.properties.cluster_id;
          var src = map.getSource('zv2-recorded');
          if (cid == null || !src || typeof src.getClusterExpansionZoom !== 'function') return;
          src.getClusterExpansionZoom(cid, function (err, zoom) {
            if (err) return;
            map.easeTo({ center: best.geometry.coordinates, zoom: zoom });
          });
          return;
        }
        if (best.properties.placeId) { window.location.href = placeHref(best.properties.placeId); }
      });
      fetchPlaces();
      fetchInvCells();
      fetchAreaPolygons();
      fetchMonitoringSites();
    });
    map.on('moveend', function () {
      mzRenderChips();
      clearTimeout(state.areaTimer);
      state.areaTimer = setTimeout(fetchAreaPolygons, 300);
      clearTimeout(state.moveTimer);
      state.moveTimer = setTimeout(function () {
        var c = map.getCenter();
        var k = c.lat.toFixed(4) + ',' + c.lng.toFixed(4) + '|' + state.taxonGroup + '|' + state.searchQuery;
        if (k === state.lastMoveFetchKey) return;
        state.lastMoveFetchKey = k;
        fetchPlaces();
      }, 300);
    });
  }

  if (CFG.invasiveCellsApi) {
    var initParams = new URLSearchParams(window.location.search);
    if (initParams.get('taxon_group') === 'invasive') {
      state.taxonGroup = 'invasive';
      var initSp = initParams.get('species') || '';
      state.invSpecies = /^[a-z-]{3,60}$/.test(initSp) ? initSp : '';
      syncChipUi();
    }
  }

  function disposeMap() {
    if (state.disposed) return true;
    state.disposed = true;
    state.fetchSeq += 1;
    state.invSeq += 1;
    clearTimeout(state.moveTimer);
    clearTimeout(state.areaTimer);
    clearTimeout(state.blurTimer);
    clearTimeout(state.geoBuildTimer);
    clearTimeout(state.geoWatchTimer);
    state.moveTimer = null;
    state.areaTimer = null;
    state.blurTimer = null;
    state.geoBuildTimer = null;
    state.geoWatchTimer = null;
    if (state.geoWatchId !== null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(state.geoWatchId); } catch (_) {}
      state.geoWatchId = null;
    }
    var ok = true;
    try { if (typeof MZG !== 'undefined' && MZG && typeof MZG.stop === 'function') MZG.stop(); } catch (_) { ok = false; }
    if (state.lazyObserver && typeof state.lazyObserver.disconnect === 'function') {
      try { state.lazyObserver.disconnect(); } catch (_) {}
      state.lazyObserver = null;
    }
    if (state.docClickHandler) {
      document.removeEventListener('click', state.docClickHandler);
      state.docClickHandler = null;
    }
    if (state.vpResizeHandler && window.visualViewport) {
      window.visualViewport.removeEventListener('resize', state.vpResizeHandler);
      state.vpResizeHandler = null;
    }
    if (state.selectedMarker) {
      try { state.selectedMarker.remove(); } catch (_) { ok = false; }
      state.selectedMarker = null;
    }
    if (state.map) {
      try { state.map.remove(); } catch (_) { ok = false; }
      state.map = null;
    }
    return ok;
  }

  window.__zkNavCleanups = Array.isArray(window.__zkNavCleanups) ? window.__zkNavCleanups : [];
  window.__zkNavCleanups.push(disposeMap);

  bindUiEvents();
  if (window.maplibregl) {
    initMap();
  } else {
    var sc = document.createElement('script');
    sc.src = CFG.maplibreJs;
    sc.async = true;
    sc.onload = initMap;
    document.head.appendChild(sc);
  }
})();
</script>
${options.navRouterHtml ?? ""}
</body>
</html>`;
}
