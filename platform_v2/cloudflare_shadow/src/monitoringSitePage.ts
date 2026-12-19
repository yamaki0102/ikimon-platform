import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { placeBoundaryPolygons, type PlaceBoundaryGeometry } from "./placeBoundary";
import type { SiteData, SiteVisit } from "./monitoringSiteData";
import type { MonitoringShotType, MonitoringSite } from "./monitoringSites";
import { WALK_EXPERIENCE_CSS, renderWalkAfterBlock, renderWalkPointMomentBlock, renderWalkQuietSection, renderWalkWalkingSection, type WalkExperienceState, type WalkExperienceView, type WalkStop } from "./walkExperienceView";

type Lang = "ja" | "en" | "es" | "pt-br";

const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const SHOT_JA: Record<MonitoringShotType, string> = { overview: "全景", ground: "足元", canopy: "見上げ", detail: "接写" };
const SHOT_EN: Record<MonitoringShotType, string> = { overview: "Wide", ground: "Ground", canopy: "Up", detail: "Close" };

export const MONITORING_SITE_CSS = `
.ms{--ms-brand:#143F2E;--ms-brand2:#245C3A;--ms-sub:#44546E;--ms-faint:#55615A;--ms-line:#DFE3DC;--ms-soft:#EDF1EA;max-width:1180px;margin:0 auto;padding:4px 16px 96px;display:grid;grid-template-columns:minmax(0,1fr);gap:0 28px}
.ms h1{font-size:26px;line-height:1.35;font-weight:800;overflow-wrap:anywhere;margin:2px 0 0}
.ms h2{font-size:19px;font-weight:800;margin:0 0 10px}
.ms section{margin-top:26px;min-width:0}
.ms-chip{display:inline-block;background:var(--ms-soft);color:var(--ms-brand);border:1px solid var(--ms-line);border-radius:999px;padding:3px 12px;font-size:13px;font-weight:700;margin-top:8px}
.ms-count{color:var(--ms-brand2);font-size:16px;margin-left:6px}
.ms-card{background:#fff;border:1px solid var(--ms-line);border-radius:16px;overflow:hidden}
.ms-map{padding:10px 10px 4px}
.ms-map svg{display:block;width:100%;height:auto}
.ms-legend{display:flex;gap:16px;padding:8px 14px 4px;font-size:13px;color:var(--ms-sub);flex-wrap:wrap}
.ms-legend-note{font-size:13px;color:var(--ms-sub);margin:0;padding:0 14px 12px}
.ms-row{display:flex;gap:12px;padding:14px 16px;border-top:1px solid var(--ms-line);align-items:flex-start;min-height:44px}
.ms-row:first-child{border-top:none}
.ms-pin{flex:none;width:30px;height:30px;border-radius:50%;background:var(--ms-brand);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:15px;margin-top:2px}
.ms-pin.off{background:#8a948d}
.ms-body{flex:1;min-width:0}
.ms-name{font-weight:700;font-size:16px;overflow-wrap:anywhere;margin:0}
.ms-types{display:flex;gap:6px;flex-wrap:wrap;margin-top:5px}
.ms-type{background:var(--ms-soft);border-radius:8px;padding:2px 9px;font-size:12.5px;color:var(--ms-brand);font-weight:700}
.ms-fact{color:var(--ms-sub);font-size:13.5px;margin:5px 0 0}
.ms-link{color:var(--ms-brand2);font-weight:700;font-size:13.5px;white-space:nowrap;display:inline-flex;align-items:center;min-height:44px}
.ms-species .ms-row{align-items:center}
.ms-pair{display:flex;gap:8px;margin-top:8px}
.ms-thumb{flex:1;min-width:0;height:96px;border-radius:10px;position:relative;overflow:hidden;background:var(--ms-soft)}
.ms-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.ms-thumb span{position:absolute;left:8px;bottom:6px;background:rgba(20,63,46,.85);color:#fff;font-size:12px;font-weight:700;border-radius:6px;padding:1px 8px;white-space:nowrap}
.ms-empty{color:var(--ms-sub);font-size:14px;padding:16px;margin:0}
.ms-tl{list-style:none;margin:0;padding:0}
.ms-tl li{display:flex;gap:12px;padding:10px 16px;border-top:1px solid var(--ms-line);font-size:14px}
.ms-tl li:first-child{border-top:none}
.ms-tl time{flex:none;color:var(--ms-faint);min-width:7.5em}
.ms-wide{grid-column:1/-1}
.ms-def{font-size:14.5px;color:var(--ms-sub);line-height:1.75;margin:6px 0 0}
.ms-place-link{color:inherit;text-decoration:none}
.ms-point-block{padding:14px 16px 6px;border-top:1px solid var(--ms-line);min-width:0}
.ms-point-block:first-child{border-top:none}
.ms-point-heading{font-size:17px;font-weight:800;margin:0 0 8px;line-height:1.4}
.ms-visit{display:flex;gap:12px;padding:13px 0;border-bottom:1px solid var(--ms-line);align-items:center;min-height:44px;color:inherit;text-decoration:none;min-width:0}
.ms-visit-img,.ms-visit-ph{width:120px;height:90px;border-radius:10px;flex:none;object-fit:cover;background:var(--ms-soft);display:flex;align-items:center;justify-content:center;color:var(--ms-sub);font-size:13px;font-weight:700;overflow:hidden}
.ms-visit-body{flex:1;min-width:0}
.ms-visit-date{font-weight:700;font-size:15.5px;margin:0;line-height:1.4}
.ms-visit-note{font-size:13.5px;color:var(--ms-sub);margin:2px 0 0;line-height:1.5;overflow-wrap:anywhere}
.ms-visit-cue{margin-left:auto;flex:none;font-size:13.5px;color:var(--ms-brand2);font-weight:700;white-space:nowrap}
.ms-see-all{display:inline-flex;margin:4px 0 0;min-height:44px}
.ms-cta{margin:12px 0 6px}
.ms-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 20px;border-radius:999px;border:0;background:var(--ms-brand);color:#fff;font-weight:800;font-size:15px;text-decoration:none;white-space:nowrap}
.ms-state-msg{font-size:16.5px;margin:12px 0 0;line-height:1.6}
.ms-state-note{font-size:15px;color:var(--ms-sub);line-height:1.8;margin:8px 0 0}
@media (min-width:900px){.ms{grid-template-columns:minmax(0,1fr) minmax(0,1fr);padding:8px 28px 60px}.ms h1{font-size:32px}}
`;

