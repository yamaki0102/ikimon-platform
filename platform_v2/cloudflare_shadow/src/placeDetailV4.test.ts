import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Env } from "./core/env";
import type { PlaceAtlasProfile } from "../../src/services/placeAtlasContract";
import { renderGlobalPlaceDetailPage } from "./placeDetailPage";
import { PLACE_V4_STYLES, renderPlaceV4, type PlaceV4Input } from "./placeDetailV4";
import {
  buildPlaceV4Facilities,
  externalMapLinks,
  loadPlaceV4Counts,
  loadPlaceV4Data,
  summarizePlaceV4Counts,
  type PlaceV4Data,
} from "./placeDetailV4Data";

const migration = (name: string) => readFileSync(new URL(`../migrations/observations/${name}.sql`, import.meta.url), "utf8");
const RENRI = "plc_98aaae2aa4bd02fa";
const SQUARE = JSON.stringify({ type: "Polygon", coordinates: [[[137.73, 34.81], [137.74, 34.81], [137.74, 34.82], [137.73, 34.82], [137.73, 34.81]]] });

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE place_memory_entries (entry_id TEXT PRIMARY KEY, cell_id TEXT, updated_at TEXT)");
  for (const name of ["0009_production_canonical_import", "0030_observation_data_rights", "0068_universal_place_atlas", "0093_place_categories", "0133_place_areas"]) sqlite.exec(migration(name));
  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...next: unknown[]) { values = next; return stmt; },
        async all<T>() { return { results: sqlite.prepare(sql).all(...(values as never[])) as T[] }; },
        async first<T>() { return (sqlite.prepare(sql).get(...(values as never[])) ?? null) as T | null; },
      };
      return stmt;
    },
  } as unknown as Env["OBS_DB"];
  return { sqlite, db };
}

function addPlace(sqlite: DatabaseSync, id: string, name: string, opts: { parent?: string; kind?: string } = {}) {
  sqlite.prepare("INSERT INTO places (place_id, canonical_name, canonical_name_normalized, place_kind, public_profile_status) VALUES (?, ?, ?, ?, 'published')").run(id, name, name.toLowerCase(), opts.kind ?? "other_named_area");
  sqlite.prepare("INSERT INTO place_policies (place_policy_id, place_id, place_visibility) VALUES (?, ?, 'public')").run(`pp_${id}`, id);
  sqlite.prepare("INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES (?, ?, 'owner_registered', ?, 'verified')").run(`sr_${id}`, id, id);
  sqlite.prepare("INSERT INTO place_boundaries (boundary_id, place_id, geometry_kind, boundary_geojson, source_reference_id, source_type, validation_state, is_primary) VALUES (?, ?, 'Polygon', ?, ?, 'owner_registered', 'verified', 1)").run(`pb_${id}`, id, SQUARE, `sr_${id}`);
  if (opts.parent) sqlite.prepare("INSERT INTO place_relationships (relationship_id, subject_place_id, object_place_id, relationship_type) VALUES (?, ?, ?, 'part_of')").run(`rel_${id}`, id, opts.parent);
}

function addRecord(sqlite: DatabaseSync, id: string, placeId: string, observedAt: string, o: { visibility?: string; consent?: string; withdrawal?: string; membership?: string; removed?: string | null } = {}) {
  sqlite.prepare("INSERT INTO production_import_visits (visit_id, observed_at, public_visibility) VALUES (?, ?, ?)").run(id, observedAt, o.visibility ?? "public");
  sqlite.prepare("INSERT INTO observation_data_rights (visit_id, record_consent, withdrawal_status) VALUES (?, ?, ?)").run(id, o.consent ?? "public_summary", o.withdrawal ?? "active");
  sqlite.prepare("INSERT INTO record_place_memberships (membership_id, record_id, place_id, membership_type, membership_state, derivation_source, calculation_version, public_precision, removed_at) VALUES (?, ?, ?, 'within', ?, 'test', 'v1', 'place', ?)").run(`m_${id}`, id, placeId, o.membership ?? "confirmed", o.removed ?? null);
}

function seedRenri(sqlite: DatabaseSync) {
  for (let i = 0; i < 18; i += 1) addRecord(sqlite, `sp${i}`, RENRI, `2026-0${3 + (i % 3)}-${String(10 + i).padStart(2, "0")}T03:00:00Z`);
  for (let i = 0; i < 11; i += 1) addRecord(sqlite, `su${i}`, RENRI, `2026-07-${String(10 + i).padStart(2, "0")}T03:00:00Z`);
  addRecord(sqlite, "au0", RENRI, "2026-11-27T03:00:00Z");
}

