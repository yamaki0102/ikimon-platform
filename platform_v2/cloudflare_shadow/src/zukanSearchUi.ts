import { publicReadmodelGateSql, publicMediaNotWithheldSql } from "./publicSafetyGate";

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
const ICON_SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';
const ICON_MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
export const SEARCH_ICON_CALENDAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></svg>';
const ICON_CHEV = '<svg class="zs-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

export const ZUKAN_SEARCH_CSS = `
.zs{display:grid;gap:16px;min-width:0;max-width:720px;margin:0 auto;color:#17211b}
.zs svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.zs-head{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;min-height:56px}
.zs-head h1{margin:0;text-align:center;font-size:1.25rem;line-height:1.4}
.zs-back,.zs-back:visited{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;color:#17211b}
.zs-bar{display:flex;align-items:center;gap:10px;min-height:52px;padding:0 8px 0 16px;border-radius:999px;border:1px solid #dde2dc;background:#f7f7f3;box-shadow:0 1px 4px rgba(20,30,24,.08)}
.zs-bar input{flex:1;min-width:0;border:0;background:transparent;font:inherit;font-size:1.0625rem;color:#17211b;min-height:48px;outline:none}
.zs-bar:focus-within{outline:3px solid #143F2E;outline-offset:2px}
.zs-mic{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:#143F2E;cursor:pointer}
.zs-h2{margin:8px 0 0;font-size:1.25rem;line-height:1.4}
.zs-chips{display:flex;flex-wrap:wrap;gap:10px}
.zs-chip,.zs-chip:visited{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid #dde2dc;border-radius:999px;background:#fff;color:#17211b;font-weight:700;text-decoration:none}
.zs-chip.is-active,.zs-chip.is-active:visited{background:#143F2E;border-color:#143F2E;color:#fff}
.zs-tabs{flex-wrap:nowrap;overflow-x:auto;gap:8px;scrollbar-width:none}.zs-tabs .zs-chip{padding:0 16px;white-space:nowrap}
.zs-list{margin:0;padding:0;list-style:none;display:grid}
.zs-row,.zs-row:visited{display:flex;align-items:center;gap:14px;min-height:84px;padding:12px 0;border-bottom:1px solid #dde2dc;color:#17211b;text-decoration:none}
.zs-thumb{flex:none;width:64px;height:64px;border-radius:14px;overflow:hidden;background:#e8f0ea;display:grid;place-items:center}.zs-thumb img{display:block;width:100%;height:100%;object-fit:cover}.zs-nothumb-text{font-size:12px;color:#55615a;line-height:1.2}
.zs-body{flex:1;min-width:0}.zs-body strong{display:block;font-size:1.0625rem;line-height:1.4;overflow-wrap:anywhere}.zs-body small{display:block;margin-top:2px;font-size:.9375rem;color:#55615a;overflow-wrap:anywhere}
.zs-badge{flex:none;padding:6px 14px;border-radius:999px;background:#f1f3ee;color:#3d4a42;font-weight:700;font-size:.9375rem}
.zs-chev{width:20px!important;height:20px!important;color:#8a948d}
mark{background:#f6d90f;color:inherit;border-radius:3px;padding:0 1px}
.zs-count{margin:0;color:#55615a}
.zs-empty{display:grid;justify-items:center;gap:10px;text-align:center;padding:24px 0 8px}
.zs-empty-icon{display:grid;place-items:center;width:112px;height:112px;border-radius:50%;background:#edf2ee;color:#143F2E}.zs-empty-icon svg{width:44px;height:44px}
.zs-empty h2{margin:6px 0 0;font-size:1.25rem}.zs-empty p{margin:0;color:#55615a}
.zs-btn,.zs-btn:visited{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:52px;padding:10px 18px;border:1.5px solid #143F2E;border-radius:16px;background:#fff;color:#143F2E;font:inherit;font-weight:700;text-decoration:none}
.zs-seasons{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.zs-season,.zs-season:visited{display:grid;gap:2px;justify-items:center;padding:12px 6px;border:1px solid #dde2dc;border-radius:16px;background:#fff;color:#17211b;text-decoration:none}
.zs-season span{font-size:.8125rem;color:#55615a}
.zs-season.is-active,.zs-season.is-active:visited{background:#143F2E;border-color:#143F2E;color:#fff}.zs-season.is-active span{color:rgba(255,255,255,.85)}
.zs :focus-visible{outline:3px solid currentColor;outline-offset:3px}
@media(prefers-reduced-motion:reduce){.zs,.zs *{transition:none!important;animation:none!important}}
`;

