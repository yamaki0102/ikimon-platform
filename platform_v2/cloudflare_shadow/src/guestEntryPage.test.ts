import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import type { Env } from "./core/env";
import { GUEST_PASS_COOKIE_NAME, GUEST_PHOTO_MAX_BYTES, issueGuestPass, setDestinationQrStopped } from "./guestPosting";
import { handleGuestEntryPageRoute, isInAppBrowserUserAgent } from "./guestEntryPage";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

async function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(await readFile(new URL("../migrations/observations/0078_guest_posting_core.sql", import.meta.url), "utf8"));
  sqlite.exec(await readFile(new URL("../migrations/observations/0106_guest_posting_spec_diff.sql", import.meta.url), "utf8"));
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS places (
      place_id TEXT PRIMARY KEY,
      canonical_name TEXT NOT NULL,
      public_profile_status TEXT NOT NULL DEFAULT 'draft',
      superseded_by_place_id TEXT
    );
    CREATE TABLE IF NOT EXISTS observation_event_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organizer_user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      config_json TEXT
    );
  `);
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'published')").run("place-sanaru", "佐鳴湖公園");
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES (?, ?, 'draft')").run("place-secret", "非公開の場所");
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at) VALUES (?, ?, ?, ?)").run(
    "evt-1",
    "冬の野鳥観察会",
    "org-1",
    "2026-11-25T09:00:00Z"
  );
  sqlite.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)").run(
    "evt-unlisted",
    "秘密の観察会",
    "org-1",
    "2026-11-26T09:00:00Z",
    JSON.stringify({ public_listed: false })
  );
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("guest entry page returns 404 when GUEST_POSTING_ENABLED is off or target is private/invalid", async (t) => {
  const { db } = await setupDb(t);
  const envOff = { OBS_DB: db, GUEST_POSTING_ENABLED: "false" } as unknown as Env;
  const offRes = await handleGuestEntryPageRoute("place", "place-sanaru", "ja", new Request("https://ikimon.life/ja/guest/place/place-sanaru"), envOff);
  assert.equal(offRes.status, 404);

  const envOn = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const privRes = await handleGuestEntryPageRoute("place", "place-secret", "ja", new Request("https://ikimon.life/ja/guest/place/place-secret"), envOn);
  assert.equal(privRes.status, 404);

  const badKind = await handleGuestEntryPageRoute("other", "place-sanaru", "ja", new Request("https://ikimon.life/ja/guest/other/place-sanaru"), envOn);
  assert.equal(badKind.status, 404);
});

test("guest entry page gates unlisted event destinations behind an event-bound guest pass", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const guestPage = (cookie?: string) => handleGuestEntryPageRoute(
    "event",
    "evt-unlisted",
    "ja",
    new Request("https://ikimon.life/ja/guest/event/evt-unlisted", cookie ? { headers: { cookie } } : undefined),
    env
  );

  // Public event remains reachable without a pass.
  const publicRes = await handleGuestEntryPageRoute("event", "evt-1", "ja", new Request("https://ikimon.life/ja/guest/event/evt-1"), env);
  assert.equal(publicRes.status, 200);
  assert.match(await publicRes.text(), /冬の野鳥観察会/);

  // Unlisted event without a pass -> 404, no title, no-store.
  const noPass = await guestPage();
  assert.equal(noPass.status, 404);
  assert.equal(noPass.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await noPass.text(), /秘密の観察会/);

  // A destination-less pass does not count.
  const destinationless = await issueGuestPass(db);
  const destinationlessRes = await guestPage(`${GUEST_PASS_COOKIE_NAME}=${destinationless.rawToken}`);
  assert.equal(destinationlessRes.status, 404);
  assert.doesNotMatch(await destinationlessRes.text(), /秘密の観察会/);

  // A pass bound to another event does not count.
  const otherEventPass = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });
  const otherEventRes = await guestPage(`${GUEST_PASS_COOKIE_NAME}=${otherEventPass.rawToken}`);
  assert.equal(otherEventRes.status, 404);
  assert.doesNotMatch(await otherEventRes.text(), /秘密の観察会/);

  // A pass bound to this event destination renders the page.
  const boundPass = await issueGuestPass(db, { destination: { kind: "event", id: "evt-unlisted" } });
  const boundRes = await guestPage(`${GUEST_PASS_COOKIE_NAME}=${boundPass.rawToken}`);
  assert.equal(boundRes.status, 200);
  assert.match(await boundRes.text(), /秘密の観察会/);
});

test("guest entry page renders single place/event without issuing pass on GET, warns in-app browser, and shows handoff code panel when active", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;

  assert.equal(isInAppBrowserUserAgent("Mozilla/5.0 Line/14.0.0"), true);
  assert.equal(isInAppBrowserUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"), false);

  // Opening QR page does NOT set guest pass cookie
  const qrRes = await handleGuestEntryPageRoute(
    "event",
    "evt-1",
    "ja",
    new Request("https://ikimon.life/ja/guest/event/evt-1", {
      headers: { "user-agent": "Mozilla/5.0 Line/14.0.0" },
    }),
    env
  );
  assert.equal(qrRes.status, 200);
  assert.equal(qrRes.headers.get("set-cookie"), null);
  const qrHtml = await qrRes.text();
  assert.match(qrHtml, /冬の野鳥観察会/);
  assert.match(qrHtml, /ここで投稿する/);
  assert.match(qrHtml, /data-guest-inapp-warning="1"/);
  assert.match(qrHtml, /data-guest-recover-form="1"/);

  // With active guest pass -> shows post form and handoff code generator
  const pass = await issueGuestPass(db, { destination: { kind: "place", id: "place-sanaru" } });
  const activeRes = await handleGuestEntryPageRoute(
    "place",
    "place-sanaru",
    "ja",
    new Request("https://ikimon.life/ja/guest/place/place-sanaru", {
      headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}` },
    }),
    env
  );
  assert.equal(activeRes.status, 200);
  const activeHtml = await activeRes.text();
  assert.match(activeHtml, /佐鳴湖公園/);
  assert.match(activeHtml, /data-guest-post-form="1"/);
  assert.match(activeHtml, /data-guest-handoff-panel="1"/);
  assert.match(activeHtml, /引き継ぎコード/);

  // QR stopped -> shows stopped notice and hides/disables start button
  await setDestinationQrStopped(db, { kind: "event", id: "evt-1" }, true);
  const stoppedRes = await handleGuestEntryPageRoute(
    "event",
    "evt-1",
    "ja",
    new Request("https://ikimon.life/ja/guest/event/evt-1"),
    env
  );
  assert.equal(stoppedRes.status, 200);
  const stoppedHtml = await stoppedRes.text();
  assert.match(stoppedHtml, /data-guest-qr-stopped="1"/);
});

