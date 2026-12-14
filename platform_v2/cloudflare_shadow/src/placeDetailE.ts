import type { PlaceAtlasProfile } from "../../src/services/placeAtlasContract";
import { escapeHtml } from "../../src/ui/siteShell";
import { sizedImageUrl, sizedImgAttrs } from "./derivedImageUrl";
import { isWeakTaxonLabel } from "./taxonNameResolver";

export type PlaceERecord = { id: string; href: string; name: string; mediaUrl: string | null; dateLabel: string | null; confirmed: boolean };
import type { PlaceInvasiveItem } from "./placeInvasive";
export type PlaceEEvent = { title: string; href: string; whenLabel: string; thumbUrl?: string | null };

export type PlaceEDiscoveryRow = { title: string; detail: string; href: string; mediaUrl?: string | null };

export type PlaceEInput = {
  lang: string;
  name: string;
  localName: string | null;
  locality: string;
  hasRecords: boolean;
  suppressed: boolean;
  recordCount: number | null;
  startYear: string | null;
  coverUrl: string;
  subtitle?: string;
  saveEnabled: boolean;
  discovery?: { seasonal: PlaceEDiscoveryRow[]; nearby: PlaceEDiscoveryRow[] };
  records: PlaceERecord[];
  recordHref: string;
  allRecordsHref: string;
  backHref: string;
  backLabel: string;
  shareLabel: string;
  copiedLabel: string;
  shareTitle: string;
  saveHtml: string;
  events: PlaceEEvent[];
  nocosilEventHref?: string;
  regionLink?: { href: string; label: string } | null;
  invasive?: PlaceInvasiveItem[];
  ownerRecords?: { count: number; href: string } | null;
};

const SEASONAL_GROUPS: Readonly<Record<string, string>> = {
  bird: "鳥の仲間",
  insect: "昆虫の仲間",
  plant: "植物",
  mammal: "哺乳類の仲間",
  amphibian: "両生類の仲間",
  reptile: "は虫類の仲間",
  fish: "魚の仲間",
  fungus: "きのこの仲間",
};

export function buildPlaceEDiscovery(
  places: PlaceAtlasProfile[],
  now: Date,
): NonNullable<PlaceEInput["discovery"]> {
  const month = new Date(now.getTime() + 9 * 60 * 60 * 1000).getUTCMonth();
  const season = (m: number) => Math.floor(((m + 1) % 12) / 3);
  const groups = new Map<string, PlaceEDiscoveryRow>();
  const nearby: PlaceEDiscoveryRow[] = [];
  for (const place of places) {
    const count = place.summary.recordCount;
    if (!place.place.canonicalPlaceId || place.policy?.placeVisibility !== "public"
        || place.policy.publicLocationMode !== "place" || place.publication.status === "suppressed") continue;
    const href = `/ja/places/${encodeURIComponent(place.place.canonicalPlaceId)}`;
    if (count !== null && count > 0) {
      const detail = [`記録 ${count}件`, place.place.localityLabel].filter(Boolean).join(" ・ ");
      nearby.push({ title: place.place.name, detail, href, mediaUrl: place.place.representativeMedia.find((media) => !media.kind || media.kind === "photo")?.url });
    }
    for (const record of place.recentRecords) {
      const title = record.taxonGroup && Object.hasOwn(SEASONAL_GROUPS, record.taxonGroup) ? SEASONAL_GROUPS[record.taxonGroup] : undefined;
      const time = Date.parse(record.observedAt ?? "");
      if (!title || groups.has(title) || record.identificationStatus !== "confirmed"
          || !Number.isFinite(time) || time > now.getTime()
          || season(new Date(time + 9 * 60 * 60 * 1000).getUTCMonth()) !== season(month)) continue;
      groups.set(title, {
        title,
        detail: `${place.place.name}で、この季節に見つかっています`,
        href: `${href}/records`,
        mediaUrl: record.mediaKind === "photo" ? record.mediaUrl : null,
      });
    }
  }
  return { nearby: nearby.slice(0, 2), seasonal: [...groups.values()].slice(0, 2) };
}

