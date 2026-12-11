import type { D1Database } from "./core/env";

export type PersonalPageRecord = {
  slug: string;
  ownerUserId: string;
  document: unknown;
  published: boolean;
  version: number;
  updatedAt: string;
};

export type SavePersonalPageInput = {
  slug: string;
  ownerUserId: string;
  document: unknown;
  published: boolean;
  expectedVersion: number;
  now: string;
};

export type RenamePersonalPageInput = {
  oldSlug: string;
  newSlug: string;
  ownerUserId: string;
  now: string;
};

type PersonalPageRow = {
  slug: string;
  owner_user_id: string;
  document_json: string;
  published: number | boolean;
  version: number;
  updated_at: string;
};

const RESERVED_SLUGS: ReadonlySet<string> = new Set(["people", "api", "ja", "assets", "me", "qr", "index", "settings"]);
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}$/;
const REQUIRED_STRING_FIELDS = ["slug", "faceUrl", "qrImageUrl", "addressLabel"] as const;
const DISPLAY_NAME_KINDS: ReadonlySet<string> = new Set(["real", "field", "handle"]);
const DISPLAY_NAME_TEXT_FIELDS = ["fieldName", "fieldReading", "handleName", "handleReading"] as const;
const REQUIRED_ARRAY_FIELDS = ["affiliations", "profile", "family", "shelves"] as const;
const OPTIONAL_OBJECT_FIELDS = ["seeking", "talk", "words"] as const;

const PAGE_COLUMNS = "slug, owner_user_id, document_json, published, version, updated_at";

