import type { MonitoringPoint, MonitoringShotType, MonitoringSite } from "./monitoringSites";
import type { MonitoringDb } from "./monitoringSiteData";

export type { MonitoringDb };
export type MonitoringShot = {
  observationId: string;
  pointId: string;
  shotType: MonitoringShotType | null;
  observedAt: string;
  overlap: string | null;
  lat?: number | null;
  lng?: number | null;
  headingDeg?: number | null;
};

export const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const SHOT_LABEL: Record<MonitoringShotType, string> = { overview: "全景", ground: "足元", canopy: "見上げ", detail: "近く" };
export const SEASON_LABEL = ["春", "夏", "秋", "冬"] as const;

export const seasonOf = (month: number): number => (month >= 3 && month <= 5 ? 0 : month >= 6 && month <= 8 ? 1 : month >= 9 && month <= 11 ? 2 : 3);
const JST_MS = 9 * 3600 * 1000;
const parts = (iso: string): { y: number; m: number; d: number } | null => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const j = new Date(t + JST_MS);
  return { y: j.getUTCFullYear(), m: j.getUTCMonth() + 1, d: j.getUTCDate() };
};
export const seasonOfIso = (iso: string): number | null => { const p = parts(iso); return p ? seasonOf(p.m) : null; };
export const seasonCycle = (iso: string): string | null => { const p = parts(iso); return p ? `${p.m === 12 ? p.y + 1 : p.y}-${seasonOf(p.m)}` : null; };
export const dateJa = (iso: string): string => { const p = parts(iso); return p ? `${p.m}/${p.d}` : ""; };
export const dateJaLong = (iso: string): string => { const p = parts(iso); return p ? `${p.m}月${p.d}日` : ""; };

const SHOT_TYPES: readonly string[] = ["overview", "ground", "canopy", "detail"];
export async function loadMonitoringShots(db: MonitoringDb, siteId: string, userId: string, pointId?: string): Promise<MonitoringShot[]> {
  const sql = `SELECT c.visit_id AS observation_id, c.plot_id AS point_id, o.observed_at AS observed_at, c.source_payload_json AS payload,
      o.exact_lat AS lat, o.exact_lng AS lng
    FROM civic_observation_contexts c JOIN observations o ON o.observation_id = c.visit_id
    WHERE c.field_id = ? AND o.owner_user_id = ? AND o.emergency_hidden = 0 AND c.risk_lane = 'normal'
      AND json_extract(c.source_payload_json, '$.monitoring.v') = 1${pointId ? " AND c.plot_id = ?" : ""}
    ORDER BY o.observed_at DESC LIMIT 400`;
  const binds = pointId ? [siteId, userId, pointId] : [siteId, userId];
  const rows = (await db.prepare(sql).bind(...binds).all<{ observation_id: string; point_id: string; observed_at: string; payload: string | null; lat?: number | null; lng?: number | null }>().catch(() => ({ results: [] }))).results ?? [];
  const out: MonitoringShot[] = [];
  for (const r of rows) {
    let mon: Record<string, unknown> = {};
    try { mon = (JSON.parse(r.payload ?? "{}") as { monitoring?: Record<string, unknown> }).monitoring ?? {}; } catch { mon = {}; }
    const st = typeof mon.shotType === "string" && SHOT_TYPES.includes(mon.shotType) ? (mon.shotType as MonitoringShotType) : null;
    const lat = typeof r.lat === "number" && Number.isFinite(r.lat) ? r.lat : null;
    const lng = typeof r.lng === "number" && Number.isFinite(r.lng) ? r.lng : null;
    const headingDeg = typeof mon.headingDeg === "number" && Number.isFinite(mon.headingDeg) ? mon.headingDeg : null;
    out.push({ observationId: r.observation_id, pointId: r.point_id, shotType: st, observedAt: r.observed_at, overlap: typeof mon.overlap === "string" ? mon.overlap : null, lat, lng, headingDeg });
  }
  return out;
}

