import assert from "node:assert/strict";
import test from "node:test";
import { renderLibraryV2Page, type LibraryV2Visit } from "./zukanLibraryV2";

const ph = (n: number) => Array.from({ length: n }, (_, i) => ({ observationId: `o${i}`, url: `/p/${i}.jpg`, isVideo: false }) as never);
function visit(extra: Partial<LibraryV2Visit> = {}): LibraryV2Visit {
  return {
    visitKey: "v1", dateDay: "2026-11-01", dateLabel: "11月1日(日)", timeRangeLabel: "16:34", headingTitle: "",
    placeId: null, placeName: "", areaLabel: "", startedAt: "2026-11-01T07:34:00.000Z", endedAt: "2026-11-01T07:34:00.000Z",
    observationIds: ["o0"], zukanEligibleObservationIds: [], photos: ph(3), videos: [], audios: [], report: null,
    eventParticipation: null, isPublic: true, zukanPublished: false, matchedByCandidate: false, ...extra,
  };
}
const render = (v: LibraryV2Visit[], lang: "ja" | "en") => renderLibraryV2Page({ visits: v, lang, authenticated: true, sort: "old" });
const visits = () => [visit(), visit({ visitKey: "v2", placeName: "身近な場所", photos: ph(9), timeRangeLabel: "10:00〜11:00" })];

test("sort css has no purple and unselected pill has class so shared :visited rule cannot match", () => {
  const html = render(visits(), "ja");
  const css = html.split("\n").filter((l) => l.includes(".zv2l-sort")).join("\n");
  assert.ok(!/purple|violet|#6[0-9a-f]3399|#[89a-f][0-9a-f]{2}[0-9a-f]{3}\b.*purple/i.test(css));
  assert.ok(/\.zv2l-sort a:visited\{color:#3C4A41\}/.test(css));
  assert.match(html, /data-library-sort-old="1" aria-current="true" class="zv2l-sp on"/);
  assert.match(html, /data-library-sort-new="1" class="zv2l-sp"/);
});

for (const lang of ["ja", "en"] as const) {
  test(`meta always has a place and time (${lang})`, () => {
    const html = render(visits(), lang);
    const metas = [...html.matchAll(/<div class="zv2l-vmeta[^"]*">(.*?)<\/div>/g)].map((m) => m[1]!);
    assert.equal(metas.length, 2);
    for (const m of metas) {
      assert.ok(m.includes(lang === "ja" ? "場所未設定" : "No place set"));
      assert.ok(!m.includes("身近な場所"));
    }
    assert.ok(metas[0]!.includes("16:34"));
  });
  test(`divider shows day total (${lang})`, () => {
    const html = render(visits(), lang);
    assert.match(html, lang === "ja" ? /data-library-day-count="12">12枚</ : /data-library-day-count="12">12 photos</);
  });
}

test("area label is used before the fallback", () => {
  const html = render([visit({ areaLabel: "浜松市" })], "ja");
  assert.ok(html.includes("浜松市") && !html.includes("場所未設定"));
});
