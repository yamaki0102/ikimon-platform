import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { recordPageScriptAsset } from "./recordPageScriptAsset";
import { renderCloudflareRecordHtml } from "./index";

test("record page loads its script as a hashed external asset with escaped config", () => {
  const html = renderCloudflareRecordHtml({ userId: "u", displayName: "d" } as never, new URL("https://zukan.earth/ja/record"), "n");
  const asset = recordPageScriptAsset();
  assert.match(asset.path, /^\/assets\/ui\/record-page\.[a-f0-9]{12}\.js$/);
  assert.ok(html.includes(`<script src="${asset.path}" defer></script>`));
  assert.ok(!html.includes("ikimonFacePrivacyAssetBase"));
  assert.ok(html.length < 120_000);
  const cfg = /<script type="application\/json" id="record-page-config">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(cfg && !cfg[1]!.includes("</"));
  const parsed = JSON.parse(cfg![1]!);
  assert.equal(parsed.prefix, "/ja");
  assert.ok(parsed.copy && parsed.capture);
  new vm.Script(asset.content.toString("utf8"));
  assert.equal(recordPageScriptAsset(), asset);
});

function createRecordScriptHarness(options?: {
  decodeImpl?: (file: { name: string }) => Promise<{ width: number; height: number; close?: () => void }>;
  readDataUrlImpl?: (blob: { name?: string; _dataUrl?: string }) => Promise<string>;
  fetchImpl?: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
}) {
  const asset = recordPageScriptAsset();
  const listeners = new Map<string, Array<(event?: unknown) => unknown>>();
  const docListeners = new Map<string, Array<(event?: unknown) => unknown>>();
  const winListeners = new Map<string, Array<(event?: unknown) => unknown>>();
  const elements = new Map<string, Record<string, unknown>>();
  const dbPutRecords: Array<{ key: string; value: unknown }> = [];
  const dbStore = new Map<string, unknown>();
  const assignedUrls: string[] = [];

  class MockFile {
    name: string;
    size: number;
    type: string;
    constructor(name: string, size = 1024, type = "image/jpeg") {
      this.name = name;
      this.size = size;
      this.type = type;
    }
  }

  function makeElement(id: string, extra: Record<string, unknown> = {}) {
    const elListeners = new Map<string, Array<(event?: unknown) => unknown>>();
    const el: Record<string, unknown> = {
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      style: {},
      dataset: {},
      className: "",
      children: [] as unknown[],
      files: [] as unknown[],
      setAttribute: () => {},
      getAttribute: () => null,
      append: (...args: unknown[]) => {
        (el.children as unknown[]).push(...args);
      },
      appendChild: (arg: unknown) => {
        (el.children as unknown[]).push(arg);
      },
      replaceChildren: () => {
        el.children = [];
      },
      querySelector: () => makeElement(id + "-child"),
      addEventListener: (type: string, fn: (event?: unknown) => unknown) => {
        const list = elListeners.get(type) || [];
        list.push(fn);
        elListeners.set(type, list);
      },
      dispatchEvent: async (event: { type: string }) => {
        const list = elListeners.get(event.type) || [];
        for (const fn of list) {
          await fn(event);
        }
      },
      showModal: () => {},
      close: () => {},
      ...extra,
    };
    if (id) elements.set(id, el);
    return el;
  }

  const latEl = makeElement("lat", { name: "latitude", value: "35.0" });
  const lngEl = makeElement("lng", { name: "longitude", value: "139.0" });
  const noteEl = makeElement("note", { name: "note", value: "test note" });
  const placeIdEl = makeElement("record-place-id", { name: "placeId", value: "" });
  const observedAtEl = makeElement("observedAtLocal", { name: "observedAtLocal", value: "" });
  const formEl = makeElement("record-form", {
    dataset: { userId: "user-1" },
    elements: {
      latitude: latEl,
      longitude: lngEl,
      note: noteEl,
      placeId: placeIdEl,
      observedAtLocal: observedAtEl,
    },
  });
  const photoInputEl = makeElement("record-media-photo");
  const statusEl = makeElement("record-status");
  const savedLinksEl = makeElement("record-saved-links", { hidden: true });
  makeElement("record-media-camera");
  makeElement("record-media-video");
  makeElement("record-submit-panel");
  makeElement("record-confirm");
  makeElement("record-review-open");
  makeElement("record-confirm-count");
  makeElement("record-confirm-note");
  makeElement("record-confirm-location");
  makeElement("record-confirm-save");
  makeElement("record-photo-review");
  makeElement("record-photo-grid");
  makeElement("record-photo-count");
  makeElement("record-page-config", {
    textContent: JSON.stringify({
      prefix: "/ja",
      copy: {
        emptySelection: "empty",
        draftFailed: "draftFailed",
        draftSaved: "draftSaved",
        positionRequired: "positionRequired",
        missingMedia: "missingMedia",
        saving: "保存中",
        preparing: "準備中",
        uploading: "送信中",
        failed: "失敗しました",
        replaceDraft: "replace?",
        zoomPhoto: "zoom",
        removePhoto: "remove",
        photo: "photo",
        reviewUnknown: "unknown",
      },
      capture: {},
    }),
  });

  const indexedDBMock = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: (_name: string, _mode: string) => {
            const tx: Record<string, unknown> = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = { result: dbStore.get(key), onsuccess: null, onerror: null };
                  queueMicrotask(() => (getReq.onsuccess as (() => void) | null)?.());
                  return getReq;
                },
                put: (value: unknown, key: string) => {
                  dbPutRecords.push({ key, value: structuredClone(value) });
                  dbStore.set(key, value);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
                delete: (key: string) => {
                  dbStore.delete(key);
                  queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                  return {};
                },
              }),
            };
            return tx;
          },
        },
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  const context: Record<string, unknown> = {
    console,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Date,
    JSON,
    URL,
    URLSearchParams,
    Uint8Array,
    ArrayBuffer,
    Blob,
    atob,
    Error,
    Event: class { type: string; constructor(t: string) { this.type = t; } },
    File: MockFile,
    FormData: class {
      get(name: string) {
        if (name === "latitude") return latEl.value;
        if (name === "longitude") return lngEl.value;
        if (name === "note") return noteEl.value;
        if (name === "placeId") return placeIdEl.value;
        if (name === "observedAtLocal") return observedAtEl.value;
        return "";
      }
    },
    FileReader: class {
      result = "";
      error: Error | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(blob: { name?: string; _dataUrl?: string }) {
        if (options?.readDataUrlImpl) {
          options.readDataUrlImpl(blob).then((val) => {
            this.result = val;
            this.onload?.();
          }, (err) => {
            this.error = err instanceof Error ? err : new Error(String(err));
            this.onerror?.();
          });
          return;
        }
        this.result = blob._dataUrl || "data:image/webp;base64,QUJD";
        queueMicrotask(() => this.onload?.());
      }
    },
    createImageBitmap: options?.decodeImpl || (async () => ({ width: 100, height: 100, close: () => {} })),
    navigator: { onLine: true },
    location: {
      origin: "https://zukan.earth",
      search: "",
      assign: (href: string) => { assignedUrls.push(href); },
    },
    indexedDB: indexedDBMock,
    setTimeout,
    clearTimeout,
    fetch: options?.fetchImpl || (async () => ({ ok: true, json: async () => ({ ok: true }) })),
    document: {
      body: { dataset: { recordStart: "photo" } },
      getElementById: (id: string) => elements.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag: string) => makeElement("", {
        tagName: tag,
        width: 100,
        height: 100,
        getContext: () => ({ drawImage: () => {} }),
        toBlob: (cb: (b: unknown) => void, mime: string) => cb({ type: mime, _dataUrl: `data:${mime};base64,QUJD` }),
        toDataURL: (mime: string) => `data:${mime};base64,QUJD`,
      }),
      addEventListener: (type: string, fn: (e?: unknown) => unknown) => {
        const list = docListeners.get(type) || [];
        list.push(fn);
        docListeners.set(type, list);
      },
    },
    window: {
      location: { origin: "https://zukan.earth", search: "" },
      indexedDB: indexedDBMock,
      crypto: { randomUUID: () => "uuid-1" },
      confirm: () => true,
      addEventListener: (type: string, fn: (e?: unknown) => unknown) => {
        const list = winListeners.get(type) || [];
        list.push(fn);
        winListeners.set(type, list);
      },
    },
  };
  const MockURL = class extends URL {
    static createObjectURL() { return "blob:mock"; }
    static revokeObjectURL() {}
  };
  context.window = Object.assign(context.window as object, {
    createImageBitmap: context.createImageBitmap,
    URL: MockURL,
  });
  context.URL = MockURL;
  Object.assign(context, { listeners });

  vm.runInNewContext(asset.content.toString("utf8"), context);

  return {
    MockFile,
    photoInputEl,
    formEl,
    statusEl,
    savedLinksEl,
    dbPutRecords,
    assignedUrls,
    async selectPhotos(files: InstanceType<typeof MockFile>[]) {
      photoInputEl.files = files;
      await (photoInputEl.dispatchEvent as (e: { type: string }) => Promise<void>)({ type: "change" });
    },
    async submitForm() {
      await (formEl.dispatchEvent as (e: { type: string; preventDefault: () => void }) => Promise<void>)({
        type: "submit",
        preventDefault: () => {},
      });
    },
  };
}