export type StampCell = { season: number; label: string; got: boolean; date: string | null };
export type StampRow = { point: MonitoringPoint; cells: StampCell[] };
export function buildStampRows(site: MonitoringSite, shots: readonly MonitoringShot[]): StampRow[] {
  return site.points.map((point) => {
    const earliest: (string | null)[] = [null, null, null, null];
    for (const s of shots) {
      if (s.pointId !== point.id) continue;
      const se = seasonOfIso(s.observedAt);
      if (se === null) continue;
      const cur = earliest[se];
      if (!cur || Date.parse(s.observedAt) < Date.parse(cur)) earliest[se] = s.observedAt;
    }
    return { point, cells: earliest.map((d, i) => ({ season: i, label: SEASON_LABEL[i]!, got: d !== null, date: d ? dateJa(d) : null })) };
  });
}

export const BASE_CSS = `:root{--brand:#143F2E;--brand2:#245C3A;--ink:#17211B;--sub:#44546E;--faint:#55615A;--bg:#F7F7F3;--card:#fff;--line:#DFE3DC;--soft:#EDF1EA;--done:#146C43}
*{margin:0;padding:0;box-sizing:border-box}body{font-family:"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;background:var(--bg);color:var(--ink);font-size:16px;line-height:1.6}
.app{max-width:480px;margin:0 auto;min-height:100vh}.backbar{display:flex;align-items:center;min-height:44px;padding:6px 16px 0;color:var(--brand);font-weight:700;font-size:15px;text-decoration:none}
main{padding:4px 16px 40px}h1{font-size:24px;font-weight:800;line-height:1.35;margin-top:8px}.sub{color:var(--sub);font-size:14px;margin-top:2px}
section{margin-top:24px}h2{font-size:18px;font-weight:800;margin-bottom:10px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:999px;background:var(--brand);color:#fff;font-weight:800;font-size:15px;text-decoration:none;white-space:nowrap;border:none}
.note{color:var(--sub);font-size:13.5px;margin-top:10px}`;

export function pageShell(title: string, body: string, extraCss = "", extraHead = "", nonce: string | null = null): string {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | ZUKAN</title><style>${BASE_CSS}${extraCss}</style>${extraHead}</head><body>${body}</body></html>`;
  return nonce ? html.replace(/<(script|style)(?=[\s>])/g, `<$1 nonce="${esc(nonce)}"`) : html;
}

const STAMP_CSS = `.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.cell{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px}.cell .pt{font-weight:800;font-size:15px}
.seasons{display:flex;gap:6px;margin-top:10px}.st{flex:1;aspect-ratio:1;border-radius:50%;border:2px dashed #C9CFC6;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--faint);font-weight:700;text-align:center;line-height:1.25}
.st.got{border:2px solid var(--brand2);background:var(--soft);color:var(--brand);font-size:11px}.unset{color:var(--faint);font-size:13px;margin-top:8px}`;

export function renderStampCells(row: StampRow): string {
  return `<div class="seasons">${row.cells.map((c) => `<div class="st${c.got ? " got" : ""}" data-season="${c.season}">${c.got ? `${c.label}<br>${esc(c.date)}` : c.label}</div>`).join("")}</div>`;
}

export function renderStampBookPage(site: MonitoringSite, rows: readonly StampRow[], prefix: string, nonce: string | null = null): string {
  const cells = rows.map((r) => `<div class="cell" data-point="${esc(r.point.id)}"><p class="pt">${r.point.seq}　${esc(r.point.label)}</p>${renderStampCells(r)}</div>`).join("");
  const body = `<div class="app"><a class="backbar" href="${esc(prefix)}/sites/${esc(site.siteId)}">‹ ${esc(site.label)}（サイト）</a><main><h1>定点のスタンプ帳</h1><p class="sub">定点で記録すると、その季節のスタンプが押されます</p><section><h2>${esc(site.label)}</h2><div class="grid" data-stamp-book>${cells}</div><p class="note">スタンプは「いつ・どの定点を巡ったか」の記録（努力量）でもあります。自分の分だけが表示され、人と比べる順位にはしません。</p></section></main></div>`;
  return pageShell("定点のスタンプ帳", body, STAMP_CSS, "", nonce);
}
