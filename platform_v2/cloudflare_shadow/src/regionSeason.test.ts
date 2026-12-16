import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import publicPresentationEntry from "./publicPresentationEntry";
import type { Env } from "./core/env";
import * as flagDef from "./flags/REGION_SEASON_ENABLED";
import { PROTOTYPE_FLAGS } from "./flags/index.generated";
import { migratedDb } from "./externalAggregation/sqliteDb.testkit";
import { pickPeakMonths, renderSeasonShelf, loadRegionCalendar, loadRegionSeason, loadMonthCounts, renderRegionCalendarPage, runPlacePeakMonthsBackfill, runScheduledRegionSeasonRefresh, REGION_SEASON_REFRESH_EVALUATED_AT_KEY, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY, PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY, PEAK_BACKFILL_LIMIT } from "./regionSeason";
import { RESERVED_REGION_SLUGS, resolveRegionSlugPath } from "./regionSlugs";

const NOW = new Date("2026-11-28T03:00:00Z");
const AREA = "浜松市";
let seq = 0;

function seed(sqlite: any) {
  for (const [id, name] of [["pA", "佐鳴湖公園"], ["pB", "連理の木の下で"], ["pC", "中田島砂丘"], ["pD", "写真なしの池"]]) {
    sqlite.prepare(`INSERT INTO places (place_id,canonical_name,canonical_name_normalized,place_kind,public_profile_status,municipality,prefecture) VALUES (?,?,?, 'park','published',?, '静岡県')`).run(id, name, name, AREA);
  }
  sqlite.prepare(`INSERT INTO places (place_id,canonical_name,canonical_name_normalized,place_kind,public_profile_status,municipality) VALUES ('pX','他市の公園','他市の公園','park','published','磐田市')`).run();
}

function rec(sqlite: any, id: string, at: string, label: string, placeId: string | null, o: { vis?: string; hidden?: number; area?: string } = {}) {
  sqlite.prepare(`INSERT INTO observations (observation_id,draft_id,owner_user_id,observed_at,taxon_label,public_cell,visibility,emergency_hidden) VALUES (?,?,?,?,?,?,?,?)`).run(id, `d-${id}-${seq++}`, "u1", at, label, "c1", o.vis ?? "public", o.hidden ?? 0);
  sqlite.prepare(`INSERT INTO readmodel_public_observations (observation_id,public_cell,observed_at,taxon_label,public_area_label) VALUES (?,?,?,?,?)`).run(id, "c1", at, label, o.area ?? AREA);
  if (placeId) sqlite.prepare(`INSERT INTO record_place_memberships (membership_id,record_id,place_id,membership_type,membership_state,derivation_source,calculation_version,public_precision) VALUES (?,?,?, 'inside','confirmed','test','v1','place')`).run(`m-${id}`, id, placeId);
}

const photosFor = (map: Record<string, string>) => async (ids: readonly string[]) => new Map(ids.filter((i) => map[i]).map((i) => [i, map[i]!]));
const never = async () => false;
const peakRows = (sqlite: any, place: string) => sqlite.prepare("SELECT month, source, evidence_count FROM place_peak_months WHERE place_id = ? ORDER BY month").all(place).map((r: any) => ({ ...r }));
const storedFingerprint = (sqlite: any, key: string): string | undefined =>
  (sqlite.prepare("SELECT value FROM backfill_state WHERE key = ?").get(key) as { value: string } | undefined)?.value;
const monthCountRows = (sqlite: any, area: string) =>
  sqlite.prepare("SELECT month, record_count, updated_at FROM region_season_month_counts WHERE area_label = ? ORDER BY month").all(area).map((r: any) => ({ ...r }));
function seedMonthCounts(sqlite: any, area: string, counts: Record<number, number>, updatedAt = NOW.toISOString()) {
  const stmt = sqlite.prepare(
    "INSERT INTO region_season_month_counts (area_label, month, record_count, updated_at) VALUES (?,?,?,?) ON CONFLICT(area_label, month) DO UPDATE SET record_count = excluded.record_count, updated_at = excluded.updated_at",
  );
  for (const [mo, n] of Object.entries(counts)) stmt.run(area, Number(mo), n, updatedAt);
}
const recordingDb = (db: any, queries: string[]) => ({
  prepare(sql: string) {
    queries.push(sql);
    return db.prepare(sql);
  },
  batch(statements: any[]) {
    return db.batch!(statements);
  },
});
function stateFailingDb(db: any, shouldFail: (op: "read" | "write" | "delete", key: string) => boolean) {
  return {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      return {
        bind(...args: unknown[]) {
          const bound = statement.bind(...(args as never[]));
          return {
            first: async () => {
              if (/^SELECT value FROM backfill_state WHERE key = \?/.test(sql) && shouldFail("read", String(args[0]))) {
                throw new Error(`forced state read failure: ${String(args[0])}`);
              }
              return bound.first();
            },
            all: () => bound.all(),
            run: async () => {
              if (/^INSERT INTO backfill_state/.test(sql) && shouldFail("write", String(args[0]))) {
                throw new Error(`forced state write failure: ${String(args[0])}`);
              }
              if (/^DELETE FROM backfill_state/.test(sql) && shouldFail("delete", String(args[0]))) {
                throw new Error(`forced state delete failure: ${String(args[0])}`);
              }
              return bound.run();
            },
          };
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
    batch(statements: any[]) {
      return db.batch!(statements);
    },
  };
}

test("flag is registered in zukan_region and off by default", () => {
  assert.equal(flagDef.flag, "REGION_SEASON_ENABLED");
  assert.equal(flagDef.lane, "zukan_region");
  assert.equal(Object.hasOwn(flagDef, "production"), false);
  assert.ok(PROTOTYPE_FLAGS.some((f) => f.flag === "REGION_SEASON_ENABLED"));
});

test("peak months: a place seen in one season only gets none; otherwise top months with at least 2 records", () => {
  assert.deepEqual(pickPeakMonths(new Map([[10, 4], [11, 5], [9, 3]])), []);
  assert.deepEqual(pickPeakMonths(new Map([[11, 3], [4, 2], [7, 1]])), [4, 11]);
  assert.deepEqual(pickPeakMonths(new Map([[11, 1], [4, 1]])), []);
});

test("peak months backfill: off by default, records-only, never overwrites human rows, does not rescan unchanged places", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2025-11-03", "2025-11-10", "2026-11-12"]) rec(sqlite, `a-n-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  for (const d of ["2026-04-03", "2026-04-09"]) rec(sqlite, `a-a-${d}`, `${d}T10:00:00+09:00`, "ツバメ", "pA");
  rec(sqlite, "a-j", "2026-07-01T10:00:00+09:00", "セミ", "pA");
  for (const d of ["2025-11-03", "2026-11-04", "2026-11-05"]) rec(sqlite, `b-n-${d}`, `${d}T10:00:00+09:00`, "カエデ", "pB");
  rec(sqlite, "a-priv", "2026-04-20T10:00:00+09:00", "ヒバリ", "pA", { vis: "private" });
  sqlite.prepare("INSERT INTO place_peak_months (place_id, month, source, evidence_count) VALUES ('pA', 11, 'human', 99)").run();
  const off = await runPlacePeakMonthsBackfill({ OBS_DB: db as never });
  assert.equal(off.scanned, 0);
  const r = await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never });
  assert.equal(r.scanned, 2);
  assert.equal(r.assigned, 1);
  assert.deepEqual(peakRows(sqlite, "pA").filter((x: any) => x.month > 0), [
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "human", evidence_count: 99 },
  ]);
  assert.deepEqual(peakRows(sqlite, "pB").filter((x: any) => x.month > 0), []);
  assert.equal((await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never })).scanned, 0);
});

