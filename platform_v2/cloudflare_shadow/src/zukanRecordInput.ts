import type { Env } from "./core/env";

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));

const ALLOWED_VOICE_MIME_TYPES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
]);

const MAX_VOICE_BASE64_LEN = 8 * 1024 * 1024;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export type RecordInputMode = "standard" | "memo" | "voice";

export function resolveRecordInputMode(url: URL): RecordInputMode {
  const raw = url.searchParams.get("mode");
  if (raw === "memo" || raw === "voice") return raw;
  return "standard";
}

export const ZUKAN_RECORD_INPUT_STYLES = `
  .zt-mode-bar{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 12px;min-width:0;border-bottom:1px solid var(--line)}
  .zt-mode-tab,.zt-mode-tab:visited{min-height:44px;padding:8px 14px;display:inline-flex;align-items:center;justify-content:center;border-radius:0;border:0;border-bottom:3px solid transparent;background:transparent;color:var(--muted);text-decoration:none;font-weight:700;font-size:15px}
  .zt-mode-tab[aria-current="page"],.zt-mode-tab[aria-current="page"]:visited{border-bottom-color:var(--teal);color:var(--teal)}
  .zt-field-input-row{display:flex;align-items:flex-start;gap:8px;min-width:0}
  .zt-field-input-row textarea,.zt-field-input-row input{flex:1;min-width:0}
  .zt-voice-mic-btn{min-height:44px;min-width:44px;padding:8px 12px;border-radius:10px;border:1px solid var(--teal);background:var(--mint);color:var(--teal);font:inherit;font-size:14px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
  .zt-voice-mic-btn[aria-pressed="true"]{background:#b42318;border-color:#b42318;color:#fff}
  .zt-voice-status{margin:6px 0 0;font-size:13px;color:var(--muted);min-height:20px}
  .zt-draft-resume{position:relative;z-index:30;margin:12px 0 4px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--mint)}
  .zt-draft-resume[hidden]{display:none!important}
  .zt-draft-title{margin:0;font-size:15.5px;font-weight:700;color:var(--ink)}
  .zt-draft-title span{font-weight:700}
  .zt-draft-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:8px 0 0}
  .zt-draft-link{min-height:44px;display:inline-flex;align-items:center;background:transparent;border:0;padding:0;color:var(--teal);font:inherit;font-size:15px;font-weight:700;text-decoration:underline;cursor:pointer}
  .zt-draft-link.is-strong{font-weight:800}
  .zt-saved-card{display:flex;gap:12px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:0 0 14px;background:#fff}
  .zt-saved-card img,.zt-saved-card video,.zt-saved-card-photo{width:120px;height:90px;border-radius:10px;object-fit:cover;flex:none;background:var(--mint);display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;font-weight:700}
  .zt-saved-card-text{min-width:0;font-size:14.5px;line-height:1.6;display:grid;gap:1px}
  .zt-saved-card-text strong{font-weight:800}
  .zt-saved-card-text span{color:var(--muted)}
  @media (prefers-reduced-motion:reduce){
    .zt-mode-bar,.zt-mode-bar *,.zt-voice-mic-btn,.zt-draft-resume,.zt-saved-card{transition:none!important;animation:none!important}
  }
`;

export function renderRecordModeBarHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  prefix: string;
  activeMode: RecordInputMode;
}): string {
  const isEn = options.lang === "en";
  const tabs: Array<{ mode: RecordInputMode; href: string; label: string }> = [
    { mode: "standard", href: `${options.prefix}/record`, label: isEn ? "Photo / Camera" : "写真・カメラ" },
    { mode: "memo", href: `${options.prefix}/record?mode=memo`, label: isEn ? "Memo only" : "メモだけ" },
    { mode: "voice", href: `${options.prefix}/record?mode=voice`, label: isEn ? "Voice memo" : "声でメモ" },
  ];
  return `<nav class="zt-mode-bar" data-record-mode-bar="c3-c11-c12" aria-label="${isEn ? "Record input modes" : "記録の入力方法"}">
    ${tabs
      .map(
        (tab) =>
          `<a class="zt-mode-tab" href="${escapeHtml(tab.href)}"${options.activeMode === tab.mode ? ' aria-current="page"' : ""}>${escapeHtml(tab.label)}</a>`
      )
      .join("")}
  </nav>`;
}

export function renderRecordVoiceButtonHtml(options: {
  targetSelector: string;
  lang: "ja" | "en" | "es" | "pt-br";
}): string {
  const isEn = options.lang === "en";
  const label = isEn ? "Voice input" : "音声で入れる";
  const aria = isEn ? "Voice input" : "声で入力";
  return `<button type="button" class="zt-voice-mic-btn" data-voice-mic-target="${escapeHtml(options.targetSelector)}" data-record-voice-entry="memo" aria-label="${escapeHtml(aria)}" aria-pressed="false">${escapeHtml(label)}</button>`;
}

