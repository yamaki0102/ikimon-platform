import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAiNoteEvidence,
  buildAiNotePrompt,
  checkAiNoteSlot,
  chooseInviteKind,
  eligibleInviteKinds,
  autoCitedEvidence,
  checkAiNoteSlotWithRefs,
  evidenceMap,
  evidenceRefs,
  finalizeVisibleAiNoteSlots,
  numbersInText,
  parseAiNoteOutput,
  visibleAiNoteSlots,
  type AiNoteEvidence,
  type AiNoteSlotDraft,
  type StoredAiNoteSlot,
  type TaxonNote,
} from "./recordAiNote.js";
import type { ReadingFoundItem, ReadingPlaceFields, RecordReading } from "./recordReading.js";

const place = (over: Partial<ReadingPlaceFields> = {}): ReadingPlaceFields => ({ place_type: null, contact_surface: null, surrounding_cover: null, environment_condition: null, human_change: null, ...over });
const full = { kind: "full" as const };
const organism = (itemId: string, name: string, state: ReadingFoundItem["state"] = "ai_read"): ReadingFoundItem => ({
  itemId, kind: "organism", state, code: null, labelJa: null, observationId: `obs-${itemId}`, name: { vernacular: name, scientific: null, rank: "species" }, locator: full,
});
const feature = (itemId: string, code: string, labelJa: string): ReadingFoundItem => ({ itemId, kind: "feature", state: "ai_read", code, labelJa, observationId: null, name: null, locator: full });
const reading = (over: Partial<RecordReading["recordLevel"]> = {}, photos = 1): RecordReading => ({
  recordId: "rec-1",
  analyzed: true,
  media: Array.from({ length: photos }, (_, index) => ({ assetId: `a${index}`, mediaKind: "photo" as const, position: index, durationMs: null, found: [], place: place(), placeRead: false })),
  recordLevel: { found: [], place: place(), placeRead: false, ...over },
});
const note: TaxonNote = { key: "アオサギ", names: ["アオサギ"], text: "浅い水辺でじっと待ち、魚をとります。", source: "fixture", months: [11, 12] };
const countFact = (count: number) => ({ id: "count:place-season", label: "この場所とこの季節の公開記録", count });

const HERON = "11111111-1111-1111-1111-111111111111";
const WATER = "22222222-2222-2222-2222-222222222222";
const SURFACE = "33333333-3333-3333-3333-333333333333";
const base = reading({
  found: [organism(HERON, "アオサギ"), feature(WATER, "water_surface", "水面")],
  place: place({ contact_surface: { itemId: SURFACE, code: "water", labelJa: "水", state: "ai_read", actorKind: "ai", locator: full } }),
});
const ev = (opts: Parameters<typeof buildAiNoteEvidence>[1] = {}, r: RecordReading = base): AiNoteEvidence[] => buildAiNoteEvidence(r, opts);
const ids = { heron: `item:${HERON}`, water: `item:${WATER}`, surface: `item:${SURFACE}`, note: "taxon:アオサギ", season: "season:アオサギ" };
const draft = (slot: 1 | 2 | 3, text: string, evidence: string[], invite: string | null = null): AiNoteSlotDraft => ({ slot, text, evidence, invite });
const failures = (d: AiNoteSlotDraft, opts: Parameters<typeof buildAiNoteEvidence>[1] = {}) => checkAiNoteSlot(d, evidenceMap(ev(opts)));

const GOOD1 = "アオサギらしい鳥。浅い水辺でじっと待ち、魚をとります。";
const N = { taxonNotes: [note] };
const GOOD2 = "アオサギは浅い水辺でじっと待って魚をとります。";
const GOOD3 = "次は少し離れて、土手全体も一緒に入れると、場所の変化も残せます。";

test("evidence ids are stable item ids with capture facts and optional stored notes and counts", () => {
  const evidence = ev({ taxonNotes: [note], counts: [countFact(6)] });
  const byId = evidenceMap(evidence);
  assert.equal(byId.get(ids.heron)?.kind, "organism");
  assert.equal(byId.get(ids.heron)?.capture, false);
  assert.equal(byId.get(ids.water)?.capture, true);
  assert.equal(byId.get(ids.surface)?.kind, "place");
  assert.equal(byId.get(ids.note)?.kind, "taxon_note");
  assert.equal(byId.get(ids.note)?.organismItemId, HERON);
  assert.equal(byId.has(ids.season), false);
  assert.equal(byId.get("count:place-season")?.number, 6);
  assert.equal(ev({}, reading({}, 3)).find((item) => item.id === "fact:photo_count")?.number, 3);
  assert.equal(ev({}, reading({}, 1)).some((item) => item.id === "fact:photo_count"), false);
});

