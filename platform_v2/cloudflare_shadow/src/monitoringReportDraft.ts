import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { MONITORING_SITE_CSS, renderSiteMap } from "./monitoringSitePage";
import { loadSiteData, type MonitoringDb, type SiteData } from "./monitoringSiteData";
import type { MonitoringSite } from "./monitoringSites";
import { publicReadmodelGateSql } from "./publicSafetyGate";

type Lang = "ja" | "en" | "es" | "pt-br";

export type ReportEffort = { shotIds: string[]; walkIds: string[]; minutes: number };
export type ReportDraft = {
  siteId: string;
  label: string;
  species: { name: string; evidenceId: string; firstConfirmedAt: string }[];
  effort: { shots: number; walks: number; minutes: number; shotIds: string[]; walkIds: string[] };
  empty: boolean;
};

const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export async function loadReportEffort(db: MonitoringDb | null | undefined, siteId: string): Promise<ReportEffort> {
  const out: ReportEffort = { shotIds: [], walkIds: [], minutes: 0 };
  if (!db) return out;
  try {
    const shots = (await db.prepare(
      `SELECT o.observation_id FROM civic_observation_contexts c JOIN observations o ON o.observation_id = c.visit_id
        WHERE c.field_id = ?1 AND json_extract(c.source_payload_json, '$.monitoring.v') = 1
          AND ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
          AND c.risk_lane = 'normal' AND c.audience_scope = 'public' AND c.public_precision IN ('municipality', 'mesh')
          AND NOT EXISTS (SELECT 1 FROM observation_data_rights rights WHERE rights.visit_id = o.observation_id AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active')
        LIMIT 2000`,
    ).bind(siteId).all<{ observation_id: string }>()).results ?? [];
    out.shotIds = [...new Set(shots.map((r) => String(r.observation_id)))];
  } catch { out.shotIds = []; }
  try {
    const walks = (await db.prepare(
      `SELECT session_id, CAST(ROUND((julianday(updated_at) - julianday(started_at)) * 1440) AS INTEGER) AS minutes
         FROM track_sessions WHERE field_id = ?1 ORDER BY started_at DESC LIMIT 2000`,
    ).bind(siteId).all<{ session_id: string; minutes: number | null }>()).results ?? [];
    const seen = new Set<string>();
    for (const w of walks) {
      const id = String(w.session_id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.walkIds.push(id);
      const m = Number(w.minutes);
      if (Number.isFinite(m) && m > 0) out.minutes += Math.round(m);
    }
  } catch { out.walkIds = []; out.minutes = 0; }
  return out;
}

export function buildReportDraft(site: MonitoringSite, data: SiteData, effort: ReportEffort): ReportDraft {
  const species = data.species.map((s) => ({ name: s.name, evidenceId: s.evidenceId, firstConfirmedAt: s.firstConfirmedAt }));
  const out: ReportDraft = {
    siteId: site.siteId,
    label: site.label,
    species,
    effort: { shots: effort.shotIds.length, walks: effort.walkIds.length, minutes: effort.walkIds.length ? effort.minutes : 0, shotIds: effort.shotIds, walkIds: effort.walkIds },
    empty: false,
  };
  out.empty = species.length === 0 && out.effort.shots === 0 && out.effort.walks === 0;
  return out;
}

export function renderReportDraftPage(options: { site: MonitoringSite; data: SiteData; draft: ReportDraft; lang: Lang; authenticated: boolean; displayName?: string | null; cspNonce?: string | null; origin?: string }): string {
  const { site, data, draft } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const speciesBlock = draft.species.length
    ? `<div class="ms-card ms-species">${draft.species.map((s) => `<div class="ms-row" data-rd-species="${esc(s.name)}" data-rd-evidence="${esc(s.evidenceId)}"><div class="ms-body"><p class="ms-name">${esc(s.name)}</p></div><a class="ms-link" href="${esc(`${prefix}/observations/${encodeURIComponent(s.evidenceId)}`)}">${tr(L, "根拠の記録 ›", "Evidence ›")}</a></div>`).join("")}</div>`
    : `<p class="ms-empty" data-rd-empty="species">${tr(L, "確認済みの種の記録はまだありません。", "There are no confirmed species records yet.")}</p>`;
  const effortBlock = draft.effort.shots === 0 && draft.effort.walks === 0
    ? `<p class="ms-empty" data-rd-empty="effort">${tr(L, "撮影と歩いた記録はまだありません。", "There are no shots or walks recorded yet.")}</p>`
    : `<div class="ms-card"><div class="ms-row" data-rd-effort="shots"><div class="ms-body"><p class="ms-name">${tr(L, `撮影 ${draft.effort.shots}枚`, `${draft.effort.shots} shots`)}</p></div></div><div class="ms-row" data-rd-effort="walks"><div class="ms-body"><p class="ms-name">${tr(L, `歩いた回数 ${draft.effort.walks}回・合計${draft.effort.minutes}分`, `${draft.effort.walks} walks, ${draft.effort.minutes} minutes in total`)}</p></div></div></div>`;
  const body = `<div class="iv-col">${headBar(`${prefix}/`, L)}</div><div class="ms" data-monitoring-report="${esc(site.siteId)}">
    <div class="ms-wide"><h1>${esc(site.label)}${tr(L, "　提出資料の下書き", " — report draft")}</h1><span class="ms-chip">${tr(L, "記録にあることだけを書いています", "Only what is in the records")}</span></div>
    <section class="ms-wide"><h2>${tr(L, "範囲", "Boundary")}</h2><div class="ms-card"><div class="ms-map">${renderSiteMap(data.boundary, data.points, L)}</div></div></section>
    <section><h2>${tr(L, "確認済みの種", "Confirmed species")}</h2>${speciesBlock}</section>
    <section><h2>${tr(L, "努力量", "Effort")}</h2>${effortBlock}</section>
    <section class="ms-wide"><p class="ms-fact"><a class="ms-link" href="${esc(`${prefix}/sites/${encodeURIComponent(site.siteId)}`)}">${tr(L, "サイトのページへ戻る", "Back to the site page")}</a></p></section>
  </div>`;
  return shell({
    seo: { title: `${site.label} | ZUKAN`, description: tr(L, `${site.label}の提出資料の下書き。`, `Report draft for ${site.label}.`), origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/sites/${encodeURIComponent(site.siteId)}/report`, image: null },
    title: site.label,
    extraCss: MONITORING_SITE_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: `${prefix}/sites/${encodeURIComponent(site.siteId)}/report`,
    body,
    cspNonce: options.cspNonce,
  });
}

export async function loadReportDraftPage(db: MonitoringDb | null | undefined, site: MonitoringSite, now: Date): Promise<{ data: SiteData; draft: ReportDraft }> {
  const [data, effort] = await Promise.all([loadSiteData(db, site, now), loadReportEffort(db, site.siteId)]);
  return { data, draft: buildReportDraft(site, data, effort) };
}