export function renderRecordDraftResumeHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  prefix: string;
  draftDateLabel?: string | null;
}): string {
  const isEn = options.lang !== "ja";
  const date = options.draftDateLabel ? `（${escapeHtml(options.draftDateLabel)}）` : "";
  return `<div class="zt-draft-resume" data-record-draft-resume data-draft-continue-href="${escapeHtml(`${options.prefix}/record?draft=1`)}" hidden>
    <p class="zt-draft-title">${isEn ? "A draft is waiting" : "下書きがあります"}<span data-zt-draft-date>${date}</span></p>
    <p class="zt-draft-actions"><a class="zt-draft-link is-strong" href="${escapeHtml(`${options.prefix}/record?draft=1`)}" data-zt-draft-continue>${isEn ? "Continue writing" : "続きを書く"}</a><button type="button" class="zt-draft-link" data-zt-draft-new>${isEn ? "Keep the draft and shoot a new one" : "下書きを残して新しく撮る"}</button><button type="button" class="zt-draft-link" data-zt-draft-delete>${isEn ? "Discard the draft" : "下書きを消す"}</button></p>
  </div>`;
}

export function renderRecordSavedCardHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
  photoUrl?: string | null;
  mediaKind?: "photo" | "video";
  placeName?: string | null;
  observedDate?: string | null;
  visibility?: "public" | "private" | "held";
}): string {
  const isEn = options.lang !== "ja";
  const place = options.placeName
    ? escapeHtml(options.placeName)
    : isEn ? "No place" : "場所なし";
  const date = escapeHtml(options.observedDate ?? "");
  const visibility = options.visibility === "private"
    ? isEn ? "Only me" : "自分だけ"
    : options.visibility === "held"
      ? isEn ? "Hidden until review" : "確認が終わるまで非公開"
      : isEn ? "Public" : "公開する";
  const media = options.photoUrl && /^(?:\/|https?:\/\/)/.test(options.photoUrl)
    ? `<img src="${escapeHtml(options.photoUrl)}" alt="" width="120" height="90">`
    : `<span class="zt-saved-card-photo" data-record-saved-photo-placeholder>${isEn ? (options.mediaKind === "video" ? "Video" : "Photo") : (options.mediaKind === "video" ? "撮影した動画" : "撮影した写真")}</span>`;
  return `<div class="zt-sv-card zt-saved-card" data-zt-saved-card data-record-saved-card>
    <span data-zt-saved-thumb data-record-saved-photo>${media}</span>
    <div class="zt-sv-card-text">
      <strong data-zt-saved-card-title data-record-saved-place>${place}</strong>
      <span class="zt-sv-card-meta" data-zt-saved-card-meta data-record-saved-datetime>${date}</span>
      <span class="zt-sv-card-visibility" data-zt-saved-card-visibility data-record-saved-visibility>${visibility}</span>
    </div>
  </div>`;
}

export function renderRecordMediaAddEntryHtml(options: {
  lang: "ja" | "en" | "es" | "pt-br";
}): string {
  const isEn = options.lang !== "ja";
  return `<button type="button" class="zt-cap-media-add" data-zt-memo-open data-zt-voice-from-photo data-record-voice-entry="photo">${isEn ? "Add photo, voice or memo" : "写真・音声・メモを足す"}</button>`;
}

