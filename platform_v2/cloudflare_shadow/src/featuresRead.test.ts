import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test from "node:test";
import worker from "./index";
import { loadEventSectionWithFallback } from "./zukanTopPage";
import { handleSearchResultsV2Route, loadSearchV2Suggestions } from "./zukanSearchV2";

type Bound = {
  sql: string;
  values: SQLInputValue[];
  bind(...values: SQLInputValue[]): Bound;
  first(): Promise<unknown>;
  all(): Promise<{ results: unknown[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

function database(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      const statement = (values: SQLInputValue[] = []): Bound => ({
        sql,
        values,
        bind: (...next: SQLInputValue[]) => statement(next),
        async first() { return sqlite.prepare(sql).get(...values) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...values) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }; },
      });
      return statement();
    },
    async batch(statements: Bound[]) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          const result = sqlite.prepare(statement.sql).run(...statement.values);
          return { meta: { changes: Number(result.changes) } };
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function fixture() {
  const obs = new DatabaseSync(":memory:");
  const migrations = new URL("../migrations/observations/", import.meta.url);
  for (const file of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    obs.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const core = new DatabaseSync(":memory:");
  core.exec(`CREATE TABLE auth_sessions(token_hash TEXT PRIMARY KEY, user_id TEXT, display_name TEXT,
    role_name TEXT, rank_label TEXT, banned INTEGER, expires_at TEXT, last_used_at TEXT)`);
  for (const user of ["feature-owner", "other-owner"]) {
    core.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, 'Observer', NULL, 0, '2099-01-01', NULL)")
      .run(createHash("sha256").update(`fixture-token-${user}`).digest("hex"), user, user);
  }
  const env = {
    ENVIRONMENT: "production",
    CORE_DB: database(core),
    OBS_DB: database(obs),
    ASSET_BUCKET: { async get() { throw new Error("features fixture must not read R2"); } },
  };
  const headers = (user?: string) => ({
    origin: "https://zukan.earth",
    "content-type": "application/json",
    "sec-fetch-site": "same-origin",
    ...(user ? { cookie: `ikimon_v2_session=fixture-token-${user}` } : {}),
  });
  return {
    obs,
    env,
    async post(body: unknown, user = "feature-owner") {
      return worker.fetch(new Request("https://zukan.earth/api/v1/programs/receive", {
        method: "POST",
        headers: headers(user),
        body: JSON.stringify(body),
      }), env as never);
    },
    async get(path: string, user?: string) {
      return worker.fetch(new Request(`https://zukan.earth${path}`, { headers: user ? headers(user) : {} }), env as never);
    },
    async api(method: string, path: string, body?: unknown, user = "feature-owner") {
      return worker.fetch(new Request(`https://zukan.earth${path}`, {
        method,
        headers: headers(user),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }), env as never);
    },
    close() { obs.close(); core.close(); },
  };
}

function featurePayload(requestId: string, slug: string, overrides: {
  title?: string;
  status?: "draft" | "published";
  publishedAt?: string | null;
  sortOrder?: number;
  body?: Array<Record<string, unknown>>;
} = {}) {
  const status = overrides.status ?? "published";
  return {
    schema: "ikimon.public-program/v3",
    requestId,
    profile: "feature",
    title: overrides.title ?? `特集 ${slug}`,
    feature: {
      slug,
      lead: `${slug} のリード文です。`,
      body: overrides.body ?? [
        { type: "heading", text: `${slug} の見出し`, level: 2 },
        { type: "paragraph", text: `${slug} の本文です。` },
        { type: "quote", text: "引用のテキスト", attribution: "出典" },
        { type: "list", ordered: false, items: ["項目一", "項目二"] },
        { type: "image", url: "https://example.invalid/feature.jpg", alt: "特集の写真", caption: "写真の説明" },
      ],
      author: "編集部",
      status,
      ...(overrides.publishedAt === null ? {} : { publishedAt: overrides.publishedAt ?? "2026-12-01T00:00:00.000Z" }),
      sortOrder: overrides.sortOrder ?? 0,
      references: { places: ["place-1"], records: ["record-1"], species: ["species-1"] },
    },
  };
}

test("ja/features list renders an empty state with no published features", async () => {
  const f = fixture();
  try {
    const response = await f.get("/ja/features");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/u);
    const html = await response.text();
    assert.match(html, /data-features-empty="1"/u);
    assert.match(html, /公開中の特集はまだありません/u);
  } finally {
    f.close();
  }
});

