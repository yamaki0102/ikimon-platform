import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import {
  getPersonalPageByOwner,
  getPersonalPageBySlug,
  hasPersonalPageRow,
  isValidPersonalPageSlug,
  listPersonalPageRedirects,
  renamePersonalPage,
  stopPersonalPageRedirect,
  resolvePersonalPageSlug,
  savePersonalPage,
  validatePersonalPageDocument,
} from "./personalPageStore";
import { worker } from "./index";

type Db = Parameters<typeof getPersonalPageBySlug>[0];

const MIGRATION = readFileSync(new URL("../migrations/core/0034_personal_pages.sql", import.meta.url), "utf8");
const TOMBSTONE_MIGRATION = readFileSync(new URL("../migrations/core/0035_personal_page_tombstones.sql", import.meta.url), "utf8");
const AUTH_MIGRATION = readFileSync(new URL("../migrations/core/0002_auth_session_contract.sql", import.meta.url), "utf8");
const NOW = "2026-02-01T00:00:00.000Z";

type Stmt = {
  bind(...values: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

function wrapDb(sqlite: DatabaseSync): Db {
  return {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement: Stmt = {
        bind(...bound: unknown[]) {
          values = bound;
          return statement;
        },
        async first<T = Record<string, unknown>>() {
          return (sqlite.prepare(sql).get(...(values as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: sqlite.prepare(sql).all(...(values as never[])) as T[] };
        },
        async run() {
          const result = sqlite.prepare(sql).run(...(values as never[]));
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
  } as unknown as Db;
}

function faultingDb(db: Db, shouldFail: (sql: string) => boolean): Db {
  return {
    prepare(sql: string) {
      if (!shouldFail(sql)) return db.prepare(sql);
      const failing = {
        bind() {
          return failing;
        },
        async first() {
          throw new Error("d1 read failed");
        },
        async all() {
          throw new Error("d1 read failed");
        },
        async run() {
          throw new Error("d1 read failed");
        },
      };
      return failing;
    },
  } as unknown as Db;
}

function fetchPersonalPage(db: Db, slug: string, qr = false): Promise<Response> {
  const path = `/people/${slug}${qr ? "/qr" : ""}`;
  return worker.fetch(new Request(`https://zukan.test${path}`), { ENVIRONMENT: "test", CORE_DB: db } as never);
}

function fixture(t: TestContext): { sqlite: DatabaseSync; db: Db } {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(MIGRATION);
  sqlite.exec(TOMBSTONE_MIGRATION);
  sqlite.exec(AUTH_MIGRATION);
  t.after(() => sqlite.close());
  return { sqlite, db: wrapDb(sqlite) };
}

function sessionCookie(sqlite: DatabaseSync, userId: string): string {
  const token = createHash("sha256").update(userId).digest("hex");
  sqlite
    .prepare("INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, banned, expires_at) VALUES (?,?,?,?,0,?)")
    .run(createHash("sha256").update(token).digest("hex"), userId, "Tester", "Observer", "2999-01-01T00:00:00.000Z");
  return `ikimon_v2_session=${token}`;
}

function postStopRedirect(db: Db, slug: string, fromSlug: string, cookie: string): Promise<Response> {
  return worker.fetch(
    new Request(`https://zukan.test/people/${slug}/settings/address`, {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ stopRedirect: fromSlug }).toString(),
    }),
    { ENVIRONMENT: "test", CORE_DB: db } as never,
  );
}

type SeedInput = {
  slug: string;
  ownerUserId?: string;
  document: unknown;
  published?: number;
  version?: number;
  now?: string;
};

function seed(sqlite: DatabaseSync, input: SeedInput): void {
  const now = input.now ?? NOW;
  sqlite
    .prepare(
      "INSERT INTO personal_pages (slug, owner_user_id, document_json, published, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    )
    .run(input.slug, input.ownerUserId ?? "owner-1", JSON.stringify(input.document), input.published ?? 1, input.version ?? 1, now, now);
}

function documentFor(slug: string): Record<string, unknown> {
  return {
    slug,
    published: true,
    displayName: "八巻 毅",
    name: "八巻 毅",
    catchphrase: "ボタンインコとお酒とゲーム",
    faceUrl: "/assets/people/yamaki-face-v1.jpg",
    qrImageUrl: "/assets/people/yamaki-qr-v1.png",
    addressLabel: `zukan.earth/people/${slug}`,
    affiliations: [],
    profile: [],
    family: [],
    shelves: [],
  };
}

test("save appends a revision and reads back by slug and by owner", async (t) => {
  const { sqlite, db } = fixture(t);
  const document = { ...documentFor("yamaki"), ownerUserId: "owner-1", hiddenSections: ["shelves"], extraField: { keep: true } };
  seed(sqlite, { slug: "yamaki", document: documentFor("yamaki") });

  const saved = await savePersonalPage(db, {
    slug: "yamaki",
    ownerUserId: "owner-1",
    document,
    published: true,
    expectedVersion: 1,
    now: NOW,
  });
  assert.deepEqual(saved, { ok: true, version: 2 });

  const bySlug = await getPersonalPageBySlug(db, "yamaki");
  assert.ok(bySlug);
  assert.equal(bySlug.slug, "yamaki");
  assert.equal(bySlug.ownerUserId, "owner-1");
  assert.equal(bySlug.published, true);
  assert.equal(bySlug.version, 2);
  assert.equal(bySlug.updatedAt, NOW);
  assert.deepEqual(bySlug.document, document);

  const byOwner = await getPersonalPageByOwner(db, "owner-1");
  assert.ok(byOwner);
  assert.equal(byOwner.slug, "yamaki");
  assert.deepEqual(byOwner.document, document);

  const revisions = sqlite.prepare("SELECT slug, version, document_json, created_at FROM personal_page_revisions").all() as Array<Record<string, unknown>>;
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0]!.slug, "yamaki");
  assert.equal(revisions[0]!.version, 2);
  assert.equal(revisions[0]!.document_json, JSON.stringify(document));
  assert.equal(revisions[0]!.created_at, NOW);
});

test("optimistic lock rejects a stale version and reports missing pages", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "yamaki", document: documentFor("yamaki") });
  const input = {
    slug: "yamaki",
    ownerUserId: "owner-1",
    document: documentFor("yamaki"),
    published: true,
    expectedVersion: 1,
    now: NOW,
  };
  assert.deepEqual(await savePersonalPage(db, input), { ok: true, version: 2 });
  assert.deepEqual(await savePersonalPage(db, input), { ok: false, reason: "conflict" });
  assert.equal((await getPersonalPageBySlug(db, "yamaki"))?.version, 2);
  assert.deepEqual(
    await savePersonalPage(db, { ...input, slug: "missing", expectedVersion: 1 }),
    { ok: false, reason: "not_found" },
  );
});

