import type { Env } from "./core/env";
import { json } from "./core/http";
import { formatPublicDateOnly } from "./locationPrivacy";
import { publicMediaNotWithheldSql, publicReadmodelGateSql } from "./publicSafetyGate";
import { publicDateJst } from "./recordPublicLocation";
import { NEUTRAL_TAXON_FALLBACK_JA, resolveTaxonNamesForObservations } from "./taxonNameResolver";

type MonthCount = { month: string; count: number };
type PlaceCount = { place: string; count: number };

type MonthRow = { month?: string | null; record_count?: number | null };
type PlaceRow = { place?: string | null; record_count?: number | null };

type PublicRecordRow = {
  observation_id: string;
  taxon_label: string | null;
  observed_at: string;
  public_area_label?: string | null;
  asset_id?: string | null;
};

type CoreProfileRow = {
  user_id: string;
  display_name: string | null;
};

export type PublicProfileLookup = {
  userId?: string | null;
  name?: string | null;
  key?: string | null;
};

const TOP_PLACES_LIMIT = 5;
const PUBLIC_RECENT_LIMIT = 50;

function toCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function normalizeMonthRows(rows: ReadonlyArray<MonthRow>): MonthCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const month = typeof row.month === "string" ? row.month.trim() : "";
    if (!month) continue;
    counts.set(month, toCount(row.record_count));
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, count]) => ({ month, count }));
}

function normalizePlaceRows(rows: ReadonlyArray<PlaceRow>): PlaceCount[] {
  const out: PlaceCount[] = [];
  for (const row of rows) {
    const place = typeof row.place === "string" ? row.place.trim() : "";
    if (!place) continue;
    out.push({ place, count: toCount(row.record_count) });
  }
  return out;
}

function emptyPublicProfile() {
  return {
    displayName: null as string | null,
    publicRecordCount: 0,
    publicRecords: [] as Array<{
      observationId: string;
      taxonDisplayName: string;
      observedAt: string;
      areaLabel: string | null;
      assetId: string | null;
    }>,
    topPlaces: [] as PlaceCount[],
    monthlyCounts: [] as MonthCount[],
  };
}

async function isProfilePubliclyReadable(db: Env["OBS_DB"], userId: string): Promise<boolean> {
  try {
    const row = await db
      .prepare("SELECT is_public FROM zukan_profile_visibility WHERE user_id = ? LIMIT 1")
      .bind(userId)
      .first<{ is_public?: number | null }>();
    return Number(row?.is_public ?? 0) === 1;
  } catch {
    return false;
  }
}

async function findCoreProfileById(coreDb: Env["CORE_DB"] | null | undefined, userId: string): Promise<CoreProfileRow | null> {
  if (!coreDb) return null;
  try {
    const row = await coreDb
      .prepare("SELECT user_id, display_name FROM user_profiles WHERE user_id = ? LIMIT 1")
      .bind(userId)
      .first<CoreProfileRow>();
    if (row) return row;
  } catch {
  }
  try {
    const row = await coreDb
      .prepare("SELECT user_id, display_name FROM auth_users WHERE user_id = ? LIMIT 1")
      .bind(userId)
      .first<CoreProfileRow>();
    if (row) return row;
  } catch {
  }
  return null;
}

async function findCoreProfileByName(coreDb: Env["CORE_DB"] | null | undefined, name: string): Promise<CoreProfileRow | null> {
  const trimmed = name.trim();
  if (!coreDb || !trimmed) return null;
  try {
    const row = await coreDb
      .prepare("SELECT user_id, display_name FROM user_profiles WHERE TRIM(display_name) = ? ORDER BY user_id ASC LIMIT 1")
      .bind(trimmed)
      .first<CoreProfileRow>();
    if (row) return row;
  } catch {
  }
  try {
    const row = await coreDb
      .prepare("SELECT user_id, display_name FROM auth_users WHERE TRIM(display_name) = ? ORDER BY user_id ASC LIMIT 1")
      .bind(trimmed)
      .first<CoreProfileRow>();
    if (row) return row;
  } catch {
  }
  return null;
}

function publicVisibilityWhere(): string {
  return `o.owner_user_id = ? AND COALESCE(o.emergency_hidden, 0) = 0 AND ${publicReadmodelGateSql("o")}`;
}

