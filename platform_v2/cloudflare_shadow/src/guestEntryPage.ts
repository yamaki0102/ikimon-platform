import { PHOTO_UPLOAD_PREPARATION_SCRIPT } from "../../src/ui/photoUploadPreparation";
import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import {
  GUEST_OBSERVATION_MAX_PHOTOS,
  GUEST_PHOTO_MAX_BYTES,
  destinationKey,
  findActiveGuestPass,
  isGuestPassBoundToDestination,
  isGuestPostingEnabled,
  normalizeGuestDestination,
} from "./guestPosting";
import { isObservationEventUnlisted } from "./programs/rally";

const IN_APP_BROWSER_RE = /(Line\/|Instagram|FBAN|FBAV|Twitter|MicroMessenger|YJApp|TikTok)/i;

export function isInAppBrowserUserAgent(userAgent: string): boolean {
  return IN_APP_BROWSER_RE.test(userAgent);
}

type GuestDestinationTarget = {
  title: string;
  unlistedEvent: boolean;
};

async function loadGuestDestinationTitle(
  db: Env["OBS_DB"],
  kind: "place" | "event",
  id: string
): Promise<GuestDestinationTarget | null> {
  if (kind === "place") {
    try {
      const row = await db.prepare(
        "SELECT canonical_name FROM places WHERE place_id = ? AND public_profile_status = 'published' AND superseded_by_place_id IS NULL LIMIT 1"
      ).bind(id).first<{ canonical_name: string }>();
      return row?.canonical_name ? { title: row.canonical_name, unlistedEvent: false } : null;
    } catch (error) {
      console.error("guest entry place lookup failed", error);
      return null;
    }
  }
  let row: { title: string; config_json?: unknown } | null = null;
  try {
    row = await db.prepare(
      "SELECT title, config_json FROM observation_event_sessions WHERE session_id = ? LIMIT 1"
    ).bind(id).first<{ title: string; config_json?: unknown }>();
  } catch {
    row = await db.prepare(
      "SELECT title FROM observation_event_sessions WHERE session_id = ? LIMIT 1"
    ).bind(id).first<{ title: string }>();
  }
  if (!row?.title) return null;
  let config: Record<string, unknown> = {};
  try {
    const parsed = typeof row.config_json === "string" ? JSON.parse(row.config_json) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) config = parsed as Record<string, unknown>;
  } catch {
    config = {};
  }
  return { title: row.title, unlistedEvent: isObservationEventUnlisted({ config }) };
}

/**
 * Render the single-destination QR guest entry page (`/:lang/guest/:kind/:id`).
 * Never issues a guest pass on GET; only clicking "ここで投稿する" calls `POST /api/v1/guest/pass/issue`.
 */
