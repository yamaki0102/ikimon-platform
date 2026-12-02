import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import { AI_NOTE_RULE_VERSION } from "./recordAiNote";
import { buildFeaturePlaceMutations, type ReadingFoundItem, type ReadingPlaceFields, type ReadingPlaceValue, type RecordReading, type RecordReadingMedia } from "./recordReading";
import {
  RECORD_PAGE_AI_NOTE_DISCLOSURE_JA,
  RECORD_PAGE_AI_PLACE_DISCLOSURE_JA,
  RECORD_PAGE_AI_TITLE_AND_NOTE_DISCLOSURE_JA,
  RECORD_PAGE_SECTION_ORDER,
  buildRecordPageAiNote,
  buildRecordPageSections,
  recordPageSectionsJson,
} from "./recordPageSections";

const noPlace = (): ReadingPlaceFields => ({ place_type: null, contact_surface: null, surrounding_cover: null, environment_condition: null, human_change: null });
const placeValue = (code: string, labelJa: string, state: ReadingPlaceValue["state"] = "ai_read"): ReadingPlaceValue => ({ itemId: `p-${code}`, code, labelJa, state, actorKind: "ai", locator: { kind: "full" } });
const feature = (code: string, labelJa: string, over: Partial<ReadingFoundItem> = {}): ReadingFoundItem => ({ itemId: `f-${code}`, kind: "feature", state: "ai_read", code, labelJa, observationId: null, name: null, locator: { kind: "full" }, ...over });
const organism = (name: string, over: Partial<ReadingFoundItem> = {}): ReadingFoundItem => ({ itemId: `o-${name}`, kind: "organism", state: "ai_read", code: null, labelJa: null, observationId: `obs-${name}`, name: { vernacular: name, scientific: null, rank: "species" }, locator: { kind: "full" }, ...over });
const mediaEntry = (assetId: string, over: Partial<RecordReadingMedia> = {}): RecordReadingMedia => ({ assetId, mediaKind: "photo", position: 0, durationMs: null, found: [], place: noPlace(), placeRead: false, ...over });
const reading = (media: RecordReadingMedia[], recordLevel: Partial<RecordReading["recordLevel"]> = {}): RecordReading => ({
  recordId: "r1", analyzed: true, media, recordLevel: { found: [], place: noPlace(), placeRead: false, ...recordLevel },
});
const ref = (mediaId: string, mediaKind: "photo" | "video" | "audio" = "photo") => ({ mediaId, mediaKind });

test("two photos get their own found items and place", () => {
  const sections = buildRecordPageSections({
    reading: reading([
      mediaEntry("a1", { found: [organism("スズメ")], place: { ...noPlace(), place_type: placeValue("urban", "まちなか") }, placeRead: true }),
      mediaEntry("a2", { position: 1, found: [feature("grass_patch", "草むら")] }),
    ]),
    media: [ref("a1"), ref("a2")],
  }).media;
  assert.deepEqual(sections[0]!.found.map((item) => [item.kind, item.label]), [["organism", "スズメ"]]);
  assert.deepEqual(sections[0]!.place, [{ slot: "place_type", code: "urban", label: "まちなか", state: "ai_read" }]);
  assert.equal(sections[0]!.placeState, "read");
  assert.deepEqual(sections[1]!.found.map((item) => [item.kind, item.label]), [["feature", "草むら"]]);
  assert.equal(sections[1]!.place, null);
  assert.equal(sections[1]!.placeState, "pending");
});

test("feature-only video keeps revetment and grass patch with time ranges", () => {
  const sections = buildRecordPageSections({
    reading: reading([mediaEntry("v1", {
      mediaKind: "video",
      found: [
        feature("revetment", "護岸", { locator: { kind: "time_range", startMs: 0, endMs: 5000 } }),
        feature("grass_patch", "草むら", { locator: { kind: "time_range", startMs: 5000, endMs: 9000 } }),
      ],
      place: { ...noPlace(), place_type: placeValue("water_edge", "水辺"), surrounding_cover: placeValue("low_grass", "低い草") },
      placeRead: true,
    })]),
    media: [ref("v1", "video")],
  }).media;
  assert.deepEqual(sections[0]!.found.map((item) => item.label), ["護岸", "草むら"]);
  assert.deepEqual(sections[0]!.found[0]!.timeRange, { startMs: 0, endMs: 5000 });
  assert.equal(sections[0]!.place!.length, 2);
  assert.equal(sections[0]!.kind, "video");
});

