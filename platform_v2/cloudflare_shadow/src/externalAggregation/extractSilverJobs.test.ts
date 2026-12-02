import assert from "node:assert/strict";
import test from "node:test";
import { extractSilverJobs, J8_SILVER_CATEGORY, J8_SILVER_URL } from "./extractSilverJobs";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { migratedDb } from "./sqliteDb.testkit";

const EMPTY_RECRUITMENT_RESPONSE = "[]";

const SYNTHETIC_RECRUITMENT_POSTS_FIXTURE = JSON.stringify([
  {
    id: 9001,
    date: "2026-11-20T09:00:00",
    slug: "synthetic-park-weeding",
    type: "recruitment",
    link: "https://hamamatu-sjc.com/?recruitment=synthetic-park-weeding",
    title: { rendered: "<span>公園内の除草 &amp; 清掃作業</span>" },
    content: { rendered: "<p>合成テスト用の募集本文です。月額報酬や詳細な業務手順はここに記載。</p>", protected: false },
    excerpt: { rendered: "<p>合成テスト用の抜粋テキストです。</p>", protected: false },
    acf: { apply_deadline: "2026-12-25", work_location: "浜松市中央区" },
  },
  {
    id: 9002,
    date: "2026-11-25T14:30:00",
    slug: "synthetic-bicycle-parking",
    type: "recruitment",
    link: "https://hamamatu-sjc.com/?recruitment=synthetic-bicycle-parking",
    title: { rendered: "駐輪場整理業務&#8203;スタッフ" },
    content: { rendered: "<p>合成テスト用の詳細本文その2。複製禁止対象。</p>", protected: false },
    excerpt: { rendered: "<p>合成テスト用の抜粋その2。</p>", protected: false },
    meta: {},
  },
]);

test("returns empty array for empty WP REST recruitment response", async () => {
  const facts = await extractSilverJobs(EMPTY_RECRUITMENT_RESPONSE, "J8", "2026-12-02T00:00:00.000Z");
  assert.deepEqual(facts, []);
});

test("extracts two facts from synthetic WP REST recruitment posts without body or excerpt", async () => {
  const facts = await extractSilverJobs(SYNTHETIC_RECRUITMENT_POSTS_FIXTURE, "J8", "2026-12-02T00:00:00.000Z");
  assert.equal(facts.length, 2);

  const first = facts[0]!;
  assert.equal(first.kind, "job");
  assert.equal(first.source_id, "J8");
  assert.equal(first.external_ref, "9001");
  assert.equal(first.title, "公園内の除草 & 清掃作業");
  assert.equal(first.url, "https://hamamatu-sjc.com/?recruitment=synthetic-park-weeding");
  assert.equal(first.category, J8_SILVER_CATEGORY);
  assert.equal(first.organizer_name, "浜松市シルバー人材センター");
  assert.equal(first.starts_at, "2026-11-20T09:00:00+09:00");
  assert.equal(first.apply_deadline, "2026-12-25");
  assert.equal(first.venue_name, "浜松市中央区");
  assert.equal(first.venue_address, "静岡県浜松市");
  const firstJson = JSON.stringify(first);
  assert.ok(!firstJson.includes("合成テスト用の募集本文"));
  assert.ok(!firstJson.includes("合成テスト用の抜粋テキスト"));

  const second = facts[1]!;
  assert.equal(second.kind, "job");
  assert.equal(second.source_id, "J8");
  assert.equal(second.external_ref, "9002");
  assert.equal(second.title, "駐輪場整理業務\u200Bスタッフ");
  assert.equal(second.url, "https://hamamatu-sjc.com/?recruitment=synthetic-bicycle-parking");
  assert.equal(second.category, J8_SILVER_CATEGORY);
  assert.equal(second.organizer_name, "浜松市シルバー人材センター");
  assert.equal(second.starts_at, "2026-11-25T14:30:00+09:00");
  assert.equal(second.apply_deadline, null);
  const secondJson = JSON.stringify(second);
  assert.ok(!secondJson.includes("合成テスト用の詳細本文その2"));
  assert.ok(!secondJson.includes("合成テスト用の抜粋その2"));
});

test("returns empty array on non-JSON or unexpected payload shapes without throwing", async () => {
  assert.deepEqual(await extractSilverJobs("<html>503</html>", "J8", "2026-12-02T00:00:00.000Z"), []);
  assert.deepEqual(await extractSilverJobs("{}", "J8", "2026-12-02T00:00:00.000Z"), []);
  assert.deepEqual(await extractSilverJobs("[null, 123, {}]", "J8", "2026-12-02T00:00:00.000Z"), []);
});

test("J8 adapter is registered and migration 0104 seeds J8 in ext_sources", () => {
  assert.ok(SOURCE_ADAPTERS.J8);
  assert.equal(SOURCE_ADAPTERS.J8.url, J8_SILVER_URL);

  const { sqlite } = migratedDb();
  const row = sqlite.prepare("SELECT source_id, name, operator, listing_url, method, terms_status, terms_note, enabled FROM ext_sources WHERE source_id='J8'").get() as Record<string, unknown> | undefined;
  assert.ok(row);
  assert.equal(row.source_id, "J8");
  assert.equal(row.name, "シルバー人材センター（浜松市）");
  assert.equal(row.operator, "浜松市シルバー人材センター");
  assert.equal(row.listing_url, J8_SILVER_URL);
  assert.equal(row.method, "selector");
  assert.equal(row.terms_status, "conditional");
  assert.equal(row.terms_note, "題名・応募期限・勤務地・募集主体＋リンクのみ。本文複製しない");
  assert.equal(row.enabled, 1);
});
