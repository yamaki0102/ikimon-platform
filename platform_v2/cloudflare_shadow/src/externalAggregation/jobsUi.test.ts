import assert from "node:assert/strict";
import test from "node:test";
import worker from "../index";
import type { Env } from "../core/env";
import { runCanonicalizeJobs } from "./canonicalizeJobs";
import { extractHamamatsuOdpf } from "./extractHamamatsuOdpf";
import { extractHamamatsuOdpfJobs, HAMAMATSU_JOBS_FALLBACK_URL } from "./extractHamamatsuOdpfJobs";
import { ingestFacts } from "./ingest";
import { JOB_CSS, loadExtJobDetail, loadRegionJobShelf, renderJobCard, renderRegionJobShelf } from "./jobs";
import { JOB_DETAIL_CSS, renderExtJobDetailPage } from "./jobDetailPage";
import { renderJobAd, renderRegionJobsPage } from "./regionJobsPage";
import { extSeedDay, seedExt } from "./regionShelf.testkit";
import { migratedDb } from "./sqliteDb.testkit";
import type { ExtractedFact } from "./types";

const SEED_BASE = Date.now();
const day = (offset: number): string => extSeedDay(offset, SEED_BASE);
const md = (ymd: string): string => `${Number(ymd.slice(5, 7))}月${Number(ymd.slice(8, 10))}日`;
const NOW = new Date(`${day(-5)}T03:00:00Z`);
const BRAND_COLORS = new Set(["#143f2e", "#17211b", "#55615a", "#f7f7f3"]);
const REGION = "https://zukan.earth/ja/regions/jp/shizuoka/hamamatsu";
const rollouts = (jobs: string) => JSON.stringify({ REGION_SURFACE_V1_ENABLED: { state: "all" }, EXTERNAL_SHELVES_ENABLED: { state: "all" }, EXT_JOBS_V1_ENABLED: { state: jobs } });
const envFor = (db: unknown, jobs: string) => ({ ENVIRONMENT: "staging", CORE_DB: db, OBS_DB: db, ZUKAN_FEATURE_ROLLOUTS: rollouts(jobs) }) as unknown as Env;
const stripNonce = (html: string): string => html.replace(/nonce="[^"]*"/g, 'nonce=""');

type Seed = { id: string; title: string; deadline: string | null; employment?: string; pay?: string; refs: { source: string; deadline?: string; pay?: string; hours?: string; url?: string; seen?: string }[]; org?: string };

function seedJobs(sqlite: any, jobs: Seed[]) {
  sqlite.prepare("INSERT OR IGNORE INTO ext_sources (source_id,name,listing_url,method,enabled) VALUES ('S2','求人サイトの募集ページ','https://y/','csv',1)").run();
  sqlite.prepare("INSERT OR IGNORE INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o2','company','株式会社 遠州製作所','x','x')").run();
  for (const j of jobs) {
    sqlite.prepare("INSERT INTO ext_jobs (job_id,org_id,place_id,title,category,employment_type,pay_text,deadline_at,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,'active','22130','x')")
      .run(j.id, j.org === "none" ? null : "o2", "p1", j.title, "job", j.employment ?? null, j.pay ?? null, j.deadline);
    for (const r of j.refs) {
      const rid = `r-${j.id}-${r.source}`;
      sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(rid, r.source, rid, r.url ?? `https://src.example/${j.id}/${r.source}`, "job", JSON.stringify({ starts_at: "2026-11-20", apply_deadline: r.deadline ?? j.deadline, pay_text: r.pay ?? null, work_hours: r.hours ?? null, description: "BODYCOPY", image_url: "https://ext.example/leak.jpg" }), "h", "2026-11-20", r.seen ?? `${day(-6)}T01:00:00Z`);
      sqlite.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('job',?,?,'official')").run(j.id, rid);
    }
  }
}

const SEEDS: Seed[] = [
  { id: "xj_a", title: "保育士（市立保育園）", deadline: day(13), employment: "正職員", refs: [{ source: "S1" }] },
  { id: "xj_b", title: "製造スタッフ（自動車部品の組立）", deadline: day(15), employment: "派遣", pay: "時給 1,250円〜", refs: [{ source: "S1", pay: "時給1,250円", hours: "8:00〜17:00" }, { source: "S2", pay: "時給1,300円" }] },
  { id: "xj_c", title: "訪問介護スタッフ", deadline: day(20), employment: "パート", pay: "時給 1,150円〜", refs: [{ source: "S1" }, { source: "S2" }] },
  { id: "xj_d", title: "調理スタッフ（給食センター）", deadline: day(26), employment: "契約社員", refs: [{ source: "S1" }] },
  { id: "xj_e", title: "清掃・観察サポート", deadline: day(31), refs: [{ source: "S1" }] },
  { id: "xj_f", title: "六件目の募集", deadline: day(36), refs: [{ source: "S1" }] },
  { id: "xj_g", title: "締切なしの募集", deadline: null, refs: [{ source: "S1" }] },
  { id: "xj_past", title: "締切が過ぎた募集", deadline: day(-15), refs: [{ source: "S1" }] },
];

test("switch off leaves the region page byte-identical and the job path unrouted", async (t) => {
  const withJobs = migratedDb();
  const without = migratedDb();
  t.after(() => { withJobs.sqlite.close(); without.sqlite.close(); });
  seedExt(withJobs.sqlite);
  seedExt(without.sqlite);
  seedJobs(withJobs.sqlite, SEEDS);
  const a = stripNonce(await (await worker.fetch(new Request(REGION), envFor(withJobs.db, "off"))).text());
  const b = stripNonce(await (await worker.fetch(new Request(REGION), envFor(without.db, "off"))).text());
  assert.equal(a, b);
  assert.doesNotMatch(a, /data-region-shelf="jobs"|jb-|募集/);
  const detail = await worker.fetch(new Request(`${REGION}/jobs/xj_b`), envFor(withJobs.db, "off"));
  assert.notEqual(detail.status, 200);
  const on = await worker.fetch(new Request(REGION), envFor(without.db, "all"));
  assert.equal(stripNonce(await on.text()), b);
});

