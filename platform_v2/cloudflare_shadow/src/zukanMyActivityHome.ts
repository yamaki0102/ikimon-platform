import type { Env } from "./core/env";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { ZUKAN_SUBPAGE_CSS } from "./zukanSubpageUi";
import { NEUTRAL_TAXON_FALLBACK_JA, isWeakTaxonLabel, resolveTaxonNamesForObservations } from "./taxonNameResolver";
import { renderIdentifyHomeEntry } from "./identifyHomeEntry";

type Lang = "ja" | "en" | "es" | "pt-br";
type Db = Env["OBS_DB"] | Env["CORE_DB"];

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type ActivityHomePlace = {
  subscriptionId: string;
  targetType: string;
  targetId: string;
  label: string;
  href: string;
  todayCount: number;
  photoUrl: string | null;
  summary: string | null;
};

export type ActivityHomeRecord = {
  observationId: string;
  title: string;
  observedAt: string;
  dateLabel: string;
  placeName: string | null;
  thumbUrl: string | null;
};

export type ActivityHomeData = {
  state: "normal" | "new" | "nowatch" | "watchzero";
  watchedPlaces: ActivityHomePlace[];
  recentRecords: ActivityHomeRecord[];
  nearbyPlaces: Array<{ placeId: string; name: string; summary: string | null; photoUrl: string | null }>;
};

async function safeAll<T>(db: Db, sql: string, binds: readonly (string | number | null)[] = []): Promise<T[] | null> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return null;
  }
}

function todayJst(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function dottedDateJst(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")}`;
}

function safeHref(raw: unknown, fallback: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.startsWith("/") && !value.startsWith("//") && !/[\r\n]/u.test(value)) return value;
  return fallback;
}

function placeHref(prefix: string, targetType: string, targetId: string): string {
  if (targetType === "place" || targetType === "field") return `${prefix}/places/${encodeURIComponent(targetId)}`;
  return `${prefix}/map?tab=places`;
}

type PublicDayRow = {
  observation_id: string;
  observed_at: string;
  field_id?: string | null;
  place_id?: string | null;
  place_name?: string | null;
  place_summary?: string | null;
  area_label?: string | null;
  photo_key?: string | null;
};

async function loadTodayPublicRows(env: Env, db: Db, today: string): Promise<PublicDayRow[]> {
  const full = await safeAll<PublicDayRow>(
    db,
    `SELECT o.observation_id, o.observed_at, c.field_id AS field_id, p.place_id AS place_id,
            p.canonical_name AS place_name, p.public_summary AS place_summary,
            r.public_area_label AS area_label,
            (SELECT a.public_derivative_key FROM asset_ledger a
              WHERE a.observation_id = o.observation_id
                AND a.processing_state = 'uploaded'
                AND a.public_derivative_key IS NOT NULL
                AND a.exif_scrub_state = 'scrubbed'
                AND a.public_derivative_verified_at IS NOT NULL
                AND a.public_derivative_metadata_json IS NOT NULL
                AND a.public_derivative_metadata_json NOT LIKE '%"scannedContainer":"svg+xml"%'
                AND a.public_derivative_metadata_json NOT LIKE '%"contentType":"image/svg%'
                AND a.mime LIKE 'image/%'
              ORDER BY COALESCE(a.public_ready_at, a.uploaded_at, '') DESC, a.asset_id ASC LIMIT 1) AS photo_key
       FROM observations o
       JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
       LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
       LEFT JOIN places p ON p.place_id = c.field_id
       LEFT JOIN observation_data_rights rt ON rt.visit_id = o.observation_id
      WHERE o.visibility = 'public'
        AND COALESCE(o.emergency_hidden, 0) = 0
        AND COALESCE(r.asset_count, 0) >= 0
        AND (rt.withdrawal_status IS NULL OR rt.withdrawal_status = 'active')
        AND date(o.observed_at, '+9 hours') = ?
      ORDER BY o.observed_at DESC, o.observation_id DESC
      LIMIT 1000`,
    [today]
  );
  if (full !== null) return full;
  return (await safeAll<PublicDayRow>(
    db,
    `SELECT o.observation_id, o.observed_at, c.field_id AS field_id, p.place_id AS place_id,
            p.canonical_name AS place_name, p.public_summary AS place_summary,
            r.public_area_label AS area_label
       FROM observations o
       JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
       LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
       LEFT JOIN places p ON p.place_id = c.field_id
       LEFT JOIN observation_data_rights rt ON rt.visit_id = o.observation_id
      WHERE o.visibility = 'public'
        AND COALESCE(o.emergency_hidden, 0) = 0
        AND COALESCE(r.asset_count, 0) >= 0
        AND (rt.withdrawal_status IS NULL OR rt.withdrawal_status = 'active')
        AND date(o.observed_at, '+9 hours') = ?
      ORDER BY o.observed_at DESC, o.observation_id DESC
      LIMIT 1000`,
    [today]
  )) ?? [];
}

