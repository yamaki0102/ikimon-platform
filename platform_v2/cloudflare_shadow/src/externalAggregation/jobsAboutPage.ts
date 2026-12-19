import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { esc } from "./eventCardV2";
import { JOB_CSS } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

const ABOUT_CSS = `
.ja-sec{margin:22px 0 0}
.ja-sec h2{font-size:16.5px;margin:0 0 6px;color:#17211B}
.ja-sec p{font-size:14.5px;line-height:1.75;color:#17211B;margin:0}
`;

const QA: { q: [string, string]; a: [string, string] }[] = [
  {
    q: ["なぜ求人を載せているのですか", "Why does ZUKAN list job openings?"],
    a: ["目指すのは ENJOY LIFE です。人が活躍できる機会を増やしたくて、仕事の募集だけでなく、ボランティアや体験の機会も載せています。地域の情報を集める取り組みの中で、行事などと並べて求人も扱っています。", "Our aim is ENJOY LIFE. We want more chances for people to be active, so alongside job openings we also list volunteer and experience opportunities. Jobs are one part of gathering a region's information, next to events and the rest."],
  },
  {
    q: ["子ども向けの機会もありますか", "Are there opportunities for children?"],
    a: ["あります。ボランティアや体験の募集の中に、子どもが参加できるものがあります。対象の年齢や条件は募集ごとに違うので、各募集の出典元のページで確かめてください。", "Yes. Some volunteer and experience openings accept children. Ages and conditions differ by opening, so please check the source page of each opening."],
  },
  {
    q: ["求人情報はどこから集めているのですか", "Where does the job information come from?"],
    a: ["市や会社・団体が公開しているページから集めています。各求人には、出典と、収集した日を表示しています。", "We collect it from pages published by cities, companies and organizations. Every opening shows its source and the day it was collected."],
  },
  {
    q: ["給与など条件が書いていない求人があるのはなぜですか", "Why do some openings not show pay or other conditions?"],
    a: ["出典のページに載っていない項目は、ここにも書けません。賃金・業務内容・住所・連絡先など、ここに出ていない条件は、出典元のページで確認できます。ZUKANでも照会に応じます。画面の「報告・要望」から送ってください。", "What the source page does not state, we cannot state either. Conditions not shown here, such as pay, duties, address and contact details, can be checked on the source page. ZUKAN also answers inquiries: send one through \u201CReport / Request\u201D on the page."],
  },
  {
    q: ["情報が古い・間違っているときはどうなりますか", "What happens when information is old or wrong?"],
    a: ["画面の「報告・要望」から申出を受け付けます。内容を確認し、誤りがあれば訂正するか、掲載を止めます。出典元で取り下げられた募集は、こちらでも掲載しません。", "Send it through \u201CReport / Request\u201D on the page. We check what we receive and correct the listing or take it down when it is wrong. Openings withdrawn at the source are not listed here either."],
  },
  {
    q: ["表示順はどう決めていますか", "How is the order of openings decided?"],
    a: ["最近確認できたものから並べています（求人が出された日の順ではありません）。確認日が同じ求人は、題の読みの五十音順です。並びを決めるのは求人側の情報だけで、個人の希望や資格、閲覧の履歴に合わせた並べ替え（「合う順」）はしません。現在地は自動で取得しません。", "Openings are ordered by the most recent confirmation date, not by the date they were posted. Openings with the same confirmation date are ordered by title reading. Only the openings' own information decides the order. We never reorder by a person's wishes, qualifications or browsing history (no \u201Cbest fit\u201D ordering), and we do not obtain your location automatically."],
  },
  {
    q: ["ここから応募できますか", "Can I apply from here?"],
    a: ["できません。ZUKANは募集の情報を伝える立場で、応募の受け付けや職業紹介の仲介はしません。応募は、各求人の出典元のページ、または事業者へ直接お願いします。", "No. ZUKAN provides information about openings; it does not accept applications and does not act as a job placement intermediary. Please apply on the source page of the opening, or directly to the employer."],
  },
  {
    q: ["団体・事業者が自分の情報を載せたいときは", "We are an organization and want to list our own opening"],
    a: ["ノコシルから、自分の募集を自ら出せる仕組みの用意を進めています。出した内容は、出す側の責任で保つ形です。ZUKANでは、その内容と、公のページから収集した情報を、出典が分かる形で分けて表示します。", "We are preparing a way for organizations to post their own openings from NOCOSIL, kept up to date under their own responsibility. On ZUKAN, that content is shown separately from information collected from public pages, with its source clear."],
  },
];

export function renderJobsAboutPage(options: {
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
}): string {
  const L = options.lang;
  const self = `/${L}/jobs/about`;
  const pick = (pair: [string, string]): string => (L === "ja" ? pair[0] : pair[1]);
  const sectionIds: Record<number, string> = { 4: "corrections", 7: "operator" };
  const sections = QA.map((item, i) => `<section class="ja-sec"${sectionIds[i] ? ` id="${sectionIds[i]}"` : ""}><h2>${esc(pick(item.q))}</h2><p>${esc(pick(item.a))}</p></section>`).join("");
  const body = `<div class="iv-col rs-col" data-jobs-about="1">
    ${headBar(`/${L}/regions`, L)}
    <h1 class="iv-title">${tr(L, "募集の掲載について", "About the openings listed here")}</h1>
    <p class="iv-desc">${tr(L, "ZUKANの募集についての質問と答えです。", "Questions and answers about the openings on ZUKAN.")}</p>
    ${sections}
  </div>`;
  return shell({
    activeNav: "regions",
    seo: {
      title: tr(L, "募集の掲載について | ZUKAN", "About the openings listed here | ZUKAN"),
      description: tr(L, "ZUKANの募集についての質問と答え。集め方、条件の照会、訂正の申出、表示順について。", "Questions and answers about the openings on ZUKAN: how they are collected, condition inquiries, corrections, and ordering."),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: "/jobs/about",
      image: null,
    },
    title: tr(L, "募集の掲載について", "About the openings listed here"),
    extraCss: EXTRA_CSS + JOB_CSS + ABOUT_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: self,
    body,
    cspNonce: options.cspNonce,
  });
}
