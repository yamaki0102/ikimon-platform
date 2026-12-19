import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  handleProfilePublicSettingsRoute,
  handlePublicUserProfileRoute,
  handleUpdateProfileVisibility,
} from "./zukanProfilePublicAndSettings";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      taxon_label TEXT,
      public_cell TEXT NOT NULL,
      public_area_label TEXT,
      visibility TEXT NOT NULL,
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0, public_area_label TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT,
      public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT,
      exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT
    );
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT DEFAULT 'published', public_summary TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id, public_cell) VALUES (NEW.observation_id, NEW.public_cell); END;
  `);
  sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_cell, visibility) VALUES (?, ?, ?, ?, ?, 'public')").run(
    "obs-pub-1",
    "u-1",
    "2026-12-19T09:00:00+09:00",
    "カワセミ",
    "cell-a"
  );
  sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_cell, visibility) VALUES (?, ?, ?, ?, ?, 'private')").run(
    "obs-priv-1",
    "u-1",
    "2026-12-18T09:00:00+09:00",
    "非公開記録",
    "cell-b"
  );
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("profile visibility defaults to private (P2), toggles via 401-guarded POST, and P1 shows only 3 public counts", async (t) => {
  const { db } = setupDb(t);
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => coreSqlite.close());
  coreSqlite.exec(`CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT, profile_bio TEXT)`);
  coreSqlite.prepare("INSERT INTO user_profiles (user_id, display_name, profile_bio) VALUES ('u-1', 'はまっこ', '浜松の里山と川辺を記録しています。')").run();
  const coreDb = sqliteObsDb(coreSqlite) as unknown as Env["CORE_DB"];

  // Default is private (P2)
  const p2Res = await handlePublicUserProfileRoute("u-1", "ja", null, db);
  assert.equal(p2Res.status, 200);
  const p2Html = await p2Res.text();
  assert.match(p2Html, /data-profile-view="p2"/);
  assert.match(p2Html, /非公開/);
  assert.match(p2Html, /図鑑や場所のページでは、名前なしで記録が出ています/);
  assert.doesNotMatch(p2Html, /公開中の記録/);

  // Unauthenticated settings/update -> 401
  const unauthPost = await handleUpdateProfileVisibility(
    new Request("https://ikimon.life/api/v1/profile/visibility", { method: "POST", body: JSON.stringify({ isPublic: true }) }),
    null,
    db
  );
  assert.equal(unauthPost.status, 401);

  // Settings page (I10/PUB)
  const settingsRes = await handleProfilePublicSettingsRoute("ja", { userId: "u-1", displayName: "タロウ", banned: false }, db);
  assert.equal(settingsRes.status, 200);
  const settingsHtml = await settingsRes.text();
  assert.match(settingsHtml, /data-profile-view="i10-pub"/);
  assert.match(settingsHtml, /非公開にする/);
  assert.match(settingsHtml, /公開する/);
  assert.match(settingsHtml, /type="radio"[^>]*value="false"[^>]*checked/);
  assert.match(settingsHtml, /名前はフィールドネームだけを使います/);

  // Enable public profile (client userId ignored)
  const okPost = await handleUpdateProfileVisibility(
    new Request("https://ikimon.life/api/v1/profile/visibility", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "other-user", isPublic: true }),
    }),
    { userId: "u-1", displayName: "タロウ", banned: false },
    db
  );
  assert.equal(okPost.status, 200);

  // Now P1 renders only the 3 public counts (1 public record, 1 species, 1 place; private record excluded)
  const p1Res = await handlePublicUserProfileRoute("u-1", "ja", null, db, coreDb);
  assert.equal(p1Res.status, 200);
  const p1Html = await p1Res.text();
  assert.match(p1Html, /data-profile-view="p1"/);
  assert.match(p1Html, /data-public-profile-state="records"/);
  assert.match(p1Html, /よく記録する場所/);
  assert.match(p1Html, /季節の動き/);
  assert.match(p1Html, /公開している記録から見ると/);
  assert.match(p1Html, /最近の公開記録/);
  assert.match(p1Html, /はまっこ/);
  assert.match(p1Html, /公開プロフィール/);
  assert.match(p1Html, /地域のトップへ/);
  assert.doesNotMatch(p1Html, /zt-bottom-nav|zt-shell|zt-sidebar/);
  assert.doesNotMatch(p1Html, /公開中の記録|図鑑に掲載|記録した場所/);
  assert.doesNotMatch(p1Html, /data-stat-public-records|data-stat-zukan-species|data-stat-places/);
  assert.doesNotMatch(p1Html, /浜松の里山と川辺を記録しています/);
});

test("public profile lists only public records, masks protected species, and never shows counts", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL,
      taxon_label TEXT, public_area_label TEXT, visibility TEXT NOT NULL DEFAULT 'private',
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0, public_area_label TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT,
      public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT,
      exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT
    );
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT DEFAULT 'published', public_summary TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL, updated_at TEXT);
  `);
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => coreSqlite.close());
  coreSqlite.exec(`CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT, profile_bio TEXT)`);
  coreSqlite.prepare("INSERT INTO user_profiles VALUES ('u-1', 'まっきー', '連絡先は出しません')").run();
  sqlite.exec("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('u-1', 1)");
  const add = (id: string, day: string, taxon: string | null, visibility: string, extra: { area?: string | null; asset?: number; photo?: string | null; place?: string | null; hidden?: number; withdrawn?: string | null } = {}) => {
    sqlite.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?)").run(id, "u-1", day, taxon, extra.area ?? null, visibility, extra.hidden ?? 0);
    if (visibility === "public") {
      sqlite.prepare("INSERT INTO readmodel_public_observations VALUES (?,?,?,?,?,?)").run(id, "cell-a", day, taxon, extra.asset ?? (extra.photo ? 1 : 0), extra.area ?? null);
    }
    if (extra.photo) {
      sqlite.prepare("INSERT INTO asset_ledger VALUES (?,?,?,?,?,?,?,?,?,?)").run(`a-${id}`, id, "image/webp", "uploaded", extra.photo, day, '{"contentType":"image/webp"}', "scrubbed", day, day);
    }
    if (extra.place) sqlite.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run(id, extra.place);
    if (extra.withdrawn) sqlite.prepare("INSERT INTO observation_data_rights VALUES (?,?)").run(id, extra.withdrawn);
  };
  sqlite.prepare("INSERT INTO places VALUES ('pl-renri','連理の木の下で','published','敷地に集まった場所です')").run();
  sqlite.prepare("INSERT INTO places VALUES ('pl-ryuyo','竜洋昆虫自然観察公園','published',NULL)").run();
  sqlite.prepare("INSERT INTO places VALUES ('pl-toda','都田川','published',NULL)").run();
  add("r1", "2026-12-19T09:00:00+09:00", "カワセミ", "public", { area: "連理の木の下で", photo: "derived/r1.webp", place: "pl-renri" });
  add("r2", "2026-12-18T09:00:00+09:00", "アオサギ", "public", { area: "連理の木の下で", photo: "derived/r2.webp", place: "pl-renri" });
  add("r3", "2026-12-17T09:00:00+09:00", "スズメ", "public", { place: "pl-ryuyo" });
  add("r4", "2026-12-16T09:00:00+09:00", "ヒヨドリ", "public", { place: "pl-toda" });
  add("hidden", "2026-12-15T09:00:00+09:00", "秘匿種", "public", { asset: -1, area: "連理の木の下で", place: "pl-renri" });
  add("private", "2026-12-14T09:00:00+09:00", "非公開種", "private", { area: "非公開の場所" });
  add("withdrawn", "2026-12-13T09:00:00+09:00", "撤回種", "public", { withdrawn: "withdrawn" });
  const coreDb = sqliteObsDb(coreSqlite) as unknown as Env["CORE_DB"];
  const html = await (await handlePublicUserProfileRoute("u-1", "ja", null, sqliteObsDb(sqlite), coreDb)).text();
  assert.match(html, /data-public-profile-state="records"/);
  assert.match(html, /まっきー/);
  assert.match(html, /連理の木の下で/);
  assert.match(html, /敷地に集まった場所です/);
  assert.match(html, /カワセミ/);
  assert.doesNotMatch(html, /非公開種|非公開の場所|撤回種/);
  assert.match(html, /（種の名前は伏せています）/);
  assert.match(html, /場所も伏せています/);
  assert.doesNotMatch(html, /秘匿種/);
  assert.doesNotMatch(html, /data-stat-|記録[0-9]+件/);
  assert.doesNotMatch(html, /累計|公開中の記録|図鑑に掲載|記録した場所/);
  assert.doesNotMatch(html, /zt-bottom-nav|zt-shell|zt-sidebar/);
  assert.match(html, /公開している記録から見ると、冬は/);
});

