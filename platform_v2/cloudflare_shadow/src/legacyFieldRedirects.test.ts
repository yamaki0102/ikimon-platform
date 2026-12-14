import assert from "node:assert/strict";
import test from "node:test";
import { legacyFieldRedirectTarget } from "./legacyFieldRedirects";

const FIELD_ID = "0069e8d8-6e05-4747-8328-9f6b209a038c";
const FIELD_PLACE_ID = "plc_48ee7772109e741d";
const SNAPSHOT_ID = "00dcefb3-1454-4041-8f2e-df99432c0b7f";
const SNAPSHOT_PLACE_ID = "plc_8fcc53bf6303a0e0";
const UNMAPPED_ID = "00000000-0000-4000-8000-000000000000";

test("legacy field redirect: mapped field id redirects from field and snapshot forms", () => {
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID}`), `/ja/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/places/${FIELD_ID}/snapshot`), `/ja/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${SNAPSHOT_ID}`), `/ja/places/${SNAPSHOT_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/places/${SNAPSHOT_ID}/snapshot`), `/ja/places/${SNAPSHOT_PLACE_ID}`);
});

test("legacy field redirect: language prefix is preserved and absent prefix defaults to ja", () => {
  assert.equal(legacyFieldRedirectTarget(`/en/community/fields/${FIELD_ID}`), `/en/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/en/places/${FIELD_ID}/snapshot`), `/en/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/es/community/fields/${FIELD_ID}`), `/es/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/pt-br/places/${FIELD_ID}/snapshot`), `/pt-br/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/ja/community/fields/${FIELD_ID}`), `/ja/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID}`), `/ja/places/${FIELD_PLACE_ID}`);
});

test("legacy field redirect: one trailing slash is tolerated", () => {
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID}/`), `/ja/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/places/${FIELD_ID}/snapshot/`), `/ja/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/en/community/fields/${FIELD_ID}/`), `/en/places/${FIELD_PLACE_ID}`);
  assert.equal(legacyFieldRedirectTarget(`/en/places/${FIELD_ID}/snapshot/`), `/en/places/${FIELD_PLACE_ID}`);
});

test("legacy field redirect: unmapped and held-out uuids return null", () => {
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${UNMAPPED_ID}`), null);
  assert.equal(legacyFieldRedirectTarget(`/places/${UNMAPPED_ID}/snapshot`), null);
  assert.equal(legacyFieldRedirectTarget("/community/fields/11111111-1111-4111-8111-111111111111"), null);
});

test("legacy field redirect: non-matching paths return null", () => {
  assert.equal(legacyFieldRedirectTarget("/"), null);
  assert.equal(legacyFieldRedirectTarget("/community/fields"), null);
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID}/extra`), null);
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID}//`), null);
  assert.equal(legacyFieldRedirectTarget(`/places/${FIELD_ID}/snapshot/extra`), null);
  assert.equal(legacyFieldRedirectTarget(`/places/${FIELD_ID}/snapshot//`), null);
  assert.equal(legacyFieldRedirectTarget(`/places/${FIELD_ID}`), null);
  assert.equal(legacyFieldRedirectTarget(`/fr/community/fields/${FIELD_ID}`), null);
  assert.equal(legacyFieldRedirectTarget(`/en/places/${FIELD_ID}/snapshots`), null);
  assert.equal(legacyFieldRedirectTarget(`/community/observations/${FIELD_ID}`), null);
  assert.equal(legacyFieldRedirectTarget(`/community/fields/${FIELD_ID.slice(0, -1)}`), null);
});