test("ja/features shows only published public features and hides drafts and private items from anonymous readers", async () => {
  const f = fixture();
  try {
    const published = featurePayload("10000000-0000-4000-8000-000000000001", "waterfront-reading", {
      title: "水辺の読み物",
      body: [
        { type: "heading", text: "水辺の見出し", level: 2 },
        { type: "paragraph", text: "水辺の本文段落です。" },
        { type: "paragraph", text: "<b>安全に読む</b>" },
        { type: "quote", text: "水辺の引用", attribution: "出典" },
        { type: "list", ordered: true, items: ["一", "二"] },
        { type: "image", url: "https://example.invalid/feature.jpg", alt: "特集の写真", caption: "写真の説明" },
      ],
    });
    const draft = featurePayload("10000000-0000-4000-8000-000000000002", "draft-reading", {
      title: "下書きの読み物",
      status: "draft",
      publishedAt: null,
    });
    const privatePublished = featurePayload("10000000-0000-4000-8000-000000000003", "private-reading", {
      title: "非公開の読み物",
      publishedAt: "2026-12-03T00:00:00.000Z",
    });

    assert.equal((await f.post({ program: published, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: draft, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: privatePublished, confirmPublication: false })).status, 201);

    const list = await f.get("/ja/features");
    assert.equal(list.status, 200);
    const listHtml = await list.text();
    assert.match(listHtml, /水辺の読み物/u);
    assert.match(listHtml, /href="\/ja\/features\/waterfront-reading"/u);
    assert.doesNotMatch(listHtml, /下書きの読み物/u);
    assert.doesNotMatch(listHtml, /非公開の読み物/u);
    assert.doesNotMatch(listHtml, /draft-reading/u);
    assert.doesNotMatch(listHtml, /private-reading/u);

    const detail = await f.get("/ja/features/waterfront-reading");
    assert.equal(detail.status, 200);
    const detailHtml = await detail.text();
    assert.match(detailHtml, /水辺の見出し/u);
    assert.match(detailHtml, /水辺の本文段落です。/u);
    assert.match(detailHtml, /&lt;b&gt;安全に読む&lt;\/b&gt;/u);
    assert.match(detailHtml, /編集部/u);
    assert.match(detailHtml, /2026年12月1日/u);
    assert.match(detailHtml, /place-1/u);
    assert.match(detailHtml, /record-1/u);
    assert.match(detailHtml, /species-1/u);
    assert.match(detailHtml, /<img src="https:\/\/example\.invalid\/feature\.jpg" alt="特集の写真"/u);
    assert.match(detailHtml, /<blockquote data-feature-block="quote">/u);

    for (const slug of ["draft-reading", "private-reading", "missing-reading"]) {
      const hidden = await f.get(`/ja/features/${slug}`);
      assert.equal(hidden.status, 404, slug);
      assert.doesNotMatch(await hidden.text(), /下書きの読み物|非公開の読み物/u);
    }
    const row = f.obs.prepare("SELECT slug FROM public_feature_entries WHERE session_id = ?").get(published.requestId) as { slug: string };
    assert.equal(row.slug, "waterfront-reading");
    const legacy = f.obs.prepare("SELECT COUNT(*) AS n FROM observation_event_sessions").get() as { n: number };
    assert.equal(legacy.n, 0);
  } finally {
    f.close();
  }
});

test("future publishedAt features stay hidden from list detail and counts until their time", async () => {
  const f = fixture();
  try {
    const past = featurePayload("21000000-0000-4000-8000-000000000001", "past-reading", {
      title: "公開済みの読み物",
      publishedAt: "2026-12-01T00:00:00.000Z",
    });
    const future = featurePayload("21000000-0000-4000-8000-000000000002", "future-reading", {
      title: "未来の読み物",
      publishedAt: "2099-01-01T00:00:00.000Z",
    });
    assert.equal((await f.post({ program: past, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: future, confirmPublication: true })).status, 201);
    const listHtml = await (await f.get("/ja/features")).text();
    assert.match(listHtml, /公開済みの読み物/u);
    assert.doesNotMatch(listHtml, /未来の読み物/u);
    assert.doesNotMatch(listHtml, /future-reading/u);
    assert.equal((await f.get("/ja/features/future-reading")).status, 404);
    assert.equal((await f.get("/ja/features/past-reading")).status, 200);
    const count = f.obs.prepare("SELECT COUNT(*) AS n FROM public_feature_entries WHERE slug = ?").get("future-reading") as { n: number };
    assert.equal(count.n, 1);
  } finally {
    f.close();
  }
});

