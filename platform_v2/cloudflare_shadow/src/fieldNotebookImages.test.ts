import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env, ImagesBinding, R2Bucket } from "./core/env";
import { SESSION_COOKIE_NAME, type SessionSnapshot } from "./core/shared";
import {
  handleFieldNotebookCreate,
  handleFieldNotebookGet,
  handleFieldNotebookPageAttach,
  handleFieldNotebookPageImageGet,
  handleFieldNotebookPagePrivacyVerify,
  handleFieldNotebookPageRemove,
  handleFieldNotebookPublicationUpdate,
  handleFieldNotebookWithdraw,
  NOTEBOOK_MAX_PAGE_BYTES,
  NOTEBOOK_MAX_PAGES_PER_ENTRY,
  NOTEBOOK_ORGANIZER_VISUAL_PRIVACY_METHOD,
  type FieldNotebookPageView,
} from "./fieldNotebooks";
import {
  handleEventFieldNotebooksPage,
  handleFieldNotebookDetailPage,
} from "./fieldNotebookPages";
import { worker } from "./index";

type Db = Env["OBS_DB"];

// Valid small raster fixtures (matching biosecurityMedia.test.ts).
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGPUyLNhYGBgYmBgYGBgAAAJ7gDW/OIFpQAAAABJRU5ErkJggg==",
  "base64"
);
const WEBP = Buffer.from(
  "UklGRjQAAABXRUJQVlA4ICgAAABwAQCdASoCAAIAAUAmJZgCdAF1AAD+8PorXFzZEUf/CtfytfytW+AA",
  "base64"
);
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkqKKK4zwz/9k=",
  "base64"
);
const EXIF_GPS_PAYLOAD = Buffer.from("Exif\0\0GPSLatitude=35.123456;GPSLongitude=139.654321;Owner=private-person");

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function crc32(value: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of value) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(kind: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(payload.length);
  head.write(kind, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(kind), payload])));
  return Buffer.concat([head, payload, crc]);
}

function webpChunk(kind: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(kind, 0, "ascii");
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload, Buffer.alloc(payload.length % 2)]);
}

function webpContainer(chunks: Buffer[]): Buffer {
  const content = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF");
  head.writeUInt32LE(content.length, 4);
  return Buffer.concat([head, content]);
}

function jpegWithExifGps(): Buffer {
  return Buffer.concat([
    JPEG.subarray(0, 2),
    jpegSegment(0xe1, EXIF_GPS_PAYLOAD),
    jpegSegment(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0private-xmp")),
    jpegSegment(0xfe, Buffer.from("private-comment")),
    JPEG.subarray(2),
  ]);
}

function pngWithExif(): Buffer {
  return Buffer.concat([
    PNG.subarray(0, 33),
    pngChunk("eXIf", EXIF_GPS_PAYLOAD),
    pngChunk("tEXt", Buffer.from("Comment\0private-person")),
    PNG.subarray(33),
  ]);
}

function webpWithExif(): Buffer {
  const extended = Buffer.alloc(10);
  extended[0] = 0x2c;
  extended[4] = 1;
  extended[7] = 1;
  return webpContainer([
    webpChunk("VP8X", extended),
    WEBP.subarray(12),
    webpChunk("EXIF", EXIF_GPS_PAYLOAD),
    webpChunk("XMP ", Buffer.from("private-xmp")),
  ]);
}

function d1(sqlite: DatabaseSync): Db {
  const make = (query: string, values: unknown[] = []) => ({
    bind(...args: unknown[]) {
      return make(query, args);
    },
    async first<T>() {
      return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
    },
    async all<T>() {
      return { results: sqlite.prepare(query).all(...(values as never[])) as T[], success: true };
    },
    async run() {
      const r = sqlite.prepare(query).run(...(values as never[]));
      return { success: true, meta: { changes: Number(r.changes) } };
    },
    __exec() {
      const r = sqlite.prepare(query).run(...(values as never[]));
      return { success: true, meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (q: string) => make(q),
    async batch(stmts: Array<{ __exec: () => unknown }>) {
      sqlite.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.__exec());
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as Db;
}

class MemoryBucket implements R2Bucket {
  readonly objects = new Map<
    string,
    { bytes: ArrayBuffer; contentType: string; cacheControl: string; customMetadata: Record<string, string> }
  >();
  deletedKeys: string[] = [];

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | string,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string }; customMetadata?: Record<string, string> }
  ) {
    const bytes =
      value instanceof ArrayBuffer
        ? value.slice(0)
        : typeof value === "string"
          ? new TextEncoder().encode(value).buffer
          : await new Response(value).arrayBuffer();
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType ?? "",
      cacheControl: options?.httpMetadata?.cacheControl ?? "",
      customMetadata: options?.customMetadata ?? {},
    });
  }

  async get(key: string) {
    const saved = this.objects.get(key);
    if (!saved) return null;
    return {
      body: new Response(saved.bytes.slice(0)).body,
      httpMetadata: { contentType: saved.contentType },
    };
  }

  async head(key: string) {
    const saved = this.objects.get(key);
    if (!saved) return null;
    return { size: saved.bytes.byteLength, httpMetadata: { contentType: saved.contentType } };
  }

  async delete(key: string) {
    this.deletedKeys.push(key);
    this.objects.delete(key);
  }

  async list(options?: { prefix?: string; limit?: number; cursor?: string }) {
    const prefix = options?.prefix ?? "";
    const objects = Array.from(this.objects.entries())
      .filter(([k]) => k.startsWith(prefix))
      .map(([key, v]) => ({ key, size: v.bytes.byteLength }));
    return { objects, truncated: false };
  }
}