export function highlightMatch(text: string, query: string): string {
  const q = query.trim();
  if (!q) return esc(text);
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let out = "";
  let from = 0;
  for (let idx = lower.indexOf(needle, from); idx >= 0; idx = lower.indexOf(needle, from)) {
    out += esc(text.slice(from, idx)) + "<mark>" + esc(text.slice(idx, idx + q.length)) + "</mark>";
    from = idx + q.length;
  }
  return out + esc(text.slice(from));
}

export function renderSearchHead(title: string, backHref: string, backLabel: string): string {
  return `<header class="zs-head"><a class="zs-back" href="${esc(backHref)}" aria-label="${esc(backLabel)}">${ICON_BACK}</a><h1>${esc(title)}</h1><span></span></header>`;
}

export function renderSearchBar(options: { action: string; q: string; placeholder: string; label: string; micLabel: string; hidden?: Record<string, string> }): string {
  const hidden = Object.entries(options.hidden ?? {})
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  return `<form class="zs-bar" method="get" action="${esc(options.action)}" role="search">${ICON_SEARCH}<input id="zs-input" type="search" name="q" value="${esc(options.q)}" placeholder="${esc(options.placeholder)}" aria-label="${esc(options.label)}" enterkeyhint="search">${hidden}<button type="button" class="zs-mic" data-search-mic-btn="1" id="zs-mic-btn" aria-label="${esc(options.micLabel)}">${ICON_MIC}</button></form>
<script>(()=>{const b=document.getElementById("zs-mic-btn"),i=document.getElementById("zs-input");if(!b||!i)return;const R=window.SpeechRecognition||window.webkitSpeechRecognition;if(!R){b.hidden=true;return;}b.addEventListener("click",()=>{const r=new R();r.lang=document.documentElement.lang==="en"?"en-US":"ja-JP";r.interimResults=false;r.onresult=(e)=>{const t=e.results&&e.results[0]&&e.results[0][0]?e.results[0][0].transcript:"";if(t){i.value=t;i.form&&i.form.submit();}};try{r.start();}catch{}});})();</script>`;
}

const SEARCH_NO_THUMB_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#143F2E" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" data-zs-nothumb><path d="M12 21s-7-6.2-7-11.5a7 7 0 1 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

export function renderSearchRow(options: { href: string; title: string; meta?: string; badge?: string; thumbUrl?: string | null; titleHtml?: string }): string {
  const thumb = `<span class="zs-thumb" aria-hidden="true"${options.thumbUrl ? "" : " data-zs-nothumb"}>${options.thumbUrl ? `<img src="${esc(options.thumbUrl)}" alt="" loading="lazy" decoding="async">` : `<span class="zs-nothumb-text">写真なし</span>`}</span>`;
  return `<li><a class="zs-row" href="${esc(options.href)}">${thumb}<span class="zs-body"><strong>${options.titleHtml ?? esc(options.title)}</strong>${options.meta ? `<small class="zt-search-meta">${esc(options.meta)}</small>` : ""}</span>${options.badge ? `<span class="zs-badge">${esc(options.badge)}</span>` : ICON_CHEV}</a></li>`;
}

export function renderSearchEmptyIcon(): string {
  return `<span class="zs-empty-icon">${ICON_SEARCH}</span>`;
}

const PUBLIC_MEMBERSHIP = `m.membership_state = 'confirmed' AND m.public_precision = 'place' AND m.removed_at IS NULL AND ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0`;

