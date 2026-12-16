import type { Env } from "./core/env";

type D1Db = Env["CORE_DB"];

const WAITLIST_CREATE_SQL =
  "CREATE TABLE IF NOT EXISTS zukan_waitlist (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, locale TEXT NOT NULL, source_path TEXT NOT NULL, created_at INTEGER NOT NULL)";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const REGISTER_MIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';

const REGISTER_CSS = `
    .ze-mode-register{--bg:#F7F7F3;--surface:#fff;--ink:#17211B;--muted:#55615A;--green:#143F2E;--line:rgba(85,97,90,.22)}
    .ze-lead{margin:0;font-size:14px;color:var(--muted)}
    .ze-note{margin:0;font-size:13px;color:var(--muted)}
    .ze-field{display:flex;align-items:center;gap:8px}
    .ze-field input{flex:1;min-width:0;width:auto}
    .ze-mic{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:var(--green);cursor:pointer}
    .ze-mic[hidden]{display:none}
    .ze-mic svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    .ze-mode-register .ze-form input{border-color:var(--line);color:var(--ink)}
    .ze-mode-register .ze-form input::placeholder{color:var(--muted);opacity:.9}
    .ze-check{display:flex;align-items:flex-start;gap:8px;font-size:14px}
    .ze-check input{flex:none;width:18px;height:18px;min-height:0;margin:2px 0 0;padding:0;accent-color:var(--green)}
    .ze-check label{display:block;font-weight:400;line-height:1.6}
    .ze-check a,.ze-check a:visited{color:var(--green);text-decoration:underline;text-underline-offset:2px}
    .ze-status[data-tone="ok"]{color:var(--green);font-weight:700}
    .ze-status[data-tone="error"]{color:#a32920}
    .ze-form button[disabled]{opacity:.55;cursor:default}
    .ze-after{margin:0;font-size:13px;color:var(--muted)}
`;

