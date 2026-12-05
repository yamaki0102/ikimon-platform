import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SESSION_COOKIE_NAME } from "./core/shared";
import { worker } from "./index";

const SECRET = "contact-secret";
const ORIGIN = "https://ikimon.life";
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const MIGRATIONS = [
  "0006_contact_profile_remember_runtime.sql",
  "0032_contact_submission_attachments.sql",
  "0033_contact_submission_withdrawal.sql",
];

type Env = Parameters<typeof worker.fetch>[1];

function wrapD1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T>() {
          return (db.prepare(sql).get(...(binds as never[])) ?? null) as T | null;
        },
        async run() {
          return { meta: { changes: Number(db.prepare(sql).run(...(binds as never[])).changes) } };
        },
      };
      return stmt;
    },
  };
}

function createEnv() {
  const core = new DatabaseSync(":memory:");
  for (const filename of MIGRATIONS) {
    core.exec(readFileSync(new URL(`../migrations/core/${filename}`, import.meta.url), "utf8"));
  }
  core.exec(`CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, display_name TEXT NOT NULL, role_name TEXT NOT NULL,
    rank_label TEXT, banned INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, last_used_at TEXT
  )`);
  for (const userId of ["user-1", "user-2"]) {
    core.prepare(
      "INSERT INTO auth_sessions (token_hash, user_id, display_name, role_name, expires_at) VALUES (?, ?, ?, 'Observer', '2099-01-01T00:00:00.000Z')"
    ).run(createHash("sha256").update(`session-${userId}`).digest("hex"), userId, userId);
  }
  const objects = new Set<string>();
  const faults: { failDelete: boolean; afterPut?: () => Promise<void> } = { failDelete: false };
  const env = {
    ENVIRONMENT: "production",
    CONTACT_FORM_SECRET: SECRET,
    CORE_DB: wrapD1(core),
    OBS_DB: wrapD1(new DatabaseSync(":memory:")),
    ASSET_BUCKET: {
      async put(key: string) {
        objects.add(key);
        await faults.afterPut?.();
      },
      async delete(key: string) {
        if (faults.failDelete) throw new Error("r2_unavailable");
        objects.delete(key);
      },
    },
  } as unknown as Env;
  return { core, env, objects, faults };
}

let nonceCounter = 0;
function freshProof(): string {
  nonceCounter += 1;
  const issuedAt = Date.now() - 3000;
  const nonce = `withdrawnonce${nonceCounter}`;
  const signature = createHmac("sha256", SECRET).update(`v1.${issuedAt}.${nonce}`).digest("base64url");
  return `v1.${issuedAt}.${nonce}.${signature}`;
}

const cookieFor = (userId: string) => `${SESSION_COOKIE_NAME}=session-${userId}`;

function submitRequest(input: { cookie?: string; ip?: string; email?: string } = {}): Request {
  return new Request(`${ORIGIN}/api/v1/contact/submit`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": input.ip ?? "203.0.113.30",
      ...(input.cookie ? { cookie: input.cookie } : {}),
    },
    body: JSON.stringify({
      category: "bug",
      name: "取り下げ太郎",
      email: input.email ?? "Sender@example.test",
      organization: "取り下げ組織",
      message: "地図が表示されません",
      sourceUrl: "/ja/map",
      contactProof: freshProof(),
    }),
  });
}

async function submit(env: Env, input: Parameters<typeof submitRequest>[0] = {}) {
  const res = await worker.fetch(submitRequest(input), env);
  const payload = await res.json() as { submissionId: string; withdrawToken: string };
  assert.equal(res.status, 200, JSON.stringify(payload));
  assert.ok(payload.withdrawToken);
  return payload;
}

function attachRequest(submissionId: string): Request {
  const form = new FormData();
  form.set("contactProof", freshProof());
  form.set("photo", new File([PNG_BYTES], "photo.png", { type: "image/png" }));
  return new Request(`${ORIGIN}/api/v1/contact/submissions/${submissionId}/attachment`, { method: "POST", body: form });
}

function withdrawRequest(submissionId: string, input: { token?: string; cookie?: string; origin?: string } = {}): Request {
  return new Request(`${ORIGIN}/api/v1/contact/submissions/${submissionId}/withdraw`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(input.cookie ? { cookie: input.cookie } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
    },
    body: JSON.stringify(input.token ? { withdrawToken: input.token } : {}),
  });
}

const row = (core: DatabaseSync, submissionId: string) =>
  core.prepare("SELECT * FROM contact_submissions WHERE submission_id = ?").get(submissionId) as Record<string, unknown>;
const attachmentCount = (core: DatabaseSync) =>
  (core.prepare("SELECT COUNT(*) AS count FROM contact_submission_attachments").get() as { count: number }).count;
const openCount = (core: DatabaseSync) =>
  (core.prepare("SELECT COUNT(*) AS count FROM contact_submissions WHERE withdrawn_at IS NULL").get() as { count: number }).count;

