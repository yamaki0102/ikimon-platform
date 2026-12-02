import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import worker, { renderCloudflareRecordHtml } from "./index";
import { recordPageScriptAsset } from "./recordPageScriptAsset";
import { ZUKAN_PREV_LOCATION_SCRIPT, findPrevLocation, handlePrevLocation, renderPrevLocationSlotHtml } from "./zukanPrevLocation";
import { ZUKAN_RECORD_CAPTURE_SCRIPT, recordCaptureCopy, renderRecordEntryStageHtml } from "./zukanRecordEntry";

function fixture(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, exact_lat REAL, exact_lng REAL, public_area_label TEXT, emergency_hidden INTEGER DEFAULT 0);
    CREATE TABLE observation_write_idempotency (client_submission_id TEXT PRIMARY KEY, user_id TEXT, visit_id TEXT, place_id TEXT, last_seen_at TEXT DEFAULT '');
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, superseded_by_place_id TEXT, public_profile_status TEXT DEFAULT 'published');
  `);
  const db = {
    prepare(sql: string) {
      return {
        bind(...v: unknown[]) {
          return { async all<T>() { return { results: sqlite.prepare(sql).all(...(v as never[])) as T[] }; } };
        },
      };
    },
  };
  const obs = (id: string, user: string, at: string, lat: number | null, lng: number | null, placeId?: string, label: string | null = null) => {
    sqlite.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, exact_lat, exact_lng, public_area_label) VALUES (?,?,?,?,?,?)").run(id, user, at, lat, lng, label);
    if (placeId) sqlite.prepare("INSERT INTO observation_write_idempotency (client_submission_id, user_id, visit_id, place_id) VALUES (?,?,?,?)").run(`c-${id}`, user, id, placeId);
  };
  sqlite.prepare("INSERT INTO places (place_id, canonical_name) VALUES ('plc_park', '浜松城公園')").run();
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status) VALUES ('plc_priv', '非公開の庭', 'private')").run();
  return { db, obs };
}

test("no previous located record returns null prev", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-30T01:00:00.000Z", null, null);
  assert.equal(await findPrevLocation(db, "u1"), null);
  const res = await handlePrevLocation("u1", db);
  assert.deepEqual(await res.json(), { ok: true, prev: null });
});

test("skips unlocated latest record and uses latest located one", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-01T01:00:00.000Z", 34.7, 137.7, undefined, "浜松市");
  obs("o2", "u1", "2026-11-30T01:00:00.000Z", null, null);
  const prev = await findPrevLocation(db, "u1");
  assert.equal(prev?.lat, 34.7);
  assert.equal(prev?.name, "浜松市");
  assert.equal(prev?.placeId, null);
  assert.equal(prev?.recordedAt, "2026-11-01T01:00:00.000Z");
  assert.equal(prev?.sameAsPrevCount, 1);
});

test("only own records are returned", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "other", "2026-11-30T01:00:00.000Z", 35, 139);
  assert.equal(await findPrevLocation(db, "u1"), null);
  obs("o2", "u1", "2026-11-01T01:00:00.000Z", 34, 137);
  assert.equal((await findPrevLocation(db, "u1"))?.lat, 34);
});

test("registered place link is inherited; private place falls back to coordinates", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-30T01:00:00.000Z", 34.71, 137.72, "plc_park");
  const prev = await findPrevLocation(db, "u1");
  assert.equal(prev?.placeId, "plc_park");
  assert.equal(prev?.name, "浜松城公園");
  obs("o2", "u2", "2026-11-30T01:00:00.000Z", 34.71, 137.72, "plc_priv");
  const priv = await findPrevLocation(db, "u2");
  assert.equal(priv?.placeId, null);
  assert.equal(priv?.lat, 34.71);
});

test("sameAsPrevCount counts consecutive same-place records", async (t) => {
  const { db, obs } = fixture(t);
  obs("o1", "u1", "2026-11-01T00:00:00.000Z", 34.7000, 137.7000, "plc_park");
  obs("o2", "u1", "2026-11-02T00:00:00.000Z", 34.7001, 137.7001, "plc_park");
  obs("o3", "u1", "2026-11-03T00:00:00.000Z", 34.7000, 137.7000, "plc_park");
  assert.equal((await findPrevLocation(db, "u1"))?.sameAsPrevCount, 3);
  obs("o4", "u1", "2026-11-04T00:00:00.000Z", 35.5, 138.5);
  assert.equal((await findPrevLocation(db, "u1"))?.sameAsPrevCount, 1);
  obs("o5", "u3", "2026-11-01T00:00:00.000Z", 34.7000, 137.7000);
  obs("o6", "u3", "2026-11-02T00:00:00.000Z", 34.7005, 137.7005);
  assert.equal((await findPrevLocation(db, "u3"))?.sameAsPrevCount, 2);
});

test("API requires auth", async () => {
  const res = await worker.fetch(new Request("https://shadow.test/api/v1/record/prev-location"), {} as any);
  assert.equal(res.status, 401);
});

test("slot is hidden by default and card applies only via explicit apply button", () => {
  const html = renderPrevLocationSlotHtml({ surface: "record", latSelector: "#a" });
  assert.match(html, /^<span class="zt-pl"[^>]*\shidden>/);
  assert.match(html, /data-zt-pl-open[^>]*>前回の場所を使う</);
  assert.match(html, /data-zt-pl-card[^>]*hidden/);
  assert.match(html, /data-zt-pl-apply>この場所にする</);
  const s = ZUKAN_PREV_LOCATION_SCRIPT;
  assert.match(s, /いつもの場所を使う/);
  assert.match(s, /d >= 10/);
  const openIdx = s.indexOf('open.addEventListener("click"');
  assert.ok(openIdx > 0);
  const openBody = s.slice(openIdx, s.indexOf('slot.querySelector("[data-zt-pl-apply]")'));
  assert.doesNotMatch(openBody, /zt-prevloc-apply/);
  assert.match(s, /slot\.dispatchEvent\(new CustomEvent\("zt-prevloc-apply"/);
  assert.match(s, /if \(!prev\) return;/);
});

test("record page renders slot next to current-location button and script wires apply to form fields", () => {
  const html = renderCloudflareRecordHtml({ userId: "u1", displayName: "t", banned: false } as any, new URL("https://ikimon.life/ja/record"), "n");
  assert.match(html, /id="record-use-location"[^]*?data-zt-prev-loc="record"/);
  assert.match(html, /\.zt-pl-open\{min-height:44px/);
  assert.match(html, /\.zt-pl-row button\{min-height:44px/);
  const js = recordPageScriptAsset().content.toString("utf8");
  assert.match(js, /zt-prevloc-apply/);
  assert.match(js, /form\.elements\.latitude\.value = String\(prev\.lat\)/);
  assert.match(js, /record-place-id/);
});

test("post-save card applies location and link only after apply event", () => {
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /zt-prevloc-apply/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /\/location"/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /\/api\/v1\/record\/links/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /pl\.hidden = placed/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /場所を設定しました：/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /Location set: /);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /場所を設定できませんでした。記録のページからもう一度お試しください。/);
  assert.match(ZUKAN_RECORD_CAPTURE_SCRIPT, /Could not set the location\. Please try again on the record page\./);
});

test("English slot renders English labels and data attributes with no Japanese text", () => {
  const html = renderPrevLocationSlotHtml({ surface: "record", lang: "en", latSelector: "#a", lngSelector: "#b" });
  assert.match(html, /^<span class="zt-pl"[^>]*\shidden>/);
  assert.match(html, /data-lang="en"/);
  assert.match(html, /data-label-prev="Use previous location"/);
  assert.match(html, /data-label-usual="Use usual location"/);
  assert.match(html, /data-label-time-prefix="Previous record: "/);
  assert.match(html, /data-label-time-unknown="Unknown date\/time"/);
  assert.match(html, /data-label-dist-prefix="About "/);
  assert.match(html, /data-label-dist-suffix=" from your current location"/);
  assert.match(html, /data-label-far-warn="This is more than 10km from your current location\. Please check if this is the right place\."/);
  assert.match(html, /data-label-fallback-name="Previous record location"/);
  assert.match(html, /data-zt-pl-open[^>]*>Use previous location</);
  assert.match(html, /aria-label="Confirm previous location"/);
  assert.match(html, /data-zt-pl-apply>Use this location</);
  assert.match(html, /data-zt-pl-cancel>Cancel</);
  assert.doesNotMatch(html, /[\u3040-\u30ff\u4e00-\u9faf]/);
});

test("English record page renders prev-location slots on both form and post-save card and script has English status copy", () => {
  const html = renderCloudflareRecordHtml({ userId: "u1", displayName: "t", banned: false } as any, new URL("https://zukan.earth/en/record"), "n");
  assert.match(html, /id="record-use-location">Use current location<\/button> <span class="zt-pl" data-zt-prev-loc="record" data-lang="en"/);
  assert.match(html, /data-zt-sv-prevloc hidden><span class="zt-pl" data-zt-prev-loc="saved" data-lang="en"/);
  const stageEn = renderRecordEntryStageHtml({
    lang: "en",
    prefix: "/en",
    copy: recordCaptureCopy("en"),
    engineCopy: { errorTitle: "", errorBody: "", focusUnsupported: "", focusFallbackDevice: "", focusFallbackStandard: "", retry: "", gallery: "", native: "" },
    startMode: "photo",
    voiceButtonHtml: "",
  });
  assert.match(stageEn, /data-zt-prev-loc="saved" data-lang="en"/);
  assert.match(stageEn, /data-zt-pl-open[^>]*>Use previous location</);
  const js = recordPageScriptAsset().content.toString("utf8");
  assert.match(js, /Selected place: /);
  assert.match(js, /No place selected yet\./);
  assert.match(js, /Previous location set: /);
  assert.match(js, /選んだ場所: /);
  assert.match(js, /まだ場所を選んでいません。/);
  assert.match(js, /前回の場所を設定しました：/);
});

function runPrevLocationScriptFixture(options: {
  lang: "ja" | "en";
  prev: { placeId: string | null; name: string; lat: number; lng: number; recordedAt: string; sameAsPrevCount: number } | null;
  curLat?: string;
  curLng?: string;
}) {
  const html = renderPrevLocationSlotHtml({ surface: "record", lang: options.lang, latSelector: "#lat", lngSelector: "#lng" });
  const dataset: Record<string, string> = {};
  for (const m of html.matchAll(/data-([a-z0-9-]+)="([^"]*)"/g)) {
    const rawKey = m[1] ?? "";
    const rawVal = m[2] ?? "";
    const camel = rawKey.replace(/-([a-z0-9])/g, (_s, c: string) => c.toUpperCase());
    dataset[camel] = rawVal.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  const makeEl = (initialText = "", initialHidden = false) => {
    const attrs: Record<string, string> = {};
    const listeners: Record<string, Array<(ev?: any) => any>> = {};
    return {
      textContent: initialText,
      hidden: initialHidden,
      focused: false,
      setAttribute(k: string, v: string) { attrs[k] = v; },
      getAttribute(k: string) { return attrs[k]; },
      addEventListener(type: string, fn: (ev?: any) => any) { (listeners[type] ||= []).push(fn); },
      async click() { for (const fn of listeners.click ?? []) await fn(); },
      focus() { this.focused = true; },
    };
  };
  const open = makeEl(options.lang === "ja" ? "前回の場所を使う" : "Use previous location", false);
  const card = makeEl("", true);
  const nameEl = makeEl("", false);
  const timeEl = makeEl("", false);
  const distEl = makeEl("", true);
  const warnEl = makeEl("", true);
  const apply = makeEl(options.lang === "ja" ? "この場所にする" : "Use this location", false);
  const cancel = makeEl(options.lang === "ja" ? "やめる" : "Cancel", false);
  const dispatched: Array<{ type: string; detail: any }> = [];
  const children: Record<string, any> = {
    "[data-zt-pl-open]": open,
    "[data-zt-pl-card]": card,
    "[data-zt-pl-name]": nameEl,
    "[data-zt-pl-time]": timeEl,
    "[data-zt-pl-dist]": distEl,
    "[data-zt-pl-warn]": warnEl,
    "[data-zt-pl-apply]": apply,
    "[data-zt-pl-cancel]": cancel,
  };
  const slot = {
    dataset,
    hidden: true,
    querySelector(sel: string) { return children[sel] ?? null; },
    dispatchEvent(ev: { type: string; detail: any }) { dispatched.push(ev); },
  };
  const inputs: Record<string, { value: string }> = {
    "#lat": { value: options.curLat ?? "" },
    "#lng": { value: options.curLng ?? "" },
  };
  const sandbox: Record<string, any> = {
    window: {},
    navigator: {},
    CustomEvent: class CustomEvent {
      type: string;
      detail: any;
      constructor(type: string, init?: { detail?: any }) { this.type = type; this.detail = init?.detail; }
    },
    document: {
      querySelectorAll(sel: string) { return sel === "[data-zt-prev-loc]" ? [slot] : []; },
      querySelector(sel: string) { return inputs[sel] ?? null; },
    },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, prev: options.prev }) }),
  };
  sandbox.window = sandbox;
  vm.runInNewContext(ZUKAN_PREV_LOCATION_SCRIPT, sandbox);
  return { slot, open, card, nameEl, timeEl, distEl, warnEl, apply, cancel, dispatched };
}

test("client script runs full English flow: button, card, distance, cancel, apply, usual label, 10km warning, and no-prev hidden", async () => {
  const noPrev = runPrevLocationScriptFixture({ lang: "en", prev: null });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(noPrev.slot.hidden, true);

  const near = runPrevLocationScriptFixture({
    lang: "en",
    prev: { placeId: "plc_park", name: "Hamamatsu Castle Park", lat: 34.711, lng: 137.725, recordedAt: "2026-11-30T05:22:00.000Z", sameAsPrevCount: 1 },
    curLat: "34.715",
    curLng: "137.725",
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(near.slot.hidden, false);
  assert.equal(near.open.textContent, "Use previous location");
  await near.open.click();
  assert.equal(near.card.hidden, false);
  assert.equal(near.open.getAttribute("aria-expanded"), "true");
  assert.equal(near.nameEl.textContent, "Hamamatsu Castle Park");
  assert.match(near.timeEl.textContent, /^Previous record: [A-Z][a-z]{2} \d{1,2}, 2026 \d{2}:\d{2}$/);
  assert.equal(near.distEl.hidden, false);
  assert.match(near.distEl.textContent, /^About \d+m from your current location$/);
  assert.equal(near.warnEl.hidden, true);
  assert.equal(near.dispatched.length, 0);
  await near.cancel.click();
  assert.equal(near.card.hidden, true);
  assert.equal(near.open.focused, true);
  assert.equal(near.dispatched.length, 0);
  await near.open.click();
  await near.apply.click();
  assert.equal(near.card.hidden, true);
  assert.equal(near.dispatched.length, 1);
  assert.equal(near.dispatched[0]?.type, "zt-prevloc-apply");
  assert.equal(near.dispatched[0]?.detail.placeId, "plc_park");

  const farUsual = runPrevLocationScriptFixture({
    lang: "en",
    prev: { placeId: null, name: "前回の記録の場所", lat: 34.711, lng: 137.725, recordedAt: "invalid", sameAsPrevCount: 2 },
    curLat: "35.681",
    curLng: "139.767",
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(farUsual.slot.hidden, false);
  assert.equal(farUsual.open.textContent, "Use usual location");
  await farUsual.open.click();
  assert.equal(farUsual.nameEl.textContent, "Previous record location");
  assert.equal(farUsual.timeEl.textContent, "Previous record: Unknown date/time");
  assert.match(farUsual.distEl.textContent, /^About \d+\.\dkm from your current location$/);
  assert.equal(farUsual.warnEl.hidden, false);
  assert.equal(farUsual.warnEl.textContent, "This is more than 10km from your current location. Please check if this is the right place.");
  await farUsual.apply.click();
  assert.equal(farUsual.dispatched[0]?.detail.name, "Previous record location");
});

test("client script preserves exact Japanese strings for usual label, date, distance, and 10km warning", async () => {
  const ja = runPrevLocationScriptFixture({
    lang: "ja",
    prev: { placeId: "plc_park", name: "浜松城公園", lat: 34.711, lng: 137.725, recordedAt: "2026-11-30T05:22:00.000Z", sameAsPrevCount: 2 },
    curLat: "35.681",
    curLng: "139.767",
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ja.slot.hidden, false);
  assert.equal(ja.open.textContent, "いつもの場所を使う");
  await ja.open.click();
  assert.equal(ja.nameEl.textContent, "浜松城公園");
  assert.match(ja.timeEl.textContent, /^前回の記録：2026年11月30日 \d{2}:\d{2}$/);
  assert.match(ja.distEl.textContent, /^いまの位置から約\d+\.\dkm$/);
  assert.equal(ja.warnEl.hidden, false);
  assert.equal(ja.warnEl.textContent, "いまの位置から10km以上離れています。この場所で合っているか確かめてください。");
});
