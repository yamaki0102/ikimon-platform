import type { Env } from "./core/env";
import { assertSameOriginRequest, escapeHtml, json, newId, readJson } from "./core/http";
import { publicLangFromPath, readCompatibleSession } from "./core/shared";
import { legacyImportDisplayName, loadLegacyImportNames, resolveWeakLabels } from "./legacyImportNames";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { ZUKAN_SUBPAGE_CSS, renderSubpageHeader, renderSubpageRow } from "./zukanSubpageUi";
import { isAutoAssignedFieldName } from "./zukanEntryScreens";

type Lang = "ja" | "en" | "es" | "pt-br";
const pfx = (lang: Lang): string => (lang === "ja" ? "/ja" : `/${lang}`);
const esc = escapeHtml;
const CHEV = '<svg class="zt-sp-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

const jpDate = (value: string | null | undefined, withTime = false, en = false): string => {
  const time = Date.parse(value ?? "");
  if (!Number.isFinite(time)) return "";
  const opt: Intl.DateTimeFormatOptions = withTime
    ? { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }
    : { month: "long", day: "numeric", timeZone: "Asia/Tokyo" };
  if (en) return new Intl.DateTimeFormat("en", { ...opt, month: "short" }).format(new Date(time));
  const parts = new Intl.DateTimeFormat("ja", opt).formatToParts(new Date(time));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return withTime ? `${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")}` : `${get("month")}月${get("day")}日`;
};

type Db = Env["OBS_DB"];
export type AccountNotice = AlertItem & { photoUrl?: string | null; recordObservedAt?: string | null };
export type PendingPlaceAction = { recordId: string; observedAt: string; dateLabel: string; href: string };
export type NoticesPageOptions = {
  pending?: PendingPlaceAction | null;
  loadError?: boolean;
  checkedAt?: string | Date | null;
  accountHref?: string;
  now?: Date;
};
export type PlaceCandidate = { placeId: string; name: string };
export type PlaceConfirmationData = {
  recordId: string;
  title: string;
  observedAt: string;
  dateLabel: string;
  candidates: PlaceCandidate[];
};
type HubRecord = { id: string; title: string; observedAt: string; visibility: string; area: string | null; assetId: string | null };

export type ProfileMonthlyCount = { key: string; year: number; month: number; label: string; count: number };
export type ProfilePlaceSummary = { placeId: string | null; name: string; count: number; assetId: string | null };

export type ProfileHubData = {
  userId?: string;
  displayName: string;
  hasAvatar?: boolean;
  bio: string;
  recordCount: number;
  publicRecordCount: number;
  savedPlaceCount: number;
  joinedEventCount: number;
  unreadCount: number;
  records: HubRecord[];
  speciesCount?: number;
  placeCount?: number;
  monthlyCounts?: ProfileMonthlyCount[];
  monthlyRangeLabel?: string;
  topPlaces?: ProfilePlaceSummary[];
};

const num = (row: { n?: number } | null | undefined): number => Number(row?.n ?? 0) || 0;

async function safeProfileRows<T>(db: Db, sql: string, binds: readonly (string | number | null)[]): Promise<T[]> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return [];
  }
}

