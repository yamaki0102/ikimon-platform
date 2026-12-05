import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  handleFieldNotebookCreate,
  handleFieldNotebookGet,
  handleFieldNotebookPageRemove,
  handleFieldNotebookUpdate,
  handleFieldNotebooksImportRevert,
  handleFieldNotebookObservationLinkCreate,
  handleFieldNotebookObservationLinkRemove,
  handleFieldNotebookObservationLinksList,
  handleFieldNotebookPublicationUpdate,
  handleFieldNotebooksImport,
  handleFieldNotebooksMineList,
  handlePlaceFieldNotebooksList,
  listPublicFieldNotebooksForPlace,
  type NotebookSessionLike,
} from "./fieldNotebooks";
import { renderPlaceFieldNotebookTimelineHtml } from "./fieldNotebookPages";
import { listPublishedPaperArchivesForPlace, renderPaperArchiveTimelineHtml, PAPER_ARCHIVE_PAGES_CREATE_SQL } from "./paperArchiveIngest";
import { loadPlaceAnnualReportData, renderPlaceAnnualReportHtml } from "./placeAnnualReportBundle";
import { loadUserLibraryV2Data } from "./zukanLibraryV2";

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

function jsonRequest(path: string, method: string, body?: unknown): Request {
  return new Request(`https://zukan.earth${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "https://zukan.earth" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function getRequest(path: string): Request {
  return new Request(`https://zukan.earth${path}`, { method: "GET" });
}

function userSession(userId: string, extra: Partial<NonNullable<NotebookSessionLike>> = {}): NonNullable<NotebookSessionLike> {
  return { userId, displayName: userId, banned: false, roleName: "member", rankLabel: null, ...extra };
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
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT, note TEXT,
      exact_lat REAL, exact_lng REAL, public_area_label TEXT, visibility TEXT, emergency_hidden INTEGER
    );
    CREATE TABLE asset_ledger (
      observation_id TEXT, mime TEXT, duration_ms INTEGER, public_derivative_key TEXT,
      processing_state TEXT, uploaded_at TEXT, asset_id TEXT
    );
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT);
    CREATE TABLE civic_observation_contexts (visit_id TEXT, field_id TEXT);
    CREATE TABLE field_managers (field_id TEXT, user_id TEXT, role TEXT, expires_at TEXT);
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', organizer_user_id TEXT NOT NULL,
      field_id TEXT, started_at TEXT NOT NULL, ended_at TEXT
    );
    CREATE TABLE observation_event_participants (
      participant_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT,
      display_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'registered', checked_in_at TEXT
    );
    CREATE TABLE gbif_sensitive_list_versions (
      list_version TEXT PRIMARY KEY, source_note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
      activated_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL,
      PRIMARY KEY (list_version, name_key));
    INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v-test', 'active');
    INSERT INTO gbif_sensitive_taxa VALUES ('v-test', 'クマタカ', 'withhold');
    INSERT INTO places VALUES ('place_park', '里山の公園', 'published');
    INSERT INTO places VALUES ('place_hidden', '非公開の庭', 'draft');
    INSERT INTO places VALUES ('place_other', 'となりの池', 'published');
    INSERT INTO field_managers VALUES ('place_other', 'steward', 'steward', NULL);
    INSERT INTO observation_event_sessions VALUES ('ev1', '春の観察会', 'organizer', 'place_park', '2026-05-10T01:00:00Z', '2026-05-10T04:00:00Z');
    INSERT INTO observation_event_participants VALUES ('pp1', 'ev1', 'participant', 'さとう', 'checked_in', NULL);
  `);
  obsSqlite.exec(readMigration("observations/0107_event_hosts.sql"));
  obsSqlite.exec(readMigration("observations/0109_field_notebook_records.sql"));
  obsSqlite.exec(`INSERT INTO observation_event_hosts (host_id, session_id, user_id, host_role, consent_status, added_by_user_id)
    VALUES ('h_guide', 'ev1', 'guide_ok', 'guide', 'accepted', 'organizer')`);
  coreSqlite.exec("CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL);");
  coreSqlite.exec(PAPER_ARCHIVE_PAGES_CREATE_SQL);

  const obsDb = d1(obsSqlite);
  const coreDb = d1(coreSqlite) as unknown as Env["CORE_DB"];
  const env = { OBS_DB: obsDb, CORE_DB: coreDb } as Env;

  const create = async (userId: string, body: Record<string, unknown>) => {
    const res = await handleFieldNotebookCreate(jsonRequest("/api/v1/notebooks", "POST", body), userSession(userId), obsDb, coreDb);
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    return ((await res.json()) as { entry: { entryId: string } }).entry.entryId;
  };
  const setState = (entryId: string, state: string, scope: string, gate = "pass") => {
    obsSqlite
      .prepare(
        `UPDATE field_notebook_entries
            SET publication_state = ?, visibility_scope = ?, safety_gate_status = ?,
                published_at = CASE WHEN ? = 'published' THEN CURRENT_TIMESTAMP ELSE NULL END,
                withdrawn_at = CASE WHEN ? = 'withdrawn' THEN CURRENT_TIMESTAMP ELSE NULL END
          WHERE entry_id = ?`
      )
      .run(state, scope, gate, state, state, entryId);
  };
  return { obsSqlite, coreSqlite, obsDb, coreDb, env, create, setState };
}

test("library: notebook-only day becomes a notebook visit, drafts stay with the owner, others never mix", async (t) => {
  const { obsSqlite, env, create } = setup(t);
  obsSqlite.exec(`
    INSERT INTO observations VALUES ('obs1', 'member', '2026-05-12T01:00:00Z', NULL, '散歩', NULL, NULL, '里山', 'private', 0);
    INSERT INTO civic_observation_contexts VALUES ('obs1', 'place_park');
  `);
  const onlyId = await create("member", {
    observedDate: "2026-05-03",
    notebookTitle: "春の野帳",
    placeId: "place_park",
    placeNameSnapshot: "里山の公園",
    speciesList: ["メジロ"],
  });
  const sameDayId = await create("member", {
    observedDate: "2026-05-12",
    notebookTitle: "散歩メモ",
    placeId: "place_park",
    bodyText: "池のまわりを歩いた",
  });
  const otherId = await create("stranger", { observedDate: "2026-05-03", notebookTitle: "他人の野帳", bodyText: "x" });

  const { visits } = await loadUserLibraryV2Data(env, "member");
  assert.equal(visits.length, 2);
  const nbVisit = visits.find((v) => v.notebookOnly);
  assert.ok(nbVisit);
  assert.equal(nbVisit.visitKey, `2026-05-03__nbk_${onlyId}`);
  assert.equal(nbVisit.dateDay, "2026-05-03");
  assert.equal(nbVisit.placeId, "place_park");
  assert.deepEqual(nbVisit.observationIds, []);
  assert.equal(nbVisit.notebooks?.[0]?.entryId, onlyId);
  assert.equal(nbVisit.notebooks?.[0]?.isDraft, true);
  assert.equal(nbVisit.notebooks?.[0]?.provenanceLine, "2026年5月3日「春の野帳」より");

  const obsVisit = visits.find((v) => v.observationIds.includes("obs1"));
  assert.ok(obsVisit);
  assert.equal(obsVisit.notebookOnly, undefined);
  assert.deepEqual(obsVisit.notebooks?.map((n) => n.entryId), [sameDayId]);

  const allIds = visits.flatMap((v) => v.notebooks ?? []).map((n) => n.entryId);
  assert.ok(!allIds.includes(otherId));

  const stranger = await loadUserLibraryV2Data(env, "stranger");
  const strangerIds = stranger.visits.flatMap((v) => v.notebooks ?? []).map((n) => n.entryId);
  assert.deepEqual(strangerIds, [otherId]);
  assert.ok(!strangerIds.includes(onlyId));

  const mine = await handleFieldNotebooksMineList(getRequest("/api/v1/notebooks/mine"), userSession("member"), env.OBS_DB);
  const mineIds = ((await mine.json()) as { entries: Array<{ entryId: string }> }).entries.map((e) => e.entryId).sort();
  assert.deepEqual(mineIds, [onlyId, sameDayId].sort());

  obsSqlite.prepare("UPDATE field_notebook_entries SET publication_state = 'withdrawn', withdrawn_at = CURRENT_TIMESTAMP WHERE entry_id = ?").run(onlyId);
  const after = await loadUserLibraryV2Data(env, "member");
  assert.equal(after.visits.length, 1);
  assert.equal(after.visits.some((v) => v.notebookOnly), false);

  const searched = await loadUserLibraryV2Data(env, "member", "池のまわり");
  assert.deepEqual(searched.visits.map((v) => v.observationIds), [["obs1"]]);
});

test("library: event and month-precision notebooks follow the visit merge order", async (t) => {
  const { obsSqlite, env, create } = setup(t);
  obsSqlite.exec("UPDATE observation_event_participants SET checked_in_at = '2026-05-10T01:10:00Z'");
  const eventEntry = await create("participant", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "観察会の野帳", bodyText: "a" });
  const monthEntry = await create("participant", {
    observedDate: "2026-05",
    datePrecision: "month",
    notebookTitle: "五月のまとめ",
    bodyText: "b",
  });
  const { visits } = await loadUserLibraryV2Data(env, "participant");
  const eventVisit = visits.find((v) => v.eventParticipation?.sessionId === "ev1");
  assert.ok(eventVisit);
  assert.deepEqual(eventVisit.notebooks?.map((n) => n.entryId), [eventEntry]);
  const monthVisit = visits.find((v) => v.visitKey === `2026-05-01__nbk_${monthEntry}`);
  assert.ok(monthVisit);
  assert.equal(monthVisit.dateLabel, "2026年5月");
});

test("place timeline: only public, gate-passed notebooks on public places reach the API, page and annual report", async (t) => {
  const { env, obsDb, coreDb, create, setState } = setup(t);
  const publicId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "公開の野帳", speciesList: ["メジロ"] });
  const publishRes = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${publicId}/publication`, "PATCH", { publicationState: "published", visibilityScope: "public" }),
    userSession("organizer"),
    obsDb,
    publicId
  );
  assert.equal(publishRes.status, 200);
  const privateId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "自分用", bodyText: "a" });
  setState(privateId, "published", "private");
  const participantsId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "参加者だけ", bodyText: "a" });
  setState(participantsId, "published", "event_participants", "restrict_event_only");
  const heldId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "保留", bodyText: "a" });
  setState(heldId, "published", "public", "hold");
  const draftId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "下書き", bodyText: "a" });
  const withdrawnId = await create("organizer", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "取下げ", bodyText: "a" });
  setState(withdrawnId, "withdrawn", "private");
  const hiddenPlaceId = await create("member", { placeId: "place_hidden", observedDate: "2026-05-10", notebookTitle: "非公開場所", bodyText: "a" });
  setState(hiddenPlaceId, "published", "public");

  const listed = await listPublicFieldNotebooksForPlace(obsDb, "place_park", { coreDb });
  assert.deepEqual(listed.map((e) => e.entryId), [publicId]);
  assert.deepEqual(await listPublicFieldNotebooksForPlace(obsDb, "place_hidden"), []);

  const api = await handlePlaceFieldNotebooksList(getRequest("/api/v1/places/place_park/notebooks"), obsDb, "place_park", coreDb);
  assert.equal(api.status, 200);
  const body = (await api.json()) as { count: number; speciesCount: number; years: unknown; entries: Array<Record<string, unknown>> };
  assert.equal(body.count, 1);
  assert.equal(body.speciesCount, 1);
  assert.deepEqual(body.years, [{ year: 2026, count: 1 }]);
  assert.equal(body.entries[0]?.entryId, publicId);
  assert.equal(body.entries[0]?.provenanceLine, "2026年5月10日「公開の野帳」より");
  assert.equal("ownerUserId" in body.entries[0]!, false);
  assert.equal("rawOcrText" in body.entries[0]!, false);

  const html = renderPlaceFieldNotebookTimelineHtml(listed, "ja");
  assert.match(html, new RegExp(`data-place-notebook-entry="${publicId}"`));
  for (const hidden of [privateId, participantsId, heldId, draftId, withdrawnId]) {
    assert.doesNotMatch(html, new RegExp(hidden));
  }
  assert.equal(renderPlaceFieldNotebookTimelineHtml([], "ja"), "");

  const report = await loadPlaceAnnualReportData(env, "place_park", 2026);
  assert.deepEqual(report.notebooks?.map((n) => n.entryId), [publicId]);
  assert.equal(report.totals.notebookCount, 1);
  assert.match(renderPlaceAnnualReportHtml(report), /「公開の野帳」より/);
});

