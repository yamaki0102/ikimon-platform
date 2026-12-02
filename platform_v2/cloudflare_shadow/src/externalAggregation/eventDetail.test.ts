import assert from "node:assert/strict";
import test from "node:test";
import { loadExtEventDetail } from "./eventDetail";
import { seedExt } from "./regionShelf.testkit";
import { migratedDb } from "./sqliteDb.testkit";

const NOW = new Date("2026-11-28T03:00:00Z");

test("B3 loadExtEventDetail loads facts, source, coords, up to 3 safe photos/recent records, and last month summary", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite);
  sqlite.prepare("INSERT INTO places (place_id,canonical_name,canonical_name_normalized,locality_label,place_kind,public_profile_status,municipality) VALUES (?,?,?,?,?,?,?)")
    .run("zp-1", "浜松科学館", "浜松科学館", "中央区", "facility", "published", "浜松市");
  sqlite.prepare("INSERT INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run("p-det", "zp-1", "浜松科学館", 34.703, 137.734, "22131", "22130", "x");
  sqlite.prepare("UPDATE ext_sources SET operator = '浜松市公式' WHERE source_id = 'S1'").run();

  sqlite.prepare(
    "INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,ends_at,all_day,fee_text,audience,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run("xe_ok", "o1", "p-det", "プラネタリウム解説", "こそだて", "2026-11-28T14:00:00+09:00", null, 0, "無料", "子ども向け", "active", "22130", "x");
  sqlite.prepare(
    "INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run("r-xe_ok", "S1", "det-1", "https://city.hamamatsu.jp/e/1", "event", JSON.stringify({
    fee_basic: "0円", fee_free: true, apply_required: false, apply_deadline: "2026-11-27",
    capacity_text: "40名（先着順）", kids: true, access_text: "JR浜松駅北口から徒歩5分", indoor: true,
    quote: "転載禁止テキスト",
  }), "h", "2026-11-20", "2026-11-27T05:00:00Z");
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run("xe_ok", "r-xe_ok");

  // 4 public safe records (3 in Nov + 2 in Oct for last month, 1 protected + 1 private + 1 withdrawn excluded)
  const addObs = (id: string, userId: string, taxon: string, observedAt: string, opts: { vis?: string; hidden?: number; ctx?: string; withdrawn?: boolean; asset?: string } = {}) => {
    sqlite.prepare("INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,public_cell,taxon_label,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, `d-${id}`, userId, observedAt, "34.70,137.73", taxon, opts.vis ?? "public", opts.hidden ?? 0);
    if ((opts.vis ?? "public") === "public" && (opts.hidden ?? 0) === 0) {
      sqlite.prepare("INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,asset_count) VALUES (?,?,?,?,?)")
        .run(id, "34.70,137.73", observedAt, taxon, opts.asset ? 1 : 0);
    }
    sqlite.prepare("INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,public_precision,calculation_version) VALUES (?,?,?,?,?,?,?,?)")
      .run(`mem-${id}`, id, "zp-1", "manual", "confirmed", "user", "place", "v1");
    if (opts.asset) {
      sqlite.prepare("INSERT INTO asset_ledger (asset_id,draft_id,observation_id,owner_user_id,object_key,mime,bytes,exif_scrub_state,public_derivative_key) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(opts.asset, `d-${id}`, id, userId, `fk-${opts.asset}`, "image/jpeg", 100, "scrubbed", `pub/${opts.asset}.webp`);
    }
    if (opts.ctx) {
      sqlite.prepare("INSERT INTO civic_observation_contexts (context_id,visit_id,audience_scope,public_precision,risk_lane) VALUES (?,?,?,?,?)")
        .run(`ctx-${id}`, id, "public", "municipality", opts.ctx);
    }
    if (opts.withdrawn) {
      sqlite.prepare("INSERT INTO observation_data_rights (visit_id,withdrawal_status) VALUES (?,?)").run(id, "withdrawn");
    }
  };

  addObs("obs-1", "u1", "アオサギ", "2026-11-25T10:00:00+09:00", { asset: "a1" });
  addObs("obs-2", "guest_abc", "メジロ", "2026-11-24T10:00:00+09:00", { asset: "a2" });
  addObs("obs-3", "u2", "カワセミ", "2026-10-15T10:00:00+09:00", { asset: "a3" });
  addObs("obs-4", "u1", "カワセミ", "2026-10-10T10:00:00+09:00", { asset: "a4" });
  // Excluded observations:
  addObs("obs-redlist", "u1", "caretta caretta", "2026-10-20T10:00:00+09:00", { asset: "a-red" });
  addObs("obs-ctx-block", "u1", "希少種X", "2026-11-26T10:00:00+09:00", { ctx: "sensitive", asset: "a-ctx" });
  addObs("obs-private", "u1", "非公開の鳥", "2026-11-26T11:00:00+09:00", { vis: "private", asset: "a-priv" });
  addObs("obs-hidden", "u1", "緊急非表示の鳥", "2026-11-26T12:00:00+09:00", { hidden: 1, asset: "a-hid" });
  addObs("obs-withdrawn", "u1", "撤回の鳥", "2026-11-26T13:00:00+09:00", { withdrawn: true, asset: "a-wd" });

  const posterNames = new Map([["u1", "山田 太郎"], ["u2", "佐藤 花子"], ["guest_abc", "漏洩NG"]]);
  const detail = await loadExtEventDetail(db, "xe_ok", NOW, {
    lookupPosterNames: async (ids) => new Map([...posterNames].filter(([k]) => ids.includes(k))),
  });
  assert.ok(detail);
  assert.equal(detail.event_id, "xe_ok");
  assert.equal(detail.lat, 34.703);
  assert.equal(detail.lng, 137.734);
  assert.equal(detail.venue_hidden, false);
  assert.equal(detail.fee_text, "無料");
  assert.equal(detail.apply_required, false);
  assert.equal(detail.apply_deadline, "2026-11-27");
  assert.equal(detail.capacity_text, "40名（先着順）");
  assert.equal(detail.access_text, "JR浜松駅北口から徒歩5分");
  assert.equal(detail.indoor, true);
  assert.equal(detail.quote, null); // never expose copied prose!
  assert.deepEqual(detail.source, {
    source_id: "S1",
    source_name: "浜松市オープンデータ（イベント情報）",
    operator: "浜松市公式",
    url: "https://city.hamamatsu.jp/e/1",
    fetched_at: "2026-11-27T05:00:00Z",
  });
  assert.equal(detail.photos.length, 3);
  assert.deepEqual(detail.photos.map((p) => p.observation_id), ["obs-1", "obs-2", "obs-3"]);
  assert.equal(detail.recent_records.length, 3);
  assert.deepEqual(detail.recent_records.map((r) => [r.observation_id, r.poster_name]), [
    ["obs-1", "山田 太郎"],
    ["obs-2", null], // guest owner never exposed
    ["obs-3", "佐藤 花子"],
  ]);
  const dump = JSON.stringify(detail);
  for (const forbidden of ["希少種X", "非公開の鳥", "緊急非表示の鳥", "撤回の鳥", "caretta caretta", "転載禁止テキスト", "漏洩NG"]) {
    assert.ok(!dump.includes(forbidden), `forbidden string leaked: ${forbidden}`);
  }
  assert.deepEqual(detail.last_month_summary, {
    year_month: "2026-10",
    total_records: 2,
    species_counts: [{ taxon_name: "カワセミ", count: 2 }],
  });
});

