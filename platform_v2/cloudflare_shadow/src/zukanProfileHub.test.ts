import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createHash } from "node:crypto";
import type { Env } from "./core/env";
import { findPendingPlaceAction, handlePlaceConfirmRequest, loadPlaceConfirmationData, loadProfileHubData, renderNotificationDetail, renderNotificationsList, renderPlaceConfirmPage, renderProfileHub, renderProfileSettingsHub, renderWithdrawDonePage, renderWithdrawPage } from "./zukanProfileHub";

function sqliteDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

test("profile hub (I1) shows stats, record mosaic and the four menu rows in the shared shell", async (t) => {
  const obs = new DatabaseSync(":memory:");
  const core = new DatabaseSync(":memory:");
  t.after(() => { obs.close(); core.close(); });
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT, visibility TEXT, public_area_label TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, exif_scrub_state TEXT);
    CREATE TABLE observation_event_participants (participant_id TEXT, session_id TEXT, user_id TEXT);
    CREATE TABLE user_account_settings (user_id TEXT, bio TEXT, display_name TEXT);
    INSERT INTO observations VALUES ('o1','u1','2026-11-15T01:00:00Z','カワセミ','private','東川の河川敷'),('o2','u1','2026-11-24T01:00:00Z','クスノキ','public',NULL),('x','u2','2026-11-24T01:00:00Z','他人','public',NULL),('o3','u1','2026-11-10T01:00:00Z','ツバメ','public',NULL),('o4','u1','2026-11-09T01:00:00Z','ハクセキレイ','private',NULL);
    INSERT INTO asset_ledger VALUES ('a1','o1','scrubbed'),('a2','o2','scrubbed');
    INSERT INTO observation_event_participants VALUES ('p1','s1','u1'),('p2','s1','u1'),('p3','s2','u1');
    INSERT INTO user_account_settings VALUES ('u1','浜松の里山と川辺を記録しています。','');
  `);
  core.exec(`
    CREATE TABLE user_saved_items (user_id TEXT, object_id TEXT, object_kind TEXT, state TEXT);
    CREATE TABLE alert_deliveries (delivery_id TEXT, user_id TEXT, acknowledged_at TEXT);
    CREATE TABLE user_profiles (user_id TEXT, profile_bio TEXT);
    INSERT INTO user_saved_items VALUES ('u1','p1','place','saved'),('u1','p2','place','saved'),('u1','e1','event','saved');
    INSERT INTO alert_deliveries VALUES ('d1','u1',NULL),('d2','u1','2026-11-24');
  `);
  const data = await loadProfileHubData({ OBS_DB: sqliteDb(obs), CORE_DB: sqliteDb(core) }, { userId: "u1", displayName: "はまっこ" });
  assert.deepEqual([data.recordCount, data.savedPlaceCount, data.joinedEventCount, data.unreadCount], [4, 2, 2, 1]);
  assert.deepEqual([data.speciesCount, data.placeCount], [4, 1]);
  assert.equal(data.topPlaces?.[0]?.name, "東川の河川敷");
  assert.equal(data.topPlaces?.[0]?.count, 1);
  assert.equal(data.monthlyCounts?.length, 6);
  assert.equal(data.monthlyCounts?.at(-1)?.count, 4);
  const html = renderProfileHub("ja", data);
  for (const text of ["わたしの記録", "数字は、これまでの累計です。", "非公開の記録も、自分の統計には含まれます", "AIの候補や、まだ確認されていないものは含みません", "月ごとの記録", "よく記録する場所", "累計 1件", "最近の記録", "すべての記録を見る", "自分の公開プロフィールを見る"]) assert.ok(html.includes(text), text);
  assert.match(html, /data-testid="self-control-hub"/);
  assert.match(html, /data-stat-records="4"/);
  assert.match(html, /data-stat-species="4"/);
  assert.match(html, /data-stat-places="1"/);
  assert.match(html, /zt-bottom-nav/);
  assert.match(html, /href="\/ja\/profile\/notifications"/);
  assert.match(html, /href="\/ja\/profile\/settings"/);
  assert.match(html, /href="\/ja\/u\/u1"/);
  assert.doesNotMatch(html, /他人/);
  assert.doesNotMatch(html, /順位|レベル|ポイント|バッジ/);
  assert.equal(html.split("/thumb/400/a1").length - 1, 2, "a1 shown in the place row and the recent record");
  assert.equal(html.split("/thumb/400/a2").length - 1, 1, "a2 shown once");
});

test("notifications list (I6) and detail (I7)", () => {
  const a = { deliveryId: "d1", occurrenceId: "o1", triggerKind: "record_feedback_ready", createdAt: "2026-11-24T09:20:00Z", acknowledgedAt: null, payload: { title: "「カワセミ」にコメントがつきました", body: "杭の上のカワセミ、私も見ました。" } };
  const list = renderNotificationsList("ja", "はまっこ", [a, { ...a, deliveryId: "d2", acknowledgedAt: "x", payload: {} }], false, { checkedAt: "2026-12-19T06:00:00Z" });
  assert.match(list, /「カワセミ」にコメントがつきました/);
  assert.match(list, /2026\.11\.24/);
  assert.match(list, /data-delivery-id="d1"/);
  assert.match(list, /data-delivery-id="d2"/);
  const detail = renderNotificationDetail("ja", "はまっこ", a, { id: "o1", title: "カワセミ", observedAt: "2026-11-15T01:00:00Z", area: "東川の河川敷", assetId: "a1" });
  assert.match(detail, /杭の上のカワセミ/);
  assert.match(detail, /記録を見る/);
  assert.match(detail, /11月15日 ・ 東川の河川敷/);
  assert.match(renderNotificationsList("ja", "x", []), /新しいお知らせはありません/);
});

test("notice states keep one panel, honest empty/error states, dates not before the record, and photo fallbacks", () => {
  const checkedAt = "2026-12-19T06:00:00Z";
  const pending = { recordId: "r1", observedAt: "2026-12-19T00:00:00Z", dateLabel: "2026.12.19", href: "/ja/profile/notifications/confirm/r1" };
  const zero = renderNotificationsList("ja", "はまっこ", [], false, { checkedAt, pending: null });
  assert.equal((zero.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(zero, /data-state-panel="notice-zero"/);
  assert.match(zero, /対応が要るものはありません。/);
  assert.match(zero, /新しいお知らせはありません。/);
  assert.match(zero, /最終確認：2026\.12\.19 15:00/);
  assert.match(zero, /アカウントの確認・変更へ/);
  assert.match(zero, /href="\/ja\/profile\/settings"/);
  assert.match(zero, /ここまで/);

  const withPhoto = {
    deliveryId: "d-photo", occurrenceId: "occ:visit-1:0", triggerKind: "area_watch", createdAt: "2026-12-17T00:00:00Z", acknowledgedAt: null,
    payload: { areaLabel: "連理の木の下で", observedAt: "2026-12-19T00:00:00Z", photoUrl: "https://zukan.earth/media/guide/gphoto_29_tree_tunnel_entrance_s2?w=800" }
  };
  const noPhoto = {
    deliveryId: "d-none", occurrenceId: "occ:visit-2:0", triggerKind: "subject_proposal", createdAt: "2026-12-19T00:00:00Z", acknowledgedAt: null, payload: {}
  };
  const info = renderNotificationsList("ja", "はまっこ", [withPhoto, noPhoto], false, { checkedAt, pending });
  assert.equal((info.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(info, /data-state-panel="notice"/);
  assert.match(info, /場所がまだ決まっていない記録があります（確認が要ります）/);
  assert.match(info, /2026\.12\.19・押すと確認の画面へ進みます/);
  assert.match(info, /要対応/);
  assert.match(info, /data-pending-place="r1"/);
  assert.match(info, /写真なし/);
  assert.match(info, /見守っている場所「連理の木の下で」に新しい記録が届きました/);
  assert.match(info, /src="https:\/\/zukan\.earth\/media\/guide\/gphoto_29_tree_tunnel_entrance_s2\?w=800"/);
  assert.match(info, /あなたの記録に、名前の候補がつきました/);
  assert.doesNotMatch(info, /2026\.12\.17/, "notification date must not precede the record date");
  assert.match(info, /2026\.12\.19/);
  assert.equal((info.match(/>写真なし</g) ?? []).length, 2);
  assert.match(info, /最終確認：2026\.12\.19 15:00/);

  const manyAlerts = Array.from({ length: 6 }, (_, i) => ({
    deliveryId: `d-${i}`, occurrenceId: `occ:v-${i}:0`, triggerKind: "area_watch", createdAt: "2026-12-19T00:00:00Z", acknowledgedAt: null,
    payload: { areaLabel: i === 2 ? "佐鳴湖公園" : "連理の木の下で", observedAt: "2026-12-19T00:00:00Z" }
  }));
  const many = renderNotificationsList("ja", "はまっこ", manyAlerts, false, { checkedAt, pending });
  assert.equal((many.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(many, /data-state-panel="notice-many"/);
  assert.match(many, /お知らせは、直近30日分までを表示します。/);
  assert.match(many, /見守っている場所「佐鳴湖公園」に新しい記録が届きました/);

  const error = renderNotificationsList("ja", "はまっこ", [], false, { loadError: true, checkedAt });
  assert.equal((error.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(error, /data-state-panel="notice-error"/);
  assert.match(error, /お知らせを読み込めませんでした。通信の状態を確認して、もう一度お試しください。/);
  assert.match(error, /もう一度読み込む/);
  assert.match(error, /href="\/ja\/profile\/notifications"/);
  assert.doesNotMatch(error, /最終確認/);
});

test("account screen applies the confirmed rows, masks the email, keeps one privacy explanation and links to notices and withdrawal", () => {
  const html = renderProfileSettingsHub("ja", { displayName: "まっきー", email: "yamaki@gmail.com", recordCount: 38, publicRecordCount: 4, flash: null, userId: "u-1", isPublic: true, defaultRecordVisibility: "public" });
  assert.equal((html.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(html, /data-state-panel="account"/);
  assert.match(html, /お知らせ・アカウント/);
  for (const text of ["アカウント", "フィールドネーム", "まっきー", "公開プロフィール", "記録の既定", "メールアドレス", "お知らせの受け取り", "このページで受け取る", "退会すると、ログインできなくなります。公開した記録の扱いは、退会の画面で選べます。", "退会の手続きへ", "お知らせへ戻る", "ここまで"]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /y•••@gmail\.com/);
  assert.doesNotMatch(html, /yamaki@gmail\.com/);
  assert.equal((html.match(/公開されません/g) ?? []).length, 1);
  assert.match(html, /公開されません（連絡はZUKAN経由で届きます）/);
  assert.match(html, /href="\/ja\/profile\/settings\/edit"/);
  assert.match(html, /href="\/ja\/u\/u-1"/);
  assert.match(html, /href="\/ja\/profile\/settings\/notifications"/);
  assert.match(html, /href="\/ja\/profile\/settings\/withdraw"/);
  assert.match(html, /href="\/ja\/profile\/notifications"/);
  assert.match(html, /報告・リクエスト/);
  assert.match(html, /ログアウト/);
  assert.match(html, /action="\/api\/v1\/profile\/language"/);
  assert.doesNotMatch(html, /action="\/api\/v1\/account\/withdraw"/);
});

test("withdraw screen is a radiogroup that cannot submit until a choice is made and done hides shell chrome", () => {
  const html = renderWithdrawPage("ja", { displayName: "まっきー" });
  assert.equal((html.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(html, /data-state-panel="withdraw"/);
  assert.match(html, /role="radiogroup" aria-label="公開した記録の扱い"/);
  assert.match(html, /role="radio" aria-checked="false"[^>]*>記録は残す（名前は出さない形で）</);
  assert.match(html, /role="radio" aria-checked="false"[^>]*>記録も消す</);
  assert.match(html, /data-wd-choice="keep"/);
  assert.match(html, /data-wd-choice="erase"/);
  assert.match(html, /id="wd-hint"[^>]*>上のどちらかを選ぶと、退会できるようになります</);
  assert.match(html, /id="wd-submit"[^>]*aria-disabled="true"/);
  assert.match(html, /id="wd-submit"[^>]*tabindex="-1"/);
  assert.match(html, /name="recordHandling" value=""/);
  assert.match(html, /action="\/api\/v1\/account\/withdraw"/);
  assert.match(html, /「記録は残す」を選ぶと：記録と写真は残り、あなたの名前は出ない形になります。あなたはログインできなくなります。/);
  assert.match(html, /「記録も消す」を選ぶと：記録も写真も消えます。元には戻せません。/);
  assert.match(html, /やめておく（アカウントに戻る）/);
  assert.match(html, /setAttribute\("aria-checked"/);
  assert.match(html, /removeAttribute\("aria-disabled"\)/);
  assert.match(html, /記録も消して退会する/);
  assert.match(html, /記録を残して退会する/);

  const keepDone = renderWithdrawDonePage("ja", "keep");
  assert.match(keepDone, /data-state-panel="withdraw-done"/);
  assert.match(keepDone, /退会しました/);
  assert.match(keepDone, /退会の手続きが終わりました。ログインはできなくなっています。/);
  assert.match(keepDone, /公開した記録は、名前を出さない形で残しました。/);
  assert.doesNotMatch(keepDone, /すべて消しました/);
  assert.doesNotMatch(keepDone, /zt-shell|zt-bottom-nav|zt-sidebar|app-head|お知らせ・アカウント/);
  assert.match(keepDone, /地域のトップへ戻る/);

  const eraseDone = renderWithdrawDonePage("ja", "erase");
  assert.match(eraseDone, /公開した記録は、すべて消しました。/);
  assert.doesNotMatch(eraseDone, /名前を出さない形で残しました/);
  assert.doesNotMatch(eraseDone, /zt-shell|zt-bottom-nav|zt-sidebar|app-head|お知らせ・アカウント/);
});

test("place confirmation shows the same pending record without a photo and never preselects a candidate", async (t) => {
  const obs = new DatabaseSync(":memory:");
  t.after(() => obs.close());
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT, note TEXT, visibility TEXT, public_area_label TEXT, emergency_hidden INTEGER);
    CREATE TABLE civic_observation_contexts (context_id TEXT PRIMARY KEY, visit_id TEXT UNIQUE, occurrence_id TEXT, field_id TEXT, source_payload_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT);
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT, superseded_by_place_id TEXT);
    CREATE TABLE record_place_memberships (membership_id TEXT PRIMARY KEY, record_id TEXT, place_id TEXT, membership_state TEXT, is_primary INTEGER, removed_at TEXT, derivation_source TEXT, derivation_details_json TEXT, public_precision TEXT, reviewed_state TEXT, calculation_version TEXT, updated_at TEXT);
    CREATE TABLE record_title_index (observation_id TEXT PRIMARY KEY, custom_title TEXT, signboard_title TEXT);
    INSERT INTO observations VALUES ('r1', 'u1', '2026-12-19T01:00:00Z', NULL, NULL, 'public', NULL, 0);
    INSERT INTO record_title_index VALUES ('r1', '川面に映る雲の記録', NULL);
    INSERT INTO places VALUES ('p1', '連理の木の下で', 'published', NULL), ('p2', '都田川', 'published', NULL);
  `);
  const env = { OBS_DB: sqliteDb(obs) } as unknown as Env;
  const pending = await findPendingPlaceAction(env, "/ja", "u1");
  assert.ok(pending);
  assert.equal(pending!.recordId, "r1");
  assert.equal(pending!.dateLabel, "2026.12.19");
  assert.match(pending!.href, /\/ja\/profile\/notifications\/confirm\/r1$/);
  const confirm = await loadPlaceConfirmationData(env, "/ja", "u1", pending!.recordId);
  assert.ok(confirm);
  assert.equal(confirm!.title, "川面に映る雲の記録");
  assert.equal(confirm!.dateLabel, pending!.dateLabel);
  assert.deepEqual(confirm!.candidates.map((c) => c.name), ["連理の木の下で", "都田川"]);
  const html = renderPlaceConfirmPage("ja", confirm!);
  assert.equal((html.match(/data-state-panel=/g) ?? []).length, 1);
  assert.match(html, /data-state-panel="confirm"/);
  assert.match(html, /記録の場所の確認/);
  assert.match(html, /川面に映る雲の記録/);
  assert.match(html, /2026\.12\.19・場所は未定/);
  assert.match(html, /写真なし/);
  assert.doesNotMatch(html, /<img[^>]*川面/);
  assert.match(html, /data-place-id="p1"[^>]*aria-pressed="false"/);
  assert.match(html, /data-place-id="p2"[^>]*aria-pressed="false"/);
  assert.match(html, /data-mode="none" aria-pressed="false"/);
  assert.match(html, /id="cfm-btn"[^>]*aria-disabled="true"[^>]*tabindex="-1"/);
  assert.match(html, /id="cfm-note"[^>]*>場所を選ぶと、確定できるようになります（いまは未選択の状態）。/);
  assert.match(html, /<li>この記録の場所の表示<\/li>/);
  assert.match(html, /<li>選んだ場所のページの記録一覧<\/li>/);
  assert.match(html, /aria-pressed",\s*"true"/);
  assert.match(html, /btn\.removeAttribute\("aria-disabled"\)/);
  assert.match(html, /場所なしで確定する/);
  assert.match(html, /「場所なしにする」が選ばれています。/);
  assert.match(html, /action="\/api\/v1\/observations\/r1\/place-confirm"/);
});

