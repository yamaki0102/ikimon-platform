import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import { PUBLIC_PROGRAM_SCHEMA, type PublicProgram } from "../../src/services/publicProgram";
import { receivePublicProgram, type PublicProgramReceiverStatement } from "./publicProgramReceiver";

const first: PublicProgram = { schema: PUBLIC_PROGRAM_SCHEMA, requestId: "12345678-1234-4123-8123-123456789abc",
  profile: "event", title: "Local fixture", startsAt: "2026-10-21T01:00:00.000Z", endsAt: "",
  timezone: "Asia/Tokyo", placeLabel: "Local fixture", description: "", conditions: "", stations: [] };
const second: PublicProgram = { ...first, requestId: "12345678-1234-4123-8123-123456789abd" };
type Statement = PublicProgramReceiverStatement & { sql: string; values: SQLInputValue[] };

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of ["0019_observation_event_core.sql", "0020_observation_event_rally.sql", "0153_public_feature_slug_index.sql", "0154_public_feature_entries.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/observations/${migration}`, import.meta.url), "utf8"));
  }
  const counts = { batches: 0, sessionReads: 0, codeReads: 0 };
  let beforeBatch: ((statements: Statement[]) => void) | undefined;
  let failAfterStatement = 0;
  let wrapError: ((error: unknown) => Error) | undefined;
  const load = (column: "session_id" | "event_code", value: string) => {
    const row = sqlite.prepare(`SELECT session_id, organizer_user_id, config_json FROM observation_event_sessions WHERE ${column} = ?`).get(value);
    return row ? { sessionId: String(row.session_id), organizerUserId: String(row.organizer_user_id), config: JSON.parse(String(row.config_json)) } : null;
  };
  const loadFeature = (column: "session_id" | "slug", value: string) => {
    const row = sqlite.prepare(`SELECT session_id, organizer_user_id, config_json FROM public_feature_entries WHERE ${column} = ?`).get(value);
    return row ? { sessionId: String(row.session_id), organizerUserId: String(row.organizer_user_id), config: JSON.parse(String(row.config_json)) } : null;
  };
  const database = {
    prepare(sql: string): Statement {
      return { sql, values: [], bind(...values) { return { ...this, values }; } };
    },
    async batch(statements: PublicProgramReceiverStatement[]) {
      counts.batches++;
      const bound = statements as Statement[];
      beforeBatch?.(bound);
      sqlite.exec("BEGIN");
      try {
        const result = bound.map((statement, index) => {
          const outcome = sqlite.prepare(statement.sql).run(...statement.values);
          if (failAfterStatement === index + 1) throw new Error("local fixture database unavailable");
          return outcome;
        });
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw wrapError ? wrapError(error) : error;
      }
    },
  };
  return {
    sqlite, counts,
    beforeBatch(value: typeof beforeBatch) { beforeBatch = value; },
    failAfterStatement(value: number) { failAfterStatement = value; },
    wrapError(value: typeof wrapError) { wrapError = value; },
    native(code: string, id = "native-" + code) {
      sqlite.prepare("INSERT INTO observation_event_sessions(session_id,event_code,organizer_user_id,started_at) VALUES (?,?,?,?)")
        .run(id, code, "other-native-organizer", first.startsAt);
    },
    rows() { return sqlite.prepare("SELECT session_id, event_code, organizer_user_id, config_json FROM observation_event_sessions ORDER BY session_id").all(); },
    featureRows() { return sqlite.prepare("SELECT session_id, organizer_user_id, title, slug, config_json FROM public_feature_entries ORDER BY session_id").all(); },
    receive(program = first, confirmed = true, actorUserId = "local-fixture-actor") {
      return receivePublicProgram({ actorUserId, body: { program, confirmPublication: confirmed }, database,
        async loadSession(id) { counts.sessionReads++; return load("session_id", id); },
        async loadFeatureSession(id) { counts.sessionReads++; return loadFeature("session_id", id); },
        async loadSessionByEventCode(code) { counts.codeReads++; return load("event_code", code); },
        async loadSessionByFeatureSlug(slug) { return loadFeature("slug", slug); },
        async loadRally(id) { return sqlite.prepare("SELECT * FROM observation_rally_courses WHERE session_id = ?").get(id); },
      });
    },
  };
}