function renderRegisterScript(lang: "ja" | "en"): string {
  const messages = lang === "en"
    ? {
        available: "Available",
        taken: "This name is taken",
        invalid: "This name can't be used",
        agree: "Please agree to the Terms of Use and Privacy Policy",
        generic: "Couldn't register. Please try again.",
        errors: {
          email_already_registered: "This email address is already registered",
          field_name_taken: "This name is taken",
          password_too_short: "Password must be 8 characters or more",
          rate_limited: "Please wait a moment and try again",
          invalid_email: "Check the email address format",
          display_name_required: "Check your name",
          invalid_field_name: "Check your name",
        },
      }
    : {
        available: "使えます",
        taken: "この名前は使われています",
        invalid: "この名前は使えません",
        agree: "利用規約とプライバシーポリシーへの同意が必要です",
        generic: "登録できませんでした。もう一度お試しください",
        errors: {
          email_already_registered: "このメールアドレスはすでに登録されています",
          field_name_taken: "この名前は使われています",
          password_too_short: "パスワードは8文字以上にしてください",
          rate_limited: "少し時間をおいてからもう一度どうぞ",
          invalid_email: "メールアドレスの形式を確認してください",
          display_name_required: "名前を確認してください",
          invalid_field_name: "名前を確認してください",
        },
      };
  const payload = JSON.stringify(messages).replace(/</g, "\\u003c");
  return `<script>(()=>{
  const form=document.querySelector("[data-entry-register-form]");
  if(!form)return;
  const input=form.querySelector("[data-field-name-input]");
  const status=form.querySelector("[data-field-name-status]");
  const submit=form.querySelector('button[type="submit"]');
  const terms=form.querySelector("[data-terms-agree]");
  if(!input||!status||!submit||!terms)return;
  const t=${payload};
  let timer=0;
  let requestId=0;
  let nameState="idle";
  const setStatus=(message,tone)=>{
    status.textContent=message||"";
    if(tone){status.setAttribute("data-tone",tone);}
    else{status.removeAttribute("data-tone");}
  };
  const checkName=async()=>{
    const name=input.value.trim();
    if(!name){requestId+=1;nameState="idle";setStatus("");return;}
    const id=++requestId;
    nameState="checking";
    setStatus("");
    try{
      const response=await fetch("/api/v1/auth/field-name/check?name="+encodeURIComponent(name),{headers:{accept:"application/json"}});
      const result=await response.json().catch(()=>null);
      if(id!==requestId)return;
      if(result&&result.ok===true&&result.available===true){nameState="available";setStatus(t.available,"ok");return;}
      if(result&&result.ok===true&&result.available===false){nameState="taken";setStatus(t.taken,"error");return;}
      nameState="invalid";
      setStatus(t.invalid,"error");
    }catch{
      if(id!==requestId)return;
      nameState="idle";
      setStatus("");
    }
  };
  const schedule=()=>{
    clearTimeout(timer);
    timer=setTimeout(checkName,300);
  };
  input.addEventListener("input",()=>{
    requestId+=1;
    nameState="idle";
    setStatus("");
    if(input.value.trim()){schedule();}
    else{clearTimeout(timer);}
  });
  const mic=form.querySelector("[data-field-name-mic]");
  if(mic){
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Recognition){mic.hidden=true;}
    else{
      mic.hidden=false;
      mic.addEventListener("click",()=>{
        const recognition=new Recognition();
        recognition.lang=document.documentElement.lang==="en"?"en-US":"ja-JP";
        recognition.interimResults=false;
        recognition.onresult=(event)=>{
          const transcript=event.results&&event.results[0]&&event.results[0][0]?event.results[0][0].transcript:"";
          if(!transcript)return;
          input.value=transcript;
          requestId+=1;
          nameState="idle";
          setStatus("");
          schedule();
        };
        try{recognition.start();}catch{}
      });
    }
  }
  form.addEventListener("submit",async(event)=>{
    event.preventDefault();
    clearTimeout(timer);
    if(!terms.checked){setStatus(t.agree,"error");return;}
    if(!input.value.trim()){setStatus(t.errors.display_name_required,"error");input.focus();return;}
    if(nameState==="taken"){setStatus(t.taken,"error");return;}
    if(nameState==="invalid"){setStatus(t.invalid,"error");return;}
    if(nameState!=="available"){
      await checkName();
      if(nameState==="taken"){setStatus(t.taken,"error");return;}
      if(nameState==="invalid"){setStatus(t.invalid,"error");return;}
    }
    const emailInput=form.querySelector('input[name="email"]');
    const passwordInput=form.querySelector('input[name="password"]');
    if(!emailInput||!passwordInput)return;
    setStatus("");
    submit.disabled=true;
    try{
      const payload={fieldName:input.value.trim(),email:emailInput.value.trim(),password:passwordInput.value};
      const redirectParam=new URLSearchParams(location.search).get("redirect");
      if(redirectParam)payload.redirect=redirectParam;
      const response=await fetch("/api/v1/auth/register",{
        method:"POST",
        headers:{"content-type":"application/json",accept:"application/json"},
        body:JSON.stringify(payload)
      });
      const result=await response.json().catch(()=>null);
      if(response.ok&&result&&result.ok===true){
        location.assign(result.redirect||"/record");
        return;
      }
      const error=result&&typeof result.error==="string"?result.error:"";
      const message=Object.prototype.hasOwnProperty.call(t.errors,error)?t.errors[error]:t.generic;
      setStatus(message,"error");
    }catch{
      setStatus(t.generic,"error");
    }
    submit.disabled=false;
  });
})();</script>`;
}

export type ZukanEntryMode = "login" | "register" | "waitlist";

export function normalizeFieldName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

export function isValidFieldName(name: string): boolean {
  return name.length >= 1 && name.length <= 32 && !/[\u0000-\u001f\u007f]/.test(name);
}

export function isAutoAssignedFieldName(name: string): boolean {
  return /^observer-(?:[0-9a-f]{8}|[0-9a-f]{12}|[0-9a-f]{16}|[0-9a-f]{32})(?:-(?:[2-9]|[1-9][0-9]|10[01]))?$/i.test(name);
}

function isReservedAutoAssignedFieldName(name: string): boolean {
  return /^observer-[0-9a-f]{8,32}(?:-\d+)?$/i.test(name);
}

export function isAutoAssignedFieldNameChange(nextName: string, currentName: string): boolean {
  const normalizedNext = normalizeFieldName(nextName);
  return isReservedAutoAssignedFieldName(normalizedNext) && normalizedNext !== normalizeFieldName(currentName);
}

