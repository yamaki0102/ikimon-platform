import { loadPlaceBoundaries, placeBoundaryPolygons } from "./placeBoundary";
import { pointHasPosition, siteCanShootPoint, type MonitoringPoint, type MonitoringShotType, type MonitoringSite } from "./monitoringSites";
import { SHOT_LABEL, SEASON_LABEL, dateJa, dateJaLong, esc, loadMonitoringShots, pageShell, seasonCycle, seasonOfIso, type MonitoringDb, type MonitoringShot } from "./monitoringStamps";
import { WALK_EXPERIENCE_CSS, renderWalkPointMomentBlock } from "./walkExperienceView";

export type PhotoLoader = (ids: readonly string[]) => Promise<Map<string, string>>;
export const REFERENCE_RADIUS_M = 30;

export function remainingTypes(point: MonitoringPoint, shots: readonly MonitoringShot[], now: Date): MonitoringShotType[] {
  const cur = seasonCycle(now.toISOString());
  const done = new Set(shots.filter((s) => s.pointId === point.id && s.shotType && seasonCycle(s.observedAt) === cur).map((s) => s.shotType));
  return point.shotTypes.filter((t) => !done.has(t));
}

export type ComparePair = { prev: { observationId: string; url: string; observedAt: string }; current: { observationId: string; url: string; observedAt: string } };
export function pickCompare(shots: readonly MonitoringShot[], photos: ReadonlyMap<string, string>, reference: { observationId: string | null; url: string | null }): ComparePair | null {
  const seen = new Set<string>();
  if (reference.url) seen.add(reference.url);
  const usable: { observationId: string; url: string; observedAt: string }[] = [];
  for (const s of [...shots].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))) {
    const url = photos.get(s.observationId);
    if (!url || s.observationId === reference.observationId || seen.has(url)) continue;
    seen.add(url);
    usable.push({ observationId: s.observationId, url, observedAt: s.observedAt });
  }
  return usable.length >= 2 ? { current: usable[0]!, prev: usable[1]! } : null;
}

export function chooseReference(configId: string | undefined, candidates: readonly { observationId: string; lat: number; lng: number; observedAt: string }[], point: MonitoringPoint, photos: ReadonlyMap<string, string>): { observationId: string; url: string; observedAt: string | null } | null {
  if (configId) { const u = photos.get(configId); return u ? { observationId: configId, url: u, observedAt: null } : null; }
  if (!pointHasPosition(point)) return null;
  const near = candidates.filter((c) => distanceM(point.lat!, point.lng!, c.lat, c.lng) <= REFERENCE_RADIUS_M && photos.has(c.observationId)).sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  return near ? { observationId: near.observationId, url: photos.get(near.observationId)!, observedAt: near.observedAt } : null;
}

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type PointPageData = {
  site: MonitoringSite; point: MonitoringPoint; shots: MonitoringShot[]; remaining: MonitoringShotType[];
  reference: { observationId: string; url: string; observedAt: string | null; authorName?: string | null } | null;
  compare: ComparePair | null; polygons: number[][][][]; photoUrls: Map<string, string>;
};

export function resolveBaselineFromShots(
  site: MonitoringSite,
  point: MonitoringPoint,
  shots: readonly MonitoringShot[],
  photos: ReadonlyMap<string, string>,
): { point: MonitoringPoint; reference: { observationId: string; url: string; observedAt: string | null } | null } {
  if (pointHasPosition(point) || !site.allowBaselineFromFirstShot) return { point, reference: null };
  const sorted = [...shots]
    .filter((s) => s.pointId === point.id)
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt) || (a.observationId < b.observationId ? -1 : a.observationId > b.observationId ? 1 : 0));
  const posShot = sorted.find((s) => s.lat != null && s.lng != null && Number.isFinite(s.lat) && Number.isFinite(s.lng)) ?? sorted[0];
  const headingShot =
    posShot && typeof posShot.headingDeg === "number" && Number.isFinite(posShot.headingDeg)
      ? posShot
      : sorted.find((s) => typeof s.headingDeg === "number" && Number.isFinite(s.headingDeg));
  const primaryType = point.shotTypes[0];
  const photoShot =
    sorted.find((s) => (!primaryType || s.shotType === primaryType) && photos.has(s.observationId)) ??
    sorted.find((s) => photos.has(s.observationId));
  const effectivePoint: MonitoringPoint = posShot
    ? {
        ...point,
        lat: typeof posShot.lat === "number" && Number.isFinite(posShot.lat) ? posShot.lat : null,
        lng: typeof posShot.lng === "number" && Number.isFinite(posShot.lng) ? posShot.lng : null,
        headingDeg: headingShot && typeof headingShot.headingDeg === "number" && Number.isFinite(headingShot.headingDeg) ? headingShot.headingDeg : null,
      }
    : point;
  const reference = photoShot ? { observationId: photoShot.observationId, url: photos.get(photoShot.observationId)!, observedAt: photoShot.observedAt } : null;
  return { point: effectivePoint, reference };
}