test("annual report paper archives now match the place page face_redacted rule", async (t) => {
  const { env, coreSqlite } = setup(t);
  const insert = coreSqlite.prepare(
    `INSERT INTO paper_archive_pages (page_id, place_id, place_name, observed_year, observed_date, source_image_url,
       species_json, face_redacted, publish_status, created_at)
     VALUES (?, 'place_park', '里山の公園', ?, ?, '/archive/x.webp', '["カワセミ"]', ?, ?, 0)`
  );
  insert.run("pap_ok", 1985, "1985-05-12", 1, "published");
  insert.run("pap_unredacted", 1990, "1990-06-01", 0, "published");
  insert.run("pap_draft", 1995, "1995-06-01", 1, "draft");

  const placePages = await listPublishedPaperArchivesForPlace(env, "place_park");
  assert.deepEqual(placePages.map((p) => p.page_id), ["pap_ok"]);
  const placeHtml = renderPaperArchiveTimelineHtml(placePages);
  assert.match(placeHtml, /data-paper-page="pap_ok"/);
  assert.doesNotMatch(placeHtml, /pap_unredacted|pap_draft/);

  const report = await loadPlaceAnnualReportData(env, "place_park", 2026);
  assert.deepEqual(report.archives.map((a) => a.pageId), placePages.map((p) => p.page_id));
  assert.equal(report.totals.archiveCount, 1);
  assert.doesNotMatch(renderPlaceAnnualReportHtml(report), /1990年/);
});

