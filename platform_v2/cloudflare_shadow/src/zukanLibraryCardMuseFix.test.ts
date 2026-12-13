import assert from "node:assert/strict";
import test from "node:test";
import { renderLibraryV2Page, type LibraryV2Visit } from "./zukanLibraryV2";
import { backfillOwnerAreaLabels, OWNER_AREA_BACKFILL_SQL, OWNER_AREA_COARSE_SQL, ownerAreaLabelForSave, saveOwnerAreaLabel } from "./ownerAreaLabel";

function visit(extra: Partial<LibraryV2Visit> = {}): LibraryV2Visit {
  return {
    visitKey: "v1",
    dateDay: "2026-11-01",
    dateLabel: "11月1日(日)",
    timeRangeLabel: "9:10〜10:40",
    headingTitle: "",
    placeId: null,
    placeName: "身近な場所",
    areaLabel: "",
    startedAt: "2026-11-01T00:10:00.000Z",
    endedAt: "2026-11-01T01:40:00.000Z",
    observationIds: ["o1"],
    zukanEligibleObservationIds: ["o1"],
    photos: [{ observationId: "o1", url: "/p/1.jpg", isVideo: false } as never],
    videos: [],
    audios: [],
    report: null,
    eventParticipation: null,
    isPublic: false,
    zukanPublished: false,
    matchedByCandidate: false,
    ...extra,
  };
}

const page = (v: LibraryV2Visit[]) => renderLibraryV2Page({ visits: v, lang: "ja", authenticated: true });