export async function loadPointPageData(db: MonitoringDb | null | undefined, photoLoader: PhotoLoader | undefined, site: MonitoringSite, point: MonitoringPoint, userId: string | null, now: Date): Promise<PointPageData> {
  const shots = db && userId ? await loadMonitoringShots(db, site.siteId, userId, point.id) : [];
  let candidates: { observationId: string; lat: number; lng: number; observedAt: string }[] = [];
  const configId = point.referenceObservationIds[point.shotTypes[0]!];
  if (db && userId && !configId && pointHasPosition(point)) {
    const dLat = REFERENCE_RADIUS_M / 111000;
    const dLng = REFERENCE_RADIUS_M / (111000 * Math.cos((point.lat! * Math.PI) / 180));
    const rows = (await db.prepare(`SELECT o.observation_id AS id, o.exact_lat AS lat, o.exact_lng AS lng, o.observed_at AS at FROM observations o
      WHERE o.owner_user_id = ? AND o.emergency_hidden = 0 AND o.exact_lat BETWEEN ? AND ? AND o.exact_lng BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM civic_observation_contexts c WHERE c.visit_id = o.observation_id AND (c.risk_lane <> 'normal' OR c.public_precision NOT IN ('municipality', 'mesh')))
      ORDER BY o.observed_at DESC LIMIT 20`).bind(userId, point.lat! - dLat, point.lat! + dLat, point.lng! - dLng, point.lng! + dLng).all<{ id: string; lat: number; lng: number; at: string }>().catch(() => ({ results: [] }))).results ?? [];
    candidates = rows.map((r) => ({ observationId: r.id, lat: Number(r.lat), lng: Number(r.lng), observedAt: r.at }));
  }
  const baselineIds = !pointHasPosition(point) && site.allowBaselineFromFirstShot
    ? [...shots]
        .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt) || (a.observationId < b.observationId ? -1 : a.observationId > b.observationId ? 1 : 0))
        .slice(0, 8)
        .map((s) => s.observationId)
    : [];
  const ids = [...new Set([...(configId ? [configId] : []), ...candidates.map((c) => c.observationId), ...shots.slice(0, 16).map((s) => s.observationId), ...baselineIds])];
  const photos = ids.length && photoLoader ? await photoLoader(ids).catch(() => new Map<string, string>()) : new Map<string, string>();
  const baseline = resolveBaselineFromShots(site, point, shots, photos);
  const effectivePoint = baseline.point;
  const reference = baseline.reference ?? chooseReference(configId, candidates, effectivePoint, photos);
  let polygons: number[][][][] = [];
  if (db) {
    const b = await loadPlaceBoundaries(db as never, [site.siteId]).catch(() => new Map());
    const g = b.get(site.siteId);
    if (g) polygons = placeBoundaryPolygons(g);
  }
  return { site, point: effectivePoint, shots, remaining: remainingTypes(effectivePoint, shots, now), reference, compare: pickCompare(shots, photos, { observationId: reference?.observationId ?? null, url: reference?.url ?? null }), polygons, photoUrls: photos };
}