type ImageTransformCall = {
  inputBytes: number;
  transform: Record<string, unknown>;
  output: { format: string; quality?: number | string; anim?: boolean };
};

function fakeImagesBinding(
  calls: ImageTransformCall[],
  outputBytes: Buffer = WEBP
): ImagesBinding {
  return {
    input(stream: ReadableStream) {
      let transformOpts: Record<string, unknown> = {};
      const handle = {
        transform(options: Record<string, unknown>) {
          transformOpts = options;
          return handle;
        },
        async output(options: { format: string; quality?: number | string; anim?: boolean }) {
          const inputBuf = await new Response(stream).arrayBuffer();
          calls.push({ inputBytes: inputBuf.byteLength, transform: transformOpts, output: options });
          return {
            response: () =>
              new Response(Uint8Array.from(outputBytes), {
                status: 200,
                headers: { "content-type": options.format },
              }),
          };
        },
      };
      return handle;
    },
    async info() {
      return { format: "webp", width: 2, height: 2, fileSize: outputBytes.length };
    },
  };
}

function readMigration(path: string): string {
  return readFileSync(new URL(`../migrations/${path}`, import.meta.url), "utf8");
}

function userSession(userId: string, displayName: string, roleName = "member"): SessionSnapshot {
  return {
    userId,
    tokenHash: `tok-${userId}`,
    displayName,
    roleName,
    rankLabel: null,
    banned: false,
    expiresAt: "2027-01-01T00:00:00Z",
  };
}

function jsonRequest(path: string, method: string, body?: Record<string, unknown>): Request {
  return new Request(`https://zukan.earth${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function multipartRequest(
  path: string,
  files: Array<{ data: Buffer | Uint8Array; name: string; type: string; field?: string }>,
  extraHeaders: Record<string, string> = {}
): Request {
  const fd = new FormData();
  for (const item of files) {
    fd.append(item.field ?? "file", new File([Uint8Array.from(item.data)], item.name, { type: item.type }));
  }
  return new Request(`https://zukan.earth${path}`, {
    method: "POST",
    headers: { origin: "https://zukan.earth", ...extraHeaders },
    body: fd,
  });
}

function assertScriptsParse(html: string, label: string): void {
  for (const m of html.matchAll(
    /<script\b(?![^>]*\btype=["'](?:speculationrules|application\/json)["'])[^>]*>([\s\S]*?)<\/script>/g
  )) {
    assert.doesNotThrow(() => new Function(m[1] ?? ""), label);
  }
}

function setup(t: test.TestContext) {
  const obsSqlite = new DatabaseSync(":memory:");
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => {
    obsSqlite.close();
    coreSqlite.close();
  });

  obsSqlite.exec("PRAGMA foreign_keys = ON;");
  obsSqlite.exec(`
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY, legacy_event_id TEXT, event_code TEXT UNIQUE, title TEXT NOT NULL DEFAULT '',
      organizer_user_id TEXT NOT NULL, corporation_id TEXT, plan TEXT NOT NULL DEFAULT 'community',
      primary_mode TEXT NOT NULL DEFAULT 'discovery', active_modes_json TEXT NOT NULL DEFAULT '[]',
      location_lat REAL, location_lng REAL, location_radius_m INTEGER NOT NULL DEFAULT 1000,
      started_at TEXT NOT NULL, ended_at TEXT, target_species_json TEXT NOT NULL DEFAULT '[]',
      config_json TEXT NOT NULL DEFAULT '{}', field_id TEXT, template_source_session_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT,
      display_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'registered', checked_in_at TEXT
    );
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT);
    CREATE TABLE field_managers (
      manager_id TEXT PRIMARY KEY, field_id TEXT NOT NULL, user_id TEXT NOT NULL,
      role TEXT NOT NULL, expires_at TEXT
    );
    CREATE TABLE gbif_sensitive_list_versions (
      list_version TEXT PRIMARY KEY, source_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
      activated_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE gbif_sensitive_taxa (
      list_version TEXT NOT NULL, name_key TEXT NOT NULL,
      tier TEXT NOT NULL CHECK (tier IN ('fine', 'coarse', 'withhold')),
      PRIMARY KEY (list_version, name_key)
    );
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v2026-test', 'active');
  `);
  obsSqlite.exec(readMigration("observations/0107_event_hosts.sql"));
  obsSqlite.exec(readMigration("observations/0109_field_notebook_records.sql"));

  coreSqlite.exec(`
    CREATE TABLE auth_users (
      user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, role_name TEXT NOT NULL DEFAULT 'member',
      rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL);
    CREATE TABLE auth_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL
    );
    INSERT INTO auth_users (user_id, display_name, role_name) VALUES
      ('org', 'やまき', 'member'),
      ('part', 'さとう', 'member'),
      ('part2', 'たかはし', 'member'),
      ('outsider', 'そと', 'member'),
      ('admin', 'かんり', 'admin');
    INSERT INTO user_profiles (user_id, display_name) VALUES
      ('org', 'やまき'),
      ('part', 'さとう'),
      ('part2', 'たかはし'),
      ('outsider', 'そと'),
      ('admin', 'かんり');
  `);

  obsSqlite.exec(`
    INSERT INTO places (place_id, canonical_name) VALUES ('pl1', 'みなと通り');
    INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at, config_json, field_id) VALUES
      ('ev1', 'c-ev1', '朝の観察会', 'org', '2026-11-10T09:00:00+09:00', '2026-11-10T11:30:00+09:00', '{}', 'pl1');
    INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES
      ('p1', 'ev1', 'part', 'さとう', 'registered'),
      ('p2', 'ev1', 'part2', 'たかはし', 'registered');
  `);

  const obsDb = d1(obsSqlite);
  const coreDb = d1(coreSqlite) as unknown as Env["CORE_DB"];
  const bucket = new MemoryBucket();
  const imageCalls: ImageTransformCall[] = [];
  const images = fakeImagesBinding(imageCalls);
  const env = {
    OBS_DB: obsDb,
    CORE_DB: coreDb,
    ASSET_BUCKET: bucket,
    IMAGES: images,
    GEMINI_API_KEY: "synthetic-test-key",
    ENVIRONMENT: "shadow",
    PUBLIC_LOCATION_CELL_PRECISION: "geohash6",
  } as unknown as Env;

  return {
    obsSqlite,
    coreSqlite,
    obsDb,
    coreDb,
    bucket,
    imageCalls,
    env,
    organizer: userSession("org", "やまき"),
    participant: userSession("part", "さとう"),
    participant2: userSession("part2", "たかはし"),
    outsider: userSession("outsider", "そと"),
    admin: userSession("admin", "かんり", "admin"),
  };
}

async function createNotebook(
  obsDb: Db,
  coreDb: Env["CORE_DB"],
  session: SessionSnapshot,
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const res = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-11-10",
      notebookTitle: "みなと通り 観察野帳",
      speciesList: ["アオサギ"],
      bodyText: "河口で確認。",
      ...overrides,
    }),
    session,
    obsDb,
    coreDb
  );
  assert.equal(res.status, 201);
  const data = (await res.json()) as { entry: { entryId: string } };
  return data.entry.entryId;
}