test("ja/features list orders published features by publishedAt descending", async () => {
  const f = fixture();
  try {
    const older = featurePayload("20000000-0000-4000-8000-000000000001", "older-reading", {
      title: "古い特集",
      publishedAt: "2026-11-01T00:00:00.000Z",
      sortOrder: 1,
    });
    const newer = featurePayload("20000000-0000-4000-8000-000000000002", "newer-reading", {
      title: "新しい特集",
      publishedAt: "2026-12-10T00:00:00.000Z",
      sortOrder: 9,
    });
    assert.equal((await f.post({ program: older, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: newer, confirmPublication: true })).status, 201);
    const html = await (await f.get("/ja/features")).text();
    assert.ok(html.indexOf("新しい特集") !== -1 && html.indexOf("古い特集") !== -1);
    assert.ok(html.indexOf("新しい特集") < html.indexOf("古い特集"));
  } finally {
    f.close();
  }
});

test("feature slug duplicates conflict and missing slugs fail while existing program receive keeps working", async () => {
  const f = fixture();
  try {
    const first = featurePayload("30000000-0000-4000-8000-000000000001", "shared-reading");
    assert.equal((await f.post({ program: first, confirmPublication: true })).status, 201);
    const duplicate = featurePayload("30000000-0000-4000-8000-000000000002", "shared-reading");
    const conflict = await f.post({ program: duplicate, confirmPublication: true });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: "public_program_slug_conflict" });

    const missing = featurePayload("30000000-0000-4000-8000-000000000003", "");
    const invalid = await f.post({ program: missing, confirmPublication: true });
    assert.equal(invalid.status, 400);
    const invalidBody = await invalid.json() as { error: string; field: string };
    assert.equal(invalidBody.error, "public_program_invalid");
    assert.equal(invalidBody.field, "slug");

    const legacyEvent = {
      schema: "ikimon.public-program/v1",
      requestId: "30000000-0000-4000-8000-000000000004",
      profile: "event",
      title: "既存の企画",
      startsAt: "2026-12-01T01:00:00.000Z",
      endsAt: "",
      timezone: "Asia/Tokyo",
      placeLabel: "広場",
      description: "説明",
      conditions: "条件",
      stations: [],
    };
    const event = await f.post({ program: legacyEvent, confirmPublication: true });
    assert.equal(event.status, 201);
    assert.equal((event as unknown as { status: number }).status, 201);
    const listHtml = await (await f.get("/ja/features")).text();
    assert.match(listHtml, /shared-reading/u);
    assert.doesNotMatch(listHtml, /既存の企画/u);
    const count = f.obs.prepare("SELECT COUNT(*) AS n FROM observation_event_sessions").get() as { n: number };
    assert.equal(count.n, 1);
    const features = f.obs.prepare("SELECT COUNT(*) AS n FROM public_feature_entries").get() as { n: number };
    assert.equal(features.n, 1);
  } finally {
    f.close();
  }
});

