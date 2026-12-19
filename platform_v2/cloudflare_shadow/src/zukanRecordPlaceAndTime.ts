import { normalizePlaceSearchText } from "../../src/services/placeDomain";
import { countPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const ALLOWED_PLACE_KINDS = new Set([
  "park",
  "wetland",
  "forest",
  "river",
  "coast",
  "other_named_area",
]);

const DEFAULT_NEW_PLACE_KIND = "other_named_area";
const NEW_PLACE_KIND_LABELS = {
  park: { ja: "公園", en: "Park" },
  wetland: { ja: "湿地", en: "Wetland" },
  forest: { ja: "森・林", en: "Forest" },
  river: { ja: "川", en: "River" },
  coast: { ja: "海辺", en: "Coast" },
  other_named_area: { ja: "その他", en: "Other" },
};

type D1PlaceDb = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const ZUKAN_RECORD_PLACE_TIME_STYLES = `
  .zt-place-time-card{display:grid;gap:12px;margin:0 0 12px;padding:16px;border:1px solid var(--line);border-radius:16px;background:#fff;min-width:0}
  .zt-place-time-card h2{margin:0;font-size:17px;font-weight:700}
  .zt-place-search-row{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
  .zt-place-search-row input{flex:1;min-width:160px;min-height:44px;padding:8px 10px;border:1px solid var(--line);border-radius:14px;background:#fff;color:var(--ink);font:inherit}
  .zt-place-btn{min-height:48px;padding:8px 16px;border-radius:14px;border:1.5px solid var(--teal);background:#fff;color:var(--teal);font:inherit;font-size:15px;font-weight:700;cursor:pointer}
  .zt-place-btn.is-primary{background:var(--teal);color:#fff}
  .zt-place-kind-chip[aria-pressed="true"]{background:var(--teal);color:#fff;text-decoration:underline}
  .zt-place-kind-chip:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
  .zt-nearby-list{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .zt-nearby-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 0;border:0;border-bottom:1px solid var(--line);background:transparent;min-width:0}
  .zt-nearby-item button{min-height:44px;padding:6px 12px;border-radius:14px;border:1.5px solid var(--teal);background:#fff;color:var(--teal);font:inherit;font-size:14px;font-weight:700;cursor:pointer;white-space:nowrap}
  .zt-nearby-item.is-auto{background:var(--mint);border-radius:10px;padding:8px 10px}
  .zt-nearby-item.is-auto button{background:var(--teal);color:#fff}
  .zt-new-place-box{display:grid;gap:8px;padding-top:8px;border-top:1px dashed var(--line)}
  .zt-datetime-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .zt-datetime-row input{min-height:48px;padding:8px 12px;border:1px solid var(--line);border-radius:14px;background:#fff;color:var(--ink);font:inherit}
  @media (prefers-reduced-motion:reduce){
    .zt-place-time-card,.zt-place-time-card *{transition:none!important;animation:none!important}
  }
`;

export function renderRecordPlaceAndTimeHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  initialPlaceId: string;
  initialPlaceName?: string | null;
  defaultObservedAtLocal: string;
}): string {
  const isEn = options.lang === "en";
  return `<section class="zt-place-time-card" data-record-place-time="c4-c5-c6">
    <h2>${isEn ? "Place & Date/Time" : "場所と日時"}</h2>
    <input type="hidden" name="placeId" id="record-place-id" value="${escapeHtml(options.initialPlaceId)}" data-place-name="${escapeHtml(options.initialPlaceName || "")}" data-auto-selected="${options.initialPlaceId ? "1" : "0"}">
    <p id="record-selected-place-label" class="zt-voice-status" data-record-selected-place>${
      options.initialPlaceId
        ? `${isEn ? "Selected place" : "選んだ場所"}: ${escapeHtml(options.initialPlaceName || options.initialPlaceId)}`
        : isEn
          ? "No place selected yet."
          : "まだ場所を選んでいません。"
    }</p>
    <p class="zt-voice-status" data-record-place-chain-note style="margin:0">${isEn ? "Photo location suggests the place candidates first. Change it only when it is different. Detailed coordinates stay with ZUKAN and only the place name is public." : "写真の位置から、候補を先に選んであります。違うときだけ変えてください。場所は名前で選びます。くわしい位置はZUKANが保管し、公開は場所の名前までです。"}</p>
    <div class="zt-place-search-row">
      <input type="search" id="record-place-query" placeholder="${isEn ? "Search park or area" : "公園や場所の名前で探す"}" aria-label="${isEn ? "Search place" : "場所を探す"}">
      <button type="button" id="record-find-nearby-places" class="zt-place-btn">${isEn ? "Nearby places" : "近くの場所を探す"}</button>
    </div>
    <ul id="record-nearby-places-list" class="zt-nearby-list" aria-live="polite"></ul>
    <details class="zt-new-place-box">
      <summary>${isEn ? "Create a new place" : "新しい場所をつくる"}</summary>
      <div class="zt-place-search-row">
        <input type="text" id="record-new-place-name" maxlength="80" placeholder="${isEn ? "Place name (e.g. Back pond)" : "場所の名前（例: 裏庭の池）"}" aria-label="${isEn ? "New place name" : "新しい場所の名前"}">
        <input type="text" id="record-new-place-locality" maxlength="80" placeholder="${isEn ? "Area / City (optional)" : "地域（任意）"}" aria-label="${isEn ? "Locality" : "地域"}">
      </div>
      <div class="zt-place-search-row" role="group" aria-label="${isEn ? "Place type" : "場所の種類"}">
        ${Object.entries(NEW_PLACE_KIND_LABELS).map(([kind, label]) =>
          `<button type="button" class="zt-place-btn zt-place-kind-chip" data-place-kind="${kind}" aria-pressed="${kind === DEFAULT_NEW_PLACE_KIND}">${isEn ? label.en : label.ja}</button>`
        ).join("\n        ")}
      </div>
      <div class="zt-place-search-row">
        <button type="button" id="record-create-place-btn" class="zt-place-btn is-primary">${isEn ? "Save place" : "この場所を登録"}</button>
      </div>
    </details>
    <div class="zt-datetime-row">
      <label class="cf-record-field" style="margin:0;flex:1;min-width:200px">
        <span>${isEn ? "Observed date & time" : "観察した日時"}</span>
        <input type="datetime-local" name="observedAtLocal" id="record-observed-at" value="${escapeHtml(options.defaultObservedAtLocal)}">
      </label>
      <button type="button" id="record-observed-at-now" class="zt-place-btn">${isEn ? "Set to now" : "いまの時刻にする"}</button>
    </div>
    <p class="zt-voice-status" style="margin:0">${isEn ? "If you change the date and time, this record moves to that date's group." : "日時を直すと、その日付の記録の束に並び直されます。"}</p>
  </section>`;
}

