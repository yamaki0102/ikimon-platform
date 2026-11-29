export const PLACE_FACTS_FLAG = "PLACE_FACTS_ENABLED";
export const PLACE_FACTS_RULE_VERSION = "pf-1";
export const BACKFILL_BATCH = 10;
export const BACKFILL_GAP_MS = 2000;
export const WATER_MAX_ATTEMPTS = 6;
export const OVERPASS_TIMEOUT_MS = 15000;
export const WATER_MAX_M = 900;

const Z = 14;
const N = 2 ** Z;
const TILE = 256;
const GRID = 3 * TILE;
const NA_RAW = 8388608;
const UA = { "User-Agent": "zukan-place-facts/1" };
export const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const OVERPASS_UA = { "User-Agent": "zukan-place-facts/2 (+https://zukan.earth)" };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type ReliefKind = "valley" | "flat" | "ridge";
export type WaterKind = "waterway" | "pond" | "sea_lake";
export type TileCache = Map<string, Promise<Float32Array>>;

export type TerrainFacts = { elevation_m: number | null; slope_deg: number | null; relief_m: number | null; relief_kind: ReliefKind | null };
export type WaterFacts = { water_distance_m: number | null; water_kind: WaterKind | null };
export type PlaceFactsRow = TerrainFacts & WaterFacts;

export function demRawToMeters(r: number, g: number, b: number): number {
  const x = r * 65536 + g * 256 + b;
  if (x === NA_RAW) return NaN;
  return (x < NA_RAW ? x : x - 16777216) * 0.01;
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const u32 = (d: Uint8Array, o: number) => ((d[o]! << 24) | (d[o + 1]! << 16) | (d[o + 2]! << 8) | d[o + 3]!) >>> 0;

export async function decodePngRgb(buf: Uint8Array): Promise<{ w: number; h: number; rgb: Uint8Array }> {
  let p = 8;
  let w = 0, h = 0, bd = 0, ct = 0;
  let plte: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (p + 8 <= buf.length) {
    const len = u32(buf, p);
    const type = String.fromCharCode(buf[p + 4]!, buf[p + 5]!, buf[p + 6]!, buf[p + 7]!);
    const d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = u32(d, 0); h = u32(d, 4); bd = d[8]!; ct = d[9]!;
      if (d[12]) throw new Error("png_interlaced");
    } else if (type === "PLTE") plte = d;
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  if (bd !== 8) throw new Error("png_bit_depth");
  const bpp = ct === 2 ? 3 : ct === 6 ? 4 : ct === 3 ? 1 : 0;
  if (!bpp || !w || !h) throw new Error("png_color_type");
  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) { joined.set(c, o); o += c.length; }
  const raw = await inflate(joined);
  const stride = w * bpp;
  if (raw.length < h * (stride + 1)) throw new Error("png_truncated");
  const out = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    const rs = y * (stride + 1) + 1;
    const ys = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[ys + i - bpp]! : 0;
      const b = y ? out[ys - stride + i]! : 0;
      const c = i >= bpp && y ? out[ys - stride + i - bpp]! : 0;
      let v = raw[rs + i]!;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) throw new Error("png_filter");
      out[ys + i] = v & 255;
    }
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    if (ct === 3) {
      if (!plte) throw new Error("png_palette");
      const k = out[i]!;
      rgb[i * 3] = plte[k * 3]!; rgb[i * 3 + 1] = plte[k * 3 + 1]!; rgb[i * 3 + 2] = plte[k * 3 + 2]!;
    } else {
      rgb[i * 3] = out[i * bpp]!; rgb[i * 3 + 1] = out[i * bpp + 1]!; rgb[i * 3 + 2] = out[i * bpp + 2]!;
    }
  }
  return { w, h, rgb };
}