const env = (db: Env["OBS_DB"], rollouts?: unknown) => ({ OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: rollouts === undefined ? undefined : JSON.stringify(rollouts) }) as Pick<Env, "OBS_DB" | "ZUKAN_FEATURE_ROLLOUTS">;
const baseLoad = { placeId: RENRI, name: "連理の木の下で", placeKind: "other_named_area", locality: "静岡県浜松市", boundary: null, exposeLocation: true, suppressed: false, session: null, lang: "ja" };

test("v4 counts: total, per-season and latest date come from one record set", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  seedRenri(sqlite);
  const counts = await loadPlaceV4Counts(db, RENRI);
  assert.equal(counts?.total, 30);
  assert.deepEqual(counts?.seasons.map((s) => [s.key, s.count]), [["spring", 18], ["summer", 11], ["autumn", 1]]);
  assert.equal(counts?.latestDate, "2026-11-27T03:00:00.000Z");
  assert.equal(counts!.seasons.reduce((a, s) => a + s.count, 0), counts!.total);
});

test("v4 counts: below the public threshold nothing is shown", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  addRecord(sqlite, "a", RENRI, "2026-04-01T00:00:00Z");
  addRecord(sqlite, "b", RENRI, "2026-04-02T00:00:00Z");
  assert.equal(await loadPlaceV4Counts(db, RENRI), null);
  assert.equal(summarizePlaceV4Counts([{ id: "a", observedAt: "2026-04-01T00:00:00Z" }]), null);
  const data = await loadPlaceV4Data({ ...baseLoad, env: env(db), suppressed: true });
  assert.equal(data.counts, null);
});

test("v4 counts: private, withdrawn, unconsented and unconfirmed records never count", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  for (let i = 0; i < 3; i += 1) addRecord(sqlite, `ok${i}`, RENRI, `2026-04-0${i + 1}T00:00:00Z`);
  addRecord(sqlite, "priv", RENRI, "2026-04-10T00:00:00Z", { visibility: "private" });
  addRecord(sqlite, "wd", RENRI, "2026-04-11T00:00:00Z", { withdrawal: "withdrawn" });
  addRecord(sqlite, "nc", RENRI, "2026-04-12T00:00:00Z", { consent: "private" });
  addRecord(sqlite, "cand", RENRI, "2026-04-13T00:00:00Z", { membership: "candidate" });
  addRecord(sqlite, "rem", RENRI, "2026-04-14T00:00:00Z", { removed: "2026-05-01T00:00:00Z" });
  const counts = await loadPlaceV4Counts(db, RENRI);
  assert.equal(counts?.total, 3);
  assert.equal(counts?.latestDate, "2026-04-03T00:00:00.000Z");
});

test("v4 data: zero rows in facility, relationship and manager tables give empty, not errors", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  const data = await loadPlaceV4Data({ ...baseLoad, env: env(db) });
  assert.deepEqual([data.facilities, data.parking, data.children, data.fixedPoints], [[], [], [], []]);
  assert.equal(data.counts, null);
  assert.equal(data.siteHref, null);
  const missing = await loadPlaceV4Data({ ...baseLoad, env: env(new DatabaseSync(":memory:") as never) }).catch((error) => error);
  assert.ok(missing instanceof Error || missing.counts === null);
});

