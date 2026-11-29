import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index.js";
import type { Env } from "./core/env.js";
import { SESSION_COOKIE_NAME } from "./core/shared.js";
import type { ObservationAiCandidate, ObservationAiSubjectCandidate } from "./cloudflareObservationAi.js";
import { buildObservationAiDualWritePlan, guardObservationAiMutation } from "./cloudflareObservationAiDualWrite.js";
import { generateAndStoreAiNote, loadVisibleAiNote, loadStoredAiNote } from "./recordAiNoteService.js";
import { FEATURE_VOCAB_VERSION } from "./recordReading.js";

const RECORD = "record-1";
const migration = (name: string) => readFileSync(path.join(process.cwd(), "migrations", "observations", name), "utf8");

type Prepared = { bind(...values: unknown[]): Prepared; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }>; exec(): void };
function d1(db: DatabaseSync) {
  const make = (sql: string, values: unknown[] = []): Prepared => ({
    bind: (...next) => make(sql, next),
    first: async <T>() => (db.prepare(sql).get(...(values as never[])) as T | undefined) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(values as never[])).changes) } }),
    exec: () => { db.prepare(sql).run(...(values as never[])); },
  });
  return {
    prepare: (sql: string) => make(sql),
    batch: async (statements: Prepared[]) => {
      db.exec("BEGIN");
      try { statements.forEach((statement) => statement.exec()); db.exec("COMMIT"); } catch (error) { db.exec("ROLLBACK"); throw error; }
      return [];
    },
  };
}

function openDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of ["0001_observation_write_contract.sql", "0067_record_observation_foundation.sql", "0024_record_reading_cards.sql", "0081_record_reading_items.sql", "0082_record_ai_notes.sql"]) db.exec(migration(file));
  db.exec("CREATE TABLE observation_reassessment_requests (request_id TEXT PRIMARY KEY, request_state TEXT, source_payload_json TEXT)");
  db.prepare(`INSERT INTO asset_ledger (asset_id, draft_id, observation_id, owner_user_id, object_key, mime, bytes, duration_ms, processing_state, created_at)
    VALUES ('a1', 'draft-1', ?, 'owner-1', 'key/a1', 'image/jpeg', 10, NULL, 'uploaded', '2026-11-25T00:00:00Z')`).run(RECORD);
  return db;
}

const subject = (name: string): ObservationAiSubjectCandidate => ({
  candidateKey: name, vernacularName: name, scientificName: null, rank: "species", confidence: 0.8, visualEvidence: [], needsMoreEvidence: [], subjectLocator: {}, assetIndex: 0,
});
const candidate = (name: string): ObservationAiCandidate => ({ ...subject(name), nonBiological: false, coexistingSubjects: [] });

async function seed(db: DatabaseSync, requestId = "request-1") {
  const plan = await buildObservationAiDualWritePlan({
    recordId: RECORD, ownerUserId: "owner-1", mediaIds: ["a1"], legacyOccurrenceId: `occ:${RECORD}:0`, requestId, aiRunId: `run-${requestId}`,
    candidate: candidate("コサギ"), features: [{ kind: "water_surface" }, { kind: "fence" }],
    place: [{ fields: { place_type: "water_edge", contact_surface: "artificial", surrounding_cover: "low_grass", environment_condition: "sunny", human_change: "none_visible" }, assessmentState: "informative", scope: "photo" }],
  });
  const payload = `completed-${requestId}`;
  db.prepare("INSERT OR REPLACE INTO observation_reassessment_requests VALUES (?, 'completed', ?)").run(requestId, payload);
  const guard = "EXISTS (SELECT 1 FROM observation_reassessment_requests WHERE request_id = ? AND request_state = 'completed' AND source_payload_json = ?)";
  for (const mutation of plan.mutations) {
    const guarded = guardObservationAiMutation(mutation.sql, mutation.values, guard, requestId, payload);
    db.prepare(guarded.sql).run(...guarded.values);
  }
}