export async function checkFieldNameAvailability(
  db: D1Db,
  rawName: unknown,
  options?: { allowAutoAssigned?: boolean }
): Promise<{ ok: true; available: boolean; normalizedName: string } | { ok: false; available: false; error: "invalid_field_name" }> {
  const normalizedName = normalizeFieldName(rawName);
  const autoAssigned = isAutoAssignedFieldName(normalizedName);
  const reserved = isReservedAutoAssignedFieldName(normalizedName);
  if (options?.allowAutoAssigned ? (!isValidFieldName(normalizedName) && !autoAssigned) : (!isValidFieldName(normalizedName) || reserved)) {
    return { ok: false, available: false, error: "invalid_field_name" };
  }
  try {
    const existingAuthUser = await db.prepare(
      "SELECT user_id FROM auth_users WHERE LOWER(TRIM(COALESCE(display_name, ''))) = LOWER(?) LIMIT 1"
    ).bind(normalizedName).first<{ user_id: string }>();
    if (existingAuthUser) {
      return { ok: true, available: false, normalizedName };
    }
  } catch {
  }
  try {
    const existingUser = await db.prepare(
      "SELECT user_id FROM users WHERE LOWER(TRIM(COALESCE(display_name, ''))) = LOWER(?) LIMIT 1"
    ).bind(normalizedName).first<{ user_id: string }>();
    if (existingUser) {
      return { ok: true, available: false, normalizedName };
    }
  } catch {
  }
  return { ok: true, available: true, normalizedName };
}

export async function getWaitlistStatusForEmail(
  db: D1Db,
  rawEmail: unknown
): Promise<{ ok: true; registered: boolean; status: "waiting" | "not_registered"; registeredAt: number | null } | { ok: false; error: "invalid_email" }> {
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!email || email.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, error: "invalid_email" };
  }
  try {
    await db.prepare(WAITLIST_CREATE_SQL).run();
    const row = await db.prepare(
      "SELECT id, created_at FROM zukan_waitlist WHERE email = ? LIMIT 1"
    ).bind(email).first<{ id: string; created_at: number }>();
    if (!row) {
      return { ok: true, registered: false, status: "not_registered", registeredAt: null };
    }
    return { ok: true, registered: true, status: "waiting", registeredAt: Number(row.created_at) || null };
  } catch {
    return { ok: true, registered: false, status: "not_registered", registeredAt: null };
  }
}

