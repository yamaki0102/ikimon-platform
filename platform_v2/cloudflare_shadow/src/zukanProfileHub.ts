import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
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

export function renderProfileSettingsHub(lang: Lang, opts: { displayName: string; email: string | null; recordCount: number; publicRecordCount?: number; flash: string | null; hasAvatar?: boolean }): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const plain = (href: string, title: string, meta: string) =>
    `<li><a class="zt-sp-row" href="${escapeHtml(href)}" style="min-height:64px"><span class="zt-sp-body"><strong>${escapeHtml(title)}</strong>${meta ? `<small>${escapeHtml(meta)}</small>` : ""}</span>${CHEV}</a></li>`;
  const pub = opts.publicRecordCount ?? 0;
  const wLines = en
    ? `If you delete your account, your ${opts.recordCount} ${opts.recordCount === 1 ? "record" : "records"}${pub > 0 ? ` (${pub} of them published)` : ""} and your account will be removed entirely, including records published to the field guide. Any field notebooks you have published will also be taken down. This cannot be undone.`
    : `退会すると、自分の記録${opts.recordCount}件${pub > 0 ? `（うち公開 ${pub}件）` : ""}とアカウントが全部消えます。図鑑に載せた記録も消えます。公開している野帳も一緒に取り下げられます。消したあとは、元に戻せません。`;
  const body = `<style>${ZUKAN_SUBPAGE_CSS}
.zt-ps-id{display:flex;align-items:center;gap:16px;padding:8px 0 16px;border-bottom:1px solid #dde2dc}
.zt-ps-av{flex:none;display:grid;place-items:center;width:64px;height:64px;border-radius:50%;background:#143F2E;color:#fff;font-size:1.75rem;font-weight:700}
.zt-ps-id strong{display:block;font-size:1.125rem}.zt-ps-id small{color:#55615a;overflow-wrap:anywhere}
.zt-ps-h{margin:8px 0 0;font-size:1.375rem}
.zt-ps-warn{margin:0;padding:18px;border-radius:18px;background:#fdecea;color:#b3261e;line-height:1.8}
.zt-ps-danger,.zt-ps-danger:visited{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:52px;border:1.5px solid #b3261e;border-radius:16px;background:#fff;color:#b3261e;font:inherit;font-weight:700;cursor:pointer}
.zt-ps-danger[disabled]{opacity:.45;cursor:not-allowed}
.zt-ps-ack{display:flex;gap:10px;align-items:center;font-weight:600}.zt-ps-ack input{width:24px;height:24px;accent-color:#b3261e}
.zt-ps-lang{display:flex;gap:10px}.zt-ps-lang select{flex:1}
</style>
  <section class="zt-sp" data-profile-view="i12" data-testid="profile-settings">
    ${renderSubpageHeader({ title: t("ログアウト・退会", "Log out / Delete account"), backHref: `${p}/profile`, backLabel: t("自分に戻る", "Back to Me") })}
    <div class="zt-ps-id">${opts.hasAvatar ? `<span class="zt-ps-av" style="background-image:url(&quot;/api/v1/profile/avatar/me&quot;);background-size:cover;background-position:center" aria-hidden="true"></span>` : `<span class="zt-ps-av" aria-hidden="true">${escapeHtml(esc1(opts.displayName))}</span>`}<div><strong>${escapeHtml(opts.displayName)}</strong>${opts.email ? `<small>${escapeHtml(opts.email)}</small>` : ""}</div></div>
    ${opts.flash ? `<p class="zt-sp-lead" role="status">${t("保存しました。", "Saved.")}</p>` : ""}
    <ul class="zt-sp-list">
      ${plain(`${p}/profile/settings/edit`, t("プロフィール", "Profile"), t("名前と自己紹介", "Name and bio"))}
      ${plain(`${p}/profile/settings/notifications`, t("通知", "Notifications"), t("コメントや観察会のお知らせ", "Comments and event updates"))}
      ${plain(`${p}/profile/public-settings`, t("公開の範囲", "Visibility"), t("ほかの人に何が見えるかを決めます", "Choose what others can see"))}
      ${plain(`${p}/profile/settings/account`, t("連携とアカウント", "Connections and account"), "")}
    </ul>
    <form class="zt-sp-field" action="/api/v1/profile/language" method="post" data-testid="language-form">
      <span>${t("表示言語", "Display language")}</span>
      <div class="zt-ps-lang"><select class="zt-sp-input" name="lang" aria-label="${t("表示言語", "Display language")}">
        <option value="ja"${lang === "ja" ? " selected" : ""}>日本語</option><option value="en"${lang === "en" ? " selected" : ""}>English</option><option value="es"${lang === "es" ? " selected" : ""}>Español</option><option value="pt-br"${lang === "pt-br" ? " selected" : ""}>Português</option>
      </select><button class="zt-sp-secondary" type="submit" style="width:auto">${t("保存", "Save")}</button></div>
    </form>
    <button class="zt-sp-secondary" type="button" data-logout>${t("ログアウト", "Log out")}</button>
    <h2 class="zt-ps-h">${t("退会", "Delete account")}</h2>
    <p class="zt-ps-warn" data-testid="withdrawal-confirmation">${escapeHtml(wLines)}</p>
    <form method="post" action="/api/v1/account/withdraw" style="display:grid;gap:12px">
      <label class="zt-ps-ack"><input type="checkbox" name="acknowledged" value="yes" required data-withdrawal-ack><span>${t("消える内容を確認しました", "I understand what will be deleted")}</span></label>
      <button type="submit" class="zt-ps-danger" data-withdrawal-submit>${t("退会する", "Delete my account")}</button>
    </form>
  </section>
  <script>(()=>{const b=document.querySelector("[data-logout]");if(b)b.addEventListener("click",async()=>{b.disabled=true;try{await fetch("/api/v1/auth/session/logout",{method:"POST",credentials:"same-origin"});}catch{}location.href="${p}/";});})();</script>`;
  return renderZukanCommonShell({ lang, title: t("ログアウト・退会", "Log out / Delete account"), activeNav: "profile", authenticated: true, displayName: opts.displayName, avatarUrl: opts.hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/settings` });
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
  subject_proposal: "記録の候補が届きました",
  taxon_match: "フォロー中の生きものの記録があります",
  area_watch: "見ている場所に新しい記録があります",
  municipality_invasive: "外来種らしき記録のお知らせ",
};
const KIND_ICON: Record<string, string> = {
  record_feedback_ready: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  subject_proposal: '<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0A2.5 2.5 0 0 1 5 12.5z"/>',
};
const BELL = '<path d="M6 17h12l-1.5-2v-4.5a4.5 4.5 0 0 0-9 0V15z"/><path d="M10 20a2 2 0 0 0 4 0"/>';

const alertTitle = (a: AlertItem, en = false): string => {
  const t = a.payload?.title;
  return typeof t === "string" && t.trim() ? t.trim() : ((en ? KIND_TITLE_EN : KIND_TITLE)[a.triggerKind] ?? (en ? "You have a new notice" : "お知らせが届きました"));
};

const NOTIF_CSS = `
.zt-nt-row,.zt-nt-row:visited{display:flex;align-items:center;gap:14px;padding:16px 0;border-bottom:1px solid #dde2dc;color:#17251b;text-decoration:none}
.zt-nt-ic{flex:none;display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:#f4f5f0;color:#143F2E}
.zt-nt-ic svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.zt-nt-dot{flex:none;width:12px;height:12px;border-radius:50%;background:#b3261e}
.zt-nt-body{flex:1;min-width:0}.zt-nt-body strong{display:block;font-size:1.0625rem;line-height:1.5;overflow-wrap:anywhere}.zt-nt-body small{display:block;color:#55615a;margin-top:4px}
.zt-nt-quote{margin:0;padding:18px;border-radius:18px;background:#f4f5f0;line-height:1.8;overflow-wrap:anywhere;white-space:pre-wrap}
`;

export function renderNotificationsList(lang: Lang, displayName: string, alerts: AlertItem[], hasAvatar?: boolean): string {
  const p = pfx(lang);
  const en = lang !== "ja";
  const t = (ja: string, e: string): string => (en ? e : ja);
  const items = alerts.map((a) => {
    const unread = !a.acknowledgedAt;
    return `<li><a class="zt-nt-row" href="${escapeHtml(`${p}/profile/notifications/${encodeURIComponent(a.deliveryId)}`)}"><span class="zt-nt-ic"><svg viewBox="0 0 24 24" aria-hidden="true">${KIND_ICON[a.triggerKind] ?? BELL}</svg></span><span class="zt-nt-body"><strong>${escapeHtml(alertTitle(a, en))}</strong><small>${escapeHtml(jpDate(a.createdAt, true, en))}</small></span>${unread ? `<span class="zt-nt-dot" aria-label="${t("未読", "Unread")}"></span>` : ""}</a></li>`;
  }).join("");
  const body = `<style>${ZUKAN_SUBPAGE_CSS}${NOTIF_CSS}</style>
  <section class="zt-sp" data-profile-view="i6" data-testid="notifications-list">
    ${renderSubpageHeader({ title: t("通知", "Notifications"), backHref: `${p}/profile`, backLabel: t("自分に戻る", "Back to Me") })}
    ${items ? `<ul class="zt-sp-list">${items}</ul>` : `<p class="zt-sp-empty">${t("まだ通知はありません。", "No notifications yet.")}</p>`}
  </section>`;
  return renderZukanCommonShell({ lang, title: t("通知", "Notifications"), activeNav: "profile", authenticated: true, displayName, avatarUrl: hasAvatar ? "/api/v1/profile/avatar/me" : null, bodyHtml: body, pathname: `${p}/profile/notifications` });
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
