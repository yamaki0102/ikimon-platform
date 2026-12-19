import { personalDisplayName, type PersonalPageData } from "./personalPageData";
import { renderZukanFooter } from "./zukanFooter";

const e = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ICON = {
  back: '<svg class="pp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5.5-6 6.5 6 6.5"/></svg>',
  share: '<svg class="pp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4"/><path d="m7.5 8 4.5-4 4.5 4"/><path d="M5 13.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-5.5"/></svg>',
  mail: '<svg class="pp-ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7.5 7.5 6 7.5-6"/></svg>',
  phone: '<svg class="pp-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4.5-2 1.5a12 12 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3c0 .8-.7 1.5-1.5 1.4C10.5 18.4 5.6 13.5 5.1 5A1.5 1.5 0 0 1 6.5 3.5z"/></svg>',
  chev: '<svg class="pp-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 5.5 6 6.5-6 6.5"/></svg>',
  download: '<svg class="pp-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 19.5h15"/></svg>',
  print: '<svg class="pp-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V4h10v4"/><rect x="4" y="8" width="16" height="7.5" rx="2"/><path d="M7 13h10v7H7z"/></svg>',
};

const PAGE_STYLES = `
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,sans-serif;background:#F7F7F3;color:#17211B;-webkit-font-smoothing:antialiased;letter-spacing:.01em}
a{color:#143F2E}
.pp-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.pp-ic.sm{width:18px;height:18px}
.pp-page{max-width:560px;margin:0 auto;padding:0 16px 48px}
.pp-topbar{display:flex;align-items:center;gap:6px;padding:14px 6px 2px}
.pp-topbar .sp{flex:1}
.pp-iconbtn{width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:#17211B;background:none;border:0;cursor:pointer;text-decoration:none}
.pp-hero{text-align:center;padding-top:16px}
.pp-face img{width:116px;height:116px;border-radius:50%;object-fit:cover;border:4px solid #fff;box-shadow:0 6px 20px rgba(20,63,46,.18)}
.pp-name{font-size:32px;font-weight:800;letter-spacing:-.02em;line-height:1.3;margin-top:16px}
.pp-read{font-size:14.5px;font-weight:600;color:#55615A;margin-top:3px}
.pp-catch{font-size:16.5px;font-weight:600;line-height:1.8;margin:14px auto 0;max-width:340px}
.pp-btnrow{display:flex;gap:10px;margin:22px auto 0;max-width:430px}
.pp-btn-primary{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;background:#143F2E;color:#fff;font-size:15.5px;font-weight:700;border-radius:999px;min-height:52px;padding:13px 8px;text-decoration:none;border:0;cursor:pointer}
.pp-btn-line{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;border:1.5px solid #143F2E;color:#143F2E;font-size:15.5px;font-weight:700;border-radius:999px;min-height:52px;padding:13px 8px;background:#fff;text-decoration:none}
.pp-h{font-size:17px;font-weight:800;letter-spacing:.01em;margin:38px 2px 12px}
.pp-card{background:#fff;border:1px solid #DDE2DC;border-radius:20px;padding:8px 20px;box-shadow:0 1px 3px rgba(20,63,46,.05)}
.pp-card.pad{padding:20px}
.pp-duo{display:grid;gap:0}
.pp-prow{display:flex;align-items:center;gap:12px;padding:14px 0;border-bottom:1px solid #DDE2DC;color:inherit;text-decoration:none}
.pp-prow:last-child{border-bottom:none}
.pp-prow .pt{flex:1;font-size:16px;font-weight:700;line-height:1.5}
.pp-prow .ps{display:block;font-size:13.5px;font-weight:500;color:#55615A;margin-top:2px;line-height:1.55}
.pp-prow>svg{color:#68746C}
.pp-kv{display:flex;padding:12px 0;border-bottom:1px solid #DDE2DC;font-size:15px}
.pp-kv:last-child{border-bottom:none}
.pp-kv .k{width:88px;flex:none;color:#55615A;font-weight:600;padding-top:1px;font-size:14.5px}
.pp-kv .v{flex:1;font-weight:600;line-height:1.7}
.pp-kv .v>.pp-line{display:block}
.pp-nb{white-space:nowrap}
.pp-kv-stack{padding:12px 0;border-bottom:1px solid #DDE2DC;font-size:15px}
.pp-kv-stack:last-child{border-bottom:none}
.pp-kv-stack .k{color:#55615A;font-weight:600;font-size:14.5px;margin-bottom:5px}
.pp-kv-stack .v{font-weight:600;line-height:1.7}
.pp-kv-stack .v>.pp-line{display:block}
.pp-panel{background:#fff;border:1px solid #DDE2DC;border-radius:20px;padding:22px 20px;box-shadow:0 1px 3px rgba(20,63,46,.05)}
.pp-panel .ph{font-size:17px;font-weight:800;line-height:1.5}
.pp-panel .pb{font-size:15.5px;line-height:1.8;margin-top:9px}
.pp-note{font-size:13.5px;color:#55615A;line-height:1.75;margin-top:14px}
.pp-shelf{display:flex;gap:14px;overflow-x:auto;padding:4px 2px 10px}
.pp-shelf-ad{font-size:12px;color:#55615A;margin:2px 2px 10px}
.pp-cover{width:118px;flex:none}
.pp-cover .art{width:118px;height:156px;border-radius:12px;padding:13px 12px;display:flex;flex-direction:column;background:#fff;border:1.5px solid #DDE2DC;color:#17211B;box-shadow:0 2px 8px rgba(20,63,46,.10);overflow:hidden}
.pp-cover .art img{width:100%;height:100%;object-fit:contain;border-radius:6px}
.pp-cover .ct{font-size:16px;font-weight:800;line-height:1.55}
.pp-petphotos{display:flex;gap:12px;margin-bottom:14px}
.pp-petphotos img{flex:1;min-width:0;aspect-ratio:4/3;object-fit:cover;border-radius:14px}
.pp-petname{font-size:17px;font-weight:800}
.pp-petsub{font-size:14px;font-weight:600;color:#55615A;margin-top:2px}
.pp-words-link{display:block;margin-top:12px;color:#143F2E;font-weight:700;font-size:15px;text-decoration:none}
.pp-foot{font-size:13.5px;color:#55615A;line-height:1.75;margin-top:34px}
.pp-foot span{display:block}
@media (min-width:1024px){
.pp-page{max-width:920px;padding:0 32px 56px}
.pp-face img{width:136px;height:136px}
.pp-name{font-size:38px}
.pp-duo{grid-template-columns:1fr 1fr;gap:16px;align-items:start}
.pp-cover{width:132px}
.pp-cover .art{width:132px;height:174px}
}`;

