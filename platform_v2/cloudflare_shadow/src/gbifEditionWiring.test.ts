import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import type { D1Database, D1PreparedStatement, Env, ExecutionContext, R2Bucket, ScheduledController } from "./core/env";
import { SESSION_COOKIE_NAME } from "./core/shared";
import { GBIF_NOTICE_VERSION } from "./gbifConsent";
import type { RawGbifMatch } from "./gbifTaxonMatch";
import { storeTaxonMatch } from "./gbifTaxonMatch";
import { gbifDbFromD1 } from "./gbifDb";
import { runMonthlyGbifEditionBuild, shouldRunMonthlyGbifEditionSchedule } from "./gbifEditionRunner";

const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");
const CELL = "cell:35.68,139.77";
const NOW_MS = Date.parse("2026-12-01T01:02:00.000Z");

function wrapSqliteD1(db: DatabaseSync): D1Database {
  const mkStmt = (query: string, values: unknown[] = []): D1PreparedStatement & { _sql: string; _values: unknown[] } => {
    let bound = values;
    const stmt = {
      _sql: query,
      _values: bound,
      bind(...args: unknown[]) {
        bound = args;
        stmt._values = args;
        return stmt;
      },
      async first<T>() {
        return (db.prepare(query).get(...(bound as never[])) as T | undefined) ?? null;
      },
      async all<T>() {
        return { results: db.prepare(query).all(...(bound as never[])) as T[] };
      },
      async run() {
        return { meta: { changes: Number(db.prepare(query).run(...(bound as never[])).changes) } };
      },
    };
    return stmt;
  };
  return {
    prepare(query: string) {
      return mkStmt(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      db.exec("BEGIN");
      try {
        const out: unknown[] = [];
        for (const s of statements as Array<D1PreparedStatement & { _sql: string; _values: unknown[] }>) {
          out.push({ meta: { changes: Number(db.prepare(s._sql).run(...(s._values as never[])).changes) } });
        }
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function createMemoryR2() {
  const objects = new Map<string, { value: Uint8Array | string; contentType?: string }>();
  const bucket: R2Bucket = {
    async put(key, value, options) {
      const stored = value instanceof ArrayBuffer ? new Uint8Array(value) : String(value);
      objects.set(key, { value: stored, contentType: options?.httpMetadata?.contentType });
    },
    async get(key) {
      const hit = objects.get(key);
      if (!hit) return null;
      return { body: null, httpMetadata: { contentType: hit.contentType } };
    },
    async head(key) {
      const hit = objects.get(key);
      if (!hit) return null;
      const size = typeof hit.value === "string" ? Buffer.byteLength(hit.value) : hit.value.byteLength;
      return { size, httpMetadata: { contentType: hit.contentType } };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list() {
      return { objects: [] };
    },
  };
  return { bucket, objects };
}

function seedCoreDb(): { core: DatabaseSync; observerToken: string; adminToken: string } {
  const core = new DatabaseSync(":memory:");
  core.exec(`
    CREATE TABLE auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role_name TEXT NOT NULL,
      rank_label TEXT,
      banned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      last_used_at TEXT
    );
  `);
  const observerToken = "gbif-observer-token";
  const adminToken = "gbif-admin-token";
  const hash = (t: string) => createHash("sha256").update(t).digest("hex");
  core.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, 0, '2099-01-01T00:00:00.000Z')"
  ).run(hash(observerToken), "user-obs", "一般", "Observer");
  core.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?, ?, ?, ?, 0, '2099-01-01T00:00:00.000Z')"
  ).run(hash(adminToken), "user-admin", "管理者", "Administrator");
  return { core, observerToken, adminToken };
}

async function seedObsDb(): Promise<DatabaseSync> {
  const obs = new DatabaseSync(":memory:");
  obs.exec("PRAGMA foreign_keys = ON;");
  for (const file of [
    "0001_observation_write_contract.sql",
    "0004_public_derivative_gate.sql",
    "0012_public_derivative_binary_verification.sql",
    "0023_observation_identification_disputes.sql",
    "0030_observation_data_rights.sql",
    "0043_civic_observation_contexts.sql",
    "0067_record_observation_foundation.sql",
    "0085_gbif_export.sql",
    "0095_sensitive_redlist_moe2020.sql",
    "0097_public_safety_collection_risk_overrides.sql",
  ]) {
    obs.exec(migration(file));
  }
  obs.exec("CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, membership_state TEXT, public_precision TEXT, removed_at TEXT);");
  const db = gbifDbFromD1(wrapSqliteD1(obs));
  const matches: Array<[string, RawGbifMatch]> = [
    ["Passer montanus", {
      usageKey: 5231190, canonicalName: "Passer montanus", rank: "SPECIES", status: "ACCEPTED", matchType: "EXACT",
      kingdom: "Animalia", phylum: "Chordata", class: "Aves", order: "Passeriformes", family: "Passeridae", genus: "Passer", species: "Passer montanus",
    }],
    ["Nyctalus aviator", {
      usageKey: 2432726, canonicalName: "Nyctalus aviator", rank: "SPECIES", status: "ACCEPTED", matchType: "EXACT",
      kingdom: "Animalia", phylum: "Chordata", class: "Mammalia", order: "Chiroptera", family: "Vespertilionidae", genus: "Nyctalus", species: "Nyctalus aviator",
    }],
    ["Nipponia nippon", {
      usageKey: 2480786, canonicalName: "Nipponia nippon", rank: "SPECIES", status: "ACCEPTED", matchType: "EXACT",
      kingdom: "Animalia", phylum: "Chordata", class: "Aves", order: "Pelecaniformes", family: "Threskiornithidae", genus: "Nipponia", species: "Nipponia nippon",
    }],
  ];
  for (const [name, raw] of matches) {
    await storeTaxonMatch(db, { name, rank: "species", raw, matchedAtIso: "2026-11-01T00:00:00.000Z" });
  }

  const stableIso = "2026-11-01T03:00:00.000Z";
  const entries = [
    { recId: "rec-sparrow", obsId: "10000000-0000-4000-8000-000000000001", ja: "スズメ", sci: "Passer montanus" },
    { recId: "rec-bat", obsId: "10000000-0000-4000-8000-000000000002", ja: "ヤマコウモリ", sci: "Nyctalus aviator" },
    { recId: "rec-ibis", obsId: "10000000-0000-4000-8000-000000000003", ja: "トキ", sci: "Nipponia nippon" },
  ];
  let seq = 1;
  for (const e of entries) {
    obs.prepare(
      "INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, visibility, processing_state) VALUES (?, ?, 'owner-1', '2026-10-10T03:00:00.000Z', ?, 'public', 'accepted')"
    ).run(e.recId, `draft-${e.recId}`, CELL);
    obs.prepare(
      "INSERT INTO record_observations (observation_id, record_runtime, record_id, owner_user_id, source_key, origin, subject_type, captive_context, updated_at) VALUES (?, 'cloudflare_d1', ?, 'owner-1', ?, 'owner', 'organism', 'wild', ?)"
    ).run(e.obsId, e.recId, `src-${e.obsId}`, stableIso);
    obs.prepare(
      `INSERT INTO gbif_consent_events (consent_id, record_runtime, record_id, scope, asset_id, decision, license_uri, attribution_alias, notice_version, actor_id, request_id, decided_at)
       VALUES (?, 'cloudflare_d1', ?, 'data', '', 'on', 'https://creativecommons.org/publicdomain/zero/1.0/', 'ゆいテスト', ?, 'owner-1', ?, ?)`
    ).run(`20000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`, e.recId, GBIF_NOTICE_VERSION, `req-${e.recId}`, stableIso);
    for (const actor of ["user-a", "user-b"]) {
      const cid = `30000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;
      obs.prepare(
        `INSERT INTO observation_identification_claims (identification_id, observation_id, actor_id, actor_kind, claim_status, proposed_name, proposed_scientific_name, proposed_rank, stance, source_key, source_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, 'community_member', 'candidate', ?, ?, 'species', 'support', ?, '{}', ?, ?)`
      ).run(cid, e.obsId, actor, e.ja, e.sci, `claim-${cid}`, stableIso, stableIso);
    }
  }
  return obs;
}

test("moe-redlist-2020-v1 withholds CR/EN and coarsens VU while writing non-public R2 archive with zero external fetches", async () => {
  const obs = await seedObsDb();
  const { bucket, objects } = createMemoryR2();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("must not call external network");
  }) as typeof fetch;

  try {
    const result = await runMonthlyGbifEditionBuild(
      { OBS_DB: wrapSqliteD1(obs), ASSET_BUCKET: bucket },
      { nowMs: NOW_MS, source: "manual" }
    );
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(result.sensitiveListVersion, "moe-redlist-2020-v1");
    assert.equal(result.candidateCount, 3);
    assert.equal(result.occurrenceCount, 2);
    assert.equal(result.heldCount, 1);
    assert.equal(result.heldByReason.location_protected_withhold, 1);
    assert.ok(result.r2ArchiveKey.startsWith("private/gbif-editions/"));
    assert.ok(objects.has(result.r2ArchiveKey));
    assert.ok(objects.has(result.r2SummaryKey));

    const summary = JSON.parse(String(objects.get(result.r2SummaryKey)?.value));
    assert.equal(summary.occurrenceCount, 2);
    assert.equal(summary.heldCount, 1);
    assert.equal(summary.sensitiveListVersion, "moe-redlist-2020-v1");

    const zipBytes = objects.get(result.r2ArchiveKey)?.value as Uint8Array;
    assert.equal(zipBytes[0], 0x50);
    assert.equal(zipBytes[1], 0x4b);
    const zipText = Buffer.from(zipBytes).toString("utf8");
    assert.match(zipText, /Passer montanus/);
    assert.match(zipText, /Nyctalus aviator/);
    assert.doesNotMatch(zipText, /Nipponia nippon/);

    const sparrowRow = obs.prepare("SELECT row_digest FROM gbif_edition_members WHERE occurrence_id = 'urn:uuid:10000000-0000-4000-8000-000000000001'").get();
    const ibisRow = obs.prepare("SELECT row_digest FROM gbif_edition_members WHERE occurrence_id = 'urn:uuid:10000000-0000-4000-8000-000000000003'").get();
    assert.ok(sparrowRow);
    assert.equal(ibisRow, undefined);

    const batMatch = zipText.match(/10000000-0000-4000-8000-000000000002[^\n]*/)?.[0] ?? "";
    const sparrowMatch = zipText.match(/10000000-0000-4000-8000-000000000001[^\n]*/)?.[0] ?? "";
    const sparrowUnc = Number(sparrowMatch.split("\t")[8]);
    const batUnc = Number(batMatch.split("\t")[8]);
    assert.ok(batUnc > sparrowUnc, `expected coarse uncertainty (${batUnc}) > normal (${sparrowUnc})`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("monthly cron schedule runs once per month and admin endpoint enforces 401/403 while working in production", async () => {
  assert.equal(shouldRunMonthlyGbifEditionSchedule(Date.UTC(2026, 11, 1, 1, 0)), true);
  assert.equal(shouldRunMonthlyGbifEditionSchedule(Date.UTC(2026, 11, 1, 1, 4)), true);
  assert.equal(shouldRunMonthlyGbifEditionSchedule(Date.UTC(2026, 11, 1, 1, 5)), false);
  assert.equal(shouldRunMonthlyGbifEditionSchedule(Date.UTC(2026, 11, 2, 1, 0)), false);

  const obs = await seedObsDb();
  const { core, observerToken, adminToken } = seedCoreDb();
  const { bucket, objects } = createMemoryR2();
  const env = {
    ENVIRONMENT: "production",
    CORE_DB: wrapSqliteD1(core),
    OBS_DB: wrapSqliteD1(obs),
    ASSET_BUCKET: bucket,
  } as unknown as Env;

  const skipPromises: Promise<unknown>[] = [];
  await worker.scheduled(
    { scheduledTime: Date.UTC(2026, 11, 2, 1, 0), cron: "*/5 * * * *", noRetry() {} } as ScheduledController,
    env,
    { waitUntil(p: Promise<unknown>) { skipPromises.push(p); }, passThroughOnException() {} } as unknown as ExecutionContext
  );
  await Promise.all(skipPromises);
  assert.equal(objects.size, 0);

  const runPromises: Promise<unknown>[] = [];
  await worker.scheduled(
    { scheduledTime: Date.UTC(2026, 11, 1, 1, 2), cron: "*/5 * * * *", noRetry() {} } as ScheduledController,
    env,
    { waitUntil(p: Promise<unknown>) { runPromises.push(p); }, passThroughOnException() {} } as unknown as ExecutionContext
  );
  await Promise.all(runPromises);
  assert.equal(objects.size, 2);

  const secondCron = await runMonthlyGbifEditionBuild(
    { OBS_DB: env.OBS_DB, ASSET_BUCKET: env.ASSET_BUCKET },
    { nowMs: Date.UTC(2026, 11, 1, 1, 4), source: "cron" }
  );
  assert.equal(secondCron.skipped, true);
  assert.equal(secondCron.reason, "already_built_this_month");
  assert.equal(objects.size, 2);

  const unauthRes = await worker.fetch(new Request("https://zukan.earth/api/v1/admin/gbif-editions/build", {
    method: "POST",
    headers: { origin: "https://zukan.earth", "sec-fetch-site": "same-origin" },
  }), env);
  assert.equal(unauthRes.status, 401);

  const nonAdminRes = await worker.fetch(new Request("https://zukan.earth/api/v1/admin/gbif-editions/build", {
    method: "POST",
    headers: {
      origin: "https://zukan.earth",
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE_NAME}=${observerToken}`,
    },
  }), env);
  assert.equal(nonAdminRes.status, 403);

  const adminRes = await worker.fetch(new Request("https://zukan.earth/api/v1/admin/gbif-editions/build", {
    method: "POST",
    headers: {
      origin: "https://zukan.earth",
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
    },
  }), env);
  assert.equal(adminRes.status, 200);
  const payload = await adminRes.json() as Record<string, unknown>;
  assert.equal(payload.ok, true);
  assert.equal(payload.occurrenceCount, 2);
  assert.equal(payload.heldCount, 1);

  const privateGet = await worker.fetch(new Request(`https://zukan.earth/${String(payload.r2ArchiveKey)}`), env);
  assert.equal(privateGet.status, 404);

  const derivedPrivateGet = await worker.fetch(new Request(`https://zukan.earth/derived/${String(payload.r2ArchiveKey)}`), env);
  assert.equal(derivedPrivateGet.status, 404);
});
