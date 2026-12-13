import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { OWNER_AREA_BACKFILL_SQL, OWNER_AREA_COARSE_SQL } from "./ownerAreaLabel";
import { AREA_LABEL_WRITER_CANDIDATE_SQL, runScheduledAreaLabelBackfill } from "./areaLabelWriter";

type ObsInput = {
  observation_id: string;
  public_cell: string | null;
  exact_lat?: number | null;
  exact_lng?: number | null;
  visibility?: string;
  emergency_hidden?: number;
  taxon_label?: string | null;
  public_area_label?: string | null;
};

const setup = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, exact_lat REAL, exact_lng REAL,
      visibility TEXT, emergency_hidden INTEGER, taxon_label TEXT, public_area_label TEXT
    );
    CREATE TABLE readmodel_public_observations (observation_id TEXT PRIMARY KEY, public_area_label TEXT, updated_at TEXT);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, risk_lane TEXT, audience_scope TEXT, public_precision TEXT);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TABLE observation_identifications (occurrence_id TEXT, proposed_name TEXT, is_current INTEGER);
    CREATE TABLE observation_identification_claims (observation_id TEXT, proposed_name TEXT, proposed_scientific_name TEXT, accepted_name TEXT);
    CREATE TABLE observation_ai_review_targets (occurrence_id TEXT PRIMARY KEY, scientific_name TEXT, vernacular_name TEXT, candidate_scientific_name TEXT, candidate_vernacular_name TEXT, ai_recommended_taxon_name TEXT);
    CREATE TABLE area_label_backfill_state (observation_id TEXT PRIMARY KEY, status TEXT NOT NULL, reason TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE owner_area_label_cache (observation_id TEXT PRIMARY KEY, label TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
  `);
  db.prepare("INSERT INTO gbif_sensitive_list_versions (list_version, status) VALUES ('v1', 'active')").run();
  return db;
};

const fakeD1 = (db: DatabaseSync) => {
  const prepare = (query: string) => {
    let values: Array<string | number | null> = [];
    const statement = {
      bind(...next: Array<string | number | null>) {
        values = next;
        return statement;
      },
      async first<T = unknown>() {
        return (db.prepare(query).get(...values) as T | undefined) ?? null;
      },
      async all<T = unknown>() {
        return { results: db.prepare(query).all(...values) as T[] };
      },
      async run() {
        db.prepare(query).run(...values);
        return {};
      },
    };
    return statement;
  };
  return { prepare, batch: async () => [] } as unknown as Env["OBS_DB"];
};

const envFor = (db: DatabaseSync): Env => ({ OBS_DB: fakeD1(db) } as unknown as Env);

const insertObservation = (db: DatabaseSync, input: ObsInput): void => {
  db.prepare(
    "INSERT INTO observations (observation_id, public_cell, exact_lat, exact_lng, visibility, emergency_hidden, taxon_label, public_area_label) VALUES (?,?,?,?,?,?,?,?)"
  ).run(
    input.observation_id,
    input.public_cell,
    input.exact_lat ?? null,
    input.exact_lng ?? null,
    input.visibility ?? "public",
    input.emergency_hidden ?? 0,
    input.taxon_label ?? "ヒヨドリ",
    input.public_area_label ?? null
  );
};

const insertReadmodel = (db: DatabaseSync, observationId: string, label: string | null): void => {
  db.prepare(
    "INSERT INTO readmodel_public_observations (observation_id, public_area_label, updated_at) VALUES (?,?,CURRENT_TIMESTAMP)"
  ).run(observationId, label);
};

const insertSensitive = (db: DatabaseSync, entries: ReadonlyArray<{ name_key: string; tier: string }>): void => {
  for (const entry of entries) {
    db.prepare("INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ('v1', ?, ?)").run(entry.name_key, entry.tier);
  }
};

const jpFetch = (calls: string[]) =>
  (async (url: string) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({ address: { country_code: "jp", state: "沖縄県", city: "名護市" } }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

test("ラベルが決まる記録は observations と readmodel の両方へ書き labeled に数える", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97" });
  insertReadmodel(db, "o1", null);
  insertSensitive(db, []);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 1, labeled: 1, excluded: 0, cellsResolved: 1 });
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string }).public_area_label,
    "名護市"
  );
  assert.equal(
    (db.prepare("SELECT public_area_label FROM readmodel_public_observations WHERE observation_id = 'o1'").get() as { public_area_label: string }).public_area_label,
    "名護市"
  );
  assert.equal(
    (db.prepare("SELECT label FROM owner_area_label_cache WHERE observation_id = 'o1'").get() as { label: string }).label,
    "名護市"
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /format=jsonv2&addressdetails=1&zoom=16&accept-language=ja/u);
  assert.match(calls[0]!, /lat=26\.64&lon=127\.97/u);
});

test("日本でないセルは non_jp の除外印が付き、次回の候補SQLから外れる", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "33.81,-117.92" });
  insertReadmodel(db, "o1", null);
  const usCalls: string[] = [];
  const usFetch = (async (url: string) => {
    usCalls.push(String(url));
    return new Response(
      JSON.stringify({ address: { country_code: "us", state: "California", city: "Anaheim" } }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;
  const first = await runScheduledAreaLabelBackfill(envFor(db), usFetch);
  assert.equal(first.excluded, 1);
  assert.equal(first.labeled, 0);
  assert.equal(usCalls.length, 1);
  const state = db.prepare("SELECT status, reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as {
    status: string;
    reason: string;
  };
  assert.deepEqual({ ...state }, { status: "excluded", reason: "non_jp" });
  const nextCalls: string[] = [];
  const second = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(nextCalls));
  assert.equal(second.scanned, 0);
  assert.equal(nextCalls.length, 0);
});

test("公開セルが解釈できず exact 座標だけある記録は外部送信せず no_public_cell の印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: null, exact_lat: 26.641, exact_lng: 127.972 });
  insertReadmodel(db, "o1", null);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 1, labeled: 0, excluded: 1, cellsResolved: 0 });
  assert.equal(calls.length, 0);
  assert.equal(
    (db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as { reason: string }).reason,
    "no_public_cell"
  );
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
  const nextCalls: string[] = [];
  const second = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(nextCalls));
  assert.equal(second.scanned, 0);
  assert.equal(nextCalls.length, 0);
});

test("公開セルが壊れていても実座標が無ければ従来どおり no_location の印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "not-a-cell", exact_lat: null, exact_lng: null });
  insertObservation(db, { observation_id: "o2", public_cell: "not-a-cell", exact_lat: 0, exact_lng: 0 });
  insertReadmodel(db, "o1", null);
  insertReadmodel(db, "o2", null);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.equal(result.excluded, 2);
  assert.equal(calls.length, 0);
  for (const id of ["o1", "o2"]) {
    assert.equal(
      (db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = ?").get(id) as { reason: string }).reason,
      "no_location"
    );
  }
});

test("非公開・緊急非表示・撤回済みの行は候補に含まれず fetch も起きない", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "private-1", public_cell: "26.64,127.97", visibility: "private" });
  insertObservation(db, { observation_id: "hidden-1", public_cell: "26.65,127.98", emergency_hidden: 1 });
  insertObservation(db, { observation_id: "withdrawn-1", public_cell: "26.66,127.99" });
  db.prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status) VALUES ('withdrawn-1', 'withdrawn')").run();
  insertObservation(db, { observation_id: "zero-1", public_cell: "0.00,0.00", visibility: "private", exact_lat: 0, exact_lng: 0 });
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 0, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(calls.length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM area_label_backfill_state").get() as { n: number }).n, 0);
  assert.deepEqual(db.prepare(AREA_LABEL_WRITER_CANDIDATE_SQL).all(), []);
});

test("civic の安全条件に触れる行は候補に含まれず fetch も起きない", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "risk-1", public_cell: "26.64,127.97" });
  insertObservation(db, { observation_id: "audience-1", public_cell: "26.65,127.98" });
  insertObservation(db, { observation_id: "precision-1", public_cell: "26.66,127.99" });
  db.prepare("INSERT INTO civic_observation_contexts (visit_id, risk_lane, audience_scope, public_precision) VALUES ('risk-1', 'sensitive', 'public', 'municipality')").run();
  db.prepare("INSERT INTO civic_observation_contexts (visit_id, risk_lane, audience_scope, public_precision) VALUES ('audience-1', 'normal', 'private', 'municipality')").run();
  db.prepare("INSERT INTO civic_observation_contexts (visit_id, risk_lane, audience_scope, public_precision) VALUES ('precision-1', 'normal', 'public', 'exact_private')").run();
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 0, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(calls.length, 0);
});

test("civic が公開安全条件を満たす行は従来どおりラベルが付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97" });
  insertReadmodel(db, "o1", null);
  insertSensitive(db, []);
  db.prepare("INSERT INTO civic_observation_contexts (visit_id, risk_lane, audience_scope, public_precision) VALUES ('o1', 'normal', 'public', 'municipality')").run();
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 1, labeled: 1, excluded: 0, cellsResolved: 1 });
  assert.equal(calls.length, 1);
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string }).public_area_label,
    "名護市"
  );
});

test("public_cell も exact 座標も使えない記録は no_location の印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "unknown", exact_lat: null, exact_lng: null });
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch([]));
  assert.equal(result.excluded, 1);
  assert.equal(
    (db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as { reason: string }).reason,
    "no_location"
  );
});

test("日本でも地域を合成できないセルは no_locality の除外印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "35.00,135.00" });
  const emptyFetch = (async () =>
    new Response(JSON.stringify({ address: { country_code: "jp" } }), { status: 200 })) as unknown as typeof fetch;
  const result = await runScheduledAreaLabelBackfill(envFor(db), emptyFetch);
  assert.equal(result.excluded, 1);
  assert.equal(result.cellsResolved, 0);
  assert.equal(
    (db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as { reason: string }).reason,
    "no_locality"
  );
});

test("座標 0,0 は Nominatim を引かずに no_location の印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "0.00,0.00" });
  const failing = (async () => {
    throw new Error("must not fetch");
  }) as unknown as typeof fetch;
  const result = await runScheduledAreaLabelBackfill(envFor(db), failing);
  assert.equal(result.scanned, 1);
  assert.equal(result.excluded, 1);
  assert.equal(result.cellsResolved, 0);
  assert.equal(
    (db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as { reason: string }).reason,
    "no_location"
  );
});

test("Nominatim が失敗したセルは印もラベルも付けず、次回に再試行できる", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "35.00,135.00" });
  insertReadmodel(db, "o1", null);
  const failing = (async () => {
    throw new Error("network");
  }) as unknown as typeof fetch;
  const first = await runScheduledAreaLabelBackfill(envFor(db), failing);
  assert.deepEqual(first, { scanned: 1, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM area_label_backfill_state").get() as { n: number }).n,
    0
  );
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
  const calls: string[] = [];
  const second = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.equal(second.labeled, 1);
  assert.equal(calls.length, 1);
});

test("行40・セル5の上限を超える候補でも1回の処理は上限内で止まる", async () => {
  const db = setup();
  for (let i = 0; i < 45; i += 1) {
    const cell = `${(20 + Math.floor(i / 5)).toFixed(2)},${(120 + Math.floor(i / 5)).toFixed(2)}`;
    insertObservation(db, { observation_id: `o${String(i).padStart(3, "0")}`, public_cell: cell });
    insertReadmodel(db, `o${String(i).padStart(3, "0")}`, null);
  }
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.equal(result.scanned, 40);
  assert.equal(result.cellsResolved, 5);
  assert.equal(result.labeled, 25);
  assert.equal(result.excluded, 0);
  assert.equal(calls.length, 5);
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o024'").get() as { public_area_label: string }).public_area_label,
    "名護市"
  );
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o025'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
});

test("敏感種の秘匿に当たる記録は外部呼び出し前に除外され sensitive_withhold の印が付く", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97", taxon_label: "ナゾノ種" });
  insertSensitive(db, [{ name_key: "ナゾノ種", tier: "withhold" }]);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.equal(result.excluded, 1);
  assert.equal(result.labeled, 0);
  assert.equal(calls.length, 0);
  const state = db.prepare("SELECT reason FROM area_label_backfill_state WHERE observation_id = 'o1'").get() as { reason: string };
  assert.equal(state.reason, "sensitive_withhold");
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
});

const envWithFailingSensitiveLookup = (db: DatabaseSync, failAfterChunks: number) => {
  const base = fakeD1(db);
  let chunkQueries = 0;
  const prepare = (query: string) => {
    if (query.includes("FROM gbif_sensitive_taxa")) {
      chunkQueries += 1;
      if (chunkQueries > failAfterChunks) throw new Error("sensitive lookup failed");
    }
    return base.prepare(query);
  };
  return {
    env: { OBS_DB: { prepare, batch: async () => [] } as unknown as Env["OBS_DB"] } as Env,
    chunkQueries: () => chunkQueries,
  };
};

test("機微種リストの照合が失敗したら外部呼び出しもラベル付与もしない（fail-closed）", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97", taxon_label: "ヒヨドリ" });
  insertReadmodel(db, "o1", null);
  insertSensitive(db, []);
  const { env } = envWithFailingSensitiveLookup(db, 0);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(env, jpFetch(calls));
  assert.deepEqual(result, { scanned: 1, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(calls.length, 0);
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM area_label_backfill_state").get() as { n: number }).n, 0);
});

test("機微種リストの照合が途中で失敗した部分結果では続行しない", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97", taxon_label: "ヒヨドリ" });
  insertReadmodel(db, "o1", null);
  insertSensitive(db, []);
  // 1チャンク50件を超える名前を作り、2チャンク目で照合を失敗させる。
  for (let i = 0; i < 60; i += 1) {
    db.prepare("INSERT INTO observation_identifications (occurrence_id, proposed_name, is_current) VALUES (?,?,1)").run(
      "occ:o1:0",
      `species-${i}`
    );
  }
  const { env, chunkQueries } = envWithFailingSensitiveLookup(db, 1);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(env, jpFetch(calls));
  assert.equal(chunkQueries(), 2);
  assert.deepEqual(result, { scanned: 1, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(calls.length, 0);
  assert.equal(
    (db.prepare("SELECT public_area_label FROM observations WHERE observation_id = 'o1'").get() as { public_area_label: string | null }).public_area_label,
    null
  );
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM area_label_backfill_state").get() as { n: number }).n, 0);
});

test("除外印のある記録は ownerAreaLabel の候補SQLから外れる", () => {
  assert.match(OWNER_AREA_BACKFILL_SQL, /NOT EXISTS \(SELECT 1 FROM area_label_backfill_state s WHERE s\.observation_id = o\.observation_id AND s\.status = 'excluded'\)/u);
  assert.match(OWNER_AREA_COARSE_SQL, /NOT EXISTS \(SELECT 1 FROM area_label_backfill_state s WHERE s\.observation_id = o\.observation_id AND s\.status = 'excluded'\)/u);
  const db = setup();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97", exact_lat: 26.64, exact_lng: 127.97 });
  assert.equal(db.prepare(OWNER_AREA_BACKFILL_SQL).all().length, 1);
  db.prepare("INSERT INTO area_label_backfill_state (observation_id, status, reason, updated_at) VALUES ('o1', 'excluded', 'non_jp', CURRENT_TIMESTAMP)").run();
  assert.equal(db.prepare(OWNER_AREA_BACKFILL_SQL).all().length, 0);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /LIMIT 40/u);
  // 公開・緊急非表示・撤回・civic 安全条件は取得時点で候補から外す。
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /o\.visibility = 'public'/u);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /COALESCE\(o\.emergency_hidden, 0\) = 0/u);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /d\.withdrawal_status IS NOT NULL AND d\.withdrawal_status <> 'active'/u);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /TRIM\(c\.risk_lane\) = 'normal'/u);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /TRIM\(c\.audience_scope\) = 'public'/u);
  assert.match(AREA_LABEL_WRITER_CANDIDATE_SQL, /TRIM\(c\.public_precision\) IN \('municipality', 'mesh'\)/u);
});

test("機微種リストの有効版が無い回は外部呼び出しをせず止まる", async () => {
  const db = setup();
  db.prepare("DELETE FROM gbif_sensitive_list_versions").run();
  insertObservation(db, { observation_id: "o1", public_cell: "26.64,127.97" });
  insertReadmodel(db, "o1", null);
  const calls: string[] = [];
  const result = await runScheduledAreaLabelBackfill(envFor(db), jpFetch(calls));
  assert.deepEqual(result, { scanned: 1, labeled: 0, excluded: 0, cellsResolved: 0 });
  assert.equal(calls.length, 0);
});
