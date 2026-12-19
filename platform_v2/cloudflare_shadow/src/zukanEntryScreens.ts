import type { Env } from "./core/env";

type D1Db = Env["CORE_DB"];

const WAITLIST_CREATE_SQL =
  "CREATE TABLE IF NOT EXISTS zukan_waitlist (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, locale TEXT NOT NULL, source_path TEXT NOT NULL, created_at INTEGER NOT NULL)";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const REGISTER_MIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';

export const ENTRY_FIELD_NAME_HINT_JA =
  "本名でなくて構いません。記録には、この名前だけが出ます。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。すでに使われている名前のときも、ここでお知らせします。";
export const ENTRY_FIELD_NAME_CHARSET_ERROR_JA =
  "フィールドネームに使えない文字が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。";
export const ENTRY_PUBLIC_LICENSE_JA =
  "投稿した記録（データ）は CC0 で公開されます。写真は CC BY で公開され、撮影した人のフィールドネームが添えられます。「自分だけ」の記録は公開されません。";
export const ENTRY_PUBLIC_LICENSE_EN =
  "Published records (data) are released under CC0. Photos are released under CC BY with the photographer's field name attached. Records set to \"Only me\" are not published.";

export type ZukanEntryMode = "login" | "register" | "waitlist";
export type ZukanEntryState =
  | "signup"
  | "noinvite"
  | "noinvite-error"
  | "login"
  | "signup-fnerror"
  | "waitlist-done"
  | "expired"
  | "login-sent"
  | "login-error"
  | "login-expired"
  | "signup-failed";

export type SignupInviteVerification =
  | { ok: true; email: string; expiresAt: number }
  | { ok: false; reason: "expired" | "invalid" };

const textEncoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

export async function signSignupInvite(options: { email: string; secret: string; nowMs?: number; ttlMs?: number }): Promise<string> {
  const now = options.nowMs ?? Date.now();
  const payload = {
    v: 1,
    kind: "signup",
    email: options.email.trim().toLowerCase(),
    exp: now + (options.ttlMs ?? 7 * 24 * 60 * 60 * 1000),
  };
  const encoded = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signature = await hmacSign(options.secret, `signup-invite.v1.${encoded}`);
  return `v1.${encoded}.${signature}`;
}

export async function verifySignupInvite(token: string, secret: string, nowMs = Date.now()): Promise<SignupInviteVerification> {
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return { ok: false, reason: "invalid" };
  const encoded = parts[1] ?? "";
  const signature = parts[2] ?? "";
  if (!encoded || !signature) return { ok: false, reason: "invalid" };
  const expected = await hmacSign(secret, `signup-invite.v1.${encoded}`);
  if (signature !== expected) return { ok: false, reason: "invalid" };
  const decoded = fromBase64Url(encoded);
  if (!decoded) return { ok: false, reason: "invalid" };
  try {
    const payload = JSON.parse(new TextDecoder().decode(decoded)) as { v?: unknown; kind?: unknown; email?: unknown; exp?: unknown };
    if (payload.v !== 1 || payload.kind !== "signup" || typeof payload.email !== "string" || typeof payload.exp !== "number") {
      return { ok: false, reason: "invalid" };
    }
    if (payload.exp < nowMs) return { ok: false, reason: "expired" };
    return { ok: true, email: payload.email, expiresAt: payload.exp };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

export function maskInviteEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at < 1) return trimmed;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return `${local.slice(0, 1)}•••@${domain}`;
}