test("v4 external map links: coordinates, address, or nothing", () => {
  const byPoint = externalMapLinks({ lat: 34.81435, lng: 137.7327 });
  assert.equal(byPoint?.googleHref, "https://www.google.com/maps/search/?api=1&query=34.81435%2C137.7327");
  assert.equal(byPoint?.appleHref, "https://maps.apple.com/?q=34.81435%2C137.7327");
  const byAddress = externalMapLinks({ name: "みどりの駐車場", address: "青葉市みどり町2-14" });
  assert.equal(byAddress?.googleHref, "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("みどりの駐車場 青葉市みどり町2-14"));
  assert.equal(byAddress?.appleHref, "https://maps.apple.com/?q=" + encodeURIComponent("みどりの駐車場 青葉市みどり町2-14"));
  assert.equal(externalMapLinks({ name: "名前だけ" }), null);
  assert.equal(externalMapLinks({ lat: 999, lng: 0, address: "" }), null);
});

test("v4 parking: point gives two coordinate links, address-only gives address links, hidden location gives none", () => {
  const rows = [
    { facility_kind: "parking", label: null, details_json: JSON.stringify({ lots: [{ name: "駐車場1", capacity: 24, point: { lat: 34.8105, lng: 137.735 }, note: "入口のそばにあります" }, { name: "駐車場2", capacity: 10 }, { name: "駐車場3", point: { lat: 34.9, lng: 137.9 } }] }) },
    { facility_kind: "toilet", label: null, details_json: JSON.stringify({ note: "入口のそばにあります" }) },
    { facility_kind: "unknown_kind", label: "謎", details_json: "{}" },
    { facility_kind: "bench", label: null, details_json: "not json" },
  ];
  const boundary = { type: "Polygon" as const, coordinates: JSON.parse(SQUARE).coordinates };
  const shown = buildPlaceV4Facilities(rows, { address: "青葉市みどり町2-14", boundary, exposeLocation: true });
  assert.equal(shown.parking.length, 3);
  assert.match(shown.parking[0]!.googleHref ?? "", /query=34\.8105%2C137\.735$/);
  assert.match(shown.parking[0]!.appleHref ?? "", /\?q=34\.8105%2C137\.735$/);
  assert.equal(shown.parking[0]!.capacity, 24);
  assert.match(shown.parking[1]!.googleHref ?? "", new RegExp(encodeURIComponent("駐車場2 青葉市みどり町2-14")));
  assert.equal(shown.parking[1]!.point, null);
  assert.equal(shown.parking[2]!.note, "場所から少し離れています");
  assert.deepEqual(shown.facilities.map((f) => f.kind), ["toilet", "bench"]);
  const hidden = buildPlaceV4Facilities(rows, { address: "青葉市みどり町2-14", boundary, exposeLocation: false });
  assert.ok(hidden.parking.every((p) => p.googleHref === null && p.appleHref === null && p.point === null));
  const nothing = buildPlaceV4Facilities([{ facility_kind: "parking", label: null, details_json: "{}" }], { address: "", boundary: null, exposeLocation: true });
  assert.equal(nothing.parking[0]!.googleHref, null);
});

test("v4 data: confirmed facilities load, unconfirmed stay out, location_mode hidden removes external links", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  sqlite.prepare("INSERT INTO place_facilities (place_facility_id, place_id, facility_kind, availability_status, source_reference_id, details_json) VALUES ('f1', ?, 'parking', 'confirmed', ?, ?)").run(RENRI, `sr_${RENRI}`, JSON.stringify({ capacity: 5, point: { lat: 34.815, lng: 137.735 } }));
  sqlite.prepare("INSERT INTO place_source_references (source_reference_id, place_id, source_type, source_id, verification_status) VALUES ('sr2', ?, 'community', 'c2', 'unverified')").run(RENRI);
  sqlite.prepare("INSERT INTO place_facilities (place_facility_id, place_id, facility_kind, availability_status, source_reference_id) VALUES ('f2', ?, 'toilet', 'reported', 'sr2')").run(RENRI);
  const shown = await loadPlaceV4Data({ ...baseLoad, env: env(db) });
  assert.equal(shown.parking.length, 1);
  assert.deepEqual(shown.facilities, []);
  assert.ok(shown.externalMap?.googleHref.startsWith("https://www.google.com/maps/search/"));
  const hidden = await loadPlaceV4Data({ ...baseLoad, env: env(db), exposeLocation: false, locality: "" });
  assert.equal(hidden.externalMap, null);
  assert.equal(hidden.parking[0]!.point, null);
});

test("v4 children: sub places appear, work and farm rules hide, stored category labels apply", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  addPlace(sqlite, "plc_child_a", "ハックベリー", { parent: RENRI });
  addPlace(sqlite, "plc_child_b", "れんり農園", { parent: RENRI });
  addPlace(sqlite, "plc_child_c", "管工事事業部 浜松営業所 事務所", { parent: RENRI });
  addPlace(sqlite, "plc_child_d", "カフェアンドレストランLENRI", { parent: RENRI });
  sqlite.prepare("INSERT INTO place_category_assignments (place_id, primary_category, status, source, decided_at) VALUES ('plc_child_a', 'eat', 'confirmed', 'human', '2026-11-30')").run();
  const data = await loadPlaceV4Data({ ...baseLoad, env: env(db) });
  const names = data.children.map((c) => c.name).sort();
  assert.deepEqual(names, ["カフェアンドレストランLENRI", "ハックベリー"]);
  assert.equal(data.children.find((c) => c.name === "ハックベリー")?.categoryLabel, "食べる・飲む");
  assert.equal(data.children.find((c) => c.name === "カフェアンドレストランLENRI")?.categoryLabel, "食べる・飲む");
});

