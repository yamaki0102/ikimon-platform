import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createHash } from "node:crypto";
import worker from "./index";
import { SESSION_COOKIE_NAME } from "./core/shared";
import type { Env } from "./core/env";
import { loadActivityHomeData, renderActivityHomePage } from "./zukanMyActivityHome";

function db(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
        async run() { sqlite.prepare(query).run(...(values as never[])); return { meta: { changes: 1 } }; },
      };
      return stmt;
    },
  } as unknown as Env["OBS_DB"];
}

function setup(t: test.TestContext, options: { watched?: boolean; ownRecords?: number; todayRecords?: number } = {}) {
  const obs = new DatabaseSync(":memory:");
  const core = new DatabaseSync(":memory:");
  t.after(() => { obs.close(); core.close(); });
  obs.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, observed_at TEXT NOT NULL,
      taxon_label TEXT, note TEXT, public_area_label TEXT, visibility TEXT NOT NULL DEFAULT 'private',
      emergency_hidden INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE readmodel_public_observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, observed_at TEXT, taxon_label TEXT,
      asset_count INTEGER NOT NULL DEFAULT 0, public_area_label TEXT
    );
    CREATE TABLE asset_ledger (
      asset_id TEXT PRIMARY KEY, observation_id TEXT, mime TEXT, processing_state TEXT,
      public_derivative_key TEXT, public_derivative_verified_at TEXT, public_derivative_metadata_json TEXT,
      exif_scrub_state TEXT, public_ready_at TEXT, uploaded_at TEXT
    );
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, field_id TEXT);
    CREATE TABLE places (
      place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT DEFAULT 'published',
      public_summary TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, valid_to TEXT
    );
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
  `);
  core.exec(`
    CREATE TABLE user_area_subscriptions (
      subscription_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, target_type TEXT NOT NULL,
      target_id TEXT NOT NULL, label TEXT, href TEXT, is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
  `);
  obs.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status, public_summary, updated_at, valid_to) VALUES ('pl-renri','連理の木の下で','published','農園とレストランと洋菓子店と認可保育園が、ひとつの敷地に集まった場所です。','" + jstDate(0) + "',NULL)").run();
  obs.prepare("INSERT INTO places (place_id, canonical_name, public_profile_status, public_summary, updated_at, valid_to) VALUES ('pl-ryuyo','竜洋昆虫自然観察公園','published',NULL,'" + jstDate(-1) + "',NULL)").run();
  if (options.watched !== false) {
    core.prepare("INSERT INTO user_area_subscriptions (subscription_id, user_id, target_type, target_id, label, href, is_active) VALUES ('sub-1','u1','place','pl-renri','連理の木の下で','/ja/places/pl-renri',1)").run();
    core.prepare("INSERT INTO user_area_subscriptions (subscription_id, user_id, target_type, target_id, label, href, is_active) VALUES ('sub-off','u1','place','pl-ryuyo','停止中','/ja/places/pl-ryuyo',0)").run();
  }
  const addPublic = (id: string, day: string, placeId: string, owner = "u2", assetCount = 1, withdrawn = false) => {
    obs.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?,?)").run(id, owner, day, "カワセミ", null, "連理の木の下で", "public", 0);
    obs.prepare("INSERT INTO readmodel_public_observations VALUES (?,?,?,?,?,?)").run(id, "cell", day, "カワセミ", assetCount, "連理の木の下で");
    obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run(id, placeId);
    obs.prepare("INSERT INTO asset_ledger VALUES (?,?,?,?,?,?,?,?,?,?)").run(`a-${id}`, id, "image/webp", "uploaded", `derived/${id}.webp`, day, '{"contentType":"image/webp"}', "scrubbed", day, day);
    if (withdrawn) obs.prepare("INSERT INTO observation_data_rights VALUES (?,?)").run(id, "withdrawn");
  };
  const todayCount = options.todayRecords ?? 3;
  for (let i = 1; i <= todayCount; i += 1) addPublic(`today-${i}`, todayAt("09:00:00"), "pl-renri");
  addPublic("yesterday-1", yesterdayAt("09:00:00"), "pl-renri");
  addPublic("withdrawn-1", todayAt("10:00:00"), "pl-renri", "u3", 1, true);
  addPublic("withheld-1", todayAt("11:00:00"), "pl-renri", "u3", -1);
  const ownCount = options.ownRecords ?? 2;
  for (let i = 0; i < ownCount; i += 1) {
    const id = `own-${i + 1}`;
    const day = i === 0 ? todayAt("12:00:00") : yesterdayAt("12:00:00");
    obs.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?,?)").run(id, "u1", day, i === 0 ? "カワセミ" : "アオサギ", null, "連理の木の下で", i === 0 ? "private" : "public", 0);
    obs.prepare("INSERT INTO asset_ledger VALUES (?,?,?,?,?,?,?,?,?,?)").run(`a-${id}`, id, "image/webp", "uploaded", null, null, null, "scrubbed", day, day);
    obs.prepare("INSERT INTO civic_observation_contexts VALUES (?,?)").run(id, "pl-renri");
  }
  obs.prepare("INSERT INTO observations VALUES ('other-own','u2','" + todayAt("12:00:00") + "','他人の記録',NULL,NULL,'public',0)").run();
  return { OBS_DB: db(obs), CORE_DB: db(core), _core: core, _obs: obs } as unknown as Env;
}

function addOwnRow(env: Env, id: string, opts: { visibility?: string; emergencyHidden?: number; withdrawn?: string | null } = {}) {
  const obs = (env as unknown as { _obs: DatabaseSync })._obs;
  obs.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?,?)").run(
    id, "u1", todayAt("13:00:00"), "カワセミ", null, "連理の木の下で",
    opts.visibility ?? "private", opts.emergencyHidden ?? 0
  );
  if (opts.withdrawn) obs.prepare("INSERT INTO observation_data_rights VALUES (?,?)").run(id, opts.withdrawn);
}

// 「今日」に依存する検証を暦日から切り離すため、固定日ではなく実行日（JST）から相対日付を作る
function jstDate(offsetDays: number): string {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${dd}`;
}
const todayAt = (time: string) => `${jstDate(0)}T${time}+09:00`;
const yesterdayAt = (time: string) => `${jstDate(-1)}T${time}+09:00`;