export const ZUKAN_RECORD_PLACE_TIME_SCRIPT = `
  (() => {
    const placeIdInput = document.getElementById("record-place-id");
    const placeLabel = document.getElementById("record-selected-place-label");
    const placeQuery = document.getElementById("record-place-query");
    const nearbyBtn = document.getElementById("record-find-nearby-places");
    const nearbyList = document.getElementById("record-nearby-places-list");
    const newPlaceName = document.getElementById("record-new-place-name");
    const newPlaceLocality = document.getElementById("record-new-place-locality");
    const placeKindChips = document.querySelectorAll(".zt-place-kind-chip");
    const defaultPlaceKind = ${JSON.stringify(DEFAULT_NEW_PLACE_KIND)};
    let placeKind = defaultPlaceKind;
    const createPlaceBtn = document.getElementById("record-create-place-btn");
    const observedAtInput = document.getElementById("record-observed-at");
    const observedAtNowBtn = document.getElementById("record-observed-at-now");

    function selectPlaceKind(kind) {
      placeKind = kind;
      for (const chip of placeKindChips) {
        chip.setAttribute("aria-pressed", String(chip.dataset.placeKind === kind));
      }
    }

    for (const chip of placeKindChips) {
      chip.addEventListener("click", () => selectPlaceKind(chip.dataset.placeKind));
    }

    function selectPlace(id, name, auto) {
      if (placeIdInput) {
        placeIdInput.value = id;
        if (placeIdInput.dataset) {
          placeIdInput.dataset.name = name;
          placeIdInput.dataset.autoSelected = auto ? "1" : "0";
        }
      }
      if (placeLabel) placeLabel.textContent = "選んだ場所: " + name;
    }

    async function loadNearbyPlaces(options) {
      if (!nearbyList) return;
      const auto = Boolean(options && options.auto);
      const latInput = document.querySelector('input[name="latitude"]');
      const lngInput = document.querySelector('input[name="longitude"]');
      const params = new URLSearchParams();
      if (placeQuery && placeQuery.value.trim()) params.set("q", placeQuery.value.trim());
      if (latInput && latInput.value.trim()) params.set("lat", latInput.value.trim());
      if (lngInput && lngInput.value.trim()) params.set("lng", lngInput.value.trim());
      nearbyList.textContent = "";
      const resp = await fetch("/api/v1/record/places/nearby?" + params.toString());
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !Array.isArray(data.places) || data.places.length === 0) {
        if (auto) return;
        const li = document.createElement("li");
        li.className = "zt-nearby-item";
        li.textContent = "近くの場所が見つかりませんでした。";
        nearbyList.appendChild(li);
        return;
      }
      const list = data.places.slice(0, auto ? 3 : data.places.length);
      if (auto && !(placeIdInput && placeIdInput.value) && list[0]) selectPlace(list[0].placeId, list[0].name, true);
      for (const p of list) {
        const li = document.createElement("li");
        const selected = Boolean(placeIdInput && placeIdInput.value === p.placeId);
        li.className = "zt-nearby-item" + (auto && selected ? " is-auto" : "");
        const span = document.createElement("span");
        span.textContent =
          (p.localityLabel ? p.name + "（" + p.localityLabel + "）" : p.name) +
          (typeof p.distanceKm === "number" || typeof p.recordCount === "number" ? "（" + (typeof p.distanceKm === "number" ? "現在地から " + p.distanceKm + "km" : "") + (typeof p.distanceKm === "number" && typeof p.recordCount === "number" ? " ・ " : "") + (typeof p.recordCount === "number" ? "記録 " + p.recordCount + "件" : "") + "）" : "");
        const pick = document.createElement("button");
        pick.type = "button";
        pick.textContent = selected && auto ? "選んであります" : "ここを選ぶ";
        pick.setAttribute("aria-pressed", selected ? "true" : "false");
        pick.addEventListener("click", () => selectPlace(p.placeId, p.name, false));
        li.appendChild(span);
        li.appendChild(pick);
        nearbyList.appendChild(li);
      }
    }

    if (nearbyBtn && nearbyList) {
      nearbyBtn.addEventListener("click", () => { void loadNearbyPlaces({ auto: false }); });
    }
    let autoNearbyKey = "";
    async function autoPickNearbyPlace() {
      const latInput = document.querySelector('input[name="latitude"]');
      const lngInput = document.querySelector('input[name="longitude"]');
      if (!latInput || !lngInput) return;
      const lat = latInput.value.trim(), lng = lngInput.value.trim();
      if (!lat || !lng) return;
      if (placeIdInput && placeIdInput.value && placeIdInput.dataset && placeIdInput.dataset.autoSelected !== "1") return;
      const key = lat + "," + lng;
      if (key === autoNearbyKey) return;
      autoNearbyKey = key;
      await loadNearbyPlaces({ auto: true });
    }
    document.addEventListener("change", (event) => {
      const target = event.target;
      if (!target || !target.name) return;
      if (target.name === "latitude" || target.name === "longitude") void autoPickNearbyPlace();
    });
    document.addEventListener("zt-prevloc-apply", () => { window.setTimeout(() => { void autoPickNearbyPlace(); }, 0); });

    if (createPlaceBtn && newPlaceName) {
      createPlaceBtn.addEventListener("click", async () => {
        const name = newPlaceName.value.trim();
        if (!name) return;
        const resp = await fetch("/api/v1/record/places", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            localityLabel: newPlaceLocality ? newPlaceLocality.value.trim() : "",
            placeKind
          })
        });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data && data.place) {
          selectPlace(data.place.placeId, data.place.name);
          newPlaceName.value = "";
          if (newPlaceLocality) newPlaceLocality.value = "";
          selectPlaceKind(defaultPlaceKind);
        }
      });
    }

    if (observedAtNowBtn && observedAtInput) {
      observedAtNowBtn.addEventListener("click", () => {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        observedAtInput.value =
          now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) +
          "T" + pad(now.getHours()) + ":" + pad(now.getMinutes());
      });
    }
  })();
`;