const S1 = "コサギらしい鳥。浅い水辺でじっと待ち、魚をとります。";
const TAXON = [{ key: "コサギ", names: ["コサギ"], text: "浅い水辺でじっと待ち、魚をとります。", source: "fixture", months: [11] }];
const NOTE_LABEL = "この生きものの見どころ";
const WITH = { taxonNotes: TAXON };
const promptOf = (request: Record<string, unknown>) => (request.contents as Array<{ parts: Array<{ text: string }> }>)[0]!.parts[0]!.text;
const TAXON_PROMPT = /観察記録に添える「生きものの見どころ」/u;
const VERIFY_PROMPT = /次の文は、日本の図鑑/u;
function withTaxon(inner: { generate: (request: Record<string, unknown>) => Promise<string>; calls: string[] }, answer: Record<string, unknown>, verdict = "ok") {
  const taxonCalls: string[] = [];
  const generate = async (request: Record<string, unknown>) => {
    if (VERIFY_PROMPT.test(promptOf(request))) return JSON.stringify({ verdict, reason: "t" });
    if (TAXON_PROMPT.test(promptOf(request))) { taxonCalls.push(promptOf(request)); return JSON.stringify(answer); }
    return inner.generate(request);
  };
  return { generate, taxonCalls, inner };
}
const S3_BY_KIND: Record<string, string> = {
  step_back_whole: "次は少し離れて、場所全体も一緒に入れると、まわりの変化も残せます。",
  ground_contact: "次は足もとと地面の境目も入れると、土の状態も分かります。",
  other_angle: "次は別の角度から撮ると、姿の特徴も残せます。",
  sound: "次は音も一緒に残すと、鳴き声も分かります。",
  other_season: "次は同じ場所を別の季節に撮ると、変化も残せます。",
  scale_reference: "次は手や硬貨など大きさの比べられる物も入れると、大きさも分かります。",
};
const S3 = S3_BY_KIND.step_back_whole!;

function fakeModel(spec: Array<{ slot: 1 | 2 | 3; text?: string; labels: string[] }>, options: { firstBad?: boolean } = {}) {
  const calls: string[] = [];
  const generate = async (request: Record<string, unknown>) => {
    const prompt = ((request.contents as Array<{ parts: Array<{ text: string }> }>)[0]!.parts[0]!.text);
    calls.push(prompt);
    const kind = /種類は (\w+)（/u.exec(prompt)?.[1] ?? "none";
    const aliasFor = (label: string) => {
      const line = prompt.split("\n").find((entry) => /^e\d+: /u.test(entry) && entry.includes(label));
      return line ? line.split(":")[0]! : "e999";
    };
    const bad = options.firstBad && calls.length === 1;
    return JSON.stringify({ slots: spec.map((entry) => ({
      slot: entry.slot,
      text: entry.slot === 3 ? (S3_BY_KIND[kind] ?? S3) : bad && entry.slot === 1 ? "6枚の写真には、水面が写っています。" : entry.text,
      evidence: entry.labels.map(aliasFor),
      invite_kind: entry.slot === 3 ? kind : "none",
    })) });
  };
  return { generate, calls };
}

const GOOD = [
  { slot: 1 as const, text: S1, labels: ["コサギ", NOTE_LABEL] },
  { slot: 3 as const, labels: ["水面"] },
];

test("three passing slots are stored with the ids of the stored items they rest on", async () => {
  const db = openDb();
  await seed(db);
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: fakeModel(GOOD).generate, ...WITH });
  assert.deepEqual(result.stored, [1, 3]);
  const rows = db.prepare("SELECT slot, text_ja, evidence_json, invite_kind, status FROM record_ai_notes ORDER BY slot").all() as Array<{ slot: number; evidence_json: string; invite_kind: string | null; status: string }>;
  assert.equal(rows.length, 2);
  const itemIds = new Set((db.prepare("SELECT item_id FROM record_reading_items").all() as Array<{ item_id: string }>).map((row) => `item:${row.item_id}`));
  for (const row of rows) {
    const refs = JSON.parse(row.evidence_json) as Array<{ id: string; fp: string }>;
    assert.ok(refs.length > 0 && refs.every((ref) => (itemIds.has(ref.id) || ref.id.startsWith("taxon:")) && ref.fp.length > 0));
    assert.equal(row.status, "ready");
  }
  assert.ok(Object.keys(S3_BY_KIND).includes(rows[1]!.invite_kind ?? ""));
  assert.equal(rows[0]!.invite_kind, null);
  db.close();
});

