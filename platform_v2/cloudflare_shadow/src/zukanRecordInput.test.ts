import { recordPageScriptAsset } from "./recordPageScriptAsset";
import assert from "node:assert/strict";
import test from "node:test";
import worker, { renderCloudflareRecordHtml } from "./index";
import {
  ZUKAN_RECORD_INPUT_STYLES,
  handleRecordVoiceTranscribe,
  renderRecordDraftResumeHtml,
  renderRecordModeBarHtml,
  renderRecordSavedCardHtml,
  renderRecordVoiceButtonHtml,
} from "./zukanRecordInput";

test("zukanRecordInput renders C3/C11/C12 mode bar and mic buttons for input fields", () => {
  const modeBar = renderRecordModeBarHtml({ lang: "ja", prefix: "/ja", activeMode: "memo" });
  assert.match(modeBar, /data-record-mode-bar="c3-c11-c12"/);
  assert.match(modeBar, /href="\/ja\/record\?mode=memo"/);
  assert.match(modeBar, /href="\/ja\/record\?mode=voice"/);
  assert.match(modeBar, /aria-current="page"/);

  const micBtn = renderRecordVoiceButtonHtml({ targetSelector: 'textarea[name="note"]', lang: "ja" });
  assert.match(micBtn, /data-voice-mic-target/);
  assert.match(micBtn, /声で入力/);
  assert.match(micBtn, /音声で入れる/);
  assert.match(micBtn, /data-record-voice-entry="memo"/);
  assert.match(ZUKAN_RECORD_INPUT_STYLES, /prefers-reduced-motion:\s*reduce/);
  assert.match(ZUKAN_RECORD_INPUT_STYLES, /min-height:\s*44px/);
});

test("draft resume entry is placed at the start of input and keeps the draft when starting new", () => {
  const banner = renderRecordDraftResumeHtml({ lang: "ja", prefix: "/ja" });
  assert.match(banner, /data-record-draft-resume/);
  assert.match(banner, /下書きがあります/);
  assert.match(banner, /data-zt-draft-continue[^>]*>続きを書く</);
  assert.match(banner, /href="\/ja\/record\?draft=1"/);
  assert.match(banner, /data-zt-draft-new[^>]*>下書きを残して新しく撮る</);
  assert.match(banner, /data-zt-draft-delete[^>]*>下書きを消す</);
  const html = renderCloudflareRecordHtml(
    { userId: "user_draft", displayName: "テスター", banned: false } as any,
    new URL("https://zukan.earth/ja/record"),
    "nonce"
  ) + recordPageScriptAsset().content.toString("utf8");
  assert.match(html, /data-record-draft-resume/);
  assert.match(html, /ikimon-record-draft/);
  assert.match(html, /data-zt-draft-new/);
  assert.match(html, /__ztDraftKeepExisting/);
});