export function renderMiniMap(site: MonitoringSite, selected: MonitoringPoint, polygons: number[][][][]): string {
  const pts = site.points.map((p) => (p.id === selected.id ? selected : p)).filter(pointHasPosition);
  const xs: number[] = pts.map((p) => p.lng!), ys: number[] = pts.map((p) => p.lat!);
  for (const poly of polygons) for (const ring of poly) for (const [x, y] of ring) { xs.push(x!); ys.push(y!); }
  if (!xs.length) return "";
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const W = 340, H = 92, pad = 14, midLat = ((minY + maxY) / 2) * (Math.PI / 180);
  const spanX = Math.max((maxX - minX) * Math.cos(midLat), 1e-5), spanY = Math.max(maxY - minY, 1e-5);
  const sc = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
  const ox = (W - spanX * sc) / 2, oy = (H - spanY * sc) / 2;
  const px = (lng: number) => (ox + (lng - minX) * Math.cos(midLat) * sc).toFixed(1);
  const py = (lat: number) => (oy + (maxY - lat) * sc).toFixed(1);
  const polyS = polygons.map((poly) => poly.map((ring) => `<polygon points="${ring.map(([x, y]) => `${px(x!)},${py(y!)}`).join(" ")}" fill="rgba(36,92,58,0.05)" stroke="#245C3A" stroke-width="1.5"/>`).join("")).join("");
  const dots = pts.map((p) => p.id === selected.id
    ? `<circle cx="${px(p.lng!)}" cy="${py(p.lat!)}" r="12" fill="#143F2E" stroke="#fff" stroke-width="2.5"/><text x="${px(p.lng!)}" y="${(Number(py(p.lat!)) + 4).toFixed(1)}">${p.seq}</text>`
    : `<circle cx="${px(p.lng!)}" cy="${py(p.lat!)}" r="8" fill="#9DB4A6"/><text x="${px(p.lng!)}" y="${(Number(py(p.lat!)) + 3.5).toFixed(1)}">${p.seq}</text>`).join("");
  return `<div class="card mapstrip"><svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="範囲の中の定点${selected.seq}の位置"><rect width="${W}" height="${H}" rx="8" fill="#E9EFE3"/>${polyS}<g font-size="10" font-weight="800" fill="#fff" text-anchor="middle">${dots}</g></svg></div>`;
}

const POINT_CSS = `.mapstrip{padding:10px}.row{display:flex;gap:12px;padding:14px 16px;border-top:1px solid var(--line);align-items:center}.row:first-child{border-top:none}
.thumb{flex:none;width:120px;height:90px;border-radius:10px;position:relative;overflow:hidden;background:linear-gradient(160deg,#cfd8c8,#a9b8a0)}.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.thumb span{position:absolute;left:6px;bottom:5px;background:rgba(20,63,46,.85);color:#fff;font-size:11px;font-weight:700;border-radius:5px;padding:0 6px;white-space:nowrap}
.body{flex:1;min-width:0}.name{font-weight:800;font-size:16.5px}.fact{color:var(--sub);font-size:13.5px;margin-top:2px}.done{color:var(--done);font-weight:800;font-size:13.5px}
.pair{display:flex;gap:8px;padding:14px 16px 6px}.pair .thumb{flex:none;width:120px;height:90px}.cta{margin-top:26px}.cta .btn{width:100%;border-radius:14px;min-height:52px;font-size:16.5px}.cta p{text-align:center}
.seasons{display:flex;gap:6px;padding:14px 16px}.st{flex:1;aspect-ratio:1;max-width:64px;border-radius:50%;border:2px dashed #C9CFC6;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--faint);font-weight:700;text-align:center;line-height:1.25}
.st.got{border:2px solid var(--brand2);background:var(--soft);color:var(--brand);font-size:11px}`;

