import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";
import {
  formatNotebookProvenance,
  handleFieldNotebookCreate,
  handleFieldNotebookPublicationUpdate,
  handleFieldNotebookWithdraw,
} from "./fieldNotebooks";
import {
  handleEventFieldNotebooksPage,
  handleFieldNotebookDetailPage,
  handleFieldNotebookNewPage,
  renderPlaceFieldNotebookTimelineHtml,
} from "./fieldNotebookPages";
import { worker } from "./index";
import { handleEventsV2Detail } from "./zukanEventsV2";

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

function assertScriptsParse(html: string, label: string): void {
  for (const m of html.matchAll(/<script\b(?![^>]*\btype=["'](?:speculationrules|application\/json)["'])[^>]*>([\s\S]*?)<\/script>/g)) {
    assert.doesNotThrow(() => new Function(m[1] ?? ""), label);
  }
}

function setup(t: test.TestContext, options: { withSensitiveList?: boolean } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T14:00:00+09:00") });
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
    CREATE TABLE observation_event_live_events (
      live_event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'all', actor_user_id TEXT, actor_guest_token TEXT,
      team_id TEXT, payload_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0, taxon_label TEXT, observed_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, processing_state TEXT, uploaded_at TEXT, mime TEXT, public_derivative_key TEXT);
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0);
  `);
  obsSqlite.exec(readMigration("observations/0107_event_hosts.sql"));
  obsSqlite.exec(readMigration("observations/0108_event_walkin_checkin.sql"));
  obsSqlite.exec(readMigration("observations/0109_field_notebook_records.sql"));

  if (options.withSensitiveList !== false) {
    obsSqlite.exec(`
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
      INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES
        ('v2026-test', 'クマタカ', 'withhold'),
        ('v2026-test', 'オオタカ', 'coarse'),
        ('v2026-test', 'カワセミ', 'fine');
    `);
  }

  coreSqlite.exec(`
    CREATE TABLE auth_users (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, profile_bio TEXT, avatar_object_key TEXT, avatar_sha256 TEXT);
  `);
  coreSqlite.exec(readMigration("core/0030_event_host_profiles_and_qualifications.sql"));

  coreSqlite.exec(`
    INSERT INTO auth_users (user_id, display_name) VALUES
      ('org', 'やまき'),
      ('part', 'さとう'),
      ('part2', 'たかはし'),
      ('outsider', 'そと');
    INSERT INTO user_profiles (user_id, display_name) VALUES
      ('org', 'やまき'),
      ('part', 'さとう'),
      ('part2', 'たかはし'),
      ('outsider', 'そと');
  `);

  obsSqlite.exec(`
    CREATE TABLE IF NOT EXISTS zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
    INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('org', 1);
    INSERT INTO places (place_id, canonical_name) VALUES ('pl1', 'みなと通り');
    INSERT INTO observation_event_sessions (session_id, event_code, title, organizer_user_id, started_at, ended_at, config_json, field_id) VALUES
      ('ev-past', 'c-past', '先月の朝市観察会', 'org', '2026-11-10T09:00:00+09:00', '2026-11-10T11:30:00+09:00', '{}', 'pl1'),
      ('ev-empty', 'c-empty', '野帳なしの観察会', 'org', '2026-11-05T09:00:00+09:00', '2026-11-05T11:00:00+09:00', '{}', 'pl1');
    INSERT INTO observation_event_participants (participant_id, session_id, user_id, display_name, status) VALUES
      ('p1', 'ev-past', 'part', 'さとう', 'registered'),
      ('p2', 'ev-past', 'part2', 'たかはし', 'registered'),
      ('p3', 'ev-empty', 'part', 'さとう', 'registered');
  `);

  const obsDb = d1(obsSqlite);
  const coreDb = d1(coreSqlite) as unknown as Env["CORE_DB"];
  const env = { OBS_DB: obsDb, CORE_DB: coreDb, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "false", EVENTS_V2_ENABLED: "true" } as Env;
  return {
    obsDb,
    coreDb,
    obsSqlite,
    coreSqlite,
    env,
    organizer: userSession("org", "やまき"),
    participant: userSession("part", "さとう"),
    participant2: userSession("part2", "たかはし"),
    outsider: userSession("outsider", "そと"),
  };
}

test("integration: organizer creates and publishes notebook -> past event row -> list -> detail", async (t) => {
  const { obsDb, coreDb, env, organizer, participant } = setup(t);

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev-past",
      observedDate: "2026-11-10",
      notebookTitle: "みなと通り 観察野帳",
      notebookPageRef: "p.12",
      sourceProvenanceText: "当日配布の紙野帳より転記",
      speciesList: ["アオサギ", "ツバメ"],
      bodyText: "河口付近で2羽を確認。",
      weatherNote: "晴れ",
      participantCount: 12,
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { ok: boolean; entry: { entryId: string; provenanceLine: string } };
  assert.equal(created.ok, true);
  const entryId = created.entry.entryId;

  const expectedProvenance = formatNotebookProvenance(
    {
      observedDate: "2026-11-10",
      datePrecision: "day",
      notebookTitle: "みなと通り 観察野帳",
      notebookPageRef: "p.12",
      recorderLabel: "やまき",
      sourceProvenanceText: "当日配布の紙野帳より転記",
    },
    "ja"
  );
  assert.equal(created.entry.provenanceLine, expectedProvenance);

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

  const afterRes = await handleEventsV2Detail("ev-past", "ja", null, obsDb, { coreDb, env });
  assert.equal(afterRes.status, 200);
  const afterHtml = await afterRes.text();
  assert.match(afterHtml, /data-event-notebooks="1"/);
  assert.match(afterHtml, /野帳で残された記録を見る（1件）/);
  assert.match(afterHtml, /href="\/ja\/events\/ev-past\/notebooks"/);
  assert.match(afterHtml, /data-notebook-provenance="1"/);
  assert.ok(afterHtml.includes(expectedProvenance));
  assert.ok(afterHtml.indexOf('data-event-after="1"') < afterHtml.indexOf('data-event-notebooks="1"'));

  const listRes = await handleEventFieldNotebooksPage("ev-past", "ja", null, obsDb, coreDb);
  assert.equal(listRes.status, 200);
  const listHtml = await listRes.text();
  assert.match(listHtml, /data-notebook-view="event-list"/);
  assert.match(listHtml, /data-notebook-provenance="1"/);
  assert.ok(listHtml.includes(expectedProvenance));
  assert.ok(listHtml.includes("アオサギ"));
  assert.ok(listHtml.includes("ツバメ"));
  assert.ok(listHtml.includes("河口付近で2羽を確認。"));
  assert.ok(listHtml.includes(`href="/ja/notebooks/${encodeURIComponent(entryId)}"`));
  assert.doesNotMatch(listHtml, /data-notebook-add-link="1"/);

  const participantListHtml = await (await handleEventFieldNotebooksPage("ev-past", "ja", participant, obsDb, coreDb)).text();
  assert.match(participantListHtml, /data-notebook-add-link="1"[^>]*href="\/ja\/events\/ev-past\/notebooks\/new"/);

  const detailRes = await handleFieldNotebookDetailPage(entryId, "ja", null, obsDb, coreDb);
  assert.equal(detailRes.status, 200);
  const detailHtml = await detailRes.text();
  assert.match(detailHtml, /data-notebook-provenance-card="1"/);
  assert.match(detailHtml, /data-notebook-provenance="1"/);
  assert.ok(detailHtml.includes(expectedProvenance));
  assert.match(detailHtml, /data-notebook-event-link="1"[^>]*href="\/ja\/events\/ev-past\/preview"/);
  assert.match(detailHtml, /data-notebook-place-link="1"[^>]*href="\/ja\/places\/pl1"/);
  assert.ok(detailHtml.includes("みなと通り"));
  assert.ok(detailHtml.includes("アオサギ"));
  assert.ok(detailHtml.includes("河口付近で2羽を確認。"));
  assert.doesNotMatch(detailHtml, /data-notebook-manage="1"/);

  const orgDetailHtml = await (await handleFieldNotebookDetailPage(entryId, "ja", organizer, obsDb, coreDb)).text();
  assert.match(orgDetailHtml, /data-notebook-manage="1"/);
  assertScriptsParse(orgDetailHtml, "organizer detail");

  const workerList = await worker.fetch(new Request("https://zukan.earth/ja/events/ev-past/notebooks"), env);
  assert.equal(workerList.status, 200);
  assert.ok((await workerList.text()).includes(expectedProvenance));

  const workerDetail = await worker.fetch(new Request(`https://zukan.earth/ja/notebooks/${encodeURIComponent(entryId)}`), env);
  assert.equal(workerDetail.status, 200);
  assert.ok((await workerDetail.text()).includes("河口付近で2羽を確認。"));

  const workerHead = await worker.fetch(new Request(`https://zukan.earth/ja/notebooks/${encodeURIComponent(entryId)}`, { method: "HEAD" }), env);
  assert.equal(workerHead.status, 200);
  assert.equal(await workerHead.text(), "");

  const withdrawRes = await handleFieldNotebookWithdraw(
    jsonRequest(`/api/v1/notebooks/${entryId}/withdraw`, "POST"),
    organizer,
    obsDb,
    entryId
  );
  assert.equal(withdrawRes.status, 200);
  assert.equal((await handleFieldNotebookDetailPage(entryId, "ja", null, obsDb, coreDb)).status, 404);
  const afterWithdraw = await (await handleEventsV2Detail("ev-past", "ja", null, obsDb, { coreDb, env })).text();
  assert.doesNotMatch(afterWithdraw, /data-event-notebooks="1"|野帳で残された記録を見る/);
});

test("past event with zero notebooks omits the notebook row", async (t) => {
  const { obsDb, coreDb, env, organizer, participant } = setup(t);

  for (const viewer of [null, participant, organizer]) {
    const html = await (await handleEventsV2Detail("ev-empty", "ja", viewer, obsDb, { coreDb, env })).text();
    assert.doesNotMatch(html, /data-event-notebooks="1"|data-event-notebooks-link="1"|野帳で残された記録を見る/);
  }
});

test("draft and private notebooks are hidden from non-owner/non-organizer list and return 404 on detail", async (t) => {
  const { obsDb, coreDb, env, organizer, participant, participant2, outsider } = setup(t);

  const draftRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev-past",
      observedDate: "2026-11-10",
      notebookTitle: "参加者の下書き野帳",
      speciesList: ["コサギ"],
      bodyText: "まだ整理中",
    }),
    participant,
    obsDb,
    coreDb
  );
  assert.equal(draftRes.status, 201);
  const draftId = ((await draftRes.json()) as { entry: { entryId: string } }).entry.entryId;

  const privRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev-past",
      observedDate: "2026-11-10",
      notebookTitle: "自分だけの非公開野帳",
      speciesList: ["カルガモ"],
      bodyText: "個人控え",
    }),
    participant,
    obsDb,
    coreDb
  );
  assert.equal(privRes.status, 201);
  const privId = ((await privRes.json()) as { entry: { entryId: string } }).entry.entryId;

  const setPriv = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${privId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "private",
    }),
    participant,
    obsDb,
    privId,
    coreDb
  );
  assert.equal(setPriv.status, 200);

  for (const viewer of [null, outsider, participant2]) {
    const afterHtml = await (await handleEventsV2Detail("ev-past", "ja", viewer, obsDb, { coreDb, env })).text();
    assert.doesNotMatch(afterHtml, /data-event-notebooks="1"|参加者の下書き野帳|自分だけの非公開野帳/);

    const listHtml = await (await handleEventFieldNotebooksPage("ev-past", "ja", viewer, obsDb, coreDb)).text();
    assert.doesNotMatch(listHtml, /参加者の下書き野帳|自分だけの非公開野帳/);

    assert.equal((await handleFieldNotebookDetailPage(draftId, "ja", viewer, obsDb, coreDb)).status, 404);
    assert.equal((await handleFieldNotebookDetailPage(privId, "ja", viewer, obsDb, coreDb)).status, 404);
  }

  const ownerList = await (await handleEventFieldNotebooksPage("ev-past", "ja", participant, obsDb, coreDb)).text();
  assert.ok(ownerList.includes("参加者の下書き野帳"));
  assert.ok(ownerList.includes("自分だけの非公開野帳"));
  assert.equal((await handleFieldNotebookDetailPage(draftId, "ja", participant, obsDb, coreDb)).status, 200);
  assert.equal((await handleFieldNotebookDetailPage(privId, "ja", participant, obsDb, coreDb)).status, 200);

  assert.equal((await handleFieldNotebookDetailPage(draftId, "ja", organizer, obsDb, coreDb)).status, 200);
  assert.equal((await handleFieldNotebookDetailPage(privId, "ja", organizer, obsDb, coreDb)).status, 200);
});

