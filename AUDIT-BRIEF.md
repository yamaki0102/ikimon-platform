あなたはコード監査者です。以下の新規モジュール（Cloudflare Workers + D1）を監査し、問題点を重大度つきで列挙してください。日本語で答えてください。

契約（仕様）:
- POST /api/v1/observations/<id>/photo-declarations、body {client_photo_sha256s: [64桁小文字hex,...]}、REPLACE意味論（毎回その記録の完全な申告セットで置き換え）
- 本人（記録の所有者）のみ。それ以外・記録なし・未ログインは 404（存在を漏らさない）
- 同一オリジン必須、最大100件、形式不正は 400
- 応答 {ok, observationId, declared: 件数}
- 保存は専用テーブル observation_photo_declarations（observation_id 主キー、upsert）
- 検出関数 loadPhotoArrival: 申告は専用テーブル優先、無ければ observation_write_idempotency.source_payload（visit_id = observation_id で引く）の client_photo_sha256s。到着 = asset_ledger の sha256。missing = 申告 − 到着

必須の確認項目:
1. 実効経路の追跡: ルート登録（index.ts の dispatch で POST + パターン一致のときだけこのハンドラに届く。兄弟の upload 経路より後に置かれている)→ ハンドラ → セッション確認 → 所有者確認 → 書き込み、の順序と到達可能性。途中で別経路に吸われる・認可前に書き込みが起きる等の問題がないか。
2. 敵対確認: 他人の記録への申告、上書き合戦（所有者が変わった直後）、空配列での申告消去の可否と是非、重複・大文字hex・65桁等の境界、JSONでないbody、100件超、observation_id の URL デコード経由の注入、asset_ledger に sha256 が NULL の行がある場合の missing 計算、idempotency フォールバックが他人の記録を引く可能性。
3. 契約との不一致、レース（同時2リクエストの REPLACE）、時刻・型の不整合。

対象コード（photoDeclarations.ts 全文）:
import type { Env } from "./core/env";
import { assertSameOriginRequest, json } from "./core/http";
import { readCompatibleSession } from "./core/shared";

const PHOTO_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const MAX_DECLARED_PHOTOS = 100;
const NO_STORE = { "cache-control": "no-store" };

export type PhotoArrival = {
  declared: string[];
  arrived: string[];
  missing: string[];
};

function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || value === "" || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function handlePhotoDeclarationsRequest(
  request: Request,
  env: Env,
  observationId: string
): Promise<Response> {
  const sameOriginError = assertSameOriginRequest(request);
  if (sameOriginError) return sameOriginError;
  const session = await readCompatibleSession(request, env).catch(() => null);
  if (!session?.userId || session.banned) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  }
  const observation = await env.OBS_DB.prepare(
    "SELECT owner_user_id FROM observations WHERE observation_id = ? LIMIT 1"
  ).bind(observationId).first<{ owner_user_id: string }>();
  if (!observation || observation.owner_user_id !== session.userId) {
    return json({ ok: false, error: "not_found" }, 404, NO_STORE);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400, NO_STORE);
  }
  const rawDeclared = asRecord(body)?.client_photo_sha256s;
  if (!Array.isArray(rawDeclared) || rawDeclared.length > MAX_DECLARED_PHOTOS) {
    return json({ ok: false, error: "invalid_client_photo_sha256s" }, 400, NO_STORE);
  }
  const declared: string[] = [];
  const seen = new Set<string>();
  for (const value of rawDeclared) {
    if (typeof value !== "string" || !PHOTO_SHA256_PATTERN.test(value)) {
      return json({ ok: false, error: "invalid_client_photo_sha256s" }, 400, NO_STORE);
    }
    if (seen.has(value)) continue;
    seen.add(value);
    declared.push(value);
  }
  await env.OBS_DB.prepare(
    `INSERT INTO observation_photo_declarations (observation_id, owner_user_id, sha256s_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(observation_id) DO UPDATE SET
       owner_user_id = excluded.owner_user_id,
       sha256s_json = excluded.sha256s_json,
       updated_at = excluded.updated_at`
  ).bind(observationId, session.userId, JSON.stringify(declared), new Date().toISOString()).run();
  return json({ ok: true, observationId, declared: declared.length }, 200, NO_STORE);
}

export async function loadPhotoArrival(env: Env, observationId: string): Promise<PhotoArrival> {
  const declaration = await env.OBS_DB.prepare(
    "SELECT sha256s_json FROM observation_photo_declarations WHERE observation_id = ? LIMIT 1"
  ).bind(observationId).first<{ sha256s_json: string | null }>();
  let declared: string[];
  if (declaration) {
    declared = uniqueStrings(parseJson(declaration.sha256s_json));
  } else {
    const idempotency = await env.OBS_DB.prepare(
      "SELECT source_payload FROM observation_write_idempotency WHERE visit_id = ? LIMIT 1"
    ).bind(observationId).first<{ source_payload: string | null }>().catch(() => null);
    const sourcePayload = asRecord(parseJson(idempotency?.source_payload));
    declared = uniqueStrings(sourcePayload?.client_photo_sha256s);
  }
  const arrivedRows = await env.OBS_DB.prepare(
    "SELECT DISTINCT sha256 FROM asset_ledger WHERE observation_id = ? AND sha256 IS NOT NULL"
  ).bind(observationId).all<{ sha256: string | null }>();
  const arrived = uniqueStrings((arrivedRows.results ?? []).map((row) => row.sha256)).sort();
  const arrivedSet = new Set(arrived);
  const missing = declared.filter((sha256) => !arrivedSet.has(sha256));
  return { declared, arrived, missing };
}
