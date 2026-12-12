import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  WaitlistPendingError,
  addAccountToWaitlist,
  assertAccountNotWaiting,
  buildWaitingEmailCookie,
  isAccountWaiting,
  listWaitingAccounts,
  readWaitingEmail,
  releaseAccountFromWaitlist,
  renderWaitlistAdminPage,
  renderWaitlistWaitingPage,
  type AccountWaitlistRow,
} from "./accountWaitlist";

function makeDb(rows: AccountWaitlistRow[], failOnSelect = false) {
  const store = new Map(rows.map((row) => [row.user_id, { ...row }]));
  const prepare = (sql: string) => ({
    bind(...values: unknown[]) {
      return {
        async first<T>() {
          if (failOnSelect && sql.includes("SELECT")) throw new Error("no such table: account_waitlist");
          if (sql.includes("WHERE user_id = ? AND released_at IS NULL")) {
            const row = store.get(values[0] as string);
            return (row && !row.released_at ? { user_id: row.user_id } : null) as T | null;
          }
          if (sql.includes("WHERE user_id = ?")) {
            return (store.get(values[0] as string) ?? null) as T | null;
          }
          return null as T | null;
        },
        async run() {
          if (sql.startsWith("INSERT OR IGNORE INTO account_waitlist")) {
            const [user_id, email, display_name, created_at] = values.map((value) => String(value ?? ""));
            if (user_id && !store.has(user_id)) {
              store.set(user_id, { user_id, email: email ?? "", display_name: display_name ?? "", created_at: created_at ?? "", released_at: null, released_by: null });
            }
            return {};
          }
          if (sql.startsWith("UPDATE account_waitlist")) {
            const [released_at, released_by, user_id] = values.map((value) => String(value ?? ""));
            const row = user_id ? store.get(user_id) : undefined;
            if (row && !row.released_at) {
              row.released_at = released_at ?? "";
              row.released_by = released_by ?? "";
            }
            return {};
          }
          return {};
        },
        async all<T>() {
          return { results: [] as T[] };
        },
      };
    },
    async first<T>() {
      return null as T | null;
    },
    async run() {
      return {};
    },
    async all<T>() {
      const waiting = [...store.values()]
        .filter((row) => !row.released_at)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      return { results: waiting as unknown as T[] };
    },
  });
  return { db: { prepare } as never, store };
}

const waitingRow: AccountWaitlistRow = {
  user_id: "user_waiting",
  email: "wait@example.jp",
  display_name: "まちの人",
  created_at: "2026-12-13T00:00:00.000Z",
  released_at: null,
  released_by: null,
};
const releasedRow: AccountWaitlistRow = {
  ...waitingRow,
  user_id: "user_released",
  released_at: "2026-12-13T01:00:00.000Z",
  released_by: "user_admin",
};

describe("accountWaitlist gate", () => {
  it("waiting account is detected, released and unknown accounts are not", async () => {
    const { db } = makeDb([waitingRow, releasedRow]);
    assert.equal(await isAccountWaiting(db, "user_waiting"), true);
    assert.equal(await isAccountWaiting(db, "user_released"), false);
    assert.equal(await isAccountWaiting(db, "user_unknown"), false);
    assert.equal(await isAccountWaiting(db, ""), false);
  });

  it("assert throws WaitlistPendingError only for waiting accounts", async () => {
    const { db } = makeDb([waitingRow]);
    await assert.rejects(() => assertAccountNotWaiting(db, "user_waiting"), WaitlistPendingError);
    await assertAccountNotWaiting(db, "user_other");
  });

  it("a missing table fails open so existing users are never locked out", async () => {
    const { db } = makeDb([waitingRow], true);
    assert.equal(await isAccountWaiting(db, "user_waiting"), false);
  });

  it("add then release moves the account out of the waiting state", async () => {
    const { db } = makeDb([]);
    await addAccountToWaitlist(db, { userId: "user_new", email: "new@example.jp", displayName: "新人" });
    assert.equal(await isAccountWaiting(db, "user_new"), true);
    const released = await releaseAccountFromWaitlist(db, "user_new", "user_admin");
    assert.equal(released?.email, "new@example.jp");
    assert.equal(released?.released_by, "user_admin");
    assert.equal(await isAccountWaiting(db, "user_new"), false);
    assert.equal(await releaseAccountFromWaitlist(db, "user_new", "user_admin"), null);
  });

  it("list returns waiting accounts oldest first", async () => {
    const older: AccountWaitlistRow = { ...waitingRow, user_id: "user_old", created_at: "2026-12-12T00:00:00.000Z" };
    const { db } = makeDb([waitingRow, older, releasedRow]);
    const rows = await listWaitingAccounts(db);
    assert.deepEqual(rows.map((row) => row.user_id), ["user_old", "user_waiting"]);
  });
});

describe("accountWaitlist screens", () => {
  it("waiting page shows the registered email and is not an error page", () => {
    const html = renderWaitlistWaitingPage({ lang: "ja", email: "wait@example.jp" });
    assert.match(html, /待機中/);
    assert.match(html, /ウェイティングリストに登録しました/);
    assert.match(html, /wait@example\.jp/);
    assert.match(html, /エラーではありません/);
    assert.match(html, /zukan-symbol\.svg/);
    assert.doesNotMatch(html, /ログインしました|記録する/);
  });

  it("waiting page works without an email and in English", () => {
    const ja = renderWaitlistWaitingPage({ lang: "ja", email: null });
    assert.doesNotMatch(ja, /<div class="wl-mail">/);
    const en = renderWaitlistWaitingPage({ lang: "en", email: null });
    assert.match(en, /You are on the waitlist/);
  });

  it("admin page lists waiting accounts with release actions", () => {
    const html = renderWaitlistAdminPage({ rows: [waitingRow] });
    assert.match(html, /待機中 1 件/);
    assert.match(html, /まちの人/);
    assert.match(html, /wait@example\.jp/);
    assert.match(html, /data-waitlist-release="user_waiting"/);
    const empty = renderWaitlistAdminPage({ rows: [] });
    assert.match(empty, /待機中の人はいません/);
  });

  it("waiting email cookie round-trips", () => {
    const cookie = buildWaitingEmailCookie("wait@example.jp");
    assert.match(cookie, /HttpOnly/);
    assert.equal(readWaitingEmail(`other=1; ${cookie.split(";")[0]}`), "wait@example.jp");
    assert.equal(readWaitingEmail(null), null);
    assert.equal(readWaitingEmail("other=1"), null);
  });
});
