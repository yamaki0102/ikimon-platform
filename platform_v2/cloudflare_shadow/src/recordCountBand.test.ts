import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handleRecordCountBandRoute, readPlaceSeasonList, renderPlaceSeasonListHtml, seasonOf, type BandDeps, type BandPublicRow } from "./recordCountBand.js";
import { NEUTRAL_TAXON_FALLBACK_JA } from "./taxonNameResolver.js";

const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");
const NOW = Date.parse("2026-11-25T12:00:00+09:00");
const CELL = "cell:34.71,137.73";
const OTHER_CELL = "cell:35.10,138.00";

type Rec = { id: string; owner?: string; at: string; cell?: string; visibility?: string; hiddenFlag?: number; risk?: string; scope?: string; precision?: string; withdrawn?: boolean; placeType?: string; noObservationRow?: boolean; taxonLabel?: string | null };

function openDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_observation_write_contract.sql", "0030_observation_data_rights.sql", "0043_civic_observation_contexts.sql", "0049_observation_detail_edit_runtime.sql", "0052_public_area_label_readmodel.sql"]) db.exec(migration(file));
  return db;
}
function put(db: DatabaseSync, r: Rec) {
  const cell = r.cell ?? CELL;
  const taxonLabel = r.taxonLabel === undefined ? "アオサギ" : r.taxonLabel;
  if (!r.noObservationRow) {
    db.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, taxon_label, public_cell, visibility, emergency_hidden) VALUES (?,?,?,?,?,?,?,?)")
      .run(r.id, `d-${r.id}`, r.owner ?? "u-other", r.at, taxonLabel, cell, r.visibility ?? "public", r.hiddenFlag ?? 0);
  }
  db.prepare("INSERT INTO readmodel_public_observations (observation_id, public_cell, observed_at, taxon_label, public_area_label) VALUES (?,?,?,?,?)").run(r.id, cell, r.at, taxonLabel, "みなと川の土手");
  if (r.risk || r.scope || r.precision) {
    db.prepare("INSERT INTO civic_observation_contexts (context_id, visit_id, audience_scope, public_precision, risk_lane) VALUES (?,?,?,?,?)").run(`c-${r.id}`, r.id, r.scope ?? "public", r.precision ?? "municipality", r.risk ?? "normal");
  }
  if (r.withdrawn) db.prepare("INSERT INTO observation_data_rights (visit_id, withdrawal_status) VALUES (?, 'withdrawn')").run(r.id);
  if (r.placeType) db.prepare("INSERT INTO observation_environment_records (record_id, occurrence_id, lat, lng, structured_json) VALUES (?,?,?,?,?)").run(`e-${r.id}`, r.id, 34.7, 137.7, JSON.stringify({ place_type: r.placeType }));
}
const depsOf = (db: DatabaseSync): BandDeps => ({
  query: async (sql, values) => db.prepare(sql).all(...(values as Array<string | number | null>)) as Array<Record<string, unknown>>,
  publicRows: async () => db.prepare("SELECT observation_id, public_cell, observed_at, taxon_label, public_area_label FROM readmodel_public_observations ORDER BY observed_at DESC").all() as unknown as BandPublicRow[],
  nowMs: NOW,
});
function putEnvironment(db: DatabaseSync, occurrenceId: string, environment: Record<string, string>, at = "2025-10-01T00:00:00Z", suffix = "1") {
  db.prepare("INSERT INTO observation_environment_records (record_id, occurrence_id, lat, lng, structured_json, created_at) VALUES (?,?,?,?,?,?)")
    .run(`env-${occurrenceId}-${suffix}`, occurrenceId, 34.7, 137.7, JSON.stringify(environment), at);
}
const callWith = async (deps: BandDeps, pathname: string, userId: string | null) => {
  const res = await handleRecordCountBandRoute(deps, async () => (userId ? { userId } : null), pathname);
  assert.ok(res);
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, any>, headers: res.headers };
};
const call = (db: DatabaseSync, pathname: string, userId: string | null) => callWith(depsOf(db), pathname, userId);
const autumn = (n: number) => `2025-10-${String(n).padStart(2, "0")}T09:00:00+09:00`;