test("readings of assets outside the public media list are dropped without leaking", () => {
  const sections = buildRecordPageSections({
    reading: reading([
      mediaEntry("hidden", { found: [organism("ヒミツ")] }),
      mediaEntry("a1", { position: 1, found: [organism("スズメ")] }),
    ]),
    media: [ref("a1")],
  });
  assert.equal(sections.media.length, 1);
  assert.equal(sections.media[0]!.assetId, "a1");
  assert.doesNotMatch(JSON.stringify(recordPageSectionsJson(sections)), /hidden|ヒミツ/u);
});

test("protected record strips time detail from organisms but not features", () => {
  const locator = { kind: "time_range" as const, startMs: 1000, endMs: 3000 };
  const input = reading([mediaEntry("v1", { mediaKind: "video", found: [organism("希少種", { locator }), feature("revetment", "護岸", { locator })] })]);
  const blocked = buildRecordPageSections({ reading: input, media: [ref("v1", "video")], protectedRecord: true }).media[0]!;
  assert.equal(blocked.found.find((item) => item.kind === "organism")!.timeRange, undefined);
  assert.deepEqual(blocked.found.find((item) => item.kind === "feature")!.timeRange, { startMs: 1000, endMs: 3000 });
  const open = buildRecordPageSections({ reading: input, media: [ref("v1", "video")] }).media[0]!;
  assert.deepEqual(open.found.find((item) => item.kind === "organism")!.timeRange, { startMs: 1000, endMs: 3000 });
});

test("record without a reading falls back to unread sections", () => {
  for (const missing of [null, undefined, reading([])]) {
    const sections = buildRecordPageSections({ reading: missing, media: [ref("a1"), ref("a2")] }).media;
    assert.equal(sections.length, 2);
    for (const section of sections) {
      assert.deepEqual(section.found, []);
      assert.equal(section.place, null);
      assert.equal(section.fromReading, false);
    }
  }
});

test("record-level items fill media without their own, duplicates and unknown values are removed", () => {
  const sections = buildRecordPageSections({
    reading: reading(
      [mediaEntry("a1", { found: [organism("スズメ"), organism("スズメ")], place: { ...noPlace(), contact_surface: placeValue("unknown", "分からない") }, placeRead: true }), mediaEntry("a2", { position: 1 })],
      { found: [feature("building", "建物")], place: { ...noPlace(), place_type: placeValue("urban", "まちなか") }, placeRead: true },
    ),
    media: [ref("a1"), ref("a2")],
  }).media;
  assert.deepEqual(sections[0]!.found.map((item) => item.label), ["スズメ"]);
  assert.deepEqual(sections[0]!.place!.map((field) => field.slot), ["place_type"]);
  assert.deepEqual(sections[1]!.found.map((item) => item.label), ["建物"]);
  assert.deepEqual(sections[1]!.place!.map((field) => field.slot), ["place_type"]);
});

test("buildRecordPageAiNote matches HTML disclosure rules and strips slot 3 for non-owners", () => {
  const slots = [
    { slot: 1 as const, text: "水辺の護岸と草むらが並んでいます。" },
    { slot: 3 as const, text: "次は少し離れて撮ると、全体の位置関係も残せます。" },
  ];
  const publicNote = buildRecordPageAiNote(slots, { owner: false, hasCustomTitle: false });
  assert.deepEqual(publicNote, {
    text: "水辺の護岸と草むらが並んでいます。",
    slots: [{ slot: 1, text: "水辺の護岸と草むらが並んでいます。" }],
    disclosure: RECORD_PAGE_AI_TITLE_AND_NOTE_DISCLOSURE_JA,
  });
  const customNote = buildRecordPageAiNote(slots, { owner: true, hasCustomTitle: true });
  assert.equal(customNote?.slots.length, 2);
  assert.equal(customNote?.disclosure, RECORD_PAGE_AI_NOTE_DISCLOSURE_JA);
  assert.equal(buildRecordPageAiNote([], { owner: false }), null);
});