function jstMonthKey(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) {
    const m = /^(\d{4})-(\d{2})/u.exec(value);
    return m ? `${m[1]}-${m[2]}` : "";
  }
  const d = new Date(time + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function dottedDateJst(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")}`;
}

function buildMonthlyCounts(rows: Array<{ observed_at: string }>, now: Date): { counts: ProfileMonthlyCount[]; rangeLabel: string } {
  const byKey = new Map<string, number>();
  for (const row of rows) {
    const key = jstMonthKey(row.observed_at);
    if (key) byKey.set(key, (byKey.get(key) ?? 0) + 1);
  }
  let endKey = [...byKey.keys()].sort().at(-1) ?? "";
  if (!endKey) endKey = jstMonthKey(now.toISOString());
  const endMatch = /^(\d{4})-(\d{2})$/u.exec(endKey);
  const endYear = endMatch ? Number(endMatch[1]) : now.getUTCFullYear();
  const endMonth = endMatch ? Number(endMatch[2]) : now.getUTCMonth() + 1;
  const months: Array<{ year: number; month: number; key: string }> = [];
  let y = endYear;
  let m = endMonth;
  for (let i = 0; i < 6; i += 1) {
    months.unshift({ year: y, month: m, key: `${y}-${String(m).padStart(2, "0")}` });
    m -= 1;
    if (m <= 0) { m = 12; y -= 1; }
  }
  const first = months[0]!;
  const last = months[months.length - 1]!;
  const jaRange = first.year === last.year
    ? `${first.year}年${first.month}月〜${last.month}月`
    : `${first.year}年${first.month}月〜${last.year}年${last.month}月`;
  return {
    counts: months.map((item) => ({ ...item, label: `${item.month}月`, count: byKey.get(item.key) ?? 0 })),
    rangeLabel: jaRange,
  };
}

export async function loadProfileHubData(
  env: { OBS_DB: Db; CORE_DB: Db },
  session: { userId: string; displayName?: string | null }
): Promise<ProfileHubData> {
  const uid = session.userId;
  const [recordCount, publicRecordCount, joined, saved, unread, bioRow, coreBio, recs, summaryRows] = await Promise.all([
    env.OBS_DB.prepare("SELECT COUNT(*) AS n FROM observations WHERE owner_user_id = ?").bind(uid).first<{ n: number }>().catch(() => null),
    env.OBS_DB.prepare(
      `SELECT COUNT(*) AS n FROM observations o WHERE o.owner_user_id = ? AND o.visibility = 'public' AND o.emergency_hidden = 0
         AND NOT EXISTS (SELECT 1 FROM observation_data_rights rights WHERE rights.visit_id = o.observation_id AND rights.withdrawal_status IS NOT NULL AND rights.withdrawal_status <> 'active')`
    ).bind(uid).first<{ n: number }>().catch(() => null),
    env.OBS_DB.prepare("SELECT COUNT(DISTINCT session_id) AS n FROM observation_event_participants WHERE user_id = ?").bind(uid).first<{ n: number }>().catch(() => null),
    env.CORE_DB.prepare("SELECT COUNT(*) AS n FROM user_saved_items WHERE user_id = ? AND state = 'saved' AND object_kind = 'place'").bind(uid).first<{ n: number }>().catch(() => null),
    env.CORE_DB.prepare("SELECT COUNT(*) AS n FROM alert_deliveries WHERE user_id = ? AND acknowledged_at IS NULL").bind(uid).first<{ n: number }>().catch(() => null),
    env.OBS_DB.prepare("SELECT bio, display_name FROM user_account_settings WHERE user_id = ?").bind(uid).first<{ bio: string | null; display_name?: string | null }>().catch(() => null),
    env.CORE_DB.prepare("SELECT profile_bio, avatar_object_key FROM user_profiles WHERE user_id = ?").bind(uid).first<{ profile_bio: string | null; avatar_object_key: string | null }>().catch(() => null),
    env.OBS_DB
      .prepare(
        `SELECT o.observation_id AS id, o.taxon_label AS title, o.observed_at AS observed_at, o.visibility AS visibility, o.public_area_label AS area,
                (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' LIMIT 1) AS asset_id
           FROM observations o WHERE o.owner_user_id = ? ORDER BY o.observed_at DESC LIMIT 12`
      )
      .bind(uid)
      .all<{ id: string; title: string | null; observed_at: string; visibility: string; area: string | null; asset_id: string | null }>()
      .then((r) => r.results)
      .catch(() => [] as Array<{ id: string; title: string | null; observed_at: string; visibility: string; area: string | null; asset_id: string | null }>),
    safeProfileRows<{ observation_id: string; taxon_label: string | null; observed_at: string; public_area_label: string | null; place_id: string | null; place_name: string | null; asset_id: string | null }>(
      env.OBS_DB,
      `SELECT o.observation_id, o.taxon_label, o.observed_at, o.public_area_label,
              c.field_id AS place_id, p.canonical_name AS place_name,
              (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' LIMIT 1) AS asset_id
         FROM observations o
         LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
         LEFT JOIN places p ON p.place_id = c.field_id AND p.public_profile_status = 'published'
        WHERE o.owner_user_id = ? ORDER BY o.observed_at DESC, o.observation_id DESC LIMIT 5000`,
      [uid]
    ),
  ]);
  const extraRows = summaryRows.length > 0 ? summaryRows : await safeProfileRows<typeof summaryRows[number]>(
    env.OBS_DB,
    `SELECT o.observation_id, o.taxon_label, o.observed_at, o.public_area_label,
            NULL AS place_id, NULL AS place_name,
            (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' LIMIT 1) AS asset_id
       FROM observations o WHERE o.owner_user_id = ? ORDER BY o.observed_at DESC, o.observation_id DESC LIMIT 5000`,
    [uid]
  );
  const importNames = await loadLegacyImportNames(env.OBS_DB, extraRows.filter((r) => isWeakTaxonLabel(r.taxon_label)).map((r) => r.observation_id))
    .catch(() => new Map());
  const confirmedSpecies = new Set<string>();
  for (const row of extraRows) {
    let confirmed = "";
    if (!isWeakTaxonLabel(row.taxon_label)) confirmed = String(row.taxon_label ?? "").trim();
    else {
      const imported = legacyImportDisplayName(importNames.get(row.observation_id));
      if (imported) confirmed = imported.trim();
    }
    if (confirmed) confirmedSpecies.add(confirmed.toLocaleLowerCase("ja"));
  }
  const placeMap = new Map<string, ProfilePlaceSummary>();
  for (const row of extraRows) {
    const name = String(row.place_name ?? "").trim() || String(row.public_area_label ?? "").trim();
    if (!name) continue;
    const placeId = String(row.place_id ?? "").trim() || null;
    const key = placeId ? `id:${placeId}` : `name:${name}`;
    const existing = placeMap.get(key);
    if (existing) {
      existing.count += 1;
      if (!existing.assetId && row.asset_id) existing.assetId = row.asset_id;
      if (!existing.placeId && placeId) existing.placeId = placeId;
    } else {
      placeMap.set(key, { placeId, name, count: 1, assetId: row.asset_id ?? null });
    }
  }
  const topPlaces = [...placeMap.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"))
    .slice(0, 3)
    .map((item) => ({ ...item }));
  const monthly = buildMonthlyCounts(extraRows.map((r) => ({ observed_at: r.observed_at })), new Date());
  const importNamesForRecs = await resolveWeakLabels(env.OBS_DB, recs.map((r) => ({ id: r.id, label: r.title })));
  return {
    userId: uid,
    displayName: (bioRow?.display_name || "").trim() || session.displayName || uid,
    hasAvatar: Boolean(coreBio?.avatar_object_key),
    bio: (bioRow?.bio || coreBio?.profile_bio || "").trim(),
    recordCount: num(recordCount),
    publicRecordCount: num(publicRecordCount),
    savedPlaceCount: num(saved),
    joinedEventCount: num(joined),
    unreadCount: num(unread),
    speciesCount: confirmedSpecies.size,
    placeCount: placeMap.size,
    monthlyCounts: monthly.counts,
    monthlyRangeLabel: monthly.rangeLabel,
    topPlaces,
    records: recs.map((r) => ({
      id: r.id,
      title: (isWeakTaxonLabel(r.title) ? importNamesForRecs.get(r.id) ?? "" : (r.title ?? "").trim()) || "名前なしの記録",
      observedAt: r.observed_at,
      visibility: r.visibility === "public" ? "public" : "private",
      area: r.area ?? null,
      assetId: r.asset_id ?? null,
    })),
  };
}

const ACTIVITY_PROFILE_CSS = `
.zt-ph{display:grid;gap:14px;max-width:720px;margin:0 auto;width:100%;color:#17211b;min-width:0}
.zt-ph-apphead{display:flex;align-items:center;gap:14px;padding:2px 0 10px;border-bottom:1px solid #dde2dc}
.zt-ph-apphead .zt-ph-ah-title{font-weight:800;font-size:17px}
.zt-ph-apphead .zt-ph-ah-right{margin-left:auto;display:flex;gap:16px;font-size:15px;font-weight:700}
.zt-ph-apphead a,.zt-ph-apphead a:visited{color:#17211b;text-decoration:none;min-height:44px;display:inline-flex;align-items:center}
.zt-ph-title{margin:4px 0 0;font-size:28px;line-height:1.3;font-weight:800}
.zt-ph-lead{margin:0;color:#55615a;font-size:14px;line-height:1.7}
.zt-ph-note{margin:0;color:#55615a;font-size:14px;line-height:1.7}
.zt-ph-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:2px 0}
.zt-ph-stat{background:#f7f7f3;border-radius:10px;padding:14px 8px;text-align:center;min-width:0}
.zt-ph-stat strong{display:block;font-size:24px;font-weight:800;line-height:1.3}
.zt-ph-stat span{display:block;font-size:13px;color:#55615a;margin-top:2px}
.zt-ph-h{margin:14px 0 0;font-size:20px;line-height:1.35;font-weight:800}
.zt-ph-months{display:flex;gap:10px;align-items:flex-end;margin-top:6px}
.zt-ph-month{flex:1;min-width:0;text-align:center;display:grid;gap:4px}
.zt-ph-month-count{font-weight:700;font-size:14.5px}
.zt-ph-month-bar{display:block;width:auto;margin:0 6px;border-radius:4px 4px 0 0;background:#143f2e}
.zt-ph-month-name{font-size:13.5px;color:#55615a}
.zt-ph-row,.zt-ph-row:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:10px 0;border-bottom:1px solid #dde2dc;color:#17211b;text-decoration:none}
.zt-ph-thumb{flex:none;width:76px;height:76px;border-radius:14px;overflow:hidden;background:#eef1ed;display:grid;place-items:center;font-size:12.5px;color:#55615a}
.zt-ph-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.zt-ph-row-main{flex:1;min-width:0;display:grid;gap:2px}
.zt-ph-row-name{font-size:17px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
.zt-ph-row-title{font-size:16px;font-weight:700;line-height:1.45;overflow-wrap:anywhere}
.zt-ph-row-desc,.zt-ph-row-meta{display:block;font-size:14.5px;color:#55615a;line-height:1.5;overflow-wrap:anywhere}
.zt-ph-link,.zt-ph-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143f2e;font-weight:700;text-underline-offset:4px}
.zt-ph-btn,.zt-ph-btn:visited{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 22px;border-radius:999px;border:0;background:#143f2e;color:#fff;font:inherit;font-weight:800;text-decoration:none}
.zt-ph-closing{margin:8px 0 0;text-align:center;color:#55615a;font-size:14px}
.zt-ph :focus-visible{outline:3px solid currentColor;outline-offset:3px}
@media(prefers-reduced-motion:reduce){.zt-ph,.zt-ph *{transition:none!important;animation:none!important}}
`;

export function renderProfileHub(lang: Lang, data: ProfileHubData): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const profileHref = `${p}/u/${encodeURIComponent(data.userId ?? "")}`;
  const thumb = (assetId: string | null | undefined): string => assetId
    ? `<span class="zt-ph-thumb"><img src="/thumb/400/${encodeURIComponent(assetId)}" alt="" loading="lazy" decoding="async"></span>`
    : `<span class="zt-ph-thumb" aria-hidden="true">${t("写真なし", "No photo")}</span>`;
  const topLinks = `<header class="zt-ph-apphead"><span class="zt-ph-ah-title">${t("わたしの記録", "My records")}</span><span class="zt-ph-ah-right"><a href="${p}/profile/notifications">${t("お知らせ", "Notices")}</a><a href="${p}/profile/settings">${t("アカウント", "Account")}</a></span></header>`;
  const nameNotice = isAutoAssignedFieldName(data.displayName)
    ? `<div class="zt-ph-name-notice" data-testid="fieldname-notice" style="padding:18px;border:1px solid #dde2dc;border-radius:16px;background:#fff;display:grid;gap:8px"><strong style="font-size:1.0625rem">${t("フィールドネームを決めましょう", "Choose your field name")}</strong><p style="margin:0;color:#55615a;line-height:1.7">${t("いまは仮の名前で表示されています。記録やコメントに付く、みんなに見える名前です。", "You are shown with a temporary name. This is the name everyone sees on your records and comments.")}</p><a class="zt-ph-link" href="${p}/profile/settings/edit">${t("名前を決める", "Choose a name")}</a></div>`
    : "";
  const publicLink = `<p><a class="zt-ph-link" href="${escapeHtml(profileHref)}">${t("自分の公開プロフィールを見る", "View my public profile")}</a></p>`;
  if (data.recordCount === 0) {
    const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACTIVITY_PROFILE_CSS}</style>
      <section class="zt-ph" data-testid="self-control-hub" data-profile-view="i1" data-my-activity="zero">
        ${topLinks}
        ${nameNotice}
        <h1 class="zt-ph-title">${t("わたしの記録", "My records")}</h1>
        <p class="zt-ph-lead">${t("まだ記録がありません。1件記録すると、ここに残り始めます。", "No records yet. Once you add one, it will start appearing here.")}</p>
        <p><a class="zt-ph-btn" href="${p}/record">${t("記録をはじめる", "Start a record")}</a></p>
        ${publicLink}
        <p class="zt-ph-closing">${t("ここまで", "That is all")}</p>
      </section>`;
    return renderZukanCommonShell({ lang, title: t("わたしの記録", "My records"), activeNav: "profile", authenticated: true, displayName: data.displayName, avatarUrl: data.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile` });
  }
  const speciesCount = data.speciesCount ?? 0;
  const placeCount = data.placeCount ?? 0;
  const monthly = data.monthlyCounts ?? [];
  const maxMonth = Math.max(1, ...monthly.map((m) => m.count));
  const range = en
    ? (monthly.length > 0 ? `${monthly[0]!.month}/${monthly[0]!.year}–${monthly[monthly.length - 1]!.month}/${monthly[monthly.length - 1]!.year}` : "")
    : (data.monthlyRangeLabel ?? "");
  const monthLabels = monthly.map((m) => ({ ...m, label: en ? String(m.month) : m.label }));
  const monthsHtml = monthly.length > 0
    ? `<h2 class="zt-ph-h">${t(`月ごとの記録（${range}）`, `Records by month (${range})`)}</h2>
      <div class="zt-ph-months" data-my-record-months="1">${monthLabels.map((m) => {
        const height = Math.max(4, Math.round((m.count / maxMonth) * 93));
        return `<div class="zt-ph-month" data-month="${esc(m.key)}"><span class="zt-ph-month-count">${m.count}</span><span class="zt-ph-month-bar" style="height:${height}px"></span><span class="zt-ph-month-name">${esc(m.label)}</span></div>`;
      }).join("")}</div>`
    : "";
  const places = data.topPlaces ?? [];
  const placesHtml = `<h2 class="zt-ph-h">${t("よく記録する場所", "Places you record often")}</h2>
    ${places.map((pl) => {
      const href = pl.placeId ? `${p}/places/${encodeURIComponent(pl.placeId)}` : `${p}/map?tab=places`;
      return `<a class="zt-ph-row" href="${escapeHtml(href)}">${thumb(pl.assetId)}<span class="zt-ph-row-main"><span class="zt-ph-row-name">${escapeHtml(pl.name)}</span><span class="zt-ph-row-desc">${esc(t(`累計 ${pl.count}件`, `${pl.count} total`))}</span></span></a>`;
    }).join("")}
    <a class="zt-ph-link zt-ph-see-all" href="${p}/map?tab=places">${t("場所をすべて見る", "See all places")}</a>`;
  const recentHtml = `<h2 class="zt-ph-h">${t("最近の記録", "Recent records")}</h2>
    ${data.records.slice(0, 2).map((r) => `<a class="zt-ph-row" href="${escapeHtml(`${p}/observations/${encodeURIComponent(r.id)}`)}">${thumb(r.assetId)}<span class="zt-ph-row-main"><span class="zt-ph-row-title">${escapeHtml(en && r.title === "名前なしの記録" ? "Untitled record" : r.title)}</span><span class="zt-ph-row-meta">${escapeHtml([r.area, dottedDateJst(r.observedAt)].filter(Boolean).join(en ? " · " : "・"))}</span></span></a>`).join("")}
    <a class="zt-ph-link zt-ph-see-all" href="${p}/profile/records">${t("すべての記録を見る", "See all records")}</a>`;
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACTIVITY_PROFILE_CSS}</style>
    <section class="zt-ph" data-testid="self-control-hub" data-profile-view="i1" data-my-activity="stats">
      ${topLinks}
      ${nameNotice}
      <h1 class="zt-ph-title">${t("わたしの記録", "My records")}</h1>
      <p class="zt-ph-lead">${t("数字は、これまでの累計です。", "These numbers are cumulative totals so far.")}</p>
      <div class="zt-ph-stats" data-my-record-stats="1">
        <div class="zt-ph-stat" data-stat-records="${data.recordCount}"><strong>${data.recordCount}</strong><span>${t("記録", "Records")}</span></div>
        <div class="zt-ph-stat" data-stat-species="${speciesCount}"><strong>${speciesCount}</strong><span>${t("種", "Species")}</span></div>
        <div class="zt-ph-stat" data-stat-places="${placeCount}"><strong>${placeCount}</strong><span>${t("場所", "Places")}</span></div>
      </div>
      <p class="zt-ph-note">${t("非公開の記録も、自分の統計には含まれます。種の数は、名前が確認された記録だけを数えます（AIの候補や、まだ確認されていないものは含みません）。", "Private records are included in your own totals. Species are counted only from records whose names are confirmed (AI candidates and unconfirmed records are not included).")}</p>
      ${monthsHtml}
      ${placesHtml}
      ${recentHtml}
      ${publicLink}
      <p class="zt-ph-closing">${t("ここまで", "That is all")}</p>
    </section>`;
  return renderZukanCommonShell({ lang, title: t("わたしの記録", "My records"), activeNav: "profile", authenticated: true, displayName: data.displayName, avatarUrl: data.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile` });
}