function seedFour(db: DatabaseSync) {
  put(db, { id: "r1", owner: "u-a", at: autumn(1) });
  put(db, { id: "r2", owner: "u-b", at: autumn(2) });
  put(db, { id: "r3", owner: "u-c", at: autumn(3) });
  put(db, { id: "r4", owner: "u-me", at: autumn(4) });
  put(db, { id: "spring", owner: "u-a", at: "2025-04-01T09:00:00+09:00" });
  put(db, { id: "far", owner: "u-a", at: autumn(5), cell: OTHER_CELL });
}

test("band count equals the linked list count and wording follows viewer", async () => {
  const db = openDb();
  seedFour(db);
  const other = await call(db, "/api/v1/records/r2/count-band", "u-x");
  const list = await call(db, "/api/v1/records/r2/place-season", null);
  assert.equal(other.json.band.kind, "public_place_season");
  assert.equal(other.json.band.count, 4);
  assert.equal(list.json.count, other.json.band.count);
  assert.equal(list.json.items.length, other.json.band.count);
  assert.deepEqual(list.json.items.map((i: { visitId: string }) => i.visitId).sort(), ["r1", "r2", "r3", "r4"]);
  assert.equal(other.json.band.text, "みなと川の土手の秋の記録は、いま4件あります");
  assert.equal(other.json.band.href, "/api/v1/records/r2/place-season");
  const mine = await call(db, "/api/v1/records/r4/count-band", "u-me");
  assert.equal(mine.json.band.text, "この記録で、みなと川の土手の秋の記録が4件になりました");
  const mineOld = await call(db, "/api/v1/records/r1/count-band", "u-a");
  assert.match(mineOld.json.band.text, /いま4件あります/);
  assert.match(other.headers.get("cache-control") ?? "", /no-store/);
  for (const id of ["r1", "r3", "r4"]) assert.equal((await call(db, `/api/v1/records/${id}/place-season`, null)).json.count, 4);
});

test("public suppression: hidden location, protected species, under 3, deleted, delayed", async () => {
  const db = openDb();
  seedFour(db);
  put(db, { id: "hid", owner: "u-d", at: autumn(6), cell: "hidden" });
  put(db, { id: "rare", owner: "u-e", at: autumn(7), risk: "rare_sensitive" });
  put(db, { id: "gone", owner: "u-f", at: autumn(8), visibility: "private" });
  put(db, { id: "emerg", owner: "u-f", at: autumn(8), hiddenFlag: 1 });
  put(db, { id: "wd", owner: "u-f", at: autumn(8), withdrawn: true });
  put(db, { id: "orphan", owner: "u-f", at: autumn(8), noObservationRow: true });
  put(db, { id: "fresh", owner: "u-f", at: new Date(NOW - 3600_000).toISOString().replace("Z", "+00:00") });
  const excluded = ["hid", "rare", "gone", "emerg", "wd", "orphan", "fresh"];
  const list = await call(db, "/api/v1/records/r1/place-season", null);
  assert.equal(list.json.count, 4);
  assert.equal(list.json.items.some((i: { visitId: string }) => excluded.includes(i.visitId)), false);
  for (const id of excluded) {
    assert.notEqual((await call(db, `/api/v1/records/${id}/count-band`, "u-f")).json.band?.kind, "public_place_season", id);
    assert.equal((await call(db, `/api/v1/records/${id}/count-band`, "u-x")).json.band, null, id);
    assert.equal((await call(db, `/api/v1/records/${id}/place-season`, null)).status, 404, id);
  }
  const few = openDb();
  put(few, { id: "a", owner: "u-a", at: autumn(1) });
  put(few, { id: "b", owner: "u-b", at: autumn(2) });
  // Under the case-1 threshold the earliest record carries the case-2 band instead.
  assert.equal((await call(few, "/api/v1/records/a/count-band", "u-x")).json.band?.kind, "public_first_place_season");
  assert.equal((await call(few, "/api/v1/records/b/count-band", "u-x")).json.band, null);
  assert.equal((await call(few, "/api/v1/records/a/place-season", null)).status, 200);
  put(few, { id: "c", owner: "u-c", at: autumn(3), scope: "private" });
  assert.equal((await call(few, "/api/v1/records/a/count-band", "u-x")).json.band?.kind, "public_first_place_season");
});