test("a parse error returns the row with a null document", async (t) => {
  const { db, sqlite } = fixture(t);
  sqlite
    .prepare(
      "INSERT INTO personal_pages (slug, owner_user_id, document_json, published, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    )
    .run("broken", "owner-1", "{not json", 1, 1, NOW, NOW);
  const page = await getPersonalPageBySlug(db, "broken");
  assert.ok(page);
  assert.equal(page.document, null);
  assert.equal(page.version, 1);
});

test("rename records a redirect, resolves it, and rejects taken or unowned slugs", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "old-name", document: documentFor("old-name") });

  assert.deepEqual(
    await renamePersonalPage(db, { oldSlug: "old-name", newSlug: "new-name", ownerUserId: "owner-2", now: NOW }),
    { ok: false, reason: "not_found" },
  );

  assert.deepEqual(
    await renamePersonalPage(db, { oldSlug: "old-name", newSlug: "new-name", ownerUserId: "owner-1", now: NOW }),
    { ok: true },
  );
  assert.equal(await getPersonalPageBySlug(db, "old-name"), null);
  assert.equal((await getPersonalPageBySlug(db, "new-name"))?.slug, "new-name");
  const redirect = sqlite.prepare("SELECT old_slug, new_slug, created_at FROM personal_page_redirects").all() as Array<Record<string, unknown>>;
  assert.equal(redirect.length, 1);
  assert.equal(redirect[0]!.old_slug, "old-name");
  assert.equal(redirect[0]!.new_slug, "new-name");
  assert.equal(redirect[0]!.created_at, NOW);
  assert.equal(await resolvePersonalPageSlug(db, "old-name"), "new-name");
  assert.equal(await resolvePersonalPageSlug(db, "new-name"), "new-name");
  assert.equal(await resolvePersonalPageSlug(db, "unknown"), null);

  seed(sqlite, { slug: "taken-name", ownerUserId: "owner-2", document: documentFor("taken-name") });
  assert.deepEqual(
    await renamePersonalPage(db, { oldSlug: "new-name", newSlug: "taken-name", ownerUserId: "owner-1", now: NOW }),
    { ok: false, reason: "taken" },
  );

  sqlite
    .prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)")
    .run("redirected-away", "new-name", NOW);
  assert.deepEqual(
    await renamePersonalPage(db, { oldSlug: "new-name", newSlug: "redirected-away", ownerUserId: "owner-1", now: NOW }),
    { ok: false, reason: "taken" },
  );
});