type MockElement = {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  value: string;
  files: Array<{ name: string; type: string; size: number; bytes: Uint8Array }>;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  children: MockElement[];
  listeners: Record<string, Array<(event: { preventDefault: () => void }) => unknown>>;
  addEventListener: (type: string, fn: (event: { preventDefault: () => void }) => unknown) => void;
  dispatch: (type: string) => Promise<void>;
  appendChild: (child: MockElement) => MockElement;
  replaceChildren: (...next: MockElement[]) => void;
  setAttribute: (name: string, value: string) => void;
  reset: () => void;
};

function createMockElement(tagName: string, id = ""): MockElement {
  const el: MockElement = {
    tagName: tagName.toUpperCase(),
    id,
    className: "",
    textContent: "",
    hidden: false,
    disabled: false,
    value: "",
    files: [],
    dataset: {},
    attributes: {},
    children: [],
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] ??= [];
      this.listeners[type].push(fn);
    },
    async dispatch(type) {
      const fns = this.listeners[type] ?? [];
      for (const fn of fns) {
        await fn({ preventDefault() {} });
      }
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...next) {
      this.children = [...next];
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    reset() {
      this.value = "";
    },
  };
  return el;
}

function collectText(el: MockElement): string {
  return [el.textContent, ...el.children.map(collectText)].filter(Boolean).join(" ");
}

