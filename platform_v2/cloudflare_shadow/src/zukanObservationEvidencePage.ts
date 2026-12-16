import { escapeHtml } from "./core/http";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";

export type ObservationEvidencePageData = {
  observationId: string;
  recordName: string | null;
  observedAt: string | null;
  createdAt: string | null;
  placeId: string | null;
  placeName: string | null;
  isOwner: boolean;
};

type EvidenceRow = {
  observation_id: string;
  user_id: string;
  visibility: string;
  emergency_hidden: number;
  taxon_label: string | null;
  observed_at: string | null;
  created_at: string | null;
};

export async function loadObservationEvidencePageData(
  obsDb: Env["OBS_DB"],
  observationId: string,
  session: SessionSnapshot | null
): Promise<ObservationEvidencePageData | null> {
  const row = await obsDb
    .prepare(
      `SELECT observation_id, owner_user_id AS user_id, visibility, emergency_hidden, taxon_label, observed_at, created_at
       FROM observations
       WHERE observation_id = ?`
    )
    .bind(observationId)
    .first<EvidenceRow>()
    .catch(() => null);
  if (!row) return null;

  const isOwner = Boolean(session && !session.banned && row.user_id === session.userId);
  if (row.emergency_hidden && !isOwner) return null;
  if (row.visibility !== "public" && !isOwner) return null;

  let placeId: string | null = null;
  let placeName: string | null = null;
  const publication = await obsDb
    .prepare(
      `SELECT place_id FROM observation_publications WHERE observation_id = ? AND place_id IS NOT NULL AND place_id <> '' LIMIT 1`
    )
    .bind(observationId)
    .first<{ place_id: string }>()
    .catch(() => null);
  if (publication?.place_id) {
    placeId = publication.place_id;
    const place = await obsDb
      .prepare(`SELECT name FROM places WHERE place_id = ? LIMIT 1`)
      .bind(placeId)
      .first<{ name: string }>()
      .catch(() => null);
    placeName = place?.name ?? null;
  }

  return {
    observationId: row.observation_id,
    recordName: row.taxon_label,
    observedAt: row.observed_at,
    createdAt: row.created_at,
    placeId,
    placeName,
    isOwner,
  };
}

