import type { Env } from "./core/env";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { cellGridDeg, disclosePublicLocation } from "./recordPublicLocation";
import { NEUTRAL_TAXON_FALLBACK_JA } from "./taxonNameResolver";
import { MAP_PLACE_SUMMARY_NEW_PAIR_LIMIT } from "./zukanMapPlaceSummary";
import {
  BUFFER_BBOX_LAT_DEG,
  BUFFER_BBOX_LNG_DEG,
  PLACE_ATLAS_GEOMETRY_BUFFER_M,
  parsePlaceAtlasGeometry,
  placeAtlasGeometryWithinRuntimeBudget,
  pointNearPlaceAtlasGeometry,
} from "./placeAtlasProfileNative";

export type ChronicleTitleEntry = { customTitle: string | null; signboardTitle: string | null };

export type ChronicleDeps = {
  candidates: (placeId: string) => Promise<Array<{ id: string; observedAt: string; publicCell: string | null }>>;
  confirmed: (placeId: string) => Promise<Array<{ id: string; observedAt: string; publicCell: string | null }>>;
  names: (items: Array<{ observationId: string }>) => Promise<Map<string, { effectiveTaxonLabel: string | null; displayName: string; isAwaitingId: boolean }>>;
  photoUrls: (ids: string[]) => Promise<Map<string, string | null>>;
  recordTitles: (recordId: string) => Promise<ChronicleTitleEntry>;
  titleIndex?: (recordIds: string[]) => Promise<Map<string, ChronicleTitleEntry>>;
  saveTitleIndex?: (entries: Map<string, ChronicleTitleEntry>) => Promise<void>;
  nowMs: () => number;
};

export type ChronicleItem = {
  recordId: string;
  observedAt: string;
  dayKey: string;
  title: string;
  kind: "organism" | "unidentified" | "record";
  thumbnailUrl: string | null;
  href: string;
  firstDiscovery: boolean;
};

export type ChronicleViewItem = {
  observedAt: string;
  title: string;
  href: string;
  thumbUrl: string | null;
  kind: "organism" | "unidentified" | null;
  tags: string[];
};

const toViewItem = (item: ChronicleItem): ChronicleViewItem => ({
  observedAt: item.observedAt,
  title: item.title,
  href: item.href,
  thumbUrl: item.thumbnailUrl,
  kind: item.kind === "record" ? null : item.kind,
  tags: item.firstDiscovery ? ["第一発見"] : [],
});

export function toChronicleViewItems(items: ChronicleItem[]): ChronicleViewItem[] {
  const unidentifiedByDay = new Map<string, ChronicleItem[]>();
  for (const item of items) {
    if (item.kind !== "unidentified") continue;
    const group = unidentifiedByDay.get(item.dayKey);
    if (group) group.push(item);
    else unidentifiedByDay.set(item.dayKey, [item]);
  }
  const out: ChronicleViewItem[] = [];
  for (const item of items) {
    if (item.kind !== "unidentified") {
      out.push(toViewItem(item));
      continue;
    }
    const group = unidentifiedByDay.get(item.dayKey)!;
    if (group.length < 2) {
      out.push(toViewItem(item));
      continue;
    }
    if (group[0] !== item) continue;
    out.push({
      observedAt: item.observedAt,
      title: `未同定の記録（この日${group.length}件）`,
      href: item.href,
      thumbUrl: item.thumbnailUrl,
      kind: "unidentified",
      tags: [],
    });
  }
  return out;
}

export const PLACE_CHRONICLE_DEFAULT_LIMIT = 100;

const orderNewestFirst = (a: { id: string; observedAt: string }, b: { id: string; observedAt: string }): number =>
  b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id);

const orderOldestFirst = (a: { id: string; observedAt: string }, b: { id: string; observedAt: string }): number =>
  a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id);

const normalizeDisplayName = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return !trimmed || trimmed === NEUTRAL_TAXON_FALLBACK_JA ? null : trimmed;
};

const normalizeTitle = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return trimmed || null;
};

const INDEXED_TITLE_QUERY_LIMIT = 80;

