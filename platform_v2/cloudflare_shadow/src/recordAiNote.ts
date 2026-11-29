import { FEATURE_TERMS, PLACE_SLOTS, type PlaceSlot, type RecordReading, type ReadingFoundItem, type ReadingPlaceValue } from "./recordReading";

export const AI_NOTE_RULE_VERSION = "ai-note/4";
export type AiNoteSlotNo = 1 | 2 | 3;
export const AI_NOTE_SLOT_NUMBERS: readonly AiNoteSlotNo[] = [1, 2, 3];
export const AI_NOTE_SLOT_MAX_CHARS: Record<AiNoteSlotNo, number> = { 1: 60, 2: 45, 3: 50 };
export const AI_NOTE_TOTAL_MAX_CHARS = 140;
export const AI_NOTE_FREQUENCY_MIN_COUNT = 5;
export const AI_NOTE_DISCLOSURE_KEY = "aiGeneratedTitleAndNote";

export const INVITE_KINDS = ["step_back_whole", "ground_contact", "scale_reference", "other_angle", "leaf_or_flower", "other_season", "sound"] as const;
export type InviteKind = (typeof INVITE_KINDS)[number];
export const isInviteKind = (value: unknown): value is InviteKind => typeof value === "string" && (INVITE_KINDS as readonly string[]).includes(value);

const INVITE_HINT_JA: Record<InviteKind, string> = {
  step_back_whole: "少し離れて全体を入れる",
  ground_contact: "足もとと地面の境目を入れる",
  scale_reference: "大きさの比べられる物（手や硬貨など）を一緒に入れる",
  other_angle: "別の角度から撮る",
  leaf_or_flower: "葉や花の一部を入れる（植物のみ）",
  other_season: "同じ場所を別の季節にも撮る",
  sound: "音も一緒に残す",
};

export type AiNoteEvidenceKind = "organism" | "feature" | "place" | "photo_fact" | "taxon_note" | "count" | "season";
export type AiNoteEvidence = {
  id: string;
  kind: AiNoteEvidenceKind;
  fp: string;
  label: string;
  capture: boolean;
  number: number | null;
  organismItemId: string | null;
  nameJa: string | null;
  aiRead: boolean;
  terms: string[];
  focus?: boolean;
  noteText?: string;
};
export type AiNoteEvidenceRef = { id: string; fp: string };
export type AiNoteSlotDraft = { slot: AiNoteSlotNo; text: string; evidence: string[]; invite: string | null };

export type TaxonNote = { key: string; names: readonly string[]; text: string; source: string; months?: readonly number[] };
export type AiNoteCountFact = { id: string; label: string; count: number };
export const DEFAULT_TAXON_NOTES: readonly TaxonNote[] = [];

const PLACE_SLOT_LABEL_JA: Record<PlaceSlot, string> = {
  place_type: "場所の種類",
  contact_surface: "足もとの面",
  surrounding_cover: "まわりのようす",
  environment_condition: "光や水のようす",
  human_change: "人の手の跡",
};

const NON_FOCUS_PLACE_CODES = new Set(["unknown", "none_visible", "mixed_cover", "soil_gravel_litter"]);
const STATE_JA = { ai_read: "AIの読み取り", proposed: "提案あり", confirmed: "確認済み" } as const;

export type AiNoteFailure =
  | "evidence_missing" | "evidence_unknown" | "evidence_stale" | "capture_fact_missing"
  | "banned" | "narration" | "fluency" | "reveal_missing" | "length" | "number" | "frequency" | "hedge" | "restate" | "highlight_missing" | "highlight_mismatch" | "season_unfounded" | "count_phrase" | "learning_basis" | "confirmed_claim" | "invite_form" | "invite_kind";

export type AiNoteEvidenceOptions = { taxonNotes?: readonly TaxonNote[]; counts?: readonly AiNoteCountFact[]; month?: number | null };