function esc1(name: string): string {
  return Array.from(name.trim())[0] ?? "自";
}

export type ProfileSettingsHubOptions = {
  displayName: string;
  email: string | null;
  recordCount: number;
  publicRecordCount?: number;
  flash: string | null;
  hasAvatar?: boolean;
  userId?: string | null;
  isPublic?: boolean;
  defaultRecordVisibility?: "public" | "private";
};

export function renderProfileSettingsHub(lang: Lang, opts: ProfileSettingsHubOptions): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const isPublic = opts.isPublic !== false;
  const defaultVisibility = opts.defaultRecordVisibility === "private" ? "private" : "public";
  const userId = opts.userId ? String(opts.userId) : "";
  const publicProfileHref = userId ? `${p}/u/${encodeURIComponent(userId)}` : `${p}/profile/public-settings`;
  const maskedEmail = maskAccountEmail(opts.email);
  const row = (attrs: string, label: string, value: string, actionHref: string | null, actionLabel: string, extra = "") =>
    `<div class="ac-row"${attrs}><span class="ac-label">${escapeHtml(label)}</span><span class="ac-value">${escapeHtml(value)}</span>${actionHref ? `<a class="zk-link ac-edit" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>` : ""}${extra}</div>`;
  const emailHint = `<span class="ac-hint" data-account-email-privacy="1">${t("公開されません（連絡はZUKAN経由で届きます）", "Not shown publicly (messages reach you through ZUKAN)")}</span>`;
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACCOUNT_FAMILY_CSS}
.zt-ps-lang{display:flex;gap:10px}.zt-ps-lang select{flex:1}
</style>
  <section class="zt-sp zk-account-family" data-profile-view="i12" data-testid="profile-settings" data-state-panel="account">
    <header class="app-head"><span class="ah-title">${t("お知らせ・アカウント", "Notices & account")}</span></header>
    ${opts.flash ? `<p class="zt-sp-lead" role="status">${t("保存しました。", "Saved.")}</p>` : ""}
    <h2 class="zk-h" style="font-size:22px">${t("アカウント", "Account")}</h2>
    <div data-account-rows="1">
      ${row(' data-account-row="field-name"', t("フィールドネーム", "Field name"), opts.displayName || t("未設定", "Not set"), `${p}/profile/settings/edit`, t("変える", "Change"))}
      ${row(' data-account-row="public-profile"', t("公開プロフィール", "Public profile"), isPublic ? t("公開する", "Public") : t("非公開", "Private"), publicProfileHref, t("確認する", "View"))}
      ${row(' data-account-row="record-default"', t("記録の既定", "Default for records"), defaultVisibility === "private" ? t("非公開にする", "Keep private") : t("公開する", "Make public"), `${p}/profile/settings/edit#record-default`, t("変える", "Change"))}
      ${row(' data-account-row="email"', t("メールアドレス", "Email address"), maskedEmail || t("未登録", "Not set"), null, "", emailHint)}
      ${row(' data-account-row="notice-delivery"', t("お知らせの受け取り", "Notice delivery"), t("このページで受け取る", "Receive on this page"), `${p}/profile/settings/notifications`, t("変える", "Change"))}
    </div>
    <p class="zk-note" data-email-change-note="1">${t("メールアドレスの変更は、本人確認のため", "To change your email address, for identity verification")}<a class="zk-link" href="${p}/otayori" data-open-feedback="1">${t("「報告・リクエスト」", " “Report / Request”")}</a>${t("から受け付けます。", " is where we accept requests.")}</p>
    <h2 class="zk-h">${t("退会", "Delete account")}</h2>
    <p data-testid="withdrawal-confirmation" style="font-size:15.5px;margin:8px 0 12px;line-height:1.7">${t("退会すると、ログインできなくなります。公開した記録の扱いは、退会の画面で選べます。", "If you delete your account, you will no longer be able to log in. You can choose what happens to your published records on the deletion screen.")}</p>
    <p style="margin:0 0 6px"><a class="zk-link ac-danger" href="${p}/profile/settings/withdraw">${t("退会の手続きへ", "Go to account deletion")}</a></p>
    <p style="margin:14px 0 0"><a class="zk-link" href="${p}/profile/notifications">${t("お知らせへ戻る", "Back to notices")}</a></p>
    <p class="zk-closing">${t("ここまで", "That is all")}</p>
    <details class="ac-utility">
      <summary>${t("表示言語とログアウト", "Language and log out")}</summary>
      <form class="zt-sp-field" action="/api/v1/profile/language" method="post" data-testid="language-form">
        <span>${t("表示言語", "Display language")}</span>
        <div class="zt-ps-lang"><select class="zt-sp-input" name="lang" aria-label="${t("表示言語", "Display language")}">
          <option value="ja"${lang === "ja" ? " selected" : ""}>日本語</option><option value="en"${lang === "en" ? " selected" : ""}>English</option><option value="es"${lang === "es" ? " selected" : ""}>Español</option><option value="pt-br"${lang === "pt-br" ? " selected" : ""}>Português</option>
        </select><button class="zt-sp-secondary" type="submit" style="width:auto">${t("保存", "Save")}</button></div>
      </form>
      <button class="zt-sp-secondary" type="button" data-logout>${t("ログアウト", "Log out")}</button>
    </details>
  </section>
  <script>(()=>{const b=document.querySelector("[data-logout]");if(b)b.addEventListener("click",async()=>{b.disabled=true;try{await fetch("/api/v1/auth/session/logout",{method:"POST",credentials:"same-origin"});}catch{}location.href="${p}/";});const f=document.querySelector("[data-open-feedback]");if(f)f.addEventListener("click",(e)=>{const pill=document.querySelector("[data-fb-open]");if(pill){e.preventDefault();pill.click();}});})();</script>`;
  return renderZukanCommonShell({ lang, title: t("お知らせ・アカウント", "Notices & account"), activeNav: "profile", authenticated: true, displayName: opts.displayName, avatarUrl: opts.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/settings` });
}