test("import: all entries succeed as drafts", async (t) => {
  const { obsSqlite, obsDb, coreDb } = setup(t);
  const res = await handleFieldNotebooksImport(
    jsonRequest("/api/v1/notebooks/import", "POST", {
      entries: [
        { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "記録簿 p1", speciesList: ["メジロ"] },
        { observedDate: "1998", datePrecision: "year", notebookTitle: "昔の野帳", bodyText: "古い記録" },
      ],
    }),
    userSession("organizer"),
    obsDb,
    coreDb
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { summary: { total: number; created: number; failed: number }; results: Array<{ ok: boolean; entryId?: string }> };
  assert.deepEqual(body.summary, { total: 2, created: 2, failed: 0 });
  const rows = obsSqlite
    .prepare("SELECT publication_state, visibility_scope, intake_channel FROM field_notebook_entries ORDER BY observed_date")
    .all() as Array<{ publication_state: string; visibility_scope: string; intake_channel: string }>;
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.publication_state, "draft");
    assert.equal(row.visibility_scope, "private");
    assert.equal(row.intake_channel, "json_api");
  }
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_audit WHERE action = 'create'").get() as { n: number }).n, 2);
});

test("import: partial failures carry per-entry reasons and do not undo created entries", async (t) => {
  const { obsSqlite, obsDb, coreDb } = setup(t);
  const res = await handleFieldNotebooksImport(
    jsonRequest("/api/v1/notebooks/import", "POST", {
      entries: [
        { observedDate: "2026-05-01", notebookTitle: "良い記録", bodyText: "ok" },
        { observedDate: "2026-13-01", notebookTitle: "日付不正", bodyText: "x" },
        { observedDate: "2026-05-02", bodyText: "題なし" },
        "not-an-object",
        { observedDate: "2026-05-03", notebookTitle: "連絡先あり", bodyText: "連絡は 090-1234-5678 まで" },
        { observedDate: "2026-05-04", notebookTitle: "希少種", speciesList: ["クマタカ"] },
      ],
    }),
    userSession("member"),
    obsDb,
    coreDb
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    summary: { total: number; created: number; failed: number };
    results: Array<{ index: number; ok: boolean; status: number; error?: string; entry?: { piiCheckStatus: string; safetyGateStatus: string } }>;
  };
  assert.deepEqual(body.summary, { total: 6, created: 3, failed: 3 });
  assert.deepEqual(
    body.results.map((r) => [r.index, r.ok, r.error ?? null]),
    [
      [0, true, null],
      [1, false, "invalid_observed_date"],
      [2, false, "notebook_title_required"],
      [3, false, "invalid_entry"],
      [4, true, null],
      [5, true, null],
    ]
  );
  assert.equal(body.results[4]?.entry?.piiCheckStatus, "flagged");
  assert.equal(body.results[5]?.entry?.safetyGateStatus, "hold");
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_entries").get() as { n: number }).n, 3);

  const tooMany = await handleFieldNotebooksImport(
    jsonRequest("/api/v1/notebooks/import", "POST", { entries: Array.from({ length: 51 }, () => ({})) }),
    userSession("member"),
    obsDb
  );
  assert.equal(tooMany.status, 400);
  assert.equal((await handleFieldNotebooksImport(jsonRequest("/api/v1/notebooks/import", "POST", { entries: [] }), null, obsDb)).status, 401);
});

