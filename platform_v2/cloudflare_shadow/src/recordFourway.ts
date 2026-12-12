import { loadPlaceAtlasRecordSet } from "./placeAtlasProfileNative";
import type { PlaceAtlasSourceRecord } from "../../src/services/placeAtlasContract";

export type RecordFourwaySeason = {
  label: string;
  count: number;
  href: string;
};

export type RecordFourwayAnotherEra = {
  recordId: string;
  href: string;
  photoUrl: string;
  heading: string;
  title: string;
  observedAt: string;
  observedLabel?: string;
};

export type RecordFourwayData = {
  place: { name: string; href: string; count: number | null } | null;
  poster: { name: string; href: string } | null;
  season: RecordFourwaySeason | null;
  anotherEra: RecordFourwayAnotherEra | null;
};

type SeasonKey = "spring" | "summer" | "autumn" | "winter";

const SEASON_LABEL: Record<SeasonKey, string> = {
  spring: "春",
  summer: "夏",
  autumn: "秋",
  winter: "冬",
};

function seasonKeyForMonth(month1To12: number): SeasonKey {
  if (month1To12 >= 3 && month1To12 <= 5) return "spring";
  if (month1To12 >= 6 && month1To12 <= 8) return "summer";
  if (month1To12 >= 9 && month1To12 <= 11) return "autumn";
  return "winter";
}

function parseObserved(value: string | null | undefined): { year: number; month: number; season: SeasonKey; time: number } | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const d = new Date(time);
  const month = d.getUTCMonth() + 1;
  return { year: d.getUTCFullYear(), month, season: seasonKeyForMonth(month), time };
}

export function seasonLabelForObservedAt(observedAt: string | null | undefined): string | null {
  const parsed = parseObserved(observedAt);
  return parsed ? SEASON_LABEL[parsed.season] : null;
}

function dedupeRecords(records: PlaceAtlasSourceRecord[]): PlaceAtlasSourceRecord[] {
  const seen = new Set<string>();
  const out: PlaceAtlasSourceRecord[] = [];
  for (const record of records) {
    if (!record.recordId || seen.has(record.recordId)) continue;
    seen.add(record.recordId);
    out.push(record);
  }
  return out;
}

export function countSameSeasonRecords(records: PlaceAtlasSourceRecord[], currentObservedAt: string | null | undefined): number {
  const current = parseObserved(currentObservedAt);
  if (!current) return 0;
  let count = 0;
  for (const record of dedupeRecords(records)) {
    const parsed = parseObserved(record.observedAt);
    if (parsed && parsed.season === current.season) count += 1;
  }
  return count;
}

export function anotherEraHeading(pickedObservedAt: string, currentObservedAt: string | null | undefined): string {
  const picked = parseObserved(pickedObservedAt);
  if (!picked) return "同じ場所の記録";
  const season = SEASON_LABEL[picked.season];
  const current = parseObserved(currentObservedAt);
  if (!current || picked.year === current.year) return `同じ場所、${season}`;
  if (picked.year === current.year - 1) return `同じ場所、去年の${season}`;
  if (picked.year === current.year - 2) return `同じ場所、おととしの${season}`;
  return `同じ場所、${picked.year}年の${season}`;
}

export function pickAnotherEraRecord(
  records: PlaceAtlasSourceRecord[],
  currentRecordId: string,
  currentObservedAt: string | null | undefined,
): RecordFourwayAnotherEra | null {
  const current = parseObserved(currentObservedAt);
  if (!current) return null;
  const candidates = dedupeRecords(records).filter((record) => {
    if (record.recordId === currentRecordId) return false;
    if (!record.mediaUrl) return false;
    if (record.mediaKind && record.mediaKind !== "photo") return false;
    return parseObserved(record.observedAt) !== null;
  });
  const byRecency = (a: PlaceAtlasSourceRecord, b: PlaceAtlasSourceRecord) =>
    (Date.parse(b.observedAt ?? "") || 0) - (Date.parse(a.observedAt ?? "") || 0);
  const differentSeason = candidates
    .filter((record) => parseObserved(record.observedAt)?.season !== current.season)
    .sort(byRecency);
  const differentYear = candidates
    .filter((record) => {
      const parsed = parseObserved(record.observedAt);
      return parsed !== null && parsed.season === current.season && parsed.year !== current.year;
    })
    .sort(byRecency);
  const picked = differentSeason[0] ?? differentYear[0] ?? null;
  if (!picked || !picked.mediaUrl || !picked.observedAt) return null;
  return {
    recordId: picked.recordId,
    href: picked.href || `/ja/observations/${encodeURIComponent(picked.recordId)}`,
    photoUrl: picked.mediaUrl,
    heading: anotherEraHeading(picked.observedAt, currentObservedAt),
    title: picked.displayName?.trim() || "記録",
    observedAt: picked.observedAt,
  };
}

type D1Like = {
  prepare: (sql: string) => {
    bind: (...args: unknown[]) => {
      first: <T>() => Promise<T | null>;
    };
  };
};

export async function loadRecordFourway(input: {
  obsDb: unknown;
  coreDb: unknown;
  placeId: string;
  placeName: string;
  placeRecordCount: number | null;
  ownerUserId: string | null;
  currentRecordId: string;
  currentObservedAt: string | null;
}): Promise<RecordFourwayData> {
  const data: RecordFourwayData = {
    place: {
      name: input.placeName,
      href: `/ja/places/${encodeURIComponent(input.placeId)}`,
      count: input.placeRecordCount,
    },
    poster: null,
    season: null,
    anotherEra: null,
  };
  const ownerUserId = input.ownerUserId?.trim() ?? "";
  if (ownerUserId) {
    try {
      const visibility = await (input.obsDb as D1Like)
        .prepare("SELECT is_public FROM zukan_profile_visibility WHERE user_id = ? LIMIT 1")
        .bind(ownerUserId)
        .first<{ is_public: number }>();
      if (visibility && Number(visibility.is_public) === 1) {
        const user = await (input.coreDb as D1Like)
          .prepare("SELECT display_name FROM auth_users WHERE user_id = ? AND banned = 0 LIMIT 1")
          .bind(ownerUserId)
          .first<{ display_name: string | null }>();
        const name = user?.display_name?.trim() ?? "";
        if (name) {
          data.poster = { name, href: `/ja/u/${encodeURIComponent(ownerUserId)}` };
        }
      }
    } catch {
      data.poster = null;
    }
  }
  try {
    const set = await loadPlaceAtlasRecordSet(input.obsDb as never, input.placeId);
    if (set) {
      const seasonCount = countSameSeasonRecords(set.records, input.currentObservedAt);
      const seasonLabel = seasonLabelForObservedAt(input.currentObservedAt);
      if (seasonLabel && seasonCount > 0) {
        data.season = {
          label: seasonLabel,
          count: seasonCount,
          href: `/ja/places/${encodeURIComponent(input.placeId)}/seasons`,
        };
      }
      data.anotherEra = pickAnotherEraRecord(set.records, input.currentRecordId, input.currentObservedAt);
    }
  } catch {
    data.season = null;
    data.anotherEra = null;
  }
  return data;
}
