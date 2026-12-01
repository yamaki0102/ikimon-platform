import assert from "node:assert/strict";
import test from "node:test";
import { buildReportDraft, loadReportDraftPage, renderReportDraftPage } from "./monitoringReportDraft";
import type { MonitoringDb } from "./monitoringSiteData";
import { MONITORING_SITES } from "./monitoringSites";

const SITE = MONITORING_SITES[0]!;
const NOW = new Date("2026-11-30T00:00:00Z");
const geometry = { type: "Polygon", coordinates: [[[137.730, 34.812], [137.735, 34.812], [137.730, 34.816], [137.730, 34.812]]] };

function fake(opts: { records: unknown[]; votes?: Record<string, string[]>; shots?: unknown[]; walks?: unknown[] }): MonitoringDb {
  return {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async all<T>() {
              let results: unknown[] = [];
              if (sql.includes("FROM place_boundaries")) results = [];
              else if (sql.includes("production_import_area_polygon_readmodel")) results = [{ field_id: SITE.siteId, entity_key: null, geometry_json: JSON.stringify(geometry) }];
              else if (sql.includes("FROM readmodel_public_observations r")) results = opts.records;
              else if (sql.includes("FROM observation_identifications")) results = Object.entries(opts.votes ?? {}).filter(([id]) => binds.includes(id)).flatMap(([id, names]) => names.map((n, i) => ({ occurrence_id: id, actor_user_id: `u${i}`, proposed_name: n })));
              else if (sql.includes("track_sessions")) results = opts.walks ?? [];
              else if (sql.includes("civic_observation_contexts")) results = sql.includes("o.observation_id FROM") ? (opts.shots ?? []) : [];
              return { results: results as T[] };
            },
          };
        },
      };
    },
  };
}

const rec = (id: string, name: string) => ({ observation_id: id, observed_at: "2026-05-05T00:00:00Z", taxon_label: name, exact_lat: 34.8125, exact_lng: 137.731 });
const page = (db: MonitoringDb) => loadReportDraftPage(db, SITE, NOW);
const html = (r: Awaited<ReturnType<typeof page>>) => {
  const full = renderReportDraftPage({ site: SITE, data: r.data, draft: r.draft, lang: "ja", authenticated: true });
  const a = full.indexOf("data-monitoring-report");
  return full.slice(a, full.indexOf("zt-feedback-foot", a));
};

test("every species name and number traces to input records", async () => {
  const r = await page(fake({
    records: [rec("a1", "アジサイ"), rec("a2", "ツバキ")],
    votes: { a1: ["アジサイ", "アジサイ"], a2: ["ツバキ", "ツバキ"] },
    shots: [{ observation_id: "s1" }, { observation_id: "s2" }, { observation_id: "s1" }],
    walks: [{ session_id: "w1", minutes: 30 }, { session_id: "w2", minutes: 12 }],
  }));
  assert.deepEqual(r.draft.species.map((s) => s.name).sort(), ["アジサイ", "ツバキ"]);
  for (const s of r.draft.species) assert.ok(["a1", "a2"].includes(s.evidenceId));
  assert.deepEqual(r.draft.effort, { shots: 2, walks: 2, minutes: 42, shotIds: ["s1", "s2"], walkIds: ["w1", "w2"] });
  const out = html(r);
  assert.match(out, /撮影 2枚/);
  assert.match(out, /歩いた回数 2回・合計42分/);
  assert.match(out, /data-rd-evidence="a1"/);
  assert.equal(r.draft.empty, false);
});

test("species without confirmation never appear", async () => {
  const r = await page(fake({ records: [rec("a1", "未確認種")], votes: { a1: ["未確認種"] } }));
  assert.equal(r.draft.species.length, 0);
  assert.doesNotMatch(html(r), /未確認種/);
});

test("zero records say so and invent no numbers, percentages or trends", async () => {
  const r = await page(fake({ records: [] }));
  assert.equal(r.draft.empty, true);
  const out = html(r);
  assert.match(out, /確認済みの種の記録はまだありません/);
  assert.match(out, /撮影と歩いた記録はまだありません/);
  assert.doesNotMatch(out, /%|％|増え|減っ|傾向|増加|減少/);
  assert.doesNotMatch(out, /data-rd-effort/);
});

test("no percentage or trend wording even with records", async () => {
  const r = await page(fake({ records: [rec("a1", "アジサイ")], votes: { a1: ["アジサイ", "アジサイ"] }, shots: [{ observation_id: "s1" }], walks: [{ session_id: "w1", minutes: 5 }] }));
  const body = html(r).replace(/<svg[\s\S]*?<\/svg>/g, "");
  assert.doesNotMatch(body, /\d\s*[%％]/);
  assert.doesNotMatch(body, /傾向|増加|減少|増え|減っ/);
});

test("buildReportDraft without walks reports zero minutes", () => {
  const d = buildReportDraft(SITE, { boundary: null, points: [], species: [], changes: [], timeline: [] }, { shotIds: [], walkIds: [], minutes: 99 });
  assert.equal(d.effort.minutes, 0);
  assert.equal(d.empty, true);
});
