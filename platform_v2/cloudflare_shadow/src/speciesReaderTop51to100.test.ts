import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { loadSpeciesReaderLayerForRecord, validateSpeciesReaderOutput } from "./speciesReaderLayer";

const TOP51_100_SQL_URL = new URL("../data/species-reader/top51-100.sql", import.meta.url);
const MIGRATION_0090_URL = new URL("../migrations/observations/0090_species_reader_layers.sql", import.meta.url);
const MIGRATION_0001_URL = new URL("../migrations/observations/0001_observation_write_contract.sql", import.meta.url);

const EXPECTED_SPECIES: ReadonlyArray<{ ja: string; sci: string; records: number }> = [
  { ja: "モウソウチク", sci: "Phyllostachys edulis", records: 1 },
  { ja: "ヨシ", sci: "Phragmites australis", records: 1 },
  { ja: "ヘクソカズラ", sci: "Paederia foetida", records: 1 },
  { ja: "ヒイラギ", sci: "Osmanthus heterophyllus", records: 1 },
  { ja: "イネ", sci: "Oryza sativa", records: 1 },
  { ja: "斑入りノシラン", sci: "Ophiopogon jaburan 'Variegata'", records: 1 },
  { ja: "ノースポール（カンシロギク）", sci: "Mauranthemum paludosum", records: 1 },
  { ja: "アカメガシワ", sci: "Mallotus japonicus", records: 1 },
  { ja: "ハクモクレン", sci: "Magnolia denudata", records: 1 },
  { ja: "ビロウ", sci: "Livistona chinensis", records: 1 },
  { ja: "ホトケノザ", sci: "Lamium amplexicaule", records: 1 },
  { ja: "常緑生垣（カイズカイブキ等）", sci: "Juniperus chinensis", records: 1 },
  { ja: "チガヤ", sci: "Imperata cylindrica", records: 1 },
  { ja: "インパチェンス", sci: "Impatiens walleriana", records: 1 },
  { ja: "アメリカノチドメ", sci: "Hydrocotyle ranunculoides", records: 1 },
  { ja: "ムクゲ", sci: "Hibiscus syriacus", records: 1 },
  { ja: "イチョウ", sci: "Ginkgo biloba", records: 1 },
  { ja: "アメリカフウロ", sci: "Geranium carolinianum", records: 1 },
  { ja: "クチナシ", sci: "Gardenia jasminoides", records: 1 },
  { ja: "フィカス・プミラ（オオイタビ）", sci: "Ficus pumila", records: 1 },
  { ja: "エリゲロン（源平小菊）", sci: "Erigeron karvinskianus", records: 1 },
  { ja: "ヒメジョオン", sci: "Erigeron annuus", records: 1 },
  { ja: "クロキ（リュウキュウコクタン）", sci: "Diospyros ferrea", records: 1 },
  { ja: "キキョウラン", sci: "Dianella ensifolia", records: 1 },
  { ja: "ホウオウボク", sci: "Delonix regia", records: 1 },
  { ja: "ホシダ", sci: "Cyclosorus dentatus", records: 1 },
  { ja: "メキシコハナヤナギ", sci: "Cuphea hyssopifolia", records: 1 },
  { ja: "オリヅルラン", sci: "Chlorophytum comosum", records: 1 },
  { ja: "ハナズオウ", sci: "Cercis chinensis", records: 1 },
  { ja: "オランダミミナグサ", sci: "Cerastium glomeratum", records: 1 },
  { ja: "ヤブガラシ類", sci: "Cayratia sp.", records: 1 },
  { ja: "ギンガメアジ", sci: "Caranx sexfasciatus", records: 1 },
  { ja: "オオベニゴウカン（または類似の園芸植物）", sci: "Calliandra haematocephala", records: 1 },
  { ja: "コバンソウ", sci: "Briza maxima", records: 1 },
  { ja: "コシロノセンダングサ", sci: "Bidens pilosa var. radiata", records: 1 },
  { ja: "コセンダングサ", sci: "Bidens pilosa", records: 1 },
  { ja: "ヒイラギナンテン", sci: "Berberis japonica", records: 1 },
  { ja: "アオキ", sci: "Aucuba japonica", records: 1 },
  { ja: "ヨモギ", sci: "Artemisia indica", records: 1 },
  { ja: "クロツグ", sci: "Arenga engleri", records: 1 },
  { ja: "セイヨウミツバチ", sci: "Apis mellifera", records: 1 },
  { ja: "ゴマダラカミキリ", sci: "Anoplophora chinensis", records: 1 },
  { ja: "アサツキ（チャイブ）", sci: "Allium schoenoprasum", records: 1 },
  { ja: "マニラヤシ", sci: "Adonidia merrillii", records: 1 },
];

function sqliteDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

test("top51-100.sql provides 44 validated INSERT OR IGNORE species reader rows and applies cleanly", async (t) => {
  assert.equal(existsSync(TOP51_100_SQL_URL), true, "data/species-reader/top51-100.sql must exist");
  const sql = readFileSync(TOP51_100_SQL_URL, "utf8");
  const insertLines = sql
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("INSERT OR IGNORE INTO species_reader_layers "));
  assert.equal(insertLines.length, EXPECTED_SPECIES.length);
  assert.doesNotMatch(sql, /^\s*(?:DROP|DELETE|UPDATE)\b/imu);

  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(MIGRATION_0001_URL, "utf8"));
  sqlite.exec(readFileSync(MIGRATION_0090_URL, "utf8"));
  sqlite.exec(sql);

  const rowCount = sqlite.prepare("SELECT COUNT(*) AS n FROM species_reader_layers").get() as { n: number };
  assert.equal(rowCount.n, EXPECTED_SPECIES.length);

  const rows = sqlite
    .prepare(
      `SELECT species_key, canonical_name, scientific_name, taxon_group, invasive_category,
              child_text, parent_text, teacher_text, review_status
         FROM species_reader_layers`,
    )
    .all() as Array<{
    species_key: string;
    canonical_name: string;
    scientific_name: string | null;
    taxon_group: string;
    invasive_category: string | null;
    child_text: string;
    parent_text: string;
    teacher_text: string;
    review_status: string;
  }>;

  const byKey = new Map(rows.map((r) => [r.species_key, r]));
  for (const expected of EXPECTED_SPECIES) {
    assert.ok(sql.includes(`'${expected.ja.replaceAll("'", "''")}'`), `SQL includes species ${expected.ja}`);
    assert.ok(sql.includes(`'${expected.sci.replaceAll("'", "''")}'`), `SQL includes scientific name ${expected.sci}`);
    const row = byKey.get(expected.ja);
    assert.ok(row, `DB row exists for ${expected.ja}`);
    assert.equal(row.scientific_name, expected.sci);
    assert.equal(row.review_status, "pending_review");
    const validation = validateSpeciesReaderOutput({
      expectedSpecies: row.canonical_name,
      output: {
        speciesName: row.canonical_name,
        childText: row.child_text,
        parentText: row.parent_text,
        teacherText: row.teacher_text,
      },
    });
    assert.equal(validation.valid, true, `${row.canonical_name}: ${validation.reasons.join(",")}`);
    assert.match(row.parent_text, /\{\{count\}\}/);
    assert.match(row.parent_text, /\{\{seasons\}\}/);
    assert.match(row.teacher_text, /\{\{regions\}\}/);
  }

  assert.equal(byKey.get("ヒメジョオン")?.invasive_category, "priority");
  assert.equal(byKey.get("セイヨウミツバチ")?.taxon_group, "insect");
  assert.equal(byKey.get("ゴマダラカミキリ")?.taxon_group, "insect");
  assert.equal(byKey.get("ギンガメアジ")?.taxon_group, "generic");
  assert.equal(byKey.get("イチョウ")?.taxon_group, "plant");

  sqlite.prepare("UPDATE species_reader_layers SET review_status = 'approved'").run();
  const db = sqliteDb(sqlite);
  const loadedInvasive = await loadSpeciesReaderLayerForRecord(db, "ヒメジョオン");
  assert.ok(loadedInvasive);
  assert.equal(loadedInvasive.invasive?.category, "priority");
  assert.match(loadedInvasive.parentText, /0 件/);

  const loadedVar = await loadSpeciesReaderLayerForRecord(db, "斑入りノシラン");
  assert.ok(loadedVar);
  assert.equal(loadedVar.scientificName, "Ophiopogon jaburan 'Variegata'");
});
