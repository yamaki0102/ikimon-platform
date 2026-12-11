import { personalDisplayName, type PersonalPageData } from "./personalPageData";

const e = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ICON = {
  back: '<svg class="ps-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5.5-6 6.5 6 6.5"/></svg>',
  chev: '<svg class="ps-ic sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 5.5 6 6.5-6 6.5"/></svg>',
};

const SETTINGS_STYLES = `
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",-apple-system,sans-serif;background:#fff;color:#17211B;-webkit-font-smoothing:antialiased;letter-spacing:.01em}
.ps-ic{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ps-ic.sm{width:18px;height:18px}
.ps-topbar{display:flex;align-items:center;gap:6px;padding:14px 14px 4px;max-width:560px;margin:0 auto}
.ps-iconbtn{width:44px;height:44px;display:flex;align-items:center;justify-content:center;color:#17211B;text-decoration:none}
.ps-wrap{padding:0 20px 48px;max-width:560px;margin:0 auto}
.ps-h1{font-size:24px;font-weight:800;letter-spacing:-.01em;margin-top:8px}
.ps-lead{font-size:15.5px;line-height:1.8;margin-top:10px}
.ps-sect{font-size:19px;font-weight:800;letter-spacing:-.01em;margin:34px 0 4px}
.ps-stat{font-size:16px;font-weight:700;margin-top:8px}
.ps-stat .dot{color:#146C43}
.ps-stat .dot.off{color:#B42318}
.ps-addr{font-size:16.5px;font-weight:800;margin-top:10px;letter-spacing:.01em;overflow-wrap:anywhere}
.ps-dname{font-size:20px;font-weight:800;margin-top:10px;line-height:1.4}
.ps-dsub{font-size:13.5px;font-weight:600;color:#55615A;margin-top:3px}
.ps-note{font-size:13.5px;color:#55615A;line-height:1.75;margin-top:10px}
.ps-btnrow{margin-top:14px}
.ps-btn-line{display:flex;align-items:center;justify-content:center;gap:8px;border:1.5px solid #143F2E;color:#143F2E;font-size:15.5px;font-weight:700;border-radius:14px;min-height:52px;padding:13px 8px;background:#fff;text-decoration:none;width:100%;cursor:pointer}
.ps-stop{display:inline-block;color:#B42318;font-size:14.5px;font-weight:700;margin-top:10px;background:none;border:0;cursor:pointer;padding:0}
.ps-srow{display:flex;align-items:center;gap:12px;padding:14px 0 4px;color:inherit;text-decoration:none}
.ps-srow .st{flex:1;font-size:16px;font-weight:700;line-height:1.5}
.ps-srow>svg{color:#68746C}
.ps-trow{display:flex;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid #DDE2DC}
.ps-trow:last-child{border-bottom:none}
.ps-trow .tt{flex:1;font-size:15.5px;font-weight:700;line-height:1.5}
.ps-trow .ts{display:block;font-size:13px;font-weight:500;color:#55615A;margin-top:1px}
.ps-trow.sub{padding-left:18px}
.ps-trow.sub .tt{font-size:14.5px;font-weight:600}
.ps-toggle{flex:none;border:1.5px solid #143F2E;color:#143F2E;background:#fff;font-size:13.5px;font-weight:700;border-radius:999px;padding:8px 14px;cursor:pointer}
.ps-toggle.on{background:#143F2E;color:#fff}
.ps-saved{background:#F7F7F3;border:1px solid #DDE2DC;border-radius:12px;padding:12px 16px;font-size:14.5px;font-weight:700;margin-top:16px}`;

