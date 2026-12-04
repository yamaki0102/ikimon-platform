import { escapeHtml } from "../../src/ui/siteShell";

const strings = {
  ja: {
    title: "所属の候補の審査",
    back: "場所ページに戻る",
    loading: "候補を読み込んでいます…",
    loginRequired: "ログインが必要です",
    login: "ログインする",
    forbidden: "この場所の管理者だけが見られます",
    empty: "審査待ちの候補はありません",
    unnamed: "未同定",
    privateRecord: "非公開の記録",
    basis: "場所の形の中に入っています",
    ambiguous: "あいまい",
    pending: "審査待ち",
    confirmed: "この場所の記録です",
    rejected: "この場所ではない（却下済み）",
    promote: "この場所の記録にする",
    reject: "この場所ではない",
    warning: "ほかの場所の候補は下がります",
    demoted: "ほかの場所の候補は下がりました",
    conflict: "状態が変わっていました。一覧を取り直します",
    failure: "できませんでした。もう一度お試しください",
    loadFailure: "候補を読み込めませんでした",
    retry: "一覧を取り直す",
    sending: "送っています…",
  },
  en: {
    title: "Review place membership candidates",
    back: "Back to place",
    loading: "Loading candidates…",
    loginRequired: "Log in to continue",
    login: "Log in",
    forbidden: "Only managers of this place can view the candidates",
    empty: "No candidates are awaiting review",
    unnamed: "Unidentified",
    privateRecord: "Private record",
    basis: "The record falls within the place boundary",
    ambiguous: "Ambiguous",
    pending: "Awaiting review",
    confirmed: "This record belongs to the place",
    rejected: "Does not belong to the place (rejected)",
    promote: "Add to this place",
    reject: "Does not belong here",
    warning: "Candidacies for other places will be downgraded",
    demoted: "Candidacies for other places were downgraded",
    conflict: "The status changed. Reloading the list",
    failure: "The action failed. Please try again",
    loadFailure: "Could not load the candidates",
    retry: "Reload the list",
    sending: "Sending…",
  },
} as const;

export function placeMembershipReviewPath(placeId: string, lang: "ja" | "en"): string {
  return `/${lang}/places/${encodeURIComponent(placeId)}/candidates`;
}

export function renderPlaceMembershipReviewPage(placeId: string, lang: "ja" | "en"): string {
  const t = strings[lang];
  const back = `/${lang}/places/${encodeURIComponent(placeId)}`;
  const login = `/${lang}/login?redirect=${encodeURIComponent(placeMembershipReviewPath(placeId, lang))}`;
  const api = `/api/v1/places/${encodeURIComponent(placeId)}/membership-candidates`;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title} | ZUKAN</title>
