import { CHEV_ICON, SEO_DEFAULT_ORIGIN, canonicalSpeciesName, headBar, plural, scientificNameFromSlug, shareScript, shell, tr } from "./invasiveMapV1";
import { regionPath } from "./regionSlugs";
import { INVASIVE_LEARN_PATH, classifyInvasive } from "./mapInvasive";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { inferTaxonGroupForLabel, resolveTaxonGroups } from "./zukanMapTaxonGroup";
import { EXTRA_CSS, GROUP_LABELS, isHigherRankName, type RegionCell } from "./regionSurfaceV1";

export const SPECIES_SURFACE_V1_FLAG = "SPECIES_SURFACE_V1_ENABLED";

type Lang = "ja" | "en" | "es" | "pt-br";
type Row = {
  observation_id: string;
  observed_at: string;
  public_area_label: string | null;
  public_cell: string | null;
  asset_count?: number | null;
  note?: string | null;
};
type Db = { prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results?: T[] }> } } };

export type SpeciesRecent = {
  id: string;
  observedAt: string;
  publishedAt?: string | null;
  area: string | null;
  photoUrl: string | null;
  title?: string | null;
  mediaKind?: "photo" | "video" | "audio" | "other" | null;
};
export type SpeciesArea = { area: string; count: number; photoUrl?: string | null };
export type SpeciesSurfaceData = {
  name: string;
  group: string;
  total: number;
  areas: SpeciesArea[];
  cells: RegionCell[];
  recent: SpeciesRecent[];
  representative?: SpeciesRecent | null;
  firstObservedAt: string | null;
  lastObservedAt: string | null;
  heroUrl: string | null;
  invasiveSlug: string | null;
  scientificName: string | null;
  family?: string | null;
  higherRank: boolean;
  hidden?: boolean;
  knownTaxon?: boolean;
  guide?: string | null;
};

const GROUP_LABELS_EN: Readonly<Record<string, string>> = { plant: "Plants", bird: "Birds", insect: "Insects", amphibian_reptile: "Amphibians and reptiles", mammal: "Mammals", fungi: "Fungi", other: "Other" };
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
const nameKey = (value: unknown): string => String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

const SPECIES_CSS = `
.sp-facts{display:flex;flex-wrap:wrap;gap:8px 28px;padding:14px 0;border-bottom:1px solid var(--line)}
.sp-facts .sf-item .sf-label{display:block;font-size:13px;color:var(--muted)}
.sp-facts .sf-item .sf-value{display:block;font-weight:800;font-size:17px}
.sp-note{font-size:14px;color:var(--muted);line-height:1.65;margin:8px 0 0}
.sp-note-strong{font-weight:800;color:var(--ink)}
.sp-source{font-size:14px;color:var(--muted);line-height:1.65;padding:16px 0 0;border-top:1px solid var(--line);margin:24px 0 0}
.sp-guide{margin:12px 0 0;font-size:16px;line-height:1.8}
.zk-breadcrumb{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:14px;color:var(--muted);min-height:44px}
.zk-breadcrumb a{display:inline-flex;align-items:center;min-height:44px;color:var(--green);text-decoration:none;font-weight:700}
.zk-place-title{margin:6px 0 0;font-size:28px;font-weight:800;line-height:1.35}
.zk-place-meta{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin:6px 0 0;font-size:14.5px;color:var(--muted)}
.zk-place-meta a{color:var(--green);font-weight:700}
.zk-h{margin:28px 0 10px;font-size:18px;font-weight:800;line-height:1.4}
.zk-link{color:var(--green);font-weight:700;text-decoration:none}
.zk-hero-photo{margin:0;border-radius:16px;overflow:hidden;background:var(--surface)}
.zk-hero-photo img{display:block;width:100%;height:300px;object-fit:cover}
.zk-hero-photo figcaption{padding:9px 12px;font-size:13.5px;color:var(--muted);background:#fff}
.zk-record-row,.zk-place-row{display:flex;align-items:center;gap:12px;min-height:64px;padding:10px 0;border-bottom:1px solid #EDF0EC;color:var(--ink);text-decoration:none}
.zk-thumb{width:64px;height:64px;border-radius:12px;object-fit:cover;background:var(--surface);flex:none;display:block}
span.zk-thumb{display:flex;align-items:center;justify-content:center;padding:4px;font-size:12.5px;line-height:1.45;color:var(--muted);text-align:center}
span.zk-thumb.is-hidden{font-size:10.5px;line-height:1.5}
.zk-row-main{display:block;min-width:0;flex:1}
.zk-row-title,.zk-row-name{display:block;font-size:15.5px;font-weight:800;line-height:1.45}
.zk-row-meta,.zk-row-desc{display:block;margin-top:2px;font-size:13.5px;color:var(--muted);line-height:1.5}
.zk-see-all{display:inline-flex;align-items:center;min-height:44px;margin-top:6px;font-size:14.5px}
.zk-map{max-width:480px;background:var(--surface);border-radius:16px;padding:14px}
.zk-map svg{display:block;width:100%;height:auto;border-radius:12px;border:1px solid var(--line)}
.zk-map-caption{display:block;margin-top:8px;font-size:13.5px;color:var(--muted)}
.zk-closing{margin:22px 0 0;padding-top:16px;border-top:1px solid var(--line);font-size:14px;color:var(--muted);text-align:center}
.zk-signup-band{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;margin:12px 0 0;padding:10px 0 0;border-top:1px solid var(--line);background:transparent;color:var(--muted)}
.zk-signup-band .zk-band-text{margin:0;font-size:14.5px;font-weight:400}
.zk-signup-band a{display:inline-flex;align-items:center;min-height:44px;font-size:15px;font-weight:600;color:var(--green);text-decoration:underline;text-underline-offset:3px}
.zk-zero-links a{display:flex;align-items:center;min-height:48px;padding:10px 0;border-bottom:1px solid var(--line);color:var(--green);font-weight:700;text-decoration:none}
@media(max-width:390px){.zk-place-title{font-size:24px}.zk-hero-photo img{height:220px}}
`;