test("peak months backfill: runs its comparison query every time and only writes when counts differ", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2025-11-03", "2025-11-10", "2026-04-03", "2026-04-09"]) {
    rec(sqlite, `g-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  const observationColumns = (sqlite.prepare("PRAGMA table_info(observations)").all() as Array<{ name: string }>)
    .map((column) => column.name);
  assert.equal(observationColumns.includes("updated_at"), false);

  assert.deepEqual(
    await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }),
    { scanned: 1, assigned: 1 },
  );
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);

  const queries: string[] = [];
  const skipped = await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, queries) as never });
  assert.deepEqual(skipped, { scanned: 0, assigned: 0 });
  assert.equal(queries.some((query) => query.includes("WITH rec")), true);
  assert.equal(queries.some((query) => /INSERT INTO place_peak_months|DELETE FROM place_peak_months/i.test(query)), false);

  rec(sqlite, "g-2025-11-12", "2025-11-12T10:00:00+09:00", "カモ", "pA");
  queries.length = 0;

  assert.deepEqual(
    await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, queries) as never }),
    { scanned: 1, assigned: 1 },
  );
  assert.equal(queries.some((query) => query.includes("place_peak_months")), true);
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);
});

test("peak months backfill: a full limit batch completes across scheduled runs without a fingerprint", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const placeStatement = sqlite.prepare(
    `INSERT INTO places (place_id,canonical_name,canonical_name_normalized,place_kind,public_profile_status,municipality,prefecture) VALUES (?,?,?, 'park','published',?, '静岡県')`,
  );
  for (let i = 0; i < PEAK_BACKFILL_LIMIT + 1; i += 1) {
    const id = `bulk-${String(i).padStart(3, "0")}`;
    placeStatement.run(id, `公園${i}`, `公園${i}`, AREA);
    rec(sqlite, `bulk-rec-${i}`, "2026-11-05T10:00:00+09:00", "カモ", id);
  }

  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0),
    { areas: 1, rows: 1 },
  );
  const processedPeaks = () =>
    (sqlite.prepare("SELECT COUNT(*) AS n FROM place_peak_months WHERE source = 'records' AND month = 0").get() as { n: number }).n;
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT);
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);

  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT);

  const T2 = new Date(T0.getTime() + 31 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T2),
    { areas: 0, rows: 0 },
  );
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT + 1);
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);

  assert.equal((await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never })).scanned, 0);
});

test("peak months backfill: a distribution-only change in a later page is found across scheduled runs", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const placeCount = PEAK_BACKFILL_LIMIT + 5;
  const placeStatement = sqlite.prepare(
    `INSERT INTO places (place_id,canonical_name,canonical_name_normalized,place_kind,public_profile_status,municipality,prefecture) VALUES (?,?,?, 'park','published',?, '静岡県')`,
  );
  const target = `bulk-${String(placeCount - 1).padStart(3, "0")}`;
  for (let i = 0; i < placeCount; i += 1) {
    const id = `bulk-${String(i).padStart(3, "0")}`;
    placeStatement.run(id, `公園${i}`, `公園${i}`, AREA);
    if (id === target) {
      for (const d of ["01", "02", "03", "04"]) rec(sqlite, `later-${d}`, `2026-11-${d}T10:00:00+09:00`, "カモ", id);
    } else {
      rec(sqlite, `page-rec-${i}`, "2026-11-05T10:00:00+09:00", "カモ", id);
    }
  }
  const processedPeaks = () =>
    (sqlite.prepare("SELECT COUNT(*) AS n FROM place_peak_months WHERE source = 'records' AND month = 0").get() as { n: number }).n;
  const fullScanAt = () => storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY);

  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0),
    { areas: 1, rows: 1 },
  );
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT);
  assert.equal(fullScanAt(), undefined);
  assert.deepEqual(peakRows(sqlite, target), []);

  const T1 = new Date(T0.getTime() + 31 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(processedPeaks(), placeCount);
  assert.equal(fullScanAt(), T1.toISOString());
  assert.deepEqual(peakRows(sqlite, target), [{ month: 0, source: "records", evidence_count: 4 }]);

  for (const d of ["01", "02"]) {
    sqlite
      .prepare("UPDATE readmodel_public_observations SET observed_at = ? WHERE observation_id = ?")
      .run(`2026-04-${d}T10:00:00+09:00`, `later-${d}`);
  }

  const T2 = new Date(T1.getTime() + 24 * 60 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T2),
    { areas: 0, rows: 0 },
  );
  assert.equal(fullScanAt(), T1.toISOString());
  assert.deepEqual(peakRows(sqlite, target), [{ month: 0, source: "records", evidence_count: 4 }]);

  const T3 = new Date(T2.getTime() + 31 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T3),
    { areas: 0, rows: 0 },
  );
  assert.equal(fullScanAt(), T3.toISOString());
  assert.deepEqual(peakRows(sqlite, target), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
});

test("peak months backfill: a failed write is not success and retries next time", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2025-11-03", "2025-11-10", "2026-04-03", "2026-04-09"]) {
    rec(sqlite, `f-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  const broken = {
    prepare(sql: string) {
      return db.prepare(sql);
    },
    async batch(): Promise<unknown> {
      throw new Error("batch failed");
    },
  };
  await assert.rejects(
    () => runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: broken as never }),
    /batch failed/,
  );
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);
  assert.deepEqual(peakRows(sqlite, "pA"), []);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: broken as never }, T0),
    /batch failed/,
  );
  assert.deepEqual(peakRows(sqlite, "pA"), []);
  assert.deepEqual(monthCountRows(sqlite, AREA), []);
  assert.deepEqual(
    await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }),
    { scanned: 1, assigned: 1 },
  );
  assert.equal(storedFingerprint(sqlite, "place_peak_months"), undefined);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
});

