import type { MonitoringSite, MonitoringPoint } from "./monitoringSites";
import type { SiteData } from "./monitoringSiteData";
import { SAFE_PUBLIC_FROM } from "./regionSeason";

export type WalkExperienceState = "walk" | "point" | "after" | "quiet";

export type WalkGuideSpot = {
  spotNo?: number | null;
  name: string;
  script?: string | null;
  body?: string | null;
  lat?: number | null;
  lng?: number | null;
  photoUrl?: string | null;
};

export type WalkStop = {
  id: string;
  label: string;
  lat: number | null;
  lng: number | null;
  baselineObservationId?: string | null;
  baselinePhotoUrl?: string | null;
  baselineObservedAt?: string | null;
  baselineAuthorName?: string | null;
  todayPhotoUrl?: string | null;
  todayObservedAt?: string | null;
};

export type WalkRecordRow = {
  title: string;
  placeName?: string | null;
  observedAt: string;
  photoUrl?: string | null;
  note?: string | null;
};

export type WalkAudioMemo = {
  placeLabel?: string | null;
  durationSec: number;
  recordedAt?: string | null;
};

export type WalkAfterView = {
  dateIso?: string | null;
  stop?: WalkStop | null;
  photoRow?: WalkRecordRow | null;
  audioMemo?: WalkAudioMemo | null;
  prevAuthorName?: string | null;
};

export type WalkExperienceView = {
  guideSpots?: WalkGuideSpot[];
  stops?: WalkStop[];
  nextDistanceM?: number | null;
  totalSec?: number | null;
  remainingSec?: number | null;
  progress?: number | null;
  audioUrl?: string | null;
  after?: WalkAfterView | null;
  quietRecords?: WalkRecordRow[] | null;
};

export type WalkLang = "ja" | "en" | "es" | "pt-br";

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const t = (lang: WalkLang, ja: string, en: string): string => (lang === "ja" ? ja : en);

export const WALK_EXPERIENCE_CSS = `
.app-head{display:flex;align-items:center;gap:14px;padding:12px 20px;border-bottom:1px solid var(--line,#dde2dc);background:#fff}
.app-head .ah-title{font-weight:800;font-size:17px}
.wk-page{max-width:720px;margin:0 auto;padding-top:6px;padding-bottom:96px}
.wk-page h1{font-size:26px;line-height:1.35;font-weight:800;margin:2px 0 0}
.zk-h{font-size:22px;line-height:1.35;font-weight:800;margin:10px 0 0}
.zk-h-small{font-size:17px;line-height:1.4;font-weight:800;margin:16px 0 0}
.wk-sub{font-size:15px;color:var(--muted,#55615a);margin:4px 0 0}
.guide-card{border:1px solid var(--line,#dde2dc);border-radius:14px;padding:12px 14px;margin:12px 0 0;background:#fff}
.guide-card .g-title{font-weight:800;font-size:16.5px}
.guide-card .g-sub{font-size:13.5px;color:var(--muted,#55615a);margin-top:2px}
.guide-bar{height:5px;border-radius:3px;background:#e8efea;margin:10px 0 0;overflow:hidden}
.guide-bar i{display:block;height:100%;width:38%;background:#245c3a;border-radius:3px;transition:width .2s}
.guide-ctl{display:flex;gap:10px;align-items:center;margin-top:10px}
.guide-ctl .play{width:44px;height:44px;border-radius:50%;background:#143f2e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:15px;flex:none;border:0;cursor:pointer;min-height:44px}
.guide-map{position:relative;margin:12px 0 0}
.guide-map svg{width:100%;height:auto;display:block;border-radius:14px;background:#edf2ea}
.guide-chip{position:absolute;left:10px;top:10px;background:#fff;border-radius:999px;padding:6px 12px;font-size:13.5px;font-weight:700;box-shadow:0 1px 4px rgba(0,0,0,.18);max-width:calc(100% - 20px)}
.wk-map-legend{display:flex;gap:10px;align-items:center;font-size:12.5px;color:var(--muted,#55615a);margin:6px 2px 0;flex-wrap:wrap}
.wk-map-legend b{color:var(--ink,#17211b)}
.shoot-frame{position:relative;margin:12px 0 0;border-radius:14px;overflow:hidden}
.shoot-frame img.base{width:100%;height:250px;object-fit:cover;display:block}
.shoot-frame .base-ph{width:100%;height:250px;display:flex;align-items:center;justify-content:center;background:#e8efea;color:var(--muted,#55615a);font-size:14px;font-weight:700}
.shoot-frame .veil{position:absolute;inset:0;background:rgba(255,255,255,.28)}
.shoot-frame .corner{position:absolute;width:26px;height:26px;border:3px solid #fff}
.shoot-frame .hint{position:absolute;left:10px;bottom:10px;background:rgba(23,33,27,.78);color:#fff;border-radius:8px;padding:6px 10px;font-size:13px;font-weight:700}
.flip{display:flex;gap:8px;margin:12px 0 0}
.flip figure{margin:0;width:50%;min-width:0}
.flip img,.flip .today-ph{width:100%;height:150px;object-fit:cover;border-radius:10px;display:block}
.flip .today-ph{background:#e8efea;display:flex;align-items:center;justify-content:center;color:var(--muted,#55615a);font-size:13px;font-weight:700}
.flip figcaption{font-size:13px;color:var(--muted,#55615a);margin-top:4px}
.walk-row{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--line,#dde2dc);align-items:center}
.walk-row img{width:120px;height:90px;object-fit:cover;border-radius:10px;flex:none;display:block}
.walk-row .wr-ph{width:120px;height:90px;border-radius:10px;background:#e8efea;display:flex;align-items:center;justify-content:center;color:var(--muted,#55615a);font-size:13px;font-weight:700;flex:none;text-align:center;padding:4px}
.walk-row .wr-t{font-weight:700;font-size:15.5px}
.walk-row .wr-s{font-size:13.5px;color:var(--muted,#55615a);margin-top:2px}
.walk-row .wr-body{min-width:0;flex:1}
.wk-actions{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 0}
.wk-actions .zk-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 18px;text-decoration:none;border-radius:999px;font-weight:800}
.wk-actions .zk-btn-primary{background:#143f2e;color:#fff;border:1px solid #143f2e}
.wk-actions .zk-btn-outline{background:#fff;color:#143f2e;border:1px solid var(--line,#dde2dc)}
.wk-note{font-size:13.5px;color:var(--muted,#55615a);margin:8px 0 0;line-height:1.65}
.wk-empty{font-size:14.5px;color:var(--muted,#55615a);margin:12px 0 0;line-height:1.75}
.zk-closing{margin:22px 0 0;padding-top:16px;border-top:1px solid var(--line,#dde2dc);font-size:14px;color:var(--muted,#55615a);text-align:center}
.wk-after{padding-bottom:110px}
.wk-after .zk-closing{margin-bottom:24px}
.wk-memo-panel{border:1px solid var(--line,#dde2dc);border-radius:14px;padding:12px 14px;margin:12px 0 0;background:#fff}
.wk-memo-panel[hidden]{display:none}
.wk-memo-panel p{font-size:13.5px;color:var(--muted,#55615a);margin:0 0 10px}
.wk-memo-panel button{min-height:44px;border-radius:999px;border:1px solid var(--line,#dde2dc);background:#fff;font:inherit;font-weight:800;padding:0 16px;margin-right:8px}
.wk-memo-panel button[data-recording="1"]{background:#143f2e;color:#fff;border-color:#143f2e}
@media(max-width:420px){.walk-row img,.walk-row .wr-ph{width:104px;height:78px}.flip img,.flip .today-ph{height:120px}}
`;