const ENTRY_CSS = `
    :root{color-scheme:light;--zk-bg:#F7F7F3;--zk-surface:#fff;--zk-ink:#17211B;--zk-sub:#55615A;--zk-line:#dde2dc;--zk-brand:#143F2E;--zk-danger:#a32920}
    *{box-sizing:border-box}
    body{margin:0;background:var(--zk-bg);color:var(--zk-ink);font-family:"Noto Sans JP",system-ui,-apple-system,sans-serif;line-height:1.7}
    a,a:visited{color:var(--zk-brand)}
    .zk-header{display:flex;align-items:center;justify-content:space-between;gap:12px;max-width:720px;margin:0 auto;padding:14px 16px;border-bottom:1px solid var(--zk-line)}
    .zk-logo{display:inline-flex;align-items:center;gap:8px;font-weight:900;letter-spacing:.12em;color:#245C3A;text-decoration:none}
    .zk-logo img{width:34px;height:34px;display:block}
    .zk-header-actions{display:flex;align-items:center;gap:10px}
    .zk-login{font-size:14px;font-weight:700;text-decoration:none}
    .zk-page{max-width:640px;margin:0 auto;padding:20px 16px 48px}
    .zk-place-title{margin:20px 0 0;font-size:24px;line-height:1.4;color:var(--zk-ink)}
    .zk-h{margin:24px 0 6px;font-size:17px;font-weight:700}
    .zk-link,.zk-link:visited{color:var(--zk-brand);text-decoration:underline;text-underline-offset:2px}
    .zk-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 18px;border:0;border-radius:14px;font:inherit;font-weight:800;text-decoration:none;cursor:pointer}
    .zk-btn-primary{background:var(--zk-brand);color:#fff}
    .zk-btn-primary:disabled{opacity:.55;cursor:default}
    .zk-closing{margin:28px 0 0;font-size:13px;color:var(--zk-sub)}
    .au-step{padding:18px 0;border-bottom:1px solid var(--zk-line)}
    .au-step .au-label{font-size:13.5px;color:var(--zk-sub);font-weight:700;margin-bottom:8px}
    .au-input{width:100%;min-height:50px;border:1.5px solid var(--zk-line);border-radius:8px;padding:0 14px;font-size:16.5px;background:#fff;color:var(--zk-ink);font-family:inherit}
    .au-choice{display:inline-block;padding:9px 18px;border:1.5px solid var(--zk-line);border-radius:999px;font-weight:700;font-size:15px;margin:0 8px 8px 0;background:#fff;color:var(--zk-ink);cursor:pointer}
    .au-choice.is-on{background:var(--zk-brand);border-color:var(--zk-brand);color:#fff}
    .au-field{display:flex;align-items:center;gap:8px}
    .au-field .au-input{flex:1;min-width:0}
    .au-mic{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:var(--zk-brand);cursor:pointer}
    .au-mic[hidden]{display:none}
    .au-mic svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    .au-error{margin:8px 0 0;font-size:14px;color:var(--zk-danger);line-height:1.6}
    .au-note{margin:8px 0 0;font-size:13.5px;color:var(--zk-sub);line-height:1.7}
    .au-sub{margin:10px 0 0;font-size:15.5px;line-height:1.85}
    .au-small{margin:8px 0 0;font-size:14.5px;color:var(--zk-sub)}
    .au-panel[hidden]{display:none}
    .au-actions{margin:14px 0 0}
    .ze-status{margin:8px 0 0;min-height:18px;font-size:13.5px;color:var(--zk-sub)}
    .ze-status[data-tone="ok"]{color:var(--zk-brand);font-weight:700}
    .ze-status[data-tone="error"]{color:var(--zk-danger);font-weight:700}
    .zk-footer{border-top:1px solid var(--zk-line);margin-top:32px;background:#fff}
    .zk-footer-in{max-width:720px;margin:0 auto;padding:20px 16px 32px}
    .zk-footer-links{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:13px}
    .zk-footer-links a{color:var(--zk-brand);text-decoration:none}
    .zk-footer-note{margin:16px 0 0;font-size:13px;color:var(--zk-sub)}
    @media(max-width:480px){.zk-place-title{font-size:22px}.zk-header{padding:12px 14px}.zk-page{padding:16px 14px 40px}}
    @media(prefers-reduced-motion:reduce){*{transition-duration:.01ms!important}}
`;

function renderEntryFooter(lang: "ja" | "en"): string {
  const p = `/${lang}`;
  const links: Array<[string, string]> = lang === "en"
    ? [["About ZUKAN", `${p}/about`], ["How to use", `${p}/guide`], ["FAQ", `${p}/faq`], ["Reports and requests", `${p}/contact`], ["Terms", `${p}/terms`], ["Privacy", `${p}/privacy`]]
    : [["ZUKANについて", `${p}/about`], ["使い方", `${p}/guide`], ["よくある質問", `${p}/faq`], ["報告・リクエスト", `${p}/contact`], ["利用規約", `${p}/terms`], ["プライバシー", `${p}/privacy`]];
  return `<footer class="zk-footer"><div class="zk-footer-in"><div class="zk-footer-links">${links.map(([label, href]) => `<a href="${href}">${escapeHtml(label)}</a>`).join("")}</div><p class="zk-footer-note">ZUKAN / IKIMON株式会社</p></div></footer>`;
}

function renderEntryHeader(lang: "ja" | "en"): string {
  const p = `/${lang}`;
  return `<header class="zk-header"><a class="zk-logo" href="${p}/"><img src="/assets/brand/zukan-symbol-v2.svg" alt=""><span>ZUKAN</span></a><div class="zk-header-actions"></div></header>`;
}

function panelAttr(state: ZukanEntryState, active: boolean, role?: string): string {
  return `data-state-panel="${state}"${role ? ` data-panel-role="${role}"` : ""}${active ? ' class="au-panel is-active"' : ' class="au-panel" hidden'}`;
}

function radioGroupHtml(lang: "ja" | "en", selected: "public" | "private" = "public"): string {
  const label = lang === "en" ? "Default record visibility" : "記録の公開の既定";
  const pub = lang === "en" ? "Publish" : "公開する";
  const priv = lang === "en" ? "Only me" : "自分だけ";
  return `<fieldset class="au-step" style="border:0;padding:0;margin:22px 0 0">
      <legend class="au-label" style="padding:0">${escapeHtml(label)}</legend>
      <span role="radiogroup" aria-label="${escapeHtml(label)}"><button type="button" class="au-choice${selected === "public" ? " is-on" : ""}" data-scope="public" role="radio" aria-checked="${selected === "public" ? "true" : "false"}">${escapeHtml(pub)}</button><button type="button" class="au-choice${selected === "private" ? " is-on" : ""}" data-scope="private" role="radio" aria-checked="${selected === "private" ? "true" : "false"}">${escapeHtml(priv)}</button></span>
      <input type="hidden" name="defaultVisibility" value="${selected}" data-scope-input>
      <p class="au-note" style="margin:8px 0 0">${lang === "en" ? "You can change this for each record. Exact locations are not published." : "記録ごとに変えられます。くわしい位置は公開されません。"}</p>
    </fieldset>`;
}

