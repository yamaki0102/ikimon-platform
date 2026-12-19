import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerMarketingRoutes } from "../../src/routes/marketing";

async function get(path: string): Promise<{ statusCode: number; body: string }> {
  const app = Fastify();
  try {
    await registerMarketingRoutes(app);
    const response = await app.inject({ method: "GET", url: path });
    return { statusCode: response.statusCode, body: response.body };
  } finally {
    await app.close();
  }
}

test("about page applies the unified legal and license wording at the production source", async () => {
  const response = await get("/about?lang=ja");
  assert.equal(response.statusCode, 200);
  const html = response.body;
  assert.match(html, /ZUKANについて・利用の決まり/);
  assert.match(html, /ZUKANは、みんなでつくる地域の図鑑です。/);
  assert.match(html, /記録と写真のライセンス/);
  assert.match(html, /記録のデータは CC0 1\.0/);
  assert.match(html, /写真は CC BY 4\.0/);
  assert.match(html, /フィールドネーム/);
  assert.match(html, /「自分だけ」の記録は公開されません。/);
  assert.match(html, /①目的がその範囲にあるか、②対象の生きものや場所への影響、③記録した本人の意向/);
  assert.match(html, /IKIMON株式会社（静岡県浜松市中央区若林町2584-6）/);
  assert.match(html, /href="\/ja\/terms"[^>]*>利用規約</);
  assert.match(html, /href="\/ja\/privacy"[^>]*>プライバシーの考え方</);
  assert.match(html, /href="\/ja\/contact"[^>]*>報告・リクエスト</);
  assert.match(html, /このページは2026年12月19日に改めました。/);
});

test("contact page renders the report/request form with labels, error wiring and typed submit button", async () => {
  const response = await get("/contact?lang=ja");
  assert.equal(response.statusCode, 200);
  const html = response.body;
  assert.match(html, /報告・リクエスト/);
  assert.match(html, /用件を選んでください。内容はIKIMON株式会社が確認します。/);
  for (const topic of ["species", "rights", "other"]) {
    assert.match(html, new RegExp(`data-topic="${topic}"`), topic);
  }
  assert.match(html, /外来種を見つけた/);
  assert.match(html, /権利や安全について（写真の削除など）/);
  assert.match(html, /その他の問い合わせ/);
  assert.match(html, /<label for="rp-email">返信先のメールアドレス（必須）<\/label>/);
  assert.match(html, /<label for="rp-body">内容（必須）<\/label>/);
  assert.match(html, /id="rp-email"[^>]*aria-describedby="rp-email-hint rp-email-error"/);
  assert.match(html, /id="rp-body"[^>]*aria-describedby="rp-guide rp-body-error"/);
  assert.match(html, /id="rp-email-error"[^>]*role="alert"/);
  assert.match(html, /id="rp-body-error"[^>]*role="alert"/);
  assert.match(html, /<button type="submit"[^>]*>送る<\/button>/);
  assert.match(html, /rp-choice/);
  assert.match(html, /見つけた場所と様子を書いてください/);
  assert.match(html, /aria-invalid/);
  assert.match(html, /受け付けました/);
  assert.match(html, /送れませんでした/);
  assert.match(html, /入力に戻る/);
  assert.match(html, /\/api\/v1\/contact\/submit/);
  assert.match(html, /\/api\/v1\/contact\/proof/);
  assert.doesNotMatch(html, /value="yamaki@"/);
  assert.doesNotMatch(html, /カテゴリ/);
});