test("EXIF/GPS metadata is stripped on upload and invalid inputs return 400 leaving no row or R2 object", async (t) => {
  const { obsSqlite, obsDb, coreDb, bucket, env, organizer } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);

  // 1. Upload EXIF/GPS-laden JPEG, PNG, and WebP
  for (const [label, buf, name, mime, ext] of [
    ["jpeg", jpegWithExifGps(), "scan1.jpg", "image/jpeg", "jpg"],
    ["png", pngWithExif(), "scan2.png", "image/png", "png"],
    ["webp", webpWithExif(), "scan3.webp", "image/webp", "webp"],
  ] as const) {
    const res = await handleFieldNotebookPageAttach(
      multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: buf, name, type: mime }]),
      organizer,
      env,
      entryId
    );
    assert.equal(res.status, 201, label);
    const data = (await res.json()) as { ok: boolean; page: FieldNotebookPageView };
    assert.equal(data.ok, true);
    assert.equal(data.page.exifScrubState, "scrubbed");
    assert.equal(data.page.imagePrivacyStatus, "pending");
    assert.equal(data.page.publicDisplayConsent, false);
    assert.equal(data.page.hasPublicDerivative, false);
    assert.equal(data.page.publiclyDeliverable, false);
    assert.equal(data.page.mime, mime);
    assert.equal(data.page.width, 2);
    assert.equal(data.page.height, 2);
    assert.match(data.page.sha256, /^[a-f0-9]{64}$/);

    const expectedKey = `notebooks/private/${entryId}/${data.page.pageAssetId}.${ext}`;
    const savedObj = bucket.objects.get(expectedKey);
    assert.ok(savedObj, `private object saved at ${expectedKey}`);
    const savedBuf = Buffer.from(savedObj.bytes);
    assert.equal(savedBuf.includes(EXIF_GPS_PAYLOAD), false, `${label} must not retain EXIF/GPS`);
    assert.equal(savedBuf.includes(Buffer.from("GPSLatitude")), false);
    assert.equal(savedBuf.includes(Buffer.from("private-xmp")), false);
    assert.equal(savedBuf.includes(Buffer.from("private-comment")), false);
    assert.equal(savedBuf.includes(Buffer.from("private-person")), false);

    const dbRow = obsSqlite
      .prepare("SELECT original_object_key, public_derivative_key, exif_scrub_state, image_privacy_status, public_display_consent FROM field_notebook_pages WHERE page_asset_id = ?")
      .get(data.page.pageAssetId) as Record<string, unknown>;
    assert.equal(dbRow.original_object_key, expectedKey);
    assert.equal(dbRow.public_derivative_key, null);
    assert.equal(dbRow.exif_scrub_state, "scrubbed");
    assert.equal(dbRow.image_privacy_status, "pending");
    assert.equal(dbRow.public_display_consent, 0);
  }

  const countBeforeBad = Number(
    (obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_pages").get() as { n: number }).n
  );
  const objectsBeforeBad = bucket.objects.size;

  // 2. Corrupt / mismatched / executable inputs fail closed with 400 and leave nothing
  for (const [data, name, type] of [
    [JPEG.subarray(0, -3), "trunc.jpg", "image/jpeg"],
    [PNG, "wrong-mime.jpg", "image/jpeg"],
    [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "bad.png", "image/png"],
  ] as const) {
    const res = await handleFieldNotebookPageAttach(
      multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data, name, type }]),
      organizer,
      env,
      entryId
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "photo_format_invalid");
  }

  // Multi-file request where 2nd file is invalid must not partially save 1st file
  const partialRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [
      { data: JPEG, name: "good.jpg", type: "image/jpeg" },
      { data: JPEG.subarray(0, -4), name: "corrupt.jpg", type: "image/jpeg" },
    ]),
    organizer,
    env,
    entryId
  );
  assert.equal(partialRes.status, 400);
  assert.equal(
    Number((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_pages").get() as { n: number }).n),
    countBeforeBad
  );
  assert.equal(bucket.objects.size, objectsBeforeBad);
});