test("owner-only bands: nth record at place and first place type; absent for others and in public list", async () => {
  const db = openDb();
  put(db, { id: "m1", owner: "u-me", at: "2025-05-01T09:00:00+09:00", placeType: "wetland" });
  put(db, { id: "m2", owner: "u-me", at: "2025-06-01T09:00:00+09:00", placeType: "wetland" });
  put(db, { id: "m3", owner: "u-me", at: "2025-07-20T09:00:00+09:00", visibility: "private", placeType: "woodland" });
  put(db, { id: "m4", owner: "u-me", at: "2025-09-20T09:00:00+09:00", placeType: "water_edge", cell: OTHER_CELL });
  const nth = await call(db, "/api/v1/records/m3/count-band", "u-me");
  assert.equal(nth.json.band.kind, "owner_place_nth");
  assert.equal(nth.json.band.text, "あなたのこの場所の記録は、これで3件目です");
  const mid = await call(db, "/api/v1/records/m2/count-band", "u-me");
  assert.equal(mid.json.band.text, "あなたのこの場所の2件目の記録です");
  const first = await call(db, "/api/v1/records/m4/count-band", "u-me");
  assert.equal(first.json.band.kind, "owner_first_place_type");
  assert.equal(first.json.band.text, "あなたの記録では、初めての水辺です");
  assert.equal((await call(db, "/api/v1/records/m1/count-band", "u-me")).json.band.text, "あなたのこの場所の1件目の記録です");
  for (const viewer of [null, "u-other"]) {
    for (const id of ["m1", "m2", "m3", "m4"]) {
      const res = await call(db, `/api/v1/records/${id}/count-band`, viewer);
      assert.equal(res.json.band, null, `${id}/${viewer}`);
      assert.doesNotMatch(res.text, /あなた|owner_/);
    }
  }
  assert.equal((await call(db, "/api/v1/records/m1/place-season", null)).status, 404);
});

test("hidden-location record gives owner-only first-place-type, never the public band", async () => {
  const db = openDb();
  put(db, { id: "p1", owner: "u-me", at: autumn(1), cell: "hidden", placeType: "coast" });
  const own = await call(db, "/api/v1/records/p1/count-band", "u-me");
  assert.equal(own.json.band.kind, "owner_first_place_type");
  assert.equal((await call(db, "/api/v1/records/p1/count-band", "u-x")).json.band, null);
});

test("season: month based, southern hemisphere flipped, tropics use month", () => {
  assert.equal(seasonOf("2025-10-01T00:00:00+09:00", 35)?.label, "秋");
  assert.equal(seasonOf("2025-10-01T00:00:00+09:00", -35)?.label, "春");
  assert.equal(seasonOf("2025-12-31T00:00:00+09:00", 35)?.label, "冬");
  assert.equal(seasonOf("2025-11-05T00:00:00+09:00", 10)?.label, "11月");
});

test("band link opens an HTML list whose rows equal the band count, only for navigations", async () => {
  const db = openDb();
  seedFour(db);
  const band = await call(db, "/api/v1/records/r2/count-band", "u-x");
  const res = await handleRecordCountBandRoute(depsOf(db), async () => null, "/api/v1/records/r2/place-season", (list) => new Response(renderPlaceSeasonListHtml(list), { headers: { "content-type": "text/html; charset=utf-8" } }));
  assert.ok(res);
  const page = await res.text();
  assert.equal((page.match(/class="ps-card"/g) ?? []).length, band.json.band.count);
  assert.match(page, /みなと川の土手の秋の記録/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(page, /cell:|34\.71|137\.73/);
  for (const id of ["r1", "r2", "r3", "r4"]) assert.match(page, new RegExp(`href="/ja/observations/${id}"`));
  assert.equal((await call(db, "/api/v1/records/r2/place-season", null)).json.count, band.json.band.count);
});

test("record page wires the band behind the safety gate, with the viewer, for Japanese only", () => {
  const index = readFileSync(path.join(process.cwd(), "src", "index.ts"), "utf8").replace(/\r\n/g, "\n");
  const wiring = index.slice(index.indexOf("recordLang === \"ja\"\n          ? Promise.race(["), index.indexOf("const detailEvidenceHtml"));
  assert.match(wiring, /publicSafetyGateForObservation\(detail\.visitId, env\)\)\.blocked\) return null/);
  assert.match(wiring, /computeRecordCountBand\(recordCountBandDeps\(env\), detail\.visitId, \{ userId: bandViewerId \}\)/);
  assert.ok(wiring.indexOf("publicSafetyGateForObservation") < wiring.indexOf("computeRecordCountBand"));
  assert.match(index, /const bandViewerId = session && !session\.banned \? session\.userId : null;/);
  assert.match(index, /countBand,\n\s+canonicalUrl:/);
});