function licenseHtml(lang: "ja" | "en", p: string): string {
  if (lang === "en") {
    return `<p style="font-size:14px;line-height:1.7;margin:20px 0 0">By starting, you agree to the <a class="zk-link" href="${p}/terms">Terms of Use</a>, <a class="zk-link" href="${p}/privacy">Privacy Policy</a>, and <a class="zk-link" href="${p}/about">Record and photo license</a>.</p>
      <p style="font-size:14px;line-height:1.7;margin:12px 0 0">${escapeHtml(ENTRY_PUBLIC_LICENSE_EN)}</p>`;
  }
  return `<p style="font-size:14px;line-height:1.7;margin:20px 0 0">はじめると、<a class="zk-link" href="${p}/terms">利用規約</a>・<a class="zk-link" href="${p}/privacy">プライバシーの考え方</a>・<a class="zk-link" href="${p}/about">記録と写真のライセンス</a>に同意したことになります。</p>
      <p style="font-size:14px;line-height:1.7;margin:12px 0 0">${escapeHtml(ENTRY_PUBLIC_LICENSE_JA)}</p>`;
}

function renderRegisterScript(lang: "ja" | "en"): string {
  const messages = lang === "en"
    ? {
        available: "Available",
        taken: "This name is taken",
        invalid: "This name can't be used",
        invalidChars: "The field name contains a character that can't be used. You can use hiragana, katakana, kanji, letters and numbers, and the symbols \"・\", \"-\" and \"_\". Please remove it.",
        agree: "Please agree to the Terms of Use and Privacy Policy",
        generic: "Couldn't register. Please try again.",
        network: "The connection was not good. Your input is still here. Please try \"Start\" again after a while.",
        errors: {
          email_already_registered: "This email address is already registered",
          field_name_taken: "This name is taken",
          password_too_short: "Password must be 8 characters or more",
          rate_limited: "Please wait a moment and try again",
          invalid_email: "Check the email address format",
          display_name_required: "Check your name",
          invalid_field_name: "Check your name",
          invite_expired: "This invitation link can no longer be used.",
        },
      }
    : {
        available: "使えます",
        taken: "この名前は使われています",
        invalid: "この名前は使えません",
        invalidChars: "フィールドネームに使えない文字が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。",
        agree: "利用規約とプライバシーポリシーへの同意が必要です",
        generic: "登録できませんでした。もう一度お試しください",
        network: "通信の状態がよくありませんでした。入力した内容は残っています。時間をおいて、もう一度「はじめる」を押してください。くり返し失敗する場合は、報告・リクエストから相談してください。",
        errors: {
          email_already_registered: "このメールアドレスはすでに登録されています",
          field_name_taken: "この名前は使われています",
          password_too_short: "パスワードは8文字以上にしてください",
          rate_limited: "少し時間をおいてからもう一度どうぞ",
          invalid_email: "メールアドレスの形が正しくないようです。確認してください。",
          display_name_required: "フィールドネームを入力してください。",
          invalid_field_name: "フィールドネームに使えない文字が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。",
          invite_expired: "この招待リンクは使えません。招待した人に、新しいリンクを送ってもらってください。",
        },
      };
  const payload = JSON.stringify(messages).replace(/</g, "\\u003c");
  return `<script>(()=>{
  const form=document.querySelector("[data-entry-register-form]");
  if(!form)return;
  const input=form.querySelector("[data-field-name-input]");
  const status=form.querySelector("[data-field-name-status]");
  const submit=form.querySelector('button[type="submit"]');
  if(!input||!status||!submit)return;
  const t=${payload};
  const allowed=/^[ぁ-んァ-ヶー一-龯々〆ヵヶA-Za-z0-9０-９Ａ-Ｚａ-ｚ 　・\\-_]*$/u;
  let timer=0,requestId=0,nameState="idle";
  const setStatus=(message,tone)=>{
    status.textContent=message||"";
    if(tone){status.setAttribute("data-tone",tone);}else{status.removeAttribute("data-tone");}
    if(tone==="error"){input.setAttribute("aria-invalid","true");input.setAttribute("aria-describedby","fn-hint fn-error");}
    else{input.removeAttribute("aria-invalid");input.setAttribute("aria-describedby","fn-hint");}
  };
  const invalidCharMessage=()=>{
    const bad=[...input.value].find((ch)=>!allowed.test(ch));
    return bad?t.invalidChars.replace("入っています。","（"+bad+"）が入っています。"):t.invalidChars;
  };
  const checkLocal=()=>{
    const name=input.value.trim();
    if(!name){nameState="idle";setStatus("");return false;}
    if(!allowed.test(name)){nameState="invalid";setStatus(invalidCharMessage(),"error");return false;}
    return true;
  };
  const checkName=async()=>{
    const name=input.value.trim();
    if(!name){requestId+=1;nameState="idle";setStatus("");return;}
    if(!checkLocal())return;
    const id=++requestId;nameState="checking";setStatus("");
    try{
      const response=await fetch("/api/v1/auth/field-name/check?name="+encodeURIComponent(name),{headers:{accept:"application/json"}});
      const result=await response.json().catch(()=>null);
      if(id!==requestId)return;
      if(result&&result.ok===true&&result.available===true){nameState="available";setStatus(t.available,"ok");return;}
      if(result&&result.ok===true&&result.available===false){nameState="taken";setStatus(t.taken,"error");return;}
      nameState="invalid";setStatus(t.invalid,"error");
    }catch{nameState="idle";setStatus("");}
  };
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(checkName,300);};
  input.addEventListener("input",()=>{requestId+=1;nameState="idle";setStatus("");if(input.value.trim()){if(checkLocal())schedule();}else{clearTimeout(timer);}});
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
          input.value=transcript;requestId+=1;nameState="idle";setStatus("");if(checkLocal())schedule();
        };
        try{recognition.start();}catch{}
      });
    }
  }
  form.querySelectorAll("[data-scope]").forEach((btn)=>{
    btn.addEventListener("click",()=>{
      form.querySelectorAll("[data-scope]").forEach((x)=>{x.classList.remove("is-on");x.setAttribute("aria-checked","false");});
      btn.classList.add("is-on");btn.setAttribute("aria-checked","true");
      const hidden=form.querySelector("[data-scope-input]");if(hidden)hidden.value=btn.getAttribute("data-scope")||"public";
    });
  });
  const showFailed=()=>{
    const signup=document.querySelector('[data-panel-role="signup"]');
    const failed=document.querySelector('[data-panel-role="signup-failed"]');
    if(signup&&failed){signup.hidden=true;signup.classList.remove("is-active");failed.hidden=false;failed.classList.add("is-active");}
  };
  const back=document.querySelector("[data-signup-back]");
  if(back){back.addEventListener("click",()=>{
    const signup=document.querySelector('[data-panel-role="signup"]');
    const failed=document.querySelector('[data-panel-role="signup-failed"]');
    if(signup&&failed){failed.hidden=true;failed.classList.remove("is-active");signup.hidden=false;signup.classList.add("is-active");}
  });}
  form.addEventListener("submit",async(event)=>{
    event.preventDefault();clearTimeout(timer);
    const fieldName=input.value.trim();
    if(!fieldName){setStatus(t.errors.display_name_required,"error");input.focus();return;}
    if(!checkLocal()){input.focus();return;}
    if(nameState==="taken"){setStatus(t.taken,"error");input.focus();return;}
    if(nameState==="invalid"){setStatus(t.invalid,"error");input.focus();return;}
    if(nameState!=="available"){await checkName();if(nameState==="taken"||nameState==="invalid"){input.focus();return;}}
    const emailInput=form.querySelector('input[name="email"]');
    const passwordInput=form.querySelector('input[name="password"]');
    if(!emailInput)return;
    const em=emailInput.value.trim();
    if(!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(em)){setStatus(t.errors.invalid_email,"error");emailInput.setAttribute("aria-invalid","true");emailInput.focus();return;}
    emailInput.removeAttribute("aria-invalid");
    setStatus("");submit.disabled=true;
    try{
      const payload={fieldName,email:em,password:passwordInput?passwordInput.value:"",defaultVisibility:(form.querySelector("[data-scope-input]")||{}).value||"public"};
      const inviteInput=form.querySelector('input[name="invite"]');if(inviteInput&&inviteInput.value)payload.invite=inviteInput.value;
      const redirectParam=new URLSearchParams(location.search).get("redirect");if(redirectParam)payload.redirect=redirectParam;
      const response=await fetch("/api/v1/auth/register",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify(payload)});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result&&result.ok===true){location.assign(result.redirect||"/record");return;}
      const error=result&&typeof result.error==="string"?result.error:"";
      if(error==="invalid_field_name"||error==="field_name_taken"||error==="display_name_required"){
        nameState=error==="field_name_taken"?"taken":"invalid";setStatus(t.errors[error]||t.generic,"error");input.focus();
      }else if(error==="invalid_email"||error==="password_too_short"||error==="email_already_registered"||error==="rate_limited"||error==="invite_expired"){
        setStatus(t.errors[error]||t.generic,"error");
      }else{showFailed();}
    }catch{showFailed();}
    submit.disabled=false;
  });
})();</script>`;
}