function extractInlineScript(html: string): string {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match?.[1], "inline script should exist");
  return match[1];
}

function mountGuestScript(
  html: string,
  fetchImpl: (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
  }>,
  formValues: Record<string, string> = {}
) {
  const ids = [
    "guest-post-form",
    "zg-photos",
    "zg-photo-list",
    "zg-photo-count",
    "zg-photo-error",
    "guest-post-submit",
    "guest-post-status",
    "guest-records-list",
    "guest-records-status",
    "guest-records-count",
    "guest-records-retry-wrap",
    "guest-records-retry-btn",
    "guest-handoff-btn",
    "guest-handoff-code",
    "guest-discard-btn",
  ];
  const elements = new Map<string, MockElement>();
  for (const id of ids) {
    elements.set(id, createMockElement("div", id));
  }
  elements.get("guest-records-list")!.hidden = true;
  elements.get("guest-records-retry-wrap")!.hidden = true;
  elements.get("zg-photo-list")!.hidden = true;
  elements.get("zg-photo-count")!.hidden = true;

  class MockFileReader {
    result: string | null = null;
    error: Error | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(file: { type: string; bytes: Uint8Array }) {
      const mime = file.type || "image/jpeg";
      const b64 = Buffer.from(file.bytes).toString("base64");
      this.result = `data:${mime};base64,${b64}`;
      queueMicrotask(() => this.onload?.());
    }
  }

  class MockFormData {
    get(key: string) {
      return formValues[key] ?? "";
    }
  }

  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    encodeURIComponent,
    WeakMap,
    FormData: MockFormData,
    FileReader: MockFileReader,
    URL: {
      createObjectURL: () => "blob:mock-preview",
      revokeObjectURL: () => {},
    },
    Image: class MockImage {
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
    location: { reload() {} },
    window: {},
    document: {
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: (tag: string) => createMockElement(tag),
    },
    fetch: fetchImpl,
  });

  new vm.Script(extractInlineScript(html)).runInContext(context);
  return { elements };
}

