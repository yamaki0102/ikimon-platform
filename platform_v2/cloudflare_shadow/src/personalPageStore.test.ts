import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import {
  getPersonalPageByOwner,
  getPersonalPageBySlug,
  isValidPersonalPageSlug,
  listPersonalPageRedirects,
  renamePersonalPage,
  stopPersonalPageRedirect,
  resolvePersonalPageSlug,
  savePersonalPage,
  validatePersonalPageDocument,
} from "./personalPageStore";

type Db = Parameters<typeof getPersonalPageBySlug>[0];

const MIGRATION = readFileSync(new URL("../migrations/core/0034_personal_pages.sql", import.meta.url), "utf8");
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

function fixture(t: TestContext): { sqlite: DatabaseSync; db: Db } {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(MIGRATION);
  t.after(() => sqlite.close());
  return { sqlite, db: wrapDb(sqlite) };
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

test("validate rejects missing or mistyped required fields", () => {
  const { displayName: _displayName, ...withoutDisplayName } = documentFor("yamaki-2");
  assert.equal(validatePersonalPageDocument(withoutDisplayName).ok, false);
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