test("peak months backfill: a membership-only change updates peaks even when the region fingerprint is unchanged", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09"]) rec(sqlite, `pm-a-${d}`, `${d}T10:00:00+09:00`, "ツバメ", "pA");
  for (const d of ["2025-11-03", "2026-11-12"]) rec(sqlite, `pm-n-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0),
    { areas: 1, rows: 2 },
  );
  assert.deepEqual(peakRows(sqlite, "pA").filter((x: any) => x.month > 0), [
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);

  sqlite.prepare("UPDATE record_place_memberships SET place_id = 'pB' WHERE record_id = ?").run("pm-n-2026-11-12");
  const T1 = new Date(T0.getTime() + 31 * 60_000);
  const scheduledQueries: string[] = [];
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, scheduledQueries) as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(scheduledQueries.some((q) => /GROUP BY area, mo/i.test(q)), false);
  assert.equal(scheduledQueries.some((q) => q.includes("region_season_month_counts")), false);
  assert.equal(scheduledQueries.some((q) => q.includes("WITH rec")), true);
  assert.deepEqual(peakRows(sqlite, "pA").filter((x: any) => x.month > 0), [
    { month: 4, source: "records", evidence_count: 2 },
  ]);
  assert.deepEqual(peakRows(sqlite, "pA").filter((x: any) => x.month === 0), [
    { month: 0, source: "records", evidence_count: 3 },
  ]);
  assert.deepEqual(peakRows(sqlite, "pB"), [
    { month: 0, source: "records", evidence_count: 1 },
  ]);
});

test("peak months backfill: a boundary-only change updates peaks even when the region fingerprint is unchanged", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  const at = (id: string, d: string) => {
    rec(sqlite, id, `${d}T10:00:00+09:00`, "カモ", null);
    sqlite.prepare("UPDATE observations SET exact_lat = ?, exact_lng = ? WHERE observation_id = ?").run(34.05, 137.05, id);
  };
  for (const d of ["2026-04-03", "2026-04-09", "2025-11-03", "2026-11-12"]) at(`pb-${d}`, d);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0),
    { areas: 1, rows: 2 },
  );
  assert.deepEqual(peakRows(sqlite, "pA"), []);

  sqlite.prepare(
    `INSERT INTO place_boundaries (boundary_id,place_id,geometry_kind,boundary_geojson,source_type,is_primary,bbox_west,bbox_south,bbox_east,bbox_north)
     VALUES ('bA','pA','polygon','{}','test',1,137.0,34.0,137.1,34.1)`,
  ).run();
  const T1 = new Date(T0.getTime() + 31 * 60_000);
  const scheduledQueries: string[] = [];
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, scheduledQueries) as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(scheduledQueries.some((q) => /GROUP BY area, mo/i.test(q)), false);
  assert.equal(scheduledQueries.some((q) => q.includes("WITH rec")), true);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
});

test("season shelf: only this month's places, one card per photo, gated records skipped, no shelf at 0", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "ra1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "ra0", "2026-11-01T09:00:00+09:00", "オオバン", "pA");
  rec(sqlite, "rb1", "2026-11-20T09:00:00+09:00", "カエデ", "pB");
  rec(sqlite, "rc1", "2026-11-03T09:00:00+09:00", "ヒヨドリ", "pC");
  rec(sqlite, "rd1", "2026-11-05T09:00:00+09:00", "メダカ", "pD");
  rec(sqlite, "rpriv", "2026-11-25T09:00:00+09:00", "ひみつ", "pA", { vis: "private" });
  rec(sqlite, "rhid", "2026-11-26T09:00:00+09:00", "ひみつ2", "pA", { hidden: 1 });
  const peak = sqlite.prepare("INSERT INTO place_peak_months (place_id, month, source, evidence_count) VALUES (?,?, 'records', ?)");
  peak.run("pA", 11, 9); peak.run("pB", 11, 8); peak.run("pC", 11, 7); peak.run("pD", 11, 6); peak.run("pA", 4, 5); peak.run("pX", 11, 50);
  seedMonthCounts(sqlite, AREA, { 11: 5 });
  const photos = photosFor({ ra1: "/m/shared.jpg", rb1: "/m/shared.jpg", ra0: "/m/a0.jpg", rc1: "/m/c1.jpg", rpriv: "/m/p.jpg", rhid: "/m/h.jpg" });
  const data = await loadRegionSeason(db as never, AREA, NOW, photos, never);
  assert.equal(data.month, 11);
  assert.deepEqual(data.cards.map((c) => c.placeId), ["pA", "pC"]);
  assert.equal(new Set(data.cards.map((c) => c.photoUrl)).size, data.cards.length);
  assert.equal(data.cards[0]!.observationId, "ra1");
  assert.equal(data.cards[0]!.label, "カモ");
  const gated = await loadRegionSeason(db as never, AREA, NOW, photos, async (id) => id === "ra1");
  assert.equal(gated.cards[0]!.observationId, "ra0");
  const html = renderSeasonShelf("ja", "/ja/regions/jp/shizuoka/hamamatsu", "/ja", data, AREA);
  assert.match(html, /data-region-shelf="season"/);
  assert.match(html, /data-region-calendar-month="11" aria-current="true"/);
  assert.match(html, /\/calendar\/11/);
  assert.doesNotMatch(html, /data-region-calendar-month="3"[^>]*href/);
  assert.equal((html.match(/shared\.jpg/g) ?? []).length, 1);
  const none = await loadRegionSeason(db as never, AREA, NOW, async () => new Map(), never);
  assert.equal(none.cards.length, 0);
  assert.doesNotMatch(renderSeasonShelf("ja", "/b", "/ja", none, AREA), /data-region-shelf="season"/);
  assert.equal(renderSeasonShelf("ja", "/b", "/ja", null, AREA), "");
});

test("calendar: same place this year and before becomes a pair, the rest are finds, no photo twice; empty month points to nearest", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "n1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "o1", "2025-11-10T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "n2", "2026-11-20T09:00:00+09:00", "カエデ", "pB");
  rec(sqlite, "n3", "2026-11-03T09:00:00+09:00", "ヒヨドリ", "pC");
  rec(sqlite, "n4", "2026-11-04T09:00:00+09:00", "ヒヨドリ", "pC");
  rec(sqlite, "npriv", "2026-11-25T09:00:00+09:00", "ひみつ", "pB", { vis: "private" });
  rec(sqlite, "apr", "2026-04-02T09:00:00+09:00", "ツバメ", "pA");
  rec(sqlite, "other", "2026-11-02T09:00:00+09:00", "他市の鳥", null, { area: "磐田市" });
  const photos = photosFor({ n1: "/m/n1.jpg", o1: "/m/o1.jpg", n2: "/m/n2.jpg", n3: "/m/n3.jpg", npriv: "/m/priv.jpg" });
  seedMonthCounts(sqlite, AREA, { 4: 1, 11: 5 });
  const data = await loadRegionCalendar(db as never, AREA, 11, NOW, photos, never);
  assert.equal(data.pairs.length, 1);
  assert.equal(data.pairs[0]!.placeId, "pA");
  assert.equal(data.pairs[0]!.thisYear.id, "n1");
  assert.equal(data.pairs[0]!.before.id, "o1");
  assert.deepEqual(data.finds.map((f) => f.id).sort(), ["n2", "n4"]);
  assert.ok(!data.finds.some((f) => f.id === "npriv" || f.id === "other"));
  const html = renderRegionCalendarPage({ data, lang: "ja", authenticated: false });
  assert.match(html, /<title>浜松市の観察暦 11月 \| ZUKAN<\/title>/);
  assert.match(html, /data-region-calendar-pair="pA"/);
  assert.match(html, /今年・11月/);
  assert.match(html, /去年・11月/);
  assert.match(html, /今月の発見/);
  const urls = html.match(/<img src="\/m\/[a-z0-9]+\.jpg/g) ?? [];
  assert.equal(new Set(urls).size, urls.length);
  assert.doesNotMatch(html, /priv\.jpg/);
  const empty = await loadRegionCalendar(db as never, AREA, 2, NOW, photos, never);
  assert.deepEqual(empty.nearest, [4, 11]);
  const emptyHtml = renderRegionCalendarPage({ data: empty, lang: "ja", authenticated: false });
  assert.match(emptyHtml, /data-region-calendar-other="4"/);
  assert.match(emptyHtml, /\/calendar\/4"/);
});

test("regionSlugs: calendar is reserved so /calendar/<m> never resolves as a region", () => {
  assert.ok(RESERVED_REGION_SLUGS.includes("calendar"));
  assert.equal(resolveRegionSlugPath(["jp", "shizuoka", "hamamatsu", "calendar"], "2026-11-28"), null);
  assert.equal(resolveRegionSlugPath(["jp", "shizuoka", "hamamatsu", "calendar", "11"], "2026-11-28"), null);
  assert.equal(resolveRegionSlugPath(["jp", "shizuoka", "hamamatsu"], "2026-11-28")?.kind, "current");
});

test("routes: flag off changes nothing; on serves the calendar month page and the month strip", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  const month = new Date(Date.now() + 9 * 3600000).getUTCMonth() + 1;
  const year = new Date(Date.now() + 9 * 3600000).getUTCFullYear();
  const mm = String(month).padStart(2, "0");
  rec(sqlite, "r1", `${year}-${mm}-02T09:00:00+09:00`, "カモ", "pA");
  rec(sqlite, "r2", `${year - 1}-${mm}-02T09:00:00+09:00`, "カモ", "pA");
  seedMonthCounts(sqlite, AREA, { [month]: 2 });
  const base = { ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db } as unknown as Env;
  const rollouts = (state: string) => JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" }, REGION_SEASON_ENABLED: { state } });
  const get = (path: string, state: string) => worker.fetch(new Request(`https://zukan.earth${path}`), { ...base, ZUKAN_FEATURE_ROLLOUTS: rollouts(state) } as unknown as Env, undefined as never);
  const off = await get("/ja/regions/jp/shizuoka/hamamatsu", "off");
  assert.equal(off.status, 200);
  const offHtml = await off.text();
  assert.doesNotMatch(offHtml, /data-region-shelf="calendar"/);
  assert.doesNotMatch(offHtml, /data-region-shelf="season"/);
  assert.notEqual((await get(`/ja/regions/jp/shizuoka/hamamatsu/calendar/${month}`, "off")).status, 200);
  const on = await get("/ja/regions/jp/shizuoka/hamamatsu", "all");
  const onHtml = await on.text();
  assert.doesNotMatch(onHtml, /data-region-shelf="calendar"/);
  assert.doesNotMatch(onHtml, /data-region-shelf="season"/);
  const sp = await get("/ja/regions/jp/shizuoka/hamamatsu/species", "all");
  assert.equal(sp.status, 200);
  const spHtml = await sp.text();
  assert.match(spHtml, /data-region-shelf="calendar"/);
  assert.match(spHtml, new RegExp(`/ja/regions/jp/shizuoka/hamamatsu/calendar/${month}"`));
  const page = await get(`/ja/regions/jp/shizuoka/hamamatsu/calendar/${month}`, "all");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /data-region-calendar-month-page=/);
  assert.equal((await get("/ja/regions/jp/shizuoka/hamamatsu/calendar/13", "all")).status === 200, false);
});

