import type { Env } from "./core/env";
import { escapeHtml, finiteNumberOrNull, json } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

type PlacePinRow = {
  place_id: string;
  name: string;
  lat: number;
  lng: number;
};

const KIND_GROUPS = [
  { key: "nature", label: "自然", categories: ["nature"] },
  { key: "street", label: "通り・商店", categories: ["eat", "buy", "service", "transit"] },
  { key: "facility", label: "施設", categories: ["learn", "play", "medical", "care", "admin", "stay", "pray"] },
] as const;

type KindGroup = (typeof KIND_GROUPS)[number];

function kindGroupFor(key: string | null): KindGroup | null {
  return KIND_GROUPS.find((group) => group.key === key) ?? null;
}

function parseOptionalNumber(url: URL, key: string): number | null {
  const raw = url.searchParams.get(key);
  if (raw === null || raw.trim() === "") {
    return null;
  }
  return finiteNumberOrNull(raw);
}

async function queryFilteredPins(url: URL, db: Env["OBS_DB"]) {
  const minLat = parseOptionalNumber(url, "minLat");
  const maxLat = parseOptionalNumber(url, "maxLat");
  const minLng = parseOptionalNumber(url, "minLng");
  const maxLng = parseOptionalNumber(url, "maxLng");
  const hasBounds = minLat !== null && maxLat !== null && minLng !== null && maxLng !== null;

  const base = `SELECT p.place_id AS place_id,
            p.canonical_name AS name,
            (b.bbox_south + b.bbox_north) / 2.0 AS lat,
            (b.bbox_west + b.bbox_east) / 2.0 AS lng
       FROM places p
       JOIN place_boundaries b
         ON b.boundary_id = (
              SELECT b2.boundary_id
                FROM place_boundaries b2
               WHERE b2.place_id = p.place_id
                 AND b2.valid_to IS NULL
                 AND b2.superseded_by_boundary_id IS NULL
                 AND b2.bbox_south IS NOT NULL AND b2.bbox_north IS NOT NULL
                 AND b2.bbox_west IS NOT NULL AND b2.bbox_east IS NOT NULL
               ORDER BY b2.is_primary DESC, b2.boundary_version DESC
               LIMIT 1)
      WHERE p.public_profile_status = 'published'
        AND p.superseded_by_place_id IS NULL`;
  let rows: PlacePinRow[] = [];
  try {
    rows = hasBounds
      ? (
          await db
            .prepare(
              `${base}
                AND (b.bbox_south + b.bbox_north) / 2.0 BETWEEN ? AND ?
                AND (b.bbox_west + b.bbox_east) / 2.0 BETWEEN ? AND ?
              ORDER BY p.canonical_name ASC
              LIMIT 100`
            )
            .bind(minLat, maxLat, minLng, maxLng)
            .all<PlacePinRow>()
        ).results ?? []
      : (
          await db
            .prepare(`${base} ORDER BY p.canonical_name ASC LIMIT 100`)
            .all<PlacePinRow>()
        ).results ?? [];
  } catch (error) {
    console.error("map filtered pins query failed", error);
    rows = [];
  }

  let pins = rows.map((row) => ({
    placeId: row.place_id,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    thumbUrl: `/api/v1/places/${encodeURIComponent(row.place_id)}/thumb`,
  }));

  const kind = kindGroupFor(url.searchParams.get("kind"));
  if (kind && pins.length > 0) {
    try {
      const placeholders = pins.map(() => "?").join(", ");
      const categoryRows = (
        await db
          .prepare(
            `SELECT place_id, primary_category
               FROM place_category_assignments
              WHERE status = 'confirmed' AND place_id IN (${placeholders})`
          )
          .bind(...pins.map((pin) => pin.placeId))
          .all<{ place_id: string; primary_category: string }>()
      ).results ?? [];
      const categoryByPlace = new Map(categoryRows.map((row) => [row.place_id, row.primary_category]));
      pins = pins.filter((pin) => {
        const category = categoryByPlace.get(pin.placeId);
        return category !== undefined && (kind.categories as readonly string[]).includes(category);
      });
    } catch (error) {
      console.error("map kind filter failed", error);
      pins = [];
    }
  }

  return pins;
}

export async function handleMapFilteredPinsApi(url: URL, db: Env["OBS_DB"]): Promise<Response> {
  const pins = await queryFilteredPins(url, db);
  return json({ ok: true, pins });
}