const loadTitleEntriesFromR2 = async (deps: ChronicleDeps, ids: string[]): Promise<Map<string, ChronicleTitleEntry>> => {
  const pairs = await Promise.all(ids.map(async (id) => [id, await deps.recordTitles(id)] as const));
  return new Map(pairs);
};

const resolveChronicleTitles = async (deps: ChronicleDeps, ids: string[]): Promise<Map<string, ChronicleTitleEntry>> => {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return new Map();
  if (!deps.titleIndex) return loadTitleEntriesFromR2(deps, uniqueIds);
  let indexed: Map<string, ChronicleTitleEntry> | null = null;
  try {
    indexed = await deps.titleIndex(uniqueIds);
  } catch {
    indexed = null;
  }
  if (!indexed) return loadTitleEntriesFromR2(deps, uniqueIds);
  const titleMap = new Map<string, ChronicleTitleEntry>();
  const missing: string[] = [];
  for (const id of uniqueIds) {
    const entry = indexed.get(id);
    if (entry !== undefined) titleMap.set(id, entry);
    else missing.push(id);
  }
  if (missing.length === 0) return titleMap;
  const resolved = await loadTitleEntriesFromR2(deps, missing);
  for (const [id, entry] of resolved) titleMap.set(id, entry);
  if (deps.saveTitleIndex) {
    try {
      await deps.saveTitleIndex(resolved);
    } catch {}
  }
  return titleMap;
};

export async function loadRecordTitleIndex(db: Env["OBS_DB"], recordIds: string[]): Promise<Map<string, ChronicleTitleEntry>> {
  const out = new Map<string, ChronicleTitleEntry>();
  const ids = [...new Set(recordIds)];
  if (ids.length === 0) return out;
  const rows =
    ids.length <= INDEXED_TITLE_QUERY_LIMIT
      ? (
          await db
            .prepare(
              `SELECT observation_id, custom_title, signboard_title
                 FROM record_title_index
                WHERE observation_id IN (${ids.map(() => "?").join(", ")})`,
            )
            .bind(...ids)
            .all<{ observation_id: string; custom_title: string | null; signboard_title: string | null }>()
        ).results ?? []
      : (
          await db
            .prepare(
              `SELECT observation_id, custom_title, signboard_title
                 FROM record_title_index
                WHERE observation_id IN (SELECT value FROM json_each(?))`,
            )
            .bind(JSON.stringify(ids))
            .all<{ observation_id: string; custom_title: string | null; signboard_title: string | null }>()
        ).results ?? [];
  for (const row of rows) {
    out.set(String(row.observation_id), {
      customTitle: row.custom_title === null || row.custom_title === undefined ? null : String(row.custom_title),
      signboardTitle: row.signboard_title === null || row.signboard_title === undefined ? null : String(row.signboard_title),
    });
  }
  return out;
}

export async function saveRecordTitleIndex(
  db: Env["OBS_DB"],
  entries: Map<string, ChronicleTitleEntry>,
  updatedAt: string = new Date().toISOString(),
): Promise<void> {
  if (entries.size === 0) return;
  const payload = JSON.stringify(
    [...entries.entries()].map(([id, entry]) => ({
      id,
      customTitle: normalizeTitle(entry.customTitle),
      signboardTitle: normalizeTitle(entry.signboardTitle),
    })),
  );
  await db
    .prepare(
      `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.customTitle'), json_extract(value, '$.signboardTitle'), ?
         FROM json_each(?) AS entry
        WHERE true
       ON CONFLICT(observation_id) DO UPDATE SET
         custom_title = excluded.custom_title,
         signboard_title = excluded.signboard_title,
         updated_at = excluded.updated_at`,
    )
    .bind(updatedAt, payload)
    .run();
}