test("records link to places by boundary box without memberships; protected records are not linked", async (t) => {
  const { db, sqlite } = migratedDb();
  sqlite.exec("DELETE FROM record_place_memberships");
  t.after(() => sqlite.close());
  seed(sqlite);
  sqlite.prepare(`INSERT INTO place_boundaries (boundary_id,place_id,geometry_kind,boundary_geojson,source_type,is_primary,bbox_west,bbox_south,bbox_east,bbox_north) VALUES ('bA','pA','polygon','{}','test',1,137.0,34.0,137.1,34.1)`).run();
  const at = (id: string, d: string, lat: number, lng: number, ctx?: { risk?: string; prec?: string; aud?: string }) => {
    rec(sqlite, id, `${d}T10:00:00+09:00`, "カモ", null);
    sqlite.prepare("UPDATE observations SET exact_lat = ?, exact_lng = ? WHERE observation_id = ?").run(lat, lng, id);
    if (ctx) sqlite.prepare(`INSERT INTO civic_observation_contexts (context_id,visit_id,audience_scope,public_precision,risk_lane) VALUES (?,?,?,?,?)`).run(`c-${id}`, id, ctx.aud ?? "public", ctx.prec ?? "municipality", ctx.risk ?? "normal");
  };
  for (const d of ["2025-11-03", "2026-11-10"]) at(`in-n-${d}`, d, 34.05, 137.05);
  for (const d of ["2026-04-03", "2026-04-09"]) at(`in-a-${d}`, d, 34.05, 137.05, {});
  at("rare-1", "2026-07-01", 34.05, 137.05, { risk: "rare_sensitive" });
  at("rare-2", "2026-07-02", 34.05, 137.05, { prec: "hidden" });
  at("rare-3", "2026-07-03", 34.05, 137.05, { aud: "private" });
  at("out-1", "2026-07-04", 35.0, 138.0);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM record_place_memberships").get() as { n: number }).n, 0);
  seedMonthCounts(sqlite, AREA, { 7: 1, 11: 2 });
  const r = await runPlacePeakMonthsBackfill({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never });
  assert.deepEqual([r.scanned, r.assigned], [1, 1]);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
  const photos = photosFor({ "in-n-2026-11-10": "/m/n.jpg", "rare-1": "/m/r.jpg" });
  const data = await loadRegionSeason(db as never, AREA, NOW, photos, never);
  assert.deepEqual(data.cards.map((c) => c.placeId), ["pA"]);
  assert.equal(data.cards[0]!.observationId, "in-n-2026-11-10");
  const cal = await loadRegionCalendar(db as never, AREA, 11, NOW, photos, never);
  assert.ok(cal.finds.every((f) => f.placeName === "佐鳴湖公園"));
  assert.equal(cal.monthCounts[6], 1);
});

