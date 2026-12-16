import { isLocationDelayed24Hours } from "./locationPrivacy.js";
import type { AiNoteCountFact } from "./recordAiNote.js";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { NEUTRAL_TAXON_FALLBACK_JA, resolveUnifiedTaxonName } from "./taxonNameResolver";

export type BandQuery = (sql: string, values: unknown[]) => Promise<Array<Record<string, unknown>>>;
export type BandPublicRow = { observation_id: string; public_cell: string; observed_at: string; public_area_label?: string | null; taxon_label?: string | null };
export type BandDeps = {
  query: BandQuery;
  publicRows?: () => Promise<BandPublicRow[]>;
  nowMs: number;
  safeAreaLabel?: (value: unknown) => string | null;
  photoUrls?: (ids: string[]) => Promise<Map<string, string>>;
  batchNames?: (items: Array<{ observationId: string; readmodelTaxonLabel?: string | null }>) => Promise<Map<string, { effectiveTaxonLabel: string | null; displayName: string }>>;
  recordTitles?: (ids: string[]) => Promise<Map<string, { customTitle?: string | null; signboardTitle?: string | null }>>;
};
export type BandViewer = { userId: string | null };
export type RecordCountBand =
  | { kind: "public_place_season"; count: number; text: string; href: string; scope: "public" }
  | { kind: "public_first_place_season"; count: number; text: string; href: string; scope: "public" }
  | { kind: "owner_total_milestone"; count: number; text: string; href: null; scope: "owner" }
  | { kind: "owner_place_nth"; count: number; text: string; href: null; scope: "owner" }
  | { kind: "owner_first_place_type"; count: null; text: string; href: null; scope: "owner" };
export type PlaceSeasonList = { count: number; anchorId: string; seasonLabel: string; placeLabel: string; items: Array<{ visitId: string; observedAt: string; displayName: string; thumbnailUrl: string | null; href: string }> };

export const BAND_MIN_PUBLIC_COUNT = 3;
const PLACE_TYPE_LABELS: Record<string, string> = { water_edge: "水辺", wetland: "湿地", coast: "海岸", woodland: "林の中", grassland_urban_edge: "草地と市街地の境界", urban: "市街地" };
const SEASON_LABELS: Record<string, string> = { spring: "春", summer: "夏", autumn: "秋", winter: "冬" };
const FALLBACK_PLACE_LABEL = "このあたり（およそ半径3km）";