export async function writeRecordTitleIndexCustomTitle(
  db: Env["OBS_DB"],
  observationId: string,
  customTitle: string | null,
  signboardTitleForInsert: string | null,
  updatedAt: string = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(observation_id) DO UPDATE SET
         custom_title = excluded.custom_title,
         updated_at = excluded.updated_at`,
    )
    .bind(observationId, normalizeTitle(customTitle), normalizeTitle(signboardTitleForInsert), updatedAt)
    .run();
}

export async function writeRecordTitleIndexSignboardTitle(
  db: Env["OBS_DB"],
  observationId: string,
  signboardTitle: string | null,
  customTitleForInsert: string | null,
  updatedAt: string = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO record_title_index (observation_id, custom_title, signboard_title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(observation_id) DO UPDATE SET
         signboard_title = excluded.signboard_title,
         updated_at = excluded.updated_at`,
    )
    .bind(observationId, normalizeTitle(customTitleForInsert), normalizeTitle(signboardTitle), updatedAt)
    .run();
}

const dateFormTitle = (observedAt: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(observedAt);
  return match ? `${Number(match[2])}月${Number(match[3])}日の記録` : "記録";
};

export async function readPlaceChronicle(
  deps: ChronicleDeps,
  placeId: string,
  limit: number = PLACE_CHRONICLE_DEFAULT_LIMIT,
): Promise<{ placeId: string; count: number; items: ChronicleItem[] }> {
  const [candidates, confirmed] = await Promise.all([deps.candidates(placeId), deps.confirmed(placeId)]);
  const nowMs = deps.nowMs();
  const confirmedIds = new Set(confirmed.map((row) => row.id));
  const eligible = [...candidates, ...confirmed]
    .map((row) => ({ ...row, confirmedPath: confirmedIds.has(row.id) }))
    .filter(
      (row) =>
        disclosePublicLocation({ publicCell: row.publicCell, observedAt: row.observedAt, nowMs }).status !== "withheld" &&
        (row.confirmedPath || cellGridDeg(row.publicCell ?? "") === 0.01),
    );
  const byId = new Map<string, { id: string; observedAt: string; publicCell: string | null }>();
  for (const row of eligible) {
    if (!byId.has(row.id)) byId.set(row.id, { id: row.id, observedAt: row.observedAt, publicCell: row.publicCell });
  }
  const sorted = [...byId.values()].sort(orderNewestFirst);
  const count = sorted.length;
  const earliest = [...byId.values()].sort(orderOldestFirst)[0];
  const page = sorted.slice(0, limit);
  const pageIds = new Set(page.map((row) => row.id));
  const rows = earliest !== undefined && !pageIds.has(earliest.id) ? [...page, earliest] : page;
  const ids = rows.map((row) => row.id);
  const [nameMap, photoMap, titleMap] = await Promise.all([
    deps.names(rows.map((row) => ({ observationId: row.id }))),
    deps.photoUrls(ids),
    resolveChronicleTitles(deps, ids),
  ]);
  const items = rows.map((row): ChronicleItem => {
    const name = nameMap.get(row.id);
    const titles = titleMap.get(row.id);
    const customTitle = (titles?.customTitle ?? "").trim() || null;
    const effectiveTaxonLabel = name?.effectiveTaxonLabel ?? null;
    const signboardTitle = (titles?.signboardTitle ?? "").trim() || null;
    const displayName = normalizeDisplayName(name?.displayName);
    const title = customTitle ?? effectiveTaxonLabel ?? signboardTitle ?? displayName ?? dateFormTitle(row.observedAt);
    const kind = effectiveTaxonLabel !== null ? "organism" : name?.isAwaitingId ? "unidentified" : "record";
    return {
      recordId: row.id,
      observedAt: row.observedAt,
      dayKey: row.observedAt.slice(0, 10),
      title,
      kind,
      thumbnailUrl: photoMap.get(row.id) ?? null,
      href: `/ja/observations/${row.id}`,
      firstDiscovery: earliest !== undefined && row.id === earliest.id,
    };
  });
  return { placeId, count, items };
}