function renderLoginScript(lang: "ja" | "en"): string {
  const t = lang === "en"
    ? {
        invalid: "The email address format seems incorrect. Please check it.",
        sending: "Sending...",
        send: "Send sign-in link",
        resend: "Send the link again",
        sent: "If an account exists, we sent a sign-in link. The link is valid for 30 minutes.",
        inquiry: "Contact us if it does not arrive",
      }
    : {
        invalid: "メールアドレスの形が正しくないようです。確認してください。",
        sending: "送っています…",
        send: "ログイン用のリンクを送る",
        resend: "リンクを送り直す",
        sent: "登録がある場合は、ログイン用のリンクを送りました。有効期限は30分です。",
        inquiry: "届かないときの問い合わせ",
      };
  const payload = JSON.stringify(t).replace(/</g, "\\u003c");
  return `<script>(()=>{
  const form=document.querySelector("[data-entry-login-form]");
  if(!form)return;
  const input=form.querySelector('input[name="email"]');
  const err=form.querySelector("#login-error-msg");
  const submit=form.querySelector('button[type="submit"]');
  if(!input||!submit)return;
  const t=${payload};
  const panelLogin=document.querySelector('[data-panel-role="login"]');
  const panelSent=document.querySelector('[data-panel-role="login-sent"]');
  const valid=()=>/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(input.value.trim());
  const showError=()=>{if(err){err.textContent=t.invalid;err.hidden=false;}input.setAttribute("aria-invalid","true");input.setAttribute("aria-describedby","login-error-msg");input.focus();};
  const clearError=()=>{if(err)err.hidden=true;input.removeAttribute("aria-invalid");input.setAttribute("aria-describedby","");};
  input.addEventListener("input",()=>{if(valid())clearError();});
  const send=async()=>{
    if(!valid()){showError();return;}
    clearError();submit.disabled=true;
    const redirectParam=new URLSearchParams(location.search).get("redirect");
    try{await fetch("/api/v1/auth/login-link/request",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify({email:input.value.trim(),redirect:redirectParam||""})});}catch{}
    submit.disabled=false;
    if(panelLogin&&panelSent){panelLogin.hidden=true;panelLogin.classList.remove("is-active");panelSent.hidden=false;panelSent.classList.add("is-active");}
    const sent=panelSent&&panelSent.querySelector("[data-login-sent-text]");if(sent)sent.textContent=t.sent;
  };
  form.addEventListener("submit",(event)=>{event.preventDefault();send();});
  const resend=document.querySelector("[data-login-resend]");
  if(resend){resend.addEventListener("click",(event)=>{event.preventDefault();
    if(panelLogin&&panelSent){panelSent.hidden=true;panelSent.classList.remove("is-active");panelLogin.hidden=false;panelLogin.classList.add("is-active");}
    send();
  });}
})();</script>`;
}