const COPY = {
  ja: {
    top: "場所", records: "この場所の記録", seeAll: "すべて見る", events: "つながっているイベント", invasive: "この場所で見つかっている外来種", invConfirmed: (n: number, first: string | null) => `この場所の記録${n}件で、名前が確認されています。${first ? `最初に見つかったのは${first}です。` : ""}`, invSee: "見つかった記録を見る", invLearn: "この種について見る", cautionTitle: "見つけたときは", caution1: "持ち帰らないでください。飼うこと・運ぶことが法律で禁止されている種があります。", caution2: "駆除は自治体や専門家が行っています。写真で記録を残すことが、広がりを止める助けになります。",
    record: "この場所で記録する", hostEvent: "ここで観察会を開く", hostTitle: "観察会を開く", hostLead: "参加する人をつのるのも、当日の連絡も、ノコシルでできます。",
    emptyTitle: "この場所の記録は、まだありません", emptyBody: "最初に見つけたものを残すと、この場所の図鑑がここから始まります。",
    pendingTitle: "記録が集まり始めています", pendingBody: "公開できる記録がそろうと、ここに表示されます。",
    count: "記録", since: "記録の始まり", unavailable: "この場所の記録を読み込めませんでした。", seasonal: "いまの季節に見つかるかも", nearby: "近くの場所の記録", savedNotice: "保存した場所です。", unnamed: "名前は未確定", confirmed: "確認済み",
  },
  en: {
    top: "Place", records: "Records here", seeAll: "See all", events: "Connected events", invasive: "", invConfirmed: (_n: number, _f: string | null) => "", invSee: "", invLearn: "", cautionTitle: "", caution1: "", caution2: "",
    record: "Record at this place", hostEvent: "Host a nature walk here", hostTitle: "Host an observation event", hostLead: "Recruiting participants and day-of messages are handled in NOCOSIL.",
    emptyTitle: "No records yet", emptyBody: "Leave the first record here and this place's guide begins. One photo is enough.",
    pendingTitle: "Records are starting to arrive", pendingBody: "They will appear here once enough can be shown.",
    count: "Records", since: "First recorded", unavailable: "Records for this place could not be loaded.", seasonal: "What you might find this season", nearby: "Records from nearby places", savedNotice: "You saved this place.", unnamed: "Not named yet", confirmed: "Confirmed",
  },
} as const;

const CAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4h-5L8 6H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="12.5" r="3.5"/></svg>';
const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 12v7h14v-7"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
const CHEV = '<svg class="pe-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 5.5 6 6.5-6 6.5"/></svg>';
const IMG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m5 17 5-4.5 3.5 3L16 13l3 3"/></svg>';