function shell(title: string, backHref: string, backLabel: string, body: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)} | ZUKAN</title><style>${SETTINGS_STYLES}</style></head><body><div class="ps-topbar"><a class="ps-iconbtn" href="${e(backHref)}" aria-label="${e(backLabel)}">${ICON.back}</a></div><div class="ps-wrap">${body}</div></body></html>`;
}

export type SettingsTopOptions = {
  saved?: boolean;
};

const KIND_LABEL: Record<string, string> = {
  real: "本名で出しています",
  field: "フィールドネームで出しています",
  handle: "ハンドルネームで出しています",
};

export function renderPersonalSettingsTop(d: PersonalPageData, opts: SettingsTopOptions): string {
  const base = `/people/${d.slug}/settings`;
  const shownName = personalDisplayName(d);
  const kindLabel = KIND_LABEL[d.displayName?.kind ?? "real"] ?? KIND_LABEL.real!;
  const publishBlock = d.published
    ? `<p class="ps-stat"><span class="dot">●</span> 公開しています</p><form method="post" action="${base}/publish"><input type="hidden" name="published" value="0"><button class="ps-stop" type="submit">公開をやめる</button></form>`
    : `<p class="ps-stat"><span class="dot off">●</span> 公開していません</p><div class="ps-btnrow"><form method="post" action="${base}/publish"><input type="hidden" name="published" value="1"><button class="ps-btn-line" type="submit">公開する</button></form></div>`;
  const body = `<h1 class="ps-h1">個人ページの設定</h1><p class="ps-lead">あなたの個人ページの、公開のしかたと出すものを変える画面です。</p>${opts.saved ? `<p class="ps-saved">保存しました。ページに反映されています。</p>` : ""}
<div class="ps-sect">公開</div>${publishBlock}
<div class="ps-sect">ページのアドレス</div><p class="ps-addr">${e(d.addressLabel)}</p><div class="ps-btnrow"><a class="ps-btn-line" href="${base}/address">アドレスを変える</a></div><p class="ps-note">変えると、QRコードも新しいアドレスで作り直されます。前のアドレスからは、新しいページへ自動で届きます。</p>
<div class="ps-sect">表示名</div><p class="ps-dname">${e(shownName.name)}</p><p class="ps-dsub">${e(kindLabel)}</p><div class="ps-btnrow"><a class="ps-btn-line" href="${base}/name">表示名を変える</a></div><p class="ps-note">本名のほかに、フィールドネームやハンドルネームでも出せます。</p>
<div class="ps-sect">出す項目</div><a class="ps-srow" href="${base}/items"><div class="st">出す項目を選ぶ</div>${ICON.chev}</a>
<div class="ps-sect">QRコード</div><a class="ps-srow" href="/people/${e(d.slug)}/qr"><div class="st">QRコードを見せる</div>${ICON.chev}</a>
<p class="ps-note" style="margin-top:26px">出ている情報は、本人が選んだものだけです。</p>`;
  return shell("個人ページの設定", `/people/${d.slug}`, "個人ページへもどる", body);
}

type ToggleRow = { key: string; title: string; sub?: string; shown: boolean; sub2?: boolean };

function toggleForm(base: string, row: ToggleRow): string {
  return `<div class="ps-trow${row.sub2 ? " sub" : ""}"><div class="tt">${e(row.title)}${row.sub ? `<span class="ts">${e(row.sub)}</span>` : ""}</div><form method="post" action="${base}/items"><input type="hidden" name="key" value="${e(row.key)}"><input type="hidden" name="show" value="${row.shown ? "0" : "1"}"><button class="ps-toggle${row.shown ? " on" : ""}" type="submit">${row.shown ? "出しています" : "出していません"}</button></form></div>`;
}

export function renderPersonalSettingsItems(d: PersonalPageData, opts: { saved?: boolean } = {}): string {
  const base = `/people/${d.slug}/settings`;
  const hs = new Set(d.hiddenSections ?? []);
  const rows: string[] = [];
  rows.push(toggleForm(base, { key: "section:mail", title: "メールを送るボタン", shown: !hs.has("mail") }));
  rows.push(toggleForm(base, { key: "section:phone", title: "電話するボタン", shown: !hs.has("phone") }));
  rows.push(toggleForm(base, { key: "section:affiliations", title: "所属と役割", shown: !hs.has("affiliations") }));
  d.affiliations.forEach((a, i) => rows.push(toggleForm(base, { key: `affiliation:${i}`, title: a.name, shown: !a.hidden, sub2: true })));
  rows.push(toggleForm(base, { key: "section:profile", title: "プロフィール", shown: !hs.has("profile") }));
  d.profile.forEach((p, i) => rows.push(toggleForm(base, { key: `profile:${i}`, title: p.label, sub: p.value ?? (p.lines ? p.lines[0] : undefined), shown: !p.hidden, sub2: true })));
  rows.push(toggleForm(base, { key: "section:family", title: "家族", shown: !hs.has("family") }));
  d.family.forEach((f, i) => rows.push(toggleForm(base, { key: `family:${i}`, title: f.name, sub: f.kind, shown: !f.hidden, sub2: true })));
  d.shelves.forEach((s, si) => {
    rows.push(toggleForm(base, { key: `shelf:${si}`, title: s.name, shown: !s.hidden }));
    s.items.forEach((it, ii) => {
      rows.push(toggleForm(base, { key: `shelf:${si}:${ii}`, title: it.title, shown: !it.hidden, sub2: true }));
      rows.push(`<div class="ps-trow sub"><div class="tt"><a href="${base}/shelf?s=${si}&i=${ii}" style="color:#143F2E;font-weight:700;text-decoration:none">表紙の商品を選ぶ</a><span class="ts">${it.asin ? "商品は選ばれています" : "題名だけで出しています"}</span></div></div>`);
    });
  });
  if (d.seeking) rows.push(toggleForm(base, { key: "section:seeking", title: "探していること", sub: d.seeking.title, shown: !hs.has("seeking") }));
  if (d.talk) rows.push(toggleForm(base, { key: "section:talk", title: "お話したい", sub: d.talk.title, shown: !hs.has("talk") }));
  if (d.words) rows.push(toggleForm(base, { key: "section:words", title: "考えていること", shown: !hs.has("words") }));
  const body = `<h1 class="ps-h1">出す項目を選ぶ</h1><p class="ps-lead">出しているものだけが、個人ページに出ます。変えると、そのままページに反映されます。</p>${opts.saved ? `<p class="ps-saved">保存しました。ページに反映されています。</p>` : ""}<div style="margin-top:10px">${rows.join("")}</div>`;
  return shell("出す項目を選ぶ", base, "設定へもどる", body);
}

export function renderPersonalSettingsName(d: PersonalPageData, opts: { saved?: boolean; notice?: string } = {}): string {
  const base = `/people/${d.slug}/settings`;
  const dn = d.displayName;
  const kind = dn?.kind ?? "real";
  const choice = (value: string, label: string, detail: string, extra: string) => `