test("feature rows stay out of event nearby search suggest preview details top upcoming and scheduled quests", async () => {
  const f = fixture();
  try {
    const published = featurePayload("40000000-0000-4000-8000-000000000001", "published-surface", {
      title: "公開済み特集タイトル",
      publishedAt: "2026-12-01T00:00:00.000Z",
    });
    const future = featurePayload("40000000-0000-4000-8000-000000000002", "future-surface", {
      title: "未来特集タイトル",
      publishedAt: "2099-01-01T00:00:00.000Z",
    });
    const draft = featurePayload("40000000-0000-4000-8000-000000000003", "draft-surface", {
      title: "下書き特集タイトル",
      status: "draft",
      publishedAt: null,
    });
    const privateFeature = featurePayload("40000000-0000-4000-8000-000000000004", "private-surface", {
      title: "非公開特集タイトル",
      publishedAt: "2026-12-02T00:00:00.000Z",
    });
    assert.equal((await f.post({ program: published, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: future, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: draft, confirmPublication: true })).status, 201);
    assert.equal((await f.post({ program: privateFeature, confirmPublication: false })).status, 201);

    const titles = ["公開済み特集タイトル", "未来特集タイトル", "下書き特集タイトル", "非公開特集タイトル"];
    const sessionIds = [published, future, draft, privateFeature].map((item) => item.requestId);
    const oldRows = f.obs.prepare("SELECT COUNT(*) AS n FROM observation_event_sessions").get() as { n: number };
    assert.equal(oldRows.n, 0);

    const nearbyJson = await (await f.get("/api/v1/events/nearby")).json() as { events: unknown[] };
    assert.deepEqual(nearbyJson.events, []);
    const nearbyHtml = await (await f.get("/ja/events/nearby")).text();
    for (const title of titles) assert.doesNotMatch(nearbyHtml, new RegExp(title, "u"));
    for (const id of sessionIds) assert.doesNotMatch(nearbyHtml, new RegExp(id, "u"));

    const searchJson = await (await f.get("/api/v1/search/results?q=%E7%89%B9%E9%9B%86")).json() as { events: unknown[] };
    assert.deepEqual(searchJson.events, []);
    const searchHtml = await (await f.get("/ja/search/results?q=%E7%89%B9%E9%9B%86")).text();
    for (const title of titles) assert.doesNotMatch(searchHtml, new RegExp(title, "u"));
    const suggestJson = await (await f.get("/api/v1/search/suggest?q=%E7%89%B9%E9%9B%86")).text();
    for (const title of titles) assert.doesNotMatch(suggestJson, new RegExp(title, "u"));

    const v2Results = await handleSearchResultsV2Route(new URL("https://zukan.earth/ja/search/results?q=%E7%89%B9%E9%9B%86"), "ja", null, f.env.OBS_DB as never);
    const v2ResultsHtml = await v2Results.text();
    for (const title of titles) assert.doesNotMatch(v2ResultsHtml, new RegExp(title, "u"));
    const v2Suggestions = await loadSearchV2Suggestions("特集", f.env.OBS_DB as never, "ja");
    for (const suggestion of v2Suggestions.suggestions) {
      for (const title of titles) assert.notEqual(suggestion.label, title);
    }

    for (const id of sessionIds) {
      assert.equal((await f.get(`/ja/events/${id}/preview`)).status, 404);
      assert.equal((await f.get(`/ja/events/${id}/details`)).status, 404);
    }

    const top = await loadEventSectionWithFallback(f.env as never, [], [], "2026-12-19T00:00:00.000Z", "ja");
    for (const title of titles) assert.ok(!top.upcomingEvents.some((event) => event.title === title));
    assert.equal(top.upcomingEvents.length, 0);

    const scheduledRows = f.obs.prepare(
      `SELECT session_id FROM observation_event_sessions
        WHERE (ended_at IS NULL OR julianday(ended_at) > julianday('now'))
          AND COALESCE(json_extract(config_json, '$.program_receiver_private'), 0) = 0
          AND julianday(started_at) <= julianday('now')
          AND (ended_at IS NOT NULL OR julianday(started_at) > julianday('now', '-1 day'))
        ORDER BY started_at DESC
        LIMIT 50`
    ).all() as Array<{ session_id: string }>;
    assert.equal(scheduledRows.length, 0);
    const quests = f.obs.prepare("SELECT COUNT(*) AS n FROM observation_event_quests").get() as { n: number };
    assert.equal(quests.n, 0);
  } finally {
    f.close();
  }
});

