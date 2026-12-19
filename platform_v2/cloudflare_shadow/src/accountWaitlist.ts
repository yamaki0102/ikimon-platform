type D1Db = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T>(): Promise<T | null>;
      run(): Promise<unknown>;
      all<T>(): Promise<{ results: T[] }>;
    };
    first<T>(): Promise<T | null>;
    run(): Promise<unknown>;
    all<T>(): Promise<{ results: T[] }>;
  };
};

export class WaitlistPendingError extends Error {
  constructor(userId: string) {
    super("waitlist_pending");
    this.name = "WaitlistPendingError";
    this.userId = userId;
  }
  userId: string;
}

export type AccountWaitlistRow = {
  user_id: string;
  email: string;
  display_name: string;
  created_at: string;
  released_at: string | null;
  released_by: string | null;
};

export class WaitlistStatusUnknownError extends Error {
  constructor(userId: string) {
    super(`waitlist status unknown for ${userId}`);
    this.name = "WaitlistStatusUnknownError";
  }
}

export type AccountWaitingStatus = "waiting" | "not_waiting" | "unknown";

function isMissingWaitlistTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table/i.test(message) && /account_waitlist/i.test(message);
}

export async function checkAccountWaiting(db: D1Db, userId: string): Promise<AccountWaitingStatus> {
  if (!userId) return "not_waiting";
  try {
    const row = await db
      .prepare("SELECT user_id FROM account_waitlist WHERE user_id = ? AND released_at IS NULL LIMIT 1")
      .bind(userId)
      .first<{ user_id: string }>();
    return row ? "waiting" : "not_waiting";
  } catch (error) {
    if (isMissingWaitlistTableError(error)) {
      // 移行前にテーブルが無い状態では全利用者を締め出さない（互換のための fail-open）。
      console.error("[waitlist] account_waitlist table missing; treating as not waiting", { userId });
      return "not_waiting";
    }
    console.error("[waitlist] status check failed", {
      userId,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
    return "unknown";
  }
}

export async function isAccountWaiting(db: D1Db, userId: string): Promise<boolean> {
  const status = await checkAccountWaiting(db, userId);
  if (status === "unknown") {
    throw new WaitlistStatusUnknownError(userId);
  }
  return status === "waiting";
}

export async function assertAccountNotWaiting(db: D1Db, userId: string): Promise<void> {
  const status = await checkAccountWaiting(db, userId);
  if (status === "waiting") {
    throw new WaitlistPendingError(userId);
  }
  if (status === "unknown") {
    throw new WaitlistStatusUnknownError(userId);
  }
}

export async function addAccountToWaitlist(
  db: D1Db,
  user: { userId: string; email: string; displayName: string }
): Promise<void> {
  await db
    .prepare(
      "INSERT OR IGNORE INTO account_waitlist (user_id, email, display_name, created_at, released_at, released_by) VALUES (?, ?, ?, ?, NULL, NULL)"
    )
    .bind(user.userId, user.email, user.displayName, new Date().toISOString())
    .run();
}

export async function listWaitingAccounts(db: D1Db): Promise<AccountWaitlistRow[]> {
  const { results } = await db
    .prepare(
      "SELECT user_id, email, display_name, created_at, released_at, released_by FROM account_waitlist WHERE released_at IS NULL ORDER BY created_at ASC LIMIT 500"
    )
    .all<AccountWaitlistRow>();
  return results ?? [];
}

export async function listReleasedAccounts(db: D1Db): Promise<AccountWaitlistRow[]> {
  const { results } = await db
    .prepare(
      "SELECT user_id, email, display_name, created_at, released_at, released_by FROM account_waitlist WHERE released_at IS NOT NULL ORDER BY released_at DESC LIMIT 100"
    )
    .all<AccountWaitlistRow>();
  return results ?? [];
}

export async function getWaitlistAccount(db: D1Db, userId: string): Promise<AccountWaitlistRow | null> {
  return db
    .prepare(
      "SELECT user_id, email, display_name, created_at, released_at, released_by FROM account_waitlist WHERE user_id = ? LIMIT 1"
    )
    .bind(userId)
    .first<AccountWaitlistRow>();
}

export async function releaseAccountFromWaitlist(
  db: D1Db,
  userId: string,
  releasedBy: string
): Promise<AccountWaitlistRow | null> {
  const before = await db
    .prepare(
      "SELECT user_id, email, display_name, created_at, released_at, released_by FROM account_waitlist WHERE user_id = ? LIMIT 1"
    )
    .bind(userId)
    .first<AccountWaitlistRow>();
  if (!before || before.released_at) return null;
  await db
    .prepare("UPDATE account_waitlist SET released_at = ?, released_by = ? WHERE user_id = ? AND released_at IS NULL")
    .bind(new Date().toISOString(), releasedBy, userId)
    .run();
  return { ...before, released_at: new Date().toISOString(), released_by: releasedBy };
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const WAITING_EMAIL_COOKIE = "zk_waiting_email";

export function buildWaitingEmailCookie(email: string): string {
  return `${WAITING_EMAIL_COOKIE}=${encodeURIComponent(email)}; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax`;
}

export function readWaitingEmail(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === WAITING_EMAIL_COOKIE) {
      try {
        const value = decodeURIComponent(rest.join("=") ?? "");
        return value && value.length <= 320 ? value : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const WAITING_COPY = {
  ja: {
    htmlLang: "ja",
    title: "ウェイティングリストに登録しました | ZUKAN",
    state: "待機中",
    heading: "ウェイティングリストに登録しました",
    lead: "招待の準備ができたら、登録したメールアドレスへ連絡します。連絡が届いたら、案内のリンクからアカウントを作れます。<br>それまでは、登録しなくても読める記録や場所のページを見られます。",
    emailLabel: "登録したメールアドレス",
    note: "このページはエラーではありません。申し込みは届いています。連絡先を変えたいときや困ったときは、フッターの「報告・リクエスト」から知らせてください。",
    home: "地域のトップへ戻る",
    relogin: "別のアカウントでログイン",
    reportLink: "報告・リクエスト",
  },
  en: {
    htmlLang: "en",
    title: "You are on the waitlist | ZUKAN",
    state: "Waiting",
    heading: "You joined the waiting list",
    lead: "When an invitation is ready, we will contact the email address you registered. Once it arrives, you can create your account from the link in that message.<br>Until then, you can read records and place pages without registering.",
    emailLabel: "Registered email",
    note: "This page is not an error. Your sign-up has arrived. If you need to change your contact email or something is wrong, let us know from the feedback link in the footer.",
    home: "Back to the community top",
    relogin: "Sign in with another account",
    reportLink: "Feedback",
  },
} as const;

export function renderWaitlistWaitingPage(options: { lang: "ja" | "en"; email?: string | null }): string {
  const copy = WAITING_COPY[options.lang];
  const prefix = `/${options.lang}`;
  const emailBlock = options.email
    ? `<div class="wl-mail"><div class="wl-mail-k">${copy.emailLabel}</div><div class="wl-mail-v">${escapeHtml(options.email)}</div></div>`
    : "";
  return `<!doctype html>
<html lang="${copy.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${copy.title}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;background:#F7F7F3;color:#17211B}
.wl-wrap{max-width:640px;margin:0 auto;padding:0 16px 48px}
.wl-header{display:flex;align-items:center;gap:10px;padding:14px 2px 10px;border-bottom:3px double #143F2E}
.wl-header img{width:38px;height:38px;display:block}
.wl-word{font-weight:900;letter-spacing:.14em;color:#245C3A;font-size:19px}
main{padding:34px 2px 0}
.wl-state{display:inline-block;font-size:12.5px;font-weight:700;color:#143F2E;border:1.5px solid #143F2E;border-radius:999px;padding:3px 12px}
h1{font-size:23px;font-weight:900;line-height:1.5;margin-top:16px;color:#143F2E}
.wl-lead{font-size:15px;line-height:1.85;margin-top:14px}
.wl-nowrap{white-space:nowrap}
.wl-mail{margin-top:20px;background:#fff;border:1px solid #DDE2DC;border-radius:10px;padding:14px 16px}
.wl-mail-k{font-size:12px;color:#55615A}
.wl-mail-v{font-size:15.5px;font-weight:700;margin-top:3px;overflow-wrap:anywhere}
.wl-note{font-size:13px;color:#55615A;margin-top:16px;line-height:1.8}
.wl-links{margin-top:28px;display:flex;gap:22px;flex-wrap:wrap}
.wl-links a{color:#143F2E;font-weight:700;font-size:14.5px}
</style>
</head>
<body>
<div class="wl-wrap">
<header class="wl-header"><img src="/assets/brand/zukan-symbol-v2.svg" alt=""><span class="wl-word">ZUKAN</span></header>
<main>
<span class="wl-state">${copy.state}</span>
<h1>${copy.heading}</h1>
<p class="wl-lead">${copy.lead}</p>
${emailBlock}
<p class="wl-note">${copy.note}</p>
<div class="wl-links"><a href="${prefix}/">${copy.home}</a><a href="${prefix}/login">${copy.relogin}</a></div>
</main>
</div>
</body>
</html>`;
}

export type WaitlistAdminNotice =
  | { kind: "released"; name: string }
  | { kind: "released-mail-failed"; name: string }
  | { kind: "resent"; name: string }
  | { kind: "resent-failed"; name: string };

export function renderWaitlistAdminPage(options: {
  rows: AccountWaitlistRow[];
  releasedRows?: AccountWaitlistRow[];
  notice?: WaitlistAdminNotice | null;
}): string {
  const rowsHtml = options.rows.length
    ? options.rows
        .map(
          (row) => `<tr>
<td>${escapeHtml(row.display_name)}</td>
<td>${escapeHtml(row.email)}</td>
<td>${escapeHtml(row.created_at.slice(0, 10))}</td>
<td><form method="post" action="/api/v1/admin/waitlist/release" data-waitlist-release="${escapeHtml(row.user_id)}"><button type="submit">解放する</button></form></td>
</tr>`
        )
        .join("\n")
    : `<tr><td colspan="4">待機中の人はいません。</td></tr>`;
  const releasedRows = options.releasedRows ?? [];
  const releasedRowsHtml = releasedRows.length
    ? releasedRows
        .map(
          (row) => `<tr>
<td>${escapeHtml(row.display_name)}</td>
<td>${escapeHtml(row.email)}</td>
<td>${escapeHtml((row.released_at ?? "").slice(0, 10))}</td>
<td><form method="post" action="/api/v1/admin/waitlist/resend-notification" data-waitlist-resend="${escapeHtml(row.user_id)}"><button type="submit" class="wa-resend">通知を送り直す</button></form></td>
</tr>`
        )
        .join("\n")
    : `<tr><td colspan="4">解放済みの人はいません。</td></tr>`;
  const notice = options.notice ?? null;
  const noticeHtml = notice
    ? notice.kind === "released"
      ? `<p class="wa-note">${escapeHtml(notice.name)} さんを解放しました。通知メールを送りました。</p>`
      : notice.kind === "released-mail-failed"
        ? `<p class="wa-note wa-warn">${escapeHtml(notice.name)} さんを解放しました。ただし通知メールは送れませんでした。下の「解放済み」から通知を送り直せます。</p>`
        : notice.kind === "resent"
          ? `<p class="wa-note">${escapeHtml(notice.name)} さんへ通知を送り直しました。</p>`
          : `<p class="wa-note wa-warn">${escapeHtml(notice.name)} さんへの通知を送り直せませんでした。時間をおいてもう一度試してください。</p>`
    : "";
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>ウェイティングリストの解放 | ZUKAN運営</title>
<style>
body{font-family:"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;background:#F7F7F3;color:#17211B;margin:0}
.wa-wrap{max-width:880px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:20px;color:#143F2E}
.wa-count{color:#55615A;font-size:13.5px;margin-top:6px}
.wa-note{background:#fff;border:1px solid #DDE2DC;border-radius:8px;padding:10px 14px;margin-top:14px}
.wa-warn{border-color:#a32920;color:#a32920;font-weight:700}
h2{font-size:16px;color:#143F2E;margin-top:32px}
.wa-resend{background:#fff;color:#143F2E;border:1.5px solid #143F2E}
table{width:100%;border-collapse:collapse;margin-top:16px;background:#fff}
th,td{border:1px solid #DDE2DC;padding:10px 12px;text-align:left;font-size:14px;vertical-align:top}
th{background:#F7F7F3;color:#143F2E}
button{background:#143F2E;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer;min-height:44px}
</style>
</head>
<body>
<div class="wa-wrap">
<h1>ウェイティングリストの解放</h1>
<p class="wa-count">待機中 ${options.rows.length} 件（古い順）</p>
${noticeHtml}
<table>
<thead><tr><th>名前</th><th>メールアドレス</th><th>登録日</th><th>操作</th></tr></thead>
<tbody>
${rowsHtml}
</tbody>
</table>
<h2>解放済み（通知の再送）</h2>
<p class="wa-count">通知メールが届いていないと言われたときは、ここから送り直せます。</p>
<table>
<thead><tr><th>名前</th><th>メールアドレス</th><th>解放日</th><th>操作</th></tr></thead>
<tbody>
${releasedRowsHtml}
</tbody>
</table>
</div>
<script>
document.querySelectorAll("[data-waitlist-release]").forEach((form)=>{
  form.addEventListener("submit", async (event)=>{
    event.preventDefault();
    const userId = form.getAttribute("data-waitlist-release");
    if(!userId) return;
    if(!confirm("この人を解放しますか？")) return;
    const response = await fetch("/api/v1/admin/waitlist/release", {method:"POST", headers:{"content-type":"application/json", accept:"application/json"}, body: JSON.stringify({userId})});
    const result = await response.json().catch(()=>null);
    if(response.ok && result && result.ok===true){ location.assign("/ja/admin/waitlist?released=" + encodeURIComponent(result.displayName || "") + (result.emailSent===false ? "&mail=failed" : "")); return; }
    alert("解放できませんでした。もう一度試してください。");
  });
});
document.querySelectorAll("[data-waitlist-resend]").forEach((form)=>{
  form.addEventListener("submit", async (event)=>{
    event.preventDefault();
    const userId = form.getAttribute("data-waitlist-resend");
    if(!userId) return;
    if(!confirm("この人へ通知メールを送り直しますか？")) return;
    const response = await fetch("/api/v1/admin/waitlist/resend-notification", {method:"POST", headers:{"content-type":"application/json", accept:"application/json"}, body: JSON.stringify({userId})});
    const result = await response.json().catch(()=>null);
    if(response.ok && result && result.ok===true){ location.assign("/ja/admin/waitlist?resent=" + encodeURIComponent(result.displayName || "") + (result.emailSent===false ? "&mail=failed" : "")); return; }
    alert("通知を送り直せませんでした。もう一度試してください。");
  });
});
</script>
</body>
</html>`;
}
