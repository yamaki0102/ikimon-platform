import { finalizeVisibleAiNoteSlots, type VisibleAiNoteSlot } from "./recordAiNote";
import { PLACE_SLOTS, type PlaceSlot, type ReadingFoundItem, type ReadingPlaceFields, type ReadingState, type RecordReading } from "./recordReading";

export const RECORD_PAGE_SECTION_ORDER = [
  "media",
  "title_datetime",
  "found",
  "ai_note",
  "place",
  "capture",
  "nearby",
] as const;

export const RECORD_PAGE_AI_TITLE_AND_NOTE_DISCLOSURE_JA = "題名とこの文章はAIが作成しました";
export const RECORD_PAGE_AI_NOTE_DISCLOSURE_JA = "この文章はAIが作成しました";
export const RECORD_PAGE_AI_PLACE_DISCLOSURE_JA = "この場所のようすはAIが読み取りました";

export type RecordPageAiNote = {
  text: string;
  slots: VisibleAiNoteSlot[];
  disclosure: string;
};

export type RecordPageMediaRef = { mediaId: string; mediaKind: "photo" | "video" | "audio" };
export type RecordPageTimeRange = { startMs: number; endMs: number };
export type RecordPageFoundItem = { kind: "organism" | "feature"; label: string; state: ReadingState; timeRange?: RecordPageTimeRange; observationId?: string; rank?: string };
export type RecordPagePlaceField = { slot: PlaceSlot; code: string; label: string; state: ReadingState };
export type RecordPageMediaSection = {
  assetId: string;
  kind: RecordPageMediaRef["mediaKind"];
  found: RecordPageFoundItem[];
  place: RecordPagePlaceField[] | null;
  placeState: "read" | "pending";
  fromReading: boolean;
};
export type RecordPageSections = { media: RecordPageMediaSection[] };

export type RecordPageInput = {
  reading: RecordReading | null | undefined;
  media: readonly RecordPageMediaRef[];
  protectedRecord?: boolean;
};

function foundLabel(item: ReadingFoundItem): string | null {
  const label = item.kind === "feature" ? item.labelJa : (item.name?.vernacular || item.name?.scientific || null);
  const trimmed = label?.trim();
  return trimmed ? trimmed : null;
}

function foundItems(items: readonly ReadingFoundItem[], protectedRecord: boolean): RecordPageFoundItem[] {
  const seen = new Set<string>();
  const out: RecordPageFoundItem[] = [];
  for (const item of items) {
    const label = foundLabel(item);
    if (!label) continue;
    const key = `${item.kind}:${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry: RecordPageFoundItem = { kind: item.kind, label, state: item.state };
    if (item.kind === "organism" && item.observationId) {
      entry.observationId = item.observationId;
      if (item.name?.rank) entry.rank = item.name.rank;
    }
    if (item.locator.kind === "time_range" && !(protectedRecord && item.kind === "organism")) {
      entry.timeRange = { startMs: item.locator.startMs ?? 0, endMs: item.locator.endMs ?? 0 };
    }
    out.push(entry);
  }
  return out;
}

function placeFields(place: ReadingPlaceFields): RecordPagePlaceField[] | null {
  const fields: RecordPagePlaceField[] = [];
  for (const slot of PLACE_SLOTS) {
    const value = place[slot];
    if (!value || value.code === "unknown" || !value.labelJa) continue;
    fields.push({ slot, code: value.code, label: value.labelJa, state: value.state });
  }
  return fields.length > 0 ? fields : null;
}

export function buildRecordPageSections(input: RecordPageInput): RecordPageSections {
  const protectedRecord = Boolean(input.protectedRecord);
  const byAsset = new Map((input.reading?.media ?? []).map((entry) => [entry.assetId, entry]));
  const recordFound = input.reading ? foundItems(input.reading.recordLevel.found, protectedRecord) : [];
  const recordPlace = input.reading ? placeFields(input.reading.recordLevel.place) : null;
  const media = input.media.map((ref): RecordPageMediaSection => {
    const entry = byAsset.get(ref.mediaId);
    const ownFound = entry ? foundItems(entry.found, protectedRecord) : [];
    const ownPlace = entry ? placeFields(entry.place) : null;
    const found = ownFound.length > 0 ? ownFound : recordFound;
    const place = ownPlace ?? recordPlace;
    const fromReading = found.length > 0 || place !== null;
    return { assetId: ref.mediaId, kind: ref.mediaKind, found, place, placeState: place ? "read" : "pending", fromReading };
  });
  return { media };
}

export function buildRecordPageAiNote(
  slots: readonly VisibleAiNoteSlot[] | null | undefined,
  options: { owner?: boolean; hasCustomTitle?: boolean } = {},
): RecordPageAiNote | null {
  const visible = finalizeVisibleAiNoteSlots(slots ?? [], Boolean(options.owner));
  if (visible.length === 0) return null;
  return {
    text: visible.map((slot) => slot.text).join(""),
    slots: visible,
    disclosure: options.hasCustomTitle ? RECORD_PAGE_AI_NOTE_DISCLOSURE_JA : RECORD_PAGE_AI_TITLE_AND_NOTE_DISCLOSURE_JA,
  };
}

export function recordPageSectionsJson(
  sections: RecordPageSections,
  aiNote: RecordPageAiNote | null = null,
): {
  sectionOrder: readonly (typeof RECORD_PAGE_SECTION_ORDER)[number][];
  media: Array<{ assetId: string; kind: string; found: Array<Omit<RecordPageFoundItem, "observationId" | "rank">>; place: RecordPagePlaceField[] | null; placeState: "read" | "pending"; placeDisclosure: string | null }>;
  aiNote: RecordPageAiNote | null;
} {
  return {
    sectionOrder: [...RECORD_PAGE_SECTION_ORDER],
    media: sections.media.map(({ assetId, kind, found, place, placeState }) => ({
      assetId,
      kind,
      found: found.map(({ observationId: _o, rank: _r, ...rest }) => rest),
      place,
      placeState,
      placeDisclosure: place?.some((field) => field.state === "ai_read") ? RECORD_PAGE_AI_PLACE_DISCLOSURE_JA : null,
    })),
    aiNote,
  };
}