test("a clean slot 1, 2 and 3 pass every check", () => {
  assert.deepEqual(failures(draft(1, GOOD1, [ids.heron, ids.note]), N), []);
  assert.deepEqual(failures(draft(2, GOOD2, [ids.heron, ids.note]), { taxonNotes: [note] }), []);
  assert.deepEqual(failures(draft(3, GOOD3, [ids.water], "step_back_whole")), []);
});

test("check 1: evidence ids must exist, be present, and slot 1 must cite a taxon highlight", () => {
  assert.ok(failures(draft(1, GOOD1, []), N).includes("evidence_missing"));
  assert.ok(failures(draft(1, GOOD1, ["item:does-not-exist", ids.note]), N).includes("evidence_unknown"));
  assert.ok(failures(draft(1, GOOD1, [ids.heron])).includes("highlight_missing"));
  assert.ok(failures(draft(1, GOOD1, [ids.heron, ids.water]), N).includes("highlight_missing"));
  assert.ok(failures(draft(1, GOOD1, [ids.note]), N).includes("evidence_missing"));
  assert.ok(failures(draft(1, "ダイサギらしい鳥。浅い水辺でじっと待ち、魚をとります。", [ids.heron, ids.note]), N).includes("evidence_missing"));
  assert.ok(failures(draft(1, "アオサギらしい鳥。水面に浮かんで過ごします。", [ids.heron, ids.note]), N).includes("highlight_mismatch"));
  const text = "アオサギらしい鳥と水面です。";
  assert.deepEqual(autoCitedEvidence(text, [], ev()).sort(), [ids.heron, ids.water].sort());
});

test("check 2: praise, evaluation, commands and decorations are never accepted", () => {
  for (const text of [
    "よく撮れています。", "上手ですね。", "素晴らしい一枚です。", "すごい写真です。", "水面が写っているので、よく撮れています。",
    "正解の名前です。", "撮り直してください。", "水面が写っているのは確実に水辺です。", "あなたは水辺をよく見ています。", "水面が写っています！",
    "水面が写っていて🙂分かります。", "水面とHeronが写っています。", "水面が写っているのでレベルが高いです。",
  ]) assert.ok(failures(draft(1, text, [ids.water])).includes("banned"), text);
});

test("check 3: length is one or two sentences within 60 for slot 1, one sentence within 45/50 for slots 2 and 3", () => {
  assert.ok(failures(draft(1, `水面が写っているので、${"広い".repeat(30)}が分かります。`, [ids.water])).includes("length"));
  assert.ok(failures(draft(1, "アオサギらしい鳥。浅い水辺でじっと待ちます。魚をとります。", [ids.heron, ids.note]), N).includes("length"));
  assert.ok(failures(draft(1, "アオサギらしい鳥。浅い水辺でじっと待ち、魚をとります", [ids.heron, ids.note]), N).includes("length"));
  assert.ok(failures(draft(1, `アオサギらしい鳥。浅い水辺でじっと待ち、魚をとります。${"広い".repeat(20)}です。`, [ids.heron, ids.note]), N).includes("length"));
  assert.ok(failures(draft(3, `次は少し離れて、${"土手の".repeat(20)}全体も入れると、場所の変化も残せます。`, [ids.water], "step_back_whole")).includes("length"));
});

test("check 4: numbers need a stored count; frequency claims are never allowed from counts", () => {
  assert.ok(failures(draft(1, "水面が写っているので、12件の記録の中の一枚と分かります。", [ids.water])).includes("number"));
  assert.ok(failures(draft(2, "この場所の秋の確認済みの記録は6件です。", [ids.surface, "count:place-season"])).includes("number"));
  assert.deepEqual(failures(draft(2, "この場所の秋の公開記録は6件あります。", ["count:place-season"]), { counts: [countFact(6)] }), []);
  assert.ok(failures(draft(2, "この場所の秋の確認済みの記録は6件あります。", ["count:place-season"]), { counts: [countFact(6)] }).includes("confirmed_claim"));
  assert.deepEqual(numbersInText("一瞬で一緒に二枚と3件と十二羽とヨコバイの一種"), [3, 2, 12]);
  const freq = "この土手では秋によく見られます。";
  assert.ok(failures(draft(2, freq, [ids.surface])).includes("frequency"));
  assert.ok(failures(draft(2, freq, [ids.surface, "count:place-season"]), { counts: [countFact(4)] }).includes("frequency"));
  assert.ok(failures(draft(2, freq, [ids.surface, "count:place-season"]), { counts: [countFact(50)] }).includes("frequency"));
});

