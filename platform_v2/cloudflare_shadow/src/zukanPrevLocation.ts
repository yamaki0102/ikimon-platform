type PrevLocationDb = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
};

type PrevLocationRow = {
  observation_id: string;
  observed_at: string;
  exact_lat: number;
  exact_lng: number;
  area_label: string | null;
  linked_place_id: string | null;
  place_name: string | null;
};

export type PrevLocation = {
  placeId: string | null;
  name: string;
  lat: number;
  lng: number;
  recordedAt: string;
  sameAsPrevCount: number;
};

const SAME_PLACE_RADIUS_M = 150;
const FALLBACK_NAME = "前回の記録の場所";

function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function validCoord(lat: unknown, lng: unknown): boolean {
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function sameSpot(a: PrevLocationRow, b: PrevLocationRow): boolean {
  if (a.place_name && b.place_name) return a.linked_place_id === b.linked_place_id;
  if (a.place_name || b.place_name) return false;
  return distanceM(a.exact_lat, a.exact_lng, b.exact_lat, b.exact_lng) <= SAME_PLACE_RADIUS_M;
}

export async function findPrevLocation(db: PrevLocationDb, userId: string): Promise<PrevLocation | null> {
  const rows = (await db
    .prepare(
      `SELECT o.observation_id, o.observed_at, o.exact_lat, o.exact_lng, o.public_area_label AS area_label,
              p.place_id AS linked_place_id, p.canonical_name AS place_name
         FROM observations o
         LEFT JOIN places p
           ON p.place_id = (
                SELECT w.place_id FROM observation_write_idempotency w
                 WHERE w.visit_id = o.observation_id AND w.user_id = o.owner_user_id
                 ORDER BY w.last_seen_at DESC LIMIT 1
              )
          AND p.superseded_by_place_id IS NULL
          AND p.public_profile_status != 'private'
        WHERE o.owner_user_id = ?
          AND o.emergency_hidden = 0
          AND o.exact_lat IS NOT NULL
          AND o.exact_lng IS NOT NULL
        ORDER BY o.observed_at DESC, o.observation_id DESC
        LIMIT 5`
    )
    .bind(userId)
    .all<PrevLocationRow>()).results ?? [];
  const located = rows.filter((row) => validCoord(row.exact_lat, row.exact_lng));
  const latest = located[0];
  if (!latest) return null;
  let sameAsPrevCount = 1;
  for (const row of located.slice(1)) {
    if (!sameSpot(latest, row)) break;
    sameAsPrevCount += 1;
  }
  return {
    placeId: latest.place_name ? latest.linked_place_id : null,
    name: (latest.place_name || latest.area_label || "").trim() || FALLBACK_NAME,
    lat: latest.exact_lat,
    lng: latest.exact_lng,
    recordedAt: latest.observed_at,
    sameAsPrevCount,
  };
}

export async function handlePrevLocation(userId: string, db: PrevLocationDb): Promise<Response> {
  const prev = await findPrevLocation(db, userId);
  return new Response(JSON.stringify({ ok: true, prev }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export const ZUKAN_PREV_LOCATION_STYLES = `
  .zt-pl{display:inline-block;max-width:100%;min-width:0}
  .zt-pl:has(> .zt-pl-card:not([hidden])){flex:1 1 100%}
  .zt-pl[hidden],.zt-pl [hidden]{display:none!important}
  .zt-pl-open{min-height:44px;padding:8px 16px;border:1.5px solid var(--teal,#143F2E);border-radius:14px;background:#fff;color:var(--teal,#143F2E);font:inherit;font-size:15px;font-weight:700;cursor:pointer}
  .zt-pl-card{display:grid;gap:8px;margin-top:8px;padding:14px;border:1px solid var(--line,#d8ddd5);border-radius:16px;background:#fff;color:var(--ink,#17211B);min-width:0}
  .zt-pl-name{margin:0;font-size:17px;font-weight:700;overflow-wrap:anywhere}
  .zt-pl-meta{margin:0;font-size:14px;color:#55615A}
  .zt-pl-warn{margin:0;font-size:14px;font-weight:700;color:#b42318}
  .zt-pl-row{display:flex;flex-wrap:wrap;gap:8px}
  .zt-pl-row button{min-height:44px;padding:8px 16px;border-radius:14px;border:1.5px solid var(--teal,#143F2E);background:#fff;color:var(--teal,#143F2E);font:inherit;font-size:15px;font-weight:700;cursor:pointer}
  .zt-pl-row button.is-primary{background:var(--teal,#143F2E);color:#fff}
`;

type PrevLocationCopy = {
  lang: "ja" | "en";
  openPrev: string;
  openUsual: string;
  cardAria: string;
  apply: string;
  cancel: string;
  timePrefix: string;
  timeUnknown: string;
  distPrefix: string;
  distSuffix: string;
  farWarn: string;
  fallbackName: string;
};

const PREV_LOCATION_COPY: Record<"ja" | "en", PrevLocationCopy> = {
  ja: {
    lang: "ja",
    openPrev: "前回の場所を使う",
    openUsual: "いつもの場所を使う",
    cardAria: "前回の場所の確認",
    apply: "この場所にする",
    cancel: "やめる",
    timePrefix: "前回の記録：",
    timeUnknown: "日時不明",
    distPrefix: "いまの位置から約",
    distSuffix: "",
    farWarn: "いまの位置から10km以上離れています。この場所で合っているか確かめてください。",
    fallbackName: FALLBACK_NAME,
  },
  en: {
    lang: "en",
    openPrev: "Use previous location",
    openUsual: "Use usual location",
    cardAria: "Confirm previous location",
    apply: "Use this location",
    cancel: "Cancel",
    timePrefix: "Previous record: ",
    timeUnknown: "Unknown date/time",
    distPrefix: "About ",
    distSuffix: " from your current location",
    farWarn: "This is more than 10km from your current location. Please check if this is the right place.",
    fallbackName: "Previous record location",
  },
};

export function renderPrevLocationSlotHtml(options: { surface: string; lang?: string; latSelector?: string; lngSelector?: string; openPrev?: string; openUsual?: string; apply?: string; cancel?: string }): string {
  const copy = options.lang && options.lang !== "ja" ? PREV_LOCATION_COPY.en : PREV_LOCATION_COPY.ja;
  const openPrev = options.openPrev ?? copy.openPrev;
  const openUsual = options.openUsual ?? copy.openUsual;
  const applyLabel = options.apply ?? copy.apply;
  const cancelLabel = options.cancel ?? copy.cancel;
  const attr = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  return `<span class="zt-pl" data-zt-prev-loc="${attr(options.surface)}" data-lang="${copy.lang}" data-lat-selector="${attr(options.latSelector ?? "")}" data-lng-selector="${attr(options.lngSelector ?? "")}" data-label-prev="${attr(openPrev)}" data-label-usual="${attr(openUsual)}" data-label-time-prefix="${attr(copy.timePrefix)}" data-label-time-unknown="${attr(copy.timeUnknown)}" data-label-dist-prefix="${attr(copy.distPrefix)}" data-label-dist-suffix="${attr(copy.distSuffix)}" data-label-far-warn="${attr(copy.farWarn)}" data-label-fallback-name="${attr(copy.fallbackName)}" hidden>
    <button type="button" class="zt-pl-open" data-zt-pl-open aria-expanded="false">${attr(openPrev)}</button>
    <div class="zt-pl-card" data-zt-pl-card role="group" aria-label="${attr(copy.cardAria)}" hidden>
      <p class="zt-pl-name" data-zt-pl-name></p>
      <p class="zt-pl-meta" data-zt-pl-time></p>
      <p class="zt-pl-meta" data-zt-pl-dist hidden></p>
      <p class="zt-pl-warn" data-zt-pl-warn hidden></p>
      <div class="zt-pl-row"><button type="button" class="is-primary" data-zt-pl-apply>${attr(applyLabel)}</button><button type="button" data-zt-pl-cancel>${attr(cancelLabel)}</button></div>
    </div>
  </span>`;
}

export const ZUKAN_PREV_LOCATION_SCRIPT = `
  (() => {
    if (window.__ztPrevLoc) { window.__ztPrevLoc(); return; }
    let pending = null;
    const load = () => pending || (pending = fetch("/api/v1/record/prev-location", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null)).then((d) => (d && d.ok && d.prev ? d.prev : null)).catch(() => null));
    const km = (aLat, aLng, bLat, bLng) => {
      const rad = Math.PI / 180, dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };
    const EN_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const fmtTime = (iso, lang) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const hh = String(d.getHours()).padStart(2, "0"), mm = String(d.getMinutes()).padStart(2, "0");
      if (lang && lang !== "ja") return EN_MON[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear() + " " + hh + ":" + mm;
      return d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hh + ":" + mm;
    };
    const readCurrent = async (slot) => {
      const latEl = slot.dataset.latSelector ? document.querySelector(slot.dataset.latSelector) : null;
      const lngEl = slot.dataset.lngSelector ? document.querySelector(slot.dataset.lngSelector) : null;
      const lat = latEl ? Number(latEl.value) : NaN, lng = lngEl ? Number(lngEl.value) : NaN;
      if (latEl && lngEl && String(latEl.value).trim() && String(lngEl.value).trim() && Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      if (!navigator.geolocation || !navigator.permissions) return null;
      try {
        const st = await navigator.permissions.query({ name: "geolocation" });
        if (st.state !== "granted") return null;
      } catch (e) { return null; }
      return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve(null), { timeout: 3000, maximumAge: 600000 }));
    };
    const mount = async (slot) => {
      if (slot.dataset.ztPlMounted) return;
      slot.dataset.ztPlMounted = "1";
      const prev = await load();
      if (!prev) return;
      const ds = slot.dataset;
      const lang = ds.lang || "ja";
      const displayName = (lang !== "ja" && prev.name === "前回の記録の場所" && ds.labelFallbackName) ? ds.labelFallbackName : prev.name;
      const open = slot.querySelector("[data-zt-pl-open]"), card = slot.querySelector("[data-zt-pl-card]");
      open.textContent = prev.sameAsPrevCount >= 2 ? (ds.labelUsual || "いつもの場所を使う") : (ds.labelPrev || "前回の場所を使う");
      slot.hidden = false;
      slot.querySelector("[data-zt-pl-cancel]").addEventListener("click", () => { card.hidden = true; open.setAttribute("aria-expanded", "false"); open.focus(); });
      open.addEventListener("click", async () => {
        slot.querySelector("[data-zt-pl-name]").textContent = displayName;
        const t = fmtTime(prev.recordedAt, lang);
        slot.querySelector("[data-zt-pl-time]").textContent = (ds.labelTimePrefix || "前回の記録：") + (t || ds.labelTimeUnknown || "日時不明");
        const distEl = slot.querySelector("[data-zt-pl-dist]"), warnEl = slot.querySelector("[data-zt-pl-warn]");
        distEl.hidden = true; warnEl.hidden = true;
        card.hidden = false;
        open.setAttribute("aria-expanded", "true");
        const cur = await readCurrent(slot);
        if (cur) {
          const d = km(cur.lat, cur.lng, prev.lat, prev.lng);
          const distText = d < 1 ? Math.max(1, Math.round(d * 1000)) + "m" : d.toFixed(1) + "km";
          distEl.textContent = (ds.labelDistPrefix || "いまの位置から約") + distText + (ds.labelDistSuffix || "");
          distEl.hidden = false;
          if (d >= 10) { warnEl.textContent = ds.labelFarWarn || "いまの位置から10km以上離れています。この場所で合っているか確かめてください。"; warnEl.hidden = false; }
        }
      });
      slot.querySelector("[data-zt-pl-apply]").addEventListener("click", () => {
        card.hidden = true;
        open.setAttribute("aria-expanded", "false");
        slot.dispatchEvent(new CustomEvent("zt-prevloc-apply", { bubbles: true, detail: displayName === prev.name ? prev : Object.assign({}, prev, { name: displayName }) }));
      });
    };
    const run = () => document.querySelectorAll("[data-zt-prev-loc]").forEach((s) => { void mount(s); });
    window.__ztPrevLoc = run;
    run();
  })();
`;