async function loadPlaceInfo(env: Env, prefix: string, targetType: string, targetId: string): Promise<{ name: string | null; summary: string | null; photoUrl: string | null }> {
  void prefix; void targetType;
  let rows = (await safeAll<{ canonical_name?: string | null; public_summary?: string | null; photo_key?: string | null }>(
    env.OBS_DB,
    `SELECT p.canonical_name, p.public_summary,
            (SELECT a.public_derivative_key FROM observations o
               JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
               JOIN asset_ledger a ON a.observation_id = o.observation_id
              WHERE o.observation_id IN (SELECT visit_id FROM civic_observation_contexts WHERE field_id = p.place_id)
                AND o.visibility = 'public' AND COALESCE(o.emergency_hidden, 0) = 0
                AND COALESCE(r.asset_count, 0) >= 0 AND a.public_derivative_key IS NOT NULL
                AND a.processing_state = 'uploaded' AND a.exif_scrub_state = 'scrubbed' AND a.mime LIKE 'image/%'
                AND NOT EXISTS (SELECT 1 FROM observation_data_rights rt WHERE rt.visit_id = o.observation_id AND rt.withdrawal_status IS NOT NULL AND rt.withdrawal_status <> 'active')
              ORDER BY COALESCE(a.public_ready_at, a.uploaded_at, '') DESC, o.observed_at DESC, o.observation_id ASC LIMIT 1) AS photo_key
       FROM places p WHERE p.place_id = ? AND p.public_profile_status = 'published' LIMIT 1`,
    [targetId]
  )) ?? [];
  if (rows.length === 0) {
    rows = (await safeAll<{ canonical_name?: string | null; public_summary?: string | null; photo_key?: string | null }>(
      env.OBS_DB,
      `SELECT p.canonical_name, p.public_summary, NULL AS photo_key
         FROM places p WHERE p.place_id = ? AND p.public_profile_status = 'published' LIMIT 1`,
      [targetId]
    )) ?? [];
  }
  if (rows.length === 0) {
    rows = (await safeAll<{ canonical_name?: string | null; public_summary?: string | null; photo_key?: string | null }>(
      env.OBS_DB,
      `SELECT p.canonical_name, NULL AS public_summary, NULL AS photo_key
         FROM places p WHERE p.place_id = ? LIMIT 1`,
      [targetId]
    )) ?? [];
  }
  const row = rows[0];
  return {
    name: row?.canonical_name?.trim() || null,
    summary: row?.public_summary?.trim() || null,
    photoUrl: row?.photo_key ? `/${String(row.photo_key).replace(/^\/+/, "")}` : null,
  };
}

async function loadNearbyPlaces(env: Env, prefix: string): Promise<ActivityHomeData["nearbyPlaces"]> {
  let rows = (await safeAll<{ place_id?: string | null; canonical_name?: string | null; public_summary?: string | null }>(
    env.OBS_DB,
    `SELECT place_id, canonical_name, public_summary FROM places
      WHERE public_profile_status = 'published' AND (valid_to IS NULL OR valid_to = '')
      ORDER BY updated_at DESC LIMIT 3`
  )) ?? [];
  if (rows.length === 0) {
    rows = (await safeAll<{ place_id?: string | null; canonical_name?: string | null; public_summary?: string | null }>(
      env.OBS_DB,
      `SELECT place_id, canonical_name, NULL AS public_summary FROM places LIMIT 3`
    )) ?? [];
  }
  const out: ActivityHomeData["nearbyPlaces"] = [];
  for (const row of rows.slice(0, 3)) {
    const id = String(row.place_id ?? "").trim();
    const name = String(row.canonical_name ?? "").trim();
    if (!id || !name) continue;
    const info = await loadPlaceInfo(env, prefix, "place", id).catch(() => ({ name, summary: null, photoUrl: null }));
    out.push({
      placeId: id,
      name: info.name || name,
      summary: String(row.public_summary ?? info.summary ?? "").trim() || null,
      photoUrl: info.photoUrl,
    });
  }
  return out;
}