test("resolve follows a redirect chain but stops when the chain is broken", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "final-name", document: documentFor("final-name") });
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("first-name", "middle-name", NOW);
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("middle-name", "final-name", NOW);
  assert.equal(await resolvePersonalPageSlug(db, "first-name"), "final-name");
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("lost", "nowhere", NOW);
  assert.equal(await resolvePersonalPageSlug(db, "lost"), null);
});

test("validate accepts the required shape, hidden sections, and unknown extra fields", () => {
  const document = {
    ...documentFor("yamaki-2"),
    ownerUserId: "owner-1",
    hiddenSections: ["family", "shelves"],
    perShelfHidden: { "ボードゲーム棚": true },
    seeking: { title: "探していること", body: "本文" },
    talk: { title: "話したい", body: "本文", peopleLabel: "人", people: "みなさん" },
    words: { quote: "言葉", sourceLabel: "出典", href: "https://example.com", linkLabel: "読む" },
  };
  assert.deepEqual(validatePersonalPageDocument(document), { ok: true });
  assert.deepEqual(validatePersonalPageDocument({ ...document, published: false }), { ok: true });
});

test("validate accepts a document without displayName", () => {
  const { displayName: _displayName, ...withoutDisplayName } = documentFor("yamaki-2");
  assert.deepEqual(validatePersonalPageDocument(withoutDisplayName), { ok: true });
});

test("validate rejects missing or mistyped required fields", () => {
  assert.equal(validatePersonalPageDocument({ ...documentFor("yamaki-2"), published: "true" }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...documentFor("yamaki-2"), affiliations: {} }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...documentFor("yamaki-2"), seeking: [] }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...documentFor("yamaki-2"), hiddenSections: ["ok", 1] }).ok, false);
  assert.equal(validatePersonalPageDocument(null).ok, false);
});

test("slug validation accepts a normal slug and rejects reserved, malformed, and long slugs", () => {
  assert.equal(isValidPersonalPageSlug("yamaki-2"), true);
  assert.equal(isValidPersonalPageSlug("People"), false);
  assert.equal(isValidPersonalPageSlug("-bad"), false);
  assert.equal(isValidPersonalPageSlug("api"), false);
  assert.equal(isValidPersonalPageSlug("a".repeat(40)), false);
  assert.equal(isValidPersonalPageSlug("people"), false);
  assert.equal(isValidPersonalPageSlug("a"), false);
});

test("rename rewrites the document slug and redirects can be listed and stopped by the owner", async (t) => {
  const { sqlite, db } = fixture(t);
  seed(sqlite, { slug: "old-name", document: documentFor("old-name") });
  const renamed = await renamePersonalPage(db, { oldSlug: "old-name", newSlug: "new-name", ownerUserId: "owner-1", now: NOW });
  assert.equal(renamed.ok, true);
  const page = await getPersonalPageBySlug(db, "new-name");
  assert.equal((page?.document as { slug?: string } | null)?.slug, "new-name");
  assert.equal((page?.document as { addressLabel?: string } | null)?.addressLabel, "zukan.earth/people/new-name");
  const redirects = await listPersonalPageRedirects(db, "new-name");
  assert.equal(redirects.length, 1);
  assert.equal(redirects[0]?.oldSlug, "old-name");
  const stranger = await stopPersonalPageRedirect(db, { oldSlug: "old-name", ownerUserId: "owner-2" });
  assert.equal(stranger.ok, false);
  assert.equal((await listPersonalPageRedirects(db, "new-name")).length, 1);
  const stopped = await stopPersonalPageRedirect(db, { oldSlug: "old-name", ownerUserId: "owner-1" });
  assert.equal(stopped.ok, true);
  assert.equal((await listPersonalPageRedirects(db, "new-name")).length, 0);
  assert.equal(await resolvePersonalPageSlug(db, "old-name"), null);
  const tombstones = sqlite.prepare("SELECT slug FROM personal_page_tombstones").all() as Array<Record<string, unknown>>;
  assert.deepEqual(tombstones.map((row) => row.slug), ["old-name"]);
});