export const PLACE_E_STYLES = `
.pe{color:#17211B;background:#fff;max-width:1120px;margin:0 auto;min-width:0}
.pe svg{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.pe-hero{position:relative;display:flex;align-items:flex-end;min-height:clamp(240px,82vw,420px);overflow:hidden;background:#143F2E;color:#fff}
.pe-hero>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.pe-hero .gpd-hero-btn{top:14px;z-index:1}
.pe-body{padding:0 16px}
.pe-head{position:relative;width:100%;margin-top:72px;padding:26px 14px 12px;background:linear-gradient(transparent,rgba(8,18,12,.80) 26%,rgba(8,18,12,.94))}
.pe-name{margin:0;font-size:26px;font-weight:800;line-height:1.35;letter-spacing:-.01em;overflow-wrap:anywhere}
.pe-meta{margin:6px 0 0;font-size:14px;line-height:1.6}
.pe-stats{display:flex;margin:16px 0 0;padding:14px 8px;border:1px solid #E3E7E1;border-radius:16px;text-align:center}
.pe-stats>div{flex:1;min-width:0;padding:0 4px}
.pe-stats>div+div{border-left:1px solid #E3E7E1}
.pe-stats dt{font-size:14px;color:#55615A;font-weight:700}
.pe-stats dd{margin:0;font-size:22px;font-weight:800}
.pe-h{display:flex;align-items:center;gap:8px;margin:30px 0 12px}
.pe-h h2{margin:0;font-size:19px;font-weight:800;letter-spacing:-.01em}
.pe-h a,.pe-h a:visited{margin-left:auto;display:inline-flex;align-items:center;min-height:44px;font-size:13.5px;font-weight:700;color:#143F2E;text-decoration:none;white-space:nowrap}
.pe-h a svg{width:18px;height:18px}
.pe-strip{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));aspect-ratio:1.42;gap:4px;border-radius:16px;overflow:hidden}
.pe-strip a:first-child{grid-row:span 2}
.pe-strip a{display:block;min-height:0;background:#EEF1ED}
.pe-strip a:focus-visible{outline-offset:-4px}
.pe-strip img{display:block;width:100%;height:100%;object-fit:cover}
.pe-rows{display:grid}
.pe-row,.pe-row:visited{display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid #E3E7E1;color:inherit;text-decoration:none;min-width:0}
.pe-strip+.pe-rows{margin-top:6px}
.pe-thumb{flex:none;width:64px;height:64px;border-radius:14px;overflow:hidden;background:#EEF1ED}
.pe-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.pe-row .tx{flex:1;min-width:0}
.pe-row .t{font-size:16.5px;font-weight:800;line-height:1.5;overflow-wrap:anywhere}
.pe-row .s{display:block;margin-top:2px;font-size:13.5px;color:#55615A;font-weight:600;line-height:1.55}
.pe-chev{width:18px;height:18px;color:#8a948d}
.pe-cnt{margin-left:auto;font-size:13.5px;font-weight:700;color:#55615A}
.pe-inv{border:1.5px solid #E0CD9E;border-radius:16px;padding:16px;background:#fff;margin-bottom:12px}
.pe-inv-h{display:flex;gap:13px;align-items:center}
.pe-inv-h img{width:62px;height:62px;border-radius:12px;object-fit:cover;flex:none}
.pe-inv-n{font-size:18px;font-weight:800;line-height:1.45;overflow-wrap:anywhere}
.pe-warn{display:inline-flex;margin-top:5px;background:#FAF3E3;border:1px solid #E0CD9E;color:#8A4B00;font-size:13px;font-weight:800;border-radius:999px;padding:4px 11px;white-space:nowrap}
.pe-inv p{margin:13px 0 0;font-size:15.5px;line-height:1.75}
.pe-inv-l,.pe-inv-l:visited{display:flex;align-items:center;gap:8px;min-height:44px;margin-top:6px;border-top:1px solid #EFE7D2;font-size:15.5px;font-weight:700;color:#143F2E;text-decoration:none}
.pe-inv-l svg{margin-left:auto}
.pe-caution{background:#FAF6EA;border-radius:16px;padding:18px}
.pe-caution b{font-size:16px;font-weight:800;color:#8A4B00}
.pe-caution ul{margin:10px 0 0;padding-left:20px}
.pe-caution li{font-size:15.5px;line-height:1.75;margin-top:4px}
.pe-empty{margin-top:16px;padding:20px 14px;border:1px solid #E3E7E1;border-radius:16px;text-align:center}
.pe-empty h2{margin:0;font-size:18px;font-weight:800;line-height:1.5}
.pe-empty p{margin:6px auto 0;max-width:30em;font-size:15px;line-height:1.6;color:#55615A}
.pe-actions{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(0,1fr);gap:10px;margin:16px 0}
.pe-actions .gpd-primary,.pe-actions .gpd-secondary,.pe-actions .zs-control{min-height:52px;border-radius:14px;width:100%;padding:6px;justify-content:center;text-align:center;font-size:14px}
.pe-actions .gpd-primary:only-child{grid-column:1/-1}
.pe-actions .zs-control{border-color:#143F2E;color:#143F2E;font-weight:700}
.pe-actions .zs-control[aria-pressed="true"]{background:#E7EFE9;border-color:transparent}
.pe-actions .zs-control svg{display:none}
.pe-actions .zs-control[aria-pressed="true"]::before{content:"✓"}
.pe-saved-note,.pe-remove{display:none}
.pe:has(.zs-control[aria-pressed="true"]) .pe-saved-note{display:block}
.pe-saved-note{margin:0;padding:14px 16px;border-radius:14px;background:#E7EFE9;color:#143F2E}
.gpd:has(.pe .zs-control[aria-pressed="true"]) .pe-remove{display:flex}
.pe-remove{align-items:center;justify-content:center;min-height:44px;margin:16px auto;border:0;background:transparent;color:#143F2E;font:inherit;font-weight:700;cursor:pointer}
.pe-host{display:flex;justify-content:center;margin:6px 0 0}.pe-host a,.pe-host a:visited{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;color:#143F2E;font-size:14px;text-decoration:underline;text-underline-offset:3px;white-space:nowrap}
.pe-host-card{border:1px solid #E3E7E1;border-radius:16px;padding:16px;background:#fff}
.pe-host-lead{margin:0;font-size:15px;line-height:1.7;color:#55615A}
.pe-host-btn,.pe-host-btn:visited{display:flex;align-items:center;justify-content:center;min-height:52px;margin-top:10px;border-radius:14px;background:#143F2E;color:#fff;font-weight:700;font-size:15px;text-decoration:none}
.pe-thumb.ph{display:flex;align-items:center;justify-content:center;color:#8a948d}
.pe-thumb.ph svg{width:24px;height:24px}
.gpd-attrib{padding:0 20px;font-family:"Zen Kaku Gothic New","Inter","Noto Sans JP",sans-serif;color:#55615A}
.pe :focus-visible{outline:3px solid currentColor;outline-offset:3px}
@media(min-width:768px){.pe-hero{margin:20px 20px 0;border-radius:20px}.pe-body{max-width:720px;margin:auto}.pe-name{font-size:34px}}
`;