<style>
body { margin: 0; background: #F7F7F3; color: #17211B; font: 1rem/1.55 system-ui, sans-serif; }
main { max-inline-size: 45rem; margin-inline: auto; padding: 1rem clamp(1rem, 4vw, 2rem) 3rem; overflow-wrap: anywhere; }
h1 { font-size: clamp(1.5rem, 4vw, 2rem); line-height: 1.25; margin-block: .75rem 1.25rem; }
h2 { font-size: 1.125rem; margin: 0; }
p { margin-block: .35rem; }
a, button { box-sizing: border-box; display: inline-flex; align-items: center; min-block-size: 44px; min-inline-size: 44px; color: #143F2E; }
button { font: inherit; font-weight: 650; text-align: start; border: 1px solid currentColor; border-radius: .5rem; padding: .5rem .8rem; background: #F7F7F3; cursor: pointer; }
button.primary { color: #F7F7F3; background: #143F2E; border-color: #143F2E; }
button:disabled { opacity: .7; cursor: wait; }
:focus-visible { outline: 2px solid #143F2E; outline-offset: 3px; }
#candidates { padding: 0; list-style: none; margin: 0; }
#candidates > li { padding-block: 1.15rem; border-block-start: 1px solid #55615A; }
.summary { display: flex; align-items: flex-start; gap: .85rem; }
.thumbnail { display: block; flex: 0 0 64px; inline-size: 64px; block-size: 64px; background: #55615A; border-radius: .5rem; object-fit: cover; }
.meta { color: #55615A; }
.state { font-weight: 650; }
.actions { display: flex; align-items: flex-start; flex-wrap: wrap; gap: .65rem; margin-block-start: .75rem; }
.error { color: #a32920; }
</style>
</head>
<body><main>
<a href="${escapeHtml(back)}">${t.back}</a>
<h1>${t.title}</h1>
<div id="notice" role="status"></div>
<div id="list-status" role="status">${t.loading}</div>
<ul id="candidates"></ul>
<script>
(() => {
  const t = ${JSON.stringify(t)};
  const api = ${JSON.stringify(api)};
  const loginHref = ${JSON.stringify(login)};
  const locale = document.documentElement.lang;
  const list = document.getElementById("candidates");
  const status = document.getElementById("list-status");
  const notice = document.getElementById("notice");
  let sending = 0;
  let refreshNeeded = false;
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const calendarDateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const reviewFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function appendDate(parent, value, format) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return;
    const node = element("time", format.format(date), "meta");
    node.dateTime = value;
    parent.append(node);
  }

  function renderCandidate(candidate) {
    const row = element("li");
    const summary = element("div", "", "summary");
    const thumbnail = element(candidate.thumbnailUrl ? "img" : "span", "", "thumbnail");
    if (candidate.thumbnailUrl) {
      thumbnail.src = candidate.thumbnailUrl;
      thumbnail.alt = "";
      thumbnail.loading = "lazy";
    }
    const details = element("div");
    const name = candidate.recordName ?? (candidate.observedAt || candidate.recorderName ? t.unnamed : t.privateRecord);
    details.append(element("h2", name));
    if (candidate.observedAt) appendDate(details, candidate.observedAt, candidate.observedAt.length === 10 ? calendarDateFormat : dateFormat);
    if (candidate.recorderName) details.append(element("p", candidate.recorderName, "meta"));
    summary.append(thumbnail, details);
    row.append(summary);

    if (candidate.basis === "boundary_containment") row.append(element("p", t.basis, "meta"));
    if (candidate.ambiguous) {
      row.append(element("p", t.ambiguous, "state"));
      const names = (candidate.otherCandidatePlaces ?? []).map(place => place.name);
      if (names.length) row.append(element("p", new Intl.ListFormat(locale).format(names), "meta"));
    }

    const state = candidate.membershipState === "confirmed" ? t.confirmed
      : candidate.reviewedState === "rejected" ? t.rejected
      : candidate.reviewedState === "unreviewed" ? t.pending : "";
    if (state) row.append(element("p", state, "state"));
    if (candidate.reviewedAt) appendDate(row, candidate.reviewedAt, reviewFormat);
    if (candidate.reviewedState !== "unreviewed") return row;

    const actions = element("div", "", "actions");
    const primary = element("div");
    const promote = element("button", t.promote, "primary");
    const reject = element("button", t.reject);
    const error = element("p", "", "error");
    error.setAttribute("role", "alert");
    promote.type = reject.type = "button";
    primary.append(promote);
    if (candidate.ambiguous) {
      const warning = element("p", t.warning, "meta");
      warning.id = "impact-" + candidate.membershipId;
      promote.setAttribute("aria-describedby", warning.id);
      primary.append(warning);
    }
    actions.append(primary, reject);
    row.append(actions, error);
    promote.addEventListener("click", () => submit("promote", promote, t.promote));
    reject.addEventListener("click", () => submit("reject", reject, t.reject));
    return row;

    async function submit(action, button, label) {
      sending++;
      error.textContent = "";
      promote.disabled = reject.disabled = true;
      button.textContent = t.sending;
      try {
        const response = await fetch(api + "/" + encodeURIComponent(candidate.membershipId) + "/" + action, { method: "POST" });
        if (response.status === 409) {
          notice.textContent = t.conflict;
        } else {
          if (!response.ok) throw new Error();
          const result = await response.json();
          if (!result.ok) throw new Error();
          if (action === "promote" && result.demotedCount >= 1) notice.textContent = t.demoted;
        }
        refreshNeeded = true;
      } catch {
        error.textContent = t.failure;
        promote.disabled = reject.disabled = false;
        button.textContent = label;
        button.focus();
      } finally {
        sending--;
        if (!sending && refreshNeeded) {
          refreshNeeded = false;
          await load();
        }
      }
    }
  }

  async function load() {
    status.textContent = t.loading;
    list.replaceChildren();
    try {
      const response = await fetch(api, { cache: "no-store" });
      if (response.status === 401) {
        const login = element("a", t.login);
        login.href = loginHref;
        status.replaceChildren(element("p", t.loginRequired), login);
      } else if (response.status === 403) {
        status.textContent = t.forbidden;
      } else {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!result.ok || !Array.isArray(result.candidates)) throw new Error();
        list.replaceChildren(...result.candidates.map(renderCandidate));
        status.textContent = result.candidates.length ? "" : t.empty;
      }
    } catch {
      const retry = element("button", t.retry);
      retry.type = "button";
      retry.addEventListener("click", load);
      status.replaceChildren(element("p", t.loadFailure, "error"), retry);
    }
  }

  return load();
})();
</script>
</main></body></html>`;
}