const termsOf = (label: string): string[] => label.split(/[・や、]/u).map((part) => part.trim()).filter((part) => [...part].length >= 2);
const fp = (...parts: Array<string | null | undefined>): string => parts.map((part) => part ?? "").join("|");

export function primaryOrganismItemId(reading: RecordReading): string | null {
  if (reading.primaryItemId) return reading.primaryItemId;
  for (const level of [reading.recordLevel, ...reading.media]) {
    const first = level.found.find((found) => found.kind === "organism");
    if (first) return first.itemId;
  }
  return null;
}

export function buildAiNoteEvidence(reading: RecordReading, options: AiNoteEvidenceOptions = {}): AiNoteEvidence[] {
  const out = new Map<string, AiNoteEvidence>();
  const notes = options.taxonNotes ?? DEFAULT_TAXON_NOTES;
  const primaryId = primaryOrganismItemId(reading);
  const put = (item: AiNoteEvidence) => { if (!out.has(item.id)) out.set(item.id, item); };
  const addFound = (found: ReadingFoundItem) => {
    if (found.kind === "organism") {
      const vernacular = found.name?.vernacular?.trim() || null;
      const scientific = found.name?.scientific?.trim() || null;
      const nameJa = vernacular;
      if (!nameJa && !scientific) return;
      if (nameJa && FEATURE_TERMS.some(([, label]) => label === nameJa)) return;
      const id = `item:${found.itemId}`;
      put({
        id, kind: "organism", fp: fp("o", vernacular, scientific, found.state), capture: false, number: null,
        organismItemId: found.itemId, nameJa, aiRead: found.state === "ai_read", terms: nameJa ? [nameJa] : [],
        label: `見つかったもの: ${nameJa ?? scientific}（${STATE_JA[found.state]}）${found.state === "ai_read" && nameJa ? `※文中では必ず「${nameJa}らしい〇〇」の形にする（〇〇は鳥・虫・草・木・生きもの等）` : ""}`,
      });
      const note = found.itemId !== primaryId ? undefined : notes.find((entry) => entry.names.some((name) => name === vernacular || name === scientific));
      if (note) {
        put({
          id: `taxon:${note.key}`, kind: "taxon_note", fp: fp("n", note.key, note.text), capture: false, number: null,
          organismItemId: found.itemId, nameJa: null, aiRead: false, terms: [], noteText: note.text,
          label: `この生きものの見どころ（${nameJa ?? scientific}）: ${note.text}`,
        });
        if (options.month && note.months?.includes(options.month)) {
          put({
            id: `season:${note.key}`, kind: "season", fp: fp("s", note.key, String(options.month)), capture: false, number: null,
            organismItemId: found.itemId, nameJa: null, aiRead: false, terms: [], label: `季節: この記録の時期は、${nameJa ?? scientific}が目立つ時期にあたる`,
          });
        }
      }
      return;
    }
    if (!found.labelJa || found.code === "unknown_feature") return;
    put({
      id: `item:${found.itemId}`, kind: "feature", fp: fp("f", found.code, found.state), capture: true, number: null,
      organismItemId: null, nameJa: null, aiRead: false, terms: termsOf(found.labelJa), label: `写っているもの: ${found.labelJa}（${STATE_JA[found.state]}）`, focus: true,
    });
  };
  const addPlace = (slot: PlaceSlot, value: ReadingPlaceValue | null) => {
    if (!value || value.code === "unknown" || !value.labelJa) return;
    put({
      id: `item:${value.itemId}`, kind: "place", fp: fp("p", slot, value.code, value.state), capture: true, number: null,
      organismItemId: null, nameJa: null, aiRead: false, terms: termsOf(value.labelJa), label: `${PLACE_SLOT_LABEL_JA[slot]}: ${value.labelJa}（${STATE_JA[value.state]}）`,
      focus: slot !== "place_type" && !NON_FOCUS_PLACE_CODES.has(value.code),
    });
  };
  const levels = [...reading.media, reading.recordLevel];
  for (const level of levels) {
    for (const found of level.found) addFound(found);
    for (const slot of PLACE_SLOTS) addPlace(slot, level.place[slot]);
  }
  const photos = reading.media.filter((media) => media.mediaKind === "photo").length;
  if (photos >= 2) {
    put({
      id: "fact:photo_count", kind: "photo_fact", fp: fp("c", String(photos)), capture: false, number: photos,
      organismItemId: null, nameJa: null, aiRead: false, terms: [], label: `写真の枚数: ${photos}枚`,
    });
  }
  for (const count of options.counts ?? []) {
    put({
      id: count.id, kind: "count", fp: fp("k", String(count.count)), capture: false, number: count.count,
      organismItemId: null, nameJa: null, aiRead: false, terms: [], label: `${count.label}: ${count.count}件`,
    });
  }
  return [...out.values()];
}