export function renderPlaceE(input: PlaceEInput): string {
  const c = input.lang === "ja" ? COPY.ja : COPY.en;
  const e = escapeHtml;
  const named = (n: string | null | undefined): string => (n && !isWeakTaxonLabel(n) ? n : "");
  const buttons = `<a class="gpd-hero-btn gpd-back" href="${e(input.backHref)}" aria-label="${e(input.backLabel)}">${BACK}</a><button type="button" class="gpd-hero-btn gpd-hero-share" data-gpd-share data-share-title="${e(input.shareTitle)}" data-share-copied="${e(input.copiedLabel)}" aria-label="${e(input.shareLabel)}">${SHARE}</button>`;

  const withPhoto = input.hasRecords ? input.records.filter((r) => r.mediaUrl) : [];
  const heroUrl = input.coverUrl || withPhoto[0]?.mediaUrl || "";
  const rowRecs = input.hasRecords ? input.records.slice(0, 2) : [];
  const mosaicCandidates = new Map<string, PlaceERecord>();
  for (const record of withPhoto) {
    if (record.mediaUrl && !mosaicCandidates.has(record.mediaUrl)) mosaicCandidates.set(record.mediaUrl, record);
  }
  const rowPhotos = new Set(rowRecs.map((r) => r.mediaUrl));
  const candidates = [...mosaicCandidates.values()];
  const stripRecs = [
    ...candidates.filter((r) => r.mediaUrl !== heroUrl && !rowPhotos.has(r.mediaUrl)),
    ...candidates.filter((r) => r.mediaUrl !== heroUrl && rowPhotos.has(r.mediaUrl)),
    ...candidates.filter((r) => r.mediaUrl === heroUrl),
  ].slice(0, 3);
  const showStrip = stripRecs.length === 3;
  const strip = showStrip
    ? `<div class="pe-strip" data-pe-strip>${stripRecs.map((r) => `<a href="${e(r.href)}"><img ${sizedImgAttrs(r.mediaUrl as string, 360, [360, 680], "(max-width: 899px) 50vw, 360px", e)} alt="${e(named(r.name) || c.unnamed)}" loading="lazy" decoding="async"></a>`).join("")}</div>`
    : "";

  const shown = new Set<string>(heroUrl ? [heroUrl] : []);
  if (showStrip) for (const r of stripRecs) if (r.mediaUrl) shown.add(r.mediaUrl);
  const rows = rowRecs.map((r) => {
    let thumb = `<span class="pe-thumb ph" aria-hidden="true">${IMG}</span>`;
    if (r.mediaUrl && r.mediaUrl !== heroUrl) {
      shown.add(r.mediaUrl);
      thumb = `<span class="pe-thumb"><img src="${e(sizedImageUrl(r.mediaUrl, 320))}" alt="" loading="lazy" decoding="async"></span>`;
    }
    const meta = [r.dateLabel, r.confirmed ? c.confirmed : ""].filter(Boolean).join(" ・ ");
    return `<a class="pe-row" href="${e(r.href)}">${thumb}<span class="tx"><div class="t">${e(named(r.name) || c.unnamed)}</div>${meta ? `<div class="s">${e(meta)}</div>` : ""}</span>${CHEV}</a>`;
  }).join("");

  const meta = [input.locality, input.localName, input.subtitle].filter(Boolean).join(" ・ ");
  const head = `<div class="pe-head"><h1 id="gpd-title" class="pe-name">${e(input.name)}</h1>${meta ? `<p class="pe-meta">${e(meta)}</p>` : ""}</div>`;
  const hero = `<div class="pe-hero" data-pe-hero>${heroUrl ? `<img ${sizedImgAttrs(heroUrl, 1020, [680, 1020, 1360], "(max-width: 899px) 100vw, 1120px", e)} alt="" fetchpriority="high" decoding="async">` : ""}${buttons}${head}</div>`;

  const stats = input.hasRecords && input.recordCount !== null
    ? `<dl class="pe-stats" data-pe-stats><div><dd>${input.recordCount}</dd><dt>${e(c.count)}</dt></div>${input.startYear ? `<div><dd>${e(input.startYear)}</dd><dt>${e(c.since)}</dt></div>` : ""}</dl>`
    : "";
  const actions = `<div class="pe-actions"><a class="gpd-primary" href="${e(input.recordHref)}" data-pe-record>${CAMERA}<span>${e(c.record)}</span></a>${input.saveHtml}</div>`;
  const savedNotice = input.saveEnabled ? `<p class="pe-saved-note" data-pe-saved-notice>${e(c.savedNotice)}</p>` : "";


  const discoverySection = (kind: "seasonal" | "nearby", items: PlaceEDiscoveryRow[] = []) => items.length
    ? `<section data-pe-${kind}><div class="pe-h"><h2>${e(c[kind])}</h2></div>${items.map((item) => `<a class="pe-row" href="${e(item.href)}">${item.mediaUrl ? `<span class="pe-thumb"><img src="${e(sizedImageUrl(item.mediaUrl, 320))}" alt="" loading="lazy"></span>` : ""}<span class="tx"><strong class="t">${e(item.title)}</strong><span class="s">${e(item.detail)}</span></span>${CHEV}</a>`).join("")}</section>`
    : "";

  const hostLink = input.nocosilEventHref ? `<section data-pe-host-event><div class="pe-h"><h2>${e(c.hostTitle)}</h2></div><div class="pe-host-card"><p class="pe-host-lead">${e(c.hostLead)}</p><a class="pe-host-btn" href="${e(input.nocosilEventHref)}" rel="noopener">${e(c.hostEvent)}</a></div></section>` : "";
  const regionHtml = input.regionLink ? `<p class="pe-host" data-pe-region><a href="${e(input.regionLink.href)}">${e(input.regionLink.label)}</a> <a data-pe-events href="${e(`${input.regionLink.href}/events`)}">${input.lang === "ja" ? "この地域のイベント" : "Events in this region"}</a></p>` : "";
  let main: string;
  if (!input.hasRecords) {
    const empty = !input.suppressed && input.recordCount === 0;
    main = empty
      ? `<section class="pe-empty" data-pe-empty><h2>${e(c.emptyTitle)}</h2><p>${e(c.emptyBody)}</p></section>${discoverySection("seasonal", input.discovery?.seasonal)}${discoverySection("nearby", input.discovery?.nearby)}`
      : input.suppressed
        ? `<section class="pe-empty" data-pe-pending><h2>${e(c.pendingTitle)}</h2><p>${e(c.pendingBody)}</p></section>`
        : `<p class="pe-empty" data-pe-unavailable role="status">${e(c.unavailable)}</p>`;
  } else {
    const recordsSec = `<section data-pe-records><div class="pe-h"><h2>${e(c.records)}</h2><a href="${e(input.allRecordsHref)}">${e(c.seeAll)}${CHEV}</a></div>${strip}${rows ? `<div class="pe-rows">${rows}</div>` : ""}</section>`;
    const invList = c.invasive && input.invasive?.length
      ? `<section data-pe-invasive><div class="pe-h"><h2>${e(c.invasive)}</h2><span class="pe-cnt">${input.invasive.length}種</span></div>${input.invasive.slice(0, 3).map((v) => {
          const img = v.mediaUrl && !shown.has(v.mediaUrl) ? (shown.add(v.mediaUrl), `<img src="${e(sizedImageUrl(v.mediaUrl, 320))}" alt="" loading="lazy" decoding="async">`) : "";
          return `<div class="pe-inv"><div class="pe-inv-h">${img}<div><div class="pe-inv-n">${e(v.name)}</div><span class="pe-warn">${e(v.label)}</span></div></div><p>${e(c.invConfirmed(v.count, v.firstLabel))}</p><a class="pe-inv-l" href="${e(v.recordHref)}">${e(c.invSee)}${CHEV}</a><a class="pe-inv-l" href="${e(v.learnHref)}">${e(c.invLearn)}${CHEV}</a></div>`;
        }).join("")}<div class="pe-caution"><b>${e(c.cautionTitle)}</b><ul><li>${e(c.caution1)}</li><li>${e(c.caution2)}</li></ul></div></section>`
      : "";
    const events = input.events.length
      ? `<section data-pe-events><div class="pe-h"><h2>${e(c.events)}</h2></div><div class="pe-rows">${input.events.slice(0, 3).map((ev) => `<a class="pe-row" href="${e(ev.href)}">${ev.thumbUrl && !shown.has(ev.thumbUrl) ? `<span class="pe-thumb"><img src="${e(ev.thumbUrl)}" alt="" loading="lazy"></span>` : ""}<span class="tx"><div class="t">${e(ev.title)}</div><div class="s">${e(ev.whenLabel)}</div></span>${CHEV}</a>`).join("")}</div></section>`
      : "";
    main = `${stats}${recordsSec}${events}${invList}`;
  }
  const ownerHtml = input.ownerRecords && input.ownerRecords.count > 0
    ? `<p class="pe-host" data-pe-own><a href="${e(input.ownerRecords.href)}">${e(input.lang === "ja" ? `あなたの記録 ${input.ownerRecords.count}件` : `Your records: ${input.ownerRecords.count}`)}</a></p>`
    : "";
  return `<div class="pe" data-place-e-v2>${hero}<div class="pe-body">${actions}${savedNotice}${ownerHtml}${main}${hostLink}${regionHtml}</div></div>`;
}