export function walkDotDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[1]}.${m[2]}.${m[3]}` : "";
}

export function walkLongDate(iso: string | null | undefined, lang: WalkLang = "ja"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return "";
  return lang === "ja" ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : `${m[1]}-${m[2]}-${m[3]}`;
}

export function pickCurrentGuideSpot(spots: readonly WalkGuideSpot[] | undefined, stop: WalkStop | null | undefined): WalkGuideSpot | null {
  const list = spots ?? [];
  if (list.length === 0) return null;
  if (stop) {
    const hit = list.findIndex((s) => s.name.includes(stop.label) || stop.label.includes(s.name));
    if (hit > 0) return list[hit - 1]!;
    if (hit === 0) return list[0]!;
  }
  return list[1] ?? list[0]!;
}

function distanceMeters(a: { lat?: number | null; lng?: number | null }, b: { lat?: number | null; lng?: number | null }): number | null {
  const lat1 = a.lat, lng1 = a.lng, lat2 = b.lat, lng2 = b.lng;
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
  if (![lat1, lng1, lat2, lng2].every((n) => Number.isFinite(n))) return null;
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLng = (lng2 - lng1) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(12742000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

function guideDurationSec(_spot: WalkGuideSpot | null, view: WalkExperienceView): number {
  if (typeof view.remainingSec === "number" && Number.isFinite(view.remainingSec)) return Math.max(0, Math.round(view.remainingSec));
  return 40;
}

function progressPct(view: WalkExperienceView): number {
  const raw = typeof view.progress === "number" && Number.isFinite(view.progress) ? view.progress : 0.38;
  return Math.max(0, Math.min(100, Math.round(raw * 100)));
}

function estimateDistanceM(spot: WalkGuideSpot | null, stop: WalkStop | null | undefined, view: WalkExperienceView): number | null {
  if (typeof view.nextDistanceM === "number" && Number.isFinite(view.nextDistanceM)) return Math.max(0, Math.round(view.nextDistanceM));
  const d = spot && stop ? distanceMeters(spot, stop) : null;
  return d == null ? 40 : Math.round(d / 10) * 10;
}

function guideSpotTitle(spot: WalkGuideSpot | null, lang: WalkLang): string {
  if (!spot) return t(lang, "この場所の案内について", "About this place");
  return lang === "ja" ? `${spot.name}について` : `About ${spot.name}`;
}

function recordTitle(row: { title: string; placeName?: string | null }, placeFallback: string): string {
  const title = (row.title ?? "").trim() || placeFallback;
  return /の記録$|記録$/.test(title) ? title : `${title}の記録`;
}

function walkActionLinks(input: { recordHref: string; voiceHref: string; lang: WalkLang }): string {
  const { lang } = input;
  return `<p class="wk-actions"><a class="zk-btn zk-btn-primary" data-walk-shoot="1" href="${esc(input.recordHref)}">${esc(t(lang, "ついでに撮る", "Also take a photo"))}</a><a class="zk-btn zk-btn-outline" data-walk-voice-open="1" href="${esc(input.voiceHref)}">${esc(t(lang, "音声メモを残す", "Leave a voice memo"))}</a></p>
  <p class="wk-note" data-walk-voice-note="1">${esc(t(lang, "音声メモは、押したときだけ録ります。人の声が入ったものは、公開しない形が既定です。", "A voice memo records only while you hold the button. Memos with human voices are private by default."))}</p>
  <div class="wk-memo-panel" id="wk-memo-panel" data-walk-voice-panel="1" hidden>
    <p>${esc(t(lang, "押し始めから録音します。終わるときは「録音を止める」を押します。録った声は非公開で残ります。", "Recording starts when you press. Press stop when finished. The memo stays private."))}</p>
    <button type="button" data-walk-voice-start="1">${esc(t(lang, "音声メモを録る", "Record a voice memo"))}</button>
    <button type="button" data-walk-voice-stop="1" hidden>${esc(t(lang, "録音を止める", "Stop recording"))}</button>
    <p role="status" data-walk-voice-status="1"></p>
  </div>`;
}

function mapSvg(input: { lang: WalkLang; stop: WalkStop | null | undefined; siteLabel: string; hasBoundary?: boolean }): string {
  const { lang, stop } = input;
  const stopLabel = stop ? `${stop.label}（${t(lang, "定点", "Point")}）` : "";
  const pin = stop
    ? `<circle data-ms-pin="${esc(stop.id)}" cx="180" cy="84" r="7" fill="#245C3A" stroke="#fff" stroke-width="2.5"/><text x="196" y="89" font-size="12.5" fill="#17211B" font-weight="700">${esc(stopLabel)}</text>`
    : "";
  return `<svg viewBox="0 0 350 210" role="img" aria-label="${esc(t(lang, "歩行の経路と次の止まり木を示す地図", "Map of the walking route and the next stop"))}">
    <rect x="0" y="0" width="350" height="210" fill="#EDF2EA"/>
    <path d="M0,168 C80,158 160,174 350,146 L350,210 L0,210 Z" fill="#DCE8DC"/>
    <path d="M16,182 C110,172 230,164 340,154" stroke="#B9CFC0" stroke-width="7" fill="none"/>
    <polygon data-ms-boundary="1" points="70,40 285,34 300,124 90,136" fill="rgba(36,92,58,0.05)" stroke="#245C3A" stroke-width="1.5"/>
    <path d="M52,178 C90,150 140,120 168,96" stroke="#245C3A" stroke-width="2.5" stroke-dasharray="1 7" stroke-linecap="round" fill="none"/>
    <circle cx="52" cy="178" r="8" fill="#2B6CB0" stroke="#fff" stroke-width="3"/>
    ${pin}
    <text x="40" y="200" font-size="11.5" fill="#55615A">${esc(t(lang, "現在地", "You are here"))}</text>
  </svg>`;
}

export function renderWalkPointMomentBlock(input: {
  stop: WalkStop;
  lang: WalkLang;
  shootHref: string;
  voiceHref: string;
  recordHref?: string;
}): string {
  const { stop, lang } = input;
  const author = (stop.baselineAuthorName ?? "").trim();
  const authorJa = author ? `${author}さんが` : "前の人が";
  const authorEn = author ? `${author} took` : "Someone took";
  const dateJa = walkLongDate(stop.baselineObservedAt, lang);
  const photo = stop.baselinePhotoUrl
    ? `<img class="base" src="${esc(stop.baselinePhotoUrl)}" alt="${esc(t(lang, "前の人が撮った基準の写真", "Baseline photo taken by someone earlier"))}" loading="lazy">`
    : `<div class="base-ph" data-walk-baseline-empty="1">${esc(t(lang, "写真なし", "No photo"))}</div>`;
  const explanation = lang === "ja"
    ? `この写真は、${esc(author ? `${author}さんが` : "前の人が")} ${esc(dateJa)}に撮った1枚です。`
    : `This is the photo ${esc(authorEn)} on ${esc(dateJa)}.`;
  return `<h2 class="zk-h" data-walk-point-title="${esc(stop.id)}">${esc(stop.label)}（${esc(t(lang, "定点", "Point"))}）</h2>
  <p class="wk-sub" data-walk-point-arrived="1">${esc(t(lang, "着きました。ガイドは止まっています", "You have arrived. The guide is paused."))}</p>
  <div class="shoot-frame" data-walk-point-moment="1" data-walk-point="${esc(stop.id)}">
    ${photo}
    <div class="veil"></div>
    <span class="corner" style="left:12px;top:12px;border-right:none;border-bottom:none"></span>
    <span class="corner" style="right:12px;top:12px;border-left:none;border-bottom:none"></span>
    <span class="corner" style="left:12px;bottom:12px;border-right:none;border-top:none"></span>
    <span class="corner" style="right:12px;bottom:12px;border-left:none;border-top:none"></span>
    <span class="hint" data-walk-overlay-hint="1">${esc(t(lang, "前の人の1枚を重ねています", "Overlaying the previous person's photo"))}</span>
  </div>
  <p class="wk-photo-caption" data-walk-baseline-caption="1" style="font-size:16.5px;margin:12px 0 0">${explanation}</p>
  <p class="wk-note" data-walk-point-rule="1" style="font-size:14.5px;line-height:1.75">${esc(t(lang, "同じ場所・同じ向きで重ねて撮ると、その1枚が次の人の基準になります。変わっていなくても、それ自体が記録です。", "Line up the same place and direction and take the photo; your photo becomes the next person's baseline. Even when nothing changed, that itself is a record."))}</p>
  <p class="wk-actions"><a class="zk-btn zk-btn-primary" data-walk-point-shoot="1" href="${esc(input.shootHref)}">${esc(t(lang, "ここで撮る", "Take the photo here"))}</a><a class="zk-btn zk-btn-outline" data-walk-voice-open="1" href="${esc(input.voiceHref)}">${esc(t(lang, "音声メモを残す", "Leave a voice memo"))}</a></p>
  <p class="zk-closing">${esc(t(lang, "ここまで", "End"))}</p>`;
}

export function renderWalkAfterBlock(input: {
  after?: WalkAfterView | null;
  stops?: readonly WalkStop[];
  guideSpots?: readonly WalkGuideSpot[];
  siteLabel: string;
  dateIso?: string | null;
  lang: WalkLang;
  recordHref?: string;
  voiceHref?: string;
  pointHref?: string;
}): string {
  const { lang } = input;
  const stop = input.after?.stop ?? (input.stops && input.stops.length > 0 ? input.stops[0]! : null);
  const date = input.after?.dateIso ?? input.dateIso ?? "";
  const author = (input.after?.prevAuthorName ?? stop?.baselineAuthorName ?? "").trim();
  const prevPhoto = stop?.baselinePhotoUrl
    ? `<img src="${esc(stop.baselinePhotoUrl)}" alt="${esc(t(lang, "前の人の写真", "Previous person's photo"))}" loading="lazy">`
    : `<div class="wr-ph" data-walk-after-prev-empty="1">${esc(t(lang, "写真なし", "No photo"))}</div>`;
  const todayPhoto = stop?.todayPhotoUrl
    ? `<img src="${esc(stop.todayPhotoUrl)}" alt="${esc(t(lang, "今日の写真", "Today's photo"))}" loading="lazy">`
    : `<div class="today-ph" data-walk-after-today-placeholder="1">${esc(t(lang, "今日の写真", "Today's photo"))}</div>`;
  const prevCaption = lang === "ja"
    ? `前 ・ ${esc(walkDotDate(stop?.baselineObservedAt))}${author ? `（${esc(author)}さん）` : ""}`
    : `Before · ${esc(walkDotDate(stop?.baselineObservedAt))}${author ? ` (${esc(author)})` : ""}`;
  const todayCaption = lang === "ja"
    ? `今日 ・ ${esc(walkDotDate(date))}（あなた）`
    : `Today · ${esc(walkDotDate(date))} (you)`;
  const flipTitle = stop ? `${stop.label}（${t(lang, "定点", "Point")}）：${t(lang, "前と今日", "Before and today")}` : t(lang, "前と今日", "Before and today");
  const photoRow = input.after?.photoRow;
  const photoRowHtml = photoRow ? (() => {
    const media = photoRow.photoUrl
      ? `<img src="${esc(photoRow.photoUrl)}" alt="${esc(photoRow.title)}の写真" loading="lazy">`
      : `<div class="wr-ph" data-walk-after-photo-empty="1">${esc(t(lang, "写真なし", "No photo"))}</div>`;
    return `<div class="walk-row" data-walk-after-photo="1">${media}<div class="wr-body"><div class="wr-t">${esc(recordTitle(photoRow, input.siteLabel))}</div><div class="wr-s">${esc(t(lang, "歩きながら撮影", "Taken while walking"))} ・ ${esc(walkDotDate(photoRow.observedAt))}</div></div></div>`;
  })() : "";
  const memo = input.after?.audioMemo;
  const memoRowHtml = memo ? (() => {
    const sec = Math.max(0, Math.round(Number(memo.durationSec) || 0));
    const clock = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    const place = (memo.placeLabel ?? "").trim() || input.siteLabel;
    return `<div class="walk-row" data-walk-after-audio="1"><div class="wr-ph">${esc(t(lang, "音声メモ", "Voice memo"))}</div><div class="wr-body"><div class="wr-t">${esc(t(lang, "音声メモ", "Voice memo"))}（${esc(clock)}）</div><div class="wr-s">${esc(t(lang, `${place}で録音`, `Recorded at ${place}`))} ・ ${esc(t(lang, "非公開で残しています（公開は自分で選べます）", "Kept private (you can choose to publish it)"))}</div></div></div>`;
  })() : "";
  const prevName = author || t(lang, "前の人", "the previous person");
  const closing = lang === "ja"
    ? `今日は、${esc(prevName)}${author ? "さん" : ""}の記録の続きを歩きました。今日の1枚は、次の人の歩行につながります。`
    : `Today you walked on from ${esc(prevName)}'s record. Today's photo leads to the next person's walk.`;
  return `<div class="wk-page wk-after" data-walk-experience="1" data-walk-state="after" data-walk-after="1">
  <h2 class="zk-h">${esc(t(lang, "今日の歩行", "Today's walk"))}</h2>
  <p class="wk-sub" data-walk-after-sub="1">${esc(input.siteLabel)} ・ ${esc(walkLongDate(date, lang))}</p>
  <h3 class="zk-h-small">${esc(flipTitle)}</h3>
  <div class="flip" data-walk-after-flip="1" data-walk-after-compare="1">
    <figure>${prevPhoto}<figcaption data-walk-after-prev-caption="1">${prevCaption}</figcaption></figure>
    <figure>${todayPhoto}<figcaption data-walk-after-today-caption="1">${todayCaption}</figcaption></figure>
  </div>
  <p class="wk-note" data-walk-after-flip-note="1" style="font-size:14.5px;line-height:1.75;margin:8px 0 0">${esc(t(lang, "切り替えて比べられます。今日の1枚が、この定点の次の基準になります。", "You can switch between them to compare. Today's photo becomes the next baseline for this fixed point."))}</p>
  ${photoRowHtml}
  ${memoRowHtml}
  <p class="wk-after-closing-text" data-walk-after-baton="1" style="font-size:15px;line-height:1.8;margin:14px 0 0">${closing}</p>
  <p class="zk-closing">${esc(t(lang, "ここまで", "End"))}</p>
</div>`;
}