test("case 2: the earliest public record at a place in a season gets the first-at-place band", async () => {
  const db = openDb();
  put(db, { id: "first", owner: "u-a", at: autumn(2) });
  put(db, { id: "second", owner: "u-b", at: autumn(3) });
  const band = (await call(db, "/api/v1/records/first/count-band", null)).json.band;
  assert.equal(band?.kind, "public_first_place_season");
  assert.equal(band?.text, "この記録は、みなと川の土手で初めての秋の記録です");
  assert.equal(band?.count, 2);
  const list = (await call(db, "/api/v1/records/first/place-season", null)).json;
  assert.equal(list.count, band.count);
  const secondBand = (await call(db, "/api/v1/records/second/count-band", null)).json.band;
  assert.notEqual(secondBand?.kind, "public_first_place_season");
  db.close();
});

test("case 3: the owner's record that reaches a round total gets the milestone band", async () => {
  const db = openDb();
  for (let i = 1; i <= 10; i += 1) {
    put(db, { id: `m${i}`, owner: "u-me", at: `2025-0${Math.min(i, 9)}-${i === 10 ? "20" : "15"}T09:00:00+09:00`, cell: `cell:35.${10 + i},138.00` });
  }
  put(db, { id: "x1", owner: "u-a", at: "2025-09-01T09:00:00+09:00", cell: "cell:35.20,138.00" });
  const band = (await call(db, "/api/v1/records/m10/count-band", "u-me")).json.band;
  assert.equal(band?.kind, "owner_total_milestone");
  assert.equal(band?.text, "あなたの記録が、全部で10件になりました");
  const earlier = (await call(db, "/api/v1/records/m9/count-band", "u-me")).json.band;
  assert.notEqual(earlier?.kind, "owner_total_milestone");
  const other = (await call(db, "/api/v1/records/m10/count-band", "u-other")).json.band;
  assert.notEqual(other?.kind, "owner_total_milestone");
  db.close();
});

function seedUnnamed(db: DatabaseSync) {
  put(db, { id: "n1", owner: "u-a", at: autumn(1), taxonLabel: null });
  put(db, { id: "n2", owner: "u-b", at: autumn(2), taxonLabel: null });
  put(db, { id: "n3", owner: "u-c", at: autumn(3), taxonLabel: null });
}

function seedFallbackLabeled(db: DatabaseSync) {
  put(db, { id: "f1", owner: "u-a", at: autumn(1), taxonLabel: NEUTRAL_TAXON_FALLBACK_JA });
  put(db, { id: "f2", owner: "u-b", at: autumn(2), taxonLabel: NEUTRAL_TAXON_FALLBACK_JA });
  put(db, { id: "f3", owner: "u-c", at: autumn(3), taxonLabel: NEUTRAL_TAXON_FALLBACK_JA });
}

test("place-season list shows the batchNames resolved name when the row has no taxon label", async () => {
  const db = openDb();
  seedUnnamed(db);
  const calls: Array<Array<{ observationId: string; readmodelTaxonLabel?: string | null }>> = [];
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => {
      calls.push(items);
      return new Map(items.map((item) => [item.observationId, item.observationId === "n1" ? { effectiveTaxonLabel: "カワセミ", displayName: "カワセミ" } : { effectiveTaxonLabel: null, displayName: "自然の記録" }] as const));
    },
  };
  const list = await readPlaceSeasonList(deps, "n1");
  assert.ok(list);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.map((item) => item.observationId).sort(), ["n1", "n2", "n3"]);
  assert.deepEqual(calls[0]?.find((item) => item.observationId === "n1"), { observationId: "n1", readmodelTaxonLabel: null });
  const item = list.items.find((entry) => entry.visitId === "n1");
  assert.equal(item?.displayName, "カワセミ");
});

