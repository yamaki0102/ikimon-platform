import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { esc } from "./eventCardV2";
import { JOB_CSS } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

const ABOUT_CSS = `
.ja-sec{margin:22px 0 0}
.ja-sec h2{font-size:17px;margin:0 0 6px;color:#17211B}
.ja-sec p{font-size:14.5px;line-height:1.75;color:#17211B;margin:0}
`;

export function renderJobsAboutPage(options: {
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const L = options.lang;
  const self = `/${L}/jobs/about`;
  const sec = (title: string, body: string): string => `<section class="ja-sec"><h2>${esc(title)}</h2><p>${body}</p></section>`;
  const body = `<div class="iv-col rs-col" data-jobs-about="1">
    ${headBar(`/${L}/regions`, L)}
    <h1 class="iv-title">${tr(L, "募集の掲載について", "About the openings listed here")}</h1>
    ${sec(tr(L, "このページの募集について", "What these openings are"), tr(L, "ZUKANの募集は、市や会社・団体が公開しているページから集めた情報です。応募の受け付けや職業紹介の仲介はしません。応募は、それぞれの出典元のページからお願いします。", "The openings on ZUKAN are collected from pages published by cities, companies and organizations. ZUKAN does not accept applications and does not act as a job placement intermediary. Please apply on the source page."))}
    ${sec(tr(L, "的確な表示のためにしていること", "How we keep the listings accurate"), tr(L, "求人ごとに、収集した日と出典へのリンクを表示します。出典元で取り下げられた募集は掲載しません。複数の出典で内容が違う場合は、その旨を表示します。賃金・業務内容・住所・連絡先など、ここに出ていない条件は出典元のページで確認できます。ZUKANでも照会に応じます。", "Every opening shows the day it was collected and a link to its source. Openings withdrawn at the source are not listed. When sources disagree, that is shown on the opening. Conditions not shown here, such as pay, duties, address and contact details, can be checked on the source page, and ZUKAN also answers inquiries."))}
    ${sec(tr(L, "苦情・訂正の申出", "Complaints and correction requests"), tr(L, "掲載内容の誤りや訂正、掲載の停止の申出は、各ページにある「報告・要望」から受け付けます。内容を確認し、誤りがあれば訂正するか、掲載を止めます。募集主からの申出も同じ窓口です。", "Reports of errors, correction requests and removal requests are accepted through \u201CReport / Request\u201D on each page. We check what we receive and correct the listing or take it down when it is wrong. Employers use the same route."))}
    ${sec(tr(L, "表示の順番", "How openings are ordered"), tr(L, "締切が近い順に並べています。締切の表示がない募集は後ろに並びます。閲覧の履歴や個人の条件で並び順は変えません。", "Openings are ordered by deadline, soonest first; openings without a stated deadline come later. Browsing history and personal conditions never change the order."))}
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, "募集の掲載について | ZUKAN", "About the openings listed here | ZUKAN"),
      description: tr(L, "ZUKANの募集の集め方、的確な表示のための取り組み、苦情・訂正の申出の方法、表示順について。", "How ZUKAN collects openings, keeps them accurate, handles complaints and corrections, and orders the list."),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: "/jobs/about",
      image: null,
    },
    title: tr(L, "募集の掲載について", "About the openings listed here"),
    extraCss: EXTRA_CSS + JOB_CSS + ABOUT_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: self,
    body,
    cspNonce: options.cspNonce,
  });
}
