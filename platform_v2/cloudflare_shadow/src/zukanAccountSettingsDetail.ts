import type { Env } from "./core/env";
import { escapeHtml, json } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { listSavedItems } from "./savedItems";
import { isAutoAssignedFieldName } from "./zukanEntryScreens";
import { ZUKAN_SUBPAGE_CSS, renderSubpageHeader, renderSubpageRow } from "./zukanSubpageUi";

export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "";
  const local = email.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length))}***${email.slice(at)}`;
}

async function loadLoginMethods(coreDb: Env["CORE_DB"] | null | undefined, userId: string): Promise<{ email: string; password: boolean; google: boolean } | null> {
  if (!coreDb) return null;
  try {
    const u = await coreDb
      .prepare(`SELECT email, password_hash FROM auth_users WHERE user_id = ?`)
      .bind(userId)
      .first<{ email: string | null; password_hash: string | null }>();
    const g = await coreDb
      .prepare(`SELECT 1 AS x FROM oauth_accounts WHERE user_id = ? AND provider = 'google' LIMIT 1`)
      .bind(userId)
      .first<{ x: number }>()
      .catch(() => null);
    return { email: u?.email ?? "", password: Boolean(u?.password_hash), google: Boolean(g) };
  } catch {
    return null;
  }
}

export type SettingsDetailSection = "edit" | "notifications" | "account";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  hasAvatar?: boolean;
  banned?: boolean;
} | null;

type SettingsRow = {
  display_name: string;
  bio: string;
  notify_comments: number;
  notify_events: number;
  notify_name_proposals: number;
  notify_saved_places: number;
  notify_org_link_results: number;
  notify_email: number;
  default_record_visibility?: string | null;
};

const NOTIFY_COLUMNS = [
  "notify_name_proposals",
  "notify_saved_places",
  "notify_org_link_results",
  "notify_email",
] as const;

async function ensureTable(db: Env["OBS_DB"]) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_account_settings (
        user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        notify_comments INTEGER NOT NULL DEFAULT 1,
        notify_events INTEGER NOT NULL DEFAULT 1,
        notify_name_proposals INTEGER NOT NULL DEFAULT 1,
        notify_saved_places INTEGER NOT NULL DEFAULT 1,
        notify_org_link_results INTEGER NOT NULL DEFAULT 1,
        notify_email INTEGER NOT NULL DEFAULT 1,
        default_record_visibility TEXT NOT NULL DEFAULT 'public',
        updated_at TEXT NOT NULL
      )`
    )
    .run()
    .catch(() => null);
  for (const column of NOTIFY_COLUMNS) {
    await db
      .prepare(`ALTER TABLE user_account_settings ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 1`)
      .run()
      .catch(() => null);
  }
  await db
    .prepare(`ALTER TABLE user_account_settings ADD COLUMN default_record_visibility TEXT NOT NULL DEFAULT 'public'`)
    .run()
    .catch(() => null);
}