export const hasHighlightEvidence = (evidence: readonly AiNoteEvidence[]): boolean => evidence.some((item) => item.kind === "taxon_note");
export const hasNoteSubjectEvidence = (evidence: readonly AiNoteEvidence[]): boolean =>
  evidence.some((item) => item.capture || item.kind === "organism");

export function autoCitedEvidence(text: string, cited: readonly string[], evidence: readonly AiNoteEvidence[]): string[] {
  const extra = evidence.filter((item) => item.terms.some((term) => text.includes(term))).map((item) => item.id);
  return [...new Set([...cited, ...extra])];
}

export const evidenceMap = (evidence: readonly AiNoteEvidence[]): Map<string, AiNoteEvidence> => new Map(evidence.map((item) => [item.id, item]));
export const evidenceRefs = (ids: readonly string[], map: ReadonlyMap<string, AiNoteEvidence>): AiNoteEvidenceRef[] =>
  ids.flatMap((id) => { const item = map.get(id); return item ? [{ id, fp: item.fp }] : []; });

const BANNED_PATTERNS: readonly RegExp[] = [
  /よく撮れ|上手|素晴らし|すばらし|すごい|見事|きれいに撮|いい写真|良い写真|さすが|完璧|えらい|センス|才能|がんば|頑張/u,
  /正解|不正解|間違|失敗|惜しい|残念|もう少し|足りません|写っていません/u,
  /してください|しましょう|すべき|必要です|撮り直|してみて|なさい/u,
  /間違いなく|確実に|絶対/u,
  /他の人より|ランキング|レベル|ポイント|順位/u,
  /ありがとうございます|特記事項|[!！?？]|\p{Extended_Pictographic}/u,
  /^(?:あなた|貴方)/u,
  /[A-Za-z]{2,}|画像\s*\d|https?:/u,
  /立派|素敵|すてき|魅力|貴重|大切|嬉しい|うれしい|ぴったり|最適|理想的|ちょうど良|良い場所|いい場所|おすすめ|お見事|ならでは/u,
];
const BEHAVIOR_PATTERN = /過ごし|歩い|飛ん|泳い|食べ|休ん|鳴い|活動する|生息|好ま|好む|集ま|棲|すみか|住み/u;
const VAGUE_REVEAL = /環境|様子|状況|性質|雰囲気|生息|特徴|入っていない|手つかず|自然のまま|ありのまま|自然の広がり|静か|雨水|隠れ場所|混ざり合う/u;
const NARRATION_PATTERN = /収め[まて]|記録され|記録しま|撮影され|撮影しま|撮られて|写真に|枚の写真|写真が\d|写真は\d|\d+枚|写っており|写ってお|が見られます|が見られる|見受けられ|確認できます|確認できる/u;
const RESTATE_PATTERN = /写っ|写り|映っ|写る|ので、|から、|ため、|だと分かり|が分かり|場所です|場所だ/u;
const COUNT_AWKWARD = /の数があり|記録の数|件の公開|件の記録の数|数があります/u;
const FLUENCY_PATTERN = /よう(?:です|で|だ|な)|といえ|と言え|である。|でしょう/u;
const REVEAL_PATTERN = /^[^。、]{2,24}(?:、[^。、]{2,16})?(?:ので|から|ため)、[^。、]{3,28}(?:分かります|わかります|読み取れます|確かめられます|たどれます|残せます|見えてきます)。$/u;
const FACT_CLAUSE_END = /(?:写っている|写る|写り込んでいる|見える|入っている|ある|あり|映っている|広がっている|並んでいる|生えている|残っている|流れている|見られる|っている)(?:の)?$/u;
const INVITE_KIND_TEXT: Record<InviteKind, RegExp> = {
  step_back_whole: /離れ|全体|全景|引い/u,
  ground_contact: /足もと|足元|地面|境目/u,
  scale_reference: /大きさ|比べ|並べ|サイズ/u,
  other_angle: /角度|横から|別の|反対|裏|上から|正面/u,
  leaf_or_flower: /葉|花|実|枝/u,
  other_season: /季節|同じ場所/u,
  sound: /音|声|鳴/u,
};
const FREQUENCY_PATTERN = /よく見られ|多く見られ|たくさん見られ|毎年|いつも|ふつうに見られ|普通に見られ|この時期に多|よくいる|よく来る/u;
const HEDGE_PATTERN = /の仲間|に見え|と読み取れ|らしき|らしい|かもしれ|と思われ|と見られ/u;
const INVITE_PATTERN = /^次は[^。]{2,40}(?:と|ば)、[^。]{2,40}(?:残せます|分かります|わかります|見えてきます|確かめられます|比べられます|たどれます|伝わります|残せるかもしれません|分かるかもしれません)。$/u;
const INVITE_UNSAFE = /近づ|触[っれる]|捕ま|捕獲|巣|餌|えさ|追い[かけ]|写っていない|足りない|不足/u;
const COUNTER = "枚件羽匹頭本個種回人つ度日月年番";
const KANJI_DIGIT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function kanjiNumber(text: string): number {
  let total = 0;
  let current = 0;
  for (const ch of text) {
    if (ch === "百") { total += (current || 1) * 100; current = 0; }
    else if (ch === "十") { total += (current || 1) * 10; current = 0; }
    else current = KANJI_DIGIT[ch] ?? current;
  }
  return total + current;
}

