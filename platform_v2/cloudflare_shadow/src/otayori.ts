import { ZUKAN_SHELL_CSS, renderZukanChrome } from "./zukanShellChrome";

export const OTAYORI_STATUSES = [
  "received",
  "triaging",
  "in_progress",
  "waiting_user",
  "replied",
  "resolved",
  "closed",
] as const;

export type OtayoriStatus = (typeof OTAYORI_STATUSES)[number];

export const OTAYORI_STATUS_LABELS: Record<OtayoriStatus, string> = {
  received: "受け付けました",
  triaging: "読みました",
  in_progress: "対応します",
  waiting_user: "検討中",
  replied: "お返事しました",
  resolved: "対応しました",
  closed: "見送り",
};

export interface OtayoriLetterRow {
  letter_id: string;
  user_id: string;
  sender_name: string;
  body: string;
  page_path: string;
  status: OtayoriStatus;
  reply_text: string | null;
  replied_at: string | null;
  created_at: string;
  updated_at: string;
}

type OtayoriPrepared = {
  bind(...values: unknown[]): { run(): Promise<unknown> };
  run(): Promise<unknown>;
};

export type OtayoriDb = {
  prepare(sql: string): OtayoriPrepared;
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

/** Ensure the zukan_otayori_letters table exists without running new migrations. */
export async function ensureOtayoriTable(db: OtayoriDb): Promise<void> {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS zukan_otayori_letters (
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
    )`
  ).run();
}

/** Store only the route pathname (no query string, hash, origin, or PII). */
export function sanitizeOtayoriPagePath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  if (!trimmed || trimmed.startsWith("//")) return "/";
  try {
    const parsed = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : trimmed.startsWith("/")
        ? new URL(trimmed, "https://zukan.invalid")
        : null;
    if (!parsed) return "/";
    const pathname = parsed.pathname.replace(/\/{2,}/g, "/");
    return (pathname.startsWith("/") ? pathname : `/${pathname}`).slice(0, 200) || "/";
  } catch {
    return "/";
  }
}

/** Compute the UTC ISO cutoff 12 months before now for otayori retention. */
export function otayoriRetentionCutoff(now: Date = new Date()): string {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 12);
  return cutoff.toISOString();
}

/** Delete otayori letters whose last interaction is more than 12 months old. */
export async function purgeExpiredOtayoriLetters(
  db: OtayoriDb,
  now: Date = new Date()
): Promise<number> {
  try {
    await ensureOtayoriTable(db);
    const cutoff = otayoriRetentionCutoff(now);
    const res = await db.prepare(
      `DELETE FROM zukan_otayori_letters
        WHERE max(COALESCE(replied_at, created_at), COALESCE(updated_at, created_at), created_at) < ?`
    ).bind(cutoff).run() as { meta?: { changes?: number } } | undefined;
    return Number(res?.meta?.changes ?? 0);
  } catch {
    return 0;
  }
}

export function normalizeOtayoriStatus(raw: unknown): OtayoriStatus | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return (OTAYORI_STATUSES as readonly string[]).includes(trimmed) ? (trimmed as OtayoriStatus) : null;
}

/**
 * NOCOSIL おたより仕様: 通知は「お返事あり (replied)」のときだけ送る。
 */
export function shouldNotifyOtayoriStatus(status: OtayoriStatus): boolean {
  return status === "replied";
}

export function shouldShowOtayoriButton(context: {
  pathname?: string;
  isCamera?: boolean;
  isFullscreenMap?: boolean;
}): boolean {
  if (context.isCamera || context.isFullscreenMap) return false;
  const pathname = (context.pathname ?? "").replace(/^\/(ja|en|es|pt-br)(?=\/|$)/, "") || "/";
  if (pathname === "/record" || pathname.startsWith("/record/")) return false;
  if (pathname === "/map" || pathname.startsWith("/map/")) return false;
  return true;
}

export function renderOtayoriFloatingButton(_options: {
  lang?: string;
  pathname?: string;
  isCamera?: boolean;
  isFullscreenMap?: boolean;
} = {}): string {
  // Floating FAB removed by owner decision (11/25): placed in PC sidebar and mobile profile/menu instead.
  return "";
}

export function renderOtayoriPage(options: {
  lang?: string;
  authenticated: boolean;
  letters: OtayoriLetterRow[];
  fromPath?: string;
  sent?: boolean;
  deleted?: boolean;
  error?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
}): string {
  const lang = options.lang === "ja" ? "ja" : "en";
  const chromeLang = options.lang === "es" || options.lang === "pt-br" || options.lang === "en" ? options.lang : "ja";
  const safeFromPath = sanitizeOtayoriPagePath(options.fromPath);
  const chrome = renderZukanChrome({
    lang: chromeLang,
    activeNav: "profile",
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: `/${chromeLang}/otayori`,
  });
  const statusHtml = options.sent
    ? `<p class="otayori-status-line" role="status">${lang === "en" ? "Thanks, we received your letter. We will notify you only when there is a reply." : "おたよりを受け付けました。お返事したときだけお知らせします。"}</p>`
    : options.deleted
      ? `<p class="otayori-status-line" role="status">${lang === "en" ? "Letter deleted." : "おたよりを削除しました。"}</p>`
      : options.error === "empty"
        ? `<p class="otayori-status-line otayori-status-error" role="alert">${lang === "en" ? "Please enter a message." : "内容を入力してください。"}</p>`
        : "";
  const lettersHtml = options.letters.length
    ? `<ul class="otayori-list">${options.letters
        .map((row) => {
          const badge = OTAYORI_STATUS_LABELS[row.status] ?? row.status;
          const replyHtml = row.reply_text
            ? `<div class="otayori-reply"><strong>${lang === "en" ? "Reply" : "お返事"}:</strong> ${escapeHtml(row.reply_text)}</div>`
            : "";
          const deleteHtml = options.authenticated
            ? `<form class="otayori-delete-form" method="post" action="/api/v1/otayori/${escapeHtml(encodeURIComponent(row.letter_id))}/delete">
                <input type="hidden" name="lang" value="${escapeHtml(chromeLang)}">
                <button type="submit" class="otayori-delete-btn" data-otayori-delete="${escapeHtml(row.letter_id)}">${lang === "en" ? "Delete" : "削除"}</button>
              </form>`
            : "";
          return `<li class="otayori-item" data-otayori-id="${escapeHtml(row.letter_id)}">
            <div class="otayori-meta"><span class="otayori-status" data-status="${escapeHtml(row.status)}">${escapeHtml(badge)}</span><div class="otayori-meta-right"><time>${escapeHtml(row.created_at.slice(0, 10))}</time>${deleteHtml}</div></div>
            <p>${escapeHtml(row.body)}</p>
            ${replyHtml}
          </li>`;
        })
        .join("")}</ul>`
    : `<p class="otayori-empty">${lang === "en" ? "No letters sent yet." : "まだ送ったおたよりはありません。"}</p>`;

  const formHtml = options.authenticated
    ? `<form class="otayori-form" method="post" action="/api/v1/otayori" data-otayori-form>
        <label for="otayori-body">${lang === "en" ? "Message" : "ひとこと"}</label>
        <textarea id="otayori-body" name="body" rows="4" maxlength="1000" required placeholder="${lang === "en" ? "Share a quick note or something you noticed..." : "気づいたことやひとことをどうぞ"}"></textarea>
        <input type="hidden" name="pagePath" value="${escapeHtml(safeFromPath)}">
        <button type="submit">${lang === "en" ? "Send letter" : "おたよりを送る"}</button>
      </form>`
    : `<p class="otayori-login">${lang === "en" ? "Please sign in to send a letter and receive replies." : "おたよりを送ってお返事を見るにはログインが必要です。"} <a href="/ja/login?redirect=%2Fja%2Fotayori">${lang === "en" ? "Sign in" : "ログインする"}</a></p>`;

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${lang === "en" ? "Letters" : "おたより"} | ZUKAN</title>
  <style>
    ${ZUKAN_SHELL_CSS}
    .otayori-col{max-width:720px;margin:0 auto;padding:6px 0 32px;display:grid;gap:18px}
    .otayori-status-line{margin:0;padding:10px 12px;border-radius:10px;background:#eef7f1;color:#245c3a;font-weight:700}
    .otayori-status-error{background:#fdeeee;color:#8a1f1f}
    .otayori-card{background:#fff;border:1px solid #d7dfd8;border-radius:14px;padding:18px;display:grid;gap:12px}
    .otayori-form{display:grid;gap:10px}
    .otayori-form textarea{width:100%;padding:10px 12px;border:1px solid #c5d1c8;border-radius:10px;font:inherit}
    .otayori-form button{min-height:44px;padding:0 18px;border:0;border-radius:10px;background:#245c3a;color:#fff;font:inherit;font-weight:800;cursor:pointer;justify-self:start}
    .otayori-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
    .otayori-item{padding:12px 14px;border:1px solid #e1e8e2;border-radius:10px;background:#fafcf9;display:grid;gap:6px}
    .otayori-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;color:#55615a}
    .otayori-meta-right{display:flex;align-items:center;gap:8px}
    .otayori-delete-form{margin:0}
    .otayori-delete-btn{min-height:32px;padding:0 10px;border:1px solid #c5d1c8;border-radius:8px;background:#fff;color:#55615a;font:inherit;font-size:12px;font-weight:700;cursor:pointer}
    .otayori-status{display:inline-flex;padding:2px 8px;border-radius:999px;background:#e8f2ec;color:#245c3a;font-weight:800}
    .otayori-reply{padding:8px 10px;border-radius:8px;background:#eef7f1;font-size:14px}
    .otayori-note{margin:0;font-size:14px;color:#55615a}
    .otayori-col>*,.otayori-card>*,.otayori-list>*,.otayori-item>*{min-width:0}.otayori-item p{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}
  </style>
</head>
<body>
  <div class="zt-shell">
  ${chrome.sidebarHtml}
  <div>
  ${chrome.topbarHtml}
  <main class="zt-main" data-zukan-otayori-page="1"><div class="otayori-col">
    <section class="otayori-card">
      ${statusHtml}
      <h1>${lang === "en" ? "Letters" : "おたより"}</h1>
      <p class="otayori-note">${lang === "en" ? "Notifications are sent only when there is a reply." : "読みました・検討中などの途中経過では通知せず、お返事したときだけお知らせします。"}</p>
      ${formHtml}
    </section>
    <section class="otayori-card">
      <h2>${lang === "en" ? "Your letters" : "これまでのおたより"}</h2>
      ${lettersHtml}
    </section>
  </div></main>
  </div>
  </div>
  ${chrome.bottomNavHtml}
</body>
</html>`;
}