export function parseBandCell(value: string): { lat: number; lng: number } | null {
  if (!value || value === "hidden") return null;
  const [latRaw, lngRaw] = value.replace(/^cell:/, "").split(",");
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  return latRaw !== undefined && lngRaw !== undefined && latRaw.trim() !== "" && lngRaw.trim() !== "" && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function observedMonth(observedAt: string): number | null {
  const m = /^(\d{4})-(\d{2})/.exec(observedAt);
  if (m) {
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? month : null;
  }
  const ms = Date.parse(observedAt);
  return Number.isFinite(ms) ? new Date(ms).getUTCMonth() + 1 : null;
}

export function seasonOf(observedAt: string, lat: number): { key: string; label: string } | null {
  const month = observedMonth(observedAt);
  if (month === null) return null;
  if (Math.abs(lat) < 23.5) return { key: `m${month}`, label: `${month}月` };
  const north = month >= 3 && month <= 5 ? "spring" : month >= 6 && month <= 8 ? "summer" : month >= 9 && month <= 11 ? "autumn" : "winter";
  const flip: Record<string, string> = { spring: "autumn", summer: "winter", autumn: "spring", winter: "summer" };
  const key = lat >= 0 ? north : flip[north]!;
  return { key, label: SEASON_LABELS[key]! };
}

export function placeSeasonKeyOf(row: Pick<BandPublicRow, "public_cell" | "observed_at">): { cell: string; season: { key: string; label: string } } | null {
  const cell = parseBandCell(row.public_cell);
  if (!cell) return null;
  const season = seasonOf(row.observed_at, cell.lat);
  return season ? { cell: row.public_cell, season } : null;
}

export function filterPlaceSeasonRows<T extends BandPublicRow>(rows: T[], anchor: Pick<BandPublicRow, "public_cell" | "observed_at">, nowMs: number): T[] {
  const key = placeSeasonKeyOf(anchor);
  if (!key) return [];
  return rows.filter((row) => {
    if (row.public_cell !== key.cell) return false;
    if (isLocationDelayed24Hours(row.observed_at, nowMs)) return false;
    return placeSeasonKeyOf(row)?.season.key === key.season.key;
  });
}

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const missingSchema = (error: unknown) => error instanceof Error && /no such table|no such column/i.test(error.message);

export async function eligiblePublicIds(query: BandQuery, ids: string[]): Promise<Set<string>> {
  const eligible = new Set<string>();
  for (const part of chunk([...new Set(ids)], 80)) {
    const marks = part.map(() => "?").join(",");
    const base = `SELECT o.observation_id AS id FROM observations o
      WHERE o.observation_id IN (${marks}) AND ${publicReadmodelGateSql("o")} AND o.emergency_hidden = 0 AND o.public_cell <> 'hidden'
        AND NOT EXISTS (SELECT 1 FROM observation_data_rights r WHERE r.visit_id = o.observation_id AND r.withdrawal_status IS NOT NULL AND r.withdrawal_status <> 'active')`;
    const civic = ` AND NOT EXISTS (SELECT 1 FROM civic_observation_contexts c WHERE c.visit_id = o.observation_id
        AND (COALESCE(c.risk_lane, 'normal') <> 'normal' OR COALESCE(c.audience_scope, 'private') <> 'public' OR COALESCE(c.public_precision, 'municipality') NOT IN ('municipality', 'mesh')))`;
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await query(base + civic, part);
    } catch (error) {
      if (!missingSchema(error) || !/civic_observation_contexts/i.test(String((error as Error).message))) throw error;
      rows = await query(base, part);
    }
    for (const row of rows) eligible.add(String(row.id));
  }
  return eligible;
}

type Resolved = { anchor: BandPublicRow; rows: BandPublicRow[]; seasonLabel: string; placeLabel: string };

async function readmodelRows(query: BandQuery, where: string, values: unknown[]): Promise<BandPublicRow[]> {
  const select = (labelColumn: string) =>
    query(
      `SELECT observation_id, public_cell, observed_at, taxon_label, ${labelColumn} AS public_area_label
         FROM readmodel_public_observations
        WHERE ${where}`,
      values,
    );
  let rows: Array<Record<string, unknown>>;
  try {
    rows = await select("public_area_label");
  } catch (error) {
    if (!(error instanceof Error) || !/no such column: public_area_label/i.test(error.message)) throw error;
    rows = await select("NULL");
  }
  return rows.map((row) => ({
    observation_id: String(row.observation_id ?? ""),
    public_cell: String(row.public_cell ?? ""),
    observed_at: String(row.observed_at ?? ""),
    taxon_label: typeof row.taxon_label === "string" ? row.taxon_label : null,
    public_area_label: typeof row.public_area_label === "string" ? row.public_area_label : null,
  }));
}

async function resolvePlaceSeason(deps: BandDeps, recordId: string): Promise<Resolved | null> {
  const anchor = (await readmodelRows(deps.query, "observation_id = ? LIMIT 1", [recordId]))[0];
  if (!anchor) return null;
  const key = placeSeasonKeyOf(anchor);
  if (!key) return null;
  const sameCell = await readmodelRows(deps.query, "public_cell = ? ORDER BY observed_at DESC LIMIT 5000", [key.cell]);
  const candidates = filterPlaceSeasonRows(sameCell, anchor, deps.nowMs);
  const ok = await eligiblePublicIds(deps.query, candidates.map((row) => row.observation_id));
  const seen = new Set<string>();
  const rows = candidates.filter((row) => {
    if (!ok.has(row.observation_id) || seen.has(row.observation_id)) return false;
    seen.add(row.observation_id);
    return true;
  });
  if (!seen.has(recordId)) return null;
  const labelOf = deps.safeAreaLabel ?? ((v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null));
  const placeLabel = rows.map((row) => labelOf(row.public_area_label)).find((v): v is string => Boolean(v)) ?? FALLBACK_PLACE_LABEL;
  return { anchor, rows, seasonLabel: key.season.label, placeLabel };
}

