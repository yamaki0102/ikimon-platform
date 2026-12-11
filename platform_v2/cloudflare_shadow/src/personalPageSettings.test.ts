import { test } from "node:test";
import assert from "node:assert/strict";
import { handlePersonalSettingsRequest, type PersonalPageStore } from "./personalPageSettings";
import { findPersonalPage, type PersonalPageData } from "./personalPageData";

const yamaki = findPersonalPage("yamaki")!;

function fakeStore(initial: PersonalPageData) {
  let doc = initial;
  let version = 3;
  const store: PersonalPageStore & { doc: () => PersonalPageData } = {
    doc: () => doc,
    readBySlug: async (slug) => (slug === doc.slug ? { document: doc, version, ownerUserId: "user_1" } : null),
    write: async (_slug, next, v) => {
      if (v !== version) return "conflict";
      doc = next;
      version += 1;
      return { version };
    },
    rename: async (_slug, newSlug) => {
      if (newSlug === "taken") return "taken";
      doc = { ...doc, slug: newSlug, addressLabel: `zukan.earth/people/${newSlug}` };
      return { slug: newSlug };
    },
    listRedirects: async () => [{ slug: "old-yamaki", active: true }],
    stopRedirect: async () => {},
  };
  return store;
}

const owner = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
const req = (path: string, method = "GET", fields?: Record<string, string>) =>
  new Request(`https://zukan.earth${path}`, {
    method,
    body: fields ? new URLSearchParams(fields) : undefined,
    headers: fields ? { "content-type": "application/x-www-form-urlencoded" } : undefined,
  });

test("gate: anonymous and non-owner get the not-public screen, owner gets the top", async () => {
  const anon = await handlePersonalSettingsRequest("/people/yamaki/settings", req("/people/yamaki/settings"), { readSession: async () => null, store: fakeStore(yamaki) });
  assert.equal(anon?.status, 404);
  assert.match(anon?.html ?? "", /公開されていません/);
  const other = await handlePersonalSettingsRequest("/people/yamaki/settings", req("/people/yamaki/settings"), { readSession: async () => ({ userId: "user_2" }), store: fakeStore(yamaki) });
  assert.equal(other?.status, 404);
  const mine = await handlePersonalSettingsRequest("/people/yamaki/settings", req("/people/yamaki/settings"), owner);
  assert.equal(mine?.status, 200);
  assert.match(mine?.html ?? "", /個人ページの設定/);
});

test("publish post flips the flag through the store", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/publish", req("/people/yamaki/settings/publish", "POST", { published: "0" }), deps);
  assert.equal(res?.status, 303);
  assert.equal(deps.store.doc().published, false);
});

test("items post toggles a section and redirects back with saved flag", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/items", req("/people/yamaki/settings/items", "POST", { key: "section:talk", show: "0" }), deps);
  assert.equal(res?.location, "/people/yamaki/settings/items?saved=1");
  assert.deepEqual(deps.store.doc().hiddenSections, ["talk"]);
});

test("rename: taken slug re-renders with a notice, good slug moves the settings home", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
  const taken = await handlePersonalSettingsRequest("/people/yamaki/settings/address", req("/people/yamaki/settings/address", "POST", { newSlug: "taken" }), deps);
  assert.equal(taken?.status, 200);
  assert.match(taken?.html ?? "", /すでに使われています/);
  const good = await handlePersonalSettingsRequest("/people/yamaki/settings/address", req("/people/yamaki/settings/address", "POST", { newSlug: "takeshi" }), deps);
  assert.equal(good?.location, "/people/takeshi/settings?saved=1");
});

test("non-settings paths are not handled", async () => {
  const res = await handlePersonalSettingsRequest("/people/yamaki", req("/people/yamaki"), owner);
  assert.equal(res, null);
});

test("shelf screen renders with the current asin as the selected candidate", async () => {
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/shelf", req("/people/yamaki/settings/shelf?s=0&i=0"), owner);
  assert.equal(res?.status, 200);
  assert.match(res?.html ?? "", /商品を選ぶ/);
  assert.match(res?.html ?? "", /B0CJHY9LPP/);
});

test("shelf product post prefers the custom asin entry", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/items", req("/people/yamaki/settings/items", "POST", { key: "shelf-product:0:0", asin: "", asinCustom: "b0dxxxxx9x" }), deps);
  assert.equal(res?.status, 303);
  assert.equal(deps.store.doc().shelves[0]?.items[0]?.asin, "B0DXXXXX9X");
});

test("name post with kind field and no field name anywhere is refused with a notice", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki), fieldNameFor: async () => null };
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/name", req("/people/yamaki/settings/name", "POST", { kind: "field" }), deps);
  assert.equal(res?.status, 200);
  assert.match(res?.html ?? "", /フィールドネームがまだ登録されていません/);
  assert.equal(deps.store.doc().displayName, undefined);
});

test("rename back to an own redirect slug explains the reclaim path", async () => {
  const deps = { readSession: async () => ({ userId: "user_1" }), store: fakeStore(yamaki) };
  deps.store.rename = async () => "taken" as const;
  const res = await handlePersonalSettingsRequest("/people/yamaki/settings/address", req("/people/yamaki/settings/address", "POST", { newSlug: "old-yamaki" }), deps);
  assert.equal(res?.status, 200);
  assert.match(res?.html ?? "", /転送に使われています/);
});
