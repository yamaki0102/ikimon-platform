import type { Env } from "./core/env";
import { escapeHtml, json } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { NEUTRAL_TAXON_FALLBACK_JA, resolveTaxonNamesForObservations } from "./taxonNameResolver";
import { ZUKAN_SUBPAGE_CSS, renderSubpageHeader, renderSubpageRow } from "./zukanSubpageUi";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

type MyRecordRow = {
  observation_id: string;
  taxon_label: string | null;
  observed_at: string;
  visibility: string;
  public_area_label?: string | null;
  asset_id?: string | null;
  emergency_hidden?: number | null;
};

type VisibilityFilter = "all" | "public" | "private" | "hidden";

function normalizeVisibilityFilter(raw: string | null): VisibilityFilter {
  if (raw === "public" || raw === "private" || raw === "hidden") {
    return raw;
  }
  return "all";
}

const PAGE_SIZE = 100;

function parseBefore(raw: string | null): { at: string; id: string } | null {
  if (!raw) return null;
  const i = raw.indexOf("|");
  if (i <= 0 || i === raw.length - 1) return null;
  return { at: raw.slice(0, i), id: raw.slice(i + 1) };
}

async function queryMyRecords(userId: string, filter: VisibilityFilter, before: string | null, db: Env["OBS_DB"]) {
  const cursor = parseBefore(before);
  const where = ["o.owner_user_id = ?"];
  const binds: string[] = [userId];
  if (filter === "public") where.push("o.visibility = 'public'");
  if (filter === "private") where.push("o.visibility <> 'public'");
  if (filter === "hidden") where.push("o.emergency_hidden = 1");
  if (cursor) {
    where.push("(o.observed_at < ? OR (o.observed_at = ? AND o.observation_id < ?))");
    binds.push(cursor.at, cursor.at, cursor.id);
  }
  const run = (select: string) =>
    db
      .prepare(
        `SELECT ${select}
           FROM observations o
          WHERE ${where.join(" AND ")}
          ORDER BY o.observed_at DESC, o.observation_id DESC
          LIMIT ${PAGE_SIZE + 1}`
      )
      .bind(...binds)
      .all<MyRecordRow>()
      .then((r) => r.results);
  const baseSelect = "o.observation_id AS observation_id, o.taxon_label AS taxon_label, o.observed_at AS observed_at, o.visibility AS visibility";
  const fullSelect = `${baseSelect}, o.public_area_label AS public_area_label,
              (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' LIMIT 1) AS asset_id`;
  const rows = await run(`${fullSelect}, o.emergency_hidden AS emergency_hidden`)
    .catch(() => run(fullSelect))
    .catch(() => run(baseSelect))
    .catch(() => [] as MyRecordRow[]);

  const page = rows.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  const nextCursor = rows.length > PAGE_SIZE && last ? `${last.observed_at}|${last.observation_id}` : null;
  const resolvedNames = await resolveTaxonNamesForObservations(
    db,
    page.map((r) => ({ observationId: r.observation_id, observationTaxonLabel: r.taxon_label }))
  );
  const records = page.map((r) => {
    const resolved = resolvedNames.get(r.observation_id);
    const taxonDisplayName = resolved && (resolved.effectiveTaxonLabel || resolved.displayName !== NEUTRAL_TAXON_FALLBACK_JA)
      ? resolved.displayName
      : "";
    return {
      observationId: r.observation_id,
      taxonDisplayName,
      observedAt: r.observed_at,
      visibility: r.visibility === "public" ? "public" : "private",
      areaLabel: r.public_area_label ?? null,
      assetId: r.asset_id ?? null,
      emergencyHidden: Number(r.emergency_hidden ?? 0) === 1,
    };
  });
  return { records, nextCursor };
}