test("preparePhotoUpload starts on selection, skips re-prepare on submit, and omits base64/files from submitting drafts", async () => {
  let decodeCalls = 0;
  const uploadCalls: Array<{
    url: string;
    position: number;
    mediaRole: string;
    contentType: string;
    facePrivacyHeader: string;
    body: unknown;
  }> = [];
  const harness = createRecordScriptHarness({
    decodeImpl: async () => {
      decodeCalls += 1;
      return { width: 100, height: 100, close: () => {} };
    },
    fetchImpl: async (url, init) => {
      if (url === "/api/v1/observations/upsert") {
        return { ok: true, json: async () => ({ ok: true, visitId: "visit-123", placeId: "place-1", publicOutcome: "public" }) };
      }
      const parsed = new URL(url, "https://zukan.earth");
      if (parsed.pathname.endsWith("/photos/upload")) {
        const position = Number(parsed.searchParams.get("position"));
        const mediaRole = parsed.searchParams.get("mediaRole") || "";
        const headers = (init?.headers || {}) as Record<string, string>;
        uploadCalls.push({
          url,
          position,
          mediaRole,
          contentType: headers["content-type"] || "",
          facePrivacyHeader: headers["x-face-privacy"] || "",
          body: init?.body,
        });
        return { ok: true, json: async () => ({ ok: true, publicOutcome: position === 1 ? "held" : "public" }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  const f0 = new harness.MockFile("a.jpg");
  const f1 = new harness.MockFile("b.jpg");
  await harness.selectPhotos([f0, f1]);
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(decodeCalls, 2);
  const preSubmitDecodeCalls = decodeCalls;

  harness.dbPutRecords.length = 0;
  await harness.submitForm();

  assert.equal(decodeCalls, preSubmitDecodeCalls);
  assert.equal(uploadCalls.length, 2);
  assert.deepEqual(
    uploadCalls.map((u) => ({ position: u.position, mediaRole: u.mediaRole })).sort((a, b) => a.position - b.position),
    [{ position: 0, mediaRole: "primary" }, { position: 1, mediaRole: "context" }],
  );
  for (const call of uploadCalls) {
    assert.equal(call.contentType, "image/webp");
    assert.ok(!call.url.includes("filename"));
    const fp = JSON.parse(call.facePrivacyHeader) as { status?: string };
    assert.equal(fp.status, "unavailable");
    assert.ok(call.body instanceof Uint8Array);
    assert.deepEqual(Array.from(call.body as Uint8Array), [65, 66, 67]);
  }

  // Submitting drafts (with pendingMediaRetryVisitId) must not contain base64 or raw files
  const submittingDrafts = harness.dbPutRecords.filter((record) => {
    const val = record.value as { metadata?: { pendingMediaRetryVisitId?: string } };
    return Boolean(val?.metadata?.pendingMediaRetryVisitId);
  });
  assert.ok(submittingDrafts.length >= 2);
  for (const record of submittingDrafts) {
    const val = record.value as { file?: unknown; files?: unknown; metadata?: { preparedPhotoUploads?: unknown[] } };
    assert.equal(val.file, undefined);
    assert.equal(val.files, undefined);
    assert.deepEqual(val.metadata?.preparedPhotoUploads, []);
    assert.ok(!JSON.stringify(val).includes("data:image/"));
  }

  // Final outcome reflects held from photo 1
  assert.equal(harness.savedLinksEl.hidden, false);
  assert.equal(harness.statusEl.textContent, "確認が終わるまで公開されません");
});

test("shows saved display after index 0 completes, updates if later photo is private/held, and hides saved links on failure", async () => {
  let resolvePhoto1!: (val: { ok: boolean; json: () => Promise<unknown> }) => void;
  const photo1Promise = new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
    resolvePhoto1 = resolve;
  });
  const harness = createRecordScriptHarness({
    fetchImpl: async (url, init) => {
      if (url === "/api/v1/observations/upsert") {
        return { ok: true, json: async () => ({ ok: true, visitId: "visit-456", placeId: "place-2", publicOutcome: "public" }) };
      }
      const parsed = new URL(url, "https://zukan.earth");
      if (parsed.pathname.endsWith("/photos/upload")) {
        const position = Number(parsed.searchParams.get("position"));
        if (position === 0) {
          return { ok: true, json: async () => ({ ok: true, publicOutcome: "public" }) };
        }
        return await photo1Promise;
      }
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  await harness.selectPhotos([new harness.MockFile("0.jpg"), new harness.MockFile("1.jpg")]);
  await new Promise((r) => setTimeout(r, 30));

  const submitDone = harness.submitForm();
  await new Promise((r) => setTimeout(r, 30));

  // Index 0 completed while index 1 is still in flight -> early saved display is visible
  assert.equal(harness.savedLinksEl.hidden, false);
  assert.equal(harness.statusEl.textContent, "場所のページに載りました");

  // Index 1 fails -> savedLinks must be hidden and media retry triggered with completedPhotoIndexes=[0]
  resolvePhoto1({ ok: false, json: async () => ({ ok: false, error: "upload_failed" }) });
  await submitDone;

  assert.equal(harness.savedLinksEl.hidden, true);
  assert.ok(harness.assignedUrls.some((href) => href.includes("retry=media")));
  const lastDraft = harness.dbPutRecords.at(-1)?.value as { metadata?: { pendingMediaRetryVisitId?: string; completedPhotoIndexes?: number[] } };
  assert.equal(lastDraft.metadata?.pendingMediaRetryVisitId, "visit-456");
  assert.deepEqual(lastDraft.metadata?.completedPhotoIndexes, [0]);
});

test("aggregates private/held publicOutcome across parallel photos regardless of completion order", async () => {
  const harness = createRecordScriptHarness({
    fetchImpl: async (url, init) => {
      if (url === "/api/v1/observations/upsert") {
        return { ok: true, json: async () => ({ ok: true, visitId: "visit-789", placeId: "place-3", publicOutcome: "public" }) };
      }
      const parsed = new URL(url, "https://zukan.earth");
      if (parsed.pathname.endsWith("/photos/upload")) {
        const position = Number(parsed.searchParams.get("position"));
        if (position === 0) {
          await new Promise((r) => setTimeout(r, 25));
          return { ok: true, json: async () => ({ ok: true, publicOutcome: "private" }) };
        }
        return { ok: true, json: async () => ({ ok: true, publicOutcome: "held" }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  await harness.selectPhotos([new harness.MockFile("0.jpg"), new harness.MockFile("1.jpg")]);
  await new Promise((r) => setTimeout(r, 30));
  await harness.submitForm();

  // held must win over private even when photo 1 finished before photo 0
  assert.equal(harness.savedLinksEl.hidden, false);
  assert.equal(harness.statusEl.textContent, "確認が終わるまで公開されません");
});

test("updates early saved display from public to private when a later photo returns private, and retries failed selection-time preparation", async () => {
  let failFirstRead = true;
  let readAttempts = 0;
  let resolvePhoto1!: (val: { ok: boolean; json: () => Promise<unknown> }) => void;
  const photo1Promise = new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
    resolvePhoto1 = resolve;
  });
  const harness = createRecordScriptHarness({
    decodeImpl: async (file) => {
      if (file.name === "retry.jpg") {
        throw new Error("force_fallback_read");
      }
      return { width: 100, height: 100, close: () => {} };
    },
    readDataUrlImpl: async (blob) => {
      readAttempts += 1;
      if (failFirstRead && blob.name === "retry.jpg") {
        failFirstRead = false;
        throw new Error("transient_read_error");
      }
      return blob._dataUrl || "data:image/webp;base64,QUJD";
    },
    fetchImpl: async (url, init) => {
      if (url === "/api/v1/observations/upsert") {
        return { ok: true, json: async () => ({ ok: true, visitId: "visit-999", placeId: "place-4", publicOutcome: "public" }) };
      }
      const parsed = new URL(url, "https://zukan.earth");
      if (parsed.pathname.endsWith("/photos/upload")) {
        const position = Number(parsed.searchParams.get("position"));
        if (position === 0) {
          return { ok: true, json: async () => ({ ok: true, publicOutcome: "public" }) };
        }
        return await photo1Promise;
      }
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });

  await harness.selectPhotos([new harness.MockFile("retry.jpg"), new harness.MockFile("second.jpg")]);
  await new Promise((r) => setTimeout(r, 30));
  const readsAfterSelection = readAttempts;

  const submitDone = harness.submitForm();
  await new Promise((r) => setTimeout(r, 30));
  // Failed selection-time preparation for retry.jpg was retried on submit
  assert.ok(readAttempts > readsAfterSelection);
  // Early display shown after index 0
  assert.equal(harness.savedLinksEl.hidden, false);
  assert.equal(harness.statusEl.textContent, "場所のページに載りました");

  // Index 1 resolves as private -> status updates to private
  resolvePhoto1({ ok: true, json: async () => ({ ok: true, publicOutcome: "private" }) });
  await submitDone;
  assert.equal(harness.statusEl.textContent, "自分のみで保存しました");
});