test("sensitive species blocked by PR1 safety gate never appear on public screens", async (t) => {
  const { obsDb, coreDb, env, organizer, participant, outsider } = setup(t);

  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev-past",
      observedDate: "2026-11-10",
      notebookTitle: "希少種メモ野帳",
      speciesList: ["クマタカ"],
      bodyText: "尾根で確認",
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const entryId = ((await createRes.json()) as { entry: { entryId: string } }).entry.entryId;

  const blockedPub = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "public",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(blockedPub.status, 409);

  for (const viewer of [null, outsider]) {
    const afterHtml = await (await handleEventsV2Detail("ev-past", "ja", viewer, obsDb, { coreDb, env })).text();
    assert.doesNotMatch(afterHtml, /data-event-notebooks="1"|希少種メモ野帳|クマタカ/);

    const listHtml = await (await handleEventFieldNotebooksPage("ev-past", "ja", viewer, obsDb, coreDb)).text();
    assert.doesNotMatch(listHtml, /希少種メモ野帳|クマタカ/);

    assert.equal((await handleFieldNotebookDetailPage(entryId, "ja", viewer, obsDb, coreDb)).status, 404);
  }

  const eventOnlyPub = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", {
      publicationState: "published",
      visibilityScope: "event_participants",
    }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(eventOnlyPub.status, 200);

  for (const viewer of [null, outsider]) {
    const afterHtml = await (await handleEventsV2Detail("ev-past", "ja", viewer, obsDb, { coreDb, env })).text();
    assert.doesNotMatch(afterHtml, /data-event-notebooks="1"|希少種メモ野帳|クマタカ/);
    const listHtml = await (await handleEventFieldNotebooksPage("ev-past", "ja", viewer, obsDb, coreDb)).text();
    assert.doesNotMatch(listHtml, /希少種メモ野帳|クマタカ/);
    assert.equal((await handleFieldNotebookDetailPage(entryId, "ja", viewer, obsDb, coreDb)).status, 404);
  }

  const partDetail = await handleFieldNotebookDetailPage(entryId, "ja", participant, obsDb, coreDb);
  assert.equal(partDetail.status, 200);
  assert.ok((await partDetail.text()).includes("クマタカ"));
});

