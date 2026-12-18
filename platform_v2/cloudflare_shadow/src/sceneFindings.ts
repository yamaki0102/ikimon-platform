// Scene findings (写り込み採集) — production form of the 2026-12-17 Decision 2 trial.
// Question wording, photo-kind gating, adoption (p>=0.8 only) and post-rules follow the
// trial design (gemini-decision2-utsurikomi-trial-20261217 DESIGN.md + DESIGN-v2.md).
// Results are an interpretation layer: never counted as independent evidence later.
import type { DecisionAnswer, DecisionQuestion } from "./observationCardMeasure";

export const SCENE_FINDINGS_VERSION = "scene-findings/v1";
export const SCENE_FINDINGS_PREFIX = "scene-findings/v1/";

export type ScenePhotoKind = "wide" | "close" | "none";
type FindingQuestion = {
  id: string; kind: "noul" | "choice" | "score"; text: string;
  criteria: Record<string, string> | string[] | null;
  absence: number | string | null; fieldPremise: boolean;
};

export const FINDING_QUESTIONS: FindingQuestion[] = [{"id": "q01", "kind": "noul", "text": "この写真には、主たる被写体とは別の植物で、花を咲かせているものが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q02", "kind": "noul", "text": "この写真には、紅葉または黄葉している植物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q03", "kind": "noul", "text": "この写真では、地面に落ち葉が目立って積もっていますか。", "criteria": null, "absence": null, "fieldPremise": true}, {"id": "q04", "kind": "noul", "text": "この写真には、実（果実）をつけている植物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q05", "kind": "noul", "text": "この写真には、新芽や若葉が目立つ植物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q06", "kind": "noul", "text": "この写真には、枯れた木、枯れ枝、または枯れかけた植物が目立って写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q07", "kind": "score", "text": "この写真の植物全体の生育の勢いを評価してください。", "criteria": ["植物は写っていない", "弱っている・枯れが目立つ", "ふつう", "青々と茂っている"], "absence": 0, "fieldPremise": false}, {"id": "q08", "kind": "noul", "text": "この写真には、建物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q09", "kind": "noul", "text": "この写真には、石垣または石積みが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q10", "kind": "noul", "text": "この写真には、ベンチや腰掛けが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q11", "kind": "noul", "text": "この写真には、フェンス、柵、または手すりが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q12", "kind": "noul", "text": "この写真には、階段、橋、擁壁、土留めなどの構造物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q13", "kind": "noul", "text": "この写真には、古さや経年が感じられる人工物が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q14", "kind": "score", "text": "この写真に写る人工物全体の古さ・経年の度合いを評価してください。", "criteria": ["人工物は写っていない", "新しい・現代的", "やや古い", "古い・歴史を感じる"], "absence": 0, "fieldPremise": false}, {"id": "q15", "kind": "noul", "text": "この写真には、看板、標識、案内板のいずれかが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q16", "kind": "noul", "text": "この写真には、文字が読み取れる看板や表示がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q17", "kind": "noul", "text": "この写真には、樹木の管理札やプレートが付いていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q18", "kind": "noul", "text": "この写真には、電柱または電線が目立って写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q19", "kind": "noul", "text": "この写真には、ポスター、貼り紙、チラシが写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q20", "kind": "choice", "text": "この写真に写っている表示物として最も当てはまるものはどれですか。", "criteria": {"shop_sign": "店舗や施設の看板", "guide_sign": "案内・誘導の標識", "warning_sign": "注意・警告の表示", "monument": "記念碑・石碑・説明板", "management_tag": "管理札・プレート", "none": "表示物は写っていない"}, "absence": "none", "fieldPremise": false}, {"id": "q21", "kind": "score", "text": "この写真に含まれる文字情報の量を評価してください。", "criteria": ["文字はほぼ写っていない", "文字が少しある", "文字が多く読み取れる"], "absence": 0, "fieldPremise": false}, {"id": "q22", "kind": "noul", "text": "この写真には、人が写っていますか（背景の小さな人影も含む）。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q23", "kind": "noul", "text": "この写真には、自動車、自転車、バイクなどの車両が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q24", "kind": "noul", "text": "この写真には、ごみや投棄物が見えますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q25", "kind": "noul", "text": "この写真には、剪定、刈り込み、草刈り、清掃など、手入れや管理の痕跡がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q26", "kind": "noul", "text": "この写真には、防草シート、支柱、ネット、マルチなど、農作業や園芸作業の資材・痕跡がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q27", "kind": "noul", "text": "この写真には、人の手や体の一部が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q28", "kind": "score", "text": "この写真から感じられる人の生活・活動の気配の強さを評価してください。", "criteria": ["気配はない", "弱い", "強い"], "absence": 0, "fieldPremise": false}, {"id": "q29", "kind": "noul", "text": "この写真には、水面や水辺が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q30", "kind": "noul", "text": "この写真では、地面が濡れていたり、水たまりがあったりしますか。", "criteria": null, "absence": null, "fieldPremise": true}, {"id": "q31", "kind": "noul", "text": "この写真には、雪、霜、または氷がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q32", "kind": "choice", "text": "この写真の空の状態として最も当てはまるものはどれですか。", "criteria": {"clear": "快晴", "sunny_cloudy": "晴れだが雲がある", "cloudy": "曇り", "rain_snow": "雨または雪", "no_sky": "空は写っていない"}, "absence": "no_sky", "fieldPremise": true}, {"id": "q33", "kind": "choice", "text": "この写真で最も広い面積を占める地面の素材はどれですか。", "criteria": {"soil": "土", "grass": "草地・芝", "gravel": "砂利", "pavement": "舗装（アスファルト・コンクリート）", "stone_tile": "石畳・タイル", "water": "水面", "other": "その他"}, "absence": null, "fieldPremise": true}, {"id": "q34", "kind": "score", "text": "この写真の水の状態を評価してください。", "criteria": ["水は写っていない", "水は少ない・流れが弱い", "水はふだん程度にある", "水が多い・増水している"], "absence": 0, "fieldPremise": true}, {"id": "q35", "kind": "score", "text": "この写真の場の乾き具合を評価してください。", "criteria": ["地面や場の様子は写っていない", "湿っている", "ふつう", "乾いている"], "absence": 0, "fieldPremise": true}, {"id": "q36", "kind": "noul", "text": "この写真には、主たる被写体とは別の鳥が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q37", "kind": "noul", "text": "この写真には、主たる被写体とは別の昆虫が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q38", "kind": "noul", "text": "この写真には、主たる被写体とは別の動物（哺乳類、ペット、爬虫類など）が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q39", "kind": "noul", "text": "この写真には、巣、食痕、糞、抜け殻、足跡など、生き物の痕跡がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q40", "kind": "noul", "text": "この写真には、魚や水生生物が見えますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q41", "kind": "choice", "text": "この写真で、主たる被写体以外で最も記録価値が高い生き物の手がかりはどれですか。", "criteria": {"bird": "鳥そのもの", "insect": "昆虫そのもの", "other_animal": "その他の動物そのもの", "trace": "生き物の痕跡のみ", "none": "手がかりはない"}, "absence": "none", "fieldPremise": false}, {"id": "q42", "kind": "score", "text": "この写真から感じられる生き物の気配の強さを評価してください。", "criteria": ["気配はない", "弱い", "強い"], "absence": 0, "fieldPremise": false}, {"id": "q43", "kind": "choice", "text": "この写真全体から感じられる季節はどれですか。", "criteria": {"spring": "春", "early_summer": "初夏", "mid_summer": "盛夏", "autumn": "秋", "winter": "冬", "unclear": "判別が難しい"}, "absence": "unclear", "fieldPremise": false}, {"id": "q44", "kind": "noul", "text": "この写真には、落ち実や落下した果実が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q45", "kind": "noul", "text": "この写真は、夕景または朝景など、一日の時間帯が特徴的な光で撮られていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q46", "kind": "choice", "text": "この写真の光の状態として最も当てはまるものはどれですか。", "criteria": {"daylight": "昼の順光", "backlight": "逆光", "soft_cloudy": "曇りの柔らかい光", "golden": "夕方・朝の金色の光", "night": "夜間", "indoor": "室内の光"}, "absence": null, "fieldPremise": true}, {"id": "q47", "kind": "score", "text": "この写真の季節の進み具合を、その季節の中で評価してください。", "criteria": ["季節は判別できない", "季節の初め頃", "季節の中頃", "季節の終わり頃"], "absence": 0, "fieldPremise": false}, {"id": "q48", "kind": "noul", "text": "この写真には、花びらや種子が地面に散っている様子が写っていますか。", "criteria": null, "absence": null, "fieldPremise": true}, {"id": "q49", "kind": "noul", "text": "この写真には、つる植物が他の植物や構造物に絡んでいる様子が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q50", "kind": "noul", "text": "この写真には、希少種の生息場所が特定できてしまう手がかり（巣の位置が分かる景観、具体的な地名表示など）がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q51", "kind": "noul", "text": "この写真には、人の顔、車のナンバープレート、表札など、個人が特定できる情報が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q52", "kind": "noul", "text": "この写真には、崩れかけた斜面、倒木、増水した川など、危険な場所や状態が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q53", "kind": "noul", "text": "この写真には、立入禁止や私有地であることを示す表示がありますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q54", "kind": "noul", "text": "この写真には、保護する価値がありそうな立派な大木や巨木が写っていますか。", "criteria": null, "absence": null, "fieldPremise": false}, {"id": "q55", "kind": "score", "text": "この写真の場所の荒れ・損傷の度合いを評価してください。", "criteria": ["荒れは見られない", "少し荒れている", "目立って荒れている・損傷している"], "absence": 0, "fieldPremise": false}, {"id": "q56", "kind": "choice", "text": "この写真で最も注意すべき点はどれですか。", "criteria": {"location_privacy": "生息地など位置情報の秘匿", "personal_info": "個人情報", "danger": "危険な場所・状態", "damage": "損傷・荒廃", "none": "特に注意点はない"}, "absence": "none", "fieldPremise": false}];

