import { isReadOnlyPrincipal } from "./journeyAuth";

export type IdentifyHomeLang = "ja" | "en" | "es" | "pt-br";
export type IdentifyHomePreviewSession = {
  readonly userId?: string | null;
  readonly roleName?: string | null;
  readonly banned?: boolean | null;
} | null | undefined;

export function isIdentifyHomePreviewViewer(session: IdentifyHomePreviewSession): boolean {
  if (!session || session.banned === true || !session.userId) return false;
  return (session.roleName ?? "").trim().toLowerCase() === "admin" || isReadOnlyPrincipal(session.userId);
}

export function parsePreviewIdentCount(url: URL): number | null {
  const raw = url.searchParams.get("preview_ident_count");
  if (raw === null || !/^\d{1,6}$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function resolvePreviewIdentCount(url: URL, session: IdentifyHomePreviewSession): number | null {
  return isIdentifyHomePreviewViewer(session) ? parsePreviewIdentCount(url) : null;
}

const escapeAttr = (v: string): string =>
  v.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const COPY: Record<IdentifyHomeLang, { title: string; body: (n: string) => string }> = {
  ja: { title: "同定を手伝う", body: (n) => `名前がまだの記録が${n}件` },
  en: { title: "Help identify", body: (n) => `${n} ${n === "1" ? "record" : "records"} still without a name` },
  es: { title: "Ayudar a identificar", body: (n) => `${n} ${n === "1" ? "registro" : "registros"} sin nombre todavía` },
  "pt-br": { title: "Ajudar a identificar", body: (n) => `${n} ${n === "1" ? "registro" : "registros"} ainda sem nome` },
};

export function renderIdentifyHomeEntry(count: number, lang: IdentifyHomeLang): string {
  if (!Number.isFinite(count) || count < 1) return "";
  const copy = COPY[lang] ?? COPY.ja;
  const n = String(Math.floor(count));
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  return `<section class="home-section home-identify-entry" data-home-identify-entry data-home-identify-count="${escapeAttr(n)}"><a class="home-next-action-card" href="${prefix}/identify" style="display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:12px 16px;text-decoration:none;color:inherit"><span><strong>${escapeAttr(copy.title)}</strong><small style="display:block">${escapeAttr(copy.body(n))}</small></span><span aria-hidden="true">›</span></a></section>`;
}

export function injectIdentifyHomeEntry(html: string, count: number, lang: IdentifyHomeLang): string {
  const entry = renderIdentifyHomeEntry(count, lang);
  if (!entry) return html;
  return html.replace(
    /(<!-- ikimon-home-section:member-next:start -->)([\s\S]*?)(<!-- ikimon-home-section:member-next:end -->)/,
    (_m, start: string, existing: string, end: string) => `${start}${entry}${existing}${end}`,
  );
}