export async function handleSearchNearbyRecordPlaces(url: URL, db: D1PlaceDb): Promise<Response> {
  const latRaw = url.searchParams.get("lat");
  const lngRaw = url.searchParams.get("lng");
  const q = (url.searchParams.get("q") ?? "").trim();

  let lat: number | null = null;
  let lng: number | null = null;
  if (latRaw !== null && latRaw !== "" || lngRaw !== null && lngRaw !== "") {
    lat = Number(latRaw);
    lng = Number(lngRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return jsonResponse({ ok: false, error: "invalid_coordinates" }, 400);
    }
  }

  const normalized = normalizePlaceSearchText(q);
  const likePattern = normalized ? `%${normalized}%` : "%";
  const rows = await db
    .prepare(
      `SELECT
        p.place_id,
        p.canonical_name,
        p.locality_label,
        p.place_kind,
        b.bbox_west,
        b.bbox_east,
        b.bbox_south,
        b.bbox_north
       FROM places p
       LEFT JOIN place_boundaries b
         ON b.place_id = p.place_id
        AND b.is_primary = 1
        AND b.valid_to IS NULL
        AND b.superseded_by_boundary_id IS NULL
       WHERE p.superseded_by_place_id IS NULL
         AND p.public_profile_status != 'private'
         AND (? = '%' OR p.canonical_name_normalized LIKE ?)
       LIMIT 30`
    )
    .bind(likePattern, likePattern)
    .all<{
      place_id: string;
      canonical_name: string;
      locality_label: string | null;
      place_kind: string;
      bbox_west: number | null;
      bbox_east: number | null;
      bbox_south: number | null;
      bbox_north: number | null;
    }>();

  const list = (rows.results ?? []).map((row) => {
    let distanceKm: number | undefined;
    let centerLat: number | undefined;
    let centerLng: number | undefined;
    if (row.bbox_west !== null && row.bbox_east !== null && row.bbox_south !== null && row.bbox_north !== null) {
      centerLat = (row.bbox_south + row.bbox_north) / 2;
      centerLng = (row.bbox_west + row.bbox_east) / 2;
      if (lat !== null && lng !== null) {
        distanceKm = Math.round(haversineKm(lat, lng, centerLat, centerLng) * 10) / 10;
      }
    }
    return {
      placeId: row.place_id,
      name: row.canonical_name,
      localityLabel: row.locality_label,
      placeKind: row.place_kind,
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      ...(centerLat !== undefined && centerLng !== undefined ? { centerLat, centerLng } : {}),
    };
  });

  if (lat !== null && lng !== null) {
    list.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
  }

  // The place page's record set (public snapshot rows scoped to the place geometry +
  // confirmed memberships, minus excluded memberships, deduped per visit) is already
  // loaded per place by countPlacePublicRecordsAndPhotos. Reuse it and count only the
  // candidates that are actually returned, so the row shows the same number as the
  // place page. Its incomplete handling is the place page's own: the loaded size is
  // reported as-is instead of being forced to 0.
  const candidates = list.slice(0, 10);
  const countDb = db as unknown as Parameters<typeof countPlacePublicRecordsAndPhotos>[0];
  const places = await Promise.all(
    candidates.map(async (place) => {
      const counts = await countPlacePublicRecordsAndPhotos(countDb, place.placeId);
      return { ...place, recordCount: counts.records };
    })
  );

  return jsonResponse({ ok: true, places }, 200);
}

