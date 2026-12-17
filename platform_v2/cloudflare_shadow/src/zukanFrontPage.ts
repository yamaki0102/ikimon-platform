const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type FrontPageHero = {
  photoUrl: string;
  headline: string;
  lead: string;
  meta: string;
  href: string;
};

export type FrontPageSlot = {
  label: string;
  photoUrl: string;
  caption: string;
  href: string;
};

export type FrontPageRecordRow = {
  dateLabel: string;
  headline: string;
  href: string;
};

export type FrontPageInput = {
  prefix: string;
  lang: "ja" | "en";
  editionLabel: string;
  dateLabel: string;
  hero: FrontPageHero | null;
  slots: FrontPageSlot[];
  basic: { title: string; sub: string; href: string } | null;
  todayRecords: FrontPageRecordRow[];
  jobsHtml?: string;
  zero?: FrontPageZero | null;
};

export type FrontPageZero = {
  townLabel: string;
  basicsRows: Array<{ kind: "place" | "event" | "job"; title: string; sub: string; href: string }>;
  neighbor: { fromLabel: string; photoUrl: string; caption: string; sub: string; href: string } | null;
};

const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="#143F2E" stroke-width="1.6" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2"/><circle cx="12" cy="13.5" r="3.4"/><path d="M9 7l1.2-2.2h3.6L15 7"/></svg>`;

function renderZeroMain(input: FrontPageInput, zero: FrontPageZero): string {
  const { prefix } = input;
  const en = input.lang === "en";
  const kindLabel = (kind: "place" | "event" | "job"): string =>
    en ? ({ place: "Place", event: "Event", job: "Work" })[kind] : ({ place: "場所", event: "催し", job: "仕事" })[kind];
  const rows = zero.basicsRows
    .map((r) => `<a class="zfp-zrow" href="${esc(r.href)}"><span class="zfp-zrow-kind zfp-zrow-${r.kind}">${esc(kindLabel(r.kind))}</span><span class="zfp-zrow-title">${esc(r.title)}</span><span class="zfp-zrow-sub">${esc(r.sub)}</span></a>`)
    .join("");
  const basics = rows
    ? `<section class="zfp-zbasic"><h2>${en ? "Town basics" : "町のきほん"}</h2>${rows}</section>`
    : "";
  const neighbor = zero.neighbor
    ? `<a class="zfp-zneighbor" href="${esc(zero.neighbor.href)}"><span class="zfp-zneighbor-from">${esc(zero.neighbor.fromLabel)}</span><img src="${esc(zero.neighbor.photoUrl)}" alt="${esc(zero.neighbor.caption)}" width="640" height="360" loading="lazy"><span class="zfp-zneighbor-cap">${esc(zero.neighbor.caption)}</span><span class="zfp-zneighbor-sub">${esc(zero.neighbor.sub)}</span></a>`
    : "";
  return `
    <div class="zfp" data-zk-front-page="zero">
      <div class="zfp-masthead">
        <div class="zfp-edition"><strong>${esc(input.editionLabel)}</strong><span>${esc(input.dateLabel)}</span></div>
      </div>
      <div class="zfp-rule" aria-hidden="true"></div>
      <section class="zfp-zblank">
        ${CAMERA_ICON}
        <h1>${en ? "This town's front page is still blank." : "この町の1面は、まだ空いています。"}</h1>
        <p>${en ? `There are no records from ${zero.townLabel} yet. The first photo is the beginning of connecting with this town.` : `${zero.townLabel}では、まだ記録がありません。最初の1枚が、この町とつながる<span class="zfp-nowrap">はじまりになります。</span>`}</p>
        <p class="zfp-zscope">${en ? "People, places, work, events, nature — this town's possibilities gather here." : "人・場所・仕事・催し・自然——この町の可能性が、ここに集まっていきます。"}</p>
        <a class="zfp-zbtn" href="${esc(prefix)}/record">${en ? "Record the first photo" : "最初の1枚を記録する"}</a>
      </section>
      ${basics}
      ${input.jobsHtml ?? ""}
      ${neighbor}
    </div>
  `;
}

