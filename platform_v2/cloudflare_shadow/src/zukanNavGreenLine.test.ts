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

test("library page carries status band styles", async () => {
  const { renderLibraryV2Page } = await import("./zukanLibraryV2");
  const out = renderLibraryV2Page({ lang: "ja", visits: [], authenticated: true });
  assert.ok(out.includes(".zt-status-band{"));
  assert.ok(out.includes('.zt-status-band[data-tone="warn"]'));
  assert.ok(out.includes('.zt-status-band[data-tone="error"]'));
});

test("top bar has no border shadow outline and no thin green strip", () => {
  const chrome = readFileSync(new URL("./zukanShellChrome.ts", import.meta.url), "utf8");
  const rules = [...chrome.matchAll(/\.zt-topbar[^{]*\{([^}]*)\}/g), ...src.matchAll(/\.zt-topbar[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? "");
  assert.ok(rules.length > 0);
  for (const r of rules) assert.ok(!/border|box-shadow|outline/.test(r), r);
  for (const text of [chrome, shell, src]) {
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      const d = m[1] ?? "";
      const h = d.match(/(?:^|;)height:(\d+(?:\.\d+)?)px/);
      if (h && Number(h[1]) < 8 && /background:(?:var\(--green|var\(--capture|#143f2e)/.test(d)) assert.fail(d);
    }
  }
});

test("library event link never breaks mid-word", () => {
  assert.ok(/\.zv2l-evlink[^{]*\{[^}]*white-space:nowrap/.test(src));
  assert.ok(/\.zv2l-vt\{[^}]*flex-wrap:wrap/.test(src));
});
