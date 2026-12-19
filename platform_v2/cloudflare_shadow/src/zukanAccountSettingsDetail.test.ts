import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { handleAccountSettingsDetailRoute, handleSaveAccountSettingsDetail } from "./zukanAccountSettingsDetail";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async run() {
          sqlite.prepare(query).run(...(values as never[]));
          return { success: true };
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
    CREATE TABLE user_account_settings (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      notify_comments INTEGER NOT NULL DEFAULT 1,
      notify_events INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);
  return sqliteObsDb(sqlite);
}

test("POST /api/v1/profile/settings-detail enforces 401 and persists for session userId only", async (t) => {
  const db = setupDb(t);

  const unauth = await handleSaveAccountSettingsDetail(
    new Request("https://ikimon.life/api/v1/profile/settings-detail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ section: "notifications", notifyComments: false }),
    }),
    null,
    db
  );
  assert.equal(unauth.status, 401);

  const okRes = await handleSaveAccountSettingsDetail(
    new Request("https://ikimon.life/api/v1/profile/settings-detail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ section: "notifications", userId: "spoofed", notifyComments: false, notifyEvents: true }),
    }),
    { userId: "user-1", displayName: "ユイ" },
    db
  );
  assert.equal(okRes.status, 200);
  const body = await okRes.json() as { ok: boolean; section: string };
  assert.equal(body.ok, true);
  assert.equal(body.section, "notifications");
});

test("I8-I9-I11 settings pages render edit, notifications, and account views in zukanShell", async (t) => {
  const db = setupDb(t);
  for (const section of ["edit", "notifications", "account"] as const) {
    const res = await handleAccountSettingsDetailRoute(
      section,
      "ja",
      { userId: "user-1", displayName: "ユイ" },
      db
    );
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /class="zt-shell"/);
    assert.match(html, /data-profile-view="i8-i9-i11"/);
    assert.match(html, new RegExp(`data-settings-section="${section}"`));
    if (section === "account") {
      assert.match(html, /そのほか/);
      assert.ok(html.includes('href="/ja/terms"'));
      assert.ok(html.includes('href="/ja/privacy"'));
      assert.match(html, /退会する/);
    }
  }
});

test("edit settings page shows avatar upload hint in ja and en", async (t) => {
  const db = setupDb(t);
  const ja = await (await handleAccountSettingsDetailRoute("edit", "ja", { userId: "user-1", displayName: "ユイ" }, db)).text();
  assert.ok(ja.includes("PNG・JPEG、5MBまで。正方形に切り抜かれます。"));
  const en = await (await handleAccountSettingsDetailRoute("edit", "en", { userId: "user-1", displayName: "Yui" }, db)).text();
  assert.ok(en.includes("PNG or JPEG, up to 5 MB. Cropped to a square."));
});

test("I11 account section shows masked email and login methods read-only", async (t) => {
  const db = setupDb(t);
  const core = {
    prepare(sql: string) {
      return {
        bind() {
          return {
            first: async () => (sql.includes("auth_users") ? { email: "taro@example.com", password_hash: "x" } : sql.includes("oauth_accounts") ? { x: 1 } : null),
          };
        },
      };
    },
  } as never;
  const html = await (await handleAccountSettingsDetailRoute("account", "ja", { userId: "user-1", displayName: "ユイ" }, db, core)).text();
  assert.match(html, /ta\*\*\*@example\.com/);
  assert.ok(!html.includes("taro@example.com"));
  assert.match(html, /パスワード・Google/);
  assert.ok(!html.includes("カレンダー"));
});

test("notification settings carry the five kinds from the mock and persist them", async (t) => {
  const db = setupDb(t);
  const session = { userId: "user-9", displayName: "ハル" };
  const save = await handleSaveAccountSettingsDetail(
    new Request("https://ikimon.life/api/v1/profile/settings-detail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        section: "notifications",
        notifyNameProposals: false,
        notifySavedPlaces: true,
        notifyEvents: false,
        notifyOrgLinkResults: true,
        notifyEmail: false,
      }),
    }),
    session,
    db
  );
  assert.equal(save.status, 200);
  const html = await (await handleAccountSettingsDetailRoute("notifications", "ja", session, db)).text();
  for (const label of ["自分の記録への名前の提案", "保存した場所の新しい記録", "イベントの前日お知らせ", "団体ページへのつなぎの結果", "お知らせメール"]) {
    assert.match(html, new RegExp(label));
  }
  assert.match(html, /name="notifyNameProposals" \/>/);
  assert.match(html, /name="notifySavedPlaces" checked \/>/);
  assert.match(html, /name="notifyEvents" \/>/);
  assert.match(html, /name="notifyOrgLinkResults" checked \/>/);
  assert.match(html, /name="notifyEmail" \/>/);
});

test("edit settings page hints only while the field name is auto-assigned", async (t) => {
  const db = setupDb(t);
  const auto = await (await handleAccountSettingsDetailRoute("edit", "ja", { userId: "user-1", displayName: "observer-abcd1234" }, db)).text();
  assert.match(auto, /data-fieldname-auto-hint/);
  assert.ok(auto.includes("いまは仮の名前です。みんなに表示される名前を決めましょう。"));
  const named = await (await handleAccountSettingsDetailRoute("edit", "ja", { userId: "user-1", displayName: "ユイ" }, db)).text();
  assert.doesNotMatch(named, /data-fieldname-auto-hint/);
});

test("edit page exposes the default for new records and save persists it per user", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE user_account_settings (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      notify_comments INTEGER NOT NULL DEFAULT 1,
      notify_events INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);
  const db = sqliteObsDb(sqlite);
  const session = { userId: "user-default", displayName: "ユイ" };
  const editBefore = await (await handleAccountSettingsDetailRoute("edit", "ja", session, db)).text();
  assert.match(editBefore, /name="defaultRecordVisibility"/);
  assert.match(editBefore, /<option value="public" selected>公開する<\/option>/);
  assert.match(editBefore, /<option value="private">非公開にする<\/option>/);
  const save = await handleSaveAccountSettingsDetail(
    new Request("https://ikimon.life/api/v1/profile/settings-detail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ section: "profile", defaultRecordVisibility: "private", notifyNameProposals: false }),
    }),
    session,
    db
  );
  assert.equal(save.status, 200);
  const row = sqlite.prepare("SELECT default_record_visibility, notify_name_proposals FROM user_account_settings WHERE user_id = ?").get("user-default") as { default_record_visibility: string; notify_name_proposals: number };
  assert.equal(row.default_record_visibility, "private");
  assert.equal(row.notify_name_proposals, 0);
  const editAfter = await (await handleAccountSettingsDetailRoute("edit", "ja", session, db)).text();
  assert.match(editAfter, /<option value="public">公開する<\/option>/);
  assert.match(editAfter, /<option value="private" selected>非公開にする<\/option>/);
});

test("notification settings mark the name-suggestion notice as optional", async (t) => {
  const db = setupDb(t);
  const html = await (await handleAccountSettingsDetailRoute("notifications", "ja", { userId: "user-1", displayName: "ユイ" }, db)).text();
  assert.match(html, /自分の記録への名前の提案/);
  assert.match(html, /任意/);
  assert.doesNotMatch(html, /公開されません/);
});