export function renderFrontPageMain(input: FrontPageInput): string {
  const { prefix } = input;
  const en = input.lang === "en";
  if (input.zero) return renderZeroMain(input, input.zero);
  const hero = input.hero
    ? `<section class="zfp-hero">
        <a class="zfp-hero-photo" href="${esc(input.hero.href)}"><img src="${esc(input.hero.photoUrl)}" alt="${esc(input.hero.headline)}" width="1200" height="750" fetchpriority="high"></a>
        <div class="zfp-hero-band"><h1>${esc(input.hero.headline)}</h1></div>
        <p class="zfp-hero-lead">${esc(input.hero.lead)}</p>
        <p class="zfp-hero-meta">${esc(input.hero.meta)}</p>
      </section>`
    : "";
  const slots = input.slots.length > 0
    ? `<section class="zfp-slots" style="--zfp-cols:${input.slots.length}">${input.slots.map((s) => `<a class="zfp-card" href="${esc(s.href)}"><span class="zfp-card-cat">${esc(s.label)}</span><img src="${esc(s.photoUrl)}" alt="" width="320" height="200" loading="lazy"><span class="zfp-card-cap">${esc(s.caption)}</span></a>`).join("")}</section>`
    : "";
  const basic = input.basic
    ? `<a class="zfp-basic" href="${esc(input.basic.href)}"><span class="zfp-basic-pill">${en ? "Town basics" : "町のきほん"}</span><span class="zfp-basic-what"><strong>${esc(input.basic.title)}</strong><span>${esc(input.basic.sub)}</span></span><span class="zfp-basic-arrow" aria-hidden="true">→</span></a>`
    : "";
  const today = input.todayRecords.length > 0
    ? `<section class="zfp-today"><h2>${en ? "Latest records" : "きょうの記録"}</h2>${input.todayRecords.map((r) => `<a class="zfp-today-row" href="${esc(r.href)}"><span class="zfp-today-date">${esc(r.dateLabel)}</span><span class="zfp-today-head">${esc(r.headline)}</span></a>`).join("")}</section>`
    : "";
  return `
    <div class="zfp" data-zk-front-page="v1">
      <div class="zfp-masthead">
        <div class="zfp-edition"><strong>${esc(input.editionLabel)}</strong><span>${esc(input.dateLabel)}</span></div>
      </div>
      <div class="zfp-rule" aria-hidden="true"></div>
      ${hero}
      ${slots}
      ${basic}
      ${today}
      ${input.jobsHtml ?? ""}
      <section class="zfp-join">
        <p>${en ? "Once a photo passes the safety check, it joins the town field guide." : "写真は、安全の確認を通ると、まちの図鑑に載ります。"}</p>
        <a class="zfp-join-btn" href="${esc(prefix)}/register">${en ? "Sign up (free)" : "新規登録（無料）"}</a>
      </section>
    </div>
  `;
}