const NOW = new Date(`${jstDate(0)}T03:00:00Z`);

test("logged-in Home shows watched place updates by public date and own recent records only", async (t) => {
  const dbs = setup(t);
  const data = await loadActivityHomeData(dbs, "u1", { now: NOW, lang: "ja" });
  assert.equal(data.state, "normal");
  assert.equal(data.watchedPlaces.length, 1);
  assert.equal(data.watchedPlaces[0]!.todayCount, 3);
  assert.equal(data.watchedPlaces[0]!.label, "連理の木の下で");
  assert.match(data.watchedPlaces[0]!.photoUrl ?? "", /derived\/today-1\.webp/);
  assert.equal(data.recentRecords.length, 2);
  assert.ok(data.recentRecords.every((r) => r.observationId.startsWith("own-")));
  const html = renderActivityHomePage({ data, lang: "ja", displayName: "まっきー" });
  assert.match(html, /<h1>ホーム<\/h1>/);
  assert.match(html, /見守っている場所の動き/);
  assert.match(html, /連理の木の下で/);
  assert.match(html, /今日公開された新しい記録 3件/);
  assert.match(html, /見守っている場所をすべて見る/);
  assert.match(html, /自分の最近の記録/);
  assert.match(html, /すべての記録を見る/);
  assert.match(html, /場所を探す/);
  assert.doesNotMatch(html, /他人の記録/);
  assert.match(html, /href="\/ja\/observations\/own-1"/);
});

test("nowatch and watchzero keep the export links and show the right watch state", async (t) => {
  const none = setup(t, { watched: false });
  const noneData = await loadActivityHomeData({ ...none } as unknown as Env, "u1", { now: NOW, lang: "ja" });
  assert.equal(noneData.state, "nowatch");
  const noneHtml = renderActivityHomePage({ data: noneData, lang: "ja", displayName: "まっきー" });
  assert.match(noneHtml, /<h1>ホーム<\/h1>/);
  assert.match(noneHtml, /見守っている場所はまだありません/);
  for (const text of ["見守っている場所をすべて見る", "すべての記録を見る", "場所を探す"]) assert.ok(noneHtml.includes(text), text);

  const zero = setup(t, { todayRecords: 0 });
  const zeroData = await loadActivityHomeData({ ...zero } as unknown as Env, "u1", { now: NOW, lang: "ja" });
  assert.equal(zeroData.state, "watchzero");
  assert.equal(zeroData.watchedPlaces[0]!.todayCount, 0);
  const zeroHtml = renderActivityHomePage({ data: zeroData, lang: "ja", displayName: "まっきー" });
  assert.match(zeroHtml, /今日公開された新しい記録はありません/);
  for (const text of ["見守っている場所をすべて見る", "すべての記録を見る", "場所を探す"]) assert.ok(zeroHtml.includes(text), text);
});