test("import: rejects links to events and places outside the caller's scope", async (t) => {
  const { obsSqlite, obsDb } = setup(t);
  const run = async (userId: string, entries: unknown[], extra: Partial<NonNullable<NotebookSessionLike>> = {}) => {
    const res = await handleFieldNotebooksImport(jsonRequest("/api/v1/notebooks/import", "POST", { entries }), userSession(userId, extra), obsDb);
    assert.equal(res.status, 200);
    return ((await res.json()) as { results: Array<{ ok: boolean; status: number; error?: string }> }).results;
  };
  const stranger = await run("stranger", [
    { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" },
    { placeId: "place_other", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" },
    { observedDate: "2026-05-10", notebookTitle: "自分の野帳", bodyText: "x" },
  ]);
  assert.deepEqual(stranger.map((r) => [r.ok, r.status, r.error ?? null]), [
    [false, 403, "forbidden_event_scope"],
    [false, 403, "forbidden_place_scope"],
    [true, 201, null],
  ]);
  const participant = await run("participant", [{ eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" }]);
  assert.deepEqual(participant.map((r) => r.error), ["forbidden_event_scope"]);
  const organizer = await run("organizer", [
    { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" },
    { eventSessionId: "ev1", placeId: "place_other", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" },
  ]);
  assert.deepEqual(organizer.map((r) => r.error ?? null), [null, "forbidden_place_scope"]);
  const steward = await run("steward", [{ placeId: "place_other", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" }]);
  assert.deepEqual(steward.map((r) => r.ok), [true]);
  const admin = await run("admin", [{ placeId: "place_other", eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "x", bodyText: "x" }], { roleName: "admin" });
  assert.deepEqual(admin.map((r) => r.ok), [true]);
  assert.equal(
    (obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_entries WHERE owner_user_id = 'stranger'").get() as { n: number }).n,
    1
  );
});

type RevertBody = {
  summary: { total: number; withdrawn: number; alreadyWithdrawn: number; keptModified: number };
  results: Array<{ entryId: string; outcome: string }>;
};

async function importEntries(obsDb: Db, userId: string, titles: string[]) {
  const res = await handleFieldNotebooksImport(
    jsonRequest("/api/v1/notebooks/import", "POST", {
      entries: titles.map((notebookTitle) => ({ observedDate: "2026-05-10", notebookTitle, bodyText: "本文" })),
    }),
    userSession(userId),
    obsDb
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { importBatchId: string; results: Array<{ entryId: string }> };
  return { importBatchId: body.importBatchId, entryIds: body.results.map((r) => r.entryId) };
}

function revertImport(obsDb: Db, session: NotebookSessionLike, importBatchId: string) {
  return handleFieldNotebooksImportRevert(
    jsonRequest(`/api/v1/notebooks/import/${importBatchId}/revert`, "POST"),
    session,
    obsDb,
    importBatchId
  );
}

async function readStatus(obsDb: Db, userId: string, entryId: string) {
  const base = `/api/v1/notebooks/${entryId}`;
  const entry = await handleFieldNotebookGet(getRequest(base), userSession(userId), obsDb, entryId);
  const links = await handleFieldNotebookObservationLinksList(getRequest(`${base}/observation-links`), userSession(userId), obsDb, entryId);
  return [entry.status, links.status];
}

test("import revert: the importer takes back one batch at once and other notebooks stay", async (t) => {
  const { obsSqlite, obsDb, create } = setup(t);
  const manualId = await create("member", { observedDate: "2026-05-10", notebookTitle: "手入力", bodyText: "a" });
  const first = await importEntries(obsDb, "member", ["一括1", "一括2"]);
  const second = await importEntries(obsDb, "member", ["別の回"]);
  assert.notEqual(first.importBatchId, second.importBatchId);

  const res = await revertImport(obsDb, userSession("member"), first.importBatchId);
  assert.equal(res.status, 200);
  const body = (await res.json()) as RevertBody;
  assert.deepEqual(body.summary, { total: 2, withdrawn: 2, alreadyWithdrawn: 0, keptModified: 0 });
  assert.deepEqual(body.results.map((r) => r.entryId).sort(), [...first.entryIds].sort());
  for (const entryId of first.entryIds) assert.deepEqual(await readStatus(obsDb, "member", entryId), [404, 404]);
  for (const entryId of [manualId, ...second.entryIds]) assert.deepEqual(await readStatus(obsDb, "member", entryId), [200, 200]);
  const mine = await handleFieldNotebooksMineList(getRequest("/api/v1/notebooks/mine"), userSession("member"), obsDb);
  assert.deepEqual(
    ((await mine.json()) as { entries: Array<{ entryId: string }> }).entries.map((e) => e.entryId).sort(),
    [manualId, ...second.entryIds].sort()
  );

  const countAudits = () => (obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_audit").get() as { n: number }).n;
  const auditsBefore = countAudits();
  const again = await revertImport(obsDb, userSession("member"), first.importBatchId);
  assert.equal(again.status, 200);
  assert.deepEqual(((await again.json()) as RevertBody).summary, { total: 2, withdrawn: 0, alreadyWithdrawn: 2, keptModified: 0 });
  assert.equal(countAudits(), auditsBefore);
});

test("import revert: nobody else can take back a batch and unknown batches are 404", async (t) => {
  const { obsDb } = setup(t);
  const batch = await importEntries(obsDb, "member", ["一括"]);
  assert.equal((await revertImport(obsDb, null, batch.importBatchId)).status, 401);
  assert.equal((await revertImport(obsDb, userSession("stranger"), batch.importBatchId)).status, 403);
  assert.equal((await revertImport(obsDb, userSession("admin", { roleName: "admin" }), batch.importBatchId)).status, 403);
  assert.equal((await revertImport(obsDb, userSession("member"), "nbi_missing")).status, 404);
  assert.deepEqual(await readStatus(obsDb, "member", batch.entryIds[0]!), [200, 200]);
});

test("import revert: entries touched after the import are kept and counted", async (t) => {
  const { obsSqlite, obsDb } = setup(t);
  obsSqlite.exec("INSERT INTO observations (observation_id, owner_user_id, observed_at) VALUES ('obs_m', 'member', '2026-05-10T02:00:00Z')");
  const batch = await importEntries(obsDb, "member", ["未編集", "編集", "公開して戻す", "リンク", "リンク解除", "画像", "画像削除"]);
  const [untouched, edited, republished, linked, unlinked, paged, unpaged] = batch.entryIds as [string, string, string, string, string, string, string];
  const session = userSession("member");

  const update = await handleFieldNotebookUpdate(
    jsonRequest(`/api/v1/notebooks/${edited}`, "PATCH", { bodyText: "直した" }),
    session,
    obsDb,
    edited
  );
  assert.equal(update.status, 200);
  for (const state of ["published", "draft"]) {
    const res = await handleFieldNotebookPublicationUpdate(
      jsonRequest(`/api/v1/notebooks/${republished}/publication`, "PATCH", { publicationState: state, visibilityScope: "private" }),
      session,
      obsDb,
      republished
    );
    assert.equal(res.status, 200);
  }
  const linkIds: string[] = [];
  for (const entryId of [linked, unlinked]) {
    const res = await handleFieldNotebookObservationLinkCreate(
      jsonRequest(`/api/v1/notebooks/${entryId}/observation-links`, "POST", { observationId: "obs_m" }),
      session,
      obsDb,
      entryId
    );
    assert.equal(res.status, 201);
    linkIds.push(((await res.json()) as { link: { linkId: string } }).link.linkId);
  }
  const unlink = await handleFieldNotebookObservationLinkRemove(
    jsonRequest(`/api/v1/notebooks/${unlinked}/observation-links/${linkIds[1]}`, "DELETE"),
    session,
    obsDb,
    unlinked,
    linkIds[1]!
  );
  assert.equal(unlink.status, 200);
  for (const [entryId, pageId] of [[paged, "nbp_a"], [unpaged, "nbp_b"]] as const) {
    obsSqlite
      .prepare(
        `INSERT INTO field_notebook_pages (page_asset_id, entry_id, original_object_key, mime, bytes, sha256)
         VALUES (?, ?, 'k', 'image/png', 1, 'h')`
      )
      .run(pageId, entryId);
  }
  const removePage = await handleFieldNotebookPageRemove(
    jsonRequest(`/api/v1/notebooks/${unpaged}/pages/nbp_b`, "DELETE"),
    session,
    obsDb,
    unpaged,
    "nbp_b"
  );
  assert.equal(removePage.status, 200);

  const res = await revertImport(obsDb, session, batch.importBatchId);
  assert.equal(res.status, 200);
  const body = (await res.json()) as RevertBody;
  assert.deepEqual(body.summary, { total: 7, withdrawn: 1, alreadyWithdrawn: 0, keptModified: 6 });
  assert.deepEqual(body.results.filter((r) => r.outcome === "withdrawn").map((r) => r.entryId), [untouched]);
  assert.deepEqual(await readStatus(obsDb, "member", untouched), [404, 404]);
  for (const entryId of [edited, republished, linked, unlinked, paged, unpaged]) {
    assert.deepEqual(await readStatus(obsDb, "member", entryId), [200, 200]);
  }
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_observation_links").get() as { n: number }).n, 1);
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_pages WHERE entry_id = ? AND deleted_at IS NULL").get(paged) as { n: number }).n, 1);
});

test("observation links: only the owner and the event organizer can link and unlink; unlinked rows disappear", async (t) => {
  const { obsSqlite, obsDb, create } = setup(t);
  obsSqlite.exec(`
    INSERT INTO observations (observation_id, owner_user_id, observed_at) VALUES ('obs_p', 'participant', '2026-05-10T02:00:00Z');
    INSERT INTO observations (observation_id, owner_user_id, observed_at) VALUES ('obs_o', 'organizer', '2026-05-10T02:00:00Z');
    INSERT INTO observations (observation_id, owner_user_id, observed_at) VALUES ('obs_x', 'stranger', '2026-05-10T02:00:00Z');
  `);
  const entryId = await create("participant", { eventSessionId: "ev1", observedDate: "2026-05-10", notebookTitle: "観察会", speciesList: ["メジロ"] });
  const base = `/api/v1/notebooks/${entryId}/observation-links`;
  const link = (userId: string | null, body: Record<string, unknown>) =>
    handleFieldNotebookObservationLinkCreate(jsonRequest(base, "POST", body), userId ? userSession(userId) : null, obsDb, entryId);
  const list = async (userId: string) => handleFieldNotebookObservationLinksList(getRequest(base), userSession(userId), obsDb, entryId);

  assert.equal((await link(null, { observationId: "obs_p" })).status, 401);
  assert.equal((await link("stranger", { observationId: "obs_x" })).status, 404);
  assert.equal((await link("guide_ok", { observationId: "obs_p" })).status, 404);

  const ownerLink = await link("participant", { observationId: "obs_p", speciesName: "メジロ" });
  assert.equal(ownerLink.status, 201);
  const ownerLinkId = ((await ownerLink.json()) as { link: { linkId: string; linkKind: string } }).link.linkId;
  assert.equal((await link("participant", { observationId: "obs_p" })).status, 409);
  assert.equal((await link("participant", { observationId: "obs_x" })).status, 403);
  assert.equal((await link("participant", { observationId: "missing" })).status, 404);
  assert.equal((await link("participant", { observationId: "obs_p", linkKind: "bogus" })).status, 400);

  const organizerLink = await link("organizer", { observationId: "obs_o", linkKind: "promoted_observation" });
  assert.equal(organizerLink.status, 201);
  const organizerLinkId = ((await organizerLink.json()) as { link: { linkId: string } }).link.linkId;

  assert.equal((await list("stranger")).status, 404);
  const listed = (await (await list("organizer")).json()) as { links: Array<{ linkId: string }> };
  assert.deepEqual(listed.links.map((l) => l.linkId).sort(), [ownerLinkId, organizerLinkId].sort());

  const publish = await handleFieldNotebookPublicationUpdate(
    jsonRequest(`/api/v1/notebooks/${entryId}/publication`, "PATCH", { publicationState: "published", visibilityScope: "event_participants" }),
    userSession("participant"),
    obsDb,
    entryId
  );
  assert.equal(publish.status, 200);
  const removeAs = (userId: string, linkId: string) =>
    handleFieldNotebookObservationLinkRemove(jsonRequest(`${base}/${linkId}`, "DELETE"), userSession(userId), obsDb, entryId, linkId);
  assert.equal((await removeAs("guide_ok", ownerLinkId)).status, 403);
  assert.equal((await removeAs("stranger", ownerLinkId)).status, 404);
  assert.equal((await removeAs("organizer", ownerLinkId)).status, 200);
  assert.equal((await removeAs("organizer", ownerLinkId)).status, 404);
  assert.equal((await removeAs("participant", organizerLinkId)).status, 200);

  const after = (await (await list("participant")).json()) as { count: number; links: unknown[] };
  assert.equal(after.count, 0);
  assert.equal((obsSqlite.prepare("SELECT COUNT(*) AS n FROM field_notebook_observation_links").get() as { n: number }).n, 0);
  const audits = obsSqlite
    .prepare("SELECT detail_json FROM field_notebook_audit WHERE entry_id = ? AND action = 'edit'")
    .all(entryId) as Array<{ detail_json: string }>;
  assert.deepEqual(
    audits.map((a) => (JSON.parse(a.detail_json) as { operation: string }).operation).sort(),
    ["link_observation", "link_observation", "unlink_observation", "unlink_observation"]
  );
});

test("active Worker routes import, observation links and place notebooks", async () => {
  const { default: worker } = await import("./index");
  const env = { OBS_DB: d1(new DatabaseSync(":memory:")), CORE_DB: d1(new DatabaseSync(":memory:")) } as unknown as Env;
  const call = (path: string, method: string, body?: unknown) =>
    worker.fetch(
      new Request(`https://zukan.earth${path}`, {
        method,
        headers: { origin: "https://zukan.earth", "content-type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} } as never
    );
  assert.equal((await call("/api/v1/notebooks/import", "POST", { entries: [] })).status, 401);
  assert.equal((await call("/api/v1/notebooks/import/nbi_x/revert", "POST")).status, 401);
  assert.equal((await call("/api/v1/notebooks/nbk_x/observation-links", "POST", { observationId: "o" })).status, 401);
  assert.equal((await call("/api/v1/notebooks/nbk_x/observation-links", "GET")).status, 401);
  assert.equal((await call("/api/v1/notebooks/nbk_x/observation-links/nbl_x", "DELETE")).status, 401);
  const place = await call("/api/v1/places/place_park/notebooks", "GET");
  assert.equal(place.status, 200);
  assert.deepEqual(((await place.json()) as { entries: unknown[] }).entries, []);
});
