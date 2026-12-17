import { SEO_DEFAULT_ORIGIN, headBar, shell, tr } from "../invasiveMapV1";
import { EXTRA_CSS } from "../regionSurfaceV1";
import { regionPath, regionPathNoLang } from "../regionSlugs";
import { esc, jstParts, nb, renderTitleUnits } from "./eventCardV2";
import { conflictText, dayLabel, isVolunteerCategory, jobConflicts, type ExtJobDetail } from "./jobs";

type Lang = "ja" | "en" | "es" | "pt-br";

export const JOB_DETAIL_CSS = `
.jbd{max-width:520px;margin:0 auto;color:#17211B}
.jbd-crumb{margin:14px 0 8px;font-size:13.5px;color:#55615A}
.jbd-crumb a{color:#55615A;text-decoration:none}
.jbd-crumb b{color:#17211B}
.jbd-badge{display:inline-block;margin-top:16px;padding:2px 9px;font-size:13.5px;font-weight:800;color:#143F2E;border:1.5px solid #143F2E;border-radius:8px}
.jbd-h1{margin:8px 0 0;font-size:26px;font-weight:800;line-height:1.4;overflow-wrap:break-word}
.jbd-org{margin:4px 0 0;font-size:16px;font-weight:700;color:#55615A}
.jbd-facts{margin:16px 0 0}
.jbd-fact{display:flex;gap:12px;padding:9px 0;border-bottom:1px solid #55615A}
.jbd-fact:last-child{border-bottom:none}
.jbd-k{flex:none;width:74px;padding-top:1px;font-size:14px;font-weight:700;color:#55615A}
.jbd-v{min-width:0;font-size:15.5px;font-weight:600;overflow-wrap:break-word}
.jbd-flink{color:#143F2E;font-weight:800;text-decoration:underline}
.ev2-nw{white-space:nowrap}
.jbd-diff{margin:16px 0 0;padding:12px 14px;font-size:14.5px;font-weight:700;border:2px solid #143F2E;border-radius:14px}
.jbd-diff p{margin:0}
.jbd-diff p+p{margin-top:6px}
.jbd-btn-main,.jbd-btn-main:visited{display:flex;align-items:center;justify-content:center;min-height:52px;margin-top:22px;padding:0 16px;font-size:17px;font-weight:800;color:#F7F7F3;background:#143F2E;border-radius:14px;text-decoration:none}.jbd-save{margin-top:14px}.jbd-save .zs-control{display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:9px 16px;border:1px solid #143F2E;border-radius:999px;background:#F7F7F3;color:#143F2E;font:inherit;font-size:14.5px;font-weight:700;cursor:pointer}.jbd-save .zs-control svg{width:17px;height:17px;flex:none}.jbd-save .zs-control[aria-pressed="true"]{background:#143F2E;color:#F7F7F3}.jbd-save .zs-control:disabled{cursor:wait;opacity:.6}.jbd .zs-status{font-size:13px;color:#55615A;margin:10px 0 0}
.jbd-h2{margin:28px 0 4px;font-size:19px;font-weight:800}
.jbd-src{margin:10px 0 0;padding:12px 14px;border:1.5px solid #55615A;border-radius:14px}
.jbd-snm{margin:0;font-size:16px;font-weight:800}
.jbd-smeta{margin:2px 0 0;font-size:13.5px;color:#55615A}
.jbd-slink{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:800;color:#143F2E;text-decoration:underline}
.jbd-note{margin:16px 0 0;font-size:13.5px;color:#55615A}
.jbd-sum{margin:16px 0 0}
.jbd-sum h2{font-size:15px;margin:0 0 4px;color:#17211B}
.jbd-sum p{font-size:14.5px;line-height:1.75;color:#17211B;margin:0;white-space:pre-wrap}
.jbd-inq{margin:8px 0 0;font-size:14.5px;line-height:1.7;color:#17211B}
.jbd-line{margin:14px 0 0;font-size:13px;color:#55615A}
`;