const dateText = (iso: string | null | undefined, lang: Lang): string => {
  const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!x) return "";
  return lang === "ja" ? `${x[1]}年${Number(x[2])}月${Number(x[3])}日` : `${x[1]}-${x[2]}-${x[3]}`;
};
const shortDate = (iso: string | null | undefined, lang: Lang): string => {
  const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!x) return "";
  return lang === "ja" ? `${Number(x[2])}月${Number(x[3])}日` : `${x[2]}-${x[3]}`;
};
const visitDate = (iso: string | null | undefined): string => {
  const x = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return x ? `${x[1]}.${x[2]}.${x[3]}` : "";
};

export function renderSiteMap(boundary: PlaceBoundaryGeometry | null, points: SiteData["points"], lang: Lang): string {
  if (!boundary) return `<p class="ms-empty" data-ms-map-empty="1">${tr(lang, "範囲はまだ登録されていません。", "The boundary has not been registered yet.")}</p>`;
  const W = 340, H = 230, PAD = 18;
  const polys = placeBoundaryPolygons(boundary);
  const all: number[][] = [];
  for (const poly of polys) for (const ring of poly) for (const p of ring) all.push([Number(p[0]), Number(p[1])]);
  for (const p of points) if (p.hasPosition && p.lng !== null && p.lat !== null) all.push([p.lng, p.lat]);
  const lngs = all.map((p) => p[0]!), lats = all.map((p) => p[1]!);
  const minX = Math.min(...lngs), maxX = Math.max(...lngs), minY = Math.min(...lats), maxY = Math.max(...lats);
  const kx = Math.cos(((minY + maxY) / 2) * Math.PI / 180);
  const spanX = Math.max((maxX - minX) * kx, 1e-9), spanY = Math.max(maxY - minY, 1e-9);
  const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
  const offX = (W - spanX * scale) / 2, offY = (H - spanY * scale) / 2;
  const proj = (lng: number, lat: number): [number, number] => [offX + (lng - minX) * kx * scale, offY + (maxY - lat) * scale];
  const f = (n: number): string => n.toFixed(1);
  const path = polys.flatMap((poly) => poly.map((ring) => `M${ring.map((p) => proj(Number(p[0]), Number(p[1])).map(f).join(",")).join("L")}Z`)).join(" ");
  const pins = points.filter((p) => p.hasPosition && p.lng !== null && p.lat !== null).map((p) => {
    const [x, y] = proj(p.lng!, p.lat!);
    return `<circle cx="${f(x)}" cy="${f(y)}" r="11" fill="#143F2E" data-ms-pin="${esc(p.id)}"/><text x="${f(x)}" y="${f(y + 4)}">${p.seq}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${tr(lang, "サイトの範囲と定点の地図", "Map of the site boundary and fixed points")}"><rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#E9EFE3"/><path d="${path}" fill="rgba(36,92,58,0.05)" stroke="#245C3A" stroke-width="1.5" fill-rule="evenodd" data-ms-boundary="1"/><g font-size="12" font-weight="800" fill="#fff" text-anchor="middle">${pins}</g></svg>`;
}

export function renderMonitoringSitePage(options: {
  site: MonitoringSite;
  data: SiteData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  cspNonce?: string | null;
  origin?: string;
  walk?: WalkExperienceView | null;
  walkState?: WalkExperienceState;
  now?: Date;
}): string {
  const { site, data } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const siteBase = `${prefix}/sites/${encodeURIComponent(site.siteId)}`;
  const definition = tr(
    L,
    "定点は、同じ場所・同じ向きで撮り続ける場所です。前回と同じように撮ると、あとから比べられます。変わっていなくても、それ自体が記録です。",
    "Fixed points are places you keep shooting in the same direction from the same place. Shooting the same way as last time lets you compare later. Even when nothing has changed, that itself is a record.",
  );
  const visitsByPoint = new Map<string, SiteVisit[]>();
  for (const visit of data.visits ?? []) {
    const list = visitsByPoint.get(visit.pointId) ?? [];
    list.push(visit);
    visitsByPoint.set(visit.pointId, list);
  }
  const visitPhotoUsed = new Set<string>();
  const pointMeta = new Map(site.points.map((p) => [p.id, p]));
  const registeredPoints = data.points.filter((p) => {
    if (!p.hasPosition || p.lat === null || p.lng === null) return false;
    if (p.lastShotAt) return true;
    const refs = pointMeta.get(p.id)?.referenceObservationIds ?? {};
    return Object.values(refs).some((id) => typeof id === "string" && id.trim() !== "");
  });
  const visitList = data.visits ?? [];
  const metaByPoint = new Map(site.points.map((p) => [p.id, p]));
  const builtStops: WalkStop[] = registeredPoints.map((p) => {
    const meta = metaByPoint.get(p.id);
    const refs = meta?.referenceObservationIds ?? {};
    const configured = Object.values(refs).find((id) => typeof id === "string" && id.trim() !== "");
    const visitsAsc = visitList.filter((v) => v.pointId === p.id).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
    const baseVisit = configured ? visitsAsc.find((v) => v.observationId === configured) : visitsAsc[0];
    const latest = visitsAsc[visitsAsc.length - 1];
    return {
      id: p.id,
      label: p.label,
      lat: p.lat,
      lng: p.lng,
      baselineObservationId: configured ?? baseVisit?.observationId ?? null,
      baselinePhotoUrl: baseVisit?.photoUrl ?? null,
      baselineObservedAt: baseVisit?.observedAt ?? null,
      baselineAuthorName: null,
      todayPhotoUrl: latest?.photoUrl ?? null,
      todayObservedAt: latest?.observedAt ?? null,
    };
  });
  const walkView: WalkExperienceView = options.walk ?? {
    guideSpots: [],
    stops: builtStops,
    quietRecords: visitList.slice().sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt)).map((v) => ({
      title: String(v.note || v.pointId).trim(),
      placeName: site.label,
      observedAt: v.observedAt,
      photoUrl: v.photoUrl,
    })).filter((r) => r.title !== ""),
  };
  const guideSpots = walkView.guideSpots ?? [];
  const stops = walkView.stops ?? builtStops;
  const walkState: WalkExperienceState = options.walkState
    ?? (guideSpots.length > 0 || stops.length > 0 ? "walk" : "quiet");
  const recordHref = `${prefix}/record?placeId=${encodeURIComponent(site.siteId)}`;
  const voiceHref = `${prefix}/record?placeId=${encodeURIComponent(site.siteId)}&voice=1`;
  const walkStop = stops[0] ?? null;
  const pointHref = walkStop ? `${siteBase}/points/${encodeURIComponent(walkStop.id)}` : null;
  const shootHref = walkStop
    ? `${siteBase}/points/${encodeURIComponent(walkStop.id)}/shoot?type=${encodeURIComponent(site.points.find((p) => p.id === walkStop.id)?.shotTypes[0] ?? "overview")}`
    : recordHref;
  let walkHtml = "";
  if (walkState === "quiet") {
    walkHtml = renderWalkQuietSection({ siteLabel: site.label, siteId: site.siteId, lang: L, rows: walkView.quietRecords ?? [], recordHref, voiceHref });
  } else if (walkState === "point") {
    walkHtml = walkStop
      ? `<div class="wk-page wk-point" data-walk-experience="1" data-walk-state="point">${renderWalkPointMomentBlock({ stop: walkStop, lang: L, shootHref, voiceHref, recordHref })}</div>`
      : renderWalkQuietSection({ siteLabel: site.label, siteId: site.siteId, lang: L, rows: walkView.quietRecords ?? [], recordHref, voiceHref });
  } else if (walkState === "after") {
    walkHtml = renderWalkAfterBlock({
      after: walkView.after ?? null,
      stops,
      guideSpots,
      siteLabel: site.label,
      dateIso: (options.now ?? new Date()).toISOString().slice(0, 10),
      lang: L,
      recordHref,
      voiceHref,
    });
  } else {
    walkHtml = renderWalkWalkingSection({
      siteLabel: site.label,
      siteId: site.siteId,
      lang: L,
      view: { ...walkView, guideSpots, stops },
      recordHref,
      voiceHref,
      pointHref: pointHref ?? undefined,
    });
  }
  const pointBlocks = registeredPoints.map((p) => {
    const types = p.shotTypes.map((t) => `<span class="ms-type">${esc(L === "ja" ? SHOT_JA[t] : SHOT_EN[t])}</span>`).join("");
    const visits = (visitsByPoint.get(p.id) ?? []).slice().sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt) || String(b.observationId).localeCompare(String(a.observationId)));
    const pointHref = `${siteBase}/points/${encodeURIComponent(p.id)}`;
    const shotType = p.shotTypes[0] ?? "overview";
    const canShoot = p.hasPosition || Boolean(site.allowBaselineFromFirstShot);
    const shootHref = canShoot
      ? `${pointHref}/shoot?type=${encodeURIComponent(shotType)}`
      : `${prefix}/record?placeId=${encodeURIComponent(site.siteId)}`;
    const fact = !p.hasPosition
      ? `<p class="ms-fact" data-ms-point-fact="1">${tr(L, "位置未設定", "Location not set")}</p>`
      : "";
    if (visits.length === 0) {
      const ctaLabel = canShoot ? tr(L, "最初の1枚を撮る", "Take the first shot") : tr(L, "この場所で撮る", "Shoot here");
      return `<div class="ms-point-block" data-ms-point="${esc(p.id)}" data-ms-point-state="first">
        <h3 class="ms-point-heading" data-ms-point-title="${esc(p.id)}">${esc(p.label)}（${tr(L, "定点", "Point")}）</h3>
        ${fact}
        <p class="ms-state-msg" data-ms-first-shot="${esc(p.id)}">${tr(L, "まだ撮影がありません。最初の1枚が、この場所の基準になります。", "No shots yet. The first photo becomes the baseline for this place.")}</p>
        <p class="ms-cta"><a class="ms-btn" data-ms-shoot="${esc(p.id)}" href="${esc(shootHref)}">${esc(ctaLabel)}</a></p>
      </div>`;
    }
    const visitRows = visits.slice(0, 3).map((visit) => {
      const photo = visit.photoUrl && !visitPhotoUsed.has(visit.photoUrl)
        ? (visitPhotoUsed.add(visit.photoUrl), `<img class="ms-visit-img" src="${esc(visit.photoUrl)}" alt="" loading="lazy" width="120" height="90">`)
        : `<div class="ms-visit-ph" data-ms-visit-photo-placeholder="1">${tr(L, "その日の写真", "Photo from that day")}</div>`;
      const note = visit.note ? `<p class="ms-visit-note">${esc(visit.note)}</p>` : "";
      return `<a class="ms-visit" data-ms-visit="${esc(visit.observationId)}" data-ms-point="${esc(p.id)}" href="${esc(`${prefix}/observations/${encodeURIComponent(visit.observationId)}`)}">
        ${photo}
        <div class="ms-visit-body"><p class="ms-visit-date">${esc(visitDate(visit.observedAt))}</p>${note}</div>
        <span class="ms-visit-cue">${tr(L, "元の記録 ›", "Original record ›")}</span>
      </a>`;
    }).join("");
    return `<div class="ms-point-block" data-ms-point="${esc(p.id)}" data-ms-point-state="normal">
      <h3 class="ms-point-heading" data-ms-point-title="${esc(p.id)}">${esc(p.label)}（${tr(L, "定点", "Point")}）</h3>
      ${fact}
      <p class="ms-fact">${esc(p.lastShotAt ? tr(L, `前回は${shortDate(p.lastShotAt, L)}。`, `Last shot ${shortDate(p.lastShotAt, L)}.`) : tr(L, "まだ撮影の記録はありません。", "No shots yet."))}</p>
      <div class="ms-types">${types}</div>
      ${visitRows}
      <a class="ms-link ms-see-all" data-ms-all-visits="${esc(p.id)}" href="${esc(pointHref)}">${tr(L, "すべての訪問を見る", "See all visits")}</a>
      <p class="ms-cta"><a class="ms-btn" data-ms-shoot="${esc(p.id)}" href="${esc(shootHref)}">${tr(L, "この場所で撮る", "Shoot here")}</a></p>
    </div>`;
  }).join("");
  const fixedPointsSection = registeredPoints.length === 0
    ? `<section class="ms-wide" data-ms-nopoints="1"><h2>${tr(L, "定点", "Fixed points")}</h2><div class="ms-card">
        <p class="ms-state-msg" style="padding:14px 16px 0">${tr(L, "この場所には、まだ定点がありません。", "There are no fixed points at this place yet.")}</p>
        <p class="ms-state-note" style="padding:0 16px">${tr(L, "定点がなくても、記録は残せます。定点は、場所の管理をする人が決めます。", "You can still keep records without a fixed point. Fixed points are chosen by the people managing the place.")}</p>
        <p class="ms-cta" style="padding:0 16px 14px"><a class="ms-btn" data-ms-shoot-place="1" href="${esc(`${prefix}/record?placeId=${encodeURIComponent(site.siteId)}`)}">${tr(L, "この場所で撮る", "Shoot here")}</a></p>
      </div></section>`
    : `<section class="ms-wide" data-ms-fixed-points="1"><h2>${tr(L, "定点", "Fixed points")}<span class="ms-count">${tr(L, `${registeredPoints.length}つ`, String(registeredPoints.length))}</span></h2><div class="ms-card">${pointBlocks}</div></section>`;
  const speciesRows = data.species.length
    ? data.species.map((s) => `<div class="ms-row" data-ms-species="${esc(s.name)}"><div class="ms-body"><p class="ms-name">${esc(s.name)}</p><p class="ms-fact">${tr(L, `初めての確認 ${dateText(s.firstConfirmedAt, L)}`, `First confirmed ${dateText(s.firstConfirmedAt, L)}`)}${s.locationHidden ? tr(L, "（場所は表示しません）", " (location withheld)") : ""}</p></div><a class="ms-link" data-ms-evidence="${esc(s.evidenceId)}" href="${esc(`${prefix}/sites/${encodeURIComponent(site.siteId)}/species/${encodeURIComponent(s.name)}`)}">${tr(L, "根拠の記録 ›", "Evidence ›")}</a></div>`).join("") + `<div class="ms-row"><div class="ms-body"><p class="ms-fact">${tr(L, "人が確認した記録だけを数えています。", "Only records confirmed by people are counted.")}</p></div></div>`
    : `<p class="ms-empty" data-ms-empty="species">${tr(L, "確認済みの種はまだありません。", "No confirmed species yet.")}</p>`;
  const changeRows = data.changes.length
    ? data.changes.map((c) => {
      const thumbs = [c.prev ? `<div class="ms-thumb"><img src="${esc(c.prev.url)}" alt="" loading="lazy" width="160" height="96"><span>${tr(L, `前回 ${shortDate(c.prevAt, L)}`, `Before ${shortDate(c.prevAt, L)}`)}</span></div>` : "", c.curr ? `<div class="ms-thumb"><img src="${esc(c.curr.url)}" alt="" loading="lazy" width="160" height="96"><span>${tr(L, `今回 ${shortDate(c.currAt, L)}`, `Now ${shortDate(c.currAt, L)}`)}</span></div>` : ""].join("");
      const fact = c.sceneChanged ? tr(L, "前回と様子が変わっていました。", "The scene looked different from last time.") : tr(L, `${shortDate(c.currAt, L)}に撮影しました。`, `Shot on ${shortDate(c.currAt, L)}.`);
      return `<div class="ms-row" data-ms-change="${esc(c.pointId)}"><div class="ms-body"><p class="ms-name">${esc(c.label)}（${tr(L, "定点", "Point ")}${c.seq}）</p>${thumbs ? `<div class="ms-pair">${thumbs}</div>` : ""}<p class="ms-fact">${esc(fact)}</p></div></div>`;
    }).join("")
    : `<p class="ms-empty" data-ms-empty="changes">${tr(L, "最近の変化はまだありません。", "No recent changes yet.")}</p>`;
  const timeline = data.timeline.length
    ? `<ul class="ms-tl">${data.timeline.map((t) => `<li data-ms-tl="${t.kind}"><time>${esc(dateText(t.at, L))}</time><span>${esc(t.kind === "shot" ? tr(L, `${t.text}を撮影`, `Shot at ${t.text}`) : tr(L, `${t.text}を初めて確認`, `${t.text} first confirmed`))}</span></li>`).join("")}</ul>`
    : `<p class="ms-empty" data-ms-empty="timeline">${tr(L, "年表に載る出来事はまだありません。", "No events on the timeline yet.")}</p>`;
  const pinCount = registeredPoints.length;
  const pinLegend = pinCount > 0 ? `<span><b>1〜${pinCount}</b> ${tr(L, "定点", "fixed points")}</span>` : "";
  const body = `<div class="iv-col">${headBar(`${prefix}/`, L)}</div><div class="app-head" data-walk-head="1"><span class="ah-title">${tr(L, "ガイド", "Guide")}</span></div>${walkHtml}<div class="ms" data-monitoring-site="${esc(site.siteId)}">
    <div class="ms-wide"><h1>${esc(site.label)}</h1><span class="ms-chip">${tr(L, "範囲のある場所（サイト）", "A place with a boundary (site)")}</span><p class="ms-def" data-ms-definition="1">${esc(definition)}</p></div>
    ${fixedPointsSection}
    <section class="ms-wide"><h2>${tr(L, "範囲と定点", "Boundary and fixed points")}</h2><div class="ms-card"><div class="ms-map">${renderSiteMap(data.boundary, registeredPoints, L)}</div><div class="ms-legend"><span><b>${tr(L, "場所の範囲", "Place boundary")}</b></span>${pinLegend}</div><p class="ms-legend-note" data-ms-boundary-note="1">${tr(L, "線の内側が、この場所の範囲です。", "The area inside the line is the boundary of this place.")}</p></div></section>
    <section class="ms-species"><h2>${tr(L, "確認済みの種", "Confirmed species")}<span class="ms-count">${tr(L, `${data.species.length}種`, String(data.species.length))}</span></h2><div class="ms-card">${speciesRows}</div></section>
    <section><h2>${tr(L, "最近の変化", "Recent changes")}</h2><div class="ms-card">${changeRows}</div></section>
    <section><h2>${tr(L, "年表", "Timeline")}</h2><div class="ms-card">${timeline}</div></section>
  </div>`;
  const title = options.site.label;
  return shell({
    seo: { title: `${title} | ZUKAN`, description: tr(L, `${title}の範囲と定点、確認済みの種。`, `Boundary, fixed points and confirmed species of ${title}.`), origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/sites/${encodeURIComponent(site.siteId)}`, image: null },
    title,
    extraCss: `${MONITORING_SITE_CSS}${WALK_EXPERIENCE_CSS}`,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: `${prefix}/sites/${encodeURIComponent(site.siteId)}`,
    body,
    cspNonce: options.cspNonce,
  });
}
