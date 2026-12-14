import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  WaitlistPendingError,
  WaitlistStatusUnknownError,
  addAccountToWaitlist,
  assertAccountNotWaiting,
  checkAccountWaiting,
  buildWaitingEmailCookie,
  getWaitlistAccount,
  isAccountWaiting,
  listReleasedAccounts,
  listWaitingAccounts,
  readWaitingEmail,
  releaseAccountFromWaitlist,
  renderWaitlistAdminPage,
  renderWaitlistWaitingPage,
  type AccountWaitlistRow,
} from "./accountWaitlist";

function makeDb(rows: AccountWaitlistRow[], failOnSelect: boolean | "generic" = false) {
  const store = new Map(rows.map((row) => [row.user_id, { ...row }]));
  const prepare = (sql: string) => ({
    bind(...values: unknown[]) {
      return {
        async first<T>() {
          if (failOnSelect && sql.includes("SELECT")) {
            throw new Error(failOnSelect === "generic" ? "injected waitlist select failure" : "no such table: account_waitlist");
          }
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
      if (sql.includes("released_at IS NOT NULL")) {
        const released = [...store.values()]
          .filter((row) => row.released_at)
          .sort((a, b) => (b.released_at ?? "").localeCompare(a.released_at ?? ""));
        return { results: released as unknown as T[] };
      }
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

  it("a non-table query error is unknown, not open", async () => {
    const { db } = makeDb([waitingRow], "generic");
    assert.equal(await checkAccountWaiting(db, "user_waiting"), "unknown");
    await assert.rejects(() => isAccountWaiting(db, "user_waiting"), WaitlistStatusUnknownError);
    await assert.rejects(() => assertAccountNotWaiting(db, "user_waiting"), WaitlistStatusUnknownError);
  });

  it("checkAccountWaiting reports waiting and not-waiting", async () => {
    const { db } = makeDb([waitingRow, releasedRow]);
    assert.equal(await checkAccountWaiting(db, "user_waiting"), "waiting");
    assert.equal(await checkAccountWaiting(db, "user_released"), "not_waiting");
    assert.equal(await checkAccountWaiting(db, "user_unknown"), "not_waiting");
    const missing = makeDb([waitingRow], true);
    assert.equal(await checkAccountWaiting(missing.db, "user_waiting"), "not_waiting");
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

  it("released list returns only released accounts, newest release first", async () => {
    const olderReleased: AccountWaitlistRow = {
      ...releasedRow,
      user_id: "user_released_old",
      released_at: "2026-12-12T01:00:00.000Z",
    };
    const { db } = makeDb([waitingRow, olderReleased, releasedRow]);
    const rows = await listReleasedAccounts(db);
    assert.deepEqual(rows.map((row) => row.user_id), ["user_released", "user_released_old"]);
  });

  it("getWaitlistAccount returns the row or null", async () => {
    const { db } = makeDb([waitingRow, releasedRow]);
    assert.equal((await getWaitlistAccount(db, "user_released"))?.released_at, "2026-12-13T01:00:00.000Z");
    assert.equal((await getWaitlistAccount(db, "user_waiting"))?.released_at, null);
    assert.equal(await getWaitlistAccount(db, "user_unknown"), null);
  });
});

describe("accountWaitlist screens", () => {
  it("waiting page shows the registered email and is not an error page", () => {
    const html = renderWaitlistWaitingPage({ lang: "ja", email: "wait@example.jp" });
    assert.match(html, /待機中/);
    assert.match(html, /ウェイティングリストに登録しました/);
    assert.match(html, /wait@example\.jp/);
    assert.match(html, /エラーではありません/);
    assert.match(html, /zukan-symbol-v2\.svg/);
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

  it("admin page lists released accounts with resend actions", () => {
    const html = renderWaitlistAdminPage({ rows: [], releasedRows: [releasedRow] });
    assert.match(html, /解放済み（通知の再送）/);
    assert.match(html, /data-waitlist-resend="user_released"/);
    assert.match(html, /通知を送り直す/);
    const empty = renderWaitlistAdminPage({ rows: [] });
    assert.match(empty, /解放済みの人はいません/);
  });

  it("admin page distinguishes a release whose notification failed", () => {
    const ok = renderWaitlistAdminPage({ rows: [], notice: { kind: "released", name: "まちの人" } });
    assert.match(ok, /まちの人 さんを解放しました。通知メールを送りました。/);
    assert.doesNotMatch(ok, /wa-note wa-warn/);
    const failed = renderWaitlistAdminPage({ rows: [], notice: { kind: "released-mail-failed", name: "まちの人" } });
    assert.match(failed, /ただし通知メールは送れませんでした/);
    assert.match(failed, /wa-note wa-warn/);
    const resent = renderWaitlistAdminPage({ rows: [], notice: { kind: "resent", name: "まちの人" } });
    assert.match(resent, /まちの人 さんへ通知を送り直しました。/);
    const resentFailed = renderWaitlistAdminPage({ rows: [], notice: { kind: "resent-failed", name: "まちの人" } });
    assert.match(resentFailed, /通知を送り直せませんでした/);
    assert.match(resentFailed, /wa-note wa-warn/);
  });

  it("waiting email cookie round-trips", () => {
    const cookie = buildWaitingEmailCookie("wait@example.jp");
    assert.match(cookie, /HttpOnly/);
    assert.equal(readWaitingEmail(`other=1; ${cookie.split(";")[0]}`), "wait@example.jp");
    assert.equal(readWaitingEmail(null), null);
    assert.equal(readWaitingEmail("other=1"), null);
  });
});