test("season shelf fallback: places with a record in this month fill in after peak places, max 3, no photo twice, protected skipped", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "a1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "b1", "2025-11-20T09:00:00+09:00", "カエデ", "pB");
  rec(sqlite, "b2", "2024-11-02T09:00:00+09:00", "カエデ", "pB");
  rec(sqlite, "c1", "2025-11-03T09:00:00+09:00", "ヒヨドリ", "pC");
  rec(sqlite, "d1", "2025-11-05T09:00:00+09:00", "メダカ", "pD");
  rec(sqlite, "x1", "2025-11-06T09:00:00+09:00", "他市", "pX");
  rec(sqlite, "bpriv", "2026-11-25T09:00:00+09:00", "ひみつ", "pC", { vis: "private" });
  const photos = photosFor({ a1: "/m/a1.jpg", b1: "/m/shared.jpg", b2: "/m/b2.jpg", c1: "/m/shared.jpg", d1: "/m/d1.jpg", x1: "/m/x1.jpg", bpriv: "/m/p.jpg" });
  const none = await loadRegionSeason(db as never, AREA, NOW, photos, never);
  assert.equal(none.cards.length, 3);
  assert.ok(none.cards.every((c) => c.kind === "month"));
  assert.equal(none.cards[0]!.placeId, "pB");
  assert.ok(!none.cards.some((c) => c.placeId === "pX" || c.observationId === "bpriv"));
  assert.equal(new Set(none.cards.map((c) => c.photoUrl)).size, none.cards.length);
  sqlite.prepare("INSERT INTO place_peak_months (place_id, month, source, evidence_count) VALUES ('pD', 11, 'records', 3)").run();
  const mixed = await loadRegionSeason(db as never, AREA, NOW, photos, never);
  assert.equal(mixed.cards.length, 3);
  assert.deepEqual([mixed.cards[0]!.placeId, mixed.cards[0]!.kind], ["pD", "peak"]);
  assert.ok(mixed.cards.slice(1).every((c) => c.kind === "month"));
  assert.equal(new Set(mixed.cards.map((c) => c.photoUrl)).size, 3);
  const html = renderSeasonShelf("ja", "/ja/regions/jp/shizuoka/hamamatsu", "/ja", mixed, AREA);
  assert.match(html, /11月に記録あり（2025年）/);
  const zero = await loadRegionSeason(db as never, AREA, NOW, async () => new Map(), never);
  assert.equal(zero.cards.length, 0);
});