test("handleEventsV2Detail works without optional 5th argument", async (t) => {
  const { obsDb } = setup(t);
  const res = await handleEventsV2Detail("ev-past", "ja", null, obsDb);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /先月の朝市観察会/);
  assert.match(html, /data-event-after="1"/);
});

test("notebook input pages handle auth, event scope, scripts, and routing", async (t) => {
  const { obsDb, env, organizer, participant, outsider } = setup(t);

  const anonNew = await handleFieldNotebookNewPage("ev-past", "ja", null, obsDb, new URL("https://zukan.earth/ja/events/ev-past/notebooks/new"));
  assert.equal(anonNew.status, 200);
  const anonHtml = await anonNew.text();
  assert.match(anonHtml, /data-notebook-auth="required"/);
  assert.match(anonHtml, /\/ja\/login\?redirect=/);

  const forbiddenNew = await handleFieldNotebookNewPage("ev-past", "ja", outsider, obsDb, new URL("https://zukan.earth/ja/events/ev-past/notebooks/new"));
  assert.equal(forbiddenNew.status, 403);

  const missingEventNew = await handleFieldNotebookNewPage("no-such-event", "ja", organizer, obsDb, new URL("https://zukan.earth/ja/events/no-such-event/notebooks/new"));
  assert.equal(missingEventNew.status, 404);

  const orgNew = await handleFieldNotebookNewPage("ev-past", "ja", organizer, obsDb, new URL("https://zukan.earth/ja/events/ev-past/notebooks/new"));
  assert.equal(orgNew.status, 200);
  const orgNewHtml = await orgNew.text();
  assert.match(orgNewHtml, /data-notebook-new-form="1"/);
  assert.match(orgNewHtml, /name="eventSessionId" value="ev-past"/);
  assert.match(orgNewHtml, /value="2026-11-10"/);
  assert.match(orgNewHtml, /\/api\/v1\/notebooks/);
  assert.match(orgNewHtml, /published:public/);
  assertScriptsParse(orgNewHtml, "event new form");

  const partNew = await handleFieldNotebookNewPage("ev-past", "ja", participant, obsDb, new URL("https://zukan.earth/ja/events/ev-past/notebooks/new"));
  assert.equal(partNew.status, 200);
  const partNewHtml = await partNew.text();
  assert.doesNotMatch(partNewHtml, /published:public/);
  assert.match(partNewHtml, /published:event_participants/);

  const standaloneNew = await handleFieldNotebookNewPage(null, "en", participant, obsDb, new URL("https://zukan.earth/en/notebooks/new?observedDate=2026-10-01"));
  assert.equal(standaloneNew.status, 200);
  const standaloneHtml = await standaloneNew.text();
  assert.match(standaloneHtml, /value="2026-10-01"/);
  assert.doesNotMatch(standaloneHtml.replace(/<style[\s\S]*?<\/style>/g, ""), /野帳|観察日|記入者|下書き|一般公開/);
  assertScriptsParse(standaloneHtml, "standalone new form en");

  const workerNewEvent = await worker.fetch(new Request("https://zukan.earth/ja/events/ev-past/notebooks/new"), env);
  assert.equal(workerNewEvent.status, 200);
  const workerNewStandalone = await worker.fetch(new Request("https://zukan.earth/ja/notebooks/new"), env);
  assert.equal(workerNewStandalone.status, 200);
});

