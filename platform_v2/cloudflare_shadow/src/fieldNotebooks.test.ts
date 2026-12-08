import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  formatNotebookProvenance,
  handleEventFieldNotebooksList,
  handleFieldNotebookCreate,
  handleFieldNotebookGet,
  handleFieldNotebookPublicationUpdate,
  handleFieldNotebooksMineList,
  handleFieldNotebookUpdate,
  handleFieldNotebookWithdraw,
  type NotebookSessionLike,
} from "./fieldNotebooks";

type Db = Env["OBS_DB"];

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

function readMigration(path: string): string {
  return readFileSync(new URL(`../migrations/${path}`, import.meta.url), "utf8");
}

function jsonRequest(path: string, method: string, body?: Record<string, unknown>): Request {
  return new Request(`https://zukan.earth${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function getRequest(path: string): Request {
  return new Request(`https://zukan.earth${path}`, { method: "GET" });
}

function userSession(
  userId: string,
  displayName = userId,
  extra: Partial<NonNullable<NotebookSessionLike>> = {}
): NonNullable<NotebookSessionLike> {
  return {
    userId,
    displayName,
    banned: false,
    roleName: "member",
    rankLabel: null,
    ...extra,
  };
}

async function createNotebookAs(
  obsDb: Db,
  coreDb: Env["CORE_DB"],
  userId: string,
  options: { recorderLabel?: string; notebookTitle?: string } = {}
): Promise<string> {
  const res = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      placeId: "place_park_1",
      observedDate: "2026-05-10",
      notebookTitle: options.notebookTitle ?? "公開範囲テスト野帳",
      speciesList: ["シジュウカラ"],
      ...(options.recorderLabel === undefined ? {} : { recorderLabel: options.recorderLabel }),
    }),
    userSession(userId),
    obsDb,
    coreDb
  );
  assert.equal(res.status, 201);
  return ((await res.json()) as { entry: { entryId: string } }).entry.entryId;
}

async function publishNotebookPublic(
  obsDb: Db,
  coreDb: Env["CORE_DB"],
  userId: string,
  entryId: string
): Promise<void> {
  const res = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    userSession(userId),
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(res.status, 200);
}

