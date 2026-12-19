import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import {
  OWNER_AREA_BACKFILL_SQL,
  OWNER_AREA_COARSE_SQL,
  backfillOwnerAreaLabels,
  clearOwnerAreaLabel,
  ownerAreaCellKey,
  ownerAreaLabelForSave,
  saveOwnerAreaLabel,
} from "./ownerAreaLabel";

type ObservationInput = {
  observation_id: string;
  public_cell?: string | null;
  exact_lat?: number | null;
  exact_lng?: number | null;
  visibility?: string;
  emergency_hidden?: number;
  public_area_label?: string | null;
};

const setup = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE observations (
      observation_id TEXT PRIMARY KEY, public_cell TEXT, exact_lat REAL, exact_lng REAL,
      visibility TEXT, emergency_hidden INTEGER, public_area_label TEXT
    );
    CREATE TABLE owner_area_label_cache (observation_id TEXT PRIMARY KEY, label TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE area_label_backfill_state (observation_id TEXT PRIMARY KEY, status TEXT NOT NULL, reason TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
    CREATE TABLE civic_observation_contexts (visit_id TEXT PRIMARY KEY, risk_lane TEXT, audience_scope TEXT, public_precision TEXT);
  `);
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
  return { prepare } as unknown as Env["OBS_DB"];
};

const envFor = (db: DatabaseSync): Env => ({ OBS_DB: fakeD1(db) } as unknown as Env);

const insertObservation = (db: DatabaseSync, input: ObservationInput): void => {
  db.prepare(
    "INSERT INTO observations (observation_id, public_cell, exact_lat, exact_lng, visibility, emergency_hidden, public_area_label) VALUES (?,?,?,?,?,?,?)"
  ).run(
    input.observation_id,
    input.public_cell === undefined ? "34.71,137.73" : input.public_cell,
    input.exact_lat ?? null,
    input.exact_lng ?? null,
    input.visibility ?? "public",
    input.emergency_hidden ?? 0,
    input.public_area_label ?? null
  );
};

const insertCivic = (
  db: DatabaseSync,
  observationId: string,
  context: { risk_lane?: string | null; audience_scope?: string | null; public_precision?: string | null }
): void => {
  db.prepare(
    "INSERT INTO civic_observation_contexts (visit_id, risk_lane, audience_scope, public_precision) VALUES (?,?,?,?)"
  ).run(observationId, context.risk_lane ?? null, context.audience_scope ?? null, context.public_precision ?? null);
};

const insertWithdrawal = (db: DatabaseSync, observationId: string, status: string): void => {
  db.prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status) VALUES (?,?)").run(observationId, status);
};

const insertCachedLabel = (db: DatabaseSync, observationId: string, label: string): void => {
  db.prepare("INSERT INTO owner_area_label_cache (observation_id, label, updated_at) VALUES (?,?,CURRENT_TIMESTAMP)").run(observationId, label);
};

const labelFetch = (calls: string[]) =>
  (async (url: string) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({ address: { country_code: "jp", state: "静岡県", city: "浜松市", suburb: "佐鳴台" } }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

const cacheLabels = (db: DatabaseSync): Map<string, string> =>
  new Map(
    (db.prepare("SELECT observation_id, label FROM owner_area_label_cache ORDER BY observation_id").all() as Array<{
      observation_id: string;
      label: string;
    }>).map((row) => [row.observation_id, row.label])
  );

test("backfill は公開・非緊急・非撤回・市民安全条件を満たす行だけを外部送信する", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "public-ok" });
  insertObservation(db, { observation_id: "public-civic-ok" });
  insertCivic(db, "public-civic-ok", { risk_lane: "normal", audience_scope: "public", public_precision: "municipality" });
  insertObservation(db, { observation_id: "private", visibility: "private" });
  insertObservation(db, { observation_id: "emergency", emergency_hidden: 1 });
  insertObservation(db, { observation_id: "withdrawn" });
  insertWithdrawal(db, "withdrawn", "withdrawn");
  insertObservation(db, { observation_id: "risk" });
  insertCivic(db, "risk", { risk_lane: "restricted" });
  insertObservation(db, { observation_id: "audience" });
  insertCivic(db, "audience", { audience_scope: "members" });
  insertObservation(db, { observation_id: "precision-hidden" });
  insertCivic(db, "precision-hidden", { public_precision: "hidden" });
  insertObservation(db, { observation_id: "precision-exact-private" });
  insertCivic(db, "precision-exact-private", { public_precision: "exact_private" });
  insertObservation(db, { observation_id: "precision-other" });
  insertCivic(db, "precision-other", { public_precision: "exact" });
  insertObservation(db, { observation_id: "already-cached" });
  insertCachedLabel(db, "already-cached", "磐田");
  insertObservation(db, { observation_id: "already-labeled", public_area_label: "磐田市" });
  insertObservation(db, { observation_id: "excluded" });
  db.prepare(
    "INSERT INTO area_label_backfill_state (observation_id, status, reason, updated_at) VALUES ('excluded', 'excluded', 'non_jp', CURRENT_TIMESTAMP)"
  ).run();

  const candidates = (db.prepare(OWNER_AREA_BACKFILL_SQL).all() as Array<{ observation_id: string }>).map((row) => row.observation_id);
  assert.deepEqual(candidates, ["public-civic-ok", "public-ok"]);

  const calls: string[] = [];
  const result = await backfillOwnerAreaLabels(envFor(db), labelFetch(calls));
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /[?&]lat=34\.71&lon=137\.73(?:&|$)/u);
  assert.doesNotMatch(calls[0]!, /34\.710|137\.730/u);
  assert.equal(result.inserted, 2);
  const labels = cacheLabels(db);
  assert.deepEqual([...labels.keys()].sort(), ["already-cached", "public-civic-ok", "public-ok"]);
  assert.equal(labels.get("public-civic-ok"), "佐鳴台");
  assert.equal(labels.get("public-ok"), "佐鳴台");
  assert.equal(labels.get("already-cached"), "磐田");
});

test("公開セルが読めない行は補完対象にも外部送信にもならない", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "no-cell", public_cell: null, exact_lat: 34.71234, exact_lng: 137.71234 });
  insertObservation(db, { observation_id: "empty-cell", public_cell: "", exact_lat: 34.71234, exact_lng: 137.71234 });
  insertObservation(db, { observation_id: "hidden-cell", public_cell: "hidden", exact_lat: 34.71234, exact_lng: 137.71234 });
  insertObservation(db, { observation_id: "unknown-cell", public_cell: "unknown", exact_lat: 34.71234, exact_lng: 137.71234 });

  assert.equal(ownerAreaCellKey({ observation_id: "x", public_cell: "hidden" }), null);
  assert.equal(
    ownerAreaCellKey({ observation_id: "x", public_cell: "hidden", lat2: 34.71, lng2: 137.73 } as never),
    null,
    "内部座標をセルキーへフォールバックしない"
  );

  const calls: string[] = [];
  const result = await backfillOwnerAreaLabels(envFor(db), labelFetch(calls));
  assert.equal(calls.length, 0);
  assert.equal(result.inserted, 0);
  assert.equal(cacheLabels(db).size, 0);
});

test("coarse 補完も公開・非緊急・非撤回・市民安全条件を満たす行だけを外部送信する", async () => {
  const db = setup();
  insertObservation(db, { observation_id: "coarse-public" });
  insertCachedLabel(db, "coarse-public", "浜松市");
  insertObservation(db, { observation_id: "coarse-private", visibility: "private" });
  insertCachedLabel(db, "coarse-private", "磐田市");
  insertObservation(db, { observation_id: "coarse-emergency", emergency_hidden: 1 });
  insertCachedLabel(db, "coarse-emergency", "浜松市");
  insertObservation(db, { observation_id: "coarse-withdrawn" });
  insertCachedLabel(db, "coarse-withdrawn", "浜松市");
  insertWithdrawal(db, "coarse-withdrawn", "withdrawn");
  insertObservation(db, { observation_id: "coarse-risk" });
  insertCachedLabel(db, "coarse-risk", "浜松市");
  insertCivic(db, "coarse-risk", { risk_lane: "restricted" });

  const candidates = (db.prepare(OWNER_AREA_COARSE_SQL).all() as Array<{ observation_id: string }>).map((row) => row.observation_id);
  assert.deepEqual(candidates, ["coarse-public"]);

  const calls: string[] = [];
  const result = await backfillOwnerAreaLabels(envFor(db), labelFetch(calls));
  assert.equal(calls.length, 1);
  assert.equal(result.replaced, 1);
  const labels = cacheLabels(db);
  assert.equal(labels.get("coarse-public"), "佐鳴台");
  assert.equal(labels.get("coarse-private"), "磐田市");
  assert.equal(labels.get("coarse-emergency"), "浜松市");
  assert.equal(labels.get("coarse-withdrawn"), "浜松市");
  assert.equal(labels.get("coarse-risk"), "浜松市");
});

test("非公開で保存される記録は市区町村の入力由来ラベルだけを使い、外部送信しない", async () => {
  const calls: string[] = [];
  const fetchImpl = labelFetch(calls);

  assert.equal(
    await ownerAreaLabelForSave({ prefecture: "静岡県", municipality: "浜松市", latitude: 34.71, longitude: 137.73 }, fetchImpl, { isPublic: false }),
    "浜松市"
  );
  assert.equal(await ownerAreaLabelForSave({ latitude: 34.71, longitude: 137.73 }, fetchImpl, { isPublic: false }), null);
  assert.equal(await ownerAreaLabelForSave({ latitude: 34.71, longitude: 137.73 }, fetchImpl, false), null);
  assert.equal(await ownerAreaLabelForSave({ latitude: 34.71, longitude: 137.73 }, fetchImpl, "private"), null);
  assert.equal(await ownerAreaLabelForSave({ latitude: 34.71, longitude: 137.73, visibility: "private" }, fetchImpl), null);
  assert.equal(calls.length, 0);
});

test("公開で保存される記録は公開セル精度（小数2桁）で解決し、キャッシュへ書かれる", async () => {
  const db = setup();
  const calls: string[] = [];
  const label = await ownerAreaLabelForSave({ latitude: 34.71234, longitude: 137.71234 }, labelFetch(calls), { isPublic: true, publicCell: "34.71,137.71" });
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /[?&]lat=34\.71&lon=137\.71(?:&|$)/u);
  assert.equal(label, "佐鳴台");

  await saveOwnerAreaLabel(envFor(db), "public-save", label);
  assert.equal(cacheLabels(db).get("public-save"), "佐鳴台");
});

test("公開で保存される記録でも公開セルが無ければ外部送信しない", async () => {
  const calls: string[] = [];
  const label = await ownerAreaLabelForSave({ latitude: 34.71234, longitude: 137.71234 }, labelFetch(calls), { isPublic: true });
  assert.equal(label, null);
  assert.equal(calls.length, 0);
});

test("clearOwnerAreaLabel removes the stale cached label for only the moved observation", async () => {
  const db = setup();
  insertCachedLabel(db, "moved-obs", "旧市");
  insertCachedLabel(db, "other-obs", "別市");
  await clearOwnerAreaLabel(envFor(db), "moved-obs");
  const labels = cacheLabels(db);
  assert.equal(labels.get("moved-obs"), undefined);
  assert.equal(labels.get("other-obs"), "別市");
  const broken = { prepare() { throw new Error("no such table: owner_area_label_cache"); } } as unknown as Env;
  await clearOwnerAreaLabel(broken, "moved-obs");
});