test("a guest withdraws with the receipt token and neither the content nor the photo stays readable", async () => {
  const { core, env, objects } = createEnv();
  const { submissionId, withdrawToken } = await submit(env);
  const kept = await submit(env, { email: "kept@example.test" });
  assert.equal((await worker.fetch(attachRequest(submissionId), env)).status, 201);
  assert.equal(objects.size, 1);
  core.prepare("UPDATE contact_submissions SET user_agent = 'generic-agent' WHERE submission_id = ?").run(submissionId);
  const keptBefore = row(core, kept.submissionId);

  const res = await worker.fetch(withdrawRequest(submissionId, { token: withdrawToken }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, submissionId, state: "withdrawn" });

  const after = row(core, submissionId);
  assert.ok(after.withdrawn_at);
  assert.equal(after.message, "");
  for (const column of ["name", "organization", "source_url", "user_agent", "send_error"]) {
    assert.equal(after[column], null, column);
  }
  assert.match(String(after.email), /^withdrawn:[0-9a-f]{64}$/);
  assert.equal(openCount(core), 1);
  assert.equal(attachmentCount(core), 0);
  assert.equal(objects.size, 0);
  assert.deepEqual(row(core, kept.submissionId), keptBefore);
});

test("a signed-in sender withdraws their own submission with the session alone", async () => {
  const { core, env } = createEnv();
  const { submissionId } = await submit(env, { cookie: cookieFor("user-1") });

  const res = await worker.fetch(withdrawRequest(submissionId, { cookie: cookieFor("user-1"), origin: ORIGIN }), env);
  assert.equal(res.status, 200);
  assert.equal(row(core, submissionId).message, "");
});

test("nobody else can withdraw, and the refusal looks exactly like a missing submission", async () => {
  const { core, env, objects } = createEnv();
  const guest = await submit(env);
  const member = await submit(env, { cookie: cookieFor("user-1") });
  const other = await submit(env);
  assert.equal((await worker.fetch(attachRequest(guest.submissionId), env)).status, 201);
  const before = [row(core, guest.submissionId), row(core, member.submissionId)];
  const missing = "contact-00000000-0000-4000-8000-000000000000";

  const attempts = [
    withdrawRequest(guest.submissionId),
    withdrawRequest(guest.submissionId, { token: "wrong" }),
    withdrawRequest(guest.submissionId, { token: other.withdrawToken }),
    withdrawRequest(guest.submissionId, { cookie: cookieFor("user-2") }),
    withdrawRequest(member.submissionId),
    withdrawRequest(member.submissionId, { cookie: cookieFor("user-2") }),
    withdrawRequest(missing, { token: guest.withdrawToken }),
    withdrawRequest(missing, { cookie: cookieFor("user-1") }),
    withdrawRequest("not-a-submission", { token: guest.withdrawToken }),
  ];
  for (const attempt of attempts) {
    const res = await worker.fetch(attempt, env);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { ok: false, error: "not_found" });
  }
  assert.deepEqual([row(core, guest.submissionId), row(core, member.submissionId)], before);
  assert.equal(attachmentCount(core), 1);
  assert.equal(objects.size, 1);
});

test("cross-origin and non-POST withdrawal requests are refused", async () => {
  const { core, env } = createEnv();
  const { submissionId } = await submit(env, { cookie: cookieFor("user-1") });

  const cross = await worker.fetch(withdrawRequest(submissionId, { cookie: cookieFor("user-1"), origin: "https://other.example" }), env);
  assert.equal(cross.status, 403);
  const get = await worker.fetch(new Request(`${ORIGIN}/api/v1/contact/submissions/${submissionId}/withdraw`), env);
  assert.equal(get.status, 405);
  assert.equal(row(core, submissionId).withdrawn_at, null);
});

test("a withdrawn submission accepts no photo, including one already being uploaded", async () => {
  const { core, env, objects, faults } = createEnv();
  const early = await submit(env);
  assert.equal((await worker.fetch(withdrawRequest(early.submissionId, { token: early.withdrawToken }), env)).status, 200);
  assert.equal((await worker.fetch(attachRequest(early.submissionId), env)).status, 404);

  const racing = await submit(env);
  faults.afterPut = async () => {
    faults.afterPut = undefined;
    assert.equal((await worker.fetch(withdrawRequest(racing.submissionId, { token: racing.withdrawToken }), env)).status, 200);
  };
  assert.equal((await worker.fetch(attachRequest(racing.submissionId), env)).status, 404);
  assert.equal(attachmentCount(core), 0);
  assert.equal(objects.size, 0);
});

test("a failed photo deletion keeps the content withdrawn and a retry finishes the removal", async () => {
  const { core, env, objects, faults } = createEnv();
  const { submissionId, withdrawToken } = await submit(env);
  assert.equal((await worker.fetch(attachRequest(submissionId), env)).status, 201);

  faults.failDelete = true;
  const failed = await worker.fetch(withdrawRequest(submissionId, { token: withdrawToken }), env);
  assert.equal(failed.status, 503);
  assert.equal((await failed.json() as { error: string }).error, "attachment_delete_pending");
  const withdrawn = row(core, submissionId);
  assert.equal(withdrawn.message, "");
  assert.equal(attachmentCount(core), 1);

  faults.failDelete = false;
  assert.equal((await worker.fetch(withdrawRequest(submissionId, { token: withdrawToken }), env)).status, 200);
  assert.equal(attachmentCount(core), 0);
  assert.equal(objects.size, 0);
  assert.deepEqual(row(core, submissionId), withdrawn);
});

test("withdrawing does not reset the submit rate limit for the address", async () => {
  const { env } = createEnv();
  for (let i = 0; i < 5; i += 1) {
    const sent = await submit(env, { ip: `203.0.113.${100 + i}`, email: "repeat@example.test" });
    if (i < 3) {
      assert.equal((await worker.fetch(withdrawRequest(sent.submissionId, { token: sent.withdrawToken }), env)).status, 200);
    }
  }
  assert.equal((await worker.fetch(submitRequest({ ip: "203.0.113.200", email: "repeat@example.test" }), env)).status, 429);
});