test("calendar: a month with a counted record never says there are no records (count and page agree)", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "u1n", "2026-11-12T09:00:00+09:00", "", "pA");
  seedMonthCounts(sqlite, AREA, { 11: 1 });
  const data = await loadRegionCalendar(db as never, AREA, 11, NOW, photosFor({}), never);
  assert.equal(data.monthCounts[10], 1);
  assert.equal(data.finds.length, 1);
  assert.equal(data.finds[0]!.placeId, "pA");
  const html = renderRegionCalendarPage({ data, lang: "ja", authenticated: false });
  assert.doesNotMatch(html, /この月の記録はまだありません/);
  assert.match(html, /名前をまだ決めていない記録/);
  assert.match(html, /data-region-calendar-find-place="pA"/);
  const blockedData = await loadRegionCalendar(db as never, AREA, 11, NOW, photosFor({}), async () => true);
  const blockedHtml = renderRegionCalendarPage({ data: blockedData, lang: "ja", authenticated: false });
  assert.doesNotMatch(blockedHtml, /この月の記録はまだありません/);
  assert.match(blockedHtml, /この月の記録は1件あります/);
});

test("month counts: read only the materialized table, at most 12 rows, no aggregate, absent area is zeros", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "mc1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "mc2", "2026-04-03T09:00:00+09:00", "ツバメ", "pA");
  const queries: string[] = [];
  const zeros = await loadMonthCounts(recordingDb(db, queries) as never, AREA);
  assert.deepEqual(zeros, new Array(12).fill(0));
  assert.equal(queries.length, 1);
  assert.match(queries[0]!, /FROM region_season_month_counts/);
  assert.equal(queries.some((q) => /readmodel_public_observations|GROUP BY|COUNT\(/i.test(q)), false);

  seedMonthCounts(sqlite, AREA, { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 12 });
  queries.length = 0;
  const counts = await loadMonthCounts(recordingDb(db, queries) as never, AREA);
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(queries.length, 1);
  assert.match(queries[0]!, /FROM region_season_month_counts/);
  assert.equal(queries.some((q) => /readmodel_public_observations|GROUP BY|COUNT\(/i.test(q)), false);
});

test("display path: materialized counts drive the shelf and calendar without aggregate reads; missing materialization is no data", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "dp1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "dp2", "2025-11-10T09:00:00+09:00", "カモ", "pA");
  rec(sqlite, "dp3", "2026-11-20T09:00:00+09:00", "カエデ", "pB");
  rec(sqlite, "dp-other", "2026-11-02T09:00:00+09:00", "別の鳥", null, { area: "記録のない市" });
  seedMonthCounts(sqlite, AREA, { 11: 3 });
  sqlite.prepare("INSERT INTO place_peak_months (place_id, month, source, evidence_count) VALUES ('pA', 11, 'records', 3)").run();
  const photos = photosFor({ dp1: "/m/dp1.jpg", dp2: "/m/dp2.jpg", dp3: "/m/dp3.jpg" });
  const queries: string[] = [];
  const dbRec = recordingDb(db, queries);
  const shelf = await loadRegionSeason(dbRec as never, AREA, NOW, photos, never);
  assert.equal(shelf.monthCounts[10], 3);
  assert.deepEqual(shelf.cards.map((c) => c.placeId), ["pA", "pB"]);
  assert.equal(queries.some((q) => /GROUP BY|COUNT\(/i.test(q)), false);
  assert.equal(queries.filter((q) => q.includes("region_season_month_counts")).length, 1);
  queries.length = 0;
  const cal = await loadRegionCalendar(dbRec as never, AREA, 11, NOW, photos, never);
  assert.equal(cal.monthCounts[10], 3);
  assert.equal(cal.pairs.length, 1);
  assert.equal(cal.pairs[0]!.placeId, "pA");
  assert.equal(queries.some((q) => /GROUP BY|COUNT\(/i.test(q)), false);
  assert.equal(queries.filter((q) => q.includes("region_season_month_counts")).length, 1);

  queries.length = 0;
  const missingShelf = await loadRegionSeason(dbRec as never, "記録のない市", NOW, photos, never);
  assert.deepEqual(missingShelf.monthCounts, new Array(12).fill(0));
  assert.equal(queries.some((q) => /GROUP BY|COUNT\(/i.test(q)), false);
  queries.length = 0;
  const missingCal = await loadRegionCalendar(dbRec as never, "記録のない市", 11, NOW, photos, never);
  assert.deepEqual(missingCal.monthCounts, new Array(12).fill(0));
  assert.deepEqual(missingCal.pairs, []);
  assert.deepEqual(missingCal.finds, []);
  assert.deepEqual(missingCal.nearest, []);
  assert.equal(queries.some((q) => /GROUP BY|COUNT\(/i.test(q)), false);
  const missingHtml = renderRegionCalendarPage({ data: missingCal, lang: "ja", authenticated: false });
  assert.match(missingHtml, /この月の記録はまだありません/);
});

test("scheduled season refresh: materializes month counts and peaks together, skips unchanged input, updates on change", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09"]) rec(sqlite, `rs-a-${d}`, `${d}T10:00:00+09:00`, "ツバメ", "pA");
  for (const d of ["2025-11-03", "2026-11-12"]) rec(sqlite, `rs-n-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  for (const d of ["2025-11-03", "2026-11-04", "2026-11-05"]) rec(sqlite, `rs-b-${d}`, `${d}T10:00:00+09:00`, "カエデ", "pB");
  rec(sqlite, "rs-x", "2026-11-02T10:00:00+09:00", "他市の鳥", "pX", { area: "磐田市" });
  rec(sqlite, "rs-priv", "2026-11-20T10:00:00+09:00", "ひみつ", "pA", { vis: "private" });
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  const T2 = new Date("2026-11-28T03:31:00.000Z");
  const queries: string[] = [];
  const first = await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, queries) as never }, T0);
  assert.deepEqual(first, { areas: 2, rows: 3 });
  assert.deepEqual(monthCountRows(sqlite, AREA), [
    { month: 4, record_count: 2, updated_at: T0.toISOString() },
    { month: 11, record_count: 5, updated_at: T0.toISOString() },
  ]);
  assert.deepEqual(monthCountRows(sqlite, "磐田市"), [
    { month: 11, record_count: 1, updated_at: T0.toISOString() },
  ]);
  assert.equal(queries.some((q) => /GROUP BY area, mo/i.test(q)), true);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);

  const unchangedQueries: string[] = [];
  const unchanged = await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, unchangedQueries) as never }, T2);
  assert.deepEqual(unchanged, { areas: 0, rows: 0 });
  assert.equal(unchangedQueries.some((q) => /GROUP BY area, mo/i.test(q)), false);
  assert.equal(unchangedQueries.some((q) => q.includes("region_season_month_counts")), false);
  assert.equal(unchangedQueries.some((q) => q.includes("WITH rec")), true);
  assert.equal(monthCountRows(sqlite, AREA)[1]!.updated_at, T0.toISOString());
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T2.toISOString());

  rec(sqlite, "rs-new", "2026-11-20T10:00:00+09:00", "カモ", "pA");
  const T3 = new Date(T2.getTime() + 31 * 60_000);
  const changedQueries: string[] = [];
  const changed = await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, changedQueries) as never }, T3);
  assert.deepEqual(changed, { areas: 2, rows: 3 });
  assert.equal(changedQueries.some((q) => /GROUP BY area, mo/i.test(q)), true);
  assert.deepEqual(monthCountRows(sqlite, AREA), [
    { month: 4, record_count: 2, updated_at: T3.toISOString() },
    { month: 11, record_count: 6, updated_at: T3.toISOString() },
  ]);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 5 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 3 },
  ]);
});

test("scheduled season refresh: does not re-evaluate within 30 minutes, evaluates after", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "rr1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0);
  assert.deepEqual(monthCountRows(sqlite, AREA), [{ month: 11, record_count: 1, updated_at: T0.toISOString() }]);
  rec(sqlite, "rr2", "2026-11-13T09:00:00+09:00", "カモ", "pA");
  const early = new Date(T0.getTime() + 10 * 60_000);
  const earlyQueries: string[] = [];
  const skipped = await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, earlyQueries) as never }, early);
  assert.deepEqual(skipped, { areas: 0, rows: 0 });
  assert.equal(earlyQueries.length, 1);
  assert.match(earlyQueries[0]!, /SELECT value FROM backfill_state WHERE key = \?/);
  assert.deepEqual(monthCountRows(sqlite, AREA), [{ month: 11, record_count: 1, updated_at: T0.toISOString() }]);
  assert.deepEqual(peakRows(sqlite, "pA"), [{ month: 0, source: "records", evidence_count: 1 }]);
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T0.toISOString());
  const late = new Date(T0.getTime() + 31 * 60_000);
  const lateQueries: string[] = [];
  const evaluated = await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: recordingDb(db, lateQueries) as never }, late);
  assert.deepEqual(evaluated, { areas: 1, rows: 1 });
  assert.equal(lateQueries.some((q) => /GROUP BY area, mo/i.test(q)), true);
  assert.deepEqual(monthCountRows(sqlite, AREA), [{ month: 11, record_count: 2, updated_at: late.toISOString() }]);
  assert.deepEqual(peakRows(sqlite, "pA"), [{ month: 0, source: "records", evidence_count: 2 }]);
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), late.toISOString());
});

test("scheduled season refresh: an evaluation state read failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "rf1", "2026-04-03T09:00:00+09:00", "ツバメ", "pA");
  rec(sqlite, "rf2", "2026-04-09T09:00:00+09:00", "ツバメ", "pA");
  rec(sqlite, "rf3", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  let failRead = true;
  const failing = stateFailingDb(db, (op, key) => failRead && op === "read" && key === REGION_SEASON_REFRESH_EVALUATED_AT_KEY);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T0),
    /forced state read failure/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.deepEqual(monthCountRows(sqlite, AREA), []);
  assert.deepEqual(peakRows(sqlite, "pA"), []);

  failRead = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T1),
    { areas: 1, rows: 2 },
  );
  assert.deepEqual(monthCountRows(sqlite, AREA), [
    { month: 4, record_count: 2, updated_at: T1.toISOString() },
    { month: 11, record_count: 1, updated_at: T1.toISOString() },
  ]);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 3 },
    { month: 4, source: "records", evidence_count: 2 },
  ]);
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
});

test("scheduled season refresh: a cursor read failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09", "2025-11-03", "2026-11-12"]) {
    rec(sqlite, `cursor-read-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  let failRead = true;
  const failing = stateFailingDb(db, (op, key) => failRead && op === "read" && key === PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T0),
    /forced state read failure/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.deepEqual(peakRows(sqlite, "pA"), []);

  failRead = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
});

test("scheduled season refresh: a cursor write failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  const placeStatement = sqlite.prepare(
    `INSERT INTO places (place_id,canonical_name,canonical_name_normalized,place_kind,public_profile_status,municipality,prefecture) VALUES (?,?,?, 'park','published',?, '静岡県')`,
  );
  for (let i = 0; i < PEAK_BACKFILL_LIMIT + 1; i += 1) {
    const id = `cursor-write-${String(i).padStart(3, "0")}`;
    placeStatement.run(id, `公園${i}`, `公園${i}`, AREA);
    rec(sqlite, `cursor-write-rec-${i}`, "2026-11-05T10:00:00+09:00", "カモ", id);
  }
  const processedPeaks = () =>
    (sqlite.prepare("SELECT COUNT(*) AS n FROM place_peak_months WHERE source = 'records' AND month = 0").get() as { n: number }).n;
  let failWrite = true;
  const failing = stateFailingDb(db, (op, key) => failWrite && op === "write" && key === PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T0),
    /forced state write failure/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY), undefined);
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT);

  failWrite = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY), `cursor-write-${String(PEAK_BACKFILL_LIMIT - 1).padStart(3, "0")}`);

  const T2 = new Date(T1.getTime() + 31 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T2),
    { areas: 0, rows: 0 },
  );
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), T2.toISOString());
  assert.equal(processedPeaks(), PEAK_BACKFILL_LIMIT + 1);
});