<label class="ps-trow" style="cursor:pointer"><div class="tt">${label}<span class="ts">${detail}</span>${extra}</div><input type="radio" name="kind" value="${value}"${kind === value ? " checked" : ""} style="width:22px;height:22px;accent-color:#143F2E"></label>`;
  const body = `<h1 class="ps-h1">表示名を変える</h1><p class="ps-lead">個人ページとQRコードの画面に出る名前です。変えると、その場で変わります。</p>${opts.saved ? `<p class="ps-saved">保存しました。ページに反映されています。</p>` : ""}${opts.notice ? `<p class="ps-saved">${e(opts.notice)}</p>` : ""}
<form method="post" action="${base}/name">
${choice("real", "本名", d.reading ? `${e(d.name)}（${e(d.reading)}）` : e(d.name), "")}
${choice("field", "フィールドネーム", dn?.fieldName ? e(dn.fieldName) : "ZUKANの記録で使っている名前", "")}
${choice("handle", "ハンドルネーム", "個人ページだけの名前です", `<span class="ts">名前 <input type="text" name="handleName" value="${e(dn?.handleName ?? "")}" style="font-size:15px;padding:8px 10px;border:1px solid #DDE2DC;border-radius:8px;width:70%"></span><span class="ts">読み <input type="text" name="handleReading" value="${e(dn?.handleReading ?? "")}" style="font-size:15px;padding:8px 10px;border:1px solid #DDE2DC;border-radius:8px;width:70%"></span>`)}
<div class="ps-btnrow"><button class="ps-btn-line" type="submit" style="background:#143F2E;color:#fff">保存する</button></div>
</form>
<p class="ps-note">フィールドネームを選んでも、記録の側からこのページへ辿れるようにはなりません。</p>`;
  return shell("表示名を変える", base, "設定へもどる", body);
}

export type PersonalRedirectView = { slug: string; active: boolean };

export function renderPersonalSettingsAddress(d: PersonalPageData, redirects: PersonalRedirectView[], opts: { saved?: boolean; notice?: string } = {}): string {
  const base = `/people/${d.slug}/settings`;
  const redirectRows = redirects.length
    ? redirects.map((r) => `<div class="ps-trow"><div class="tt">zukan.earth/people/${e(r.slug)}<span class="ts">${r.active ? "転送中です" : "転送をやめています"}</span></div>${r.active ? `<form method="post" action="${base}/address"><input type="hidden" name="stopRedirect" value="${e(r.slug)}"><button class="ps-toggle" type="submit">転送をやめる</button></form>` : ""}</div>`).join("")
    : `<p class="ps-note">前のアドレスは、まだありません。</p>`;
  const body = `<h1 class="ps-h1">ページのアドレス</h1>${opts.saved ? `<p class="ps-saved">保存しました。</p>` : ""}${opts.notice ? `<p class="ps-saved">${e(opts.notice)}</p>` : ""}