test("rename leaves documents without addressLabel untouched", async (t) => {
  const { sqlite, db } = fixture(t);
  const { addressLabel: _addressLabel, ...withoutAddressLabel } = documentFor("old-name");
  seed(sqlite, { slug: "old-name", document: withoutAddressLabel });
  assert.equal((await renamePersonalPage(db, { oldSlug: "old-name", newSlug: "new-name", ownerUserId: "owner-1", now: NOW })).ok, true);
  const document = (await getPersonalPageBySlug(db, "new-name"))?.document as Record<string, unknown> | null;
  assert.equal(document?.slug, "new-name");
  assert.equal("addressLabel" in (document ?? {}), false);
});

test("validatePersonalPageDocument accepts the display name object form", () => {
  const base = documentFor("yamaki");
  const withObject = {
    ...base,
    displayName: { kind: "field", fieldName: "まっきー", fieldReading: "まっきー" },
  };
  assert.equal(validatePersonalPageDocument(withObject).ok, true);
  const withHandle = { ...base, displayName: { kind: "handle", handleName: "makki" } };
  assert.equal(validatePersonalPageDocument(withHandle).ok, true);
  const badKind = { ...base, displayName: { kind: "secret" } };
  assert.equal(validatePersonalPageDocument(badKind).ok, false);
  const badField = { ...base, displayName: { kind: "field", fieldName: 42 } };
  assert.equal(validatePersonalPageDocument(badField).ok, false);
});

test("validatePersonalPageDocument requires a name for handle and field display names", () => {
  const base = documentFor("yamaki");
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "handle" } }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "handle", handleName: "   " } }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "handle", handleName: "makki" } }).ok, true);
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "field" } }).ok, false);
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "field", fieldName: "まっきー" } }).ok, true);
  assert.equal(validatePersonalPageDocument({ ...base, displayName: { kind: "real" } }).ok, true);
});

test("validate rejects a present displayName with an invalid type", () => {
  const base = documentFor("yamaki");
  for (const displayName of [42, null, true, []]) {
    assert.equal(validatePersonalPageDocument({ ...base, displayName }).ok, false, String(displayName));
  }
});

test("hasPersonalPageRow confirms page and redirect rows and surfaces unconfirmed reads", async (t) => {
  const { db, sqlite } = fixture(t);
  assert.equal(await hasPersonalPageRow(db, "missing"), false);

  seed(sqlite, { slug: "db-page", document: documentFor("db-page") });
  assert.equal(await hasPersonalPageRow(db, "db-page"), true);

  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("old-name", "db-page", NOW);
  assert.equal(await hasPersonalPageRow(db, "old-name"), true);

  sqlite.prepare("INSERT INTO personal_page_tombstones (slug, created_at) VALUES (?,?)").run("stopped-name", NOW);
  assert.equal(await hasPersonalPageRow(db, "stopped-name"), true);

  const pageReadFails = faultingDb(db, (sql) => sql.includes("FROM personal_pages"));
  assert.equal(await hasPersonalPageRow(pageReadFails, "old-name"), true);
  await assert.rejects(hasPersonalPageRow(pageReadFails, "missing"), /d1 read failed/);

  const tombstoneReadFails = faultingDb(db, (sql) => sql.includes("FROM personal_page_tombstones"));
  await assert.rejects(hasPersonalPageRow(tombstoneReadFails, "missing"), /d1 read failed/);
});

test("public read exception: an existing row returns 404 no-store without the bundled page", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "yamaki", document: documentFor("yamaki") });
  const readFails = faultingDb(db, (sql) => sql.includes("SELECT slug, owner_user_id, document_json"));

  const response = await fetchPersonalPage(readFails, "yamaki");

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.text();
  assert.match(body, /このページは、いま公開されていません/);
  assert.doesNotMatch(body, /八巻 毅/);
});

test("public read exception: a confirmed missing row falls back to the bundled page", async (t) => {
  const { db } = fixture(t);
  const redirectReadFails = faultingDb(db, (sql) => sql.includes("SELECT new_slug FROM personal_page_redirects"));

  const response = await fetchPersonalPage(redirectReadFails, "yamaki");

  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /^public/);
  assert.match(await response.text(), /八巻 毅/);
});

test("public read exception: an unconfirmed existence check returns 503 no-store without the bundled page", async (t) => {
  const { db } = fixture(t);
  const readFails = faultingDb(db, (sql) => sql.includes("FROM personal_pages"));

  const response = await fetchPersonalPage(readFails, "yamaki");

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.text(), /八巻 毅/);
});

test("redirect resolution exception: a known old slug returns 404 instead of the bundled page", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "new-name", document: documentFor("new-name") });
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("yamaki", "new-name", NOW);
  const redirectReadFails = faultingDb(db, (sql) => sql.includes("SELECT new_slug FROM personal_page_redirects"));

  const response = await fetchPersonalPage(redirectReadFails, "yamaki");

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.text(), /八巻 毅/);
});