test("place-season list shows the batchNames ai candidate display name when no confirmed name exists", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, item.observationId === "n2" ? { effectiveTaxonLabel: null, displayName: "アオサギ（AI候補）" } : { effectiveTaxonLabel: null, displayName: "自然の記録" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n2");
  assert.equal(list?.items.find((entry) => entry.visitId === "n2")?.displayName, "アオサギ（AI候補）");
});

test("place-season list falls back to the observation date name when batchNames resolves no name material", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: null, displayName: "自然の記録" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n3");
  assert.equal(list?.items.find((entry) => entry.visitId === "n3")?.displayName, "10月3日");
});

test("place-season list treats the neutral fallback taxon label as unnamed and shows the batchNames ai candidate", async () => {
  const db = openDb();
  seedFallbackLabeled(db);
  const calls: Array<Array<{ observationId: string; readmodelTaxonLabel?: string | null }>> = [];
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => {
      calls.push(items);
      return new Map(
        items.map((item) => {
          const confirmed = item.readmodelTaxonLabel ?? null;
          return [
            item.observationId,
            item.observationId === "f1" ? { effectiveTaxonLabel: confirmed, displayName: confirmed ?? "アオサギ（AI候補）" } : { effectiveTaxonLabel: confirmed, displayName: confirmed ?? NEUTRAL_TAXON_FALLBACK_JA },
          ] as const;
        }),
      );
    },
  };
  const list = await readPlaceSeasonList(deps, "f1");
  assert.deepEqual(calls[0]?.find((item) => item.observationId === "f1"), { observationId: "f1", readmodelTaxonLabel: null });
  assert.equal(list?.items.find((entry) => entry.visitId === "f1")?.displayName, "アオサギ（AI候補）");
});

test("place-season list treats the neutral fallback taxon label as unnamed and shows the signboard title", async () => {
  const db = openDb();
  seedFallbackLabeled(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) =>
      new Map(
        items.map((item) => {
          const confirmed = item.readmodelTaxonLabel ?? null;
          return [item.observationId, { effectiveTaxonLabel: confirmed, displayName: confirmed ?? NEUTRAL_TAXON_FALLBACK_JA }] as const;
        }),
      ),
    recordTitles: async (ids) => new Map(ids.filter((id) => id === "f2").map((id) => [id, { customTitle: null, signboardTitle: "旧工房の案内板" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "f2");
  assert.equal(list?.items.find((entry) => entry.visitId === "f2")?.displayName, "旧工房の案内板");
});

test("place-season list without batchNames resolves the neutral fallback taxon label to the observation date name", async () => {
  const db = openDb();
  seedFallbackLabeled(db);
  const list = await readPlaceSeasonList(depsOf(db), "f1");
  assert.equal(list?.items.find((entry) => entry.visitId === "f1")?.displayName, "10月1日");
});

test("place-season list carries the photo URL when available and null when the photo is not public", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    photoUrls: async (ids) => new Map(ids.filter((id) => id === "n1").map((id) => [id, "https://media.example/n1.jpg"] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n1");
  assert.equal(list?.items.length, 3);
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.thumbnailUrl, "https://media.example/n1.jpg");
  assert.equal(list?.items.find((entry) => entry.visitId === "n2")?.thumbnailUrl, null);
  assert.ok(list?.items.some((entry) => entry.visitId === "n2"));
});

test("place-season list without batchNames falls back to the row taxon label and no optional loaders", async () => {
  const db = openDb();
  put(db, { id: "o1", owner: "u-a", at: autumn(1) });
  put(db, { id: "o2", owner: "u-b", at: autumn(2) });
  put(db, { id: "o3", owner: "u-c", at: autumn(3) });
  const list = await readPlaceSeasonList(depsOf(db), "o1");
  assert.equal(list?.items.length, 3);
  for (const item of list?.items ?? []) {
    assert.equal(item.displayName, "アオサギ");
    assert.equal(item.thumbnailUrl, null);
  }
});

test("place-season list shows the record custom title even when a strong taxon label exists", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: "カワセミ", displayName: "カワセミ" }] as const)),
    recordTitles: async (ids) => new Map(ids.filter((id) => id === "n1").map((id) => [id, { customTitle: "工房の記録", signboardTitle: null }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n1");
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.displayName, "工房の記録");
});