test("pending and public_display_consent=0 images return 404 to public/participants, original to owner/organizer/admin, and WebP derivative only when verified+consented", async (t) => {
  const { obsSqlite, obsDb, coreDb, bucket, imageCalls, env, organizer, participant, participant2, outsider, admin } =
    setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);

  // Publish text publicly first (text publication is independent of unverified images)
  const pubRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubRes.status, 200);

  // Attach scan image (pending, consent=0)
  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: jpegWithExifGps(), name: "p1.jpg", type: "image/jpeg" }]),
    organizer,
    env,
    entryId
  );
  assert.equal(attachRes.status, 201);
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;

  // Pending image: 404 for anonymous, outsider, and event participant
  for (const viewer of [null, outsider, participant]) {
    const imgRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      viewer,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(imgRes.status, 404);
  }

  // Pending image: 200 original with cache-control: private, no-store for owner/organizer and admin
  for (const viewer of [organizer, admin]) {
    const imgRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      viewer,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get("cache-control"), "private, no-store");
    assert.equal(imgRes.headers.get("content-type"), "image/jpeg");
    assert.equal(imgRes.headers.get("x-notebook-image-variant"), "original");
  }

  // Public HTML list & detail must NOT show pending thumbnail
  const anonListPending = await (await handleEventFieldNotebooksPage("ev1", "ja", null, obsDb, coreDb)).text();
  assert.doesNotMatch(anonListPending, /data-notebook-thumbnails="1"/);
  assert.doesNotMatch(anonListPending, new RegExp(page.pageAssetId));

  const anonDetailPending = await (await handleFieldNotebookDetailPage(entryId, "ja", null, obsDb, coreDb)).text();
  assert.doesNotMatch(anonDetailPending, /data-notebook-pages="1"/);
  assert.doesNotMatch(anonDetailPending, new RegExp(page.pageAssetId));

  // Organizer detail page DOES show management UI with preview + FacePrivacy script
  const orgDetailPending = await (await handleFieldNotebookDetailPage(entryId, "ja", organizer, obsDb, coreDb)).text();
  assert.match(orgDetailPending, /data-notebook-manage-pages="1"/);
  assert.match(orgDetailPending, /\/assets\/face-privacy/);
  assert.match(orgDetailPending, new RegExp(page.pageAssetId));
  assert.doesNotMatch(orgDetailPending, /data-notebook-pages="1"/);
  assertScriptsParse(orgDetailPending, "organizer detail pending");

  // Verify visually WITHOUT publicDisplayConsent (consent stays 0)
  const verifyNoConsent = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      status: "no_person_verified",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: false,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyNoConsent.status, 200);
  const verifiedNoConsentData = (await verifyNoConsent.json()) as { page: FieldNotebookPageView };
  assert.equal(verifiedNoConsentData.page.imagePrivacyStatus, "no_person_verified");
  assert.equal(verifiedNoConsentData.page.publicDisplayConsent, false);
  assert.equal(verifiedNoConsentData.page.hasPublicDerivative, true);
  assert.equal(verifiedNoConsentData.page.publiclyDeliverable, false);

  // Check Cloudflare Images transform options (long edge <= 1600px, WebP)
  assert.equal(imageCalls.length, 1);
  assert.deepEqual(imageCalls[0]?.transform, { width: 1600, height: 1600, fit: "scale-down" });
  assert.equal(imageCalls[0]?.output.format, "image/webp");

  // Check audit log recorded verifier and method
  const auditRow = obsSqlite
    .prepare("SELECT actor_user_id, action, detail_json FROM field_notebook_audit WHERE entry_id = ? AND action = 'verify_image_privacy' ORDER BY created_at DESC LIMIT 1")
    .get(entryId) as { actor_user_id: string; action: string; detail_json: string };
  assert.equal(auditRow.actor_user_id, "org");
  const auditDetail = JSON.parse(auditRow.detail_json) as Record<string, unknown>;
  assert.equal(auditDetail.method, NOTEBOOK_ORGANIZER_VISUAL_PRIVACY_METHOD);
  assert.equal(auditDetail.verifiedBy, "org");

  // Verified with public_display_consent=0 MUST STILL return 404 to general/participant viewers
  for (const viewer of [null, outsider, participant]) {
    const imgRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      viewer,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(imgRes.status, 404);
  }
  const anonListNoConsent = await (await handleEventFieldNotebooksPage("ev1", "ja", null, obsDb, coreDb)).text();
  assert.doesNotMatch(anonListNoConsent, /data-notebook-thumbnails="1"/);

  // Now verify with publicDisplayConsent=true -> public/participant get WebP derivative and thumbnails
  const verifyWithConsent = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      status: "redacted_verified",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyWithConsent.status, 200);
  const consentedPage = ((await verifyWithConsent.json()) as { page: FieldNotebookPageView }).page;
  assert.equal(consentedPage.imagePrivacyStatus, "redacted_verified");
  assert.equal(consentedPage.publicDisplayConsent, true);
  assert.equal(consentedPage.publiclyDeliverable, true);
  assert.ok(bucket.objects.has(`notebooks/public/${entryId}/${page.pageAssetId}.webp`));

  for (const viewer of [null, outsider, participant]) {
    const imgRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      viewer,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get("content-type"), "image/webp");
    assert.equal(imgRes.headers.get("x-notebook-image-variant"), "public_derivative");
    assert.deepEqual(Buffer.from(await imgRes.arrayBuffer()), WEBP);
  }

  // Public HTML list & detail now render thumbnail using the shared visibility judgment
  const anonListConsented = await (await handleEventFieldNotebooksPage("ev1", "ja", null, obsDb, coreDb)).text();
  assert.match(anonListConsented, /data-notebook-thumbnails="1"/);
  assert.ok(anonListConsented.includes(page.imageUrl));

  const anonDetailConsented = await (await handleFieldNotebookDetailPage(entryId, "ja", null, obsDb, coreDb)).text();
  assert.match(anonDetailConsented, /data-notebook-pages="1"/);
  assert.ok(anonDetailConsented.includes(page.imageUrl));

  // Verify English detail page has zero Japanese leakage and valid scripts
  const enOrgDetail = await (await handleFieldNotebookDetailPage(entryId, "en", organizer, obsDb, coreDb)).text();
  assert.doesNotMatch(
    enOrgDetail.replace(/<style[\s\S]*?<\/style>/g, "").replace(/みなと通り|観察野帳|アオサギ|河口で確認。|やまき|朝の観察会/g, ""),
    /野帳|観察日|記入者|下書き|一般公開|プライバシー|スキャン/
  );
  assertScriptsParse(enOrgDetail, "en organizer detail");

  // Entry withdraw -> image delivery returns 404 for ALL subjects (including owner, organizer, admin)
  const withdrawRes = await handleFieldNotebookWithdraw(
    jsonRequest(`/api/v1/notebooks/${entryId}/withdraw`, "POST"),
    organizer,
    obsDb,
    entryId
  );
  assert.equal(withdrawRes.status, 200);

  for (const viewer of [null, outsider, participant, participant2, organizer, admin]) {
    const imgRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      viewer,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(imgRes.status, 404);
  }
});

