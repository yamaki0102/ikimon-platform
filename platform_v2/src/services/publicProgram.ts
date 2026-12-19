/** Public-data interchange only: never grants identity, role or publication authority. */
export const PUBLIC_PROGRAM_SCHEMA = "ikimon.public-program/v1" as const;
export const PUBLIC_PROGRAM_SCHEMA_V2 = "ikimon.public-program/v2" as const;
export const PUBLIC_PROGRAM_SCHEMA_V3 = "ikimon.public-program/v3" as const;
export const PUBLIC_FEATURE_PROFILE = "feature" as const;
export const PUBLIC_PROGRAM_MAX_BYTES = 24_576;
export const programProfiles = ["event", "observation_event", "stamp_rally"] as const;
export type ProgramProfile = (typeof programProfiles)[number];
export type PublicProgramProfile = ProgramProfile | typeof PUBLIC_FEATURE_PROFILE;
export const publicFeatureStatuses = ["draft", "published"] as const;
export type PublicFeatureStatus = (typeof publicFeatureStatuses)[number];
export interface PublicFeatureParagraph {
  readonly type: "paragraph";
  readonly text: string;
}
export interface PublicFeatureHeading {
  readonly type: "heading";
  readonly text: string;
  readonly level: 2 | 3;
}
export interface PublicFeatureQuote {
  readonly type: "quote";
  readonly text: string;
  readonly attribution?: string;
}
export interface PublicFeatureList {
  readonly type: "list";
  readonly ordered: boolean;
  readonly items: readonly string[];
}
export interface PublicFeatureImage {
  readonly type: "image";
  readonly url: string;
  readonly alt: string;
  readonly caption?: string;
}
export type PublicFeatureBlock =
  | PublicFeatureParagraph
  | PublicFeatureHeading
  | PublicFeatureQuote
  | PublicFeatureList
  | PublicFeatureImage;
