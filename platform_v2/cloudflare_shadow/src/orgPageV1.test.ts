import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { worker } from "./index";
import {
  ORG_PAGE_V1_FLAG,
  loadOrgPageV1Data,
  renderOrgPageV1,
  resolveOrgV1Config,
  type OrgPageDb,
} from "./orgPageV1";

function setupOrgDb(t: test.TestContext): { sqlite: DatabaseSync; db: OrgPageDb } {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY,
      canonical_name TEXT NOT NULL,
      canonical_name_normalized TEXT NOT NULL,
      locality_label TEXT,
      place_kind TEXT NOT NULL DEFAULT 'park',
      public_profile_status TEXT NOT NULL DEFAULT 'published',
      public_summary TEXT,
      prefecture TEXT,
      municipality TEXT,
      superseded_by_place_id TEXT,
      valid_to TEXT
    );
    CREATE TABLE place_relationships (
      relationship_id TEXT PRIMARY KEY,
      subject_place_id TEXT NOT NULL,
      object_place_id TEXT NOT NULL,
      relationship_type TEXT NOT NULL,
      valid_to TEXT
    );
    CREATE TABLE place_policies (
      place_id TEXT PRIMARY KEY,
      place_visibility TEXT NOT NULL DEFAULT 'public',
      valid_to TEXT
    );
    CREATE TABLE place_category_assignments (
      place_id TEXT PRIMARY KEY,
      primary_category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed'
    );
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      observed_at TEXT NOT NULL,
      taxon_label TEXT,
      visibility TEXT NOT NULL DEFAULT 'public',
      emergency_hidden INTEGER NOT NULL DEFAULT 0,
      processing_state TEXT NOT NULL DEFAULT 'accepted'
    );
    CREATE TABLE record_place_memberships (
      record_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      public_precision TEXT NOT NULL DEFAULT 'place',
      membership_state TEXT NOT NULL DEFAULT 'confirmed',
      removed_at TEXT
    );
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY,
      observation_id TEXT NOT NULL,
      processing_state TEXT NOT NULL DEFAULT 'uploaded',
      public_derivative_key TEXT
    );
    CREATE TABLE observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      event_code TEXT,
      title TEXT,
      field_id TEXT,
      started_at TEXT,
      ended_at TEXT
    );
    CREATE TABLE ext_sources (
      source_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      terms_status TEXT NOT NULL DEFAULT 'conditional',
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE ext_fetch_state (
      source_id TEXT PRIMARY KEY,
      last_success_at TEXT
    );
    CREATE TABLE ext_source_records (
      record_id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      url TEXT NOT NULL,
      raw_json TEXT NOT NULL DEFAULT '{}',
      last_seen_at TEXT NOT NULL,
      gone_at TEXT
    );
    CREATE TABLE ext_places (
      place_id TEXT PRIMARY KEY,
      zukan_place_id TEXT,
      name TEXT NOT NULL
    );
    CREATE TABLE ext_orgs (
      org_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL
    );
    CREATE TABLE ext_events (
      event_id TEXT PRIMARY KEY,
      org_id TEXT,
      place_id TEXT,
      title TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT,
      all_day INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE ext_jobs (
      job_id TEXT PRIMARY KEY,
      org_id TEXT,
      place_id TEXT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other',
      employment_type TEXT,
      deadline_at TEXT,
      deadline_conflict INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE ext_item_sources (
      item_kind TEXT NOT NULL,
      item_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'listing'
    );
  `);
  const db: OrgPageDb = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const s = {
        bind(...v: unknown[]) { values = v; return s; },
        async all<T>() { return { results: sqlite.prepare(sql).all(...values as never[]) as T[] }; },
        async first<T>() { return (sqlite.prepare(sql).get(...values as never[]) as T | undefined) ?? null; },
      };
      return s;
    },
  };
  return { sqlite, db };
}

test("orgPageV1 resolves renri, reads parent+child places, deduplicates photos, sorts feed newest-first, hides people/initiatives/claim", async (t) => {
  assert.equal(resolveOrgV1Config("renri")?.parentPlaceId, "plc_98aaae2aa4bd02fa");
  assert.equal(resolveOrgV1Config("unknown"), null);

  const { sqlite, db } = setupOrgDb(t);
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, canonical_name_normalized, locality_label, prefecture, municipality) VALUES ('plc_98aaae2aa4bd02fa', '連理の木の下で', 'れんりのきのしたで', '浜松市浜名区都田町', '静岡県', '浜松市')").run();
  sqlite.prepare("INSERT INTO place_policies (place_id, place_visibility) VALUES ('plc_98aaae2aa4bd02fa', 'public')").run();
  for (let i = 1; i <= 6; i += 1) {
    const cid = `plc_child_${i}`;
    sqlite.prepare("INSERT INTO places (place_id, canonical_name, canonical_name_normalized, locality_label) VALUES (?, ?, ?, ?)").run(cid, `子の場所${i}`, `このばしょ${i}`, "浜松市浜名区都田町");
    sqlite.prepare("INSERT INTO place_relationships (relationship_id, subject_place_id, object_place_id, relationship_type) VALUES (?, ?, 'plc_98aaae2aa4bd02fa', 'part_of')").run(`rel_${i}`, cid);
    sqlite.prepare("INSERT INTO place_policies (place_id, place_visibility) VALUES (?, 'public')").run(cid);
    sqlite.prepare("INSERT INTO place_category_assignments (place_id, primary_category) VALUES (?, 'eat_drink')").run(cid);
  }
  // Hidden child place must not appear
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, canonical_name_normalized, locality_label) VALUES ('plc_hidden', '非公開', 'ひこうかい', '都田町')").run();
  sqlite.prepare("INSERT INTO place_relationships (relationship_id, subject_place_id, object_place_id, relationship_type) VALUES ('rel_h', 'plc_hidden', 'plc_98aaae2aa4bd02fa', 'part_of')").run();
  sqlite.prepare("INSERT INTO place_category_assignments (place_id, primary_category) VALUES ('plc_hidden', '_hidden')").run();

  // Photos across parent + child: obs1 & obs2 share same URL -> deduplicated; obs3 is protected -> skipped; obs4 distinct
  for (const [obsId, placeId, ts, taxon] of [
    ["obs1", "plc_98aaae2aa4bd02fa", "2026-11-28T01:00:00Z", "アオサギ"],
    ["obs2", "plc_child_1", "2026-11-27T01:00:00Z", "カラス"],
    ["obs3", "plc_child_2", "2026-11-26T01:00:00Z", "秘密種"],
    ["obs4", "plc_child_3", "2026-11-25T01:00:00Z", "キジバト"],
  ] as const) {
    sqlite.prepare("INSERT INTO observations (observation_id, observed_at, taxon_label) VALUES (?, ?, ?)").run(obsId, ts, taxon);
    sqlite.prepare("INSERT INTO record_place_memberships (record_id, place_id) VALUES (?, ?)").run(obsId, placeId);
    sqlite.prepare("INSERT INTO asset_ledger (asset_id, observation_id, public_derivative_key) VALUES (?, ?, ?)").run(`a_${obsId}`, obsId, `derived/${obsId}.webp`);
  }

  // Feed items: ZUKAN event (12-21), ext event (12-14), ext job (12-20) -> newest-first: 12-21, 12-20, 12-14
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, event_code, title, field_id, started_at) VALUES ('ev_z1', 'EV1', '冬の観察会', 'plc_98aaae2aa4bd02fa', '2026-12-21T01:00:00Z')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id, name, terms_status, enabled) VALUES ('E1', '浜松市', 'conditional', 1)").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id, name, terms_status, enabled) VALUES ('J1', '事業者公式', 'conditional', 1)").run();
  sqlite.prepare("INSERT INTO ext_source_records (record_id, source_id, url, last_seen_at) VALUES ('sr_e1', 'E1', 'https://city.example/ev1', '2026-12-08T01:00:00Z')").run();
  sqlite.prepare("INSERT INTO ext_source_records (record_id, source_id, url, last_seen_at) VALUES ('sr_j1', 'J1', 'https://org.example/job1', '2026-12-08T01:00:00Z')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id, zukan_place_id, name) VALUES ('ep_1', 'plc_child_1', 'Cafe LENRI')").run();
  sqlite.prepare("INSERT INTO ext_events (event_id, place_id, title, starts_at) VALUES ('xe_1', 'ep_1', '秋の収穫祭', '2026-12-14T00:30:00Z')").run();
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind, item_id, record_id) VALUES ('event', 'xe_1', 'sr_e1')").run();
  sqlite.prepare("INSERT INTO ext_jobs (job_id, place_id, title, deadline_at, updated_at) VALUES ('xj_1', 'ep_1', '週末スタッフ募集', '2026-12-20', '2026-11-22T00:00:00Z')").run();
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind, item_id, record_id) VALUES ('job', 'xj_1', 'sr_j1')").run();

  const data = await loadOrgPageV1Data(db, resolveOrgV1Config("renri")!, {
    photoLoader: async () => new Map([
      ["obs1", "/derived/same.webp"],
      ["obs2", "/derived/same.webp"],
      ["obs3", "/derived/secret.webp"],
      ["obs4", "/derived/distinct.webp"],
    ]),
    isProtected: async (id) => id === "obs3",
    now: new Date("2026-12-10T00:00:00+09:00"),
  });

  assert.ok(data);
  assert.equal(data.childPlaces.length, 6);
  assert.equal(data.placeTotal, 6);
  assert.equal(data.recordTotal, 4);
  assert.deepEqual(data.photos.map((p) => p.url), ["/derived/same.webp", "/derived/distinct.webp"]);
  assert.deepEqual(data.feed.map((f) => f.title), ["冬の観察会", "週末スタッフ募集", "秋の収穫祭"]);

  const html = renderOrgPageV1({ data, lang: "ja", authenticated: true, displayName: "八巻" });
  assert.match(html, /class="zt-shell"/);
  assert.match(html, /連理の木/);
  assert.equal(data.placeTotal, data.childPlaces.length);
  assert.match(html, /<div class="org-n">6<span class="org-u">か所/);
  assert.match(html, /関わる場所・施設<span class="org-cnt">6件/);
  assert.equal((html.match(/data-org-place="/g) ?? []).length, 6);
  assert.match(html, /子の場所1/);
  assert.match(html, /冬の観察会.*週末スタッフ募集.*秋の収穫祭/s);
  assert.match(html, /出典：浜松市/);
  assert.match(html, /https:\/\/city\.example\/ev1/);
  // No write/post UI, no claim UI, no people/initiatives in v1
  assert.doesNotMatch(html, /関わる人/);
  assert.doesNotMatch(html, /取り組み/);
  assert.doesNotMatch(html, /引き継/);
  assert.doesNotMatch(html, /<form[^>]*action="[^"]*org/i);
  // The shared report/request sheet (present on every app page) is not org write UI;
  // any other textarea on this page would be.
  assert.doesNotMatch(html, /<textarea(?![^>]*data-fb-msg)/);

  // Zero-state + longname (>12 chars) + many (>20 places)
  const zeroData = {
    ...data,
    displayName: "浜松地域自然共生推進協議会（とても長い法人名のテスト）",
    photos: [],
    feed: [],
    recordTotal: 0,
    childPlaces: Array.from({ length: 25 }, (_, i) => ({
      placeId: `plc_m_${i + 1}`,
      name: `拠点${i + 1}`,
      categoryLabel: "自然を歩く",
      locality: "都田町",
    })),
    placeTotal: 26,
  };
  const zeroRecordHtml = renderOrgPageV1({ data: { ...data, recordTotal: 0 }, lang: "ja", authenticated: false });
  assert.doesNotMatch(zeroRecordHtml, /公開記録/);
  assert.match(html, /公開記録/);
  const zeroLongHtml = renderOrgPageV1({ data: zeroData, lang: "ja", authenticated: false });
  assert.match(zeroLongHtml, /org-name-long/);
  assert.doesNotMatch(zeroLongHtml, /data-org-shelf="feed"/);
  assert.doesNotMatch(zeroLongHtml, /data-org-shelf="photos"/);
  assert.match(zeroLongHtml, /25件/);
});

test("ORG_PAGE_V1_ENABLED gates /ja/orgs/renri to allowlisted viewers only and 404s unknown slugs", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE users (user_id TEXT PRIMARY KEY);
    CREATE TABLE auth_sessions (token_hash TEXT, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, ip_address TEXT, user_agent TEXT, last_used_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, canonical_name_normalized TEXT, locality_label TEXT, place_kind TEXT, public_profile_status TEXT, public_summary TEXT, prefecture TEXT, municipality TEXT, superseded_by_place_id TEXT, valid_to TEXT);
    CREATE TABLE place_relationships (relationship_id TEXT PRIMARY KEY, subject_place_id TEXT, object_place_id TEXT, relationship_type TEXT, valid_to TEXT);
    CREATE TABLE place_policies (place_id TEXT PRIMARY KEY, place_visibility TEXT, valid_to TEXT);
    CREATE TABLE place_category_assignments (place_id TEXT PRIMARY KEY, primary_category TEXT, status TEXT);
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, observed_at TEXT, taxon_label TEXT, visibility TEXT, emergency_hidden INTEGER, processing_state TEXT);
    CREATE TABLE record_place_memberships (record_id TEXT, place_id TEXT, public_precision TEXT, membership_state TEXT, removed_at TEXT);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, processing_state TEXT, public_derivative_key TEXT);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, event_code TEXT, title TEXT, field_id TEXT, started_at TEXT, ended_at TEXT);
  `);
  sqlite.prepare("INSERT INTO places VALUES ('plc_98aaae2aa4bd02fa', '連理の木の下で', 'れんり', '都田町', 'park', 'published', NULL, '静岡県', '浜松市', NULL, NULL)").run();
  const mockDb = {
    async batch(stmts: Array<{ run(): Promise<unknown> }>) { return Promise.all(stmts.map((s) => s.run())); },
    prepare(q: string) {
      let vals: unknown[] = [];
      const ok = /\b(users|auth_sessions|places|place_relationships|place_policies|place_category_assignments|observations|record_place_memberships|asset_ledger|observation_event_sessions)\b/u.test(q);
      const s = {
        bind(...v: unknown[]) { vals = v; return s; },
        async run() { return ok ? { meta: { changes: Number(sqlite.prepare(q).run(...vals as never[]).changes) } } : { meta: { changes: 0 } }; },
        async first<T>() { return ok ? ((sqlite.prepare(q).get(...vals as never[]) as T | undefined) ?? null) : null; },
        async all<T>() { return { results: ok ? (sqlite.prepare(q).all(...vals as never[]) as T[]) : [] }; },
      };
      return s;
    },
  };
  const rollouts = JSON.stringify({
    [ORG_PAGE_V1_FLAG]: {
      state: "allowlist",
      allowlist: ["user_69bc926c2eca4", "user_acceptance_verifier"],
      expiresOn: "2099-12-31",
      removeBy: "2099-12-31",
    },
  });
  const env = { CORE_DB: mockDb, OBS_DB: mockDb, ENVIRONMENT: "shadow", INTERNAL_AUTH_TOKEN: "t", ZUKAN_FEATURE_ROLLOUTS: rollouts } as never;

  const issue = async (userId: string) => {
    const r = await worker.fetch(new Request("https://ikimon.life/api/v1/auth/session/issue", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://ikimon.life" },
      body: JSON.stringify({ userId, displayName: "検査員", ttlHours: 1 }),
    }), env);
    return r.headers.get("set-cookie") ?? "";
  };

  const anonRes = await worker.fetch(new Request("https://ikimon.life/ja/orgs/renri"), env);
  assert.equal(anonRes.status, 404);

  const otherCookie = await issue("other-user");
  const otherRes = await worker.fetch(new Request("https://ikimon.life/ja/orgs/renri", { headers: { cookie: otherCookie } }), env);
  assert.equal(otherRes.status, 404);

  const allowedCookie = await issue("user_acceptance_verifier");
  const okRes = await worker.fetch(new Request("https://ikimon.life/ja/orgs/renri", { headers: { cookie: allowedCookie } }), env);
  assert.equal(okRes.status, 200);
  const body = await okRes.text();
  assert.match(body, /data-org-page="renri"/);

  const unknownRes = await worker.fetch(new Request("https://ikimon.life/ja/orgs/nope", { headers: { cookie: allowedCookie } }), env);
  assert.equal(unknownRes.status, 404);
  sqlite.close();
});
