import type { ZukanTopPageData } from "./zukanTopPage";
import { loadMoreScript } from "./ownerRecordPaging";
import { ZUKAN_LIBRARY_CSS, renderLibraryEmpty, renderLibraryGroups, renderLibraryMore, renderYearPairCard } from "./zukanLibraryBlocks";
import { ZUKAN_SHELL_CSS, renderZukanChrome, type ZukanShellNavKey } from "./zukanShellChrome";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

export type { ZukanShellNavKey } from "./zukanShellChrome";

export function renderZukanCommonShell(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  title: string;
  activeNav: ZukanShellNavKey;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  searchAction?: string;
  searchQuery?: string;
  bodyHtml: string;
  pathname?: string;
  extraCss?: string;
  cspNonce?: string;
  includeFeedbackUi?: boolean;
}): string {
  const chrome = renderZukanChrome({ ...options, nonce: options.cspNonce });
  return `<!doctype html>
<html lang="${escapeHtml(options.lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(options.title)} — ZUKAN</title>
  <style>${ZUKAN_SHELL_CSS}${ZUKAN_LIBRARY_CSS}${options.extraCss ?? ""}</style>
</head>
<body>
  <div class="zt-shell">
    ${chrome.sidebarHtml}
    <div>
      ${chrome.topbarHtml}
      <main class="zt-main">
        ${chrome.searchHtml}
        ${options.bodyHtml}
        ${chrome.feedbackFootHtml}
      </main>
    </div>
  </div>
  ${chrome.bottomNavHtml}
  ${chrome.feedbackUiHtml}
</body>
</html>`;
}

export function renderZukanLibraryPage(
  data: Pick<ZukanTopPageData, "libraryGroups" | "oneYearPair"> & { libraryNextCursor?: string | null },
  options: {
    lang: "ja" | "en" | "es" | "pt-br";
    authenticated: boolean;
    displayName?: string | null;
  avatarUrl?: string | null;
    searchQuery?: string;
    noticeHtml?: string;
    continuation?: boolean;
  }
): string {
  const isEn = options.lang === "en";
  const prefix = options.lang === "ja" ? "/ja" : `/${options.lang}`;
  const groupsHtml = data.libraryGroups.length > 0
    ? renderLibraryGroups(data.libraryGroups, { prefix, isEn, mode: "library" })
    : renderLibraryEmpty({ prefix, isEn });
  const pairHtml = !options.continuation && data.oneYearPair && data.oneYearPair.photos.length > 0 ? renderYearPairCard(data.oneYearPair, isEn, prefix) : "";
  let moreHtml = "";
  if (data.libraryNextCursor && data.libraryGroups.length > 0) {
    const params = new URLSearchParams();
    if (options.searchQuery) params.set("q", options.searchQuery);
    params.set("before", data.libraryNextCursor);
    moreHtml = `${renderLibraryMore({ href: `${prefix}/library?${params.toString()}`, isEn })}${loadMoreScript({ list: ".zk-groups", more: "[data-library-more]", loading: isEn ? "Loading..." : "読み込み中…" })}`;
  }
  const bodyHtml = `<h1 class="zt-sr-only">${isEn ? "Library" : "ライブラリ"}</h1>
    ${options.noticeHtml ?? ""}
    ${pairHtml}
    ${groupsHtml}
    ${moreHtml}`;

  return renderZukanCommonShell({
    lang: options.lang,
    title: isEn ? "Library" : "ライブラリ",
    activeNav: "library",
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    searchAction: `${prefix}/library`,
    searchQuery: options.searchQuery,
    bodyHtml,
    pathname: `${prefix}/library`,
  });
}