async function queryPublicRecords(userId: string, db: Env["OBS_DB"]) {
  const where = publicVisibilityWhere();
  const from = `FROM observations o JOIN readmodel_public_observations r ON r.observation_id = o.observation_id`;
  const run = (select: string) =>
    db
      .prepare(
        `SELECT ${select}
           ${from}
          WHERE ${where}
          ORDER BY o.observed_at DESC, o.observation_id DESC
          LIMIT ${PUBLIC_RECENT_LIMIT}`
      )
      .bind(userId)
      .all<PublicRecordRow>()
      .then((result) => result.results ?? []);
  const baseSelect = "o.observation_id AS observation_id, o.taxon_label AS taxon_label, o.observed_at AS observed_at, r.public_area_label AS public_area_label";
  const fullSelect = `${baseSelect},
              (SELECT a.asset_id FROM asset_ledger a WHERE a.observation_id = o.observation_id AND a.exif_scrub_state = 'scrubbed' AND r.asset_count >= 0 AND ${publicMediaNotWithheldSql("o.observation_id")} LIMIT 1) AS asset_id`;
  const rows = await run(fullSelect).catch(() => run(baseSelect)).catch(() => [] as PublicRecordRow[]);

  const resolvedNames = await resolveTaxonNamesForObservations(
    db,
    rows.map((row) => ({ observationId: row.observation_id, observationTaxonLabel: row.taxon_label }))
  );

  return rows.map((row) => {
    const resolved = resolvedNames.get(row.observation_id);
    const taxonDisplayName =
      resolved && (resolved.effectiveTaxonLabel || resolved.displayName !== NEUTRAL_TAXON_FALLBACK_JA)
        ? resolved.displayName
        : "";
    return {
      observationId: row.observation_id,
      taxonDisplayName,
      observedAt: publicDateJst(row.observed_at) ?? formatPublicDateOnly(row.observed_at),
      areaLabel: row.public_area_label ?? null,
      assetId: row.asset_id ?? null,
    };
  });
}

async function queryPublicTotals(userId: string, db: Env["OBS_DB"]) {
  const where = publicVisibilityWhere();
  const [countRow, monthlyRows, placeRows] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS record_count FROM observations o WHERE ${where}`)
      .bind(userId)
      .first<{ record_count?: number | null }>(),
    db
      .prepare(
        `SELECT substr(o.observed_at, 1, 7) AS month, COUNT(*) AS record_count
           FROM observations o
          WHERE ${where}
            AND length(COALESCE(o.observed_at, '')) >= 7
          GROUP BY month
          ORDER BY month ASC`
      )
      .bind(userId)
      .all<MonthRow>(),
    db
      .prepare(
        `SELECT TRIM(r.public_area_label) AS place, COUNT(*) AS record_count
           FROM observations o
           JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
          WHERE ${where}
            AND r.public_area_label IS NOT NULL
            AND TRIM(r.public_area_label) <> ''
          GROUP BY place
          ORDER BY record_count DESC, place ASC
          LIMIT ?`
      )
      .bind(userId, TOP_PLACES_LIMIT)
      .all<PlaceRow>(),
  ]);
  return {
    publicRecordCount: toCount(countRow?.record_count),
    topPlaces: normalizePlaceRows(placeRows.results ?? []),
    monthlyCounts: normalizeMonthRows(monthlyRows.results ?? []),
  };
}

export async function handlePublicProfileApi(
  _url: URL,
  lookup: PublicProfileLookup,
  db: Env["OBS_DB"],
  coreDb?: Env["CORE_DB"] | null
): Promise<Response> {
  const noStore = { "cache-control": "no-store" };
  const userIdInput = typeof lookup.userId === "string" ? lookup.userId.trim() : "";
  const nameInput = typeof lookup.name === "string" ? lookup.name.trim() : "";
  const keyInput = typeof lookup.key === "string" ? lookup.key.trim() : "";

  if (!userIdInput && !nameInput && !keyInput) {
    return json({ ok: false, error: "missing_lookup" }, 400, noStore);
  }

  let targetUserId = "";
  let displayName: string | null = null;

  if (userIdInput) {
    targetUserId = userIdInput;
    const profile = await findCoreProfileById(coreDb, targetUserId);
    displayName = profile?.display_name?.trim() || null;
  } else if (nameInput) {
    const profile = await findCoreProfileByName(coreDb, nameInput);
    if (!profile) {
      return json({ ok: true, ...emptyPublicProfile() }, 200, noStore);
    }
    targetUserId = profile.user_id;
    displayName = profile.display_name?.trim() || null;
  } else {
    const byId = await findCoreProfileById(coreDb, keyInput);
    if (byId) {
      targetUserId = byId.user_id;
      displayName = byId.display_name?.trim() || null;
    } else {
      const byName = await findCoreProfileByName(coreDb, keyInput);
      if (byName) {
        targetUserId = byName.user_id;
        displayName = byName.display_name?.trim() || null;
      } else {
        targetUserId = keyInput;
      }
    }
  }

  if (!targetUserId) {
    return json({ ok: true, ...emptyPublicProfile() }, 200, noStore);
  }

  const readable = await isProfilePubliclyReadable(db, targetUserId);
  if (!readable) {
    return json({ ok: true, ...emptyPublicProfile() }, 200, noStore);
  }

  const [records, totals] = await Promise.all([
    queryPublicRecords(targetUserId, db),
    queryPublicTotals(targetUserId, db),
  ]);

  return json(
    {
      ok: true,
      displayName,
      publicRecordCount: totals.publicRecordCount,
      publicRecords: records,
      topPlaces: totals.topPlaces,
      monthlyCounts: totals.monthlyCounts,
    },
    200,
    noStore
  );
}