test("v4 fixed points: only for viewers rolled in to monitoring, and only points with coordinates", async () => {
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  sqlite.prepare("INSERT INTO place_monitoring_settings (place_id, allow_baseline_from_first_shot, created_at, updated_at) VALUES (?, ?, ?, ?)").run(RENRI, 0, "2026-11-01", "2026-11-01");
  sqlite.prepare("INSERT INTO place_areas (area_id, place_id, name, kind, seq, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)").run("pla_1", RENRI, "連理", "whole_place", 1, "2026-11-01", "2026-11-01");
  sqlite.prepare("INSERT INTO monitoring_points (point_id, area_id, seq, label, lat, lng, status, reference_observation_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)").run("mpt_1", "pla_1", 1, "連理の木", 34.815, 137.735, '{"overview":"obs-1"}', "2026-11-01", "2026-11-01");
  const rollouts = { MONITORING_V1_ENABLED: { state: "allowlist", allowlist: ["user_69bc926c2eca4"], expiresOn: "2099-12-31", removeBy: "2099-12-31" } };
  const owner = await loadPlaceV4Data({ ...baseLoad, env: env(db, rollouts), session: { userId: "user_69bc926c2eca4" } });
  assert.equal(owner.fixedPoints.length, 1);
  assert.equal(owner.fixedPoints[0]!.seq, 1);
  assert.equal(owner.siteHref, "/ja/sites/plc_98aaae2aa4bd02fa");
  const other = await loadPlaceV4Data({ ...baseLoad, env: env(db, rollouts), session: { userId: "someone" } });
  assert.deepEqual([other.fixedPoints, other.siteHref], [[], null]);
});

const emptyData = (over: Partial<PlaceV4Data> = {}): PlaceV4Data => ({ counts: null, category: null, children: [], facilities: [], parking: [], fixedPoints: [], siteHref: null, externalMap: null, access: null, ...over });
const baseInput = (over: Partial<PlaceV4Input> = {}): PlaceV4Input => ({
  placeId: RENRI, prefix: "/ja", name: "連理の木の下で", locality: "静岡県浜松市", shopType: false, badge: "自然共生サイト",
  hasRecords: true, suppressed: false,
  photos: [
    { href: "/ja/observations/r1", url: "https://img.example/r1.jpg", alt: "a", dateLabel: "11月27日" },
    { href: "/ja/observations/r2", url: "https://img.example/r2.jpg", alt: "b", dateLabel: "7月19日" },
    { href: "/ja/observations/r3", url: "https://img.example/r3.jpg", alt: "c", dateLabel: "7月19日" },
  ],
  recordCards: [{ href: "/ja/observations/r4", mediaUrl: "https://img.example/r4.jpg", title: "7月19日の記録", meta: "名前はまだ決まっていません" }],
  data: emptyData({
    counts: { total: 30, seasons: [{ key: "spring", label: "春", count: 18 }], latestDate: "2026-11-27T03:00:00.000Z" },
    category: { id: "nature", label: "自然を歩く" },
    children: [{ placeId: "plc_c", name: "ハックベリー", categoryLabel: "食べる・飲む" }],
    externalMap: { googleHref: "https://www.google.com/maps/search/?api=1&query=1%2C2", appleHref: "https://maps.apple.com/?q=1%2C2" },
  }),
  recordHref: "/ja/record?placeId=" + RENRI, allRecordsHref: "/ja/records?view=public", backHref: "/ja/map?tab=places", backLabel: "地図へ戻る", shareLabel: "共有",
  saveHtml: "", canRecord: true, policyMessage: null, ruleLine: "施設の案内と、現地の表示に沿ってください", ruleStatus: "公式確認あり", sourceLabels: ["環境省の自然共生サイトの資料"],
  boundary: { type: "Polygon", coordinates: JSON.parse(SQUARE).coordinates }, events: [], regionLink: { href: "/ja/regions/hamamatsu", label: "浜松市の地域ページ" }, perkHtml: "",
  ...over,
});
const sectionIds = (html: string) => [...html.matchAll(/data-pv4-section="([a-z]+)"/g)].map((m) => m[1]);

test("v4 render: place with records keeps the designed section order and one definition per number", () => {
  const html = renderPlaceV4(baseInput());
  assert.deepEqual(sectionIds(html), ["gate", "facilities", "children", "recent", "seasons", "map", "events", "rules"]);
  assert.match(html, /data-pv4-band/);
  assert.match(html, /11月27日の記録/);
  assert.match(html, /<div class="n">30<small>件<\/small><\/div><div class="k">記録の総数<\/div>/);
  assert.match(html, /<div class="n">18<small>件<\/small><\/div><div class="k">春に観察された公開記録<\/div>/);
  assert.match(html, /<div class="n">11月27日<\/div><div class="k">最新の記録<\/div>/);
  assert.match(html, /まだ登録がありません。この場所にあるものが登録されると/);
  assert.match(html, /未確認です。/);
  assert.match(html, /Googleマップで開く/);
  assert.match(html, /Appleマップで開く/);
  assert.equal((html.match(/data-pv4-record/g) ?? []).length, 1);
  assert.match(html, /浜松市の行事を見る/);
  assert.match(html, /\/ja\/regions\/hamamatsu\/places\?cat=nature/);
  assert.doesNotMatch(html, /private|私有地/);
});

