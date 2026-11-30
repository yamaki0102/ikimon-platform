import assert from "node:assert/strict";
import test from "node:test";
import { ZUKAN_RECORD_EFFORT_SCRIPT, renderRecordEffortHtml } from "./zukanRecordEffort";
import { recordPageScriptAsset } from "./recordPageScriptAsset";

const build = new Function(`${ZUKAN_RECORD_EFFORT_SCRIPT}; return ztEffortFields;`)() as (c: boolean, m: unknown) => Record<string, unknown>;

test("effort inputs sit in a closed details", () => {
  const html = renderRecordEffortHtml("ja");
  assert.match(html, /^<details(?![^>]*\sopen)[^>]*>/);
  assert.ok(html.includes("見つけた生きものを全部記録した"));
  assert.ok(html.includes("調べた時間（分）"));
  assert.ok(html.includes('name="completeChecklist"'));
  assert.match(html, /name="effortMinutes"[^>]*inputmode="numeric"[^>]*min="1"[^>]*max="1440"/);
});

test("payload builder includes fields only when valid", () => {
  assert.deepEqual(build(true, "45"), { complete_checklist_flag: true, effort_minutes: 45 });
  assert.deepEqual(build(false, ""), {});
  assert.deepEqual(build(false, null), {});
  assert.deepEqual(build(false, "0"), {});
  assert.deepEqual(build(false, "1441"), {});
  assert.deepEqual(build(false, "1.5"), {});
  assert.deepEqual(build(true, "abc"), { complete_checklist_flag: true });
});

test("record page script wires the builder", () => {
  assert.ok(recordPageScriptAsset().content.toString("utf8").includes("ztEffortFields(formData.get"));
});