export function renderZukanEntryScreen(options: {
  mode: ZukanEntryMode;
  lang?: "ja" | "en";
  redirect?: string;
}): string {
  const lang = options.lang === "en" ? "en" : "ja";
  const prefix = `/${lang}`;
  const titleMap: Record<ZukanEntryMode, string> = {
    login: lang === "en" ? "Sign in" : "ログイン",
    register: lang === "en" ? "Create account" : "新規登録",
    waitlist: lang === "en" ? "Waitlist status" : "順番待ち",
  };
  const termsAcceptance = lang === "en"
    ? `I agree to the <a href="${prefix}/terms">Terms of Use</a> and <a href="${prefix}/privacy">Privacy Policy</a>`
    : `<a href="${prefix}/terms">利用規約</a>と<a href="${prefix}/privacy">プライバシーポリシー</a>に同意します`;
  const bodyByMode: Record<ZukanEntryMode, string> = {
    login: `<form class="ze-form" method="post" action="/api/v1/auth/login" data-entry-login-form>
        <label><span>${lang === "en" ? "Email" : "メールアドレス"}</span><input type="email" name="email" required autocomplete="email"></label>
        <label><span>${lang === "en" ? "Password" : "パスワード"}</span><input type="password" name="password" required autocomplete="current-password"></label>
        <button type="submit">${lang === "en" ? "Sign in" : "ログインする"}</button>
      </form>
      <p class="ze-links"><a href="${prefix}/register">${lang === "en" ? "Create account" : "新規登録"}</a></p>`,
    register: `<p class="ze-lead">${lang === "en" ? "Decide the name you'll use on ZUKAN. Don't use your real name." : "ZUKAN で使う名前を決めます。本名は使いません。"}</p>
      <form class="ze-form" method="post" action="/api/v1/auth/register" data-entry-register-form>
        <label><span>${lang === "en" ? "Field name" : "フィールドネーム"}</span>
          <span class="ze-field">
            <input type="text" name="fieldName" required maxlength="32" autocomplete="nickname" placeholder="${lang === "en" ? "e.g. yamakens" : "例：やまけん"}" data-field-name-input>
            <button type="button" class="ze-mic" data-field-name-mic aria-label="${lang === "en" ? "Voice input" : "音声で入力"}" hidden>${REGISTER_MIC_ICON}</button>
          </span>
        </label>
        <p class="ze-note">${lang === "en" ? "This name appears on your records and profile. You can change it later." : "この名前が、記録やプロフィールに出ます。あとから変えられます。"}</p>
        <p class="ze-status" data-field-name-status data-register-status role="status" aria-live="polite"></p>
        <label><span>${lang === "en" ? "Email" : "メールアドレス"}</span><input type="email" name="email" required autocomplete="email"></label>
        <label><span>${lang === "en" ? "Password" : "パスワード"}</span><input type="password" name="password" required minlength="8" autocomplete="new-password" placeholder="${lang === "en" ? "8 characters or more" : "8文字以上"}"></label>
        <div class="ze-check">
          <input id="ze-terms-agree" type="checkbox" data-terms-agree>
          <label for="ze-terms-agree">${termsAcceptance}</label>
        </div>
        <button type="submit">${lang === "en" ? "Register" : "登録する"}</button>
        <p class="ze-after">${lang === "en" ? "You can use it right after registering. It's free." : "登録したらそのまま使えます。料金はかかりません。"}</p>
      </form>
      <p class="ze-links"><a href="${prefix}/login${options.redirect ? `?redirect=${encodeURIComponent(options.redirect)}` : ""}">${lang === "en" ? "Sign in" : "すでにアカウントをお持ちの方"}</a></p>`,
    waitlist: `<form class="ze-form" method="post" action="/api/v1/waitlist" data-entry-waitlist-form>
        <label><span>${lang === "en" ? "Email" : "メールアドレス"}</span><input type="email" name="email" required autocomplete="email"></label>
        <button type="submit">${lang === "en" ? "Join waitlist" : "順番待ちに登録する"}</button>
      </form>
      <p class="ze-links"><a href="${prefix}/login">${lang === "en" ? "Sign in" : "ログインへ"}</a></p>`,
  };

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(titleMap[options.mode])} — ZUKAN</title>
  <style>
    :root{color-scheme:light;--bg:#ffffff;--surface:#f6f7f6;--ink:#17251b;--muted:#485a4e;--green:#245c3a;--line:#dce3dd}
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--ink);font-family:"Noto Sans JP",system-ui,sans-serif;line-height:1.6}
    a,a:visited{color:var(--green)}
    .ze-wrap{max-width:460px;margin:0 auto;padding:28px 16px 64px}
    .ze-card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:22px;display:grid;gap:14px}
    .ze-card h1{margin:0;font-size:22px}
    .ze-form{display:grid;gap:12px}
    .ze-form label{display:grid;gap:4px;font-size:14px;font-weight:700}
    .ze-form input{width:100%;min-height:44px;padding:8px 12px;border:1px solid #c5d1c8;border-radius:8px;background:#fff;font:inherit}
    .ze-form button{min-height:44px;border:0;border-radius:8px;background:var(--green);color:#fff;font:inherit;font-weight:800;cursor:pointer}
    .ze-status{margin:0;min-height:18px;font-size:13px;color:var(--muted)}
    .ze-links{margin:0;font-size:14px;color:var(--muted)}
    @media(prefers-reduced-motion:reduce){*{transition-duration:.01ms!important}}${options.mode === "register" ? REGISTER_CSS : ""}
  </style>
</head>
<body class="ze-mode-${escapeHtml(options.mode)}">
  <main class="ze-wrap" data-zukan-entry="${escapeHtml(options.mode)}">
    <section class="ze-card">
      <h1>${escapeHtml(titleMap[options.mode])}</h1>
      ${bodyByMode[options.mode]}
    </section>
  </main>
  ${options.mode === "register" ? renderRegisterScript(lang) : ""}
</body>
</html>`;
}