test("v4 render: zero-record shop shows no photos, numbers, seasons or invented text", () => {
  const html = renderPlaceV4(baseInput({ shopType: true, hasRecords: false, photos: [], recordCards: [], badge: null, ruleLine: null, boundary: null, regionLink: null, data: emptyData({ category: { id: "eat", label: "食べる・飲む" } }) }));
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /data-pv4-strip|data-pv4-band|data-pv4-season|pv4-rcard/);
  assert.match(html, /まだ写真がありません/);
  assert.match(html, /お店で撮った写真を残そう/);
  assert.match(html, /data-pv4-category[^>]*>食べる・飲む/);
  assert.match(html, /住所や営業時間は、まだ出せません/);
  assert.doesNotMatch(html, /プレゼント|確認コード|QR/);
  assert.deepEqual(sectionIds(html), ["photo", "basic", "facilities", "rules"]);
});

test("v4 render: shop photo perk replaces the plain photo panel instead of doubling it", () => {
  const html = renderPlaceV4(baseInput({ shopType: true, hasRecords: false, photos: [], recordCards: [], perkHtml: '<section data-shop-photo-perks="on">perk</section>', data: emptyData({ category: { id: "eat", label: "食べる・飲む" } }) }));
  assert.match(html, /data-shop-photo-perks="on"/);
  assert.doesNotMatch(html, /お店で撮った写真を残そう/);
});

test("v4 render: parking with a position shows P marks, numbered rows and two external links each", () => {
  const parking = [
    { index: 1, label: "駐車場1", capacity: 24, point: { lat: 34.812, lng: 137.735 }, area: null, note: "入口のそばにあります", googleHref: "https://www.google.com/maps/search/?api=1&query=a", appleHref: "https://maps.apple.com/?q=a" },
    { index: 2, label: "駐車場2", capacity: 10, point: { lat: 34.8125, lng: 137.738 }, area: null, note: null, googleHref: "https://www.google.com/maps/search/?api=1&query=b", appleHref: "https://maps.apple.com/?q=b" },
  ];
  const html = renderPlaceV4(baseInput({ data: emptyData({ parking }) }));
  assert.equal((html.match(/>P<\/text>/g) ?? []).length, 2);
  assert.match(html, /駐車場1・24台/);
  assert.match(html, /駐車場2・10台/);
  assert.equal((html.match(/data-pv4-parking="/g) ?? []).length, 2);
  assert.match(html, /あわせて<span class="nb">34台<\/span>/);
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) ?? []).length, 4);
  assert.match(html, /href="#pv4-map"/);
});

test("v4 render: unregistered parking reads as unconfirmed and draws no P mark", () => {
  const html = renderPlaceV4(baseInput());
  assert.doesNotMatch(html, />P<\/text>/);
  assert.doesNotMatch(html, /data-pv4-parking/);
});

test("v4 output has no inline event handlers and no javascript urls", () => {
  const html = renderPlaceV4(baseInput({ data: emptyData({ parking: [{ index: 1, label: "駐車場1", capacity: 1, point: { lat: 34.812, lng: 137.735 }, area: null, note: null, googleHref: "https://g.example/", appleHref: "https://a.example/" }] }) }));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(PLACE_V4_STYLES, /\bstyle=/);
});

