import assert from "node:assert/strict";
import test from "node:test";
import worker from "./index";
import {
  buildObservationDetailEvidence,
  handleGetObservationEvidence,
  renderObservationDetailEvidenceHtml,
} from "./zukanObservationDetailEvidence";

test("renderObservationDetailEvidenceHtml renders D1/D2 viewer badge and D6 verified evidence", () => {
  const ownHtml = renderObservationDetailEvidenceHtml(
    buildObservationDetailEvidence({
      observationId: "obs_1",
      isOwner: true,
      observedAt: "2026-11-25T10:00:00Z",
      placeId: "place_1",
      locationPrecision: "public_place",
      expertConfirmed: true,
    }),
    "ja"
  );
  assert.match(ownHtml, /data-detail-evidence="d1-d2-d6"/);
  assert.match(ownHtml, /自分の記録/);
  assert.match(ownHtml, /確認済み/);
  assert.match(ownHtml, /登録された場所/);

  const otherHtml = renderObservationDetailEvidenceHtml(
    buildObservationDetailEvidence({
      observationId: "obs_2",
      isOwner: false,
      observedAt: "2026-11-25T10:00:00Z",
      placeId: null,
      locationPrecision: "grid",
      expertConfirmed: false,
    }),
    "ja"
  );
  assert.match(otherHtml, /みんなの記録/);
  assert.match(otherHtml, /確認待ち/);
});

test("GET /api/v1/observations/:id/evidence enforces 401/403 on private records and 200 on public records", async () => {
  const privateObsDb = {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes("FROM observations")) {
                return {
                  observation_id: "obs_priv",
                  user_id: "owner_1",
                  visibility: "private",
                  observed_at: "2026-11-25T10:00:00Z",
                  location_precision: "grid",
                  place_id: null,
                };
              }
              if (sql.includes("FROM observation_specialist_reviews")) {
                return null;
              }
              return { cnt: 1 };
            },
          };
        },
      };
    },
  };

  const unauthPrivate = await handleGetObservationEvidence(
    "obs_priv",
    null,
    privateObsDb as any
  );
  assert.equal(unauthPrivate.status, 401);

  const otherUserPrivate = await handleGetObservationEvidence(
    "obs_priv",
    { userId: "other_user", banned: false } as any,
    privateObsDb as any
  );
  assert.equal(otherUserPrivate.status, 403);

  const ownerPrivate = await handleGetObservationEvidence(
    "obs_priv",
    { userId: "owner_1", banned: false } as any,
    privateObsDb as any
  );
  assert.equal(ownerPrivate.status, 200);
  const ownerBody = (await ownerPrivate.json()) as {
    ok: boolean;
    evidence: { isOwner: boolean; verificationState: string };
  };
  assert.equal(ownerBody.ok, true);
  assert.equal(ownerBody.evidence.isOwner, true);
  assert.equal(ownerBody.evidence.verificationState, "pending");

  const unauthWorker = await worker.fetch(
    new Request("https://shadow.test/api/v1/observations/nonexistent_obs/evidence"),
    {
      OBS_DB: {
        prepare() {
          return {
            bind() {
              return {
                async first() {
                  return null;
                },
              };
            },
          };
        },
      },
    } as any
  );
  assert.equal(unauthWorker.status, 404);
});

function publicObsDb(specialistReviewRow: Record<string, unknown> | null) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  return {
    calls,
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          calls.push({ sql, values });
          return {
            async first() {
              if (sql.includes("FROM observations")) {
                return {
                  observation_id: "obs_pub",
                  user_id: "owner_1",
                  visibility: "public",
                  observed_at: "2026-11-25T10:00:00Z",
                  location_precision: "grid",
                  place_id: null,
                };
              }
              if (sql.includes("FROM observation_specialist_reviews")) {
                return specialistReviewRow;
              }
              return null;
            },
          };
        },
      };
    },
  };
}

test("GET /api/v1/observations/:id/evidence marks verified when an approve specialist review exists", async () => {
  const db = publicObsDb({ review_id: "review_1" });

  const res = await handleGetObservationEvidence(
    "obs_pub",
    { userId: "viewer", banned: false } as any,
    db as any
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    evidence: { verificationState: string };
  };
  assert.equal(body.evidence.verificationState, "verified");

  const reviewCall = db.calls.find((call) => call.sql.includes("FROM observation_specialist_reviews"));
  assert.ok(reviewCall);
  assert.match(reviewCall.sql, /decision = 'approve'/);
  assert.match(reviewCall.sql, /LIMIT 1/);
  assert.deepEqual(reviewCall.values, ["obs_pub"]);
});

test("GET /api/v1/observations/:id/evidence stays pending when no approve specialist review exists", async () => {
  const db = publicObsDb(null);

  const res = await handleGetObservationEvidence(
    "obs_pub",
    { userId: "viewer", banned: false } as any,
    db as any
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    evidence: { verificationState: string };
  };
  assert.equal(body.evidence.verificationState, "pending");
});
