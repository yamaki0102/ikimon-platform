import { SEO_DEFAULT_ORIGIN, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { esc, jstParts, renderTitleUnits } from "./eventCardV2";
import { JOB_CSS, conflictText, isVolunteerCategory, type JobAd, type JobCatGroup, type JobCard, type JobFilter, type RegionJobShelf } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

export const JOB_PAGE_SIZE = 8;

const JOBS_PAGE_CSS = `
.zk-breadcrumb{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:14px;color:var(--muted);min-height:44px}
.zk-breadcrumb a{display:inline-flex;align-items:center;min-height:44px;color:var(--green);text-decoration:none;font-weight:700}
.zk-place-title{margin:6px 0 0;font-size:28px;font-weight:800;line-height:1.35;overflow-wrap:anywhere}
.zk-h-small{margin:18px 0 0;font-size:18px;font-weight:800;line-height:1.4}
.job-place-pick{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 4px}
.job-place-pick a{display:inline-flex;align-items:center;min-height:44px;padding:8px 16px;border:1.5px solid var(--line);border-radius:999px;font-weight:700;font-size:15px;color:var(--ink);text-decoration:none}
.job-place-pick a.is-on{background:var(--green);border-color:var(--green);color:#fff}
.job-note{margin:6px 0 0;font-size:14.5px;line-height:1.7;color:var(--muted)}
.job-note+.job-note{margin-top:4px}
.job-count{margin:14px 0 0;font-size:16.5px;font-weight:700}
.job-row{display:block;padding:16px 0;border-bottom:1px solid var(--line);color:var(--ink)}
.job-row .job-title{font-weight:700;font-size:17.5px;line-height:1.5}
.job-row .job-org{font-size:15px;margin-top:2px}
.job-row .job-meta{font-size:14px;color:var(--muted);margin-top:4px;line-height:1.6}
.job-row .job-src{font-size:15px;margin-top:6px;line-height:1.7}
.job-row .job-src a{color:var(--green);text-decoration:underline}
.job-row .job-diff{margin:8px 0 0;padding-left:10px;font-size:13.5px;font-weight:700;border-left:4px solid var(--green)}
.job-row-link{display:block;color:inherit;text-decoration:none}
.job-kind{display:inline-block;font-size:12.5px;font-weight:700;border:1.5px solid var(--green);color:var(--green);border-radius:6px;padding:1px 8px;margin-bottom:6px}
.job-kind-vol{border-color:#8a6d1a;color:#8a6d1a}
.job-zero{margin:12px 0 0;font-size:16.5px;line-height:1.7}
.job-more-links{margin:8px 0 0;font-size:15px;line-height:1.9}
.job-more-links .zk-link+.zk-link{margin-left:1em}
.job-page-note{margin:16px 0 0;font-size:15px}
.job-next,.job-prev{display:inline-flex;align-items:center;min-height:44px}
.job-next{font-weight:700}
.job-foot-link{margin:8px 0 0;font-size:15px}
.job-foot-link:first-of-type{margin-top:20px}
.zk-link{color:var(--green);font-weight:700;text-decoration:underline}
.zk-closing{margin:22px 0 0;padding-top:16px;border-top:1px solid var(--line);font-size:14px;color:var(--muted);text-align:center}
.job-ad-slot[hidden]{display:none}
.job-ad{border:2px solid var(--line);border-radius:12px;padding:14px 16px;margin:22px 0 0}
.job-ad .ad-label{font-size:14.5px;font-weight:800;color:var(--ink);letter-spacing:.08em}
.job-ad-title{font-weight:400;font-size:15.5px;margin-top:4px}
.job-ad-meta{font-size:14px;line-height:1.7;color:var(--muted);margin-top:2px}
.job-ad-link{margin-top:8px}
.job-ad-link .zk-link{font-size:15px}
.rj-cities{display:none}
.rj-city{display:inline-block;padding:7px 13px;border:1.5px solid var(--green);border-radius:999px;color:var(--green);font-weight:700;font-size:14px;text-decoration:none}
.rj-search{display:flex;gap:8px;margin:16px 0 4px}
.rj-q{flex:1;min-width:0;min-height:46px;border:1.5px solid var(--muted);border-radius:12px;padding:10px 12px;font:inherit;font-size:15px;color:var(--ink);background:transparent}
.rj-go{min-height:46px;border:0;border-radius:12px;background:var(--green);color:#fff;font:inherit;font-weight:800;font-size:15px;padding:0 18px;cursor:pointer}
.rj-kinds{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 2px}
.rj-chip{display:inline-flex;align-items:center;min-height:44px;padding:6px 12px;border:1.5px solid var(--green);border-radius:999px;color:var(--green);font-weight:700;font-size:13.5px;text-decoration:none}
.rj-chip[aria-current="true"]{background:var(--green);color:#fff}
.rj-fstate{margin:12px 0 0;font-size:14px;color:var(--muted)}
.rs-foot{margin:16px 0 0;font-size:15px;line-height:1.7}
@media(max-width:390px){.zk-place-title{font-size:24px}}
`;

const dotDate = (iso: string): string => jstParts(iso).ymd.replace(/-/g, ".");

function placeText(area: string, isPref: boolean, placeLabel: string | null): string {
  const raw = (placeLabel ?? "").replace(/・/g, "").trim();
  if (!raw) return "";
  return !isPref && !raw.startsWith(area) ? `${area}${raw}` : raw;
}

export function renderJobRow(lang: Lang, c: JobCard, area: string, isPref = false): string {
  const L = lang;
  const vol = isVolunteerCategory(c.category);
  const kind = `<span class="job-kind${vol ? " job-kind-vol" : ""}">${tr(L, vol ? "ボランティア（雇用ではありません）" : "雇用", vol ? "Volunteer (not employment)" : "Employment")}</span>`;
  const place = placeText(area, isPref, c.place_label);
  const meta = [place, c.employment_type].filter((v): v is string => Boolean(v && v.trim())).join("／");
  const diffs = c.conflicts.map((x) => `<p class="job-diff" data-job-diff="${x.field}">${conflictText(L, x)}</p>`).join("");
  const srcs = c.sources ?? [];
  const sourceDay = (s: { confirmed_at: string }): string => dotDate(s.confirmed_at);
  const srcLinks = srcs.length > 0
    ? srcs.map((s) => {
      const name = esc(s.source_name);
      const link = /^https?:\/\//i.test(s.url)
        ? `<a href="${esc(s.url)}" target="_blank" rel="noopener nofollow">${name}</a>`
        : name;
      return srcs.length > 1
        ? `${link}（${tr(L, "外部のサイト、", "external site, ")}${esc(sourceDay(s))}）`
        : `${link}（${tr(L, "外部のサイト", "external site")}）`;
    }).join("・")
    : [...new Set(c.source_names)].map(esc).join("・");
  const newest = srcs.length > 0
    ? srcs.map((s) => s.confirmed_at).sort((a, b) => b.localeCompare(a))[0]!
    : c.last_seen_at ?? null;
  const srcLine = srcs.length > 1
    ? `<div class="job-src" data-job-sources="${srcs.length}">${tr(L, "出典：", "Sources: ")}${srcLinks}${newest ? `｜${tr(L, "いちばん新しい確認日：", "Newest confirmed: ")}${esc(dotDate(newest))}` : ""}</div>`
    : `<div class="job-src" data-job-sources="${Math.max(srcs.length, new Set(c.source_names).size)}">${tr(L, "出典：", "Source: ")}${srcLinks}${newest ? `｜${tr(L, "確認日：", "Confirmed: ")}${esc(dotDate(newest))}` : ""}</div>`;
  return `<article class="job-row" data-job-id="${esc(c.job_id)}">${kind}<a class="job-row-link" href="${esc(c.href)}"><div class="job-title">${renderTitleUnits(c.title)}</div>${c.organizer_name ? `<div class="job-org">${esc(c.organizer_name)}</div>` : ""}${meta ? `<div class="job-meta">${esc(meta)}</div>` : ""}</a>${diffs}${srcLine}</article>`;
}

export function renderJobAd(lang: Lang, ad: JobAd): string {
  const L = lang;
  const advertiser = /^https?:\/\//i.test(ad.advertiserUrl)
    ? `<a class="zk-link" href="${esc(ad.advertiserUrl)}" target="_blank" rel="noopener nofollow">${tr(L, `${esc(ad.advertiser)}のページへ（外部のサイト）`, `Visit ${esc(ad.advertiser)} (external site)`)}</a>`
    : esc(ad.advertiserUrl);
  const period = `${dotDate(ad.periodStart)}〜${dotDate(ad.periodEnd)}`;
  return `<aside class="job-ad" data-job-ad="1" aria-label="${esc(tr(L, "広告", "Advertisement"))}">
      <div class="ad-label">${tr(L, "広告", "Advertisement")}</div>
      <div class="job-ad-title">${esc(ad.title)}</div>
      <div class="job-ad-meta">${tr(L, "種別：求人広告", "Type: job advertisement")}／${tr(L, "広告主：", "Advertiser: ")}${esc(ad.advertiser)}</div>
      <div class="job-ad-meta">${tr(L, "掲載期間：", "Period: ")}${esc(period)}</div>
      <div class="job-ad-link">${advertiser}</div>
      <div class="job-ad-meta">${tr(L, "この広告についての問い合わせは、", "Questions about this advertisement: ")}<a class="zk-link" href="${esc(`/${L}/jobs/about#corrections`)}">${tr(L, "報告・リクエスト", "Report / Request")}</a>${tr(L, "から受け付けます（応募の窓口ではありません。応募は広告主へ直接お願いします）", " (not an application desk; apply directly to the advertiser)")}</div>
    </aside>`;
}

export function renderRegionJobsPage(options: {
  list: RegionJobShelf;
  area: string;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
  scope?: "city" | "pref";
  cities?: { name: string; href: string; count?: number }[];
  prefLink?: { href: string; label: string } | null;
  prefName?: string | null;
  filter?: { groups: JobCatGroup[]; wards?: JobCatGroup[]; applied: JobFilter } | null;
  page?: number;
  pageSize?: number;
  ads?: readonly JobAd[];
}): string {
  const { list, area } = options;
  const L = options.lang;
  const base = regionPath(L, area);
  const self = `${base}/jobs`;
  const isPref = options.scope === "pref";
  const cities = options.cities ?? [];
  const pageSize = Math.max(1, Math.trunc(options.pageSize ?? JOB_PAGE_SIZE));
  const total = Math.max(list.total ?? 0, list.items.length);
  const ordered = list.items;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(pages, Math.trunc(options.page ?? 1)));
  const start = (page - 1) * pageSize;
  const visible = ordered.slice(start, start + pageSize);
  const F = options.filter ?? null;
  const anyFilter = Boolean(F && (F.applied.kind || F.applied.cat || F.applied.q || F.applied.ward));
  const pageHref = (n: number): string => {
    const p = new URLSearchParams();
    if (F) {
      if (F.applied.kind) p.set("kind", F.applied.kind);
      if (F.applied.cat) p.set("cat", F.applied.cat);
      if (F.applied.q) p.set("q", F.applied.q);
      if (F.applied.ward) p.set("ward", F.applied.ward);
    }
    if (n > 1) p.set("page", String(n));
    const s = p.toString();
    return s ? `${self}?${s}` : self;
  };
  const hrefWith = (over: { kind?: JobFilter["kind"]; cat?: string | null; q?: string | null; ward?: string | null }): string => {
    if (!F) return self;
    const kind = over.kind !== undefined ? over.kind : F.applied.kind;
    const cat = over.cat !== undefined ? over.cat : F.applied.cat;
    const q = over.q !== undefined ? over.q : F.applied.q;
    const ward = over.ward !== undefined ? over.ward : F.applied.ward;
    const p = new URLSearchParams();
    if (kind) p.set("kind", kind);
    if (cat) p.set("cat", cat);
    if (q) p.set("q", q);
    if (ward) p.set("ward", ward);
    const s = p.toString();
    return s ? `${self}?${s}` : self;
  };
  const chip = (href: string, label: string, on: boolean): string => `<a class="rj-chip" href="${esc(href)}"${on ? ` aria-current="true"` : ""}>${esc(label)}</a>`;
  const filterUi = F
    ? `<form class="rj-search" method="get" action="${esc(self)}"><input class="rj-q" type="search" name="q" value="${esc(F.applied.q ?? "")}" placeholder="${tr(L, "求人を探す（仕事の名前・団体・分類）", "Search openings (title, organization, category)")}" aria-label="${tr(L, "求人を探す", "Search openings")}">${F.applied.kind ? `<input type="hidden" name="kind" value="${esc(F.applied.kind)}">` : ""}${F.applied.cat ? `<input type="hidden" name="cat" value="${esc(F.applied.cat)}">` : ""}${F.applied.ward ? `<input type="hidden" name="ward" value="${esc(F.applied.ward)}">` : ""}<button class="rj-go" type="submit">${tr(L, "探す", "Search")}</button></form>`
      + `<div class="rj-kinds">${chip(hrefWith({ kind: null }), tr(L, "すべて", "All"), !F.applied.kind)}${chip(hrefWith({ kind: "work" }), tr(L, "求人", "Jobs"), F.applied.kind === "work")}${chip(hrefWith({ kind: "volunteer" }), tr(L, "ボランティア", "Volunteer"), F.applied.kind === "volunteer")}</div>`
      + (F.groups.length ? `<div class="rj-kinds">${chip(hrefWith({ cat: null }), tr(L, "分類はすべて", "All categories"), !F.applied.cat)}${F.groups.map((g) => chip(hrefWith({ cat: g.name }), `${g.name}（${g.count}）`, F.applied.cat === g.name)).join("")}</div>` : "")
      + (F.wards && F.wards.length >= 2 ? `<div class="rj-kinds">${chip(hrefWith({ ward: null }), tr(L, "地区はすべて", "All districts"), !F.applied.ward)}${F.wards.map((w) => chip(hrefWith({ ward: w.name }), `${w.name}（${w.count}）`, F.applied.ward === w.name)).join("")}</div>` : "")
      + (anyFilter ? `<p class="rj-fstate">${tr(L, `絞り込み中です（${total}件）`, `Filtered (${total})`)} <a href="${esc(self)}">${tr(L, "すべて表示", "Show all")}</a></p>` : "")
    : "";
  const prefCrumb = options.prefName
    ? `<a href="${esc(regionPath(L, options.prefName))}">${esc(options.prefName)}</a><span aria-hidden="true">＞</span>`
    : "";
  const crumb = `<nav class="zk-breadcrumb" aria-label="${esc(tr(L, "パンくず", "Breadcrumb"))}">${isPref ? `<a href="${esc(base)}">${esc(area)}</a>` : `${prefCrumb}<a href="${esc(base)}">${esc(area)}</a>`}<span aria-hidden="true">＞</span><span>${tr(L, "求人", "Jobs")}</span></nav>`;
  const picker = cities.length
    ? `<h2 class="zk-h-small">${tr(L, "場所から探す", "Explore by place")}</h2><nav class="job-place-pick" aria-label="${esc(tr(L, "場所から探す", "Explore by place"))}">${cities.map((c) => {
      const on = !isPref && c.name === area;
      return `<a href="${esc(c.href)}"${on ? ` class="is-on" aria-current="true"` : ""} data-region-jobs-city="${esc(c.name)}">${esc(c.name)}</a>`;
    }).join("")}</nav>`
    : "";
  const intro = `<p class="job-note" data-job-order-note="1">${tr(L, "並びは、最近確認できたものから並べています（求人が出された日の順ではありません）。確認日が同じ求人は、題の読みの五十音順です。場所は、選んだ市区町村で絞ります。現在地は自動で取得しません。", "Listings are ordered by the latest confirmation date, not by the date they were posted. Listings with the same confirmation date are ordered by title reading. The place narrows to the chosen municipality. Your location is not obtained automatically.")}</p>
    <p class="job-note" data-job-fresh-note="1">${tr(L, "出典の確認日（最後に取得できた日）から7日を過ぎた求人は表示しません。出典が複数ある場合は、いちばん新しい確認日で数えます。応募は、各求人の出典のページから行ってください。", "Openings whose source confirmation date (the last day it could be fetched) is more than 7 days old are not shown. When there are several sources, the newest confirmation date counts. Please apply on each opening's source page.")}</p>`;
  const countLine = `<p class="job-count" data-region-jobs-count="${total}">${tr(L, `${area}の求人 ${total}件`, `Openings in ${area}: ${total}`)}</p>`;
  const rowsHtml = visible.map((c) => renderJobRow(L, c, area, isPref)).join("");
  const pageNote = total > pageSize
    ? `<p class="job-page-note" data-job-page-note="1">${page === 1
      ? tr(L, `${total}件のうち、確認日の新しい${pageSize}件を表示しています。`, `Showing the ${pageSize} most recently confirmed of ${total}.`)
      : tr(L, `${total}件のうち、${start + 1}〜${Math.min(start + visible.length, total)}件目を表示しています。`, `Showing ${start + 1}–${Math.min(start + visible.length, total)} of ${total}.`)}</p>`
    : "";
  const pager = total > pageSize
    ? `${page > 1 ? `<p class="job-more-links"><a class="zk-link job-prev" rel="prev" href="${esc(pageHref(page - 1))}">${tr(L, `前の${pageSize}件を見る`, `See the previous ${pageSize}`)}</a></p>` : ""}${start + visible.length < total ? `<p class="job-more-links"><a class="zk-link job-next" rel="next" href="${esc(pageHref(page + 1))}">${tr(L, `次の${pageSize}件を見る`, `See the next ${pageSize}`)}</a></p>` : ""}`
    : "";
  const filteredEmpty = anyFilter && ordered.length === 0;
  const siblingCities = cities.filter((c) => c.name !== area);
  const zeroHtml = filteredEmpty
    ? `<p class="rs-foot" data-region-empty="filtered">${tr(L, "この条件の求人はまだありません", "No openings match these conditions yet.")}</p>`
    : `<p class="job-zero" data-region-empty="1">${tr(L, `${area}では、いま確認できている求人はありません。`, `There are no openings currently confirmed in ${area}.`)}</p>`
      + (options.prefLink ? `<p class="job-more-links"><a class="zk-link" data-region-jobs-pref="1" style="font-weight:700" href="${esc(options.prefLink.href)}">${esc(options.prefLink.label)}</a></p>` : "")
      + (siblingCities.length ? `<p class="job-more-links">${siblingCities.map((c) => `<a class="zk-link" data-region-jobs-sibling="${esc(c.name)}" href="${esc(c.href)}">${esc(tr(L, `${c.name}の求人を見る`, `Openings in ${c.name}`))}</a>`).join("　")}</p>` : "");
  const content = ordered.length > 0
    ? `<div data-region-jobs-list="1">${rowsHtml}</div>${pageNote}${pager}`
    : zeroHtml;
  const ads = options.ads ?? [];
  const adSlot = `<div class="job-ad-slot" data-job-ad-slot="1"${ads.length ? "" : " hidden"}>${ads.map((ad) => renderJobAd(L, ad)).join("")}</div>`;
  const body = `<div class="zk-page" data-region-jobs-page="${esc(area)}" data-region-jobs-scope="${isPref ? "pref" : "city"}">
    ${crumb}
    <h1 class="zk-place-title">${tr(L, `${area}の求人`, `Openings in ${area}`)}</h1>
    ${picker}
    ${intro}
    ${filterUi}
    ${countLine}
    ${content}
    <p class="job-note" data-job-broker-note="1">${tr(L, "応募は、それぞれの元のページからお願いします。ZUKANは職業紹介の仲介はしません。", "Apply on the original page. ZUKAN does not act as a job placement intermediary.")}</p>
    <p class="job-foot-link"><a class="zk-link" href="${esc(`/${L}/jobs/about#corrections`)}">${tr(L, "求人の内容についての苦情・訂正の申し出はこちら", "Complaints or corrections about an opening")}</a></p>
    <p class="job-foot-link"><a class="zk-link" href="${esc(`/${L}/jobs/about#operator`)}">${tr(L, "この求人情報について（事業者の情報）", "About this opening information (for businesses)")}</a></p>
    <p class="zk-closing" data-region-jobs-closing="1">${tr(L, "求人の一覧はここまで", "That is all for the openings list")}</p>
    ${adSlot}
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, `${area}の求人 | ZUKAN`, `Openings in ${area} | ZUKAN`),
      description: tr(L, `${area}の求人の一覧。市や会社・団体が公開している情報から集めています。`, `Openings in ${area}, gathered from information published by the city and organizations.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: regionPathNoLang(area, "/jobs"),
      image: null,
    },
    title: tr(L, `${area}の求人`, `Openings in ${area}`),
    extraCss: EXTRA_CSS + JOB_CSS + JOBS_PAGE_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: self,
    body,
    cspNonce: options.cspNonce,
  });
}
