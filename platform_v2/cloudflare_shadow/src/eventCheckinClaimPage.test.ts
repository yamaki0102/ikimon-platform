import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "./core/env";
import type { SessionSnapshot } from "./core/shared";
import { handleEventCheckinClaimPage } from "./eventCheckinClaimPage";

const enabled = { EVENTS_V2_WALKIN_CHECKIN_ENABLED: "true" } as Env;
const session: SessionSnapshot = {
  userId: "member", tokenHash: "fixture", displayName: "参加者", roleName: "user", rankLabel: null, banned: false, expiresAt: "2027-01-01T00:00:00Z",
};

test("claim page returns 404 when the claim kill switch is on", () => {
  const disabled = { ...enabled, EVENTS_V2_WALKIN_CLAIM_DISABLED: "true" };
  assert.equal(handleEventCheckinClaimPage("ja", null, disabled).status, 404);
  assert.equal(handleEventCheckinClaimPage("en", session, disabled).status, 404);
});

test("claim page sends signed-out viewers to login with a return path", async () => {
  for (const lang of ["ja", "en"] as const) {
    const response = handleEventCheckinClaimPage(lang, null, enabled);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const html = await response.text();
    const path = encodeURIComponent("/" + lang + "/event-checkins/claim");
    assert.ok(html.includes(`href="/${lang}/login?redirect=${path}"`));
    assert.doesNotMatch(html, /<input id="ze-claim-code"/);
  }
});

test("claim page shows the localized code form and submits to the claim API with check-in off", async () => {
  const off = { ...enabled, EVENTS_V2_WALKIN_CHECKIN_ENABLED: "false" };
  const response = handleEventCheckinClaimPage("ja", session, off);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<label for="ze-claim-code">参加コード（英数字8文字）/);
  assert.match(html, /<input id="ze-claim-code" required/);
  assert.match(html, /参加を記録に入れる/);
  assert.match(html, /fetch\("\/api\/v1\/event-checkins\/claim"/);
  assert.match(html, /この番号は使えません。番号が違うか、すでに使われています。/);
  assert.match(html, /試す回数が多すぎます。時間をおいてからもう一度どうぞ/);
  assert.match(html, /href="\/ja\/library"/);
  const script = html.match(/<script>(\(\(\) => \{\s*const form = document.getElementById\("ze-claim-form"\);[\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.match(await handleEventCheckinClaimPage("en", session, off).text(), /Enter a participation code/);
});

test("claim page styles use the approved palette", async () => {
  const html = await handleEventCheckinClaimPage("ja", session, enabled).text();
  const css = html.match(/<style>(\s*\.ze-claim[\s\S]*?)<\/style>/)?.[1];
  assert.ok(css);
  const colors = [...css.matchAll(/#[\da-f]{3,8}\b/gi)].map(([color]) => color.toLowerCase());
  assert.deepEqual([...new Set(colors)].sort(), ["#143f2e", "#17211b", "#55615a", "#a32920", "#f7f7f3"]);
  assert.doesNotMatch(css, /(?:rgba?|hsla?|color)\(/i);
});
