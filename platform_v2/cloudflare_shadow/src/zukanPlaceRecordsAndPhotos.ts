import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { loadPlaceAtlasRecordSet, type PlaceAtlasD1Database } from "./placeAtlasProfileNative";
import { dedupePlaceAtlasRecords } from "../../src/services/placeAtlasContract";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type PlaceRecordItem = {
  observationId: string;
  taxonName: string;
  observedAt: string | null;
  photoAssetId: string | null;
  photoUrl?: string | null;
};

export type PlacePhotoItem = {
  observationId: string;
  assetId: string;
  taxonName: string;
  photoUrl?: string | null;
};

type ObsDbLike = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
};

const MAX_PAGE_SIZE = 500;

export type PlaceRecordCounts = { records: number; photos: number; complete: boolean };

type PlaceListSet = {
  records: PlaceRecordItem[];
  photos: PlacePhotoItem[];
  complete: boolean;
};

async function loadPlaceListSet(db: ObsDbLike, placeId: string): Promise<PlaceListSet | null> {
  const set = await loadPlaceAtlasRecordSet(db as unknown as PlaceAtlasD1Database, placeId);
  if (!set) return null;
  const records: PlaceRecordItem[] = [];
  const photos: PlacePhotoItem[] = [];
  for (const record of dedupePlaceAtlasRecords(set.records)) {
    const observationPrefix = "/observations/";
    const observationId =
      record.href && record.href.startsWith(observationPrefix)
        ? decodeURIComponent(record.href.slice(observationPrefix.length))
        : record.recordId;
    const taxonName = (record.displayName ?? "").trim() || "観察記録";
    records.push({
      observationId,
      taxonName,
      observedAt: record.observedAt,
      photoAssetId: null,
      photoUrl: record.mediaUrl ?? null,
    });
    if (record.mediaUrl) {
      photos.push({ observationId, assetId: "", taxonName, photoUrl: record.mediaUrl });
    }
  }
  return { records, photos, complete: set.complete };
}

export async function countPlacePublicRecordsAndPhotos(
  db: ObsDbLike,
  placeId: string
): Promise<PlaceRecordCounts> {
  const set = await loadPlaceListSet(db, placeId);
  return set
    ? { records: set.records.length, photos: set.photos.length, complete: set.complete }
    : { records: 0, photos: 0, complete: false };
}

export async function loadPlacePublicRecordsAndPhotos(
  db: ObsDbLike,
  placeId: string,
  options: { offset?: number; limit?: number; kind?: "records" | "photos" } = {}
): Promise<{ records: PlaceRecordItem[]; photos: PlacePhotoItem[]; counts: PlaceRecordCounts }> {
  const offset = Math.max(0, Math.trunc(options.offset ?? 0) || 0);
  const limit = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(options.limit ?? MAX_PAGE_SIZE) || MAX_PAGE_SIZE));
  const set = await loadPlaceListSet(db, placeId);
  if (!set) return { records: [], photos: [], counts: { records: 0, photos: 0, complete: false } };
  return {
    records: options.kind === "photos" ? [] : set.records.slice(offset, offset + limit),
    photos: options.kind === "records" ? [] : set.photos.slice(offset, offset + limit),
    counts: { records: set.records.length, photos: set.photos.length, complete: set.complete },
  };
}