test("a slot that breaks a check is dropped and its text is never stored or shown", async () => {
  const db = openDb();
  await seed(db);
  const model = fakeModel([
    { slot: 1, text: "水面が写っていて、よく撮れています。", labels: ["水面", NOTE_LABEL] },
    { slot: 2, text: "水辺は魚の通り道になります。", labels: ["水面"] },
    { slot: 3, labels: ["水面"] },
  ]);
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate, ...WITH });
  assert.deepEqual(result.stored, [3]);
  assert.deepEqual(result.dropped.map((entry) => entry.slot).sort(), [1, 2]);
  assert.equal(model.calls.length, 2);
  assert.equal((db.prepare("SELECT COUNT(*) AS c FROM record_ai_notes WHERE text_ja LIKE '%よく撮れ%' OR text_ja LIKE '%通り道%'").get() as { c: number }).c, 0);
  const shown = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ...WITH });
  assert.deepEqual(shown.slots.map((slot) => slot.slot), [3]);
  db.close();
});

test("a failed slot 1 is retried once with the reasons and the second pass can succeed", async () => {
  const db = openDb();
  await seed(db);
  const model = fakeModel(GOOD, { firstBad: true });
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate, ...WITH });
  assert.deepEqual([...result.stored].sort(), [1, 3]);
  assert.equal(model.calls.length, 2);
  assert.match(model.calls[1]!, /前回の出力は次の理由で不合格/);
  assert.match(model.calls[1]!, /枠1「6枚の写真には、水面が写っています。」/);
  db.close();
});

test("the owner sees the invitation and every other viewer never does", async () => {
  const db = openDb();
  await seed(db);
  await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: fakeModel(GOOD).generate, ...WITH });
  const owner = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ...WITH });
  const other = await loadVisibleAiNote(d1(db), RECORD, { isOwner: false, protectedRecord: false, ...WITH });
  assert.deepEqual(owner.slots.map((slot) => slot.slot), [1, 3]);
  assert.deepEqual(other.slots.map((slot) => slot.slot), [1]);
  assert.ok(!other.slots.some((slot) => slot.slot === 3));
  db.close();
});

test("correcting a stored item hides the slots that rest on it, claims one regeneration, and the rebuilt slot shows again", async () => {
  const db = openDb();
  await seed(db);
  await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: fakeModel(GOOD).generate, ...WITH });
  const water = db.prepare("SELECT item_id FROM record_reading_items WHERE source_key LIKE '%:water_surface:%'").get() as { item_id: string };
  db.prepare(`INSERT INTO record_reading_revisions (revision_id, item_id, seq, action, actor_kind, actor_id, vocab_version, slot, value_code, request_id)
    VALUES ('44444444-4444-8444-8444-444444444444', ?, 2, 'set', 'owner', 'owner-1', ?, 'feature_kind', 'bridge', 'owner-fix')`).run(water.item_id, FEATURE_VOCAB_VERSION);
  const first = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ...WITH });
  assert.ok(first.slots.some((slot) => slot.slot === 1));
  assert.ok(!first.slots.some((slot) => slot.slot === 3));
  assert.ok(first.claimedStale.includes(3));
  const second = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ...WITH });
  assert.ok(!second.slots.some((slot) => slot.slot === 3));
  assert.deepEqual(second.claimedStale, []);
  const rebuilt = fakeModel([
    { slot: 1, text: S1, labels: ["コサギ", NOTE_LABEL] },
    { slot: 3, labels: ["橋"] },
  ]);
  await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: rebuilt.generate, ...WITH });
  const after = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ...WITH });
  assert.ok(after.slots.some((slot) => slot.slot === 3));
  assert.deepEqual(after.claimedStale, []);
  db.close();
});

