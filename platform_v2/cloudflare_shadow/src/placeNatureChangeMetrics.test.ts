import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { worker } from "./index";
import { SHOOT_CLIENT } from "./monitoringShootPage";
import {
  classifySpeciesOrigin,
  computeGreenPixelRatio,
  loadPlaceNatureChangeMetrics,
  summarizeMonthlyPlaceNatureMetrics,
} from "./placeNatureChangeMetrics";

function solidGridRgba(width: number, height: number, colorAt: (x: number, y: number) => readonly [number, number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = colorAt(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return data;
}

test("computeGreenPixelRatio downscales RGBA buffer and computes ExG green coverage", () => {
  const width = 128;
  const height = 128;
  const halfGreen = solidGridRgba(width, height, (_x, y) => {
    if (y < 32) return [100, 150, 220, 255]; // sky blue (ExG < 0)
    if (y < 64) return [140, 100, 60, 255]; // brown soil (ExG = 0)
    return [40, 130, 35, 255]; // foliage green (ExG = 185 >= 20)
  });
  const res = computeGreenPixelRatio({ width, height, data: halfGreen });
  assert.equal(res.downscaledWidth, 64);
  assert.equal(res.downscaledHeight, 64);
  assert.equal(res.sampledPixels, 64 * 64);
  assert.equal(res.greenRatio, 0.5);

  const grayWhite = solidGridRgba(16, 16, (x) => (x < 8 ? [128, 128, 128, 255] : [255, 255, 255, 255]));
  assert.equal(computeGreenPixelRatio({ width: 16, height: 16, data: grayWhite }).greenRatio, 0);

  const empty = computeGreenPixelRatio({ width: 0, height: 0, data: new Uint8ClampedArray(0) });
  assert.equal(empty.greenRatio, null);
  assert.equal(empty.sampledPixels, 0);
});

test("monitoring shoot client computes ExG greenRatio locally without external requests", () => {
  assert.ok(!SHOOT_CLIENT.includes("\\'"));
  assert.match(SHOOT_CLIENT, /2\s*\*\s*g\s*-\s*r\s*-\s*b/);
  assert.match(SHOOT_CLIENT, /greenRatio:/);
});

test("summarizeMonthlyPlaceNatureMetrics counts species per month and excludes unknown origin from denominator", () => {
  assert.equal(classifySpeciesOrigin("セイヨウタンポポ"), "invasive");
  assert.equal(classifySpeciesOrigin("クスノキ"), "unknown");
  assert.equal(classifySpeciesOrigin("クスノキ", new Map([["クスノキ", "native"]])), "native");

  const summary = summarizeMonthlyPlaceNatureMetrics(
    [
      { observationId: "o1", observedAt: "2026-10-05T02:00:00Z", taxonName: "セイヨウタンポポ", greenRatio: 0.4 },
      { observationId: "o2", observedAt: "2026-10-12T02:00:00Z", taxonName: "クスノキ", greenRatio: 0.6 },
      { observationId: "o3", observedAt: "2026-10-18T02:00:00Z", taxonName: "クスノキ", greenRatio: null },
      { observationId: "o4", observedAt: "2026-10-20T02:00:00Z", taxonName: "謎の植物", greenRatio: null },
      { observationId: "o5", observedAt: "2026-10-22T02:00:00Z", taxonName: "不明", greenRatio: null },
      { observationId: "o6", observedAt: "2026-11-30T16:00:00Z", taxonName: "謎の昆虫", greenRatio: 0.25 },
    ],
    { knownOrigins: new Map([["クスノキ", "native"]]) },
  );

  assert.equal(summary.length, 2);
  assert.deepEqual(summary[0], {
    month: "2026-10",
    observationCount: 5,
    speciesCount: 3, // セイヨウタンポポ, クスノキ, 謎の植物 ("不明" is skipped)
    nativeSpeciesCount: 1,
    invasiveSpeciesCount: 1,
    unknownOriginSpeciesCount: 1,
    nativeRatio: 0.5, // 1 / (1 + 1), unknown excluded from denominator
    greenSampleCount: 2,
    greenRatioAvg: 0.5,
    greenRatioMin: 0.4,
    greenRatioMax: 0.6,
  });
  assert.deepEqual(summary[1], {
    month: "2026-12", // 2026-11-30T16:00Z == 2026-12-01T01:00 JST
    observationCount: 1,
    speciesCount: 1,
    nativeSpeciesCount: 0,
    invasiveSpeciesCount: 0,
    unknownOriginSpeciesCount: 1,
    nativeRatio: null, // denominator is 0
    greenSampleCount: 1,
    greenRatioAvg: 0.25,
    greenRatioMin: 0.25,
    greenRatioMax: 0.25,
  });
});

function createNatureApiTestEnv() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE field_managers (user_id TEXT NOT NULL, field_id TEXT NOT NULL, role TEXT NOT NULL, expires_at TEXT);
    CREATE TABLE user_observation_fields (field_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, source TEXT, name TEXT, name_kana TEXT, summary TEXT, prefecture TEXT, city TEXT, public_cell TEXT, public_lat REAL, public_lng REAL, radius_m INTEGER, area_ha REAL, payload_json TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, exact_lat REAL, exact_lng REAL, visibility TEXT NOT NULL DEFAULT 'public', emergency_hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id) VALUES (NEW.observation_id); END;
    CREATE TABLE civic_observation_contexts (visit_id TEXT NOT NULL, field_id TEXT, audience_scope TEXT NOT NULL DEFAULT 'public', risk_lane TEXT NOT NULL DEFAULT 'normal', source_payload_json TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE observation_identifications (occurrence_id TEXT NOT NULL, actor_user_id TEXT NOT NULL, proposed_name TEXT NOT NULL, is_current INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE observation_identification_disputes (occurrence_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TABLE place_boundaries (place_id TEXT PRIMARY KEY, geometry_json TEXT, status TEXT DEFAULT 'verified', confidence_rank INTEGER DEFAULT 1, updated_at TEXT DEFAULT '');
    CREATE TABLE production_import_area_polygon_readmodel (field_id TEXT PRIMARY KEY, entity_key TEXT, geometry_json TEXT);
    CREATE TABLE species_reader_layers (species_key TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, invasive_category TEXT);
  `);

  const wrapD1 = () => ({
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = sqlite.prepare(sql).get(...(binds as never[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = sqlite.prepare(sql).all(...(binds as never[]));
          return { results: rows as T[] };
        },
        async run() {
          const res = sqlite.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes) } };
        },
      };
      return stmt;
    },
  });

  const db = wrapD1();
  const addSession = (token: string, userId: string, roleName = "Observer") => {
    const hash = createHash("sha256").update(token).digest("hex");
    sqlite.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, NULL, 0, '2099-01-01T00:00:00Z', NULL)").run(hash, userId, userId, roleName);
  };
  addSession("tok-owner", "user-owner", "Observer");
  addSession("tok-other", "user-other", "Observer");
  addSession("tok-admin", "user-admin", "admin");

  sqlite.prepare("INSERT INTO field_managers VALUES ('user-owner', 'site-maehara-1', 'owner', NULL)").run();
  sqlite.prepare("INSERT INTO user_observation_fields (field_id, owner_user_id, deleted_at) VALUES ('field-user-1', 'user-owner', NULL)").run();
  sqlite.prepare("INSERT INTO species_reader_layers VALUES ('シロツメクサ', 'シロツメクサ', 'priority')").run();

  // Owner observation with taxon_label + monitoring greenRatio
  sqlite.prepare("INSERT INTO observations VALUES ('obs-1', 'user-owner', '2026-10-05T03:00:00Z', 'アライグマ', 34.81, 137.73, 'public', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-1', 'site-maehara-1', 'public', 'normal', ?)").run(
    JSON.stringify({ monitoring: { v: 1, greenRatio: 0.42 } }),
  );
  // Owner private record resolved via identification table
  sqlite.prepare("INSERT INTO observations VALUES ('obs-2', 'user-owner', '2026-10-12T03:00:00Z', NULL, 34.81, 137.73, 'private', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-2', 'site-maehara-1', 'public', 'normal', ?)").run(
    JSON.stringify({ monitoring: { v: 1, greenRatio: 0.58 } }),
  );
  sqlite.prepare("INSERT INTO observation_identifications VALUES ('obs-2', 'u1', 'シロツメクサ', 1)").run();
  // Hidden & other user's private record must be excluded
  sqlite.prepare("INSERT INTO observations VALUES ('obs-hidden', 'user-owner', '2026-10-15T03:00:00Z', '隠れた種', 34.81, 137.73, 'public', 1)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-hidden', 'site-maehara-1', 'public', 'normal', '{}')").run();
  sqlite.prepare("INSERT INTO observations VALUES ('obs-other-priv', 'user-other', '2026-10-16T03:00:00Z', '他人の非公開', 34.81, 137.73, 'private', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-other-priv', 'site-maehara-1', 'public', 'normal', '{}')").run();

  const env = {
    ENVIRONMENT: "staging",
    CORE_DB: db,
    OBS_DB: db,
    PLACE_DB: db,
    ASSET_BUCKET: { async get() { return null; }, async put() {} },
  } as unknown as Parameters<typeof worker.fetch>[1];
  return { env, db, sqlite };
}

test("GET /api/v1/places/:id/nature-metrics enforces 401/403 and returns owner read-only JSON without external calls", async () => {
  const { env } = createNatureApiTestEnv();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response("unexpected", { status: 599 });
  }) as typeof fetch;

  try {
    const anon = await worker.fetch(new Request("https://zukan.earth/api/v1/places/site-maehara-1/nature-metrics"), env);
    assert.equal(anon.status, 401);

    const other = await worker.fetch(
      new Request("https://zukan.earth/api/v1/places/site-maehara-1/nature-metrics", { headers: { cookie: "ikimon_v2_session=tok-other" } }),
      env,
    );
    assert.equal(other.status, 403);

    const bad = await worker.fetch(
      new Request("https://zukan.earth/api/v1/places/34.81,137.73/nature-metrics", { headers: { cookie: "ikimon_v2_session=tok-owner" } }),
      env,
    );
    assert.equal(bad.status, 400);

    const owner = await worker.fetch(
      new Request("https://zukan.earth/api/v1/places/site-maehara-1/nature-metrics", { headers: { cookie: "ikimon_v2_session=tok-owner" } }),
      env,
    );
    assert.equal(owner.status, 200);
    const body = (await owner.json()) as {
      ok: boolean;
      placeId: string;
      months: Array<{ month: string; speciesCount: number; invasiveSpeciesCount: number; nativeRatio: number | null; greenSampleCount: number; greenRatioAvg: number | null }>;
    };
    assert.equal(body.ok, true);
    assert.equal(body.placeId, "site-maehara-1");
    assert.equal(body.months.length, 1);
    assert.equal(body.months[0]!.month, "2026-10");
    assert.equal(body.months[0]!.speciesCount, 2);
    assert.equal(body.months[0]!.invasiveSpeciesCount, 2);
    assert.equal(body.months[0]!.nativeRatio, 0);
    assert.equal(body.months[0]!.greenSampleCount, 2);
    assert.equal(body.months[0]!.greenRatioAvg, 0.5);

    const userFieldOwner = await worker.fetch(
      new Request("https://zukan.earth/api/v1/places/field-user-1/nature-metrics", { headers: { cookie: "ikimon_v2_session=tok-owner" } }),
      env,
    );
    assert.equal(userFieldOwner.status, 200);

    const admin = await worker.fetch(
      new Request("https://zukan.earth/api/v1/places/site-maehara-1/nature-metrics", { headers: { cookie: "ikimon_v2_session=tok-admin" } }),
      env,
    );
    assert.equal(admin.status, 200);

    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loadPlaceNatureChangeMetrics resolves occ:-keyed identifications, claims-only identifications, and occ:-keyed disputes", async () => {
  const { db, sqlite } = createNatureApiTestEnv();
  sqlite.exec(`
    CREATE TABLE observation_identification_claims (
      identification_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      claim_status TEXT NOT NULL DEFAULT 'candidate',
      proposed_name TEXT NOT NULL,
      proposed_scientific_name TEXT,
      accepted_name TEXT,
      stance TEXT NOT NULL DEFAULT 'support',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 1. Identification stored only under occ:<id>:0
  sqlite.prepare("INSERT INTO observations VALUES ('obs-occ-ident', 'user-owner', '2026-11-05T03:00:00Z', NULL, 34.81, 137.73, 'public', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-occ-ident', 'site-maehara-1', 'public', 'normal', '{}')").run();
  sqlite.prepare("INSERT INTO observation_identifications VALUES ('occ:obs-occ-ident:0', 'u1', 'キツネ', 1)").run();

  // 2. Identification stored only in observation_identification_claims
  sqlite.prepare("INSERT INTO observations VALUES ('obs-claim-only', 'user-owner', '2026-11-06T03:00:00Z', NULL, 34.81, 137.73, 'public', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-claim-only', 'site-maehara-1', 'public', 'normal', '{}')").run();
  sqlite.prepare(
    `INSERT INTO observation_identification_claims (identification_id, observation_id, claim_status, proposed_name, accepted_name, stance)
     VALUES ('claim-1', 'obs-claim-only', 'accepted', 'タヌキ', 'ホンドタヌキ', 'support')`,
  ).run();

  // 3. Open dispute stored under occ:<id>:0 suppresses the occ:-keyed identification
  sqlite.prepare("INSERT INTO observations VALUES ('obs-occ-disputed', 'user-owner', '2026-11-07T03:00:00Z', NULL, 34.81, 137.73, 'public', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-occ-disputed', 'site-maehara-1', 'public', 'normal', '{}')").run();
  sqlite.prepare("INSERT INTO observation_identifications VALUES ('occ:obs-occ-disputed:0', 'u1', 'カモシカ', 1)").run();
  sqlite.prepare("INSERT INTO observation_identification_disputes VALUES ('occ:obs-occ-disputed:0', 'open')").run();

  // 4. Non-taxonomic / rejected claim must not be counted
  sqlite.prepare("INSERT INTO observations VALUES ('obs-claim-ignored', 'user-owner', '2026-11-08T03:00:00Z', NULL, 34.81, 137.73, 'public', 0)").run();
  sqlite.prepare("INSERT INTO civic_observation_contexts VALUES ('obs-claim-ignored', 'site-maehara-1', 'public', 'normal', '{}')").run();
  sqlite.prepare(
    `INSERT INTO observation_identification_claims (identification_id, observation_id, claim_status, proposed_name, accepted_name, stance)
     VALUES ('claim-2', 'obs-claim-ignored', 'rejected', 'イノシシ', NULL, 'support')`,
  ).run();

  const metrics = await loadPlaceNatureChangeMetrics(db, "site-maehara-1", "user-owner");
  const nov = metrics.find((m) => m.month === "2026-11");
  assert.ok(nov);
  assert.equal(nov.observationCount, 4);
  assert.equal(nov.speciesCount, 2); // キツネ + ホンドタヌキ; カモシカ suppressed by occ: dispute; イノシシ rejected
});