test("profile hub recent records use legacy import names instead of raw 'unidentified'", async (t) => {
  const obs = new DatabaseSync(":memory:");
  const core = new DatabaseSync(":memory:");
  t.after(() => { obs.close(); core.close(); });
  obs.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT, visibility TEXT, public_area_label TEXT);
    CREATE TABLE asset_ledger (asset_id TEXT PRIMARY KEY, observation_id TEXT, exif_scrub_state TEXT);
    CREATE TABLE observation_event_participants (participant_id TEXT, session_id TEXT, user_id TEXT);
    CREATE TABLE user_account_settings (user_id TEXT, bio TEXT, display_name TEXT);
    CREATE TABLE production_import_occurrences (occurrence_id TEXT PRIMARY KEY, visit_id TEXT, scientific_name TEXT, vernacular_name TEXT, taxon_rank TEXT, confidence_score REAL, quality_grade TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO observations VALUES ('o1','u1','2026-11-15T01:00:00Z','unidentified','public',NULL),('o2','u1','2026-11-14T01:00:00Z','unidentified','public',NULL);
    INSERT INTO production_import_occurrences VALUES ('occ:o1:0','o1',NULL,NULL,NULL,NULL,NULL,'2020-01-01',NULL),('occ:o1:1','o1','Parus minor','シジュウカラ','species',0.5,NULL,'2020-01-02',NULL);
  `);
  core.exec(`
    CREATE TABLE user_saved_items (user_id TEXT, object_id TEXT, object_kind TEXT, state TEXT);
    CREATE TABLE alert_deliveries (delivery_id TEXT, user_id TEXT, acknowledged_at TEXT);
    CREATE TABLE user_profiles (user_id TEXT, profile_bio TEXT);
  `);
  const data = await loadProfileHubData({ OBS_DB: sqliteDb(obs), CORE_DB: sqliteDb(core) }, { userId: "u1", displayName: "はまっこ" });
  const html = renderProfileHub("ja", data);
  assert.doesNotMatch(html, /unidentified/i);
  assert.match(html, /シジュウカラ/);
  assert.match(html, /名前なしの記録/);
});

test("profile hub shows the field-name notice only for auto-assigned names", () => {
  const base = { bio: "", recordCount: 0, publicRecordCount: 0, savedPlaceCount: 0, joinedEventCount: 0, unreadCount: 0, records: [] };
  for (const name of ["observer-abcd1234", "observer-0123456789abcdef", "observer-abcd1234-2", "observer-abcd1234-101"]) {
    const html = renderProfileHub("ja", { ...base, displayName: name });
    assert.match(html, /data-testid="fieldname-notice"/, name);
    assert.ok(html.includes("フィールドネームを決めましょう"), name);
    assert.ok(html.includes('href="/ja/profile/settings/edit"'), name);
  }
  for (const name of ["はまっこ", "まっきー", "observer-abcd1234-1", "observer-abcd1234-102", "observer-0123456789abcdef01234567", "observer-xyz"]) {
    const html = renderProfileHub("ja", { ...base, displayName: name });
    assert.doesNotMatch(html, /data-testid="fieldname-notice"/, name);
  }
});


test("place confirm handler updates only the owner's record and clears the place for none", async (t) => {
  const obsSqlite = new DatabaseSync(":memory:");
  const coreSqlite = new DatabaseSync(":memory:");
  t.after(() => { obsSqlite.close(); coreSqlite.close(); });
  obsSqlite.exec(`
    CREATE TABLE observations (observation_id TEXT PRIMARY KEY, owner_user_id TEXT, observed_at TEXT, taxon_label TEXT, note TEXT, visibility TEXT, public_area_label TEXT, emergency_hidden INTEGER);
    CREATE TABLE civic_observation_contexts (
      context_id TEXT PRIMARY KEY, visit_id TEXT NOT NULL UNIQUE, occurrence_id TEXT, context_kind TEXT NOT NULL DEFAULT 'ordinary',
      activity_label TEXT, activity_intent TEXT, participant_role TEXT, audience_scope TEXT NOT NULL DEFAULT 'private',
      public_precision TEXT NOT NULL DEFAULT 'municipality', risk_lane TEXT NOT NULL DEFAULT 'normal', report_consent TEXT NOT NULL DEFAULT 'none',
      revisit_of_visit_id TEXT, field_id TEXT, route_id TEXT, plot_id TEXT, source_payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE places (place_id TEXT PRIMARY KEY, canonical_name TEXT, public_profile_status TEXT, superseded_by_place_id TEXT);
    CREATE TABLE record_place_memberships (
      membership_id TEXT PRIMARY KEY, record_id TEXT NOT NULL, place_id TEXT NOT NULL, membership_type TEXT NOT NULL,
      membership_state TEXT NOT NULL DEFAULT 'candidate', derivation_source TEXT NOT NULL, derivation_details_json TEXT NOT NULL DEFAULT '{}',
      public_precision TEXT NOT NULL DEFAULT 'place', is_primary INTEGER NOT NULL DEFAULT 0, reviewed_state TEXT NOT NULL DEFAULT 'unreviewed',
      calculation_version TEXT NOT NULL, removed_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(record_id, place_id, calculation_version)
    );
    INSERT INTO observations VALUES
      ('r1', 'u1', '2026-12-19T01:00:00Z', NULL, NULL, 'public', NULL, 0),
      ('r2', 'u2', '2026-12-19T01:00:00Z', NULL, NULL, 'public', NULL, 0);
    INSERT INTO places VALUES ('p1', '連理の木の下で', 'published', NULL), ('p2', '都田川', 'published', NULL);
  `);
  coreSqlite.exec(`
    CREATE TABLE auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT, role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE user_profiles (user_id TEXT PRIMARY KEY, avatar_object_key TEXT);
  `);
  const rawToken = "place-confirm-token";
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  coreSqlite.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,NULL)").run(tokenHash, "u1", "まっきー", "Observer", null, 0, "2099-01-01T00:00:00.000Z");
  const fullDb = (sqlite: DatabaseSync) => ({
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async first<T>() { return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
        async run() { sqlite.prepare(query).run(...(values as never[])); return { success: true }; },
      };
      return stmt;
    },
    async batch(stmts: Array<{ run(): Promise<unknown> }>) { for (const s of stmts) await s.run(); return []; },
  } as unknown as Env["OBS_DB"]);
  const env = { OBS_DB: fullDb(obsSqlite), CORE_DB: fullDb(coreSqlite) } as unknown as Env;
  const post = (body: unknown, token = rawToken) => new Request("https://x.test/api/v1/observations/r1/place-confirm", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://x.test", ...(token ? { cookie: `ikimon_v2_session=${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const unauth = await handlePlaceConfirmRequest(post({ mode: "place", placeId: "p1" }, ""), env, "r1");
  assert.equal(unauth.status, 401);
  const wrongOwner = await handlePlaceConfirmRequest(new Request("https://x.test/api/v1/observations/r2/place-confirm", {
    method: "POST", headers: { "content-type": "application/json", origin: "https://x.test", cookie: `ikimon_v2_session=${rawToken}` }, body: JSON.stringify({ mode: "place", placeId: "p1" }),
  }), env, "r2");
  assert.equal(wrongOwner.status, 404);
  const placed = await handlePlaceConfirmRequest(post({ mode: "place", placeId: "p1" }), env, "r1");
  assert.equal(placed.status, 200);
  assert.deepEqual(await placed.json(), { ok: true, recordId: "r1", placeId: "p1", mode: "place" });
  const context = obsSqlite.prepare("SELECT field_id FROM civic_observation_contexts WHERE visit_id = 'r1'").get() as { field_id: string };
  assert.equal(context.field_id, "p1");
  const membership = obsSqlite.prepare("SELECT place_id, membership_state, removed_at FROM record_place_memberships WHERE record_id = 'r1'").get() as { place_id: string; membership_state: string; removed_at: string | null };
  assert.equal(membership.place_id, "p1");
  assert.equal(membership.membership_state, "confirmed");
  assert.equal(membership.removed_at, null);
  assert.equal((obsSqlite.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'r1'").get() as { public_area_label: string }).public_area_label, "連理の木の下で");
  assert.equal((obsSqlite.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'r2'").get() as { public_area_label: string | null }).public_area_label, null);
  const none = await handlePlaceConfirmRequest(post({ mode: "none" }), env, "r1");
  assert.equal(none.status, 200);
  assert.deepEqual(await none.json(), { ok: true, recordId: "r1", placeId: null, mode: "none" });
  assert.equal((obsSqlite.prepare("SELECT field_id FROM civic_observation_contexts WHERE visit_id = 'r1'").get() as { field_id: string | null }).field_id, null);
  assert.ok((obsSqlite.prepare("SELECT removed_at FROM record_place_memberships WHERE record_id = 'r1'").get() as { removed_at: string | null }).removed_at);
  assert.equal((obsSqlite.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'r1'").get() as { public_area_label: string | null }).public_area_label, null);
  assert.equal(await findPendingPlaceAction(env, "/ja", "u1"), null);
});
