import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { loadSpeciesReaderLayerForRecord, validateSpeciesReaderOutput } from "./speciesReaderLayer";

const TOP50_SQL_URL = new URL("../data/species-reader/top50.sql", import.meta.url);
const MIGRATION_0090_URL = new URL("../migrations/observations/0090_species_reader_layers.sql", import.meta.url);
const MIGRATION_0001_URL = new URL("../migrations/observations/0001_observation_write_contract.sql", import.meta.url);

const EXPECTED_SPECIES: ReadonlyArray<{ ja: string; sci: string; records: number }> = [
  { ja: "カラスノエンドウ", sci: "Vicia sativa subsp. nigra", records: 20 },
  { ja: "クスノキ", sci: "Cinnamomum camphora", records: 17 },
  { ja: "シロツメクサ", sci: "Trifolium repens", records: 15 },
  { ja: "カタバミ", sci: "Oxalis corniculata", records: 8 },
  { ja: "ガジュマル", sci: "Ficus microcarpa", records: 6 },
  { ja: "クワズイモ", sci: "Alocasia odora", records: 5 },
  { ja: "モモタマナ", sci: "Terminalia catappa", records: 4 },
  { ja: "オリーブ", sci: "Olea europaea", records: 4 },
  { ja: "アブラゼミ", sci: "Graptopsaltria nigrofuscata", records: 4 },
  { ja: "クロトン（ヘンヨウボク）", sci: "Codiaeum variegatum", records: 4 },
  { ja: "カラスノエンドウ", sci: "Vicia sativa", records: 3 },
  { ja: "ローズマリー", sci: "Salvia rosmarinus", records: 3 },
  { ja: "サツキ", sci: "Rhododendron indicum", records: 3 },
  { ja: "ヒメイワダレソウ", sci: "Phyla canescens", records: 3 },
  { ja: "タマリュウ", sci: "Ophiopogon japonicus", records: 3 },
  { ja: "ゲットウ", sci: "Alpinia zerumbet", records: 3 },
  { ja: "セイヨウタンポポ", sci: "Taraxacum officinale", records: 2 },
  { ja: "植栽低木（シャリンバイ等）", sci: "Rhaphiolepis indica", records: 2 },
  { ja: "オオバコ", sci: "Plantago asiatica", records: 2 },
  { ja: "リュウキュウアカマツ", sci: "Pinus lutchuensis", records: 2 },
  { ja: "スズメ", sci: "Passer montanus", records: 2 },
  { ja: "タマシダ", sci: "Nephrolepis cordifolia", records: 2 },
  { ja: "センダン", sci: "Melia azedarach", records: 2 },
  { ja: "アジサイ", sci: "Hydrangea macrophylla", records: 2 },
  { ja: "フクギ", sci: "Garcinia subelliptica", records: 2 },
  { ja: "ツワブキ", sci: "Farfugium japonicum", records: 2 },
  { ja: "ソテツ", sci: "Cycas revoluta", records: 2 },
  { ja: "キバナコスモス", sci: "Cosmos sulphureus", records: 2 },
  { ja: "センネンボク", sci: "Cordyline fruticosa", records: 2 },
  { ja: "カワラバト", sci: "Columba livia", records: 2 },
  { ja: "ヤブガラシ", sci: "Cayratia japonica", records: 2 },
  { ja: "ニチニチソウ", sci: "Catharanthus roseus", records: 2 },
  { ja: "マダラトビエイ", sci: "Aetobatus ocellatus", records: 2 },
  { ja: "ケヤキ", sci: "Zelkova serrata", records: 1 },
  { ja: "トウモロコシ", sci: "Zea mays", records: 1 },
  { ja: "ツルニチニチソウ", sci: "Vinca major", records: 1 },
  { ja: "スズメノエンドウ", sci: "Vicia hirsuta", records: 1 },
  { ja: "サンゴジュ", sci: "Viburnum odoratissimum var. awabuki", records: 1 },
  { ja: "オオイヌノフグリ", sci: "Veronica persica", records: 1 },
  { ja: "タチイヌノフグリ", sci: "Veronica arvensis", records: 1 },
  { ja: "カギカズラ", sci: "Uncaria rhynchophylla", records: 1 },
  { ja: "コメツブツメクサ", sci: "Trifolium dubium", records: 1 },
  { ja: "カンサイタンポポ", sci: "Taraxacum japonicum", records: 1 },
  { ja: "アメリカハマグルマ", sci: "Sphagneticola trilobata", records: 1 },
  { ja: "ニワゼキショウ", sci: "Sisyrinchium rosulatum", records: 1 },
  { ja: "ツメクサ", sci: "Sagina japonica", records: 1 },
  { ja: "スイバ（周辺個体）", sci: "Rumex acetosa", records: 1 },
  { ja: "イヌマキ", sci: "Podocarpus macrophyllus", records: 1 },
  { ja: "スズメノテッポウ", sci: "Poa acutilens", records: 1 },
  { ja: "トベラ", sci: "Pittosporum tobira", records: 1 },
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

test("top50.sql provides 50 validated INSERT OR IGNORE species reader rows and applies cleanly", async (t) => {
  assert.equal(existsSync(TOP50_SQL_URL), true, "data/species-reader/top50.sql must exist");
  const sql = readFileSync(TOP50_SQL_URL, "utf8");
  const insertLines = sql
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("INSERT OR IGNORE INTO species_reader_layers "));
  assert.equal(insertLines.length, 50);
  assert.doesNotMatch(sql, /^\s*(?:DROP|DELETE|UPDATE)\b/imu);

  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(MIGRATION_0001_URL, "utf8"));
  sqlite.exec(readFileSync(MIGRATION_0090_URL, "utf8"));
  sqlite.exec(sql);

  const uniqueKeys = new Set(EXPECTED_SPECIES.map((s) => s.ja));
  const rowCount = sqlite.prepare("SELECT COUNT(*) AS n FROM species_reader_layers").get() as { n: number };
  assert.equal(rowCount.n, uniqueKeys.size);

  const rows = sqlite
    .prepare(
      `SELECT species_key, canonical_name, scientific_name, taxon_group, invasive_category,
              child_text, parent_text, teacher_text, review_status
         FROM species_reader_layers`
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
    assert.ok(sql.includes(`'${expected.ja}'`), `SQL includes species ${expected.ja}`);
    assert.ok(sql.includes(`'${expected.sci}'`), `SQL includes scientific name ${expected.sci}`);
    const row = byKey.get(expected.ja);
    assert.ok(row, `DB row exists for ${expected.ja}`);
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

  assert.equal(byKey.get("セイヨウタンポポ")?.invasive_category, "priority");
  assert.equal(byKey.get("スズメ")?.taxon_group, "bird");
  assert.equal(byKey.get("アブラゼミ")?.taxon_group, "insect");
  assert.equal(byKey.get("クスノキ")?.taxon_group, "plant");

  sqlite.prepare("UPDATE species_reader_layers SET review_status = 'approved'").run();
  const db = sqliteDb(sqlite);
  const loaded = await loadSpeciesReaderLayerForRecord(db, "セイヨウタンポポ");
  assert.ok(loaded);
  assert.equal(loaded.invasive?.category, "priority");
  assert.match(loaded.parentText, /0 件/);
});