test("a taxon highlight is generated once per name, cached in record_reading_cards, and slot 1 rests on it", async () => {
  const db = openDb();
  await seed(db);
  const answer = { fact: "浅い水辺でじっと待ち、魚をとります。", kind: "behavior", months: [11], confidence: "high" };
  const model = withTaxon(fakeModel(GOOD), answer);
  const first = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate });
  assert.deepEqual([...first.stored].sort(), [1, 3]);
  assert.equal(model.taxonCalls.length, 1);
  assert.match(model.taxonCalls[0]!, /「コサギ」/u);
  const card = db.prepare("SELECT visit_id, body, visibility FROM record_reading_cards WHERE axis = 'taxon_highlight'").get() as { visit_id: string; body: string; visibility: string };
  assert.deepEqual({ ...card }, { visit_id: "taxon:コサギ", body: answer.fact, visibility: "system" });
  const refs = JSON.parse((db.prepare("SELECT evidence_json FROM record_ai_notes WHERE slot = 1").get() as { evidence_json: string }).evidence_json) as Array<{ id: string }>;
  assert.ok(refs.some((ref) => ref.id === "taxon:コサギ"));
  await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate });
  assert.equal(model.taxonCalls.length, 1);
  const shown = await loadVisibleAiNote(d1(db), RECORD, { isOwner: false, protectedRecord: false });
  assert.deepEqual(shown.slots.map((slot) => slot.slot), [1]);
  db.close();
});

test("a low-confidence or rule-breaking taxon highlight is cached as none, slot 1 is omitted, and the name is not asked again", async () => {
  for (const answer of [
    { fact: "世界で最も珍しい鳥です。", kind: "body", months: [], confidence: "high" },
    { fact: "浅い水辺で魚をとります。", kind: "behavior", months: [], confidence: "low" },
    { fact: "", kind: "none", months: [], confidence: "high" },
  ]) {
    const db = openDb();
    await seed(db);
    const model = withTaxon(fakeModel(GOOD), answer);
    const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate });
    assert.equal(result.stored.includes(1), false, JSON.stringify(answer));
    assert.equal((db.prepare("SELECT body FROM record_reading_cards WHERE visit_id = 'taxon:コサギ'").get() as { body: string }).body, "");
    const askedBefore = model.taxonCalls.length;
    await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate });
    assert.equal(model.taxonCalls.length, askedBefore);
    db.close();
  }
});

test("a highlight the verification pass rejects is cached as none and slot 1 is omitted", async () => {
  const db = openDb();
  await seed(db);
  const answer = { fact: "浅い水辺でじっと待ち、魚をとります。", kind: "behavior", months: [], confidence: "high" };
  const model = withTaxon(fakeModel(GOOD), answer, "ng");
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate });
  assert.equal(result.stored.includes(1), false);
  assert.equal((db.prepare("SELECT body FROM record_reading_cards WHERE visit_id = 'taxon:コサギ'").get() as { body: string }).body, "");
  db.close();
});

test("a taxon highlight request that fails is not cached and slot 1 is omitted", async () => {
  const db = openDb();
  await seed(db);
  const inner = fakeModel(GOOD);
  const generate = async (request: Record<string, unknown>) => { if (TAXON_PROMPT.test(promptOf(request))) throw new Error("boom"); return inner.generate(request); };
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate });
  assert.equal(result.stored.includes(1), false);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM record_reading_cards").get() as { n: number }).n, 0);
  db.close();
});