async function loadOwnVisibleRecordCount(env: Env, userId: string): Promise<number | null> {
  const rows = await safeAll<{ n?: number | null }>(
    env.OBS_DB,
    `SELECT COUNT(*) AS n FROM observations o
      WHERE o.owner_user_id = ?
        AND COALESCE(o.emergency_hidden, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM observation_data_rights rt
          WHERE rt.visit_id = o.observation_id
            AND rt.withdrawal_status IS NOT NULL
            AND rt.withdrawal_status <> 'active')`,
    [userId]
  );
  if (rows !== null) return Number(rows[0]?.n ?? 0) || 0;
  const fallback = await safeAll<{ n?: number | null }>(
    env.OBS_DB,
    `SELECT COUNT(*) AS n FROM observations o
      WHERE o.owner_user_id = ? AND COALESCE(o.emergency_hidden, 0) = 0`,
    [userId]
  );
  return fallback !== null ? Number(fallback[0]?.n ?? 0) || 0 : null;
}

async function loadRecentOwnRecords(env: Env, userId: string, prefix: string): Promise<ActivityHomeRecord[]> {
  type Row = {
    observation_id: string;
    observed_at: string;
    taxon_label?: string | null;
    note?: string | null;
    public_area_label?: string | null;
    asset_id?: string | null;
  };
  let rows = await safeAll<Row>(
    env.OBS_DB,
    `SELECT o.observation_id, o.observed_at, o.taxon_label, o.note, o.public_area_label,
            (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' ORDER BY COALESCE(a.public_ready_at, a.uploaded_at, '') DESC LIMIT 1) AS asset_id
       FROM observations o
      WHERE o.owner_user_id = ? AND COALESCE(o.emergency_hidden, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM observation_data_rights rt
          WHERE rt.visit_id = o.observation_id
            AND rt.withdrawal_status IS NOT NULL
            AND rt.withdrawal_status <> 'active')
      ORDER BY o.observed_at DESC, o.observation_id DESC LIMIT 5`,
    [userId]
  );
  if (rows === null) {
    rows = (await safeAll<Row>(
      env.OBS_DB,
      `SELECT observation_id, observed_at, taxon_label, note, public_area_label
         FROM observations
        WHERE owner_user_id = ? AND COALESCE(emergency_hidden, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM observation_data_rights rt
            WHERE rt.visit_id = observation_id
              AND rt.withdrawal_status IS NOT NULL
              AND rt.withdrawal_status <> 'active')
        ORDER BY observed_at DESC, observation_id DESC LIMIT 5`,
      [userId]
    )) ?? [];
  }
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.observation_id);
  const marks = ids.map(() => "?").join(", ");
  const placeRows = (await safeAll<{ visit_id: string; canonical_name: string }>(
    env.OBS_DB,
    `SELECT c.visit_id, p.canonical_name FROM civic_observation_contexts c
       JOIN places p ON p.place_id = c.field_id
      WHERE c.visit_id IN (${marks}) AND p.public_profile_status = 'published'`,
    ids
  )) ?? [];
  const placeByObs = new Map(placeRows.map((r) => [r.visit_id, r.canonical_name]));
  const resolved = await resolveTaxonNamesForObservations(
    env.OBS_DB as never,
    rows.map((r) => ({ observationId: r.observation_id, observationTaxonLabel: r.taxon_label ?? null })),
    { includeAiCandidate: false }
  ).catch(() => new Map());
  const customTitles = new Map<string, string>();
  if (env.ASSET_BUCKET) {
    await Promise.all(rows.map(async (r) => {
      try {
        const obj = await env.ASSET_BUCKET!.get(`record-title/${r.observation_id}.json`);
        if (!obj?.body) return;
        const parsed = await new Response(obj.body).json() as { title?: unknown };
        if (typeof parsed?.title === "string" && parsed.title.trim()) customTitles.set(r.observation_id, parsed.title.trim());
      } catch { /* optional title object */ }
    }));
  }
  return rows.map((r) => {
    const name = resolved.get(r.observation_id);
    const resolvedName = name && (name.effectiveTaxonLabel || name.displayName !== NEUTRAL_TAXON_FALLBACK_JA) ? name.displayName : "";
    const noteLine = String(r.note ?? "").trim().split(/\r?\n/u).find((line) => line.trim().length > 0)?.trim() ?? "";
    const title = customTitles.get(r.observation_id)
      || resolvedName
      || (!isWeakTaxonLabel(noteLine) ? noteLine : "")
      || (r.taxon_label && !isWeakTaxonLabel(r.taxon_label) ? r.taxon_label.trim() : "")
      || "名前なしの記録";
    const placeName = String(placeByObs.get(r.observation_id) ?? "").trim()
      || String(r.public_area_label ?? "").trim()
      || null;
    return {
      observationId: r.observation_id,
      title,
      observedAt: r.observed_at,
      dateLabel: dottedDateJst(r.observed_at),
      placeName,
      thumbUrl: r.asset_id ? `/thumb/400/${encodeURIComponent(r.asset_id)}` : null,
    };
  });
}