function renderWaitlistScript(lang: "ja" | "en"): string {
  const t = lang === "en"
    ? {
        invalid: "The email address format seems incorrect. Please check it.",
        submitting: "Submitting...",
        submit: "Join the waiting list",
        generic: "Could not register. Please try again shortly.",
      }
    : {
        invalid: "メールアドレスの形が正しくないようです。確認してください。",
        submitting: "登録しています…",
        submit: "ウェイティングリストに登録する",
        generic: "登録できませんでした。しばらくしてからもう一度お試しください。",
      };
  const payload = JSON.stringify(t).replace(/</g, "\\u003c");
  return `<script>(()=>{
  const form=document.querySelector("[data-entry-waitlist-form]");
  if(!form)return;
  const input=form.querySelector('input[name="email"]');
  const err=form.querySelector("#wl-error");
  const submit=form.querySelector('button[type="submit"]');
  if(!input||!submit)return;
  const t=${payload};
  const valid=()=>/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(input.value.trim());
  const showError=(message)=>{if(err){err.textContent=message;err.hidden=false;}input.setAttribute("aria-invalid","true");input.setAttribute("aria-describedby","wl-error wl-email-note");if(err)err.setAttribute("aria-describedby","");input.focus();};
  const clearError=()=>{if(err)err.hidden=true;input.removeAttribute("aria-invalid");input.setAttribute("aria-describedby","wl-email-note");};
  input.addEventListener("input",()=>{if(valid())clearError();});
  form.addEventListener("submit",async(event)=>{
    event.preventDefault();
    if(!valid()){showError(t.invalid);return;}
    clearError();submit.disabled=true;const label=submit.textContent;submit.textContent=t.submitting;
    try{
      const response=await fetch("/api/v1/waitlist",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify({email:input.value.trim(),locale:document.documentElement.lang==="en"?"en":"ja",sourcePath:location.pathname})});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result&&result.ok===true){location.assign(result.redirect||(document.documentElement.lang==="en"?"/en/waitlist":"/ja/waitlist"));return;}
      if(result&&result.error==="invalid_email"){showError(t.invalid);}
      else{showError(t.generic);}
    }catch{showError(t.generic);}
    submit.disabled=false;submit.textContent=label||t.submit;
  });
})();</script>`;
}

export interface ZukanEntryScreenOptions {
  mode: ZukanEntryMode;
  lang?: "ja" | "en";
  redirect?: string;
  state?: ZukanEntryState;
  inviteToken?: string;
  inviteEmail?: string;
  fieldName?: string;
  initialEmail?: string;
  errorMessage?: string;
}