test("account withdrawal withdraws a published public notebook and refuses its public page image", async (t) => {
  const { obsSqlite, obsDb, coreDb, env, organizer } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);
  const pubRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubRes.status, 200);

  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "p1.jpg", type: "image/jpeg" }]),
    organizer,
    env,
    entryId
  );
  assert.equal(attachRes.status, 201);
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;
  const verifyRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      status: "redacted_verified",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyRes.status, 200);

  const beforeRes = await handleFieldNotebookPageImageGet(
    new Request(`https://zukan.earth${page.imageUrl}`),
    null,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(beforeRes.status, 200);

  obsSqlite.exec(readMigration("observations/0013_reverse_delta_ledger.sql"));
  obsSqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, partition_month TEXT, emergency_hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY);
    CREATE TABLE public_map_snapshot_records_v1 (snapshot_key TEXT, occurrence_id TEXT, PRIMARY KEY (snapshot_key, occurrence_id));
    CREATE TABLE public_map_snapshot_meta (snapshot_key TEXT PRIMARY KEY, generated_at TEXT, source_sample_size INTEGER, public_record_count INTEGER, refreshed_by TEXT, policy_json TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
  `);
  const withdrawCoreSqlite = new DatabaseSync(":memory:");
  t.after(() => withdrawCoreSqlite.close());
  withdrawCoreSqlite.exec(`
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, display_name TEXT NOT NULL DEFAULT '', role_name TEXT NOT NULL DEFAULT 'member', rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, last_used_at TEXT);
    CREATE TABLE sessions (user_id TEXT);
    CREATE TABLE user_language_preferences (user_id TEXT);
    CREATE TABLE users (user_id TEXT);
  `);
  const rawToken = "account-withdraw-notebook-token";
  withdrawCoreSqlite.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, 0, ?)"
  ).run(createHash("sha256").update(rawToken).digest("hex"), "org", "やまき", "member", "2027-01-01T00:00:00Z");
  const withdrawEnv = { ...env, CORE_DB: d1(withdrawCoreSqlite) as unknown as Env["CORE_DB"] };

  const withdrawRes = await worker.fetch(new Request("https://zukan.earth/api/v1/account/withdraw", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://zukan.earth",
      cookie: `${SESSION_COOKIE_NAME}=${rawToken}`,
    },
    body: JSON.stringify({ acknowledged: true }),
  }), withdrawEnv);
  assert.equal(withdrawRes.status, 200);

  const row = obsSqlite.prepare(
    "SELECT publication_state, visibility_scope, withdrawn_at FROM field_notebook_entries WHERE entry_id = ?"
  ).get(entryId) as { publication_state: string; visibility_scope: string; withdrawn_at: string | null };
  assert.equal(row.publication_state, "withdrawn");
  assert.equal(row.visibility_scope, "private");
  assert.ok(row.withdrawn_at);

  const afterRes = await handleFieldNotebookPageImageGet(
    new Request(`https://zukan.earth${page.imageUrl}`),
    null,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(afterRes.status, 404);
});