test("scheduled season refresh: a cursor clear failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "cursor-clear-1", "2026-11-12T10:00:00+09:00", "カモ", "pA");
  sqlite.prepare("INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?)").run(
    PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY,
    "aaa",
    "2026-11-27T03:00:00.000Z",
  );
  let failDelete = true;
  const failing = stateFailingDb(db, (op, key) => failDelete && op === "delete" && key === PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T0),
    /forced state delete failure/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), undefined);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY), "aaa");

  failDelete = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), T1.toISOString());
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_CURSOR_KEY), undefined);
  assert.deepEqual(peakRows(sqlite, "pA"), [{ month: 0, source: "records", evidence_count: 1 }]);
});

test("scheduled season refresh: a full scan completion write failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "full-scan-1", "2026-11-12T10:00:00+09:00", "カモ", "pA");
  let failWrite = true;
  const failing = stateFailingDb(db, (op, key) => failWrite && op === "write" && key === PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY);
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T0),
    /forced state write failure/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), undefined);

  failWrite = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: failing as never }, T1),
    { areas: 0, rows: 0 },
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), T1.toISOString());
  assert.deepEqual(peakRows(sqlite, "pA"), [{ month: 0, source: "records", evidence_count: 1 }]);
});

test("scheduled season refresh: a month counts failure is not success and retries on the next run", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  rec(sqlite, "mf1", "2026-11-12T09:00:00+09:00", "カモ", "pA");
  let failMonth = true;
  const wrap = (sql: string, base: any): any => ({
    __sql: sql,
    bind(...args: unknown[]) {
      return wrap(sql, base.bind(...(args as never[])));
    },
    first: () => base.first(),
    all: () => base.all(),
    run: () => base.run?.(),
  });
  const monthFailing = {
    prepare(sql: string) {
      return wrap(sql, db.prepare(sql));
    },
    async batch(statements: any[]) {
      if (failMonth && statements.some((s) => String(s?.__sql ?? "").includes("region_season_month_counts"))) {
        throw new Error("month batch failed");
      }
      return db.batch!(statements);
    },
  };
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await assert.rejects(
    () => runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: monthFailing as never }, T0),
    /month batch failed/,
  );
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), undefined);
  assert.deepEqual(monthCountRows(sqlite, AREA), []);
  assert.deepEqual(peakRows(sqlite, "pA"), []);

  failMonth = false;
  const T1 = new Date(T0.getTime() + 5 * 60_000);
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: monthFailing as never }, T1),
    { areas: 1, rows: 1 },
  );
  assert.deepEqual(monthCountRows(sqlite, AREA), [
    { month: 11, record_count: 1, updated_at: T1.toISOString() },
  ]);
  assert.equal(storedFingerprint(sqlite, REGION_SEASON_REFRESH_EVALUATED_AT_KEY), T1.toISOString());
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 1 },
  ]);
});