export async function handleSaveAccountSettingsDetail(
  request: Request,
  session: SessionLike,
  db: Env["OBS_DB"],
  coreDb?: Env["CORE_DB"] | null
): Promise<Response> {
  if (!session?.userId) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const payload = (await request.json().catch(() => null)) as {
    section?: unknown;
    displayName?: unknown;
    bio?: unknown;
    notifyComments?: unknown;
    notifyEvents?: unknown;
    notifyNameProposals?: unknown;
    notifySavedPlaces?: unknown;
    notifyOrgLinkResults?: unknown;
    notifyEmail?: unknown;
    defaultRecordVisibility?: unknown;
  } | null;

  const section =
    payload?.section === "profile" || payload?.section === "notifications"
      ? payload.section
      : "profile";

  await ensureTable(db);
  const existing = await db
    .prepare(
      `SELECT * FROM user_account_settings WHERE user_id = ?`
    )
    .bind(session.userId)
    .first<SettingsRow>()
    .catch(() => null);

  const displayName =
    typeof payload?.displayName === "string"
      ? payload.displayName.trim().slice(0, 80)
      : existing?.display_name ?? session.displayName ?? "";
  const bio =
    typeof payload?.bio === "string"
      ? payload.bio.trim().slice(0, 400)
      : existing?.bio ?? "";
  const notifyComments =
    typeof payload?.notifyComments === "boolean"
      ? payload.notifyComments
        ? 1
        : 0
      : existing?.notify_comments ?? 1;
  const notifyEvents =
    typeof payload?.notifyEvents === "boolean"
      ? payload.notifyEvents
        ? 1
        : 0
      : existing?.notify_events ?? 1;
  const boolOr = (value: unknown, fallback: number | undefined) =>
    typeof value === "boolean" ? (value ? 1 : 0) : fallback ?? 1;
  const notifyNameProposals = boolOr(payload?.notifyNameProposals, existing?.notify_name_proposals);
  const notifySavedPlaces = boolOr(payload?.notifySavedPlaces, existing?.notify_saved_places);
  const notifyOrgLinkResults = boolOr(payload?.notifyOrgLinkResults, existing?.notify_org_link_results);
  const notifyEmail = boolOr(payload?.notifyEmail, existing?.notify_email);
  const defaultRecordVisibility =
    payload?.defaultRecordVisibility === "private"
      ? "private"
      : payload?.defaultRecordVisibility === "public"
        ? "public"
        : existing?.default_record_visibility === "private"
          ? "private"
          : "public";

  await db
    .prepare(
      `INSERT INTO user_account_settings (user_id, display_name, bio, notify_comments, notify_events, notify_name_proposals, notify_saved_places, notify_org_link_results, notify_email, default_record_visibility, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         display_name = excluded.display_name,
         bio = excluded.bio,
         notify_comments = excluded.notify_comments,
         notify_events = excluded.notify_events,
         notify_name_proposals = excluded.notify_name_proposals,
         notify_saved_places = excluded.notify_saved_places,
         notify_org_link_results = excluded.notify_org_link_results,
         notify_email = excluded.notify_email,
         default_record_visibility = excluded.default_record_visibility,
         updated_at = excluded.updated_at`
    )
    .bind(session.userId, displayName, bio, notifyComments, notifyEvents, notifyNameProposals, notifySavedPlaces, notifyOrgLinkResults, notifyEmail, defaultRecordVisibility, new Date().toISOString())
    .run();

  const syncDisplayName = typeof payload?.displayName === "string" && Boolean(displayName);
  const syncBio = typeof payload?.bio === "string";
  if (coreDb && section === "profile" && (syncDisplayName || syncBio)) {
    const statements = [];
    if (syncDisplayName) {
      statements.push(
        coreDb.prepare("UPDATE auth_users SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?").bind(displayName, session.userId),
        coreDb.prepare("UPDATE auth_sessions SET display_name = ? WHERE user_id = ?").bind(displayName, session.userId),
        coreDb.prepare("UPDATE user_profiles SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?").bind(displayName, session.userId)
      );
    }
    if (syncBio) {
      // Single source for the event-page "ひとこと": keep CORE_DB.user_profiles.profile_bio in step with the settings bio.
      statements.push(
        coreDb
          .prepare(
            `INSERT INTO user_profiles (user_id, display_name, profile_bio, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id) DO UPDATE SET profile_bio = excluded.profile_bio, updated_at = CURRENT_TIMESTAMP`
          )
          .bind(session.userId, displayName || session.displayName || "", bio)
      );
    }
    await coreDb.batch(statements);
  }

  return json({ ok: true, section, saved: true });
}