test("place-season list shows the signboard title when no taxon name material exists", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: null, displayName: "自然の記録" }] as const)),
    recordTitles: async (ids) => new Map(ids.filter((id) => id === "n2").map((id) => [id, { customTitle: null, signboardTitle: "旧工房の案内板" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n2");
  assert.equal(list?.items.find((entry) => entry.visitId === "n2")?.displayName, "旧工房の案内板");
});

test("place-season list prefers the confirmed taxon label over a signboard title", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: "カワセミ", displayName: "カワセミ" }] as const)),
    recordTitles: async (ids) => new Map(ids.filter((id) => id === "n1").map((id) => [id, { customTitle: null, signboardTitle: "旧工房の案内板" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n1");
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.displayName, "カワセミ");
});

test("place-season list falls back to NULL public_area_label only when the column is missing", async () => {
  const db = openDb();
  seedFour(db);
  const base = depsOf(db);
  await assert.rejects(() => readPlaceSeasonList({
    ...base,
    query: async (sql, values) => {
      if (sql.includes("public_area_label AS public_area_label")) throw new Error("boom");
      return base.query(sql, values);
    },
  }, "r2"), /boom/);
  db.exec("ALTER TABLE readmodel_public_observations DROP COLUMN public_area_label");
  const list = await readPlaceSeasonList(depsOf(db), "r2");
  assert.equal(list?.count, 4);
  assert.equal(list?.placeLabel, "このあたり（およそ半径3km）");
  const band = await call(db, "/api/v1/records/r2/count-band", "u-x");
  assert.equal(band.json.band.kind, "public_place_season");
  assert.equal(band.json.band.count, 4);
  db.close();
});

test("place-season list shows the signboard title over an AI candidate", async () => {
  const db = openDb();
  seedUnnamed(db);
  const deps: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: null, displayName: "アオサギ（AI候補）" }] as const)),
    recordTitles: async (ids) => new Map(ids.filter((id) => id === "n3").map((id) => [id, { customTitle: null, signboardTitle: "旧工房の案内板" }] as const)),
  };
  const list = await readPlaceSeasonList(deps, "n3");
  assert.equal(list?.items.find((entry) => entry.visitId === "n3")?.displayName, "旧工房の案内板");
});

test("place-season list keeps the taxon resolution when the recordTitles loader is absent", async () => {
  const db = openDb();
  seedUnnamed(db);
  const strong: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: "カワセミ", displayName: "カワセミ" }] as const)),
  };
  assert.equal((await readPlaceSeasonList(strong, "n1"))?.items.find((entry) => entry.visitId === "n1")?.displayName, "カワセミ");
  const weak: BandDeps = {
    ...depsOf(db),
    batchNames: async (items) => new Map(items.map((item) => [item.observationId, { effectiveTaxonLabel: null, displayName: "自然の記録" }] as const)),
  };
  assert.equal((await readPlaceSeasonList(weak, "n2"))?.items.find((entry) => entry.visitId === "n2")?.displayName, "10月2日");
  const plain = await readPlaceSeasonList(depsOf(db), "n1");
  assert.deepEqual(plain?.items.map((item) => item.displayName).sort(), ["10月1日", "10月2日", "10月3日"]);
});

test("place-season list composes the scene name for an unnamed record with a derived environment", async () => {
  const db = openDb();
  seedUnnamed(db);
  putEnvironment(db, "n1", {
    place_type: "water_edge",
    place_type_source: "derived",
    contact_surface: "soil",
    contact_surface_source: "derived",
  });
  const list = await readPlaceSeasonList(depsOf(db), "n1");
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.displayName, "水面と土");
  assert.equal(list?.items.find((entry) => entry.visitId === "n2")?.displayName, "10月2日");
});

test("place-season list keeps only the first scene noun when the joined name exceeds the length budget", async () => {
  const db = openDb();
  seedUnnamed(db);
  putEnvironment(db, "n1", {
    place_type: "woodland",
    place_type_source: "derived",
    surrounding_cover: "built_surface",
    surrounding_cover_source: "derived",
  });
  const list = await readPlaceSeasonList(depsOf(db), "n1");
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.displayName, "樹木・低木");
});