const CLOSE_DROP = new Set(["q03", "q30", "q32", "q33", "q34", "q35", "q46", "q48"]);
const NONE_KEEP = new Set([...Array.from({ length: 14 }, (_, i) => `q${15 + i}`), ...Array.from({ length: 7 }, (_, i) => `q${50 + i}`)]);

export function sceneFindingQuestions(kind: ScenePhotoKind): Record<string, DecisionQuestion> {
  const out: Record<string, DecisionQuestion> = {};
  for (const q of FINDING_QUESTIONS) {
    if (kind === "close" && CLOSE_DROP.has(q.id)) continue;
    if (kind === "none" && !NONE_KEEP.has(q.id)) continue;
    if (q.kind === "noul") out[q.id] = { type: "noul", instructions: q.text };
    else out[q.id] = { type: q.kind, instructions: q.text, criteria: q.criteria ?? [] };
  }
  return out;
}

export type AdoptedFinding = { q: string; value: string | null; p: number };
export type SceneFindings = {
  version: string; at: string; photoKind: ScenePhotoKind;
  adopted: AdoptedFinding[]; beat: { q: string; text: string } | null;
};

const ADOPT_P = 0.8;

export function readSceneFindings(answers: Record<string, DecisionAnswer>, photoKind: ScenePhotoKind, at: string): SceneFindings {
  const adopted: AdoptedFinding[] = [];
  for (const q of FINDING_QUESTIONS) {
    const a = answers[q.id];
    if (!a) continue;
    if (q.kind === "noul") {
      const p = Number(a.noul ?? 0);
      if (Number.isFinite(p) && p >= ADOPT_P) adopted.push({ q: q.id, value: null, p: Math.round(p * 100) / 100 });
    } else if (q.kind === "choice") {
      const choice = String(a.choice ?? "");
      const p = Number(a.confidence ?? a.probabilities?.[choice] ?? 0);
      if (choice && choice !== q.absence && Number.isFinite(p) && p >= ADOPT_P) adopted.push({ q: q.id, value: choice, p: Math.round(p * 100) / 100 });
    } else {
      const levels = (q.criteria as string[]) ?? [];
      const raw = Number(a.score ?? NaN);
      if (!Number.isFinite(raw)) continue;
      const level = Math.max(0, Math.min(levels.length - 1, Math.round(raw)));
      const p = Number(a.probabilities?.[String(level)] ?? a.confidence ?? 0);
      if (level !== q.absence && Number.isFinite(p) && p >= ADOPT_P) adopted.push({ q: q.id, value: levels[level] ?? null, p: Math.round(p * 100) / 100 });
    }
  }
  // Post-rules (trial DESIGN-v2, production form):
  // D1+H: a hand without a person is the photographer's own -> drop q27 when q22 is absent or present.
  if (adopted.some((f) => f.q === "q27")) {
    for (let i = adopted.length - 1; i >= 0; i--) if (adopted[i]?.q === "q27") adopted.splice(i, 1);
  }
  // D2: management tag already covered by q17 -> drop q20 when its value is management_tag.
  if (adopted.some((f) => f.q === "q17")) {
    for (let i = adopted.length - 1; i >= 0; i--) {
      const f = adopted[i];
      if (f?.q === "q20" && f.value === "management_tag") adopted.splice(i, 1);
    }
  }
  return { version: SCENE_FINDINGS_VERSION, at, photoKind, adopted, beat: pickSceneBeat(adopted) };
}