function setup(t: test.TestContext, options: { withSensitiveList?: boolean } = {}) {
  const obsSqlite = new DatabaseSync(":memory:");
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => {
    obsSqlite.close();
    coreSqlite.close();
  });

  obsSqlite.exec("PRAGMA foreign_keys = ON;");
  obsSqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      taxon_label TEXT
    );
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      organizer_user_id TEXT NOT NULL,
      field_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT,
      display_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'registered',
      checked_in_at TEXT
    );
    CREATE TABLE IF NOT EXISTS zukan_profile_visibility (
      user_id TEXT PRIMARY KEY,
      is_public INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );
  `);
  obsSqlite.exec(readMigration("observations/0107_event_hosts.sql"));
  obsSqlite.exec(readMigration("observations/0109_field_notebook_records.sql"));

  if (options.withSensitiveList !== false) {
    obsSqlite.exec(`
      CREATE TABLE gbif_sensitive_list_versions (
        list_version TEXT PRIMARY KEY,
        source_note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
        activated_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE gbif_sensitive_taxa (
        list_version TEXT NOT NULL,
        name_key TEXT NOT NULL,
        tier TEXT NOT NULL CHECK (tier IN ('fine', 'coarse', 'withhold')),
        PRIMARY KEY (list_version, name_key)
      );
    `);
    obsSqlite
      .prepare("INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v2026-test', 'active')")
      .run();
    obsSqlite
      .prepare("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v2026-test', ?, ?)")
      .run("クマタカ", "withhold");
    obsSqlite
      .prepare("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v2026-test', ?, ?)")
      .run("オオタカ", "coarse");
    obsSqlite
      .prepare("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v2026-test', ?, ?)")
      .run("カワセミ", "fine");
  }

  coreSqlite.exec(`
    CREATE TABLE user_profiles (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL
    );
  `);
  coreSqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('organizer', 'やまき')").run();
  coreSqlite.prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('participant', 'さとう')").run();
  obsSqlite
    .prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('organizer', 1)")
    .run();

  obsSqlite
    .prepare(
      `INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, field_id, started_at, ended_at)
       VALUES ('ev1', '春の公園観察会', 'organizer', 'place_park_1', '2026-05-10T01:00:00Z', '2026-05-10T04:00:00Z')`
    )
    .run();
  obsSqlite
    .prepare(
      `INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status)
       VALUES ('p1', 'ev1', 'participant', 'さとう', 'checked_in')`
    )
    .run();
  obsSqlite
    .prepare(
      `INSERT INTO observation_event_hosts (host_id, session_id, user_id, host_role, consent_status, added_by_user_id)
       VALUES ('h_guide', 'ev1', 'guide_ok', 'guide', 'accepted', 'organizer')`
    )
    .run();
  obsSqlite
    .prepare(
      `INSERT INTO observation_event_hosts (host_id, session_id, user_id, host_role, consent_status, added_by_user_id)
       VALUES ('h_pending', 'ev1', 'guide_invited', 'guide', 'invited', 'organizer')`
    )
    .run();

  return {
    obsSqlite,
    coreSqlite,
    obsDb: d1(obsSqlite),
    coreDb: d1(coreSqlite) as unknown as Env["CORE_DB"],
  };
}

test("formatNotebookProvenance formats day/month/year and omits missing fields", () => {
  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-10",
      datePrecision: "day",
      notebookTitle: "○○公園 観察野帳",
    }),
    "2026年5月10日「○○公園 観察野帳」より"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-10",
      datePrecision: "day",
      notebookTitle: "○○公園 観察野帳",
      notebookPageRef: "p.12",
    }),
    "2026年5月10日「○○公園 観察野帳」（p.12）より"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-10",
      datePrecision: "day",
      notebookTitle: "○○公園 観察野帳",
      notebookPageRef: "p.12",
      recorderLabel: "フィールドネーム",
    }),
    "2026年5月10日「○○公園 観察野帳」（p.12・記録：フィールドネーム）より"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-10",
      datePrecision: "day",
      notebookTitle: "○○公園 観察野帳",
      recorderLabel: "フィールドネーム",
    }),
    "2026年5月10日「○○公園 観察野帳」（記録：フィールドネーム）より"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-10",
      datePrecision: "day",
      notebookTitle: "○○公園 観察野帳",
      notebookPageRef: "p.12",
      recorderLabel: "フィールドネーム",
      sourceProvenanceText: "みどりの会保管",
    }),
    "2026年5月10日「○○公園 観察野帳」（p.12・記録：フィールドネーム）より — みどりの会保管"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-05-01",
      datePrecision: "month",
      notebookTitle: "春の野帳",
    }),
    "2026年5月「春の野帳」より"
  );

  assert.equal(
    formatNotebookProvenance({
      observedDate: "2026-01-01",
      datePrecision: "year",
      notebookTitle: "年間野帳",
    }),
    "2026年「年間野帳」より"
  );

  assert.equal(
    formatNotebookProvenance(
      {
        observedDate: "2026-05-10",
        datePrecision: "day",
        notebookTitle: "Park Field Notebook",
        notebookPageRef: "p.12",
        recorderLabel: "FieldName",
        sourceProvenanceText: "Club archive",
      },
      "en"
    ),
    'From "Park Field Notebook" (p.12, Recorded by FieldName), May 10, 2026 — Club archive'
  );

  assert.equal(
    formatNotebookProvenance(
      {
        observedDate: "2026-05-01",
        datePrecision: "month",
        notebookTitle: "Spring Notebook",
      },
      "en"
    ),
    'From "Spring Notebook", May 2026'
  );

  assert.equal(
    formatNotebookProvenance(
      {
        observedDate: "2026-01-01",
        datePrecision: "year",
        notebookTitle: "Annual Notebook",
      },
      "en"
    ),
    'From "Annual Notebook", 2026'
  );
});

test("create starts draft/private, enforces minimal required fields, and never writes observations", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const organizer = userSession("organizer", "やまき");
  const outsider = userSession("outsider", "部外者");

  const missingContent = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "春の公園観察会 の野帳",
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(missingContent.status, 400);
  assert.equal((await missingContent.json() as { error: string }).error, "content_required");

  const outsiderRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "無関係ユーザー野帳",
      bodyText: "メモ",
    }),
    outsider,
    obsDb,
    coreDb
  );
  assert.equal(outsiderRes.status, 403);

  const createdRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "春の公園観察会 の野帳",
      notebookPageRef: "p.3",
      speciesList: ["シジュウカラ", "メジロ"],
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createdRes.status, 201);
  const created = await createdRes.json() as { ok: boolean; entry: Record<string, unknown> };
  assert.equal(created.ok, true);
  assert.equal(created.entry.publicationState, "draft");
  assert.equal(created.entry.visibilityScope, "private");
  assert.equal(created.entry.placeId, "place_park_1");
  assert.equal(created.entry.safetyGateStatus, "pass");
  assert.equal(created.entry.provenanceLine, "2026年5月10日「春の公園観察会 の野帳」（p.3・記録：やまき）より");

  const obsCount = obsSqlite.prepare("SELECT COUNT(*) AS n FROM observations").get() as { n: number };
  assert.equal(obsCount.n, 0);

  const auditRow = obsSqlite
    .prepare("SELECT action FROM field_notebook_audit WHERE entry_id = ?")
    .get(created.entry.entryId as string) as { action: string } | undefined;
  assert.equal(auditRow?.action, "create");
});

test("sensitive species withhold and coarse block public publication, cap at event_participants, and preserve place_id", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const organizer = userSession("organizer", "やまき");
  const participant = userSession("participant", "さとう");

  for (const [speciesName, expectedTier] of [
    ["クマタカ", "withhold"],
    ["オオタカ", "coarse"],
  ] as const) {
    const createRes = await handleFieldNotebookCreate(
      jsonRequest("/api/v1/notebooks", "POST", {
        eventSessionId: "ev1",
        placeId: "place_park_1",
        observedDate: "2026-05-10",
        notebookTitle: `野帳(${speciesName})`,
        speciesList: ["シジュウカラ", speciesName],
      }),
      organizer,
      obsDb,
      coreDb
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json() as { entry: { entryId: string; safetyGateStatus: string; sensitiveSpeciesTier: string; placeId: string } };
    assert.equal(created.entry.sensitiveSpeciesTier, expectedTier);
    assert.equal(created.entry.safetyGateStatus, "restrict_event_only");
    assert.equal(created.entry.placeId, "place_park_1");

    const pubPublic = await handleFieldNotebookPublicationUpdate(
      jsonRequest(`/api/v1/notebooks/${created.entry.entryId}/publication`, "PATCH", {
        publicationState: "published",
        visibilityScope: "public",
      }),
      organizer,
      obsDb,
      created.entry.entryId,
      coreDb
    );
    assert.equal(pubPublic.status, 409);
    const blockedBody = await pubPublic.json() as { error: string; maxVisibilityScope: string };
    assert.equal(blockedBody.error, "sensitive_species_public_blocked");
    assert.equal(blockedBody.maxVisibilityScope, "event_participants");

    const pubParticipants = await handleFieldNotebookPublicationUpdate(
      jsonRequest(`/api/v1/notebooks/${created.entry.entryId}/publication`, "PATCH", {
        publicationState: "published",
        visibilityScope: "event_participants",
      }),
      organizer,
      obsDb,
      created.entry.entryId,
      coreDb
    );
    assert.equal(pubParticipants.status, 200);

    const dbRow = obsSqlite
      .prepare("SELECT place_id, event_session_id, visibility_scope, safety_gate_status FROM field_notebook_entries WHERE entry_id = ?")
      .get(created.entry.entryId) as { place_id: string; event_session_id: string; visibility_scope: string; safety_gate_status: string };
    assert.equal(dbRow.place_id, "place_park_1");
    assert.equal(dbRow.event_session_id, "ev1");
    assert.equal(dbRow.visibility_scope, "event_participants");
    assert.equal(dbRow.safety_gate_status, "restrict_event_only");

    const anonGet = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${created.entry.entryId}`), null, obsDb, created.entry.entryId, coreDb);
    assert.equal(anonGet.status, 404);

    const partGet = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${created.entry.entryId}`), participant, obsDb, created.entry.entryId, coreDb);
    assert.equal(partGet.status, 200);

    const anonEventList = await handleEventFieldNotebooksList(getRequest("/api/v1/events/ev1/notebooks"), null, obsDb, "ev1", coreDb);
    const anonListBody = await anonEventList.json() as { entries: Array<{ entryId: string }> };
    assert.equal(anonListBody.entries.some((e) => e.entryId === created.entry.entryId), false);

    const partEventList = await handleEventFieldNotebooksList(getRequest("/api/v1/events/ev1/notebooks"), participant, obsDb, "ev1", coreDb);
    const partListBody = await partEventList.json() as { entries: Array<{ entryId: string }> };
    assert.equal(partListBody.entries.some((e) => e.entryId === created.entry.entryId), true);
  }
});

test("fail-closed hold when sensitive species list is unavailable blocks public publication", async (t) => {
  const { obsDb, coreDb } = setup(t, { withSensitiveList: false });
  const organizer = userSession("organizer", "やまき");

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "リスト不在テスト野帳",
      speciesList: ["シジュウカラ"],
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json() as { entry: { entryId: string; safetyGateStatus: string; sensitiveSpeciesTier: string; safetyGateReason: string } };
  assert.equal(created.entry.safetyGateStatus, "hold");
  assert.equal(created.entry.sensitiveSpeciesTier, "unknown");
  assert.equal(created.entry.safetyGateReason, "sensitive_list_unavailable");

  const pubPublic = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${created.entry.entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    created.entry.entryId,
    coreDb
  );
  assert.equal(pubPublic.status, 409);
  const blocked = await pubPublic.json() as { error: string; safetyGateStatus: string };
  assert.equal(blocked.error, "safety_gate_hold");
  assert.equal(blocked.safetyGateStatus, "hold");
});

test("PII in notebook text flags entry and rejects event_participants and public publication with field names", async (t) => {
  const { obsDb, coreDb } = setup(t);
  const organizer = userSession("organizer", "やまき");

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "連絡先入り野帳",
      bodyText: "問い合わせは test@example.com まで",
      recorderLabel: "電話 090-1234-5678",
      speciesList: ["シジュウカラ"],
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json() as { entry: { entryId: string; piiCheckStatus: string; bodyText: string }; piiFlaggedFields: string[] };
  assert.equal(created.entry.piiCheckStatus, "flagged");
  assert.equal(created.entry.bodyText, "問い合わせは test@example.com まで");
  assert.ok(created.piiFlaggedFields.includes("bodyText"));
  assert.ok(created.piiFlaggedFields.includes("recorderLabel"));

  const pubParticipants = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${created.entry.entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "event_participants",
    }),
    organizer,
    obsDb,
    created.entry.entryId,
    coreDb
  );
  assert.equal(pubParticipants.status, 400);
  const piiErr1 = await pubParticipants.json() as { error: string; fields: string[] };
  assert.equal(piiErr1.error, "pii_detected_in_notebook");
  assert.ok(piiErr1.fields.includes("bodyText"));
  assert.ok(piiErr1.fields.includes("recorderLabel"));

  const pubPublic = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${created.entry.entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    created.entry.entryId,
    coreDb
  );
  assert.equal(pubPublic.status, 400);
  const piiErr2 = await pubPublic.json() as { error: string; fields: string[] };
  assert.equal(piiErr2.error, "pii_detected_in_notebook");
  assert.ok(piiErr2.fields.includes("bodyText"));
});

test("general participant cannot publish alone to public and requires organizer or admin approval", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const participant = userSession("participant", "さとう");
  const organizer = userSession("organizer", "やまき");
  const guideOk = userSession("guide_ok", "あんない");
  const guideInvited = userSession("guide_invited", "しょうたいちゅう");
  const admin = userSession("admin1", "かんり", { roleName: "admin" });

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "参加者の観察メモ",
      speciesList: ["カワセミ", "シジュウカラ"],
    }),
    participant,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const entryId = (await createRes.json() as { entry: { entryId: string } }).entry.entryId;

  const participantPublic = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    participant,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(participantPublic.status, 403);
  assert.equal((await participantPublic.json() as { error: string }).error, "organizer_approval_required");

  const guideApproveOther = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    guideOk,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(guideApproveOther.status, 403);

  const participantEventOnly = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "event_participants",
    }),
    participant,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(participantEventOnly.status, 200);

  const organizerApprove = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(organizerApprove.status, 200);

  const anonGet = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb);
  assert.equal(anonGet.status, 200);

  const publishAudit = obsSqlite
    .prepare("SELECT detail_json FROM field_notebook_audit WHERE entry_id = ? AND action = 'publish' ORDER BY rowid DESC LIMIT 1")
    .get(entryId) as { detail_json: string };
  assert.equal(JSON.parse(publishAudit.detail_json).approvedByOrganizerOrAdmin, true);

  const guideOwnCreate = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "案内人の野帳",
      bodyText: "水辺で観察",
    }),
    guideOk,
    obsDb,
    coreDb
  );
  assert.equal(guideOwnCreate.status, 201);
  const guideEntryId = (await guideOwnCreate.json() as { entry: { entryId: string } }).entry.entryId;

  const guideOwnPublic = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${guideEntryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    guideOk,
    obsDb,
    guideEntryId,
    coreDb
  );
  assert.equal(guideOwnPublic.status, 200);

  const invitedGuideCreate = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "未承諾案内人の野帳",
      bodyText: "メモ",
    }),
    guideInvited,
    obsDb,
    coreDb
  );
  assert.equal(invitedGuideCreate.status, 403);

  const createForAdminApprove = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "管理者承認テスト野帳",
      bodyText: "観察記録",
    }),
    participant,
    obsDb,
    coreDb
  );
  const adminTargetId = (await createForAdminApprove.json() as { entry: { entryId: string } }).entry.entryId;
  const adminApprove = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${adminTargetId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    admin,
    obsDb,
    adminTargetId,
    coreDb
  );
  assert.equal(adminApprove.status, 200);
});

test("editing species to withhold or coarse automatically downgrades visibility and records safety_downgrade audit", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const organizer = userSession("organizer", "やまき");

  const createEventNb = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      placeId: "place_park_1",
      observedDate: "2026-05-10",
      notebookTitle: "公開中イベント野帳",
      speciesList: ["シジュウカラ"],
    }),
    organizer,
    obsDb,
    coreDb
  );
  const eventEntryId = (await createEventNb.json() as { entry: { entryId: string } }).entry.entryId;

  const pubRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${eventEntryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    eventEntryId,
    coreDb
  );
  assert.equal(pubRes.status, 200);

  const editRes = await handleFieldNotebookUpdate(
    jsonRequest(`/api/v1/notebooks/${eventEntryId}`, "PATCH", {
      speciesList: ["シジュウカラ", "オオタカ"],
    }),
    organizer,
    obsDb,
    eventEntryId,
    coreDb
  );
  assert.equal(editRes.status, 200);
  const edited = await editRes.json() as {
    safetyDowngraded: boolean;
    entry: { visibilityScope: string; safetyGateStatus: string; sensitiveSpeciesTier: string; placeId: string };
  };
  assert.equal(edited.safetyDowngraded, true);
  assert.equal(edited.entry.visibilityScope, "event_participants");
  assert.equal(edited.entry.safetyGateStatus, "restrict_event_only");
  assert.equal(edited.entry.sensitiveSpeciesTier, "coarse");
  assert.equal(edited.entry.placeId, "place_park_1");

  const anonAfterDowngrade = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${eventEntryId}`), null, obsDb, eventEntryId, coreDb);
  assert.equal(anonAfterDowngrade.status, 404);

  const downgradeAudit = obsSqlite
    .prepare("SELECT action, detail_json FROM field_notebook_audit WHERE entry_id = ? AND action = 'safety_downgrade'")
    .get(eventEntryId) as { action: string; detail_json: string } | undefined;
  assert.equal(downgradeAudit?.action, "safety_downgrade");
  const detail = JSON.parse(downgradeAudit!.detail_json);
  assert.equal(detail.fromVisibility, "public");
  assert.equal(detail.toVisibility, "event_participants");

  const createPersonalNb = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      placeId: "place_park_1",
      observedDate: "2026-05-10",
      notebookTitle: "個人野帳",
      speciesList: ["シジュウカラ"],
    }),
    organizer,
    obsDb,
    coreDb
  );
  const personalEntryId = (await createPersonalNb.json() as { entry: { entryId: string } }).entry.entryId;
  const pubPersonal = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${personalEntryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    personalEntryId,
    coreDb
  );
  assert.equal(pubPersonal.status, 200);

  const editPersonal = await handleFieldNotebookUpdate(
    jsonRequest(`/api/v1/notebooks/${personalEntryId}`, "PATCH", {
      speciesList: ["クマタカ"],
    }),
    organizer,
    obsDb,
    personalEntryId,
    coreDb
  );
  assert.equal(editPersonal.status, 200);
  const editedPersonal = await editPersonal.json() as { safetyDowngraded: boolean; entry: { visibilityScope: string; placeId: string } };
  assert.equal(editedPersonal.safetyDowngraded, true);
  assert.equal(editedPersonal.entry.visibilityScope, "private");
  assert.equal(editedPersonal.entry.placeId, "place_park_1");

  const personalAudit = obsSqlite
    .prepare("SELECT action FROM field_notebook_audit WHERE entry_id = ? AND action = 'safety_downgrade'")
    .get(personalEntryId) as { action: string } | undefined;
  assert.equal(personalAudit?.action, "safety_downgrade");
});