test("v4 estimate svg: scoped above the page shell icon rule (.gpd svg 22px)", () => {
  assert.match(PLACE_V4_STYLES, /\.pv4 svg\.pv4-est-svg\{width:100%;height:auto/);
  assert.match(PLACE_V4_STYLES, /\.pv4 svg\.pv4-est-svg rect\{stroke:none\}/);
});

test("v4 styles: only the canonical palette, 44px touch targets", () => {
  const allowed = new Set(["#143F2E", "#17211B", "#55615A", "#0055AD", "#DDE2DC", "#F7F7F3", "#68746C", "#FFF", "#FFFFFF"]);
  const used = [...PLACE_V4_STYLES.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0].toUpperCase());
  assert.deepEqual([...new Set(used)].filter((c) => !allowed.has(c)), []);
  assert.match(PLACE_V4_STYLES, /\.pv4-fab\{[^}]*width:44px;height:44px/);
  assert.match(PLACE_V4_STYLES, /\.pv4-btn-primary[^{]*\{[^}]*min-height:52px/);
  assert.match(PLACE_V4_STYLES, /\.pv4-btn-line[^{]*\{[^}]*min-height:48px/);
  assert.match(PLACE_V4_STYLES, /\.pv4-h \.more[^{]*\{[^}]*min-height:44px/);
});

function profileFixture(): PlaceAtlasProfile {
  return {
    version: 1,
    placeRef: { kind: "registered_place", placeId: RENRI },
    place: { name: "連理の木の下で", type: "nature_reserve", localityLabel: "静岡県浜松市", description: null, representativeMedia: [], canonicalPlaceId: RENRI, aliases: [], multilingualNames: {}, verificationStatus: "source_verified", officialStatus: "official" },
    summary: { recordCount: 30, contributorCount: null, firstRecordedAt: "2026-03-01T00:00:00Z", latestRecordedAt: "2026-11-27T03:00:00Z" },
    facets: [],
    highlights: [],
    recentRecords: [
      { recordId: "r1", observedAt: "2026-11-27T03:00:00Z", displayName: null, href: "/ja/observations/r1", mediaUrl: "https://img.example/r1.jpg", mediaKind: "photo", taxonGroup: null, themes: [], identificationStatus: "awaiting_identification" },
      { recordId: "r2", observedAt: "2026-07-19T03:00:00Z", displayName: "アカハライモリ", href: "/ja/observations/r2", mediaUrl: "https://img.example/r2.jpg", mediaKind: "photo", taxonGroup: null, themes: [], identificationStatus: "confirmed" },
      { recordId: "r3", observedAt: "2026-07-19T02:00:00Z", displayName: null, href: "/ja/observations/r3", mediaUrl: "https://img.example/r3.jpg", mediaKind: "photo", taxonGroup: null, themes: [], identificationStatus: "awaiting_identification" },
      { recordId: "r4", observedAt: "2026-07-18T02:00:00Z", displayName: null, href: "/ja/observations/r4", mediaUrl: "https://img.example/r4.jpg", mediaKind: "photo", taxonGroup: null, themes: [], identificationStatus: "awaiting_identification" },
      { recordId: "r5", observedAt: "2026-05-18T02:00:00Z", displayName: null, href: "/ja/observations/r5", mediaUrl: null, mediaKind: "record", taxonGroup: null, themes: [], identificationStatus: "awaiting_identification" },
    ],
    guide: null,
    memories: [],
    facilities: [],
    policy: { placeVisibility: "public", recordingPolicy: "check_rules", publicLocationMode: "place", contributionCtaMode: "check_rules", ruleSource: "official", ruleUrl: null, reason: "recording_rules_unverified" },
    dataGaps: [],
    publication: { status: "published", suppressedSections: [], locationMode: "registered_place" },
    provenance: { generatedAt: "2026-11-29T00:00:00Z", profileVersion: "place_atlas_profile/v1", sources: ["place_registry"], sourceReferences: [{ sourceType: "moe_30by30", sourceId: "moe:1", sourceUrl: null, confidence: 0.9, verificationStatus: "source_verified", lastCheckedAt: "2026-11-20T00:00:00Z" }] },
  };
}

test("v4 switch off: legacy variants retain their snapshots and E2 renders E138", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  const hash = (extra: Record<string, unknown>) => createHash("sha256").update(renderGlobalPlaceDetailPage({ profile: profileFixture(), lang: "ja", now, ...extra } as never)).digest("hex");
  assert.equal(hash({}), "ea9c4c9e57820e20686ce19e4f15bdff4f8b71d2402a08fe40c9046d42ec3a2c");
  assert.equal(hash({ viewerAuthenticated: true, savedStateAvailable: true, savedItem: null }), "087b55843cf37f9fc587b9c67a17b3e882827a366716a04c6215afeac203b72b");
  assert.equal(hash({ v3: true }), "643f9571acbd4644c44eb068284b29db62466b520fd7ad644b7f14f7a39b0c0d");
  assert.equal(hash({ e2: true, e2Events: [] }), "fb3f4036ccfaa5df699fa06588814b6a8d736f74c0fef3c362dbd32384304018");
  assert.equal(hash({ e2: true, e2Events: [], regionLink: { href: "/ja/regions/hamamatsu", label: "浜松市の地域ページ" }, fieldCardHref: `/ja/places/${RENRI}/card` }), "dec0bf4589044dbd9c1d86695677b42873ccebc4819329f563c7696a77d3b35d");
});

test("v4 switch on: page renders v4 inside the shared shell without the old atlas blocks", () => {
  const html = renderGlobalPlaceDetailPage({
    profile: profileFixture(), lang: "ja", now: new Date("2026-11-30T00:00:00Z"), viewerAuthenticated: false,
    v4: { data: emptyData({ counts: { total: 30, seasons: [{ key: "spring", label: "春", count: 18 }], latestDate: "2026-11-27T03:00:00.000Z" } }), events: [] },
  });
  assert.match(html, /data-place-v4/);
  assert.match(html, /data-gpd-share/);
  assert.match(html, /id="gpd-share-sheet"/);
  assert.match(html, /自然共生サイト/);
  assert.match(html, /環境省の自然共生サイトの資料/);
  assert.doesNotMatch(html.slice(html.indexOf("<body")), /data-area-observations-panel|me-place-atlas|data-place-e-v2|pv3-/);
  assert.match(html, /\/ja\/login\?redirect=/);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.deepEqual(sectionIds(html).slice(0, 2), ["gate", "facilities"]);
  assert.doesNotMatch(html.replace(/<script\b[\s\S]*?<\/script>/g, "").replace(/<style\b[\s\S]*?<\/style>/g, ""), /<[^>]*\son[a-z]+\s*=/i);
});

test("v4 access scope facility shows in 行く前に and never leaks fixed-point numbers to others", async () => {
  const html = renderPlaceV4(baseInput({ data: emptyData({ access: "入れる範囲が決まっています" }) }));
  assert.match(html, /入れる範囲<\/div><div class="v">入れる範囲が決まっています/);
  const built = buildPlaceV4Facilities([{ facility_kind: "access_scope", label: "入れる範囲が決まっています", details_json: "{}" }], { address: "", boundary: null, exposeLocation: true });
  assert.equal(built.access, "入れる範囲が決まっています");
  assert.deepEqual(built.facilities, []);
  const { sqlite, db } = makeDb();
  addPlace(sqlite, RENRI, "連理の木の下で");
  const other = await loadPlaceV4Data({ ...baseLoad, env: env(db, {}), session: { userId: "someone" } });
  assert.deepEqual([other.fixedPoints, other.siteHref], [[], null]);
});

test("v4 map labels sit below markers inside the viewBox; record cards without photo have no frame", () => {
  const html = renderPlaceV4(baseInput({ data: emptyData({ fixedPoints: [{ seq: 1, label: "連理の木", lat: 34.815, lng: 137.735 }] }), recordCards: [{ href: "/x", mediaUrl: null, title: "7月19日の記録", meta: "" }] }));
  assert.doesNotMatch(html, /class="rp"/);
  const vb = /viewBox="0 0 335 (\d+)"/.exec(html);
  const rect = /<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="(\d+)"/.exec(html.slice(html.indexOf("<circle")));
  assert.ok(vb && rect);
  assert.ok(Number(rect![1]) + Number(rect![2]) <= Number(vb![1]));
});

test("v4 chronicle: rows carry date, title, kind chip and tags; absent without data", () => {
  const html = renderPlaceV4(baseInput({ chronicle: [
    { observedAt: "2026-03-27T00:00:00+09:00", title: "未同定の記録（この日3件）", href: "/ja/observations/r1", thumbUrl: null, kind: "unidentified", tags: [] },
    { observedAt: "2026-03-04T00:00:00+09:00", title: "ノゲシ属の記録", href: "/ja/observations/r2", thumbUrl: "https://example.jp/t.jpg", kind: "organism", tags: ["第一発見"] },
    { observedAt: "2026-03-01T00:00:00+09:00", title: "記録", href: "/ja/observations/r3", thumbUrl: null, kind: null, tags: [] },
  ] }));
  assert.match(html, /data-pv4-section="chronicle"/);
  assert.match(html, /pv4-cdate">3\/27</);
  assert.match(html, /pv4-cdate">3\/4</);
  assert.match(html, /未同定の記録（この日3件）/);
  assert.match(html, /pv4-kind">未同定</);
  assert.match(html, /pv4-kind">生き物</);
  assert.match(html, /pv4-tag">第一発見</);
  assert.equal((html.match(/pv4-crow"/g) ?? []).length, 3);
  assert.equal((html.match(/pv4-kind">/g) ?? []).length, 2);
  const bare = renderPlaceV4(baseInput());
  assert.doesNotMatch(bare, /data-pv4-section="chronicle"/);
});

test("v4 fixed point: series renders chips newest first with the approximation note; needs two frames", () => {
  const html = renderPlaceV4(baseInput({ fixedPoint: { frames: [
    { observedAt: "2026-12-09T00:00:00+09:00", imageUrl: "https://example.jp/dec.jpg", href: "/ja/observations/f1" },
    { observedAt: "2026-07-19T00:00:00+09:00", imageUrl: "https://example.jp/jul.jpg", href: "/ja/observations/f2" },
    { observedAt: "2026-03-04T00:00:00+09:00", imageUrl: "https://example.jp/mar.jpg", href: "/ja/observations/f3" },
  ] } }));
  assert.match(html, /data-pv4-section="fixedpoint"/);
  assert.match(html, /pv4-fp-chip on" data-fp-src="https:\/\/example\.jp\/dec\.jpg" data-fp-cap="12月9日の記録"/);
  const shuffled = renderPlaceV4(baseInput({ fixedPoint: { frames: [
    { observedAt: "2026-03-04T00:00:00+09:00", imageUrl: "https://example.jp/mar.jpg", href: "/ja/observations/f3" },
    { observedAt: "2026-12-09T00:00:00+09:00", imageUrl: "https://example.jp/dec.jpg", href: "/ja/observations/f1" },
  ] } }));
  assert.match(shuffled, /pv4-fp-chip on" data-fp-src="https:\/\/example\.jp\/dec\.jpg"/);
  assert.match(html, />7\/19<\/button>/);
  assert.match(html, />3\/4<\/button>/);
  assert.match(html, /座標をもとに集めています/);
  const single = renderPlaceV4(baseInput({ fixedPoint: { frames: [{ observedAt: "2026-12-09T00:00:00+09:00", imageUrl: "https://example.jp/dec.jpg", href: "/ja/observations/f1" }] } }));
  assert.doesNotMatch(single, /data-pv4-section="fixedpoint"/);
  const bare = renderPlaceV4(baseInput());
  assert.doesNotMatch(bare, /data-pv4-section="fixedpoint"/);
});

test("v4 estimate map: veg cells shade by confidence and fade, ground cells stay quiet, empty renders nothing", () => {
  const html = renderPlaceV4(baseInput({ estimateMap: {
    cells: [
      { row: 0, col: 0, veg: true, hasEstimate: true, confidence: 1, fade: 0 },
      { row: 0, col: 1, veg: true, hasEstimate: true, confidence: 0.9, fade: 1 },
      { row: 0, col: 2, veg: false, hasEstimate: true, confidence: 0, fade: 0 },
    ],
    summary: { cellCount: 3, estimatedCellCount: 3, vegetationFraction: 0.66, groundCellCount: 1 },
  } }));
  assert.match(html, /data-pv4-section="estimate"/);
  assert.match(html, /fill="#143F2E" fill-opacity="1\.00"/);
  assert.match(html, /fill="#143F2E" fill-opacity="0\.23"/);
  assert.match(html, /fill="#DDE2DC"/);
  assert.match(html, /緑があると推定されるのは2マス/);
  assert.match(html, /うち1マスは現地の記録で確かめられています/);
  assert.match(html, /現地で撮ると色が戻ります/);
  const noData = renderPlaceV4(baseInput({ estimateMap: {
    cells: [
      { row: 0, col: 0, veg: false, hasEstimate: false, confidence: 0, fade: 0 },
      { row: 0, col: 1, veg: false, hasEstimate: false, confidence: 0, fade: 0 },
    ],
    summary: { cellCount: 2, estimatedCellCount: 0, vegetationFraction: 0, groundCellCount: 0 },
  } }));
  assert.match(noData, /まだ推計データがありません/);
  assert.doesNotMatch(noData, /緑があると推定されるのは0マス/);
  const partial = renderPlaceV4(baseInput({ estimateMap: {
    cells: [
      { row: 0, col: 0, veg: true, hasEstimate: true, confidence: 1, fade: 0 },
      { row: 0, col: 1, veg: false, hasEstimate: false, confidence: 0, fade: 0 },
    ],
    summary: { cellCount: 2, estimatedCellCount: 1, vegetationFraction: 0.5, groundCellCount: 0 },
  } }));
  assert.match(partial, /推計できているのは1マス/);
  assert.match(partial, /stroke="#B9C2B9"/);
  const empty = renderPlaceV4(baseInput({ estimateMap: { cells: [], summary: { cellCount: 0, estimatedCellCount: 0, vegetationFraction: 0, groundCellCount: 0 } } }));
  assert.doesNotMatch(empty, /data-pv4-section="estimate"/);
});

test("v4 chronicle cap: over 10 rows shows newest 9, the all-link, and the first-discovery closing row", () => {
  const items = Array.from({ length: 47 }, (_, i) => ({
    observedAt: `2026-${String(12 - Math.floor(i / 4)).padStart(2, "0")}-${String(28 - (i % 4) * 5).padStart(2, "0")}T00:00:00+09:00`,
    title: i === 46 ? "ノゲシ属" : `記録${i + 1}`,
    href: `/ja/observations/c${i}`,
    thumbUrl: null,
    kind: "organism" as const,
    tags: i === 46 ? ["第一発見"] : [],
  }));
  const html = renderPlaceV4(baseInput({ chronicle: items, chronicleAllHref: "/ja/places/plc_x/chronicle" }));
  assert.match(html, /年代記をすべて見る（47件）/);
  assert.equal((html.match(/<a class="pv4-crow"/g) ?? []).length, 10);
  assert.ok(html.indexOf("年代記をすべて見る") < html.indexOf("ノゲシ属"));
  const ten = renderPlaceV4(baseInput({ chronicle: items.slice(0, 10), chronicleAllHref: "/ja/places/plc_x/chronicle" }));
  assert.doesNotMatch(ten, /年代記をすべて見る/);
  assert.equal((ten.match(/<a class="pv4-crow"/g) ?? []).length, 10);
  const noHref = renderPlaceV4(baseInput({ chronicle: items }));
  assert.doesNotMatch(noHref, /年代記をすべて見る/);
  assert.equal((noHref.match(/<a class="pv4-crow"/g) ?? []).length, 47);
});