export async function handleCreateRecordPlace(
  request: Request,
  userId: string,
  db: D1PlaceDb
): Promise<Response> {
  const payload = await request.json().catch(() => null) as {
    name?: unknown;
    localityLabel?: unknown;
    placeKind?: unknown;
  } | null;

  const name = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (name.length < 1 || name.length > 80) {
    return jsonResponse({ ok: false, error: "invalid_place_name" }, 400);
  }
  const localityLabel =
    typeof payload?.localityLabel === "string" && payload.localityLabel.trim()
      ? payload.localityLabel.trim().slice(0, 80)
      : null;
  const placeKind =
    typeof payload?.placeKind === "string" && ALLOWED_PLACE_KINDS.has(payload.placeKind)
      ? payload.placeKind
      : "other_named_area";

  const placeId = `place_user_${crypto.randomUUID()}`;
  const normalized = normalizePlaceSearchText(name);
  const metadataJson = JSON.stringify({ createdBy: userId });

  await db
    .prepare(
      `INSERT INTO places (
        place_id,
        canonical_name,
        canonical_name_normalized,
        locality_label,
        place_kind,
        verification_status,
        public_profile_status,
        official_status,
        metadata_json
      ) VALUES (?, ?, ?, ?, ?, 'unverified', 'private', 'unofficial', ?)`
    )
    .bind(placeId, name, normalized, localityLabel, placeKind, metadataJson)
    .run();

  return jsonResponse(
    {
      ok: true,
      place: {
        placeId,
        name,
        localityLabel,
        placeKind,
      },
    },
    201
  );
}
