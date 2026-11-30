import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { speciesName } from "../regionSeason";
import { HIDDEN_VENUE_NAME } from "./canonicalize";
import {
  REP,
  SOURCED,
  computeEventTags,
  jstYearMonth,
  loadSafeObservationRowsForPlaces,
  parseRawFactMeta,
  previousJstYearMonth,
  resolveEventFeeText,
  type EventPurposeFilter,
  type PhotoUrlLoader,
  type ProtectedCheck,
  type ReadDb,
} from "./eventFacts";

export type ExtEventDetailSource = {
  source_id: string;
  source_name: string;
  operator: string | null;
  url: string;
  fetched_at: string;
};

export type ExtEventDetailPhoto = {
  observation_id: string;
  asset_id: string;
  photo_url: string;
  taxon_name: string | null;
  observed_at: string | null;
};

export type ExtEventDetailRecentRecord = {
  observation_id: string;
  taxon_name: string;
  observed_at: string | null;
  photo_url: string | null;
  poster_name: string | null;
};

export type ExtEventDetailLastMonthSpeciesCount = {
  taxon_name: string;
  count: number;
};

export type ExtEventDetailLastMonthSummary = {
  year_month: string;
  total_records: number;
  species_counts: ExtEventDetailLastMonthSpeciesCount[];
};

export type ExtEventDetail = {
  event_id: string;
  title: string;
  category: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  venue_name: string | null;
  ward_name: string | null;
  city_name: string | null;
  venue_hidden: boolean;
  zukan_place_id: string | null;
  lat: number | null;
  lng: number | null;
  organizer_name: string | null;
  fee_text: string | null;
  audience: string | null;
  apply_required: boolean | null;
  apply_deadline: string | null;
  capacity_text: string | null;
  access_text: string | null;
  indoor: boolean | null;
  tags: EventPurposeFilter[];
  // Kept null until description reproduction terms are cleared.
  quote: string | null;
  source: ExtEventDetailSource;
  photos: ExtEventDetailPhoto[];
  recent_records: ExtEventDetailRecentRecord[];
  last_month_summary: ExtEventDetailLastMonthSummary | null;
};

type EventDetailRow = {
  event_id: string;
  title: string;
  category: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: number;
  fee_text: string | null;
  audience: string | null;
  place_name: string | null;
  zukan_place_id: string | null;
  lat: number | null;
  lng: number | null;
  ward_name: string | null;
  city_name: string | null;
  organizer_name: string | null;
  source_id: string;
  source_name: string;
  operator: string | null;
  url: string;
  fetched_at: string;
  raw_json: string | null;
};

export type PosterNameLookup = (userIds: readonly string[]) => Promise<Map<string, string>>;

async function loadPosterNamesFromCoreDb(coreDb: ReadDb, userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const targets = [...new Set(userIds.filter((id) => id && !id.toLowerCase().startsWith("guest")))];
  if (targets.length === 0) return names;
  try {
    const rows = (
      await coreDb
        .prepare(
          `SELECT user_id, display_name FROM auth_users
            WHERE user_id IN (SELECT value FROM json_each(?1)) AND banned = 0`,
        )
        .bind(JSON.stringify(targets))
        .all<{ user_id: string; display_name: string | null }>()
    ).results ?? [];
    for (const r of rows) {
      const display = (r.display_name ?? "").trim();
      if (display) names.set(r.user_id, display);
    }
  } catch {
    // Missing auth_users table in isolated test DB.
  }
  return names;
}

