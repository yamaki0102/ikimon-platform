import assert from "node:assert/strict";
import test from "node:test";
import type { ObservationFirstRecordDetail } from "./cloudflareObservationReadModel";
import { renderObservationFirstRecordDetailHtml } from "./observationFirstRecordDetailHtml";
import { resolveRecordPosterName } from "./recordPosterName";

const base = { owner: false, visibility: "public", ownerUserId: "u1", lookup: async () => "山田 健" };

test("others public record resolves name", async () => {
  assert.equal(await resolveRecordPosterName(base), "山田 健");
});
test("own, private, guest, empty, lookup failure resolve null", async () => {
  assert.equal(await resolveRecordPosterName({ ...base, owner: true }), null);
  assert.equal(await resolveRecordPosterName({ ...base, visibility: "private" }), null);
  assert.equal(await resolveRecordPosterName({ ...base, ownerUserId: "guest_abc" }), null);
  assert.equal(await resolveRecordPosterName({ ...base, lookup: async () => "  " }), null);
  assert.equal(await resolveRecordPosterName({ ...base, lookup: async () => { throw new Error("x"); } }), null);
});
test("renderer shows escaped 記録した人 row only with a name", () => {
  const d: ObservationFirstRecordDetail = {
    schema: "ikimon.observation-first-record-detail/v1", recordId: "v", owner: false, visibility: "public",
    observationCount: 0, proposalPolicy: { identification: true, media: true, disabledReason: null },
    observations: [], privacy: { exactLocationExposed: false, publicLocationLabel: "位置情報は公開範囲に合わせて保護されています" },
  };
  const pres = (posterName: string | null) => ({ lang: "ja" as const, title: "t", observedLabel: "d", note: null, media: [], actionNonce: "n", posterName });
  const h = renderObservationFirstRecordDetailHtml(d, pres("<b>太郎</b>"));
  assert.match(h, /記録した人：<\/span><strong>&lt;b&gt;太郎&lt;\/b&gt;<\/strong>/);
  assert.doesNotMatch(renderObservationFirstRecordDetailHtml(d, pres(null)), /記録した人：/);
  assert.doesNotMatch(renderObservationFirstRecordDetailHtml({ ...d, owner: true }, pres("太郎")), /記録した人：/);
});