export function numbersInText(text: string): number[] {
  const normalized = text.normalize("NFKC").replace(/一種/gu, "");
  const found: number[] = [...normalized.matchAll(/\d+(?:\.\d+)?/gu)].map((match) => Number(match[0]));
  for (const match of normalized.matchAll(new RegExp(`([一二三四五六七八九十百]+)(?=[${COUNTER}])`, "gu"))) found.push(kanjiNumber(match[1]!));
  return found;
}

function isTautology(text: string): boolean {
  const [factPart, ...rest] = text.split(/ので、|から、|ため、/u);
  const reveal = rest.join("");
  const fact = [...(factPart ?? "").replace(/(?:が|も|まで)?(?:写っている|写る|写り込んでいる|見える|入っている|ある|あり|映っている|広がっている|並んでいる|生えている|残っている|流れている|見られる|っている)(?:の)?$/u, "")];
  if (fact.join("").split(/[とやも、・]/u).some((part) => [...part].length >= 2 && reveal.includes(part))) return true;
  for (let index = 0; index + 3 <= fact.length; index += 1) if (reveal.includes(fact.slice(index, index + 3).join(""))) return true;
  return false;
}

export function aiNoteTextFailures(slot: AiNoteSlotNo, text: string, invite: string | null, options: { skipKind?: boolean } = {}): AiNoteFailure[] {
  const failures: AiNoteFailure[] = [];
  const normalized = text.normalize("NFKC");
  if (BANNED_PATTERNS.some((pattern) => pattern.test(normalized))) failures.push("banned");
  if (NARRATION_PATTERN.test(normalized) || (slot !== 1 && BEHAVIOR_PATTERN.test(normalized))) failures.push("narration");
  if (slot === 2 && COUNT_AWKWARD.test(normalized)) failures.push("count_phrase");
  if (FLUENCY_PATTERN.test(normalized)) failures.push("fluency");
  const length = [...text].length;
  const shape = slot === 1 ? /^[^。\n]+。(?:[^。\n]+。)?$/u : /^[^。\n]+。$/u;
  if (!shape.test(text) || length > AI_NOTE_SLOT_MAX_CHARS[slot]) failures.push("length");
  if (slot === 1 && (RESTATE_PATTERN.test(normalized) || !/(?:です|ます)。$/u.test(text))) failures.push("restate");
  if (slot === 3) {
    if (!INVITE_PATTERN.test(text) || INVITE_UNSAFE.test(text)) failures.push("invite_form");
    if (!options.skipKind) {
      if (!isInviteKind(invite) || !INVITE_KIND_TEXT[invite].test(text)) failures.push("invite_kind");
    }
  }
  return failures;
}