export async function decodeDemTile(buf: Uint8Array): Promise<Float32Array> {
  const { w, h, rgb } = await decodePngRgb(buf);
  const el = new Float32Array(TILE * TILE).fill(NaN);
  if (w !== TILE || h !== TILE) return el;
  for (let i = 0; i < TILE * TILE; i++) el[i] = demRawToMeters(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  return el;
}

export function worldPixel(lat: number, lng: number): { wx: number; wy: number; tx: number; ty: number } {
  const wx = ((lng + 180) / 360) * N * TILE;
  const wy = ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * N * TILE;
  return { wx, wy, tx: Math.floor(wx / TILE), ty: Math.floor(wy / TILE) };
}

export function cellSizeM(lat: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / N;
}

export function terrainFromGrid(grid: Float32Array, cx: number, cy: number, cell: number): TerrainFacts {
  const g = (x: number, y: number) => (x < 0 || y < 0 || x >= GRID || y >= GRID ? NaN : grid[y * GRID + x]!);
  const z = g(cx, cy);
  if (Number.isNaN(z)) return { elevation_m: null, slope_deg: null, relief_m: null, relief_kind: null };
  const a = g(cx - 1, cy - 1), b = g(cx, cy - 1), c = g(cx + 1, cy - 1);
  const d = g(cx - 1, cy), f = g(cx + 1, cy);
  const gg = g(cx - 1, cy + 1), h = g(cx, cy + 1), i = g(cx + 1, cy + 1);
  let slope: number | null = null;
  if (![a, b, c, d, f, gg, h, i].some(Number.isNaN)) {
    const dzdx = (c + 2 * f + i - (a + 2 * d + gg)) / (8 * cell);
    const dzdy = (gg + 2 * h + i - (a + 2 * b + c)) / (8 * cell);
    slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
  }
  const R = Math.max(1, Math.round(300 / cell));
  let s = 0, n = 0;
  for (let y = cy - R; y <= cy + R; y++) {
    for (let x = cx - R; x <= cx + R; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= R * R) {
        const v = g(x, y);
        if (!Number.isNaN(v)) { s += v; n++; }
      }
    }
  }
  const relief = n > 50 ? z - s / n : null;
  return { elevation_m: z, slope_deg: slope, relief_m: relief, relief_kind: relief === null ? null : classifyRelief(relief) };
}

export const RELIEF_THRESHOLD_M = 3;

export function classifyRelief(reliefM: number): ReliefKind {
  if (reliefM <= -RELIEF_THRESHOLD_M) return "valley";
  if (reliefM >= RELIEF_THRESHOLD_M) return "ridge";
  return "flat";
}

function loadTile(cache: TileCache, fetchImpl: FetchLike, x: number, y: number): Promise<Float32Array> {
  const key = `${x}/${y}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async () => {
    const r = await fetchImpl(`https://cyberjapandata.gsi.go.jp/xyz/dem_png/${Z}/${x}/${y}.png`, { headers: UA });
    if (!r.ok) return new Float32Array(TILE * TILE).fill(NaN);
    return decodeDemTile(new Uint8Array(await r.arrayBuffer()));
  })().catch((error) => { cache.delete(key); throw error; });
  cache.set(key, p);
  return p;
}

export async function computeTerrain(lat: number, lng: number, fetchImpl: FetchLike, cache: TileCache = new Map()): Promise<TerrainFacts> {
  const { wx, wy, tx, ty } = worldPixel(lat, lng);
  const grid = new Float32Array(GRID * GRID);
  const jobs: Promise<void>[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      jobs.push(loadTile(cache, fetchImpl, tx + dx, ty + dy).then((t) => {
        for (let y = 0; y < TILE; y++) grid.set(t.subarray(y * TILE, (y + 1) * TILE), ((dy + 1) * TILE + y) * GRID + (dx + 1) * TILE);
      }));
    }
  }
  await Promise.all(jobs);
  if (cache.size > 40) for (const k of [...cache.keys()].slice(0, cache.size - 20)) cache.delete(k);
  return terrainFromGrid(grid, Math.floor(wx - (tx - 1) * TILE), Math.floor(wy - (ty - 1) * TILE), cellSizeM(lat));
}

export function classifyWaterKind(tags: Record<string, string | undefined>): WaterKind {
  if (tags.natural === "coastline") return "sea_lake";
  if (tags.waterway) return "waterway";
  const w = tags.water;
  if (w === "lake") return "sea_lake";
  if (w === "river" || w === "canal" || w === "stream" || w === "ditch" || w === "drain" || w === "stream_pool") return "waterway";
  return "pond";
}

export type OsmElement = { geometry?: Array<{ lat: number; lon: number }>; tags?: Record<string, string> };

function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function nearestWaterFromElements(elements: OsmElement[], lat: number, lng: number): WaterFacts {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let best: { d: number; kind: WaterKind } | null = null;
  for (const e of elements) {
    if (!e.geometry || e.geometry.length === 0) continue;
    const pts = e.geometry.map((p) => [(p.lon - lng) * kx, (p.lat - lat) * ky] as const);
    let dmin = pts.length === 1 ? Math.hypot(pts[0]![0], pts[0]![1]) : Infinity;
    for (let i = 0; i + 1 < pts.length; i++) dmin = Math.min(dmin, distSeg(0, 0, pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]));
    if (!best || dmin < best.d) best = { d: dmin, kind: classifyWaterKind(e.tags ?? {}) };
  }
  if (!best || best.d > WATER_MAX_M) return { water_distance_m: null, water_kind: null };
  return { water_distance_m: best.d, water_kind: best.kind };
}