test("a protected record gets no model call, no stored note, and shows nothing", async () => {
  const db = openDb();
  await seed(db);
  const model = fakeModel(GOOD);
  await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate, ...WITH });
  const hidden = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: async () => true, ...WITH });
  assert.deepEqual(hidden.slots, []);
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate, protectedRecord: true, ...WITH });
  assert.equal(result.called, false);
  assert.equal(model.calls.length, 1);
  assert.deepEqual((await loadStoredAiNote(d1(db), RECORD)).slots, []);
  db.close();
});

test("an invitation kind the owner used in the last three records is not chosen again", async () => {
  const db = openDb();
  await seed(db);
  const recent = ["step_back_whole", "ground_contact", "other_angle"];
  for (const [index, kind] of recent.entries()) {
    db.prepare(`INSERT INTO record_ai_notes (note_id, record_id, owner_user_id, slot, rule_version, generation_id, text_ja, evidence_json, invite_kind, model, created_at)
      VALUES (?, ?, 'owner-1', 3, 'ai-note/2', 'g', ?, '[]', ?, 'm', ?)`).run(`0000000${index}-0000-4000-8000-000000000000`, `r-${index}`, S3_BY_KIND[kind]!, kind, `2026-11-2${index + 1}T00:00:00Z`);
  }
  const model = fakeModel(GOOD);
  const result = await generateAndStoreAiNote({ db: d1(db), recordId: RECORD, ownerUserId: "owner-1", model: "m", generate: model.generate, ...WITH });
  const kind = (db.prepare("SELECT invite_kind FROM record_ai_notes WHERE record_id = ? AND slot = 3").get(RECORD) as { invite_kind: string }).invite_kind;
  assert.ok(result.stored.includes(3));
  assert.ok(!recent.includes(kind), kind);
  assert.ok(["sound", "other_season"].includes(kind), kind);
  db.close();
});

test("the table rejects an invitation without a kind and a kind on a non-invitation slot", () => {
  const db = openDb();
  const insert = (slot: number, kind: string | null) => db.prepare(`INSERT INTO record_ai_notes (note_id, record_id, owner_user_id, slot, rule_version, generation_id, text_ja, evidence_json, invite_kind, model)
    VALUES (?, ?, 'o', ?, 'ai-note/1', 'g', 't', '[]', ?, 'm')`).run(`1111111${slot}-0000-4000-8000-00000000000${slot}`, `rec-${slot}-${kind}`, slot, kind);
  assert.throws(() => insert(3, null));
  assert.throws(() => insert(1, "sound"));
  insert(3, "sound");
  insert(1, null);
  db.close();
});

test("when record_ai_notes has 0 rows for an analyzed record, loadVisibleAiNote claims regeneration once and debounces within retry window", async () => {
  const db = openDb();
  await seed(db);
  const first = await loadVisibleAiNote(d1(db), RECORD, {
    isOwner: true,
    protectedRecord: false,
    ownerUserId: "owner-1",
  });
  assert.deepEqual(first.slots, []);
  assert.ok(first.claimedStale.includes(1), `expected claimedStale to include 1, got ${JSON.stringify(first.claimedStale)}`);
  assert.equal(first.ownerUserId, "owner-1");

  const second = await loadVisibleAiNote(d1(db), RECORD, {
    isOwner: true,
    protectedRecord: false,
    ownerUserId: "owner-1",
  });
  assert.deepEqual(second.slots, []);
  assert.deepEqual(second.claimedStale, []);
  db.close();
});

