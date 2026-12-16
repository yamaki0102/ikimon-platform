import { escapeHtml } from "./core/http";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";
import { isWalkinClaimEnabled } from "./eventWalkinCheckin";
import { ZUKAN_EVENT_CSS } from "./zukanEventUi";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

export function eventCheckinClaimPath(lang: string): string {
  return lang === "ja" ? "/ja/event-checkins/claim" : "/en/event-checkins/claim";
}

const CLAIM_CSS = `
.ze-claim{max-width:540px;margin:0 auto;padding:24px 16px 48px;background:#F7F7F3;color:#17211B}
.ze-claim h1{margin:0 0 16px;font-size:1.5rem}
.ze-claim form{display:grid;gap:10px}
.ze-claim form[hidden]{display:none}
.ze-claim p{line-height:1.7}
.ze-claim input{box-sizing:border-box;width:100%;min-height:48px;padding:10px 12px;border:1px solid #55615A;border-radius:12px;background:#F7F7F3;color:#17211B;font:inherit;letter-spacing:.12em}
.ze-claim :focus-visible{outline:2px solid #143F2E;outline-offset:3px}
.ze-claim [data-claim-error]{color:#a32920}
.ze-claim [data-claim-error]:empty{margin:0}
.ze-claim button:disabled{opacity:.65;cursor:wait}
`;

export function handleEventCheckinClaimPage(lang: "ja" | "en", session: SessionSnapshot | null, env: Env): Response {
  const cacheControl = "private, no-store";
  if (!isWalkinClaimEnabled(env)) return new Response("Not found", { status: 404, headers: { "cache-control": cacheControl } });

  const t = (ja: string, en: string) => lang === "ja" ? ja : en;
  const pathname = eventCheckinClaimPath(lang);
  const loginHref = `/${lang}/login?redirect=${encodeURIComponent(pathname)}`;
  const libraryHref = `/${lang}/library`;
  const authenticated = Boolean(session && !session.banned);
  const title = t("参加コードを入力する", "Enter a participation code");
  const messages = {
    invalid: t("この番号は使えません。番号が違うか、すでに使われています。", "This code can’t be used. It may be incorrect or already used."),
    limited: t("試す回数が多すぎます。時間をおいてからもう一度どうぞ", "Too many attempts. Please wait and try again."),
    failure: t("参加を記録に入れられませんでした。もう一度お試しください。", "Could not add your participation. Please try again."),
    connection: t("通信できませんでした。電波のよいところでもう一度お試しください。", "Could not connect. Please try again with a better signal."),
    successBefore: t("『", "Your participation in “"),
    successAfter: t("』への参加が、あなたの記録に入りました。", "” has been added to your records."),
  };
  const login = `<p>${t("参加を記録に入れるには、ログインしてください。", "Log in to add your participation to your records.")}</p>
    <a class="ze-btn" href="${escapeHtml(loginHref)}">${t("ログインする", "Log in")}</a>`;

  const form = `<form id="ze-claim-form">
    <label for="ze-claim-code">${t("参加コード（英数字8文字）", "Participation code (8 letters or digits)")}</label>
    <input id="ze-claim-code" required autocomplete="off" autocapitalize="characters" spellcheck="false">
    <button type="submit" class="ze-btn">${t("参加を記録に入れる", "Add participation to my records")}</button>
  </form>
  <p data-claim-error role="alert"></p>
  <div id="ze-claim-login" hidden>${login}</div>
  <div id="ze-claim-success" hidden>
    <p tabindex="-1"></p>
    <a class="ze-btn" href="${libraryHref}">${t("ライブラリを見る", "Go to my library")}</a>
  </div>
  <script>(() => {
    const form = document.getElementById("ze-claim-form");
    const input = document.getElementById("ze-claim-code");
    const button = form.querySelector("button");
    const error = document.querySelector("[data-claim-error]");
    const login = document.getElementById("ze-claim-login");
    const success = document.getElementById("ze-claim-success");
    const messages = ${JSON.stringify(messages)};
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (button.disabled || form.hidden) return;
      const code = input.value;
      button.disabled = true;
      error.textContent = "";
      login.hidden = true;
      try {
        const response = await fetch("/api/v1/event-checkins/claim", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, lang: ${JSON.stringify(lang)} })
        });
        if (response.status === 404) {
          error.textContent = messages.invalid;
          return;
        }
        if (response.status === 429) {
          error.textContent = messages.limited;
          return;
        }
        if (response.status === 401) {
          login.hidden = false;
          login.querySelector("a").focus();
          return;
        }
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok || typeof result.title !== "string" ||
            result.libraryHref !== ${JSON.stringify(libraryHref)}) {
          error.textContent = messages.failure;
          return;
        }
        const message = success.querySelector("p");
        message.textContent = messages.successBefore + result.title + messages.successAfter;
        success.querySelector("a").href = result.libraryHref;
        input.value = "";
        form.hidden = true;
        success.hidden = false;
        message.focus();
      } catch {
        error.textContent = messages.connection;
      } finally {
        button.disabled = false;
      }
    });
  })();</script>`;

  return new Response(renderZukanCommonShell({
    lang,
    title,
    pathname,
    activeNav: "events",
    authenticated,
    displayName: authenticated ? session?.displayName ?? null : null,
    avatarUrl: authenticated && session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: `<style>${ZUKAN_EVENT_CSS}</style><style>${CLAIM_CSS}</style>
      <div class="ze"><section class="ze-claim"><h1>${title}</h1>${authenticated ? form : login}</section></div>`,
  }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": cacheControl } });
}