test("auto Gemini privacy screening, fail-closed derivative metadata verification, and no bypass path for public_derivative_key", async (t) => {
  const { obsSqlite, obsDb, coreDb, bucket, env, participant } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, participant);

  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: PNG, name: "scan.png", type: "image/png" }]),
    participant,
    env,
    entryId
  );
  assert.equal(attachRes.status, 201);
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;
  const pubKey = `notebooks/public/${entryId}/${page.pageAssetId}.webp`;

  // 1. Visual verification without required checkboxes fails 400 and never writes derivative
  const missingChecks = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: false,
    }),
    userSession("admin", "かんり", "admin"),
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(missingChecks.status, 400);
  assert.equal(bucket.objects.has(pubKey), false);

  // 2. If env.IMAGES outputs WebP WITH EXIF/GPS metadata, verification rejects 422 and writes nothing
  const dirtyCalls: ImageTransformCall[] = [];
  const dirtyEnv = { ...env, IMAGES: fakeImagesBinding(dirtyCalls, webpWithExif()) } as Env;
  const dirtyRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "auto",
      publicDisplayConsent: true,
    }),
    participant,
    dirtyEnv,
    entryId,
    page.pageAssetId
  );
  assert.equal(dirtyRes.status, 422);
  assert.equal(((await dirtyRes.json()) as { error: string }).error, "derivative_privacy_check_failed");
  assert.equal(bucket.objects.has(pubKey), false);

  // 3. Auto Gemini screening flagging a person -> 422, status=flagged, public_derivative_key stays NULL
  const flaggedFetcher = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    person: true,
                    personal_information: false,
                    sensitive_content: false,
                    uncertain: false,
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as unknown as typeof fetch;

  const flaggedRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "auto",
      publicDisplayConsent: true,
    }),
    participant,
    env,
    entryId,
    page.pageAssetId,
    { fetcher: flaggedFetcher }
  );
  assert.equal(flaggedRes.status, 422);
  assert.equal(((await flaggedRes.json()) as { error: string }).error, "image_privacy_flagged");
  assert.equal(bucket.objects.has(pubKey), false);
  const flaggedDbRow = obsSqlite
    .prepare("SELECT image_privacy_status, public_derivative_key, public_display_consent FROM field_notebook_pages WHERE page_asset_id = ?")
    .get(page.pageAssetId) as Record<string, unknown>;
  assert.equal(flaggedDbRow.image_privacy_status, "flagged");
  assert.equal(flaggedDbRow.public_derivative_key, null);
  assert.equal(flaggedDbRow.public_display_consent, 0);

  // 4. Auto Gemini screening passing clear -> 200, redacted_verified (when clientFacePrivacy=redacted), derivative written
  const clearFetcher = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    person: false,
                    personal_information: false,
                    sensitive_content: false,
                    uncertain: false,
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    )) as unknown as typeof fetch;

  const clearRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "auto",
      clientFacePrivacy: "redacted",
      publicDisplayConsent: true,
    }),
    participant,
    env,
    entryId,
    page.pageAssetId,
    { fetcher: clearFetcher }
  );
  assert.equal(clearRes.status, 200);
  const clearData = (await clearRes.json()) as { page: FieldNotebookPageView };
  assert.equal(clearData.page.imagePrivacyStatus, "redacted_verified");
  assert.equal(clearData.page.publicDisplayConsent, true);
  assert.equal(clearData.page.hasPublicDerivative, true);
  assert.ok(bucket.objects.has(pubKey));

  const verifiedRow = obsSqlite
    .prepare("SELECT image_privacy_method, image_privacy_verified_by, image_privacy_verified_at, public_derivative_key FROM field_notebook_pages WHERE page_asset_id = ?")
    .get(page.pageAssetId) as Record<string, unknown>;
  assert.equal(verifiedRow.image_privacy_method, "mediapipe-redact+gemini-privacy/v1");
  assert.equal(verifiedRow.image_privacy_verified_by, "part");
  assert.ok(verifiedRow.image_privacy_verified_at);
  assert.equal(verifiedRow.public_derivative_key, pubKey);
});

