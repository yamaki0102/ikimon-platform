import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { mock } from "node:test";
import { Pool } from "pg";
import sharp from "sharp";
import {
  KUBIAKA_PRIVATE_PHOTO_EXPERIENCE_KEY,
  KUBIAKA_PRIVATE_PHOTO_MAX_COUNT,
  assertKubiakaPrivatePhotoCapacity,
  isKubiakaPrivatePhotoSourcePayload,
  observationPhotoUploadTargetIds,
  uploadObservationPhoto,
} from "./observationPhotoUpload.js";

const source = readFileSync(
  path.join(process.cwd(), "src/services/observationPhotoUpload.ts"),
  "utf8",
);

test("occurrence upload ids also resolve to the visit id", () => {
  assert.deepEqual(observationPhotoUploadTargetIds("occ:record-1:0"), [
    "occ:record-1:0",
    "record-1",
  ]);
  assert.deepEqual(observationPhotoUploadTargetIds("record-1"), ["record-1"]);
  assert.deepEqual(observationPhotoUploadTargetIds(""), []);
});

test("Kubiaka private scope comes from persisted visit context", () => {
  assert.equal(KUBIAKA_PRIVATE_PHOTO_EXPERIENCE_KEY, "kubiaka-watch");
  assert.equal(isKubiakaPrivatePhotoSourcePayload({ experience_key: "kubiaka-watch" }), true);
  assert.equal(isKubiakaPrivatePhotoSourcePayload({ experience_key: "other" }), false);
  assert.equal(isKubiakaPrivatePhotoSourcePayload(null), false);
});

test("Kubiaka permits at most six actual photos", () => {
  assert.equal(KUBIAKA_PRIVATE_PHOTO_MAX_COUNT, 6);
  for (let count = 0; count < 6; count += 1) {
    assert.doesNotThrow(() => assertKubiakaPrivatePhotoCapacity(count, false));
  }
  assert.throws(
    () => assertKubiakaPrivatePhotoCapacity(6, false),
    /kubiaka_photo_limit_exceeded/,
  );
  assert.doesNotThrow(() => assertKubiakaPrivatePhotoCapacity(6, true));
  assert.throws(
    () => assertKubiakaPrivatePhotoCapacity(-1, false),
    /kubiaka_photo_count_invalid/,
  );
});

test("generic upload is rejected before Kubiaka object writes", () => {
  const target = source.indexOf("const target = targetResult.rows[0]");
  const endpointGate = source.indexOf("kubiaka_private_upload_endpoint_required");
  const hiddenGate = source.indexOf("kubiaka_private_visibility_required");
  const firstObjectRead = source.indexOf("mediaObjectStore.exists(originalInput)");
  assert.ok(target >= 0);
  assert.ok(endpointGate > target);
  assert.ok(hiddenGate > endpointGate);
  assert.ok(firstObjectRead > hiddenGate);
  assert.match(source, /KUBIAKA_PRIVATE_UPLOAD_AUTHORIZATION/);
});

