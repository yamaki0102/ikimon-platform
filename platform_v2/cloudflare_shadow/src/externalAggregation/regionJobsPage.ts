import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { esc } from "./eventCardV2";
import { JOB_CSS, renderJobCard, type JobCatGroup, type JobFilter, type RegionJobShelf } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

const JOBS_PAGE_CSS = `
.rj-note{margin:16px 0 0;font-size:14px;color:#55615A}
.rj-cities{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 6px}
.rj-city{display:inline-block;padding:7px 13px;border:1.5px solid #143F2E;border-radius:999px;color:#143F2E;font-weight:700;font-size:14px;text-decoration:none}
.rj-search{display:flex;gap:8px;margin:16px 0 4px}
.rj-q{flex:1;min-width:0;min-height:46px;border:1.5px solid #55615A;border-radius:12px;padding:10px 12px;font:inherit;font-size:15px;color:#17211B;background:transparent}
.rj-go{min-height:46px;border:0;border-radius:12px;background:#143F2E;color:#F7F7F3;font:inherit;font-weight:800;font-size:15px;padding:0 18px;cursor:pointer}
.rj-kinds{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 2px}
.rj-chip{display:inline-block;padding:6px 12px;border:1.5px solid #143F2E;border-radius:999px;color:#143F2E;font-weight:700;font-size:13.5px;text-decoration:none}
.rj-chip[aria-current="true"]{background:#143F2E;color:#F7F7F3}
.rj-fstate{margin:12px 0 0;font-size:14px;color:#55615A}
`;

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
  cities?: { name: string; href: string; count: number }[];
  prefLink?: { href: string; label: string } | null;
  filter?: { groups: JobCatGroup[]; wards?: JobCatGroup[]; applied: JobFilter } | null;
}): string {
  const { list, area } = options;
  const L = options.lang;
  const base = regionPath(L, area);
  const self = `${base}/jobs`;
  const isPref = options.scope === "pref";
  const cards = list.items.map((c) => renderJobCard(L, c)).join("");
  const cities = isPref && options.cities && options.cities.length
    ? `<nav class="rj-cities">${options.cities.map((c) => `<a class="rj-city" href="${esc(c.href)}">${esc(c.name)}（${c.count}）</a>`).join("")}</nav>`
    : "";
  const backLink = isPref
    ? `<a class="rs-all" data-region-jobs-back="1" href="${esc(`/${L}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a>`
    : `<a class="rs-all" data-region-jobs-back="1" href="${esc(base)}">${tr(L, `${area}のページへ戻る`, `Back to ${area}`)}</a>`;
  const prefLink = !isPref && options.prefLink
    ? `<a class="rs-all" data-region-jobs-pref="1" href="${esc(options.prefLink.href)}">${esc(options.prefLink.label)}</a>`
    : "";
  const F = options.filter ?? null;
  const anyFilter = Boolean(F && (F.applied.kind || F.applied.cat || F.applied.q || F.applied.ward));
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
    ? `<form class="rj-search" method="get" action="${esc(self)}"><input class="rj-q" type="search" name="q" value="${esc(F.applied.q ?? "")}" placeholder="${tr(L, "募集を探す（仕事の名前・団体・分類）", "Search openings (title, organization, category)")}" aria-label="${tr(L, "募集を探す", "Search openings")}">${F.applied.kind ? `<input type="hidden" name="kind" value="${esc(F.applied.kind)}">` : ""}${F.applied.cat ? `<input type="hidden" name="cat" value="${esc(F.applied.cat)}">` : ""}${F.applied.ward ? `<input type="hidden" name="ward" value="${esc(F.applied.ward)}">` : ""}<button class="rj-go" type="submit">${tr(L, "探す", "Search")}</button></form>`
      + `<div class="rj-kinds">${chip(hrefWith({ kind: null }), tr(L, "すべて", "All"), !F.applied.kind)}${chip(hrefWith({ kind: "work" }), tr(L, "仕事の募集", "Jobs"), F.applied.kind === "work")}${chip(hrefWith({ kind: "volunteer" }), tr(L, "ボランティア", "Volunteer"), F.applied.kind === "volunteer")}</div>`
      + (F.groups.length ? `<div class="rj-kinds">${chip(hrefWith({ cat: null }), tr(L, "分類はすべて", "All categories"), !F.applied.cat)}${F.groups.map((g) => chip(hrefWith({ cat: g.name }), `${g.name}（${g.count}）`, F.applied.cat === g.name)).join("")}</div>` : "")
      + (F.wards && F.wards.length >= 2 ? `<div class="rj-kinds">${chip(hrefWith({ ward: null }), tr(L, "地区はすべて", "All districts"), !F.applied.ward)}${F.wards.map((w) => chip(hrefWith({ ward: w.name }), `${w.name}（${w.count}）`, F.applied.ward === w.name)).join("")}</div>` : "")
      + (anyFilter ? `<p class="rj-fstate">${tr(L, `絞り込み中です（${list.total}件）`, `Filtered (${list.total})`)} <a href="${esc(self)}">${tr(L, "すべて表示", "Show all")}</a></p>` : "")
    : "";
  const content = cards
    ? `<div data-region-jobs-list="1">${cards}</div>`
    : anyFilter
      ? `<p class="rs-foot" data-region-empty="filtered">${tr(L, "この条件の募集はまだありません", "No openings match these conditions yet.")}</p>`
      : `<p class="rs-foot" data-region-empty="1">${tr(L, "この地域の募集はまだありません", "No openings in this area yet.")}</p>`;
  const body = `<div class="iv-col rs-col" data-region-jobs-page="${esc(area)}">
    ${headBar(base, L)}
    <h1 class="iv-title">${tr(L, `${area}の募集`, `Openings in ${area}`)}</h1>
    <p class="iv-desc">${isPref ? tr(L, `${area}の市や会社・団体が公開している募集 ${list.total}件。応募は元のページへ。`, `${list.total} openings published by cities and organizations in ${area}. Apply on the original page.`) : tr(L, `市や会社・団体が公開している募集 ${list.total}件。応募は元のページへ。`, `${list.total} openings published by the city and organizations. Apply on the original page.`)}</p>
    ${backLink}
    ${prefLink}
    ${cities}
    ${filterUi}
    ${content}
    <p class="rj-note">${tr(L, "応募は、それぞれの元のページからお願いします。ZUKANは職業紹介の仲介はしません。", "Apply on the original page. ZUKAN does not act as a job placement intermediary.")}</p>
    <p class="rj-note"><a href="${esc(`/${L}/jobs/about`)}">${tr(L, "募集の掲載について（表示の仕組みと、申出の窓口）", "About these listings (how they are shown, and where to send corrections)")}</a></p>
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, `${area}の募集 | ZUKAN`, `Openings in ${area} | ZUKAN`),
      description: tr(L, `${area}の募集の一覧。市や会社・団体が公開している情報から集めています。`, `Openings in ${area}, gathered from information published by the city and organizations.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: regionPathNoLang(area, "/jobs"),
      image: null,
    },
    title: tr(L, `${area}の募集`, `Openings in ${area}`),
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