test("withdraw immediately hides notebook from all read routes", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const organizer = userSession("organizer", "やまき");
  const participant = userSession("participant", "さとう");
  const admin = userSession("admin1", "かんり", { roleName: "admin" });

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "取り下げ対象野帳",
      speciesList: ["シジュウカラ"],
    }),
    organizer,
    obsDb,
    coreDb
  );
  const entryId = (await createRes.json() as { entry: { entryId: string } }).entry.entryId;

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

  assert.equal((await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb)).status, 200);

  const withdrawRes = await handleFieldNotebookWithdraw(
    jsonRequest(`/api/v1/notebooks/${entryId}/withdraw`, "POST"),
    organizer,
    obsDb,
    entryId
  );
  assert.equal(withdrawRes.status, 200);

  assert.equal((await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb)).status, 404);
  assert.equal((await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), participant, obsDb, entryId, coreDb)).status, 404);
  assert.equal((await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), organizer, obsDb, entryId, coreDb)).status, 404);
  assert.equal((await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), admin, obsDb, entryId, coreDb)).status, 404);

  const mineRes = await handleFieldNotebooksMineList(getRequest("/api/v1/notebooks/mine"), organizer, obsDb, coreDb);
  const mineBody = await mineRes.json() as { count: number; entries: Array<{ entryId: string }> };
  assert.equal(mineBody.count, 0);
  assert.equal(mineBody.entries.some((e) => e.entryId === entryId), false);

  const eventAnonRes = await handleEventFieldNotebooksList(getRequest("/api/v1/events/ev1/notebooks"), null, obsDb, "ev1", coreDb);
  const eventAnonBody = await eventAnonRes.json() as { count: number; entries: Array<{ entryId: string }> };
  assert.equal(eventAnonBody.count, 0);

  const eventOrgRes = await handleEventFieldNotebooksList(getRequest("/api/v1/events/ev1/notebooks"), organizer, obsDb, "ev1", coreDb);
  const eventOrgBody = await eventOrgRes.json() as { count: number; entries: Array<{ entryId: string }> };
  assert.equal(eventOrgBody.count, 0);

  const auditRow = obsSqlite
    .prepare("SELECT action FROM field_notebook_audit WHERE entry_id = ? AND action = 'withdraw'")
    .get(entryId) as { action: string } | undefined;
  assert.equal(auditRow?.action, "withdraw");
});

