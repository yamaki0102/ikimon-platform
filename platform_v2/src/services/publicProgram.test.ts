import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyProgram, parsePublicProgram, programDigest, programProfiles,
  ProgramInputError, PUBLIC_PROGRAM_MAX_BYTES, PUBLIC_PROGRAM_SCHEMA,
} from "./publicProgram.js";

// Pure public-data fixtures: no account, receiver, storage or publication calls.
function program(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: PUBLIC_PROGRAM_SCHEMA,
    requestId: "12345678-1234-4123-8123-123456789abc",
    profile: "event", title: "まちの記録を集める日",
    startsAt: "2026-10-01T01:00:00.000Z", endsAt: "2026-10-01T03:00:00.000Z",
    timezone: "Asia/Tokyo", placeLabel: "集合広場", description: "写真と地図を持ち寄ります。",
    conditions: "参加条件を確認してください。", stations: [], ...overrides,
  };
}
function invalid(overrides: Record<string, unknown>, field: string, publication = true): void {
  assert.throws(() => parsePublicProgram(program(overrides), publication),
    (error: unknown) => error instanceof ProgramInputError && error.field === field);
}

for (const profile of programProfiles) {
  test(`${profile}: public definition round-trips without payment or identity fields`, () => {
    const input = program({ profile, stations: profile === "stamp_rally" ? [{ id: "station-1", name: "広場" }] : [] });
    const before = structuredClone(input);
    const parsed = parsePublicProgram(input);
    assert.deepEqual(parsed, before);
    assert.deepEqual(input, before);
    assert.notStrictEqual(parsed, input);
    assert.deepEqual(parsePublicProgram(JSON.parse(JSON.stringify(parsed))), parsed);
  });
}

test("draft permits unknown dates, location and rally stations without implying publishability", () => {
  for (const profile of programProfiles) {
    const input = program({ profile, startsAt: "", endsAt: "", placeLabel: "", stations: [] });
    assert.equal(parsePublicProgram(input, false).profile, profile);
    assert.throws(() => parsePublicProgram(input), ProgramInputError);
  }
});

test("starter templates have fresh request identities but are not complete drafts", () => {
  const first = emptyProgram("stamp_rally");
  const second = emptyProgram("stamp_rally");
  assert.notEqual(first.requestId, second.requestId);
  assert.equal(first.schema, PUBLIC_PROGRAM_SCHEMA);
  assert.deepEqual(first.stations, []);
  assert.throws(() => parsePublicProgram(first, false), ProgramInputError);
  assert.equal(parsePublicProgram({ ...first, title: "企画中" }, false).profile, "stamp_rally");
});

test("normalizes public text without mutating the caller or reusing mutable station objects", () => {
  const input = program({ profile: "stamp_rally", title: "  まち歩き  ", placeLabel: " 広場 ",
    stations: [{ id: " stop-1 ", name: " 受付 " }] });
  const before = structuredClone(input);
  const result = parsePublicProgram(input);
  assert.equal(result.title, "まち歩き");
  assert.equal(result.placeLabel, "広場");
  assert.deepEqual(result.stations, [{ id: "stop-1", name: "受付" }]);
  assert.deepEqual(input, before);
  assert.notStrictEqual(result.stations, input.stations);
});

for (const root of [null, [], "event", 42, true]) {
  test(`rejects non-object root: ${JSON.stringify(root)}`, () => {
    assert.throws(() => parsePublicProgram(root), ProgramInputError);
  });
}

test("rejects every missing top-level field rather than inferring public intent", () => {
  for (const key of Object.keys(program())) {
    const input = program();
    delete input[key];
    assert.throws(() => parsePublicProgram(input),
      (error: unknown) => error instanceof ProgramInputError && error.field === (key === "schema" ? "schema" : "fields"), key);
  }
});

for (const key of ["ownerId", "workspaceId", "role", "consent", "participants", "paymentStatus", "publish", "privateNotes"]) {
  test(`does not accept authority or private-context field: ${key}`, () => {
    invalid({ [key]: "not-public-program-data" }, "fields");
  });
}

test("requires the exact schema and a supported Program profile", () => {
  invalid({ schema: "ikimon.public-program/v3" }, "schema");
  for (const profile of ["", "booking", "photo_contest", null, {}]) invalid({ profile }, "profile");
});

test("requires a versioned UUID request identity for replay correlation", () => {
  for (const requestId of ["", "request-1", "00000000-0000-0000-0000-000000000000",
    "12345678-1234-4123-7123-123456789abc", "12345678-1234-9123-8123-123456789abc"]) {
    invalid({ requestId }, "requestId");
  }
});