export function renderWalkQuietSection(input: {
  siteLabel: string;
  siteId: string;
  lang: WalkLang;
  rows?: readonly WalkRecordRow[] | null;
  recordHref: string;
  voiceHref: string;
}): string {
  const { lang, siteLabel } = input;
  const rows = input.rows ?? [];
  const rowsHtml = rows.length > 0
    ? rows.map((row) => {
        const media = row.photoUrl
          ? `<img src="${esc(row.photoUrl)}" alt="${esc(row.title)}の写真" loading="lazy">`
          : `<div class="wr-ph" data-walk-quiet-photo-empty="1">${esc(t(lang, "写真なし", "No photo"))}</div>`;
        const place = (row.placeName ?? siteLabel).trim() || siteLabel;
        return `<div class="walk-row" data-walk-quiet-row="1">${media}<div class="wr-body"><div class="wr-t">${esc(recordTitle(row, siteLabel))}</div><div class="wr-s">${esc(t(lang, `${place} ・ ${walkDotDate(row.observedAt)} ・ この近くで見つかりました`, `${place} · ${walkDotDate(row.observedAt)} · Found near here`))}</div></div></div>`;
      }).join("")
    : `<p class="wk-empty" data-walk-quiet-empty="1">${esc(t(lang, "この場所には、まだ記録がありません。見つけたら、撮って残してください。", "There are no records here yet. If you find something, take a photo and keep it."))}</p>`;
  return `<div class="zk-page wk-page" data-walk-experience="1" data-walk-state="quiet" data-walk-quiet="1">
  <h2 class="zk-h">${esc(siteLabel)} ${esc(t(lang, "を歩く", "walk"))}</h2>
  <p class="wk-sub" data-walk-quiet-sub="1">${esc(t(lang, "この場所には音声ガイドがありません。これまでの記録が、代わりの案内になります", "There is no audio guide at this place. Past records take its place as a guide."))}</p>
  ${rowsHtml}
  <p class="wk-note" data-walk-quiet-note="1" style="font-size:14.5px;line-height:1.75;margin:12px 0 0">${esc(t(lang, "近づくと知らせます。見つけたら、撮って残してください。ガイドがなくても、歩行はできます。", "We will let you know when you are close. If you find something, take a photo and keep it. You can walk without a guide."))}</p>
  ${walkActionLinks({ recordHref: input.recordHref, voiceHref: input.voiceHref, lang })}
  <p class="zk-closing">${esc(t(lang, "ここまで", "End"))}</p>
</div>`;
}

