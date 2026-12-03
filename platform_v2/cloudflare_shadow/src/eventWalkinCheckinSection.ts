import { eventCheckinClaimPath } from "./eventCheckinClaimPage";

export function renderEventWalkinCheckinSection(eventId: string, lang: string): string {
  const en = lang !== "ja";
  const t = (ja: string, english: string) => en ? english : ja;
  const checkinUrl = `/api/v1/events/${encodeURIComponent(eventId)}/day-checkin`;
  const reissueUrl = `${checkinUrl}/reissue-code`;
  const messages = {
    stopped: t("今日の受付は止まっています", "Check-in has been stopped for today."),
    closed: t("今はチェックインできる時間ではありません", "Check-in is closed right now."),
    limited: t("混み合っています。少し時間をおいてからもう一度どうぞ", "Check-in is busy. Please wait a little and try again."),
    reissueLimit: t("参加コードの再発行回数の上限に達しました。", "You’ve reached the limit for issuing new participation codes."),
    checkinFailed: t("チェックインできませんでした。もう一度お試しください。", "Could not check in. Please try again."),
    reissueFailed: t("参加コードを再発行できませんでした。もう一度お試しください。", "Could not issue a new participation code. Please try again."),
    connection: t("通信できませんでした。電波のよいところでもう一度お試しください。", "Could not connect. Please try again with a better signal."),
    remainingBefore: t("残り", "Reissues left: "),
    remainingAfter: t("回", ""),
  };

  return `<style>
    .zev-walkin{background:#F7F7F3;color:#17211B}
    .zev-walkin .ze-btn{white-space:normal}
    .zev-walkin p{color:#55615A}
    .zev-walkin a:not(.ze-btn){color:#143F2E;display:inline-flex;min-height:44px;align-items:center;text-decoration:underline}
    .zev-walkin :focus-visible{outline:2px solid #143F2E;outline-offset:3px}
    .zev-walkin button:disabled{opacity:.65;cursor:wait}
    .zev-walkin p[data-walkin-error]{color:#a32920}
    .zev-walkin [data-walkin-error]:empty{display:none}
    .zev-walkin [data-walkin-view]:not([hidden]),.zev-walkin [data-walkin-reissue]:not([hidden]){display:grid;gap:10px}
    .zev-walkin [data-walkin-code]{color:#143F2E;font-size:clamp(1.5rem,7vw,2.25rem);font-weight:700;letter-spacing:.12em}
  </style>
  <section class="zev-checkin zev-walkin" data-event-walkin="checkin">
    <div data-walkin-view="checkin">
      <h2>${t("チェックイン", "Check in")}</h2>
      <p>${t("申し込んでいない人も、ここでチェックインできます。登録していなくても大丈夫です。", "You can check in here even if you didn’t sign up. You don’t need an account.")}</p>
      <button type="button" class="ze-btn" data-walkin-submit>${t("チェックインする", "Check in")}</button>
    </div>
    <div data-walkin-view="already" hidden>
      <h2 tabindex="-1">${t("チェックインしました", "You have checked in")}</h2>
    </div>
    <div data-walkin-view="slip" hidden>
      <h2 tabindex="-1">${t("参加の控え", "Your participation slip")}</h2>
      <p>${t("登録をしていなくても、今日の参加は記録されています。", "Your participation today has been recorded, even without an account.")}</p>
      <p><strong data-walkin-code translate="no"></strong><br><small>${t("有効期限", "Expires")} <time data-walkin-expires></time></small></p>
      <p>${t("この番号が、参加したことの控えです", "This code is your proof of participation.")}</p>
      <p>${t("後日、ZUKANに登録したときにこの番号を入れると、今日の参加が、あなたの記録（訪問）に入ります。", "When you create a ZUKAN account, enter this code to add today’s visit to your records.")}</p>
      <p><a href="${eventCheckinClaimPath(lang)}">${t("参加コードを入力する", "Enter a participation code")}</a></p>
      <p>${t("番号は1回だけ使えます。番号だけでは、名前や連絡先は分かりません。", "The code can be used once. It doesn’t reveal your name or contact details.")}</p>
      <p data-walkin-replaced hidden>${t("古い参加コードは使えなくなりました。", "Your old code can no longer be used.")}</p>
    </div>
    <div data-walkin-reissue hidden>
      <button type="button" class="ze-btn is-outline" data-walkin-submit>${t("参加コードを新しく発行する", "Issue a new participation code")}</button>
      <p data-walkin-remaining hidden></p>
    </div>
    <p data-walkin-error role="alert"></p>
  </section>
  <script>(() => {
    const section = document.currentScript.previousElementSibling;
    const error = section.querySelector("[data-walkin-error]");
    const reissue = section.querySelector("[data-walkin-reissue]");
    const remaining = section.querySelector("[data-walkin-remaining]");
    const messages = ${JSON.stringify(messages)};
    const expiryFormat = new Intl.DateTimeFormat(${JSON.stringify(en ? "en" : "ja")}, {
      timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric"
    });
    function show(view, data) {
      for (const element of section.querySelectorAll("[data-walkin-view]")) {
        element.hidden = element.dataset.walkinView !== view;
      }
      reissue.hidden = data.canReissueCode !== true;
      remaining.hidden = !Number.isInteger(data.reissuesLeft);
      remaining.textContent = remaining.hidden ? "" : messages.remainingBefore + data.reissuesLeft + messages.remainingAfter;
      section.dataset.eventWalkin = view;
      section.querySelector('[data-walkin-view="' + view + '"] h2').focus();
    }
    async function submit(button, reissuing) {
      if (button.disabled) return;
      button.disabled = true;
      error.textContent = "";
      try {
        const response = await fetch(reissuing ? ${JSON.stringify(reissueUrl)} : ${JSON.stringify(checkinUrl)}, {
          method: "POST", credentials: "same-origin"
        });
        const data = await response.json().catch(() => null);
        if (response.ok && data?.ok) {
          if (!reissuing && data.mode === "member") {
            location.reload();
            return;
          }
          if (reissuing || data.mode === "guest") {
            const code = typeof data.claimCode === "string" ? data.claimCode.replace("-", "") : "";
            const expiresAt = Date.parse(data.claimExpiresAt);
            if (/^[a-z0-9]{8}$/i.test(code) && Number.isFinite(expiresAt)) {
              section.querySelector("[data-walkin-code]").textContent = code.slice(0, 4) + "-" + code.slice(4);
              const expiry = section.querySelector("[data-walkin-expires]");
              expiry.dateTime = data.claimExpiresAt;
              expiry.textContent = expiryFormat.format(expiresAt);
              section.querySelector("[data-walkin-replaced]").hidden = !reissuing;
              show("slip", data);
              return;
            }
            if (!reissuing && data.alreadyCheckedIn) {
              show("already", data);
              return;
            }
          }
        }
        if (response.status === 429) error.textContent = messages.limited;
        else if (data?.error === "walkin_checkin_stopped") error.textContent = messages.stopped;
        else if (data?.error === "checkin_window_closed") error.textContent = messages.closed;
        else if (data?.error === "reissue_limit_reached") error.textContent = messages.reissueLimit;
        else error.textContent = reissuing ? messages.reissueFailed : messages.checkinFailed;
      } catch {
        error.textContent = messages.connection;
      } finally {
        button.disabled = false;
      }
    }
    for (const button of section.querySelectorAll("[data-walkin-submit]")) {
      button.addEventListener("click", () => submit(button, reissue.contains(button)));
    }
  })();</script>`;
}