export const ZUKAN_RECORD_INPUT_SCRIPT = `
  (() => {
    const mode = new URLSearchParams(location.search).get("mode") || "standard";
    if (mode === "memo" || mode === "voice") window.__ztMemoOpenMode = mode;
    const statusEl = document.getElementById("record-voice-status");
    const micButtons = document.querySelectorAll("[data-voice-mic-target]");
    (() => {
      const banner = document.querySelector("[data-record-draft-resume]");
      if (!banner || !("indexedDB" in window)) return;
      const formEl = document.getElementById("record-form");
      const userId = formEl && formEl.dataset ? formEl.dataset.userId : "";
      const draftKey = userId ? "latest:user:" + userId : "";
      if (!draftKey) return;
      const openDb = () => new Promise((resolve, reject) => {
        try {
          const req = indexedDB.open("ikimon-record-draft", 1);
          req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("drafts")) req.result.createObjectStore("drafts"); };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        } catch (err) { reject(err); }
      });
      const closeDb = (db) => { try { db.close(); } catch (_) {} };
      const isJa = (document.documentElement && document.documentElement.lang) !== "en";
      const formatDraftDate = (draft) => {
        const savedAt = Number(draft && (draft.savedAt || (draft.metadata && draft.metadata.savedAt) || draft.createdAt));
        if (!Number.isFinite(savedAt) || savedAt <= 0) return "";
        const d = new Date(savedAt);
        return isJa
          ? d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日の記録"
          : d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      };
      void openDb().then((db) => new Promise((resolve) => {
        try {
          const tx = db.transaction("drafts", "readonly");
          const req = tx.objectStore("drafts").get(draftKey);
          req.onsuccess = () => {
            const draft = req.result;
            if (draft && !window.__ztDraftKeepExisting) {
              const dateEl = banner.querySelector("[data-zt-draft-date]");
              const label = formatDraftDate(draft);
              if (dateEl && label) dateEl.textContent = isJa ? "（" + label + "）" : " (" + label + ")";
              banner.hidden = false;
              banner.setAttribute("data-record-draft-present", "1");
            }
          };
          tx.oncomplete = () => { closeDb(db); resolve(); };
          tx.onerror = () => { closeDb(db); resolve(); };
        } catch (_) { closeDb(db); resolve(); }
      })).catch(() => {});
      for (const btn of document.querySelectorAll("[data-zt-draft-new]")) {
        btn.addEventListener("click", () => {
          window.__ztDraftKeepExisting = true;
          if (banner) { banner.hidden = true; banner.removeAttribute("data-record-draft-present"); }
        });
      }
      for (const btn of document.querySelectorAll("[data-zt-draft-delete]")) {
        btn.addEventListener("click", async () => {
          const ok = typeof window.confirm === "function" ? window.confirm(isJa ? "下書きを消しますか？" : "Discard the draft?") : true;
          if (!ok) return;
          try {
            const db = await openDb();
            await new Promise((resolve) => {
              try {
                const tx = db.transaction("drafts", "readwrite");
                tx.objectStore("drafts").delete(draftKey);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
              } catch (_) { resolve(false); }
            });
            closeDb(db);
          } catch (_) {}
          if (banner) { banner.hidden = true; banner.removeAttribute("data-record-draft-present"); }
          window.__ztDraftKeepExisting = false;
        });
      }
    })();
    let activeRecorder = null;
    let activeStream = null;
    let activeSpeechRec = null;
    let voiceDisposed = false;
    let requestingMicrophone = false;
    let recordingTimer;

    function discardRecording() {
      clearInterval(recordingTimer);
      let ok = true;
      if (activeRecorder && activeRecorder.state === "recording") {
        try { activeRecorder.onstop = null; activeRecorder.stop(); } catch (_) { ok = false; }
      }
      activeRecorder = null;
      if (activeStream) {
        try { activeStream.getTracks().forEach((t) => t.stop()); } catch (_) { ok = false; }
        activeStream = null;
      }
      return ok;
    }

    function appendText(target, text) {
      if (!target || !text) return;
      const cur = String(target.value || "").trim();
      target.value = cur ? cur + "\\n" + text : text;
      target.dispatchEvent(new Event("input", { bubbles: true }));
    }

    for (const btn of micButtons) {
      const dialog = btn.closest("dialog");
      dialog?.addEventListener("close", () => {
        if (!activeRecorder || activeRecorder.state !== "recording") return;
        discardRecording();
        btn.setAttribute("aria-pressed", "false");
        if (statusEl) statusEl.textContent = "";
      });
      btn.addEventListener("click", async () => {
        if (voiceDisposed || requestingMicrophone) return;
        const selector = btn.getAttribute("data-voice-mic-target");
        const target = selector ? document.querySelector(selector) : null;
        if (!target) return;

        if (activeRecorder && activeRecorder.state === "recording") {
          clearInterval(recordingTimer);
          activeRecorder.stop();
          btn.setAttribute("aria-pressed", "false");
          if (statusEl) statusEl.textContent = "文字にしています...";
          return;
        }
        if (activeRecorder) return;

        if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function" && typeof MediaRecorder !== "undefined") {
          requestingMicrophone = true;
          try {
            activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (voiceDisposed || (dialog && !dialog.open)) {
              discardRecording();
              return;
            }
            const chunks = [];
            const recorder = new MediaRecorder(activeStream);
            activeRecorder = recorder;
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };
            recorder.onstop = async () => {
              clearInterval(recordingTimer);
              btn.setAttribute("aria-pressed", "false");
              if (statusEl) statusEl.textContent = "文字にしています...";
              try {
                if (activeStream) activeStream.getTracks().forEach((t) => t.stop());
                const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
                const buf = await blob.arrayBuffer();
                const bytes = new Uint8Array(buf);
                let bin = "";
                for (let i = 0; i < bytes.length; i += 0x8000) {
                  bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                }
                const resp = await fetch("/api/v1/record/voice-transcribe", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ mimeType: blob.type || "audio/webm", base64Data: btoa(bin) })
                });
                const payload = await resp.json().catch(() => null);
                if (resp.ok && payload && payload.transcript) {
                  appendText(target, payload.transcript);
                  if (statusEl) statusEl.textContent = "音声をメモに入れました。";
                } else if (statusEl) {
                  statusEl.textContent = "文字起こしに失敗しました。";
                }
              } catch {
                if (statusEl) statusEl.textContent = "文字起こしに失敗しました。";
              } finally {
                activeRecorder = null;
                activeStream = null;
              }
            };
            recorder.start();
            btn.setAttribute("aria-pressed", "true");
            if (statusEl) {
              const startedAt = performance.now();
              const label = document.documentElement.lang === "en" ? "Recording" : "録音中";
              const updateRecordingStatus = () => {
                const elapsed = Math.floor((performance.now() - startedAt) / 1000);
                statusEl.textContent = label + " " + Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
              };
              updateRecordingStatus();
              recordingTimer = setInterval(updateRecordingStatus, 1000);
            }
            return;
          } catch {
            discardRecording();
            // Fall through to Web Speech API
          } finally {
            requestingMicrophone = false;
          }
        }
        if (voiceDisposed || (dialog && !dialog.open)) return;

        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRec) {
          const rec = new SpeechRec();
          activeSpeechRec = rec;
          rec.lang = document.documentElement.lang || "ja-JP";
          rec.interimResults = false;
          btn.setAttribute("aria-pressed", "true");
          if (statusEl) statusEl.textContent = "音声を聞いています...";
          rec.onresult = (ev) => {
            if (voiceDisposed) return;
            const text = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : "";
            appendText(target, text);
            if (statusEl) statusEl.textContent = "音声をメモに入れました。";
          };
          rec.onerror = () => {
            if (!voiceDisposed && statusEl) statusEl.textContent = "音声入力を使えませんでした。";
          };
          rec.onend = () => {
            if (activeSpeechRec === rec) activeSpeechRec = null;
            btn.setAttribute("aria-pressed", "false");
          };
          rec.start();
        } else if (statusEl) {
          statusEl.textContent = "この端末では音声入力を利用できません。";
        }
      });
    }
    window.__zkNavCleanups = Array.isArray(window.__zkNavCleanups) ? window.__zkNavCleanups : [];
    window.__zkNavCleanups.push(() => {
      if (voiceDisposed) return true;
      voiceDisposed = true;
      const ok = discardRecording();
      if (activeSpeechRec) {
        try { activeSpeechRec.stop(); } catch (_) {}
        activeSpeechRec = null;
      }
      return ok;
    });
  })();
`;

