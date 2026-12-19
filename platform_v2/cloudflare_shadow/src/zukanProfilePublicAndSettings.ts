import type { Env } from "./core/env";
import { escapeHtml, json, readJson } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { ZUKAN_SUBPAGE_CSS, renderSubpageHeader } from "./zukanSubpageUi";
import { NEUTRAL_TAXON_FALLBACK_JA, isWeakTaxonLabel, resolveTaxonNamesForObservations } from "./taxonNameResolver";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

async function ensureProfileVisibilityTable(db: Env["OBS_DB"]): Promise<void> {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS zukan_profile_visibility (
      user_id TEXT PRIMARY KEY,
      is_public INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  ).run();
}

async function isUserProfilePublic(db: Env["OBS_DB"], userId: string): Promise<boolean> {
  await ensureProfileVisibilityTable(db);
  const row = await db.prepare(
    "SELECT is_public FROM zukan_profile_visibility WHERE user_id = ? LIMIT 1"
  ).bind(userId).first<{ is_public: number }>();
  return row?.is_public === 1;
}

export async function handleProfilePublicSettingsRoute(
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  if (!session || session.banned) {
    return new Response("Unauthorized", {
      status: 302,
      headers: { location: `${prefix}/login?redirect=${encodeURIComponent(`${prefix}/profile/public-settings`)}` },
    });
  }

  const isPublic = await isUserProfilePublic(db, session.userId);
  const bodyHtml = `<style>${ZUKAN_SUBPAGE_CSS}.zt-pv-opts{display:grid;gap:4px}.zt-pv-opt{display:flex;gap:14px;align-items:flex-start;min-height:56px;padding:12px 0;border-bottom:1px solid #dde2dc}.zt-pv-opt input{width:24px;height:24px;margin-top:2px;accent-color:#143F2E;flex:none}.zt-pv-opt span{display:grid;gap:2px}.zt-pv-opt small{color:#55615a;line-height:1.6}</style><section class="zt-sp" data-profile-view="i10-pub">
    ${renderSubpageHeader({ title: isEn ? "Who can see this" : "公開の範囲", backHref: `${prefix}/profile/settings/edit`, backLabel: isEn ? "Back" : "戻る" })}
    <h2 class="zt-sp-title" style="font-size:1.125rem;margin:8px 0 0">${isEn ? "Profile" : "プロフィール"}</h2>
    <div class="zt-pv-opts" role="radiogroup" aria-label="${isEn ? "Profile visibility" : "プロフィールの公開"}">
      <label class="zt-pv-opt"><input type="radio" name="profile-vis" value="false" data-profile-vis-option${isPublic ? "" : " checked"}><span><strong>${isEn ? "Keep private" : "非公開にする"}</strong><small>${isEn ? "Your field name and records are not visible to others." : "フィールドネームも記録も、ほかの人には見えません。"}</small></span></label>
      <label class="zt-pv-opt"><input type="radio" name="profile-vis" value="true" data-profile-vis-option${isPublic ? " checked" : ""}><span><strong>${isEn ? "Make public" : "公開する"}</strong><small>${isEn ? "Others see only three numbers: public records, listed species, and recorded places." : "「公開中の記録」「図鑑に掲載」「記録した場所」の3つの数字だけが、ほかの人に見えます。"}</small></span></label>
    </div>
    <p class="zt-sp-text" style="background:#f4f6f3;border-radius:14px;padding:14px">${isEn ? "Only your field name is used; your real name is never registered. Even when private, you can list records on place pages. Your name is not shown then." : "名前はフィールドネームだけを使います。本名は登録もしません。非公開でも、図鑑や場所のページに記録を載せることはできます。そのとき名前は出ません。"}</p>
    <p class="zt-sp-text">${isEn ? "Current status" : "現在の設定"}: <strong id="profile-vis-label">${
      isPublic ? (isEn ? "Public" : "公開中") : (isEn ? "Private (default)" : "非公開（既定）")
    }</strong></p>
    <a class="zt-sp-secondary" href="${escapeHtml(`${prefix}/u/${encodeURIComponent(session.userId)}`)}">${isEn ? "Preview public view" : "他人から見た表示を確認"}</a>
    <script>
      (() => {
        const opts = document.querySelectorAll("[data-profile-vis-option]");
        opts.forEach((o) => o.addEventListener("change", async () => {
          const res = await fetch("/api/v1/profile/visibility", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ isPublic: o.value === "true" }),
          });
          if (res.ok) location.reload();
        }));
      })();
    </script>
  </section>`;

  const html = renderZukanCommonShell({
    lang,
    title: isEn ? "Profile visibility" : "プロフィールの公開設定",
    activeNav: "profile",
    authenticated: true,
    displayName: session.displayName ?? null,
    avatarUrl: session.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml,
    pathname: `${prefix}/profile/public-settings`,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export async function handleUpdateProfileVisibility(
  request: Request,
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  if (!session || session.banned) {
    return json({ ok: false, error: "unauthorized" }, 401, { "cache-control": "no-store" });
  }
  const body = await readJson<{ isPublic?: unknown }>(request);
  const isPublic = body.isPublic === true;

  await ensureProfileVisibilityTable(db);
  await db.prepare(
    `INSERT INTO zukan_profile_visibility (user_id, is_public, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id) DO UPDATE SET
       is_public = excluded.is_public,
       updated_at = CURRENT_TIMESTAMP`
  ).bind(session.userId, isPublic ? 1 : 0).run();

  return json({ ok: true, isPublic }, 200, { "cache-control": "no-store" });
}

type PublicProfileRecordRow = {
  observation_id: string;
  observed_at: string;
  taxon_label: string | null;
  visibility: string;
  area_label?: string | null;
  place_id?: string | null;
  place_name?: string | null;
  place_summary?: string | null;
  asset_count?: number | null;
  photo_key?: string | null;
  emergency_hidden?: number | null;
  withdrawal_status?: string | null;
};

async function safePublicProfileRows<T>(db: Env["OBS_DB"], sql: string, binds: readonly (string | number | null)[]): Promise<T[]> {
  try {
    const res = await db.prepare(sql).bind(...binds).all<T>();
    return Array.isArray(res?.results) ? res.results : [];
  } catch {
    return [];
  }
}

function publicProfileDottedDate(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value ? value.slice(0, 10).replace(/-/g, ".") : "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${get("year")}.${get("month")}.${get("day")}`;
}

function publicProfileSeasonMonth(value: string): number {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) {
    const m = /^\d{4}-(\d{2})/u.exec(value);
    return m ? Number(m[1]) : 0;
  }
  const d = new Date(time + 9 * 60 * 60 * 1000);
  return d.getUTCMonth() + 1;
}

const PUBLIC_PROFILE_CSS = `
:root{color-scheme:light;--ink:#17211b;--muted:#55615a;--line:#dde2dc;--green:#143f2e;--band:#f7f7f3}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--ink);font-family:"Noto Sans JP",system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.6}
a,a:visited{color:var(--green)}
.zpub-head{display:flex;align-items:center;gap:14px;padding:12px 20px;border-bottom:1px solid var(--line);background:#fff}
.zpub-logo,.zpub-logo:visited{display:inline-flex;align-items:center;gap:8px;min-height:44px;text-decoration:none;color:var(--ink);font-weight:800}
.zpub-logo img{width:26px;height:26px;display:block}
.zpub-title{font-weight:800;font-size:16px}
.zpub-back,.zpub-back:visited{margin-left:auto;min-height:44px;display:inline-flex;align-items:center;font-weight:700;text-underline-offset:4px}
.zpub-page{width:100%;max-width:720px;margin:0 auto;padding:6px 20px 48px;display:grid;gap:14px;min-width:0}
.zpub-page h1{margin:8px 0 0;font-size:28px;line-height:1.3;font-weight:800;overflow-wrap:anywhere}
.zpub-page h2{margin:14px 0 0;font-size:20px;line-height:1.35;font-weight:800}
.zpub-page p{margin:0}
.zpub-lead{margin:0;color:var(--muted);font-size:14px;line-height:1.7}
.zpub-season{margin:0;font-size:15.5px;line-height:1.8}
.zpub-row,.zpub-row:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:10px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
.zpub-thumb{flex:none;width:76px;height:76px;border-radius:14px;object-fit:cover;background:var(--band);display:grid;place-items:center;font-size:12.5px;color:var(--muted);overflow:hidden}
img.zpub-thumb{display:block}
.zpub-row-main{flex:1;min-width:0;display:grid;gap:2px}
.zpub-row-name{font-size:17px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
.zpub-row-title{font-size:16px;font-weight:700;line-height:1.45;overflow-wrap:anywhere}
.zpub-row-desc,.zpub-row-meta{display:block;font-size:14.5px;color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.zpub-link,.zpub-link:visited{display:inline-flex;align-items:center;min-height:44px;color:var(--green);font-weight:700;text-underline-offset:4px}
.zpub-empty{margin:0;font-size:16.5px;line-height:1.7}
.zpub-closing{margin:8px 0 0;text-align:center;color:var(--muted);font-size:14px}
.zpub-page :is(a,button):focus-visible{outline:3px solid #000;outline-offset:3px}
@media(max-width:390px){.zpub-head{padding:10px 14px}.zpub-page{padding:6px 14px 40px}.zpub-row{gap:12px}.zpub-thumb{width:68px;height:68px}}
`;

function renderPublicProfileDocument(lang: "ja" | "en" | "es" | "pt-br", title: string, bodyHtml: string): string {
  const isEn = lang !== "ja";
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const t = (ja: string, e: string): string => (isEn ? e : ja);
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)} — ZUKAN</title>
  <style>${PUBLIC_PROFILE_CSS}</style>
</head>
<body data-public-profile="1">
  <header class="zpub-head">
    <a class="zpub-logo" href="${escapeHtml(`${prefix}/`)}"><img src="/assets/brand/zukan-symbol-v2.svg" alt="" width="26" height="26"><span>ZUKAN</span></a>
    <span class="zpub-title">${t("公開プロフィール", "Public profile")}</span>
    <a class="zpub-back" href="${escapeHtml(`${prefix}/`)}">${t("地域のトップへ", "To the area top")}</a>
  </header>
  <main class="zpub-page">
    ${bodyHtml}
  </main>
</body>
</html>`;
}

export async function handlePublicUserProfileRoute(
  targetUserId: string,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"],
  coreDb?: Env["CORE_DB"] | null
): Promise<Response> {
  const isEn = lang !== "ja";
  const t = (ja: string, e: string): string => (isEn ? e : ja);
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const isPublic = await isUserProfilePublic(db, targetUserId);

  let bodyHtml = "";
  if (!isPublic) {
    bodyHtml = `<section data-profile-view="p2" data-public-profile-state="private">
      <h1 class="zpub-title" style="font-size:1.25rem;margin:10px 0 0">${t("非公開のプロフィール", "Private profile")}</h1>
      <p class="zpub-empty">${t("このプロフィールは非公開です。", "This profile is currently private.")}<br>${t("図鑑や場所のページでは、名前なしで記録が出ています。", "Their records can still appear on field-guide and place pages, without a name.")}</p>
    </section>`;
  } else {
    const profileRow = coreDb
      ? await coreDb
          .prepare(`SELECT display_name, profile_bio FROM user_profiles WHERE user_id = ?`)
          .bind(targetUserId)
          .first<{ display_name: string | null; profile_bio: string | null }>()
          .catch(() => null)
      : null;
    const authRow = !profileRow && coreDb
      ? await coreDb
          .prepare(`SELECT display_name FROM auth_users WHERE user_id = ?`)
          .bind(targetUserId)
          .first<{ display_name: string | null }>()
          .catch(() => null)
      : null;
    const fieldName = profileRow?.display_name?.trim() || authRow?.display_name?.trim() || "";
    let rows = await safePublicProfileRows<PublicProfileRecordRow>(
      db,
      `SELECT o.observation_id, o.observed_at, o.taxon_label, o.visibility,
              r.public_area_label AS area_label, r.asset_count,
              c.field_id AS place_id, p.canonical_name AS place_name, p.public_summary AS place_summary,
              (SELECT a.public_derivative_key FROM asset_ledger a
                WHERE a.observation_id = o.observation_id AND a.processing_state = 'uploaded'
                  AND a.public_derivative_key IS NOT NULL AND a.exif_scrub_state = 'scrubbed'
                  AND a.public_derivative_verified_at IS NOT NULL AND a.public_derivative_metadata_json IS NOT NULL
                  AND a.public_derivative_metadata_json NOT LIKE '%"scannedContainer":"svg+xml"%'
                  AND a.public_derivative_metadata_json NOT LIKE '%"contentType":"image/svg%'
                  AND a.mime LIKE 'image/%'
                ORDER BY COALESCE(a.public_ready_at, a.uploaded_at, '') DESC LIMIT 1) AS photo_key,
              o.emergency_hidden, rt.withdrawal_status
         FROM observations o
         JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
         LEFT JOIN civic_observation_contexts c ON c.visit_id = o.observation_id
         LEFT JOIN places p ON p.place_id = c.field_id AND p.public_profile_status = 'published'
         LEFT JOIN observation_data_rights rt ON rt.visit_id = o.observation_id
        WHERE o.owner_user_id = ? AND o.visibility = 'public' AND COALESCE(o.emergency_hidden, 0) = 0
        ORDER BY o.observed_at DESC, o.observation_id DESC LIMIT 100`,
      [targetUserId]
    );
    if (rows.length === 0) {
      rows = await safePublicProfileRows<PublicProfileRecordRow>(
        db,
        `SELECT o.observation_id, o.observed_at, o.taxon_label, o.visibility,
                o.public_area_label AS area_label, r.asset_count, NULL AS place_id, NULL AS place_name, NULL AS place_summary, NULL AS photo_key
           FROM observations o JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
          WHERE o.owner_user_id = ? AND o.visibility = 'public'
          ORDER BY o.observed_at DESC LIMIT 100`,
        [targetUserId]
      );
    }
    if (rows.length === 0) {
      rows = await safePublicProfileRows<PublicProfileRecordRow>(
        db,
        `SELECT o.observation_id, '' AS observed_at, o.taxon_label, o.visibility,
                NULL AS area_label, 0 AS asset_count, NULL AS place_id, NULL AS place_name, NULL AS place_summary, NULL AS photo_key
           FROM observations o JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
          WHERE o.owner_user_id = ? AND o.visibility = 'public' LIMIT 100`,
        [targetUserId]
      );
    }
    const publicRows = rows
      .filter((r) => r.visibility === "public" && Number(r.emergency_hidden ?? 0) !== 1)
      .filter((r) => r.withdrawal_status == null || r.withdrawal_status === "active")
      .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at) || b.observation_id.localeCompare(a.observation_id));
    const resolved = publicRows.length > 0
      ? await resolveTaxonNamesForObservations(
          db as never,
          publicRows.map((r) => ({ observationId: r.observation_id, observationTaxonLabel: r.taxon_label ?? null })),
        ).catch(() => new Map())
      : new Map();
    const records = publicRows.map((row) => {
      const hidden = Number(row.asset_count ?? 0) < 0;
      const name = resolved.get(row.observation_id);
      const resolvedName = name && (name.effectiveTaxonLabel || name.displayName !== NEUTRAL_TAXON_FALLBACK_JA) ? name.displayName : "";
      const title = hidden
        ? t("（種の名前は伏せています）", "(Species name withheld)")
        : resolvedName || (row.taxon_label && !isWeakTaxonLabel(row.taxon_label) ? row.taxon_label.trim() : "") || t("名前なしの記録", "Untitled record");
      const placeName = hidden
        ? t("場所も伏せています", "Place withheld")
        : (String(row.place_name ?? "").trim() || String(row.area_label ?? "").trim() || "");
      return {
        observationId: row.observation_id,
        observedAt: row.observed_at,
        dateLabel: publicProfileDottedDate(row.observed_at),
        title,
        placeName,
        placeId: hidden ? null : String(row.place_id ?? "").trim() || null,
        placeSummary: hidden ? null : String(row.place_summary ?? "").trim() || null,
        photoUrl: hidden || !row.photo_key ? null : `/${String(row.photo_key).replace(/^\/+/, "")}`,
        hidden,
        resolvedSeasonName: hidden ? "" : (resolvedName || (row.taxon_label && !isWeakTaxonLabel(row.taxon_label) ? row.taxon_label.trim() : "")),
      };
    });
    if (records.length === 0) {
      bodyHtml = `<section data-profile-view="p1" data-public-profile-state="zero">
        <h1>${escapeHtml(fieldName)}</h1>
        <p class="zpub-empty">${t("まだ公開している記録はありません。", "No public records yet.")}</p>
        <p class="zpub-closing">${t("ここまで", "That is all")}</p>
      </section>`;
    } else {
      const placeMap = new Map<string, { placeId: string | null; name: string; description: string | null; photoUrl: string | null; count: number }>();
      for (const r of records) {
        if (r.hidden || !r.placeName) continue;
        const key = r.placeId ? `id:${r.placeId}` : `name:${r.placeName}`;
        const cur = placeMap.get(key);
        if (cur) {
          cur.count += 1;
          if (!cur.photoUrl && r.photoUrl) cur.photoUrl = r.photoUrl;
          if (!cur.description && r.placeSummary) cur.description = r.placeSummary;
        } else {
          placeMap.set(key, { placeId: r.placeId, name: r.placeName, description: r.placeSummary, photoUrl: r.photoUrl, count: 1 });
        }
      }
      const places = [...placeMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja")).slice(0, 3);
      const seasonNames: Record<string, string[]> = { spring: [], summer: [], autumn: [], winter: [] };
      for (const r of records) {
        if (r.hidden || !r.resolvedSeasonName) continue;
        const month = publicProfileSeasonMonth(r.observedAt);
        const key = month >= 3 && month <= 5 ? "spring" : month >= 6 && month <= 8 ? "summer" : month >= 9 && month <= 11 ? "autumn" : "winter";
        if (!seasonNames[key]!.includes(r.resolvedSeasonName)) seasonNames[key]!.push(r.resolvedSeasonName);
      }
      const seasonLabels = isEn
        ? ([["spring", "Spring"], ["summer", "Summer"], ["autumn", "Autumn"], ["winter", "Winter"]] as const)
        : ([["spring", "春"], ["summer", "夏"], ["autumn", "秋"], ["winter", "冬"]] as const);
      const seasonParts = seasonLabels
        .filter(([key]) => (seasonNames[key]?.length ?? 0) > 0)
        .map(([key, label]) => `${label}${isEn ? ": " : "は"}${seasonNames[key]!.slice(0, 4).join(isEn ? ", " : "・")}`);
      const seasonText = seasonParts.length > 0
        ? t(`公開している記録から見ると、${seasonParts.join("、")}。`, `From the public records, ${seasonParts.join("; ")}.`)
        : t("公開している記録から見ると、季節の動きはまだ読み取れません。", "From the public records, no seasonal movement is readable yet.");
      const thumb = (url: string | null, label?: string): string => url
        ? `<img class="zpub-thumb" src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async">`
        : `<span class="zpub-thumb" aria-hidden="true">${escapeHtml(label ?? t("写真なし", "No photo"))}</span>`;
      const placeRows = places.map((pl) => {
        const inner = `${thumb(pl.photoUrl)}<span class="zpub-row-main"><span class="zpub-row-name">${escapeHtml(pl.name)}</span>${pl.description ? `<span class="zpub-row-desc">${escapeHtml(pl.description)}</span>` : ""}</span>`;
        return pl.placeId
          ? `<a class="zpub-row" href="${escapeHtml(`${prefix}/places/${encodeURIComponent(pl.placeId)}`)}">${inner}</a>`
          : `<div class="zpub-row">${inner}</div>`;
      }).join("");
      const recordRows = records.slice(0, 8).map((r) => {
        const meta = [r.placeName, r.dateLabel].filter(Boolean).join(isEn ? " · " : "・");
        return `<a class="zpub-row" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(r.observationId)}`)}"${r.hidden ? ' data-hidden-species-record="1"' : ""}>${thumb(r.photoUrl)}<span class="zpub-row-main"><span class="zpub-row-title">${escapeHtml(r.title)}</span>${meta ? `<span class="zpub-row-meta">${escapeHtml(meta)}</span>` : ""}</span></a>`;
      }).join("");
      bodyHtml = `<section data-profile-view="p1" data-public-profile-state="records">
        <h1>${escapeHtml(fieldName)}</h1>
        <h2>${t("よく記録する場所", "Places they record often")}</h2>
        <p class="zpub-lead">${t("公開している記録だけから数えた場所です。件数は出しません。多い順に、最大3件まで出します。", "These places are counted only from public records. Counts are not shown. Up to three places, most recorded first.")}</p>
        ${placeRows}
        <h2>${t("季節の動き", "Seasonal movement")}</h2>
        <p class="zpub-season" data-public-profile-season="1">${escapeHtml(seasonText)}</p>
        <h2>${t("最近の公開記録", "Recent public records")}</h2>
        ${recordRows}
        <a class="zpub-link zpub-see-all" href="${escapeHtml(`${prefix}/records?view=public`)}">${t("公開記録をすべて見る", "See all public records")}</a>
        <p class="zpub-closing">${t("ここまで", "That is all")}</p>
      </section>`;
    }
  }

  const title = t("公開プロフィール", "Public profile");
  const html = renderPublicProfileDocument(lang, title, bodyHtml);
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