function parseDocument(raw: unknown): unknown {
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function toRecord(row: PersonalPageRow): PersonalPageRecord {
  return {
    slug: row.slug,
    ownerUserId: row.owner_user_id,
    document: parseDocument(row.document_json),
    published: Boolean(row.published),
    version: Number(row.version),
    updatedAt: row.updated_at,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readChanges(result: unknown): number {
  const meta = (result as { meta?: { changes?: unknown } } | null | undefined)?.meta;
  const changes = Number(meta?.changes ?? 0);
  return Number.isFinite(changes) ? changes : 0;
}

async function findPageRow(db: D1Database, sql: string, value: string): Promise<PersonalPageRow | null> {
  return await db.prepare(sql).bind(value).first<PersonalPageRow>();
}

export async function getPersonalPageBySlug(db: D1Database, slug: string): Promise<PersonalPageRecord | null> {
  const row = await findPageRow(db, `SELECT ${PAGE_COLUMNS} FROM personal_pages WHERE slug = ?1 LIMIT 1`, slug);
  return row ? toRecord(row) : null;
}

/**
 * Light existence check used when the full read fails. Redirects and tombstones count because an
 * old slug must not fall back to the bundled page either. If no row can be confirmed, rethrow so
 * callers can fail closed instead of treating an unconfirmed read as "no row".
 */
export async function hasPersonalPageRow(db: D1Database, slug: string): Promise<boolean> {
  let pageError: unknown = null;
  let redirectError: unknown = null;
  let tombstoneError: unknown = null;
  try {
    const page = await db.prepare("SELECT 1 AS found FROM personal_pages WHERE slug = ?1 LIMIT 1").bind(slug).first<{ found: number }>();
    if (page) return true;
  } catch (error) {
    pageError = error;
  }
  try {
    const redirect = await db.prepare("SELECT 1 AS found FROM personal_page_redirects WHERE old_slug = ?1 LIMIT 1").bind(slug).first<{ found: number }>();
    if (redirect) return true;
  } catch (error) {
    redirectError = error;
  }
  try {
    const tombstone = await db.prepare("SELECT 1 AS found FROM personal_page_tombstones WHERE slug = ?1 LIMIT 1").bind(slug).first<{ found: number }>();
    if (tombstone) return true;
  } catch (error) {
    tombstoneError = error;
  }
  if (pageError) throw pageError;
  if (redirectError) throw redirectError;
  if (tombstoneError) throw tombstoneError;
  return false;
}

export async function getPersonalPageByOwner(db: D1Database, ownerUserId: string): Promise<PersonalPageRecord | null> {
  const row = await findPageRow(
    db,
    `SELECT ${PAGE_COLUMNS} FROM personal_pages WHERE owner_user_id = ?1 ORDER BY updated_at DESC, slug ASC LIMIT 1`,
    ownerUserId,
  );
  return row ? toRecord(row) : null;
}

export async function resolvePersonalPageSlug(db: D1Database, slug: string): Promise<string | null> {
  if (!slug) return null;
  const ownPage = await db.prepare("SELECT 1 AS found FROM personal_pages WHERE slug = ?1 LIMIT 1").bind(slug).first<{ found: number }>();
  if (ownPage) return slug;
  let current = slug;
  for (let hop = 0; hop < 5; hop += 1) {
    const redirect = await db
      .prepare("SELECT new_slug FROM personal_page_redirects WHERE old_slug = ?1 LIMIT 1")
      .bind(current)
      .first<{ new_slug: string }>();
    if (!redirect) return null;
    current = redirect.new_slug;
    const page = await db.prepare("SELECT 1 AS found FROM personal_pages WHERE slug = ?1 LIMIT 1").bind(current).first<{ found: number }>();
    if (page) return current;
  }
  return null;
}

export async function savePersonalPage(
  db: D1Database,
  input: SavePersonalPageInput,
): Promise<{ ok: true; version: number } | { ok: false; reason: "conflict" | "not_found" }> {
  const documentJson = JSON.stringify(input.document);
  const updated = await db
    .prepare(
      `UPDATE personal_pages
          SET document_json = ?1, published = ?2, version = version + 1, updated_at = ?3
        WHERE slug = ?4 AND owner_user_id = ?5 AND version = ?6`,
    )
    .bind(documentJson, input.published ? 1 : 0, input.now, input.slug, input.ownerUserId, input.expectedVersion)
    .run();
  if (readChanges(updated) === 0) {
    const owned = await db
      .prepare("SELECT owner_user_id FROM personal_pages WHERE slug = ?1 LIMIT 1")
      .bind(input.slug)
      .first<{ owner_user_id: string }>();
    if (!owned || owned.owner_user_id !== input.ownerUserId) return { ok: false, reason: "not_found" };
    return { ok: false, reason: "conflict" };
  }
  const version = input.expectedVersion + 1;
  await db
    .prepare("INSERT INTO personal_page_revisions (slug, version, document_json, created_at) VALUES (?1, ?2, ?3, ?4)")
    .bind(input.slug, version, documentJson, input.now)
    .run();
  return { ok: true, version };
}

export async function renamePersonalPage(
  db: D1Database,
  input: RenamePersonalPageInput,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const owned = await db
    .prepare("SELECT owner_user_id FROM personal_pages WHERE slug = ?1 LIMIT 1")
    .bind(input.oldSlug)
    .first<{ owner_user_id: string }>();
  if (!owned || owned.owner_user_id !== input.ownerUserId) return { ok: false, reason: "not_found" };
  const pageTaken = await db.prepare("SELECT 1 AS found FROM personal_pages WHERE slug = ?1 LIMIT 1").bind(input.newSlug).first<{ found: number }>();
  if (pageTaken) return { ok: false, reason: "taken" };
  const redirectTaken = await db
    .prepare("SELECT 1 AS found FROM personal_page_redirects WHERE old_slug = ?1 LIMIT 1")
    .bind(input.newSlug)
    .first<{ found: number }>();
  if (redirectTaken) return { ok: false, reason: "taken" };
  const current = await getPersonalPageBySlug(db, input.oldSlug);
  const document = isPlainObject(current?.document)
    ? {
        ...current.document,
        slug: input.newSlug,
        ...("addressLabel" in current.document ? { addressLabel: `zukan.earth/people/${input.newSlug}` } : {}),
      }
    : current?.document;
  const renamed = await db
    .prepare("UPDATE personal_pages SET slug = ?1, document_json = ?2, updated_at = ?3 WHERE slug = ?4 AND owner_user_id = ?5")
    .bind(input.newSlug, JSON.stringify(document ?? null), input.now, input.oldSlug, input.ownerUserId)
    .run();
  if (readChanges(renamed) === 0) return { ok: false, reason: "not_found" };
  await db
    .prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?1, ?2, ?3)")
    .bind(input.oldSlug, input.newSlug, input.now)
    .run();
  return { ok: true };
}

export function validatePersonalPageDocument(value: unknown): { ok: true } | { ok: false; error: string } {
  if (!isPlainObject(value)) return { ok: false, error: "document_must_be_object" };
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof value[field] !== "string") return { ok: false, error: `${field}_must_be_string` };
  }
  if ("displayName" in value) {
    const displayName = value.displayName;
    if (typeof displayName !== "string") {
      if (!isPlainObject(displayName) || typeof displayName.kind !== "string" || !DISPLAY_NAME_KINDS.has(displayName.kind)) {
        return { ok: false, error: "displayName_must_be_string_or_name_object" };
      }
      for (const field of DISPLAY_NAME_TEXT_FIELDS) {
        if (field in displayName && typeof displayName[field] !== "string") {
          return { ok: false, error: `displayName_${field}_must_be_string` };
        }
      }
      if (displayName.kind === "handle" && (typeof displayName.handleName !== "string" || displayName.handleName.trim() === "")) {
        return { ok: false, error: "displayName_handle_name_required" };
      }
      if (displayName.kind === "field" && (typeof displayName.fieldName !== "string" || displayName.fieldName.trim() === "")) {
        return { ok: false, error: "displayName_field_name_required" };
      }
    }
  }
  if ("published" in value && typeof value.published !== "boolean") {
    return { ok: false, error: "published_must_be_boolean" };
  }
  for (const field of REQUIRED_ARRAY_FIELDS) {
    if (!Array.isArray(value[field])) return { ok: false, error: `${field}_must_be_array` };
  }
  for (const field of OPTIONAL_OBJECT_FIELDS) {
    if (field in value && !isPlainObject(value[field])) return { ok: false, error: `${field}_must_be_object` };
  }
  if ("hiddenSections" in value) {
    const hiddenSections = value.hiddenSections;
    if (!Array.isArray(hiddenSections) || !hiddenSections.every((section) => typeof section === "string")) {
      return { ok: false, error: "hiddenSections_must_be_string_array" };
    }
  }
  return { ok: true };
}