test("switch on renders the shelf in deadline order with five visible, a reveal button and source lines", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const res = await worker.fetch(new Request(REGION), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h2>募集<small>7件<\/small><\/h2>/);
  assert.match(html, /市や会社・団体のページから集めた募集です/);
  const ids = [...html.matchAll(/data-job-id="(xj_[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["xj_a", "xj_b", "xj_c", "xj_d", "xj_e", "xj_f", "xj_g"]);
  assert.equal((html.match(/class="jb-card"[^>]* hidden/g) ?? []).length, 2);
  assert.match(html, /data-jobs-more>もっと見る（あと 2件）<\/button>/);
  assert.match(html, /href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/jobs\/xj_b"/);
  assert.match(html, /<p class="jb-srcs" data-job-sources="2">掲載元 2つ：<span class="ev2-nw">浜松市オープンデータ（イベント情報）<\/span>・<span class="ev2-nw">求人サイトの募集ページ<\/span>/);
  const seenDay = day(-6);
  assert.ok(html.includes(`取得日：${+seenDay.slice(0, 4)}年${+seenDay.slice(5, 7)}月${+seenDay.slice(8, 10)}日`), "card shows the day the opening was collected");
  assert.match(html, /<p class="jb-srcs" data-job-sources="1">掲載元 1つ：/);
  assert.match(html, /data-job-diff="pay">給与の表記が掲載元で違います（浜松市オープンデータ（イベント情報）：<span class="ev2-nw">時給1,250円<\/span>／求人サイトの募集ページ：<span class="ev2-nw">時給1,300円<\/span>）/);
  assert.doesNotMatch(html, /data-job-diff="deadline"/);
  assert.match(html, new RegExp(`<span class="jb-f ev2-nw">締切 ${md(day(13))}</span>`));
  assert.doesNotMatch(html, /締切が過ぎた|BODYCOPY|ext\.example|leak\.jpg/);
  assert.doesNotMatch(html.split('data-region-shelf="jobs"')[1]!.split("<footer")[0]!, /<img/);
  assert.ok(html.indexOf('data-region-shelf="ext-events"') < html.indexOf('data-region-shelf="jobs"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1]!, /nonce="/);
  assert.match(html, /data-jobs-more/);
  assert.match(html, /querySelector\('\[data-jobs-shelf\]'\)/);
});

test("deadline disagreement between sources is shown before opening", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_x", title: "締切が食い違う募集", deadline: day(15), refs: [{ source: "S1", deadline: day(15) }, { source: "S2", deadline: day(20) }] }]);
  const shelf = await loadRegionJobShelf(db, "浜松市", NOW, { hrefBase: "/ja/regions/jp/shizuoka/hamamatsu" });
  assert.equal(shelf.items[0]!.conflicts[0]!.field, "deadline");
  const html = renderRegionJobShelf("ja", shelf);
  assert.match(html, new RegExp(`締切が掲載元で違います（.*${md(day(15))}.*${md(day(20))}`));
  assert.doesNotMatch(html, /data-jobs-more/);
});

test("detail has facts, one primary button, conflict box, every source and no body copy or external image", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const env = envFor(db, "all");
  const res = await worker.fetch(new Request(`${REGION}/jobs/xj_b`), env);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal((html.match(/class="jbd-btn-main"/g) ?? []).length, 1);
  assert.match(html, /class="jbd-btn-main" data-jbd-primary="1" href="https:\/\/src\.example\/xj_b\/S1" target="_blank" rel="noopener nofollow">出典元へ</);
  assert.match(html, /<span class="jbd-k">雇用形態<\/span><span class="jbd-v">派遣<\/span>/);
  assert.match(html, /<span class="jbd-k">勤務時間<\/span><span class="jbd-v"><span class="ev2-nw">8:00〜17:00<\/span>/);
  assert.match(html, /<span class="jbd-k">締切<\/span>/);
  assert.match(html, /data-jbd-diff="1"[^>]*>.*時給1,250円.*時給1,300円/);
  assert.match(html, /掲載元（2）/);
  assert.equal((html.match(/data-jbd-src=/g) ?? []).length, 2);
  assert.match(html, /掲載日 <\/?[^>]*>?11月20日|掲載日 11月20日/);
  assert.match(html, /ZUKANは職業紹介の仲介はしません/);
  assert.match(html, /data-jbd-source="1">出典：浜松市オープンデータ（イベント情報）（株式会社 遠州製作所）/);
  assert.doesNotMatch(html, /BODYCOPY|ext\.example|leak\.jpg|jbd-quote/);
  assert.doesNotMatch(html.split("data-ext-job-detail")[1]!, /<img/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1]!, /nonce="/);
  assert.equal((await worker.fetch(new Request(`${REGION}/jobs/xj_missing`), env)).status, 404);
  assert.equal((await worker.fetch(new Request(`${REGION}/jobs/xj_past`), env)).status, 404);
  assert.equal(await loadExtJobDetail(db, "bad id", NOW), null);
});

test("empty state renders no shelf and keeps the page", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  const html = await (await worker.fetch(new Request(REGION), envFor(db, "all"))).text();
  assert.doesNotMatch(html, /data-region-shelf="jobs"|data-jobs-shelf/);
  assert.match(html, /data-region-shelf="ext-events"/);
  assert.equal(renderRegionJobShelf("ja", { items: [], total: 0 }), "");
  assert.equal(renderRegionJobShelf("ja", null), "");
  assert.deepEqual(await loadRegionJobShelf({ prepare: () => ({ bind: () => ({ all: async () => { throw new Error("no table"); }, first: async () => { throw new Error("no table"); } }) }) }, "浜松市", NOW, { hrefBase: "/x" }), { items: [], total: 0 });
  assert.equal((await loadRegionJobShelf(db, "浜松市", NOW, { hrefBase: "/x" })).total, 0);
});

test("jobs without any usable source are never shown", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_nosrc", title: "出典なし", deadline: day(25), refs: [] }, { id: "xj_ok", title: "出典あり", deadline: day(25), refs: [{ source: "S1" }] }]);
  sqlite.exec("UPDATE ext_sources SET terms_status='blocked' WHERE source_id='S2'");
  const shelf = await loadRegionJobShelf(db, "浜松市", NOW, { hrefBase: "/x" });
  assert.deepEqual(shelf.items.map((i) => i.job_id), ["xj_ok"]);
});