const formatDateTime = (iso: string | null, lang: "ja" | "en"): string => {
  if (!iso) return "—";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  const parts = new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return lang === "ja"
    ? `${get("year")}年${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")}`
    : `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
};

const formatDate = (iso: string | null, lang: "ja" | "en"): string => {
  if (!iso) return "—";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  const parts = new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    timeZone: "Asia/Tokyo",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(time));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return lang === "ja" ? `${get("month")}月${get("day")}日` : `${get("month")}/${get("day")}`;
};

const EVIDENCE_PAGE_CSS = `
.zev{max-width:640px;margin:0 auto;padding:24px 16px 48px;background:#F7F7F3;color:#17211B}
.zev h1{margin:0 0 4px;font-size:1.5rem}
.zev .zev-identity{margin:0 0 20px;color:#55615A}
.zev h2{margin:24px 0 8px;font-size:1.05rem}
.zev dl{margin:0;display:grid;gap:0;background:#fff;border:1px solid #dce3dd;border-radius:12px;padding:6px 14px}
.zev dl div{display:grid;grid-template-columns:9em 1fr;gap:10px;padding:10px 0;border-bottom:1px solid #eef1ee}
.zev dl div:last-child{border-bottom:0}
.zev dt{color:#55615A;font-weight:700}
.zev dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.zev .zev-note{margin:20px 0 0;line-height:1.7;color:#55615A}
.zev .zev-actions{margin-top:16px;display:flex;gap:12px;flex-wrap:wrap}
.zev .zev-btn{display:inline-flex;align-items:center;min-height:44px;padding:8px 18px;border-radius:8px;border:1px solid #143F2E;background:#143F2E;color:#fff;font-weight:800;text-decoration:none}
.zev .zev-link{display:inline-flex;align-items:center;min-height:44px;color:#143F2E;font-weight:700}
`;

export function renderObservationEvidencePageBody(options: {
  lang: "ja" | "en";
  prefix: string;
  data: ObservationEvidencePageData;
  expertConfirmed: boolean;
}): string {
  const { data } = options;
  const isJa = options.lang === "ja";
  const t = (ja: string, en: string) => (isJa ? ja : en);
  const detailHref = `${options.prefix}/observations/${encodeURIComponent(data.observationId)}`;
  const locationValue = data.placeId
    ? data.placeName
      ? t(`登録された場所（${data.placeName}）`, `Registered place (${data.placeName})`)
      : t("登録された場所", "Registered place")
    : t("記録時の位置", "Recorded position");
  const identityParts = [
    data.recordName ?? t("記録", "Record"),
    formatDate(data.observedAt, options.lang),
    data.placeName,
  ].filter((part): part is string => Boolean(part));
  return `<div class="zev"><style>${EVIDENCE_PAGE_CSS}</style>
  <h1>${t("根拠と確認", "Evidence and verification")}</h1>
  <p class="zev-identity">${escapeHtml(identityParts.join(isJa ? " ・ " : " · "))}</p>
  <h2>${t("根拠", "Basis")}</h2>
  <dl>
    <div><dt>${t("位置", "Location")}</dt><dd>${escapeHtml(locationValue)}</dd></div>
    <div><dt>${t("日時", "Date and time")}</dt><dd>${escapeHtml(formatDateTime(data.observedAt, options.lang))}</dd></div>
  </dl>
  <h2>${t("確認の状態", "Verification")}</h2>
  <dl>
    <div><dt>${t("記録された", "Recorded")}</dt><dd>${escapeHtml(formatDateTime(data.createdAt, options.lang))}</dd></div>
    <div><dt>${t("詳しい人の確認", "Expert check")}</dt><dd>${escapeHtml(
      options.expertConfirmed
        ? t("確認済み", "Verified")
        : t("まだありません。確認されると「確認済み」と表示されます", "Not yet. When an expert checks this record, it will show as verified.")
    )}</dd></div>
  </dl>
  <p class="zev-note">${escapeHtml(
    t(
      "根拠と確認の状態は、図鑑に載った後もいつでも見られます。",
      "You can check the basis and verification state any time, also after the record appears in the field guide."
    )
  )}${data.isOwner ? escapeHtml(t("間違いに気づいたら「訂正する」から直せます。", " If you spot a mistake, you can fix it from “Correct this record”.")) : ""}</p>
  <div class="zev-actions">
    ${data.isOwner ? `<a class="zev-btn" href="${escapeHtml(`${detailHref}#of-manage-body`)}">${t("訂正する", "Correct this record")}</a>` : ""}
    <a class="zev-link" href="${escapeHtml(detailHref)}">${t("記録に戻る", "Back to the record")}</a>
  </div>
</div>`;
}

export function handleObservationEvidencePage(options: {
  lang: "ja" | "en";
  session: SessionSnapshot | null;
  data: ObservationEvidencePageData;
  expertConfirmed: boolean;
}): Response {
  const prefix = options.lang === "ja" ? "/ja" : "/en";
  const authenticated = Boolean(options.session && !options.session.banned);
  const bodyHtml = renderObservationEvidencePageBody({
    lang: options.lang,
    prefix,
    data: options.data,
    expertConfirmed: options.expertConfirmed,
  });
  return new Response(
    renderZukanCommonShell({
      lang: options.lang,
      title: options.lang === "ja" ? "根拠と確認" : "Evidence and verification",
      activeNav: "library",
      authenticated,
      displayName: authenticated ? options.session?.displayName ?? null : null,
      avatarUrl: options.session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
      pathname: `${prefix}/observations/${encodeURIComponent(options.data.observationId)}/evidence`,
      bodyHtml,
    }),
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } }
  );
}