export const AI_NOTE_PLACE_SEASON_COUNT_ID = "count:place-season";

export const AI_NOTE_COUNT_MIN_POSTERS = 2;
export const AI_NOTE_COUNT_MIN_DATES = 2;
export const AI_NOTE_PLACE_SEASON_COUNT_LABEL = "この場所とこの季節の公開記録";

async function ownersOf(query: BandQuery, ids: string[]): Promise<Map<string, string>> {
  const owners = new Map<string, string>();
  for (const part of chunk([...new Set(ids)], 80)) {
    const rows = await query(`SELECT observation_id AS id, owner_user_id AS owner FROM observations WHERE observation_id IN (${part.map(() => "?").join(",")})`, part);
    for (const row of rows) owners.set(String(row.id), String(row.owner ?? ""));
  }
  return owners;
}

const spread = (rows: BandPublicRow[], owners: Map<string, string>) => ({
  posters: new Set(rows.map((row) => owners.get(row.observation_id)).filter((value): value is string => Boolean(value))).size,
  dates: new Set(rows.map((row) => row.observed_at.slice(0, 10))).size,
});
const meaningfulSpread = (rows: BandPublicRow[], owners: Map<string, string>): boolean => {
  const { posters, dates } = spread(rows, owners);
  return posters >= AI_NOTE_COUNT_MIN_POSTERS && dates >= AI_NOTE_COUNT_MIN_DATES;
};

async function recordOrganismNames(query: BandQuery, recordId: string): Promise<string[]> {
  try {
    const rows = await query(
      `SELECT s.proposed_name AS ai_name, c.accepted_name AS accepted_name
         FROM record_observations ro
         LEFT JOIN observation_ai_suggestions s ON s.observation_id = ro.observation_id AND s.suggestion_status = 'active'
         LEFT JOIN observation_identification_claims c ON c.observation_id = ro.observation_id AND c.identification_id = ro.accepted_identification_id
        WHERE ro.record_runtime = 'cloudflare_d1' AND ro.record_id = ? AND ro.lifecycle_status = 'active'`,
      [recordId],
    );
    return [...new Set(rows.flatMap((row) => [row.accepted_name, row.ai_name]).filter((value): value is string => typeof value === "string" && value.trim() !== "").map((value) => value.trim()))];
  } catch {
    return [];
  }
}

export async function readPlaceSeasonCountFacts(deps: BandDeps, recordId: string): Promise<AiNoteCountFact[]> {
  try {
    const resolved = await resolvePlaceSeason(deps, recordId);
    if (!resolved || resolved.rows.length < BAND_MIN_PUBLIC_COUNT) return [];
    const owners = await ownersOf(deps.query, resolved.rows.map((row) => row.observation_id));
    for (const name of await recordOrganismNames(deps.query, recordId)) {
      const same = resolved.rows.filter((row) => row.taxon_label?.trim() === name);
      if (same.length >= AI_NOTE_COUNT_MIN_POSTERS && meaningfulSpread(same, owners)) {
        return [{ id: AI_NOTE_PLACE_SEASON_COUNT_ID, label: `この場所とこの季節の「${name}」の公開記録`, count: same.length }];
      }
    }
    if (!meaningfulSpread(resolved.rows, owners)) return [];
    return [{ id: AI_NOTE_PLACE_SEASON_COUNT_ID, label: AI_NOTE_PLACE_SEASON_COUNT_LABEL, count: resolved.rows.length }];
  } catch {
    return [];
  }
}

