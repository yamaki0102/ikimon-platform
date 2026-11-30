import assert from "node:assert/strict";
import test from "node:test";
import {
  OTAYORI_STATUSES,
  OTAYORI_STATUS_LABELS,
  purgeExpiredOtayoriLetters,
  renderOtayoriFloatingButton,
  renderOtayoriPage,
  sanitizeOtayoriPagePath,
  shouldNotifyOtayoriStatus,
  shouldShowOtayoriButton,
} from "./otayori";

test("otayori defines 7 statuses with canonical labels, notifies only on replied, and uses おたより/Letters copy", () => {
  assert.equal(OTAYORI_STATUSES.length, 7);
  for (const status of OTAYORI_STATUSES) {
    assert.equal(shouldNotifyOtayoriStatus(status), status === "replied");
  }
  assert.deepEqual(
    OTAYORI_STATUSES.map((s) => OTAYORI_STATUS_LABELS[s]),
    ["受け付けました", "読みました", "対応します", "検討中", "お返事しました", "対応しました", "見送り"]
  );

  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/" }), true);
  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/records" }), true);
  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/record" }), false);
  assert.equal(shouldShowOtayoriButton({ pathname: "/record" }), false);
  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/map" }), false);
  assert.equal(shouldShowOtayoriButton({ pathname: "/map" }), false);
  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/", isCamera: true }), false);
  assert.equal(shouldShowOtayoriButton({ pathname: "/ja/", isFullscreenMap: true }), false);

  assert.equal(renderOtayoriFloatingButton({ lang: "ja", pathname: "/ja/" }), "");
  assert.equal(renderOtayoriFloatingButton({ lang: "ja", pathname: "/ja/record" }), "");
  assert.equal(renderOtayoriFloatingButton({ lang: "ja", pathname: "/ja/map" }), "");

  assert.equal(sanitizeOtayoriPagePath("/ja/places/plc_1?lat=34.8&email=a@b.jp#sec"), "/ja/places/plc_1");
  assert.equal(sanitizeOtayoriPagePath("https://zukan.earth/ja/record?draft=1"), "/ja/record");
  assert.equal(sanitizeOtayoriPagePath("//evil.example/a?x=1"), "/");

  const pageHtml = renderOtayoriPage({
    lang: "ja",
    authenticated: true,
    letters: [{
      letter_id: "otayori_1",
      user_id: "u1",
      sender_name: "送信者",
      body: "テスト本文",
      page_path: "/ja/library",
      status: "received",
      reply_text: null,
      replied_at: null,
      created_at: "2026-11-30T00:00:00.000Z",
      updated_at: "2026-11-30T00:00:00.000Z",
    }],
    fromPath: "/ja/map?lat=34.8&token=secret",
  });
  assert.match(pageHtml, /<h1>おたより<\/h1>/);
  assert.match(pageHtml, /おたよりを送る/);
  assert.match(pageHtml, /value="\/ja\/map"/);
  assert.doesNotMatch(pageHtml, /token=secret/);
  assert.match(pageHtml, /action="\/api\/v1\/otayori\/otayori_1\/delete"/);
  assert.doesNotMatch(pageHtml, /改善のご要望/);

  const enHtml = renderOtayoriPage({ lang: "en", authenticated: true, letters: [], fromPath: "/en/" });
  assert.match(enHtml, /<h1>Letters<\/h1>/);
  assert.doesNotMatch(enHtml, /Feedback/);
});

test("purgeExpiredOtayoriLetters deletes only letters older than 12 months since last interaction", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...input: unknown[]) { values = input; return stmt; },
        async run() {
          if (query.trim().startsWith("CREATE TABLE")) {
            sqlite.exec(query);
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: Number(sqlite.prepare(query).run(...values as never[]).changes) } };
        },
      };
      return stmt;
    },
  };
  await db.prepare(`CREATE TABLE IF NOT EXISTS zukan_otayori_letters (
    letter_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    body TEXT NOT NULL,
    page_path TEXT NOT NULL,
    status TEXT NOT NULL,
    reply_text TEXT,
    replied_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();

  const insert = sqlite.prepare(
    "INSERT INTO zukan_otayori_letters (letter_id, user_id, sender_name, body, page_path, status, reply_text, replied_at, created_at, updated_at) VALUES (?, 'u1', 'S', 'body', '/ja/', ?, ?, ?, ?, ?)"
  );
  // Old with no reply (>12m): deleted
  insert.run("old_unref", "received", null, null, "2025-10-01T00:00:00.000Z", "2025-10-01T00:00:00.000Z");
  // Created >12m ago, but replied 2 months ago: kept
  insert.run("old_replied_recent", "replied", "返事", "2026-09-15T00:00:00.000Z", "2025-05-01T00:00:00.000Z", "2026-09-15T00:00:00.000Z");
  // Replied >12m ago: deleted
  insert.run("old_replied_expired", "replied", "昔の返事", "2025-11-01T00:00:00.000Z", "2025-10-15T00:00:00.000Z", "2025-11-01T00:00:00.000Z");
  // Recent (<12m): kept
  insert.run("recent", "received", null, null, "2026-01-15T00:00:00.000Z", "2026-01-15T00:00:00.000Z");

  const deleted = await purgeExpiredOtayoriLetters(db, new Date("2026-11-30T00:00:00.000Z"));
  assert.equal(deleted, 2);
  const remaining = sqlite.prepare("SELECT letter_id FROM zukan_otayori_letters ORDER BY letter_id").all() as Array<{ letter_id: string }>;
  assert.deepEqual(remaining.map((r) => r.letter_id), ["old_replied_recent", "recent"]);
});
