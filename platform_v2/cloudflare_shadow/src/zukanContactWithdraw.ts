import type { Env } from "./core/env";
import { assertSameOriginRequest, json, normalizeOptionalText } from "./core/http";
import { CONTACT_SUBMISSION_ID_PATTERN } from "./zukanContactAttachment";

const NO_STORE = { "cache-control": "no-store" };

export interface ContactWithdrawDeps {
  verifyWithdrawToken(submissionId: string, token: string): Promise<boolean>;
  withdrawnEmailKey(email: string): Promise<string>;
  sessionUserId(request: Request): Promise<string | null>;
}

interface ContactSubmissionOwnerRow {
  user_id: string | null;
  email: string | null;
  withdrawn_at: string | null;
}

export async function handleContactWithdrawApi(
  request: Request,
  url: URL,
  env: Env,
  deps: ContactWithdrawDeps
): Promise<Response | null> {
  const match = url.pathname.match(/^\/api\/v1\/contact\/submissions\/([^/]+)\/withdraw$/);
  if (!match?.[1]) return null;
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, { ...NO_STORE, allow: "POST" });
  }
  const originError = assertSameOriginRequest(request);
  if (originError) return originError;
  return withdrawContactSubmission(request, env, match[1], deps);
}

async function withdrawContactSubmission(
  request: Request,
  env: Env,
  submissionId: string,
  deps: ContactWithdrawDeps
): Promise<Response> {
  const notFound = () => json({ ok: false, error: "not_found" }, 404, NO_STORE);
  if (!CONTACT_SUBMISSION_ID_PATTERN.test(submissionId)) return notFound();

  const input = await request.json().catch(() => null) as { withdrawToken?: unknown } | null;
  const token = normalizeOptionalText(input?.withdrawToken);
  const submission = await env.CORE_DB.prepare(
    "SELECT user_id, email, withdrawn_at FROM contact_submissions WHERE submission_id = ? LIMIT 1"
  ).bind(submissionId).first<ContactSubmissionOwnerRow>();
  if (!submission) return notFound();

  let authorized = token ? await deps.verifyWithdrawToken(submissionId, token) : false;
  if (!authorized && submission.user_id) {
    authorized = (await deps.sessionUserId(request).catch(() => null)) === submission.user_id;
  }
  if (!authorized) return notFound();

  if (!submission.withdrawn_at) {
    const emailKey = submission.email ? await deps.withdrawnEmailKey(submission.email) : null;
    await env.CORE_DB.prepare(
      `UPDATE contact_submissions
          SET name = NULL, email = ?, organization = NULL, message = '', source_url = NULL,
              user_agent = NULL, send_error = NULL, withdrawn_at = ?
        WHERE submission_id = ? AND withdrawn_at IS NULL`
    ).bind(emailKey, new Date().toISOString(), submissionId).run();
  }

  const attachment = await env.CORE_DB.prepare(
    "SELECT r2_key FROM contact_submission_attachments WHERE submission_id = ? LIMIT 1"
  ).bind(submissionId).first<{ r2_key: string }>();
  if (attachment) {
    try {
      await env.ASSET_BUCKET.delete(attachment.r2_key);
    } catch {
      return json({ ok: false, error: "attachment_delete_pending", submissionId, state: "withdrawn" }, 503, NO_STORE);
    }
    await env.CORE_DB.prepare(
      "DELETE FROM contact_submission_attachments WHERE submission_id = ?"
    ).bind(submissionId).run();
  }

  return json({ ok: true, submissionId, state: "withdrawn" }, 200, NO_STORE);
}
