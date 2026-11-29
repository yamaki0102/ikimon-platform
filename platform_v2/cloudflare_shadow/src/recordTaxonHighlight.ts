import type { D1Database } from "./core/env";
import { primaryOrganismItemId, type TaxonNote } from "./recordAiNote";
import { FEATURE_TERMS, deterministicUuid, type RecordReading } from "./recordReading";

type HighlightDb = Pick<D1Database, "prepare">;
export type TaxonNoteGenerate = (request: Record<string, unknown>) => Promise<string>;

export const TAXON_NOTE_AXIS = "taxon_highlight";
export const TAXON_NOTE_VERSION = "taxon-note/1";
export const TAXON_NOTE_SOURCE = "ai_taxon_note";
export const TAXON_NOTE_MAX_CHARS = 44;
export const TAXON_NOTE_MAX_ATTEMPTS = 2;
export const taxonCacheKey = (name: string): string => `taxon:${name}`;

export const TAXON_NOTE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    fact: { type: "string" },
    kind: { type: "string", enum: ["none", "diet", "season", "identify", "body", "behavior"] },
    months: { type: "array", maxItems: 6, items: { type: "integer" } },
    confidence: { type: "string", enum: ["high", "low"] },
  },
  required: ["fact", "kind", "months", "confidence"],
} as const;

const NOTE_BANNED = /珍し|貴重|毒|食べられ|食用|危険|必ず|絶対|最大|最小|世界|固有|日本では|[A-Za-z]|[!！?？]|見られ|見かけ|[0-9０-９]|確認できる|かもしれ|ことがあります|と思われ|おすすめ|あなた|してください|よう(?:です|で|だ|な|に)|といえ|と言え|でしょう|よく|多く|たくさん|いつも|ふつう|普通|一般的|吸う|吸っ|なめ|味|辛|薬|効|サラダ|利用|料理|香り|芳香|匂|臭/u;
const BROAD_NAME = /草地|雑草|植物$|広葉樹|針葉樹|水草|生きもの|^[虫鳥草木花]$|草本類?$/u;

export function taxonNoteFailures(text: string): string[] {
  const failures: string[] = [];
  const length = [...text].length;
  if (!/^[^。\n]+。$/u.test(text) || length > TAXON_NOTE_MAX_CHARS || length < 8) failures.push("shape");
  if (!/(?:です|ます)。$/u.test(text)) failures.push("ending");
  if (NOTE_BANNED.test(text.normalize("NFKC"))) failures.push("banned");
  return failures;
}

export function buildTaxonNotePrompt(name: string, feedback = ""): string {
  return [
    `日本の自然観察サイトで、観察記録に添える「生きものの見どころ」を1つだけ作ります。対象は「${name}」です（種・属・科などの分類名。その名前の生きもの全体に当てはまることだけを書く）。`,
    "条件:",
    "- 図鑑や観察の手引きに載っている、広く知られた確かな事実だけを書く。少しでも自信がない・種によって違う時は fact を空文字、confidence を low にする。",
    "- 「へえ、そうなんだ」と観察が楽しくなる、その生きものらしい具体的な事実を1つ選ぶ。話題は次のどれか: 幼虫・成虫の食べもの／食草（diet）、目立つ時期（season）、見分けのコツ（identify）、他と違う体のつくり（body）、ふるまい（behavior）。「身近な場所にいる」「日当たりのよい所に生える」のような、どの生きものにも言える一般論は書かない。具体的な事実が思いつかなければ fact を空文字にする。",
    "- 1文、40字以内、「です」「ます」で終える。算用数字は使わない。主語は省略してよい。例: 「幼虫はシロツメクサなどマメ科の葉を食べます。」「成虫は秋に数が増えます。」",
    "- 禁止: 珍しい・貴重・毒・食べられる・危険・必ず・絶対・最大・最小・世界・日本固有・英字・感嘆符・「見られます」「見かけます」・「ようです」「ような」・「よく」「多く」・味や匂い・利用法・評価や命令。",
    "- 名前が実在の生きものの分類名でない時（場所・状態・雑多な集まり・範囲が広すぎる名前。例: 草地、雑草、双子葉植物）は fact を空文字にする。",
    "- 文は主語を省略し、事実だけを平易に書く。確実に正しいと言えることだけにする。",
    "- months: その生きものが最も目立つ月（1〜12、最大6個）。確かな時だけ入れ、不明なら空配列。",
    feedback,
  ].filter(Boolean).join("\n");
}

type CardRow = { visit_id: string; body: string; quality_gate_json: string | null };

const parseGate = (value: string | null): { months: number[] } => {
  try {
    const parsed = JSON.parse(value ?? "{}") as { months?: unknown };
    return { months: Array.isArray(parsed.months) ? parsed.months.filter((month): month is number => Number.isInteger(month) && month >= 1 && month <= 12) : [] };
  } catch {
    return { months: [] };
  }
};

export const isBroadName = (name: string): boolean => BROAD_NAME.test(name);

export function buildTaxonVerifyPrompt(name: string, fact: string): string {
  return [
    `次の文は、日本の図鑑・専門書の記述として「${name}」全体に当てはまる正しい事実ですか。厳しく確認してください。`,
    `文: ${fact}`,
    "断言できる時だけ ok。少しでも不確か・種や条件による例外がある・言い過ぎ・逆の説もある・別の生きものの話に見える時は ng にする。",
  ].join("\n");
}