test("guest entry page aligns palette, adds honest handoff wording, and blocks photo input in in-app browsers", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const pass = await issueGuestPass(db, { destination: { kind: "place", id: "place-sanaru" } });

  const normalRes = await handleGuestEntryPageRoute(
    "place",
    "place-sanaru",
    "ja",
    new Request("https://ikimon.life/ja/guest/place/place-sanaru", {
      headers: {
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
      },
    }),
    env
  );
  assert.equal(normalRes.status, 200);
  const normalHtml = await normalRes.text();

  // Canonical palette alignment & removal of off-palette colors
  assert.match(normalHtml, /#143F2E/);
  assert.match(normalHtml, /#17211B/);
  assert.match(normalHtml, /#55615A/);
  assert.match(normalHtml, /#F7F7F3/);
  assert.match(normalHtml, /#245C3A/);
  assert.doesNotMatch(normalHtml, /#b94f18/i);
  assert.doesNotMatch(normalHtml, /#17251b/i);
  assert.doesNotMatch(normalHtml, /#485a4e/i);
  assert.doesNotMatch(normalHtml, /#d97706/i);

  // Gap 1: photo input + preparePhotoUpload + /photos endpoint
  assert.match(normalHtml, /id="zg-photos"/);
  assert.match(normalHtml, /preparePhotoUpload/);
  assert.match(normalHtml, /\/api\/v1\/guest\/observations\/" \+ encodeURIComponent/);

  // Gap 2: own records panel
  assert.match(normalHtml, /data-guest-records-panel="1"/);
  assert.match(normalHtml, /data-guest-records-list="1"/);

  // Gap 4: honest handoff recovery note without system jargon
  assert.match(normalHtml, /data-guest-handoff-honest-note="1"/);
  assert.match(normalHtml, /引き継ぎコードを控えていない場合、「自分だけ」の記録は復旧できません。/);
  assert.doesNotMatch(normalHtml, /Cookie/);

  // Gap 3: in-app browser with active pass stops before photo sending and shows open-in-another-browser guidance
  const inAppRes = await handleGuestEntryPageRoute(
    "place",
    "place-sanaru",
    "ja",
    new Request("https://ikimon.life/ja/guest/place/place-sanaru", {
      headers: {
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
        "user-agent": "Mozilla/5.0 Line/14.0.0",
      },
    }),
    env
  );
  assert.equal(inAppRes.status, 200);
  const inAppHtml = await inAppRes.text();
  assert.match(inAppHtml, /data-guest-inapp-warning="1"/);
  assert.match(inAppHtml, /別のブラウザで開いてください/);
  assert.match(inAppHtml, /data-guest-photo-blocked-inapp="1"/);
  assert.match(inAppHtml, /id="zg-photos"[\s\S]*?disabled/);
  assert.doesNotMatch(inAppHtml, /おすすめします/);
  assert.doesNotMatch(inAppHtml, /Cookie/);
});

test("guest entry page script enforces 6-photo and 4MB limits before sending, uploads prepared photos, and refreshes own records list", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const pass = await issueGuestPass(db, { destination: { kind: "place", id: "place-sanaru" } });
  const res = await handleGuestEntryPageRoute(
    "place",
    "place-sanaru",
    "ja",
    new Request("https://ikimon.life/ja/guest/place/place-sanaru", {
      headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}` },
    }),
    env
  );
  const html = await res.text();

  const fetchCalls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const storedRecords: Array<{
    observationId: string;
    observedAt: string;
    taxonLabel: string | null;
    note: string | null;
    visibility: string;
    photoCount: number;
    inspectionStatus: string;
    createdAt: string;
  }> = [];

  const { elements } = mountGuestScript(
    html,
    async (url, init) => {
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      fetchCalls.push({ url, method, body: parsedBody });
      if (url === "/api/v1/guest/observations" && method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, observations: storedRecords }),
        };
      }
      if (url === "/api/v1/guest/observations" && method === "POST") {
        const observationId = "obs_guest_ui_1";
        storedRecords.unshift({
          observationId,
          observedAt: "2026-12-03T01:00:00Z",
          taxonLabel: String(parsedBody?.taxonLabel ?? ""),
          note: String(parsedBody?.note ?? ""),
          visibility: "private",
          photoCount: 0,
          inspectionStatus: "pending",
          createdAt: "2026-12-03T01:00:00Z",
        });
        return {
          ok: true,
          status: 201,
          json: async () => ({ ok: true, observationId }),
        };
      }
      if (url === "/api/v1/guest/observations/obs_guest_ui_1/photos" && method === "POST") {
        storedRecords[0]!.photoCount += 1;
        return {
          ok: true,
          status: 201,
          json: async () => ({ ok: true, assetId: `asset_${storedRecords[0]!.photoCount}` }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    },
    { taxonLabel: "カワセミ", note: "水辺で観察" }
  );

  // Wait for initial GET /api/v1/guest/observations
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0]?.url, "/api/v1/guest/observations");
  assert.equal(fetchCalls[0]?.method, "GET");
  assert.match(elements.get("guest-records-status")!.textContent, /まだ記録はありません/);

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const photoInput = elements.get("zg-photos")!;
  const postForm = elements.get("guest-post-form")!;

  // 1) Over 6 photos -> blocked before sending any POST
  photoInput.files = Array.from({ length: 7 }, (_, i) => ({
    name: `p${i + 1}.jpg`,
    type: "image/jpeg",
    size: jpegBytes.length,
    bytes: jpegBytes,
  }));
  await photoInput.dispatch("change");
  await new Promise((resolve) => setTimeout(resolve, 10));
  await postForm.dispatch("submit");
  assert.equal(fetchCalls.filter((c) => c.method === "POST").length, 0);
  assert.match(elements.get("zg-photo-error")!.textContent, /6枚まで/);

  // Remove 7 photos via remove buttons
  while (elements.get("zg-photo-list")!.children.length > 0) {
    const item = elements.get("zg-photo-list")!.children[0]!;
    const removeBtn = item.children.find((c) => c.className === "zg-photo-remove")!;
    await removeBtn.dispatch("click");
  }

  // 2) Over 4MB photo -> blocked before sending any POST
  const oversized = new Uint8Array(GUEST_PHOTO_MAX_BYTES + 1);
  oversized.set(jpegBytes, 0);
  photoInput.files = [{ name: "huge.jpg", type: "image/jpeg", size: oversized.length, bytes: oversized }];
  await photoInput.dispatch("change");
  await new Promise((resolve) => setTimeout(resolve, 30));
  await postForm.dispatch("submit");
  assert.equal(fetchCalls.filter((c) => c.method === "POST").length, 0);
  assert.match(elements.get("zg-photo-error")!.textContent, /4MB以下/);

  // Remove oversized photo
  {
    const item = elements.get("zg-photo-list")!.children[0]!;
    const removeBtn = item.children.find((c) => c.className === "zg-photo-remove")!;
    await removeBtn.dispatch("click");
  }

  // 3) 2 valid photos -> creates observation + uploads 2 photos + refreshes own records list
  photoInput.files = [
    { name: "bird1.jpg", type: "image/jpeg", size: jpegBytes.length, bytes: jpegBytes },
    { name: "bird2.jpg", type: "image/jpeg", size: jpegBytes.length, bytes: jpegBytes },
  ];
  await photoInput.dispatch("change");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await postForm.dispatch("submit");

  const postCalls = fetchCalls.filter((c) => c.method === "POST");
  assert.equal(postCalls.length, 3);
  assert.equal(postCalls[0]?.url, "/api/v1/guest/observations");
  assert.equal(postCalls[0]?.body?.photoCount, 2);
  assert.equal(postCalls[1]?.url, "/api/v1/guest/observations/obs_guest_ui_1/photos");
  assert.equal(postCalls[1]?.body?.mimeType, "image/jpeg");
  assert.equal(postCalls[2]?.url, "/api/v1/guest/observations/obs_guest_ui_1/photos");

  // Records list updated with saved record
  const listEl = elements.get("guest-records-list")!;
  assert.equal(listEl.hidden, false);
  assert.equal(listEl.children.length, 1);
  const renderedRecordText = collectText(listEl.children[0]!);
  assert.match(renderedRecordText, /カワセミ/);
  assert.match(renderedRecordText, /写真2枚/);
  assert.match(renderedRecordText, /自分だけ/);
  assert.match(renderedRecordText, /検査待ち/);
});

test("guest entry page script stops photo attachment on in-app browser terminals before any photo upload", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;
  const pass = await issueGuestPass(db, { destination: { kind: "place", id: "place-sanaru" } });
  const res = await handleGuestEntryPageRoute(
    "place",
    "place-sanaru",
    "ja",
    new Request("https://ikimon.life/ja/guest/place/place-sanaru", {
      headers: {
        cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}`,
        "user-agent": "Mozilla/5.0 Instagram 300.0",
      },
    }),
    env
  );
  const html = await res.text();
  const fetchCalls: Array<{ url: string; method: string }> = [];
  const { elements } = mountGuestScript(html, async (url, init) => {
    fetchCalls.push({ url, method: init?.method ?? "GET" });
    return { ok: true, status: 200, json: async () => ({ ok: true, observations: [] }) };
  });

  await new Promise((resolve) => setTimeout(resolve, 10));
  const photoInput = elements.get("zg-photos")!;
  photoInput.files = [{ name: "a.jpg", type: "image/jpeg", size: 10, bytes: new Uint8Array([0xff, 0xd8, 0xff]) }];
  await photoInput.dispatch("change");
  assert.match(elements.get("zg-photo-error")!.textContent, /別のブラウザで開いてください/);
  assert.equal(elements.get("zg-photo-list")!.children.length, 0);
  assert.equal(fetchCalls.filter((c) => c.url.includes("/photos")).length, 0);
});