for (const [field, limit] of [["title", 80], ["placeLabel", 160], ["description", 2000], ["conditions", 1000]] as const) {
  test(`${field}: enforces its text limit and rejects non-text values`, () => {
    assert.equal(parsePublicProgram(program({ [field]: "a".repeat(limit) }))[field].length, limit);
    for (const value of ["a".repeat(limit + 1), null, 42, []]) invalid({ [field]: value }, field);
  });
}

test("required public text cannot be whitespace-only; optional text can be empty", () => {
  invalid({ title: "   " }, "title");
  invalid({ title: "   " }, "title", false);
  invalid({ placeLabel: "   " }, "placeLabel");
  const parsed = parsePublicProgram(program({ description: " ", conditions: " " }));
  assert.equal(parsed.description, "");
  assert.equal(parsed.conditions, "");
});

test("rejects invalid or missing timezones", () => {
  for (const timezone of ["", "Unknown/Place", "x".repeat(81), null]) invalid({ timezone }, "timezone");
});

for (const startsAt of ["2026-02-30T01:00:00.000Z", "2026-13-01T01:00:00.000Z",
  "2026-10-01", "2026-10-01T01:00:00", "2026-10-01T01:00:00Z",
  "2026-10-01T10:00:00.000+09:00", "not-a-date"]) {
  test(`rejects a noncanonical or nonexistent start instant: ${startsAt}`, () => invalid({ startsAt }, "startsAt"));
}

test("valid leap-day instants are accepted but non-leap-day rollover is rejected", () => {
  assert.equal(parsePublicProgram(program({ startsAt: "2028-02-29T01:00:00.000Z",
    endsAt: "2028-02-29T02:00:00.000Z" })).startsAt, "2028-02-29T01:00:00.000Z");
  invalid({ startsAt: "2027-02-29T01:00:00.000Z" }, "startsAt");
});

test("end must be later than start, including partially filled drafts", () => {
  for (const endsAt of ["2026-10-01T01:00:00.000Z", "2026-09-30T23:00:00.000Z"]) invalid({ endsAt }, "endsAt");
  invalid({ startsAt: "" }, "endsAt", false);
  assert.equal(parsePublicProgram(program({ endsAt: "" })).endsAt, "");
  invalid({ profile: "stamp_rally", endsAt: "", stations: [{ id: "s1", name: "広場" }] }, "endsAt");
});

test("only rallies carry stations and publication requires at least one", () => {
  invalid({ stations: [{ id: "s1", name: "広場" }] }, "stations");
  invalid({ profile: "stamp_rally" }, "stations");
  invalid({ stations: {} }, "stations");
  const stations = Array.from({ length: 40 }, (_, i) => ({ id: `stop-${i}`, name: `地点${i}` }));
  assert.equal(parsePublicProgram(program({ profile: "stamp_rally", stations })).stations.length, 40);
  invalid({ profile: "stamp_rally", stations: [...stations, { id: "overflow", name: "地点" }] }, "stations");
});

test("station IDs are unique after trimming and bounded to their portable alphabet", () => {
  invalid({ profile: "stamp_rally", stations: [{ id: "stop", name: "A" }, { id: " stop ", name: "B" }] }, "station_id");
  for (const id of ["", "a/b", "two words", "地点", "a".repeat(41)]) {
    invalid({ profile: "stamp_rally", stations: [{ id, name: "広場" }] }, "station_id");
  }
});

test("station names must be present for publication and stay within their bound", () => {
  for (const name of ["", " ", "a".repeat(81), null]) {
    invalid({ profile: "stamp_rally", stations: [{ id: "s1", name }] }, "station_name");
  }
  assert.equal(parsePublicProgram(program({ profile: "stamp_rally", stations: [{ id: "s1", name: "" }] }), false).stations[0]?.name, "");
});

test("station payload rejects missing values, non-objects and extra metadata", () => {
  for (const entry of [null, [], "stop", { id: "s1" }, { name: "広場" }, { id: "s1", name: "広場", privateProgress: 1 }]) {
    assert.throws(() => parsePublicProgram(program({ profile: "stamp_rally", stations: [entry] })), ProgramInputError);
  }
});

test("total payload limit counts UTF-8 bytes, not just JavaScript string length", () => {
  const input = program({ description: "あ".repeat(Math.ceil(PUBLIC_PROGRAM_MAX_BYTES / 3)) });
  assert.ok(JSON.stringify(input).length < PUBLIC_PROGRAM_MAX_BYTES);
  assert.ok(new TextEncoder().encode(JSON.stringify(input)).length > PUBLIC_PROGRAM_MAX_BYTES);
  assert.throws(() => parsePublicProgram(input),
    (error: unknown) => error instanceof ProgramInputError && error.field === "size");
});

