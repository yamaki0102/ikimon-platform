import { createHash } from "node:crypto";
import { FACE_PRIVACY_CLIENT_SCRIPT } from "../../src/ui/facePrivacyScript";
import { PHOTO_UPLOAD_PREPARATION_SCRIPT } from "../../src/ui/photoUploadPreparation";
import type { HashedStaticAsset } from "../../src/ui/mapExplorerAssets";
import { ZUKAN_RECORD_PLACE_TIME_SCRIPT } from "./zukanRecordPlaceAndTime";
import { ZUKAN_RECORD_INPUT_SCRIPT } from "./zukanRecordInput";
import { ZUKAN_RECORD_MEMO_ONLY_SCRIPT } from "./zukanRecordMemoOnly";
import { ZUKAN_RECORD_CAPTURE_SCRIPT } from "./zukanRecordEntry";
import { ZUKAN_RECORD_EFFORT_SCRIPT } from "./zukanRecordEffort";
import { ZUKAN_PREV_LOCATION_SCRIPT } from "./zukanPrevLocation";

const RECORD_PAGE_SCRIPT_BODY = `window.ikimonFacePrivacyAssetBase = "/assets/face-privacy";
${FACE_PRIVACY_CLIENT_SCRIPT}
${ZUKAN_RECORD_PLACE_TIME_SCRIPT}
${ZUKAN_RECORD_INPUT_SCRIPT}
${ZUKAN_RECORD_MEMO_ONLY_SCRIPT}
${ZUKAN_RECORD_EFFORT_SCRIPT}
${ZUKAN_PREV_LOCATION_SCRIPT}
  (() => {
    const __rc = JSON.parse(document.getElementById("record-page-config").textContent || "{}");
    const copy = __rc.copy;
    ${PHOTO_UPLOAD_PREPARATION_SCRIPT}
    const form = document.getElementById("record-form");
    const status = document.getElementById("record-status");
    const savedLinks = document.getElementById("record-saved-links");
    const initialPlaceId = new URLSearchParams(location.search).get("placeId") || "";
    const submitPanel = document.getElementById("record-submit-panel");
    const confirmDialog = document.getElementById("record-confirm");
    const reviewOpen = document.getElementById("record-review-open");
    const confirmCount = document.getElementById("record-confirm-count");
    const confirmNote = document.getElementById("record-confirm-note");
    const confirmLocation = document.getElementById("record-confirm-location");
    const confirmDatetime = document.getElementById("record-confirm-datetime");
    const confirmTargets = document.getElementById("record-confirm-targets");
    const confirmAudience = document.getElementById("record-confirm-audience");
    const confirmSave = document.getElementById("record-confirm-save");
    const linkTargetInputs = () => Array.from(document.querySelectorAll('input[name="linkTarget"]'));
    const selectedLinkTargets = () => linkTargetInputs().filter((el) => el.checked).map((el) => el.value);
    linkTargetInputs().forEach((el) => {
      el.addEventListener("change", () => {
        const inputs = linkTargetInputs();
        const mineOnly = inputs.find((input) => input.value === "mine_only");
        if (el.value === "mine_only" && el.checked) {
          inputs.forEach((input) => { if (input.value !== "mine_only") input.checked = false; });
        } else if (el.checked && mineOnly) {
          mineOnly.checked = false;
        }
      });
    });
    const cameraInput = document.getElementById("record-media-camera");
    const photoInput = document.getElementById("record-media-photo");
    const videoInput = document.getElementById("record-media-video");
    const recordPrefix = __rc.prefix;
    const eventContext = {
      eventCode: document.body.dataset.eventCode || "",
      eventSessionId: document.body.dataset.eventSessionId || "",
      teamId: document.body.dataset.eventTeamId || "",
      participantRole: document.body.dataset.eventParticipantRole || ""
    };
    let mediaKind = document.body.dataset.recordStart === "video" ? "video" : "photo";
    const RECORD_BEAT_SOURCE = {
      placeRecords: "出典：自動で選んだ場所と、ZUKANに残っている記録から",
      records: "出典：この場所に残っている記録から",
      aiCandidate: "見方：AIの候補です。確かとは限りません",
      aiProposal: "次の一手：AIの提案です",
      input: "出典：あなたの入力から"
    };
    const RECORD_BEAT_COPY = {
      placeRecord: (place, count, year) => count
        ? place + "での記録です。この記録を含めて、" + year + "年のこの場所の記録は" + count + "件になりました。"
        : place + "での記録です。",
      noPlace: "場所なしの記録です。",
      noPlaceNote: "場所が付くと、その土地の話も届くようになります。下のボタンから、いま付けることもできます（あとからでも、記録のページで付けられます）。",
      noCandidate: "今回は、見方と次の一手は届きませんでした。確かな候補が無いときは、無理に出しません。",
      view: "去年の同じ場所を見る",
      again: "もう一枚撮る"
    };
    function selectedPlaceName(resolvedPlaceId) {
      const placeEl = document.getElementById("record-place-id");
      const labelEl = document.getElementById("record-selected-place-label");
      const datasetName = placeEl && placeEl.dataset ? String(placeEl.dataset.name || "").trim() : "";
      if (datasetName) return datasetName;
      const raw = labelEl && labelEl.textContent ? String(labelEl.textContent).trim() : "";
      const label = raw.replace(/^(?:Selected place|選んだ場所):\s*/, "").trim();
      if (placeEl && String(placeEl.value || "").trim() && label && !/^(?:No place selected yet\.|まだ場所を選んでいません。)$/.test(label)) return label;
      return "";
    }
    function savedVisibilityValue(publicOutcome) {
      if (publicOutcome === "private") return "private";
      if (publicOutcome === "held") return "held";
      const checked = linkTargetInputs().filter((el) => el.checked).map((el) => el.value);
      if (checked.length && checked.includes("mine_only") && !checked.includes("place_zukan")) return "private";
      return "public";
    }
    function showSavedRecordLinks(visitId, resolvedPlaceId, publicOutcome) {
      const placeName = selectedPlaceName(resolvedPlaceId);
      const visibility = savedVisibilityValue(publicOutcome);
      if (typeof stageSaved === "function") stageSaved(visitId, resolvedPlaceId, publicOutcome, { placeName, visibility });
      if (!savedLinks) return;
      savedLinks.textContent = "";
      const isEn = recordPrefix === "/en";
      const items = [
        { href: recordPrefix + "/observations/" + encodeURIComponent(visitId), label: isEn ? "Open this record" : "この記録を見る", primary: true },
        { href: recordPrefix + "/records?view=mine", label: isEn ? "My records" : "自分の記録", primary: false }
      ];
      if (eventContext.eventSessionId) {
        items.push({ href: recordPrefix + "/events/" + encodeURIComponent(eventContext.eventSessionId) + "/live", label: isEn ? "Back to event" : "観察会に戻る", primary: false });
      }
      if (resolvedPlaceId) {
        items.push({ href: recordPrefix + "/places/" + encodeURIComponent(resolvedPlaceId), label: isEn ? "Open place" : "場所ページを見る", primary: false });
      } else {
        items.push({ href: recordPrefix + "/map", label: isEn ? "Open map" : "地図を見る", primary: false });
      }
      for (const item of items) {
        const anchor = document.createElement("a");
        anchor.href = item.href;
        anchor.textContent = item.label;
        if (item.primary) anchor.className = "is-primary";
        savedLinks.appendChild(anchor);
      }
      savedLinks.hidden = false;
      showFourBeats(visitId);
    }

    // ---- Experience unit 1: four beats after save + sensitive-place guard ----
    let beatsStartedFor = "";
    function beatsPanel() {
      let panel = document.getElementById("record-beats");
      if (!panel && savedLinks && savedLinks.parentElement) {
        panel = document.createElement("section");
        panel.id = "record-beats";
        panel.className = "record-beats";
        savedLinks.parentElement.insertBefore(panel, savedLinks.nextSibling);
      }
      return panel;
    }
    function addBeatNode(parent, text, source, kind) {
      const p = document.createElement("p");
      p.className = "rb-beat rb-beat-" + (kind || "beat");
      p.setAttribute("data-rb-beat", kind || "beat");
      const body = document.createElement("span");
      body.textContent = text;
      p.appendChild(body);
      if (source) {
        const src = document.createElement("span");
        src.className = "rb-beat-src";
        src.setAttribute("data-rb-source", kind || "beat");
        src.textContent = source;
        p.appendChild(src);
      }
      parent.appendChild(p);
      return p;
    }
    function fillBeat3(text) {
      const slot = document.getElementById("record-beat3-slot");
      if (!slot || slot.dataset.filled) return;
      slot.dataset.filled = "1";
      slot.classList.remove("is-empty");
      const empty = slot.querySelector && slot.querySelector("[data-record-beat-empty]");
      if (empty && empty.parentNode) empty.parentNode.removeChild(empty);
      const p = addBeatNode(slot, text, RECORD_BEAT_SOURCE.aiCandidate, "view");
      p.classList.add("rb-beat3");
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => slot.classList.add("is-in"));
    }
    function renderBeats(beats) {
      const panel = beatsPanel();
      if (!panel) return;
      const isEn = recordPrefix === "/en";
      panel.textContent = "";
      panel.setAttribute("data-rb-state", !beats.placeId ? "no-place" : beats.beat3 || beats.beat3Pending ? "with-place" : "no-candidate");
      const list = document.createElement("div");
      const dateText = beats.observedDate ? String(beats.observedDate).slice(0, 10).replace(/-/g, "/") : "";
      if (!beats.placeId) {
        addBeatNode(list, isEn ? "A record without a place." : RECORD_BEAT_COPY.noPlace, isEn ? "Source: your input" : RECORD_BEAT_SOURCE.input, "receive");
        const note = document.createElement("p");
        note.className = "rb-beat-note";
        note.setAttribute("data-record-beat-note", "no-place");
        note.textContent = isEn
          ? "Once a place is attached, stories from that place can reach you too. You can attach one from the button below (or later on the record page)."
          : RECORD_BEAT_COPY.noPlaceNote;
        list.appendChild(note);
        const nav = document.createElement("div");
        nav.className = "rb-nav";
        const again = document.createElement("a");
        again.href = location.pathname + location.search;
        again.textContent = isEn ? "Take another" : RECORD_BEAT_COPY.again;
        nav.appendChild(again);
        list.appendChild(nav);
        panel.appendChild(list);
        return;
      }
      const year = beats.observedDate ? Number(String(beats.observedDate).slice(0, 4)) : 0;
      const sentence = beats.timeline && Array.isArray(beats.timeline.years) ? beats.timeline.years.find((y) => Number(y.year) === year) : null;
      const count = sentence && Number.isFinite(Number(sentence.count)) ? Number(sentence.count) : null;
      addBeatNode(list,
        isEn
          ? (beats.placeName || "") + " (" + dateText + ")" + (count !== null ? " — including this record, " + count + " records at this place in " + year + "." : ".")
          : RECORD_BEAT_COPY.placeRecord(beats.placeName || "", count, year),
        isEn ? "Source: the auto-selected place and records kept in ZUKAN" : RECORD_BEAT_SOURCE.placeRecords,
        "receive");
      if (beats.beat2) {
        addBeatNode(list, beats.beat2.text, isEn ? "Source: records kept at this place" : RECORD_BEAT_SOURCE.records, "land");
      }
      const slot = document.createElement("div");
      slot.className = "rb-beat3-slot";
      slot.id = "record-beat3-slot";
      list.appendChild(slot);
      if (beats.beat3) {
        fillBeat3(beats.beat3.text);
      } else if (!beats.beat3Pending) {
        slot.classList.add("is-gone", "is-empty");
        const empty = document.createElement("p");
        empty.className = "rb-beat-empty";
        empty.setAttribute("data-record-beat-empty", "1");
        empty.textContent = isEn ? "This time, no viewpoint or next step was available. When there is no reliable candidate, we do not force one." : ztCopyData && ztCopyData.savedNoCandidates ? ztCopyData.savedNoCandidates : RECORD_BEAT_COPY.noCandidate;
        slot.appendChild(empty);
      }
      const nav = document.createElement("div");
      nav.className = "rb-nav";
      if (beats.pastRecordHref) {
        const a = document.createElement("a");
        a.href = recordPrefix + beats.pastRecordHref;
        a.textContent = isEn ? "See this place last year" : RECORD_BEAT_COPY.view;
        nav.appendChild(a);
      }
      const again = document.createElement("a");
      again.href = location.pathname + location.search;
      again.textContent = isEn ? "Take another" : RECORD_BEAT_COPY.again;
      nav.appendChild(again);
      list.appendChild(nav);
      panel.appendChild(list);
    }
    async function loadBeats(visitId, attempt) {
      try {
        const res = await fetch("/api/v1/observations/" + encodeURIComponent(visitId) + "/beats", { credentials: "same-origin" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data || !data.beats) return;
        if (attempt === 0) renderBeats(data.beats);
        else if (data.beats.beat3) fillBeat3(data.beats.beat3.text);
        if (!data.beats.beat3) {
          if (data.beats.beat3Pending && attempt < 2) {
            window.setTimeout(() => loadBeats(visitId, attempt + 1), attempt === 0 ? 2000 : 2500);
          } else {
            const slot = document.getElementById("record-beat3-slot");
            if (slot && !slot.dataset.filled) {
              slot.classList.add("is-gone", "is-empty");
              if (!slot.querySelector || !slot.querySelector("[data-record-beat-empty]")) {
                const empty = document.createElement("p");
                empty.className = "rb-beat-empty";
                empty.setAttribute("data-record-beat-empty", "1");
                empty.textContent = recordPrefix === "/en" ? "This time, no viewpoint or next step was available. When there is no reliable candidate, we do not force one." : RECORD_BEAT_COPY.noCandidate;
                slot.appendChild(empty);
              }
            }
          }
        }
      } catch { /* the beats face is additive; stay silent on failure */ }
    }
    function showFourBeats(visitId) {
      if (!visitId || beatsStartedFor === visitId) return;
      beatsStartedFor = visitId;
      loadBeats(visitId, 0);
    }
    let guardPlaceId = "";
    function showSensitiveGuard() {
      let band = document.getElementById("record-sensitive-guard");
      if (!band) {
        band = document.createElement("div");
        band.id = "record-sensitive-guard";
        band.className = "record-sensitive-guard";
        const text = document.createElement("p");
        text.textContent = recordPrefix === "/en"
          ? "Rare species have been recorded here before. Photos are welcome as they are — when published, the exact location stays protected."
          : "この場所では、以前に希少な種が記録されています。撮影はそのままで大丈夫です。公開のとき、場所が分かりすぎないよう守られます。";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = recordPrefix === "/en" ? "Got it" : "わかった";
        btn.addEventListener("click", () => { band.hidden = true; });
        band.appendChild(text);
        band.appendChild(btn);
        if (submitPanel && submitPanel.parentElement) submitPanel.parentElement.insertBefore(band, submitPanel);
        else if (form) form.insertBefore(band, form.firstChild);
      }
      band.hidden = false;
    }
    async function checkSensitiveGuard(placeId) {
      const band = document.getElementById("record-sensitive-guard");
      if (!placeId) { if (band) band.hidden = true; return; }
      if (placeId === guardPlaceId) return;
      guardPlaceId = placeId;
      try {
        const res = await fetch("/api/v1/places/" + encodeURIComponent(placeId) + "/sensitive-flag", { credentials: "same-origin" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data && data.hasSensitive) showSensitiveGuard();
        else { const b = document.getElementById("record-sensitive-guard"); if (b) b.hidden = true; }
      } catch { /* the guard is additive; stay silent on failure */ }
    }
    const placeIdInputEl = document.getElementById("record-place-id");
    if (placeIdInputEl) placeIdInputEl.addEventListener("change", () => checkSensitiveGuard(placeIdInputEl.value || ""));
    if (initialPlaceId) checkSensitiveGuard(initialPlaceId);

    function savedOutcomeMessage(outcome) {
      const isEn = recordPrefix === "/en";
      if (outcome === "private") return isEn ? "Saved privately" : "自分のみで保存しました";
      if (outcome === "held") return isEn ? "Won't be published until review is complete" : "確認が終わるまで公開されません";
      return isEn ? "Published to the place page" : "場所のページに載りました";
    }
    function setStatus(message, error) {
      if (typeof stageStatus === "function") stageStatus(message, error);
      if (!status) return;
      status.textContent = message;
      status.style.color = error ? "#b42318" : "";
    }
    let progressBar = null;
    let progressFill = null;
    let progressAnim = null;
    function showProgress() {
      if (!status) return;
      if (progressBar && progressBar.parentNode === status) return;
      if (!progressBar) {
        progressBar = document.createElement("div");
        progressBar.setAttribute("role", "progressbar");
        progressBar.setAttribute("aria-label", recordPrefix === "/en" ? "Working" : "処理中");
        progressBar.style.cssText = "height:4px;border-radius:999px;background:#dde2dc;overflow:hidden;margin:8px 0;max-width:480px";
        progressFill = document.createElement("span");
        progressFill.style.cssText = "display:block;height:100%;width:40%;border-radius:999px;background:#143F2E";
        progressBar.appendChild(progressFill);
        if (progressFill.animate) {
          progressAnim = progressFill.animate([{ transform: "translateX(-110%)" }, { transform: "translateX(260%)" }], { duration: 1100, iterations: Infinity, easing: "ease-in-out" });
        }
      }
      status.appendChild(progressBar);
    }
    function setProgressFraction(done, total) {
      if (!progressFill || !total) return;
      if (progressAnim) { progressAnim.cancel(); progressAnim = null; }
      progressFill.style.width = Math.max(4, Math.round((done / total) * 100)) + "%";
    }
    function hideProgress() {
      if (progressAnim) { progressAnim.cancel(); progressAnim = null; }
      if (progressBar && progressBar.parentNode) progressBar.parentNode.removeChild(progressBar);
      progressBar = null;
      progressFill = null;
    }

    let selectedPhotos = [];
    let photoPreviewUrls = [];
    let capturedVideoFile = null;
    function selectedFiles() {
      const input = mediaKind === "video" ? videoInput : photoInput;
      if (mediaKind === "photo") return selectedPhotos;
      if (capturedVideoFile) return [capturedVideoFile];
      return input && input.files && input.files[0] ? [input.files[0]] : [];
    }
    function removePhotoAt(index) {
      selectedPhotos.splice(index, 1);
      preparedPhotoUploads.splice(index, 1);
      renderPhotoReview();
      if (selectedPhotos.length === 0) {
        clearTimeout(draftTimer);
        draftTimer = null;
        draftRevision += 1;
        draftWrites = draftWrites.then(async () => {
          await deleteRecordDraft();
          volatileDraft = false;
          setStatus(copy.emptySelection, false);
        }).catch(() => setStatus(copy.draftFailed, true));
        return;
      }
      queueDraftSave();
    }
    function renderPhotoReview() {
      const review = document.getElementById("record-photo-review");
      const grid = document.getElementById("record-photo-grid");
      const count = document.getElementById("record-photo-count");
      if (!review || !grid || !count) return;
      photoPreviewUrls.forEach(url => URL.revokeObjectURL(url));
      photoPreviewUrls = [];
      review.hidden = mediaKind !== "photo" || selectedPhotos.length === 0;
      count.textContent = String(selectedPhotos.length);
      grid.replaceChildren();
      selectedPhotos.forEach((file, index) => {
        const item = document.createElement("div"); item.className = "cf-record-photo";
        const image = document.createElement("img"); image.src = URL.createObjectURL(file); photoPreviewUrls.push(image.src); image.alt = "";
        const zoom = document.createElement("button"); zoom.type = "button"; zoom.className = "cf-record-photo-zoom"; zoom.textContent = copy.zoomPhoto;
        zoom.addEventListener("click", () => { const dialog = document.getElementById("record-photo-zoom"); const preview = dialog.querySelector("img"); preview.src = image.src; preview.alt = file.name || copy.photo; dialog.showModal(); });
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "cf-record-photo-remove"; remove.textContent = "×"; remove.setAttribute("aria-label", copy.removePhoto + ": " + (file.name || (index + 1)));
        remove.addEventListener("click", () => removePhotoAt(index));
        item.append(image, zoom, remove); grid.append(item);
      });
    }
    document.querySelector("#record-photo-zoom button")?.addEventListener("click", () => document.getElementById("record-photo-zoom").close());
    document.getElementById("record-add-photo")?.addEventListener("click", () => photoInput?.click());
    reviewOpen?.addEventListener("click", () => {
      const values = new FormData(form);
      confirmCount.textContent = String(selectedFiles().length);
      confirmNote.textContent = String(values.get("note") || "").trim() || copy.reviewUnknown;
      const placeIdValue = String(values.get("placeId") || "").trim();
      const placeLabelText = (document.getElementById("record-selected-place-label")?.textContent || "").trim();
      confirmLocation.textContent = placeIdValue && placeLabelText
        ? placeLabelText.replace(/^Selected place:\s*/, "").replace(/^選んだ場所:\s*/, "")
        : copy.reviewUnknown;
      const observedAtValue = String(values.get("observedAtLocal") || "").trim();
      confirmDatetime.textContent = observedAtValue ? observedAtValue.replace("T", " ") : copy.reviewUnknown;
      const checkedInputs = linkTargetInputs().filter((el) => el.checked);
      const targetLabels = checkedInputs.map((el) => (el.closest("label")?.querySelector("span")?.textContent || el.value).trim());
      if (targetLabels.length === 0) {
        const placeInput = linkTargetInputs().find((el) => el.value === "place_zukan");
        const placeLabel = placeInput ? (placeInput.closest("label")?.querySelector("span")?.textContent || "").trim() : "";
        if (placeLabel) targetLabels.push(placeLabel);
      }
      confirmTargets.textContent = targetLabels.join(recordPrefix === "/en" ? ", " : "、");
      const mineOnlyOnly = checkedInputs.length === 1 && checkedInputs[0].value === "mine_only";
      if (confirmAudience) confirmAudience.hidden = !mineOnlyOnly;
      if (confirmSave) confirmSave.textContent = mineOnlyOnly ? copy.savePrivate : copy.reviewSave;
      confirmDialog.showModal();
    });
    document.getElementById("record-confirm-back")?.addEventListener("click", () => confirmDialog.close());
    const draftOwnerKey = "user:" + form.dataset.userId;
    const draftStorageKey = "latest:" + draftOwnerKey;
    function openRecordDraftDb() {
      return new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) return reject(new Error("indexeddb_unavailable"));
        const request = indexedDB.open("ikimon-record-draft", 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains("drafts")) request.result.createObjectStore("drafts");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("indexeddb_open_failed"));
      });
    }
    async function writeRecordDraft(draft) {
      const db = await openRecordDraftDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("drafts", "readwrite");
          tx.objectStore("drafts").put(draft, draftStorageKey);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error("indexeddb_write_failed"));
        });
      } finally {
        db.close();
      }
    }
    async function deleteRecordDraft() {
      const db = await openRecordDraftDb();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction("drafts", "readwrite");
          tx.objectStore("drafts").delete(draftStorageKey);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error("indexeddb_delete_failed"));
        });
      } finally {
        db.close();
      }
    }
    function recordRecoveryHref() {
      const target = new URL(recordPrefix + "/record", window.location.origin);
      target.searchParams.set("retry", "media");
      target.searchParams.set("start", mediaKind);
      target.searchParams.set("source", "upload_failed");
      for (const [key, value] of Object.entries({
        event: eventContext.eventCode,
        eventSessionId: eventContext.eventSessionId,
        teamId: eventContext.teamId,
        participantRole: eventContext.participantRole
      })) {
        if (value) target.searchParams.set(key, value);
      }
      return target.pathname + target.search;
    }
    let preparedPhotoUploads = [];
    let completedPhotoIndexes = new Set();
    let recoverySubmissionId = "";
    let recoveryObservedAt = "";
    let pendingVideoUid = "";
    let pendingVideoUploadUrl = "";
    let pendingVideoBodyUploaded = false;
    let pendingVideoIdempotencyKey = "";
    function newVideoUploadKey() {
      const suffix = window.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2));
      return "record-video:" + suffix;
    }
    let draftProgressWrites = Promise.resolve();
    async function persistRecordDraftProgress(formData, patch = {}) {
      const files = selectedFiles();
      if (!files.length) throw new Error("record_draft_media_missing");
      const latitude = String(formData.get("latitude") || "").trim();
      const longitude = String(formData.get("longitude") || "").trim();
      const isSubmittingProgress = submitting;
      const runWrite = () => writeRecordDraft({
        ownerKey: draftOwnerKey,
        continuationToken: null,
        ...(isSubmittingProgress ? {} : { file: files[0], files }),
        kind: mediaKind,
        savedAt: Date.now(),
        metadata: {
          ...patch,
          preparedPhotoUploads: isSubmittingProgress ? [] : preparedPhotoUploads,
          photoPreparationVersion: "webp2560-v1",
          recoverySubmissionId,
          pendingMediaRetryVideoIdempotencyKey: pendingVideoIdempotencyKey,
          recoveryObservedAt,
          eventContext,
          formValues: {
            note: String(formData.get("note") || ""),
            latitude,
            longitude
          },
          location: { latitude, longitude }
        }
      });
      if (!isSubmittingProgress) {
        await runWrite();
        return;
      }
      const next = draftProgressWrites.then(runWrite);
      draftProgressWrites = next.catch(() => undefined);
      await next;
    }
    let draftWrites = Promise.resolve();
    let draftClaimed = false;
    let draftClaimDeclined = false;
    let draftRevision = 0;
    let draftTimer = null;
    let submitting = false;
    let submitRequested = false;
    let serverSaved = false;
    let volatileDraft = false;
    async function claimDraft(force = false) {
      if (draftClaimed) return true;
      if (draftClaimDeclined && !force) return false;
      const db = await openRecordDraftDb();
      let existing;
      try { existing = await new Promise((resolve, reject) => {
        const tx = db.transaction("drafts", "readonly");
        const req = tx.objectStore("drafts").get(draftStorageKey);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }); } finally { db.close(); }
      if (existing && existing.ownerKey !== draftOwnerKey) throw new Error("draft_owner_mismatch");
      if (existing && window.__ztDraftKeepExisting) {
        window.__ztDraftKeepExisting = false;
        try {
          const backupDb = await openRecordDraftDb();
          try {
            await new Promise((resolve, reject) => {
              const tx = backupDb.transaction("drafts", "readwrite");
              tx.objectStore("drafts").put(existing, "previous:" + draftOwnerKey + ":" + String(existing.savedAt || Date.now()));
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => reject(tx.error || new Error("draft_backup_failed"));
            });
          } finally {
            backupDb.close();
          }
        } catch (_) {}
        draftClaimed = true;
        return true;
      }
      if (existing && !window.confirm(copy.replaceDraft)) { draftClaimDeclined = true; return false; }
      draftClaimed = true;
      return true;
    }
    function queueDraftSave() {
      if (!selectedFiles().length || submitting || serverSaved) return;
      volatileDraft = true;
      draftRevision += 1;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(flushDraftSave, 300);
    }
    function flushDraftSave() {
      clearTimeout(draftTimer);
      draftTimer = null;
      const revision = draftRevision;
      draftWrites = draftWrites.then(async () => {
        if (!selectedFiles().length || submitting || serverSaved || revision !== draftRevision) return;
        if (!await claimDraft()) { setStatus(copy.draftFailed, true); return; }
        await persistRecordDraftProgress(new FormData(form));
        if (revision === draftRevision) {
          volatileDraft = false;
          setStatus(copy.draftSaved, false);
        }
      }).catch(() => setStatus(copy.draftFailed, true));
      return draftWrites;
    }
    form?.addEventListener("input", queueDraftSave);
    window.addEventListener("beforeunload", (event) => {
      if (volatileDraft || submitting) { event.preventDefault(); event.returnValue = ""; }
    });
    document.getElementById("record-use-location")?.addEventListener("click", () => {
      if (!navigator.geolocation) { setStatus(copy.positionRequired, true); return; }
      navigator.geolocation.getCurrentPosition((position) => {
        form.elements.latitude.value = String(position.coords.latitude);
        form.elements.longitude.value = String(position.coords.longitude);
        queueDraftSave();
      }, () => setStatus(copy.positionRequired, true), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    });
    document.addEventListener("zt-prevloc-apply", (event) => {
      const slot = event.target && event.target.closest ? event.target.closest('[data-zt-prev-loc="record"]') : null;
      const prev = event.detail;
      if (!slot || !prev) return;
      const isJa = (slot.dataset.lang || (recordPrefix === "/ja" ? "ja" : "en")) === "ja";
      form.elements.latitude.value = String(prev.lat);
      form.elements.longitude.value = String(prev.lng);
      const placeInput = document.getElementById("record-place-id");
      const placeLabel = document.getElementById("record-selected-place-label");
      if (placeInput) placeInput.value = prev.placeId || "";
      if (placeLabel) placeLabel.textContent = prev.placeId
        ? (isJa ? "選んだ場所: " : "Selected place: ") + prev.name
        : (isJa ? "まだ場所を選んでいません。" : "No place selected yet.");
      form.elements.latitude.dispatchEvent(new Event("input", { bubbles: true }));
      setStatus((isJa ? "前回の場所を設定しました：" : "Previous location set: ") + prev.name, false);
    });
    const ztCopyData = __rc.capture;
    ${ZUKAN_RECORD_CAPTURE_SCRIPT}
    function reveal(kind) {
      mediaKind = kind;
      stageSync();
      queueDraftSave();
    }
    function eventMetric(eventName, values = {}) {
      if (!eventContext.eventSessionId) return Promise.resolve();
      return fetch("/api/v1/observation-events/" + encodeURIComponent(eventContext.eventSessionId) + "/analytics", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          event_name: eventName,
          page: "record",
          auth_state: "signed_in",
          network_state: navigator.onLine === false ? "offline" : "online",
          ...values
        })
      }).then(() => undefined).catch(() => undefined);
    }
    function observationFailureReason(error) {
      const message = String(error instanceof Error ? error.message : "").toLowerCase();
      if (message.includes("timeout")) return "timeout";
      if (message.includes("forbidden") || message.includes("permission") || message.includes("session_required")) return "permission";
      if (message.includes("invalid") || message.includes("missing") || message.includes("required")) return "validation";
      if (/\\b5\\d\\d\\b/.test(message)) return "5xx";
      if (/\\b4\\d\\d\\b/.test(message)) return "4xx";
      return "unknown";
    }
    function startPhotoPreparation(file) {
      Promise.resolve(preparePhotoUpload(file)).then((upload) => {
        for (let index = 0; index < selectedPhotos.length; index += 1) {
          if (selectedPhotos[index] === file && !completedPhotoIndexes.has(index)) {
            preparedPhotoUploads[index] = upload;
          }
        }
      }).catch(() => {
        for (let index = 0; index < selectedPhotos.length; index += 1) {
          if (selectedPhotos[index] === file) {
            preparedPhotoUploads[index] = null;
          }
        }
      });
    }
    function addPhotoFiles(input) {
      if (submitting || submitRequested || serverSaved) return;
      const incoming = input && input.files ? Array.from(input.files).filter(file => file instanceof File && file.size > 0) : [];
      pendingVideoUid = "";
      pendingVideoUploadUrl = "";
      pendingVideoBodyUploaded = false;
      pendingVideoIdempotencyKey = "";
      const startIndex = selectedPhotos.length;
      selectedPhotos.push(...incoming);
      incoming.forEach((file, offset) => {
        preparedPhotoUploads[startIndex + offset] = null;
        startPhotoPreparation(file);
      });
      if (input) input.value = "";
      reveal("photo");
      void eventMetric("event_photo_selected");
    }
    cameraInput?.addEventListener("change", () => addPhotoFiles(cameraInput));
    photoInput?.addEventListener("change", () => addPhotoFiles(photoInput));
    if (new URLSearchParams(location.search).get("from") === "quick_camera") {
      void (async () => {
        try {
          const db = await openRecordDraftDb();
          const entry = await new Promise((resolve) => {
            const tx = db.transaction("drafts", "readwrite");
            const store = tx.objectStore("drafts");
            const req = store.get("quick-camera-latest");
            req.onsuccess = () => {
              const val = req.result || null;
              if (val) store.delete("quick-camera-latest");
              resolve(val);
            };
            req.onerror = () => resolve(null);
            tx.oncomplete = () => db.close();
          });
          if (entry && Array.isArray(entry.files) && entry.files.length) {
            addPhotoFiles({ files: entry.files, value: "" });
          }
        } catch {}
      })();
    }
    videoInput?.addEventListener("change", () => {
      pendingVideoUid = "";
      pendingVideoUploadUrl = "";
      pendingVideoBodyUploaded = false;
      pendingVideoIdempotencyKey = newVideoUploadKey();
      reveal("video");
    });
    async function postJson(path, body) {
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.error || "request_failed");
      }
      return payload;
    }
    function dataUrlToUint8Array(dataUrl) {
      const comma = String(dataUrl || "").indexOf(",");
      if (comma < 0) return null;
      const raw = atob(String(dataUrl).slice(comma + 1));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) {
        bytes[i] = raw.charCodeAt(i);
      }
      return bytes;
    }
    const PHOTO_UPLOAD_TIMEOUT_MS = 30000;
    async function fetchPhotoWithRetry(url, init) {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (_) {} }, PHOTO_UPLOAD_TIMEOUT_MS) : null;
        try {
          const response = await fetch(url, controller ? Object.assign({}, init, { signal: controller.signal }) : init);
          if (response.status >= 500 && attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1000 : 3000));
            continue;
          }
          return response;
        } catch (error) {
          lastError = error;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1000 : 3000));
            continue;
          }
          throw error;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      throw lastError || new Error("photo_upload_failed");
    }
    function preparedUploadBinaryBody(upload, fallbackFile) {
      const blob = upload && upload.blob;
      if (blob && ((typeof Blob === "function" && blob instanceof Blob) || blob instanceof Uint8Array || blob instanceof ArrayBuffer || typeof blob.arrayBuffer === "function")) {
        return blob;
      }
      if (upload && upload.base64Data) {
        const decoded = dataUrlToUint8Array(upload.base64Data);
        if (decoded) return decoded;
      }
      return fallbackFile;
    }
    function facePrivacyHeaderValue(upload) {
      const summary = upload && upload.facePrivacy && typeof upload.facePrivacy === "object"
        ? { ...upload.facePrivacy, status: photoFacePrivacyStatus(upload) }
        : { status: photoFacePrivacyStatus(upload) };
      return JSON.stringify(summary);
    }
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting || serverSaved || submitRequested) return;
      submitRequested = true;
      try {
      await flushDraftSave();
      await draftWrites;
      const files = selectedFiles();
      if (!files.length) {
        setStatus(copy.missingMedia, true);
        return;
      }
      const formData = new FormData(form);
      const latitudeText = String(formData.get("latitude") || "").trim();
      const longitudeText = String(formData.get("longitude") || "").trim();
      const locationUnset = !latitudeText && !longitudeText;
      const latitude = locationUnset ? null : Number(latitudeText);
      const longitude = locationUnset ? null : Number(longitudeText);
      const userId = form.dataset.userId || "";
      if (!locationUnset && (!latitudeText || !longitudeText || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)) {
        setStatus(copy.positionRequired, true);
        return;
      }
      const explicitObservedAtMs = new Date(String(formData.get("observedAtLocal") || "")).getTime();
      try { if (!await claimDraft(true)) { setStatus(copy.draftFailed, true); return; } } catch { setStatus(copy.draftFailed, true); return; }
      submitting = true;
      confirmDialog.close();
      document.querySelectorAll(".cf-record-picker input, #record-form input, #record-form textarea, #record-use-location").forEach(el => el.disabled = true);
      document.querySelectorAll("#record-photo-review button").forEach(el => el.disabled = true);
      reviewOpen.disabled = true;
      document.getElementById("record-confirm-save").disabled = true;
      if (!recoverySubmissionId) {
        recoverySubmissionId = "record-" + Date.now() + "-" + Math.random().toString(16).slice(2, 8);
        recoveryObservedAt = Number.isFinite(explicitObservedAtMs) && explicitObservedAtMs <= Date.now() && explicitObservedAtMs >= Date.UTC(1900, 0, 1)
          ? new Date(explicitObservedAtMs).toISOString()
          : new Date().toISOString();
      }
      if (mediaKind === "video" && !pendingVideoIdempotencyKey) pendingVideoIdempotencyKey = newVideoUploadKey();
      if (!recoveryObservedAt) recoveryObservedAt = new Date().toISOString();
      const observationId = recoverySubmissionId;
      let observationStored = false;
      let visitId = "";
      setStatus(copy.saving, false);
      showProgress();
      void eventMetric("event_observation_submit_started");
      try {
        await persistRecordDraftProgress(formData, {
          pendingMediaRetryVisitId: "",
          pendingMediaRetryVideoUid: "",
          pendingMediaRetryVideoUploadUrl: "",
          pendingMediaRetryVideoBodyUploaded: false,
          pendingMediaRetryVideoIdempotencyKey: pendingVideoIdempotencyKey
        });
        const observation = await postJson("/api/v1/observations/upsert", {
          observationId,
          clientSubmissionId: observationId + "-cloudflare-record-form",
          userId,
          siteId: String(formData.get("placeId") || "").trim() || null,
          observedAt: recoveryObservedAt,
          latitude,
          longitude,
          visibility: "public",
          targets: selectedLinkTargets(),
          note: String(formData.get("note") || ""),
          taxon: { vernacularName: "未同定", rank: "unknown" },
          eventCode: eventContext.eventCode || null,
          eventSessionId: eventContext.eventSessionId || null,
          teamId: eventContext.teamId || null,
          participantRole: eventContext.participantRole || null,
          sourcePayload: {
            source: "cloudflare_record_session_form",
            place_id_hint: String(formData.get("placeId") || "").trim() || null,
            mediaKind,
            eventCode: eventContext.eventCode || null,
            eventSessionId: eventContext.eventSessionId || null,
            teamId: eventContext.teamId || null,
            participantRole: eventContext.participantRole || null,
            ...ztEffortFields(formData.get("completeChecklist") === "1", formData.get("effortMinutes"))
          }
        });
        observationStored = true;
        visitId = String(observation.visitId || observation.observationId || observationId);
        const resolvedPlaceId = (observation && observation.placeId) || initialPlaceId;
        let publicOutcome = (observation && observation.publicOutcome) || "public";
        function mergePublicOutcome(current, next) {
          if (next === "held" || current === "held") return "held";
          if (next === "private" || current === "private") return "private";
          return current || "public";
        }
        try {
          await persistRecordDraftProgress(formData, {
            pendingMediaRetryVisitId: visitId,
            completedPhotoIndexes: Array.from(completedPhotoIndexes).sort((a, b) => a - b)
          });
        } catch (draftError) {
          console.error(draftError);
        }
        if (mediaKind === "photo") {
          let earlySavedShown = false;
          const showSavedDisplay = (final = false) => {
            earlySavedShown = true;
            showSavedRecordLinks(visitId, resolvedPlaceId, publicOutcome);
            if (final) hideProgress();
            setStatus(savedOutcomeMessage(publicOutcome), false);
            if (!final) showProgress();
          };
          const photoTasks = files.map(async (file, index) => {
            if (completedPhotoIndexes.has(index)) {
              if (index === 0 && !earlySavedShown) showSavedDisplay();
              return;
            }
            const upload = preparedPhotoUploads[index] || await preparePhotoUpload(file);
            const uploadParams = new URLSearchParams({
              mediaRole: index === 0 ? "primary" : "context",
              position: String(index)
            });
            const photoResponse = await fetchPhotoWithRetry("/api/v1/observations/" + encodeURIComponent(visitId) + "/photos/upload?" + uploadParams.toString(), {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "content-type": (upload && upload.mimeType) || file.type || "image/webp",
                "x-face-privacy": facePrivacyHeaderValue(upload)
              },
              body: preparedUploadBinaryBody(upload, file)
            });
            const photoRes = await photoResponse.json().catch(() => ({}));
            if (!photoResponse.ok || photoRes.ok === false) {
              throw new Error(photoRes.error || "request_failed");
            }
            publicOutcome = mergePublicOutcome(publicOutcome, photoRes && photoRes.publicOutcome);
            preparedPhotoUploads[index] = null;
            completedPhotoIndexes.add(index);
            showProgress();
            setProgressFraction(completedPhotoIndexes.size, files.length);
            await persistRecordDraftProgress(formData, {
              pendingMediaRetryVisitId: visitId,
              completedPhotoIndexes: Array.from(completedPhotoIndexes).sort((a, b) => a - b)
            });
            if (index === 0 && !earlySavedShown) {
              showSavedDisplay();
            }
          });
          const photoResults = await Promise.allSettled(photoTasks);
          const failedPhoto = photoResults.find((result) => result.status === "rejected");
          if (failedPhoto) {
            throw failedPhoto.reason;
          }
          await deleteRecordDraft();
          serverSaved = true;
          submitting = false;
          volatileDraft = false;
          showSavedDisplay(true);
          return;
        }
      const file = files[0];
      const direct = await postJson("/api/v1/videos/direct-upload", {
          filename: file.name || "record-video.mp4",
          observationId: visitId,
          mediaRole: "observation_video",
          fileSizeBytes: file.size,
          uploadProtocol: "post",
          maxDurationSeconds: 60,
          clientUploadKey: pendingVideoIdempotencyKey
        });
        if (!direct.uploadUrl || !direct.uid) throw new Error("video_direct_upload_failed");
        pendingVideoUid = String(direct.uid);
        pendingVideoUploadUrl = String(direct.uploadUrl);
        pendingVideoBodyUploaded = false;
        await persistRecordDraftProgress(formData, {
          pendingMediaRetryVisitId: visitId,
          pendingMediaRetryVideoUid: pendingVideoUid,
          pendingMediaRetryVideoUploadUrl: pendingVideoUploadUrl,
          pendingMediaRetryVideoBodyUploaded: false,
          pendingMediaRetryVideoIdempotencyKey: pendingVideoIdempotencyKey
        });
        setStatus(recordPrefix === "/en" ? "Sending the video" : "動画を送っています", false);
        showProgress();
        const bodyResponse = await fetch(String(direct.uploadUrl || ""), {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": file.type || "video/mp4" },
          body: file
        });
        if (!bodyResponse.ok) {
          pendingVideoUid = "";
          pendingVideoUploadUrl = "";
          pendingVideoBodyUploaded = false;
          throw new Error("video_body_upload_failed");
        }
        pendingVideoBodyUploaded = true;
        await persistRecordDraftProgress(formData, {
          pendingMediaRetryVisitId: visitId,
          pendingMediaRetryVideoUid: pendingVideoUid,
          pendingMediaRetryVideoUploadUrl: pendingVideoUploadUrl,
          pendingMediaRetryVideoBodyUploaded: true,
          pendingMediaRetryVideoIdempotencyKey: pendingVideoIdempotencyKey
        });
        await postJson("/api/v1/videos/" + encodeURIComponent(String(direct.uid || "")) + "/finalize", {
          observationId: visitId,
          durationMs: 1000,
          readyToStream: true
        });
        await deleteRecordDraft();
          serverSaved = true;
          submitting = false;
          volatileDraft = false;
        showSavedRecordLinks(visitId, (observation && observation.placeId) || initialPlaceId, publicOutcome);
        hideProgress();
        setStatus(savedOutcomeMessage(publicOutcome), false);
      } catch (error) {
        hideProgress();
        submitting = false;
        if (savedLinks) savedLinks.hidden = true;
        document.querySelectorAll(".cf-record-picker input, #record-form input, #record-form textarea, #record-use-location").forEach(el => el.disabled = false);
        document.querySelectorAll("#record-photo-review button").forEach(el => el.disabled = false);
        reviewOpen.disabled = false;
        document.getElementById("record-confirm-save").disabled = false;
        console.error(error);
        if (!observationStored) {
          void eventMetric("event_observation_failed", { result_reason: observationFailureReason(error) });
        }
        try {
          await persistRecordDraftProgress(formData, {
            pendingMediaRetryVisitId: visitId,
            completedPhotoIndexes: Array.from(completedPhotoIndexes).sort((a, b) => a - b),
            pendingMediaRetryVideoUid: pendingVideoUid,
            pendingMediaRetryVideoUploadUrl: pendingVideoUploadUrl,
            pendingMediaRetryVideoBodyUploaded: pendingVideoBodyUploaded,
            pendingMediaRetryVideoIdempotencyKey: pendingVideoIdempotencyKey
          });
          void eventMetric("event_media_retry_queued", { retry_kind: mediaKind });
          location.assign(recordRecoveryHref());
          return;
        } catch (draftError) {
          console.error(draftError);
        }
        setStatus(copy.failed, true);
      }
      } finally { submitRequested = false; }
    });
    let pageDisposed = false;
    window.__zkNavCleanups = Array.isArray(window.__zkNavCleanups) ? window.__zkNavCleanups : [];
    window.__zkNavCleanups.push(() => {
      if (pageDisposed) return true;
      if (submitting || volatileDraft) return false;
      pageDisposed = true;
      clearTimeout(draftTimer);
      draftTimer = null;
      let ok = true;
      if (typeof ztDisposeCapture === "function") {
        try { if (ztDisposeCapture() === false) ok = false; } catch (_) { ok = false; }
      }
      try {
        document.querySelectorAll("video, audio").forEach((el) => {
          const src = el && el.srcObject;
          if (src && typeof src.getTracks === "function") {
            src.getTracks().forEach((track) => track.stop());
            el.srcObject = null;
          }
        });
      } catch (_) {
        ok = false;
      }
      try {
        photoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
        photoPreviewUrls = [];
      } catch (_) {}
      return ok;
    });
  })();
`;

let cached: HashedStaticAsset | null = null;

export function recordPageScriptAsset(): HashedStaticAsset {
  if (cached) return cached;
  const content = Buffer.from(RECORD_PAGE_SCRIPT_BODY, "utf8");
  const sha256 = createHash("sha256").update(content).digest("hex");
  cached = {
    path: `/assets/ui/record-page.${sha256.slice(0, 12)}.js`,
    content,
    contentType: "application/javascript; charset=utf-8",
    etag: `"${sha256.slice(0, 24)}"`,
    sri: "",
  };
  return cached;
}
