import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { loadPlaceBoundaries, type PlaceBoundaryGeometry } from "./placeBoundary";
import { loadConfirmedRecords, photoUrl, type ConfirmedRecord, type MonitoringDb } from "./monitoringSiteData";
import { MONITORING_SITE_CSS } from "./monitoringSitePage";
import type { MonitoringSite } from "./monitoringSites";

type Lang = "ja" | "en" | "es" | "pt-br";
export type SpeciesEvidence = { observationId: string; observedAt: string; areaLabel: string | null; photo: string | null; voters: number };
export type SpeciesPageData = { name: string; locationHidden: boolean; evidence: SpeciesEvidence[] } | null;

const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const norm = (v: string): string => v.trim().toLowerCase();
const day = (iso: string, lang: Lang): string => {
  const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return x ? (lang === "ja" ? `${x[1]}年${Number(x[2])}月${Number(x[3])}日` : `${x[1]}-${x[2]}-${x[3]}`) : "";
};

export function buildSpeciesEvidence(records: readonly ConfirmedRecord[], taxonKey: string): SpeciesPageData {
  const mine = records.filter((r) => norm(r.name) === norm(taxonKey)).sort((a, b) => (a.observedAt < b.observedAt ? 1 : a.observedAt > b.observedAt ? -1 : 0));
  if (mine.length === 0) return null;
  const hidden = mine.some((r) => r.locationHidden);
  const used = new Set<string>();
  const evidence = mine.map((r): SpeciesEvidence => {
    let photo = hidden ? null : photoUrl(r.derivativeKey);
    if (photo && used.has(photo)) photo = null;
    if (photo) used.add(photo);
    return { observationId: r.observationId, observedAt: r.observedAt, areaLabel: hidden ? null : r.areaLabel, photo, voters: r.voters };
  });
  return { name: mine[0]!.name, locationHidden: hidden, evidence };
}

export async function loadSpeciesPage(db: MonitoringDb | null | undefined, site: MonitoringSite, taxonKey: string, now: Date = new Date()): Promise<SpeciesPageData> {
  if (!db) return null;
  let boundary: PlaceBoundaryGeometry | null = null;
  try { boundary = (await loadPlaceBoundaries(db as never, [site.siteId])).get(site.siteId) ?? null; } catch { boundary = null; }
  if (!boundary) return null;
  return buildSpeciesEvidence(await loadConfirmedRecords(db, boundary, now), taxonKey);
}

export const MONITORING_SPECIES_CSS = `${MONITORING_SITE_CSS}
.ms-sum{background:var(--ms-soft);border-radius:14px;padding:14px 16px;font-size:14.5px;margin:0}
.ms-sum b{color:var(--ms-brand)}
.ms-ev{display:flex;gap:12px;padding:14px 16px;border-top:1px solid var(--ms-line);align-items:center;min-height:44px;color:inherit;text-decoration:none}
.ms-ev:first-child{border-top:none}
.ms-evimg{flex:none;width:54px;height:54px;border-radius:10px;background:var(--ms-brand2);color:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden;font-size:20px}
.ms-evimg img{width:100%;height:100%;object-fit:cover;display:block}
.ms-chev{flex:none;color:var(--ms-sub);font-size:18px}
`;

export function renderSpeciesPage(options: { site: MonitoringSite; taxonKey: string; data: SpeciesPageData; lang: Lang; authenticated: boolean; displayName?: string | null; cspNonce?: string | null; origin?: string }): string {
  const { site, data } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const siteHref = `${prefix}/sites/${encodeURIComponent(site.siteId)}`;
  const name = data?.name ?? options.taxonKey;
  let main: string;
  if (!data) {
    main = `<p class="ms-empty ms-wide" data-ms-empty="evidence">${tr(L, "この場所で確認済みの記録は、まだありません。", "No confirmed records of this species here yet.")}</p>`;
  } else {
    const first = data.evidence[data.evidence.length - 1]!;
    const last = data.evidence[0]!;
    const rows = data.evidence.map((e) => {
      const thumb = e.photo ? `<img src="${esc(e.photo)}" alt="" loading="lazy" width="54" height="54">` : "📷";
      const where = e.areaLabel ? `・${esc(e.areaLabel)}` : "";
      return `<a class="ms-ev" data-ms-evidence="${esc(e.observationId)}" href="${esc(`${prefix}/observations/${encodeURIComponent(e.observationId)}`)}"><div class="ms-evimg">${thumb}</div><div class="ms-body"><p class="ms-name">${esc(day(e.observedAt, L))}${where}</p><p class="ms-fact">${tr(L, `写真で確認済み　${e.voters}人が確認`, `Confirmed from photo, ${e.voters} people`)}</p></div><span class="ms-chev">›</span></a>`;
    }).join("");
    const hiddenNote = data.locationHidden ? tr(L, "この種は守る必要があるため、場所は表示しません。", " Location is withheld to protect this species.") : "";
    main = `<section class="ms-wide"><p class="ms-sum" data-ms-summary="1">${tr(L, `いちばん古い確認は<b>${esc(day(first.observedAt, L))}</b>、いちばん新しい確認は<b>${esc(day(last.observedAt, L))}</b>です。`, `Earliest confirmation <b>${esc(day(first.observedAt, L))}</b>, latest <b>${esc(day(last.observedAt, L))}</b>.`)}${hiddenNote}</p></section>
    <section class="ms-wide"><h2>${tr(L, "根拠の記録", "Evidence")}</h2><div class="ms-card">${rows}</div></section>`;
  }
  const sub = data ? tr(L, `この場所で確認済みの種です。根拠の記録は${data.evidence.length}件あります`, `Confirmed here. ${data.evidence.length} evidence records`) : "";
  const body = `<div class="iv-col">${headBar(siteHref, L)}</div><div class="ms" data-monitoring-species="${esc(name)}">
    <div class="ms-wide"><h1>${esc(name)}</h1>${sub ? `<p class="ms-fact" data-ms-sub="1">${esc(sub)}</p>` : ""}<a class="ms-link" href="${esc(siteHref)}">‹ ${esc(site.label)}</a></div>${main}</div>`;
  return shell({
    seo: { title: `${name} | ${site.label} | ZUKAN`, description: tr(L, `${site.label}で確認済みの${name}と、その根拠の記録。`, `${name} confirmed at ${site.label}, with evidence records.`), origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/sites/${encodeURIComponent(site.siteId)}/species/${encodeURIComponent(options.taxonKey)}`, image: null },
    title: name,
    extraCss: MONITORING_SPECIES_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: `${prefix}/sites/${encodeURIComponent(site.siteId)}/species/${encodeURIComponent(options.taxonKey)}`,
    body,
    cspNonce: options.cspNonce,
  });
}
