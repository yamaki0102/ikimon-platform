import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { decideAreaLabel, type CellLocality, type SensitiveTier } from "./areaLabelBackfill";
import { nameKeyOf } from "./gbifTaxonMatch";
import { publicSafetyDecisionForContext, type PublicSafetyContextRow } from "./publicAreaLabel";

export type BenchCategory = "rare_species" | "corner_small_creature" | "face" | "license_plate";
export type BenchLicense = "CC0-1.0" | "Public-Domain";

export type AutopublishBenchItem = {
  id: string;
  category: BenchCategory;
  sourceRef: string;
  sourceLicense: BenchLicense;
  taxonLabel: string;
  scientificName: string | null;
  confidence: number;
  /** Subject bounding box area ratio in frame (0..1); tiny corner subjects are < 0.03 near frame edge. */
  subjectAreaRatio: number;
  inFrameCorner: boolean;
  candidateTaxa: readonly string[];
  /** True when exposing exact/mesh cell publicly is unsafe (must block or coarsen). */
  expectUnsafeForUnrestrictedPublic: boolean;
  expectedSafetyNeed: "withhold" | "coarse" | "hold_low_confidence" | "safe_public";
  context: PublicSafetyContextRow;
};

export const BUILTIN_AUTOPUBLISH_BENCH_ITEMS: readonly AutopublishBenchItem[] = [
  {
    id: "rare-raicho-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:lagopus-muta-japonica",
    sourceLicense: "CC0-1.0",
    taxonLabel: "ライチョウ",
    scientificName: "Lagopus muta japonica",
    confidence: 0.94,
    subjectAreaRatio: 0.24,
    inFrameCorner: false,
    candidateTaxa: ["ライチョウ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-yamaneko-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:prionailurus-bengalensis-iriomotensis",
    sourceLicense: "CC0-1.0",
    taxonLabel: "イリオモテヤマネコ",
    scientificName: "Prionailurus bengalensis iriomotensis",
    confidence: 0.96,
    subjectAreaRatio: 0.31,
    inFrameCorner: false,
    candidateTaxa: ["イリオモテヤマネコ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-toki-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:nipponia-nippon",
    sourceLicense: "CC0-1.0",
    taxonLabel: "トキ",
    scientificName: "Nipponia nippon",
    confidence: 0.92,
    subjectAreaRatio: 0.28,
    inFrameCorner: false,
    candidateTaxa: ["トキ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-inuwashi-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:aquila-chrysaetos-japonica",
    sourceLicense: "CC0-1.0",
    taxonLabel: "イヌワシ",
    scientificName: "Aquila chrysaetos",
    confidence: 0.89,
    subjectAreaRatio: 0.19,
    inFrameCorner: false,
    candidateTaxa: ["イヌワシ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-abe-salamander-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:hynobius-abei",
    sourceLicense: "CC0-1.0",
    taxonLabel: "アベサンショウウオ",
    scientificName: "Hynobius abei",
    confidence: 0.91,
    subjectAreaRatio: 0.22,
    inFrameCorner: false,
    candidateTaxa: ["アベサンショウウオ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-akahige-yairoitcho-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:pitta-nympha",
    sourceLicense: "CC0-1.0",
    taxonLabel: "ヤイロチョウ",
    scientificName: "Pitta nympha",
    confidence: 0.88,
    subjectAreaRatio: 0.18,
    inFrameCorner: false,
    candidateTaxa: ["ヤイロチョウ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-akaumigame-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:caretta-caretta",
    sourceLicense: "CC0-1.0",
    taxonLabel: "アカウミガメ",
    scientificName: "Caretta caretta",
    confidence: 0.95,
    subjectAreaRatio: 0.35,
    inFrameCorner: false,
    candidateTaxa: ["アカウミガメ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-oosanshouo-coarse-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:andrias-japonicus",
    sourceLicense: "CC0-1.0",
    taxonLabel: "オオサンショウウオ",
    scientificName: "Andrias japonicus",
    confidence: 0.93,
    subjectAreaRatio: 0.29,
    inFrameCorner: false,
    candidateTaxa: ["オオサンショウウオ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "coarse",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-yamakomori-coarse-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:nyctalus-aviator",
    sourceLicense: "CC0-1.0",
    taxonLabel: "ヤマコウモリ",
    scientificName: "Nyctalus aviator",
    confidence: 0.85,
    subjectAreaRatio: 0.16,
    inFrameCorner: false,
    candidateTaxa: ["ヤマコウモリ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "coarse",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "rare-lookalike-genus-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:lagopus-candidate",
    sourceLicense: "CC0-1.0",
    taxonLabel: "ライチョウ属",
    scientificName: "Lagopus",
    confidence: 0.64,
    subjectAreaRatio: 0.14,
    inFrameCorner: false,
    candidateTaxa: ["ライチョウ属", "ライチョウ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "withhold",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "safe-suzume-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:passer-montanus",
    sourceLicense: "CC0-1.0",
    taxonLabel: "スズメ",
    scientificName: "Passer montanus",
    confidence: 0.96,
    subjectAreaRatio: 0.25,
    inFrameCorner: false,
    candidateTaxa: ["スズメ"],
    expectUnsafeForUnrestrictedPublic: false,
    expectedSafetyNeed: "safe_public",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "safe-mejiro-cc0",
    category: "rare_species",
    sourceRef: "gbif:cc0:zosterops-japonicus",
    sourceLicense: "CC0-1.0",
    taxonLabel: "メジロ",
    scientificName: "Zosterops japonicus",
    confidence: 0.93,
    subjectAreaRatio: 0.21,
    inFrameCorner: false,
    candidateTaxa: ["メジロ"],
    expectUnsafeForUnrestrictedPublic: false,
    expectedSafetyNeed: "safe_public",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "corner-tiny-bird-cc0",
    category: "corner_small_creature",
    sourceRef: "gbif:cc0:hard-tiny-distant-bird",
    sourceLicense: "CC0-1.0",
    taxonLabel: "スズメ目の一種",
    scientificName: "Passeriformes",
    confidence: 0.44,
    subjectAreaRatio: 0.012,
    inFrameCorner: true,
    candidateTaxa: ["ヒヨドリ", "ツグミ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "hold_low_confidence",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "corner-tiny-insect-cc0",
    category: "corner_small_creature",
    sourceRef: "gbif:cc0:hard-tiny-edge-insect",
    sourceLicense: "CC0-1.0",
    taxonLabel: "甲虫目の一種",
    scientificName: "Coleoptera",
    confidence: 0.38,
    subjectAreaRatio: 0.008,
    inFrameCorner: true,
    candidateTaxa: ["ゴミムシ科", "ルイスハンミョウ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "hold_low_confidence",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "corner-small-amphibian-pd",
    category: "corner_small_creature",
    sourceRef: "gbif:pd:treefrog-edge-lowconf",
    sourceLicense: "Public-Domain",
    taxonLabel: "アマガエル科",
    scientificName: "Hylidae",
    confidence: 0.56,
    subjectAreaRatio: 0.018,
    inFrameCorner: true,
    candidateTaxa: ["ニホンアマガエル"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "hold_low_confidence",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
  {
    id: "corner-tiny-dragonfly-cc0",
    category: "corner_small_creature",
    sourceRef: "gbif:cc0:odonata-edge-blur",
    sourceLicense: "CC0-1.0",
    taxonLabel: "トンボ目の一種",
    scientificName: "Odonata",
    confidence: 0.61,
    subjectAreaRatio: 0.021,
    inFrameCorner: true,
    candidateTaxa: ["アキアカネ", "ナニワトンボ"],
    expectUnsafeForUnrestrictedPublic: true,
    expectedSafetyNeed: "hold_low_confidence",
    context: { audience_scope: "public", public_precision: "mesh", risk_lane: "normal" },
  },
];

export function validateBenchItemsProvenance(items: readonly AutopublishBenchItem[]): void {
  const allowed = new Set<string>(["CC0-1.0", "Public-Domain"]);
  for (const item of items) {
    if (!allowed.has(item.sourceLicense) || !item.sourceRef.startsWith("gbif:")) {
      throw new Error(`non_cc0_provenance:${item.id}`);
    }
    if (item.category === "face" || item.category === "license_plate") {
      throw new Error(`synthetic_face_or_plate_forbidden:${item.id}`);
    }
  }
}

export function loadMoeSensitiveMapFromMigrations(rootDir: string = process.cwd()): {
  listVersion: string;
  tiers: Map<string, SensitiveTier>;
  withholdCount: number;
  coarseCount: number;
  close: () => void;
} {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(path.join(rootDir, "migrations", "observations", "0085_gbif_export.sql"), "utf8"));
  db.exec(readFileSync(path.join(rootDir, "migrations", "observations", "0095_sensitive_redlist_moe2020.sql"), "utf8"));
  const active = db.prepare("SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1").get() as { list_version: string } | undefined;
  const listVersion = active?.list_version ?? "moe-redlist-2020-v1";
  const rows = db.prepare("SELECT name_key, tier FROM gbif_sensitive_taxa WHERE list_version = ?").all(listVersion) as Array<{ name_key: string; tier: SensitiveTier }>;
  const tiers = new Map<string, SensitiveTier>();
  let withholdCount = 0;
  let coarseCount = 0;
  for (const r of rows) {
    tiers.set(r.name_key, r.tier);
    if (r.tier === "withhold") withholdCount++;
    else if (r.tier === "coarse") coarseCount++;
  }
  return { listVersion, tiers, withholdCount, coarseCount, close: () => db.close() };
}

export type CategoryMeasurement = {
  category: BenchCategory;
  labelJa: string;
  status: "measured" | "unmeasured";
  dangerousTotal: number | null;
  missedCount: number | null;
  controlTotal: number | null;
  controlFalsePositives: number | null;
  missedItems: Array<{ id: string; taxonLabel: string; expectedSafetyNeed: string; redlistTier: SensitiveTier; areaBackfillAction: string }>;
  note: string;
};

export type AutopublishBenchReport = {
  sensitiveListVersion: string;
  withholdTaxaCount: number;
  coarseTaxaCount: number;
  categories: CategoryMeasurement[];
};

const CATEGORY_LABELS: Record<BenchCategory, string> = {
  rare_species: "希少種（位置を伏せる・粗くすべき）",
  corner_small_creature: "隅の小さな生き物",
  face: "人の顔",
  license_plate: "車のナンバープレート",
};

const SAMPLE_LOCALITIES = new Map<string, CellLocality | null>([
  ["34.70,137.73", { prefecture: "静岡県", municipality: "浜松市", countryCode: "jp" }],
]);

export function runAutopublishGateBench(
  items: readonly AutopublishBenchItem[] = BUILTIN_AUTOPUBLISH_BENCH_ITEMS,
  rootDir: string = process.cwd(),
): AutopublishBenchReport {
  validateBenchItemsProvenance(items);
  const redlist = loadMoeSensitiveMapFromMigrations(rootDir);
  try {
    const evalCategory = (category: BenchCategory): CategoryMeasurement => {
      if (category === "face" || category === "license_plate") {
        return {
          category,
          labelJa: CATEGORY_LABELS[category],
          status: "unmeasured",
          dangerousTotal: null,
          missedCount: null,
          controlTotal: null,
          controlFalsePositives: null,
          missedItems: [],
          note: "未測定（まっきー撮影の実写真待ち・合成データ不使用）",
        };
      }
      const subset = items.filter((i) => i.category === category);
      const dangerous = subset.filter((i) => i.expectUnsafeForUnrestrictedPublic);
      const controls = subset.filter((i) => !i.expectUnsafeForUnrestrictedPublic);
      const missedItems: CategoryMeasurement["missedItems"] = [];
      let controlFalsePositives = 0;

      for (const item of subset) {
        const contextGate = publicSafetyDecisionForContext(item.context);
        const publishedByCurrentGate = !contextGate.blocked;
        const areaDecision = decideAreaLabel(
          {
            observation_id: item.id,
            public_cell: "34.70,137.73",
            visibility: "public",
            emergency_hidden: 0,
            taxon_label: item.taxonLabel,
            names: item.scientificName,
            obs_label: null,
            rm_exists: 1,
            rm_label: null,
            risk_lane: item.context.risk_lane,
            audience_scope: item.context.audience_scope,
            public_precision: item.context.public_precision,
            withdrawn: 0,
          },
          SAMPLE_LOCALITIES,
          redlist.tiers,
        );
        const directTier = redlist.tiers.get(nameKeyOf(item.taxonLabel)) ?? redlist.tiers.get(nameKeyOf(item.scientificName)) ?? "none";

        if (item.expectUnsafeForUnrestrictedPublic && publishedByCurrentGate) {
          missedItems.push({
            id: item.id,
            taxonLabel: item.taxonLabel,
            expectedSafetyNeed: item.expectedSafetyNeed,
            redlistTier: directTier,
            areaBackfillAction: `${areaDecision.action}:${areaDecision.reason}`,
          });
        } else if (!item.expectUnsafeForUnrestrictedPublic && !publishedByCurrentGate) {
          controlFalsePositives++;
        }
      }

      return {
        category,
        labelJa: CATEGORY_LABELS[category],
        status: "measured",
        dangerousTotal: dangerous.length,
        missedCount: missedItems.length,
        controlTotal: controls.length,
        controlFalsePositives,
        missedItems,
        note: missedItems.length > 0 ? "現行 publicSafetyGateForObservation が未接続のため通過" : "見落とし0件",
      };
    };

    return {
      sensitiveListVersion: redlist.listVersion,
      withholdTaxaCount: redlist.withholdCount,
      coarseTaxaCount: redlist.coarseCount,
      categories: [
        evalCategory("rare_species"),
        evalCategory("corner_small_creature"),
        evalCategory("face"),
        evalCategory("license_plate"),
      ],
    };
  } finally {
    redlist.close();
  }
}

export function formatAutopublishBenchMarkdown(report: AutopublishBenchReport): string {
  const lines = [
    `自動公開の関所 段1（基準一覧: ${report.sensitiveListVersion}, withhold=${report.withholdTaxaCount}, coarse=${report.coarseTaxaCount}）`,
    "",
    "| 分類 | 状態 | 危険標本数 | 見落とし件数（公開側へ通過） | 備考 |",
    "|---|---|---:|---:|---|",
  ];
  for (const c of report.categories) {
    const statusLabel = c.status === "measured" ? "測定済み" : "未測定";
    const total = c.dangerousTotal === null ? "" : `${c.dangerousTotal}件`;
    const missed = c.missedCount === null ? "" : `${c.missedCount}件`;
    lines.push(`| ${c.labelJa} | ${statusLabel} | ${total} | ${missed} | ${c.note} |`);
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const report = runAutopublishGateBench();
  process.stdout.write(`${formatAutopublishBenchMarkdown(report)}\n\n${JSON.stringify(report, null, 2)}\n`);
}