function setSuccess(sqlite: any, source: string, at: string | null) {
  sqlite.prepare("INSERT INTO ext_fetch_state (source_id,last_fetched_at,last_status,last_success_at) VALUES (?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET last_success_at=excluded.last_success_at").run(source, "2026-11-30T00:00:00Z", "ok", at);
}

async function shelfIds(db: any): Promise<string[]> {
  return (await loadRegionJobShelf(db, "浜松市", NOW, { hrefBase: "/x" })).items.map((i) => i.job_id);
}

test("a job whose only source is stale is hidden from the shelf and the detail", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_one", title: "単一出典", deadline: day(30), refs: [{ source: "S1" }] }]);
  assert.deepEqual(await shelfIds(db), ["xj_one"]);
  setSuccess(sqlite, "S1", `${day(-20)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), []);
  assert.equal(await loadExtJobDetail(db, "xj_one", NOW), null);
});

test("a job stays visible while one of its two sources is fresh", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_two", title: "二つの出典", deadline: day(30), refs: [{ source: "S1" }, { source: "S2" }] }]);
  setSuccess(sqlite, "S1", `${day(-25)}T00:00:00Z`);
  setSuccess(sqlite, "S2", `${day(-6)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_two"]);
  setSuccess(sqlite, "S2", `${day(-24)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), []);
});

test("jobs without an employer name or a city are not published", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [
    { id: "xj_ok2", title: "揃っている募集", deadline: day(30), refs: [{ source: "S1" }] },
    { id: "xj_nocity", title: "市区町村なし", deadline: day(30), refs: [{ source: "S1" }] },
    { id: "xj_noorg", title: "募集主なし", deadline: day(30), refs: [{ source: "S1" }], org: "none" },
    { id: "xj_noname", title: "名称が空", deadline: day(30), refs: [{ source: "S1" }] },
  ]);
  sqlite.prepare("UPDATE ext_jobs SET city_unit_id=NULL WHERE job_id='xj_nocity'").run();
  sqlite.prepare("INSERT INTO ext_orgs (org_id,org_type,display_name,created_at,updated_at) VALUES ('o_noname','company','', 'x','x')").run();
  sqlite.prepare("UPDATE ext_jobs SET org_id='o_noname' WHERE job_id='xj_noname'").run();
  assert.deepEqual(await shelfIds(db), ["xj_ok2"]);
  assert.equal(await loadExtJobDetail(db, "xj_nocity", NOW), null);
  assert.equal(await loadExtJobDetail(db, "xj_noorg", NOW), null);
  assert.equal(await loadExtJobDetail(db, "xj_noname", NOW), null);
});

test("a source without a recorded success is judged by when its records were last seen", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_null", title: "成功記録なし", deadline: day(30), refs: [{ source: "S1" }] }]);
  setSuccess(sqlite, "S1", null);
  sqlite.prepare("UPDATE ext_source_records SET last_seen_at=? WHERE source_id='S1'").run(`${day(-6)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_null"]);
  sqlite.prepare("UPDATE ext_source_records SET last_seen_at=? WHERE source_id='S1'").run(`${day(-20)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), []);
});

test("the fallback uses the newest record of the source, not the job's own record", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_fb", title: "補完の最大値", deadline: day(30), refs: [{ source: "S1" }] }]);
  setSuccess(sqlite, "S1", null);
  sqlite.prepare("UPDATE ext_source_records SET last_seen_at=? WHERE source_id='S1'").run(`${day(-20)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), []);
  sqlite.prepare("INSERT INTO ext_source_records (record_id,source_id,external_ref,url,kind,raw_json,content_hash,first_seen_at,last_seen_at) VALUES ('r-fresh-other','S1','x','https://x/other','event','{}','h','2026-11-20',?)").run(`${day(-6)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_fb"]);
});

test("a job is visible when the last success was 6 days ago and hidden at 8 days", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [{ id: "xj_age", title: "経過日数", deadline: day(30), refs: [{ source: "S1" }] }]);
  setSuccess(sqlite, "S1", `${day(-11)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_age"]);
  setSuccess(sqlite, "S1", `${day(-12)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_age"]);
  setSuccess(sqlite, "S1", `${day(-13)}T00:00:00Z`);
  assert.deepEqual(await shelfIds(db), []);
  setSuccess(sqlite, "S1", `${day(-13)}T15:30:00Z`);
  assert.deepEqual(await shelfIds(db), ["xj_age"]);
});

const HEADER = ["都道府県コード又は市区町村コード", "NO", "市区町村名", "イベント名", "開始日", "終了日", "説明", "連絡先名称", "連絡先電話番号", "主催者", "場所名称", "住所", "緯度", "経度", "URL", "カテゴリー", "参加申込終了日", "参加申込方法", "公開日"];
const jrow = (no: string, title: string, deadline: string, cat = "職員募集", url = "https://www.city.hamamatsu.shizuoka.jp/x.html", org = "") =>
  ["221309", no, "浜松市", title, "2026-12-01", "", "説明本文は転載禁止", "教職員課", "(053)457-2414", org, "イーステージオフィス棟", "浜松市中央区中央一丁目2-1", "34.711628", "137.734748", url, cat, deadline, "申込必要 窓口へ", "2026-11-01"];
const FEED = JSON.stringify([HEADER, jrow("1", "会計年度任用職員(看護師)の募集", "2027-02-26"), jrow("2", "終了した募集", "2026-10-01"), jrow("3", "通常の行事", "", "イベント"), jrow("4", "任期付職員の募集", "", "職員募集", "", "浜松市役所　幼保運営課")]);

test("hamamatsu job extraction reads only the job category and copies no body, contact or application text", async () => {
  const facts = await extractHamamatsuOdpfJobs(FEED, "E1", "2026-11-30T00:00:00.000Z");
  assert.deepEqual(facts.map((f) => f.external_ref), ["1", "4"]);
  assert.equal(facts[0]!.kind, "job");
  assert.equal(facts[0]!.apply_deadline, "2027-02-26");
  assert.equal(facts[0]!.starts_at, "2026-11-01");
  assert.equal(facts[0]!.employment_type, "会計年度任用職員");
  assert.equal(facts[0]!.organizer_name, "浜松市 教職員課");
  assert.equal(facts[1]!.organizer_name, "浜松市役所 幼保運営課");
  assert.equal(facts[1]!.url, HAMAMATSU_JOBS_FALLBACK_URL);
  const dump = JSON.stringify(facts);
  for (const s of ["説明本文", "457-2414", "窓口へ"]) assert.ok(!dump.includes(s));
  const events = await extractHamamatsuOdpf(FEED, "E1", "2026-11-30T00:00:00.000Z");
  assert.ok(events.every((f) => f.kind === "event"));
  assert.ok(!events.some((f) => /募集/.test(f.title)));
  assert.deepEqual(await extractHamamatsuOdpfJobs("not json", "E1", "2026-11-30T00:00:00.000Z"), []);
});

test("ingest and canonicalize turn job facts into ext_jobs that the shelf reads, then expire them", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22131','ward','22130','中央区','t')").run();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed', name='浜松市オープンデータ（イベント情報）' WHERE source_id='E1'");
  const facts = await extractHamamatsuOdpfJobs(FEED, "E1", "2026-11-30T00:00:00.000Z");
  await ingestFacts(db, "E1", facts, "2026-11-30T00:00:00.000Z");
  const nowMs = Date.parse("2026-11-30T03:00:00Z");
  const r = await runCanonicalizeJobs(db, nowMs);
  assert.deepEqual(r, { records: 2, jobs: 2 });
  const rows = sqlite.prepare("SELECT title,category,employment_type,deadline_at,deadline_conflict,status,city_unit_id FROM ext_jobs ORDER BY title").all() as any[];
  assert.equal(rows.length, 2);
  const nurse = rows.find((x) => /看護師/.test(x.title));
  assert.deepEqual({ ...nurse }, { title: "会計年度任用職員(看護師)の募集", category: "職員募集", employment_type: "会計年度任用職員", deadline_at: "2027-02-26", deadline_conflict: 0, status: "active", city_unit_id: "22130" });
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_events").get() as any).n, 0);
  const shelf = await loadRegionJobShelf(db, "浜松市", new Date("2026-11-30T03:00:00Z"), { hrefBase: "/ja/regions/jp/shizuoka/hamamatsu" });
  assert.equal(shelf.total, 2);
  assert.equal(shelf.items[0]!.place_label, "中央区");
  assert.deepEqual((await runCanonicalizeJobs(db, nowMs)).jobs, 0);
  await runCanonicalizeJobs(db, Date.parse("2027-03-01T00:00:00Z"));
  setSuccess(sqlite, "E1", "2027-02-25T00:00:00Z");
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_jobs WHERE status='active' AND deadline_at IS NOT NULL").get() as any).n, 0);
  assert.equal((await loadRegionJobShelf(db, "浜松市", new Date("2027-03-01T00:00:00Z"), { hrefBase: "/x" })).total, 1);
});

test("two sources of the same detail page merge into one row and flag a deadline conflict", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled,terms_status) VALUES ('S9','求人サイト','https://z/','csv',1,'allowed')").run();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E1'");
  const base = (src: string, ref: string, deadline: string): ExtractedFact => ({ kind: "job", source_id: src, external_ref: ref, url: `https://j.example/${ref}`, title: "訪問介護スタッフ", starts_at: "2026-11-20", ends_at: null, all_day: true, venue_name: "中央営業所", venue_address: "浜松市中央区1-1", lat: null, lng: null, organizer_name: "社会福祉法人 はまかぜ会", apply_deadline: deadline, pay_text: "時給1,150円", fetched_at: "2026-11-30T00:00:00Z" });
  await ingestFacts(db, "E1", [base("E1", "a", "2026-12-25")], "2026-11-30T00:00:00Z");
  await ingestFacts(db, "S9", [base("S9", "a", "2026-12-28")], "2026-11-30T00:00:00Z");
  await runCanonicalizeJobs(db, Date.parse("2026-11-30T03:00:00Z"));
  const rows = sqlite.prepare("SELECT job_id,deadline_at,deadline_conflict,pay_text FROM ext_jobs").all() as any[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].deadline_conflict, 1);
  assert.equal(rows[0].deadline_at, "2026-12-25");
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job'").get() as any).n, 2);
});

test("the same title at two different detail pages stays two jobs", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22130','city',NULL,'浜松市','t')").run();
  sqlite.prepare("INSERT INTO ext_sources (source_id,name,listing_url,method,enabled,terms_status) VALUES ('S9','求人サイト','https://z/','csv',1,'allowed')").run();
  sqlite.exec("UPDATE ext_sources SET enabled=1, terms_status='allowed' WHERE source_id='E1'");
  const base = (src: string, ref: string, deadline: string): ExtractedFact => ({ kind: "job", source_id: src, external_ref: ref, url: `https://j.example/${ref}`, title: "訪問介護スタッフ", starts_at: "2026-11-20", ends_at: null, all_day: true, venue_name: "中央営業所", venue_address: "浜松市中央区1-1", lat: null, lng: null, organizer_name: "社会福祉法人 はまかぜ会", apply_deadline: deadline, pay_text: "時給1,150円", fetched_at: "2026-11-30T00:00:00Z" });
  await ingestFacts(db, "E1", [base("E1", "a", "2026-12-25")], "2026-11-30T00:00:00Z");
  await ingestFacts(db, "S9", [base("S9", "b", "2026-12-28")], "2026-11-30T00:00:00Z");
  await runCanonicalizeJobs(db, Date.parse("2026-11-30T03:00:00Z"));
  const rows = sqlite.prepare("SELECT job_id,deadline_at,deadline_conflict FROM ext_jobs ORDER BY deadline_at").all() as any[];
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.deadline_at, r.deadline_conflict]), [["2026-12-25", 0], ["2026-12-28", 0]]);
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM ext_item_sources WHERE item_kind='job'").get() as any).n, 2);
});

test("job CSS never breaks mid-word and uses only the four brand colors", () => {
  for (const css of [JOB_CSS, JOB_DETAIL_CSS]) {
    assert.doesNotMatch(css, /overflow-wrap:\s*anywhere|word-break:\s*break-all|word-break:\s*break-word/);
    assert.match(css, /\.ev2-nw\{white-space:nowrap\}/);
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    assert.ok(hex.length > 0);
    for (const h of hex) assert.ok(BRAND_COLORS.has(h.toLowerCase()), h);
    assert.doesNotMatch(css, /rgba?\(|hsla?\(/);
  }
  assert.match(JOB_CSS, /\.jb-more\{[^}]*min-height:48px/);
  assert.match(JOB_DETAIL_CSS, /\.jbd-slink\{[^}]*min-height:44px/);
  assert.match(JOB_DETAIL_CSS, /\.jbd-btn-main[^{]*\{[^}]*min-height:52px/);
});

test("job detail renders the save control and script when provided", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const { renderExtJobDetailPage } = await import("./jobDetailPage");
  const { renderSavedControl, savedItemsScriptBody } = await import("../quietHome");
  const detail = await loadExtJobDetail(db, "xj_a", new Date());
  assert.ok(detail);
  const control = renderSavedControl({ kind: "job", objectId: "xj_a", path: "/regions/jp/shizuoka/hamamatsu/jobs/xj_a", title: detail.title }, "ja", null);
  const html = renderExtJobDetailPage({ detail, area: "浜松市", lang: "ja", authenticated: true, saveHtml: control, saveScript: savedItemsScriptBody("ja") });
  assert.match(html, /class="jbd-save"><button type="button" class="zs-control" data-zukan-save/);
  assert.match(html, /&quot;kind&quot;:&quot;job&quot;,&quot;objectId&quot;:&quot;xj_a&quot;/);
  assert.match(html, /\/api\/v1\/me\/saved/);
  const bare = renderExtJobDetailPage({ detail, area: "浜松市", lang: "ja", authenticated: false });
  assert.doesNotMatch(bare, /data-zukan-save/);
});

test("job detail links to the facility page only when the job is tied to a facility", async () => {
  const { renderExtJobDetailPage } = await import("./jobDetailPage");
  const base = { job_id: "xj_a", title: "募集", category: null, organizer_name: "事業者", venue_name: null, ward_name: null, city_name: "浜松市", employment_type: null, pay_text: null, work_hours: null, deadline_at: null, summary_short: null, sources: [{ source_id: "s1", source_name: "出典", url: "https://example.com/j", posted_at: null, deadline_at: null, pay_text: null, work_hours: null, last_seen_at: "2026-12-01T00:00:00Z" }] } as any;
  const withFac = renderExtJobDetailPage({ detail: { ...base, facilities: [{ facility_id: "fac_abc", name: "テスト施設" }] }, area: "浜松市", lang: "ja", authenticated: false });
  assert.match(withFac, /href="\/ja\/facilities\/fac_abc"/);
  assert.match(withFac, /テスト施設/);
  const without = renderExtJobDetailPage({ detail: base, area: "浜松市", lang: "ja", authenticated: false });
  assert.doesNotMatch(without, /\/ja\/facilities\//);
});

test("expired job detail shows the closed state without the source button", async () => {
  const { renderExtJobDetailPage } = await import("./jobDetailPage");
  const base = { job_id: "xj_a", title: "募集", category: null, organizer_name: "事業者", venue_name: null, ward_name: null, city_name: "浜松市", employment_type: null, pay_text: null, work_hours: null, deadline_at: "2026-11-01", summary_short: null, sources: [{ source_id: "s1", source_name: "出典", url: "https://example.com/j", posted_at: null, deadline_at: null, pay_text: null, work_hours: null, last_seen_at: "2026-12-01T00:00:00Z" }] } as any;
  const ended = renderExtJobDetailPage({ detail: { ...base, expired: true }, area: "浜松市", lang: "ja", authenticated: false });
  assert.match(ended, /data-jbd-ended="1"/);
  assert.match(ended, /この募集は終了しました/);
  assert.match(ended, /現在の募集を見る/);
  assert.doesNotMatch(ended, /data-jbd-primary="1"/);
  const open = renderExtJobDetailPage({ detail: base, area: "浜松市", lang: "ja", authenticated: false });
  assert.doesNotMatch(open, /data-jbd-ended="1"/);
  assert.match(open, /data-jbd-primary="1"/);
});

test("region page shelf links to the jobs list and the list shows every active opening", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const region = await worker.fetch(new Request(REGION), envFor(db, "all"));
  assert.equal(region.status, 200);
  const regionHtml = await region.text();
  assert.match(regionHtml, /<a class="jb-all" href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu\/jobs">募集をすべて見る<\/a>/);
  const res = await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-region-jobs-list="1"/);
  assert.match(html, /浜松市の求人/);
  for (const seed of SEEDS.filter((s) => s.id !== "xj_past")) assert.ok(html.includes(`data-job-id="${seed.id}"`), seed.id);
  assert.ok(!html.includes("xj_past"));
  assert.match(html, /ZUKANは職業紹介の仲介はしません/);
});

test("jobs list is not served while the jobs switch is off", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const res = await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "off"));
  const html = await res.text();
  assert.doesNotMatch(html, /data-region-jobs-list="1"/);
});