export function renderWalkWalkingSection(input: {
  siteLabel: string;
  siteId: string;
  lang: WalkLang;
  view: WalkExperienceView;
  recordHref: string;
  voiceHref: string;
  pointHref?: string;
}): string {
  const { lang, view } = input;
  const stops = view.stops ?? [];
  const stop = stops[0] ?? null;
  const spot = pickCurrentGuideSpot(view.guideSpots, stop);
  const remaining = guideDurationSec(spot, view);
  const pct = progressPct(view);
  const dist = estimateDistanceM(spot, stop, view);
  const chipPrefix = t(lang, "次の止まり木", "Next stop");
  const chip = stop
    ? `${chipPrefix}：${stop.label}（${t(lang, "定点", "Point")}）${dist != null ? `まで ${t(lang, `あと約${dist}m`, `about ${dist}m to go`)}` : ""}`
    : `${chipPrefix}：${t(lang, "まだありません", "none yet")}`;
  const instruction = lang === "ja"
    ? (spot?.script ?? spot?.body ?? "まっすぐ進んで、次の止まり木へ。")
    : (spot?.body ?? spot?.script ?? "Go straight ahead to the next stop.");
  const audioAttr = view.audioUrl ? ` src="${esc(view.audioUrl)}" preload="metadata"` : "";
  return `<div class="zk-page wk-page" id="zw" data-walk-experience="1" data-walk-state="walk" data-monitoring-walk="1" data-walk-site="${esc(input.siteId)}" data-walk-next="${stop ? esc(stop.id) : ""}" data-site="${esc(input.siteId)}">
  <h2 class="zk-h">${esc(input.siteLabel)} ${esc(t(lang, "を歩く", "walk"))}</h2>
  <div class="guide-card" data-walk-guide-card="1">
    <div class="g-title" data-walk-guide-title="1">${esc(guideSpotTitle(spot, lang))}</div>
    <div class="g-sub" data-walk-guide-status="1">${esc(t(lang, `音声ガイド ・ あと約${remaining}秒 ・ 画面を消しても続きます（ロック画面から操作できます）`, `Audio guide · about ${remaining}s left · keeps playing with the screen off (controls stay on the lock screen)`))}</div>
    <div class="guide-bar" data-walk-guide-bar="1"><i data-walk-guide-progress="1" style="width:${pct}%"></i></div>
    <div class="guide-ctl">
      <button type="button" class="play" data-walk-audio-toggle="1" aria-label="${esc(t(lang, "音声ガイドを再生または一時停止", "Play or pause the audio guide"))}">❚❚</button>
      <span style="font-size:14px;color:var(--muted,#55615a)" data-walk-guide-hint="1">${esc(t(lang, "ポケットに入れたままで大丈夫です。止まり木が近づくと、音で知らせます", "Keep it in your pocket. A sound lets you know when a stop is near."))}</span>
    </div>
    <audio id="wk-audio"${audioAttr} hidden></audio>
  </div>
  <div class="guide-map" data-walk-map="1">
    ${mapSvg({ lang, stop, siteLabel: input.siteLabel })}
    <span class="guide-chip" data-walk-next-chip="1">${esc(chip)}</span>
    <p class="wk-map-legend"><b>${esc(t(lang, "場所の範囲", "Place boundary"))}</b><span>${esc(t(lang, "線の内側が、この場所の範囲です。", "The area inside the line is the boundary of this place."))}</span></p>
  </div>
  <p class="wk-instruction" data-walk-instruction="1" style="font-size:16.5px;margin:12px 0 0">${esc(instruction)}</p>
  ${walkActionLinks({ recordHref: input.recordHref, voiceHref: input.voiceHref, lang })}
  ${stop && input.pointHref ? `<p class="wk-point-link" style="margin:10px 0 0"><a class="zk-link" data-walk-point-link="1" href="${esc(input.pointHref)}">${esc(t(lang, `${stop.label}（定点）の瞬間を見る`, `See the moment at ${stop.label}`))}</a></p>` : ""}
  <p class="zk-closing">${esc(t(lang, "ここまで", "End"))}</p>
</div>`;
}

