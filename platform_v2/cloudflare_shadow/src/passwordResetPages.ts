import type { Env } from "./core/env";
import { flag } from "./flags/PASSWORD_RESET_ENABLED";
import { prototypeEnabled } from "./prototype-flags";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

const RESET_CSS = `
body{background:#F7F7F3;color:#17211B}
.zt-shell:has(>.zt-sidebar){display:block;padding:0}
.zt-sidebar,.zt-topbar,.zt-bottom-nav,.zt-feedback-foot{display:none}
.zt-main{max-width:none;padding:0}
.password-reset{box-sizing:border-box;max-width:480px;margin-inline:auto;padding:clamp(24px,6vw,64px) 16px 48px}
.password-reset img{display:inline-block;margin-block-end:24px;vertical-align:middle}
.password-reset .pr-wordmark{height:19px;width:auto;margin-left:8px}
.password-reset h1{margin:0 0 16px;font-size:1.5rem;line-height:1.4}
.password-reset p{line-height:1.65}
.password-reset form{display:grid;gap:16px}
.password-reset [hidden]{display:none}
.password-reset label{display:grid;gap:6px;font-weight:600}
.password-reset input,.password-reset-action{box-sizing:border-box;width:100%;min-height:48px;border:1px solid #55615A;border-radius:12px;padding:10px 12px;font:inherit}
.password-reset input{background:#F7F7F3;color:#17211B}
.password-reset input::placeholder{color:#55615A;opacity:1}
.password-reset-action,.password-reset-action:visited{display:flex;align-items:center;justify-content:center;background:#143F2E;border-color:#143F2E;color:#F7F7F3;text-align:center;text-decoration:none;font-weight:700}
.password-reset button:disabled{opacity:.65;cursor:wait}
.password-reset :focus-visible{outline:2px solid #143F2E;outline-offset:3px}
.password-reset [role="alert"]{margin:0;color:#a32920}
`;

const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

export function handlePasswordResetPage(url: URL, lang: "ja" | "en", mode: "request" | "complete", env: Env): Response {
  if (!prototypeEnabled(env, flag)) return new Response("Not found", { status: 404, headers: HEADERS });

  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const requesting = mode === "request";
  const validLink = /^[a-f0-9]{64}$/.test(url.searchParams.get("token") ?? "");
  const requestTitle = t("パスワードの再設定", "Reset your password");
  const passwordTitle = t("新しいパスワード", "New password");
  const successTitle = t("パスワードを変えました", "Your password has been changed");
  const title = requesting ? requestTitle : passwordTitle;
  const emailLabel = t("メールアドレス", "Email address");
  const minimum = t("8文字以上", "At least 8 characters");
  const invalidLink = `<p tabindex="-1">${t(
    "このリンクは使えません。もう一度、再設定の案内を受け取ってください。",
    "This link can’t be used. Request a new password reset email.",
  )}</p>
    <a class="password-reset-action" href="/${lang}/auth/password-reset-request">${t("再設定の案内を受け取る", "Request a reset email")}</a>`;

  const fields = requesting
    ? `<label>${emailLabel}<input name="email" type="email" autocomplete="email" placeholder="${emailLabel}" maxlength="254" required></label>`
    : `<label>${passwordTitle}<input name="newPassword" type="password" autocomplete="new-password" placeholder="${minimum}" required></label>
       <label>${t("新しいパスワード（確認）", "Confirm new password")}<input name="confirmation" type="password" autocomplete="new-password" required></label>`;

  const success = requesting
    ? `<p tabindex="-1">${t(
      "そのメールアドレスが登録されていれば、再設定の案内を送りました。メールが届かないときは、迷惑メールに入っていないか確かめてください。",
      "If that email address is registered, we sent password reset instructions. If the email doesn’t arrive, check your spam folder.",
    )}</p>`
    : `<a class="password-reset-action" href="/${lang}/login">${t("ログインする", "Log in")}</a>`;

  const messages = {
    short: t("8文字以上にしてください", "Use at least 8 characters."),
    mismatch: t("パスワードが一致しません。", "The passwords don’t match."),
    retry: t("送信できませんでした。もう一度お試しください。", "Couldn’t submit. Please try again."),
  };

  const form = `${requesting ? `<p>${t("登録したメールアドレスを入れると、再設定の案内を送ります。", "Enter your registered email address to receive password reset instructions.")}</p>` : ""}
    <form id="password-reset-form" method="post">
      ${fields}
      <p id="password-reset-error" role="alert"></p>
      <button class="password-reset-action" type="submit" disabled>${requesting ? t("案内を送る", "Send reset instructions") : t("パスワードを変える", "Change password")}</button>
    </form>
    <noscript><p>${t("この画面を使うにはJavaScriptをオンにしてください。", "Turn on JavaScript to use this page.")}</p></noscript>
    <div id="password-reset-success" hidden>${success}</div>
    ${requesting ? "" : `<div id="password-reset-invalid" hidden>${invalidLink}</div>`}
    <script>(() => {
      const requesting = ${requesting};
      const token = requesting ? null : new URLSearchParams(location.search).get("token");
      const form = document.getElementById("password-reset-form");
      const button = form.querySelector("button");
      const error = document.getElementById("password-reset-error");
      const heading = document.getElementById("password-reset-title");
      const messages = ${JSON.stringify(messages)};
      const showResult = (id) => {
        form.reset();
        form.hidden = true;
        if (requesting) form.previousElementSibling.hidden = true;
        const result = document.getElementById(id);
        result.hidden = false;
        (result.querySelector("p") || heading).focus();
      };
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (button.disabled || form.hidden) return;

        const fields = new FormData(form);
        const newPassword = fields.get("newPassword");
        error.textContent = "";
        if (!requesting && newPassword.length < 8) {
          error.textContent = messages.short;
          form.elements.newPassword.focus();
          return;
        }
        if (!requesting && newPassword !== fields.get("confirmation")) {
          error.textContent = messages.mismatch;
          form.elements.confirmation.focus();
          return;
        }

        button.disabled = true;
        try {
          const response = await fetch("/api/v1/auth/password-reset/${mode}", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(requesting ? { email: fields.get("email") } : { token, newPassword }),
          });
          const result = await response.json();
          if (response.ok && result?.ok === true) {
            if (!requesting) heading.textContent = ${JSON.stringify(successTitle)};
            showResult("password-reset-success");
          } else if (!requesting && response.status === 400 && result?.error === "invalid_reset_token") {
            showResult("password-reset-invalid");
          } else {
            error.textContent = !requesting && response.status === 400 && result?.error === "password_too_short"
              ? messages.short : messages.retry;
          }
        } catch {
          error.textContent = messages.retry;
        } finally {
          button.disabled = false;
        }
      });
      button.disabled = false;
    })();</script>`;

  return new Response(renderZukanCommonShell({
    lang,
    title,
    pathname: url.pathname,
    activeNav: "none",
    authenticated: false,
    extraCss: RESET_CSS,
    includeFeedbackUi: false,
    bodyHtml: `<section class="password-reset">
      <img src="/assets/brand/zukan-symbol-v2.svg" alt="ZUKAN" width="30" height="30"><img class="pr-wordmark" src="/assets/brand/zukan-wordmark-v2.svg" alt="" aria-hidden="true" width="93" height="20">
      <h1 id="password-reset-title" tabindex="-1">${title}</h1>
      ${requesting || validLink ? form : invalidLink}
    </section>`,
  }), { headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } });
}