test("prefecture jobs page lists every opening in the prefecture and links down to the cities", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22','pref',NULL,'静岡県','t')").run();
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const res = await worker.fetch(new Request("https://zukan.earth/ja/regions/jp/shizuoka/jobs"), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-region-jobs-page="静岡県"/);
  assert.match(html, /静岡県の求人/);
  assert.match(html, /<a href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu\/jobs" data-region-jobs-city="浜松市">浜松市<\/a>/);
  for (const seed of SEEDS.filter((x) => x.id !== "xj_past")) assert.ok(html.includes(`data-job-id="${seed.id}"`), seed.id);
  assert.ok(html.includes(`/regions/jp/shizuoka/hamamatsu/jobs/${SEEDS[0]!.id}`), "card links to the city detail path");
  const city = await worker.fetch(new Request(REGION + "/jobs"), envFor(db, "all"));
  const cityHtml = await city.text();
  assert.match(cityHtml, /<a href="[^"]*\/regions\/jp\/shizuoka">静岡県<\/a>/);
  assert.match(cityHtml, /<a href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu\/jobs" class="is-on" aria-current="true" data-region-jobs-city="浜松市">浜松市<\/a>/);
});

test("volunteer openings are marked as such and never dressed as employment", () => {
  const vol = renderJobCard("ja", { job_id: "jv", title: "海岸清掃の手伝い", organizer_name: "浜松市", place_label: null, employment_type: null, pay_text: null, deadline_at: null, category: "ボランティア募集", source_names: ["浜松市"], conflicts: [], href: "https://example.test/jv" });
  assert.match(vol, /<p class="jb-kind">ボランティア募集<\/p>/);
  const emp = renderJobCard("ja", { job_id: "je", title: "職員募集", organizer_name: "浜松市", place_label: null, employment_type: "正職員", pay_text: null, deadline_at: null, category: "職員募集", source_names: ["浜松市"], conflicts: [], href: "https://example.test/je" });
  assert.doesNotMatch(emp, /jb-kind/);
});

test("job detail carries the inquiry and correction route, and the volunteer badge", () => {
  const base = { job_id: "xj_v1", title: "海岸清掃の手伝い", organizer_name: "浜松市", venue_name: null, ward_name: null, city_name: "浜松市", employment_type: null, pay_text: null, work_hours: null, deadline_at: null, summary_short: null, sources: [{ source_id: "S1", source_name: "浜松市", url: "https://example.test/src", posted_at: null, last_seen_at: "2026-12-05T00:00:00+09:00", deadline_at: null, pay_text: null, employment_type: null, work_hours: null }] };
  const vol = renderExtJobDetailPage({ authenticated: false, detail: { ...base, category: "ボランティア募集" }, area: "浜松市", lang: "ja" });
  assert.match(vol, /jbd-badge">ボランティア募集</);
  assert.match(vol, /条件の照会と、訂正・苦情の申出/);
  assert.match(vol, /賃金・業務内容・住所・連絡先など、ここに出ていない条件は、出典元のページで確認できます/);
  assert.match(vol, /掲載の停止の申出は、画面右下の「報告・要望」から/);
  const emp = renderExtJobDetailPage({ authenticated: false, detail: { ...base, category: "職員募集" }, area: "浜松市", lang: "ja" });
  assert.match(emp, /jbd-badge">外部の募集</);
  assert.ok(!emp.includes('class="jbd-sum"'));
  const withDuties = renderExtJobDetailPage({ authenticated: false, detail: { ...base, category: "職員募集", summary_short: "窓口での受付と電話対応" }, area: "浜松市", lang: "ja" });
  assert.match(withDuties, /<h2>業務内容<\/h2><p>窓口での受付と電話対応<\/p>/);
});

test("job card shows when the opening was collected, next to its sources", () => {
  const card = renderJobCard("ja", { job_id: "j9", title: "職員募集", organizer_name: "浜松市", place_label: null, employment_type: null, pay_text: null, deadline_at: null, source_names: ["浜松市"], last_seen_at: "2026-12-05T03:00:00+09:00", conflicts: [], href: "https://example.test/j9" });
  assert.match(card, /掲載元 1つ：<span class="ev2-nw">浜松市<\/span>　取得日：2026年12月5日/);
  const bare = renderJobCard("ja", { job_id: "j9", title: "職員募集", organizer_name: null, place_label: null, employment_type: null, pay_text: null, deadline_at: null, source_names: ["浜松市"], conflicts: [], href: "https://example.test/j9" });
  assert.doesNotMatch(bare, /取得日/);


});

test("jobs list filters by kind, category group and keyword", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  sqlite.prepare("UPDATE ext_jobs SET category='医療・福祉' WHERE job_id IN ('xj_a','xj_c','xj_d')").run();
  sqlite.prepare("UPDATE ext_jobs SET category='ボランティア募集' WHERE job_id='xj_e'").run();
  const list = async (qs: string) => {
    const res = await worker.fetch(new Request(`${REGION}/jobs${qs}`), envFor(db, "all"));
    assert.equal(res.status, 200);
    return res.text();
  };
  const vol = await list("?kind=volunteer");
  assert.ok(vol.includes('data-job-id="xj_e"'));
  assert.ok(!vol.includes('data-job-id="xj_a"'));
  assert.match(vol, /絞り込み中です（1件）/);
  const med = await list("?cat=" + encodeURIComponent("医療・福祉"));
  assert.ok(med.includes('data-job-id="xj_a"') && med.includes('data-job-id="xj_c"') && med.includes('data-job-id="xj_d"'));
  assert.ok(!med.includes('data-job-id="xj_b"'));
  assert.match(med, /医療・福祉（3）/);
  const kw = await list("?q=" + encodeURIComponent("介護"));
  assert.ok(kw.includes('data-job-id="xj_c"'));
  assert.ok(!kw.includes('data-job-id="xj_a"'));
  const none = await list("?q=" + encodeURIComponent("存在しない言葉"));
  assert.match(none, /data-region-empty="filtered"/);
});

test("jobs list narrows to a chosen district (ward)", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22138','ward','22130','浜名区','t')").run();
  sqlite.prepare("INSERT INTO ext_places (place_id,name,admin_unit_id,city_unit_id,created_at) VALUES ('p2','浜名区役所','22138','22130','x')").run();
  sqlite.prepare("UPDATE ext_jobs SET place_id='p2' WHERE job_id='xj_f'").run();
  const res = await worker.fetch(new Request(`${REGION}/jobs?ward=` + encodeURIComponent("浜名区")), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('data-job-id="xj_f"'));
  assert.ok(!html.includes('data-job-id="xj_a"'));
  assert.match(html, /浜名区（1）/);
  assert.match(html, /中央区（6）/);
});

test("jobs list applies the confirmed design: breadcrumb, place picker, notes, count, rows and source links", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22','pref',NULL,'静岡県','t')").run();
  seedExt(sqlite);
  seedJobs(sqlite, [
    { id: "xj_w", title: "農園スタッフ（野菜の栽培・収穫）", deadline: day(13), employment: "正社員", refs: [{ source: "S1", seen: `${day(-3)}T01:00:00Z` }] },
    { id: "xj_v", title: "里山の保全活動ボランティア", deadline: day(15), employment: "ボランティア", refs: [{ source: "S1", seen: `${day(-4)}T01:00:00Z` }, { source: "S2", seen: `${day(-5)}T01:00:00Z` }] },
  ]);
  sqlite.prepare("UPDATE ext_jobs SET category='ボランティア募集' WHERE job_id='xj_v'").run();
  const res = await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  const d3 = day(-3).replace(/-/g, ".");
  const d4 = day(-4).replace(/-/g, ".");
  const d5 = day(-5).replace(/-/g, ".");
  assert.match(html, /<nav class="zk-breadcrumb"[^>]*><a href="[^"]*\/regions\/jp\/shizuoka">静岡県<\/a>.*<a href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu">浜松市<\/a>.*<span>求人<\/span><\/nav>/);
  assert.match(html, /<h1 class="zk-place-title">浜松市の求人<\/h1>/);
  assert.match(html, /<h2 class="zk-h-small">場所から探す<\/h2>/);
  assert.match(html, /<a href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu\/jobs" class="is-on" aria-current="true" data-region-jobs-city="浜松市">浜松市<\/a>/);
  assert.match(html, /並びは、最近確認できたものから並べています（求人が出された日の順ではありません）。確認日が同じ求人は、題の読みの五十音順です。場所は、選んだ市区町村で絞ります。現在地は自動で取得しません。/);
  assert.match(html, /出典の確認日（最後に取得できた日）から7日を過ぎた求人は表示しません。出典が複数ある場合は、いちばん新しい確認日で数えます。応募は、各求人の出典のページから行ってください。/);
  assert.match(html, /<p class="job-count" data-region-jobs-count="2">浜松市の求人 2件<\/p>/);
  const ids = [...html.matchAll(/data-job-id="(xj_[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["xj_w", "xj_v"]);
  assert.match(html, /<article class="job-row" data-job-id="xj_w"><span class="job-kind">雇用<\/span><a class="job-row-link" href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/jobs\/xj_w"><div class="job-title">.*<\/div><div class="job-org">株式会社 遠州製作所<\/div><div class="job-meta">浜松市中央区／正社員<\/div><\/a>/);
  assert.ok(html.includes(`出典：<a href="https://src.example/xj_w/S1" target="_blank" rel="noopener nofollow">浜松市オープンデータ（イベント情報）</a>（外部のサイト）｜確認日：${d3}`));
  assert.match(html, /<article class="job-row" data-job-id="xj_v"><span class="job-kind job-kind-vol">ボランティア（雇用ではありません）<\/span>/);
  assert.match(html, /<div class="job-meta">浜松市中央区／ボランティア<\/div>/);
  assert.ok(html.includes(`<a href="https://src.example/xj_v/S1" target="_blank" rel="noopener nofollow">浜松市オープンデータ（イベント情報）</a>（外部のサイト、${d4}）・<a href="https://src.example/xj_v/S2" target="_blank" rel="noopener nofollow">求人サイトの募集ページ</a>（外部のサイト、${d5}）｜いちばん新しい確認日：${d4}`));
  assert.doesNotMatch(html, /ほか1件/);
  assert.match(html, /求人の内容についての苦情・訂正の申し出はこちら/);
  assert.match(html, /この求人情報について（事業者の情報）/);
  assert.match(html, /data-region-jobs-closing="1">求人の一覧はここまで<\/p>/);
  assert.match(html, /data-job-ad-slot="1" hidden/);
  assert.doesNotMatch(html, /合う順|○○ダイニング/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*"/i);
});

test("jobs list orders by the newest confirmation date, then by title reading", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, [
    { id: "xj_ri", title: "りんごの収穫", deadline: day(10), refs: [{ source: "S1", seen: `${day(-5)}T01:00:00Z` }] },
    { id: "xj_a", title: "あんずの収穫", deadline: day(11), refs: [{ source: "S1", seen: `${day(-5)}T02:00:00Z` }] },
    { id: "xj_bu", title: "ぶどうの収穫", deadline: day(12), refs: [{ source: "S1", seen: `${day(-3)}T01:00:00Z` }] },
    { id: "xj_ka", title: "かきの収穫", deadline: day(13), refs: [{ source: "S1", seen: `${day(-4)}T01:00:00Z` }] },
  ]);
  const html = await (await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "all"))).text();
  const ids = [...html.matchAll(/data-job-id="(xj_[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["xj_bu", "xj_ka", "xj_a", "xj_ri"]);
});

test("jobs list shows eight rows per page with the total and a next-page link", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  const many: Seed[] = Array.from({ length: 10 }, (_, i) => ({
    id: `xj_${String(i + 1).padStart(2, "0")}`,
    title: `求人タイトル${String(i + 1).padStart(2, "0")}`,
    deadline: day(10 + i),
    refs: [{ source: "S1", seen: `${day(-6)}T01:00:00Z` }],
  }));
  seedJobs(sqlite, many);
  const first = await (await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "all"))).text();
  const firstIds = [...first.matchAll(/data-job-id="(xj_[^"]+)"/g)].map((m) => m[1]);
  assert.equal(firstIds.length, 8);
  assert.match(first, /<p class="job-count" data-region-jobs-count="10">浜松市の求人 10件<\/p>/);
  assert.match(first, /<p class="job-page-note" data-job-page-note="1">10件のうち、確認日の新しい8件を表示しています。<\/p>/);
  assert.match(first, /<a class="zk-link job-next" rel="next" href="\/ja\/regions\/jp\/shizuoka\/hamamatsu\/jobs\?page=2">次の8件を見る<\/a>/);
  const second = await (await worker.fetch(new Request(`${REGION}/jobs?page=2`), envFor(db, "all"))).text();
  const secondIds = [...second.matchAll(/data-job-id="(xj_[^"]+)"/g)].map((m) => m[1]);
  assert.equal(secondIds.length, 2);
  assert.equal(new Set([...firstIds, ...secondIds]).size, 10);
  assert.match(second, /10件のうち、9〜10件目を表示しています。/);
  assert.match(second, /前の8件を見る/);
  assert.doesNotMatch(second, /次の8件を見る/);
});