export function renderWithdrawPage(lang: Lang, opts: { displayName?: string | null; hasAvatar?: boolean } = {}): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACCOUNT_FAMILY_CSS}</style>
  <section class="zt-sp zk-account-family" data-profile-view="i12" data-testid="withdraw" data-state-panel="withdraw">
    <header class="app-head"><span class="ah-title">${t("お知らせ・アカウント", "Notices & account")}</span></header>
    <h2 class="zk-h" style="font-size:22px">${t("退会", "Delete account")}</h2>
    <p style="font-size:16px;line-height:1.8;margin:8px 0 0">${t("退会すると、ログインできなくなります。元に戻せません。", "If you delete your account, you will no longer be able to log in. This cannot be undone.")}</p>
    <h2 class="zk-h">${t("公開した記録の扱い", "What happens to your published records")}</h2>
    <form method="post" action="/api/v1/account/withdraw" data-withdraw-form="1" data-withdrawal-ack="1" style="display:grid;gap:0">
      <input type="hidden" name="recordHandling" value="">
      <input type="hidden" name="lang" value="${lang}">
      <div class="wd-choices" role="radiogroup" aria-label="${t("公開した記録の扱い", "What happens to your published records")}">
        <button type="button" class="wd-choice" data-wd-choice="keep" role="radio" aria-checked="false">${t("記録は残す（名前は出さない形で）", "Keep records (without your name)")}</button>
        <button type="button" class="wd-choice" data-wd-choice="erase" role="radio" aria-checked="false">${t("記録も消す", "Delete records too")}</button>
      </div>
      <p id="wd-hint" style="font-size:14px;color:#55615a;margin:8px 0 0">${t("上のどちらかを選ぶと、退会できるようになります", "Choose one of the options above to delete your account.")}</p>
      <p style="font-size:14.5px;line-height:1.75;margin:12px 0 0">${t("「記録は残す」を選ぶと：記録と写真は残り、あなたの名前は出ない形になります。あなたはログインできなくなります。", "If you keep records: records and photos remain, without showing your name. You will no longer be able to log in.")}<br>${t("「記録も消す」を選ぶと：記録も写真も消えます。元には戻せません。", "If you delete records: records and photos are removed. This cannot be undone.")}</p>
      <p style="margin:22px 0 0"><button type="submit" class="zk-btn" id="wd-submit" data-withdrawal-submit aria-disabled="true" tabindex="-1" disabled style="display:inline-flex;min-width:180px;border:1px solid #dde2dc;color:#55615a;background:#fff;pointer-events:none;opacity:.55">${t("退会する", "Delete my account")}</button></p>
    </form>
    <p style="margin:12px 0 0"><a class="zk-link" href="${p}/profile/settings">${t("やめておく（アカウントに戻る）", "Cancel (back to account)")}</a></p>
    <p class="zk-closing">${t("ここまで", "That is all")}</p>
  </section>
  <script>(()=>{const choices=Array.from(document.querySelectorAll("[data-wd-choice]"));const input=document.querySelector("input[name='recordHandling']");const submit=document.getElementById("wd-submit");const hint=document.getElementById("wd-hint");const texts={"keep":${JSON.stringify(en ? "Keep records and delete my account" : "記録を残して退会する")},"erase":${JSON.stringify(en ? "Delete records and my account" : "記録も消して退会する")}};choices.forEach(function(btn){btn.addEventListener("click",function(){choices.forEach(function(b){const on=b===btn;b.classList.toggle("is-on",on);b.setAttribute("aria-checked",on?"true":"false");});const choice=btn.getAttribute("data-wd-choice")||"";if(input)input.value=choice;if(submit){submit.disabled=false;submit.removeAttribute("aria-disabled");submit.removeAttribute("tabindex");submit.textContent=texts[choice]||texts.keep;submit.style.display="inline-flex";submit.style.minWidth="180px";submit.style.border="1px solid #a32920";submit.style.color="#a32920";submit.style.background="#fff";submit.style.pointerEvents="auto";submit.style.opacity="1";}if(hint)hint.style.display="none";});});})();</script>`;
  return renderZukanCommonShell({ lang, title: t("お知らせ・アカウント", "Notices & account"), activeNav: "profile", authenticated: true, displayName: opts.displayName ?? null, avatarUrl: opts.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/settings/withdraw` });
}