test("Kubiaka display media stays private and cannot become public", () => {
  assert.match(source, /privateKubiakaUpload \? "private-photos" : "uploads"/);
  assert.match(source, /visibility: privateKubiakaUpload \? "private" : "public"/);
  assert.match(source, /publicUrl: privateKubiakaUpload \? ""/);
  assert.match(source, /public_delivery_allowed: !privateKubiakaUpload/);
  assert.match(source, /experience_key', ''\) = \$2[\s\S]*then 'hidden'/);
});

test("Kubiaka capacity is serialized and counted from evidence assets", () => {
  assert.match(source, /observation-photo-count:\$\{visitId\}/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /count\(\*\)::int as photo_count/);
  assert.match(source, /asset_role = 'observation_photo'/);
  assert.match(source, /assertKubiakaPrivatePhotoCapacity/);
});

test("Kubiaka skips compatibility export and media reassessment", () => {
  assert.match(source, /compatibilityWriteEnabled && !privateKubiakaUpload/);
  assert.match(source, /if \(!privateKubiakaUpload\)/);
  assert.match(source, /enqueueMediaProcessingJobsStandalone/);
  assert.match(source, /private_no_public_processing/);
});

test("normalization, prepared WebP reuse, retry cleanup and non-Kubiaka behavior remain", () => {
  assert.match(source, /normalizeObservationImage/);
  assert.match(source, /canKeepPreparedPhoto/);
  assert.match(source, /mimeType === "image\/webp"/);
  assert.match(source, /metadata\.format === "webp"/);
  assert.match(source, /mimeType: normalizedMime/);
  assert.match(source, /width: 2560/);
  assert.match(source, /height: 2560/);
  assert.match(source, /createdMediaObjects\.push\(originalInput\)/);
  assert.match(source, /createdMediaObjects\.push\(publicInput\)/);
  assert.match(source, /cleanupCreatedObservationMedia/);
  assert.match(source, /privateKubiakaUpload \? "private" : "public"/);
  assert.match(source, /photo_ready_reassess/);
});

type FakeVisitRow = {
  visit_id: string;
  occurrence_id: string;
  public_visibility: string | null;
  quality_review_status: string | null;
  quality_gate_reasons: string[];
  source_payload: Record<string, unknown> | null;
};

type FakeQualityReviewRow = {
  visit_id: string;
  reason_code: string;
  review_status: string;
  public_visibility: string | null;
  reviewed_at: string | null;
};

function extractAssignmentExpression(sql: string, column: string): string {
  const match = new RegExp(
    `(?:set|,)\\s*${column}\\s*=\\s*(case[\\s\\S]*?\\bend\\b|[^\\n]+?),?\\s*\\n`,
    "i",
  ).exec(sql);
  if (!match?.[1]) {
    throw new Error(`Missing SQL assignment for ${column}`);
  }
  return match[1].trim();
}

function evaluateVisitPredicate(
  predicate: string,
  visit: FakeVisitRow,
  params: unknown[],
): boolean {
  const tokenPattern =
    /coalesce\([^)]+\)\s*=\s*(?:\$\d+|'[^']*')|(?:(?:v|visits)\.)?visit_id\s+like\s+'[^']*%'|(?:(?:v|visits)\.)?public_visibility\s*=\s*'[^']*'|\b(?:and|or|not)\b|[()]/gi;
  const leftover = predicate.replace(tokenPattern, "").trim();
  if (leftover !== "") {
    throw new Error(`Unsupported SQL predicate fragment: ${leftover}`);
  }
  const tokens = predicate.match(tokenPattern) ?? [];
  let cursor = 0;

  function evalAtom(atom: string): boolean {
    const visMatch = /^(?:(?:v|visits)\.)?public_visibility\s*=\s*'([^']*)'$/i.exec(atom);
    if (visMatch) {
      return visit.public_visibility === visMatch[1];
    }
    const likeMatch = /^(?:(?:v|visits)\.)?visit_id\s+like\s+'([^']*)%'$/i.exec(atom);
    if (likeMatch) {
      return visit.visit_id.startsWith(likeMatch[1] ?? "");
    }
    const coalesceMatch =
      /^coalesce\((?:(?:v|visits)\.)?source_payload->>'([^']+)',\s*''\)\s*=\s*(?:\$(\d+)|'([^']*)')$/i.exec(
        atom,
      );
    if (coalesceMatch) {
      const key = coalesceMatch[1] ?? "";
      const actual = String(visit.source_payload?.[key] ?? "");
      const expected = coalesceMatch[2]
        ? String(params[Number(coalesceMatch[2]) - 1] ?? "")
        : (coalesceMatch[3] ?? "");
      return actual === expected;
    }
    throw new Error(`Unsupported SQL atom: ${atom}`);
  }

  function parsePrimary(): boolean {
    const token = tokens[cursor];
    if (!token) {
      throw new Error(`Unexpected end of predicate: ${predicate}`);
    }
    if (token === "(") {
      cursor += 1;
      const value = parseOr();
      if (tokens[cursor] !== ")") {
        throw new Error(`Missing closing parenthesis in predicate: ${predicate}`);
      }
      cursor += 1;
      return value;
    }
    cursor += 1;
    return evalAtom(token);
  }

  function parseNot(): boolean {
    if (tokens[cursor]?.toLowerCase() === "not") {
      cursor += 1;
      return !parseNot();
    }
    return parsePrimary();
  }

  function parseAnd(): boolean {
    let value = parseNot();
    while (tokens[cursor]?.toLowerCase() === "and") {
      cursor += 1;
      const rhs = parseNot();
      value = value && rhs;
    }
    return value;
  }

  function parseOr(): boolean {
    let value = parseAnd();
    while (tokens[cursor]?.toLowerCase() === "or") {
      cursor += 1;
      const rhs = parseAnd();
      value = value || rhs;
    }
    return value;
  }

  const result = parseOr();
  if (cursor !== tokens.length) {
    throw new Error(`Unconsumed SQL tokens in predicate: ${tokens.slice(cursor).join(" ")}`);
  }
  return result;
}