test("recordPageSectionsJson includes fixed sectionOrder, placeDisclosure and aiNote", () => {
  const sections = buildRecordPageSections({
    reading: reading([mediaEntry("v1", {
      mediaKind: "video",
      found: [
        feature("revetment", "護岸", { locator: { kind: "time_range", startMs: 0, endMs: 4000 } }),
        feature("grass_patch", "草むら", { locator: { kind: "time_range", startMs: 4000, endMs: 8000 } }),
      ],
      place: { ...noPlace(), place_type: placeValue("water_edge", "水辺"), surrounding_cover: placeValue("low_grass", "低い草") },
      placeRead: true,
    })]),
    media: [ref("v1", "video")],
  });
  const aiNote = buildRecordPageAiNote([{ slot: 2, text: "このあたりの水辺には、公開された記録が12件あります。" }], { owner: false });
  const json = recordPageSectionsJson(sections, aiNote);
  assert.deepEqual(json.sectionOrder, [...RECORD_PAGE_SECTION_ORDER]);
  assert.equal(json.media[0]!.placeDisclosure, RECORD_PAGE_AI_PLACE_DISCLOSURE_JA);
  assert.deepEqual(json.aiNote, aiNote);
});

const applyMigrations = (db: DatabaseSync, dir: string, only?: string[]) => {
  const root = path.join(process.cwd(), "migrations", dir);
  for (const file of readdirSync(root).filter((name) => name.endsWith(".sql") && (!only || only.some((prefix) => name.startsWith(prefix)))).sort()) {
    db.exec(readFileSync(path.join(root, file), "utf8"));
  }
};