export async function handleRecordVoiceTranscribe(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const payload = await request.json().catch(() => null) as {
    mimeType?: unknown;
    base64Data?: unknown;
    lang?: unknown;
  } | null;
  if (!payload || typeof payload.mimeType !== "string" || typeof payload.base64Data !== "string") {
    return jsonResponse({ ok: false, error: "invalid_audio_payload" }, 400);
  }

  const baseMime = payload.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_VOICE_MIME_TYPES.has(baseMime)) {
    return jsonResponse({ ok: false, error: "unsupported_audio_mime" }, 400);
  }
  const base64Data = payload.base64Data.trim();
  if (!base64Data || base64Data.length > MAX_VOICE_BASE64_LEN) {
    return jsonResponse({ ok: false, error: "invalid_audio_size" }, 400);
  }

  if (!env.GEMINI_API_KEY) {
    return jsonResponse({ ok: false, error: "voice_transcription_unavailable" }, 503);
  }

  try {
    const resp = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: "自然観察の音声メモをそのまま自然な日本語（または話された言語）で文字起こししてください。JSON {\"transcript\":\"...\"} のみ返してください。",
                },
                { inlineData: { mimeType: baseMime, data: base64Data } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
            maxOutputTokens: 300,
          },
        }),
      }
    );
    if (!resp.ok) {
      return jsonResponse({ ok: false, error: "voice_transcription_failed" }, 502);
    }
    const result = await resp.json().catch(() => null) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    const rawText = result?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(rawText) as { transcript?: unknown };
    const transcript = typeof parsed?.transcript === "string" ? parsed.transcript.trim().slice(0, 2000) : "";
    if (!transcript) {
      return jsonResponse({ ok: false, error: "voice_transcription_empty" }, 422);
    }
    return jsonResponse({ ok: true, transcript, source: "gemini" }, 200);
  } catch {
    return jsonResponse({ ok: false, error: "voice_transcription_failed" }, 502);
  }
}
