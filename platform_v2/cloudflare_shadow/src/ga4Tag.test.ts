import assert from "node:assert/strict";
import { test } from "node:test";
import { injectGa4TagIntoHtml } from "./index";

const PAGE = "<!doctype html><html><head><meta charset=\"utf-8\"><title>ZUKAN</title></head><body><main>hello</main></body></html>";

test("injects the GA4 snippet before </head> with the response nonce", () => {
  const out = injectGa4TagIntoHtml(PAGE, "abc123nonce");
  assert.ok(out.includes("https://www.googletagmanager.com/gtag/js?id=G-3PB0K9VJ9N"));
  assert.ok(out.includes("<script nonce=\"abc123nonce\">window.dataLayer=window.dataLayer||[];"));
  assert.ok(out.includes("gtag('config','G-3PB0K9VJ9N')"));
  assert.ok(out.indexOf("G-3PB0K9VJ9N") < out.indexOf("</head>"));
  assert.ok(!out.includes("G-NCL0M1VJZ2"));
});

test("omits the nonce attribute when no CSP nonce is available", () => {
  const out = injectGa4TagIntoHtml(PAGE, null);
  assert.ok(out.includes("<script>window.dataLayer=window.dataLayer||[];"));
});

test("does not inject twice", () => {
  const once = injectGa4TagIntoHtml(PAGE, "n1");
  assert.equal(injectGa4TagIntoHtml(once, "n1"), once);
});

test("leaves documents without </head> untouched", () => {
  const fragment = "<main>fragment</main>";
  assert.equal(injectGa4TagIntoHtml(fragment, "n1"), fragment);
});
