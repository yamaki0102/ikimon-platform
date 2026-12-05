import test from "node:test";
import assert from "node:assert/strict";
import { renderLibraryGroupDetailPage } from "./zukanLibraryDetail";

test("B6 group detail shows info table and actions", () => {
  const html = renderLibraryGroupDetailPage(
    { groupKey: "2026-05-01__p1", headerLabel: "5月1日・金", placeId: "p1", placeName: "浜松城公園", published: false, photos: [{ observationId: "o1", photoUrl: "https://x/1.jpg", title: "a", observedAt: "2026-05-01T00:00:00Z" }] } as never,
    { lang: "ja" },
  );
  assert.match(html, /状態/);
  assert.match(html, /場所/);
  assert.doesNotMatch(html, /日付/);
  assert.doesNotMatch(html, /枚数/);
  assert.doesNotMatch(html, /<dt>イベント<\/dt>/);
  assert.match(html, /写真 1枚<\/p>/);
  assert.ok(html.includes('href="/ja/places/p1"'));
  assert.match(html, /図鑑に載せる/);
  assert.match(html, /共有する/);
});

test("B6 group detail shows an event row only when the visit had an event", () => {
  const html = renderLibraryGroupDetailPage(
    { groupKey: "2026-11-15__p1", headerLabel: "11月15日・土", placeId: "p1", placeName: "連理の木の下で", published: true, eventTitle: "自然観察会", eventStartedAt: "2026-11-15T01:00:00Z", photos: [{ observationId: "o1", photoUrl: "https://x/1.jpg", title: "a", observedAt: "2026-11-15T02:00:00Z" }] } as never,
    { lang: "ja" },
  );
  assert.match(html, /<dt>イベント<\/dt>/);
  assert.match(html, /自然観察会（11月15日）/);
});

test("year-ago empty state is a single centered note with a capture action", async () => {
  const { renderLibraryYearAgoListPage } = await import("./zukanLibraryDetail");
  const html = renderLibraryYearAgoListPage([], { lang: "ja" });
  assert.match(html, /data-year-ago-empty="1"/);
  assert.match(html, /href="\/ja\/record"[^>]*>撮る</);
  assert.doesNotMatch(html, /class="zd-lead"/);
});