test("sort pills use palette colors only and never purple", () => {
  const html = page([visit()]);
  const css = html.split("\n").filter((l) => l.includes(".zv2l-sort")).join("\n");
  assert.ok(css.includes(":visited") && css.includes(":hover") && css.includes(":focus-visible"));
  const hexes = css.match(/#[0-9A-Fa-f]{3,6}\b/g) ?? [];
  const allowed = new Set(["#DDE2DC", "#fff", "#3C4A41", "#EFF3EE"]);
  for (const h of hexes) assert.ok(allowed.has(h), h);
  assert.ok(!/purple|#[89a-f][0-9a-f]?[0-9a-f]?[0-9a-f]?[0-9a-f]?[0-9a-f]?\b.*purple/i.test(css));
});

test("visit meta shows real place and time range; generic place is omitted", () => {
  const html = page([visit({ placeName: "連理の木の下で" })]);
  assert.match(html, /<div class="zv2l-vmeta[^"]*"><span class="nw">連理の木の下で<\/span> ・ <span class="nw">9:10〜10:40<\/span><\/div>/);
  const gen = page([visit()]);
  assert.ok(!gen.slice(gen.indexOf('data-library-visit="v1"')).includes("身近な場所"));
});

test("sort pills have no default link color and no purple", () => {
  const css = page([visit()]).split(String.fromCharCode(10)).filter((l) => l.includes(".zv2l-sort")).join(String.fromCharCode(10));
  assert.ok(css.includes(".zv2l-sort a:visited") && !/purple|#(6|7|8|9)[0-9a-f]{0,2}[0-9a-f]{0,2}[0-9a-f]{0,2}\b.*(purple)/i.test(css));
});

test("same-day same-place photos merge into one visit card", () => {
  const html = page([visit({ placeName: "連理の木の下で", photos: [1, 2, 3].map((i) => ({ observationId: `o${i}`, url: `/p/${i}.jpg`, isVideo: false }) as never) })]);
  assert.equal((html.match(/data-library-visit=/g) ?? []).length, 1);
  assert.ok(html.includes("連理の木の下で") && html.includes("9:10〜10:40"));
});

test("private card hides 自分のみ and public card shows 公開しています", () => {
  const priv = page([visit()]);
  const body = priv.slice(priv.indexOf('data-library-visit="v1"'));
  assert.ok(!body.includes("自分のみ"));
  const pub = page([visit({ isPublic: true })]);
  assert.ok(pub.includes("公開しています"));
});

test("single photo card shows its count once, beside the date only", () => {
  const html = page([visit()]);
  assert.equal((html.match(/data-library-day-count="1">1枚</g) ?? []).length, 1);
  assert.ok(!html.slice(html.indexOf('data-library-visit="v1"')).includes("写真1枚"));
});

test("same-day same-place photos group into one visit with place and time range", async () => {
  const { groupObservationsIntoVisitsV2 } = await import("./zukanLibraryV2");
  const o = (id: string, at: string) => ({ observationId: id, observedAt: at, placeId: "plc_a", placeName: "連理の木の下で", areaLabel: null, lat: null, lng: null, reportTitle: null, reportBody: null, mediaKind: "photo" as const, photoUrl: `/p/${id}.jpg`, durationMs: null, visibility: "private" as const, zukanPublished: false, eventSession: null });
  const visits = groupObservationsIntoVisitsV2([o("a", "2026-11-01T00:10:00.000Z"), o("b", "2026-11-01T00:48:00.000Z")]);
  assert.equal(visits.length, 1);
  assert.equal(visits[0]!.photos.length, 2);
  assert.equal(visits[0]!.timeRangeLabel, "9:10〜9:48");
  const html = page(visits);
  assert.ok(html.includes("連理の木の下で"));
  assert.ok(html.includes("9:10〜9:48"));
});

test("default statuses are not repeated on every card", () => {
  const html = page([visit({ visitKey: "v1" }), visit({ visitKey: "v2", observationIds: ["o2"] })]);
  const body = html.slice(html.indexOf('data-library-visit="v1"'));
  assert.ok(!body.includes("自分のみ") && !body.includes("自分の記録"));
});

const photosN = (n: number) => Array.from({ length: n }, (_, i) => ({ observationId: `o${i}`, url: `/p/${i}.jpg`, isVideo: false }) as never);
const visitHtml = (html: string) => html.slice(html.indexOf('data-library-visit="v1"'));

test("photo count is shown beside the date for every visit with media, not in the meta line", () => {
  for (const n of [1, 3]) {
    const full = page([visit({ placeName: "連理の木の下で", photos: photosN(n) })]);
    assert.match(full, new RegExp(`data-library-day-count="${n}">${n}枚<`));
    assert.ok(!visitHtml(full).includes(`写真${n}枚`));
  }
});

test("20 photos show the count exactly once", () => {
  const full = page([visit({ placeName: "連理の木の下で", photos: photosN(20) })]);
  assert.equal((full.match(/>20枚</g) ?? []).length, 1);
  assert.ok(!full.includes("写真20枚"));
});

test("null placeName with areaLabel shows the area label", () => {
  const html = visitHtml(page([visit({ placeName: null as never, areaLabel: "浜松市" })]));
  assert.ok(html.includes("浜松市"));
});

test("empty-state links use the green palette incl. visited", () => {
  const html = page([]);
  assert.match(html, /\.zv2l-zlink\{[^}]*color:var\(--green\)!important/);
  assert.match(html, /\.zv2l-zlink:visited\{color:var\(--green\)/);
});

const nominatimMock = (calls: string[]) => (async (url: string) => {
  calls.push(String(url));
  return new Response(JSON.stringify({ address: { country_code: "jp", state: "静岡県", city: "浜松市", suburb: "佐鳴台" } }), { status: 200 });
}) as unknown as typeof fetch;

test("save path without municipality but with lat/lng resolves and stores the label", async () => {
  const calls: string[] = [];
  const label = await ownerAreaLabelForSave({ latitude: 34.71, longitude: 137.73 }, nominatimMock(calls), { isPublic: true, publicCell: "34.71,137.73" });
  assert.equal(calls.length, 1);
  assert.ok(label && label.includes("佐鳴台"));
  const bound: unknown[][] = [];
  const env = { OBS_DB: { prepare: () => ({ bind: (...a: unknown[]) => { bound.push(a); return { run: async () => ({}) }; } }) } } as never;
  await saveOwnerAreaLabel(env, "obs1", label);
  assert.equal(bound[0]?.[0], "obs1");
});

test("save path with municipality does not call the resolver and failures never throw", async () => {
  const calls: string[] = [];
  const label = await ownerAreaLabelForSave({ prefecture: "静岡県", municipality: "浜松市", latitude: 34.7, longitude: 137.7 }, nominatimMock(calls));
  assert.equal(calls.length, 0);
  assert.ok(label);
  const failing = (async () => { throw new Error("net"); }) as unknown as typeof fetch;
  assert.equal(await ownerAreaLabelForSave({ latitude: 34.7, longitude: 137.7 }, failing, { isPublic: true }), null);
  assert.equal(await ownerAreaLabelForSave({}, failing, { isPublic: true }), null);
});

test("backfill inserts labels for unlabeled rows idempotently with a bounded batch", async () => {
  const calls: string[] = [];
  const inserts: unknown[][] = [];
  const env = { OBS_DB: { prepare: (sql: string) => ({ bind: (...a: unknown[]) => ({
    all: async () => ({ results: /JOIN observations o ON/.test(sql) ? [] : [
      { observation_id: "a", public_cell: "34.71,137.73" },
      { observation_id: "b", public_cell: "34.71,137.73" },
    ] }),
    run: async () => { assert.ok(/INSERT OR IGNORE/.test(sql)); inserts.push(a); return {}; },
  }) }) } } as never;
  const r = await backfillOwnerAreaLabels(env, nominatimMock(calls));
  assert.equal(calls.length, 1);
  assert.equal(r.inserted, 2);
  assert.equal(inserts.length, 2);
});

test("backfill replaces bare city labels only when a finer label resolves", async () => {
  const updates: unknown[][] = [];
  const env = { OBS_DB: { prepare: (sql: string) => ({ bind: (...a: unknown[]) => ({
    all: async () => ({ results: /JOIN observations o ON/.test(sql) ? [{ observation_id: "c", public_cell: "34.71,137.73", label: "浜松市" }] : [] }),
    run: async () => { assert.ok(/UPDATE owner_area_label_cache SET label = \?2.*AND label = \?3/.test(sql)); updates.push(a); return {}; },
  }) }) } } as never;
  const coarseOnly = (async () => new Response(JSON.stringify({ address: { country_code: "jp", state: "静岡県", city: "浜松市" } }), { status: 200 })) as unknown as typeof fetch;
  assert.equal((await backfillOwnerAreaLabels(env, coarseOnly)).replaced, 0);
  const r = await backfillOwnerAreaLabels(env, nominatimMock([]));
  assert.equal(r.replaced, 1);
  assert.deepEqual(updates[0], ["c", "佐鳴台", "浜松市"]);
});

test("owner area backfill candidates skip excluded observations", () => {
  for (const sql of [OWNER_AREA_BACKFILL_SQL, OWNER_AREA_COARSE_SQL]) {
    assert.match(sql, /NOT EXISTS \(SELECT 1 FROM area_label_backfill_state s WHERE s\.observation_id = o\.observation_id AND s\.status = 'excluded'\)/u);
  }
});
