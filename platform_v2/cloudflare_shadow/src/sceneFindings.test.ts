import assert from "node:assert/strict";
import test from "node:test";
import { readSceneFindings, sceneFindingQuestions } from "./sceneFindings";
import type { DecisionAnswer } from "./observationCardMeasure";

const A = (patch: Record<string, DecisionAnswer>): Record<string, DecisionAnswer> => patch;

test("gating: wide asks all 56, close drops the 8 field-premise questions, none keeps 21", () => {
  assert.equal(Object.keys(sceneFindingQuestions("wide")).length, 56);
  const close = sceneFindingQuestions("close");
  assert.equal(Object.keys(close).length, 48);
  for (const dropped of ["q03", "q30", "q32", "q33", "q34", "q35", "q46", "q48"]) assert.ok(!(dropped in close), dropped);
  const none = sceneFindingQuestions("none");
  assert.equal(Object.keys(none).length, 21);
  assert.ok("q17" in none && "q50" in none && !("q01" in none));
});

test("adoption: only p>=0.8, absence levels and none-choices excluded", () => {
  const f = readSceneFindings(A({
    q01: { noul: 0.79 },
    q02: { noul: 0.8 },
    q07: { score: 0, confidence: 0.95 },
    q14: { score: 3, confidence: 0.9 },
    q20: { choice: "none", confidence: 0.99 },
    q32: { choice: "no_sky", confidence: 0.9 },
    q34: { score: 3, confidence: 0.85 },
  }), "wide", "2026-12-17T00:00:00Z");
  const qs = f.adopted.map((x) => x.q);
  assert.ok(!qs.includes("q01"));
  assert.ok(qs.includes("q02"));
  assert.ok(!qs.includes("q07"));
  assert.ok(qs.includes("q14"));
  assert.ok(!qs.includes("q20"));
  assert.ok(!qs.includes("q32"));
  assert.ok(qs.includes("q34"));
});

test("post-rules: q27 always dropped (photographer's own hand), q20 management_tag dropped when q17 adopted", () => {
  const f = readSceneFindings(A({
    q22: { noul: 0.9 },
    q27: { noul: 0.95 },
    q17: { noul: 0.9 },
    q20: { choice: "management_tag", confidence: 0.9 },
  }), "wide", "2026-12-17T00:00:00Z");
  const qs = f.adopted.map((x) => x.q);
  assert.ok(!qs.includes("q27"));
  assert.ok(!qs.includes("q20"));
  assert.ok(qs.includes("q17"));
});

test("beat: damage finding wins; safety-axis findings never become the beat", () => {
  const f = readSceneFindings(A({
    q50: { noul: 0.99 },
    q51: { noul: 0.99 },
    q02: { noul: 0.9 },
    q55: { score: 1, confidence: 0.9 },
  }), "wide", "2026-12-17T00:00:00Z");
  assert.equal(f.beat?.q, "q55");
  const g = readSceneFindings(A({ q50: { noul: 0.99 }, q51: { noul: 0.99 } }), "wide", "2026-12-17T00:00:00Z");
  assert.equal(g.beat, null);
});

test("beat: trivial-only findings produce no beat text for template-less questions", () => {
  const f = readSceneFindings(A({ q16: { noul: 0.95 } }), "wide", "2026-12-17T00:00:00Z");
  assert.equal(f.beat, null);
});
