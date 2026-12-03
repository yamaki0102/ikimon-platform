import assert from "node:assert/strict";
import test from "node:test";
import {
  loadObservationEvidencePageData,
  renderObservationEvidencePageBody,
  type ObservationEvidencePageData,
} from "./zukanObservationEvidencePage";

const baseData: ObservationEvidencePageData = {
  observationId: "obs_d6_1",
  recordName: "カワセミ",
  observedAt: "2026-11-15T05:02:00.000Z",
  createdAt: "2026-11-15T05:03:00.000Z",
  placeId: "plc_1",
  placeName: "東川の河川敷",
  isOwner: false,
};

test("D6 evidence page renders basis, verification state, and identity from the record", () => {
  const html = renderObservationEvidencePageBody({ lang: "ja", prefix: "/ja", data: baseData, expertConfirmed: false });
  assert.match(html, /根拠と確認/);
  assert.match(html, /カワセミ/);
  assert.match(html, /東川の河川敷/);
  assert.match(html, /登録された場所（東川の河川敷）/);
  assert.match(html, /2026年11月15日 14:02/);
  assert.match(html, /2026年11月15日 14:03/);
  assert.match(html, /まだありません。確認されると「確認済み」と表示されます/);
  assert.match(html, /図鑑に載った後もいつでも見られます/);
  assert.doesNotMatch(html, /訂正する/);
});

test("D6 evidence page shows the correction entry only to the owner and verified state when confirmed", () => {
  const html = renderObservationEvidencePageBody({
    lang: "ja",
    prefix: "/ja",
    data: { ...baseData, isOwner: true },
    expertConfirmed: true,
  });
  assert.match(html, /確認済み/);
  assert.match(html, /訂正する/);
  assert.match(html, /\/ja\/observations\/obs_d6_1#of-manage-body/);
});

test("D6 evidence page falls back to the recorded position without a place", () => {
  const html = renderObservationEvidencePageBody({
    lang: "ja",
    prefix: "/ja",
    data: { ...baseData, placeId: null, placeName: null },
    expertConfirmed: false,
  });
  assert.match(html, /記録時の位置/);
});

function stubDb(rows: { observation?: unknown; publication?: unknown; place?: unknown }) {
  return {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first<T>() {
              if (sql.includes("FROM observations")) return (rows.observation ?? null) as T | null;
              if (sql.includes("observation_publications")) return (rows.publication ?? null) as T | null;
              if (sql.includes("FROM places")) return (rows.place ?? null) as T | null;
              return null;
            },
          };
        },
      };
    },
  } as never;
}

const publicRow = {
  observation_id: "obs_d6_1",
  user_id: "user_1",
  visibility: "public",
  emergency_hidden: 0,
  taxon_label: "カワセミ",
  observed_at: "2026-11-15T05:02:00.000Z",
  created_at: "2026-11-15T05:03:00.000Z",
};

test("D6 loader returns data for a public record and resolves its place", async () => {
  const data = await loadObservationEvidencePageData(
    stubDb({ observation: publicRow, publication: { place_id: "plc_1" }, place: { name: "東川の河川敷" } }),
    "obs_d6_1",
    null
  );
  assert.equal(data?.placeName, "東川の河川敷");
  assert.equal(data?.isOwner, false);
});

test("D6 loader hides private and emergency-hidden records from non-owners", async () => {
  const privateData = await loadObservationEvidencePageData(
    stubDb({ observation: { ...publicRow, visibility: "private" } }),
    "obs_d6_1",
    null
  );
  assert.equal(privateData, null);
  const hiddenData = await loadObservationEvidencePageData(
    stubDb({ observation: { ...publicRow, emergency_hidden: 1 } }),
    "obs_d6_1",
    { userId: "user_2", banned: false } as never
  );
  assert.equal(hiddenData, null);
  const ownerData = await loadObservationEvidencePageData(
    stubDb({ observation: { ...publicRow, visibility: "private" } }),
    "obs_d6_1",
    { userId: "user_1", banned: false } as never
  );
  assert.equal(ownerData?.isOwner, true);
});
