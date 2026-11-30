import { CHEV_ICON, SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "./invasiveMapV1";
import { loadFirstPhotoByPlaceId, parseRawFactMeta, SOURCED, REP, jstDay, type PhotoUrlLoader, type ProtectedCheck } from "./externalAggregation/eventFacts";
import { loadRegionJobShelf } from "./externalAggregation/jobs";
import { isPlaceCategoryId, placeCategoryDef, type PlaceCategoryId } from "./placeCategories";
import { PLACE_AREA_SQL } from "./regionCounts";
import { labelToSlugPath, regionPath, resolveRegionSlugPath } from "./regionSlugs";
import { EXTRA_CSS } from "./regionSurfaceV1";

export const REGION_PAGE_V1_FLAG = "REGION_PAGE_V1_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";
type Stmt = { bind(...v: unknown[]): Stmt; all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> };
export type DistrictDb = { prepare(sql: string): Stmt };

export type DistrictPhoto = { observationId: string; photoUrl: string; placeName: string | null; dateLabel: string };
export type DistrictPlace = { id: string; name: string; primaryCategory: PlaceCategoryId | null; summary: string | null; photoUrl: string | null };
export type DistrictEvent = { id: string; title: string; dateText: string; metaText: string | null; href: string };
export type DistrictExtEvent = {
  event_id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  organizer_name: string | null;
  url: string;
  source_name: string;
  fetched_at: string;
};
export type DistrictJob = {
  job_id: string;
  title: string;
  employer_name: string | null;
  work_place_label: string | null;
  employment_type: string | null;
  deadline_at: string | null;
  deadline_conflict: boolean;
  source_names: string[];
  href: string;
};
export type DistrictOrg = { id: string; name: string; summary: string | null; href: string };

export type DistrictPageData = {
  prefLabel: string;
  cityLabel: string;
  cityHref: string;
  wardLabel: string | null;
  districtLabel: string;
  districtFullLabel: string;
  photos: DistrictPhoto[];
  places: DistrictPlace[];
  events: DistrictEvent[];
  extEvents: DistrictExtEvent[];
  jobs: DistrictJob[];
  orgs: DistrictOrg[];
};

const KNOWN_DISTRICTS: Record<string, { label: string; fullSuffix: string; terms: string[] }> = {
  miyakoda: { label: "都田", fullSuffix: "都田町", terms: ["都田町", "都田"] },
};

export type ResolvedDistrictRoute = {
  prefSlug: string;
  prefLabel: string;
  cityLabel: string;
  citySlugPath: string;
  wardLabel: string | null;
  districtSlug: string;
  districtLabel: string;
  districtFullLabel: string;
  matchTerms: string[];
};

export function resolveDistrictRoute(segments: readonly string[]): ResolvedDistrictRoute | null {
  if (segments[0] !== "jp" || segments.length < 4 || segments.length > 5) return null;
  const cityRes = resolveRegionSlugPath(segments.slice(0, 3));
  if (!cityRes || cityRes.kind !== "current" || cityRes.level !== "city") return null;
  const prefRes = resolveRegionSlugPath(segments.slice(0, 2));
  const prefLabel = prefRes && prefRes.kind === "current" ? prefRes.label : segments[1]!;

  let wardLabel: string | null = null;
  let rawDistrict = segments[3]!;
  if (segments.length === 5) {
    const wardRes = resolveRegionSlugPath(segments.slice(0, 4));
    if (!wardRes || wardRes.kind !== "current" || wardRes.level !== "ward") return null;
    wardLabel = wardRes.label.startsWith(cityRes.label) ? wardRes.label.slice(cityRes.label.length) : wardRes.label;
    rawDistrict = segments[4]!;
  } else {
    const asWard = resolveRegionSlugPath(segments.slice(0, 4));
    if (asWard) return null;
  }

  let decoded = "";
  try {
    decoded = decodeURIComponent(rawDistrict).trim();
  } catch {
    return null;
  }
  if (!decoded || /[/\\?#]/u.test(decoded)) return null;
  const known = KNOWN_DISTRICTS[decoded.toLowerCase()];
  const districtLabel = known ? known.label : decoded.replace(/町$/u, "") || decoded;
  const fullSuffix = known ? known.fullSuffix : /町$|区$|村$/u.test(decoded) ? decoded : `${decoded}町`;
  const matchTerms = known ? known.terms : [...new Set([decoded, districtLabel, fullSuffix].filter(Boolean))];
  const districtFullLabel = `${cityRes.label}${wardLabel ?? ""}${fullSuffix}`;
  return {
    prefSlug: segments[1]!,
    prefLabel,
    cityLabel: cityRes.label,
    citySlugPath: cityRes.path,
    wardLabel,
    districtSlug: rawDistrict,
    districtLabel,
    districtFullLabel,
    matchTerms,
  };
}

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

function formatMonthDay(iso: string, L: Lang): string {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "";
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  return L === "ja" ? `${mo}月${dy}日` : `${m[2]}/${m[3]}`;
}

function formatEventDateTime(iso: string, allDay: boolean, L: Lang): string {
  const md = formatMonthDay(iso, L);
  const t = /T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "";
  if (!md) return iso;
  return allDay || !t ? md : `${md} ${t}`;
}

export async function loadDistrictPageData(
  db: DistrictDb,
  route: ResolvedDistrictRoute,
  now: Date = new Date(),
  options: { lang?: Lang; photoLoader?: PhotoUrlLoader; isProtected?: ProtectedCheck; jobsEnabled?: boolean } = {},
): Promise<DistrictPageData> {
  const L: Lang = options.lang ?? "ja";
  const cityHref = regionPath(L, route.cityLabel);
  const likes = route.matchTerms.map((t) => `%${t}%`);
  const likeCond = likes.map((_, i) => `locality_label LIKE ?${i + 2}`).join(" OR ");
  const nameCond = likes.map((_, i) => `canonical_name LIKE ?${i + 2}`).join(" OR ");

  const placeRows = ((await db.prepare(
    `SELECT p.place_id, p.canonical_name, p.public_summary, p.place_kind, a.primary_category
       FROM places p
       LEFT JOIN place_category_assignments a ON a.place_id = p.place_id AND a.status = 'confirmed'
      WHERE ${PLACE_AREA_SQL}
        AND (${likeCond} OR ${nameCond})
      ORDER BY p.canonical_name ASC, p.place_id ASC
      LIMIT 40`,
  ).bind(route.cityLabel, ...likes).all<{
    place_id: string;
    canonical_name: string;
    public_summary: string | null;
    place_kind: string;
    primary_category: string | null;
  }>().catch(() => ({ results: [] }))).results ?? []);

  const placeIds = placeRows.map((r) => r.place_id);
  const placePhotos = await loadFirstPhotoByPlaceId(db as never, placeIds, {
    photoLoader: options.photoLoader,
    isProtected: options.isProtected,
  });

  const places: DistrictPlace[] = placeRows.map((r) => ({
    id: r.place_id,
    name: r.canonical_name,
    primaryCategory: isPlaceCategoryId(r.primary_category) ? r.primary_category : null,
    summary: r.public_summary?.trim() || null,
    photoUrl: placePhotos.get(r.place_id) ?? null,
  }));

  const photos: DistrictPhoto[] = [];
  const seenPhotoUrls = new Set<string>();
  const seenObsIds = new Set<string>();
  try {
    const areaLikes = route.matchTerms.map((t) => `%${t}%`);
    const areaWhere = areaLikes.map((_, i) => `o.public_area_label LIKE ?${i + 1}`).join(" OR ");
    const obsRows = (await db.prepare(
      `SELECT o.observation_id, o.observed_at, o.public_area_label
         FROM readmodel_public_observations o
        WHERE ${areaWhere}
        ORDER BY o.observed_at DESC, o.observation_id DESC
        LIMIT 24`,
    ).bind(...areaLikes).all<{ observation_id: string; observed_at: string; public_area_label: string | null }>()).results ?? [];
    const safeObsIds: string[] = [];
    const obsMeta = new Map<string, { placeName: string | null; dateLabel: string }>();
    for (const o of obsRows) {
      if (seenObsIds.has(o.observation_id)) continue;
      if (options.isProtected && (await options.isProtected(o.observation_id).catch(() => true))) continue;
      seenObsIds.add(o.observation_id);
      safeObsIds.push(o.observation_id);
      obsMeta.set(o.observation_id, {
        placeName: o.public_area_label?.trim() || route.districtLabel,
        dateLabel: formatMonthDay(o.observed_at, L),
      });
    }
    const obsPhotoMap = options.photoLoader && safeObsIds.length > 0
      ? await options.photoLoader(safeObsIds).catch(() => new Map<string, string>())
      : new Map<string, string>();
    for (const obsId of safeObsIds) {
      const url = obsPhotoMap.get(obsId);
      if (!url || seenPhotoUrls.has(url)) continue;
      seenPhotoUrls.add(url);
      const m = obsMeta.get(obsId)!;
      photos.push({ observationId: obsId, photoUrl: url, placeName: m.placeName, dateLabel: m.dateLabel });
      if (photos.length >= 3) break;
    }
  } catch {
    // Missing readmodel table in sparse environments degrades cleanly to empty photos
  }

  const events: DistrictEvent[] = [];
  if (placeIds.length > 0) {
    try {
      const marks = placeIds.map((_, i) => `?${i + 1}`).join(",");
      const dayIso = `${jstDay(now)}T00:00:00+09:00`;
      const evRows = (await db.prepare(
        `SELECT s.session_id, s.title, s.started_at, p.canonical_name AS place_name
           FROM observation_event_sessions s
           LEFT JOIN places p ON p.place_id = s.field_id
          WHERE s.field_id IN (${marks})
            AND s.event_code IS NOT NULL AND trim(s.event_code) <> ''
            AND s.title IS NOT NULL AND trim(s.title) <> ''
            AND s.started_at >= ?${placeIds.length + 1}
          ORDER BY s.started_at ASC LIMIT 10`,
      ).bind(...placeIds, dayIso).all<{ session_id: string; title: string; started_at: string; place_name: string | null }>()).results ?? [];
      for (const r of evRows) {
        events.push({
          id: r.session_id,
          title: r.title,
          dateText: formatEventDateTime(r.started_at, false, L),
          metaText: r.place_name,
          href: `/${L}/events/${encodeURIComponent(r.session_id)}/preview`,
        });
      }
    } catch {
      // ignore if table absent
    }
  }

  const extEvents: DistrictExtEvent[] = [];
  const orgsMap = new Map<string, DistrictOrg>();
  try {
    const cityRow = await db.prepare("SELECT code FROM admin_units WHERE level='city' AND name_ja=?1 ORDER BY code LIMIT 1").bind(route.cityLabel).first<{ code: string }>();
    if (cityRow) {
      const day = jstDay(now);
      const extRows = (await db.prepare(
        `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day,
                p.name AS place_name, p.zukan_place_id AS zukan_place_id,
                o.org_id AS org_id, o.display_name AS organizer_name,
                rr.url AS url, rr.raw_json AS raw_json,
                ss.name AS source_name, rr.last_seen_at AS fetched_at
           FROM ext_events e
           LEFT JOIN ext_places p ON p.place_id = e.place_id
           LEFT JOIN ext_orgs o ON o.org_id = e.org_id
           JOIN ext_source_records rr ON rr.record_id = (${REP})
           JOIN ext_sources ss ON ss.source_id = rr.source_id
          WHERE e.city_unit_id = ?1 AND e.status = 'active' AND COALESCE(e.ends_at, e.starts_at) >= ?2 AND ${SOURCED}
          ORDER BY e.starts_at ASC, e.event_id ASC LIMIT 120`,
      ).bind(cityRow.code, day).all<{
        event_id: string; title: string; starts_at: string; ends_at: string | null; all_day: number;
        place_name: string | null; zukan_place_id: string | null; org_id: string | null;
        organizer_name: string | null; url: string; raw_json: string | null; source_name: string; fetched_at: string;
      }>()).results ?? [];
      for (const r of extRows) {
        const meta = parseRawFactMeta(r.raw_json);
        const hay = `${r.place_name ?? ""} ${r.title} ${meta.access_text ?? ""}`;
        const matched = (r.zukan_place_id && placeIds.includes(r.zukan_place_id)) || route.matchTerms.some((t) => hay.includes(t));
        if (!matched) continue;
        extEvents.push({
          event_id: r.event_id,
          title: r.title,
          starts_at: r.starts_at,
          ends_at: r.ends_at,
          all_day: Boolean(r.all_day),
          venue_name: r.place_name,
          organizer_name: r.organizer_name,
          url: r.url,
          source_name: r.source_name,
          fetched_at: r.fetched_at,
        });
        if (r.org_id && r.organizer_name && !orgsMap.has(r.org_id)) {
          orgsMap.set(r.org_id, {
            id: r.org_id,
            name: r.organizer_name,
            summary: route.districtFullLabel,
            href: r.zukan_place_id ? `/${L}/places/${encodeURIComponent(r.zukan_place_id)}` : `${cityHref}/events/${encodeURIComponent(r.event_id)}`,
          });
        }
        if (extEvents.length >= 10) break;
      }
    }
  } catch {
    // ignore if ext tables absent
  }

  let jobs: DistrictJob[] = [];
  if (options.jobsEnabled) {
    try {
      const shelf = await loadRegionJobShelf(db as never, route.cityLabel, now, { hrefBase: cityHref, limit: 30 });
      jobs = shelf.items
        .filter((j) => route.matchTerms.some((t) => `${j.title} ${j.place_label ?? ""} ${j.organizer_name ?? ""}`.includes(t)))
        .slice(0, 8)
        .map((j) => ({
          job_id: j.job_id,
          title: j.title,
          employer_name: j.organizer_name,
          work_place_label: j.place_label,
          employment_type: j.employment_type,
          deadline_at: j.deadline_at,
          deadline_conflict: j.conflicts.some((c) => c.field === "deadline"),
          source_names: j.source_names,
          href: j.href,
        }));
    } catch {
      jobs = [];
    }
  }

  return {
    prefLabel: route.prefLabel,
    cityLabel: route.cityLabel,
    cityHref,
    wardLabel: route.wardLabel,
    districtLabel: route.districtLabel,
    districtFullLabel: route.districtFullLabel,
    photos,
    places,
    events,
    extEvents,
    jobs,
    orgs: [...orgsMap.values()].slice(0, 8),
  };
}

const DISTRICT_CSS = `
.rd-col{max-width:760px;margin:0 auto;padding:6px 0 40px}
@media(min-width:960px){.rd-col{max-width:1080px}}
.rd-crumb{display:flex;align-items:center;gap:6px;font-size:14.5px;font-weight:700;color:var(--muted);line-height:1.6;flex-wrap:wrap;margin:10px 0 0}
.rd-crumb a{color:var(--green);text-decoration:none}
.rd-sep{color:#A7B0A8;font-weight:400}
.rd-name{font-size:30px;font-weight:800;letter-spacing:-.02em;line-height:1.32;margin:12px 0 0;color:var(--ink)}
.rd-sub{font-size:14.5px;color:var(--muted);font-weight:600;margin-top:5px}
.rd-desc{font-size:16px;line-height:1.8;margin:12px 0 0}
.rd-sect{font-size:20px;font-weight:800;letter-spacing:-.01em;color:var(--ink);display:flex;align-items:baseline;gap:8px;margin:32px 0 12px}
.rd-cnt{font-size:13px;color:var(--muted);font-weight:600}
.rd-grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.rd-grid3 img{width:100%;height:104px;object-fit:cover;display:block;border-radius:8px}
@media(min-width:960px){.rd-grid3 img{height:168px}}
.rd-cap{font-size:12.5px;color:var(--muted);font-weight:600;margin-top:5px;line-height:1.5}
.rd-cols{display:block;margin-top:8px}
@media(min-width:960px){.rd-cols{display:grid;grid-template-columns:minmax(0,1fr) 324px;gap:36px;align-items:start}}
.rd-rail{display:flex;flex-direction:column;gap:16px;margin-top:28px}
@media(min-width:960px){.rd-rail{margin-top:32px}}
.rd-rc{background:#F7F7F3;border-radius:16px;padding:18px}
.rd-rh{font-size:16px;font-weight:800;margin:0 0 8px;color:var(--ink)}
.rd-cat{display:inline-flex;font-size:12.5px;font-weight:700;color:#143F2E;background:#E9F0EB;border-radius:999px;padding:2.5px 9px;white-space:nowrap;margin-top:4px}
.rd-note{font-size:13.5px;color:var(--muted);line-height:1.65;margin:4px 0 8px}
.rd-src{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13px;color:var(--muted);font-weight:600;flex-wrap:wrap}
.rd-go{color:#0055AD;font-weight:700;text-decoration:none;margin-left:auto}
`;

export function renderDistrictPage(options: {
  data: DistrictPageData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  pathname: string;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const { data } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const hasEventsOrJobs = data.events.length + data.extEvents.length + data.jobs.length > 0;
  const intro = hasEventsOrJobs
    ? tr(L, `${data.districtLabel}で集まった場所と行事、募集をまとめています。`, `Places, events, and job listings gathered in ${data.districtLabel}.`)
    : tr(L, `${data.districtLabel}で集まった場所をまとめています。`, `Places gathered in ${data.districtLabel}.`);

  const crumbParts = [
    `<a href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a>`,
    `<span>${esc(data.prefLabel)}</span>`,
    `<a href="${esc(data.cityHref)}">${esc(data.cityLabel)}</a>`,
    ...(data.wardLabel ? [`<span>${esc(data.wardLabel)}</span>`] : []),
    `<b>${esc(data.districtLabel)}</b>`,
  ];
  const crumbHtml = `<nav class="rd-crumb" aria-label="${tr(L, "パンくずリスト", "Breadcrumb")}">${crumbParts.join('<span class="rd-sep">›</span>')}</nav>`;

  const photosHtml = data.photos.length > 0
    ? `<section data-district-photos="1"><h2 class="rd-sect">${tr(L, "最近の記録", "Recent records")}</h2><div class="rd-grid3">${data.photos.map((p) => `<a href="${esc(`${prefix}/observations/${encodeURIComponent(p.observationId)}`)}"><img src="${esc(p.photoUrl)}" alt="${esc(p.placeName ?? "")}" loading="lazy"><div class="rd-cap">${esc([p.placeName, p.dateLabel].filter(Boolean).join(" ・ "))}</div></a>`).join("")}</div></section>`
    : "";

  const placesHtml = data.places.length > 0
    ? `<section data-district-places="1"><h2 class="rd-sect">${tr(L, "場所", "Places")}<span class="rd-cnt">${tr(L, `${data.places.length}件`, `${data.places.length}`)}</span></h2><div>${data.places.map((p) => {
        const catChip = p.primaryCategory ? `<div><span class="rd-cat">${esc(placeCategoryDef(p.primaryCategory).label)}</span></div>` : "";
        return `<a class="rs-row" href="${esc(`${prefix}/places/${encodeURIComponent(p.id)}`)}">${p.photoUrl ? `<img class="iv-thumb" src="${esc(p.photoUrl)}" alt="" loading="lazy" width="56" height="56">` : ""}<span class="rs-b"><span class="rs-n">${esc(p.name)}</span>${catChip}${p.summary ? `<span class="rs-m">${esc(p.summary)}</span>` : ""}</span>${CHEV_ICON}</a>`;
      }).join("")}</div></section>`
    : "";

  const eventsHtml = data.events.length > 0
    ? `<section data-district-events="1"><h2 class="rd-sect">${tr(L, "行事", "Events")}</h2><div>${data.events.map((e) => `<a class="rs-row" href="${esc(e.href)}"><span class="rs-b"><span class="rs-n">${esc(e.dateText)} ・ ${esc(e.title)}</span>${e.metaText ? `<span class="rs-m">${esc(e.metaText)}</span>` : ""}</span>${CHEV_ICON}</a>`).join("")}</div></section>`
    : "";

  const extEventsHtml = data.extEvents.length > 0
    ? `<section data-district-ext-events="1"><h2 class="rd-sect">${tr(L, "まちの行事", "Local events")}</h2><p class="rd-note">${tr(L, "市や施設のページから集めた行事です。申しこみは元のページからできます。", "Events collected from municipal and venue pages. Apply on the original page.")}</p><div>${data.extEvents.map((e) => {
        const dt = formatEventDateTime(e.starts_at, e.all_day, L);
        const meta = [e.venue_name, e.organizer_name ? tr(L, `主催：${e.organizer_name}`, `Organizer: ${e.organizer_name}`) : null].filter(Boolean).join(" ・ ");
        const fetched = formatMonthDay(e.fetched_at, L);
        return `<div class="rs-ev"><div class="rs-ev-dt">${esc(dt)}</div><div class="rs-ev-ti">${esc(e.title)}</div>${meta ? `<div class="rs-ev-pl">${esc(meta)}</div>` : ""}<div class="rd-src"><span>${esc(tr(L, `出典：${e.source_name}${fetched ? `（${fetched}に取得）` : ""}`, `Source: ${e.source_name}${fetched ? ` (${fetched})` : ""}`))}</span><a class="rd-go" href="${esc(e.url)}" target="_blank" rel="noopener nofollow">${tr(L, "元のページへ", "Original page")}</a></div></div>`;
      }).join("")}</div></section>`
    : "";

  const jobsHtml = data.jobs.length > 0
    ? `<section class="rd-rc" data-district-jobs="1"><h2 class="rd-rh">${tr(L, "募集", "Opportunities")}</h2><div>${data.jobs.map((j) => {
        const meta1 = [j.employer_name, j.work_place_label, j.deadline_at ? tr(L, `しめ切り ${formatMonthDay(j.deadline_at, L) || j.deadline_at}`, `Deadline ${j.deadline_at}`) : null].filter(Boolean).join(" ・ ");
        const srcs = L === "ja" ? `掲載元 ${j.source_names.length}つ：${j.source_names.join("・")}` : `Sources (${j.source_names.length}): ${j.source_names.join(", ")}`;
        return `<a class="rs-row" href="${esc(j.href)}"><span class="rs-b"><span class="rs-n">${esc(j.title)}</span>${meta1 ? `<span class="rs-m">${esc(meta1)}</span>` : ""}<span class="rs-m">${esc(srcs)}</span></span>${CHEV_ICON}</a>`;
      }).join("")}</div><p class="rd-note">${tr(L, "応募は元のページから行います。ZUKANは仲介を行いません。", "Applications are handled on the original site; ZUKAN does not mediate.")}</p></section>`
    : "";

  const orgsHtml = data.orgs.length > 0
    ? `<section class="rd-rc" data-district-orgs="1"><h2 class="rd-rh">${tr(L, "会社・団体", "Organizations")}</h2><div>${data.orgs.map((o) => `<a class="rs-row" href="${esc(o.href)}"><span class="rs-b"><span class="rs-n">${esc(o.name)}</span>${o.summary ? `<span class="rs-m">${esc(o.summary)}</span>` : ""}</span>${CHEV_ICON}</a>`).join("")}</div></section>`
    : "";

  const body = `<div class="iv-col rd-col" data-region-district="${esc(data.districtLabel)}">
    ${headBar(data.cityHref, L)}
    ${crumbHtml}
    <h1 class="rd-name">${esc(data.districtLabel)}</h1>
    <div class="rd-sub">${esc(tr(L, `${data.districtFullLabel}と、その周辺`, `Around ${data.districtFullLabel}`))}</div>
    <p class="rd-desc">${esc(intro)}</p>
    ${photosHtml}
    <div class="rd-cols">
      <div>${placesHtml}${eventsHtml}${extEventsHtml}</div>
      ${jobsHtml || orgsHtml ? `<aside class="rd-rail">${jobsHtml}${orgsHtml}</aside>` : ""}
    </div>
  </div>`;

  const suffix = `/regions/${labelToSlugPath(data.cityLabel) ?? "jp"}/${encodeURIComponent(data.districtLabel)}`;
  return shell({
    seo: {
      title: tr(L, `${data.districtLabel}（${data.cityLabel}）| ZUKAN`, `${data.districtLabel} (${data.cityLabel}) | ZUKAN`),
      description: intro,
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix,
      image: data.photos[0]?.photoUrl ?? null,
    },
    title: data.districtLabel,
    extraCss: EXTRA_CSS + DISTRICT_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: options.pathname,
    body,
    cspNonce: options.cspNonce,
  });
}