test("notebook detail shows linked records to viewers and link controls only to managers", async (t) => {
  const { obsDb, coreDb, obsSqlite, organizer } = setup(t);
  const createRes = await handleFieldNotebookCreate(
    jsonRequest("/api/v1/notebooks", "POST", {
      eventSessionId: "ev-past",
      observedDate: "2026-11-10",
      notebookTitle: "リンク確認の野帳",
      speciesList: ["アオサギ"],
      bodyText: "本文",
    }),
    organizer,
    obsDb,
    coreDb
  );
  assert.equal(createRes.status, 201);
  const entryId = ((await createRes.json()) as { entry: { entryId: string } }).entry.entryId;
  obsSqlite.exec(
    `INSERT INTO observations (observation_id, owner_user_id, visibility, emergency_hidden, taxon_label, observed_at) VALUES
       ('obs-link-1', 'org', 'public', 0, 'アオサギ', '2026-11-10T01:00:00Z'),
       ('obs-cand-1', 'org', 'public', 0, 'ツバメ', '2026-11-10T02:00:00Z')`
  );
  obsSqlite.exec(
    `INSERT INTO field_notebook_observation_links (link_id, entry_id, observation_id, link_kind, species_name, created_by_user_id)
     VALUES ('lnk-1', '${entryId}', 'obs-link-1', 'co_recorded_observation', 'アオサギ', 'org')`
  );
  const pubRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", { publicationState: "published", visibilityScope: "public" }),
    organizer,
    obsDb,
    entryId,
    coreDb
  );
  assert.equal(pubRes.status, 200);

  const viewerHtml = await (await handleFieldNotebookDetailPage(entryId, "ja", null, obsDb, coreDb)).text();
  assert.match(viewerHtml, /data-notebook-obs-links="1"/);
  assert.ok(viewerHtml.includes("アオサギ"));
  assert.match(viewerHtml, /一緒に記録した/);
  assert.ok(viewerHtml.includes("/ja/observations/obs-link-1"));
  assert.doesNotMatch(viewerHtml, /data-notebook-obs-link-manage="1"/);

  const managerHtml = await (await handleFieldNotebookDetailPage(entryId, "ja", organizer, obsDb, coreDb)).text();
  assert.match(managerHtml, /data-notebook-obs-link-manage="1"/);
  assert.match(managerHtml, /data-nb-unlink="lnk-1"/);
  assert.match(managerHtml, /結び付けを外しても、記録は消えません/);
  assert.ok(managerHtml.includes("obs-cand-1"));
  assert.ok(!managerHtml.includes('<option value="obs-link-1">'));
  assertScriptsParse(managerHtml, "link manage");
});