test("generic observation event create and update reject public feature profile configurations", async () => {
  const f = fixture();
  try {
    const sample = featurePayload("41000000-0000-4000-8000-000000000001", "spoofed-feature", {
      title: "なりすまし特集タイトル",
    });
    const spoofConfig = {
      schema: "zukan.public-program-receiver/v1",
      source: "nocosil",
      publicProgramSchema: "ikimon.public-program/v3",
      profile: "feature",
      public_listed: true,
      program_receiver_private: false,
      feature: sample.feature,
    };
    const created = await f.api("POST", "/api/v1/observation-events", {
      event_code: "spoof-feature-event",
      title: "なりすまし行事",
      started_at: "2026-12-01T01:00:00.000Z",
      location_lat: 34.9,
      location_lng: 138.3,
      config: spoofConfig,
    });
    assert.equal(created.status, 400);
    assert.deepEqual(await created.json(), { error: "public_feature_receiver_required" });
    const minimal = await f.api("POST", "/api/v1/observation-events", {
      event_code: "spoof-profile-only",
      title: "なりすまし行事2",
      started_at: "2026-12-01T01:00:00.000Z",
      location_lat: 34.9,
      location_lng: 138.3,
      config: { profile: "feature" },
    });
    assert.equal(minimal.status, 400);
    const oldRows = f.obs.prepare("SELECT COUNT(*) AS n FROM observation_event_sessions").get() as { n: number };
    assert.equal(oldRows.n, 0);

    const normal = await f.api("POST", "/api/v1/observation-events", {
      event_code: "normal-event-code",
      title: "通常の行事",
      started_at: "2026-12-01T01:00:00.000Z",
      location_lat: 34.9,
      location_lng: 138.3,
      config: { note: "ordinary" },
    });
    assert.equal(normal.status, 201);
    const normalPayload = await normal.json() as { sessionId: string };
    const patched = await f.api("PATCH", `/api/v1/observation-events/${normalPayload.sessionId}`, {
      config: spoofConfig,
    });
    assert.equal(patched.status, 400);
    assert.deepEqual(await patched.json(), { error: "public_feature_receiver_required" });
    const profileOnlyPatch = await f.api("PATCH", `/api/v1/observation-events/${normalPayload.sessionId}`, {
      config: { profile: "feature" },
    });
    assert.equal(profileOnlyPatch.status, 400);

    const listHtml = await (await f.get("/ja/features")).text();
    assert.doesNotMatch(listHtml, /なりすまし特集タイトル/u);
    assert.match(listHtml, /data-features-empty="1"/u);
    assert.equal((await f.get("/ja/features/spoofed-feature")).status, 404);

    const legitimate = await f.post({ program: sample, confirmPublication: true });
    assert.equal(legitimate.status, 201);
    const legitList = await (await f.get("/ja/features")).text();
    assert.match(legitList, /なりすまし特集タイトル/u);
    assert.match(legitList, /href="\/ja\/features\/spoofed-feature"/u);
  } finally {
    f.close();
  }
});

test("feature migrations tolerate existing malformed JSON rows in event sessions", () => {
  const obs = new DatabaseSync(":memory:");
  try {
    const migrations = new URL("../migrations/observations/", import.meta.url);
    obs.exec(readFileSync(new URL("0019_observation_event_core.sql", migrations), "utf8"));
    obs.prepare("INSERT INTO observation_event_sessions (session_id, title, organizer_user_id, started_at, config_json) VALUES (?, ?, ?, ?, ?)")
      .run("malformed-existing", "壊れたJSON行", "owner", "2026-01-01T00:00:00.000Z", "{not-valid-json");
    for (const file of ["0153_public_feature_slug_index.sql", "0154_public_feature_entries.sql"]) {
      obs.exec(readFileSync(new URL(file, migrations), "utf8"));
    }
    const oldIndex = obs.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_obs_event_sessions_feature_slug'").get() as { n: number };
    assert.equal(oldIndex.n, 0);
    const featureIndex = obs.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_public_feature_entries_slug'").get() as { n: number };
    assert.equal(featureIndex.n, 1);
    const tables = obs.prepare("SELECT COUNT(*) AS n FROM public_feature_entries").get() as { n: number };
    assert.equal(tables.n, 0);
  } finally {
    obs.close();
  }
});

test("feature read surfaces distinguish database failures from empty states and missing details", async () => {
  const f = fixture();
  try {
    const brokenEnv = { ...f.env, OBS_DB: { prepare() { throw new Error("local fixture database unavailable"); } } };
    const list = await worker.fetch(new Request("https://zukan.earth/ja/features"), brokenEnv as never);
    assert.equal(list.status, 503);
    const listText = await list.text();
    assert.match(listText, /特集を読み込めませんでした/u);
    assert.doesNotMatch(listText, /公開中の特集はまだありません/u);
    const detail = await worker.fetch(new Request("https://zukan.earth/ja/features/waterfront-reading"), brokenEnv as never);
    assert.equal(detail.status, 503);
    assert.match(await detail.text(), /特集を読み込めませんでした/u);
    const english = await worker.fetch(new Request("https://zukan.earth/en/features"), brokenEnv as never);
    assert.equal(english.status, 503);
    assert.match(await english.text(), /temporarily unavailable/u);
    const head = await worker.fetch(new Request("https://zukan.earth/ja/features", { method: "HEAD" }), brokenEnv as never);
    assert.equal(head.status, 503);
    assert.equal(await head.text(), "");
  } finally {
    f.close();
  }
});
