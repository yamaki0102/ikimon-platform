import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import { GUEST_PASS_COOKIE_NAME, findActiveGuestPass, issueGuestPass } from "./guestPosting";
import {
  getClaimedGuestOwnerKeysForUser,
  handleClaimGuestHandoff,
  handleIssueGuestHandoffCode,
  handleRecoverGuestPass,
} from "./guestHandoff";

function sqliteObsDb(sqlite: DatabaseSync): Env["OBS_DB"] {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          return { meta: { changes: Number(sqlite.prepare(query).run(...(values as never[])).changes) } };
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(values as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(values as never[])) as T[] };
        },
      };
      return stmt as unknown as ReturnType<Env["OBS_DB"]["prepare"]>;
    },
  } as unknown as Env["OBS_DB"];
}

async function setupDb(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const rel of [
    "../migrations/observations/0078_guest_posting_core.sql",
    "../migrations/observations/0080_guest_owner_claims.sql",
    "../migrations/observations/0106_guest_posting_spec_diff.sql",
  ]) {
    sqlite.exec(await readFile(new URL(rel, import.meta.url), "utf8"));
  }
  return { sqlite, db: sqliteObsDb(sqlite) };
}

test("guest handoff endpoints return 404 when GUEST_POSTING_ENABLED is off", async (t) => {
  const { db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "false" } as unknown as Env;

  const issueRes = await handleIssueGuestHandoffCode(
    new Request("https://ikimon.life/api/v1/guest/handoff-code", { method: "POST" }),
    env
  );
  assert.equal(issueRes.status, 404);

  const claimRes = await handleClaimGuestHandoff(
    new Request("https://ikimon.life/api/v1/guest/handoff/claim", { method: "POST", body: "{}" }),
    env,
    { userId: "user-1", banned: false }
  );
  assert.equal(claimRes.status, 404);
});

test("guest handoff enforces handoff code, 3 conditions, first-claimer-wins race, pass revocation, and recovery", async (t) => {
  const { sqlite, db } = await setupDb(t);
  const env = { OBS_DB: db, GUEST_POSTING_ENABLED: "true" } as unknown as Env;

  // Unauthenticated claim -> 401
  const unauthClaim = await handleClaimGuestHandoff(
    new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffCode: "ZKN-1234-5678-9ABC" }),
    }),
    env,
    null
  );
  assert.equal(unauthClaim.status, 401);

  const pass = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });

  // Issue handoff code
  const codeRes = await handleIssueGuestHandoffCode(
    new Request("https://ikimon.life/api/v1/guest/handoff-code", {
      method: "POST",
      headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}` },
    }),
    env
  );
  assert.equal(codeRes.status, 201);
  const { code } = await codeRes.json() as { ok: boolean; code: string };
  assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const codeRow = sqlite.prepare("SELECT code_hash FROM guest_handoff_codes WHERE pass_id = ?").get(pass.passId) as { code_hash: string };
  assert.notEqual(codeRow.code_hash, code);

  const recoverRes = await handleRecoverGuestPass(
    new Request("https://ikimon.life/api/v1/guest/handoff/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffCode: code }),
    }),
    env
  );
  assert.equal(recoverRes.status, 200);
  const setCookie = recoverRes.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /zukan_guest_pass=/);
  const recoveredCookie = setCookie.split(";")[0]!;

  const consumedRow = sqlite.prepare(
    "SELECT claimed_by_user_id, claimed_at, consumed_reason FROM guest_handoff_codes WHERE pass_id = ?"
  ).get(pass.passId) as { claimed_by_user_id: string | null; claimed_at: number | null; consumed_reason: string | null };
  assert.equal(consumedRow.claimed_by_user_id, null);
  assert.ok(consumedRow.claimed_at !== null);
  assert.equal(consumedRow.consumed_reason, "recovered");

  const reuseAfterRecover = await handleRecoverGuestPass(
    new Request("https://ikimon.life/api/v1/guest/handoff/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffCode: code }),
    }),
    env
  );
  assert.equal(reuseAfterRecover.status, 409);

  const claimWithRecoveredCode = await handleClaimGuestHandoff(
    new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: recoveredCookie },
      body: JSON.stringify({ handoffCode: code }),
    }),
    env,
    { userId: "user-alice", banned: false }
  );
  assert.equal(claimWithRecoveredCode.status, 409);

  const oldActive = await findActiveGuestPass(
    db,
    new Request("https://ikimon.life/", { headers: { cookie: `${GUEST_PASS_COOKIE_NAME}=${pass.rawToken}` } })
  );
  assert.equal(oldActive, null);

  const codeRes2 = await handleIssueGuestHandoffCode(
    new Request("https://ikimon.life/api/v1/guest/handoff-code", {
      method: "POST",
      headers: { cookie: recoveredCookie },
    }),
    env
  );
  assert.equal(codeRes2.status, 201);
  const { code: claimCode } = await codeRes2.json() as { ok: boolean; code: string };
  assert.match(claimCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const claimWithoutCookie = await handleClaimGuestHandoff(
    new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffCode: claimCode }),
    }),
    env,
    { userId: "user-alice", banned: false }
  );
  assert.equal(claimWithoutCookie.status, 403);

  const otherPass = await issueGuestPass(db, { destination: { kind: "event", id: "evt-1" } });
  const claimWithWrongCookie = await handleClaimGuestHandoff(
    new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${GUEST_PASS_COOKIE_NAME}=${otherPass.rawToken}` },
      body: JSON.stringify({ handoffCode: claimCode }),
    }),
    env,
    { userId: "user-alice", banned: false }
  );
  assert.equal(claimWithWrongCookie.status, 403);

  const [claimA, claimB] = await Promise.all([
    handleClaimGuestHandoff(
      new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: recoveredCookie },
        body: JSON.stringify({ handoffCode: claimCode }),
      }),
      env,
      { userId: "user-alice", banned: false }
    ),
    handleClaimGuestHandoff(
      new Request("https://ikimon.life/api/v1/guest/handoff/claim", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: recoveredCookie },
        body: JSON.stringify({ handoffCode: claimCode }),
      }),
      env,
      { userId: "user-bob", banned: false }
    ),
  ]);
  const statuses = [claimA.status, claimB.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  const winnerId = claimA.status === 200 ? "user-alice" : "user-bob";
  const loserId = claimA.status === 200 ? "user-bob" : "user-alice";

  assert.deepEqual(await getClaimedGuestOwnerKeysForUser(db, winnerId), [`guest:${pass.passId}`]);
  assert.deepEqual(await getClaimedGuestOwnerKeysForUser(db, loserId), []);

  const passRow = sqlite.prepare("SELECT status, revoked_reason FROM guest_passes WHERE pass_id = ?").get(pass.passId) as {
    status: string;
    revoked_reason: string;
  };
  assert.equal(passRow.status, "revoked");
  assert.equal(passRow.revoked_reason, "claimed");

  const recoverAfterClaim = await handleRecoverGuestPass(
    new Request("https://ikimon.life/api/v1/guest/handoff/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffCode: claimCode }),
    }),
    env
  );
  assert.equal(recoverAfterClaim.status, 409);
});