test("saved confirmation card carries a 120x90 photo, place, datetime and visibility for every save outcome", () => {
  const card = renderRecordSavedCardHtml({
    lang: "ja",
    photoUrl: "https://zukan.earth/media/guide/gphoto_37_renri_tree_s2?w=800",
    placeName: "連理の木の下で",
    observedDate: "2026年12月18日 9時12分",
    visibility: "public",
  });
  assert.match(card, /data-record-saved-card/);
  assert.match(card, /width="120" height="90"/);
  assert.match(card, /data-record-saved-place[^>]*>連理の木の下で</);
  assert.match(card, /data-record-saved-datetime[^>]*>2026年12月18日 9時12分</);
  assert.match(card, /data-record-saved-visibility[^>]*>公開する</);
  const noPlace = renderRecordSavedCardHtml({ lang: "ja", mediaKind: "photo", visibility: "private" });
  assert.match(noPlace, /data-record-saved-place[^>]*>場所なし</);
  assert.match(noPlace, /data-record-saved-visibility[^>]*>自分だけ</);
  assert.match(noPlace, /撮影した写真/);
  assert.match(ZUKAN_RECORD_INPUT_STYLES, /\.zt-saved-card img[^{]*\{[^}]*width:120px;height:90px/);
  const html = renderCloudflareRecordHtml(
    { userId: "user_saved_card", displayName: "テスター", banned: false } as any,
    new URL("https://zukan.earth/ja/record"),
    "nonce"
  );
  assert.match(html, /data-zt-saved-card[^>]*data-record-saved-card/);
  assert.match(html, /data-record-saved-photo/);
  assert.match(html, /data-record-saved-place/);
  assert.match(html, /data-record-saved-datetime/);
  assert.match(html, /data-record-saved-visibility/);
  assert.match(html, /data-zt-saved-beats/);
});

test("photo stage and memo stage both expose voice input entries", () => {
  const html = renderCloudflareRecordHtml(
    { userId: "user_voice_entry", displayName: "テスター", banned: false } as any,
    new URL("https://zukan.earth/ja/record"),
    "nonce"
  );
  assert.match(html, /data-record-voice-entry="memo"/);
  assert.match(html, /data-record-voice-entry="photo"/);
  assert.match(html, /写真・音声・メモを足す/);
  assert.match(html, /音声で入れる/);
  assert.match(html, /文字で入れる/);
});

test("post-save beats separate sources, never state AI candidates as facts, and explain missing candidates", () => {
  const script = recordPageScriptAsset().content.toString("utf8");
  assert.match(script, /出典：自動で選んだ場所と、ZUKANに残っている記録から/);
  assert.match(script, /見方：AIの候補です。確かとは限りません/);
  assert.match(script, /次の一手：AIの提案です/);
  assert.match(script, /出典：あなたの入力から/);
  assert.match(script, /この記録を含めて、/);
  assert.match(script, /今回は、見方と次の一手は届きませんでした。確かな候補が無いときは、無理に出しません。/);
  assert.match(script, /data-record-beat-empty/);
  assert.match(script, /data-rb-source/);
  assert.match(script, /場所なしの記録です。/);
  assert.match(script, /場所が付くと、その土地の話も届くようになります。/);
  assert.match(ZUKAN_RECORD_INPUT_STYLES, /zt-saved-card/);
});

test("POST /api/v1/record/voice-transcribe requires session auth (401 without session)", async () => {
  const res = await worker.fetch(
    new Request("https://shadow.test/api/v1/record/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mimeType: "audio/webm",
        base64Data: Buffer.from("fake-audio").toString("base64"),
      }),
    }),
    {} as any
  );
  assert.equal(res.status, 401);
});

test("handleRecordVoiceTranscribe validates audio payload and transcribes via Gemini", async () => {
  const badMime = await handleRecordVoiceTranscribe(
    new Request("https://shadow.test/api/v1/record/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mimeType: "text/plain", base64Data: "abc" }),
    }),
    { GEMINI_API_KEY: "test-key" } as any,
    async () => new Response()
  );
  assert.equal(badMime.status, 400);

  const noKey = await handleRecordVoiceTranscribe(
    new Request("https://shadow.test/api/v1/record/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mimeType: "audio/webm",
        base64Data: Buffer.from("fake-audio").toString("base64"),
      }),
    }),
    {} as any,
    async () => new Response()
  );
  assert.equal(noKey.status, 503);

  const ok = await handleRecordVoiceTranscribe(
    new Request("https://shadow.test/api/v1/record/voice-transcribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mimeType: "audio/webm",
        base64Data: Buffer.from("fake-audio").toString("base64"),
      }),
    }),
    { GEMINI_API_KEY: "test-key" } as any,
    async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ transcript: "アゲハチョウが飛んでいた" }) }] } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
  );
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { ok: boolean; transcript: string };
  assert.equal(body.ok, true);
  assert.equal(body.transcript, "アゲハチョウが飛んでいた");
});

test("renderCloudflareRecordHtml puts the memo and voice mic in the capture stage while keeping the default form hidden", () => {
  const html = renderCloudflareRecordHtml(
    { userId: "user_c3_c11_c12", displayName: "テスター", banned: false } as any,
    new URL("https://ikimon.life/ja/record"),
    "test-nonce"
  ) + recordPageScriptAsset().content.toString("utf8");
  assert.match(html, /data-zt-memo-open/);
  assert.match(html, /data-record-mode-bar="c3-c11-c12"/);
  assert.match(html, /data-voice-mic-target/);
  assert.match(html, /\/api\/v1\/record\/voice-transcribe/);
  assert.match(html, /id="record-form"[^>]*hidden/);
});