export function renderPointPage(d: PointPageData, prefix: string, nonce: string | null = null): string {
  const { site, point } = d;
  const base = `${prefix}/sites/${encodeURIComponent(site.siteId)}`;
  const placed = pointHasPosition(point);
  const canShoot = siteCanShootPoint(site, point);
  const seen = new Set<string>();
  const showMoment = Boolean(d.reference?.url);
  if (showMoment && d.reference?.url) seen.add(d.reference.url);
  const voiceHref = `${prefix}/record?placeId=${encodeURIComponent(site.siteId)}&voice=1`;
  const momentHtml = showMoment && d.reference
    ? `<div class="wk-page wk-point" data-walk-experience="1" data-walk-state="point">${renderWalkPointMomentBlock({
        stop: {
          id: point.id,
          label: point.label,
          lat: point.lat,
          lng: point.lng,
          baselineObservationId: d.reference.observationId,
          baselinePhotoUrl: d.reference.url,
          baselineObservedAt: d.reference.observedAt,
          baselineAuthorName: d.reference.authorName ?? null,
        },
        lang: prefix === "/ja" ? "ja" : "en",
        shootHref: `${base}/points/${encodeURIComponent(point.id)}/shoot?type=${encodeURIComponent((d.remaining[0] ?? point.shotTypes[0]) ?? "overview")}`,
        voiceHref,
        recordHref: `${prefix}/record?placeId=${encodeURIComponent(site.siteId)}`,
      })}</div>`
    : "";
  const img = (url: string | null | undefined, cap: string): string => {
    if (!url || seen.has(url)) return `<div class="thumb"><span>${esc(cap)}</span></div>`;
    seen.add(url);
    return `<div class="thumb"><img src="${esc(url)}" alt="" loading="lazy" width="120" height="90"><span>${esc(cap)}</span></div>`;
  };
  const refCap = d.reference?.observedAt ? `見本 ${dateJa(d.reference.observedAt)}` : "見本";
  const rows = point.shotTypes.map((t, i) => {
    const doneShot = d.shots.find((s) => s.shotType === t && !d.remaining.includes(t));
    const lastDone = d.shots.find((s) => s.shotType === t && s.observedAt === doneShot?.observedAt);
    const isRem = d.remaining.includes(t);
    const refUrl = i === 0 ? d.reference?.url : null;
    const status = isRem
      ? `<p class="fact">${refUrl ? "見本に重ねて撮れます。" : i === 0 ? "最初の1枚が見本になります。" : "この季節はまだ撮っていません。"}</p>`
      : `<p class="done">今季 撮れました${lastDone ? `（${dateJa(lastDone.observedAt)}）` : ""}</p>`;
    const btn = isRem && canShoot ? `<a class="btn" data-shoot="${esc(t)}" href="${base}/points/${esc(point.id)}/shoot?type=${esc(t)}">撮る</a>` : "";
    return `<div class="row" data-type="${esc(t)}">${img(refUrl, refUrl ? refCap : "見本なし")}<div class="body"><p class="name">${esc(SHOT_LABEL[t])}</p>${status}</div>${btn}</div>`;
  }).join("");
  const cmp = d.compare
    ? `<div class="card" data-compare><div class="pair">${img(d.compare.prev.url, `前回 ${dateJaLong(d.compare.prev.observedAt)}`)}${img(d.compare.current.url, `今回 ${dateJaLong(d.compare.current.observedAt)}`)}</div><div class="row"><div class="body"><p class="fact">見本とは別の、あなたの2枚を並べています。</p></div></div></div>`
    : `<div class="card" data-compare-empty><div class="row"><div class="body"><p class="fact">比べるには、この定点でもう1枚の記録が必要です。</p></div></div></div>`;
  const stampCells = SEASON_LABEL.map((l, i) => {
    const s = d.shots.filter((x) => seasonOfIso(x.observedAt) === i).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))[0];
    return `<div class="st${s ? " got" : ""}" data-season="${i}">${s ? `${l}<br>${esc(dateJa(s.observedAt))}` : l}</div>`;
  }).join("");
  const first = d.remaining[0];
  const cta = !canShoot
    ? `<div class="cta"><p class="note">この定点は位置が決まっていないため、撮影はまだできません。</p></div>`
    : first
      ? `<div class="cta"><a class="btn" data-cta href="${base}/points/${esc(point.id)}/shoot?type=${esc(first)}">この定点で撮る</a><p class="note">${!placed ? "最初の1枚の位置と向きを、この定点の基準にします。" : "残っている型から順に案内します。"}</p></div>`
      : `<div class="cta"><p class="note">この季節の型は全部撮れました。</p></div>`;
  const body = `<div class="app"><a class="backbar" href="${base}">‹ ${esc(site.label)}（サイト）</a><main>${momentHtml}${placed ? renderMiniMap(site, point, d.polygons) : `<div class="card"><div class="row"><div class="body"><p class="fact">位置未設定</p></div></div></div>`}
<h1>${esc(point.label)}（定点${point.seq}）</h1><p class="sub">${esc(site.label)}の定点${point.headingDeg !== null ? `・向き目安 ${Math.round(point.headingDeg)}°` : ""}</p>
<section><h2>撮る型</h2><div class="card">${rows}</div></section>
<section><h2>前回との比較</h2>${cmp}</section>
<section><h2>スタンプ</h2><div class="card"><div class="seasons" data-stamps>${stampCells}</div></div><p class="note"><a href="${base}/stamps">スタンプ帳を見る</a>（自分の分だけ）</p></section>${cta}</main></div>`;
  return pageShell(`${point.label}（定点${point.seq}）`, body, `${POINT_CSS}${WALK_EXPERIENCE_CSS}`, "", nonce);
}