export function renderWithdrawDonePage(lang: Lang, handling: "keep" | "erase"): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const outcome = handling === "erase"
    ? `<p id="done-erase">${t("公開した記録は、すべて消しました。", "All your published records were deleted.")}</p>`
    : `<p id="done-keep">${t("公開した記録は、名前を出さない形で残しました。", "Your published records remain, without your name shown.")}</p>`;
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${t("退会しました", "Account deleted")} — ZUKAN</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#17211b;font-family:"Noto Sans JP",system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.6}
.zk-account-family{max-width:720px;margin:0 auto;padding:18px 16px 48px;display:grid;gap:0;min-width:0}
.zk-h{margin:8px 0 0;font-size:22px;line-height:1.35;font-weight:800}
p{margin:8px 0 0;font-size:16px;line-height:1.8;overflow-wrap:anywhere}
.zk-link,.zk-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143f2e;font-weight:700;text-decoration:underline;text-underline-offset:4px}
.zk-closing{margin-top:16px;text-align:center;color:#55615a;font-size:14px}
a:focus-visible{outline:3px solid #143f2e;outline-offset:3px}
</style>
</head>
<body>
<main class="zk-account-family" data-state-panel="withdraw-done">
  <h2 class="zk-h">${t("退会しました", "Account deleted")}</h2>
  <p>${t("退会の手続きが終わりました。ログインはできなくなっています。", "Your account has been deleted. You can no longer log in.")}</p>
  ${outcome}
  <p style="margin:18px 0 0"><a class="zk-link" href="${escapeHtml(`${p}/`)}">${t("地域のトップへ戻る", "Back to the area top")}</a></p>
  <p class="zk-closing">${t("ここまで", "That is all")}</p>
</main>
</body>
</html>`;
}

export function renderPlaceConfirmPage(
  lang: Lang,
  data: PlaceConfirmationData,
  opts: { displayName?: string | null; hasAvatar?: boolean } = {}
): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const choices = data.candidates.map((c) =>
    `<button type="button" class="cand" data-mode="place" data-place-id="${escapeHtml(c.placeId)}" aria-pressed="false">${escapeHtml(c.name)}</button>`
  ).join("") + `<button type="button" class="cand" data-mode="none" aria-pressed="false">${t("場所なしにする", "No place")}</button>`;
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${ACCOUNT_FAMILY_CSS}</style>
  <section class="zt-sp zk-account-family" data-profile-view="i6" data-testid="place-confirm" data-state-panel="confirm">
    <header class="app-head"><span class="ah-title">${t("お知らせ・アカウント", "Notices & account")}</span></header>
    <h2 class="zk-h" style="font-size:22px">${t("記録の場所の確認", "Confirm the place of this record")}</h2>
    <p style="font-size:16px;line-height:1.8;margin:8px 0 0">${t("この記録の場所が、はっきりしませんでした。場所を選んでください。", "The place of this record was not clear. Please choose the place.")}</p>
    <form method="post" action="/api/v1/observations/${encodeURIComponent(data.recordId)}/place-confirm" data-place-confirm-form="1" style="display:grid;gap:0">
      <input type="hidden" name="mode" value="">
      <input type="hidden" name="placeId" value="">
      <input type="hidden" name="lang" value="${lang}">
      <div class="zk-record-row">
        <span class="zk-thumb" aria-hidden="true">${t("写真なし", "No photo")}</span>
        <span class="zk-row-main"><span class="zk-row-title">${escapeHtml(data.title)}</span><span class="zk-row-meta">${escapeHtml(data.dateLabel)}${t("・場所は未定", " · Place not set")}</span></span>
      </div>
      <h2 class="zk-h">${t("場所の候補", "Place candidates")}</h2>
      <p class="cand-wrap" role="group" aria-label="${t("場所の候補", "Place candidates")}">${choices}</p>
      <h2 class="zk-h">${t("確定すると変わるもの", "What will change when you confirm")}</h2>
      <ul id="chg-list" style="font-size:15.5px;line-height:1.8;margin:6px 0 0;padding-left:20px">
        <li>${t("この記録の場所の表示", "This record's place display")}</li>
        <li>${t("選んだ場所のページの記録一覧", "The record list on the chosen place page")}</li>
      </ul>
      <p style="margin:18px 0 0"><button type="submit" class="zk-btn zk-btn-primary" id="cfm-btn" aria-disabled="true" tabindex="-1" disabled style="display:inline-flex;min-width:180px;opacity:.45;pointer-events:none">${t("この場所で確定する", "Confirm this place")}</button></p>
      <p id="cfm-note" style="font-size:14px;color:#55615a;margin:8px 0 0">${t("場所を選ぶと、確定できるようになります（いまは未選択の状態）。", "Choose a place to confirm (nothing is selected yet).")}</p>
    </form>
    <p style="margin:14px 0 0"><a class="zk-link" href="${p}/profile/notifications">${t("お知らせに戻る", "Back to notices")}</a>　<a class="zk-link" href="${p}/profile/settings">${t("アカウントの確認・変更へ", "Review or change your account")}</a></p>
    <p class="zk-closing">${t("ここまで", "That is all")}</p>
  </section>
  <script>(()=>{const form=document.querySelector("[data-place-confirm-form]");if(!form)return;const cands=Array.from(form.querySelectorAll(".cand"));const btn=document.getElementById("cfm-btn");const note=document.getElementById("cfm-note");const list=document.getElementById("chg-list");const modeInput=form.querySelector("input[name='mode']");const placeInput=form.querySelector("input[name='placeId']");const copy={confirmPlace:${JSON.stringify(t("この場所で確定する", "Confirm this place"))},confirmNone:${JSON.stringify(t("場所なしで確定する", "Confirm without a place"))},noteNone:${JSON.stringify(t("「場所なしにする」が選ばれています。", "“No place” is selected."))},notePlace:${JSON.stringify(t("場所が選ばれています。", "A place is selected."))},listNone:${JSON.stringify(t("この記録の場所の表示（場所なしになります）", "This record's place display (will show as no place)"))},listPlace1:${JSON.stringify(t("この記録の場所の表示", "This record's place display"))},listPlace2:${JSON.stringify(t("選んだ場所のページの記録一覧", "The record list on the chosen place page"))}};cands.forEach(function(c){c.addEventListener("click",function(){cands.forEach(function(x){x.classList.remove("is-on");x.setAttribute("aria-pressed","false");});c.classList.add("is-on");c.setAttribute("aria-pressed","true");const mode=c.getAttribute("data-mode")||"place";if(modeInput)modeInput.value=mode;if(placeInput)placeInput.value=mode==="none"?"":(c.getAttribute("data-place-id")||"");if(btn){btn.disabled=false;btn.removeAttribute("aria-disabled");btn.removeAttribute("tabindex");btn.style.opacity="1";btn.style.pointerEvents="auto";btn.textContent=mode==="none"?copy.confirmNone:copy.confirmPlace;}if(mode==="none"){if(list)list.innerHTML="<li>"+copy.listNone+"</li>";if(note)note.textContent=copy.noteNone;}else{if(list)list.innerHTML="<li>"+copy.listPlace1+"</li><li>"+copy.listPlace2+"</li>";if(note)note.textContent=copy.notePlace;}});});})();</script>`;
  return renderZukanCommonShell({ lang, title: t("記録の場所の確認", "Confirm the place of this record"), activeNav: "profile", authenticated: true, displayName: opts.displayName ?? null, avatarUrl: opts.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/notifications/confirm` });
}

export type AlertItem = {
  deliveryId: string;
  occurrenceId: string | null;
  triggerKind: string;
  createdAt: string;
  acknowledgedAt: string | null;
  payload: Record<string, unknown>;
};

const KIND_TITLE_EN: Record<string, string> = {
  record_feedback_ready: "You have an update on your record",
  subject_proposal: "A suggestion for your record has arrived",
  taxon_match: "New record of a species you follow",
  area_watch: "New record in a place you watch",
  municipality_invasive: "Notice about a possible invasive species record",
};
const KIND_TITLE: Record<string, string> = {
  record_feedback_ready: "記録についてのお知らせが届きました",
  subject_proposal: "あなたの記録に、名前の候補がつきました",
  taxon_match: "フォロー中の生きものの記録があります",
  area_watch: "見ている場所に新しい記録があります",
  municipality_invasive: "外来種らしき記録のお知らせ",
};
const KIND_ICON: Record<string, string> = {
  record_feedback_ready: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  subject_proposal: '<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0A2.5 2.5 0 0 1 5 12.5z"/>',
};
const BELL = '<path d="M6 17h12l-1.5-2v-4.5a4.5 4.5 0 0 0-9 0V15z"/><path d="M10 20a2 2 0 0 0 4 0"/>';

const formatDottedDateJst = (value: string | number | Date | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "";
  const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")}`;
};

const formatDottedDateTimeJst = (value: string | number | Date | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "";
  const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")} ${get("hour")}:${get("minute")}`;
};

const maskAccountEmail = (email: string | null | undefined): string => {
  const value = String(email ?? "").trim();
  const at = value.lastIndexOf("@");
  if (at < 1) return "";
  const local = value.slice(0, at);
  const first = Array.from(local)[0] ?? "";
  return `${first}•••${value.slice(at)}`;
};

const safePhotoUrl = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  if (value.startsWith("https://zukan.earth/")) return value;
  return null;
};

const alertPhotoUrl = (a: AccountNotice): string | null => {
  const direct = safePhotoUrl(a.photoUrl);
  if (direct) return direct;
  const payload = a.payload ?? {};
  for (const key of ["photoUrl", "photo_url", "imageUrl", "image_url", "photoKey", "photo_key"]) {
    const found = safePhotoUrl(payload[key]);
    if (found) return found;
  }
  for (const key of ["assetId", "asset_id"]) {
    const id = typeof payload[key] === "string" ? payload[key].trim() : "";
    if (id) return `/thumb/400/${encodeURIComponent(id)}`;
  }
  return null;
};

const noticeEffectiveDate = (a: AccountNotice): string => {
  const payload = a.payload ?? {};
  const candidates = [
    a.recordObservedAt,
    a.createdAt,
    typeof payload.observedAt === "string" ? payload.observedAt : "",
    typeof payload.observed_at === "string" ? payload.observed_at : "",
    typeof payload.publicDate === "string" ? payload.publicDate : "",
    typeof payload.publishedAt === "string" ? payload.publishedAt : "",
    typeof payload.published_at === "string" ? payload.published_at : "",
    typeof payload.recordDate === "string" ? payload.recordDate : "",
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  let selected = "";
  let selectedMs = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms) && ms > selectedMs) {
      selected = candidate;
      selectedMs = ms;
    }
  }
  if (selected) return selected;
  return candidates[0] ?? "";
};

const parseAlertVisitId = (a: AccountNotice): string => {
  const payload = a.payload ?? {};
  for (const key of ["visitId", "visit_id", "observationId", "observation_id"]) {
    const value = typeof payload[key] === "string" ? payload[key].trim() : "";
    if (value) return value;
  }
  const occurrence = String(a.occurrenceId ?? "").trim();
  const match = /^occ:(.+):\d+$/.exec(occurrence);
  if (match?.[1]) return match[1];
  if (occurrence && !occurrence.startsWith("occ:")) return occurrence;
  return "";
};

async function tryAllRows<T>(db: Db, sql: string, binds: readonly (string | number | null)[]): Promise<T[] | null> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return null;
  }
}

async function loadTitleIndexTitle(db: Db, recordId: string): Promise<string> {
  const rows = await tryAllRows<{ custom_title?: string | null; signboard_title?: string | null }>(
    db,
    "SELECT custom_title, signboard_title FROM record_title_index WHERE observation_id = ? LIMIT 1",
    [recordId]
  );
  const row = rows?.[0];
  return String(row?.custom_title ?? "").trim() || String(row?.signboard_title ?? "").trim();
}

async function loadR2RecordTitle(env: Env, recordId: string): Promise<string> {
  if (!env.ASSET_BUCKET) return "";
  try {
    const obj = await env.ASSET_BUCKET.get(`record-title/${recordId}.json`);
    if (!obj?.body) return "";
    const parsed = await new Response(obj.body).json() as { title?: unknown };
    return typeof parsed?.title === "string" ? parsed.title.trim() : "";
  } catch {
    return "";
  }
}

async function resolveRecordTitle(env: Env, row: {
  observation_id: string;
  taxon_label?: string | null;
  note?: string | null;
}): Promise<string> {
  const custom = await loadR2RecordTitle(env, row.observation_id);
  if (custom) return custom;
  const indexed = await loadTitleIndexTitle(env.OBS_DB, row.observation_id);
  if (indexed) return indexed;
  const noteLine = String(row.note ?? "").trim().split(/\r?\n/u).map((line) => line.trim()).find(Boolean) ?? "";
  if (noteLine && !/^(?:確認中|none|null)$/iu.test(noteLine)) return noteLine;
  const taxon = String(row.taxon_label ?? "").trim();
  if (taxon && !isWeakTaxonLabel(taxon)) return taxon;
  return "場所が未定の記録";
}

type UnplacedRecordRow = {
  observation_id: string;
  observed_at: string;
  taxon_label?: string | null;
  note?: string | null;
  visibility?: string | null;
  public_area_label?: string | null;
};

async function loadUnplacedRecord(env: Env, userId: string, recordId?: string | null): Promise<UnplacedRecordRow | null> {
  const db = env.OBS_DB;
  if (recordId) {
    const rows = await tryAllRows<UnplacedRecordRow>(
      db,
      `SELECT observation_id, observed_at, taxon_label, note, visibility, public_area_label
         FROM observations
        WHERE observation_id = ? AND owner_user_id = ? AND COALESCE(emergency_hidden, 0) = 0
        LIMIT 1`,
      [recordId, userId]
    ) ?? await tryAllRows<UnplacedRecordRow>(
      db,
      `SELECT observation_id, observed_at, taxon_label, visibility, public_area_label, NULL AS note
         FROM observations WHERE observation_id = ? AND owner_user_id = ?
        LIMIT 1`,
      [recordId, userId]
    );
    return rows?.[0] ?? null;
  }
  let rows = await tryAllRows<UnplacedRecordRow>(
    db,
    `SELECT o.observation_id, o.observed_at, o.taxon_label, o.note, o.visibility, o.public_area_label
       FROM observations o
       LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
      WHERE o.owner_user_id = ?
        AND COALESCE(o.emergency_hidden, 0) = 0
        AND (c.field_id IS NULL OR TRIM(c.field_id) = '')
        AND COALESCE(
          CASE WHEN json_valid(c.source_payload_json)
               THEN json_extract(c.source_payload_json, '$.placeConfirmed')
               ELSE NULL END,
          ''
        ) <> 'none'
        AND NOT EXISTS (
          SELECT 1 FROM record_place_memberships m
           WHERE m.record_id = o.observation_id AND m.membership_state = 'confirmed' AND m.removed_at IS NULL
        )
      ORDER BY o.observed_at DESC, o.observation_id DESC
      LIMIT 1`,
    [userId]
  );
  if (rows === null) {
    rows = await tryAllRows<UnplacedRecordRow>(
      db,
      `SELECT o.observation_id, o.observed_at, o.taxon_label, o.visibility, o.public_area_label, NULL AS note
         FROM observations o
        WHERE o.owner_user_id = ?
          AND (o.public_area_label IS NULL OR TRIM(o.public_area_label) = '')
        ORDER BY o.observed_at DESC, o.observation_id DESC
        LIMIT 1`,
      [userId]
    );
  }
  return rows?.[0] ?? null;
}