test("check 5: learning only for taxa with a stored explanation", () => {
  assert.ok(failures(draft(2, GOOD2, [ids.heron])).includes("learning_basis"));
  assert.ok(failures(draft(2, GOOD2, [ids.heron]), { taxonNotes: [note] }).includes("learning_basis"));
  assert.ok(failures(draft(2, "水は流れるものです。", [ids.water])).includes("learning_basis"));
  assert.ok(failures(draft(2, "足もとの面は水と読み取れます。", [ids.surface])).includes("learning_basis"));
});

test("check 5b: a name still only read by AI must be phrased as a hedge", () => {
  const plain = "アオサギは浅い水辺でじっと待ち、魚をとります。";
  assert.ok(failures(draft(1, plain, [ids.heron, ids.note]), N).includes("hedge"));
  const confirmed = buildAiNoteEvidence(reading({ found: [organism(HERON, "アオサギ", "confirmed"), feature(WATER, "water_surface", "水面")] }), N);
  assert.deepEqual(checkAiNoteSlot(draft(1, plain, [ids.heron, ids.note]), evidenceMap(confirmed)), []);
});

test("check 6: slot 3 is an invitation, never an order, and carries a known kind", () => {
  for (const text of [
    "次は少し離れて撮ってください。", "次は少し離れて撮りましょう。", "もっと離れて撮ること。", "全体が写っていないので、次は離れると、場所が分かります。",
    "次は近づいて、鳥の目も入れると、様子が分かります。", "次は巣を入れると、暮らしが分かります。",
  ]) assert.ok(failures(draft(3, text, [ids.water], "step_back_whole")).some((code) => code === "invite_form" || code === "banned"), text);
  assert.ok(failures(draft(3, GOOD3, [ids.water], "approach_closely")).includes("invite_kind"));
  assert.ok(failures(draft(3, GOOD3, [ids.water], null)).includes("invite_kind"));
  assert.ok(failures(draft(3, GOOD3, [ids.water], "sound")).includes("invite_kind"));
});

test("model output is parsed with aliases mapped to stored ids and unknown refs kept for rejection", () => {
  const { prompt, aliases } = buildAiNotePrompt({ evidence: ev(), inviteKind: "other_angle" });
  assert.match(prompt, /e1: /);
  assert.match(prompt, /種類は other_angle/);
  assert.match(prompt, /枠2は出さない/);
  assert.doesNotMatch(buildAiNotePrompt({ evidence: ev(), inviteKind: null }).prompt, /種類は/);
  const out = JSON.stringify({ slots: [
    { slot: 3, text: GOOD3, evidence: ["e2"], invite_kind: "step_back_whole" },
    { slot: 1, text: GOOD1, evidence: ["e2", "e9", "e1"], invite_kind: "none" },
    { slot: 1, text: "重複", evidence: [], invite_kind: "none" },
  ] });
  const drafts = parseAiNoteOutput(out, aliases);
  assert.deepEqual(drafts.map((d) => d.slot), [1, 3]);
  assert.ok(drafts[0]!.evidence.includes("e9"));
  assert.equal(drafts[0]!.invite, null);
  assert.deepEqual(parseAiNoteOutput("not json", aliases), []);
});

const stored = (slot: 1 | 2 | 3, text: string, evidenceIds: string[], invite: string | null = null, status = "ready"): StoredAiNoteSlot => ({
  slot, text, invite, status, evidence: evidenceRefs(evidenceIds, evidenceMap(ev({ taxonNotes: [note] }))),
});

test("only passing slots show; a corrected evidence item hides exactly the slots that cite it", () => {
  const rows = [stored(1, GOOD1, [ids.heron, ids.note]), stored(2, GOOD2, [ids.heron, ids.note]), stored(3, GOOD3, [ids.water], "step_back_whole")];
  const now = ev({ taxonNotes: [note] });
  assert.deepEqual(visibleAiNoteSlots(rows, now, { owner: true }).visible.map((s) => s.slot), [1, 2, 3]);
  const corrected = buildAiNoteEvidence(reading({
    found: [organism(HERON, "ダイサギ", "confirmed"), feature(WATER, "water_surface", "水面")],
    place: base.recordLevel.place,
  }), { taxonNotes: [note] });
  const after = visibleAiNoteSlots(rows, corrected, { owner: true });
  assert.deepEqual(after.visible.map((s) => s.slot), [3]);
  assert.deepEqual(after.staleSlots, [1, 2]);
  const removed = visibleAiNoteSlots(rows, ev({ taxonNotes: [note] }, reading()), { owner: true });
  assert.deepEqual(removed.visible, []);
  assert.deepEqual([...removed.staleSlots].sort(), [1, 2, 3]);
});