export async function loadExtEventDetail(
  db: ReadDb,
  eventId: string,
  now: Date = new Date(),
  options: {
    coreDb?: ReadDb;
    lookupPosterNames?: PosterNameLookup;
    photoLoader?: PhotoUrlLoader;
    isProtected?: ProtectedCheck;
  } = {},
): Promise<ExtEventDetail | null> {
  const id = eventId.trim();
  if (!id) return null;
  let row: EventDetailRow | null = null;
  try {
    row = await db
      .prepare(
        `SELECT e.event_id, e.title, e.category, e.starts_at, e.ends_at, e.all_day,
                e.fee_text, e.audience,
                p.name AS place_name, p.zukan_place_id AS zukan_place_id,
                p.lat AS lat, p.lng AS lng,
                w.name_ja AS ward_name, c.name_ja AS city_name,
                o.display_name AS organizer_name,
                ss.source_id AS source_id, ss.name AS source_name, ss.operator AS operator,
                rr.url AS url, rr.last_seen_at AS fetched_at, rr.raw_json AS raw_json
           FROM ext_events e
           LEFT JOIN ext_places p ON p.place_id = e.place_id
           LEFT JOIN admin_units w ON w.code = p.admin_unit_id AND w.level = 'ward'
           LEFT JOIN admin_units c ON c.code = e.city_unit_id AND c.level = 'city'
           LEFT JOIN ext_orgs o ON o.org_id = e.org_id
           JOIN ext_source_records rr ON rr.record_id = (${REP})
           JOIN ext_sources ss ON ss.source_id = rr.source_id
          WHERE e.event_id = ?1 AND e.status = 'active' AND ${SOURCED}
          LIMIT 1`,
      )
      .bind(id)
      .first<EventDetailRow>();
  } catch {
    return null;
  }
  if (!row || !/^https?:\/\//i.test(row.url) || !row.source_name.trim()) return null;

  const rawPlaceName = row.place_name?.trim() ?? "";
  const venueHidden = Boolean(
    rawPlaceName && (rawPlaceName === HIDDEN_VENUE_NAME || PUBLIC_AREA_LABEL_SENSITIVE_PATTERN.test(rawPlaceName)),
  );
  const venueName = venueHidden ? HIDDEN_VENUE_NAME : rawPlaceName || null;
  const lat = venueHidden ? null : typeof row.lat === "number" && Number.isFinite(row.lat) ? row.lat : null;
  const lng = venueHidden ? null : typeof row.lng === "number" && Number.isFinite(row.lng) ? row.lng : null;
  const zukanPlaceId = venueHidden ? null : row.zukan_place_id?.trim() || null;

  const meta = parseRawFactMeta(row.raw_json);
  const feeText = resolveEventFeeText({ dbFeeText: row.fee_text, feeBasic: meta.fee_basic, feeFree: meta.fee_free });
  const audience = row.audience?.trim() || (meta.kids === true ? "子ども向け" : null);
  const tags = computeEventTags({
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    fee_free: meta.fee_free,
    fee_text: feeText,
    kids: meta.kids,
    category: row.category,
    audience,
    indoor: meta.indoor,
    venue_name: venueHidden ? null : rawPlaceName,
    apply_required: meta.apply_required,
  }, now);

  let photos: ExtEventDetailPhoto[] = [];
  let recentRecords: ExtEventDetailRecentRecord[] = [];
  let lastMonthSummary: ExtEventDetailLastMonthSummary | null = null;

  if (zukanPlaceId) {
    const safeRows = await loadSafeObservationRowsForPlaces(db, [zukanPlaceId], {
      isProtected: options.isProtected,
      limit: 300,
    });
    const loaderUrls = options.photoLoader && safeRows.length > 0
      ? await options.photoLoader([...new Set(safeRows.map((r) => r.observation_id))]).catch(() => new Map<string, string>())
      : null;

    const photoUrlFor = (obsId: string, assetId: string | null): string | null => {
      if (!assetId) return null;
      return loaderUrls ? loaderUrls.get(obsId) ?? null : `/thumb/400/${encodeURIComponent(assetId)}`;
    };

    const seenPhotoAsset = new Set<string>();
    for (const r of safeRows) {
      if (photos.length >= 3) break;
      if (!r.asset_id || seenPhotoAsset.has(r.asset_id)) continue;
      const url = photoUrlFor(r.observation_id, r.asset_id);
      if (!url) continue;
      seenPhotoAsset.add(r.asset_id);
      photos.push({
        observation_id: r.observation_id,
        asset_id: r.asset_id,
        photo_url: url,
        taxon_name: r.taxon_label?.trim() || null,
        observed_at: r.observed_at,
      });
    }

    const recentObs: Array<{
      observation_id: string;
      taxon_name: string;
      observed_at: string | null;
      photo_url: string | null;
      owner_user_id: string | null;
    }> = [];
    const seenRecent = new Set<string>();
    for (const r of safeRows) {
      if (seenRecent.has(r.observation_id)) continue;
      seenRecent.add(r.observation_id);
      if (recentObs.length < 3) {
        recentObs.push({
          observation_id: r.observation_id,
          taxon_name: r.taxon_label?.trim() || "観察記録",
          observed_at: r.observed_at,
          photo_url: photoUrlFor(r.observation_id, r.asset_id),
          owner_user_id: r.owner_user_id,
        });
      }
    }

    const ownerIds = [...new Set(
      recentObs
        .map((r) => r.owner_user_id?.trim() ?? "")
        .filter((uid) => Boolean(uid) && !uid.toLowerCase().startsWith("guest")),
    )];
    const posterMap = ownerIds.length === 0
      ? new Map<string, string>()
      : options.lookupPosterNames
        ? await options.lookupPosterNames(ownerIds).catch(() => new Map<string, string>())
        : options.coreDb
          ? await loadPosterNamesFromCoreDb(options.coreDb, ownerIds)
          : new Map<string, string>();

    recentRecords = recentObs.map((r) => {
      const uid = r.owner_user_id?.trim() ?? "";
      const posterName = uid && !uid.toLowerCase().startsWith("guest") ? posterMap.get(uid)?.trim() || null : null;
      return {
        observation_id: r.observation_id,
        taxon_name: r.taxon_name,
        observed_at: r.observed_at,
        photo_url: r.photo_url,
        poster_name: posterName,
      };
    });

    const lastYm = previousJstYearMonth(now);
    const seenMonthObs = new Set<string>();
    const countsByTaxon = new Map<string, number>();
    let monthTotal = 0;
    for (const r of safeRows) {
      if (seenMonthObs.has(r.observation_id)) continue;
      seenMonthObs.add(r.observation_id);
      if (!r.observed_at || jstYearMonth(r.observed_at) !== lastYm) continue;
      monthTotal += 1;
      const name = speciesName(r.taxon_label);
      if (name) countsByTaxon.set(name, (countsByTaxon.get(name) ?? 0) + 1);
    }
    if (monthTotal > 0) {
      lastMonthSummary = {
        year_month: lastYm,
        total_records: monthTotal,
        species_counts: [...countsByTaxon.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
          .map(([taxon_name, count]) => ({ taxon_name, count })),
      };
    }
  }

  return {
    event_id: row.event_id,
    title: row.title,
    category: row.category?.trim() || null,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    all_day: Boolean(row.all_day),
    venue_name: venueName,
    ward_name: venueHidden ? null : row.ward_name?.trim() || null,
    city_name: row.city_name?.trim() || null,
    venue_hidden: venueHidden,
    zukan_place_id: zukanPlaceId,
    lat,
    lng,
    organizer_name: row.organizer_name?.trim() || null,
    fee_text: feeText,
    audience,
    apply_required: typeof meta.apply_required === "boolean" ? meta.apply_required : null,
    apply_deadline: meta.apply_deadline?.trim() || null,
    capacity_text: meta.capacity_text?.trim() || null,
    access_text: meta.access_text?.trim() || null,
    indoor: venueHidden ? null : typeof meta.indoor === "boolean" ? meta.indoor : null,
    tags,
    quote: null,
    source: {
      source_id: row.source_id,
      source_name: row.source_name.trim(),
      operator: row.operator?.trim() || null,
      url: row.url,
      fetched_at: row.fetched_at,
    },
    photos,
    recent_records: recentRecords,
    last_month_summary: lastMonthSummary,
  };
}