export const PLACE_SEARCH_SELECT = `SELECT p.place_id AS place_id, p.canonical_name AS name, p.locality_label AS locality_label,
  (SELECT COUNT(*) FROM record_place_memberships m JOIN observations o ON o.observation_id = m.record_id WHERE m.place_id = p.place_id AND ${PUBLIC_MEMBERSHIP}) AS record_count,
  (SELECT a.asset_id FROM record_place_memberships m JOIN observations o ON o.observation_id = m.record_id JOIN asset_ledger a ON a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' AND ${publicMediaNotWithheldSql("a.observation_id")} WHERE m.place_id = p.place_id AND ${PUBLIC_MEMBERSHIP} ORDER BY o.observed_at DESC LIMIT 1) AS thumb_asset_id
  FROM places p`;

export const PLACE_SEARCH_SELECT_WITH_SUMMARY = `SELECT p.place_id AS place_id, p.canonical_name AS name, p.locality_label AS locality_label, p.public_summary AS public_summary,
  (SELECT COUNT(*) FROM record_place_memberships m JOIN observations o ON o.observation_id = m.record_id WHERE m.place_id = p.place_id AND ${PUBLIC_MEMBERSHIP}) AS record_count,
  (SELECT a.asset_id FROM record_place_memberships m JOIN observations o ON o.observation_id = m.record_id JOIN asset_ledger a ON a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' AND ${publicMediaNotWithheldSql("a.observation_id")} WHERE m.place_id = p.place_id AND ${PUBLIC_MEMBERSHIP} ORDER BY o.observed_at DESC LIMIT 1) AS thumb_asset_id
  FROM places p`;

export const RECORD_THUMB_SQL = `(SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' AND ${publicMediaNotWithheldSql("a.observation_id")} LIMIT 1)`;

export type PlaceSearchInfo = { placeId: string; name: string; locality: string | null; summary?: string | null; recordCount: number | null; thumbAssetId: string | null };

type PlaceSearchRaw = { place_id: string; name: string; locality_label?: string | null; public_summary?: string | null; summary?: string | null; record_count?: number | null; thumb_asset_id?: string | null };

export function mapPlaceSearchRow(row: PlaceSearchRaw): PlaceSearchInfo {
  return {
    placeId: row.place_id,
    name: row.name,
    locality: row.locality_label ?? null,
    summary: (row.public_summary ?? row.summary ?? null) as string | null,
    recordCount: typeof row.record_count === "number" ? row.record_count : null,
    thumbAssetId: row.thumb_asset_id ?? null,
  };
}

export const thumbUrlOf = (assetId: string | null | undefined): string | null => (assetId ? `/thumb/400/${encodeURIComponent(assetId)}` : null);

