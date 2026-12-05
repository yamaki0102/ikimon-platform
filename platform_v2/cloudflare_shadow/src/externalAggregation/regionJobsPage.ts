import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { esc } from "./eventCardV2";
import { JOB_CSS, renderJobCard, type RegionJobShelf } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

const JOBS_PAGE_CSS = `
.rj-note{margin:16px 0 0;font-size:14px;color:#55615A}
.rj-cities{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 6px}
.rj-city{display:inline-block;padding:7px 13px;border:1.5px solid #143F2E;border-radius:999px;color:#143F2E;font-weight:700;font-size:14px;text-decoration:none}
`;

export function renderRegionJobsPage(options: {
  list: RegionJobShelf;
  area: string;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  cspNonce?: string | null;
  origin?: string;
  scope?: "city" | "pref";
  cities?: { name: string; href: string; count: number }[];
  prefLink?: { href: string; label: string } | null;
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
  const content = cards
    ? `<div data-region-jobs-list="1">${cards}</div>`
    : `<p class="rs-foot" data-region-empty="1">${tr(L, "この地域の募集はまだありません", "No openings in this area yet.")}</p>`;
  const body = `<div class="iv-col rs-col" data-region-jobs-page="${esc(area)}">
    ${headBar(base, L)}
    <h1 class="iv-title">${tr(L, `${area}の募集`, `Openings in ${area}`)}</h1>
    <p class="iv-desc">${isPref ? tr(L, `${area}の市や会社・団体が公開している募集 ${list.total}件。応募は元のページへ。`, `${list.total} openings published by cities and organizations in ${area}. Apply on the original page.`) : tr(L, `市や会社・団体が公開している募集 ${list.total}件。応募は元のページへ。`, `${list.total} openings published by the city and organizations. Apply on the original page.`)}</p>
    ${backLink}
    ${prefLink}
    ${cities}
    ${content}
    <p class="rj-note">${tr(L, "応募は、それぞれの元のページからお願いします。ZUKANは職業紹介の仲介はしません。", "Apply on the original page. ZUKAN does not act as a job placement intermediary.")}</p>
    <p class="rj-note">${tr(L, "条件についての照会や、掲載内容の誤り・訂正の申出は、各募集のページの案内、または画面右下の「報告・要望」から送ってください。", "For questions about conditions, or to report an error or ask for a correction, use the guidance on each opening's page or \"Report / Request\" at the bottom right.")}</p>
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
    pathname: self,
    body,
    cspNonce: options.cspNonce,
  });
}