export async function findPendingPlaceAction(env: Env, prefix: string, userId: string): Promise<PendingPlaceAction | null> {
  const row = await loadUnplacedRecord(env, userId).catch(() => null);
  if (!row) return null;
  return {
    recordId: row.observation_id,
    observedAt: row.observed_at,
    dateLabel: formatDottedDateJst(row.observed_at),
    href: `${prefix}/profile/notifications/confirm/${encodeURIComponent(row.observation_id)}`,
  };
}

async function loadPlaceCandidates(env: Env, recordId: string): Promise<PlaceCandidate[]> {
  const db = env.OBS_DB;
  let rows = await tryAllRows<{ place_id: string; canonical_name: string }>(
    db,
    `SELECT DISTINCT p.place_id, p.canonical_name
       FROM record_place_memberships m
       JOIN places p ON p.place_id = m.place_id
      WHERE m.record_id = ? AND m.removed_at IS NULL
        AND p.public_profile_status = 'published'
      ORDER BY m.is_primary DESC, p.canonical_name ASC
      LIMIT 12`,
    [recordId]
  );
  if (rows && rows.length > 0) {
    return rows.map((r) => ({ placeId: r.place_id, name: r.canonical_name }));
  }
  let published = await tryAllRows<{ place_id: string; canonical_name: string }>(
    db,
    `SELECT place_id, canonical_name FROM places
      WHERE public_profile_status = 'published'
        AND (superseded_by_place_id IS NULL OR superseded_by_place_id = '')
      ORDER BY canonical_name ASC LIMIT 12`,
    []
  );
  if (published === null) {
    published = await tryAllRows<{ place_id: string; canonical_name: string }>(
      db,
      `SELECT place_id, canonical_name FROM places ORDER BY canonical_name ASC LIMIT 12`,
      []
    );
  }
  return (published ?? []).filter((r) => r.place_id && r.canonical_name).map((r) => ({ placeId: r.place_id, name: r.canonical_name }));
}

export async function loadPlaceConfirmationData(
  env: Env,
  prefix: string,
  userId: string,
  recordId?: string | null
): Promise<PlaceConfirmationData | null> {
  void prefix;
  const row = await loadUnplacedRecord(env, userId, recordId).catch(() => null);
  if (!row) return null;
  const title = await resolveRecordTitle(env, row).catch(() => "場所が未定の記録");
  const candidates = await loadPlaceCandidates(env, row.observation_id).catch(() => []);
  return {
    recordId: row.observation_id,
    title,
    observedAt: row.observed_at,
    dateLabel: formatDottedDateJst(row.observed_at),
    candidates,
  };
}

export async function enrichAccountAlerts(env: Env, alerts: AlertItem[]): Promise<AccountNotice[]> {
  const visitIds = [...new Set(alerts.map(parseAlertVisitId).filter(Boolean))];
  const rowsById = new Map<string, { observed_at?: string | null; asset_id?: string | null }>();
  const db = env.OBS_DB;
  for (let offset = 0; offset < visitIds.length; offset += 90) {
    const chunk = visitIds.slice(offset, offset + 90);
    const marks = chunk.map(() => "?").join(", ");
    let rows = await tryAllRows<{ observation_id: string; observed_at?: string | null; asset_id?: string | null }>(
      db,
      `SELECT o.observation_id, o.observed_at,
              (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' LIMIT 1) AS asset_id
         FROM observations o WHERE o.observation_id IN (${marks})`,
      chunk
    );
    if (rows === null) {
      rows = await tryAllRows<{ observation_id: string; observed_at?: string | null; asset_id?: string | null }>(
        db,
        `SELECT observation_id, observed_at, NULL AS asset_id FROM observations WHERE observation_id IN (${marks})`,
        chunk
      );
    }
    for (const row of rows ?? []) {
      rowsById.set(String(row.observation_id), { observed_at: row.observed_at ?? null, asset_id: row.asset_id ?? null });
    }
  }
  return alerts.map((alert) => {
    const visitId = parseAlertVisitId(alert);
    const row = rowsById.get(visitId);
    const payload = alert.payload ?? {};
    const payloadPhoto = alertPhotoUrl(alert as AccountNotice);
    const photoUrl = payloadPhoto || (row?.asset_id ? `/thumb/400/${encodeURIComponent(String(row.asset_id))}` : null);
    const observedAt = row?.observed_at
      || (typeof payload.observedAt === "string" ? payload.observedAt : null)
      || (typeof payload.observed_at === "string" ? payload.observed_at : null)
      || null;
    return { ...alert, photoUrl, recordObservedAt: observedAt };
  });
}

export async function loadAccountScreenSummary(
  env: Pick<Env, "OBS_DB">,
  userId: string
): Promise<{ isPublic: boolean; defaultRecordVisibility: "public" | "private" }> {
  let isPublic = false;
  try {
    const row = await env.OBS_DB.prepare("SELECT is_public FROM zukan_profile_visibility WHERE user_id = ? LIMIT 1")
      .bind(userId)
      .first<{ is_public?: number | null }>();
    isPublic = row?.is_public === 1;
  } catch {
    isPublic = false;
  }
  let defaultRecordVisibility: "public" | "private" = "public";
  try {
    const row = await env.OBS_DB.prepare("SELECT default_record_visibility FROM user_account_settings WHERE user_id = ? LIMIT 1")
      .bind(userId)
      .first<{ default_record_visibility?: string | null }>();
    defaultRecordVisibility = row?.default_record_visibility === "private" ? "private" : "public";
  } catch {
    defaultRecordVisibility = "public";
  }
  return { isPublic, defaultRecordVisibility };
}

async function runTolerantPreparedBatch(db: Db, statements: ReturnType<Db["prepare"]>[]): Promise<void> {
  const batchFn = (db as unknown as { batch?: (prepared: unknown[]) => Promise<unknown> }).batch;
  if (typeof batchFn === "function") {
    try {
      await batchFn.call(db, statements);
      return;
    } catch (error) {
      if (!(error instanceof Error) || !/no such table|no such column/i.test(error.message)) throw error;
    }
  }
  for (const statement of statements) {
    try {
      await (statement as unknown as { run(): Promise<unknown> }).run();
    } catch (error) {
      if (!(error instanceof Error) || !/no such table|no such column/i.test(error.message)) throw error;
    }
  }
}

