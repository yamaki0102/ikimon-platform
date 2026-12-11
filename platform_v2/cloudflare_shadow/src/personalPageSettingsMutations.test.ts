import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDisplayName, applyPublish, applyShelfProduct, applyVisibilityToggle } from "./personalPageSettingsMutations";
import { findPersonalPage, type PersonalPageData } from "./personalPageData";

const yamaki = findPersonalPage("yamaki")!;

test("visibility toggle: section and item flags flip without mutating the input", () => {
  const a = applyVisibilityToggle(yamaki, "section:talk", false);
  assert.deepEqual(a.hiddenSections, ["talk"]);
  assert.equal(yamaki.hiddenSections, undefined);
  const b = applyVisibilityToggle(a, "section:talk", true);
  assert.equal(b.hiddenSections, undefined);
  const c = applyVisibilityToggle(yamaki, "profile:0", false);
  assert.equal(c.profile[0]!.hidden, true);
  assert.equal(yamaki.profile[0]!.hidden, undefined);
  const d2 = applyVisibilityToggle(yamaki, "shelf:0:1", false);
  assert.equal(d2.shelves[0]!.items[1]!.hidden, true);
  const e2 = applyVisibilityToggle(yamaki, "section:bogus", false);
  assert.equal(e2, yamaki);
});

test("publish toggle flips the flag only", () => {
  const a = applyPublish(yamaki, false);
  assert.equal(a.published, false);
  assert.equal(a.name, yamaki.name);
});

test("display name: kind and handle values are stored, empty strings clear", () => {
  const a = applyDisplayName(yamaki, { kind: "handle", handleName: "まっきー", handleReading: "" });
  assert.equal(a.displayName?.kind, "handle");
  assert.equal(a.displayName?.handleName, "まっきー");
  assert.equal(a.displayName?.handleReading, undefined);
});

test("shelf product: asin is set and cleared on the target item only", () => {
  const a = applyShelfProduct(yamaki, 1, 0, "B0123");
  assert.equal((a.shelves[1]!.items[0] as { asin?: string }).asin, "B0123");
  const b = applyShelfProduct(a, 1, 0, "");
  assert.equal((b.shelves[1]!.items[0] as { asin?: string }).asin, undefined);
  const c = applyShelfProduct(yamaki, 99, 0, "B0123");
  assert.equal(c, yamaki);
});

test("applyDisplayName on a string-form displayName produces a clean name object", () => {
  const base = findPersonalPage("yamaki")!;
  const withString = { ...base, displayName: "検証用ページ" as unknown as PersonalPageData["displayName"] };
  const out = applyDisplayName(withString, { kind: "field", fieldName: "フィールド" });
  assert.deepEqual(out.displayName, { kind: "field", fieldName: "フィールド" });
});

const withHandle: PersonalPageData = {
  ...yamaki,
  displayName: { kind: "handle", handleName: "まっきー", handleReading: "まっきー" },
};

test("display name: an empty handle input keeps the saved handle and kind", () => {
  const out = applyDisplayName(withHandle, { kind: "handle", handleName: "", handleReading: "" });
  assert.equal(out.displayName?.kind, "handle");
  assert.equal(out.displayName?.handleName, "まっきー");
  assert.equal(out.displayName?.handleReading, "まっきー");
});

test("display name: an explicit switch to real still works", () => {
  const out = applyDisplayName(withHandle, { kind: "real" });
  assert.equal(out.displayName?.kind, "real");
});

test("display name: an empty handle input without a saved handle never lands on kind handle without a handleName", () => {
  const out = applyDisplayName(yamaki, { kind: "handle", handleName: "", handleReading: "" });
  assert.ok(!(out.displayName?.kind === "handle" && !out.displayName?.handleName));
  assert.equal(out.displayName?.kind, "real");
});