<div class="ps-sect">いまのアドレス</div><p class="ps-addr">zukan.earth/people/${e(d.slug)}</p>
<div class="ps-sect">アドレスを変える</div>
<form method="post" action="${base}/address"><p class="ps-note" style="margin-top:0">新しいアドレス（zukan.earth/people/ のあとの文字列）</p><input type="text" name="newSlug" value="" style="font-size:16px;padding:12px;border:1px solid #DDE2DC;border-radius:10px;width:100%;margin-top:8px"><div class="ps-btnrow"><button class="ps-btn-line" type="submit" style="background:#143F2E;color:#fff">アドレスを変える</button></div></form>
<p class="ps-note">変えると、QRコードも新しいアドレスで作り直されます。前のアドレスからは、新しいページへ自動で届きます。</p>
<div class="ps-sect">前のアドレス</div>${redirectRows}`;
  return shell("ページのアドレス", base, "設定へもどる", body);
}

export type ShelfProductCandidate = {
  asin: string;
  title: string;
  formatLabel?: string;
  imageUrl?: string;
};

export function renderPersonalSettingsShelfItem(
  d: PersonalPageData,
  shelfIndex: number,
  itemIndex: number,
  candidates: ShelfProductCandidate[],
  opts: { saved?: boolean } = {},
): string {
  const base = `/people/${d.slug}/settings`;
  const shelf = d.shelves[shelfIndex];
  const item = shelf?.items[itemIndex];
  if (!shelf || !item) return shell("商品を選ぶ", base, "設定へもどる", `<h1 class="ps-h1">商品を選ぶ</h1><p class="ps-lead">その品が見つかりませんでした。</p>`);
  const currentAsin = (item as { asin?: string }).asin ?? "";
  const radio = (value: string, label: string, detail: string, checked: boolean) => `
<label class="ps-trow" style="cursor:pointer"><div class="tt">${label}<span class="ts">${detail}</span></div><input type="radio" name="asin" value="${e(value)}"${checked ? " checked" : ""} style="width:22px;height:22px;accent-color:#143F2E"></label>`;
  const rows = [
    radio("", "表紙は使わない", "題名だけで出します", currentAsin === ""),
    ...candidates.map((c) => radio(c.asin, e(c.title), c.formatLabel ? e(c.formatLabel) : "", c.asin === currentAsin)),
  ].join("");
  const body = `<h1 class="ps-h1">商品を選ぶ</h1><p class="ps-lead">「${e(item.title)}」の表紙とリンクに使う商品です。版がちがうと表紙も変わります。</p>${opts.saved ? `<p class="ps-saved">保存しました。ページに反映されています。</p>` : ""}
<form method="post" action="${base}/items"><input type="hidden" name="key" value="shelf-product:${shelfIndex}:${itemIndex}">${rows}
<div class="ps-trow"><div class="tt">別の商品を、番号で指定する<span class="ts">Amazonの商品ページにある ASIN（10文字）を入れると、その商品の表紙になります</span></div></div>
<p style="margin:10px 0 0"><input type="text" name="asinCustom" value="" placeholder="ASIN（例：B0CJHY9LPP）" style="font-size:15px;padding:10px 12px;border:1px solid #DDE2DC;border-radius:10px;width:100%"></p>
<div class="ps-btnrow"><button class="ps-btn-line" type="submit" style="background:#143F2E;color:#fff">保存する</button></div></form>`;
  return shell("商品を選ぶ", `${base}/items`, "出す項目へもどる", body);
}