import type { Seg } from "./personalPageData";
const nb = (parts: Seg[]): string => parts.map((seg) => (seg.nb ? `<span class="pp-nb">${e(seg.t)}</span>` : e(seg.t))).join("");
const text = (plain: string, parts?: Seg[]): string => (parts ? nb(parts) : e(plain));

function affiliationRow(a: PersonalPageData["affiliations"][number]): string {
  const inner = `<div class="pt">${e(a.name)}${a.role ? `<span class="ps">${text(a.role, a.roleParts)}</span>` : ""}</div>${a.href ? ICON.chev : ""}`;
  return a.href
    ? `<a class="pp-prow" href="${e(a.href)}">${inner}</a>`
    : `<div class="pp-prow">${inner}</div>`;
}

export function renderPersonalPage(d: PersonalPageData): string {
  const shown = personalDisplayName(d);
  const title = `${shown.name} | ZUKAN`;
  const hs = new Set(d.hiddenSections ?? []);
  const mailShown = d.mailHref && d.mailAssigned === true && !hs.has("mail");
  const contacts = [
    mailShown ? `<a class="pp-btn-primary" href="${e(d.mailHref!)}">${ICON.mail}メールを送る</a>` : "",
  ].join("");
  const affiliations = !hs.has("affiliations") && d.affiliations.some((a) => !a.hidden)
    ? `<div><h2 class="pp-h">所属と役割</h2><div class="pp-card">${d.affiliations.filter((a) => !a.hidden).map(affiliationRow).join("")}</div></div>`
    : "";
  const profileItems = hs.has("profile") ? [] : d.profile.filter((p) => !p.hidden);
  const profile = profileItems.length
    ? `<div><h2 class="pp-h">プロフィール</h2><div class="pp-card">${profileItems
        .map((p) => {
          if (p.stack) {
            const lines = p.lineParts ? p.lineParts.map((parts) => `<span class="pp-line">${nb(parts)}</span>`).join("") : (p.lines ?? []).map((l) => `<span class="pp-line">${e(l)}</span>`).join("");
            return `<div class="pp-kv-stack"><div class="k">${e(p.label)}</div><div class="v">${lines}</div></div>`;
          }
          return `<div class="pp-kv"><div class="k">${e(p.label)}</div><div class="v">${p.lines ? p.lines.map((l) => `<span class="pp-line">${e(l)}</span>`).join("") : text(p.value ?? "", p.valueParts)}</div></div>`;
        })
        .join("")}</div></div>`
    : "";
  const familyItems = hs.has("family") ? [] : d.family.filter((f) => !f.hidden);
  const family = familyItems.length
    ? `<h2 class="pp-h">家族</h2>` +
      familyItems
        .map(
          (f) => `<div class="pp-card pad">${f.photos.length ? `<div class="pp-petphotos">${f.photos.map((p) => `<img src="${e(p)}" alt="${e(f.name)}の写真">`).join("")}</div>` : ""}<div class="pp-petname">${e(f.name)}</div><div class="pp-petsub">${e(f.kind)}</div></div>`,
        )
        .join("")
    : "";
  const shelves = d.shelves
    .filter((s) => !s.hidden)
    .map((s) => ({ ...s, items: s.items.filter((it) => !it.hidden) }))
    .filter((s) => s.items.length > 0)
    .map((s) => {
      const items = s.items
        .map((it) => {
          const art = `<div class="art">${it.coverUrl ? `<img src="${e(it.coverUrl)}" alt="${e(it.title)}の表紙">` : `<div class="ct">${text(it.title, it.titleParts)}</div>`}</div>`;
          return `<div class="pp-cover">${it.href ? `<a class="pp-shelf-link" href="${e(it.href)}" target="_blank" rel="sponsored nofollow noopener">${art}</a>` : art}</div>`;
        })
        .join("");
      const ad = s.items.some((it) => it.href) ? `<p class="pp-shelf-ad">広告：Amazonアソシエイトリンクを含みます</p>` : "";
      return `<h2 class="pp-h">${e(s.name)}</h2><div class="pp-shelf">${items}</div>${ad}`;
    })
    .join("");
  const seeking = d.seeking && !hs.has("seeking")
    ? `<div><h2 class="pp-h">探していること</h2><div class="pp-panel"><div class="ph">${e(d.seeking.title)}</div><p class="pb">${text(d.seeking.body, d.seeking.bodyParts)}</p></div></div>`
    : "";
  const talk = d.talk && !hs.has("talk")
    ? `<div><h2 class="pp-h">お話したい</h2><div class="pp-panel"><div class="ph">${e(d.talk.title)}</div><p class="pb">${text(d.talk.body, d.talk.bodyParts)}</p><div class="pp-kv" style="margin-top:6px"><div class="k">${e(d.talk.peopleLabel)}</div><div class="v">${text(d.talk.people, d.talk.peopleParts)}</div></div>${mailShown ? `<a class="pp-btn-primary" style="margin-top:16px" href="${e(d.mailHref!)}">${ICON.mail}メールを送る</a>` : ""}</div></div>`
    : "";
  const words = d.words && !hs.has("words")
    ? `<h2 class="pp-h">考えていること</h2><div class="pp-panel"><p class="pb" style="margin-top:0">${text(d.words.quote, d.words.quoteParts)}</p><p class="pp-note" style="margin-top:10px">${e(d.words.sourceLabel)}</p><a class="pp-words-link" href="${e(d.words.href)}">${e(d.words.linkLabel)} ›</a></div>`
    : "";
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><meta name="description" content="${e(d.catchphrase)}"><style>${PAGE_STYLES}</style></head><body><div class="pp-page"><div class="pp-topbar"><a class="pp-iconbtn" href="/" aria-label="ZUKANのトップへ">${ICON.back}</a><span class="sp"></span><button class="pp-iconbtn" type="button" data-pp-share aria-label="このページを共有する">${ICON.share}</button></div><div class="pp-hero"><div class="pp-face"><img src="${e(d.faceUrl)}" alt="${e(shown.name)}さんの写真"></div><h1 class="pp-name">${e(shown.name)}</h1>${shown.reading ? `<div class="pp-read">${e(shown.reading)}</div>` : ""}<p class="pp-catch">${text(d.catchphrase, d.catchParts)}</p>${contacts ? `<div class="pp-btnrow">${contacts}</div>` : ""}</div><div class="pp-duo">${affiliations}${profile}</div>${family}${shelves}<div class="pp-duo">${seeking}${talk}</div>${words}<p class="pp-foot"><span>このページは、ノコシルの個人アカウントから公開しています。</span><span>出ている情報は、本人が選んだものだけです。</span></p></div>${renderZukanFooter("ja")}<script>document.querySelector("[data-pp-share]").addEventListener("click",function(){var u=location.href;if(navigator.share){navigator.share({url:u}).catch(function(){})}else if(navigator.clipboard){navigator.clipboard.writeText(u)}})</script></body></html>`;
}

const QR_STYLES = `
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,sans-serif;background:#fff;color:#17211B;-webkit-font-smoothing:antialiased;letter-spacing:.01em}
.pp-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.pp-ic.sm{width:18px;height:18px}
.pp-wrap{padding:0 20px 40px;max-width:560px;margin:0 auto}
.pp-topbar{display:flex;align-items:center;gap:6px;padding:14px 14px 4px;max-width:560px;margin:0 auto}
.pp-iconbtn{width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:#17211B;background:none;border:0;cursor:pointer;text-decoration:none}
.pp-h1{font-size:24px;font-weight:800;letter-spacing:-.01em;margin-top:8px}
.pp-lead{font-size:15.5px;line-height:1.8;margin-top:10px}
.pp-who{display:flex;align-items:center;gap:12px;margin-top:22px}
.pp-who img{width:48px;height:48px;border-radius:50%;object-fit:cover;flex:none}
.pp-who .wn{font-size:18px;font-weight:800;line-height:1.35}
.pp-who .wr{font-size:13.5px;font-weight:600;color:#55615A;margin-top:1px}
.pp-qrpanel{background:#fff;border:1px solid #DDE2DC;border-radius:16px;padding:24px 20px 20px;margin-top:16px;text-align:center}
.pp-qrpanel img{width:248px;height:248px;display:block;margin:0 auto}
.pp-qraddr{font-size:15px;font-weight:700;margin-top:16px;letter-spacing:.01em}
.pp-qrcap{font-size:13.5px;color:#55615A;line-height:1.7;margin-top:6px}
.pp-btnrow{display:flex;gap:10px;margin-top:22px}
.pp-btn-primary{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;background:#143F2E;color:#fff;font-size:15.5px;font-weight:700;border-radius:14px;min-height:52px;padding:13px 8px;text-decoration:none;border:0;cursor:pointer}
.pp-btn-line{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;border:1.5px solid #143F2E;color:#143F2E;font-size:15.5px;font-weight:700;border-radius:14px;min-height:52px;padding:13px 8px;background:#fff;text-decoration:none}
.pp-note{font-size:13.5px;color:#55615A;line-height:1.75;margin-top:16px}
.pp-note span{display:block}
@media print{.pp-topbar,.pp-btnrow{display:none}}`;

export function renderPersonalQrPage(d: PersonalPageData): string {
  const shown = personalDisplayName(d);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>QRコード | ${e(shown.name)} | ZUKAN</title><style>${QR_STYLES}</style></head><body><div class="pp-topbar"><a class="pp-iconbtn" href="/people/${e(d.slug)}" aria-label="${e(shown.name)}さんのページへもどる">${ICON.back}</a></div><div class="pp-wrap"><h1 class="pp-h1">QRコード</h1><p class="pp-lead">相手のスマホで読み取ってもらうと、あなたの個人ページが開きます。</p><div class="pp-who"><img src="${e(d.faceUrl)}" alt="${e(shown.name)}さんの写真"><div><div class="wn">${e(shown.name)}</div>${shown.reading ? `<div class="wr">${e(shown.reading)}</div>` : ""}</div></div><div class="pp-qrpanel"><img src="${e(d.qrImageUrl)}" alt="個人ページへのQRコード"><div class="pp-qraddr">${e(d.addressLabel)}</div><p class="pp-qrcap">読み取ると、このアドレスのページが開きます</p></div><div class="pp-btnrow"><a class="pp-btn-primary" href="${e(d.qrImageUrl)}" download>${ICON.download}画像で保存</a><button class="pp-btn-line" type="button" data-pp-print>${ICON.print}印刷する</button></div><p class="pp-note"><span>名刺やチラシに印刷できます。印刷したQRコードは、あとから差し替えできません。</span><span>公開をやめると、読み取ってもページは出なくなります。</span></p></div><script>document.querySelector("[data-pp-print]").addEventListener("click",function(){window.print()})</script></body></html>`;
}

export function renderPersonalNotPublicPage(): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>ページが見つかりません | ZUKAN</title><style>*{box-sizing:border-box}body{margin:0;background:#F7F7F3;color:#17211B;font:16px/1.7 "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif}a{color:#143F2E;text-decoration:none;font-weight:600}.np-head{background:#fff;border-bottom:1px solid #DDE2DC}.np-head-in{max-width:1080px;margin:0 auto;padding:10px 16px;display:flex;align-items:center}.np-head img{height:26px;width:auto;display:block}.np-main{max-width:760px;margin:0 auto;padding:32px 16px 48px}h1{margin:0;font-size:24px;line-height:1.5}.np-body{margin:10px 0 20px;color:#55615A;font-size:16px;line-height:1.8}.np-links{display:grid;gap:10px;justify-items:start;font-size:17px}</style></head><body><header class="np-head"><div class="np-head-in"><img src="/assets/brand/zukan-symbol-v2.svg" alt="ZUKAN"></div></header><main class="np-main" data-zukan-error="404"><h1>ページが見つかりません</h1><p class="np-body">指定されたページは表示できません。</p><nav class="np-links" aria-label="移動先"><a href="/ja/">地域のトップへ戻る</a><a href="/ja/map">場所の一覧を見る</a></nav></main></body></html>`;
}

export function personalTrailingSlashRedirect(pathname: string, search: string): string | null {
  if (!pathname.startsWith("/people/")) return null;
  if (pathname.length <= "/people/".length) return null;
  if (!pathname.endsWith("/")) return null;
  const canonicalPath = pathname.slice(0, -1);
  return search ? `${canonicalPath}${search}` : canonicalPath;
}