export async function handleGuestEntryPageRoute(
  kindRaw: string,
  idRaw: string,
  lang: "ja" | "en" | "es" | "pt-br",
  request: Request,
  env: Env
): Promise<Response> {
  if (!isGuestPostingEnabled(env)) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const dest = normalizeGuestDestination(kindRaw, idRaw);
  if (!dest) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }

  const target = await loadGuestDestinationTitle(env.OBS_DB, dest.kind, dest.id);
  if (!target) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }

  const key = destinationKey(dest);
  const activePass = await findActiveGuestPass(env.OBS_DB, request);
  if (
    dest.kind === "event"
    && target.unlistedEvent
    && (!activePass || !(await isGuestPassBoundToDestination(env.OBS_DB, activePass.pass_id, dest)))
  ) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const destTitle = target.title;
  const quota = await env.OBS_DB.prepare(
    "SELECT qr_stopped FROM guest_destination_quotas WHERE destination_key = ? LIMIT 1"
  ).bind(key).first<{ qr_stopped: number }>();
  const qrStopped = quota?.qr_stopped === 1;

  const isEn = lang === "en";
  const isInAppBrowser = isInAppBrowserUserAgent(request.headers.get("user-agent") ?? "");
  const maxPhotoMb = Math.round(GUEST_PHOTO_MAX_BYTES / (1024 * 1024));

  const inAppWarning = isInAppBrowser
    ? `<aside class="zg-warn" data-guest-inapp-warning="1" role="status">
        <strong>${isEn ? "Open in another browser" : "別のブラウザで開いてください"}</strong>
        <p>${
          isEn
            ? "In-app browsers may not keep your guest pass, so photo uploads are paused here. Open this page in Safari or Chrome from the menu. If you already have records, you can continue with a handoff code."
            : "アプリ内ブラウザでは参加証が保持されないことがあるため、写真の送信を止めています。メニューから Safari や Chrome などで開き直してください。すでに記録がある場合は、引き継ぎコードで続けられます。"
        }</p>
      </aside>`
    : "";

  const stoppedBanner = qrStopped
    ? `<section class="zg-card zg-stopped" data-guest-qr-stopped="1">
        <h2>${isEn ? "Guest posting is paused" : "ただいまQRからの投稿を停止しています"}</h2>
        <p>${isEn ? "Please check with the organizer or sign in to post." : "主催者または管理者により受付が停止されています。"}</p>
      </section>`
    : "";

  const actionSection = qrStopped
    ? ""
    : activePass
      ? `<section class="zg-card" data-guest-active-pass="1">
          <p class="zg-badge">${isEn ? "Guest pass active on this device" : "この端末で参加証が有効です"}</p>
          <form class="zg-form" data-guest-post-form="1" id="guest-post-form">
            <div class="zg-field">
              <label for="zg-taxon">${isEn ? "Species / title (optional)" : "生きもの名・タイトル（任意）"}</label>
              <input id="zg-taxon" name="taxonLabel" type="text" maxlength="120" placeholder="${isEn ? "e.g. Kingfisher" : "例：カワセミ"}">
            </div>
            <div class="zg-field">
              <label for="zg-note">${isEn ? "Note (optional)" : "メモ（任意）"}</label>
              <textarea id="zg-note" name="note" rows="3" maxlength="2000"></textarea>
            </div>
            <div class="zg-field" data-guest-photo-field="1"${isInAppBrowser ? ' data-guest-photo-blocked-inapp="1"' : ""}>
              <span class="zg-field-label" id="zg-photo-label">${
                isEn
                  ? `Photos (optional, up to ${GUEST_OBSERVATION_MAX_PHOTOS}, ${maxPhotoMb} MB each)`
                  : `写真（任意・${GUEST_OBSERVATION_MAX_PHOTOS}枚まで・1枚${maxPhotoMb}MBまで）`
              }</span>
              <p class="zg-hint" id="zg-photo-hint">${
                isInAppBrowser
                  ? (isEn
                      ? "Photos cannot be sent from this browser. Open this page in Safari or Chrome."
                      : "このブラウザでは写真を送れません。Safari や Chrome などで開き直してください。")
                  : (isEn
                      ? "JPEG, PNG, WebP, HEIC, HEIF, or AVIF."
                      : "JPEG・PNG・WebP などに対応しています。")
              }</p>
              <label class="zg-photo-picker${isInAppBrowser ? " is-disabled" : ""}">
                <span>${isEn ? "Choose photos" : "写真を選ぶ"}</span>
                <input
                  id="zg-photos"
                  name="photos"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                  multiple
                  ${isInAppBrowser ? "disabled" : ""}
                  aria-labelledby="zg-photo-label"
                  aria-describedby="zg-photo-hint zg-photo-error"
                >
              </label>
              <p class="zg-photo-count" id="zg-photo-count" hidden></p>
              <ul class="zg-photo-list" id="zg-photo-list" hidden></ul>
              <p class="zg-error" id="zg-photo-error" role="alert" aria-live="polite"></p>
            </div>
            <button type="submit" class="zg-btn-primary" id="guest-post-submit">${isEn ? "Save record" : "記録を保存する"}</button>
            <p class="zg-status" id="guest-post-status" aria-live="polite"></p>
          </form>
        </section>
        <section class="zg-card" data-guest-records-panel="1" aria-labelledby="zg-records-heading">
          <div class="zg-section-head">
            <h2 id="zg-records-heading">${isEn ? "Your records" : "自分の記録"}</h2>
            <span class="zg-count" id="guest-records-count"></span>
          </div>
          <p class="zg-status" id="guest-records-status" aria-live="polite">${isEn ? "Loading records..." : "記録を読み込んでいます…"}</p>
          <ul class="zg-records" id="guest-records-list" data-guest-records-list="1" hidden></ul>
          <div class="zg-records-retry" id="guest-records-retry-wrap" hidden>
            <button type="button" class="zg-btn-outline" id="guest-records-retry-btn">${isEn ? "Reload records" : "もう一度読み込む"}</button>
          </div>
        </section>
        <section class="zg-card" data-guest-handoff-panel="1">
          <h2>${isEn ? "Handoff code" : "引き継ぎコード"}</h2>
          <p>${
            isEn
              ? "Use a one-time code to continue in another browser or move records to an account later."
              : "別のブラウザへ移るときや、あとからアカウント登録して記録を引き継ぐときに使います（1回限り表示）。"
          }</p>
          <p class="zg-honest-note" data-guest-handoff-honest-note="1">${
            isEn
              ? "Without this code, private records on this device cannot be recovered."
              : "引き継ぎコードを控えていない場合、「自分だけ」の記録は復旧できません。"
          }</p>
          <button type="button" class="zg-btn-outline" id="guest-handoff-btn">${isEn ? "Issue handoff code" : "引き継ぎコードを発行・表示"}</button>
          <output id="guest-handoff-code" class="zg-code" aria-live="polite"></output>
          <button type="button" class="zg-btn-text" id="guest-discard-btn">${isEn ? "Discard pass on this device" : "この端末の参加証を捨てる"}</button>
        </section>`
      : `<section class="zg-card" data-guest-start-panel="1">
          <p>${
            isEn
              ? "Post observations here without registering. Records stay private to this device unless you share them."
              : "アカウント登録なしで、この場所・会に記録を残せます。最初は「自分だけ」に保存されます。"
          }</p>
          <button type="button" class="zg-btn-primary" id="guest-start-btn" data-guest-start-btn="1">${isEn ? "Post here" : "ここで投稿する"}</button>
          <p class="zg-status" id="guest-start-status" aria-live="polite"></p>
        </section>
        <section class="zg-card" data-guest-recover-form="1">
          <h2>${isEn ? "Recover with handoff code" : "引き継ぎコードで復旧する"}</h2>
          <form class="zg-form" id="guest-recover-form">
            <div class="zg-field">
              <label for="zg-recover-code">${isEn ? "Handoff code" : "引き継ぎコード"}</label>
              <input id="zg-recover-code" name="handoffCode" type="text" placeholder="XXXX-XXXX-XXXX-XXXX" required>
            </div>
            <button type="submit" class="zg-btn-outline">${isEn ? "Recover pass" : "参加証を復旧する"}</button>
            <p class="zg-status" id="guest-recover-status" aria-live="polite"></p>
          </form>
        </section>`;

  const clientCopy = {
    startFailed: isEn ? "Could not start. Please try again." : "開始できませんでした。時間をおいてお試しください。",
    recoverFailed: isEn ? "Code not found or already used." : "コードが見つからないか、すでに使用済みです。",
    handoffFailed: isEn ? "Could not issue a code." : "発行できませんでした。",
    inAppPhotoBlocked: isEn
      ? "Open in another browser. Photos cannot be sent from an in-app browser."
      : "別のブラウザで開いてください。アプリ内ブラウザでは写真を送れません。",
    photoCountExceeded: isEn
      ? `Up to ${GUEST_OBSERVATION_MAX_PHOTOS} photos per record. Remove extra photos before saving.`
      : `写真は1件につき${GUEST_OBSERVATION_MAX_PHOTOS}枚までです。${GUEST_OBSERVATION_MAX_PHOTOS}枚以下にしてください。`,
    photoTooLarge: isEn
      ? `Each photo must be ${maxPhotoMb} MB or smaller.`
      : `1枚あたり${maxPhotoMb}MB以下の写真を選んでください。`,
    photoUnsupported: isEn
      ? "Unsupported image format. Choose JPEG, PNG, WebP, HEIC, HEIF, or AVIF."
      : "対応していない画像形式です。JPEG・PNG・WebP などを選んでください。",
    photoPrepareFailed: isEn
      ? "Could not read a selected photo. Try another photo."
      : "写真を読み込めませんでした。別の写真をお試しください。",
    photoPreparing: isEn ? "Preparing..." : "準備中…",
    photoTooLargeBadge: isEn ? `Over ${maxPhotoMb} MB` : `${maxPhotoMb}MB超`,
    photoUnsupportedBadge: isEn ? "Unsupported format" : "非対応形式",
    photoErrorBadge: isEn ? "Unreadable" : "読込失敗",
    removePhoto: isEn ? "Remove" : "外す",
    selectedCountSuffix: isEn ? " selected" : "枚選択中",
    saving: isEn ? "Saving..." : "保存しています…",
    uploadingPhotoPrefix: isEn ? "Sending photos (" : "写真を送信しています（",
    uploadingPhotoSuffix: isEn ? ")..." : "）…",
    savedPrivate: isEn ? "Saved privately on this device." : "「自分だけ」として保存しました。",
    savedWithPhotosPrefix: isEn ? "Saved privately (" : "「自分だけ」として保存しました（写真",
    savedWithPhotosSuffix: isEn ? " photos, pending review)." : "枚・検査待ち）。",
    savedPartialPhotosPrefix: isEn ? "Record saved privately, but " : "記録は「自分だけ」として保存しましたが、写真",
    savedPartialPhotosSuffix: isEn ? " photo(s) failed to upload." : "枚の送信に失敗しました。",
    saveFailed: isEn ? "Could not save. Please try again." : "保存できませんでした。時間をおいてお試しください。",
    passLimitReached: isEn ? "Daily posting limit reached for this pass." : "本日の投稿上限に達しました。",
    destLimitReached: isEn ? "Daily posting limit reached for this destination." : "本日の受付上限に達しました。",
    qrStoppedError: isEn ? "Guest posting is currently paused." : "ただいまQRからの投稿を停止しています。",
    passRequiredError: isEn ? "Guest pass is no longer active. Reload the page." : "参加証が見つかりません。ページを再読み込みしてください。",
    recordsLoading: isEn ? "Loading records..." : "記録を読み込んでいます…",
    recordsEmpty: isEn ? "No records saved yet." : "まだ記録はありません。",
    recordsLoadFailed: isEn ? "Could not load records." : "記録を読み込めませんでした。",
    recordsCountSuffix: isEn ? " records" : "件",
    untitledRecord: isEn ? "Untitled" : "名前なし",
    noPhotos: isEn ? "No photos" : "写真なし",
    photosPrefix: isEn ? "" : "写真",
    photosSuffix: isEn ? " photo(s)" : "枚",
    visibilityPrivate: isEn ? "Private" : "自分だけ",
    statusPending: isEn ? "Pending review" : "検査待ち",
    statusInspected: isEn ? "Inspected" : "検査済み",
  };

  const photoPrepBlock = activePass && !qrStopped ? PHOTO_UPLOAD_PREPARATION_SCRIPT : "";

  const script = `<script>
(() => {
  const destKind = ${JSON.stringify(dest.kind)};
  const destId = ${JSON.stringify(dest.id)};
  const destKey = ${JSON.stringify(key)};
  const isInAppBrowser = ${JSON.stringify(isInAppBrowser)};
  const MAX_PHOTOS = ${GUEST_OBSERVATION_MAX_PHOTOS};
  const MAX_PHOTO_BYTES = ${GUEST_PHOTO_MAX_BYTES};
  const COPY = ${JSON.stringify(clientCopy)};
  ${photoPrepBlock}

  const ALLOWED_EXTENSIONS = {
    "image/jpeg": ["jpg", "jpeg"],
    "image/png": ["png"],
    "image/webp": ["webp"],
    "image/heic": ["heic"],
    "image/heif": ["heif"],
    "image/avif": ["avif"],
  };

  function base64DecodedBytes(dataUrlOrBase64) {
    const raw = String(dataUrlOrBase64 || "");
    const payload = raw.includes(",") ? (raw.split(",").pop() || "") : raw;
    if (!payload) return 0;
    return Math.floor((payload.length * 3) / 4) - (payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0);
  }

  function ensureMatchingFilename(filename, mimeType) {
    const allowed = ALLOWED_EXTENSIONS[mimeType];
    const base = String(filename || "upload").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "upload";
    if (!allowed || !allowed.length) return base;
    const ext = base.includes(".") ? (base.split(".").pop() || "").toLowerCase() : "";
    if (ext && allowed.includes(ext)) return base;
    const stem = base.replace(/\\.[A-Za-z0-9]+$/, "") || "upload";
    return stem + "." + allowed[0];
  }

  function validatePreparedPhoto(upload) {
    const mimeType = String(upload && upload.mimeType || "").split(";")[0].trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_EXTENSIONS, mimeType)) {
      return { ok: false, reason: "unsupported_type" };
    }
    const base64Data = String(upload && upload.base64Data || "");
    const bytes = base64DecodedBytes(base64Data) || Number(upload && upload.blob && upload.blob.size || 0);
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return { ok: false, reason: "empty" };
    }
    if (bytes > MAX_PHOTO_BYTES) {
      return { ok: false, reason: "too_large", bytes };
    }
    return {
      ok: true,
      mimeType,
      filename: ensureMatchingFilename(upload && upload.filename, mimeType),
      base64Data,
      bytes,
    };
  }

  function formatSizeMb(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function formatObservedAt(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw.slice(0, 16);
    const pad = (n) => String(n).padStart(2, "0");
    return parsed.getFullYear() + "/" + pad(parsed.getMonth() + 1) + "/" + pad(parsed.getDate())
      + " " + pad(parsed.getHours()) + ":" + pad(parsed.getMinutes());
  }

  function mapServerError(code) {
    if (code === "pass_daily_limit_exceeded") return COPY.passLimitReached;
    if (code === "destination_daily_limit_exceeded") return COPY.destLimitReached;
    if (code === "qr_stopped") return COPY.qrStoppedError;
    if (code === "guest_pass_required") return COPY.passRequiredError;
    if (code === "photo_count_limit_exceeded") return COPY.photoCountExceeded;
    if (code === "image_too_large") return COPY.photoTooLarge;
    return COPY.saveFailed;
  }

  const startBtn = document.getElementById("guest-start-btn");
  if (startBtn) {
    startBtn.addEventListener("click", async () => {
      startBtn.disabled = true;
      const res = await fetch("/api/v1/guest/pass/issue", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destinationKind: destKind, destinationId: destId }),
      });
      if (res.ok) {
        location.reload();
      } else {
        const statusEl = document.getElementById("guest-start-status");
        if (statusEl) statusEl.textContent = COPY.startFailed;
        startBtn.disabled = false;
      }
    });
  }

  const recordsList = document.getElementById("guest-records-list");
  const recordsStatus = document.getElementById("guest-records-status");
  const recordsCount = document.getElementById("guest-records-count");
  const recordsRetryWrap = document.getElementById("guest-records-retry-wrap");
  const recordsRetryBtn = document.getElementById("guest-records-retry-btn");

  async function loadGuestRecords() {
    if (!recordsList || !recordsStatus) return;
    recordsStatus.textContent = COPY.recordsLoading;
    if (recordsRetryWrap) recordsRetryWrap.hidden = true;
    try {
      const res = await fetch("/api/v1/guest/observations", {
        method: "GET",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });
      if (!res.ok) {
        recordsList.hidden = true;
        recordsStatus.textContent = res.status === 401 ? COPY.passRequiredError : COPY.recordsLoadFailed;
        if (recordsRetryWrap) recordsRetryWrap.hidden = false;
        return;
      }
      const data = await res.json().catch(() => ({}));
      const rawItems = Array.isArray(data.observations) ? data.observations : [];
      const items = rawItems.filter((item) => !item.destinationKey || item.destinationKey === destKey);
      if (recordsCount) {
        recordsCount.textContent = items.length > 0 ? String(items.length) + COPY.recordsCountSuffix : "";
      }
      recordsList.replaceChildren();
      if (items.length === 0) {
        recordsList.hidden = true;
        recordsStatus.textContent = COPY.recordsEmpty;
        return;
      }
      recordsStatus.textContent = "";
      for (const item of items) {
        const li = document.createElement("li");
        li.className = "zg-record-item";
        li.dataset.observationId = String(item.observationId || "");

        const head = document.createElement("div");
        head.className = "zg-record-head";

        const title = document.createElement("strong");
        title.className = "zg-record-title";
        title.textContent = item.taxonLabel ? String(item.taxonLabel) : COPY.untitledRecord;
        head.appendChild(title);

        const timeText = formatObservedAt(item.observedAt || item.createdAt);
        if (timeText) {
          const time = document.createElement("span");
          time.className = "zg-record-time";
          time.textContent = timeText;
          head.appendChild(time);
        }
        li.appendChild(head);

        if (item.note) {
          const noteEl = document.createElement("p");
          noteEl.className = "zg-record-note";
          noteEl.textContent = String(item.note);
          li.appendChild(noteEl);
        }

        const meta = document.createElement("div");
        meta.className = "zg-record-meta";

        const visPill = document.createElement("span");
        visPill.className = "zg-pill";
        visPill.textContent = COPY.visibilityPrivate;
        meta.appendChild(visPill);

        const photoCount = Number(item.photoCount || 0);
        const photoPill = document.createElement("span");
        photoPill.className = "zg-pill";
        photoPill.textContent = photoCount > 0
          ? COPY.photosPrefix + String(photoCount) + COPY.photosSuffix
          : COPY.noPhotos;
        meta.appendChild(photoPill);

        if (photoCount > 0) {
          const inspectPill = document.createElement("span");
          inspectPill.className = "zg-pill";
          inspectPill.textContent = item.inspectionStatus === "inspected"
            ? COPY.statusInspected
            : COPY.statusPending;
          meta.appendChild(inspectPill);
        }

        li.appendChild(meta);
        recordsList.appendChild(li);
      }
      recordsList.hidden = false;
    } catch (_) {
      recordsList.hidden = true;
      recordsStatus.textContent = COPY.recordsLoadFailed;
      if (recordsRetryWrap) recordsRetryWrap.hidden = false;
    }
  }

  if (recordsRetryBtn) {
    recordsRetryBtn.addEventListener("click", () => { void loadGuestRecords(); });
  }
  if (recordsList) {
    void loadGuestRecords();
  }

  const postForm = document.getElementById("guest-post-form");
  const photoInput = document.getElementById("zg-photos");
  const photoList = document.getElementById("zg-photo-list");
  const photoCountEl = document.getElementById("zg-photo-count");
  const photoErrorEl = document.getElementById("zg-photo-error");
  const postSubmitBtn = document.getElementById("guest-post-submit");
  const postStatusEl = document.getElementById("guest-post-status");

  let selectedPhotos = [];
  let nextPhotoId = 1;
  let submitting = false;

  function setPhotoError(msg) {
    if (photoErrorEl) photoErrorEl.textContent = msg || "";
  }

  function computePhotoValidationError() {
    if (isInAppBrowser && selectedPhotos.length > 0) return COPY.inAppPhotoBlocked;
    if (selectedPhotos.length > MAX_PHOTOS) return COPY.photoCountExceeded;
    for (const item of selectedPhotos) {
      if (item.status === "error") {
        if (item.errorReason === "too_large") return COPY.photoTooLarge;
        if (item.errorReason === "unsupported_type") return COPY.photoUnsupported;
        return COPY.photoPrepareFailed;
      }
    }
    return "";
  }

  function renderSelectedPhotos() {
    if (!photoList || !photoCountEl) return;
    if (selectedPhotos.length === 0) {
      photoCountEl.hidden = true;
      photoCountEl.textContent = "";
      photoList.hidden = true;
      photoList.replaceChildren();
      setPhotoError("");
      return;
    }
    photoCountEl.hidden = false;
    photoCountEl.textContent = String(selectedPhotos.length) + " / " + String(MAX_PHOTOS) + COPY.selectedCountSuffix;
    photoList.replaceChildren();
    for (const item of selectedPhotos) {
      const li = document.createElement("li");
      li.className = "zg-photo-item" + (item.status === "error" ? " is-error" : "");

      if (item.previewUrl) {
        const img = document.createElement("img");
        img.className = "zg-photo-thumb";
        img.src = item.previewUrl;
        img.alt = "";
        li.appendChild(img);
      }

      const info = document.createElement("div");
      info.className = "zg-photo-info";

      const name = document.createElement("span");
      name.className = "zg-photo-name";
      name.textContent = item.file && item.file.name ? String(item.file.name) : "photo";
      info.appendChild(name);

      const sub = document.createElement("span");
      sub.className = "zg-photo-sub";
      if (item.status === "preparing") {
        sub.textContent = COPY.photoPreparing;
      } else if (item.status === "error") {
        sub.className = "zg-photo-sub is-error";
        sub.textContent = item.errorReason === "too_large"
          ? COPY.photoTooLargeBadge
          : item.errorReason === "unsupported_type"
            ? COPY.photoUnsupportedBadge
            : COPY.photoErrorBadge;
      } else if (item.prepared) {
        sub.textContent = formatSizeMb(item.prepared.bytes);
      }
      info.appendChild(sub);
      li.appendChild(info);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "zg-photo-remove";
      removeBtn.textContent = COPY.removePhoto;
      removeBtn.disabled = submitting;
      removeBtn.setAttribute("aria-label", COPY.removePhoto + ": " + (item.file && item.file.name ? item.file.name : String(item.id)));
      removeBtn.addEventListener("click", () => {
        if (item.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(item.previewUrl);
        }
        selectedPhotos = selectedPhotos.filter((entry) => entry.id !== item.id);
        if (selectedPhotos.length <= MAX_PHOTOS) {
          for (const entry of selectedPhotos) {
            if (!entry.promise) startPrepareItem(entry);
          }
        }
        renderSelectedPhotos();
      });
      li.appendChild(removeBtn);

      photoList.appendChild(li);
    }
    photoList.hidden = false;
    setPhotoError(computePhotoValidationError());
  }

  function startPrepareItem(item) {
    if (typeof preparePhotoUpload !== "function") {
      item.status = "error";
      item.errorReason = "prepare_failed";
      item.promise = Promise.resolve();
      return;
    }
    item.status = "preparing";
    item.promise = Promise.resolve()
      .then(() => preparePhotoUpload(item.file))
      .then((upload) => {
        const validated = validatePreparedPhoto(upload);
        if (!validated.ok) {
          item.status = "error";
          item.errorReason = validated.reason;
          item.prepared = null;
        } else {
          item.status = "ready";
          item.errorReason = null;
          item.prepared = validated;
        }
        renderSelectedPhotos();
      })
      .catch(() => {
        item.status = "error";
        item.errorReason = "prepare_failed";
        item.prepared = null;
        renderSelectedPhotos();
      });
  }

  function clearSelectedPhotos() {
    for (const item of selectedPhotos) {
      if (item.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    selectedPhotos = [];
    if (photoInput) photoInput.value = "";
    renderSelectedPhotos();
  }

  if (photoInput) {
    photoInput.addEventListener("change", () => {
      const files = Array.from(photoInput.files || []);
      photoInput.value = "";
      if (!files.length) return;
      if (isInAppBrowser) {
        setPhotoError(COPY.inAppPhotoBlocked);
        return;
      }
      for (const file of files) {
        const previewUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(file)
          : "";
        const item = {
          id: nextPhotoId++,
          file,
          previewUrl,
          status: "queued",
          errorReason: null,
          prepared: null,
          promise: null,
        };
        selectedPhotos.push(item);
        if (selectedPhotos.length <= MAX_PHOTOS) {
          startPrepareItem(item);
        }
      }
      renderSelectedPhotos();
    });
  }

  if (postForm) {
    postForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submitting) return;
      if (postStatusEl) postStatusEl.textContent = "";

      if (isInAppBrowser && selectedPhotos.length > 0) {
        setPhotoError(COPY.inAppPhotoBlocked);
        if (postStatusEl) postStatusEl.textContent = COPY.inAppPhotoBlocked;
        return;
      }
      if (selectedPhotos.length > MAX_PHOTOS) {
        setPhotoError(COPY.photoCountExceeded);
        if (postStatusEl) postStatusEl.textContent = COPY.photoCountExceeded;
        return;
      }

      submitting = true;
      if (postSubmitBtn) postSubmitBtn.disabled = true;
      if (photoInput) photoInput.disabled = true;
      renderSelectedPhotos();

      try {
        for (const item of selectedPhotos) {
          if (!item.promise) startPrepareItem(item);
        }
        await Promise.all(selectedPhotos.map((item) => item.promise));
        renderSelectedPhotos();

        const validationError = computePhotoValidationError();
        if (validationError) {
          setPhotoError(validationError);
          if (postStatusEl) postStatusEl.textContent = validationError;
          return;
        }

        if (postStatusEl) postStatusEl.textContent = COPY.saving;
        const fd = new FormData(postForm);
        const preparedPhotos = selectedPhotos.map((item) => item.prepared).filter(Boolean);
        const createRes = await fetch("/api/v1/guest/observations", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            destinationKind: destKind,
            destinationId: destId,
            taxonLabel: fd.get("taxonLabel") || undefined,
            note: fd.get("note") || undefined,
            photoCount: preparedPhotos.length,
          }),
        });
        const createData = await createRes.json().catch(() => ({}));
        if (!createRes.ok || !createData.observationId) {
          if (postStatusEl) postStatusEl.textContent = mapServerError(createData.error);
          return;
        }

        let uploadedCount = 0;
        let failedCount = 0;
        for (let i = 0; i < preparedPhotos.length; i += 1) {
          const photo = preparedPhotos[i];
          if (postStatusEl) {
            postStatusEl.textContent = COPY.uploadingPhotoPrefix + String(i + 1) + "/" + String(preparedPhotos.length) + COPY.uploadingPhotoSuffix;
          }
          try {
            const photoRes = await fetch(
              "/api/v1/guest/observations/" + encodeURIComponent(createData.observationId) + "/photos",
              {
                method: "POST",
                credentials: "same-origin",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  mimeType: photo.mimeType,
                  filename: photo.filename,
                  base64Data: photo.base64Data,
                }),
              }
            );
            if (photoRes.ok) {
              uploadedCount += 1;
            } else {
              failedCount += 1;
            }
          } catch (_) {
            failedCount += 1;
          }
        }

        postForm.reset();
        clearSelectedPhotos();
        if (postStatusEl) {
          if (failedCount > 0) {
            postStatusEl.textContent = COPY.savedPartialPhotosPrefix + String(failedCount) + COPY.savedPartialPhotosSuffix;
          } else if (uploadedCount > 0) {
            postStatusEl.textContent = COPY.savedWithPhotosPrefix + String(uploadedCount) + COPY.savedWithPhotosSuffix;
          } else {
            postStatusEl.textContent = COPY.savedPrivate;
          }
        }
        await loadGuestRecords();
      } catch (_) {
        if (postStatusEl) postStatusEl.textContent = COPY.saveFailed;
      } finally {
        submitting = false;
        if (postSubmitBtn) postSubmitBtn.disabled = false;
        if (photoInput && !isInAppBrowser) photoInput.disabled = false;
        renderSelectedPhotos();
      }
    });
  }

  const handoffBtn = document.getElementById("guest-handoff-btn");
  if (handoffBtn) {
    handoffBtn.addEventListener("click", async () => {
      handoffBtn.disabled = true;
      try {
        const res = await fetch("/api/v1/guest/handoff-code", {
          method: "POST",
          credentials: "same-origin",
        });
        const data = await res.json().catch(() => ({}));
        const out = document.getElementById("guest-handoff-code");
        if (out) out.textContent = data.code || COPY.handoffFailed;
      } finally {
        handoffBtn.disabled = false;
      }
    });
  }

  const discardBtn = document.getElementById("guest-discard-btn");
  if (discardBtn) {
    discardBtn.addEventListener("click", async () => {
      const res = await fetch("/api/v1/guest/pass/discard", {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.ok) location.reload();
    });
  }

  const recoverForm = document.getElementById("guest-recover-form");
  if (recoverForm) {
    recoverForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = new FormData(recoverForm).get("handoffCode");
      const res = await fetch("/api/v1/guest/handoff/recover", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoffCode: code }),
      });
      if (res.ok) {
        location.reload();
      } else {
        const statusEl = document.getElementById("guest-recover-status");
        if (statusEl) statusEl.textContent = COPY.recoverFailed;
      }
    });
  }
})();
</script>`;

  const html = `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(destTitle)} — ZUKAN</title>
  <style>
    :root{
      color-scheme:light dark;
      --bg:#FFFFFF;
      --surface:#F7F7F3;
      --ink:#17211B;
      --muted:#55615A;
      --action:#143F2E;
      --action-hover:#0F3023;
      --action-active:#0A241A;
      --on-action:#FFFFFF;
      --logo:#245C3A;
      --line:#DDE2DC;
      --control:#68746C;
      --badge-bg:#E8EFEA;
      --warn:#8A4B00;
      --error:#B42318;
      --success:#146C43;
      --focus-ring:#FFD43D;
      --focus-outline:#000000;
    }
    @media (prefers-color-scheme: dark){
      :root{
        --bg:#111A14;
        --surface:#1B261E;
        --ink:#F2F8F3;
        --muted:#C3D5C7;
        --action:#86D9A2;
        --action-hover:#A7E7BC;
        --action-active:#68C88A;
        --on-action:#082014;
        --logo:#86D9A2;
        --line:#39463D;
        --control:#91A096;
        --badge-bg:#1F3528;
        --warn:#FFC36B;
        --error:#FF8B82;
        --success:#69D09A;
        --focus-ring:#FFD43D;
        --focus-outline:#000000;
      }
    }
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    body{margin:0;background:var(--bg);color:var(--ink);font-family:"Noto Sans JP",system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.7}
    .zg-main{max-width:640px;margin:0 auto;padding:24px 20px 56px;display:grid;gap:16px}
    .zg-header{display:grid;gap:4px}
    .zg-brand{margin:0;display:flex;align-items:center;gap:8px}.zg-brand img{display:block}.zg-brand .zg-wordmark{height:21px;width:auto}
    .zg-dest-kind{margin:0;color:var(--muted);font-size:14px}
    .zg-title{margin:0;font-size:24px;line-height:1.35;overflow-wrap:anywhere}
    .zg-card{padding:20px;border:1px solid var(--line);border-radius:8px;background:var(--surface);display:grid;gap:12px}
    .zg-card h2{margin:0;font-size:18px;line-height:1.4}
    .zg-card p{margin:0}
    .zg-warn{padding:16px;border:1px solid var(--line);border-inline-start:4px solid var(--warn);border-radius:8px;background:var(--surface);color:var(--ink);display:grid;gap:6px;font-size:15px}
    .zg-warn strong{color:var(--warn)}
    .zg-warn p{margin:0}
    .zg-badge{margin:0;padding:8px 12px;border-radius:8px;background:var(--badge-bg);color:var(--action);font-weight:700;font-size:14px}
    .zg-form{display:grid;gap:14px}
    .zg-field{display:grid;gap:6px}
    .zg-field label,.zg-field-label{font-weight:700;font-size:15px}
    .zg-hint{margin:0;color:var(--muted);font-size:14px}
    .zg-form input:not([type="file"]),.zg-form textarea{width:100%;min-height:44px;padding:10px 12px;border:1px solid var(--control);border-radius:4px;background:var(--bg);color:var(--ink);font:inherit}
    .zg-photo-picker{position:relative;display:inline-flex;align-items:center;justify-content:center;justify-self:start;min-height:44px;padding:10px 16px;border:1px solid var(--action);border-radius:4px;background:var(--bg);color:var(--action);font-weight:700;cursor:pointer}
    .zg-photo-picker input[type="file"]{position:absolute;inset:0;width:1px;height:1px;opacity:0;overflow:hidden}
    .zg-photo-picker:has(input:focus-visible){outline:2px solid var(--focus-outline);outline-offset:2px;box-shadow:0 0 0 4px var(--focus-ring)}
    .zg-photo-picker.is-disabled,.zg-photo-picker:has(input:disabled){opacity:.55;border-color:var(--control);color:var(--muted);cursor:not-allowed}
    .zg-photo-count{margin:0;font-size:14px;color:var(--muted);font-weight:700}
    .zg-photo-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
    .zg-photo-item{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
    .zg-photo-item.is-error{border-color:var(--error)}
    .zg-photo-thumb{width:52px;height:52px;object-fit:cover;border-radius:4px;background:var(--surface);display:block}
    .zg-photo-info{display:grid;gap:2px;min-width:0}
    .zg-photo-name{font-size:14px;font-weight:700;overflow-wrap:anywhere}
    .zg-photo-sub{font-size:14px;color:var(--muted)}
    .zg-photo-sub.is-error{color:var(--error);font-weight:700}
    .zg-photo-remove{min-height:44px;min-width:44px;padding:6px 12px;border:1px solid var(--control);border-radius:4px;background:var(--bg);color:var(--ink);font:inherit;font-size:14px;font-weight:700;cursor:pointer}
    .zg-error{margin:0;font-size:14px;font-weight:700;color:var(--error)}
    .zg-error:empty,.zg-status:empty,.zg-code:empty{display:none}
    .zg-btn-primary{min-height:48px;padding:12px 18px;border:0;border-radius:4px;background:var(--action);color:var(--on-action);font:inherit;font-weight:700;cursor:pointer}
    .zg-btn-primary:hover:not(:disabled){background:var(--action-hover)}
    .zg-btn-primary:active:not(:disabled){background:var(--action-active)}
    .zg-btn-primary:disabled,.zg-btn-outline:disabled{opacity:.6;cursor:not-allowed}
    .zg-btn-outline{min-height:44px;padding:10px 16px;border:1px solid var(--action);border-radius:4px;background:var(--bg);color:var(--action);font:inherit;font-weight:700;cursor:pointer;justify-self:start}
    .zg-btn-text{min-height:44px;padding:8px 4px;border:0;background:transparent;color:var(--muted);font:inherit;font-size:15px;text-decoration:underline;cursor:pointer;justify-self:start}
    .zg-code{font-family:ui-monospace,monospace;font-size:18px;font-weight:700;letter-spacing:.06em;color:var(--action);padding:10px 12px;border:1px solid var(--line);border-radius:4px;background:var(--bg);overflow-wrap:anywhere}
    .zg-honest-note{font-size:14px;color:var(--warn);font-weight:700}
    .zg-status{margin:0;font-size:14px;color:var(--muted)}
    .zg-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
    .zg-count{font-size:14px;color:var(--muted);font-weight:700}
    .zg-records{list-style:none;margin:0;padding:0;display:grid;gap:10px}
    .zg-record-item{padding:12px 14px;border:1px solid var(--line);border-radius:8px;background:var(--bg);display:grid;gap:6px}
    .zg-record-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .zg-record-title{font-size:16px;line-height:1.4;overflow-wrap:anywhere}
    .zg-record-time{font-size:14px;color:var(--muted)}
    .zg-record-note{margin:0;font-size:15px;color:var(--ink);overflow-wrap:anywhere}
    .zg-record-meta{display:flex;flex-wrap:wrap;gap:6px}
    .zg-pill{display:inline-flex;align-items:center;padding:2px 10px;border-radius:999px;background:var(--badge-bg);color:var(--action);font-size:14px;font-weight:700}
    .zg-records-retry{display:flex}
    :is(button,input,textarea):focus-visible{outline:2px solid var(--focus-outline);outline-offset:2px;box-shadow:0 0 0 4px var(--focus-ring)}
    @media (min-width: 720px){
      .zg-main{padding:32px 28px 64px;gap:20px}
      .zg-title{font-size:28px}
    }
    @media (prefers-reduced-motion: reduce){
      *{transition:none!important;animation:none!important}
    }
  </style>
</head>
<body>
  <main class="zg-main" data-guest-entry-page="1" data-guest-dest="${escapeHtml(key)}">
    <header class="zg-header">
      <p class="zg-brand"><img src="/assets/brand/zukan-symbol-v2.svg" alt="ZUKAN" width="34" height="34"><img class="zg-wordmark" src="/assets/brand/zukan-wordmark-v2.svg" alt="" aria-hidden="true" width="93" height="20"></p>
      <p class="zg-dest-kind">${dest.kind === "event" ? (isEn ? "Observation Event" : "観察会") : (isEn ? "Place" : "場所")}</p>
      <h1 class="zg-title">${escapeHtml(destTitle)}</h1>
    </header>
    ${inAppWarning}
    ${stoppedBanner}
    ${actionSection}
  </main>
  ${script}
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