export async function loadActivityHomeData(env: Env, userId: string, options: { now?: Date; lang?: Lang } = {}): Promise<ActivityHomeData> {
  const now = options.now ?? new Date();
  const lang: Lang = options.lang ?? "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const today = todayJst(now);
  const subs = (await safeAll<{
    subscription_id: string;
    target_type: string;
    target_id: string;
    label: string | null;
    href: string | null;
  }>(
    env.CORE_DB,
    `SELECT subscription_id, target_type, target_id, label, href
       FROM user_area_subscriptions
      WHERE user_id = ? AND is_active = 1 AND target_type IN ('place', 'field')
      ORDER BY updated_at DESC, subscription_id ASC LIMIT 5`,
    [userId]
  )) ?? [];
  const [todayRows, recentRecords, ownVisibleCount] = await Promise.all([
    subs.length > 0 ? loadTodayPublicRows(env, env.OBS_DB, today) : Promise.resolve([] as PublicDayRow[]),
    loadRecentOwnRecords(env, userId, prefix),
    loadOwnVisibleRecordCount(env, userId),
  ]);
  const bySub = new Map<string, Set<string>>();
  const urlBySub = new Map<string, string>();
  const placeInfoBySub = new Map<string, { name: string | null; summary: string | null; photoUrl: string | null }>();
  for (const sub of subs) {
    bySub.set(sub.subscription_id, new Set());
    urlBySub.set(sub.subscription_id, "");
  }
  for (const row of todayRows) {
    const keys = [row.field_id, row.place_id, row.place_name, row.area_label].map((v) => String(v ?? "").trim()).filter(Boolean);
    for (const sub of subs) {
      const targetMatch = keys.includes(sub.target_id) || (sub.label ? keys.includes(sub.label.trim()) : false);
      if (targetMatch) bySub.get(sub.subscription_id)?.add(row.observation_id);
      if (!urlBySub.get(sub.subscription_id) && targetMatch && row.photo_key) {
        urlBySub.set(sub.subscription_id, `/${String(row.photo_key).replace(/^\/+/, "")}`);
      }
    }
  }
  await Promise.all(subs.map(async (sub) => {
    if (sub.target_type === "place" || sub.target_type === "field") {
      placeInfoBySub.set(sub.subscription_id, await loadPlaceInfo(env, prefix, sub.target_type, sub.target_id).catch(() => ({ name: null, summary: null, photoUrl: null })));
    }
  }));
  const watchedPlaces: ActivityHomePlace[] = subs.map((sub) => {
    const info = placeInfoBySub.get(sub.subscription_id);
    return {
      subscriptionId: sub.subscription_id,
      targetType: sub.target_type,
      targetId: sub.target_id,
      label: String(sub.label ?? "").trim() || info?.name || sub.target_id,
      href: safeHref(sub.href, placeHref(prefix, sub.target_type, sub.target_id)),
      todayCount: bySub.get(sub.subscription_id)?.size ?? 0,
      photoUrl: info?.photoUrl ?? urlBySub.get(sub.subscription_id) ?? null,
      summary: info?.summary ?? null,
    };
  });
  const hasOwnRecords = ownVisibleCount === null ? recentRecords.length > 0 : ownVisibleCount > 0;
  const nearbyPlaces = hasOwnRecords ? [] : await loadNearbyPlaces(env, prefix);
  const state: ActivityHomeData["state"] = !hasOwnRecords
    ? "new"
    : watchedPlaces.length === 0
      ? "nowatch"
      : watchedPlaces.some((p) => p.todayCount > 0)
        ? "normal"
        : "watchzero";
  return { state, watchedPlaces, recentRecords, nearbyPlaces };
}