function evaluateCaseExpression(
  expr: string,
  evalCondition: (condition: string) => boolean,
  evalValue: (valueExpr: string) => string | null,
): string | null {
  if (!/^case\b/i.test(expr)) {
    return evalValue(expr);
  }
  const inner = expr.replace(/^case\b/i, "").replace(/\bend$/i, "").trim();
  const elseIdx = inner.search(/\belse\b/i);
  if (elseIdx < 0) {
    throw new Error(`Missing ELSE in CASE: ${expr}`);
  }
  const branchesPart = inner.slice(0, elseIdx).trim();
  const elsePart = inner.slice(elseIdx).replace(/^else\b/i, "").trim();
  const whenParts = branchesPart.split(/\bwhen\b/i).map((part) => part.trim()).filter(Boolean);
  for (const branch of whenParts) {
    const thenIdx = branch.search(/\bthen\b/i);
    if (thenIdx < 0) {
      throw new Error(`Missing THEN in WHEN branch: ${branch}`);
    }
    const condition = branch.slice(0, thenIdx).trim();
    const resultExpr = branch.slice(thenIdx).replace(/^then\b/i, "").trim();
    if (evalCondition(condition)) {
      return evalValue(resultExpr);
    }
  }
  return evalValue(elsePart);
}

function extractExistsVisitPredicate(condition: string): string {
  const match = /^exists\s*\(\s*select\s+1\s+from\s+visits\s+v\s+where\s+v\.visit_id\s*=\s*observation_quality_reviews\.visit_id\s+and\s+([\s\S]+)\)$/i.exec(
    condition.trim(),
  );
  if (!match?.[1]) {
    throw new Error(`Unsupported EXISTS condition: ${condition}`);
  }
  return match[1].trim();
}