test("slot 3 is never visible to a viewer who is not the owner, even if stored and valid", () => {
  const rows = [stored(1, GOOD1, [ids.heron, ids.note]), stored(3, GOOD3, [ids.water], "step_back_whole")];
  const other = visibleAiNoteSlots(rows, ev(N), { owner: false });
  assert.deepEqual(other.visible.map((s) => s.slot), [1]);
  assert.deepEqual(finalizeVisibleAiNoteSlots([{ slot: 3, text: GOOD3 }], false), []);
});

test("stale-status rows, rule-breaking stored text and over-long totals are never rendered", () => {
  assert.deepEqual(visibleAiNoteSlots([stored(1, GOOD1, [ids.heron, ids.note], null, "stale")], ev(N), { owner: true }).visible, []);
  assert.deepEqual(visibleAiNoteSlots([stored(1, "水面が写っているので、よく撮れています。", [ids.water])], ev(), { owner: true }).visible, []);
  assert.deepEqual(visibleAiNoteSlots([stored(1, "6枚の写真には、舗装された人工の面の上にいるコガネムシの仲間のようです。", [ids.water])], ev(), { owner: true }).visible, []);
  assert.deepEqual(finalizeVisibleAiNoteSlots([{ slot: 1, text: "上手ですね。" }, { slot: 2, text: "水面があります。" }], true).map((s) => s.slot), [2]);
  assert.ok(checkAiNoteSlotWithRefs(draft(1, GOOD1, []), [{ id: ids.note, fp: "x" }, { id: ids.heron, fp: "y" }], evidenceMap(ev(N))).includes("evidence_stale"));
});

test("slot 1 is the organism highlight: it never restates the photo or concludes about the place", () => {
  for (const text of [
    "アオサギらしい鳥と水面が写っているので、浅い水辺だと分かります。",
    "アオサギらしい鳥が写っているので、水辺で出会った記録だと分かります。",
    "アオサギらしい鳥が写っています。浅い水辺でじっと待ちます。",
    "アオサギらしい鳥。浅い水辺でじっと待つ場所だと分かります。",
    "アオサギらしい鳥。浅い水辺でじっと待ち、魚をとるようです。",
    "アオサギらしい鳥。浅い水辺でじっと待ち、魚をとります。写真に収めました。",
    "アオサギらしい鳥。浅い水辺でじっと待つのは貴重です。",
    "アオサギらしい鳥。浅い水辺でじっと待つ。",
  ]) assert.ok(failures(draft(1, text, [ids.heron, ids.note]), N).some((code) => ["restate", "narration", "fluency", "banned", "length"].includes(code)), text);
  for (const text of [
    "アオサギらしい鳥。浅い水辺でじっと待ち、魚をとります。",
    "アオサギらしい鳥は、浅い水辺でじっと待ち、魚をとります。",
  ]) assert.deepEqual(failures(draft(1, text, [ids.heron, ids.note]), N), [], text);
});

test("a season word needs the highlight text or the season evidence, and the season evidence exists only when the month is in the note", () => {
  const autumn = "アオサギらしい鳥。浅い水辺でじっと待ち、秋に魚をとります。";
  assert.ok(failures(draft(1, autumn, [ids.heron, ids.note]), N).includes("season_unfounded"));
  assert.equal(ev({ ...N, month: 11 }).some((item) => item.id === ids.season), true);
  assert.equal(ev({ ...N, month: 5 }).some((item) => item.id === ids.season), false);
  assert.ok(!failures(draft(1, autumn, [ids.heron, ids.note, ids.season]), { ...N, month: 11 }).includes("season_unfounded"));
});

test("awkward count phrasing is rejected in slot 2 and the plain count form passes", () => {
  assert.ok(failures(draft(2, "この場所とこの季節には、65件の公開された記録の数があります。", ["count:place-season"]), { counts: [countFact(65)] }).includes("count_phrase"));
  assert.deepEqual(failures(draft(2, "このあたりの秋には、公開された記録が6件あります。", ["count:place-season"]), { counts: [countFact(6)] }), []);
});

test("check 2c: narration and evaluation-like wording is rejected in every slot", () => {
  for (const text of ["写真に収めました。", "記録されています。", "貴重な場所です。", "素敵な景色です。", "魅力のある水辺です。", "草むらで過ごしています。"]) {
    assert.ok(failures(draft(2, text, [ids.water])).some((code) => code === "narration" || code === "banned"), text);
  }
});

