import { REP, SOURCED, jstDay } from "./externalAggregation/eventFacts";
import { publicMediaNotWithheldSql } from "./publicSafetyGate";
import { jobSourcedAt } from "./externalAggregation/jobs";
import { CHEV_ICON, SEO_DEFAULT_ORIGIN, headBar, shareScript, shell, tr } from "./invasiveMapV1";
import { isPlaceCategoryId, placeCategoryDef } from "./placeCategories";
import { PUBLIC_PLACE_PREDICATE } from "./regionTownPage";
import { EXTRA_CSS, PLACE_KIND_LABELS, PLACE_KIND_LABELS_EN } from "./regionSurfaceV1";
import { eventTiming } from "./zukanEventUi";

export const ORG_PAGE_V1_FLAG = "ORG_PAGE_V1_ENABLED";
export const ORG_PHOTO_BAND_MAX = 3;
export const ORG_PLACE_DISPLAY_MAX = 20;
export const ORG_FEED_DISPLAY_MAX = 20;

type Lang = "ja" | "en" | "es" | "pt-br";
type Stmt = { bind(...v: unknown[]): Stmt; all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null> };
export type OrgPageDb = { prepare(sql: string): Stmt };

export type OrgV1Config = {
  slug: string;
  parentPlaceId: string;
  hqAddress?: string | null;
  hqPhone?: string | null;
  hqWork?: string | null;
  defaultSummary?: string | null;
};

export const ORG_PAGE_V1_ENTRIES: Readonly<Record<string, OrgV1Config>> = {
  renri: {
    slug: "renri",
    parentPlaceId: "plc_98aaae2aa4bd02fa",
    defaultSummary: "自然共生サイトと地域の拠点をつなぐ、場所のまとまりです。",
  },
};

export function resolveOrgV1Config(slug: string): OrgV1Config | null {
  const clean = slug.trim().toLowerCase();
  if (!clean || !Object.hasOwn(ORG_PAGE_V1_ENTRIES, clean)) return null;
  return ORG_PAGE_V1_ENTRIES[clean] ?? null;
}

export type OrgPhoto = { observationId: string; url: string; placeName: string; observedAt: string };
export type OrgPlaceItem = { placeId: string; name: string; categoryLabel: string | null; locality: string | null };
export type OrgFeedItem = {
  id: string;
  kind: "event" | "recruit";
  badgeLabel: string;
  title: string;
  dateText: string;
  metaText: string | null;
  href: string;
  external: boolean;
  sourceLine: string | null;
  mediationNote: string | null;
  sortAt: string;
};

export type OrgPageData = {
  slug: string;
  parentPlaceId: string;
  displayName: string;
  areaLabel: string | null;
  localityLabel: string | null;
  summary: string | null;
  hqAddress: string | null;
  hqPhone: string | null;
  hqWork: string | null;
  placeTotal: number;
  recordTotal: number;
  photos: OrgPhoto[];
  childPlaces: OrgPlaceItem[];
  feed: OrgFeedItem[];
};

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

async function safeAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

