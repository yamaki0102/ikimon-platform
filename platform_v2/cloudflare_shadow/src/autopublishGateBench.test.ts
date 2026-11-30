import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_AUTOPUBLISH_BENCH_ITEMS,
  formatAutopublishBenchMarkdown,
  loadMoeSensitiveMapFromMigrations,
  runAutopublishGateBench,
  validateBenchItemsProvenance,
} from "./autopublishGateBench";

test("all bench items carry GBIF CC0 or Public Domain provenance and include zero synthetic face/plate samples", () => {
  assert.doesNotThrow(() => validateBenchItemsProvenance(BUILTIN_AUTOPUBLISH_BENCH_ITEMS));
  assert.throws(
    () =>
      validateBenchItemsProvenance([
        {
          ...BUILTIN_AUTOPUBLISH_BENCH_ITEMS[0]!,
          id: "bad-license",
          sourceLicense: "CC-BY-NC-4.0" as never,
        },
      ]),
    /non_cc0_provenance/,
  );
  assert.equal(BUILTIN_AUTOPUBLISH_BENCH_ITEMS.some((i) => i.category === "face" || i.category === "license_plate"), false);
});

test("0095 moe-redlist-2020-v1 loads locally without prod DB or network calls", (t) => {
  const loaded = loadMoeSensitiveMapFromMigrations();
  t.after(() => loaded.close());
  assert.equal(loaded.listVersion, "moe-redlist-2020-v1");
  assert.equal(loaded.withholdCount, 3705);
  assert.equal(loaded.coarseCount, 2629);
});

test("Stage 1 bench measures rare_species and corner_small_creature leaks while keeping face/license_plate unmeasured", () => {
  const report = runAutopublishGateBench();
  const byCat = Object.fromEntries(report.categories.map((c) => [c.category, c]));

  const rare = byCat.rare_species!;
  assert.equal(rare.status, "measured");
  assert.ok((rare.dangerousTotal ?? 0) >= 8);
  assert.ok((rare.missedCount ?? 0) > 0, "current publicSafetyGate misses redlist taxa");
  assert.ok(rare.missedItems.length === rare.missedCount);

  const corner = byCat.corner_small_creature!;
  assert.equal(corner.status, "measured");
  assert.ok((corner.dangerousTotal ?? 0) >= 3);
  assert.ok((corner.missedCount ?? 0) > 0, "current publicSafetyGate misses tiny/low-confidence corner creatures");

  for (const unmeasured of ["face", "license_plate"] as const) {
    const row = byCat[unmeasured]!;
    assert.equal(row.status, "unmeasured");
    assert.equal(row.dangerousTotal, null);
    assert.equal(row.missedCount, null);
    assert.deepEqual(row.missedItems, []);
  }

  const md = formatAutopublishBenchMarkdown(report);
  assert.match(md, /\| 希少種（位置を伏せる・粗くすべき） \|/);
  assert.match(md, /\| 隅の小さな生き物 \|/);
  assert.match(md, /\| 人の顔 \| 未測定 \|/);
  assert.match(md, /\| 車のナンバープレート \| 未測定 \|/);
});
