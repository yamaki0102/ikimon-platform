import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { worker } from "./index";
import { OBSERVATION_PHOTO_MAX_BYTES } from "./observationPhotoLimits";

const SECRET = "contact-secret";
const ORIGIN = "https://ikimon.life";
const IP = "203.0.113.20";
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

type WrappedStmt = {
  bind(...values: unknown[]): WrappedStmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};

function wrapD1(db: DatabaseSync, failOn?: RegExp) {
  return {
    prepare(sql: string): WrappedStmt {
      let binds: unknown[] = [];
      const stmt: WrappedStmt = {
        bind(...values: unknown[]) {
          binds = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          return (db.prepare(sql).get(...(binds as never[])) ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          return { results: db.prepare(sql).all(...(binds as never[])) as T[] };
        },
        async run() {
          if (failOn?.test(sql)) throw new Error("d1_unavailable");
          const res = db.prepare(sql).run(...(binds as never[]));
          return { meta: { changes: Number(res.changes) } };
        },
      };
      return stmt;
    },
    async batch(statements: WrappedStmt[]) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  };
}

function createEnv(options: { failR2Put?: boolean; failAttachmentInsert?: boolean } = {}) {
  const core = new DatabaseSync(":memory:");
  for (const filename of ["0006_contact_profile_remember_runtime.sql", "0032_contact_submission_attachments.sql", "0033_contact_submission_withdrawal.sql"]) {
    core.exec(readFileSync(new URL(`../migrations/core/${filename}`, import.meta.url), "utf8"));
  }
  const objects = new Map<string, { bytes: Uint8Array; contentType: string | undefined }>();
  const deleted: string[] = [];
  const bucket = {
    async put(key: string, value: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) {
      if (options.failR2Put) throw new Error("r2_unavailable");
      objects.set(key, { bytes: new Uint8Array(value), contentType: opts?.httpMetadata?.contentType });
    },
    async get() { return null; },
    async head() { return null; },
    async delete(key: string) { deleted.push(key); objects.delete(key); },
    async list() { return { objects: [] }; },
  };
  const env = {
    ENVIRONMENT: "production",
    V2_PRIVILEGED_WRITE_API_KEY: "write-key",
    CONTACT_FORM_SECRET: SECRET,
    CORE_DB: wrapD1(core, options.failAttachmentInsert ? /INSERT INTO contact_submission_attachments/ : undefined),
    OBS_DB: wrapD1(new DatabaseSync(":memory:")),
    ASSET_BUCKET: bucket,
  } as unknown as Parameters<typeof worker.fetch>[1];
  return { core, env, objects, deleted };
}

let nonceCounter = 0;
function freshProof(): string {
  nonceCounter += 1;
  const issuedAt = Date.now() - 3000;
  const nonce = `attachnonce${nonceCounter}`;
  const signature = createHmac("sha256", SECRET).update(`v1.${issuedAt}.${nonce}`).digest("base64url");
  return `v1.${issuedAt}.${nonce}.${signature}`;
}

async function submitContact(env: Parameters<typeof worker.fetch>[1]): Promise<string> {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/v1/contact/submit`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": IP },
    body: JSON.stringify({ category: "bug", message: "地図が表示されません", contactProof: freshProof() }),
  }), env);
  const payload = await res.json() as { ok: boolean; submissionId: string };
  assert.equal(res.status, 200, JSON.stringify(payload));
  assert.match(payload.submissionId, /^contact-/);
  return payload.submissionId;
}

function attachmentRequest(
  submissionId: string,
  input: { proof?: string | null; bytes?: Uint8Array; type?: string; name?: string; omitPhoto?: boolean } = {}
): Request {
  const form = new FormData();
  if (input.proof !== null) form.set("contactProof", input.proof ?? freshProof());
  if (!input.omitPhoto) {
    form.set("photo", new File([new Uint8Array(input.bytes ?? PNG_BYTES)],input.name ?? "photo.png", { type: input.type ?? "image/png" }));
  }
  return new Request(`${ORIGIN}/api/v1/contact/submissions/${encodeURIComponent(submissionId)}/attachment`, {
    method: "POST",
    headers: { "cf-connecting-ip": IP },
    body: form,
  });
}

function submissionRow(core: DatabaseSync, submissionId: string) {
  return core.prepare("SELECT * FROM contact_submissions WHERE submission_id = ?").get(submissionId);
}

function attachmentRows(core: DatabaseSync) {
  return core.prepare("SELECT * FROM contact_submission_attachments").all() as Array<Record<string, unknown>>;
}

test("a photo attaches to a submitted report and the binding row matches the stored R2 object", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  const before = submissionRow(core, submissionId);

  const res = await worker.fetch(attachmentRequest(submissionId), env);
  const payload = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 201, JSON.stringify(payload));
  assert.equal(payload.ok, true);
  assert.equal(payload.submissionId, submissionId);
  assert.equal(payload.state, "received");
  assert.match(String(payload.attachmentId), /^attachment-/);

  const rows = attachmentRows(core);
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.submission_id, submissionId);
  assert.equal(row.content_type, "image/png");
  assert.equal(row.size_bytes, PNG_BYTES.byteLength);
  assert.equal(typeof row.ip_hash, "string");
  assert.equal(row.r2_key, `contact-attachments/${submissionId}/${String(payload.attachmentId)}.png`);

  assert.deepEqual([...objects.keys()], [row.r2_key]);
  const stored = objects.get(String(row.r2_key))!;
  assert.deepEqual(stored.bytes, PNG_BYTES);
  assert.equal(stored.contentType, "image/png");

  assert.deepEqual(submissionRow(core, submissionId), before);
});

test("a photo of exactly the record photo limit (10MB) is accepted", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  const atLimit = new Uint8Array(OBSERVATION_PHOTO_MAX_BYTES);
  atLimit.set(PNG_BYTES);

  assert.equal(OBSERVATION_PHOTO_MAX_BYTES, 10 * 1024 * 1024);
  const res = await worker.fetch(attachmentRequest(submissionId, { bytes: atLimit }), env);
  assert.equal(res.status, 201);
  const rows = attachmentRows(core);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.size_bytes, OBSERVATION_PHOTO_MAX_BYTES);
  assert.equal(objects.size, 1);
});

test("a second attachment to the same report is refused with 409", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  assert.equal((await worker.fetch(attachmentRequest(submissionId), env)).status, 201);
  const before = submissionRow(core, submissionId);

  const second = await worker.fetch(attachmentRequest(submissionId, { bytes: JPEG_BYTES, type: "image/jpeg", name: "b.jpg" }), env);
  assert.equal(second.status, 409);
  assert.equal((await second.json() as { error: string }).error, "attachment_already_exists");
  assert.equal(attachmentRows(core).length, 1);
  assert.equal(objects.size, 1);
  assert.deepEqual(submissionRow(core, submissionId), before);
});

test("an unknown or malformed submission id answers 404 without revealing anything", async () => {
  const { core, env, objects } = createEnv();
  await submitContact(env);
  for (const id of ["contact-00000000-0000-4000-8000-000000000000", "not-a-submission", "contact-../../etc"]) {
    const res = await worker.fetch(attachmentRequest(id), env);
    assert.equal(res.status, 404, id);
    assert.deepEqual(await res.json(), { ok: false, error: "not_found" });
  }
  assert.equal(attachmentRows(core).length, 0);
  assert.equal(objects.size, 0);
});

test("a missing or invalid proof is refused with the same error as submit", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  const before = submissionRow(core, submissionId);

  const submitBad = await worker.fetch(new Request(`${ORIGIN}/api/v1/contact/submit`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": IP },
    body: JSON.stringify({ category: "bug", message: "hello world", contactProof: "bad" }),
  }), env);
  const submitBadPayload = await submitBad.json();

  for (const proof of [null, "bad", "v1.1.x.y"]) {
    const res = await worker.fetch(attachmentRequest(submissionId, { proof }), env);
    assert.equal(res.status, submitBad.status, String(proof));
    assert.deepEqual(await res.json(), submitBadPayload);
  }

  const reused = freshProof();
  assert.equal((await worker.fetch(attachmentRequest(submissionId, { proof: reused }), env)).status, 201);
  const otherId = await submitContact(env);
  const replay = await worker.fetch(attachmentRequest(otherId, { proof: reused }), env);
  assert.equal(replay.status, submitBad.status);
  assert.deepEqual(await replay.json(), submitBadPayload);

  assert.equal(attachmentRows(core).length, 1);
  assert.equal(objects.size, 1);
  assert.deepEqual(submissionRow(core, submissionId), before);
});

test("unsupported, mismatched, empty and oversized photos are refused like existing uploads and leave no binding", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  const before = submissionRow(core, submissionId);
  const oversized = new Uint8Array(OBSERVATION_PHOTO_MAX_BYTES + 1);
  oversized.set(PNG_BYTES);

  const cases: Array<{ input: Parameters<typeof attachmentRequest>[1]; status: number; error: string }> = [
    { input: { bytes: new TextEncoder().encode("GIF89a-----"), type: "image/gif", name: "a.gif" }, status: 415, error: "unsupported_image_type" },
    { input: { bytes: new TextEncoder().encode("plain text"), type: "text/plain", name: "a.txt" }, status: 415, error: "unsupported_image_type" },
    { input: { bytes: JPEG_BYTES, type: "image/png", name: "a.png" }, status: 415, error: "image_content_type_mismatch" },
    { input: { bytes: PNG_BYTES, type: "image/png", name: "a.jpg" }, status: 415, error: "image_extension_mismatch" },
    { input: { bytes: new Uint8Array(0) }, status: 400, error: "decoded_image_is_empty" },
    { input: { bytes: oversized }, status: 400, error: "image_too_large" },
    { input: { omitPhoto: true }, status: 400, error: "photo_required" },
  ];
  for (const { input, status, error } of cases) {
    const res = await worker.fetch(attachmentRequest(submissionId, input), env);
    assert.equal(res.status, status, error);
    assert.equal((await res.json() as { error: string }).error, error);
  }
  assert.equal(attachmentRows(core).length, 0);
  assert.equal(objects.size, 0);
  assert.deepEqual(submissionRow(core, submissionId), before);
});

test("a storage failure leaves the report intact and no binding behind", async () => {
  const r2Down = createEnv({ failR2Put: true });
  const r2SubmissionId = await submitContact(r2Down.env);
  const r2Before = submissionRow(r2Down.core, r2SubmissionId);
  const r2Res = await worker.fetch(attachmentRequest(r2SubmissionId), r2Down.env);
  assert.equal(r2Res.status, 503);
  assert.equal(attachmentRows(r2Down.core).length, 0);
  assert.deepEqual(submissionRow(r2Down.core, r2SubmissionId), r2Before);

  const d1Down = createEnv({ failAttachmentInsert: true });
  const d1SubmissionId = await submitContact(d1Down.env);
  const d1Before = submissionRow(d1Down.core, d1SubmissionId);
  const d1Res = await worker.fetch(attachmentRequest(d1SubmissionId), d1Down.env);
  assert.equal(d1Res.status, 503);
  assert.equal(attachmentRows(d1Down.core).length, 0);
  assert.equal(d1Down.objects.size, 0);
  assert.equal(d1Down.deleted.length, 1);
  assert.match(d1Down.deleted[0]!, new RegExp(`^contact-attachments/${d1SubmissionId}/`));
  assert.deepEqual(submissionRow(d1Down.core, d1SubmissionId), d1Before);
});

test("the attachment shares the submit rate limit", async () => {
  const { core, env, objects } = createEnv();
  const submissionId = await submitContact(env);
  const insert = core.prepare(
    "INSERT INTO contact_submissions (submission_id, category, message, ip_hash, created_at) VALUES (?, 'bug', 'filler', ?, ?)"
  );
  const ipHash = (core.prepare("SELECT ip_hash FROM contact_submissions WHERE submission_id = ?").get(submissionId) as { ip_hash: string }).ip_hash;
  for (let i = 0; i < 4; i += 1) insert.run(`contact-filler-${i}`, ipHash, new Date().toISOString());

  const res = await worker.fetch(attachmentRequest(submissionId), env);
  assert.equal(res.status, 429);
  assert.equal((await res.json() as { error: string }).error, "rate_limited");
  assert.equal(attachmentRows(core).length, 0);
  assert.equal(objects.size, 0);
});

test("non-POST methods on the attachment path are refused", async () => {
  const { env } = createEnv();
  const res = await worker.fetch(new Request(`${ORIGIN}/api/v1/contact/submissions/contact-x/attachment`), env);
  assert.equal(res.status, 405);
});