function jstDayShort(iso: string, lang: Lang): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 9 * 3600_000);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return lang === "ja" ? `${m}月${day}日` : `${d.getUTCFullYear()}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export async function loadOrgPageV1Data(
  db: OrgPageDb,
  config: OrgV1Config,
  deps: {
    photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>;
    isProtected?: (observationId: string) => Promise<boolean>;
    lang?: Lang;
    now?: Date;
  },
): Promise<OrgPageData | null> {
  const lang = deps.lang ?? "ja";
  const parent = await db.prepare(
    `SELECT p.place_id, p.canonical_name, p.place_kind, p.locality_label, p.public_summary, p.prefecture, p.municipality
       FROM places p
      WHERE p.place_id = ?1
        AND p.public_profile_status = 'published'
        AND p.valid_to IS NULL
        AND p.superseded_by_place_id IS NULL
      LIMIT 1`,
  ).bind(config.parentPlaceId).first<{
    place_id: string;
    canonical_name: string;
    place_kind: string;
    locality_label: string | null;
    public_summary: string | null;
    prefecture: string | null;
    municipality: string | null;
  }>().catch(() => null);
  if (!parent) return null;

  const childRows = await safeAll(() => db.prepare(
    `SELECT p.place_id, p.canonical_name, p.place_kind, p.locality_label, MIN(c.primary_category) AS category
       FROM place_relationships pr
       JOIN places p ON p.place_id = pr.subject_place_id
       LEFT JOIN place_category_assignments c ON c.place_id = p.place_id AND c.status = 'confirmed'
      WHERE pr.object_place_id = ?1
        AND pr.relationship_type IN ('parent', 'part_of')
        AND pr.valid_to IS NULL
        AND ${PUBLIC_PLACE_PREDICATE}
      GROUP BY p.place_id
      ORDER BY p.canonical_name ASC, p.place_id ASC
      LIMIT 200`,
  ).bind(config.parentPlaceId).all<{
    place_id: string;
    canonical_name: string;
    place_kind: string;
    locality_label: string | null;
    category: string | null;
  }>());

  const seenChild = new Set<string>([config.parentPlaceId]);
  const childPlaces: OrgPlaceItem[] = [];
  for (const r of childRows) {
    if (seenChild.has(r.place_id)) continue;
    seenChild.add(r.place_id);
    const cat = r.category && isPlaceCategoryId(r.category) ? placeCategoryDef(r.category).label : null;
    const fallbackKind = (lang === "ja" ? PLACE_KIND_LABELS : PLACE_KIND_LABELS_EN)[r.place_kind] ?? null;
    childPlaces.push({
      placeId: r.place_id,
      name: r.canonical_name,
      categoryLabel: cat,
      locality: r.locality_label ?? fallbackKind,
    });
  }

  const allPlaceIds = [parent.place_id, ...childPlaces.map((c) => c.placeId)];
  const placeNameById = new Map<string, string>([[parent.place_id, parent.canonical_name], ...childPlaces.map((c) => [c.placeId, c.name] as const)]);
  const marks = allPlaceIds.map((_, i) => `?${i + 1}`).join(",");

  const [nativeObsRows, importObsRows] = await Promise.all([
    safeAll(() => db.prepare(
      `SELECT DISTINCT m.record_id AS obs_id, m.place_id, o.observed_at,
              EXISTS(SELECT 1 FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.processing_state = 'uploaded' AND a.public_derivative_key IS NOT NULL AND ${publicMediaNotWithheldSql("a.observation_id")}) AS has_photo
         FROM record_place_memberships m
         JOIN observations o ON o.observation_id = m.record_id
        WHERE m.place_id IN (${marks})
          AND m.public_precision = 'place'
          AND m.membership_state = 'confirmed'
          AND m.removed_at IS NULL
          AND COALESCE(o.visibility, 'private') = 'public'
          AND COALESCE(o.emergency_hidden, 0) = 0
        ORDER BY o.observed_at DESC, m.record_id DESC
        LIMIT 500`,
    ).bind(...allPlaceIds).all<{ obs_id: string; place_id: string; observed_at: string; has_photo: number }>()),
    safeAll(() => db.prepare(
      `SELECT DISTINCT m.record_id AS obs_id, m.place_id, COALESCE(v.observed_at, '') AS observed_at, 0 AS has_photo
         FROM record_place_memberships m
         JOIN production_import_visits v ON v.visit_id = m.record_id
         JOIN observation_data_rights rights ON rights.visit_id = v.visit_id
        WHERE m.place_id IN (${marks})
          AND m.public_precision = 'place'
          AND m.membership_state = 'confirmed'
          AND m.removed_at IS NULL
          AND COALESCE(v.public_visibility, 'private') = 'public'
          AND rights.withdrawal_status = 'active'
          AND rights.record_consent IN ('public_summary', 'external_export')
        LIMIT 500`,
    ).bind(...allPlaceIds).all<{ obs_id: string; place_id: string; observed_at: string; has_photo: number }>()),
  ]);

  const distinctObs = new Set<string>();
  for (const r of [...nativeObsRows, ...importObsRows]) distinctObs.add(r.obs_id);

  const photoCandidates = nativeObsRows.filter((r) => Number(r.has_photo) === 1).slice(0, 40);
  const photos: OrgPhoto[] = [];
  if (photoCandidates.length > 0) {
    const urls = await deps.photoLoader(photoCandidates.map((c) => c.obs_id)).catch(() => new Map<string, string>());
    const seenUrls = new Set<string>();
    const seenIds = new Set<string>();
    for (const cand of photoCandidates) {
      if (photos.length >= ORG_PHOTO_BAND_MAX) break;
      if (seenIds.has(cand.obs_id)) continue;
      const url = urls.get(cand.obs_id);
      if (!url || seenUrls.has(url)) continue;
      let blocked = false;
      if (deps.isProtected) { try { blocked = await deps.isProtected(cand.obs_id); } catch { blocked = true; } }
      if (blocked) continue;
      seenIds.add(cand.obs_id);
      seenUrls.add(url);
      photos.push({
        observationId: cand.obs_id,
        url,
        placeName: placeNameById.get(cand.place_id) ?? parent.canonical_name,
        observedAt: cand.observed_at,
      });
    }
  }

  const zukanEvents = await safeAll(() => db.prepare(
    `SELECT s.session_id, s.title, s.started_at, s.ended_at, s.field_id
       FROM observation_event_sessions s
      WHERE s.field_id IN (${marks})
        AND s.event_code IS NOT NULL AND trim(s.event_code) <> ''
        AND s.title IS NOT NULL AND trim(s.title) <> ''
      ORDER BY s.started_at DESC, s.session_id DESC
      LIMIT 40`,
  ).bind(...allPlaceIds).all<{ session_id: string; title: string; started_at: string; ended_at: string | null; field_id: string }>());

  const extEvents = await safeAll(() => db.prepare(
    `SELECT e.event_id, e.title, e.starts_at, e.ends_at, e.all_day, p.name AS place_name, o.display_name AS organizer_name,
            rr.url AS url, ss.name AS source_name, rr.last_seen_at AS fetched_at
       FROM ext_events e
       JOIN ext_places p ON p.place_id = e.place_id
       LEFT JOIN ext_orgs o ON o.org_id = e.org_id
       JOIN ext_source_records rr ON rr.record_id = (${REP})
       JOIN ext_sources ss ON ss.source_id = rr.source_id
      WHERE p.zukan_place_id IN (${marks})
        AND e.status = 'active'
        AND ${SOURCED}
      ORDER BY e.starts_at DESC, e.event_id DESC
      LIMIT 40`,
  ).bind(...allPlaceIds).all<{
    event_id: string;
    title: string;
    starts_at: string;
    ends_at: string | null;
    all_day: number;
    place_name: string | null;
    organizer_name: string | null;
    url: string;
    source_name: string;
    fetched_at: string;
  }>());

  const extJobs = await safeAll(() => db.prepare(
    `SELECT j.job_id, j.title, j.employment_type, j.deadline_at, j.updated_at, p.name AS place_name, o.display_name AS employer_name
       FROM ext_jobs j
       JOIN ext_places p ON p.place_id = j.place_id
       LEFT JOIN ext_orgs o ON o.org_id = j.org_id
      WHERE p.zukan_place_id IN (${marks})
        AND j.status = 'active'
        AND ${jobSourcedAt(`?${allPlaceIds.length + 1}`)}
      ORDER BY COALESCE(j.deadline_at, j.updated_at) DESC, j.job_id DESC
      LIMIT 40`,
  ).bind(...allPlaceIds, jstDay(deps.now ?? new Date())).all<{
    job_id: string;
    title: string;
    employment_type: string | null;
    deadline_at: string | null;
    updated_at: string;
    place_name: string | null;
    employer_name: string | null;
  }>());

  const jobIds = extJobs.map((j) => j.job_id);
  const jobSourcesMap = new Map<string, Array<{ sourceName: string; url: string }>>();
  if (jobIds.length > 0) {
    const jMarks = jobIds.map((_, i) => `?${i + 1}`).join(",");
    const jRefs = await safeAll(() => db.prepare(
      `SELECT s.item_id AS job_id, rr.url AS url, ss.name AS source_name
         FROM ext_item_sources s
         JOIN ext_source_records rr ON rr.record_id = s.record_id
         JOIN ext_sources ss ON ss.source_id = rr.source_id
        WHERE s.item_kind = 'job' AND s.item_id IN (${jMarks})
          AND rr.gone_at IS NULL AND ss.enabled = 1 AND ss.terms_status <> 'blocked'`,
    ).bind(...jobIds).all<{ job_id: string; url: string; source_name: string }>());
    for (const ref of jRefs) {
      const list = jobSourcesMap.get(ref.job_id) ?? [];
      if (!list.some((x) => x.sourceName === ref.source_name && x.url === ref.url)) {
        list.push({ sourceName: ref.source_name, url: ref.url });
        jobSourcesMap.set(ref.job_id, list);
      }
    }
  }

  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const feed: OrgFeedItem[] = [];

  for (const ev of zukanEvents) {
    const timing = eventTiming({ startedAt: ev.started_at, endedAt: ev.ended_at }, lang);
    const placeName = placeNameById.get(ev.field_id) ?? parent.canonical_name;
    feed.push({
      id: ev.session_id,
      kind: "event",
      badgeLabel: tr(lang, "行事の告知", "Event"),
      title: ev.title,
      dateText: jstDayShort(ev.started_at, lang) || timing.whenLabel,
      metaText: [timing.whenLabel, placeName].filter(Boolean).join(lang === "ja" ? " ・ " : " · "),
      href: `${prefix}/events/${encodeURIComponent(ev.session_id)}/preview`,
      external: false,
      sourceLine: null,
      mediationNote: null,
      sortAt: ev.started_at,
    });
  }

  for (const ev of extEvents) {
    const fetched = jstDayShort(ev.fetched_at, lang);
    const timing = eventTiming({ startedAt: ev.starts_at, endedAt: ev.ends_at }, lang);
    const srcText = tr(lang, `出典：${ev.source_name}（${fetched}に取得）`, `Source: ${ev.source_name} (fetched ${fetched})`);
    feed.push({
      id: ev.event_id,
      kind: "event",
      badgeLabel: tr(lang, "行事の告知", "Event"),
      title: ev.title,
      dateText: jstDayShort(ev.starts_at, lang) || timing.whenLabel,
      metaText: [timing.whenLabel, ev.place_name, ev.organizer_name].filter(Boolean).join(lang === "ja" ? " ・ " : " · "),
      href: ev.url,
      external: true,
      sourceLine: srcText,
      mediationNote: null,
      sortAt: ev.starts_at,
    });
  }

  for (const job of extJobs) {
    const refs = jobSourcesMap.get(job.job_id) ?? [];
    const distinctNames = [...new Set(refs.map((r) => r.sourceName))];
    const firstUrl = refs[0]?.url ?? `${prefix}/places/${encodeURIComponent(parent.place_id)}`;
    const sortAt = job.deadline_at && job.deadline_at >= "2000" ? `${job.deadline_at}T00:00:00Z` : job.updated_at;
    const deadlineText = job.deadline_at ? tr(lang, `しめ切り ${job.deadline_at}`, `Deadline ${job.deadline_at}`) : null;
    const metaParts = [job.employer_name, job.place_name, job.employment_type, deadlineText].filter(Boolean);
    feed.push({
      id: job.job_id,
      kind: "recruit",
      badgeLabel: tr(lang, "募集", "Hiring"),
      title: job.title,
      dateText: jstDayShort(sortAt, lang) || job.deadline_at || "",
      metaText: metaParts.join(lang === "ja" ? " ・ " : " · "),
      href: firstUrl,
      external: refs.length > 0,
      sourceLine: distinctNames.length > 0 ? tr(lang, `掲載元 ${distinctNames.length}つ：${distinctNames.join("・")}`, `Sources (${distinctNames.length}): ${distinctNames.join(", ")}`) : null,
      mediationNote: tr(lang, "応募は元のページから（ZUKANは仲介しません）", "Apply on the original page (ZUKAN does not mediate)."),
      sortAt,
    });
  }

  feed.sort((a, b) => (a.sortAt > b.sortAt ? -1 : a.sortAt < b.sortAt ? 1 : a.id > b.id ? -1 : a.id < b.id ? 1 : 0));

  const areaLabel = [parent.prefecture, parent.municipality].filter(Boolean).join("") || null;
  return {
    slug: config.slug,
    parentPlaceId: parent.place_id,
    displayName: parent.canonical_name,
    areaLabel,
    localityLabel: parent.locality_label ?? null,
    summary: parent.public_summary ?? config.defaultSummary ?? null,
    hqAddress: config.hqAddress ?? parent.locality_label ?? null,
    hqPhone: config.hqPhone ?? null,
    hqWork: config.hqWork ?? null,
    placeTotal: Math.max(childPlaces.length, 1),
    recordTotal: distinctObs.size,
    photos,
    childPlaces,
    feed,
  };
}

const ORG_CSS = `
.org-col{max-width:1080px;margin:0 auto}
.org-crumb{display:flex;align-items:center;gap:6px;font-size:14.5px;font-weight:700;color:#55615a;line-height:1.6;flex-wrap:wrap;margin-top:8px}
.org-crumb svg{width:16px;height:16px;color:#143f2e;flex:none}
.org-name{font-size:30px;font-weight:800;letter-spacing:-.02em;line-height:1.32;color:#17211b;margin:10px 0 0;overflow-wrap:anywhere}
.org-name-long{font-size:24px;line-height:1.4}
@media(min-width:960px){.org-name:not(.org-name-long){font-size:36px;line-height:1.3}}
.org-pmeta{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13.5px;font-weight:600;color:#55615a;flex-wrap:wrap}
.org-pmeta svg{width:15px;height:15px;color:#143f2e;flex:none}
.org-face-photo{margin-top:16px}
.org-face-band{display:grid;gap:8px}
.org-face-band.is-one{grid-template-columns:1fr}
.org-face-band.is-two{grid-template-columns:repeat(2,minmax(0,1fr))}
.org-face-band.is-three{grid-template-columns:repeat(3,minmax(0,1fr))}
.org-face-photo img{width:100%;height:216px;object-fit:cover;display:block;border-radius:14px}
.org-face-band.is-two img{height:148px;border-radius:12px}
.org-face-band.is-three img{height:112px;border-radius:10px}
@media(min-width:960px){.org-face-band.is-one img{height:320px;border-radius:16px}.org-face-band.is-two img{height:200px;border-radius:14px}.org-face-band.is-three img{height:168px;border-radius:12px}}
.org-face-cap{font-size:12.5px;color:#55615a;font-weight:600;margin-top:6px;line-height:1.5}
.org-desc{font-size:16px;line-height:1.8;margin:14px 0 0;color:#17211b;max-width:640px}
.org-strip{display:flex;border-top:1px solid #dde2dc;border-bottom:1px solid #dde2dc;padding:15px 0 14px;margin-top:20px}
.org-strip>div{flex:1;min-width:0}
.org-strip>div+div{border-left:1px solid #e3e7e1;padding-left:16px}
.org-strip .org-n{font-size:24px;font-weight:800;letter-spacing:-.01em;line-height:1.15;color:#17211b}
.org-strip .org-u{font-size:14.5px;font-weight:700;margin-left:2px}
.org-strip .org-k{font-size:12.5px;color:#55615a;font-weight:600;margin-top:4px;line-height:1.5}
.org-cols{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;margin-top:10px}
@media(min-width:960px){.org-cols{grid-template-columns:minmax(0,1fr) 324px;gap:36px;margin-top:16px}}
.org-rail{display:grid;gap:16px;align-content:start}
@media(min-width:960px){.org-rc{background:#f7f7f3;border-radius:16px;padding:18px}}
.org-h{font-size:20px;font-weight:800;letter-spacing:-.01em;color:#17211b;display:flex;align-items:baseline;gap:8px;margin:28px 0 12px}
@media(min-width:960px){.org-rc .org-h{font-size:16px;margin:0 0 8px}}
.org-cnt{font-size:13px;color:#68746c;font-weight:600}
.org-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #dde2dc;text-decoration:none;color:inherit;min-height:56px}
.org-row:last-child{border-bottom:none}
.org-row-b{flex:1;min-width:0}
.org-row-n{font-size:16px;font-weight:700;line-height:1.45;color:#17211b;display:block}
.org-cat{display:inline-flex;font-size:12.5px;font-weight:700;color:#143f2e;background:#e9f0eb;border-radius:999px;padding:2.5px 9px;white-space:nowrap;margin-top:4px}
.org-row-m{font-size:13.5px;color:#55615a;margin-top:3px;line-height:1.55}
.org-feed-row{display:block;padding:14px 0;border-bottom:1px solid #dde2dc;text-decoration:none;color:inherit}
.org-feed-row:last-child{border-bottom:none}
.org-badge{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:800;border-radius:999px;padding:4px 10px;white-space:nowrap;border:1px solid transparent}
.org-badge-event{background:#eaf3ec;border-color:#c4dcc9;color:#146c43}
.org-badge-recruit{background:#eaf1fa;border-color:#c4d6ee;color:#0055ad}
.org-feed-meta{font-size:13px;color:#55615a;font-weight:600}
.org-feed-title{font-size:16.5px;font-weight:800;line-height:1.48;margin-top:6px;color:#17211b}
.org-feed-body{font-size:14px;color:#55615a;line-height:1.65;margin-top:4px}
.org-feed-src{font-size:13px;color:#55615a;margin-top:5px}
.org-feed-ext{color:#143f2e;font-weight:700;text-decoration:underline}
.org-kv{display:flex;gap:14px;padding:11px 0;border-bottom:1px solid #dde2dc;font-size:14.5px;line-height:1.6}
.org-kv:last-child{border-bottom:none}
.org-kk{width:64px;flex:none;color:#55615a;font-weight:700}
.org-vv{flex:1;min-width:0;color:#17211b;overflow-wrap:anywhere}
.org-src-note{font-size:13px;color:#55615a;line-height:1.6;margin:10px 0 0}
`;

const PIN_ICON = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.4-6.5-10.3A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.7C18.5 15.6 12 21 12 21z"/><circle cx="12" cy="10.6" r="2.3"/></svg>';

export function renderOrgPageV1(options: {
  data: OrgPageData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const { data, lang } = options;
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const pagePath = `${prefix}/orgs/${encodeURIComponent(data.slug)}`;
  const isLongName = Array.from(data.displayName).length > 12;

  const photoBandCls = data.photos.length === 1 ? "is-one" : data.photos.length === 2 ? "is-two" : "is-three";
  const photoHtml = data.photos.length > 0
    ? `<div class="org-face-photo" data-org-shelf="photos"><div class="org-face-band ${photoBandCls}">${data.photos.map((p) => {
        const cap = [p.placeName, jstDayShort(p.observedAt, lang)].filter(Boolean).join(lang === "ja" ? " ・ " : " · ");
        return `<a href="${esc(`${prefix}/observations/${encodeURIComponent(p.observationId)}`)}" style="text-decoration:none;color:inherit"><img src="${esc(p.url)}" alt="${esc(p.placeName)}" loading="lazy"><div class="org-face-cap">${esc(cap)}</div></a>`;
      }).join("")}</div></div>`
    : "";

  const stats: string[] = [
    `<div><div class="org-n">${data.placeTotal}<span class="org-u">${tr(lang, "か所", " places")}</span></div><div class="org-k">${tr(lang, "場所と拠点", "Places & sites")}</div></div>`,
  ];
  if (data.recordTotal > 0) {
    stats.push(`<div><div class="org-n">${data.recordTotal}<span class="org-u">${tr(lang, "件", " records")}</span></div><div class="org-k">${tr(lang, "公開記録", "Public records")}</div></div>`);
  }
  if (data.feed.length > 0) {
    stats.push(`<div><div class="org-n">${data.feed.length}<span class="org-u">${tr(lang, "件", " posts")}</span></div><div class="org-k">${tr(lang, "行事・募集", "Events & hiring")}</div></div>`);
  }

  const displayedFeed = data.feed.slice(0, ORG_FEED_DISPLAY_MAX);
  const feedHtml = displayedFeed.length > 0
    ? `<section data-org-shelf="feed"><h2 class="org-h">${tr(lang, "発信", "Updates")}<span class="org-cnt">${data.feed.length}${tr(lang, "件", "")}</span></h2><div>${displayedFeed.map((item) => {
        const badgeCls = item.kind === "recruit" ? "org-badge-recruit" : "org-badge-event";
        const linkPart = item.external
          ? `<div class="org-feed-src">${esc(item.sourceLine ?? "")} <a class="org-feed-ext" href="${esc(item.href)}" target="_blank" rel="noopener noreferrer">${tr(lang, "元のページへ", "Original page")}</a></div>`
          : `<div class="org-feed-src"><a class="org-feed-ext" href="${esc(item.href)}">${tr(lang, "詳細を見る", "Details")}</a></div>`;
        const med = item.mediationNote ? `<div class="org-feed-src">${esc(item.mediationNote)}</div>` : "";
        return `<article class="org-feed-row" data-org-feed="${esc(item.id)}">
          <div style="display:flex;align-items:center;gap:9px"><span class="org-badge ${badgeCls}">${esc(item.badgeLabel)}</span>${item.dateText ? `<span class="org-feed-meta">${esc(item.dateText)}</span>` : ""}</div>
          <div class="org-feed-title">${esc(item.title)}</div>
          ${item.metaText ? `<p class="org-feed-body">${esc(item.metaText)}</p>` : ""}
          ${linkPart}${med}
        </article>`;
      }).join("")}</div><p class="org-src-note">${tr(lang, "この団体・場所に紐づく行事と募集を新しい順にまとめています。", "Events and openings linked to this organization are shown newest first.")}</p></section>`
    : "";

  const placesList: OrgPlaceItem[] = data.childPlaces.length > 0
    ? data.childPlaces
    : [{ placeId: data.parentPlaceId, name: data.displayName, categoryLabel: null, locality: data.localityLabel }];
  const shownPlaces = placesList.slice(0, ORG_PLACE_DISPLAY_MAX);
  const placesHeading = data.childPlaces.length > 0
    ? tr(lang, "関わる場所・施設", "Places & facilities")
    : tr(lang, "中心となる場所", "Primary place");
  const placesHtml = `<section class="org-rc" data-org-shelf="places"><h2 class="org-h">${placesHeading}<span class="org-cnt">${placesList.length}${tr(lang, "件", "")}</span></h2><div>${shownPlaces.map((p) => {
    return `<a class="org-row" data-org-place="${esc(p.placeId)}" href="${esc(`${prefix}/places/${encodeURIComponent(p.placeId)}`)}"><span class="org-row-b"><span class="org-row-n">${esc(p.name)}</span>${p.categoryLabel ? `<div><span class="org-cat">${esc(p.categoryLabel)}</span></div>` : ""}${p.locality ? `<div class="org-row-m">${esc(p.locality)}</div>` : ""}</span>${CHEV_ICON}</a>`;
  }).join("")}</div></section>`;

  const infoRows: Array<[string, string]> = [];
  if (data.hqAddress) infoRows.push([tr(lang, "所在地", "Location"), data.hqAddress]);
  if (data.hqPhone) infoRows.push([tr(lang, "電話", "Phone"), data.hqPhone]);
  if (data.hqWork) infoRows.push([tr(lang, "活動", "Focus"), data.hqWork]);
  const infoHtml = infoRows.length > 0
    ? `<section class="org-rc" data-org-shelf="info"><h2 class="org-h">${tr(lang, "基本情報", "Overview")}</h2><div>${infoRows.map(([k, v]) => `<div class="org-kv"><div class="org-kk">${esc(k)}</div><div class="org-vv">${esc(v)}</div></div>`).join("")}</div></section>`
    : "";

  const body = `<div class="iv-col org-col" data-org-page="${esc(data.slug)}">
    ${headBar(`${prefix}/places/${encodeURIComponent(data.parentPlaceId)}`, lang)}
    <div class="org-crumb">${PIN_ICON}${esc(data.areaLabel ? `${data.areaLabel}の` : "")}${tr(lang, "会社・団体", "Organization")}</div>
    <h1 class="org-name${isLongName ? " org-name-long" : ""}">${esc(data.displayName)}</h1>
    ${data.localityLabel ? `<div class="org-pmeta">${PIN_ICON}${esc(data.localityLabel)}</div>` : ""}
    ${photoHtml}
    ${data.summary ? `<p class="org-desc">${esc(data.summary)}</p>` : ""}
    <div class="org-strip" data-org-strip="1">${stats.join("")}</div>
    <div class="org-cols">
      <div>${feedHtml}</div>
      <div class="org-rail">${placesHtml}${infoHtml}</div>
    </div>
  </div>`;

  return shell({
    seo: {
      title: `${data.displayName}（${tr(lang, "会社・団体", "Organization")}） | ZUKAN`,
      description: data.summary ?? `${data.displayName}`,
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: `/orgs/${encodeURIComponent(data.slug)}`,
      image: data.photos[0]?.url ?? null,
    },
    title: data.displayName,
    extraCss: EXTRA_CSS + ORG_CSS,
    lang,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: pagePath,
    body,
    cspNonce: options.cspNonce,
    script: shareScript(lang),
  });
}
