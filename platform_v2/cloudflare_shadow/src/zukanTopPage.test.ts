import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { loadUserLibraryData, loadZukanTopPageData, renderZukanTopPage, type ZukanTopPageData } from "./zukanTopPage";

const emptyEventsBaseData: ZukanTopPageData = {
  heroPhotos: [
    {
      observationId: "obs_1",
      photoUrl: "https://zukan.earth/derived/hero1.webp",
      placeName: "常盤公園",
      placeHref: "/ja/places/plc_1",
      dateLabel: "11月22日"
    }
  ],
  eventSectionHeading: "最近の記録",
  eventFallbackTier: "recent_records",
  upcomingEvents: [],
  pastEventCards: [],
  recentPublicRecords: [
    {
      observationId: "obs_2",
      title: "カワセミ",
      photoUrl: "https://zukan.earth/derived/rec2.webp",
      dateLabel: "11月21日",
      href: "/ja/observations/obs_2"
    }
  ],
  placesStrip: [
    {
      placeId: "plc_1",
      name: "常盤公園",
      photoUrl: null,
      href: "/ja/places/plc_1",
      recordCount: 128
    }
  ],
  libraryGroups: [],
  frontJobs: null,
  oneYearPair: null
};

test("renderZukanTopPage logged-out renders owner hero photos, waitlist CTA, and zero-events fallback without empty-state text", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, {
    lang: "ja",
    authenticated: false,
    cspNonce: "n1"
  });
  assert.match(html, /撮ると、まちの今が図鑑になる。/);
  assert.match(html, /新規登録（無料）/);
  assert.match(html, /写真は、安全の確認を通ると、まちの図鑑に載ります/);
  assert.match(html, /公開されている場所の図鑑/);
  assert.match(html, /記録 128件/);
  assert.match(html, /近くのイベントを見る/);
  assert.match(html, /data-zk-hero="designed"/);
  assert.doesNotMatch(html, /<section class="zk-hero[^>]*>s*<img/);
  assert.match(html, /zk-place-ph/);
  assert.doesNotMatch(html, /0件|まだありません/);
});

test("renderZukanTopPage logged-out shell has no sidebar and logged-in shell puts sidebar as direct first child", () => {
  const loggedOut = renderZukanTopPage(emptyEventsBaseData, { lang: "ja", authenticated: false, cspNonce: "n1" });
  assert.match(loggedOut, /<div class="zt-shell zt-landing">/);
  assert.doesNotMatch(loggedOut, /class="zt-sidebar"/);
  const loggedIn = renderZukanTopPage(emptyEventsBaseData, { lang: "ja", authenticated: true, cspNonce: "n1" });
  assert.match(loggedIn, /<div class="zt-shell">\s*<aside class="zt-sidebar"/);
});

test("ZUKAN shell CSS applies grid only when a sidebar is a direct child", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, { lang: "ja", authenticated: false, cspNonce: "n1" });
  assert.ok(html.includes(".zt-shell:has(>.zt-sidebar){display:grid"));
  assert.doesNotMatch(html, /\.zt-shell\{[^}]*display:grid/);
});

test("renderZukanTopPage logged-in renders library groups with 圖鑑に載せる / 図鑑に掲載中 and empty-library fallback", () => {
  const withLibrary = renderZukanTopPage(
    {
      ...emptyEventsBaseData,
      oneYearPair: {
        kind: "year_ago",
        placeName: "常盤公園",
        photos: [
          { observationId: "obs_old", photoUrl: "https://zukan.earth/derived/old.webp", monthLabel: "2025年11月", href: "/ja/observations/obs_old" },
          { observationId: "obs_new", photoUrl: "https://zukan.earth/derived/new.webp", monthLabel: "2026年11月", href: "/ja/observations/obs_new" }
        ]
      },
      libraryGroups: [
        {
          groupKey: "2026-11-22__みなと通り 朝市",
          headerLabel: "11月22日（土）・みなと通り 朝市",
          placeName: "みなと通り 朝市",
          published: false,
          photos: [{ observationId: "obs_new", photoUrl: "https://zukan.earth/derived/new.webp", title: "ヤツデ", observedAt: "2026-11-22T09:00:00Z" }]
        }
      ]
    },
    { lang: "ja", authenticated: true, displayName: "ゆい", cspNonce: "n1" }
  );
  assert.match(withLibrary, /1年前のこの場所/);
  assert.match(withLibrary, /11月22日（土）/);
  assert.match(withLibrary, /みなと通り 朝市/);
  assert.match(withLibrary, /自分のみ/);
  assert.match(withLibrary, /図鑑に載せる/);

  const emptyLibrary = renderZukanTopPage(emptyEventsBaseData, {
    lang: "ja",
    authenticated: true,
    displayName: "新人",
    cspNonce: "n1"
  });
  assert.match(emptyLibrary, /まだ写真がありません/);
  assert.match(emptyLibrary, /記録すると、こうなります/);
  assert.match(emptyLibrary, /zt-bottom-nav/);
  assert.doesNotMatch(emptyLibrary, /0件/);
});