test("public program rejects phone and email canaries before writing", async () => {
  for (const field of ["title", "placeLabel", "description", "conditions"] as const) {
    const f = fixture();
    try {
      const result = await f.receive({ ...first, [field]: field === "title" ? "会場 090-5550-0142" : "canary-leak@example.invalid" });
      assert.equal(result.status, 422);
      assert.equal(result.body.error, "public_program_personal_information");
      assert.equal(f.rows().length, 0);
      assert.equal(f.counts.batches, 0);
    } finally { f.sqlite.close(); }
  }
});

test("distinct UUIDs with the same seven-digit prefix both persist and keep their invite codes on replay", async () => {
  const f = fixture();
  try {
    assert.equal((await f.receive()).status, 201);
    assert.deepEqual(f.counts, { batches: 1, sessionReads: 2, codeReads: 0 }, "normal success adds no code lookup");
    assert.equal((await f.receive(second)).status, 201);
    const rows = f.rows();
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.event_code, "P1234567");
    assert.match(String(rows[1]!.event_code), /^P[A-Z0-9]{7}$/u);
    assert.notEqual(rows[0]!.event_code, rows[1]!.event_code);
    const batches = f.counts.batches;
    for (const value of [first, second]) {
      const replay = await f.receive(JSON.parse(JSON.stringify(value)));
      assert.equal(replay.status, 200);
      assert.equal(replay.body.replayed, true);
      assert.equal(replay.body.programId, value.requestId);
    }
    assert.equal(f.counts.batches, batches, "replay makes no write or code reassignment");
    assert.deepEqual(f.rows(), rows);
  } finally { f.sqlite.close(); }
});

test("a native event's existing short code is preserved and the receiver alternative is deterministic", async () => {
  const codes: string[] = [];
  for (let i = 0; i < 2; i++) {
    const f = fixture();
    try {
      f.native("P1234567");
      assert.equal((await f.receive()).status, 201);
      assert.equal(f.rows().find(row => row.session_id === "native-P1234567")!.event_code, "P1234567");
      codes.push(String(f.rows().find(row => row.session_id === first.requestId)!.event_code));
      assert.equal(f.counts.batches, 2);
    } finally { f.sqlite.close(); }
  }
  assert.equal(codes[0], codes[1]);
});

test("D1 message and legacy cause envelopes recover only the actual event-code unique failure", async () => {
  for (const wrap of [
    (error: unknown) => new Error("D1_ERROR: " + (error as Error).message + ": SQLITE_CONSTRAINT"),
    (error: unknown) => new Error("D1_ERROR", { cause: error }),
  ]) {
    const f = fixture();
    try {
      f.native("P1234567");
      f.wrapError(wrap);
      assert.equal((await f.receive()).status, 201);
      assert.equal(f.rows().length, 2);
      assert.equal(f.counts.batches, 2);
    } finally { f.sqlite.close(); }
  }
});

test("an occupied code cannot turn an unrelated database or unique failure into a code retry", async () => {
  for (const failure of ["unavailable", "other unique"]) {
    const f = fixture();
    try {
      f.native("P1234567");
      f.beforeBatch(() => {
        if (failure === "unavailable") throw new Error("D1_ERROR: database unavailable");
        // A real SQLite UNIQUE failure, but against a different unique identity.
        f.native("OTHER123", "native-P1234567");
      });
      const result = await f.receive();
      assert.equal(result.status, 500);
      assert.deepEqual(result.body, { error: "public_program_receive_failed" });
      assert.equal(f.rows().length, 1);
      assert.equal(f.counts.batches, 1);
      assert.equal(f.counts.codeReads, 0);
    } finally { f.sqlite.close(); }
  }
});

test("private-to-public promotion handles a short-code collision without changing a native invite", async () => {
  const f = fixture();
  try {
    assert.equal((await f.receive(first, false)).body.publicationState, "created_private");
    assert.equal(f.rows()[0]!.event_code, null);
    f.native("P1234567");
    const promoted = await f.receive();
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.publicationState, "public");
    assert.equal(f.rows().length, 2);
    const rows = f.rows();
    await f.receive();
    assert.deepEqual(f.rows(), rows);
  } finally { f.sqlite.close(); }
});

test("colliding rally programs persist separate courses and stations in their atomic batches", async () => {
  const f = fixture();
  try {
    for (const value of [first, second]) {
      const rally: PublicProgram = { ...value, profile: "stamp_rally", endsAt: "2026-10-22T01:00:00.000Z", stations: [{ id: "one", name: "Local stop" }] };
      assert.equal((await f.receive(rally)).status, 201);
      assert.equal((await f.receive(rally)).status, 200);
    }
    assert.equal(f.rows().length, 2);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS count FROM observation_rally_courses").get()!.count, 2);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS count FROM observation_rally_stations").get()!.count, 2);
  } finally { f.sqlite.close(); }
});