export const FRONT_PAGE_CSS = `
    .zfp{display:grid;gap:0;padding-top:6px}
    .zfp-jobs{padding:22px 2px 6px;border-top:1px solid #E3E7E1;margin-top:22px}
    .zfp-jobs h2{font-size:19px;font-weight:800;color:var(--green);display:flex;align-items:baseline;gap:8px}
    .zfp-jobs h2 small{font-size:14px;font-weight:700;color:var(--sub)}
    .zfp h1,.zfp h2,.zfp p{margin:0}
    .zfp-masthead{display:flex;justify-content:flex-end;padding:8px 2px 10px}
    .zfp-edition{text-align:right;display:grid;gap:3px}
    .zfp-edition strong{font-size:19px;font-weight:800;color:var(--green);letter-spacing:.04em}
    .zfp-edition span{font-size:13.5px;color:var(--ink)}
    .zfp-rule{border-top:3.5px solid var(--green);box-shadow:0 3px 0 -1.5px var(--bg),0 4.5px 0 0 var(--green)}
    .zfp-hero{padding-top:16px}
    .zfp-hero-photo{display:block;border:3px solid #fff;box-shadow:0 1px 5px rgba(23,33,27,.18);background:#fff}
    .zfp-hero-photo img{display:block;width:100%;height:auto;aspect-ratio:16/10;object-fit:cover}
    .zfp-hero-band{background:var(--green);color:var(--bg);margin-top:-6px;padding:14px 16px 12px;position:relative}
    .zfp-hero-band h1{font-size:27px;line-height:1.3;font-weight:900;letter-spacing:.02em}
    .zfp-hero-lead{font-size:15.5px;line-height:1.75;padding:12px 4px 0}
    .zfp-hero-meta{font-size:12px;color:var(--muted);padding:6px 4px 0}
    .zfp-slots{display:grid;grid-template-columns:repeat(var(--zfp-cols,3),1fr);gap:7px;padding-top:16px}
    .zfp-card{border:1.6px solid var(--green);background:#fff;padding:7px 6px 8px;display:grid;gap:6px;text-decoration:none;color:var(--ink)}
    .zfp-card-cat{font-size:12.5px;font-weight:800;color:var(--green);text-align:center}
    .zfp-card img{display:block;width:100%;height:62px;object-fit:cover}
    .zfp-card-cap{font-size:11.5px;font-weight:700;text-align:center;line-height:1.35}
    .zfp-basic{margin-top:16px;border:1.8px solid var(--green);background:#fff;display:flex;align-items:center;gap:12px;padding:11px 14px;text-decoration:none;color:var(--ink)}
    .zfp-basic-pill{background:var(--green);color:#fff;font-weight:800;font-size:14.5px;border-radius:999px;padding:9px 15px;white-space:nowrap}
    .zfp-basic-what{flex:1;display:grid;gap:2px;min-width:0}
    .zfp-basic-what strong{font-size:16.5px;font-weight:800}
    .zfp-basic-what span{font-size:12.5px;color:var(--muted)}
    .zfp-basic-arrow{font-size:21px;color:var(--green);font-weight:700}
    .zfp-today{margin-top:18px;border-top:1.2px solid var(--line);padding-top:12px}
    .zfp-today h2{font-size:14px;font-weight:800;color:var(--green);margin-bottom:6px}
    .zfp-today-row{display:flex;gap:10px;padding:7px 0;border-bottom:1px solid var(--line);align-items:baseline;text-decoration:none;color:var(--ink)}
    .zfp-today-date{font-size:11.5px;color:var(--muted);white-space:nowrap}
    .zfp-today-head{font-size:14px;font-weight:700}
    .zfp-join{margin-top:20px;border:1px solid var(--line);border-radius:14px;background:#fff;padding:14px 16px;display:grid;gap:8px}
    .zfp-join p{font-size:14px;color:var(--muted)}
    .zfp-join-btn,.zfp-join-btn:visited{min-height:44px;display:inline-flex;align-items:center;justify-content:center;justify-self:start;padding:0 22px;border-radius:999px;background:var(--green);color:#fff;font-size:15px;font-weight:700;text-decoration:none}
    @media(min-width:720px){
      .zfp-hero-photo img{aspect-ratio:21/9}
      .zfp-hero-band h1{font-size:34px}
      .zfp-card img{height:96px}
    }
    .zfp-zblank{margin-top:14px;border:2.5px dashed var(--green);background:#fff;padding:34px 20px 26px;text-align:center;display:grid;justify-items:center;gap:0}
    .zfp-zblank h1{font-size:21px;font-weight:900;line-height:1.55;color:var(--green);margin-top:12px}
    .zfp-zblank p{font-size:14px;line-height:1.75;margin-top:10px}
    .zfp-zblank .zfp-zscope{font-size:13px;color:var(--muted);margin-top:8px}
    .zfp-nowrap{white-space:nowrap}
    .zfp-zbtn,.zfp-zbtn:visited{display:inline-block;margin-top:16px;background:#F2B705;color:var(--ink);font-weight:800;font-size:15.5px;border-radius:999px;padding:12px 26px;text-decoration:none}
    .zfp-zbasic{margin-top:18px}
    .zfp-zbasic h2{font-size:15px;font-weight:800;color:var(--green);border-bottom:1.2px solid var(--green);padding-bottom:6px}
    .zfp-zrow{display:flex;gap:10px;align-items:baseline;padding:9px 2px;border-bottom:1px solid var(--line);text-decoration:none;color:var(--ink)}
    .zfp-zrow-kind{font-size:11.5px;font-weight:800;color:#fff;background:var(--green);border-radius:4px;padding:2px 7px;white-space:nowrap}
    .zfp-zrow-title{font-size:14.5px;font-weight:700}
    .zfp-zrow-sub{font-size:12px;color:var(--muted);margin-left:auto;white-space:nowrap}
    .zfp-zneighbor{margin-top:18px;border:1.8px solid var(--green);background:#fff;padding:10px 12px 12px;display:grid;gap:0;text-decoration:none;color:var(--ink)}
    .zfp-zneighbor-from{font-size:12.5px;font-weight:800;color:var(--green)}
    .zfp-zneighbor img{display:block;width:100%;height:150px;object-fit:cover;margin:8px 0}
    .zfp-zneighbor-cap{font-size:14px;font-weight:700}
    .zfp-zneighbor-sub{font-size:12px;color:var(--muted);margin-top:2px}
`;