test("unverified public-consented page blocks public publish while private page allows text publish", async (t) => {
  const { obsDb, coreDb, obsSqlite } = setup(t);
  const organizer = userSession("organizer", "やまき");

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev1",
      observedDate: "2026-05-10",
      notebookTitle: "画像ゲート確認野帳",
      bodyText: "メモあり",
    }),
    organizer,
    obsDb,
    coreDb
  );
  const entryId = (await createRes.json() as { entry: { entryId: string } }).entry.entryId;

  obsSqlite
    .prepare(
      `INSERT INTO field_notebook_pages (
         page_asset_id, entry_id, page_order, original_object_key, mime, bytes, sha256,
         exif_scrub_state, image_privacy_status, public_display_consent
       ) VALUES ('pg1', ?, 0, 'notebooks/private/x/pg1.jpg', 'image/jpeg', 1234, 'abc', 'scrubbed', 'pending', 0)`
    )
    .run(entryId);

  const clearTextWithPage = await handleFieldNotebookUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}`, "PATCH", { bodyText: "", speciesList: [] }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(clearTextWithPage.status, 200);

  const pubPrivateImage = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubPrivateImage.status, 200);

  obsSqlite
    .prepare("UPDATE field_notebook_pages SET public_display_consent = 1 WHERE page_asset_id = 'pg1'")
    .run();

  const pubUnverifiedPublicImage = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubUnverifiedPublicImage.status, 409);
  assert.equal((await pubUnverifiedPublicImage.json() as { error: string }).error, "image_privacy_verification_required");
});

test("public profile visibility shows the display name for an entry with empty recorder_label", async (t) => {
  const { obsDb, coreDb, coreSqlite, obsSqlite } = setup(t);
  coreSqlite
    .prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('public_user', '公開ユーザー')")
    .run();
  obsSqlite
    .prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('public_user', 1)")
    .run();

  const entryId = await createNotebookAs(obsDb, coreDb, "public_user");
  await publishNotebookPublic(obsDb, coreDb, "public_user", entryId);

  const res = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb);
  assert.equal(res.status, 200);
  const entry = (await res.json() as { entry: { recorderLabel: string; provenanceLine: string } }).entry;
  assert.equal(entry.recorderLabel, "公開ユーザー");
  assert.equal(entry.provenanceLine, "2026年5月10日「公開範囲テスト野帳」（記録：公開ユーザー）より");
});

test("private profile visibility hides the display name for an entry with empty recorder_label", async (t) => {
  const { obsDb, coreDb, coreSqlite, obsSqlite } = setup(t);
  coreSqlite
    .prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('private_user', '非公開ユーザー')")
    .run();
  obsSqlite
    .prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('private_user', 0)")
    .run();

  const entryId = await createNotebookAs(obsDb, coreDb, "private_user");
  await publishNotebookPublic(obsDb, coreDb, "private_user", entryId);

  const res = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb);
  assert.equal(res.status, 200);
  const entry = (await res.json() as { entry: { recorderLabel: string; provenanceLine: string } }).entry;
  assert.equal(entry.recorderLabel, "");
  assert.equal(entry.provenanceLine, "2026年5月10日「公開範囲テスト野帳」より");
});

test("missing profile visibility row hides the display name for an entry with empty recorder_label", async (t) => {
  const { obsDb, coreDb, coreSqlite } = setup(t);
  coreSqlite
    .prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('hidden_user', '未設定ユーザー')")
    .run();

  const entryId = await createNotebookAs(obsDb, coreDb, "hidden_user");
  await publishNotebookPublic(obsDb, coreDb, "hidden_user", entryId);

  const res = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb);
  assert.equal(res.status, 200);
  const entry = (await res.json() as { entry: { recorderLabel: string; provenanceLine: string } }).entry;
  assert.equal(entry.recorderLabel, "");
  assert.equal(entry.provenanceLine, "2026年5月10日「公開範囲テスト野帳」より");
});

test("entry recorder_label is shown regardless of profile visibility", async (t) => {
  const { obsDb, coreDb, coreSqlite, obsSqlite } = setup(t);
  coreSqlite
    .prepare("INSERT INTO user_profiles (user_id, display_name) VALUES ('private_label_user', '非公開ラベル')")
    .run();
  obsSqlite
    .prepare("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('private_label_user', 0)")
    .run();

  const entryId = await createNotebookAs(obsDb, coreDb, "private_label_user", { recorderLabel: "現地ラベル" });
  await publishNotebookPublic(obsDb, coreDb, "private_label_user", entryId);

  const res = await handleFieldNotebookGet(getRequest(`/api/v1/notebooks/${entryId}`), null, obsDb, entryId, coreDb);
  assert.equal(res.status, 200);
  const entry = (await res.json() as { entry: { recorderLabel: string; provenanceLine: string } }).entry;
  assert.equal(entry.recorderLabel, "現地ラベル");
  assert.equal(entry.provenanceLine, "2026年5月10日「公開範囲テスト野帳」（記録：現地ラベル）より");
});