test("admin ai-note refresh endpoint enforces 401/403 and records all-slot rejection failure to console.error and outbox", async () => {
  const db = openDb();
  db.exec(migration("0001_observation_write_contract.sql"));
  await seed(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, display_name TEXT NOT NULL, role_name TEXT NOT NULL, rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, last_used_at TEXT);
    CREATE TABLE IF NOT EXISTS observation_data_rights (visit_id TEXT PRIMARY KEY, withdrawal_status TEXT);
  `);
  db.prepare("INSERT INTO observations (observation_id, draft_id, owner_user_id, observed_at, public_cell, taxon_label, visibility) VALUES (?,?,?,?,?,?,?)").run(
    RECORD, "draft-1", "owner-1", "2026-11-25T10:00:00+09:00", "34.7,137.7", "未同定", "private"
  );
  const addSession = (token: string, userId: string, roleName: string) => {
    const sha = createHash("sha256").update(token).digest("hex");
    db.prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,?)").run(sha, userId, userId, roleName, null, 0, new Date(Date.now() + 86_400_000).toISOString(), null);
  };
  addSession("tok-member", "member-1", "member");
  addSession("tok-admin", "admin-1", "admin");

  const origFetch = globalThis.fetch;
  const origConsoleError = console.error;
  const loggedErrors: string[] = [];
  console.error = (...args: unknown[]) => { loggedErrors.push(args.map((a) => String(a)).join(" ")); };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ slots: [{ slot: 1, text: "素敵に写っています。", evidence: [], invite_kind: "none" }] }) }] } }],
  }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;

  try {
    const wrappedDb = d1(db);
    const env = { ENVIRONMENT: "staging", GEMINI_API_KEY: "test-key", CORE_DB: wrappedDb, OBS_DB: wrappedDb } as unknown as Env;
    const url = `https://zukan.earth/api/v1/admin/records/${RECORD}/ai-note/refresh`;

    const unauth = await worker.fetch(new Request(url, { method: "POST", headers: { origin: "https://zukan.earth" } }), env);
    assert.equal(unauth.status, 401);

    const nonAdmin = await worker.fetch(new Request(url, {
      method: "POST",
      headers: { origin: "https://zukan.earth", cookie: `${SESSION_COOKIE_NAME}=tok-member` },
    }), env);
    assert.equal(nonAdmin.status, 403);

    const adminRes = await worker.fetch(new Request(url, {
      method: "POST",
      headers: { origin: "https://zukan.earth", cookie: `${SESSION_COOKIE_NAME}=tok-admin` },
    }), env);
    assert.equal(adminRes.status, 200);
    const body = await adminRes.json() as { ok: boolean; called: boolean; stored: number[] };
    assert.equal(body.ok, true);
    assert.equal(body.called, true);
    assert.deepEqual(body.stored, []);

    const outboxRow = db.prepare("SELECT topic, target_id, dispatch_state, last_error FROM outbox WHERE target_id = ?").get(RECORD) as { topic: string; target_id: string; dispatch_state: string; last_error: string } | undefined;
    assert.ok(outboxRow, "expected failure outbox record when all AI note slots were rejected");
    assert.equal(outboxRow.topic, "record_ai_note.failed");
    assert.equal(outboxRow.dispatch_state, "failed");
    assert.match(outboxRow.last_error, /all_slots_rejected/);
    assert.ok(loggedErrors.some((line) => line.includes("record_ai_note_failed") && line.includes(RECORD)));
  } finally {
    globalThis.fetch = origFetch;
    console.error = origConsoleError;
    db.close();
  }
});

test("a note stored under an older rule version is not shown and is claimed for regeneration", async () => {
  const db = openDb();
  await seed(db);
  db.prepare(`INSERT INTO record_ai_notes (note_id, record_runtime, record_id, owner_user_id, slot, rule_version, generation_id, text_ja, evidence_json, invite_kind, model, status)
    VALUES ('22222222-0000-4000-8000-000000000001', 'cloudflare_d1', ?, 'owner-1', 1, 'ai-note/2', 'g', '水面と柵が写っているので、水際に人の手が入った場所だと分かります。', '[]', NULL, 'm', 'ready')`).run(RECORD);
  const loaded = await loadVisibleAiNote(d1(db), RECORD, { isOwner: true, protectedRecord: false, ownerUserId: "owner-1" });
  assert.deepEqual(loaded.slots, []);
  assert.deepEqual(loaded.claimedStale, [1]);
  db.close();
});