export function isValidPersonalPageSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SLUG_PATTERN.test(slug) && !RESERVED_SLUGS.has(slug);
}

export type PersonalPageRedirect = {
  oldSlug: string;
  newSlug: string;
  createdAt: string;
};

export async function listPersonalPageRedirects(db: D1Database, slug: string): Promise<PersonalPageRedirect[]> {
  const result = await db
    .prepare("SELECT old_slug, new_slug, created_at FROM personal_page_redirects WHERE new_slug = ?1 ORDER BY created_at ASC, old_slug ASC")
    .bind(slug)
    .all<{ old_slug: string; new_slug: string; created_at: string }>();
  const rows = (result as { results?: Array<{ old_slug: string; new_slug: string; created_at: string }> }).results ?? [];
  return rows.map((row) => ({ oldSlug: row.old_slug, newSlug: row.new_slug, createdAt: row.created_at }));
}

export async function stopPersonalPageRedirect(
  db: D1Database,
  input: { oldSlug: string; ownerUserId: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const redirect = await db
    .prepare("SELECT new_slug FROM personal_page_redirects WHERE old_slug = ?1 LIMIT 1")
    .bind(input.oldSlug)
    .first<{ new_slug: string }>();
  if (!redirect) return { ok: false, reason: "not_found" };
  const target = await getPersonalPageBySlug(db, redirect.new_slug);
  if (!target || target.ownerUserId !== input.ownerUserId) return { ok: false, reason: "not_found" };
  await db.prepare("DELETE FROM personal_page_redirects WHERE old_slug = ?1").bind(input.oldSlug).run();
  await db
    .prepare("INSERT INTO personal_page_tombstones (slug, created_at) VALUES (?1, ?2) ON CONFLICT(slug) DO NOTHING")
    .bind(input.oldSlug, new Date().toISOString())
    .run();
  return { ok: true };
}