test("normalized definitions give stable SHA-256 digests; edits and request changes remain distinct", async () => {
  const input = program();
  const reordered = Object.fromEntries(Object.entries(input).reverse());
  const first = await programDigest(parsePublicProgram(input));
  assert.match(first, /^[a-f0-9]{64}$/u);
  assert.equal(await programDigest(parsePublicProgram(reordered)), first);
  assert.notEqual(await programDigest(parsePublicProgram(program({ title: "別の企画" }))), first);
  assert.notEqual(await programDigest(parsePublicProgram(program({ requestId: "12345678-1234-4123-8123-123456789abd" }))), first);
});

test("guides are optional and an empty array is equivalent to omitting them", async () => {
  const omitted = parsePublicProgram(program());
  const empty = parsePublicProgram(program({ guides: [] }));
  assert.equal("guides" in omitted, false);
  assert.deepEqual(empty, omitted);
  assert.equal(await programDigest(empty), await programDigest(omitted));
});

test("guides normalize name and intro, preserve order and ignore unknown element keys", () => {
  const input = program({ guides: [
    { name: "  竜洋 花子  ", intro: "  水辺の生きものに詳しい  ", extra: "ignored" },
    { name: "山田", unknown: 1 },
    { name: "佐藤", intro: "" },
  ] });
  const before = structuredClone(input);
  const parsed = parsePublicProgram(input);
  assert.deepEqual(parsed.guides, [
    { name: "竜洋 花子", intro: "水辺の生きものに詳しい" },
    { name: "山田", intro: "" },
    { name: "佐藤", intro: "" },
  ]);
  assert.deepEqual(input, before);
});

test("guides accept ten entries and code-point limits after trimming", () => {
  const guides = Array.from({ length: 10 }, (_, index) => ({
    name: "😀".repeat(40),
    intro: "あ".repeat(200),
  }));
  const parsed = parsePublicProgram(program({ guides }));
  assert.equal(parsed.guides?.length, 10);
  assert.equal(parsed.guides?.[0]?.name, "😀".repeat(40));
  assert.equal(parsed.guides?.[0]?.intro, "あ".repeat(200));
  const spaced = parsePublicProgram(program({ guides: [{ name: "  " + "😀".repeat(40) + "  " }] }));
  assert.equal(spaced.guides?.[0]?.name, "😀".repeat(40));
  assert.equal(spaced.guides?.[0]?.intro, "");
});

test("guides reject non-array values and more than ten entries", () => {
  for (const guides of [null, {}, "guide", 42, true]) invalid({ guides }, "guides");
  const overflow = Array.from({ length: 11 }, (_, index) => ({ name: `案内役${index}` }));
  invalid({ guides: overflow }, "guides");
});

test("guide entries reject malformed objects, names and introductions", () => {
  for (const entry of [null, [], "guide", 42, true, undefined]) invalid({ guides: [entry] }, "guides");
  for (const name of [undefined, null, 42, [], "", "   ", "あ".repeat(41), "😀".repeat(41)]) {
    invalid({ guides: [{ name }] }, "guide_name");
  }
  for (const intro of [null, 42, [], {}, "あ".repeat(201), "😀".repeat(201)]) {
    invalid({ guides: [{ name: "案内役", intro }] }, "guide_intro");
  }
});

test("guides are accepted on v2 programs alongside public_page", () => {
  const parsed = parsePublicProgram(program({
    schema: "ikimon.public-program/v2",
    public_page: { audience: "親子" },
    guides: [{ name: "案内役" }],
  }));
  assert.equal(parsed.schema, "ikimon.public-program/v2");
  assert.deepEqual(parsed.guides, [{ name: "案内役", intro: "" }]);
  assert.equal(parsed.public_page?.audience, "親子");
});

function feature(overrides: Record<string, unknown> = {}, data: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: "ikimon.public-program/v3",
    requestId: "12345678-1234-4123-8123-123456789abc",
    profile: "feature",
    title: "水辺の読み物",
    feature: {
      slug: "waterfront-reading",
      lead: "水辺のいまを読む。",
      body: [{ type: "paragraph", text: "本文です。" }],
      author: "編集部",
      status: "published",
      publishedAt: "2026-12-01T00:00:00.000Z",
      sortOrder: 2,
      references: { places: ["place-1"], records: ["record-1"], species: ["species-1"] },
      ...data,
    },
    ...overrides,
  };
}