function fact(label: string, valueHtml: string): string {
  return `<div class="jbd-fact"><span class="jbd-k">${esc(label)}</span><span class="jbd-v">${valueHtml}</span></div>`;
}

const fetchedLabel = (lang: Lang, iso: string): string => {
  const p = jstParts(iso);
  return lang === "ja" ? `${p.ymd.slice(0, 4)}年${p.month}月${p.day}日` : p.ymd;
};

export function renderExtJobDetailPage(options: {
  detail: ExtJobDetail;
  area: string;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  cspNonce?: string | null;
  origin?: string;
  saveHtml?: string | null;
  saveScript?: string | null;
}): string {
  const { detail: d, area } = options;
  const L = options.lang;
  const prefix = `/${L}`;
  const base = regionPath(L, area);
  const conflicts = jobConflicts(d.sources);
  const payConflict = conflicts.some((c) => c.field === "pay");
  const deadlineConflict = conflicts.some((c) => c.field === "deadline");
  const place = d.venue_name ? `${nb(d.venue_name)}${d.ward_name ? nb(`（${d.ward_name}）`) : ""}` : d.ward_name ? nb(d.ward_name) : null;
  const facts: string[] = [];
  if (place) facts.push(fact(tr(L, "場所", "Place"), place));
  for (const f of d.facilities ?? []) facts.push(fact(tr(L, "施設", "Facility"), `<a class="jbd-flink" href="/ja/facilities/${esc(f.facility_id)}">${nb(f.name)}</a>`));
  if (d.employment_type) facts.push(fact(tr(L, "雇用形態", "Type"), esc(d.employment_type)));
  if (d.pay_text) facts.push(fact(tr(L, "給与", "Pay"), `${nb(d.pay_text)}${payConflict ? esc(tr(L, "（掲載元で表記が違います）", " (differs between sources)")) : ""}`));
  if (d.work_hours) facts.push(fact(tr(L, "勤務時間", "Hours"), nb(d.work_hours)));
  if (d.deadline_at) facts.push(fact(tr(L, "締切", "Deadline"), `<b>${nb(dayLabel(L, d.deadline_at))}</b>${deadlineConflict ? esc(tr(L, "（掲載元で違います）", " (differs between sources)")) : ""}`));
  const diff = conflicts.length
    ? `<div class="jbd-diff" data-jbd-diff="1" role="note">${conflicts.map((c) => `<p>${conflictText(L, c)}</p>`).join("")}<p>${tr(L, "応募の前に、元のページで確かめてください。", "Please check the original page before applying.")}</p></div>`
    : "";
  const primary = d.sources[0]!;
  const sourceCards = d.sources.map((s) => {
    const meta = [
      s.posted_at ? tr(L, `掲載日 ${dayLabel(L, s.posted_at)}`, `Posted ${dayLabel(L, s.posted_at)}`) : "",
      s.deadline_at ? tr(L, `締切 ${dayLabel(L, s.deadline_at)}`, `Deadline ${dayLabel(L, s.deadline_at)}`) : "",
      s.pay_text ? tr(L, `給与 ${s.pay_text}`, `Pay ${s.pay_text}`) : "",
      tr(L, `最終確認 ${dayLabel(L, s.last_seen_at)}`, `Checked ${dayLabel(L, s.last_seen_at)}`),
    ].filter(Boolean).map(nb).join(tr(L, "／", " / "));
    return `<div class="jbd-src" data-jbd-src="${esc(s.source_id)}"><p class="jbd-snm">${esc(s.source_name)}</p><p class="jbd-smeta">${meta}</p><a class="jbd-slink" href="${esc(s.url)}" target="_blank" rel="noopener nofollow">${tr(L, "このページを開く ›", "Open this page ›")}</a></div>`;
  }).join("");
  const sources = `<h2 class="jbd-h2">${tr(L, `掲載元（${d.sources.length}）`, `Sources (${d.sources.length})`)}</h2>${sourceCards}`;
  const srcLine = `<p class="jbd-line" data-jbd-source="1">${tr(L, "出典：", "Source: ")}${esc(primary.source_name)}${d.organizer_name ? tr(L, `（${esc(d.organizer_name)}）`, ` (${esc(d.organizer_name)})`) : ""}　${tr(L, "取得日：", "Retrieved: ")}${esc(fetchedLabel(L, primary.last_seen_at))}</p>`;

  const body = `<div class="iv-col rs-col jbd" data-ext-job-detail="${esc(d.job_id)}">
    ${headBar(base, L)}
    <p class="jbd-crumb"><a href="${esc(`${prefix}/regions`)}">${tr(L, "地域から探す", "Explore by region")}</a> › <a href="${esc(base)}">${esc(area)}</a> › <b>${tr(L, "募集", "Openings")}</b></p>
    <span class="jbd-badge">${d.expired ? tr(L, "終了した募集", "Closed opening") : isVolunteerCategory(d.category) ? tr(L, "ボランティア募集", "Volunteer opening") : tr(L, "外部の募集", "External opening")}</span>
    ${d.expired ? `<div class="jbd-diff" data-jbd-ended="1" role="note"><p>${tr(L, "この募集は終了しました。条件や内容は、掲載されていた当時の記録として残しています。", "This opening has closed. Its details remain as a record of what was listed.")}</p><p><a class="jbd-flink" href="${esc(`${base}/jobs`)}">${tr(L, "現在の募集を見る ›", "See current openings ›")}</a></p></div>` : ""}
    <h1 class="jbd-h1">${renderTitleUnits(d.title)}</h1>
    ${d.organizer_name ? `<p class="jbd-org" data-jbd-org="1">${nb(d.organizer_name)}</p>` : ""}
    ${options.saveHtml && !d.expired ? `<div class="jbd-save">${options.saveHtml}</div>` : ""}
    ${facts.length ? `<div class="jbd-facts">${facts.join("")}</div>` : ""}
    ${d.summary_short ? `<section class="jbd-sum"><h2>${tr(L, "業務内容", "Duties")}</h2><p>${esc(d.summary_short)}</p></section>` : ""}
    ${diff}
    ${d.expired ? "" : `<a class="jbd-btn-main" data-jbd-primary="1" href="${esc(primary.url)}" target="_blank" rel="noopener nofollow">${tr(L, "出典元へ", "Go to the source")}</a>`}
    ${sources}
    ${srcLine}
    <h2 class="jbd-h2">${tr(L, "条件の照会と、訂正・苦情の申出", "Questions about conditions, corrections and complaints")}</h2>
    <p class="jbd-inq">${tr(L, "賃金・業務内容・住所・連絡先など、ここに出ていない条件は、出典元のページで確認できます。ZUKANでも照会に応じます。掲載内容の誤りや訂正、掲載の停止の申出は、画面右下の「報告・要望」から送ってください。確認して対応します。", "Conditions not shown here, such as pay, duties, address and contact details, are on the source page. ZUKAN also answers inquiries. To report an error or ask for a correction or removal, use \"Report / Request\" at the bottom right of this page. We will check it and respond.")}</p>
    <p class="jbd-note">${tr(L, "応募は元のページからお願いします。ZUKANは職業紹介の仲介はしません。", "Apply on the original page. ZUKAN does not broker employment.")}</p>
    <p class="jbd-note"><a href="${esc(`/${L}/jobs/about`)}">${tr(L, "募集の掲載について", "About these listings")}</a></p>
  </div>`;

  return shell({
    activeNav: "regions",
    seo: {
      title: `${d.title} | ZUKAN`,
      description: tr(L, `${area}の募集。出典：${primary.source_name}。`, `Opening in ${area}. Source: ${primary.source_name}.`),
      origin: options.origin ?? SEO_DEFAULT_ORIGIN,
      suffix: `${regionPathNoLang(area)}/jobs/${encodeURIComponent(d.job_id)}`,
      image: null,
    },
    title: d.title,
    extraCss: EXTRA_CSS + JOB_DETAIL_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `${base}/jobs/${encodeURIComponent(d.job_id)}`,
    body,
    cspNonce: options.cspNonce,
    script: options.saveScript ?? undefined,
  });
}
