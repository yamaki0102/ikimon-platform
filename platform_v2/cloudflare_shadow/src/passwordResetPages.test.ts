import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "./core/env";
import worker from "./index";

const requestPath = "/auth/password-reset-request";
const resetPath = "/auth/password-reset";
const token = "0123456789abcdef".repeat(4);

function get(path: string, flag: string | null = "true", method = "GET") {
  return worker.fetch(new Request("https://staging.zukan.earth" + path, { method }), {
    ENVIRONMENT: "staging",
    PASSWORD_RESET_ENABLED: flag ?? undefined,
  } as Env, { waitUntil: () => {} });
}

test("both localized pages return 404 when disabled", async () => {
  for (const lang of ["ja", "en"]) {
    for (const path of [requestPath, resetPath + "?token=" + token]) {
      for (const flag of ["false", null]) {
        const response = await get("/" + lang + path, flag);
        assert.equal(response.status, 404);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
  }
});

test("the request page renders the email form and uniform completion copy", async () => {
  const response = await get("/ja" + requestPath);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /パスワードの再設定/);
  assert.match(html, /name="email" type="email"/);
  assert.match(html, /案内を送る/);
  assert.match(html, /そのメールアドレスが登録されていれば、再設定の案内を送りました。/);
  assert.match(html, /fetch\("\/api\/v1\/auth\/password-reset\/request"/);
  const english = await get("/en" + requestPath);
  assert.match(await english.text(), /Send reset instructions/);
});

test("missing and malformed tokens get the same invalid-link state without a form", async () => {
  const responses = await Promise.all(["", "?token=invalid", "?token=" + token.toUpperCase()].map(query => get("/ja" + resetPath + query)));
  const [missing, malformed, uppercase] = await Promise.all(responses.map(async response => {
    assert.equal(response.status, 200);
    return response.text();
  }));
  assert.ok(missing);
  assert.equal(missing, malformed);
  assert.equal(missing, uppercase);
  assert.match(missing, /このリンクは使えません。もう一度、再設定の案内を受け取ってください。/);
  assert.match(missing, /href="\/ja\/auth\/password-reset-request"/);
  assert.doesNotMatch(missing, /<form/);
});

test("a correctly formatted token renders the localized password form without echoing the token", async () => {
  for (const lang of ["ja", "en"]) {
    const response = await get("/" + lang + resetPath + "?token=" + token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const html = await response.text();
    assert.ok(html.includes(`<html lang="${lang}">`));
    assert.match(html, /name="newPassword" type="password" autocomplete="new-password"/);
    assert.match(html, /name="confirmation" type="password"/);
    assert.match(html, /fetch\("\/api\/v1\/auth\/password-reset\/complete"/);
    assert.ok(html.includes(`href="/${lang}/login"`));
    assert.ok(!html.includes(token));
  }
});

test("HEAD preserves status and headers with an empty body", async () => {
  const response = await get("/en" + requestPath, "true", "HEAD");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await response.text(), "");
});