export function formatShortDate(value: string | null | undefined, isEn: boolean): string {
  const time = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return "";
  return new Intl.DateTimeFormat(isEn ? "en" : "ja", { month: isEn ? "short" : "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(time));
}

export function displayRecordName(raw: string, isEn: boolean): string {
  return /^unidentified$/i.test(raw.trim()) ? (isEn ? "Unidentified" : "未同定") : raw;
}


export const EXPLORE_UI_CSS = `
.zk-page{display:grid;gap:0;max-width:720px;margin:0 auto;color:var(--ink)}
.zk-page *{box-sizing:border-box}
.zk-breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:8px 0 0;font-size:13.5px;color:var(--muted)}
.zk-breadcrumb a,.zk-breadcrumb a:visited{color:var(--green);text-decoration:none;font-weight:700;min-height:44px;display:inline-flex;align-items:center}
.zk-crumb-sep{color:var(--control)}
.zk-place-title{margin:8px 0 0;font-size:26px;line-height:1.35;font-weight:800;overflow-wrap:anywhere}
.zk-h{margin:24px 0 2px;font-size:18px;line-height:1.4;font-weight:800}
.zk-sub{margin:2px 0 0;font-size:14.5px;color:var(--muted);line-height:1.7}
.zk-place-row,.zk-place-row:visited,.zk-record-row,.zk-record-row:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:12px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
.zk-thumb{flex:none;width:64px;height:64px;border-radius:12px;overflow:hidden;background:var(--surface-2);display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:12px;text-align:center;line-height:1.35}
.zk-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.zk-thumb-empty{background:var(--surface);border:1px solid var(--line)}
.zk-thumb-protected{background:var(--surface);border:1px solid var(--line);padding:4px;font-size:10.5px}
.zk-row-main{flex:1;min-width:0}
.zk-row-name{display:block;font-size:17px;line-height:1.4;font-weight:800;overflow-wrap:anywhere}
.zk-row-desc{display:block;margin-top:2px;font-size:14px;color:var(--muted);overflow-wrap:anywhere}
.zk-row-title{display:block;font-size:16.5px;line-height:1.45;font-weight:700;overflow-wrap:anywhere}
.zk-row-meta{display:block;margin-top:2px;font-size:14px;color:var(--muted)}
.zk-link,.zk-link:visited{display:inline-flex;align-items:center;min-height:44px;color:var(--link);font-weight:700;font-size:15px;text-decoration:underline}
.zk-see-all{margin-top:4px}
.zk-closing{margin:14px 0 0;font-size:14px;color:var(--muted)}
.zk-zero-note{margin:14px 0 0;padding:12px 14px;border-radius:12px;background:var(--surface);font-size:14.5px;line-height:1.75;color:var(--ink)}
.zk-signup-band{display:grid;gap:12px;margin:26px 0 0;padding:18px;border:1px solid var(--line);border-radius:16px;background:var(--surface);text-align:center}
.zk-band-text{margin:0;font-size:15.5px;font-weight:700}
.zk-btn,.zk-btn:visited{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 18px;border-radius:999px;border:1.5px solid var(--green);background:#fff;color:var(--green);font:inherit;font-weight:800;font-size:15px;text-decoration:none;cursor:pointer;white-space:nowrap}
.zk-btn-primary,.zk-btn-primary:visited{background:var(--green);border-color:var(--green);color:#fff}
.sq-bar{display:flex;gap:8px;margin:16px 0 4px}
.sq-input{flex:1;min-width:0;min-height:48px;border:1.5px solid var(--line);border-radius:8px;padding:0 14px;font:inherit;font-size:16.5px;background:#fff;color:var(--ink)}
.sq-input:focus-visible,.zk-page a:focus-visible,.zk-page button:focus-visible{outline:3px solid var(--green);outline-offset:2px}
.sq-btn{flex:none;min-height:48px;padding:0 20px;border-radius:999px}
.zk-empty-lead{margin:18px 0 0;font-size:16.5px;line-height:1.7}
.zk-empty-note{margin:8px 0 0;font-size:15px;line-height:1.75}
.zk-empty-note.is-muted{color:var(--muted)}
.zk-taxa-link{display:flex;align-items:center;min-height:48px;padding:10px 0;border-bottom:1px solid var(--line);font-size:16px}
@media(min-width:720px){
  .zk-place-title{font-size:30px}
  .zk-h{margin-top:28px;font-size:20px}
  .zk-signup-band{grid-template-columns:1fr auto;text-align:left;align-items:center;padding:20px 24px}
}
@media(prefers-reduced-motion:reduce){.zk-page *{transition:none!important;animation:none!important}}
`;

export const MEDIA_WITHHELD_LABEL_JA = "写真は、種の保護のため公開していません";

export function renderExploreSignupBand(prefix: string, isEn: boolean, authenticated: boolean): string {
  if (authenticated) return "";
  return `<div class="zk-signup-band" data-signup-band="1"><p class="zk-band-text">${isEn ? "You need an account to save records" : "記録を残すには、アカウントが必要です"}</p><a class="zk-btn zk-btn-primary" href="${esc(prefix)}/register">${isEn ? "Create an account" : "アカウントを作る"}</a></div>`;
}

export function renderExploreThumb(thumbUrl: string | null, options: { protectedLabel?: boolean; alt?: string } = {}): string {
  if (thumbUrl) return `<img class="zk-thumb" src="${esc(thumbUrl)}" alt="${esc(options.alt ?? "")}" loading="lazy" decoding="async">`;
  if (options.protectedLabel) return `<span class="zk-thumb zk-thumb-protected">${MEDIA_WITHHELD_LABEL_JA}</span>`;
  return `<span class="zk-thumb zk-thumb-empty">写真なし</span>`;
}