export interface PublicFeatureReferences {
  readonly places: readonly string[];
  readonly records: readonly string[];
  readonly species: readonly string[];
}
export interface PublicFeature {
  readonly slug: string;
  readonly lead: string;
  readonly body: readonly PublicFeatureBlock[];
  readonly author: string;
  readonly status: PublicFeatureStatus;
  readonly publishedAt: string;
  readonly sortOrder: number;
  readonly references: PublicFeatureReferences;
}
export interface PublicProgramPublicPage {
  readonly audience: string;
  readonly capacity: number | null;
  readonly belongings: string;
  readonly rain_rule: string;
  readonly contact: string;
  readonly hazards: string;
  readonly organizer_name: string;
  readonly meeting_point: string;
}
export interface PublicProgramGuide {
  readonly name: string;
  readonly intro: string;
}
export interface PublicProgram {
  readonly schema: typeof PUBLIC_PROGRAM_SCHEMA | typeof PUBLIC_PROGRAM_SCHEMA_V2 | typeof PUBLIC_PROGRAM_SCHEMA_V3;
  readonly requestId: string;
  readonly profile: PublicProgramProfile;
  readonly title: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly timezone: string;
  readonly placeLabel: string;
  readonly description: string;
  readonly conditions: string;
  readonly stations: readonly { readonly id: string; readonly name: string }[];
  readonly public_page?: PublicProgramPublicPage;
  readonly guides?: readonly PublicProgramGuide[];
  readonly feature?: PublicFeature;
}
export class ProgramInputError extends Error {
  constructor(readonly field: string) { super(`invalid_program_${field}`); }
}
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function text(value: unknown, field: string, max: number, required = false): string {
  if (typeof value !== "string" || value.length > max) throw new ProgramInputError(field);
  const result = value.trim();
  if (required && !result) throw new ProgramInputError(field);
  return result;
}
function instant(value: unknown, field: string, required: boolean): string {
  const result = text(value, field, 30, required);
  if (!result) return result;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(result) ||
    !Number.isFinite(Date.parse(result)) || new Date(result).toISOString() !== result) throw new ProgramInputError(field);
  return result;
}
function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return "";
  return text(value, field, max, false);
}
function trimmedText(value: unknown, field: string, max: number, required = false): string {
  if (typeof value !== "string") throw new ProgramInputError(field);
  const result = value.trim();
  if ([...result].length > max || (required && !result)) throw new ProgramInputError(field);
  return result;
}
function parseGuides(value: unknown): readonly PublicProgramGuide[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 10) throw new ProgramInputError("guides");
  if (!value.length) return undefined;
  return value.map((entry: unknown) => {
    if (!object(entry)) throw new ProgramInputError("guides");
    const name = trimmedText(entry.name, "guide_name", 40, true);
    const intro = entry.intro === undefined ? "" : trimmedText(entry.intro, "guide_intro", 200);
    return { name, intro };
  });
}
function parsePublicPage(value: unknown): PublicProgramPublicPage {
  if (value === undefined || value === null) {
    return {
      audience: "",
      capacity: null,
      belongings: "",
      rain_rule: "",
      contact: "",
      hazards: "",
      organizer_name: "",
      meeting_point: "",
    };
  }
  if (!object(value)) throw new ProgramInputError("public_page");
  const allowedKeys = ["audience", "capacity", "belongings", "rain_rule", "contact", "hazards", "organizer_name", "meeting_point"];
  if (Object.keys(value).some(key => !allowedKeys.includes(key))) throw new ProgramInputError("public_page");
  let capacity: number | null = null;
  if (value.capacity !== undefined && value.capacity !== null) {
    if (typeof value.capacity !== "number" || !Number.isInteger(value.capacity) || value.capacity < 1 || value.capacity > 10000) {
      throw new ProgramInputError("capacity");
    }
    capacity = value.capacity;
  }
  return {
    audience: optionalText(value.audience, "audience", 120),
    capacity,
    belongings: optionalText(value.belongings, "belongings", 400),
    rain_rule: optionalText(value.rain_rule, "rain_rule", 240),
    contact: optionalText(value.contact, "contact", 240),
    hazards: optionalText(value.hazards, "hazards", 400),
    organizer_name: optionalText(value.organizer_name, "organizer_name", 120),
    meeting_point: optionalText(value.meeting_point, "meeting_point", 240),
  };
}
const featureReferencePattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/u;
function parseFeatureReferenceList(value: unknown, field: string): readonly string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) throw new ProgramInputError(field);
  const ids = new Set<string>();
  return value.map((entry: unknown) => {
    if (typeof entry !== "string") throw new ProgramInputError(field);
    const id = entry.trim();
    if (!featureReferencePattern.test(id) || ids.has(id)) throw new ProgramInputError(field);
    ids.add(id);
    return id;
  });
}
function parseFeatureReferences(value: unknown): PublicFeatureReferences {
  if (value === undefined || value === null) return { places: [], records: [], species: [] };
  if (!object(value)) throw new ProgramInputError("references");
  const allowedKeys = ["places", "records", "species"];
  if (Object.keys(value).some(key => !allowedKeys.includes(key))) throw new ProgramInputError("references");
  return {
    places: parseFeatureReferenceList(value.places, "reference_places"),
    records: parseFeatureReferenceList(value.records, "reference_records"),
    species: parseFeatureReferenceList(value.species, "reference_species"),
  };
}
function parseFeatureBody(value: unknown, published: boolean): readonly PublicFeatureBlock[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 200) throw new ProgramInputError("body");
  return value.map((entry: unknown): PublicFeatureBlock => {
    if (!object(entry)) throw new ProgramInputError("body");
    if (entry.type === "paragraph") {
      if (Object.keys(entry).some(key => !["type", "text"].includes(key))) throw new ProgramInputError("body");
      return { type: "paragraph", text: trimmedText(entry.text, "paragraph_text", 5000, published) };
    }
    if (entry.type === "heading") {
      if (Object.keys(entry).some(key => !["type", "text", "level"].includes(key))) throw new ProgramInputError("body");
      const level = entry.level === undefined ? 2 : entry.level;
      if (level !== 2 && level !== 3) throw new ProgramInputError("heading_level");
      return { type: "heading", text: trimmedText(entry.text, "heading_text", 200, published), level };
    }
    if (entry.type === "quote") {
      if (Object.keys(entry).some(key => !["type", "text", "attribution"].includes(key))) throw new ProgramInputError("body");
      const text = trimmedText(entry.text, "quote_text", 2000, published);
      const attribution = entry.attribution === undefined ? "" : trimmedText(entry.attribution, "quote_attribution", 120);
      return attribution ? { type: "quote", text, attribution } : { type: "quote", text };
    }
    if (entry.type === "list") {
      if (Object.keys(entry).some(key => !["type", "ordered", "items"].includes(key))) throw new ProgramInputError("body");
      if (entry.ordered !== undefined && typeof entry.ordered !== "boolean") throw new ProgramInputError("list_ordered");
      if (!Array.isArray(entry.items) || entry.items.length > 50) throw new ProgramInputError("list_items");
      const items = entry.items.map((item: unknown) => trimmedText(item, "list_item", 500, published));
      return { type: "list", ordered: entry.ordered === true, items };
    }
    if (entry.type === "image") {
      if (Object.keys(entry).some(key => !["type", "url", "alt", "caption"].includes(key))) throw new ProgramInputError("body");
      const url = trimmedText(entry.url, "image_url", 800, true);
      if (!/^https:\/\//u.test(url) && !/^\/(?!\/)/u.test(url)) throw new ProgramInputError("image_url");
      const alt = entry.alt === undefined ? "" : trimmedText(entry.alt, "image_alt", 240);
      const caption = entry.caption === undefined ? "" : trimmedText(entry.caption, "image_caption", 240);
      return caption ? { type: "image", url, alt, caption } : { type: "image", url, alt };
    }
    throw new ProgramInputError("body");
  });
}
function parsePublicFeature(value: unknown, forPublication: boolean): PublicFeature {
  if (!object(value)) throw new ProgramInputError("feature");
  const allowedKeys = ["slug", "lead", "body", "author", "status", "publishedAt", "sortOrder", "references"];
  if (Object.keys(value).some(key => !allowedKeys.includes(key))) throw new ProgramInputError("feature");
  const slug = trimmedText(value.slug, "slug", 80, true);
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/u.test(slug)) throw new ProgramInputError("slug");
  if (typeof value.status !== "string" || !(publicFeatureStatuses as readonly string[]).includes(value.status)) {
    throw new ProgramInputError("status");
  }
  const status = value.status as PublicFeatureStatus;
  const published = status === "published";
  const lead = value.lead === undefined && !published ? "" : trimmedText(value.lead, "lead", 500, published);
  const author = value.author === undefined && !published ? "" : trimmedText(value.author, "author", 120, published);
  const body = parseFeatureBody(value.body, published);
  const publishedAt = value.publishedAt === undefined || value.publishedAt === null
    ? "" : instant(value.publishedAt, "publishedAt", false);
  if (published && !publishedAt) throw new ProgramInputError("publishedAt");
  let sortOrder = 0;
  if (value.sortOrder !== undefined && value.sortOrder !== null) {
    if (typeof value.sortOrder !== "number" || !Number.isInteger(value.sortOrder) || value.sortOrder < 0 || value.sortOrder > 1_000_000) {
      throw new ProgramInputError("sortOrder");
    }
    sortOrder = value.sortOrder;
  }
  const references = parseFeatureReferences(value.references);
  void forPublication;
  return { slug, lead, body, author, status, publishedAt, sortOrder, references };
}
function parseFeatureProgram(value: Record<string, unknown>, forPublication: boolean): PublicProgram {
  const allowedKeys = ["schema", "requestId", "profile", "title", "feature"];
  if (Object.keys(value).some(key => !allowedKeys.includes(key)) || ["schema", "requestId", "profile", "title"].some(key => !Object.hasOwn(value, key))) {
    throw new ProgramInputError("fields");
  }
  const requestId = text(value.requestId, "requestId", 36, true);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(requestId)) throw new ProgramInputError("requestId");
  const feature = parsePublicFeature(value.feature, forPublication);
  return {
    schema: PUBLIC_PROGRAM_SCHEMA_V3,
    requestId,
    profile: PUBLIC_FEATURE_PROFILE,
    title: trimmedText(value.title, "title", 120, true),
    startsAt: "",
    endsAt: "",
    timezone: "Asia/Tokyo",
    placeLabel: "",
    description: "",
    conditions: "",
    stations: [],
    feature,
  };
}
export function isPublicFeatureProgram(program: PublicProgram): program is PublicProgram & { readonly feature: PublicFeature } {
  return program.schema === PUBLIC_PROGRAM_SCHEMA_V3
    && program.profile === PUBLIC_FEATURE_PROFILE
    && program.feature !== undefined;
}
export function parsePublicProgram(value: unknown, forPublication = true): PublicProgram {
  if (!object(value) || new TextEncoder().encode(JSON.stringify(value)).length > PUBLIC_PROGRAM_MAX_BYTES) throw new ProgramInputError("size");
  const isV2 = value.schema === PUBLIC_PROGRAM_SCHEMA_V2;
  const isV3 = value.schema === PUBLIC_PROGRAM_SCHEMA_V3;
  if (value.schema !== PUBLIC_PROGRAM_SCHEMA && !isV2 && !isV3) throw new ProgramInputError("schema");
  if (isV3) {
    if (value.profile !== PUBLIC_FEATURE_PROFILE) throw new ProgramInputError("schema");
    return parseFeatureProgram(value, forPublication);
  }
  const requiredKeys = ["schema", "requestId", "profile", "title", "startsAt", "endsAt", "timezone", "placeLabel", "description", "conditions", "stations"];
  const allowedKeys = isV2 ? [...requiredKeys, "public_page", "guides"] : [...requiredKeys, "guides"];
  if (Object.keys(value).some(key => !allowedKeys.includes(key)) || requiredKeys.some(key => !Object.hasOwn(value, key))) throw new ProgramInputError("fields");
  const requestId = text(value.requestId, "requestId", 36, true);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(requestId)) throw new ProgramInputError("requestId");
  if (!(programProfiles as readonly unknown[]).includes(value.profile)) throw new ProgramInputError("profile");
  const timezone = text(value.timezone, "timezone", 80, true);
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(0); } catch { throw new ProgramInputError("timezone"); }
  const startsAt = instant(value.startsAt, "startsAt", forPublication);
  const endsAt = instant(value.endsAt, "endsAt", forPublication && value.profile === "stamp_rally");
  if (endsAt && (!startsAt || endsAt <= startsAt)) throw new ProgramInputError("endsAt");
  if (!Array.isArray(value.stations) || value.stations.length > 40) throw new ProgramInputError("stations");
  const ids = new Set<string>();
  const stations = value.stations.map((entry: unknown) => {
    if (!object(entry) || Object.keys(entry).some(key => !["id", "name"].includes(key))) throw new ProgramInputError("stations");
    const id = text(entry.id, "station_id", 40, true);
    if (!/^[a-zA-Z0-9_-]{1,40}$/u.test(id) || ids.has(id)) throw new ProgramInputError("station_id");
    ids.add(id);
    return { id, name: text(entry.name, "station_name", 80, forPublication) };
  });
  if (value.profile !== "stamp_rally" && stations.length) throw new ProgramInputError("stations");
  if (forPublication && value.profile === "stamp_rally" && !stations.length) throw new ProgramInputError("stations");
  const guides = parseGuides(value.guides);
  const base: PublicProgram = { schema: isV2 ? PUBLIC_PROGRAM_SCHEMA_V2 : PUBLIC_PROGRAM_SCHEMA, requestId, profile: value.profile as ProgramProfile,
    title: text(value.title, "title", 80, true), startsAt, endsAt, timezone,
    placeLabel: text(value.placeLabel, "placeLabel", 160, forPublication),
    description: text(value.description, "description", 2000), conditions: text(value.conditions, "conditions", 1000), stations,
    ...(guides ? { guides } : {}) };
  return isV2 ? { ...base, public_page: parsePublicPage(value.public_page) } : base;
}
export function emptyProgram(profile: ProgramProfile = "event"): PublicProgram {
  return { schema: PUBLIC_PROGRAM_SCHEMA, requestId: crypto.randomUUID(), profile, title: "", startsAt: "", endsAt: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", placeLabel: "", description: "", conditions: "", stations: [] };
}
export async function programDigest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
