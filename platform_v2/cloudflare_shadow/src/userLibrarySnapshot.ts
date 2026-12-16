import type { Env } from "./core/env";
import { loadUserLibraryV2Data, type LibraryV2Visit } from "./zukanLibraryV2";

export type LibraryV2Data = { visits: LibraryV2Visit[]; nextCursor: string | null; loadError: boolean };

type LiveLoader = (
  env: Env,
  userId: string,
  searchQuery?: string,
  options?: { limit?: number; before?: string | null; nowMs?: number; sort?: string | null },
) => Promise<LibraryV2Data>;

const VIEW_KEY_DEFAULT = "default";
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;

async function computeLibraryWatermark(env: Env, userId: string): Promise<string | null> {
  try {
    const row = await env.OBS_DB.prepare(
      `SELECT (SELECT COUNT(*) FROM observations WHERE owner_user_id = ?1) AS obs_count,
              (SELECT MAX(created_at) FROM observations WHERE owner_user_id = ?1) AS obs_max,
              (SELECT COUNT(*) FROM asset_ledger WHERE owner_user_id = ?1) AS asset_count,
              (SELECT MAX(uploaded_at) FROM asset_ledger WHERE owner_user_id = ?1) AS asset_max`,
    )
      .bind(userId)
      .first<{ obs_count: number; obs_max: string | null; asset_count: number; asset_max: string | null }>();
    if (!row) return null;
    return `${row.obs_count}:${row.obs_max ?? ""}:${row.asset_count}:${row.asset_max ?? ""}`;
  } catch {
    return null;
  }
}

export async function loadUserLibrarySnapshot(env: Env, userId: string, nowMs: number): Promise<LibraryV2Data | null> {
  try {
    const row = await env.OBS_DB.prepare(
      "SELECT payload_json, watermark, built_at FROM user_library_snapshots WHERE user_id = ?1 AND view_key = ?2",
    )
      .bind(userId, VIEW_KEY_DEFAULT)
      .first<{ payload_json: string; watermark: string; built_at: string }>();
    if (!row) return null;
    const builtMs = Date.parse(row.built_at);
    if (!Number.isFinite(builtMs) || nowMs - builtMs > SNAPSHOT_TTL_MS) return null;
    const watermark = await computeLibraryWatermark(env, userId);
    if (watermark === null || watermark !== row.watermark) return null;
    const parsed = JSON.parse(row.payload_json) as { visits?: unknown; nextCursor?: unknown } | null;
    if (!parsed || !Array.isArray(parsed.visits)) return null;
    for (const visit of parsed.visits) {
      if (!visit || typeof visit !== "object") return null;
      const v = visit as { photos?: unknown; videos?: unknown; audios?: unknown };
      if (!Array.isArray(v.photos) || !Array.isArray(v.videos) || !Array.isArray(v.audios)) return null;
    }
    return {
      visits: parsed.visits as LibraryV2Visit[],
      nextCursor: typeof parsed.nextCursor === "string" ? parsed.nextCursor : null,
      loadError: false,
    };
  } catch {
    return null;
  }
}

export async function storeUserLibrarySnapshot(
  env: Env,
  userId: string,
  data: LibraryV2Data,
  nowMs: number,
  expectedWatermark?: string,
): Promise<void> {
  if (data.loadError) return;
  try {
    const watermark = await computeLibraryWatermark(env, userId);
    if (watermark === null) return;
    if (expectedWatermark !== undefined && watermark !== expectedWatermark) return;
    const payload = JSON.stringify({ visits: data.visits, nextCursor: data.nextCursor });
    await env.OBS_DB.prepare(
      `INSERT INTO user_library_snapshots (user_id, view_key, payload_json, watermark, built_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(user_id, view_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         watermark = excluded.watermark,
         built_at = excluded.built_at`,
    )
      .bind(userId, VIEW_KEY_DEFAULT, payload, watermark, new Date(nowMs).toISOString())
      .run();
  } catch (err) {
    console.error("[library-snapshot] store failed", {
      userId,
      error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    });
  }
}

export async function getLibraryDataForHome(
  env: Env,
  userId: string,
  searchQuery = "",
  options: { limit?: number; before?: string | null; nowMs?: number; sort?: string | null } = {},
  loadLive: LiveLoader = loadUserLibraryV2Data,
): Promise<LibraryV2Data> {
  const eligible =
    !searchQuery.trim() && (options.sort ?? "new") === "new" && !options.before && (options.limit ?? 60) === 60;
  if (!eligible) return loadLive(env, userId, searchQuery, options);
  const nowMs = options.nowMs ?? Date.now();
  const snapshot = await loadUserLibrarySnapshot(env, userId, nowMs);
  if (snapshot) return snapshot;
  const watermarkBefore = await computeLibraryWatermark(env, userId);
  const live = await loadLive(env, userId, searchQuery, options);
  if (!live.loadError) {
    await storeUserLibrarySnapshot(env, userId, live, nowMs, watermarkBefore ?? undefined);
  }
  return live;
}