async function runUploadAgainstInMemoryVisit(state: {
  visit: FakeVisitRow;
  qualityReviews: FakeQualityReviewRow[];
}) {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "ikimon-photo-upload-test-"));
  const publicRoot = path.join(tmpRoot, "public");
  const dataRoot = path.join(tmpRoot, "data");
  const prevEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    LEGACY_DATA_ROOT: process.env.LEGACY_DATA_ROOT,
    LEGACY_PUBLIC_ROOT: process.env.LEGACY_PUBLIC_ROOT,
    COMPATIBILITY_WRITE_ENABLED: process.env.COMPATIBILITY_WRITE_ENABLED,
  };
  process.env.DATABASE_URL = "postgres://127.0.0.1:5432/ikimon_test";
  process.env.LEGACY_DATA_ROOT = dataRoot;
  process.env.LEGACY_PUBLIC_ROOT = publicRoot;
  process.env.COMPATIBILITY_WRITE_ENABLED = "false";

  const fakeClient = {
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.trim().toLowerCase();
      if (
        normalized === "begin" ||
        normalized === "commit" ||
        normalized === "rollback" ||
        normalized.startsWith("select pg_advisory_xact_lock")
      ) {
        return { rows: [] };
      }
      if (normalized.includes("from visits v") && normalized.includes("join occurrences o")) {
        const candidateIds = Array.isArray(params[0]) ? params[0] : [];
        if (
          candidateIds.includes(state.visit.visit_id) ||
          candidateIds.includes(state.visit.occurrence_id)
        ) {
          return {
            rows: [
              {
                visit_id: state.visit.visit_id,
                occurrence_id: state.visit.occurrence_id,
                public_visibility: state.visit.public_visibility,
                source_payload: state.visit.source_payload,
              },
            ],
          };
        }
        return { rows: [] };
      }
      if (normalized.startsWith("insert into asset_blobs")) {
        return { rows: [{ blob_id: randomUUID() }] };
      }
      if (normalized.startsWith("insert into evidence_assets")) {
        return { rows: [{ asset_id: randomUUID() }] };
      }
      if (normalized.startsWith("insert into evidence_asset_media_roles")) {
        return { rows: [] };
      }
      if (normalized.startsWith("insert into media_processing_jobs")) {
        return { rows: [{ job_id: randomUUID() }] };
      }
      if (normalized.startsWith("update visits")) {
        if (params[0] === state.visit.visit_id) {
          const prev = { ...state.visit };
          const resolveVisitValue = (val: string): string | null => {
            const lit = /^'([^']*)'$/.exec(val);
            if (lit) return lit[1] ?? "";
            if (/^(?:visits\.)?public_visibility$/i.test(val)) return prev.public_visibility;
            if (/^(?:visits\.)?quality_review_status$/i.test(val)) return prev.quality_review_status;
            throw new Error(`Unsupported visits value expression: ${val}`);
          };
          const visExpr = extractAssignmentExpression(sql, "public_visibility");
          const revExpr = extractAssignmentExpression(sql, "quality_review_status");
          state.visit.public_visibility = evaluateCaseExpression(
            visExpr,
            (cond) => evaluateVisitPredicate(cond, prev, params),
            resolveVisitValue,
          );
          state.visit.quality_review_status = evaluateCaseExpression(
            revExpr,
            (cond) => evaluateVisitPredicate(cond, prev, params),
            resolveVisitValue,
          );
          const isSmoke =
            prev.visit_id.startsWith("prod-media-smoke-") ||
            String(prev.source_payload?.source ?? "") === "prod_media_smoke";
          if (isSmoke) {
            if (!state.visit.quality_gate_reasons.includes("production_smoke_record")) {
              state.visit.quality_gate_reasons = [
                ...state.visit.quality_gate_reasons,
                "production_smoke_record",
              ];
            }
          } else {
            state.visit.quality_gate_reasons = state.visit.quality_gate_reasons.filter(
              (reason) => reason !== "missing_photo",
            );
          }
        }
        return { rows: [] };
      }
      if (normalized.startsWith("update observation_quality_reviews")) {
        const reviewStatusExpr = extractAssignmentExpression(sql, "review_status");
        const publicVisExpr = extractAssignmentExpression(sql, "public_visibility");
        const reviewedAtExpr = extractAssignmentExpression(sql, "reviewed_at");
        for (const review of state.qualityReviews) {
          if (
            review.visit_id !== params[0] ||
            review.reason_code !== "native_no_photo" ||
            review.review_status !== "needs_review"
          ) {
            continue;
          }
          const prevReview = { ...review };
          const evalReviewCondition = (cond: string): boolean => {
            const pred = extractExistsVisitPredicate(cond);
            return evaluateVisitPredicate(pred, state.visit, params);
          };
          const evalReviewValue = (val: string): string | null => {
            const lit = /^'([^']*)'$/.exec(val);
            if (lit) return lit[1] ?? "";
            if (/^review_status$/i.test(val)) return prevReview.review_status;
            if (/^public_visibility$/i.test(val)) return prevReview.public_visibility;
            if (/^reviewed_at$/i.test(val)) return prevReview.reviewed_at;
            if (/^coalesce\(\s*reviewed_at\s*,\s*now\(\)\s*\)$/i.test(val)) {
              return prevReview.reviewed_at ?? "2026-12-07T00:00:00.000Z";
            }
            throw new Error(`Unsupported observation_quality_reviews value expression: ${val}`);
          };
          review.review_status =
            evaluateCaseExpression(reviewStatusExpr, evalReviewCondition, evalReviewValue) ??
            review.review_status;
          review.public_visibility = evaluateCaseExpression(
            publicVisExpr,
            evalReviewCondition,
            evalReviewValue,
          );
          review.reviewed_at = evaluateCaseExpression(
            reviewedAtExpr,
            evalReviewCondition,
            evalReviewValue,
          );
        }
        return { rows: [] };
      }
      throw new Error(`Unexpected SQL query in test harness: ${sql}`);
    },
    release() {},
  };

  const connectMock = mock.method(
    Pool.prototype,
    "connect",
    (async () => fakeClient) as unknown as typeof Pool.prototype.connect,
  );
  try {
    const pngBuffer = await sharp({
      create: {
        width: 2,
        height: 2,
        channels: 3,
        background: { r: 64, g: 128, b: 64 },
      },
    })
      .png()
      .toBuffer();

    return await uploadObservationPhoto({
      observationId: state.visit.visit_id,
      filename: "sample.png",
      mimeType: "image/png",
      base64Data: pngBuffer.toString("base64"),
    });
  } finally {
    connectMock.mock.restore();
    if (prevEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevEnv.DATABASE_URL;
    if (prevEnv.LEGACY_DATA_ROOT === undefined) delete process.env.LEGACY_DATA_ROOT;
    else process.env.LEGACY_DATA_ROOT = prevEnv.LEGACY_DATA_ROOT;
    if (prevEnv.LEGACY_PUBLIC_ROOT === undefined) delete process.env.LEGACY_PUBLIC_ROOT;
    else process.env.LEGACY_PUBLIC_ROOT = prevEnv.LEGACY_PUBLIC_ROOT;
    if (prevEnv.COMPATIBILITY_WRITE_ENABLED === undefined) delete process.env.COMPATIBILITY_WRITE_ENABLED;
    else process.env.COMPATIBILITY_WRITE_ENABLED = prevEnv.COMPATIBILITY_WRITE_ENABLED;
    await rm(tmpRoot, { recursive: true, force: true });
  }
}