const v2Options = { lang: "ja" as const, authenticated: false, cspNonce: "n1", guestTopV2: true };

test("guest top v2 off or not applicable renders exactly the current page", () => {
  const current = renderZukanTopPage(emptyEventsBaseData, { lang: "ja", authenticated: false, cspNonce: "n1" });
  assert.equal(renderZukanTopPage(emptyEventsBaseData, { ...v2Options, guestTopV2: false }), current);
  assert.doesNotMatch(current, /data-zk-guest-top|zg2-/);
  const en = renderZukanTopPage(emptyEventsBaseData, { lang: "en", authenticated: false, cspNonce: "n1" });
  assert.equal(renderZukanTopPage(emptyEventsBaseData, { lang: "en", authenticated: false, cspNonce: "n1", guestTopV2: false }), en);
  const member = renderZukanTopPage(emptyEventsBaseData, { lang: "ja", authenticated: true, cspNonce: "n1" });
  assert.equal(renderZukanTopPage(emptyEventsBaseData, { ...v2Options, authenticated: true }), member);
});

test("guest top v2 renders the front page: masthead, hero from real records, filled slots only", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, v2Options);
  assert.match(html, /data-zk-front-page="v1"/);
  assert.match(html, /<style nonce="n1">/);
  assert.match(html, /<img src="\/assets\/brand\/zukan-symbol-v2\.svg"/);
  assert.match(html, /浜松市版/);
  assert.match(html, /\d{4}年\d{1,2}月\d{1,2}日（.）/);
  assert.match(html, /<h1>カワセミ<\/h1>/);
  assert.match(html, /あそんだ/);
  assert.match(html, /常盤公園/);
  assert.match(html, /町のきほん/);
  assert.match(html, /浜松の町のきほん/);
  assert.match(html, /href="\/ja\/register">新規登録（無料）</);
  assert.doesNotMatch(html, /ズカン/);
  assert.doesNotMatch(html, /zg2-|data-zk-guest-top/);
  assert.doesNotMatch(html, /天気|晴れ|曇り|雨/);
  assert.doesNotMatch(html, /[¥￥]|月額|料金|プラン/);
  assert.doesNotMatch(html, /見かけた|なつかしい|たべた/);
});

test("front page images carry dimensions and only the hero is eager", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, v2Options);
  const images = [...html.matchAll(/<img [^>]*src="https:\/\/zukan\.earth\/derived\/[^"]+"[^>]*>/g)].map((m) => m[0]);
  assert.equal(images.length, 2);
  for (const img of images) assert.match(img, /width="\d+" height="\d+"/);
  assert.equal(images.filter((img) => !img.includes('loading="lazy"')).length, 1);
  assert.match(images[0]!, /rec2\.webp/);
  assert.match(images[0]!, /fetchpriority="high"/);
  const noPlaces = renderZukanTopPage({ ...emptyEventsBaseData, placesStrip: [] }, v2Options);
  assert.match(noPlaces, /data-zk-front-page="v1"/);
});

test("front page renders in English for en/es/pt-br with no Japanese UI copy", () => {
  const ja = renderZukanTopPage(emptyEventsBaseData, v2Options);
  for (const lang of ["en", "es", "pt-br"] as const) {
    const html = renderZukanTopPage(emptyEventsBaseData, { lang, authenticated: false, cspNonce: "n1", guestTopV2: true });
    assert.match(html, /data-zk-front-page="v1"/);
    assert.match(html, /Hamamatsu edition/);
    assert.match(html, /Town basics/);
    assert.match(html, /Sign up \(free\)/);
    assert.match(html, new RegExp(`href="/${lang}/register"`));
    const main = html.slice(html.indexOf('<div class="zfp"'), html.indexOf('<section class="zfp-join">'));
    const uiOnly = main
      .replace(/<img[^>]*>/g, "")
      .replace(/<h1>[^<]*<\/h1>/g, "")
      .replace(/<span class="zfp-card-cap">[^<]*<\/span>/g, "")
      .replace(/<span class="zfp-today-head">[^<]*<\/span>/g, "")
      .replace(/<span class="zfp-today-date">[^<]*<\/span>/g, "")
      .replace(/<p class="zfp-hero-lead">[^<]*<\/p>/g, "")
      .replace(/<p class="zfp-hero-meta">[^<]*<\/p>/g, "");
    assert.doesNotMatch(uiOnly, /[぀-ヿ一-鿿]/);
  }
  assert.match(ja, /浜松市版/);
});