export const TAXON_VERIFY_SCHEMA = {
  type: "object",
  properties: { verdict: { type: "string", enum: ["ok", "ng"] }, reason: { type: "string" } },
  required: ["verdict", "reason"],
} as const;

export function organismNames(reading: RecordReading): string[] {
  const names = new Set<string>();
  const primaryId = primaryOrganismItemId(reading);
  for (const level of [...reading.media, reading.recordLevel]) {
    for (const found of level.found) {
      const name = found.kind === "organism" && found.itemId === primaryId ? found.name?.vernacular?.trim() : null;
      if (name && [...name].length >= 2 && !FEATURE_TERMS.some(([, label]) => label === name) && !isBroadName(name)) names.add(name);
    }
  }
  return [...names];
}

export async function loadTaxonNotes(db: HighlightDb, names: readonly string[]): Promise<{ notes: TaxonNote[]; checked: Set<string> }> {
  if (names.length === 0) return { notes: [], checked: new Set() };
  try {
    const rows = (await db.prepare(
      `SELECT visit_id, body, quality_gate_json FROM record_reading_cards
        WHERE axis = '${TAXON_NOTE_AXIS}' AND visit_id IN (${names.map(() => "?").join(",")})`,
    ).bind(...names.map(taxonCacheKey)).all<CardRow>()).results;
    const notes: TaxonNote[] = [];
    const checked = new Set<string>();
    for (const row of rows) {
      const name = row.visit_id.slice("taxon:".length);
      checked.add(name);
      const body = row.body.trim();
      if (body && taxonNoteFailures(body).length === 0) notes.push({ key: name, names: [name], text: body, source: TAXON_NOTE_SOURCE, months: parseGate(row.quality_gate_json).months });
    }
    return { notes, checked };
  } catch {
    return { notes: [], checked: new Set() };
  }
}

export async function generateAndStoreTaxonNote(
  db: HighlightDb,
  name: string,
  model: string,
  generate: TaxonNoteGenerate,
): Promise<TaxonNote | null> {
  let feedback = "";
  let fact = "";
  let months: number[] = [];
  let answered = false;
  for (let attempt = 0; attempt < TAXON_NOTE_MAX_ATTEMPTS; attempt += 1) {
    const raw = await generate({
      contents: [{ role: "user", parts: [{ text: buildTaxonNotePrompt(name, feedback) }] }],
      generationConfig: { maxOutputTokens: 512, responseMimeType: "application/json", responseJsonSchema: TAXON_NOTE_OUTPUT_SCHEMA, thinkingConfig: { thinkingLevel: "minimal" } },
    });
    let parsed: { fact?: unknown; months?: unknown; confidence?: unknown } = {};
    try { parsed = JSON.parse(raw) as typeof parsed; } catch { parsed = {}; }
    answered = true;
    const text = typeof parsed.fact === "string" ? parsed.fact.trim() : "";
    if (text === "" || parsed.confidence !== "high") { fact = ""; break; }
    const failures = taxonNoteFailures(text);
    if (failures.length === 0) {
      const checked = await generate({
        contents: [{ role: "user", parts: [{ text: buildTaxonVerifyPrompt(name, text) }] }],
        generationConfig: { maxOutputTokens: 256, responseMimeType: "application/json", responseJsonSchema: TAXON_VERIFY_SCHEMA, thinkingConfig: { thinkingLevel: "minimal" } },
      });
      let verdict = "ng";
      try { verdict = String((JSON.parse(checked) as { verdict?: unknown }).verdict); } catch { verdict = "ng"; }
      if (verdict !== "ok") { fact = ""; break; }
      fact = text;
      months = Array.isArray(parsed.months) ? parsed.months.filter((month): month is number => Number.isInteger(month) && month >= 1 && month <= 12).slice(0, 6) : [];
      break;
    }
    feedback = `前回の「${text}」は不合格でした（${failures.join("、")}）。条件を守って書き直すか、自信がなければ空文字にしてください。`;
  }
  if (!answered) return null;
  await db.prepare(
    `INSERT INTO record_reading_cards (card_id, visit_id, axis, title, body, sources_json, visibility, generation_condition_json, quality_gate_json, model_version, created_by_user_id)
     VALUES (?, ?, '${TAXON_NOTE_AXIS}', ?, ?, '[]', 'system', '{}', ?, ?, NULL)
     ON CONFLICT(visit_id, axis) DO UPDATE SET body = excluded.body, quality_gate_json = excluded.quality_gate_json,
       model_version = excluded.model_version, updated_at = CURRENT_TIMESTAMP`,
  ).bind(await deterministicUuid(`taxon-note:${name}`), taxonCacheKey(name), name, fact, JSON.stringify({ months, version: TAXON_NOTE_VERSION }), `${TAXON_NOTE_VERSION}:${model}`).run();
  return fact ? { key: name, names: [name], text: fact, source: TAXON_NOTE_SOURCE, months } : null;
}

export async function resolveTaxonNotes(
  db: HighlightDb,
  reading: RecordReading,
  generation?: { model: string; generate: TaxonNoteGenerate },
): Promise<{ notes: TaxonNote[]; checked: Set<string> }> {
  const names = organismNames(reading);
  const loaded = await loadTaxonNotes(db, names);
  if (!generation) return loaded;
  for (const name of names) {
    if (loaded.checked.has(name)) continue;
    try {
      const note = await generateAndStoreTaxonNote(db, name, generation.model, generation.generate);
      loaded.checked.add(name);
      if (note) loaded.notes.push(note);
    } catch { /* not cached: retried on the next generation */ }
  }
  return loaded;
}