test("limits (10MB+, 9th page, unsupported MIME), logical delete without physical R2 deletion, and unauthorized caller rejections", async (t) => {
  const { obsSqlite, obsDb, coreDb, bucket, env, organizer, participant, participant2, outsider } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, participant);

  // 1. Unauthorized callers: unauthenticated=401, outsider/other participant=403
  assert.equal(
    (
      await handleFieldNotebookPageAttach(
        multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "a.jpg", type: "image/jpeg" }]),
        null,
        env,
        entryId
      )
    ).status,
    401
  );
  for (const unauthorizedUser of [outsider, participant2]) {
    assert.equal(
      (
        await handleFieldNotebookPageAttach(
          multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "a.jpg", type: "image/jpeg" }]),
          unauthorizedUser,
          env,
          entryId
        )
      ).status,
      403
    );
  }

  // 2. Unsupported MIME -> 400
  for (const mime of ["image/gif", "image/svg+xml", "application/pdf"]) {
    const res = await handleFieldNotebookPageAttach(
      multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: Buffer.from("dummy"), name: "x.bin", type: mime }]),
      participant,
      env,
      entryId
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "unsupported_media_type");
  }

  // 3. > 10MB file -> 400
  const oversized = Buffer.alloc(NOTEBOOK_MAX_PAGE_BYTES + 1, 0xaa);
  const overRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: oversized, name: "big.jpg", type: "image/jpeg" }]),
    participant,
    env,
    entryId
  );
  assert.equal(overRes.status, 400);
  assert.equal(((await overRes.json()) as { error: string }).error, "file_too_large");

  // 4. Attach up to 8 pages; 9th page rejected with 400
  const attachedIds: string[] = [];
  for (let i = 0; i < NOTEBOOK_MAX_PAGES_PER_ENTRY; i++) {
    const res = await handleFieldNotebookPageAttach(
      multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: `p${i}.jpg`, type: "image/jpeg" }]),
      participant,
      env,
      entryId
    );
    assert.equal(res.status, 201, `page ${i + 1}`);
    attachedIds.push(((await res.json()) as { page: FieldNotebookPageView }).page.pageAssetId);
  }

  const objectsAtEight = bucket.objects.size;
  const ninthRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "p9.jpg", type: "image/jpeg" }]),
    participant,
    env,
    entryId
  );
  assert.equal(ninthRes.status, 400);
  assert.equal(((await ninthRes.json()) as { error: string }).error, "max_pages_exceeded");
  assert.equal(bucket.objects.size, objectsAtEight);

  const targetPageId = attachedIds[0]!;

  // 5. Unauthorized callers cannot verify or remove
  for (const unauthorizedUser of [outsider, participant2]) {
    assert.equal(
      (
        await handleFieldNotebookPagePrivacyVerify(
          jsonRequest(`/api/v1/notebooks/${entryId}/pages/${targetPageId}/privacy-verify`, "POST", {
            mode: "visual",
            privacyConfirmed: true,
            rightsConfirmed: true,
          }),
          unauthorizedUser,
          env,
          entryId,
          targetPageId
        )
      ).status,
      403
    );
    assert.equal(
      (
        await handleFieldNotebookPageRemove(
          jsonRequest(`/api/v1/notebooks/${entryId}/pages/${targetPageId}`, "DELETE"),
          unauthorizedUser,
          obsDb,
          entryId,
          targetPageId
        )
      ).status,
      403
    );
  }

  // Event participant owner cannot self-approve visual mode on event-linked notebook (403 organizer_approval_required)
  const selfVisual = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${targetPageId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: true,
    }),
    participant,
    env,
    entryId,
    targetPageId
  );
  assert.equal(selfVisual.status, 403);
  assert.equal(((await selfVisual.json()) as { error: string }).error, "organizer_approval_required");

  // 6. Logical delete sets deleted_at, logs remove_page, does NOT delete R2 object, and image becomes 404
  const r2KeyBeforeDelete = `notebooks/private/${entryId}/${targetPageId}.jpg`;
  assert.ok(bucket.objects.has(r2KeyBeforeDelete));
  const delRes = await handleFieldNotebookPageRemove(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${targetPageId}`, "DELETE"),
    organizer,
    obsDb,
    entryId,
    targetPageId
  );
  assert.equal(delRes.status, 200);
  assert.ok(bucket.objects.has(r2KeyBeforeDelete), "R2 object must NOT be physically deleted");
  assert.equal(bucket.deletedKeys.includes(r2KeyBeforeDelete), false);

  const deletedRow = obsSqlite
    .prepare("SELECT deleted_at FROM field_notebook_pages WHERE page_asset_id = ?")
    .get(targetPageId) as { deleted_at: string | null };
  assert.ok(deletedRow.deleted_at);

  const removeAudit = obsSqlite
    .prepare("SELECT action, actor_user_id FROM field_notebook_audit WHERE entry_id = ? AND action = 'remove_page' LIMIT 1")
    .get(entryId) as { action: string; actor_user_id: string } | undefined;
  assert.equal(removeAudit?.action, "remove_page");
  assert.equal(removeAudit?.actor_user_id, "org");

  assert.equal(
    (
      await handleFieldNotebookPageImageGet(
        new Request(`https://zukan.earth/api/v1/notebooks/${entryId}/pages/${targetPageId}/image`),
        participant,
        env,
        entryId,
        targetPageId
      )
    ).status,
    404
  );

  // Entry detail JSON no longer lists deleted page
  const detailData = (await (
    await handleFieldNotebookGet(new Request(`https://zukan.earth/api/v1/notebooks/${entryId}`), participant, obsDb, entryId, coreDb)
  ).json()) as { entry: { pages: FieldNotebookPageView[] } };
  assert.equal(detailData.entry.pages.some((p) => p.pageAssetId === targetPageId), false);
});