export function walkExperienceClient(input: {
  lang: WalkLang;
  siteId: string;
  siteLabel: string;
  nextStopId: string | null;
  nextStopLat: number | null;
  nextStopLng: number | null;
  guideTitle: string;
  guideScript: string;
  totalSec: number;
  remainingSec: number;
  audioUrl: string | null;
  nextStopLabel?: string | null;
}): string {
  const cfg = JSON.stringify({
    lang: input.lang,
    siteId: input.siteId,
    siteLabel: input.siteLabel,
    nextStopId: input.nextStopId,
    nextLat: input.nextStopLat,
    nextLng: input.nextStopLng,
    guideTitle: input.guideTitle,
    guideScript: input.guideScript,
    totalSec: input.totalSec,
    remainingSec: input.remainingSec,
    audioUrl: input.audioUrl,
    nextStopLabel: input.nextStopLabel ?? null,
  }).replace(/</g, "\\u003c");
  return `(function(){
var cfg=JSON.parse(document.getElementById('wk-cfg').textContent);
var audio=document.getElementById('wk-audio'),bar=document.querySelector('[data-walk-guide-progress]'),status=document.querySelector('[data-walk-guide-status]'),btn=document.querySelector('[data-walk-audio-toggle]'),chip=document.querySelector('[data-walk-next-chip]'),hint=document.querySelector('[data-walk-guide-hint]');
var playing=false,remaining=Number(cfg.remainingSec||40),total=Math.max(1,Number(cfg.totalSec||120)),utter=null,timer=null;
function syncStatus(){if(status){status.textContent=${JSON.stringify(input.lang === "ja" ? "音声ガイド ・ あと約" : "Audio guide · about ")} + Math.max(0,Math.round(remaining)) + ${JSON.stringify(input.lang === "ja" ? "秒 ・ 画面を消しても続きます（ロック画面から操作できます）" : "s left · keeps playing with the screen off (controls stay on the lock screen)")};}if(bar){bar.style.width=Math.max(2,Math.min(100,Math.round((1-Math.max(0,remaining)/total)*100)))+'%';}}
function setPlaying(v){playing=v;if(btn){btn.textContent=v?'❚❚':'▶';btn.setAttribute('aria-pressed',v?'true':'false');}}
function speak(){if(!('speechSynthesis' in window))return false;try{window.speechSynthesis.cancel();utter=new SpeechSynthesisUtterance(cfg.guideScript||cfg.guideTitle||'');utter.lang=${JSON.stringify(input.lang === "ja" ? "ja-JP" : input.lang)};utter.onend=function(){if(playing){setPlaying(false);}};window.speechSynthesis.speak(utter);return true;}catch(e){return false;}}
function play(){if(playing)return;setPlaying(true);if(audio&&audio.src){var p=audio.play();if(p&&p.catch)p.catch(function(){});}else{speak();}if(timer)clearInterval(timer);timer=setInterval(function(){remaining=Math.max(0,remaining-1);syncStatus();if(remaining<=0){setPlaying(false);clearInterval(timer);timer=null;}},1000);}
function pause(){if(!playing)return;setPlaying(false);if(audio&&!audio.paused)audio.pause();if('speechSynthesis' in window)try{window.speechSynthesis.pause();}catch(e){}if(timer){clearInterval(timer);timer=null;}}
function toggle(){if(playing)pause();else play();}
if(btn)btn.addEventListener('click',toggle);
if(audio){audio.addEventListener('ended',function(){setPlaying(false);if(timer){clearInterval(timer);timer=null;}});audio.addEventListener('timeupdate',function(){if(audio.duration&&isFinite(audio.duration)){remaining=Math.max(0,audio.duration-audio.currentTime);syncStatus();}});}
if('mediaSession' in navigator){
  try{
    if(typeof MediaMetadata!=='undefined')navigator.mediaSession.metadata=new MediaMetadata({title:cfg.guideTitle||cfg.siteLabel,artist:'ZUKAN',album:cfg.siteLabel});
    navigator.mediaSession.setActionHandler('play',function(){play();});
    navigator.mediaSession.setActionHandler('pause',function(){pause();});
    navigator.mediaSession.setActionHandler('stop',function(){pause();});
    if(navigator.mediaSession.setActionHandler){navigator.mediaSession.setActionHandler('pause',function(){pause();});}
  }catch(e){}
}
function hav(a,b,c,d){var r=Math.PI/180,x=Math.sin((c-a)*r/2),y=Math.sin((d-b)*r/2),q=x*x+Math.cos(a*r)*Math.cos(c*r)*y*y;return 12742000*Math.asin(Math.min(1,Math.sqrt(q)));}
function bearing(a,b,c,d){var r=Math.PI/180,y1=a*r,x1=b*r,y2=c*r,x2=d*r,dl=x2-x1,dy=Math.log(Math.tan(y2/2+Math.PI/4)/Math.tan(y1/2+Math.PI/4)),br=Math.atan2(dl,dy);return Math.round((((br*180/Math.PI)%360)+360)%360);}
var announced=false;
function beep(){try{var AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;var ctx=new AC(),o=ctx.createOscillator(),g=ctx.createGain();o.type='sine';o.frequency.value=880;g.gain.value=0.08;o.connect(g);g.connect(ctx.destination);o.start();setTimeout(function(){try{o.stop();ctx.close();}catch(e){}},220);}catch(e){}}
if(cfg.nextStopId&&cfg.nextLat!=null&&cfg.nextLng!=null&&navigator.geolocation){
  navigator.geolocation.watchPosition(function(p){var m=Math.round(hav(p.coords.latitude,p.coords.longitude,cfg.nextLat,cfg.nextLng));var deg=bearing(p.coords.latitude,p.coords.longitude,cfg.nextLat,cfg.nextLng);if(chip){chip.textContent=${JSON.stringify(input.lang === "ja" ? "次の止まり木：" : "Next stop: ")} + (cfg.nextStopLabel||${JSON.stringify(input.lang === "ja" ? "次の止まり木" : "next stop")}) + ${JSON.stringify(input.lang === "ja" ? "まで あと約" : " — about ")} + m + 'm';chip.setAttribute('data-walk-direction',String(deg));chip.setAttribute('data-walk-distance-m',String(m));chip.setAttribute('aria-label',chip.textContent+' '+${JSON.stringify(input.lang === "ja" ? "方角" : "bearing")}+' '+deg+'°');}if(m<=25&&!announced){announced=true;beep();if(hint)hint.textContent=${JSON.stringify(input.lang === "ja" ? "止まり木が近づきました。着いたら、前の人の1枚に重ねて撮ります" : "A stop is near. When you arrive, line up with the previous photo.")};if('Notification' in window&&Notification.permission==='granted'){try{new Notification(cfg.siteLabel,{body:${JSON.stringify(input.lang === "ja" ? "止まり木が近づきました" : "A stop is near")}});}catch(e){}}}},function(){},{enableHighAccuracy:true,maximumAge:5000});
}
var vOpen=document.querySelector('[data-walk-voice-open]'),vPanel=document.getElementById('wk-memo-panel'),vStart=document.querySelector('[data-walk-voice-start]'),vStop=document.querySelector('[data-walk-voice-stop]'),vStatus=document.querySelector('[data-walk-voice-status]');
var rec=null,chunks=[],stream=null,startedAt=0;
function voiceMsg(s){if(vStatus)vStatus.textContent=s;}
if(vOpen&&vPanel){vOpen.addEventListener('click',function(e){e.preventDefault();vPanel.hidden=!vPanel.hidden;});}
function stopRec(){if(rec&&rec.state!=='inactive'){try{rec.stop();}catch(e){}}}
function startRec(){if(rec)return;if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||!window.MediaRecorder){voiceMsg(${JSON.stringify(input.lang === "ja" ? "この端末では音声を録れません。" : "Voice recording is not available on this device.")});return;}
  navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false}}).then(function(s){stream=s;chunks=[];rec=new MediaRecorder(s);startedAt=Date.now();rec.ondataavailable=function(e){if(e.data&&e.data.size)chunks.push(e.data);};rec.onstop=function(){var dur=Math.max(1,Math.round((Date.now()-startedAt)/1000));var blob=new Blob(chunks,{type:rec.mimeType||'audio/webm'});if(stream)stream.getTracks().forEach(function(t){t.stop();});stream=null;rec=null;if(vStart)vStart.hidden=false;if(vStop)vStop.hidden=true;if(!blob.size){voiceMsg(${JSON.stringify(input.lang === "ja" ? "録音できませんでした。" : "Nothing was recorded.")});return;}
    var r=new FileReader();r.onload=function(){var data=String(r.result).split(',')[1]||'';var sid='walkmemo-'+Date.now().toString(36);var body={sessionId:sid,userId:'',siteId:cfg.siteId,placeId:cfg.siteId,externalId:sid+'-memo',recordedAt:new Date().toISOString(),mimeType:(blob.type||'audio/webm').split(';')[0],base64Data:data,bytes:blob.size,durationSec:dur,meta:{walkMemo:{v:1,visibility:'private'},clientVadResult:{speechLikely:false,voiceBandRatio:0,confidence:0.2,reason:'explicit_memo'}}};fetch('/api/v1/fieldscan/audio/submit',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(res){return res.json();}).then(function(j){voiceMsg(j&&j.ok?${JSON.stringify(input.lang === "ja" ? "音声メモを非公開で残しました。" : "Voice memo saved as private.")}:${JSON.stringify(input.lang === "ja" ? "保存できませんでした。時間をおいてもう一度お試しください。" : "Could not save. Please try again.")});}).catch(function(){voiceMsg(${JSON.stringify(input.lang === "ja" ? "保存できませんでした。時間をおいてもう一度お試しください。" : "Could not save. Please try again.")});});};r.readAsDataURL(blob);};rec.start();if(vStart)vStart.hidden=true;if(vStop)vStop.hidden=false;voiceMsg(${JSON.stringify(input.lang === "ja" ? "録音中です。終わるときは止めるを押します。" : "Recording. Press stop when finished.")});}).catch(function(){voiceMsg(${JSON.stringify(input.lang === "ja" ? "マイクを使えませんでした。" : "Microphone is not available.")});});}
if(vStart)vStart.addEventListener('click',startRec);if(vStop)vStop.addEventListener('click',stopRec);
syncStatus();
})();`;
}