test("peak months backfill: a distribution-only change is picked up by the 24h full scan", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09", "2025-11-03", "2026-11-12"]) {
    rec(sqlite, `dist-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0),
    { areas: 1, rows: 2 },
  );
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), T0.toISOString());

  for (const d of ["2026-04-03", "2026-04-09"]) {
    sqlite
      .prepare("UPDATE readmodel_public_observations SET observed_at = ? WHERE observation_id = ?")
      .run(`${d.replace("-04-", "-05-")}T10:00:00+09:00`, `dist-${d}`);
  }
  const T1 = new Date(T0.getTime() + 31 * 60_000);
  await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T1);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);

  const T2 = new Date(T0.getTime() + 24 * 60 * 60_000);
  await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T2);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 5, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
  assert.equal(storedFingerprint(sqlite, PLACE_PEAK_MONTHS_FULL_SCAN_EVALUATED_AT_KEY), T2.toISOString());
});

test("peak months backfill: a place whose public records drop to zero has its peak rows removed", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09", "2025-11-03", "2026-11-12"]) {
    rec(sqlite, `zero-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  const T0 = new Date("2026-11-28T03:00:00.000Z");
  await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T0);
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);

  sqlite.prepare("UPDATE observations SET visibility = 'private' WHERE observation_id LIKE 'zero-%'").run();
  const T1 = new Date(T0.getTime() + 31 * 60_000);
  await runScheduledRegionSeasonRefresh({ PLACE_CATEGORY_BACKFILL: "on", OBS_DB: db as never }, T1);
  assert.deepEqual(peakRows(sqlite, "pA"), []);
});

test("scheduled season refresh updates peaks without PLACE_CATEGORY_BACKFILL; manual backfill stays flag-gated", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seed(sqlite);
  for (const d of ["2026-04-03", "2026-04-09", "2025-11-03", "2026-11-12"]) {
    rec(sqlite, `flag-${d}`, `${d}T10:00:00+09:00`, "カモ", "pA");
  }
  assert.deepEqual(await runPlacePeakMonthsBackfill({ OBS_DB: db as never }), { scanned: 0, assigned: 0 });
  assert.deepEqual(peakRows(sqlite, "pA"), []);

  const T0 = new Date("2026-11-28T03:00:00.000Z");
  assert.deepEqual(
    await runScheduledRegionSeasonRefresh({ OBS_DB: db as never }, T0),
    { areas: 1, rows: 2 },
  );
  assert.deepEqual(peakRows(sqlite, "pA"), [
    { month: 0, source: "records", evidence_count: 4 },
    { month: 4, source: "records", evidence_count: 2 },
    { month: 11, source: "records", evidence_count: 2 },
  ]);
});
