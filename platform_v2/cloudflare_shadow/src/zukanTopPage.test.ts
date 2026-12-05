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

test("guest top v2 renders the reviewed structure with development frames, no present-tense integration claims", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, v2Options);
  assert.match(html, /data-zk-guest-top="v2"/);
  assert.match(html, /<style nonce="n1">/);
  assert.match(html, /<img src="\/assets\/brand\/zukan-lockup\.svg"/);
  assert.match(html, /<h1 id="zg2-h1"><span>撮ると、<\/span><span>まちの今が<\/span><span>図鑑になる。<\/span><\/h1>/);
  assert.match(html, /href="\/ja\/register">登録する</);
  assert.equal((html.match(/写真はイメージです/g) ?? []).length, (html.match(/class="zg2-mock-photo"/g) ?? []).length);
  assert.match(html, /登録は開いています/);
  assert.doesNotMatch(html, /ズカン/);
  assert.match(html, /.zg2-cta>a{[^}]*white-space:nowrap/);
  assert.doesNotMatch(html, />はじめる</);
  assert.match(html, /広葉樹の葉の記録、2026年5月25日/);
  assert.match(html, /常盤公園/);
  assert.match(html, /class="zk-place-row"[^]*記録 128件/);

  const frames = html.match(/<div class="zg2-dev">[\s\S]*?<\/div><\/div><\/div>/g) ?? [];
  assert.equal(frames.length, 4);
  for (const frame of frames) assert.equal((frame.match(/<span class="zg2-dev-badge">開発中<\/span>/g) ?? []).length, 1);
  assert.equal((html.match(/<span class="zg2-dev-badge">/g) ?? []).length, 4);
  assert.equal((html.match(/class="zg2-status/g) ?? []).length, 0);
  assert.match(html, /border:2px dashed var\(--dev-line\)/);

  assert.equal((html.match(/<details class="zg2-ex"/g) ?? []).length, 4);
  assert.equal((html.match(/<details class="zg2-ex" open>/g) ?? []).length, 1);
  assert.match(html, /<details class="zg2-ex" open><summary><h3>記録が、活動の成果として使われたことが分かる</);

  assert.match(html, /NOCOSIL/);
  assert.doesNotMatch(html, /ノコシル/);
  assert.doesNotMatch(html, /受け付けます|つながる場所です|につながります|NOCOSILで続きます|段取りはNOCOSILで|ノコシルで/);
  assert.match(html, /NOCOSILとの連携は開発中です。/);
  assert.match(html, /12月14日（月）/);
  assert.match(html, /1月20日（水）/);
  assert.doesNotMatch(html, /12月14日（日）|1月20日（火）/);

  // 「今できること」6件（task_0a7e6d8b）: 1〜3件目はグリッド、4〜6件目は行
  const nowSection = html.slice(html.indexOf('id="zg2-now"'), html.indexOf('id="zg2-future"'));
  for (const heading of ["写真を撮って記録する", "場所の図鑑", "地図で場所を探す", "行事・観察会を探す", "地域の行事と募集を見る", "言葉で探す"]) {
    assert.match(nowSection, new RegExp(heading));
  }
  for (const href of ['href="/ja/record"', 'href="/ja/map"', 'href="/ja/events"', 'href="/ja/regions/jp/shizuoka/hamamatsu"', 'href="/ja/regions/jp/shizuoka/hamamatsu/jobs"', 'href="/ja/search/explore"']) {
    assert.ok(nowSection.includes(href), `now section links ${href}`);
  }
  assert.equal((nowSection.match(/class="zg2-now-item"/g) ?? []).length, 3);
  assert.equal((nowSection.match(/class="zg2-now-row"/g) ?? []).length, 3);
  assert.equal((nowSection.match(/写真は、安全の確認を通ると、まちの図鑑に載ります。自分だけに見えるようにも変えられます。/g) ?? []).length, 1);
  assert.doesNotMatch(nowSection, /ライブラリ|library/);

  assert.equal((html.match(/class="zg2-card"/g) ?? []).length, 3);
  assert.match(html, /お店・団体・学校の方へ/);
  assert.equal((html.match(/href="\/ja\/otayori\?from=%2Fja%2F"/g) ?? []).length, 2);

  assert.doesNotMatch(html, /[¥￥]|円|月額|料金|プラン/);
  assert.doesNotMatch(html, /0件|まだありません|公開中のイベントはありません/);
  assert.doesNotMatch(html, /community\/events/);
  assert.doesNotMatch(html, /Notion|Slack|LINE|Googleマップ|食べログ/);
});

test("guest top v2 images carry dimensions, only the first is eager, and places stay real", () => {
  const html = renderZukanTopPage(emptyEventsBaseData, v2Options);
  const images = [...html.matchAll(/<img [^>]*src="\/assets\/img\/landing\/zukan-guest-v2-[^"]+"[^>]*>/g)].map((m) => m[0]);
  assert.equal(images.length, 5);
  for (const img of images) assert.match(img, /width="\d+" height="\d+"/);
  assert.equal(images.filter((img) => !img.includes('loading="lazy"')).length, 1);
  assert.match(images[0]!, /zukan-guest-v2-record\.webp/);
  assert.match(images[0]!, /fetchpriority="high"/);
  const noPlaces = renderZukanTopPage({ ...emptyEventsBaseData, placesStrip: [] }, v2Options);
  assert.doesNotMatch(noPlaces, /class="zk-place-row"/);
  assert.match(noPlaces, /data-zk-guest-top="v2"/);
});

test("renderZukanTopPage logged-in library shows a more link to older records when a cursor exists", () => {
  const group = { groupKey: "2026-06-01__浜松市", headerLabel: "6月1日・浜松市", placeName: "浜松市", published: false, photos: [{ observationId: "o1", title: "x", observedAt: "2026-06-01T00:00:00Z", photoUrl: "https://example.test/a.webp" }] };
  const withMore = renderZukanTopPage({ ...emptyEventsBaseData, libraryGroups: [group], libraryNextCursor: "abc" } as ZukanTopPageData, { lang: "ja", authenticated: true, cspNonce: "n1" });
  assert.match(withMore, /data-library-more="1"/);
  assert.match(withMore, /href="\/ja\/library\?before=abc"/);
  const atEnd = renderZukanTopPage({ ...emptyEventsBaseData, libraryGroups: [group], libraryNextCursor: null } as ZukanTopPageData, { lang: "ja", authenticated: true, cspNonce: "n1" });
  assert.doesNotMatch(atEnd, /data-library-more="1"/);
});

test("renderZukanTopPage distinguishes fetch failure from 0 records with 読み込めませんでした［もう一度］", async () => {
  const failingEnv = {
    OBS_DB: {
      prepare() {
        return {
          bind() { return this; },
          async all() { throw new Error("D1_TIMEOUT"); },
          async first() { throw new Error("D1_TIMEOUT"); },
          async run() { throw new Error("D1_TIMEOUT"); },
        };
      },
    },
    CORE_DB: {
      prepare() {
        return {
          bind() { return this; },
          async all() { throw new Error("D1_TIMEOUT"); },
          async first() { throw new Error("D1_TIMEOUT"); },
          async run() { throw new Error("D1_TIMEOUT"); },
        };
      },
    },
  } as never;

  const memberFailed = await loadZukanTopPageData(failingEnv, "user-1", "", "ja");
  assert.equal(memberFailed.libraryLoadError, true);
  assert.equal(memberFailed.placesLoadError, true);

  const memberHtml = renderZukanTopPage(memberFailed, { lang: "ja", authenticated: true, displayName: "ゆい", cspNonce: "n1" });
  assert.match(memberHtml, /data-zukan-fetch-error="1"/);
  assert.match(memberHtml, /読み込めませんでした/);
  assert.match(memberHtml, />もう一度</);
  assert.doesNotMatch(memberHtml, /まだ写真がありません|0件/);

  const guestHtml = renderZukanTopPage(memberFailed, { lang: "ja", authenticated: false, cspNonce: "n1" });
  assert.match(guestHtml, /data-zukan-fetch-error="1"/);
  assert.match(guestHtml, /読み込めませんでした/);
  assert.match(guestHtml, />もう一度</);
  assert.doesNotMatch(guestHtml, /0件/);
});

test("guest top v2 renders in English for en/es/pt-br with registration-open wording and no Japanese UI copy", () => {
  const ja = renderZukanTopPage(emptyEventsBaseData, v2Options);
  for (const lang of ["en", "es", "pt-br"] as const) {
    const html = renderZukanTopPage(emptyEventsBaseData, { lang, authenticated: false, cspNonce: "n1", guestTopV2: true });
    assert.match(html, /data-zk-guest-top="v2"/);
    assert.match(html, /Sign up/);
    assert.match(html, /Registration is open/);
    assert.match(html, new RegExp(`href="/${lang}/register"`));
    assert.doesNotMatch(html, /Sign up \(free\)/);
    const main = html.slice(html.indexOf('<div class="zg2"'), html.indexOf('<footer class="zg2-foot-bar">'));
    assert.doesNotMatch(main.replace(/<img[^>]*>/g, "").replace(/<strong>[^<]*<\/strong>/g, ""), /[぀-ヿ一-鿿]/);
    assert.equal((html.match(/<span class="zg2-dev-badge">In development<\/span>/g) ?? []).length, 4);
  }
  assert.match(ja, /登録する/);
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