test("B3 returns null for non-active or unsourced events, and clears coords/records for hidden venues", async () => {
  const { db, sqlite } = migratedDb();
  seedExt(sqlite);
  assert.equal(await loadExtEventDetail(db, "e-nosrc", NOW), null);
  assert.equal(await loadExtEventDetail(db, "e-hidden", NOW), null);
  assert.equal(await loadExtEventDetail(db, "xe-missing", NOW), null);

  sqlite.prepare("INSERT INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run("p-priv", "zp-secret", "第一小学校", 34.7, 137.7, "22131", "22130", "x");
  sqlite.prepare("INSERT INTO ext_events (event_id,org_id,place_id,title,starts_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,'x')")
    .run("xe_priv", "o1", "p-priv", "学区行事", "2026-12-05T10:00:00+09:00", "active", "22130");
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("r-priv", "S1", "priv-1", "https://x/priv", "event", "{}", "h", "2026-11-20", "2026-11-27T01:00:00Z");
  sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,'official')").run("xe_priv", "r-priv");

  const hiddenVenue = await loadExtEventDetail(db, "xe_priv", NOW);
  assert.ok(hiddenVenue);
  assert.equal(hiddenVenue.venue_hidden, true);
  assert.equal(hiddenVenue.venue_name, "非公開の会場");
  assert.equal(hiddenVenue.lat, null);
  assert.equal(hiddenVenue.lng, null);
  assert.equal(hiddenVenue.zukan_place_id, null);
  assert.deepEqual(hiddenVenue.photos, []);
  assert.deepEqual(hiddenVenue.recent_records, []);
  assert.equal(hiddenVenue.last_month_summary, null);
});