test("same request ID with a different body or actor remains a conflict without a write", async () => {
  const f = fixture();
  try {
    await f.receive(first, false);
    const rows = f.rows(), batches = f.counts.batches;
    for (const result of [await f.receive({ ...first, title: "Changed" }), await f.receive(first, true, "another-local-fixture-actor")]) {
      assert.equal(result.status, 409);
      assert.equal(result.body.error, "public_program_idempotency_conflict");
    }
    assert.deepEqual(f.rows(), rows);
    assert.equal(f.counts.batches, batches);
    assert.equal(f.counts.codeReads, 0);
  } finally { f.sqlite.close(); }
});

test("a concurrent same-request write reads back the existing receipt instead of allocating another code", async () => {
  const f = fixture();
  try {
    f.beforeBatch(statements => {
      f.beforeBatch(undefined);
      const statement = statements[0]!;
      f.sqlite.prepare(statement.sql).run(...statement.values);
    });
    const result = await f.receive();
    assert.equal(result.status, 200);
    assert.equal(result.body.replayed, true);
    assert.equal(f.rows().length, 1);
    assert.equal(f.counts.codeReads, 0);
    assert.equal(f.counts.batches, 1);
  } finally { f.sqlite.close(); }
});

test("an unavailable database rolls back event/rally inserts and never becomes a content conflict or an automatic retry", async () => {
  const f = fixture();
  try {
    const rally: PublicProgram = { ...first, profile: "stamp_rally", endsAt: "2026-10-22T01:00:00.000Z", stations: [{ id: "one", name: "Local stop" }] };
    f.failAfterStatement(2);
    const result = await f.receive(rally);
    assert.equal(result.status, 500);
    assert.equal(result.body.error, "public_program_receive_failed");
    assert.equal(f.counts.batches, 1);
    assert.equal(f.rows().length, 0);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS count FROM observation_rally_courses").get()!.count, 0);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS count FROM observation_rally_stations").get()!.count, 0);
    f.failAfterStatement(0);
    assert.equal((await f.receive(rally)).status, 201, "a later explicit retry saves the same request ID");
    assert.equal(f.rows().length, 1);
  } finally { f.sqlite.close(); }
});

test("failed promotion rolls back publication and code before a later explicit retry", async () => {
  const f = fixture();
  try {
    await f.receive(first, false);
    const rows = f.rows();
    f.failAfterStatement(1);
    const result = await f.receive();
    assert.equal(result.status, 500);
    assert.equal(result.body.error, "public_program_receive_failed");
    assert.deepEqual(f.rows(), rows);
    assert.equal(f.counts.batches, 2);
    f.failAfterStatement(0);
    assert.equal((await f.receive()).body.publicationState, "public");
  } finally { f.sqlite.close(); }
});

test("all eight occupied candidates stop with an unavailable error, retain other native records and retry deterministically", async () => {
  const f = fixture();
  try {
    const attempted: string[] = [];
    f.beforeBatch(statements => {
      const code = String(statements[0]!.values[2]);
      attempted.push(code);
      if (!f.rows().some(row => row.event_code === code)) f.native(code);
    });
    for (let i = 0; i < 2; i++) {
      const result = await f.receive();
      assert.equal(result.status, 500);
      assert.equal(result.body.error, "public_program_event_code_unavailable");
      assert.equal(f.counts.batches, (i + 1) * 8);
      assert.equal(f.rows().length, 8);
      assert.ok(f.rows().every(row => row.organizer_user_id === "other-native-organizer"));
    }
    assert.deepEqual(attempted.slice(0, 8), attempted.slice(8));
    assert.equal(new Set(attempted).size, 8);
    assert.ok(attempted.every(code => /^P[A-Z0-9]{7}$/u.test(code)));
  } finally { f.sqlite.close(); }
});


