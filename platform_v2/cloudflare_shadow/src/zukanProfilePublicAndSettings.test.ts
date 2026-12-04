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
      taxon_label TEXT,
      public_cell TEXT NOT NULL,
      visibility TEXT NOT NULL
    );
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_cell TEXT);
    CREATE TRIGGER trg_rm_ins AFTER INSERT ON observations WHEN NEW.visibility = 'public' BEGIN INSERT OR IGNORE INTO readmodel_public_observations (observation_id, public_cell) VALUES (NEW.observation_id, NEW.public_cell); END;
  `);
  sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, taxon_label, public_cell, visibility) VALUES (?, ?, ?, ?, 'public')").run(
    "obs-pub-1",
    "u-1",
    "カワセミ",
    "cell-a"
  );
  sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, taxon_label, public_cell, visibility) VALUES (?, ?, ?, ?, 'private')").run(
    "obs-priv-1",
    "u-1",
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
  assert.match(p1Html, /公開中の記録/);
  assert.match(p1Html, /図鑑に掲載/);
  assert.match(p1Html, /記録した場所/);
  assert.match(p1Html, /data-stat-public-records="1"/);
  assert.match(p1Html, /data-stat-zukan-species="1"/);
  assert.match(p1Html, /data-stat-places="1"/);
  assert.match(p1Html, /zt-pp-head/);
  assert.match(p1Html, /はまっこ/);
  assert.match(p1Html, /浜松の里山と川辺を記録しています/);
});