export async function handleMapFiltersRoute(
  url: URL,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  const kind = kindGroupFor(url.searchParams.get("kind"));
  const geoDenied = url.searchParams.get("geo") === "denied";
  const pins = await queryFilteredPins(url, db);

  const chipHref = (kindKey: string | null) =>
    `/${lang}/map/filters${kindKey ? `?kind=${kindKey}` : ""}${geoDenied ? `${kindKey ? "&amp;" : "?"}geo=denied` : ""}`;
  const filterChips = [
    { key: null as string | null, label: "すべて" },
    ...KIND_GROUPS.map((group) => ({ key: group.key as string | null, label: group.label })),
  ]
    .map((c) => {
      const active = (c.key ?? null) === (kind?.key ?? null);
      return `<a class="zt-map-chip${active ? " is-active" : ""}" href="${chipHref(c.key)}"${active ? ' aria-current="true"' : ""}>${c.label}</a>`;
    })
    .join("");
  const countLine = kind
    ? `<p class="zt-map-count" role="status">「${escapeHtml(kind.label)}」の場所 ${pins.length}件を表示しています</p>`
    : "";

  const pinItems = pins
    .map(
      (pin) => `<a class="zt-map-photo-pin" href="/${lang}/places/${encodeURIComponent(pin.placeId)}">
        <span class="zt-map-pin-thumb" aria-hidden="true"></span>
        <span class="zt-map-pin-name">${escapeHtml(pin.name)}</span>
      </a>`
    )
    .join("");

  const body = `<style>
    .zt-map-filters-wrap{position:relative;display:grid;gap:12px;padding:12px 0 84px}
    .zt-map-chip-bar{display:flex;flex-wrap:wrap;gap:8px}
    .zt-map-chip,.zt-map-chip:visited{min-height:36px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);text-decoration:none;font-size:13px;font-weight:700;display:inline-flex;align-items:center}
    .zt-map-chip.is-active,.zt-map-chip.is-active:visited{background:var(--green);border-color:var(--green);color:#fff}
    .zt-map-geo-banner{padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--surface);display:grid;gap:6px}
    .zt-map-count{margin:0;font-size:14px;color:var(--ink)}
    .zt-map-geo-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
    .zt-map-geo-search,.zt-map-geo-search:visited{min-height:44px;padding:8px 16px;border-radius:999px;border:1px solid var(--green);background:#fff;color:var(--green);text-decoration:none;font-size:14px;font-weight:700;display:inline-flex;align-items:center}
    .zt-map-stage{position:relative;min-height:360px;border:1px solid var(--line);border-radius:14px;background:#eef4ef;padding:14px;display:flex;flex-wrap:wrap;align-content:flex-start;gap:10px}
    .zt-map-photo-pin,.zt-map-photo-pin:visited{display:inline-flex;align-items:center;gap:8px;padding:6px 10px 6px 6px;border-radius:999px;border:2px solid #fff;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.12);color:var(--ink);text-decoration:none;font-size:13px;font-weight:700}
    .zt-map-pin-thumb{width:28px;height:28px;border-radius:50%;background:var(--green);flex:none}
    .zt-map-controls{position:absolute;right:14px;bottom:14px;display:flex;flex-direction:column;align-items:center}
    .zt-map-feedback-btn,.zt-map-feedback-btn:visited{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:#fff;color:var(--ink);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;font-weight:700;margin-bottom:12px;box-shadow:0 2px 8px rgba(0,0,0,.1)}
    .zt-map-locate-btn{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:#fff;color:var(--green);font-weight:700;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.1)}
  </style>
  <section class="zt-map-filters-wrap" data-map-view="g4-g6" data-map-kind="${escapeHtml(kind?.key ?? "all")}"${geoDenied ? ' data-map-geo-denied="1"' : ""}>
    <nav class="zt-map-chip-bar" aria-label="マップ絞り込み">${filterChips}</nav>
    ${countLine}
    ${
      geoDenied
        ? `<div class="zt-map-geo-banner" role="status">
            <strong>位置情報がオフになっています</strong>
            <span>オンにすると、近くの場所やいまいる場所が分かります。</span>
            <div class="zt-map-geo-actions">
              <a class="zt-map-geo-search" href="/${lang}/search">名前で探す</a>
            </div>
          </div>`
        : ""
    }
    <div class="zt-map-stage">
      ${pinItems || `<p>表示できる場所がありません。</p>`}
      <div class="zt-map-controls">
        <a class="zt-map-feedback-btn" href="/${lang}/otayori?from=%2F${lang}%2Fmap%2Ffilters" aria-label="おたより">？</a>
        <button class="zt-map-locate-btn" type="button" aria-label="現在地へ移動">◎</button>
      </div>
    </div>
  </section>`;

  const html = renderZukanCommonShell({
    title: "地図の絞り込み",
    lang,
    activeNav: "places",
    authenticated: Boolean(session?.userId),
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: body,
  });
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