test("place-season list falls back to the observation date name for an unnamed record without an environment", async () => {
  const db = openDb();
  seedUnnamed(db);
  const list = await readPlaceSeasonList(depsOf(db), "n1");
  assert.equal(list?.items.find((entry) => entry.visitId === "n1")?.displayName, "10月1日");
});

test("place-season list keeps a resolved name and skips the environment lookup", async () => {
  const db = openDb();
  put(db, { id: "o1", owner: "u-a", at: autumn(1) });
  put(db, { id: "o2", owner: "u-b", at: autumn(2) });
  put(db, { id: "o3", owner: "u-c", at: autumn(3) });
  putEnvironment(db, "o1", {
    place_type: "water_edge",
    place_type_source: "derived",
    contact_surface: "soil",
    contact_surface_source: "derived",
  });
  const base = depsOf(db);
  const environmentCalls: string[] = [];
  const deps: BandDeps = {
    ...base,
    query: async (sql, values) => {
      if (sql.includes("observation_environment_records")) environmentCalls.push(sql);
      return base.query(sql, values);
    },
  };
  const list = await readPlaceSeasonList(deps, "o1");
  assert.equal(list?.items.find((entry) => entry.visitId === "o1")?.displayName, "アオサギ");
  assert.equal(environmentCalls.length, 0);
});

const coarseCellOf = (cell: string): string => {
  const [lat, lng] = cell.replace(/^cell:/, "").split(",").map(Number);
  return `cell:${(Math.round(lat! * 10) / 10).toFixed(1)},${(Math.round(lng! * 10) / 10).toFixed(1)}`;
};
const coarseDepsOf = (db: DatabaseSync): BandDeps => ({
  ...depsOf(db),
  publicRows: async () => (db.prepare("SELECT observation_id, public_cell, observed_at, taxon_label, public_area_label FROM readmodel_public_observations ORDER BY observed_at DESC").all() as unknown as BandPublicRow[]).map((row) => ({ ...row, public_cell: coarseCellOf(row.public_cell) })),
});

test("place-season does not group records whose true 1km cells differ even when the coarsened map cell matches", async () => {
  const db = openDb();
  put(db, { id: "c1", owner: "u-a", at: autumn(1), cell: "cell:34.71,137.73" });
  put(db, { id: "c2", owner: "u-b", at: autumn(2), cell: "cell:34.72,137.73" });
  put(db, { id: "c3", owner: "u-c", at: autumn(3), cell: "cell:34.73,137.74" });
  const deps = coarseDepsOf(db);
  for (const id of ["c1", "c2", "c3"]) {
    assert.equal((await callWith(deps, `/api/v1/records/${id}/place-season`, null)).status, 404, id);
    assert.equal((await callWith(deps, `/api/v1/records/${id}/count-band`, "u-x")).json.band, null, id);
  }
  db.close();
});

test("place-season groups and counts a sparse cell by its true 1km cell without returning the cell value", async () => {
  const db = openDb();
  put(db, { id: "s1", owner: "u-same", at: autumn(1), cell: "cell:34.71,137.73" });
  put(db, { id: "s2", owner: "u-same", at: autumn(2), cell: "cell:34.71,137.73" });
  put(db, { id: "s3", owner: "u-same", at: autumn(3), cell: "cell:34.71,137.73" });
  put(db, { id: "s4", owner: "u-other", at: autumn(4), cell: "cell:34.72,137.73" });
  const deps = coarseDepsOf(db);
  const band = await callWith(deps, "/api/v1/records/s3/count-band", "u-x");
  assert.equal(band.json.band.kind, "public_place_season");
  assert.equal(band.json.band.count, 3);
  const list = await callWith(deps, "/api/v1/records/s3/place-season", null);
  assert.equal(list.json.count, 3);
  assert.deepEqual(list.json.items.map((item: { visitId: string }) => item.visitId).sort(), ["s1", "s2", "s3"]);
  assert.equal((await callWith(deps, "/api/v1/records/s4/place-season", null)).status, 404);
  assert.doesNotMatch(list.text, /public_cell|cell:|34\.71|137\.73/);
  db.close();
});