export function checkAiNoteSlot(draft: AiNoteSlotDraft, evidence: ReadonlyMap<string, AiNoteEvidence>): AiNoteFailure[] {
  const failures = aiNoteTextFailures(draft.slot, draft.text, draft.invite);
  const cited = draft.evidence.map((id) => evidence.get(id));
  if (draft.evidence.length === 0) failures.push("evidence_missing");
  if (cited.some((item) => !item)) failures.push("evidence_unknown");
  const known = cited.filter((item): item is AiNoteEvidence => Boolean(item));
  if (draft.slot === 1) {
    const notes = known.filter((item) => item.kind === "taxon_note");
    if (notes.length === 0) failures.push("highlight_missing");
    else {
      if (!notes.some((item) => item.noteText && draft.text.includes(item.noteText))) failures.push("highlight_mismatch");
      const subjectIds = new Set(notes.map((item) => item.organismItemId));
      const named = [...evidence.values()].some((item) => item.kind === "organism" && item.nameJa && subjectIds.has(item.organismItemId) && draft.text.includes(item.nameJa));
      if (!named) failures.push("evidence_missing");
      const seasonWord = /[春夏秋冬]/u.exec(draft.text)?.[0];
      if (seasonWord && !notes.some((item) => (item.noteText ?? "").includes(seasonWord)) && !known.some((item) => item.kind === "season")) failures.push("season_unfounded");
    }
  }
  const allowed = new Set(known.flatMap((item) => (item.number === null ? [] : [item.number])));
  if (numbersInText(draft.text).some((value) => !allowed.has(value))) failures.push("number");
  if (FREQUENCY_PATTERN.test(draft.text) && !known.some((item) => item.kind === "taxon_note")) failures.push("frequency");
  if (/確認済み/u.test(draft.text) && !known.some((item) => item.label.includes("（確認済み）"))) failures.push("confirmed_claim");
  for (const item of evidence.values()) {
    if (item.kind !== "organism" || !item.nameJa || !draft.text.includes(item.nameJa)) continue;
    if (!known.some((entry) => entry.id === item.id)) failures.push("evidence_missing");
    if (item.aiRead && draft.slot !== 2 && !HEDGE_PATTERN.test(draft.text)) failures.push("hedge");
    if (draft.slot === 2 && !known.some((entry) => entry.kind === "taxon_note" && entry.organismItemId === item.organismItemId)) failures.push("learning_basis");
  }
  if (draft.slot === 2 && !known.some((item) => item.kind === "taxon_note" || item.kind === "count")) failures.push("learning_basis");
  return [...new Set(failures)];
}

export function checkAiNoteSlotWithRefs(
  draft: AiNoteSlotDraft,
  refs: readonly AiNoteEvidenceRef[],
  current: ReadonlyMap<string, AiNoteEvidence>,
): AiNoteFailure[] {
  const failures = checkAiNoteSlot({ ...draft, evidence: refs.map((ref) => ref.id) }, current);
  if (refs.some((ref) => current.get(ref.id)?.fp !== ref.fp)) failures.push("evidence_stale");
  return [...new Set(failures)];
}

