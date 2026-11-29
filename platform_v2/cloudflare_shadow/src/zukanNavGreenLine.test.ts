import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./zukanLibraryV2.ts", import.meta.url), "utf8");
const shell = readFileSync(new URL("./zukanShell.ts", import.meta.url), "utf8");

test("library sending state draws no animated green bar", () => {
  assert.ok(!src.includes("zv2l-sync-bar"));
  assert.ok(!src.includes("zv2l-sync-slide"));
  assert.ok(src.includes('data-sync-state="sending"'));
});

test("shell has no top progress bar", () => {
  assert.ok(!/nprogress|zt-progress|top-progress|route-progress/i.test(shell));
});