const dateLabel = (iso: string | null, lang: Lang): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return "";
  return lang === "ja" ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : `${EN_MONTHS[Number(m[2]) - 1] ?? ""} ${Number(m[3])}, ${m[1]}`;
};

const dotDate = (iso: string | null | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[1]}.${m[2]}.${m[3]}` : "";
};

const shortRecordTitle = (raw: string | null | undefined): string | null => {
  const text = String(raw ?? "").replace(/\s+/gu, " ").trim();
  if (!text) return null;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

export function canonicalSpeciesKey(raw: string): string {
  return String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

export type SpeciesKeyResolution = { kind: "ok"; name: string } | { kind: "redirect"; name: string } | { kind: "invalid" };

export function resolveSpeciesKey(rawSegment: string): SpeciesKeyResolution {
  let decoded = "";
  try { decoded = decodeURIComponent(rawSegment); } catch { return { kind: "invalid" }; }
  const canon = canonicalSpeciesKey(decoded);
  if (!canon || canon.length > 80 || /[\u0000-\u001f/\\<>]/u.test(canon) || isWeakTaxonLabel(canon)) return { kind: "invalid" };
  const slug = canon.toLowerCase().replace(/\s+/g, "-");
  if (/^[a-z-]{3,60}$/.test(slug)) {
    const jp = canonicalSpeciesName(slug);
    if (jp) return { kind: "redirect", name: jp };
  }
  return canon === decoded && encodeURIComponent(canon) === rawSegment ? { kind: "ok", name: canon } : { kind: "redirect", name: canon };
}

async function optionalAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

async function sensitiveSpeciesInfo(db: Db, names: readonly (string | null | undefined)[]): Promise<{ collectionRisk: boolean; withhold: boolean }> {
  const keys = [...new Set(names.map(nameKey).filter(Boolean))];
  if (keys.length === 0) return { collectionRisk: false, withhold: false };
  const versions = await optionalAll(() => db.prepare("SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1").bind().all<{ list_version: string }>());
  const listVersion = versions[0]?.list_version?.trim();
  if (!listVersion) return { collectionRisk: false, withhold: false };
  const marks = keys.map(() => "?").join(", ");
  let rows: Array<{ tier: string | null; collection_risk?: number | null }> = [];
  try {
    rows = (await db.prepare(`SELECT tier, collection_risk FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${marks})`).bind(listVersion, ...keys).all<{ tier: string | null; collection_risk?: number | null }>()).results ?? [];
  } catch {
    rows = await optionalAll(() => db.prepare(`SELECT tier FROM gbif_sensitive_taxa WHERE list_version = ? AND name_key IN (${marks})`).bind(listVersion, ...keys).all<{ tier: string | null; collection_risk?: number | null }>());
  }
  return {
    collectionRisk: rows.some((row) => Number(row.collection_risk ?? 0) === 1),
    withhold: rows.some((row) => row.tier === "withhold"),
  };
}

async function familyForSpecies(db: Db, name: string): Promise<string | null> {
  const rows = await optionalAll(() => db.prepare(
    "SELECT family FROM gbif_taxon_matches WHERE (name_key = ?1 OR accepted_name = ?1 OR submitted_name = ?1) AND decision = 'accepted' AND family IS NOT NULL AND trim(family) <> '' ORDER BY match_version DESC LIMIT 1",
  ).bind(name).all<{ family: string | null }>());
  return rows[0]?.family?.trim() || null;
}

async function knownSpeciesGuide(db: Db, name: string): Promise<{ known: boolean; group: string | null; scientificName: string | null; guide: string | null }> {
  const layerRows = await optionalAll(() => db.prepare(
    "SELECT canonical_name, scientific_name, taxon_group, child_text, review_status FROM species_reader_layers WHERE canonical_name = ?1 OR species_key = ?1 LIMIT 1",
  ).bind(name).all<{ canonical_name: string; scientific_name: string | null; taxon_group: string | null; child_text: string | null; review_status: string | null }>());
  const layer = layerRows[0];
  if (layer) {
    return {
      known: true,
      group: layer.taxon_group?.trim() || null,
      scientificName: layer.scientific_name?.trim() || null,
      guide: layer.review_status === "approved" ? shortRecordTitle(layer.child_text) : null,
    };
  }
  const matchRows = await optionalAll(() => db.prepare(
    "SELECT accepted_name, family FROM gbif_taxon_matches WHERE (accepted_name = ?1 OR submitted_name = ?1) AND decision = 'accepted' ORDER BY match_version DESC LIMIT 1",
  ).bind(name).all<{ accepted_name: string | null; family: string | null }>());
  if (matchRows.length > 0) return { known: true, group: null, scientificName: null, guide: null };
  return { known: false, group: null, scientificName: null, guide: null };
}

function mediaKindFromMimes(mimes: string | null | undefined): SpeciesRecent["mediaKind"] {
  const text = String(mimes ?? "").toLowerCase();
  if (!text) return null;
  if (text.includes("image/") || text.includes("video/")) return "photo";
  if (text.includes("audio/")) return "audio";
  return "other";
}

export async function loadSpeciesSurfaceData(
  db: Db,
  name: string,
  photoLoader: (ids: readonly string[]) => Promise<Map<string, string>>,
  normalizeArea: (v: string) => string | null = (v) => v,
): Promise<SpeciesSurfaceData | null> {
  let rows: Row[] = [];
  try {
    rows = (await db.prepare(
      `SELECT r.observation_id, r.observed_at, r.public_area_label, r.public_cell, r.asset_count, o.note
         FROM readmodel_public_observations r
         JOIN observations o ON o.observation_id = r.observation_id
        WHERE r.taxon_label = ?1
          AND o.visibility = 'public'
          AND o.emergency_hidden = 0
          AND NOT EXISTS (
            SELECT 1 FROM observation_data_rights rights
             WHERE rights.visit_id = o.observation_id
               AND rights.withdrawal_status IS NOT NULL
               AND rights.withdrawal_status <> 'active'
          )
        ORDER BY r.observed_at DESC
        LIMIT 2000`,
    ).bind(name).all<Row>()).results ?? [];
  } catch { return null; }
  const invasive = classifyInvasive(name);
  const slugSci = invasive ? scientificNameFromSlug(invasive.learnSlug) : null;
  const latin = /^[A-Z][a-z]+(?: [a-z-]+)*$/.test(name) ? name : null;
  const scientificName = slugSci ?? latin;
  const sensitive = await sensitiveSpeciesInfo(db, [name, scientificName]);
  if (rows.length === 0) {
    const known = await knownSpeciesGuide(db, name);
    if (!known.known) return null;
    return {
      name,
      group: known.group ?? inferTaxonGroupForLabel(name),
      total: 0,
      areas: [],
      cells: [],
      recent: [],
      representative: null,
      firstObservedAt: null,
      lastObservedAt: null,
      heroUrl: null,
      invasiveSlug: invasive?.learnSlug ?? null,
      scientificName: scientificName ?? known.scientificName,
      family: await familyForSpecies(db, name),
      higherRank: isHigherRankName(name),
      hidden: sensitive.collectionRisk || sensitive.withhold,
      knownTaxon: true,
      guide: known.guide,
    };
  }

  const areaMap = new Map<string, number>();
  const areaFirstId = new Map<string, string>();
  const rawAreaLabels: string[] = [];
  const cellMap = new Map<string, number>();
  const areaOf = new Map<string, string | null>();
  for (const r of rows) {
    const rawArea = r.public_area_label ? normalizeArea(r.public_area_label) : null;
    if (r.public_area_label) rawAreaLabels.push(r.public_area_label);
    const a = rawArea;
    areaOf.set(r.observation_id, a);
    if (a) {
      areaMap.set(a, (areaMap.get(a) ?? 0) + 1);
      if (!areaFirstId.has(a)) areaFirstId.set(a, r.observation_id);
    }
    if (r.public_cell) cellMap.set(r.public_cell, (cellMap.get(r.public_cell) ?? 0) + 1);
  }
  const hidden = sensitive.collectionRisk || sensitive.withhold || rows.some((r) => Number(r.asset_count ?? 0) < 0 || r.public_cell === "hidden");
  const recentWindow = rows.slice(0, 12);
  const recentIds = recentWindow.map((r) => r.observation_id);
  const areaIds = [...new Set([...areaFirstId.values()])];
  const photoIds = hidden ? [] : [...new Set([...recentIds, ...areaIds])];
  const photos = photoIds.length > 0 ? await photoLoader(photoIds).catch(() => new Map<string, string>()) : new Map<string, string>();

  const titleRows = recentIds.length > 0
    ? await optionalAll(() => db.prepare(`SELECT observation_id, custom_title, signboard_title FROM record_title_index WHERE observation_id IN (${recentIds.map(() => "?").join(", ")})`).bind(...recentIds).all<{ observation_id: string; custom_title: string | null; signboard_title: string | null }>())
    : [];
  const titleMap = new Map(titleRows.map((row) => [String(row.observation_id), row.custom_title?.trim() || row.signboard_title?.trim() || null]));
  const publishedRows = recentIds.length > 0
    ? await optionalAll(() => db.prepare(`SELECT observation_id, MIN(public_ready_at) AS published_at FROM asset_ledger WHERE observation_id IN (${recentIds.map(() => "?").join(", ")}) AND public_ready_at IS NOT NULL GROUP BY observation_id`).bind(...recentIds).all<{ observation_id: string; published_at: string | null }>())
    : [];
  const publishedMap = new Map(publishedRows.map((row) => [String(row.observation_id), row.published_at ? String(row.published_at) : null]));
  const mediaRows = recentIds.length > 0
    ? await optionalAll(() => db.prepare(`SELECT observation_id, GROUP_CONCAT(DISTINCT mime) AS mimes FROM asset_ledger WHERE observation_id IN (${recentIds.map(() => "?").join(", ")}) AND processing_state = 'uploaded' GROUP BY observation_id`).bind(...recentIds).all<{ observation_id: string; mimes: string | null }>())
    : [];
  const mediaMap = new Map(mediaRows.map((row) => [String(row.observation_id), mediaKindFromMimes(row.mimes)]));

  const areaTitleTokens = rawAreaLabels.flatMap((label) => {
    const trimmed = label.trim();
    if (!trimmed) return [];
    const withoutPrefecture = trimmed.replace(/^(?:東京都|北海道|京都府|大阪府|.+?県)/u, "");
    return withoutPrefecture && withoutPrefecture !== trimmed ? [trimmed, withoutPrefecture] : [trimmed];
  });
  const hiddenTokens = hidden
    ? [...new Set([name, scientificName ?? "", ...areaTitleTokens].map(nameKey).filter((value) => value.length >= 2))]
    : [];
  const sanitizeHiddenTitle = (raw: string | null): string | null => {
    const text = shortRecordTitle(raw);
    if (!text) return null;
    if (!hidden) return text;
    const key = nameKey(text);
    if (hiddenTokens.some((token) => key.includes(token))) return null;
    return text;
  };
  const rowTitle = (r: Row): string | null => sanitizeHiddenTitle(titleMap.get(r.observation_id) ?? (hidden ? null : r.note ?? null));

  const repRow = rows.length > 1 ? (recentWindow.find((r) => photos.get(r.observation_id)) ?? recentWindow[0] ?? null) : null;
  const heroUrl = hidden ? null : (repRow ? photos.get(repRow.observation_id) ?? null : photos.get(rows[0]!.observation_id) ?? null);
  const usedPhotos = new Set<string>(rows.length > 1 && heroUrl ? [heroUrl] : []);
  const representative: SpeciesRecent | null = repRow && !hidden
    ? {
        id: repRow.observation_id,
        observedAt: repRow.observed_at,
        publishedAt: publishedMap.get(repRow.observation_id) ?? null,
        area: areaOf.get(repRow.observation_id) ?? null,
        photoUrl: heroUrl,
        title: rowTitle(repRow),
        mediaKind: mediaMap.get(repRow.observation_id) ?? null,
      }
    : null;
  const recent: SpeciesRecent[] = [];
  for (const r of recentWindow) {
    if (repRow && r.observation_id === repRow.observation_id) continue;
    if (recent.length >= 6) break;
    const candidatePhoto = hidden ? null : photos.get(r.observation_id) ?? null;
    let photoUrl: string | null = null;
    if (candidatePhoto && !usedPhotos.has(candidatePhoto)) {
      photoUrl = candidatePhoto;
      usedPhotos.add(candidatePhoto);
    }
    recent.push({
      id: r.observation_id,
      observedAt: r.observed_at,
      publishedAt: publishedMap.get(r.observation_id) ?? null,
      area: hidden ? null : areaOf.get(r.observation_id) ?? null,
      photoUrl,
      title: rowTitle(r),
      mediaKind: mediaMap.get(r.observation_id) ?? null,
    });
  }

  const areas: SpeciesArea[] = hidden
    ? []
    : [...areaMap.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
        .slice(0, 12)
        .map(([area, count]) => {
          const firstId = areaFirstId.get(area);
          const photo = firstId ? photos.get(firstId) ?? null : null;
          return { area, count, photoUrl: photo };
        });

  return {
    name,
    group: (await resolveTaxonGroups(db, [name]).catch(() => new Map<string, string>())).get(name) ?? inferTaxonGroupForLabel(name),
    total: rows.length,
    areas,
    cells: hidden ? [] : [...cellMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([cell, count]) => ({ cell, count })),
    recent,
    representative,
    firstObservedAt: rows[rows.length - 1]!.observed_at,
    lastObservedAt: rows[0]!.observed_at,
    heroUrl,
    invasiveSlug: invasive?.learnSlug ?? null,
    scientificName,
    family: await familyForSpecies(db, name),
    higherRank: isHigherRankName(name),
    hidden,
    knownTaxon: true,
    guide: null,
  };
}

const thumb = (url: string | null, placeholder: string, hidden = false): string => url && !hidden
  ? `<img class="zk-thumb" src="${esc(url)}" alt="" loading="lazy" width="64" height="64">`
  : `<span class="zk-thumb${hidden ? " is-hidden" : ""}">${esc(placeholder)}</span>`;

const mediaVerb = (kind: SpeciesRecent["mediaKind"], lang: Lang): string => kind === "audio"
  ? tr(lang, "録音", "Recorded")
  : tr(lang, "撮影", "Photographed");

function recordRowTitle(record: SpeciesRecent, lang: Lang): string {
  if (record.title?.trim()) return record.title.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(record.observedAt ?? "");
  if (!m) return tr(lang, "記録", "Record");
  return lang === "ja" ? `${Number(m[2])}月${Number(m[3])}日の記録` : `${EN_MONTHS[Number(m[2]) - 1] ?? ""} ${Number(m[3])} record`;
}

function recordMetaLine(record: SpeciesRecent, lang: Lang, hidden: boolean): string {
  const verb = mediaVerb(record.mediaKind, lang);
  const observed = dotDate(record.observedAt);
  const published = dotDate(record.publishedAt);
  const datePart = `${verb} ${observed}${published ? `／${tr(lang, "公開", "Published")} ${published}` : ""}`.trim();
  if (hidden) return datePart;
  return record.area ? `${record.area}・${datePart}` : datePart;
}

function municipalityMapHtml(areas: readonly SpeciesArea[], lang: Lang, single: boolean): string {
  const shown = areas.slice(0, 12);
  const W = 400;
  const H = 300;
  const cols = Math.max(1, Math.ceil(Math.sqrt(shown.length)));
  const rows = Math.max(1, Math.ceil(shown.length / cols));
  const cellW = (W - 48) / cols;
  const cellH = (H - 48) / rows;
  const polygons = shown.map((area, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = 24 + col * cellW;
    const y = 24 + row * cellH;
    const jitter = (index % 3) * 5;
    const p1 = `${(x + 6 + jitter).toFixed(1)},${(y + 10).toFixed(1)}`;
    const p2 = `${(x + cellW - 10).toFixed(1)},${(y + 4 + jitter).toFixed(1)}`;
    const p3 = `${(x + cellW - 4).toFixed(1)},${(y + cellH - 12).toFixed(1)}`;
    const p4 = `${(x + cellW * 0.62).toFixed(1)},${(y + cellH - 4).toFixed(1)}`;
    const p5 = `${(x + 4).toFixed(1)},${(y + cellH - 10 - jitter).toFixed(1)}`;
    const cx = x + cellW * 0.48;
    const cy = y + cellH * 0.52;
    return `<polygon points="${p1} ${p2} ${p3} ${p4} ${p5}" fill="#245C3A" opacity="0.22"/><text x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="#245C3A">${esc(area.area)}</text>`;
  }).join("");
  return `<div class="zk-map" data-region-map="1" data-species-map="municipality" role="img" aria-label="${esc(tr(lang, "この種の記録がある範囲（大まかな位置）", "Area with records of this species (approximate location)"))}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="M0 210 C90 190 150 230 400 170" stroke="#C9D6C4" stroke-width="16" fill="none"/><path d="M60 0 C80 90 60 200 90 300" stroke="#FFFFFF" stroke-width="10" fill="none"/>${polygons}</svg><span class="zk-map-caption">${esc(tr(lang, "記録がある範囲（大まか）", "Approximate area with records"))}</span></div>`;
}