test("v2 program receive returns 201 and persists config_json.public_page with all 8 fields while v1 remains 201", async () => {
  const f = fixture();
  try {
    const v2Body: PublicProgram = {
      schema: "ikimon.public-program/v2",
      requestId: "11111111-2222-4333-8444-555555555555",
      profile: "observation_event",
      title: "春の自然観察会",
      startsAt: "2026-04-12T01:00:00.000Z",
      endsAt: "2026-04-12T03:00:00.000Z",
      timezone: "Asia/Tokyo",
      placeLabel: "水辺の公園",
      description: "川沿いの生きものを観察します。",
      conditions: "小学生以上",
      stations: [],
      public_page: {
        audience: "親子・初心者向け",
        capacity: 20,
        belongings: "歩きやすい靴・飲み物・帽子",
        rain_rule: "小雨決行・荒天中止（前日18時連絡）",
        contact: "観察会窓口",
        hazards: "水辺は滑りやすいため注意",
        organizer_name: "水辺の会",
        meeting_point: "公園南口管理棟前",
      },
    };
    const v2Result = await f.receive(v2Body, true, "organizer-v2");
    assert.equal(v2Result.status, 201);
    const savedV2Row = f.rows().find(row => row.session_id === v2Body.requestId);
    assert.ok(savedV2Row);
    const savedV2Config = JSON.parse(String(savedV2Row.config_json));
    assert.deepEqual(savedV2Config.public_page, v2Body.public_page);

    const v1Body: PublicProgram = {
      schema: "ikimon.public-program/v1",
      requestId: "22222222-3333-4444-8555-666666666666",
      profile: "observation_event",
      title: "v1観察会",
      startsAt: "2026-04-19T01:00:00.000Z",
      endsAt: "",
      timezone: "Asia/Tokyo",
      placeLabel: "里山",
      description: "",
      conditions: "",
      stations: [],
    };
    const v1Result = await f.receive(v1Body, false, "organizer-v1");
    assert.equal(v1Result.status, 201);
    const savedV1Row = f.rows().find(row => row.session_id === v1Body.requestId);
    assert.ok(savedV1Row);
    const savedV1Config = JSON.parse(String(savedV1Row.config_json));
    assert.equal(savedV1Config.public_page, undefined);
  } finally {
    f.sqlite.close();
  }
});

test("guides persist with the program, replay idempotently and conflict when only guides change", async () => {
  const f = fixture();
  try {
    const guided: PublicProgram = {
      ...first,
      guides: [{ name: "竜洋の案内役", intro: "水辺の生きものを案内します" }],
    };
    assert.equal((await f.receive(guided)).status, 201);
    const row = f.rows().find(item => item.session_id === first.requestId);
    assert.ok(row);
    assert.deepEqual(JSON.parse(String(row.config_json)).guides, guided.guides);
    const batches = f.counts.batches;
    const replay = await f.receive(structuredClone(guided));
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);
    assert.equal(f.counts.batches, batches);
    for (const guides of [
      [{ name: "別の案内役", intro: "水辺の生きものを案内します" }],
      [{ name: "竜洋の案内役", intro: "別の紹介" }],
      [],
    ]) {
      const conflict = await f.receive({ ...first, guides });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.error, "public_program_idempotency_conflict");
    }
    assert.equal(f.rows().length, 1);
    assert.equal(f.counts.batches, batches);
  } finally {
    f.sqlite.close();
  }
});

test("empty guides are equivalent to omitted guides on receive and v2 accepts guides", async () => {
  const f = fixture();
  try {
    const v2: PublicProgram = {
      ...first,
      schema: "ikimon.public-program/v2",
      requestId: "22222222-3333-4444-8555-666666666666",
      guides: [{ name: "案内役", intro: "紹介" }],
    };
    assert.equal((await f.receive(v2, true, "organizer-v2-guides")).status, 201);
    const v2Row = f.rows().find(item => item.session_id === v2.requestId);
    assert.ok(v2Row);
    assert.deepEqual(JSON.parse(String(v2Row.config_json)).guides, v2.guides);
    const created = await f.receive({ ...first, guides: [] });
    assert.equal(created.status, 201);
    const row = f.rows().find(item => item.session_id === first.requestId);
    assert.ok(row);
    assert.equal(JSON.parse(String(row.config_json)).guides, undefined);
    const replay = await f.receive(first);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);
  } finally {
    f.sqlite.close();
  }
});

test("public program rejects phone and email canaries in guides before writing", async () => {
  const f = fixture();
  try {
    for (const guide of [
      { name: "会場 090-5550-0142", intro: "" },
      { name: "案内役", intro: "canary-leak@example.invalid" },
    ]) {
      const result = await f.receive({ ...first, guides: [guide] });
      assert.equal(result.status, 422);
      assert.equal(result.body.error, "public_program_personal_information");
      assert.equal(f.rows().length, 0);
      assert.equal(f.counts.batches, 0);
    }
  } finally {
    f.sqlite.close();
  }
});