test("public profile fails closed when the main query errors, leaking no withdrawn or emergency-hidden records", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL,
      taxon_label TEXT, public_area_label TEXT, visibility TEXT NOT NULL DEFAULT 'private',
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0, public_area_label TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT,
      public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT,
      exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT
    );
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT DEFAULT 'published', public_summary TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TABLE zukan_profile_visibility (user_id TEXT PRIMARY KEY, is_public INTEGER NOT NULL, updated_at TEXT);
  `);
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => coreSqlite.close());
  coreSqlite.exec(`CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT, profile_bio TEXT)`);
  coreSqlite.prepare("INSERT INTO user_profiles VALUES ('u-1', 'まっきー', NULL)").run();
  sqlite.exec("INSERT INTO zukan_profile_visibility (user_id, is_public) VALUES ('u-1', 1)");
  const add = (id: string, day: string, taxon: string, extra: { hidden?: number; withdrawn?: string | null } = {}) => {
    sqlite.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?)").run(id, "u-1", day, taxon, null, "public", extra.hidden ?? 0);
    sqlite.prepare("INSERT INTO readmodel_public_observations VALUES (?,?,?,?,?,?)").run(id, "cell-a", day, taxon, 0, null);
    if (extra.withdrawn) sqlite.prepare("INSERT INTO observation_data_rights VALUES (?,?)").run(id, extra.withdrawn);
  };
  add("withdrawn", "2026-12-13T09:00:00+09:00", "撤回種", { withdrawn: "withdrawn" });
  add("hidden", "2026-12-15T09:00:00+09:00", "秘匿種", { hidden: 1 });
  sqlite.exec("DROP TABLE observation_data_rights");
  const coreDb = sqliteObsDb(coreSqlite) as unknown as Env["CORE_DB"];
  const html = await (await handlePublicUserProfileRoute("u-1", "ja", null, sqliteObsDb(sqlite), coreDb)).text();
  assert.match(html, /data-profile-view="p1"/);
  assert.match(html, /data-public-profile-state="zero"/);
  assert.doesNotMatch(html, /撤回種|秘匿種/);
  assert.doesNotMatch(html, /\/ja\/observations\//);
});