export async function loadChronicleCandidates(db: Env["OBS_DB"], placeId: string): Promise<Array<{ id: string; observedAt: string; publicCell: string | null }>> {
  try {
    const pairs =
      (
        await db
          .prepare(
            `SELECT o.observation_id AS record_id, o.exact_lat AS lat, o.exact_lng AS lng,
                    o.observed_at AS observed_at, rm.public_cell AS public_cell, b.boundary_geojson AS geojson
               FROM place_boundaries b
               JOIN places p
                 ON p.place_id = b.place_id
                AND p.public_profile_status = 'published'
               JOIN observations o
                 ON o.exact_lat BETWEEN b.bbox_south - ? AND b.bbox_north + ?
                AND o.exact_lng BETWEEN b.bbox_west - ? AND b.bbox_east + ?
               JOIN readmodel_public_observations rm
                 ON rm.observation_id = o.observation_id
              WHERE b.place_id = ?
                AND b.is_primary = 1
                AND b.valid_to IS NULL
                AND b.superseded_by_boundary_id IS NULL
                AND ${publicReadmodelGateSql("o")}
                AND COALESCE(o.emergency_hidden, 0) = 0
                AND EXISTS (
                  SELECT 1 FROM observation_data_rights rights
                   WHERE rights.visit_id = o.observation_id
                     AND rights.withdrawal_status = 'active'
                     AND rights.record_consent IN ('public_summary', 'external_export')
                )
              ORDER BY o.observed_at DESC
              LIMIT ${MAP_PLACE_SUMMARY_NEW_PAIR_LIMIT}`,
          )
          .bind(BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LAT_DEG, BUFFER_BBOX_LNG_DEG, BUFFER_BBOX_LNG_DEG, placeId)
          .all<{ record_id: string; lat: number; lng: number; observed_at: string; public_cell: string | null; geojson: string | null }>()
      ).results ?? [];
    let geometry: ReturnType<typeof parsePlaceAtlasGeometry> | undefined;
    const seen = new Set<string>();
    const out: Array<{ id: string; observedAt: string; publicCell: string | null }> = [];
    for (const p of pairs) {
      if (seen.has(p.record_id)) continue;
      if (geometry === undefined) {
        geometry = parsePlaceAtlasGeometry(p.geojson);
        if (geometry && !placeAtlasGeometryWithinRuntimeBudget(geometry)) geometry = null;
      }
      if (geometry && !pointNearPlaceAtlasGeometry(Number(p.lng), Number(p.lat), geometry, PLACE_ATLAS_GEOMETRY_BUFFER_M)) continue;
      seen.add(p.record_id);
      out.push({ id: p.record_id, observedAt: String(p.observed_at ?? ""), publicCell: p.public_cell === null || p.public_cell === undefined ? null : String(p.public_cell) });
    }
    return out;
  } catch {
    return [];
  }
}

export async function loadChronicleConfirmed(db: Env["OBS_DB"], placeId: string): Promise<Array<{ id: string; observedAt: string; publicCell: string | null }>> {
  try {
    const rows =
      (
        await db
          .prepare(
            `SELECT m.record_id AS id, o.observed_at AS observed_at, rm.public_cell AS public_cell
               FROM record_place_memberships m
               JOIN places p
                 ON p.place_id = m.place_id
                AND p.public_profile_status = 'published'
               JOIN observations o ON o.observation_id = m.record_id
               JOIN readmodel_public_observations rm ON rm.observation_id = m.record_id
              WHERE m.place_id = ?
                AND m.membership_state = 'confirmed'
                AND m.removed_at IS NULL
                AND m.public_precision = 'place'
                AND ${publicReadmodelGateSql("o")}
                AND COALESCE(o.emergency_hidden, 0) = 0
                AND EXISTS (
                  SELECT 1 FROM observation_data_rights rights
                   WHERE rights.visit_id = o.observation_id
                     AND rights.withdrawal_status = 'active'
                     AND rights.record_consent IN ('public_summary', 'external_export')
                )
              ORDER BY o.observed_at DESC`,
          )
          .bind(placeId)
          .all<{ id: string; observed_at: string; public_cell: string | null }>()
      ).results ?? [];
    return rows.map((row) => ({
      id: String(row.id),
      observedAt: String(row.observed_at ?? ""),
      publicCell: row.public_cell === null || row.public_cell === undefined ? null : String(row.public_cell),
    }));
  } catch {
    return [];
  }
}