const ACTIVITY_HOME_CSS = `
.ah{display:grid;gap:18px;max-width:720px;margin:0 auto;width:100%;color:#17211b;min-width:0}
.ah-head{display:flex;align-items:center;gap:14px;padding:2px 0 10px;border-bottom:1px solid #dde2dc}
.ah-head .ah-title{font-weight:800;font-size:17px}
.ah-head .ah-right{margin-left:auto;display:flex;gap:16px;font-size:15px;font-weight:700}
.ah-head a,.ah-head a:visited{color:#17211b;text-decoration:none;min-height:44px;display:inline-flex;align-items:center}
.ah h1{margin:4px 0 0;font-size:28px;line-height:1.3;font-weight:800}
.ah h2{margin:14px 0 0;font-size:20px;line-height:1.35;font-weight:800}
.ah-lead{margin:0;font-size:16px;line-height:1.8;color:#17211b}
.ah p{margin:0}
.ah-row,.ah-row:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:10px 0;border-bottom:1px solid #dde2dc;color:#17211b;text-decoration:none}
.ah-thumb{flex:none;width:76px;height:76px;border-radius:14px;object-fit:cover;background:#eef1ed;display:grid;place-items:center;font-size:12.5px;color:#55615a;overflow:hidden}
img.ah-thumb{display:block}
.ah-row-main{flex:1;min-width:0;display:grid;gap:2px}
.ah-row-name{font-size:17px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
.ah-row-title{font-size:16px;font-weight:700;line-height:1.45;overflow-wrap:anywhere}
.ah-row-desc,.ah-row-meta{display:block;font-size:14.5px;color:#55615a;line-height:1.5;overflow-wrap:anywhere}
.ah-link,.ah-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143f2e;font-weight:700;text-underline-offset:4px}
.ah-btn,.ah-btn:visited{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 22px;border-radius:999px;border:0;background:#143f2e;color:#fff;font:inherit;font-weight:800;text-decoration:none}
.ah-export{display:grid;gap:4px;padding-top:8px;border-top:1px solid #dde2dc}
.ah-closing{margin:8px 0 0;text-align:center;color:#55615a;font-size:14px}
.ah :is(a,button):focus-visible{outline:3px solid #000;outline-offset:3px}
`;