export function renderPlaceRecordsAndPhotosPage(options: {
  placeId: string;
  placeName: string;
  lang: "ja" | "en" | "es" | "pt-br";
  tab: "records" | "photos";
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  records: PlaceRecordItem[];
  photos: PlacePhotoItem[];
  totals?: { records: number; photos: number };
}): string {
  const isEn = options.lang === "en";
  const prefix = options.lang === "ja" ? "/ja" : `/${options.lang}`;
  const encodedPlace = encodeURIComponent(options.placeId);

  const shortDate = (value: string | null): string => {
    const time = value ? Date.parse(value) : NaN;
    if (!Number.isFinite(time)) return "";
    return new Intl.DateTimeFormat(isEn ? "en" : "ja", { month: isEn ? "short" : "long", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(time));
  };
  const photoCount = options.totals?.photos ?? options.photos.length;
  const recordCount = options.totals?.records ?? options.records.length;
  const thumbSrc = (photoUrl: string | null | undefined, assetId: string | null): string =>
    photoUrl ? photoUrl : `/thumb/400/${encodeURIComponent(assetId ?? "")}`;
  const chevron = '<svg class="zt-pl-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const tabsHtml = `<nav class="zt-place-tabs" aria-label="${isEn ? "Place views" : "場所の表示切り替え"}">
    <a class="zt-place-tab" href="${escapeHtml(`${prefix}/places/${encodedPlace}`)}">${isEn ? "Overview" : "概要"}</a>
    <a class="zt-place-tab" href="${escapeHtml(`${prefix}/places/${encodedPlace}/records`)}"${
      options.tab === "records" ? ' aria-current="page"' : ""
    }>${isEn ? "Records" : "記録一覧"}</a>
    <a class="zt-place-tab" href="${escapeHtml(`${prefix}/places/${encodedPlace}/photos`)}"${
      options.tab === "photos" ? ' aria-current="page"' : ""
    }>${isEn ? "Photos" : "写真一覧"}</a>
  </nav>`;

  const mainContent =
    options.tab === "photos"
      ? options.photos.length > 0
        ? `<p class="zt-pl-count">${isEn ? `${photoCount} photos` : `写真 ${photoCount}枚`}</p>
          <div class="zt-pl-grid" data-place-tab="photos">
            ${options.photos
              .map(
                (p) =>
                  `<a class="zt-pl-cell" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(p.observationId)}`)}">
                    <img src="${escapeHtml(thumbSrc(p.photoUrl, p.assetId))}" alt="${escapeHtml(p.taxonName)}" loading="lazy" decoding="async">
                  </a>`
              )
              .join("")}
          </div>`
        : `<p class="zt-pl-empty" data-place-tab="photos">${isEn ? "No public photos at this place yet." : "この場所の公開写真はまだありません。"}</p>`
      : options.records.length > 0
        ? `<p class="zt-pl-count">${isEn ? `${recordCount} records · newest first` : `記録 ${recordCount}件 ・ 新しい順`}</p>
          <ul class="zt-place-record-list" data-place-tab="records">
            ${options.records
              .map(
                (r) =>
                  `<li class="zt-place-record-card">
                    <a href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(r.observationId)}`)}">
                      <span class="zt-pl-thumb">${r.photoUrl || r.photoAssetId ? `<img src="${escapeHtml(thumbSrc(r.photoUrl, r.photoAssetId))}" alt="" loading="lazy" decoding="async">` : ""}</span>
                      <span class="zt-pl-body"><strong>${escapeHtml(r.taxonName)}</strong><small>${escapeHtml(shortDate(r.observedAt) || "—")}</small></span>
                      ${chevron}
                    </a>
                  </li>`
              )
              .join("")}
          </ul>`
        : `<p class="zt-pl-empty" data-place-tab="records">${isEn ? "No public records at this place yet." : "この場所の公開記録はまだありません。"}</p>`;

  const bodyHtml = `<section class="zt-place-desktop" data-place-view="e2-e4-e5">
    <style>
      .zt-place-desktop{display:grid;gap:12px;min-width:0;max-width:1120px;margin:0 auto}
      .zt-place-desktop svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      .zt-pl-head{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;min-height:56px}
      .zt-pl-head h1{margin:0;text-align:center;font-size:1.25rem;line-height:1.4;overflow-wrap:anywhere}
      .zt-pl-back,.zt-pl-back:visited{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;color:#17251b}
      .zt-place-tabs{display:flex;flex-wrap:wrap;gap:8px}
      .zt-place-tab,.zt-place-tab:visited{min-height:44px;padding:8px 16px;border-radius:999px;border:1px solid #dce3dd;background:#fff;color:#17251b;text-decoration:none;font-weight:700;display:inline-flex;align-items:center}
      .zt-place-tab[aria-current="page"],.zt-place-tab[aria-current="page"]:visited{background:#143F2E;border-color:#143F2E;color:#fff}
      .zt-pl-count{margin:4px 0 0;color:#55615a;font-size:1rem}
      .zt-place-record-list{margin:0;padding:0;list-style:none;display:grid}
      .zt-place-record-card a,.zt-place-record-card a:visited{display:flex;align-items:center;gap:14px;min-height:76px;padding:12px 0;border-bottom:1px solid #dde2dc;color:#17251b;text-decoration:none}
      .zt-pl-thumb{flex:none;width:64px;height:64px;border-radius:14px;overflow:hidden;background:#eef1ed}.zt-pl-thumb img{display:block;width:100%;height:100%;object-fit:cover}
      .zt-pl-body{flex:1;min-width:0}.zt-pl-body strong{display:block;font-size:1.0625rem;line-height:1.4;overflow-wrap:anywhere}.zt-pl-body small{display:block;margin-top:2px;font-size:.9375rem;color:#55615a}
      .zt-pl-chev{flex:none;width:20px;height:20px;color:#8a948d}
      .zt-pl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.zt-pl-cell{display:block;aspect-ratio:1/1;border-radius:14px;overflow:hidden;background:#eef1ed}.zt-pl-cell img{display:block;width:100%;height:100%;object-fit:cover}
      .zt-pl-empty{margin:8px 0;padding:24px 16px;border:1px solid #dde2dc;border-radius:20px;text-align:center;color:#55615a}
      .zt-place-side{display:none}
      .zt-place-side .zt-btn-capture,.zt-place-side .zt-btn-capture:visited{background:#143F2E;border-color:#143F2E;color:#fff;border-radius:16px;min-height:52px}
      .zt-place-side .zt-btn-outline{border-radius:16px;min-height:52px}
      @media (min-width:960px){
        .zt-place-desktop-grid{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:32px;align-items:start}
        .zt-place-side{display:grid;gap:12px;border-left:1px solid #dde2dc;padding-left:24px}
        .zt-place-side h2{margin:0;font-size:1.0625rem}
        .zt-pl-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
      }
      @media (prefers-reduced-motion:reduce){.zt-place-desktop,.zt-place-desktop *{transition:none!important;animation:none!important}}
    </style>
    <header class="zt-pl-head">
      <a class="zt-pl-back" href="${escapeHtml(`${prefix}/places/${encodedPlace}`)}" aria-label="${isEn ? "Back to the place" : "場所に戻る"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></a>
      <h1>${escapeHtml(options.placeName)}</h1>
      <span></span>
    </header>
    <div class="zt-place-desktop-grid">
      <div style="display:grid;gap:12px;min-width:0;align-content:start">
        ${tabsHtml}
        ${mainContent}
      </div>
      <aside class="zt-place-side">
        <h2>${isEn ? "About this place" : "場所について"}</h2>
        <a class="zt-btn-capture" href="${escapeHtml(`${prefix}/record?placeId=${encodedPlace}`)}">${
          isEn ? "Record here" : "この場所で記録する"
        }</a>
        <a class="zt-btn-outline" href="${escapeHtml(`${prefix}/places/${encodedPlace}`)}">${isEn ? "Open the place page" : "場所のページを開く"}</a>
      </aside>
    </div>
  </section>`;

  return renderZukanCommonShell({
    lang: options.lang,
    title: `${options.placeName} — ${options.tab === "photos" ? (isEn ? "Photos" : "写真一覧") : isEn ? "Records" : "記録一覧"}`,
    activeNav: "places",
    authenticated: options.authenticated,
    displayName: options.displayName ?? null,
    avatarUrl: options.avatarUrl,
    bodyHtml,
    pathname: `${prefix}/places/${encodedPlace}/${options.tab}`,
  });
}

export async function handlePlaceRecordsOrPhotosRoute(
  placeId: string,
  tab: "records" | "photos",
  lang: "ja" | "en" | "es" | "pt-br",
  session: { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null,
  db: ObsDbLike,
  paging: { offset?: number; limit?: number } = {}
): Promise<Response> {
  const place = await db
    .prepare("SELECT place_id, canonical_name, public_profile_status FROM places WHERE place_id = ?")
    .bind(placeId)
    .first<{ place_id: string; canonical_name: string; public_profile_status: string }>();

  if (!place || place.public_profile_status === "private") {
    return new Response("Not found", { status: 404 });
  }

  const { records, photos, counts } = await loadPlacePublicRecordsAndPhotos(db, place.place_id, {
    offset: paging.offset,
    limit: paging.limit,
    kind: tab,
  });
  const authenticated = Boolean(session && !session.banned);
  const pageHtml = renderPlaceRecordsAndPhotosPage({
    placeId: place.place_id,
    placeName: place.canonical_name,
    lang,
    tab,
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    records,
    photos,
    totals: { records: counts.records, photos: counts.photos },
  });

  return new Response(pageHtml, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": authenticated ? "private, no-store" : "public, max-age=60, stale-while-revalidate=300",
    },
  });
}