export const placeSeasonHref = (recordId: string) => `/api/v1/records/${encodeURIComponent(recordId)}/place-season`;

const earliestRow = (rows: BandPublicRow[]): BandPublicRow | null =>
  [...rows].sort((a, b) => a.observed_at.localeCompare(b.observed_at) || a.observation_id.localeCompare(b.observation_id))[0] ?? null;

const normalizeReadmodelTaxonLabel = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return !trimmed || trimmed === NEUTRAL_TAXON_FALLBACK_JA ? null : trimmed;
};

const SCENE_FIELD_MAPPINGS: Array<[string, Record<string, string>]> = [
  ["place_type", { water_edge: "water", wetland: "wetland", coast: "coast", woodland: "trees_shrubs", urban: "urban", grassland_urban_edge: "low_grass" }],
  ["contact_surface", { water: "water", soil_gravel_litter: "soil", soil: "soil", plant: "plant", rock: "rock", artificial: "artificial" }],
  ["surrounding_cover", { water: "water", low_grass: "low_grass", trees_shrubs: "trees_shrubs", bare_ground: "bare_ground", built_surface: "built_surface" }],
];
const SCENE_NOUN_LABELS_JA: Record<string, string> = {
  water: "水面",
  low_grass: "草むら",
  trees_shrubs: "樹木・低木",
  bare_ground: "地面",
  built_surface: "舗装・構造物",
  soil: "土",
  plant: "植物",
  rock: "岩・石",
  artificial: "人工物",
  urban: "建物",
  coast: "海岸",
  wetland: "湿地",
};
const GENERIC_SCENE_NOUN = /不明|未決定|記録|候補|可能性|自然|生きもの|対象|AI/u;