type AllDb = { prepare(sql: string): { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } } };

const safeAll = async <T>(db: AllDb | null | undefined, sql: string, ...binds: unknown[]): Promise<T[]> => {
  if (!db) return [];
  try { return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[]; } catch { return []; }
};

function isRegisteredPoint(site: MonitoringSite, p: SiteData["points"][number], meta: MonitoringPoint | undefined): boolean {
  if (!p.hasPosition || p.lat == null || p.lng == null) return false;
  if (p.lastShotAt) return true;
  const refs = meta?.referenceObservationIds ?? {};
  return Object.values(refs).some((id) => typeof id === "string" && id.trim() !== "");
}

export async function loadWalkExperienceView(input: {
  db?: AllDb | null;
  site: MonitoringSite;
  data: SiteData;
  photoLoader?: (ids: readonly string[]) => Promise<Map<string, string>>;
  userId?: string | null;
  now?: Date;
  routeSpotNos?: readonly number[];
}): Promise<WalkExperienceView> {
  const { site, data } = input;
  const nowIso = (input.now ?? new Date()).toISOString();
  const routeNos = input.routeSpotNos ?? [30, 29, 37, 31, 40];
  const spotsRaw = await safeAll<{ spot_id: string; spot_no: number; name: string; body: string; lat: number | null; lng: number | null; visibility: string }>(
    input.db,
    `SELECT spot_id, spot_no, name, body, lat, lng, visibility FROM place_guide_spots WHERE place_id = ?1 AND visibility IN ('A', 'B') ORDER BY sort_order ASC, spot_no ASC`,
    site.siteId,
  );
  const photoRows = await safeAll<{ photo_id: string; spot_id: string }>(
    input.db,
    `SELECT p.photo_id, p.spot_id FROM place_guide_spot_photos p JOIN place_guide_spots s ON s.spot_id = p.spot_id WHERE s.place_id = ?1 AND s.visibility IN ('A', 'B') ORDER BY p.sort_order ASC`,
    site.siteId,
  );
  const photosBySpot = new Map<string, string>();
  for (const row of photoRows) {
    if (row.spot_id && !photosBySpot.has(row.spot_id)) photosBySpot.set(row.spot_id, `/media/guide/${encodeURIComponent(row.photo_id)}`);
  }
  const byNo = new Map<number, WalkGuideSpot>();
  for (const row of spotsRaw) {
    if (row.visibility !== "A") continue;
    byNo.set(Number(row.spot_no), {
      spotNo: Number(row.spot_no),
      name: String(row.name ?? ""),
      script: String(row.body ?? ""),
      body: String(row.body ?? ""),
      lat: typeof row.lat === "number" ? row.lat : null,
      lng: typeof row.lng === "number" ? row.lng : null,
      photoUrl: photosBySpot.get(String(row.spot_id)) ?? null,
    });
  }
  const guideSpots = routeNos.map((n) => byNo.get(n)).filter((s): s is WalkGuideSpot => Boolean(s));

  const metaByPoint = new Map(site.points.map((p) => [p.id, p]));
  const registered = data.points.filter((p) => isRegisteredPoint(site, p, metaByPoint.get(p.id)));
  const allVisits = data.visits ?? [];
  const baselineIds: string[] = [];
  for (const p of registered) {
    const refs = metaByPoint.get(p.id)?.referenceObservationIds ?? {};
    const configured = Object.values(refs).find((id) => typeof id === "string" && id.trim() !== "");
    if (configured) baselineIds.push(configured);
    const visits = allVisits.filter((v) => v.pointId === p.id).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
    if (!configured && visits[0]) baselineIds.push(visits[0].observationId);
  }
  const visitPhotoIds = allVisits.map((v) => v.observationId).filter((id) => typeof id === "string" && id.trim() !== "");
  const photoMap = (baselineIds.length || visitPhotoIds.length) && input.photoLoader
    ? await input.photoLoader([...new Set([...baselineIds, ...visitPhotoIds])]).catch(() => new Map<string, string>())
    : new Map<string, string>();

  const stops: WalkStop[] = registered.map((p) => {
    const meta = metaByPoint.get(p.id);
    const refs = meta?.referenceObservationIds ?? {};
    const configured = Object.values(refs).find((id) => typeof id === "string" && id.trim() !== "");
    const visitsAsc = allVisits.filter((v) => v.pointId === p.id).sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
    const baseVisit = configured ? visitsAsc.find((v) => v.observationId === configured) : visitsAsc[0];
    const baseId = configured ?? baseVisit?.observationId ?? null;
    const latest = visitsAsc[visitsAsc.length - 1];
    return {
      id: p.id,
      label: p.label,
      lat: p.lat,
      lng: p.lng,
      baselineObservationId: baseId,
      baselinePhotoUrl: (baseId ? photoMap.get(baseId) ?? null : null) ?? baseVisit?.photoUrl ?? null,
      baselineObservedAt: baseVisit?.observedAt ?? null,
      baselineAuthorName: null,
      todayPhotoUrl: (latest ? photoMap.get(latest.observationId) ?? null : null) ?? latest?.photoUrl ?? null,
      todayObservedAt: latest?.observedAt ?? null,
    };
  });

  const quietRowsRaw = await safeAll<{ observation_id: string; observed_at: string; taxon_label: string | null; public_area_label: string | null }>(
    input.db,
    `SELECT r.observation_id, r.observed_at, r.taxon_label, r.public_area_label ${SAFE_PUBLIC_FROM} AND r.public_area_label = ?1 ORDER BY r.observed_at DESC LIMIT 20`,
    site.label,
  );
  const quietIds = quietRowsRaw.map((r) => String(r.observation_id));
  const titleRows = quietIds.length
    ? await safeAll<{ observation_id: string; custom_title: string | null; signboard_title: string | null }>(
        input.db,
        `SELECT observation_id, custom_title, signboard_title FROM record_title_index WHERE observation_id IN (${quietIds.map(() => "?").join(", ")})`,
        ...quietIds,
      )
    : [];
  const titleById = new Map<string, string>();
  for (const row of titleRows) {
    const title = (row.custom_title ?? row.signboard_title ?? "").trim();
    if (row.observation_id && title) titleById.set(String(row.observation_id), title);
  }
  const quietPhotos = quietIds.length && input.photoLoader
    ? await input.photoLoader(quietIds).catch(() => new Map<string, string>())
    : new Map<string, string>();
  const quietRecords: WalkRecordRow[] = quietRowsRaw.slice(0, 4).map((r) => ({
    title: titleById.get(String(r.observation_id)) ?? String(r.taxon_label ?? "").trim() ?? "",
    placeName: r.public_area_label ?? site.label,
    observedAt: String(r.observed_at ?? ""),
    photoUrl: quietPhotos.get(String(r.observation_id)) ?? null,
  })).filter((r) => r.title !== "");

  const audioRows = input.userId
    ? await safeAll<{ segment_id: string; recorded_at: string; duration_sec: number | null; meta_json?: string | null }>(
        input.db,
        `SELECT segment_id, recorded_at, duration_sec, meta_json FROM fieldscan_audio_segments WHERE user_id = ?1 AND place_id = ?2 AND privacy_status = 'clean' AND COALESCE(voice_flag, 0) = 0 AND storage_key IS NOT NULL ORDER BY recorded_at DESC LIMIT 1`,
        input.userId,
        site.siteId,
      )
    : [];
  let audioMemo: WalkAudioMemo | null = null;
  if (audioRows[0]) {
    let placeLabel: string | null = null;
    try {
      const meta = JSON.parse(audioRows[0].meta_json ?? "{}") as { placeLabel?: unknown; place_label?: unknown };
      if (typeof meta.placeLabel === "string") placeLabel = meta.placeLabel;
      else if (typeof meta.place_label === "string") placeLabel = meta.place_label;
    } catch { /* ignore malformed meta */ }
    audioMemo = { placeLabel, durationSec: Number(audioRows[0].duration_sec ?? 0), recordedAt: String(audioRows[0].recorded_at ?? "") };
  }

  const afterSpot = guideSpots.find((s) => s.spotNo === 29) ?? guideSpots[1] ?? guideSpots[0] ?? null;
  const latestVisit = allVisits.slice().sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0] ?? null;
  const photoRow: WalkRecordRow | null = afterSpot
    ? {
        title: afterSpot.name,
        placeName: site.label,
        observedAt: latestVisit?.observedAt ?? nowIso,
        photoUrl: afterSpot.photoUrl ?? latestVisit?.photoUrl ?? null,
      }
    : latestVisit
      ? {
          title: String(latestVisit.note ?? latestVisit.pointId),
          placeName: site.label,
          observedAt: latestVisit.observedAt,
          photoUrl: latestVisit.photoUrl ?? null,
        }
      : null;
  const after: WalkAfterView = {
    dateIso: nowIso.slice(0, 10),
    stop: stops[0] ?? null,
    photoRow,
    audioMemo,
    prevAuthorName: stops[0]?.baselineAuthorName ?? null,
  };

  return {
    guideSpots,
    stops,
    nextDistanceM: null,
    remainingSec: null,
    progress: 0.38,
    audioUrl: null,
    quietRecords,
    after,
  };
}
