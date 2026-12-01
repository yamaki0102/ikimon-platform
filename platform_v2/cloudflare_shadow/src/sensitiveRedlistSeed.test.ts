import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { loadActiveSensitiveList } from "./gbifDwcaExport.js";
import type { GbifDb, GbifRow } from "./gbifDb.js";
import { nameKeyOf } from "./gbifTaxonMatch.js";

const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");
const dbOf = (db: DatabaseSync): GbifDb => ({
  query: async (sql, values) => db.prepare(sql).all(...(values as Array<string | number | null>)) as GbifRow[],
  run: async (sql, values) => ({ changes: Number(db.prepare(sql).run(...(values as Array<string | number | null>)).changes) }),
  batch: async () => undefined,
});

function seeded(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(migration("0085_gbif_export.sql"));
  db.exec(migration("0095_sensitive_redlist_moe2020.sql"));
  return db;
}

test("MOE red list seed activates and classifies tiers", async () => {
  const db = seeded();
  const active = db.prepare("SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active'").all() as Array<{ list_version: string }>;
  assert.deepEqual(active.map((r) => r.list_version), ["moe-redlist-2020-v1"]);
  const count = (tier: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE tier = ?").get(tier) as { n: number }).n);
  assert.ok(count("withhold") > 1000);
  assert.ok(count("coarse") > 1000);

  const list = await loadActiveSensitiveList(dbOf(db));
  assert.ok(list);
  assert.equal(list.listVersion, "moe-redlist-2020-v1");
  for (const name of ["イリオモテヤマネコ", "Prionailurus bengalensis iriomotensis", "トキ", "Nipponia nippon"]) {
    assert.equal(list.tierOf(nameKeyOf(name)), "withhold", name);
  }
  for (const name of ["ヤマコウモリ", "Nyctalus aviator"]) {
    assert.equal(list.tierOf(nameKeyOf(name)), "coarse", name);
  }
  assert.equal(list.tierOf(nameKeyOf("Passer montanus")), "none");
  assert.equal(list.tierOf(nameKeyOf("スズメ")), "none");
});

test("seed is additive and yields to an existing active version", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(migration("0085_gbif_export.sql"));
  db.prepare("INSERT INTO gbif_sensitive_list_versions (list_version, status, activated_at) VALUES ('manual', 'active', '2026-11-01')").run();
  db.exec(migration("0095_sensitive_redlist_moe2020.sql"));
  const rows = db.prepare("SELECT list_version, status FROM gbif_sensitive_list_versions ORDER BY list_version").all();
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ list_version: "manual", status: "active" }, { list_version: "moe-redlist-2020-v1", status: "draft" }]);
  db.exec(migration("0095_sensitive_redlist_moe2020.sql"));
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_list_versions").get() as { n: number }).n), 2);
});

test("0099 adds missing Shift_JIS groups (molluscs, other invertebrates, algae) without altering 0095 rows", async () => {
  const db = seeded();
  const countBefore = Number((db.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }).n);
  assert.equal(countBefore, 6334);

  db.exec(migration("0099_sensitive_redlist_missing_groups.sql"));
  const count = (tier?: string) =>
    tier
      ? Number((db.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa WHERE tier = ?").get(tier) as { n: number }).n)
      : Number((db.prepare("SELECT COUNT(*) AS n FROM gbif_sensitive_taxa").get() as { n: number }).n);
  assert.equal(count(), 8120);
  assert.equal(count("withhold"), 4660);
  assert.equal(count("coarse"), 3460);

  const list = await loadActiveSensitiveList(dbOf(db));
  assert.ok(list);
  for (const name of ["カワシンジュガイ", "Margaritifera laevis", "クロウサギチマダニ", "アサクサノリ", "Pyropia tenera"]) {
    assert.equal(list.tierOf(nameKeyOf(name)), "withhold", name);
  }
  for (const name of ["セムシマドアキガイ", "Rimula cumingii", "ソウヤイドウズムシ", "Phagocata albata", "ホソバワカメ", "Alaria angusta"]) {
    assert.equal(list.tierOf(nameKeyOf(name)), "coarse", name);
  }
});