test("place notebook timeline groups entries under year headings, keeping the full date on each item", () => {
  const base = {
    ownerUserId: "u1", eventSessionId: null, placeId: "pl1", placeNameSnapshot: "場所",
    observedTimeLabel: "", visitHintKey: null, notebookPageRef: "", sourceRecordedOn: "",
    recorderLabel: "", sourceProvenanceText: "", intakeChannel: "manual_form" as const,
    bodyText: "", weatherNote: "", speciesList: [] as string[], participantCount: null,
    publicationState: "published" as const, visibilityScope: "public" as const,
    publishedAt: null, publishedByUserId: null, withdrawnAt: null,
    piiCheckStatus: "clear" as const, sensitiveSpeciesTier: "none" as const,
    sensitiveSpeciesListVersion: null, sensitiveSpeciesFlag: false,
    safetyGateStatus: "pass" as const, safetyGateReason: null,
    lastCorrectedByUserId: null, lastCorrectedByLabel: "", correctionCount: 0,
    createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  };
  const mk = (entryId: string, observedDate: string, datePrecision: "day" | "month" | "year", notebookTitle: string) => ({
    ...base, entryId, observedDate, datePrecision, observedYear: Number(observedDate.slice(0, 4)),
    notebookTitle, provenanceLine: `${observedDate} の記録`,
  });
  const html = renderPlaceFieldNotebookTimelineHtml([
    mk("e1", "2026-11-02", "day", "秋の野帳"),
    mk("e2", "2026-03-15", "day", "春の野帳"),
    mk("e3", "2025-10-01", "month", "昨年の野帳"),
  ], "ja");
  assert.match(html, /data-notebook-period="2026"/);
  assert.match(html, /data-notebook-period="2025"/);
  assert.ok(html.indexOf('data-notebook-period="2026"') < html.indexOf('data-notebook-period="2025"'));
  assert.match(html, /2026年11月2日 · 秋の野帳/);
  assert.match(html, /2025年10月 · 昨年の野帳/);
  const year2026 = html.slice(html.indexOf('data-notebook-period="2026"'), html.indexOf('data-notebook-period="2025"'));
  assert.ok(year2026.includes("秋の野帳") && year2026.includes("春の野帳"));
  assert.ok(!year2026.includes("昨年の野帳"));
});