async function latestEnvironment(query: BandQuery, occurrenceId: string): Promise<Record<string, unknown> | null> {
  try {
    const rows = await query("SELECT structured_json FROM observation_environment_records WHERE occurrence_id = ? ORDER BY created_at DESC LIMIT 1", [occurrenceId]);
    const raw = rows[0]?.structured_json;
    if (typeof raw !== "string") return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function derivedSceneNouns(environment: Record<string, unknown> | null): string[] {
  if (!environment) return [];
  const keys = SCENE_FIELD_MAPPINGS.flatMap(([field, values]) => {
    if (environment[`${field}_source`] !== "derived") return [];
    const key = values[String(environment[field] ?? "")];
    return key ? [key] : [];
  });
  return [...new Set(keys)].map((key) => SCENE_NOUN_LABELS_JA[key] ?? "").filter((name) => name.length >= 1 && name.length <= 9 && !GENERIC_SCENE_NOUN.test(name));
}

function sceneNamePart(nouns: string[]): string | null {
  const first = nouns[0];
  if (!first) return null;
  const second = nouns[1];
  return second && first.length + 1 + second.length <= 9 ? `${first}と${second}` : first;
}

function dateNamePart(observedAt: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(observedAt);
  if (!match) return null;
  return `${Number(match[2])}月${Number(match[3])}日`;
}

async function sceneFallbackDisplayName(query: BandQuery, recordId: string, observedAt: string): Promise<string | null> {
  const environment = await latestEnvironment(query, recordId);
  return sceneNamePart(derivedSceneNouns(environment)) ?? dateNamePart(observedAt);
}

export async function readPlaceSeasonList(deps: BandDeps, recordId: string): Promise<PlaceSeasonList | null> {
  const resolved = await resolvePlaceSeason(deps, recordId);
  if (!resolved) return null;
  if (resolved.rows.length < BAND_MIN_PUBLIC_COUNT && !(resolved.rows.length >= 2 && earliestRow(resolved.rows)?.observation_id === recordId)) return null;
  const sorted = [...resolved.rows].sort((a, b) => b.observed_at.localeCompare(a.observed_at) || a.observation_id.localeCompare(b.observation_id));
  const ids = sorted.map((row) => row.observation_id).filter((id, index, all) => all.indexOf(id) === index);
  const labeledRows = sorted.map((row) => ({ row, readmodelTaxonLabel: normalizeReadmodelTaxonLabel(row.taxon_label) }));
  const [photoMap, nameMap, titleMap]: [
    Map<string, string> | null,
    Map<string, { effectiveTaxonLabel: string | null; displayName: string }> | null,
    Map<string, { customTitle?: string | null; signboardTitle?: string | null }> | null,
  ] = await Promise.all([
    deps.photoUrls ? deps.photoUrls(ids) : Promise.resolve(null),
    deps.batchNames
      ? deps.batchNames(labeledRows.map(({ row, readmodelTaxonLabel }) => ({ observationId: row.observation_id, readmodelTaxonLabel })))
      : Promise.resolve(null),
    deps.recordTitles ? deps.recordTitles(ids) : Promise.resolve(null),
  ]);
  const items: PlaceSeasonList["items"] = [];
  for (const { row, readmodelTaxonLabel } of labeledRows) {
    const name = nameMap?.get(row.observation_id) ?? resolveUnifiedTaxonName({ readmodelTaxonLabel });
    const titles = titleMap?.get(row.observation_id);
    const customTitle = typeof titles?.customTitle === "string" ? titles.customTitle.trim() : "";
    const signboardTitle = typeof titles?.signboardTitle === "string" ? titles.signboardTitle.trim() : "";
    const resolvedName = customTitle
      ? customTitle
      : name.effectiveTaxonLabel !== null
        ? name.effectiveTaxonLabel
        : signboardTitle || name.displayName;
    const needsSceneFallback = !customTitle && name.effectiveTaxonLabel === null && !signboardTitle && resolvedName === NEUTRAL_TAXON_FALLBACK_JA;
    items.push({
      visitId: row.observation_id,
      observedAt: row.observed_at.slice(0, 10),
      displayName: needsSceneFallback ? (await sceneFallbackDisplayName(deps.query, row.observation_id, row.observed_at)) ?? resolvedName : resolvedName,
      thumbnailUrl: photoMap?.get(row.observation_id) ?? null,
      href: `/observations/${encodeURIComponent(row.observation_id)}`,
    });
  }
  return {
    count: sorted.length,
    anchorId: recordId,
    seasonLabel: resolved.seasonLabel,
    placeLabel: resolved.placeLabel,
    items,
  };
}

type OwnerRecord = { id: string; observedAt: string; cell: string; placeType: string | null };

async function ownerRecords(query: BandQuery, ownerId: string): Promise<OwnerRecord[]> {
  const rows = await query(
    `SELECT o.observation_id AS id, o.observed_at AS observed_at, o.public_cell AS cell,
            (SELECT er.structured_json FROM observation_environment_records er WHERE er.occurrence_id = o.observation_id ORDER BY er.created_at DESC LIMIT 1) AS env
       FROM observations o
      WHERE o.owner_user_id = ? AND o.emergency_hidden = 0
        AND NOT EXISTS (SELECT 1 FROM observation_data_rights r WHERE r.visit_id = o.observation_id AND r.withdrawal_status IS NOT NULL AND r.withdrawal_status <> 'active')
      ORDER BY o.observed_at ASC, o.observation_id ASC
      LIMIT 5000`,
    [ownerId],
  ).catch((error) => {
    if (!missingSchema(error)) throw error;
    return query(
      `SELECT o.observation_id AS id, o.observed_at AS observed_at, o.public_cell AS cell, NULL AS env FROM observations o
        WHERE o.owner_user_id = ? AND o.emergency_hidden = 0 ORDER BY o.observed_at ASC, o.observation_id ASC LIMIT 5000`,
      [ownerId],
    );
  });
  return rows.map((row) => {
    let placeType: string | null = null;
    try {
      const parsed = typeof row.env === "string" ? JSON.parse(row.env) : null;
      const value = parsed && typeof parsed.place_type === "string" ? parsed.place_type : null;
      placeType = value && value !== "unknown" ? value : null;
    } catch {
      placeType = null;
    }
    return { id: String(row.id), observedAt: String(row.observed_at), cell: String(row.cell ?? ""), placeType };
  });
}

export async function computeRecordCountBand(deps: BandDeps, recordId: string, viewer: BandViewer): Promise<RecordCountBand | null> {
  const resolved = await resolvePlaceSeason(deps, recordId);
  if (resolved && resolved.rows.length >= BAND_MIN_PUBLIC_COUNT) {
    const count = resolved.rows.length;
    const newest = [...resolved.rows].sort((a, b) => b.observed_at.localeCompare(a.observed_at) || b.observation_id.localeCompare(a.observation_id))[0]!;
    const unit = `${resolved.placeLabel}の${resolved.seasonLabel}の記録`;
    const ownerOfAnchor = viewer.userId ? await ownsRecord(deps.query, viewer.userId, recordId) : false;
    const text = ownerOfAnchor && newest.observation_id === recordId ? `この記録で、${unit}が${count}件になりました` : `${unit}は、いま${count}件あります`;
    return { kind: "public_place_season", count, text, href: placeSeasonHref(recordId), scope: "public" };
  }
  if (resolved && resolved.rows.length >= 2 && earliestRow(resolved.rows)?.observation_id === recordId) {
    return {
      kind: "public_first_place_season",
      count: resolved.rows.length,
      text: `この記録は、${resolved.placeLabel}で初めての${resolved.seasonLabel}の記録です`,
      href: placeSeasonHref(recordId),
      scope: "public",
    };
  }
  if (!viewer.userId || !(await ownsRecord(deps.query, viewer.userId, recordId))) return null;
  const mine = await ownerRecords(deps.query, viewer.userId);
  const self = mine.find((row) => row.id === recordId);
  if (!self) return null;
  const order = (a: OwnerRecord, b: OwnerRecord) => a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id);
  const orderedMine = [...mine].sort(order);
  if (orderedMine[orderedMine.length - 1]?.id === recordId && mine.length >= 10 && mine.length % 10 === 0) {
    return { kind: "owner_total_milestone", count: mine.length, text: `あなたの記録が、全部で${mine.length}件になりました`, href: null, scope: "owner" };
  }
  if (self.cell && self.cell !== "hidden") {
    const here = mine.filter((row) => row.cell === self.cell).sort(order);
    if (here.length >= 2) {
      const nth = here.findIndex((row) => row.id === recordId) + 1;
      const latest = here[here.length - 1]!.id === recordId;
      return { kind: "owner_place_nth", count: nth, text: latest ? `あなたのこの場所の記録は、これで${nth}件目です` : `あなたのこの場所の${nth}件目の記録です`, href: null, scope: "owner" };
    }
  }
  if (self.placeType && PLACE_TYPE_LABELS[self.placeType]) {
    const earlier = mine.filter((row) => row.id !== recordId && row.placeType === self.placeType && order(row, self) < 0);
    if (earlier.length === 0) {
      return { kind: "owner_first_place_type", count: null, text: `あなたの記録では、初めての${PLACE_TYPE_LABELS[self.placeType]}です`, href: null, scope: "owner" };
    }
  }
  return null;
}

async function ownsRecord(query: BandQuery, userId: string, recordId: string): Promise<boolean> {
  const rows = await query("SELECT 1 AS ok FROM observations WHERE observation_id = ? AND owner_user_id = ? LIMIT 1", [recordId, userId]);
  return rows.length > 0;
}

export type BandSessionReader = () => Promise<{ userId: string; banned?: boolean } | null>;

const NO_STORE = { "cache-control": "private, no-store", "content-type": "application/json; charset=utf-8" };
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: NO_STORE });

const escapeBandHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");

export function renderPlaceSeasonListHtml(list: PlaceSeasonList): string {
  const title = `${list.placeLabel}の${list.seasonLabel}の記録`;
  const formatDate = (value: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : value;
  };
  const items = list.items.map((item) => {
    const badge = item.visitId === list.anchorId ? `<span class="ps-badge">この記録</span>` : "";
    const photo = item.thumbnailUrl ? `<img src="${escapeBandHtml(item.thumbnailUrl)}" alt="" loading="lazy">` : "";
    return `<a class="ps-card" href="/ja${escapeBandHtml(item.href)}"><span class="ps-photo">${photo}${badge}</span><span class="ps-name">${escapeBandHtml(item.displayName ?? "")}</span><span class="ps-date">${escapeBandHtml(formatDate(item.observedAt))}</span></a>`;
  }).join("");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeBandHtml(title)} | ZUKAN</title><style>*{box-sizing:border-box}body{margin:0;background:#F7F7F3;color:#17211B;font:16px/1.6 "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif}a{color:#143F2E;text-decoration:none}.ps-head{background:#fff;border-bottom:1px solid #E3E7DF}.ps-head-in{max-width:1080px;margin:0 auto;padding:10px 16px;display:flex;align-items:center}.ps-head img{height:26px;width:auto;display:block}.ps-main{max-width:1080px;margin:0 auto;padding:20px 16px 48px}.ps-back{display:inline-block;font-size:14px;margin-bottom:14px}.ps-back:visited{color:#143F2E}h1{margin:0;font-size:24px;line-height:1.4}.ps-sub{margin:6px 0 20px;color:#55615A;font-size:14px}.ps-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:20px 14px}@media (min-width:760px){.ps-grid{grid-template-columns:repeat(4,1fr);gap:26px 18px}}.ps-card{display:block}.ps-photo{position:relative;display:block;border-radius:12px;overflow:hidden;background:#E3E7DF;aspect-ratio:4/3}.ps-photo img{width:100%;height:100%;object-fit:cover;display:block}.ps-badge{position:absolute;left:8px;top:8px;background:#143F2E;color:#fff;font-size:11px;line-height:1;padding:5px 8px;border-radius:999px}.ps-name{display:block;margin-top:8px;font-size:15px;font-weight:600;line-height:1.45;color:#17211B}.ps-date{display:block;margin-top:2px;font-size:12px;color:#55615A}.ps-card:visited .ps-name{color:#17211B}</style></head><body><header class="ps-head"><div class="ps-head-in"><img src="/assets/brand/zukan-symbol-v2.svg" alt="ZUKAN"></div></header><main class="ps-main" data-place-season-list><a class="ps-back" href="/ja/observations/${encodeURIComponent(list.anchorId)}">← 記録にもどる</a><h1>${escapeBandHtml(title)}</h1><p class="ps-sub">同じ場所・同じ季節に公開された記録 ${list.count}件</p><div class="ps-grid">${items}</div></main></body></html>`;
}

export async function handleRecordCountBandRoute(deps: BandDeps, readSession: BandSessionReader, pathname: string, renderHtml?: (list: PlaceSeasonList) => Response): Promise<Response | null> {
  const match = /^\/api\/v1\/records\/([^/]+)\/(count-band|place-season)$/.exec(pathname);
  if (!match) return null;
  const recordId = decodeURIComponent(match[1]!);
  if (recordId.length > 160) return respond({ ok: false, error: "not_found" }, 404);
  if (match[2] === "place-season") {
    const list = await readPlaceSeasonList(deps, recordId);
    if (list && renderHtml) return renderHtml(list);
    return list ? respond({ ok: true, ...list }) : respond({ ok: false, error: "not_found" }, 404);
  }
  const session = await readSession().catch(() => null);
  const band = await computeRecordCountBand(deps, recordId, { userId: session && !session.banned ? session.userId : null });
  return respond({ ok: true, band });
}