// Beat 3 (見方をひとつ): one viewpoint sentence from the adopted findings.
// Safety/privacy-axis findings never become beat text (they belong to gates, not the face).
const BEAT_EXCLUDE = new Set(["q16", "q20", "q21", "q22", "q27", "q28", "q32", "q33", "q41", "q42", "q50", "q51", "q53", "q56"]);
const BEAT_PRIORITY = ["q55", "q12", "q09", "q17", "q25", "q06", "q54", "q02", "q29", "q39", "q13", "q49", "q34", "q01", "q04", "q48", "q03", "q36", "q37", "q38", "q40", "q05", "q44", "q31", "q30", "q26", "q10", "q11", "q08", "q15", "q19", "q18", "q23", "q24", "q35", "q07", "q14", "q43", "q45", "q46", "q47"];
const BEAT_TEXT: Record<string, string | Record<string, string>> = {
  q01: "主役のほかに、花を咲かせている植物も写っています。",
  q02: "紅葉や黄葉が写っています。色づきの進み具合が見どころです。",
  q03: "足元には、落ち葉が目立って積もっています。",
  q04: "実をつけている植物も写っています。",
  q05: "新芽や若葉が目立つ植物も写っています。",
  q06: "枯れた木や枯れ枝も写っています。生きている部分との境目が見どころです。",
  q07: { "弱っている・枯れが目立つ": "植物全体は、弱っている様子が写っています。", "青々と茂っている": "植物は青々と茂っています。勢いのある時期の記録です。" },
  q08: "背景には建物も写っています。",
  q09: "石垣や石積みも写っています。積み方や苔の付き方が見どころです。",
  q10: "ベンチや腰掛けも写っています。",
  q11: "フェンスや手すりも写っています。",
  q12: "階段や橋などの構造物も写っています。その状態も記録に残りました。",
  q13: "古さや経年が感じられる人工物も写っています。",
  q14: { "古い・歴史を感じる": "人工物には、歴史を感じる古さがあります。", "やや古い": "人工物には、やや古さが感じられます。" },
  q15: "看板や案内板も写っています。",
  q17: "木には管理札が付いています。名前の手がかりが一緒に残りました。",
  q18: "電柱や電線も目立って写っています。",
  q19: "ポスターや貼り紙も写っています。",
  q24: "ごみや投棄物も見えます。この場所の状態として残りました。",
  q23: "車両も写っています。",
  q25: "剪定や草刈りなど、手入れの痕跡があります。誰かの手が入った場所です。",
  q26: "農作業や園芸の資材も写っています。",
  q29: "水面や水辺も写っています。",
  q30: "地面は濡れていて、水たまりもあります。",
  q31: "雪や霜、氷も写っています。",
  q34: { "水が多い・増水している": "水は多めで、増水している様子です。ふだんとの違いが見どころです。", "水は少ない・流れが弱い": "水は少なめで、流れも弱い様子です。" },
  q35: { "乾いている": "場は乾いている様子です。", "湿っている": "場は湿っている様子です。" },
  q36: "主役のほかに、鳥も写っています。",
  q37: "主役のほかに、昆虫も写っています。",
  q38: "主役のほかに、動物も写っています。",
  q39: "巣や食痕など、生き物の痕跡も写っています。",
  q40: "魚や水生生物も見えます。",
  q43: { spring: "写真全体からは、春の気配が感じられます。", early_summer: "写真全体からは、初夏の気配が感じられます。", mid_summer: "写真全体からは、盛夏の気配が感じられます。", autumn: "写真全体からは、秋の気配が感じられます。", winter: "写真全体からは、冬の気配が感じられます。" },
  q44: "落ち実や、落ちた果実も写っています。",
  q45: "朝や夕方の、特徴のある光で撮られています。",
  q46: { golden: "夕方や朝の、金色の光の時間帯です。", backlight: "逆光で撮られています。影の形が見どころです。" },
  q47: { "季節の初め頃": "季節は、まだ初め頃の様子です。", "季節の終わり頃": "季節は、終わり頃の様子です。" },
  q48: "花びらや種子が、地面に散っている様子も写っています。",
  q49: "つる植物が、ほかの植物や構造物に絡んでいます。",
  q54: "立派な大木も写っています。この場所の目印です。",
  q55: { "少し荒れている": "この場所には、少し荒れているところがあります。前の記録と見比べると、変化が見えるかもしれません。", "目立って荒れている・損傷している": "この場所には、目立って荒れている・傷んでいるところがあります。前の記録と見比べると、変化が見えるかもしれません。" },
};

export function pickSceneBeat(adopted: AdoptedFinding[], allowedQuestions?: ReadonlySet<string>): { q: string; text: string } | null {
  for (const qid of BEAT_PRIORITY) {
    if (BEAT_EXCLUDE.has(qid)) continue;
    if (allowedQuestions && !allowedQuestions.has(qid)) continue;
    const f = adopted.find((x) => x.q === qid);
    if (!f) continue;
    const t = BEAT_TEXT[qid];
    if (!t) continue;
    const text = typeof t === "string" ? t : (f.value ? t[f.value] : undefined);
    if (text) return { q: qid, text };
  }
  return null;
}