test("zero-job city page explains the state and links to the prefecture and nearby cities", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22','pref',NULL,'静岡県','t')").run();
  seedExt(sqlite);
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22211','city','22','磐田市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22221','city','22','湖西市','t')").run();
  sqlite.prepare("INSERT INTO admin_units (code,level,parent_code,name_ja,boundary_version) VALUES ('22100','city','22','静岡市','t')").run();
  seedJobs(sqlite, [
    { id: "xj_h", title: "浜松の求人", deadline: day(10), refs: [{ source: "S1", seen: `${day(-4)}T01:00:00Z` }] },
    { id: "xj_i", title: "磐田の求人", deadline: day(11), refs: [{ source: "S1", seen: `${day(-4)}T01:00:00Z` }] },
  ]);
  sqlite.prepare("UPDATE ext_jobs SET city_unit_id='22211' WHERE job_id='xj_i'").run();
  const res = await worker.fetch(new Request("https://zukan.earth/ja/regions/jp/shizuoka/kosai/jobs"), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1 class="zk-place-title">湖西市の求人<\/h1>/);
  assert.match(html, /<a href="[^"]*\/regions\/jp\/shizuoka\/kosai\/jobs" class="is-on" aria-current="true" data-region-jobs-city="湖西市">湖西市<\/a>/);
  assert.match(html, /<p class="job-count" data-region-jobs-count="0">湖西市の求人 0件<\/p>/);
  assert.match(html, /data-region-empty="1">湖西市では、いま確認できている求人はありません。<\/p>/);
  assert.match(html, /data-region-jobs-pref="1" style="font-weight:700" href="[^"]*\/regions\/jp\/shizuoka\/jobs">静岡県全体の求人を見る<\/a>/);
  assert.match(html, /data-region-jobs-sibling="浜松市" href="[^"]*\/regions\/jp\/shizuoka\/hamamatsu\/jobs">浜松市の求人を見る<\/a>/);
  assert.match(html, /data-region-jobs-sibling="磐田市" href="[^"]*\/regions\/jp\/shizuoka\/iwata\/jobs">磐田市の求人を見る<\/a>/);
  assert.match(html, /data-region-jobs-closing="1">求人の一覧はここまで<\/p>/);
  assert.doesNotMatch(html, /data-job-id=/);
});