export function renderActivityHomePage(options: {
  data: ActivityHomeData;
  lang: Lang;
  displayName?: string | null;
  avatarUrl?: string | null;
  searchQuery?: string;
  identifyCount?: number | null;
  cspNonce?: string | null;
}): string {
  const { data, lang } = options;
  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const t = (ja: string, en: string): string => (isEn ? en : ja);
  const placesHref = `${prefix}/map?tab=places`;
  const recordsHref = `${prefix}/profile/records`;
  const watchAllLabel = t("見守っている場所をすべて見る", "See all watched places");
  const recordsAllLabel = t("すべての記録を見る", "See all records");
  const placesLabel = t("場所を探す", "Find places");
  const added = new Set<string>();
  const link = (href: string, text: string): string => {
    added.add(text);
    return `<a class="ah-link ah-see-all" href="${esc(href)}">${esc(text)}</a>`;
  };
  const thumb = (url: string | null, label?: string): string => url
    ? `<img class="ah-thumb" src="${esc(url)}" alt="" loading="lazy" decoding="async">`
    : `<span class="ah-thumb" aria-hidden="true">${esc(label ?? t("写真なし", "No photo"))}</span>`;
  const placeRow = (name: string, desc: string, href: string | null, photoUrl: string | null, summary?: string | null): string => {
    const inner = `${thumb(photoUrl)}<span class="ah-row-main"><span class="ah-row-name">${esc(name)}</span>${summary ? `<span class="ah-row-desc">${esc(summary)}</span>` : ""}${desc ? `<span class="ah-row-desc">${esc(desc)}</span>` : ""}</span>`;
    return href ? `<a class="ah-row" href="${esc(href)}">${inner}</a>` : `<div class="ah-row">${inner}</div>`;
  };
  const recordRow = (r: ActivityHomeRecord): string => `<a class="ah-row" href="${esc(`${prefix}/observations/${encodeURIComponent(r.observationId)}`)}" data-cloudflare-owner-home-record data-cloudflare-home-record-id="${esc(r.observationId)}">${thumb(r.thumbUrl, t("写真なし", "No photo"))}<span class="ah-row-main"><span class="ah-row-title">${esc(r.title)}</span><span class="ah-row-meta">${esc([r.placeName, r.dateLabel].filter(Boolean).join(isEn ? " · " : "・"))}</span></span></a>`;

  const sections: string[] = [];
  if (data.state === "new") {
    sections.push(`<h1>${t("ようこそ", "Welcome")}</h1>
      <p class="ah-lead" data-library-empty="1">${t("最初の一歩は、身近な場所の様子を1件残すことです。写真でも、音声でも、メモでも残せます。", "The first step is to keep one record of a place close to you. You can use a photo, audio, or a note.")}</p>
      <p><a class="ah-btn" href="${esc(`${prefix}/record`)}">${t("記録をはじめる", "Start a record")}</a></p>
      <h2>${t("近くの場所", "Nearby places")}</h2>
      ${data.nearbyPlaces.length > 0
        ? data.nearbyPlaces.map((p) => placeRow(p.name, "", `${prefix}/places/${encodeURIComponent(p.placeId)}`, p.photoUrl, p.summary)).join("")
        : `<p class="ah-row-desc">${t("場所は、地図から探せます。", "You can find places on the map.")}</p>`}`);
  } else {
    sections.push(`<h1>${t("ホーム", "Home")}</h1>
      <h2>${t("見守っている場所の動き", "Updates from places you watch")}</h2>`);
    if (data.watchedPlaces.length === 0) {
      sections.push(`<p class="ah-lead" data-library-empty="1">${t("見守っている場所はまだありません。場所のページで「見守る」を押すと、その場所の新しい記録がここに届きます。", "You are not watching any places yet. Press Watch on a place page and its new records will arrive here.")}</p>`);
    } else {
      sections.push(data.watchedPlaces.map((p) => {
        const desc = p.todayCount > 0
          ? t(`今日公開された新しい記録 ${p.todayCount}件`, `${p.todayCount} new ${p.todayCount === 1 ? "record" : "records"} published today`)
          : t("今日公開された新しい記録はありません", "No new records published today");
        return placeRow(p.label, desc, p.href, p.photoUrl);
      }).join(""));
      sections.push(link(placesHref, watchAllLabel));
    }
    sections.push(`<h2>${t("自分の最近の記録", "Your recent records")}</h2>`);
    if (data.recentRecords.length > 0) {
      sections.push(data.recentRecords.slice(0, 5).map(recordRow).join(""));
      sections.push(link(recordsHref, recordsAllLabel));
    } else {
      sections.push(`<p class="ah-lead">${t("まだ記録がありません。", "No records yet.")}</p>`);
    }
  }
  const footerLinks: string[] = [];
  if (!added.has(watchAllLabel)) footerLinks.push(link(placesHref, watchAllLabel));
  if (!added.has(recordsAllLabel)) footerLinks.push(link(recordsHref, recordsAllLabel));
  if (!added.has(placesLabel)) footerLinks.push(link(placesHref, placesLabel));
  const exportHtml = footerLinks.length > 0 ? `<nav class="ah-export" aria-label="${t("記録と場所の入口", "Records and places")}">${footerLinks.join("")}</nav>` : "";

  const identifyCount = typeof options.identifyCount === "number" && Number.isFinite(options.identifyCount) && options.identifyCount >= 1 ? Math.floor(options.identifyCount) : 0;
  const identifyHtml = identifyCount >= 1 ? renderIdentifyHomeEntry(identifyCount, lang) : "";
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACTIVITY_HOME_CSS}</style>
    <section class="ah" data-activity-home="1" data-home-state="${esc(data.state)}">
      <header class="ah-head"><span class="ah-title">${t("ホーム", "Home")}</span><span class="ah-right"><a href="${esc(`${prefix}/profile/notifications`)}">${t("お知らせ", "Notices")}</a><a href="${esc(`${prefix}/profile/settings`)}">${t("アカウント", "Account")}</a></span></header>
      ${identifyHtml}
      ${sections.join("\n")}
      ${exportHtml}
      <p class="ah-closing">${t("ここまで", "That is all")}</p>
    </section>`;

  return renderZukanCommonShell({
    lang,
    title: t("ホーム", "Home"),
    activeNav: "library",
    authenticated: true,
    displayName: options.displayName ?? null,
    avatarUrl: options.avatarUrl ?? null,
    searchAction: `${prefix}/`,
    searchQuery: options.searchQuery ?? "",
    bodyHtml: body,
    pathname: `${prefix}/`,
    cspNonce: options.cspNonce ?? undefined,
  });
}