function d1Shim(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          const params = values as Array<string | number | null>;
          return {
            sql,
            values: params,
            first: async () => db.prepare(sql).get(...params) ?? null,
            all: async () => ({ results: db.prepare(sql).all(...params) }),
            run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
          };
        },
        first: async () => db.prepare(sql).get() ?? null,
        all: async () => ({ results: db.prepare(sql).all() }),
        run: async () => ({ meta: { changes: Number(db.prepare(sql).run().changes) } }),
      };
    },
    async batch(statements: Array<{ sql: string; values: Array<string | number | null> }>) {
      db.exec("BEGIN");
      try {
        const out = statements.map((statement) => ({ meta: { changes: Number(db.prepare(statement.sql).run(...statement.values).changes) } }));
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function r2Shim(store = new Map<string, string>()) {
  return {
    store,
    async get(key: string) {
      const raw = store.get(key);
      if (raw === undefined) return null;
      return { body: raw, text: async () => raw, json: async () => JSON.parse(raw) };
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function seedStage1Db() {
  const obs = new DatabaseSync(":memory:");
  obs.exec("PRAGMA foreign_keys = ON;");
  applyMigrations(obs, "observations");
  const core = new DatabaseSync(":memory:");
  applyMigrations(core, "core", ["0002", "0003", "0027"]);
  const bucket = r2Shim();
  const baseEnv = {
    OBS_DB: d1Shim(obs),
    CORE_DB: d1Shim(core),
    ASSET_BUCKET: bucket,
    ZUKAN_FEATURE_ROLLOUTS: "{}",
  } as any;
  return { obs, core, bucket, baseEnv };
}

test("revetment and grass video renders fixed section order on new path, legacy path, and flag-free public JSON with aiNote", async () => {
  const { obs, bucket, baseEnv } = seedStage1Db();
  const recordId = "rec-revetment-grass-video";
  const videoAssetId = "video_asset_revetment_01";
  const observedAt = "2026-10-15T01:30:00.000Z";
  obs.prepare(
    "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label) VALUES (?, 'draft-v1', 'owner-1', ?, 'cell:34.70,137.70', 'public', '未同定')"
  ).run(recordId, observedAt);
  obs.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES (?, 'cell:34.70,137.70', ?, '未同定', 1, '2026-10', '静岡県浜松市')"
  ).run(recordId, observedAt);
  obs.prepare(
    "INSERT INTO record_observation_policies (record_runtime, record_id, owner_user_id, visibility, accepts_identification_proposals) VALUES ('cloudflare_d1', ?, 'owner-1', 'public', 1)"
  ).run(recordId);
  obs.prepare(
    `INSERT INTO asset_ledger (
       asset_id, draft_id, observation_id, owner_user_id, object_key, partition_month, sha256, mime, bytes, duration_ms,
       processing_state, public_derivative_key, public_derivative_sha256, public_derivative_verified_at,
       public_derivative_metadata_json, exif_scrub_state, public_ready_at, created_at
     ) VALUES (?, 'draft-v1', ?, 'owner-1', 'orig/v1.mp4', '2026-10', 'sha-v1', 'video/mp4', 4096, 9000,
       'uploaded', 'derived/v1/play.mp4', 'sha-v1-pub', '2026-10-15T01:31:00.000Z',
       '{"gpsExifPresent":false,"contentType":"video/mp4","scannedContainer":"mp4"}', 'scrubbed', '2026-10-15T01:31:00.000Z', '2026-10-15T01:30:00.000Z')`
  ).run(videoAssetId, recordId);

  for (let i = 1; i <= 5; i += 1) {
    const nearId = `rec-near-${i}`;
    obs.prepare(
      "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label) VALUES (?, ?, 'owner-2', '2026-10-14T02:00:00.000Z', 'cell:34.70,137.70', 'public', 'スズメ')"
    ).run(nearId, `draft-near-${i}`);
    obs.prepare(
      "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES (?, 'cell:34.70,137.70', '2026-10-14T02:00:00.000Z', 'スズメ', 0, '2026-10', '静岡県浜松市')"
    ).run(nearId);
  }

  const mutations = await buildFeaturePlaceMutations({
    recordId,
    requestId: "req-v1",
    aiRunId: "run-v1",
    mediaIds: [videoAssetId],
    model: "test-model",
    promptVersion: "v1",
    organismCount: 0,
    features: [
      { kind: "revetment", assetIndex: 0, timeRange: { startMs: 0, endMs: 5000 } },
      { kind: "grass_patch", assetIndex: 0, timeRange: { startMs: 5000, endMs: 9000 } },
    ],
    place: [{
      assetIndex: 0,
      scope: "photo",
      assessmentState: "informative",
      fields: {
        place_type: "water_edge",
        contact_surface: "artificial",
        surrounding_cover: "low_grass",
        environment_condition: "sunny",
        human_change: "mowing",
      },
    }],
  });
  for (const mutation of mutations) obs.prepare(mutation.sql).run(...mutation.values);

  const noteText = "このあたりの秋には、公開された記録が6件あります。";
  obs.prepare(
    `INSERT INTO record_ai_notes (note_id, record_runtime, record_id, owner_user_id, slot, rule_version, generation_id, text_ja, evidence_json, invite_kind, model, status)
     VALUES ('11111111-1111-4111-8111-111111111112', 'cloudflare_d1', ?, 'owner-1', 2, ?, '22222222-2222-4222-8222-222222222222', ?, ?, NULL, 'test-model', 'ready')`
  ).run(recordId, AI_NOTE_RULE_VERSION, noteText, JSON.stringify([{ id: "count:place-season", fp: "k|6" }]));

  const newRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/observations/${recordId}`),
    { ...baseEnv, OBSERVATION_READ_CUTOVER_MODE: "on" },
  );
  const newHtml = await newRes.text();
  assert.equal(newRes.status, 200, newHtml);
  assert.equal(newRes.headers.get("x-ikimon-record-reader"), "observation-first/v1");
  assert.match(newHtml, /この動画から見つかったもの/u);
  assert.match(newHtml, /<li data-found-kind="feature"[^>]*><span class="of-found-name">護岸<\/span><span class="of-found-time">0:00–0:05<\/span>/u);
  assert.match(newHtml, /<li data-found-kind="feature"[^>]*><span class="of-found-name">草むら<\/span><span class="of-found-time">0:05–0:09<\/span>/u);
  assert.match(newHtml, new RegExp(noteText, "u"));
  assert.match(newHtml, /題名とこの文章はAIが作成しました/u);
  assert.equal([...newHtml.matchAll(/data-place-slot="/gu)].length, 5);
  assert.match(newHtml, /この場所のようすはAIが読み取りました/u);
  const newMain = newHtml.match(/<main\b[\s\S]*<\/main>/u)?.[0] ?? "";
  const newMarks = ['class="of-media-stage"', 'class="of-record-info"', 'id="of-summary-title"', "data-ai-note", 'id="of-environment-title"', 'class="of-capture"', 'id="of-related-title"'];
  const newAt = newMarks.map((mark) => newMain.indexOf(mark));
  assert.ok(newAt.every((index) => index >= 0), JSON.stringify(newAt));
  assert.deepEqual([...newAt].sort((a, b) => a - b), newAt);

  const legacyRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/observations/${recordId}`),
    { ...baseEnv, OBSERVATION_READ_CUTOVER_MODE: "off" },
  );
  const legacyHtml = await legacyRes.text();
  assert.equal(legacyRes.status, 200, legacyHtml);
  assert.match(legacyHtml, /data-cloudflare-observation-detail="1"/u);
  assert.match(legacyHtml, /<video controls/u);
  assert.doesNotMatch(legacyHtml, /公開できる写真はまだありません/u);
  assert.match(legacyHtml, /この動画から見つかったもの/u);
  assert.match(legacyHtml, /<li data-found-kind="feature"[^>]*><span class="obs-found-name">護岸<\/span><span class="obs-found-time">0:00–0:05<\/span><span class="obs-found-status is-ai">AIの読み取り<\/span><\/li>/u);
  assert.match(legacyHtml, /<li data-found-kind="feature"[^>]*><span class="obs-found-name">草むら<\/span><span class="obs-found-time">0:05–0:09<\/span><span class="obs-found-status is-ai">AIの読み取り<\/span><\/li>/u);
  assert.match(legacyHtml, new RegExp(`<section class="obs-ai-note-card"[^>]*><p class="obs-ai-note-text"><span data-ai-note-slot="2">${noteText}<\\/span><\\/p><p class="obs-ai-note-disclosure">題名とこの文章はAIが作成しました<\\/p><\\/section>`, "u"));
  assert.equal([...legacyHtml.matchAll(/data-place-slot="/gu)].length, 5);
  assert.match(legacyHtml, /この場所のようすはAIが読み取りました/u);
  assert.match(legacyHtml, /<details class="obs-capture" data-record-page-section="capture" open><summary>撮影情報<\/summary>/u);
  const legacyMain = legacyHtml.match(/<main\b[\s\S]*<\/main>/u)?.[0] ?? "";
  const legacyMarks = [
    'data-record-page-section="media"',
    'data-record-page-section="title-datetime"',
    'data-record-page-section="found"',
    'data-record-page-section="ai-note"',
    'data-record-page-section="place"',
    'data-record-page-section="capture"',
    'data-record-page-section="nearby"',
  ];
  const legacyAt = legacyMarks.map((mark) => legacyMain.indexOf(mark));
  assert.ok(legacyAt.every((index) => index >= 0), JSON.stringify(legacyAt));
  assert.deepEqual([...legacyAt].sort((a, b) => a - b), legacyAt);

  const jsonRes = await worker.fetch(
    new Request(`https://zukan.earth/api/v1/observations/${recordId}/public-detail`),
    baseEnv,
  );
  const payload = await jsonRes.json() as any;
  assert.equal(jsonRes.status, 200, JSON.stringify(payload));
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.observation.recordPage.sectionOrder, [...RECORD_PAGE_SECTION_ORDER]);
  assert.equal(payload.observation.recordPage.media.length, 1);
  assert.equal(payload.observation.recordPage.media[0].assetId, videoAssetId);
  assert.equal(payload.observation.recordPage.media[0].kind, "video");
  assert.deepEqual(payload.observation.recordPage.media[0].found.map((item: any) => [item.kind, item.label, item.state]), [
    ["feature", "護岸", "ai_read"],
    ["feature", "草むら", "ai_read"],
  ]);
  assert.equal(payload.observation.recordPage.media[0].place.length, 5);
  assert.equal(payload.observation.recordPage.media[0].placeDisclosure, RECORD_PAGE_AI_PLACE_DISCLOSURE_JA);
  assert.deepEqual(payload.observation.aiNote, {
    text: noteText,
    slots: [{ slot: 2, text: noteText }],
    disclosure: RECORD_PAGE_AI_TITLE_AND_NOTE_DISCLOSURE_JA,
  });
  assert.deepEqual(payload.observation.recordPage.aiNote, payload.observation.aiNote);

  await bucket.put(`record-title/${recordId}.json`, JSON.stringify({ title: "川辺の護岸と草" }));
  const customJsonRes = await worker.fetch(
    new Request(`https://zukan.earth/api/v1/observations/${recordId}/public-detail`),
    baseEnv,
  );
  const customPayload = await customJsonRes.json() as any;
  assert.equal(customPayload.observation.aiNote.disclosure, RECORD_PAGE_AI_NOTE_DISCLOSURE_JA);
  const customLegacyRes = await worker.fetch(
    new Request(`https://zukan.earth/ja/observations/${recordId}`),
    { ...baseEnv, OBSERVATION_READ_CUTOVER_MODE: "off" },
  );
  assert.match(await customLegacyRes.text(), /この文章はAIが作成しました/u);
});

test("legacy path switches per-media found and place panels with photos like the new path", async () => {
  const { obs, baseEnv } = seedStage1Db();
  const recordId = "rec-legacy-two-photos";
  const observedAt = "2026-10-16T02:00:00.000Z";
  obs.prepare(
    "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, taxon_label) VALUES (?, 'draft-p2', 'owner-1', ?, 'cell:34.70,137.70', 'public', '未同定')"
  ).run(recordId, observedAt);
  obs.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, asset_count, partition_month, public_area_label) VALUES (?, 'cell:34.70,137.70', ?, '未同定', 2, '2026-10', '静岡県浜松市')"
  ).run(recordId, observedAt);
  for (const [idx, assetId] of (["photo_a1", "photo_a2"] as const).entries()) {
    obs.prepare(
      `INSERT INTO asset_ledger (
         asset_id, draft_id, observation_id, owner_user_id, object_key, partition_month, sha256, mime, bytes,
         processing_state, public_derivative_key, public_derivative_sha256, public_derivative_verified_at,
         public_derivative_metadata_json, exif_scrub_state, public_ready_at, created_at
       ) VALUES (?, 'draft-p2', ?, 'owner-1', ?, '2026-10', ?, 'image/jpeg', 2048,
         'uploaded', ?, ?, '2026-10-16T02:01:00.000Z',
         '{"gpsExifPresent":false,"contentType":"image/webp","scannedContainer":"binary"}', 'scrubbed', '2026-10-16T02:01:00.000Z', ?)`
    ).run(assetId, recordId, `orig/${assetId}.jpg`, `sha-${assetId}`, `derived/${assetId}/display.webp`, `sha-pub-${assetId}`, `2026-10-16T02:00:0${idx}.000Z`);
  }
  const mutations = await buildFeaturePlaceMutations({
    recordId,
    requestId: "req-p2",
    aiRunId: "run-p2",
    mediaIds: ["photo_a1", "photo_a2"],
    model: "test-model",
    promptVersion: "v1",
    organismCount: 0,
    features: [
      { kind: "building", assetIndex: 0 },
      { kind: "grass_patch", assetIndex: 1 },
    ],
    place: [
      { assetIndex: 0, scope: "photo", assessmentState: "informative", fields: { place_type: "urban" } },
      { assetIndex: 1, scope: "photo", assessmentState: "informative", fields: { surrounding_cover: "low_grass" } },
    ],
  });
  for (const mutation of mutations) obs.prepare(mutation.sql).run(...mutation.values);

  const res = await worker.fetch(
    new Request(`https://zukan.earth/ja/observations/${recordId}`),
    { ...baseEnv, OBSERVATION_READ_CUTOVER_MODE: "off" },
  );
  const html = await res.text();
  assert.equal(res.status, 200, html);
  const panels = [...html.matchAll(/<section class="obs-record-(found|place)"[^>]*data-of-media-panel="(\d)"([^>]*)>/gu)];
  assert.deepEqual(panels.map((match) => [match[1], match[2], match[3]!.includes("hidden")]), [
    ["found", "0", false],
    ["found", "1", true],
    ["place", "0", false],
    ["place", "1", true],
  ]);
  assert.match(html, /data-obs-thumb-index="0"/u);
  assert.match(html, /data-obs-thumb-index="1"/u);
  assert.match(html, /pn\[q\]\.hidden = Number\(pn\[q\]\.getAttribute\('data-of-media-panel'\)\) !== activeIndex/u);
  assert.match(html, /<span class="obs-found-name">建物<\/span>/u);
  assert.match(html, /<span class="obs-found-name">草むら<\/span>/u);
  assert.match(html, /<dt>場所の種類<\/dt><dd><span class="obs-place-value">まちなか<\/span>/u);
  assert.match(html, /<dt>周囲<\/dt><dd><span class="obs-place-value">低い草<\/span>/u);
});