export async function handlePlaceConfirmRequest(request: Request, env: Env, rawRecordId: string): Promise<Response> {
  const blocked = assertSameOriginRequest(request);
  if (blocked) return blocked;
  const session = await readCompatibleSession(request, env).catch(() => null);
  if (!session || session.banned) {
    return json({ ok: false, error: "login_required" }, 401, { "cache-control": "no-store" });
  }
  const recordId = String(rawRecordId ?? "").trim().slice(0, 160);
  if (!recordId) return json({ ok: false, error: "invalid_record" }, 400, { "cache-control": "no-store" });
  const contentType = request.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  let requestedMode = "";
  let requestedPlaceId = "";
  let formLang: Lang = "ja";
  if (isJson) {
    const body = await readJson<{ mode?: unknown; placeId?: unknown; place_id?: unknown }>(request);
    requestedMode = typeof body.mode === "string" ? body.mode.trim() : "";
    const raw = body.placeId ?? body.place_id;
    requestedPlaceId = typeof raw === "string" ? raw.trim() : "";
    if (raw === null && !requestedMode) requestedMode = "none";
  } else {
    const form = await request.formData().catch(() => null);
    requestedMode = form?.get("mode") === "none" ? "none" : String(form?.get("mode") ?? "").trim();
    const raw = form?.get("placeId") ?? form?.get("place_id");
    requestedPlaceId = typeof raw === "string" ? raw.trim() : "";
    const formLangRaw = form?.get("lang");
    if (formLangRaw === "en" || formLangRaw === "es" || formLangRaw === "pt-br") formLang = formLangRaw;
  }
  if (!formLang) formLang = "ja";
  const isNone = requestedMode === "none" || (requestedMode !== "place" && !requestedPlaceId);
  let record: { observation_id?: string } | null = null;
  try {
    record = await env.OBS_DB.prepare(
      "SELECT observation_id FROM observations WHERE observation_id = ? AND owner_user_id = ? LIMIT 1"
    ).bind(recordId, session.userId).first<{ observation_id?: string }>();
  } catch {
    return json({ ok: false, error: "place_confirm_unavailable" }, 503, { "cache-control": "no-store" });
  }
  if (!record) return json({ ok: false, error: "not_found" }, 404, { "cache-control": "no-store" });

  let placeId: string | null = null;
  let placeName = "";
  if (!isNone) {
    if (!requestedPlaceId) return json({ ok: false, error: "place_required" }, 400, { "cache-control": "no-store" });
    try {
      const place = await env.OBS_DB.prepare(
        "SELECT place_id, canonical_name FROM places WHERE place_id = ? AND public_profile_status = 'published' LIMIT 1"
      ).bind(requestedPlaceId).first<{ place_id: string; canonical_name?: string | null }>();
      if (!place) {
        const fallbackPlace = await env.OBS_DB.prepare(
          "SELECT place_id, canonical_name FROM places WHERE place_id = ? LIMIT 1"
        ).bind(requestedPlaceId).first<{ place_id: string; canonical_name?: string | null }>().catch(() => null);
        if (!fallbackPlace) return json({ ok: false, error: "invalid_place" }, 400, { "cache-control": "no-store" });
        placeId = fallbackPlace.place_id;
        placeName = String(fallbackPlace.canonical_name ?? "");
      } else {
        placeId = place.place_id;
        placeName = String(place.canonical_name ?? "");
      }
    } catch {
      return json({ ok: false, error: "place_lookup_failed" }, 503, { "cache-control": "no-store" });
    }
  }

  const statements: ReturnType<Db["prepare"]>[] = [];
  if (placeId) {
    statements.push(
      env.OBS_DB.prepare(
        `INSERT INTO civic_observation_contexts (context_id, visit_id, occurrence_id, field_id, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(visit_id) DO UPDATE SET field_id = excluded.field_id, updated_at = CURRENT_TIMESTAMP`
      ).bind(newId("civic_context"), recordId, `occ:${recordId}:0`, placeId),
      env.OBS_DB.prepare(
        "UPDATE record_place_memberships SET removed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE record_id = ? AND removed_at IS NULL"
      ).bind(recordId),
      env.OBS_DB.prepare(
        `INSERT INTO record_place_memberships
          (membership_id, record_id, place_id, membership_type, membership_state, derivation_source,
           derivation_details_json, public_precision, is_primary, reviewed_state, calculation_version, updated_at)
         VALUES (?, ?, ?, 'within', 'confirmed', 'owner_confirmation', '{}', 'place', 1, 'approved', 'owner-confirm-v1', CURRENT_TIMESTAMP)
         ON CONFLICT(record_id, place_id, calculation_version) DO UPDATE SET
           membership_state = 'confirmed', membership_type = 'within', is_primary = 1,
           reviewed_state = 'approved', removed_at = NULL, updated_at = CURRENT_TIMESTAMP`
      ).bind(newId("rpm"), recordId, placeId),
      env.OBS_DB.prepare(
        "UPDATE observations SET public_area_label = ? WHERE observation_id = ? AND owner_user_id = ?"
      ).bind(placeName || null, recordId, session.userId)
    );
  } else {
    statements.push(
      env.OBS_DB.prepare(
        "UPDATE civic_observation_contexts SET field_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE visit_id = ?"
      ).bind(recordId),
      env.OBS_DB.prepare(
        "UPDATE record_place_memberships SET removed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE record_id = ? AND removed_at IS NULL"
      ).bind(recordId),
      env.OBS_DB.prepare(
        "UPDATE civic_observation_contexts SET source_payload_json = CASE WHEN json_valid(source_payload_json) THEN json_set(source_payload_json, '$.placeConfirmed', 'none') ELSE '{\"placeConfirmed\":\"none\"}' END WHERE visit_id = ?"
      ).bind(recordId),
      env.OBS_DB.prepare(
        "UPDATE observations SET public_area_label = NULL WHERE observation_id = ? AND owner_user_id = ?"
      ).bind(recordId, session.userId)
    );
  }
  try {
    await runTolerantPreparedBatch(env.OBS_DB, statements);
  } catch (error) {
    console.error(JSON.stringify({ event: "place_confirm_failed", recordId, error: error instanceof Error ? error.message : String(error) }));
    return json({ ok: false, error: "place_confirm_failed" }, 500, { "cache-control": "no-store" });
  }
  if (isJson) {
    return json({ ok: true, recordId, placeId, mode: placeId ? "place" : "none" }, 200, { "cache-control": "no-store" });
  }
  const prefix = formLang === "ja" ? "/ja" : `/${formLang}`;
  return new Response(null, {
    status: 303,
    headers: { location: `${prefix}/profile/notifications?confirmed=1`, "cache-control": "no-store" },
  });
}

const alertTitle = (a: AlertItem, en = false): string => {
  const payload = a.payload ?? {};
  if (a.triggerKind === "area_watch") {
    const area = typeof payload.areaLabel === "string" ? payload.areaLabel.trim() : "";
    if (area) return en ? `A new record arrived at a place you watch: "${area}"` : `見守っている場所「${area}」に新しい記録が届きました`;
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (title && title !== "見守りエリアに新しい記録" && title !== "新しい記録") return title;
    return en ? "A new record arrived at a place you watch" : "見守っている場所に新しい記録が届きました";
  }
  const t = payload.title;
  if (typeof t === "string" && t.trim()) return t.trim();
  const fallback = (en ? KIND_TITLE_EN : KIND_TITLE)[a.triggerKind] ?? (en ? "You have a new notice" : "お知らせが届きました");
  if (!en && a.triggerKind === "subject_proposal") return "あなたの記録に、名前の候補がつきました";
  if (en && a.triggerKind === "subject_proposal") return "A name suggestion arrived for your record";
  return fallback;
};

const NOTIF_CSS = `
.zt-nt-row,.zt-nt-row:visited{display:flex;align-items:center;gap:14px;padding:16px 0;border-bottom:1px solid #dde2dc;color:#17251b;text-decoration:none}
.zt-nt-ic{flex:none;display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:#f4f5f0;color:#143F2E}
.zt-nt-ic svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.zt-nt-dot{flex:none;width:12px;height:12px;border-radius:50%;background:#b3261e}
.zt-nt-body{flex:1;min-width:0}.zt-nt-body strong{display:block;font-size:1.0625rem;line-height:1.5;overflow-wrap:anywhere}.zt-nt-body small{display:block;color:#55615a;margin-top:4px}
.zt-nt-quote{margin:0;padding:18px;border-radius:18px;background:#f4f5f0;line-height:1.8;overflow-wrap:anywhere;white-space:pre-wrap}
`;

const ACCOUNT_FAMILY_CSS = `
.zk-account-family{display:grid;gap:0;max-width:720px;width:100%;min-width:0;margin:0 auto;color:#17211b}
.zk-account-family .app-head{display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid #dde2dc;background:#fff}
.zk-account-family .app-head .ah-title{font-weight:800;font-size:17px}
.zk-account-family .zk-h{margin:16px 0 0;font-size:20px;line-height:1.35;font-weight:800}
.zk-account-family .zk-h:first-child{margin-top:8px}
.zk-account-family .zk-note{font-size:13.5px;color:#55615a;margin:10px 0 0;line-height:1.6}
.zk-account-family .zk-closing{margin:16px 0 0;text-align:center;color:#55615a;font-size:14px}
.zk-account-family .zk-link,.zk-account-family .zk-link:visited{display:inline-flex;align-items:center;min-height:44px;color:#143f2e;font-weight:700;text-underline-offset:4px}
.zk-account-family .zk-btn,.zk-account-family .zk-btn:visited{display:inline-flex;align-items:center;justify-content:center;min-height:48px;min-width:180px;padding:8px 22px;border-radius:999px;border:0;background:#143f2e;color:#fff;font:inherit;font-weight:800;text-decoration:none;cursor:pointer}
.zk-account-family .zk-btn-primary,.zk-account-family .zk-btn-primary:visited{background:#143f2e;color:#fff}
.zk-account-family .zk-btn[aria-disabled="true"],.zk-account-family .zk-btn:disabled{opacity:.45;pointer-events:none;cursor:default}
.zk-account-family .nt-row,.zk-account-family .nt-row:visited{display:flex;gap:12px;padding:14px 0;border-bottom:1px solid #dde2dc;align-items:flex-start;color:inherit;text-decoration:none;min-height:44px}
.zk-account-family .nt-row .nt-main{min-width:0;flex:1}
.zk-account-family .nt-row .nt-title{display:block;font-weight:700;font-size:16px;line-height:1.55;overflow-wrap:anywhere}
.zk-account-family .nt-row .nt-meta{display:block;font-size:13.5px;color:#55615a;margin-top:2px;line-height:1.5}
.zk-account-family .nt-thumb{flex:none;width:52px;height:40px;object-fit:cover;border-radius:8px;background:#eef1ed;color:#55615a;font-size:12.5px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.zk-account-family img.nt-thumb{display:block}
.zk-account-family .nt-flag{flex:none;font-size:12.5px;font-weight:700;color:#fff;background:#a32920;padding:2px 9px;border-radius:6px;margin-top:2px}
.zk-account-family .ac-row{display:flex;gap:14px;padding:15px 0;border-bottom:1px solid #dde2dc;align-items:center;flex-wrap:wrap}
.zk-account-family .ac-row .ac-label{flex:none;width:110px;font-size:14px;color:#55615a}
.zk-account-family .ac-row .ac-value{font-size:16.5px;font-weight:600;overflow-wrap:anywhere}
.zk-account-family .ac-row .ac-edit{margin-left:auto}
.zk-account-family .ac-row .ac-hint{flex-basis:100%;font-size:13.5px;color:#55615a;line-height:1.5}
.zk-account-family .ac-danger,.zk-account-family .ac-danger:visited{color:#a32920}
.zk-account-family .wd-choices{margin:10px 0 0}
.zk-account-family .wd-choice{display:inline-flex;align-items:center;min-height:44px;border:1px solid #dde2dc;border-radius:999px;padding:8px 16px;font-weight:700;margin:0 8px 8px 0;background:#fff;color:#17211b;font-family:inherit;font-size:15.5px;cursor:pointer}
.zk-account-family .wd-choice.is-on{border:2px solid #143F2E;background:#E9F1EA}
.zk-account-family .cand-wrap{margin:10px 0 0}
.zk-account-family .cand{display:inline-flex;align-items:center;min-height:44px;border:1px solid #dde2dc;border-radius:999px;padding:8px 16px;font-weight:700;margin:0 8px 8px 0;background:#fff;color:#17211b;cursor:pointer;font-family:inherit;font-size:15.5px}
.zk-account-family .cand.is-on{border:2px solid #143F2E;background:#E9F1EA}
.zk-account-family .zk-record-row{display:flex;gap:12px;align-items:center;margin-top:12px;padding:10px 0;border-bottom:1px solid #dde2dc;color:inherit;text-decoration:none;min-height:56px}
.zk-account-family .zk-thumb{flex:none;width:76px;height:56px;border-radius:8px;object-fit:cover;background:#eef1ed;display:flex;align-items:center;justify-content:center;color:#55615a;font-size:12.5px;overflow:hidden}
.zk-account-family .zk-row-main{flex:1;min-width:0;display:grid;gap:2px}
.zk-account-family .zk-row-title{font-size:16px;font-weight:700;line-height:1.45;overflow-wrap:anywhere}
.zk-account-family .zk-row-meta{font-size:14px;color:#55615a;line-height:1.5;overflow-wrap:anywhere}
.zk-account-family .ac-utility{margin-top:16px;border-top:1px solid #dde2dc;padding-top:8px}
.zk-account-family .ac-utility summary{min-height:44px;display:flex;align-items:center;font-size:14px;font-weight:700;color:#55615a;cursor:pointer}
.zk-account-family .ac-utility .zt-sp-field{margin-top:8px}
.zk-account-family :is(a,button,summary):focus-visible{outline:3px solid #143f2e;outline-offset:3px}
@media(max-width:480px){.zk-account-family .ac-row{gap:6px 12px}.zk-account-family .ac-row .ac-label{width:96px}}
`;