test("loadUserLibraryData attaches the day's event at the group's place, skipping synthetic titles", async (t) => {
  const obs = new DatabaseSync(":memory:");
  const core = new DatabaseSync(":memory:");
  t.after(() => {
    obs.close();
    core.close();
  });
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, note TEXT, public_area_label TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0, exact_lat REAL, exact_lng REAL);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_area_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, public_profile_status TEXT NOT NULL);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT NOT NULL);
    CREATE TABLE observation_event_sessions (session_id TEXT PRIMARY KEY, field_id TEXT, title TEXT, started_at TEXT);
  `);
  obs.prepare("INSERT INTO places VALUES (?,?,?)").run("plc_north", "中央公園", "published");
  obs.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_area_label, visibility) VALUES (?,?,?,?,?,?)")
    .run("o-ev", "u1", "2026-11-20T09:00:00Z", "カワセミ", "中央公園", "public");
  obs.prepare("INSERT INTO asset_ledger VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run("a-o-ev", "o-ev", "image/jpeg", "uploaded", "derived/o-ev/display.webp", "2026-11-20T09:00:00Z", "{}", "scrubbed", "2026-11-20T09:00:00Z", "2026-11-20T09:00:00Z");
  obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run("o-ev", "plc_north");
  const insEv = obs.prepare("INSERT INTO observation_event_sessions VALUES (?,?,?,?)");
  insEv.run("ev-synth", "plc_north", "テスト観察会", "2026-11-19T16:00:00Z");
  insEv.run("ev-real", "plc_north", "自然観察会", "2026-11-20T00:30:00Z");
  insEv.run("ev-other-day", "plc_north", "別日の会", "2026-11-21T00:30:00Z");

  const d1 = (sqlite: DatabaseSync) => ({
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async run() { sqlite.prepare(query).run(...(values as never[])); return { success: true }; },
      };
      return stmt;
    },
  });
  const env = { OBS_DB: d1(obs), CORE_DB: d1(core) } as unknown as Env;

  const data = await loadUserLibraryData(env, "u1");
  const group = data.groups.find((g) => g.placeId === "plc_north");
  assert.ok(group);
  assert.equal(group.eventTitle, "自然観察会");
  assert.equal(group.eventStartedAt, "2026-11-20T00:30:00Z");
});

test("loadUserLibraryData keys year-ago comparison by placeId instead of placeName and isolates unplaced groupKeys per user", async (t) => {
  const obs = new DatabaseSync(":memory:");
  const core = new DatabaseSync(":memory:");
  t.after(() => {
    obs.close();
    core.close();
  });
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL, taxon_label TEXT, note TEXT, public_area_label TEXT, visibility TEXT, emergency_hidden INTEGER DEFAULT 0, exact_lat REAL, exact_lng REAL);
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_area_label TEXT, asset_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT, public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT, exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT NOT NULL, public_profile_status TEXT NOT NULL);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT NOT NULL);
  `);
  obs.prepare("INSERT INTO places VALUES (?,?,?)").run("plc_north", "中央公園", "published");
  obs.prepare("INSERT INTO places VALUES (?,?,?)").run("plc_south", "中央公園", "published");

  const insObs = obs.prepare("INSERT INTO observations (observation_id, owner_user_id, observed_at, taxon_label, public_area_label, visibility) VALUES (?,?,?,?,?,?)");
  const insAsset = obs.prepare("INSERT INTO asset_ledger VALUES (?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, uid: string, at: string, area: string | null, placeId?: string) => {
    insObs.run(id, uid, at, "カワセミ", area, "public");
    insAsset.run(`a-${id}`, id, "image/jpeg", "uploaded", `derived/${id}/display.webp`, at, "{}", "scrubbed", at, at);
    if (placeId) obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run(id, placeId);
  };

  add("o-north-2025", "u1", "2025-11-20T09:00:00Z", "浜松市北区", "plc_north");
  add("o-north-2026", "u1", "2026-11-20T09:00:00Z", "中央公園エリア", "plc_north");
  add("o-south-2026", "u1", "2026-11-21T09:00:00Z", "中央公園", "plc_south");
  add("o-noloc-2025", "u1", "2025-11-22T09:00:00Z", null);
  add("o-noloc-2026", "u1", "2026-11-22T09:00:00Z", null);
  add("o-u2-noloc", "u2", "2026-11-22T09:00:00Z", null);

  const d1 = (sqlite: DatabaseSync) => ({
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async run() { sqlite.prepare(query).run(...(values as never[])); return { success: true }; },
      };
      return stmt;
    },
  });
  const env = { OBS_DB: d1(obs), CORE_DB: d1(core) } as unknown as Env;

  const u1 = await loadUserLibraryData(env, "u1");
  assert.equal(u1.yearPairs.length, 1);
  assert.equal(u1.yearPairs[0]!.placeId, "plc_north");
  assert.deepEqual(
    u1.yearPairs[0]!.photos.map((p) => p.observationId),
    ["o-north-2025", "o-north-2026"],
  );

  const u2 = await loadUserLibraryData(env, "u2");
  const u1NoLocGroup = u1.groups.find((g) => g.photos.some((p) => p.observationId === "o-noloc-2026"))!;
  const u2NoLocGroup = u2.groups.find((g) => g.photos.some((p) => p.observationId === "o-u2-noloc"))!;
  assert.notEqual(u1NoLocGroup.groupKey, u2NoLocGroup.groupKey);
  assert.doesNotMatch(u1NoLocGroup.groupKey, /身近な場所/);
  assert.match(u1NoLocGroup.groupKey, /^2026-11-22__u_[0-9a-f]{16}__o_o-noloc-2026$/);
});