export async function handleAccountSettingsDetailRoute(
  section: SettingsDetailSection,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"],
  coreDb?: Env["CORE_DB"] | null
): Promise<Response> {
  if (!session?.userId) {
    const html = renderZukanCommonShell({
      title: "設定 | ikimon",
      lang,
      activeNav: "profile",
      authenticated: false,
      bodyHtml: `<section class="zt-hub-card" data-profile-view="i8-i9-i11" data-settings-section="${section}" data-account-settings-auth-required="1">
        <h1>アカウント設定</h1>
        <p>設定を変更するにはログインしてください。</p>
        <a class="zt-btn-capture" href="/${lang}/login">ログイン</a>
      </section>`,
    });
    return new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const row = await db
    .prepare(
      `SELECT * FROM user_account_settings WHERE user_id = ?`
    )
    .bind(session.userId)
    .first<SettingsRow>()
    .catch(() => null);

  const displayName = row?.display_name || session.displayName || "";
  const bio = row?.bio || "";
  const defaultRecordVisibility = row?.default_record_visibility === "private" ? "private" : "public";
  const notifyEvents = (row?.notify_events ?? 1) === 1;
  const notifyNameProposals = (row?.notify_name_proposals ?? 1) === 1;
  const notifySavedPlaces = (row?.notify_saved_places ?? 1) === 1;
  const notifyOrgLinkResults = (row?.notify_org_link_results ?? 1) === 1;
  const notifyEmail = (row?.notify_email ?? 1) === 1;

  let savedPlacesNote = "保存した場所に新しい記録が入ったら知らせます";
  if (section === "notifications" && session.userId) {
    try {
      const saved = await listSavedItems(db as never, session.userId, { limit: 50 });
      const places = (saved.items ?? []).filter((item) => item.kind === "place");
      if (places.length === 1) {
        savedPlacesNote = places[0]!.title;
      } else if (places.length > 1) {
        savedPlacesNote = `${places[0]!.title} など ${places.length}か所`;
      }
    } catch {
      // Keep the plain note when saved places cannot be read.
    }
  }

  const navTabs = (
    [
      { key: "edit", label: "プロフィール" },
      { key: "notifications", label: "通知" },
      { key: "account", label: "アカウント" },
    ] as const
  )
    .map((t) => {
      const active = t.key === section;
      return `<a class="zt-as-tab${active ? " is-active" : ""}" href="/${lang}/profile/settings/${t.key}"${active ? ' aria-current="page"' : ""}>${t.label}</a>`;
    })
    .join("");

  const isEn = lang !== "ja";
  const initial = (displayName.trim() || "自分").slice(0, 1);
  const chevron = '<svg class="zt-sp-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const linkRow = (href: string, title: string, meta: string) =>
    `<li><a class="zt-sp-row" href="${escapeHtml(href)}"><span class="zt-sp-body"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(meta)}</small></span>${chevron}</a></li>`;

  let panelHtml = "";
  let heading = "プロフィール";
  if (section === "edit") {
    panelHtml = `<form class="zt-sp" data-settings-form="profile" style="gap:20px">
      <div style="display:flex;align-items:center;gap:16px">${session.hasAvatar ? `<span class="zt-sp-avatar" data-avatar-preview="1" style="background-image:url(&quot;/api/v1/profile/avatar/me&quot;);background-size:cover;background-position:center;color:transparent" aria-hidden="true"></span>` : `<span class="zt-sp-avatar" data-avatar-preview="1" aria-hidden="true">${escapeHtml(initial)}</span>`}<button type="button" class="zt-sp-avatar-pick" data-avatar-pick="1">${isEn ? "Change icon" : "アイコンを変える"}</button><input type="file" accept="image/*" data-avatar-input="1" hidden /><span class="zt-sp-lead" data-avatar-status role="status" aria-live="polite"></span></div><p data-avatar-hint="1" style="margin:8px 0 0;color:#55615a;font-size:14px;line-height:1.6">${isEn ? "PNG or JPEG, up to 5 MB. Cropped to a square." : "PNG・JPEG、5MBまで。正方形に切り抜かれます。"}</p>
      <label class="zt-sp-field">
        <span>フィールドネーム</span>
        <input class="zt-sp-input" type="text" name="displayName" maxlength="80" value="${escapeHtml(displayName)}" />
        ${isAutoAssignedFieldName(displayName) ? `<small class="zt-sp-lead" data-fieldname-auto-hint>${isEn ? "This is still a temporary name. Choose the name everyone will see." : "いまは仮の名前です。みんなに表示される名前を決めましょう。"}</small>` : ""}
        <small class="zt-sp-lead">ほかの人に見えるのは、この名前だけです。本名は登録しません。</small>
      </label>
      <label class="zt-sp-field">
        <span>自己紹介</span>
        <textarea class="zt-sp-input" name="bio" rows="4" maxlength="400">${escapeHtml(bio)}</textarea>
      </label>
      <label class="zt-sp-field" id="record-default">
        <span>記録の既定</span>
        <select class="zt-sp-input" name="defaultRecordVisibility">
          <option value="public"${defaultRecordVisibility !== "private" ? " selected" : ""}>公開する</option>
          <option value="private"${defaultRecordVisibility === "private" ? " selected" : ""}>非公開にする</option>
        </select>
        <small class="zt-sp-lead">新しく記録するときの既定です。1件ずつ変えることもできます。</small>
      </label>
      <ul class="zt-sp-list">${linkRow(`/${lang}/profile/public-settings`, "公開の範囲", "ほかの人に何が見えるかを決めます")}</ul>
      <button class="zt-sp-primary" type="submit">保存する</button>
      <p class="zt-sp-lead" data-settings-status role="status" aria-live="polite"></p>
    </form>`;
  } else if (section === "notifications") {
    heading = "通知";
    panelHtml = `<form class="zt-sp" data-settings-form="notifications" style="gap:12px">
      <label class="zt-sp-toggle">
        <span><strong>自分の記録への名前の提案</strong><small>提案があったら知らせます（受け取るかどうかは任意です）</small></span>
        <input type="checkbox" name="notifyNameProposals"${notifyNameProposals ? " checked" : ""} />
      </label>
      <label class="zt-sp-toggle">
        <span><strong>保存した場所の新しい記録</strong><small>${escapeHtml(savedPlacesNote)}</small></span>
        <input type="checkbox" name="notifySavedPlaces"${notifySavedPlaces ? " checked" : ""} />
      </label>
      <label class="zt-sp-toggle">
        <span><strong>イベントの前日お知らせ</strong><small>参加予定のイベントだけ</small></span>
        <input type="checkbox" name="notifyEvents"${notifyEvents ? " checked" : ""} />
      </label>
      <label class="zt-sp-toggle">
        <span><strong>団体ページへのつなぎの結果</strong><small>許可されたかどうかを知らせます</small></span>
        <input type="checkbox" name="notifyOrgLinkResults"${notifyOrgLinkResults ? " checked" : ""} />
      </label>
      <label class="zt-sp-toggle">
        <span><strong>お知らせメール</strong><small>大事なお知らせをメールでも受け取る</small></span>
        <input type="checkbox" name="notifyEmail"${notifyEmail ? " checked" : ""} />
      </label>
      <button class="zt-sp-primary" type="submit">通知設定を保存</button>
      <p class="zt-sp-lead" data-settings-status role="status" aria-live="polite"></p>
    </form>`;
  } else {
    heading = "アカウント";
    const login = await loadLoginMethods(coreDb, session.userId);
    const methods = login ? [login.password ? "パスワード" : "", login.google ? "Google" : ""].filter(Boolean).join("・") : "";
    const infoRow = (label: string, value: string, attr: string) =>
      `<li><div class="zt-sp-row" ${attr}><span class="zt-sp-body"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(value)}</small></span></div></li>`;
    const emailMasked = login?.email ? maskEmail(login.email) : "";
    const accountRows = [
      emailMasked ? infoRow("メールアドレス", emailMasked, 'data-account-email="1"') : "",
      methods ? infoRow("ログイン方法", methods, 'data-account-login-methods="1"') : "",
    ].join("");
    panelHtml = `${accountRows ? `<ul class="zt-sp-list" data-account-info="1">${accountRows}</ul>` : ""}<ul class="zt-sp-list">
      ${linkRow(`/${lang}/profile/public-settings`, "公開範囲の設定", "プロフィールを公開するかどうか")}
      ${linkRow(`/${lang}/profile/linked-saved`, "つないだ先・保存したもの", "保存した場所やイベント")}
      ${linkRow(`/${lang}/profile/settings`, "表示言語・退会", "言語の切り替えと退会の確認")}
    </ul>
    <h2 class="zt-sp-title" style="font-size:1.125rem;margin:20px 0 0">そのほか</h2>
    <ul class="zt-sp-list">
      ${linkRow(`/${lang}/terms`, "利用規約", "ご利用にあたってのお約束")}
      ${linkRow(`/${lang}/privacy`, "プライバシーポリシー", "写真や位置の扱い")}
      ${linkRow(`/${lang}/profile/settings/withdraw`, "退会する", "記録の扱いを選んで退会します")}
    </ul>`;
  }

  const settingsScript = `<script>(()=>{document.querySelectorAll("[data-settings-form]").forEach((form)=>{form.addEventListener("submit",async(e)=>{e.preventDefault();const kind=form.getAttribute("data-settings-form");const status=form.querySelector("[data-settings-status]");const button=form.querySelector("button[type=submit]");const body=kind==="notifications"?{section:"notifications",notifyNameProposals:form.elements.notifyNameProposals.checked,notifySavedPlaces:form.elements.notifySavedPlaces.checked,notifyEvents:form.elements.notifyEvents.checked,notifyOrgLinkResults:form.elements.notifyOrgLinkResults.checked,notifyEmail:form.elements.notifyEmail.checked}:{section:"profile",displayName:form.elements.displayName.value,bio:form.elements.bio.value,defaultRecordVisibility:form.elements.defaultRecordVisibility?form.elements.defaultRecordVisibility.value:undefined};if(button)button.disabled=true;try{const res=await fetch("/api/v1/profile/settings-detail",{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify(body)});if(!res.ok)throw new Error("failed");if(status)status.textContent="保存しました。";}catch{if(status)status.textContent="保存できませんでした。もう一度試してください。";}finally{if(button)button.disabled=false;}});});})();</script>`;

  const avatarScript = section === "edit" ? `<script>(()=>{const pick=document.querySelector("[data-avatar-pick]");const input=document.querySelector("[data-avatar-input]");const status=document.querySelector("[data-avatar-status]");if(!pick||!input)return;const say=(m)=>{if(status)status.textContent=m;};pick.addEventListener("click",()=>input.click());input.addEventListener("change",()=>{const file=input.files&&input.files[0];if(!file)return;if(file.type.indexOf("image/")!==0){say(${JSON.stringify(isEn ? "Please choose an image." : "画像を選んでください。")});return;}if(file.size>5*1024*1024){say(${JSON.stringify(isEn ? "Choose an image under 5 MB." : "アイコンは5MB以下の画像にしてください。")});return;}const url=URL.createObjectURL(file);const img=new Image();img.onload=async()=>{try{const side=Math.min(img.naturalWidth,img.naturalHeight);const canvas=document.createElement("canvas");canvas.width=256;canvas.height=256;const ctx=canvas.getContext("2d");ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,256,256);const dataUrl=canvas.toDataURL("image/png");const res=await fetch("/api/v1/profile/avatar",{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify({avatar:{mimeType:"image/png",base64Data:dataUrl.split(",")[1]}})});if(!res.ok)throw new Error("failed");const preview=document.querySelector("[data-avatar-preview]");if(preview){preview.style.backgroundImage="url("+dataUrl+")";preview.style.backgroundSize="cover";preview.style.backgroundPosition="center";preview.style.color="transparent";}say(${JSON.stringify(isEn ? "Icon updated." : "アイコンを変えました。")});}catch{say(${JSON.stringify(isEn ? "Could not update the icon." : "アイコンを変えられませんでした。")});}finally{URL.revokeObjectURL(url);input.value="";}};img.onerror=()=>{say(${JSON.stringify(isEn ? "Could not read the image." : "画像を読み込めませんでした。")});URL.revokeObjectURL(url);};img.src=url;});})();</script>` : "";

  const body = `<style>${ZUKAN_SUBPAGE_CSS}
    .zt-as-tabs{display:flex;flex-wrap:nowrap;overflow-x:auto;gap:8px;scrollbar-width:none}
    .zt-as-tab,.zt-as-tab:visited{flex:none;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid #dde2dc;background:#fff;color:#17251b;text-decoration:none;font-weight:700;display:inline-flex;align-items:center;white-space:nowrap}
    .zt-as-tab.is-active,.zt-as-tab.is-active:visited{background:#143F2E;border-color:#143F2E;color:#fff}
    .zt-sp-avatar-pick{min-height:44px;padding:0 16px;border-radius:999px;border:1px solid #143F2E;background:#fff;color:#143F2E;font:inherit;font-weight:700;white-space:nowrap;cursor:pointer}
    .zt-sp-avatar{display:grid;place-items:center;width:64px;height:64px;border-radius:50%;background:#143F2E;color:#fff;font-size:1.75rem;font-weight:700}
    .zt-sp-toggle{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:72px;padding:14px 0;border-bottom:1px solid #dde2dc}
    .zt-sp-toggle span{display:grid;gap:2px}.zt-sp-toggle small{color:#55615a}
    .zt-sp-toggle input{width:28px;height:28px;accent-color:#143F2E;flex:none}
  </style>
  <section class="zt-sp" data-profile-view="i8-i9-i11" data-settings-section="${section}">
    ${renderSubpageHeader({ title: heading, backHref: `/${lang}/profile`, backLabel: "自分に戻る" })}
    <nav class="zt-as-tabs" aria-label="設定メニュー">${navTabs}</nav>
    ${panelHtml}
  </section>${settingsScript}${avatarScript}`;

  const html = renderZukanCommonShell({
    title: "設定 | ikimon",
    lang,
    activeNav: "profile",
    authenticated: true,
    displayName: session.displayName ?? null,
    avatarUrl: session.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: body,
  });
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