export function renderZukanEntryScreen(options: ZukanEntryScreenOptions): string {
  const lang = options.lang === "en" ? "en" : "ja";
  const isEn = lang === "en";
  const p = `/${lang}`;
  const inviteEmail = (options.inviteEmail ?? "").trim();
  const fieldName = (options.fieldName ?? "").trim();
  const initialEmail = (options.initialEmail ?? inviteEmail).trim();
  const inviteToken = (options.inviteToken ?? "").trim();
  const defaultState: ZukanEntryState = options.mode === "login" ? "login" : options.mode === "waitlist" ? "waitlist-done" : (inviteToken ? "signup" : "noinvite");
  const state = options.state ?? defaultState;
  const titleMap: Record<ZukanEntryMode, string> = {
    login: isEn ? "Sign in" : "ログイン",
    register: isEn ? "Create account" : "アカウントを作る",
    waitlist: isEn ? "Waiting list" : "ウェイティングリスト",
  };
  const stateTitle: Partial<Record<ZukanEntryState, string>> = {
    "waitlist-done": isEn ? "You joined the waiting list" : "ウェイティングリストに登録しました",
    expired: isEn ? "This invitation link has expired" : "招待リンクの期限が切れています",
    "login-sent": isEn ? "We sent the link" : "リンクを送りました",
    "login-expired": isEn ? "The sign-in link has expired" : "ログイン用リンクの期限が切れています",
    "signup-failed": isEn ? "We couldn't create your account" : "登録できませんでした",
  };
  const hasSignupPanel = state === "signup" || state === "signup-fnerror" || state === "signup-failed";
  const hasLoginPanel = state === "login" || state === "login-error" || state === "login-sent";
  const hasWaitlistPanel = state === "noinvite" || state === "noinvite-error" || state === "waitlist-done";

  const signupFnError = state === "signup-fnerror"
    ? (options.errorMessage ?? (isEn ? "The field name contains a character that can't be used. You can use hiragana, katakana, kanji, letters and numbers, and the symbols \"・\", \"-\" and \"_\". Please remove it." : "フィールドネームに使えない文字（！）が入っています。使えるのは、ひらがな・カタカナ・漢字・英数字と、記号（「・」「-」「_」）です。取り除いてください。"))
    : "";
  const signupPanel = `<section ${panelAttr(state === "signup-fnerror" ? "signup-fnerror" : "signup", state === "signup" || state === "signup-fnerror", "signup")}>
      <h1 class="zk-place-title">${isEn ? "Create account" : "アカウントを作る"}</h1>
      <p class="au-sub">${isEn ? "Your invitation was confirmed. You are almost ready to start recording." : "招待を確認しました。あと少しで記録をはじめられます。"}</p>
      <p class="au-small">${inviteEmail ? escapeHtml(isEn ? `Your invitation was sent to ${maskInviteEmail(inviteEmail)}.` : `招待は、メールアドレス（${maskInviteEmail(inviteEmail)}）宛てに届いています。`) : (isEn ? "Your invitation was sent to your email address." : "招待は、メールアドレス宛てに届いています。")}</p>
      <p class="au-small" style="margin:6px 0 0">${isEn ? "If you do not recognize this address, check with the person who invited you." : "このアドレスに心当たりがない場合は、招待した人に確認してください。"}</p>
      <form method="post" action="/api/v1/auth/register" data-entry-register-form>
        ${inviteToken ? `<input type="hidden" name="invite" value="${escapeHtml(inviteToken)}">` : ""}
        <div class="au-step">
          <div class="au-label"><label for="fn-input">${isEn ? "Field name (public name, required)" : "フィールドネーム（公開される名前・必須）"}</label></div>
          <div class="au-field">
            <input class="au-input" id="fn-input" name="fieldName" type="text" required maxlength="32" autocomplete="nickname" placeholder="${isEn ? "e.g. makkie" : "例：まっきー"}" value="${escapeHtml(fieldName)}" aria-describedby="fn-hint${signupFnError ? " fn-error" : ""}"${signupFnError ? ' aria-invalid="true"' : ""} data-field-name-input>
            <button type="button" class="au-mic" data-field-name-mic aria-label="${isEn ? "Voice input" : "音声で入力"}" hidden>${REGISTER_MIC_ICON}</button>
          </div>
          <p id="fn-error" class="au-error"${signupFnError ? "" : " hidden"} role="alert">${escapeHtml(signupFnError)}</p>
          <p id="fn-hint" class="au-note">${isEn ? "You don't need to use your real name. Only this name appears on your records. You can use hiragana, katakana, kanji, letters and numbers, and the symbols \"・\", \"-\" and \"_\". We also tell you here if the name is already taken." : escapeHtml(ENTRY_FIELD_NAME_HINT_JA)}</p>
          <p class="ze-status" data-field-name-status data-register-status role="status" aria-live="polite"></p>
        </div>
        <div class="au-step">
          <div class="au-label"><label for="signup-email">${isEn ? "Email address" : "メールアドレス"}</label></div>
          <input class="au-input" id="signup-email" name="email" type="email" required autocomplete="email" placeholder="${isEn ? "Email address" : "メールアドレス"}" value="${escapeHtml(inviteEmail || initialEmail)}"${inviteEmail ? " readonly" : ""}>
        </div>
        <div class="au-step">
          <div class="au-label"><label for="signup-password">${isEn ? "Password (optional)" : "パスワード（任意）"}</label></div>
          <input class="au-input" id="signup-password" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="${isEn ? "8 characters or more" : "8文字以上"}">
        </div>
        ${radioGroupHtml(lang)}
        ${licenseHtml(lang, p)}
        <p style="margin:14px 0 0"><button type="submit" class="zk-btn zk-btn-primary" style="min-width:180px">${isEn ? "Start" : "はじめる"}</button></p>
      </form>
      <p style="margin:16px 0 0;font-size:15px">${isEn ? "Already have an account?" : "すでにアカウントがある方は"} <a class="zk-link" href="${p}/login${options.redirect ? `?redirect=${encodeURIComponent(options.redirect)}` : ""}">${isEn ? "Sign in" : "ログインへ"}</a></p>
      <p style="font-size:14px;color:var(--zk-sub);margin:10px 0 0">${isEn ? "If you need help, ask the operator (IKIMON Inc.) via" : "困ったときは、"}<a class="zk-link" href="${p}/contact">${isEn ? "Report / Request" : "報告・リクエスト"}</a>${isEn ? "." : "から運営（IKIMON株式会社）へ問い合わせてください。"}</p>
    </section>`;

  const signupFailedPanel = `<section ${panelAttr("signup-failed", state === "signup-failed", "signup-failed")}>
      <h1 class="zk-place-title">${isEn ? "We couldn't create your account" : "登録できませんでした"}</h1>
      <p class="au-sub">${isEn ? "The connection was not good. Your input is still here. Please press \"Start\" again after a while. If it keeps failing, ask us via" : "通信の状態がよくありませんでした。入力した内容は残っています。時間をおいて、もう一度「はじめる」を押してください。くり返し失敗する場合は、"}<a class="zk-link" href="${p}/contact">${isEn ? "Report / Request" : "報告・リクエスト"}</a>${isEn ? "." : "から相談してください。"}</p>
      <p style="margin:18px 0 0"><button type="button" class="zk-btn zk-btn-primary" data-signup-back>${isEn ? "Back to input" : "入力に戻る"}</button></p>
    </section>`;

  const noinviteError = state === "noinvite-error"
    ? (options.errorMessage ?? (isEn ? "The email address format seems incorrect. Please check it." : "メールアドレスの形が正しくないようです。確認してください。"))
    : "";
  const waitlistPanel = `<section ${panelAttr(state === "noinvite-error" ? "noinvite-error" : "noinvite", state === "noinvite" || state === "noinvite-error", "noinvite")}>
      <h1 class="zk-place-title">${isEn ? "Create account" : "アカウントを作る"}</h1>
      <p class="au-sub">${isEn ? "Registration for ZUKAN is currently invitation-only. If you received an invitation, you can register by following the steps in that message." : "ZUKANの登録は、いまは招待制です。招待を受け取った方は、その案内に書かれた手順で登録できます。"}</p>
      <p class="au-sub" style="margin:10px 0 0">${isEn ? "You can read public records and places without registering." : "登録しなくても、公開されている記録や場所は読めます。"}</p>
      <p class="au-sub" style="margin:10px 0 0">${isEn ? "Join the waiting list and we will contact you when an invitation is ready." : "ウェイティングリストに登録すると、招待の準備ができたときに連絡します。"}</p>
      <form method="post" action="/api/v1/waitlist" data-entry-waitlist-form novalidate>
        <div class="au-step">
          <div class="au-label"><label for="wl-email">${isEn ? "Email address" : "メールアドレス"}</label></div>
          <input class="au-input" id="wl-email" name="email" type="email" required autocomplete="email" placeholder="${isEn ? "Email address" : "メールアドレス"}" value="${escapeHtml(state === "noinvite-error" ? initialEmail : "")}" aria-describedby="wl-email-note${noinviteError ? " wl-error" : ""}"${noinviteError ? ' aria-invalid="true"' : ""}>
          <p id="wl-error" class="au-error"${noinviteError ? "" : " hidden"} role="alert">${escapeHtml(noinviteError)}</p>
          <p id="wl-email-note" class="au-note">${isEn ? "You can unsubscribe anytime from the email you receive." : "登録の解除は、届いたメールからいつでもできます。"}</p>
        </div>
        <p class="au-actions"><button type="submit" class="zk-btn zk-btn-primary">${isEn ? "Join the waiting list" : "ウェイティングリストに登録する"}</button></p>
      </form>
      <p style="font-size:14px;line-height:1.7;margin:12px 0 0">${escapeHtml(isEn ? ENTRY_PUBLIC_LICENSE_EN : ENTRY_PUBLIC_LICENSE_JA)}</p>
      <p style="margin:16px 0 0;font-size:15px">${isEn ? "Already have an account?" : "すでにアカウントがある方は"} <a class="zk-link" href="${p}/login${options.redirect ? `?redirect=${encodeURIComponent(options.redirect)}` : ""}">${isEn ? "Sign in" : "ログインへ"}</a></p>
      <p style="margin:18px 0 0"><a class="zk-link" href="${p}/" style="font-size:17px">${isEn ? "Back to the community top" : "地域のトップへ戻る"}</a></p>
    </section>`;

  const waitlistDonePanel = `<section ${panelAttr("waitlist-done", state === "waitlist-done", "waitlist-done")}>
      <h1 class="zk-place-title">${isEn ? "You joined the waiting list" : "ウェイティングリストに登録しました"}</h1>
      <p class="au-sub">${isEn ? "When an invitation is ready, we will contact the email address you registered. Once it arrives, you can create your account from the link in that message." : "招待の準備ができたら、登録したメールアドレスへ連絡します。連絡が届いたら、案内のリンクからアカウントを作れます。"}</p>
      <p class="au-sub" style="margin:10px 0 0">${isEn ? "Until then, you can read records and place pages without registering." : "それまでは、登録しなくても読める記録や場所のページを見られます。"}</p>
      <p style="margin:18px 0 0"><a class="zk-link" href="${p}/" style="font-size:17px">${isEn ? "Back to the community top" : "地域のトップへ戻る"}</a></p>
      <p class="zk-closing">${isEn ? "End" : "ここまで"}</p>
    </section>`;

  const expiredPanel = `<section ${panelAttr("expired", state === "expired", "expired")}>
      <h1 class="zk-place-title">${isEn ? "This invitation link has expired" : "招待リンクの期限が切れています"}</h1>
      <p class="au-sub">${isEn ? "This invitation link can't be used. Ask the person who invited you to send a new link. If you do not have an invitation, you can join the waiting list." : "この招待リンクは使えません。招待した人に、新しいリンクを送ってもらってください。招待がない場合は、ウェイティングリストに登録できます。"}</p>
      <p class="au-sub" style="margin:10px 0 0">${isEn ? "Join the waiting list and we will contact you when an invitation is ready." : "ウェイティングリストに登録すると、招待の準備ができたときに連絡します。"}</p>
      <p style="margin:18px 0 0"><a class="zk-btn zk-btn-primary" href="${p}/register">${isEn ? "Waiting list guide" : "ウェイティングリストの案内へ"}</a></p>
      <p style="margin:14px 0 0;font-size:15px">${isEn ? "Already have an account?" : "すでにアカウントがある方は"} <a class="zk-link" href="${p}/login">${isEn ? "Sign in" : "ログインへ"}</a></p>
    </section>`;

  const loginError = state === "login-error"
    ? (options.errorMessage ?? (isEn ? "The email address format seems incorrect. Please check it." : "メールアドレスの形が正しくないようです。確認してください。"))
    : "";
  const loginPanel = `<section ${panelAttr(state === "login-error" ? "login-error" : "login", state === "login" || state === "login-error", "login")}>
      <h1 class="zk-place-title">${isEn ? "Sign in" : "ログイン"}</h1>
      <form method="post" action="/api/v1/auth/login-link/request" data-entry-login-form novalidate>
        <div class="au-step">
          <div class="au-label"><label for="login-email">${isEn ? "Email address" : "メールアドレス"}</label></div>
          <input class="au-input" id="login-email" name="email" type="email" required autocomplete="email" placeholder="${isEn ? "Email address" : "メールアドレス"}" value="${escapeHtml(state === "login-error" || state === "login-sent" ? initialEmail : "")}" aria-describedby="${loginError ? "login-error-msg" : ""}"${loginError ? ' aria-invalid="true"' : ""}>
          <p id="login-error-msg" class="au-error"${loginError ? "" : " hidden"} role="alert">${escapeHtml(loginError)}</p>
        </div>
        <p style="margin:20px 0 0"><button type="submit" class="zk-btn zk-btn-primary" style="min-width:180px">${isEn ? "Send sign-in link" : "ログイン用のリンクを送る"}</button></p>
      </form>
      <p style="font-size:14px;color:var(--zk-sub);margin:12px 0 0">${isEn ? "No password is used. You can sign in from the link in the email." : "パスワードは使いません。届いたリンクからログインできます。"}</p>
      <p style="margin:22px 0 0;font-size:15px">${isEn ? "No account yet?" : "アカウントがない方は"} <a class="zk-link" href="${p}/register">${isEn ? "Registration guide" : "登録の案内へ"}</a></p>
    </section>`;

  const loginSentPanel = `<section ${panelAttr("login-sent", state === "login-sent", "login-sent")}>
      <h1 class="zk-place-title">${isEn ? "We sent the link" : "リンクを送りました"}</h1>
      <p class="au-sub" data-login-sent-text>${isEn ? "If an account exists, we sent a sign-in link. The link is valid for 30 minutes." : "登録がある場合は、ログイン用のリンクを送りました。有効期限は30分です。"}</p>
      <p style="margin:18px 0 0;font-size:15px"><a class="zk-link" href="${p}/login" data-login-resend>${isEn ? "Send the link again" : "リンクを送り直す"}</a>　<a class="zk-link" href="${p}/contact">${isEn ? "Contact us if it does not arrive" : "届かないときの問い合わせ"}</a></p>
      <p class="zk-closing">${isEn ? "End" : "ここまで"}</p>
    </section>`;

  const loginExpiredPanel = `<section ${panelAttr("login-expired", state === "login-expired", "login-expired")}>
      <h1 class="zk-place-title">${isEn ? "The sign-in link has expired" : "ログイン用リンクの期限が切れています"}</h1>
      <p class="au-sub">${isEn ? "This link can't be used. We will send a new link." : "このリンクは使えません。新しいリンクを送ります。"}</p>
      <p style="margin:18px 0 0"><a class="zk-btn zk-btn-primary" href="${p}/login">${isEn ? "Send again" : "もう一度送る"}</a></p>
    </section>`;

  const panels: string[] = [];
  if (hasSignupPanel) {
    panels.push(signupPanel);
    panels.push(signupFailedPanel);
  } else if (hasLoginPanel) {
    panels.push(loginPanel, loginSentPanel);
  } else if (hasWaitlistPanel) {
    panels.push(waitlistPanel, waitlistDonePanel);
  } else if (state === "expired") {
    panels.push(expiredPanel);
  } else if (state === "login-expired") {
    panels.push(loginExpiredPanel);
  }

  const scripts = `${state === "signup" || state === "signup-fnerror" || state === "signup-failed" ? renderRegisterScript(lang) : ""}${state === "login" || state === "login-error" || state === "login-sent" ? renderLoginScript(lang) : ""}${state === "noinvite" || state === "noinvite-error" ? renderWaitlistScript(lang) : ""}`;

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(stateTitle[state] ?? titleMap[options.mode])} — ZUKAN</title>
  <style>${ENTRY_CSS}</style>
</head>
<body class="ze-mode-${escapeHtml(options.mode)}">
  ${renderEntryHeader(lang)}
  <main class="zk-page" data-zukan-entry="${escapeHtml(options.mode)}" data-entry-state="${escapeHtml(state)}">
    ${panels.join("\n")}
  </main>
  ${renderEntryFooter(lang)}
  ${scripts}
</body>
</html>`;
}

export function normalizeFieldName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

const FIELD_NAME_ALLOWED = /^[ぁ-んァ-ヶー一-龯々〆ヵヶA-Za-z0-9０-９Ａ-Ｚａ-ｚ 　・\-_]+$/u;

export function isValidFieldName(name: string): boolean {
  return name.length >= 1 && name.length <= 32 && FIELD_NAME_ALLOWED.test(name);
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