export const AI_NOTE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    slots: {
      type: "array", maxItems: 3,
      items: {
        type: "object",
        properties: {
          slot: { type: "integer", enum: [1, 2, 3] },
          text: { type: "string" },
          evidence: { type: "array", items: { type: "string" } },
          invite_kind: { type: "string", enum: ["none", ...INVITE_KINDS] },
        },
        required: ["slot", "text", "evidence", "invite_kind"],
      },
    },
  },
  required: ["slots"],
} as const;

const LANDSCAPE_FEATURES = new Set(["grass_patch", "tree_canopy", "water_surface", "revetment", "building", "bridge", "rock"]);
const SCALE_FEATURES = new Set(["artifact", "building", "bridge", "fence", "signboard", "pavement", "revetment"]);
const SINGING_NAME = /鳥|サギ|ガラス|スズメ|ヒヨドリ|ムクドリ|カモ|ヒワ|セミ|カエル|コオロギ|キリギリス|フクロウ|ウグイス|シジュウカラ/u;

export function eligibleInviteKinds(reading: RecordReading): InviteKind[] {
  const levels = [...reading.media, reading.recordLevel];
  const found = levels.flatMap((level) => level.found);
  const organisms = found.filter((item) => item.kind === "organism");
  const features = new Set(found.flatMap((item) => (item.kind === "feature" && item.code ? [item.code] : [])));
  const known = (slot: PlaceSlot) => levels.some((level) => level.place[slot] !== null && level.place[slot]!.code !== "unknown");
  const photos = reading.media.filter((media) => media.mediaKind === "photo").length;
  const hasOrganism = organisms.length > 0;
  const wideCount = [...features].filter((code) => LANDSCAPE_FEATURES.has(code)).length;
  const kinds: InviteKind[] = [];
  if (hasOrganism && wideCount < 2 && photos <= 2) kinds.push("step_back_whole");
  if (!known("contact_surface") || (hasOrganism && photos <= 2)) kinds.push("ground_contact");
  if (hasOrganism && ![...features].some((code) => SCALE_FEATURES.has(code))) kinds.push("scale_reference");
  if (hasOrganism && photos <= 2) kinds.push("other_angle");
  if (hasOrganism && organisms.some((item) => SINGING_NAME.test(item.name?.vernacular ?? ""))) kinds.push("sound");
  if (known("place_type") || features.size > 0) kinds.push("other_season");
  return kinds;
}

export function inviteBasisIds(kind: InviteKind, evidence: readonly AiNoteEvidence[]): string[] {
  const organism = evidence.filter((item) => item.kind === "organism").map((item) => item.id);
  const placeOrFeature = evidence.filter((item) => item.capture).map((item) => item.id);
  const pool = kind === "ground_contact" || kind === "other_season" ? placeOrFeature : organism.length > 0 ? organism : placeOrFeature;
  return pool.slice(0, 2);
}