test("slot 3 is chosen from what the stored readings lack and does not collapse to one pattern", () => {
  const oneClose = reading({ found: [organism(HERON, "アオサギ")], place: place() }, 1);
  assert.ok(eligibleInviteKinds(oneClose).includes("step_back_whole"));
  assert.ok(eligibleInviteKinds(oneClose).includes("other_angle"));
  assert.ok(eligibleInviteKinds(oneClose).includes("sound"));
  assert.ok(eligibleInviteKinds(oneClose).includes("ground_contact"));
  const withFence = reading({ found: [organism(HERON, "コガネムシ"), feature(WATER, "fence", "柵")], place: place({ place_type: { itemId: SURFACE, code: "urban", labelJa: "まちなか", state: "ai_read", actorKind: "ai", locator: full } }) }, 4);
  assert.ok(!eligibleInviteKinds(withFence).includes("scale_reference"));
  assert.ok(!eligibleInviteKinds(withFence).includes("other_angle"));
  assert.ok(!eligibleInviteKinds(withFence).includes("step_back_whole"));
  assert.deepEqual(eligibleInviteKinds(reading({}, 1)), ["ground_contact"]);
  assert.equal(chooseInviteKind([], "r", []), null);
  assert.equal(chooseInviteKind(["sound"], "r", ["sound"]), null);
  const eligible = eligibleInviteKinds(oneClose);
  const counts = new Map<string, number>();
  for (let index = 0; index < 400; index += 1) {
    const kind = chooseInviteKind([...eligible, "other_season"], `record-${index}`, [])!;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  assert.ok(Math.max(...counts.values()) <= 400 * 0.3, JSON.stringify([...counts]));
  assert.ok(counts.size >= 4);
  assert.ok((counts.get("other_season") ?? 0) < 400 * 0.3);
});

test("rule version is bumped past ai-note/2 so earlier notes regenerate, and the prompt makes the organism the subject without the generic pavement example", async () => {
  const { AI_NOTE_RULE_VERSION } = await import("./recordAiNote.js");
  assert.notEqual(AI_NOTE_RULE_VERSION, "ai-note/2");
  const { prompt } = buildAiNotePrompt({ evidence: ev({ ...N, counts: [countFact(6)] }), inviteKind: null, recordId: "r" });
  assert.doesNotMatch(prompt, /舗装/u);
  assert.match(prompt, /この生きものの見どころ/u);
  assert.match(prompt, /写っているものを言い直す文/u);
  assert.match(prompt, /記録の数があります/u);
  assert.match(buildAiNotePrompt({ evidence: ev(), inviteKind: null }).prompt, /枠1は出さない/u);
});

test("slot 1 rests on the primary organism only: a background plant never gets a highlight, and without a primary highlight slot 1 is not possible", () => {
  const MOTH = "55555555-5555-5555-5555-555555555555";
  const PLANT = "66666666-6666-6666-6666-666666666666";
  const mothNote: TaxonNote = { key: "ヒメハマキガ科", names: ["ヒメハマキガ科"], text: "幼虫は葉を巻いて中で育ちます。", source: "fixture" };
  const plantNote: TaxonNote = { key: "キク科", names: ["キク科"], text: "小さな花が集まって一つの花に見えます。", source: "fixture" };
  const two = reading({ found: [organism(MOTH, "ヒメハマキガ科"), organism(PLANT, "キク科")] });
  const both = buildAiNoteEvidence(two, { taxonNotes: [mothNote, plantNote] });
  assert.deepEqual(both.filter((item) => item.kind === "taxon_note").map((item) => item.id), ["taxon:ヒメハマキガ科"]);
  const plantText = "キク科らしい草。小さな花が集まって一つの花に見えます。";
  const asDraft = draft(1, plantText, [`item:${PLANT}`, "taxon:キク科"]);
  assert.ok(checkAiNoteSlot(asDraft, evidenceMap(both)).length > 0);
  const onlyPlant = buildAiNoteEvidence(two, { taxonNotes: [plantNote] });
  assert.equal(onlyPlant.some((item) => item.kind === "taxon_note"), false);
  assert.ok(checkAiNoteSlot(draft(1, plantText, [`item:${PLANT}`]), evidenceMap(onlyPlant)).includes("highlight_missing"));
  const pinned = reading({ found: [organism(MOTH, "ヒメハマキガ科"), organism(PLANT, "キク科")] });
  assert.equal(buildAiNoteEvidence({ ...pinned, primaryItemId: PLANT }, { taxonNotes: [mothNote, plantNote] }).filter((item) => item.kind === "taxon_note")[0]?.id, "taxon:キク科");
});