test("worker.fetch routes for notebook page attach, privacy-verify, image delivery, and delete", async (t) => {
  const { obsDb, coreDb, env, organizer } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);
  await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );

  // Unauthenticated mutation via worker.fetch -> 401
  const unauthAttach = await worker.fetch(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "a.jpg", type: "image/jpeg" }]),
    env
  );
  assert.equal(unauthAttach.status, 401);

  // Attach directly then verify worker.fetch GET /image returns 404 while pending
  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "a.jpg", type: "image/jpeg" }]),
    organizer,
    env,
    entryId
  );
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;

  const workerPendingImg = await worker.fetch(new Request(`https://zukan.earth${page.imageUrl}`), env);
  assert.equal(workerPendingImg.status, 404);

  // Verify + consent -> worker.fetch GET /image returns 200 WebP
  const verifyRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyRes.status, 200);

  const workerPublicImg = await worker.fetch(new Request(`https://zukan.earth${page.imageUrl}`), env);
  assert.equal(workerPublicImg.status, 200);
  assert.equal(workerPublicImg.headers.get("content-type"), "image/webp");

  // Unauthenticated verify and delete via worker.fetch -> 401
  const unauthVerify = await worker.fetch(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", { mode: "auto" }),
    env
  );
  assert.equal(unauthVerify.status, 401);

  const unauthDelete = await worker.fetch(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}`, "DELETE"),
    env
  );
  assert.equal(unauthDelete.status, 401);
});

test("event_participants scope and missing IMAGES binding fail closed", async (t) => {
  const { obsDb, coreDb, bucket, env, organizer, participant, outsider } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);

  const pubPart = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "event_participants",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubPart.status, 200);

  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "ev.jpg", type: "image/jpeg" }]),
    organizer,
    env,
    entryId
  );
  assert.equal(attachRes.status, 201);
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;

  // Missing IMAGES binding fails closed with 503 and writes no public derivative
  const noImagesEnv = { ...env, IMAGES: undefined } as unknown as Env;
  const noImagesRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    noImagesEnv,
    entryId,
    page.pageAssetId
  );
  assert.equal(noImagesRes.status, 503);
  assert.equal(((await noImagesRes.json()) as { error: string }).error, "images_binding_unavailable");
  assert.equal(bucket.objects.has(`notebooks/public/${entryId}/${page.pageAssetId}.webp`), false);

  // Verify + consent succeeds with IMAGES binding
  const verifyRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyRes.status, 200);

  // Event participant receives 200 WebP derivative, while anon/outsider still receive 404
  const partImg = await handleFieldNotebookPageImageGet(
    new Request(`https://zukan.earth${page.imageUrl}`),
    participant,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(partImg.status, 200);
  assert.equal(partImg.headers.get("content-type"), "image/webp");
  assert.equal(partImg.headers.get("cache-control"), "private, no-store");

  for (const denied of [null, outsider]) {
    const deniedRes = await handleFieldNotebookPageImageGet(
      new Request(`https://zukan.earth${page.imageUrl}`),
      denied,
      env,
      entryId,
      page.pageAssetId
    );
    assert.equal(deniedRes.status, 404);
  }
});

test("handleFieldNotebookPageImageGet denies delivery when visibility_scope shrinks while R2 fetch is in flight", async (t) => {
  const { obsSqlite, obsDb, coreDb, bucket, env, organizer, outsider } = setup(t);
  const entryId = await createNotebook(obsDb, coreDb, organizer);

  const pubRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubRes.status, 200);

  const attachRes = await handleFieldNotebookPageAttach(
    multipartRequest(`/api/v1/notebooks/${entryId}/pages`, [{ data: JPEG, name: "race.jpg", type: "image/jpeg" }]),
    organizer,
    env,
    entryId
  );
  assert.equal(attachRes.status, 201);
  const page = ((await attachRes.json()) as { page: FieldNotebookPageView }).page;

  const verifyRes = await handleFieldNotebookPagePrivacyVerify(
    jsonRequest(`/api/v1/notebooks/${entryId}/pages/${page.pageAssetId}/privacy-verify`, "POST", {
      mode: "visual",
      privacyConfirmed: true,
      rightsConfirmed: true,
      publicDisplayConsent: true,
    }),
    organizer,
    env,
    entryId,
    page.pageAssetId
  );
  assert.equal(verifyRes.status, 200);

  let getCalls = 0;
  const racingBucket: R2Bucket = {
    put: bucket.put.bind(bucket),
    head: bucket.head.bind(bucket),
    delete: bucket.delete.bind(bucket),
    list: bucket.list.bind(bucket),
    async get(key: string) {
      getCalls += 1;
      obsSqlite
        .prepare("UPDATE field_notebook_entries SET visibility_scope = 'event_participants' WHERE entry_id = ?")
        .run(entryId);
      return bucket.get(key);
    },
  };
  const racingEnv: Env = { ...env, ASSET_BUCKET: racingBucket };

  const res = await handleFieldNotebookPageImageGet(
    new Request(`https://zukan.earth${page.imageUrl}`),
    outsider,
    racingEnv,
    entryId,
    page.pageAssetId
  );
  assert.equal(getCalls, 1);
  assert.equal(res.status, 404);
});