test("v3 feature programs parse structured reading fields and normalize references", () => {
  const parsed = parsePublicProgram(feature({}, {
    body: [
      { type: "heading", text: "見出し", level: 3 },
      { type: "paragraph", text: " 本文 " },
      { type: "quote", text: "引用", attribution: "出典" },
      { type: "list", ordered: true, items: ["一", "二"] },
      { type: "image", url: "https://example.invalid/a.jpg", alt: "写真", caption: "説明" },
    ],
  }));
  assert.equal(parsed.schema, "ikimon.public-program/v3");
  assert.equal(parsed.profile, "feature");
  assert.equal(parsed.feature?.slug, "waterfront-reading");
  assert.equal(parsed.feature?.lead, "水辺のいまを読む。");
  assert.equal(parsed.feature?.author, "編集部");
  assert.equal(parsed.feature?.status, "published");
  assert.equal(parsed.feature?.publishedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(parsed.feature?.sortOrder, 2);
  assert.deepEqual(parsed.feature?.references, { places: ["place-1"], records: ["record-1"], species: ["species-1"] });
  assert.deepEqual(parsed.feature?.body, [
    { type: "heading", text: "見出し", level: 3 },
    { type: "paragraph", text: "本文" },
    { type: "quote", text: "引用", attribution: "出典" },
    { type: "list", ordered: true, items: ["一", "二"] },
    { type: "image", url: "https://example.invalid/a.jpg", alt: "写真", caption: "説明" },
  ]);
  const minimal = parsePublicProgram(feature({}, { references: undefined, sortOrder: undefined }));
  assert.deepEqual(minimal.feature?.references, { places: [], records: [], species: [] });
  assert.equal(minimal.feature?.sortOrder, 0);
});

test("v3 feature programs reject missing or malformed slug, status and publishedAt", () => {
  for (const data of [{ slug: "" }, { slug: " Water " }, { slug: "a/b" }, { slug: "あいう" }]) {
    assert.throws(() => parsePublicProgram(feature({}, data)), (error: unknown) => error instanceof ProgramInputError && error.field === "slug");
  }
  assert.throws(() => parsePublicProgram(feature({}, { status: "archived" })), (error: unknown) => error instanceof ProgramInputError && error.field === "status");
  assert.throws(() => parsePublicProgram(feature({}, { publishedAt: "" })), (error: unknown) => error instanceof ProgramInputError && error.field === "publishedAt");
  const draft = parsePublicProgram(feature({}, { status: "draft", publishedAt: undefined, lead: undefined, author: undefined, body: undefined }), false);
  assert.equal(draft.feature?.status, "draft");
  assert.equal(draft.feature?.publishedAt, "");
  assert.equal(draft.feature?.lead, "");
  assert.deepEqual(draft.feature?.body, []);
});

test("v3 feature programs reject unknown fields, invalid blocks, references and non-feature profiles", () => {
  assert.throws(() => parsePublicProgram(feature({}, { unknown: true })), (error: unknown) => error instanceof ProgramInputError && error.field === "feature");
  assert.throws(() => parsePublicProgram(feature({ stations: [] })), (error: unknown) => error instanceof ProgramInputError && error.field === "fields");
  assert.throws(() => parsePublicProgram(feature({ profile: "event" })), (error: unknown) => error instanceof ProgramInputError && error.field === "schema");
  for (const body of [
    [{ type: "video" }],
    [{ type: "image", url: "javascript:alert(1)" }],
    [{ type: "list", items: ["ok", 1] }],
    [{ type: "heading", text: "見出し", level: 4 }],
  ]) {
    assert.throws(() => parsePublicProgram(feature({}, { body })), ProgramInputError);
  }
  for (const references of [
    { places: ["bad slug"] },
    { places: ["same", "same"] },
    { records: "record-1" },
    { species: ["ok"], extra: [] },
  ]) {
    assert.throws(() => parsePublicProgram(feature({}, { references })), ProgramInputError);
  }
});

test("v3 feature digest is stable and includes reading content", async () => {
  const input = feature();
  const first = await programDigest(parsePublicProgram(input));
  assert.match(first, /^[a-f0-9]{64}$/u);
  assert.equal(await programDigest(parsePublicProgram(structuredClone(input))), first);
  assert.notEqual(await programDigest(parsePublicProgram(feature({}, { slug: "another-reading" }))), first);
  assert.notEqual(await programDigest(parsePublicProgram(feature({}, { body: [{ type: "paragraph", text: "別の本文" }] }))), first);
});

test("guide content and order participate in the normalized digest", async () => {
  const input = program({ guides: [{ name: "A" }, { name: "B" }] });
  const first = await programDigest(parsePublicProgram(input));
  const same = await programDigest(parsePublicProgram(program({ guides: [{ name: " A ", intro: "" }, { name: "B" }] })));
  assert.equal(same, first);
  assert.notEqual(await programDigest(parsePublicProgram(program({ guides: [{ name: "B" }, { name: "A" }] }))), first);
  assert.notEqual(await programDigest(parsePublicProgram(program({ guides: [{ name: "A", intro: "changed" }, { name: "B" }] }))), first);
  assert.notEqual(await programDigest(parsePublicProgram(program())), first);
});