const hashText = (value: string): number => {
  let hash = 2166136261;
  for (const ch of value) hash = Math.imul(hash ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return hash;
};

export function chooseInviteKind(eligible: readonly InviteKind[], recordId: string, avoid: readonly string[]): InviteKind | null {
  const open = eligible.filter((kind) => !avoid.includes(kind));
  if (open.length === 0) return null;
  const specific = open.filter((kind) => kind !== "other_season");
  const pool = specific.length > 0 && hashText(`season:${recordId}`) % 5 !== 0 ? specific : open;
  return [...pool].sort((left, right) => hashText(`${recordId}:${left}`) - hashText(`${recordId}:${right}`))[0]!;
}

export type AiNotePromptInput = { evidence: readonly AiNoteEvidence[]; inviteKind: InviteKind | null; recordId?: string; recentTexts?: readonly string[] };

export const AI_NOTE_FOCUS_COUNT = 2;

export function promptEvidence(evidence: readonly AiNoteEvidence[]): AiNoteEvidence[] {
  const seen = new Set<string>();
  return evidence.filter((item) => {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function focusEvidenceIds(evidence: readonly AiNoteEvidence[], recordId: string | undefined): string[] {
  if (!recordId) return [];
  return promptEvidence(evidence).filter((item) => item.capture && item.focus)
    .sort((left, right) => hashText(`${recordId}:${left.id}`) - hashText(`${recordId}:${right.id}`))
    .slice(0, AI_NOTE_FOCUS_COUNT).map((item) => item.id);
}

export function buildAiNotePrompt(input: AiNotePromptInput): { prompt: string; aliases: Map<string, string>; allowSlot2: boolean } {
  const aliases = new Map<string, string>();
  const shown = promptEvidence(input.evidence);
  const lines = shown.map((item, index) => {
    const alias = `e${index + 1}`;
    aliases.set(alias, item.id);
    return `${alias}: ${item.label}`;
  });
  const allowSlot2 = input.evidence.some((item) => item.kind === "count");
  const highlight = hasHighlightEvidence(input.evidence);
  const evidenceHasSeason = input.evidence.some((item) => item.kind === "season");
  const prompt = [
    "記録ページに置く短い日本語を作ってください。使える材料は下の根拠一覧だけです。一覧にない事実・名前・数・習性を足さないでください。「生きものの見どころ」は、その生きもの自体の確かな話です。",
    highlight
      ? "枠1（必須）: 根拠の「この生きものの見どころ」にある事実を使い、その生きものの見どころを書く。形は必ず『〇〇らしい〇〇。（見どころの文を一字一句そのまま）』の2文にする（例: 「モンキチョウらしい虫。幼虫はシロツメクサなどマメ科の葉を食べます。」）。60字以内。見どころの文は言い換えず、その後ろに何も足さない。名前が「AIの読み取り」のものは必ず「〇〇らしい〇〇」の形にする（長い名前は「〇〇らしい虫」のように種類を添える）。"
      : "枠1は出さない（この記録には、生きものの見どころの根拠が無い）。",
    highlight
      ? "枠1で絶対に書かないこと: 写っているものを言い直す文（「〜が写っているので」「〜が写っている」）、「〜な場所だと分かります」「〜が分かります」のような場所の結論、写真の枚数、「写真に」「収めました」「記録されています」、「〜のようです」。評価・称賛・命令・感嘆符・英字・数字。"
      : "",
    ...(highlight && evidenceHasSeason
      ? ["根拠に「季節」がある時は、この記録の時期が見どころの時期と重なると、見どころの文に絡めて言ってよい（例: 「秋に成虫が増えるので、この時期の記録は季節どおりです。」のような形。季節の語は見どころか根拠にあるものだけ）。季節の根拠が無い時は季節に触れない。"]
      : []),
    ...(highlight && (input.recentTexts?.length ?? 0) > 0
      ? [`この投稿者の直近の記録の枠1: ${input.recentTexts!.map((text) => `「${text}」`).join("")}。別の見どころ・別の書き出しにできる時は繰り返さない（同じ生きものなら同じでよい）。`]
      : []),
    allowSlot2
      ? "枠2（任意）: 根拠の「件数」の内容だけで、1文（45字以内）を書く。必ず『このあたりの〇〇（季節）には、公開された記録が△件あります。』の形にし、「記録の数があります」「数があります」のような言い方は使わない。件数は根拠に書かれた数のまま使う。「よく見られます」「多く見られます」のような頻度の言い方、「確認済み」は使わない。"
      : "枠2は出さない（保存済みの解説も件数も無い）。",
    input.inviteKind
      ? `枠3: 次の一歩の誘いを1文（50字以内）。種類は ${input.inviteKind}（${INVITE_HINT_JA[input.inviteKind]}）に決まっている。「次は〜すると、〜も残せます」または「次は〜すると、〜が分かります」の形だけ。命令にしない。生きものの名前は書かず「この生きもの」と書く。近づく・触る・捕まえる・巣や餌に関わる誘いは書かない。`
      : "枠3は出さない。",
    "禁止: 評価・称賛（よく撮れています、上手ですね、素敵、貴重等）、正解や不正解の判定、命令（〜してください）、言い切り（絶対・確実）、感嘆符、絵文字、英字、内部の番号。「あなたは」で始めない。数字は根拠一覧に書かれた数だけ。",
    "各枠には、根拠として使った一覧の記号（e1など）を evidence に入れる。枠1は「この生きものの見どころ」の根拠を必ず含める。材料が足りない枠は出力しない（slotsに含めない）。invite_kindは枠3だけ決まった種類、他は none。",
    "根拠一覧:",
    ...lines,
  ].join("\n");
  return { prompt, aliases, allowSlot2 };
}

export function parseAiNoteOutput(raw: string, aliases: ReadonlyMap<string, string>): AiNoteSlotDraft[] {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  const slots = parsed && typeof parsed === "object" ? (parsed as { slots?: unknown }).slots : null;
  if (!Array.isArray(slots)) return [];
  const seen = new Set<number>();
  const drafts: AiNoteSlotDraft[] = [];
  for (const entry of slots) {
    if (!entry || typeof entry !== "object") continue;
    const source = entry as Record<string, unknown>;
    const slot = source.slot;
    if (slot !== 1 && slot !== 2 && slot !== 3) continue;
    if (seen.has(slot) || typeof source.text !== "string") continue;
    seen.add(slot);
    const refs = Array.isArray(source.evidence) ? source.evidence.filter((value): value is string => typeof value === "string") : [];
    const invite = typeof source.invite_kind === "string" && source.invite_kind !== "none" ? source.invite_kind : null;
    drafts.push({ slot, text: source.text.trim(), evidence: [...new Set(refs.map((ref) => aliases.get(ref.trim().toLowerCase()) ?? ref))], invite: slot === 3 ? invite : null });
  }
  return drafts.sort((left, right) => left.slot - right.slot);
}

export type StoredAiNoteSlot = {
  slot: AiNoteSlotNo;
  text: string;
  evidence: AiNoteEvidenceRef[];
  invite: string | null;
  status: string;
};
export type VisibleAiNoteSlot = { slot: AiNoteSlotNo; text: string };

export function visibleAiNoteSlots(
  stored: readonly StoredAiNoteSlot[],
  current: readonly AiNoteEvidence[],
  viewer: { owner: boolean },
): { visible: VisibleAiNoteSlot[]; staleSlots: AiNoteSlotNo[] } {
  const map = evidenceMap(current);
  const visible: VisibleAiNoteSlot[] = [];
  const staleSlots: AiNoteSlotNo[] = [];
  for (const row of [...stored].sort((left, right) => left.slot - right.slot)) {
    if (row.slot === 3 && !viewer.owner) continue;
    if (row.status !== "ready") continue;
    const failures = checkAiNoteSlotWithRefs({ slot: row.slot, text: row.text, evidence: [], invite: row.invite }, row.evidence, map);
    if (failures.includes("evidence_stale")) { staleSlots.push(row.slot); continue; }
    if (failures.length > 0) continue;
    visible.push({ slot: row.slot, text: row.text });
  }
  return { visible: finalizeVisibleAiNoteSlots(visible, viewer.owner), staleSlots };
}

export function finalizeVisibleAiNoteSlots(slots: readonly VisibleAiNoteSlot[], owner: boolean): VisibleAiNoteSlot[] {
  const kept = slots.filter((entry) => (owner || entry.slot !== 3) && aiNoteTextFailures(entry.slot, entry.text, null, { skipKind: true }).length === 0);
  let total = 0;
  const out: VisibleAiNoteSlot[] = [];
  for (const entry of [...kept].sort((left, right) => left.slot - right.slot)) {
    total += [...entry.text].length;
    if (total > AI_NOTE_TOTAL_MAX_CHARS || out.length >= 3) break;
    out.push(entry);
  }
  return out;
}