test("photo upload preserves hidden visibility and quality review status on an owner-hidden visit", async () => {
  const state = {
    visit: {
      visit_id: "visit-hidden-1",
      occurrence_id: "occ:visit-hidden-1:0",
      public_visibility: "hidden",
      quality_review_status: "rejected",
      quality_gate_reasons: ["missing_photo", "missing_location"],
      source_payload: {
        owner_hidden_at: "2026-10-01T00:00:00.000Z",
      },
    },
    qualityReviews: [
      {
        visit_id: "visit-hidden-1",
        reason_code: "native_no_photo",
        review_status: "needs_review",
        public_visibility: "review",
        reviewed_at: null,
      },
    ],
  };

  const result = await runUploadAgainstInMemoryVisit(state);

  assert.equal(result.visitId, "visit-hidden-1");
  assert.equal(result.occurrenceId, "occ:visit-hidden-1:0");
  assert.equal(state.visit.public_visibility, "hidden");
  assert.equal(state.visit.quality_review_status, "rejected");
  assert.deepEqual(state.visit.quality_gate_reasons, ["missing_location"]);
  assert.equal(state.qualityReviews[0]?.review_status, "needs_review");
  assert.equal(state.qualityReviews[0]?.public_visibility, "review");
  assert.equal(state.qualityReviews[0]?.reviewed_at, null);
});

test("photo upload still publishes non-hidden visits and archives non-hidden smoke visits", async () => {
  const regularState = {
    visit: {
      visit_id: "visit-review-1",
      occurrence_id: "occ:visit-review-1:0",
      public_visibility: "review",
      quality_review_status: "needs_review",
      quality_gate_reasons: ["missing_photo"],
      source_payload: {},
    },
    qualityReviews: [
      {
        visit_id: "visit-review-1",
        reason_code: "native_no_photo",
        review_status: "needs_review",
        public_visibility: "review",
        reviewed_at: null,
      },
    ],
  };

  await runUploadAgainstInMemoryVisit(regularState);

  assert.equal(regularState.visit.public_visibility, "public");
  assert.equal(regularState.visit.quality_review_status, "accepted");
  assert.deepEqual(regularState.visit.quality_gate_reasons, []);
  assert.equal(regularState.qualityReviews[0]?.review_status, "accepted");
  assert.equal(regularState.qualityReviews[0]?.public_visibility, "public");
  assert.ok(regularState.qualityReviews[0]?.reviewed_at);

  const smokeState = {
    visit: {
      visit_id: "prod-media-smoke-1",
      occurrence_id: "occ:prod-media-smoke-1:0",
      public_visibility: "review",
      quality_review_status: "needs_review",
      quality_gate_reasons: ["missing_photo"],
      source_payload: { source: "prod_media_smoke" },
    },
    qualityReviews: [
      {
        visit_id: "prod-media-smoke-1",
        reason_code: "native_no_photo",
        review_status: "needs_review",
        public_visibility: "review",
        reviewed_at: null,
      },
    ],
  };

  await runUploadAgainstInMemoryVisit(smokeState);

  assert.equal(smokeState.visit.public_visibility, "hidden");
  assert.equal(smokeState.visit.quality_review_status, "archived");
  assert.deepEqual(smokeState.visit.quality_gate_reasons, ["missing_photo", "production_smoke_record"]);
  assert.equal(smokeState.qualityReviews[0]?.review_status, "archived");
  assert.equal(smokeState.qualityReviews[0]?.public_visibility, "hidden");
  assert.ok(smokeState.qualityReviews[0]?.reviewed_at);
});