test("public read after stopping a redirect: the tombstone keeps the old slug from falling back to the bundled page", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "yamaki", document: documentFor("yamaki") });
  assert.equal((await renamePersonalPage(db, { oldSlug: "yamaki", newSlug: "new-name", ownerUserId: "owner-1", now: NOW })).ok, true);
  assert.equal((await stopPersonalPageRedirect(db, { oldSlug: "yamaki", ownerUserId: "owner-1" })).ok, true);

  const tombstones = sqlite.prepare("SELECT slug FROM personal_page_tombstones").all() as Array<Record<string, unknown>>;
  assert.deepEqual(tombstones.map((row) => row.slug), ["yamaki"]);

  const response = await fetchPersonalPage(db, "yamaki");

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.text(), /八巻 毅/);
});

test("public read: an unconfirmed tombstone check returns 503 no-store without the bundled page", async (t) => {
  const { db } = fixture(t);
  const tombstoneReadFails = faultingDb(db, (sql) => sql.includes("FROM personal_page_tombstones"));

  const response = await fetchPersonalPage(tombstoneReadFails, "yamaki");

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.text(), /八巻 毅/);
});

test("public read: a slug never managed in the DB still falls back to the bundled page", async (t) => {
  const { db } = fixture(t);

  const response = await fetchPersonalPage(db, "yamaki");

  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /^public/);
  assert.match(await response.text(), /八巻 毅/);
});

test("settings stop through the worker: a stranger gets 403 and the redirect and tombstones stay untouched", async (t) => {
  const { sqlite, db } = fixture(t);
  seed(sqlite, { slug: "attacker", ownerUserId: "user-1", document: documentFor("attacker") });
  seed(sqlite, { slug: "victim", ownerUserId: "user-2", document: documentFor("victim") });
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("old-attacker", "attacker", NOW);
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("old-victim", "victim", NOW);
  const cookie = sessionCookie(sqlite, "user-1");
  const tombstones = () => (sqlite.prepare("SELECT slug FROM personal_page_tombstones").all() as Array<Record<string, unknown>>).map((row) => row.slug);

  const refused = await postStopRedirect(db, "attacker", "old-victim", cookie);

  assert.equal(refused.status, 403);
  assert.deepEqual((await listPersonalPageRedirects(db, "victim")).map((r) => r.oldSlug), ["old-victim"]);
  assert.deepEqual(tombstones(), []);

  const stopped = await postStopRedirect(db, "attacker", "old-attacker", cookie);

  assert.equal(stopped.status, 303);
  assert.equal(stopped.headers.get("location"), "/people/attacker/settings/address?saved=1");
  assert.deepEqual(await listPersonalPageRedirects(db, "attacker"), []);
  assert.deepEqual(tombstones(), ["old-attacker"]);
});

test("public read normal path: DB pages render, unpublished pages 404, redirects 301, and the module stays compatible", async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite, { slug: "db-page", document: { ...documentFor("db-page"), name: "DB 太郎", displayName: "DB 太郎" } });
  seed(sqlite, { slug: "hidden-page", document: documentFor("hidden-page"), published: 0 });
  seed(sqlite, { slug: "new-name", document: documentFor("new-name") });
  sqlite.prepare("INSERT INTO personal_page_redirects (old_slug, new_slug, created_at) VALUES (?,?,?)").run("old-name", "new-name", NOW);

  const dbPage = await fetchPersonalPage(db, "db-page");
  assert.equal(dbPage.status, 200);
  assert.equal(dbPage.headers.get("cache-control"), "public, max-age=60, stale-while-revalidate=300");
  const dbBody = await dbPage.text();
  assert.match(dbBody, /DB 太郎/);
  assert.doesNotMatch(dbBody, /八巻 毅/);

  const hidden = await fetchPersonalPage(db, "hidden-page");
  assert.equal(hidden.status, 404);
  assert.equal(hidden.headers.get("cache-control"), "no-store");

  const redirected = await fetchPersonalPage(db, "old-name");
  assert.equal(redirected.status, 301);
  assert.equal(redirected.headers.get("location"), "/people/new-name");
  assert.equal(redirected.headers.get("cache-control"), "no-store");

  const bundled = await fetchPersonalPage(db, "yamaki");
  assert.equal(bundled.status, 200);
  assert.match(await bundled.text(), /八巻 毅/);

  const unknown = await fetchPersonalPage(db, "nobody");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get("cache-control"), "no-store");
});