function featureProgram(overrides: Record<string, unknown> = {}, featureOverrides: Record<string, unknown> = {}): PublicProgram {
  return {
    schema: "ikimon.public-program/v3",
    requestId: "32345678-1234-4123-8123-123456789abc",
    profile: "feature",
    title: "水辺の読み物",
    feature: {
      slug: "waterfront-reading",
      lead: "水辺のいまを読む。",
      body: [{ type: "paragraph", text: "本文の段落です。" }],
      author: "編集部",
      status: "published",
      publishedAt: "2026-12-01T00:00:00.000Z",
      sortOrder: 1,
      references: { places: ["place-1"], records: ["record-1"], species: ["species-1"] },
      ...featureOverrides,
    },
    ...overrides,
  } as unknown as PublicProgram;
}

test("v3 feature program persists publicly with its normalized feature config and no invite code", async () => {
  const f = fixture();
  try {
    const value = featureProgram();
    const result = await f.receive(value, true, "feature-owner");
    assert.equal(result.status, 201);
    assert.equal(result.body.publicationState, "public");
    assert.deepEqual(result.body.feature, value.feature);
    const row = f.featureRows().find(item => item.session_id === value.requestId);
    assert.ok(row);
    assert.equal(f.rows().length, 0);
    assert.equal(String(row.title), "水辺の読み物");
    const config = JSON.parse(String(row.config_json));
    assert.equal(config.profile, "feature");
    assert.equal(config.publicProgramSchema, "ikimon.public-program/v3");
    assert.deepEqual(config.feature, value.feature);
    assert.equal(config.public_listed, true);
  } finally {
    f.sqlite.close();
  }
});

test("feature private receive stays unlisted and promotion publishes the same slug", async () => {
  const f = fixture();
  try {
    const value = featureProgram();
    const created = await f.receive(value, false, "feature-owner");
    assert.equal(created.status, 201);
    assert.equal(created.body.publicationState, "created_private");
    const promoted = await f.receive(value, true, "feature-owner");
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.publicationState, "public");
    const row = f.featureRows().find(item => item.session_id === value.requestId);
    assert.equal(JSON.parse(String(row!.config_json)).public_listed, true);
    assert.equal(f.rows().length, 0);
  } finally {
    f.sqlite.close();
  }
});

test("feature slug duplicates conflict without writing while missing slugs fail validation", async () => {
  const f = fixture();
  try {
    const firstFeature = featureProgram();
    assert.equal((await f.receive(firstFeature, true, "feature-owner")).status, 201);
    const duplicate = featureProgram(
      { requestId: "42345678-1234-4123-8123-123456789abc" },
      { publishedAt: "2026-12-02T00:00:00.000Z" },
    );
    const conflict = await f.receive(duplicate, true, "feature-owner");
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, "public_program_slug_conflict");
    assert.equal(f.featureRows().length, 1);
    const missing: PublicProgram = featureProgram({ requestId: "52345678-1234-4123-8123-123456789abc" }, { slug: "" });
    const missingResult = await f.receive(missing, true, "feature-owner");
    assert.equal(missingResult.status, 400);
    assert.equal(missingResult.body.error, "public_program_invalid");
    assert.equal(missingResult.body.field, "slug");
    assert.equal(f.featureRows().length, 1);
  } finally {
    f.sqlite.close();
  }
});

test("feature personal information canaries are rejected before writing", async () => {
  const f = fixture();
  try {
    for (const data of [
      { lead: "連絡は 090-5550-0142 まで" },
      { author: "canary-leak@example.invalid" },
      { body: [{ type: "paragraph", text: "電話 090-5550-0142" }] },
      { body: [{ type: "image", url: "https://example.invalid/canary-leak@example.invalid.jpg", alt: "写真" }] },
      { references: { places: ["090-5550-0142"] } },
    ]) {
      const result = await f.receive(featureProgram({ requestId: "62345678-1234-4123-8123-123456789abc" }, data), true, "feature-owner");
      assert.equal(result.status, 422);
      assert.equal(result.body.error, "public_program_personal_information");
      assert.equal(f.rows().length, 0);
      assert.equal(f.featureRows().length, 0);
    }
  } finally {
    f.sqlite.close();
  }
});
