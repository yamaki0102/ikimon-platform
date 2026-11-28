import assert from "node:assert/strict";
import test from "node:test";
import { injectIdentifyHomeEntry, renderIdentifyHomeEntry } from "./identifyHomeEntry";

const page = `<!-- ikimon-home-section:member-next:start --><section data-existing>x</section><!-- ikimon-home-section:member-next:end -->`;

test("count>=1 renders link and count", () => {
  const html = renderIdentifyHomeEntry(7, "ja");
  assert.match(html, /href="\/ja\/identify"/);
  assert.match(html, /同定を手伝う/);
  assert.match(html, /名前がまだの記録が7件/);
  const out = injectIdentifyHomeEntry(page, 7, "ja");
  assert.match(out, /data-home-identify-entry/);
  assert.match(out, /data-existing/);
});

test("count 0 renders nothing and leaves html unchanged", () => {
  assert.equal(renderIdentifyHomeEntry(0, "ja"), "");
  assert.equal(injectIdentifyHomeEntry(page, 0, "ja"), page);
  assert.equal(injectIdentifyHomeEntry(page, Number.NaN, "ja"), page);
});

test("flag off path (count 0) is unchanged html", () => {
  assert.equal(injectIdentifyHomeEntry(page, 0, "en"), page);
});

test("en copy and prefix", () => {
  const html = renderIdentifyHomeEntry(1, "en");
  assert.match(html, /href="\/en\/identify"/);
  assert.match(html, /Help identify/);
  assert.match(html, /1 record still without a name/);
});

test("output is escaped", () => {
  const html = renderIdentifyHomeEntry(3, "es");
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /data-home-identify-count="3"/);
});
