import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker, { renderCloudflareRecordHtml } from "./index";
import { loadPlacePublicRecordsAndPhotos } from "./zukanPlaceRecordsAndPhotos";
import { recordCaptureCopy } from "./zukanRecordEntry";
import { recordPageScriptAsset } from "./recordPageScriptAsset";
import {
  ZUKAN_RECORD_LINK_DONE_STYLES,
  handleSaveRecordLinks,
  renderRecordDoneCardHtml,
  renderRecordLinkSelectorHtml,
} from "./zukanRecordLinkAndDone";

function createC7TestEnv() {
  const coreSqlite = new DatabaseSync(":memory:");
  coreSqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE area_watch_subscriptions (subscription_id TEXT PRIMARY KEY, user_id TEXT, target_type TEXT, target_id TEXT, label TEXT, href TEXT, active INTEGER);
    CREATE TABLE zukan_book_publications (group_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, place_name TEXT, observation_ids_json TEXT, published INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
    CREATE TABLE zukan_observation_publications (user_id TEXT NOT NULL, observation_id TEXT NOT NULL, place_id TEXT, legacy_group_key TEXT, published INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, observation_id));
  `);

  const obsSqlite = new DatabaseSync(":memory:");
  obsSqlite.exec(`
    CREATE TABLE draft_observations (draft_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, partition_month TEXT, processing_state TEXT, finalized_at TEXT);
    CREATE TABLE rollback_write_ledger (ledger_id TEXT PRIMARY KEY, event_type TEXT, target_id TEXT, partition_month TEXT, source_endpoint TEXT, payload_json TEXT, replay_sql TEXT);
    CREATE TABLE observation_write_idempotency (client_submission_id TEXT PRIMARY KEY, user_id TEXT, request_fingerprint TEXT, source_payload TEXT, write_status TEXT, visit_id TEXT, occurrence_id TEXT, occurrence_ids TEXT, place_id TEXT, created_at TEXT, updated_at TEXT, last_seen_at TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, draft_id TEXT, owner_user_id TEXT, observed_at TEXT, partition_month TEXT, taxon_label TEXT, note TEXT, exact_lat REAL, exact_lng REAL, location_accuracy_m REAL, public_cell TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0, processing_state TEXT DEFAULT 'accepted', public_area_label TEXT, updated_at TEXT);
    CREATE TABLE observation_occurrences (occurrence_id TEXT PRIMARY KEY, observation_id TEXT, ordinal INTEGER, display_order INTEGER, taxon_label TEXT, scientific_name TEXT, taxon_rank TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, occurrence_id TEXT, owner_user_id TEXT, record_consent TEXT DEFAULT 'private', research_use_consent TEXT DEFAULT 'none', enterprise_report_consent TEXT DEFAULT 'none', dataset_license TEXT, media_license TEXT, external_export_allowed INTEGER DEFAULT 0, withdrawal_status TEXT DEFAULT 'active', source_payload_json TEXT DEFAULT '{}', updated_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0, partition_month TEXT, public_area_label TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE civic_observation_contexts (context_id TEXT, visit_id TEXT PRIMARY KEY, occurrence_id TEXT, context_kind TEXT, activity_label TEXT, activity_intent TEXT, participant_role TEXT, audience_scope TEXT, public_precision TEXT, risk_lane TEXT, report_consent TEXT, revisit_of_visit_id TEXT, field_id TEXT, route_id TEXT, plot_id TEXT, source_payload_json TEXT, updated_at TEXT);
    CREATE TABLE place_memory_entries (entry_id TEXT, visit_id TEXT, occurrence_id TEXT, user_id TEXT, public_cell TEXT, observed_at TEXT, place_name TEXT, summary_text TEXT, taxon_label TEXT, source_payload_json TEXT);
    CREATE TABLE place_memory_user_preferences (user_id TEXT PRIMARY KEY, auto_record_enabled INTEGER);
    CREATE TABLE area_owner_labels (visit_id TEXT PRIMARY KEY, area_label TEXT, updated_at TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, draft_id TEXT, observation_id TEXT, owner_user_id TEXT, object_key TEXT, sha256 TEXT, mime TEXT, bytes INTEGER, width INTEGER, height INTEGER, visibility TEXT, processing_state TEXT, uploaded_at TEXT, partition_month TEXT, duration_ms INTEGER, public_derivative_key TEXT, public_derivative_sha256 TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE outbox (outbox_id TEXT PRIMARY KEY, topic TEXT, target_id TEXT, payload_json TEXT, partition_month TEXT, dispatch_state TEXT DEFAULT 'pending', dispatched_at TEXT, attempts INTEGER DEFAULT 0, last_error TEXT);
    CREATE TABLE observation_reassessment_requests (request_id TEXT, observation_id TEXT, request_kind TEXT, actor_user_id TEXT, request_state TEXT, source_payload_json TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (observation_id, request_kind, actor_user_id));
    CREATE TABLE record_media_order (observation_id TEXT, asset_id TEXT, position INTEGER, PRIMARY KEY (observation_id, asset_id));
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    CREATE TABLE observation_identifications (identification_id TEXT PRIMARY KEY, occurrence_id TEXT NOT NULL, actor_user_id TEXT NOT NULL, proposed_name TEXT, stance TEXT, is_current INTEGER NOT NULL DEFAULT 1, updated_at TEXT, created_at TEXT);
    CREATE TABLE observation_ai_review_targets (occurrence_id TEXT PRIMARY KEY, ai_assessment_status TEXT, candidate_vernacular_name TEXT, candidate_scientific_name TEXT, ai_recommended_taxon_name TEXT, candidate_taxon_rank TEXT, ai_recommended_rank TEXT, source_payload_json TEXT);
    CREATE TABLE record_containers (record_runtime TEXT NOT NULL, record_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, visibility TEXT NOT NULL, primary_source_type TEXT, source_record_key TEXT, title TEXT, summary_note TEXT, observed_at TEXT, public_cell TEXT, public_area_label TEXT, row_version INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (record_runtime, record_id));
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, public_profile_status TEXT NOT NULL DEFAULT 'published', valid_to TEXT, superseded_by_place_id TEXT);
    CREATE TABLE record_place_memberships (record_id TEXT NOT NULL, place_id TEXT NOT NULL, membership_state TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 1, public_precision TEXT NOT NULL DEFAULT 'place', removed_at TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, legacy_event_id TEXT, event_code TEXT, title TEXT, organizer_user_id TEXT, corporation_id TEXT, plan TEXT, primary_mode TEXT, started_at TEXT, ended_at TEXT, config_json TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE observation_event_participants (participant_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT, guest_token TEXT, team_id TEXT, display_name TEXT, role TEXT, joined_at TEXT);
    CREATE TABLE observation_event_live_events (live_event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, scope TEXT NOT NULL, actor_user_id TEXT, actor_guest_token TEXT, team_id TEXT, payload_json TEXT NOT NULL, seq INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active');
    INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', 'ミゾゴイ', 'withhold');
    INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES ('plc_higashi', '東川の河川敷', 'published');
  `);
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0017_public_map_snapshot_records.sql", import.meta.url), "utf8"));
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0067_record_observation_foundation.sql", import.meta.url), "utf8"));
  obsSqlite.exec(readFileSync(new URL("../migrations/observations/0081_record_reading_items.sql", import.meta.url), "utf8"));

  type WrappedStmt = {
    bind(...values: unknown[]): WrappedStmt;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes: number } }>;
  };
  const wrapD1 = (db: DatabaseSync) => ({
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = db.prepare(sql).get(...(binds as never[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = db.prepare(sql).all(...(binds as never[]));
          return { results: rows as T[] };
        },
        async run() {
          const res = db.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes ?? 0) } };
        },
      };
      return stmt;
    },
    async batch(statements: WrappedStmt[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
  });

  const token = "c7-owner-session";
  const otherToken = "c7-other-session";
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  coreSqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run("user-c7");
  coreSqlite.prepare("INSERT INTO users (user_id) VALUES (?)").run("user-other");
  coreSqlite.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, rank_label, banned, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)"
  ).run(createHash("sha256").update(token).digest("hex"), "user-c7", "Tester", "member", "member", expiresAt, new Date().toISOString());
  coreSqlite.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, rank_label, banned, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)"
  ).run(createHash("sha256").update(otherToken).digest("hex"), "user-other", "Other", "member", "member", expiresAt, new Date().toISOString());

  const r2Store = new Map<string, string>();
  const env = {
    ENVIRONMENT: "test",
    OBSERVATION_DUAL_WRITE_MODE: "on",
    OBSERVATION_READ_CUTOVER_MODE: "on",
    CORE_DB: wrapD1(coreSqlite),
    OBS_DB: wrapD1(obsSqlite),
    MEDIA_QUEUE: { async send() {} },
    ASSET_BUCKET: {
      async put(key: string, value: string | ArrayBuffer | Uint8Array) {
        if (typeof value === "string") {
          r2Store.set(key, value);
        } else {
          const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
          r2Store.set(key, new TextDecoder().decode(bytes));
        }
      },
      async get(key: string) {
        const text = r2Store.get(key);
        return text === undefined ? null : { body: new Response(text).body, json: async () => JSON.parse(text) };
      },
      async head(key: string) {
        const text = r2Store.get(key);
        return text === undefined ? null : { size: Buffer.byteLength(text) };
      },
      async delete(key: string) {
        r2Store.delete(key);
      },
    },
  } as unknown as Parameters<typeof worker.fetch>[1];

  return {
    coreSqlite,
    obsSqlite,
    r2Store,
    env,
    cookie: `ikimon_v2_session=${token}`,
    otherCookie: `ikimon_v2_session=${otherToken}`,
  };
}

test("zukanRecordLinkAndDone renders C7 link targets and C9 completion container", () => {
  const selector = renderRecordLinkSelectorHtml({ lang: "ja", hasEventContext: true });
  assert.match(selector, /data-record-link-targets="c7"/);
  assert.match(selector, /value="place_zukan" checked/);
  assert.match(selector, /value="event" checked/);
  assert.match(selector, /value="mine_only">/);

  const doneCard = renderRecordDoneCardHtml({ lang: "ja", prefix: "/ja" });
  assert.match(doneCard, /id="record-saved-links"/);
  assert.match(doneCard, /data-record-saved-links/);
  assert.match(ZUKAN_RECORD_LINK_DONE_STYLES, /prefers-reduced-motion:\s*reduce/);
});

test("renderCloudflareRecordHtml includes C7-C9 link selector and completion card", () => {
  const html = renderCloudflareRecordHtml(
    { userId: "user_c7_c9", displayName: "テスター", banned: false } as any,
    new URL("https://ikimon.life/ja/record"),
    "test-nonce"
  );
  assert.match(html, /data-record-link-targets="c7"/);
  assert.match(html, /id="record-saved-links"/);
  assert.match(html, /data-record-saved-links/);
});

test("C7 save flow: mine_only stays private, skips public readmodel, publications, and event ledger", async () => {
  const { coreSqlite, obsSqlite, r2Store, env, cookie } = createC7TestEnv();
  obsSqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at) VALUES (?,?,?,?,?,?)"
  ).run("sess-1", "HIGASHI", "自然観察会", "user-c7", "2026-12-01T08:00:00Z", "2026-12-01T18:00:00Z");

  const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-mine-only",
      userId: "user-c7",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      visibility: "public",
      siteId: "plc_higashi",
      eventCode: "HIGASHI",
      targets: ["mine_only"],
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  assert.equal(res.status, 201);
  const body = await res.json() as { ok: boolean; publicOutcome: string; linkResult?: { targets: string[]; published: boolean; eventLinked: boolean } };
  assert.equal(body.ok, true);
  assert.equal(body.publicOutcome, "private");
  assert.deepEqual(body.linkResult?.targets, ["mine_only"]);
  assert.equal(body.linkResult?.published, false);
  assert.equal(body.linkResult?.eventLinked, false);

  const obs = obsSqlite.prepare("SELECT visibility FROM observations WHERE observation_id = ?").get("c7-mine-only") as { visibility: string } | undefined;
  assert.equal(obs?.visibility, "private");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("c7-mine-only"), undefined);
  assert.equal(coreSqlite.prepare("SELECT observation_id FROM zukan_observation_publications WHERE observation_id = ?").get("c7-mine-only"), undefined);
  assert.equal(r2Store.size, 0);
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM observation_event_live_events").get() as { n: number }).n, 0);
});

test("C7 save flow: place_zukan writes publications with place_id when gate passes and skips when gate holds or place unresolved", async () => {
  const { coreSqlite, obsSqlite, env, cookie } = createC7TestEnv();

  const passRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-place-pass",
      userId: "user-c7",
      observedAt: "2026-12-01T09:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      siteId: "plc_higashi",
      targets: ["mine_only", "place_zukan"],
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  assert.equal(passRes.status, 201);
  const passBody = await passRes.json() as {
    ok: boolean;
    publicOutcome: string;
    linkResult?: { targets: string[]; published: boolean; placeId: string | null; skippedTargets: Record<string, string> };
  };
  assert.equal(passBody.ok, true);
  assert.equal(passBody.publicOutcome, "public");
  assert.equal(passBody.linkResult?.published, true);
  assert.equal(passBody.linkResult?.placeId, "plc_higashi");
  assert.deepEqual(passBody.linkResult?.targets, ["mine_only", "place_zukan"]);
  assert.deepEqual(passBody.linkResult?.skippedTargets, {});

  const pubRow = coreSqlite.prepare(
    "SELECT user_id, observation_id, place_id, published FROM zukan_observation_publications WHERE observation_id = ?"
  ).get("c7-place-pass") as { user_id: string; observation_id: string; place_id: string | null; published: number } | undefined;
  assert.deepEqual(pubRow ? { ...pubRow } : null, {
    user_id: "user-c7",
    observation_id: "c7-place-pass",
    place_id: "plc_higashi",
    published: 1,
  });

  const resolvedRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-place-server-resolved",
      userId: "user-c7",
      observedAt: "2026-12-01T09:05:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      civicContext: { fieldId: "plc_higashi", audienceScope: "public", publicPrecision: "place", riskLane: "normal" },
      targets: ["place_zukan"],
      taxon: { vernacularName: "メジロ", rank: "species" },
    }),
  }), env);

  assert.equal(resolvedRes.status, 201);
  const resolvedBody = await resolvedRes.json() as {
    publicOutcome: string;
    linkResult?: { published: boolean; placeId: string | null };
  };
  assert.equal(resolvedBody.publicOutcome, "public");
  assert.equal(resolvedBody.linkResult?.published, true);
  assert.equal(resolvedBody.linkResult?.placeId, "plc_higashi");
  const resolvedPub = coreSqlite.prepare(
    "SELECT place_id, published FROM zukan_observation_publications WHERE observation_id = ?"
  ).get("c7-place-server-resolved") as { place_id: string | null; published: number } | undefined;
  assert.deepEqual(resolvedPub ? { ...resolvedPub } : null, { place_id: "plc_higashi", published: 1 });

  const unresolvedRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-place-unresolved",
      userId: "user-c7",
      observedAt: "2026-12-01T09:10:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      targets: ["place_zukan"],
      taxon: { vernacularName: "シジュウカラ", rank: "species" },
    }),
  }), env);

  assert.equal(unresolvedRes.status, 201);
  const unresolvedBody = await unresolvedRes.json() as {
    publicOutcome: string;
    linkResult?: { published: boolean; placeId: string | null; targets: string[]; skippedTargets: Record<string, string> };
  };
  assert.equal(unresolvedBody.publicOutcome, "public");
  assert.equal(unresolvedBody.linkResult?.published, false);
  assert.equal(unresolvedBody.linkResult?.placeId, null);
  assert.deepEqual(unresolvedBody.linkResult?.targets, []);
  assert.equal(unresolvedBody.linkResult?.skippedTargets?.place_zukan, "place_not_resolved");
  assert.equal(coreSqlite.prepare("SELECT observation_id FROM zukan_observation_publications WHERE observation_id = ?").get("c7-place-unresolved"), undefined);

  const heldRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-place-held",
      userId: "user-c7",
      observedAt: "2026-12-01T09:15:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      siteId: "plc_higashi",
      targets: ["place_zukan"],
      taxon: { vernacularName: "ミゾゴイ", rank: "species" },
    }),
  }), env);

  assert.equal(heldRes.status, 201);
  const heldBody = await heldRes.json() as {
    publicOutcome: string;
    linkResult?: { published: boolean; targets: string[]; skippedTargets: Record<string, string> };
  };
  assert.equal(heldBody.publicOutcome, "held");
  assert.equal(heldBody.linkResult?.published, false);
  assert.deepEqual(heldBody.linkResult?.targets, []);
  assert.equal(heldBody.linkResult?.skippedTargets?.place_zukan, "safety_gate_held");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("c7-place-held"), undefined);
  assert.equal(coreSqlite.prepare("SELECT observation_id FROM zukan_observation_publications WHERE observation_id = ?").get("c7-place-held"), undefined);
});

test("C7 save flow: event writes target=event to R2 ledger and reports reason when no candidate exists", async () => {
  const { coreSqlite, obsSqlite, r2Store, env, cookie } = createC7TestEnv();
  obsSqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at) VALUES (?,?,?,?,?,?)"
  ).run("sess-1", "HIGASHI", "自然観察会", "user-c7", "2026-12-01T08:00:00Z", "2026-12-01T18:00:00Z");

  const eventRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-event-only",
      userId: "user-c7",
      observedAt: "2026-12-01T10:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      targets: ["mine_only", "event"],
      taxon: { vernacularName: "アオサギ", rank: "species" },
    }),
  }), env);

  assert.equal(eventRes.status, 201);
  const eventBody = await eventRes.json() as {
    publicOutcome: string;
    linkResult?: {
      targets: string[];
      published: boolean;
      eventLinked: boolean;
      eventCode: string | null;
      eventLedgerKey: string | null;
      skippedTargets: Record<string, string>;
    };
  };
  assert.equal(eventBody.publicOutcome, "private");
  assert.equal(eventBody.linkResult?.published, false);
  assert.equal(eventBody.linkResult?.eventLinked, true);
  assert.equal(eventBody.linkResult?.eventCode, "HIGASHI");
  assert.deepEqual(eventBody.linkResult?.targets, ["mine_only", "event"]);
  assert.deepEqual(eventBody.linkResult?.skippedTargets, {});
  assert.equal(eventBody.linkResult?.eventLedgerKey, "zukan-link-ledger/user-c7/obs/c7-event-only.json");
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("c7-event-only"), undefined);
  assert.equal(coreSqlite.prepare("SELECT observation_id FROM zukan_observation_publications WHERE observation_id = ?").get("c7-event-only"), undefined);

  const rawLedger = r2Store.get("zukan-link-ledger/user-c7/obs/c7-event-only.json");
  assert.ok(rawLedger);
  const ledger = JSON.parse(rawLedger!) as {
    target: string;
    targetRef: string;
    targetLabel: string;
    observationIds: string[];
    anchorObservationId: string;
  };
  assert.equal(ledger.target, "event");
  assert.equal(ledger.targetRef, "HIGASHI");
  assert.equal(ledger.targetLabel, "自然観察会 のアルバム");
  assert.deepEqual(ledger.observationIds, ["c7-event-only"]);
  assert.equal(ledger.anchorObservationId, "c7-event-only");

  const noEventRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-event-missing",
      userId: "user-c7",
      observedAt: "2026-12-02T10:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      targets: ["event"],
      taxon: { vernacularName: "アオサギ", rank: "species" },
    }),
  }), env);

  assert.equal(noEventRes.status, 201);
  const noEventBody = await noEventRes.json() as {
    publicOutcome: string;
    linkResult?: {
      targets: string[];
      eventLinked: boolean;
      eventCode: string | null;
      eventLedgerKey: string | null;
      skippedTargets: Record<string, string>;
    };
  };
  assert.equal(noEventBody.publicOutcome, "private");
  assert.equal(noEventBody.linkResult?.eventLinked, false);
  assert.equal(noEventBody.linkResult?.eventCode, null);
  assert.equal(noEventBody.linkResult?.eventLedgerKey, null);
  assert.deepEqual(noEventBody.linkResult?.targets, []);
  assert.equal(noEventBody.linkResult?.skippedTargets?.event, "event_candidate_not_found");
  assert.equal(r2Store.has("zukan-link-ledger/user-c7/obs/c7-event-missing.json"), false);
});

test("C7 save flow: omitting or emptying targets preserves default public path and publicOutcome", async () => {
  const { coreSqlite, obsSqlite, env, cookie } = createC7TestEnv();

  const defaultRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-default-omitted",
      userId: "user-c7",
      observedAt: "2026-12-01T11:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      taxon: { vernacularName: "カワセミ", rank: "species" },
    }),
  }), env);

  assert.equal(defaultRes.status, 201);
  const defaultBody = await defaultRes.json() as { publicOutcome: string; linkResult?: unknown };
  assert.equal(defaultBody.publicOutcome, "public");
  assert.equal(defaultBody.linkResult, undefined);
  assert.ok(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("c7-default-omitted"));
  assert.equal(coreSqlite.prepare("SELECT observation_id FROM zukan_observation_publications WHERE observation_id = ?").get("c7-default-omitted"), undefined);

  const emptyRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-default-empty",
      userId: "user-c7",
      observedAt: "2026-12-01T11:05:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      targets: [],
      taxon: { vernacularName: "ミゾゴイ", rank: "species" },
    }),
  }), env);

  assert.equal(emptyRes.status, 201);
  const emptyBody = await emptyRes.json() as { publicOutcome: string; linkResult?: unknown };
  assert.equal(emptyBody.publicOutcome, "held");
  assert.equal(emptyBody.linkResult, undefined);
  assert.equal(obsSqlite.prepare("SELECT observation_id FROM readmodel_public_observations WHERE observation_id = ?").get("c7-default-empty"), undefined);
});

test("POST /api/v1/record/links enforces same-origin (403), auth (401), owner check (403), place resolution, event ledger, and mine_only", async () => {
  const { coreSqlite, obsSqlite, r2Store, env, cookie, otherCookie } = createC7TestEnv();
  obsSqlite.prepare(
    "INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden) VALUES (?,?,?,?,?,?,0)"
  ).run("obs-link-1", "user-c7", "2026-12-01T09:00:00Z", "カワセミ", "34.97,138.38", "public");
  obsSqlite.prepare(
    "INSERT INTO civic_observation_contexts (context_id, visit_id, field_id, audience_scope, public_precision, risk_lane) VALUES (?,?,?,?,?,?)"
  ).run("ctx-1", "obs-link-1", "plc_higashi", "public", "place", "normal");
  obsSqlite.prepare(
    "INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden) VALUES (?,?,?,?,?,?,0)"
  ).run("obs-no-place", "user-c7", "2026-12-02T09:00:00Z", "スズメ", "34.97,138.38", "public");
  obsSqlite.prepare(
    "INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at) VALUES (?,?,?,?,?,?)"
  ).run("sess-1", "HIGASHI", "自然観察会", "user-c7", "2026-12-01T08:00:00Z", "2026-12-01T18:00:00Z");

  const crossOriginRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example", cookie },
    body: JSON.stringify({ observationId: "obs-link-1", targets: ["place_zukan"] }),
  }), env);
  assert.equal(crossOriginRes.status, 403);

  const crossSiteRes = await handleSaveRecordLinks(
    new Request("https://zukan.earth/api/v1/record/links", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
      body: JSON.stringify({ observationId: "obs-link-1", targets: ["place_zukan"] }),
    }),
    "user-c7",
    env
  );
  assert.equal(crossSiteRes.status, 403);

  const unauthRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    body: JSON.stringify({ observationId: "obs-link-1", targets: ["place_zukan"] }),
  }), env);
  assert.equal(unauthRes.status, 401);

  const forbiddenRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie: otherCookie },
    body: JSON.stringify({ observationId: "obs-link-1", targets: ["place_zukan"] }),
  }), env);
  assert.equal(forbiddenRes.status, 403);

  const combinedRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({ observationId: "obs-link-1", targets: ["place_zukan", "event"] }),
  }), env);
  assert.equal(combinedRes.status, 200);
  const combinedBody = await combinedRes.json() as {
    ok: boolean;
    published: boolean;
    placeId: string | null;
    targets: string[];
    eventLinked: boolean;
    eventCode: string | null;
    eventLedgerKey: string | null;
    skippedTargets: Record<string, string>;
  };
  assert.equal(combinedBody.ok, true);
  assert.equal(combinedBody.published, true);
  assert.equal(combinedBody.placeId, "plc_higashi");
  assert.deepEqual(combinedBody.targets, ["place_zukan", "event"]);
  assert.equal(combinedBody.eventLinked, true);
  assert.equal(combinedBody.eventCode, "HIGASHI");
  assert.equal(combinedBody.eventLedgerKey, "zukan-link-ledger/user-c7/place/plc_higashi/obs-link-1.json");
  assert.deepEqual(combinedBody.skippedTargets, {});
  const pubRow = coreSqlite.prepare("SELECT place_id, published FROM zukan_observation_publications WHERE observation_id = ?").get("obs-link-1") as { place_id: string | null; published: number };
  assert.deepEqual({ ...pubRow }, { place_id: "plc_higashi", published: 1 });
  const ledger = JSON.parse(r2Store.get("zukan-link-ledger/user-c7/place/plc_higashi/obs-link-1.json")!) as { target: string; targetRef: string; placeId: string; observationIds: string[] };
  assert.equal(ledger.target, "event");
  assert.equal(ledger.targetRef, "HIGASHI");
  assert.equal(ledger.placeId, "plc_higashi");
  assert.deepEqual(ledger.observationIds, ["obs-link-1"]);

  const revokeRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({ observationId: "obs-link-1", targets: [] }),
  }), env);
  assert.equal(revokeRes.status, 200);
  const revokeBody = await revokeRes.json() as { ok: boolean; targets: string[]; published: boolean };
  assert.equal(revokeBody.ok, true);
  assert.deepEqual(revokeBody.targets, ["mine_only"]);
  assert.equal(revokeBody.published, false);
  const revokedRow = coreSqlite.prepare("SELECT place_id, published FROM zukan_observation_publications WHERE observation_id = ?").get("obs-link-1") as { place_id: string | null; published: number };
  assert.deepEqual({ ...revokedRow }, { place_id: "plc_higashi", published: 0 });

  const prevLocRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({ observationId: "obs-no-place", targets: ["mine_only"], placeId: "plc_higashi" }),
  }), env);
  assert.equal(prevLocRes.status, 200);
  const prevLocRow = coreSqlite.prepare("SELECT place_id, published FROM zukan_observation_publications WHERE observation_id = ?").get("obs-no-place") as { place_id: string | null; published: number };
  assert.deepEqual({ ...prevLocRow }, { place_id: "plc_higashi", published: 0 });

  const unresolvedPlaceRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({ observationId: "obs-no-place", targets: ["place_zukan", "event"] }),
  }), env);
  assert.equal(unresolvedPlaceRes.status, 200);
  const unresolvedBody = await unresolvedPlaceRes.json() as {
    ok: boolean;
    published: boolean;
    targets: string[];
    eventLinked: boolean;
    skippedTargets: Record<string, string>;
  };
  assert.equal(unresolvedBody.ok, true);
  assert.equal(unresolvedBody.published, false);
  assert.equal(unresolvedBody.eventLinked, false);
  assert.deepEqual(unresolvedBody.targets, []);
  assert.equal(unresolvedBody.skippedTargets.place_zukan, "place_not_resolved");
  assert.equal(unresolvedBody.skippedTargets.event, "event_candidate_not_found");
  const stillUnpublished = coreSqlite.prepare("SELECT published FROM zukan_observation_publications WHERE observation_id = ?").get("obs-no-place") as { published: number };
  assert.equal(stillUnpublished.published, 0);
});

test("C7 safety gate: linking a withheld observation via /api/v1/record/links never bypasses public place or detail gate", async () => {
  const { obsSqlite, env, cookie } = createC7TestEnv();
  const saveRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({
      observationId: "c7-withheld-check",
      userId: "user-c7",
      observedAt: "2026-12-01T12:00:00Z",
      latitude: 34.9706,
      longitude: 138.3806,
      siteId: "plc_higashi",
      taxon: { vernacularName: "ミゾゴイ", rank: "species" },
    }),
  }), env);
  assert.equal(saveRes.status, 201);
  obsSqlite.prepare(
    "INSERT INTO record_place_memberships (record_id, place_id, membership_state, is_primary, public_precision, removed_at) VALUES (?,?, 'confirmed', 1, 'place', NULL)"
  ).run("c7-withheld-check", "plc_higashi");

  const linkRes = await worker.fetch(new Request("https://zukan.earth/api/v1/record/links", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
    body: JSON.stringify({ observationId: "c7-withheld-check", targets: ["place_zukan"], placeId: "plc_higashi" }),
  }), env);
  assert.equal(linkRes.status, 200);

  const publicPlace = await loadPlacePublicRecordsAndPhotos(env.OBS_DB as any, "plc_higashi", { limit: 20 });
  assert.equal(publicPlace.records.some((r) => r.observationId === "c7-withheld-check"), false);
  const publicDetailRes = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/c7-withheld-check/public-detail"), env);
  assert.equal(publicDetailRes.status, 404);
});

test("C7 completion 3-branch mapping matches target selection and safety gate outcomes", async () => {
  const { env, cookie } = createC7TestEnv();
  const copy = recordCaptureCopy("ja");
  const script = recordPageScriptAsset().content.toString("utf8");
  assert.match(script, /if \(outcome === "private"\) return isEn \? "Saved privately" : "自分のみで保存しました";/);
  assert.match(script, /if \(outcome === "held"\) return isEn \? "Won't be published until review is complete" : "確認が終わるまで公開されません";/);
  assert.match(script, /return isEn \? "Published to the place page" : "場所のページに載りました";/);

  const resolveDoneLabel = (outcome: string) =>
    outcome === "private" ? copy.savedPrivate : outcome === "held" ? copy.savedHeld : copy.savedTitle;

  const cases = [
    {
      observationId: "c7-done-private",
      targets: ["mine_only"],
      taxon: "カワセミ",
      expectedOutcome: "private",
      expectedLabel: "自分のみで保存しました",
    },
    {
      observationId: "c7-done-held",
      targets: ["place_zukan"],
      taxon: "ミゾゴイ",
      expectedOutcome: "held",
      expectedLabel: "確認が終わるまで公開されません",
    },
    {
      observationId: "c7-done-public",
      targets: ["place_zukan"],
      taxon: "カワセミ",
      expectedOutcome: "public",
      expectedLabel: "場所のページに載りました",
    },
  ] as const;

  for (const item of cases) {
    const res = await worker.fetch(new Request("https://zukan.earth/api/v1/observations/upsert", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://zukan.earth", cookie },
      body: JSON.stringify({
        observationId: item.observationId,
        userId: "user-c7",
        observedAt: "2026-12-01T13:00:00Z",
        latitude: 34.9706,
        longitude: 138.3806,
        siteId: "plc_higashi",
        targets: [...item.targets],
        taxon: { vernacularName: item.taxon, rank: "species" },
      }),
    }), env);
    assert.equal(res.status, 201);
    const body = await res.json() as { publicOutcome: string };
    assert.equal(body.publicOutcome, item.expectedOutcome);
    assert.equal(resolveDoneLabel(body.publicOutcome), item.expectedLabel);
  }
});