test("zero-record Home uses the welcome copy including audio and notes and loads nearby places", async (t) => {
  const dbs = setup(t, { ownRecords: 0 });
  const data = await loadActivityHomeData(dbs, "u1", { now: NOW, lang: "ja" });
  assert.equal(data.state, "new");
  assert.equal(data.nearbyPlaces.length, 2);
  const html = renderActivityHomePage({ data, lang: "ja", displayName: "新人" });
  assert.match(html, /<h1>ようこそ<\/h1>/);
  assert.match(html, /写真でも、音声でも、メモでも残せます/);
  assert.match(html, /記録をはじめる/);
  assert.match(html, /近くの場所/);
  assert.match(html, /連理の木の下で/);
  for (const text of ["見守っている場所をすべて見る", "すべての記録を見る", "場所を探す"]) assert.ok(html.includes(text), text);
});


test("private-only own records still count as own records and avoid the welcome state", async (t) => {
  const dbs = setup(t, { ownRecords: 1 });
  const data = await loadActivityHomeData(dbs, "u1", { now: NOW, lang: "ja" });
  assert.equal(data.state, "normal");
  assert.equal(data.recentRecords.length, 1);
  assert.equal(data.recentRecords[0]!.observationId, "own-1");
  assert.equal(data.nearbyPlaces.length, 0);
  const html = renderActivityHomePage({ data, lang: "ja", displayName: "まっきー" });
  assert.match(html, /<h1>ホーム<\/h1>/);
  assert.match(html, /今日公開された新しい記録 3件/);
  assert.match(html, /見守っている場所をすべて見る/);
  assert.match(html, /すべての記録を見る/);
  assert.match(html, /href="\/ja\/observations\/own-1"/);
  assert.doesNotMatch(html, /<h1>ようこそ<\/h1>/);
  assert.doesNotMatch(html, /最初の一歩は/);
  assert.doesNotMatch(html, /data-home-state="new"/);
});

test("withdrawn or emergency-hidden own records do not count toward the zero-record state", async (t) => {
  const withdrawnOnly = setup(t, { ownRecords: 0 });
  addOwnRow(withdrawnOnly, "own-withdrawn", { withdrawn: "withdrawn" });
  addOwnRow(withdrawnOnly, "own-hidden", { emergencyHidden: 1 });
  const data = await loadActivityHomeData(withdrawnOnly, "u1", { now: NOW, lang: "ja" });
  assert.equal(data.state, "new");
  assert.equal(data.recentRecords.length, 0);
  assert.equal(data.nearbyPlaces.length, 2);
  const html = renderActivityHomePage({ data, lang: "ja", displayName: "まっきー" });
  assert.match(html, /<h1>ようこそ<\/h1>/);
  assert.match(html, /最初の一歩は/);
  assert.doesNotMatch(html, /own-withdrawn/);
  assert.doesNotMatch(html, /own-hidden/);
});

test("withdrawn records are excluded from recent own records while active rights and visible private records remain", async (t) => {
  const dbs = setup(t, { ownRecords: 1 });
  addOwnRow(dbs, "own-withdrawn", { withdrawn: "withdrawn" });
  addOwnRow(dbs, "own-active-rights", { visibility: "private", withdrawn: "active" });
  const data = await loadActivityHomeData(dbs, "u1", { now: NOW, lang: "ja" });
  assert.equal(data.state, "normal");
  assert.deepEqual(data.recentRecords.map((r) => r.observationId), ["own-active-rights", "own-1"]);
  const html = renderActivityHomePage({ data, lang: "ja", displayName: "まっきー" });
  assert.doesNotMatch(html, /own-withdrawn/);
  assert.match(html, /href="\/ja\/observations\/own-active-rights"/);
  assert.match(html, /href="\/ja\/observations\/own-1"/);
});

test("logged-in root route renders the activity Home with watched updates", async (t) => {
  const env = setup(t);
  const token = "activity-home-session";
  (env as unknown as { _core: DatabaseSync })._core.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,NULL)").run(
    createHash("sha256").update(token).digest("hex"), "u1", "まっきー", "member", null, 0, "2099-01-01T00:00:00.000Z"
  );
  const sessionEnv = { ...env, ENVIRONMENT: "production" } as unknown as Env;
  const res = await worker.fetch(
    new Request("https://zukan.earth/ja/", { headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` } }),
    sessionEnv
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-ikimon-cloudflare-native"), "zukan-activity-home");
  const html = await res.text();
  assert.match(html, /<h1>ホーム<\/h1>/);
  assert.match(html, /今日公開された新しい記録 3件/);
  assert.match(html, /自分の最近の記録/);
});