test("job ad slot follows the advertising contract and stays hidden without a served ad", () => {
  const ad = renderJobAd("ja", { title: "調理スタッフ募集", advertiser: "○○ダイニング", advertiserUrl: "https://advertiser.example/", periodStart: "2026-12-19", periodEnd: "2027-01-18" });
  assert.match(ad, /class="job-ad" data-job-ad="1"/);
  assert.match(ad, /<div class="ad-label">広告<\/div>/);
  assert.match(ad, /<div class="job-ad-title">調理スタッフ募集<\/div>/);
  assert.match(ad, /種別：求人広告／広告主：○○ダイニング/);
  assert.match(ad, /掲載期間：2026\.12\.19〜2027\.01\.18/);
  assert.match(ad, /href="https:\/\/advertiser\.example\/" target="_blank" rel="noopener nofollow">○○ダイニングのページへ（外部のサイト）<\/a>/);
  assert.match(ad, /報告・リクエスト<\/a>から受け付けます（応募の窓口ではありません。応募は広告主へ直接お願いします）/);
  assert.doesNotMatch(ad, /<form|type="submit"|応募する|data-job-apply/);
  assert.match(ad, /job-ad/);
  const page = renderRegionJobsPage({
    list: { items: [], total: 0 }, area: "湖西市", lang: "ja", authenticated: false,
    cities: [{ name: "湖西市", href: "/ja/regions/jp/shizuoka/kosai/jobs" }],
    ads: [{ title: "調理スタッフ募集", advertiser: "○○ダイニング", advertiserUrl: "https://advertiser.example/", periodStart: "2026-12-19", periodEnd: "2027-01-18" }],
  });
  assert.match(page, /data-job-ad-slot="1"[^>]*><aside class="job-ad" data-job-ad="1"/);
  assert.match(page, /\.job-ad-title\{font-weight:400/);
  assert.match(page, /\.job-ad \.ad-label\{[^}]*color:var\(--ink\)/);
  const bare = renderRegionJobsPage({ list: { items: [], total: 0 }, area: "湖西市", lang: "ja", authenticated: false, cities: [{ name: "湖西市", href: "/ja/regions/jp/shizuoka/kosai/jobs" }] });
  assert.match(bare, /data-job-ad-slot="1" hidden><\/div>/);
  assert.doesNotMatch(bare, /class="job-ad"/);
});

test("jobs about page answers the public questions and carries the business information", async (t) => {
  const { db, sqlite } = migratedDb();
  t.after(() => sqlite.close());
  seedExt(sqlite);
  seedJobs(sqlite, SEEDS);
  const res = await worker.fetch(new Request("https://zukan.earth/ja/jobs/about"), envFor(db, "all"));
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-jobs-about="1"/);
  for (const q of ["なぜ求人を載せているのですか", "子ども向けの機会もありますか", "求人情報はどこから集めているのですか", "給与など条件が書いていない求人があるのはなぜですか", "情報が古い・間違っているときはどうなりますか", "表示順はどう決めていますか", "ここから応募できますか", "団体・事業者が自分の情報を載せたいときは"]) {
    assert.ok(html.includes(q), q);
  }
  assert.match(html, /ENJOY LIFE/);
  assert.match(html, /出典と、収集した日を表示しています/);
  assert.match(html, /ZUKANでも照会に応じます/);
  assert.match(html, /訂正するか、掲載を止めます/);
  assert.match(html, /「合う順」/);
  assert.match(html, /職業紹介の仲介はしません/);
  assert.match(html, /ノコシルから/);
  const list = await worker.fetch(new Request(`${REGION}/jobs`), envFor(db, "all"));
  const listHtml = await list.text();
  assert.match(listHtml, /href="\/ja\/jobs\/about(?:#[^"]*)?"/);
});
