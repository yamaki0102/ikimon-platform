import type { Env } from "./core/env";
import { json, normalizeOptionalText, sanitizeFileName } from "./core/http";
import { OBSERVATION_PHOTO_MAX_BYTES } from "./observationPhotoLimits";

const ATTACHMENT_PATH = /^\/api\/v1\/contact\/submissions\/([^/]+)\/attachment$/;
export const CONTACT_SUBMISSION_ID_PATTERN =/^contact-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NO_STORE = { "cache-control": "no-store" };

export const CONTACT_ATTACHMENT_R2_PREFIX = "contact-attachments/";

const ATTACHMENT_EXTENSION: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
};

export interface ContactAttachmentDeps<Proof> {
  verifyProof(proof: string): Promise<Proof | null>;
  consumeProof(proof: Proof, ipHash: string | null): Promise<boolean>;
  ipHash(request: Request): Promise<string | null>;
  isRateLimited(input: { ipHash: string | null; email: string | null; userId: string | null }): Promise<boolean>;
  sessionUserId(request: Request): Promise<string | null>;
  validatePhoto(bytes: Uint8Array, declaredMime: string, filename: string | null): string | null;
}

export function matchContactAttachmentPath(pathname: string): string | null {
  const match = pathname.match(ATTACHMENT_PATH);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

export async function handleContactAttachmentApi<Proof>(
  request: Request,
  url: URL,
  env: Env,
  deps: ContactAttachmentDeps<Proof>
): Promise<Response | null> {
  const submissionId = matchContactAttachmentPath(url.pathname);
  if (submissionId === null) return null;
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  }
  return submitContactAttachment(request, env, submissionId, deps);
}

async function submitContactAttachment<Proof>(
  request: Request,
  env: Env,
  submissionId: string,
  deps: ContactAttachmentDeps<Proof>
): Promise<Response> {
  const form = await request.formData().catch(() => null);
  if (!form) return json({ ok: false, error: "invalid_multipart" }, 400, NO_STORE);

  const proofText = normalizeOptionalText(form.get("contactProof"));
  const verifiedProof = proofText ? await deps.verifyProof(proofText) : null;
  if (!verifiedProof) return json({ ok: false, error: "contact_antispam_failed" }, 400, NO_STORE);

  if (!CONTACT_SUBMISSION_ID_PATTERN.test(submissionId)) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  const submission = await findOpenSubmission(env, submissionId);
  if (!submission) return json({ ok: false, error: "not_found" }, 404, NO_STORE);

  const userId = await deps.sessionUserId(request).catch(() => null);
  const ipHash = await deps.ipHash(request);
  if (await deps.isRateLimited({ ipHash, email: null, userId })) {
    return json({ ok: false, error: "rate_limited" }, 429, { ...NO_STORE, "retry-after": "3600" });
  }

  const file = form.get("photo");
  if (!file || typeof file === "string") return json({ ok: false, error: "photo_required" }, 400, NO_STORE);
  const mimeType = (file.type || "").split(";", 1)[0]!.trim().toLowerCase();
  const filename = normalizeOptionalText(file.name) ? sanitizeFileName(file.name) : null;
  const body = await file.arrayBuffer();
  if (body.byteLength === 0) return json({ ok: false, error: "decoded_image_is_empty" }, 400, NO_STORE);
  if (body.byteLength > OBSERVATION_PHOTO_MAX_BYTES) return json({ ok: false, error: "image_too_large" }, 400, NO_STORE);
  const validationError = deps.validatePhoto(new Uint8Array(body), mimeType, filename);
  if (validationError) return json({ ok: false, error: validationError }, 415, NO_STORE);

  const existing = await env.CORE_DB.prepare(
    "SELECT submission_id FROM contact_submission_attachments WHERE submission_id = ? LIMIT 1"
  ).bind(submissionId).first<{ submission_id: string }>();
  if (existing) return json({ ok: false, error: "attachment_already_exists" }, 409, NO_STORE);

  if (!(await deps.consumeProof(verifiedProof, ipHash))) {
    return json({ ok: false, error: "contact_antispam_failed" }, 400, NO_STORE);
  }

  const attachmentId = `attachment-${crypto.randomUUID()}`;
  const r2Key = `${CONTACT_ATTACHMENT_R2_PREFIX}${submissionId}/${attachmentId}.${ATTACHMENT_EXTENSION[mimeType] ?? "bin"}`;
  const createdAt = new Date().toISOString();
  try {
    await env.ASSET_BUCKET.put(r2Key, body, {
      httpMetadata: { contentType: mimeType, cacheControl: "private, no-store" },
      customMetadata: { visibility: "private", source: "contact_attachment", submissionId },
    });
  } catch {
    return json({ ok: false, error: "attachment_store_unavailable" }, 503, NO_STORE);
  }

  let inserted = false;
  try {
    const result = await env.CORE_DB.prepare(
      `INSERT INTO contact_submission_attachments (submission_id, r2_key, content_type, size_bytes, ip_hash, created_at)
       SELECT ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM contact_submissions WHERE submission_id = ? AND withdrawn_at IS NULL)
       ON CONFLICT(submission_id) DO NOTHING`
    ).bind(submissionId, r2Key, mimeType, body.byteLength, ipHash, createdAt, submissionId).run();
    inserted = changedRows(result) > 0;
  } catch {
    await env.ASSET_BUCKET.delete(r2Key).catch(() => undefined);
    return json({ ok: false, error: "attachment_store_unavailable" }, 503, NO_STORE);
  }
  if (!inserted) {
    await env.ASSET_BUCKET.delete(r2Key).catch(() => undefined);
    if (!(await findOpenSubmission(env, submissionId))) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
    return json({ ok: false, error: "attachment_already_exists" }, 409, NO_STORE);
  }

  return json({
    ok: true,
    submissionId,
    attachmentId,
    state: "received",
    contentType: mimeType,
    sizeBytes: body.byteLength,
  }, 201, NO_STORE);
}

function findOpenSubmission(env: Env, submissionId: string): Promise<{ submission_id: string } | null> {
  return env.CORE_DB.prepare(
    "SELECT submission_id FROM contact_submissions WHERE submission_id = ? AND withdrawn_at IS NULL LIMIT 1"
  ).bind(submissionId).first<{ submission_id: string }>();
}

function changedRows(result: unknown): number {
  const meta = (result as { meta?: { changes?: unknown } } | null)?.meta;
  return typeof meta?.changes === "number" ? meta.changes : 0;
}