export function overpassBbox(lat: number, lng: number): string {
  const g = 0.01;
  const s = Math.floor(lat / g) * g, w = Math.floor(lng / g) * g;
  return [s - g, w - g, s + 2 * g, w + 2 * g].map((v) => v.toFixed(2)).join(",");
}

export class OverpassError extends Error {
  constructor(public code: string) { super(code); }
}

function overpassErrorCode(error: unknown): string {
  const e = error as { name?: string; message?: string } | null;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "overpass_timeout";
  if (e?.message && /^overpass_/u.test(e.message)) return e.message;
  return "overpass_network";
}

export async function fetchOverpassElements(bbox: string, fetchImpl: FetchLike, urls: readonly string[] = OVERPASS_URLS): Promise<OsmElement[]> {
  const q = `[out:json][timeout:25];(way["waterway"~"^(river|stream|canal|drain|ditch)$"](${bbox});way["natural"="water"](${bbox});way["natural"="coastline"](${bbox}););out geom tags;`;
  const codes: string[] = [];
  for (const url of urls) {
    try {
      const r = await fetchImpl(url, { method: "POST", headers: { ...OVERPASS_UA, "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS) });
      if (!r.ok) { codes.push(`overpass_${r.status}`); continue; }
      const j = (await r.json()) as { elements?: OsmElement[] };
      return Array.isArray(j.elements) ? j.elements : [];
    } catch (error) {
      codes.push(overpassErrorCode(error));
    }
  }
  throw new OverpassError(codes[codes.length - 1] ?? "overpass_network");
}

export async function computeNearestWater(lat: number, lng: number, fetchImpl: FetchLike, cellCache?: Map<string, OsmElement[]>): Promise<WaterFacts> {
  const bbox = overpassBbox(lat, lng);
  let elements = cellCache?.get(bbox);
  if (!elements) {
    elements = await fetchOverpassElements(bbox, fetchImpl);
    cellCache?.set(bbox, elements);
  }
  return nearestWaterFromElements(elements, lat, lng);
}

export const RELIEF_LABEL: Record<ReliefKind, string> = { valley: "谷・くぼ地", flat: "平地", ridge: "高台・尾根" };
export const WATER_LABEL: Record<WaterKind, string> = { waterway: "水路・川", pond: "池・沼", sea_lake: "海・湖" };

export function roundElevation(m: number): number {
  const r = Math.round(m / 5) * 5;
  return r === 0 ? 0 : r;
}

export function slopeText(deg: number): string {
  const n = Math.round(deg);
  const word = deg < 2 ? "ほぼ平ら" : deg < 5 ? "ゆるやかな傾き" : deg < 15 ? "坂道くらい" : "急な斜面";
  return `約${n}度（${word}）`;
}

export function reliefText(reliefM: number): string {
  const kind = classifyRelief(reliefM);
  if (kind === "flat") return "まわり300mの平均とほぼ同じ高さ";
  const abs = Math.abs(reliefM);
  const m = abs < 10 ? Math.round(abs) : Math.round(abs / 5) * 5;
  return kind === "valley" ? `まわり300mの平均より約${m}m低い（${RELIEF_LABEL.valley}）` : `まわり300mの平均より約${m}m高い（${RELIEF_LABEL.ridge}）`;
}

export function waterDistanceText(m: number): string {
  if (m < 50) return "50m以内";
  return `約${Math.round(m / 50) * 50}m`;
}

export type PlaceFactsDisplayRow = { label: string; value: string };

export function placeFactsDisplayRows(f: Partial<PlaceFactsRow> | null | undefined): PlaceFactsDisplayRow[] {
  if (!f) return [];
  const rows: PlaceFactsDisplayRow[] = [];
  if (typeof f.elevation_m === "number" && Number.isFinite(f.elevation_m)) rows.push({ label: "標高", value: `約${roundElevation(f.elevation_m)}m` });
  if (typeof f.slope_deg === "number" && Number.isFinite(f.slope_deg)) rows.push({ label: "地面の傾き", value: slopeText(f.slope_deg) });
  if (typeof f.relief_m === "number" && Number.isFinite(f.relief_m)) rows.push({ label: "まわりとの高さ", value: reliefText(f.relief_m) });
  if (f.water_kind && f.water_kind in WATER_LABEL && typeof f.water_distance_m === "number" && Number.isFinite(f.water_distance_m)) {
    rows.push({ label: "最も近い水辺", value: `${WATER_LABEL[f.water_kind]}まで ${waterDistanceText(f.water_distance_m)}` });
  }
  return rows;
}

const esc = (s: string) => s.replace(/[&<>"']/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderPlaceFactsHtml(f: Partial<PlaceFactsRow> | null | undefined): string {
  const rows = placeFactsDisplayRows(f);
  if (rows.length === 0) return "";
  const style = `<style>.of-place-facts{margin:22px 0 0;padding:14px 16px;border-radius:14px;background:#EFF4EC;color:#17211B;font-size:14px;line-height:1.65}.of-place-facts h3{margin:0 0 8px;font-size:14px;font-weight:700}.of-place-facts dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 14px}.of-place-facts dt{color:#55615A;font-weight:600}.of-place-facts dd{margin:0}</style>`;
  return `${style}<section class="of-place-facts" data-place-facts aria-label="この場所の地形と水辺"><h3>この場所の地形と水辺</h3><dl>${rows.map((r) => `<dt>${esc(r.label)}</dt><dd>${esc(r.value)}</dd>`).join("")}</dl></section>`;
}

type Stmt = { bind(...v: unknown[]): Stmt; all<T>(): Promise<{ results?: T[] }>; first<T>(): Promise<T | null>; run(): Promise<unknown> };
export type FactsDb = { prepare(sql: string): Stmt };

export type SavedSource = { dem?: { z: number; checked: true }; water?: { checked: boolean; attempts: number; lastError?: string } };

export async function savePlaceFacts(
  db: FactsDb,
  observationId: string,
  patch: { terrain?: TerrainFacts; water?: WaterFacts | null; waterAttempted?: boolean; waterError?: string },
  now: Date = new Date(),
): Promise<void> {
  const prev = await db.prepare(
    "SELECT elevation_m, slope_deg, relief_m, relief_kind, water_distance_m, water_kind, source_json FROM observation_place_facts WHERE observation_id = ?1",
  ).bind(observationId).first<PlaceFactsRow & { source_json: string }>();
  let source: SavedSource = {};
  try { source = prev ? (JSON.parse(prev.source_json) as SavedSource) : {}; } catch { source = {}; }
  const t: TerrainFacts = patch.terrain ?? { elevation_m: prev?.elevation_m ?? null, slope_deg: prev?.slope_deg ?? null, relief_m: prev?.relief_m ?? null, relief_kind: prev?.relief_kind ?? null };
  const w: WaterFacts = patch.water ?? { water_distance_m: prev?.water_distance_m ?? null, water_kind: prev?.water_kind ?? null };
  if (patch.terrain) source.dem = { z: Z, checked: true };
  if (patch.water) source.water = { checked: true, attempts: (source.water?.attempts ?? 0) + 1 };
  else if (patch.waterAttempted) source.water = { checked: false, attempts: (source.water?.attempts ?? 0) + 1, lastError: patch.waterError ?? "unknown" };
  await db.prepare(
    `INSERT INTO observation_place_facts (observation_id, elevation_m, slope_deg, relief_m, relief_kind, water_distance_m, water_kind, rule_version, source_json, computed_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
     ON CONFLICT(observation_id) DO UPDATE SET elevation_m = excluded.elevation_m, slope_deg = excluded.slope_deg, relief_m = excluded.relief_m, relief_kind = excluded.relief_kind,
       water_distance_m = excluded.water_distance_m, water_kind = excluded.water_kind, rule_version = excluded.rule_version, source_json = excluded.source_json, computed_at = excluded.computed_at`,
  ).bind(observationId, t.elevation_m, t.slope_deg, t.relief_m, t.relief_kind, w.water_distance_m, w.water_kind, PLACE_FACTS_RULE_VERSION, JSON.stringify(source), now.toISOString()).run();
}

export async function loadPlaceFacts(db: FactsDb, observationId: string): Promise<PlaceFactsRow | null> {
  try {
    return await db.prepare(
      "SELECT elevation_m, slope_deg, relief_m, relief_kind, water_distance_m, water_kind FROM observation_place_facts WHERE observation_id = ?1",
    ).bind(observationId).first<PlaceFactsRow>();
  } catch {
    return null;
  }
}

export async function recordTerrainForObservation(db: FactsDb, observationId: string, fetchImpl: FetchLike): Promise<boolean> {
  try {
    const row = await db.prepare("SELECT exact_lat, exact_lng, visibility, emergency_hidden FROM observations WHERE observation_id = ?1").bind(observationId).first<{ exact_lat: number | null; exact_lng: number | null; visibility: string | null; emergency_hidden: number | null }>();
    if (!row || typeof row.exact_lat !== "number" || typeof row.exact_lng !== "number") return false;
    if (row.visibility !== "public" || row.emergency_hidden) return false;
    const terrain = await computeTerrain(row.exact_lat, row.exact_lng, fetchImpl);
    await savePlaceFacts(db, observationId, { terrain });
    return true;
  } catch (error) {
    console.warn("[place-facts] terrain failed", error instanceof Error ? error.message : String(error));
    return false;
  }
}

export function waterRetryable(w: SavedSource["water"]): boolean {
  if (w?.checked) return false;
  if (!w || w.lastError === undefined) return true;
  return w.attempts < WATER_MAX_ATTEMPTS;
}

export type BackfillResult = { scanned: number; terrain: number; water: number; failed: number };

export async function runPlaceFactsBackfill(
  env: { PLACE_FACTS_BACKFILL?: string; OBS_DB: FactsDb },
  opts: { fetchImpl?: FetchLike; limit?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<BackfillResult> {
  const result: BackfillResult = { scanned: 0, terrain: 0, water: 0, failed: 0 };
  if (env.PLACE_FACTS_BACKFILL !== "on") return result;
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const limit = Math.max(1, Math.min(opts.limit ?? BACKFILL_BATCH, 50));
  try {
    const rows = (await env.OBS_DB.prepare(
      `SELECT o.observation_id AS observation_id, o.exact_lat AS lat, o.exact_lng AS lng,
              f.observation_id AS has_row, f.elevation_m AS elevation_m, f.source_json AS source_json
         FROM observations o LEFT JOIN observation_place_facts f ON f.observation_id = o.observation_id
        WHERE o.exact_lat IS NOT NULL AND o.exact_lng IS NOT NULL
          AND o.visibility = 'public' AND COALESCE(o.emergency_hidden, 0) = 0
          AND (f.observation_id IS NULL
               OR (json_extract(f.source_json, '$.water.checked') IS NOT 1 AND (COALESCE(json_extract(f.source_json, '$.water.attempts'), 0) < ?2 OR json_extract(f.source_json, '$.water.lastError') IS NULL))
               OR json_extract(f.source_json, '$.dem.checked') IS NOT 1)
        ORDER BY o.created_at DESC LIMIT ?1`,
    ).bind(limit, WATER_MAX_ATTEMPTS).all<{ observation_id: string; lat: number; lng: number; has_row: string | null; source_json: string | null }>()).results ?? [];
    const tiles: TileCache = new Map();
    const cells = new Map<string, OsmElement[]>();
    let first = true;
    for (const row of rows) {
      result.scanned += 1;
      let source: SavedSource = {};
      try { source = row.source_json ? (JSON.parse(row.source_json) as SavedSource) : {}; } catch { source = {}; }
      let terrain: TerrainFacts | undefined;
      try {
        if (!source.dem?.checked) {
          terrain = await computeTerrain(row.lat, row.lng, fetchImpl, tiles);
          result.terrain += 1;
        }
      } catch (error) {
        result.failed += 1;
        console.warn("[place-facts] backfill terrain failed", error instanceof Error ? error.message : String(error));
      }
      let water: WaterFacts | undefined;
      let waterAttempted = false;
      let waterError: string | undefined;
      if (waterRetryable(source.water)) {
        const cached = cells.has(overpassBbox(row.lat, row.lng));
        if (!first && !cached) await sleep(BACKFILL_GAP_MS);
        if (!cached) first = false;
        try {
          water = await computeNearestWater(row.lat, row.lng, fetchImpl, cells);
          result.water += 1;
        } catch (error) {
          waterAttempted = true;
          waterError = error instanceof Error ? error.message : "unknown";
          result.failed += 1;
          console.warn("[place-facts] backfill water failed", error instanceof Error ? error.message : String(error));
        }
      }
      if (terrain || water || waterAttempted) {
        try {
          await savePlaceFacts(env.OBS_DB, row.observation_id, { terrain, water, waterAttempted, waterError });
        } catch (error) {
          result.failed += 1;
          console.warn("[place-facts] backfill save failed", error instanceof Error ? error.message : String(error));
        }
      }
    }
  } catch (error) {
    console.warn("[place-facts] backfill failed", error instanceof Error ? error.message : String(error));
  }
  return result;
}