async function queryMyRecordCounts(userId: string, db: Env["OBS_DB"]): Promise<{ total: number; publicCount: number; hiddenCount: number } | null> {
  type CountRow = { total: number | null; public_count: number | null; hidden_count?: number | null };
  const base = "COUNT(*) AS total, SUM(CASE WHEN visibility = 'public' THEN 1 ELSE 0 END) AS public_count";
  const run = (select: string) =>
    db
      .prepare(`SELECT ${select} FROM observations WHERE owner_user_id = ?`)
      .bind(userId)
      .all<CountRow>()
      .then((r) => {
        const row = r.results?.[0];
        return row
          ? { total: Number(row.total ?? 0) || 0, publicCount: Number(row.public_count ?? 0) || 0, hiddenCount: Number(row.hidden_count ?? 0) || 0 }
          : null;
      });
  return run(`${base}, SUM(CASE WHEN emergency_hidden = 1 THEN 1 ELSE 0 END) AS hidden_count`)
    .catch(() => run(base))
    .catch(() => null);
}

export async function handleMyRecordsApi(
  url: URL,
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  if (!session?.userId) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const filter = normalizeVisibilityFilter(url.searchParams.get("visibility"));
  const { records, nextCursor } = await queryMyRecords(session.userId, filter, url.searchParams.get("before"), db);
  return json({ ok: true, visibility: filter, records, nextCursor });
}