export function renderNotificationsList(lang: Lang, displayName: string, alerts: AlertItem[], hasAvatar?: boolean, options: NoticesPageOptions = {}): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const pending = options.pending ?? null;
  const loadError = options.loadError === true;
  const accountHref = options.accountHref ?? `${p}/profile/settings`;
  const checkedAt = options.checkedAt ?? options.now ?? new Date();
  const panelState = loadError
    ? "notice-error"
    : pending
      ? (alerts.length >= 4 ? "notice-many" : "notice")
      : alerts.length === 0
        ? "notice-zero"
        : alerts.length >= 4
          ? "notice-many"
          : "notice-info";
  const appHead = `<header class="app-head"><span class="ah-title">${t("お知らせ・アカウント", "Notices & account")}</span></header>`;
  const accountLink = `<p style="margin:14px 0 0"><a class="zk-link" href="${escapeHtml(accountHref)}">${t("アカウントの確認・変更へ", "Review or change your account")}</a></p>`;
  const closing = `<p class="zk-closing">${t("ここまで", "That is all")}</p>`;
  let inner = "";
  if (loadError) {
    inner = `<h2 class="zk-h">${t("対応が要るもの", "Action required")}</h2>
      <p role="alert" style="font-size:16px;margin:6px 0 0">${t("お知らせを読み込めませんでした。通信の状態を確認して、もう一度お試しください。", "We could not load your notices. Check your connection and try again.")}</p>
      <p style="margin:14px 0 0"><a class="zk-btn" href="${escapeHtml(`${p}/profile/notifications`)}">${t("もう一度読み込む", "Load again")}</a></p>
      ${accountLink}
      ${closing}`;
  } else {
    const pendingHtml = pending
      ? `<a class="nt-row" href="${escapeHtml(pending.href)}" data-pending-place="${escapeHtml(pending.recordId)}" style="text-decoration:none;color:inherit">
          <span class="nt-thumb" aria-hidden="true">${t("写真なし", "No photo")}</span>
          <span class="nt-main">
            <span class="nt-title">${t("場所がまだ決まっていない記録があります（確認が要ります）", "A record still has no place chosen (confirmation needed)")}</span>
            <span class="nt-meta">${escapeHtml(pending.dateLabel)}${t("・押すと確認の画面へ進みます", " · Opens the confirmation screen")}</span>
          </span>
          <span class="nt-flag">${t("要対応", "Action")}</span>
        </a>`
      : `<p style="font-size:16px;margin:6px 0 0">${t("対応が要るものはありません。", "Nothing needs your action.")}</p>`;
    const rows = alerts.map((item) => {
      const photo = alertPhotoUrl(item as AccountNotice);
      const thumb = photo
        ? `<img class="nt-thumb" src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async">`
        : `<span class="nt-thumb" aria-hidden="true">${t("写真なし", "No photo")}</span>`;
      const href = `${p}/profile/notifications/${encodeURIComponent(item.deliveryId)}`;
      return `<a class="nt-row" href="${escapeHtml(href)}" data-delivery-id="${escapeHtml(item.deliveryId)}" style="text-decoration:none;color:inherit">
          ${thumb}
          <span class="nt-main">
            <span class="nt-title">${escapeHtml(alertTitle(item, en))}</span>
            <span class="nt-meta">${escapeHtml(formatDottedDateJst(noticeEffectiveDate(item as AccountNotice)))}</span>
          </span>
        </a>`;
    }).join("");
    const noticesHtml = alerts.length > 0
      ? rows
      : `<p style="font-size:16.5px;margin:6px 0 0">${t("新しいお知らせはありません。", "There are no new notices.")}</p>`;
    const manyNote = alerts.length >= 4
      ? `<p class="zk-note" style="font-size:14px">${t("お知らせは、直近30日分までを表示します。", "Notices are shown for the last 30 days.")}</p>`
      : "";
    inner = `<h2 class="zk-h">${t("対応が要るもの", "Action required")}</h2>
      ${pendingHtml}
      <h2 class="zk-h">${t("お知らせ", "Notices")}</h2>
      ${noticesHtml}
      ${manyNote}
      <p data-checked-at="1" style="font-size:13.5px;color:#55615a;margin:10px 0 0">${t("最終確認：", "Last checked: ")}${escapeHtml(formatDottedDateTimeJst(checkedAt))}</p>
      ${accountLink}
      ${closing}`;
  }
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${NOTIF_CSS}${ACCOUNT_FAMILY_CSS}</style>
  <section class="zt-sp zk-account-family" data-profile-view="i6" data-testid="notifications-list" data-state-panel="${panelState}">
    ${appHead}
    ${inner}
  </section>`;
  return renderZukanCommonShell({ lang, title: t("お知らせ・アカウント", "Notices & account"), activeNav: "profile", authenticated: true, displayName, avatarUrl: hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/notifications` });
}

export function renderNotificationDetail(lang: Lang, displayName: string, a: AlertItem, record: { id: string; title: string; observedAt: string; area: string | null; assetId: string | null } | null, hasAvatar?: boolean): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const text = typeof a.payload?.body === "string" ? a.payload.body.trim() : "";
  const recordRow = record
    ? `<ul class="zt-sp-list">${renderSubpageRow({
        href: `${p}/observations/${encodeURIComponent(record.id)}`,
        title: record.title,
        meta: [jpDate(record.observedAt, false, en), record.area ?? ""].filter(Boolean).join(" ・ "),
        thumbUrl: record.assetId ? `/thumb/400/${encodeURIComponent(record.assetId)}` : null,
      })}</ul>`
    : "";
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${NOTIF_CSS}</style>
  <section class="zt-sp" data-profile-view="i7" data-testid="notification-detail">
    ${renderSubpageHeader({ title: t("通知", "Notifications"), backHref: `${p}/profile/notifications`, backLabel: t("通知に戻る", "Back to notifications") })}
    <p class="zt-sp-lead">${escapeHtml(jpDate(a.createdAt, true, en))}</p>
    <h2 class="zt-sp-title">${escapeHtml(alertTitle(a, en))}</h2>
    ${text ? `<p class="zt-nt-quote">${escapeHtml(text)}</p>` : ""}
    ${recordRow}
    ${record ? `<a class="zt-sp-primary" href="${escapeHtml(`${p}/observations/${encodeURIComponent(record.id)}`)}">${t("記録を見る", "View the record")}</a>` : ""}
    <a class="zt-sp-secondary" href="${p}/profile/notifications">${t("通知の一覧へ", "All notifications")}</a>
  </section>
  <script>(()=>{try{fetch("/api/v1/me/alerts/read",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[${JSON.stringify(a.deliveryId)}]})}).catch(()=>{});}catch{}})();</script>`;
  return renderZukanCommonShell({ lang, title: t("通知", "Notifications"), activeNav: "profile", authenticated: true, displayName, avatarUrl: hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/notifications/${a.deliveryId}` });
}