export function renderSpeciesSurfacePage(options: {
  data: SpeciesSurfaceData;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  cspNonce?: string | null;
  invasiveAvailable?: boolean;
  regionAvailable?: boolean;
  origin?: string;
}): string {
  const { data } = options;
  const L = options.lang;
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const hidden = Boolean(data.hidden);
  const zero = data.total === 0;
  const groupName = L === "ja" ? GROUP_LABELS[data.group] ?? "その他" : GROUP_LABELS_EN[data.group] ?? "Other";
  const canonicalPath = `${prefix}/species/${encodeURIComponent(data.name)}`;
  const displayName = hidden ? tr(L, "（種の名前は伏せています）", "(Species name withheld)") : data.name;
  const hiddenTokens = hidden
    ? [...new Set([data.name, data.scientificName ?? "", ...data.areas.map((area) => area.area), ...data.recent.map((record) => record.area ?? "")].map(nameKey).filter((value) => value.length >= 2))]
    : [];
  const safeRecordTitle = (record: SpeciesRecent): string => {
    const title = recordRowTitle(record, L);
    if (!hidden) return title;
    const key = nameKey(title);
    if (hiddenTokens.some((token) => key.includes(token))) return recordRowTitle({ ...record, title: null }, L);
    return title;
  };
  const family = data.family?.trim() || null;
  const scientific = data.scientificName?.trim() || null;
  const metaParts: string[] = [`<span>${esc(groupName)}</span>`];
  if (family && !hidden) metaParts.push(`<span><a class="zk-link" href="${esc(`${prefix}/search/explore?q=${encodeURIComponent(family)}`)}">${esc(family)}</a></span>`);
  else if (scientific && !hidden) metaParts.push(`<span><i>${esc(scientific)}</i></span>`);

  const breadcrumb = hidden
    ? `<nav class="zk-breadcrumb" aria-label="${esc(tr(L, "パンくず", "Breadcrumb"))}"><a href="${esc(`${prefix}/search/explore`)}">${esc(tr(L, "生きものの種", "Species"))}</a></nav>`
    : `<nav class="zk-breadcrumb" aria-label="${esc(tr(L, "パンくず", "Breadcrumb"))}"><a href="${esc(`${prefix}/search/explore`)}">${esc(tr(L, "生きものの種", "Species"))}</a><span aria-hidden="true">＞</span><span>${esc(data.name)}</span></nav>`;

  const facts = data.total > 0 && !zero
    ? `<div class="sp-facts">
        <div class="sf-item"><span class="sf-label">${esc(tr(L, "記録", "Records"))}</span><span class="sf-value">${L === "ja" ? `<span class="iv-nb">${data.total}件</span>` : `<span class="iv-nb">${plural(data.total, "record", "records")}</span>`}</span></div>
        ${data.firstObservedAt ? `<div class="sf-item"><span class="sf-label">${esc(tr(L, "最初の記録", "First record"))}</span><span class="sf-value">${esc(dotDate(data.firstObservedAt))}</span></div>` : ""}
        ${!hidden && data.areas.length > 0 ? `<div class="sf-item"><span class="sf-label">${esc(tr(L, "記録がある地域", "Regions with records"))}</span><span class="sf-value">${esc(L === "ja" ? `${data.areas.length}か所` : plural(data.areas.length, "area", "areas"))}</span></div>` : ""}
      </div>`
    : "";
  const hiddenExplanation = hidden
    ? `<p class="sp-guide">${esc(tr(L, "この種は、採集のおそれがあるため、記録がある地域と分布は表示していません。記録そのものはZUKAN（IKIMON株式会社）が保管しています。研究・保全の目的で必要な場合は「報告・リクエスト」からご連絡ください。", "This species is not shown with its regions or distribution because of the risk of collection. The records themselves are kept by ZUKAN (IKIMON Inc.). For research or conservation needs, please contact us via Report / Request."))}</p>`
    : "";
  const zeroHtml = zero
    ? `<p class="sp-guide">${esc(L === "ja" ? "この種の、名前が確認できた記録はまだありません（記録 0件）。" : tr(L, "", `No confirmed records of this species yet (0 records).`))}</p>
       <p class="sp-guide">${esc(tr(L, "記録がないことは、その種がいないことを示しません。", "A lack of records does not mean the species is absent."))}</p>
       ${data.guide ? `<p class="sp-guide">${esc(data.guide)}</p>` : ""}`
    : "";

  const basic = `<section data-species-part="basic">
    ${breadcrumb}
    <h1 class="zk-place-title">${esc(displayName)}</h1>
    <div class="zk-place-meta">${metaParts.join("")}</div>
    ${facts}
    ${hiddenExplanation}
    ${zeroHtml}
  </section>`;

  const recordsSection = data.total > 0
    ? (() => {
        const rep: SpeciesRecent | null = hidden || data.total === 1
          ? null
          : (data.representative ?? (data.heroUrl ? {
              id: "",
              observedAt: data.lastObservedAt ?? "",
              publishedAt: null,
              area: null,
              photoUrl: data.heroUrl,
              title: null,
              mediaKind: null,
            } : null));
        const recent = data.recent.filter((record) => !rep || record.id !== rep.id);
        const repTitle = rep ? safeRecordTitle(rep) : "";
        const repVerb = rep ? mediaVerb(rep.mediaKind, L) : tr(L, "撮影", "Photographed");
        const repDate = rep ? dotDate(rep.observedAt) : "";
        const repMeta = rep ? [rep.area, repDate].filter(Boolean).join("・") : "";
        const repCaption = rep
          ? `${repTitle}${repMeta || repVerb ? `（${[repMeta, repVerb].filter(Boolean).join(" ")}）` : ""}`
          : "";
        const repBlock = rep
          ? `<h2 class="zk-h">${esc(tr(L, "代表の記録", "Representative record"))}</h2>
            <figure class="zk-hero-photo">
              ${thumb(rep.photoUrl, tr(L, "写真なし", "No photo"))}
              ${repCaption ? `<figcaption>${esc(repCaption)}</figcaption>` : ""}
            </figure>
            ${rep.id ? `<p style="margin:10px 0 0"><a class="zk-link" href="${esc(`${prefix}/observations/${encodeURIComponent(rep.id)}`)}">${esc(tr(L, "この記録を見る", "View this record"))}</a></p>` : ""}`
          : "";
        const recentRows = recent.map((record) => {
          const thumbHtml = hidden
            ? thumb(null, tr(L, "写真は、種の保護のため公開していません", "Photos are not shown to protect the species"), true)
            : thumb(record.photoUrl, tr(L, "写真なし", "No photo"));
          return `<a class="zk-record-row" data-species-record="${esc(record.id)}" href="${esc(`${prefix}/observations/${encodeURIComponent(record.id)}`)}">${thumbHtml}<span class="zk-row-main"><span class="zk-row-title">${esc(safeRecordTitle(record))}</span><span class="zk-row-meta" style="display:block">${esc(recordMetaLine(record, L, hidden))}</span></span></a>`;
        }).join("");
        const seeAll = !hidden && data.total > 1
          ? `<a class="zk-link zk-see-all" href="${esc(`${prefix}/search/results?q=${encodeURIComponent(data.name)}`)}">${esc(L === "ja" ? `${data.name}の記録をすべて見る` : tr(L, "", `See all records of ${data.name}`))}</a>`
          : "";
        const recentBlock = recentRows
          ? `<h2 class="zk-h">${esc(tr(L, "最近の記録", "Recent records"))}</h2>${recentRows}${seeAll}`
          : "";
        const distribution = hidden
          ? ""
          : (() => {
              const map = data.areas.length > 0 ? municipalityMapHtml(data.areas, L, data.total <= 1) : "";
              const absence = `<p class="sp-note sp-note-strong" data-absence-note="1">${esc(tr(L, "記録がない場所は、その種がいないことを示しません。", "A place with no records does not mean the species is absent there."))}</p>`;
              const note = map
                ? `<p class="sp-note">${esc(data.total <= 1
                    ? tr(L, "分布は市区町村の範囲までで表示しています。図も市区町村の単位で描いていて、正確な場所は載せていません。", "Distribution is shown only to the municipality level. The map is drawn in municipality units, and exact places are not shown.")
                    : tr(L, "分布は市区町村の範囲までで表示しています。図も市区町村の単位で描いていて、図の地名は記録がある市区町村です。正確な場所は載せていません。", "Distribution is shown only to the municipality level. The map is drawn in municipality units, and the names on the map are the municipalities with records. Exact places are not shown."))}</p>`
                : "";
              return `<h2 class="zk-h">${esc(tr(L, "記録と分布", "Records and distribution"))}</h2>${map}${absence}${note}`;
            })();
        const areaRows = !hidden && data.areas.length > 0
          ? `<h2 class="zk-h">${esc(tr(L, "記録がある地域", "Regions with records"))}</h2>${data.areas.map((area) => {
              const meta = L === "ja" ? `記録 <span class="iv-nb">${area.count}件</span>` : `<span class="iv-nb">${plural(area.count, "record", "records")}</span>`;
              const inner = `${thumb(area.photoUrl ?? null, tr(L, "写真なし", "No photo"))}<span class="zk-row-main"><span class="zk-row-name">${esc(area.area)}</span><span class="zk-row-desc" style="display:block">${meta}</span></span>${options.regionAvailable ? CHEV_ICON : ""}`;
              return options.regionAvailable
                ? `<a class="zk-place-row" data-species-area="${esc(area.area)}" href="${esc(regionPath(L, area.area))}">${inner}</a>`
                : `<div class="zk-place-row" data-species-area="${esc(area.area)}">${inner}</div>`;
            }).join("")}`
          : "";
        return `<section data-species-part="records">${repBlock}${recentBlock}${distribution}${areaRows}</section>`;
      })()
    : "";

  const tips = !hidden && data.total > 0
    ? (() => {
        const invasiveLink = data.invasiveSlug && options.invasiveAvailable
          ? `<a class="rs-callout" data-species-invasive="1" href="${esc(`${prefix}/invasive/${encodeURIComponent(data.invasiveSlug)}`)}"><span class="rs-ct">${esc(tr(L, "外来種としての扱いを見る", "See how it is handled as an invasive species"))}<span class="rs-cs">${esc(tr(L, "区分と根拠、見つかっている場所", "Classification, sources and places found"))}</span></span>${CHEV_ICON}</a>`
          : "";
        const tipText = data.invasiveSlug
          ? tr(L, "外来種に当たる場合があります。見つけても持ち帰らず、他の場所へ動かさないでください。", "This may count as an invasive species. Do not take it home or move it elsewhere.")
          : tr(L, "触れすぎず、そのままの姿を写真に残してください。", "Avoid disturbing it, and keep a photo of it as you found it.");
        return `<section data-species-part="tips"><h2 class="zk-h">${esc(tr(L, "見るときのヒント", "Tips and cautions"))}</h2><p class="sp-guide">${esc(tipText)}</p>${invasiveLink}</section>`;
      })()
    : "";

  const sourceText = hidden
    ? tr(L, "根拠と出典：公開記録から集計しています。件数は、名前が確認できた記録の数です。", "Basis and sources: aggregated from public records. Counts are the number of records with a confirmed name.")
    : zero
      ? tr(L, "根拠と出典：公開記録から集計しています。件数は、名前が確認できた記録の数です。", "Basis and sources: aggregated from public records. Counts are the number of records with a confirmed name.")
      : tr(L, "根拠と出典：公開記録から集計しています。件数は、名前が確認できた記録の数です。分布は市区町村の範囲までで表示し、正確な場所は載せていません。詳しい位置情報はZUKAN（IKIMON株式会社）が保管しています。", "Basis and sources: aggregated from public records. Counts are the number of records with a confirmed name. Distribution is shown only to the municipality level, and exact places are not shown. ZUKAN (IKIMON Inc.) keeps the detailed location information.");
  const sources = `<section data-species-part="sources"><p class="sp-source">${esc(sourceText)}</p></section>`;

  const zeroLinks = zero
    ? `<section class="zk-zero-links"><h2 class="zk-h">${esc(tr(L, "ほかを探す", "Explore elsewhere"))}</h2><a class="zk-link" href="${esc(`${prefix}/search/explore`)}">${esc(tr(L, "分類から探す", "Browse by classification"))}</a><a class="zk-link" href="${esc(`${prefix}/regions`)}">${esc(tr(L, "場所から探す", "Browse by place"))}</a></section>`
    : "";

  const closingText = zero
    ? tr(L, "この種の案内はここまで", "That is all for this species page")
    : tr(L, "この種の記録はここまで", "That is all for the records of this species");
  const signupBand = !options.authenticated
    ? `<div class="zk-signup-band" data-signup-band="1"><p class="zk-band-text">${esc(tr(L, "記録を残すには、アカウントが必要です", "An account is needed to save records"))}</p><a class="zk-link" href="${esc(`${prefix}/register`)}">${esc(tr(L, "アカウントを作る", "Create an account"))}</a></div>`
    : "";

  const body = `<div class="iv-col rs-col" data-species-surface="${esc(hidden ? "hidden" : data.name)}"${hidden ? ' data-species-hidden="1"' : ""}>
    ${headBar(`${prefix}/map`, L)}
    ${basic}
    ${recordsSection}
    ${tips}
    ${sources}
    ${zeroLinks}
    <p class="zk-closing">${esc(closingText)}</p>
    ${signupBand}
  </div>`;

  const description = hidden
    ? tr(L, "この種は、採集のおそれがあるため、記録がある地域と分布は表示していません。記録は公開記録から集計しています。", "This species is shown without its regions or distribution because of the risk of collection. Aggregated from public records.")
    : zero
      ? (L === "ja"
          ? `${data.name}の名前が確認できた記録はまだありません（記録 0件）。記録がないことは、その種がいないことを示しません。`
          : `${data.name}: no confirmed records yet (0 records). A lack of records does not mean the species is absent.`)
      : (L === "ja"
          ? `${data.name}${scientific ? `（${scientific}）` : ""}の公開記録${data.total}件${data.areas.length ? `、記録がある地域${data.areas.length}か所` : ""}。ZUKANの公開記録から集計しています。分布は市区町村の範囲までで、正確な場所は載せていません。`
          : `${data.name}${scientific ? ` (${scientific})` : ""}: ${plural(data.total, "public record", "public records")}${data.areas.length ? ` in ${plural(data.areas.length, "area", "areas")}` : ""}. Aggregated from public records on ZUKAN. Distribution is shown only to the municipality level, and exact places are not shown.`);
  const seoTitle = hidden
    ? tr(L, "（種の名前は伏せています）の記録 | ZUKAN", "Withheld species: records | ZUKAN")
    : zero
      ? tr(L, `${data.name}の記録 | ZUKAN`, `${data.name}: records | ZUKAN`)
      : tr(L, `${data.name}の記録と分布 | ZUKAN`, `${data.name}: records and distribution | ZUKAN`);
  return shell({
    footer: true,
    seo: { title: seoTitle, description, origin: options.origin ?? SEO_DEFAULT_ORIGIN, suffix: `/species/${encodeURIComponent(data.name)}`, image: hidden ? null : data.heroUrl },
    title: displayName,
    extraCss: EXTRA_CSS + SPECIES_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    pathname: canonicalPath,
    body,
    cspNonce: options.cspNonce,
    script: shareScript(L),
  });
}