export async function handleMyRecordsRoute(
  url: URL,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  if (!session?.userId) {
    const html = renderZukanCommonShell({
      title: "自分の記録 | ikimon",
      lang,
      activeNav: "profile",
      authenticated: false,
      bodyHtml: `<section class="zt-hub-card" data-profile-view="i2-i3" data-my-records-auth-required="1">
        <h1>自分の記録</h1>
        <p>自分の記録を見るにはログインしてください。</p>
        <a class="zt-btn-capture" href="/${lang}/login">ログイン</a>
      </section>`,
    });
    return new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const filter = normalizeVisibilityFilter(url.searchParams.get("visibility"));
  const [{ records: shown, nextCursor }, counts] = await Promise.all([
    queryMyRecords(session.userId, filter, url.searchParams.get("before"), db),
    queryMyRecordCounts(session.userId, db),
  ]);
  const totalCount = counts?.total ?? shown.length;
  const publicCount = counts?.publicCount ?? shown.filter((r) => r.visibility === "public").length;
  const hiddenCount = counts?.hiddenCount ?? shown.filter((r) => r.emergencyHidden).length;

  const filterLinks = (
    [
      { key: "all", label: `すべて (${totalCount})` },
      { key: "public", label: `公開中 (${publicCount})` },
      { key: "private", label: `自分だけ (${totalCount - publicCount})` },
      ...(hiddenCount > 0 ? [{ key: "hidden", label: `非表示中 (${hiddenCount})` }] : []),
    ] as const
  )
    .map((f) => {
      const active = f.key === filter;
      return `<a class="zt-my-tab${active ? " is-active" : ""}" href="/${lang}/profile/records?visibility=${f.key}"${active ? ' aria-current="page"' : ""}>${f.label}</a>`;
    })
    .join("");

  const shortDate = (value: string): string => {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Intl.DateTimeFormat("ja", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(time)) : "";
  };
  const rowsHtml = shown
    .map((r) => {
      const title = r.taxonDisplayName || "名前なしの記録";
      const stateLabel = r.emergencyHidden ? "非表示中" : r.visibility === "public" ? "公開中" : "自分だけ";
      const meta = [shortDate(r.observedAt), r.areaLabel ?? "", stateLabel].filter(Boolean).join(" ・ ");
      const row = renderSubpageRow({
        href: `/${lang}/observations/${encodeURIComponent(r.observationId)}`,
        title,
        meta,
        thumbUrl: r.assetId ? `/thumb/400/${encodeURIComponent(r.assetId)}` : null,
      });
      if (!r.emergencyHidden) return row;
      const restore = `<div class="zt-unhide"><p class="zt-unhide-note">この記録は、一覧と公開ページに出ていません。</p><button type="button" class="zt-unhide-btn" data-unhide="${escapeHtml(r.observationId)}">元に戻す</button><p class="zt-unhide-msg" data-unhide-msg role="status" aria-live="polite" hidden></p></div>`;
      return row.replace(/<\/li>$/, `${restore}</li>`);
    })
    .join("");
  const hasHidden = shown.some((r) => r.emergencyHidden);
  const unhideScript = hasHidden
    ? `<script>(function(){document.querySelectorAll('[data-unhide]').forEach(function(b){b.addEventListener('click',function(){var wrap=b.closest('.zt-unhide');var msg=wrap?wrap.querySelector('[data-unhide-msg]'):null;b.disabled=true;fetch('/api/v1/observations/'+encodeURIComponent(b.getAttribute('data-unhide'))+'/unhide',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:'{}'}).then(function(r){return r.json().catch(function(){return{};}).then(function(d){return{status:r.status,data:d};});}).then(function(res){if(res.status===200&&res.data&&res.data.ok){if(res.data.publicRestored===false){if(msg){msg.hidden=false;msg.textContent='元に戻しました。安全確認のため、公開ページにはまだ出ていません。';}b.hidden=true;}else{location.reload();}}else if(res.status===409){if(msg){msg.hidden=false;msg.textContent='この記録は元に戻せません。';}b.hidden=true;}else{b.disabled=false;if(msg){msg.hidden=false;msg.textContent='元に戻せませんでした。時間をおいてもう一度試してください。';}}}).catch(function(){b.disabled=false;if(msg){msg.hidden=false;msg.textContent='元に戻せませんでした。時間をおいてもう一度試してください。';}});});});})();</script>`
    : "";

  const body = `<style>${ZUKAN_SUBPAGE_CSS}
    .zt-my-tabs{display:flex;flex-wrap:nowrap;overflow-x:auto;gap:8px;scrollbar-width:none}
    .zt-my-tab,.zt-my-tab:visited{flex:none;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid #dde2dc;background:#fff;color:#17251b;text-decoration:none;font-weight:700;display:inline-flex;align-items:center;white-space:nowrap}
    .zt-my-tab.is-active,.zt-my-tab.is-active:visited{background:#143F2E;border-color:#143F2E;color:#fff}
    .zt-unhide{padding:0 16px 14px}
    .zt-unhide-note{margin:0 0 8px;font-size:13px;color:#55615A}
    .zt-unhide-btn{min-height:44px;padding:0 18px;border-radius:999px;border:1px solid #143F2E;background:#fff;color:#143F2E;font-weight:700;cursor:pointer}
    .zt-unhide-btn:disabled{opacity:.55;cursor:default}
    .zt-unhide-msg{margin:8px 0 0;font-size:13px;color:#17211B}
  </style>
  <section class="zt-sp" data-profile-view="i2-i3">
    ${renderSubpageHeader({ title: "自分の記録", backHref: `/${lang}/profile`, backLabel: "自分に戻る" })}
    <p class="zt-sp-lead">${totalCount}件あります（公開 ${publicCount}件）。どこに出ているかも一緒に見えます。</p>
    <nav class="zt-my-tabs" aria-label="公開範囲">${filterLinks}</nav>
    ${rowsHtml ? `<ul class="zt-sp-list">${rowsHtml}</ul>` : `<p class="zt-sp-empty">${totalCount === 0 ? "まだ記録がありません。最初の1件を残してみましょう。" : "この条件に合う記録はありません。"}</p>`}
    ${nextCursor ? `<a class="zt-sp-secondary" data-my-records-older="1" rel="next" href="/${lang}/profile/records?visibility=${filter}&amp;before=${encodeURIComponent(nextCursor)}">もっと古い記録</a>` : ""}
    <a class="zt-sp-primary" href="/${lang}/record">新しく記録する</a>
  </section>${unhideScript}`;

  const html = renderZukanCommonShell({
    title: "自分の記録一覧 | ikimon",
    lang,
    activeNav: "profile",
    authenticated: true,
    displayName: session.displayName ?? null,
    avatarUrl: session.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: body,
  });
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export const __test__ = { queryMyRecordCounts };
