import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  extractCommunityCoop,
  extractCommunityCoopPage,
  J5_COOP_CATEGORY,
  J5_SEED_URLS,
} from "./extractCommunityCoop";
import { SOURCE_ADAPTERS } from "./sourceAdapters";
import { migratedDb } from "./sqliteDb.testkit";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8");
const YAMAIKI_HTML = fx("j5-yamaiki");
const LOCALCOOP_HTML = fx("j5-localcoop");
const YAMAIKI_URL = J5_SEED_URLS[0]!;
const LOCALCOOP_URL = J5_SEED_URLS[1]!;

test("extracts facts from both J5 fixture pages without body text", () => {
  const yamaiki = extractCommunityCoopPage(YAMAIKI_HTML, YAMAIKI_URL, "J5", "2026-12-02T00:00:00.000Z");
  assert.ok(yamaiki);
  assert.equal(yamaiki.kind, "job");
  assert.equal(yamaiki.source_id, "J5");
  assert.equal(yamaiki.category, J5_COOP_CATEGORY);
  assert.equal(yamaiki.title, "浜松山里いきいき応援隊員の募集");
  assert.equal(yamaiki.organizer_name, "浜松市");
  assert.equal(yamaiki.apply_deadline, null);
  assert.equal(yamaiki.venue_name, "春野、龍山、天竜");
  assert.equal(yamaiki.venue_address, "静岡県浜松市");
  assert.equal(yamaiki.url, YAMAIKI_URL);
  assert.equal(yamaiki.starts_at, "2026-10-28");
  assert.equal(yamaiki.quote ?? null, null);
  assert.equal(yamaiki.pay_text ?? null, null);
  assert.equal(yamaiki.work_hours ?? null, null);
  assert.ok(!JSON.stringify(yamaiki).includes("報償費支給"));

  const localcoop = extractCommunityCoopPage(LOCALCOOP_HTML, LOCALCOOP_URL, "J5", "2026-12-02T00:00:00.000Z");
  assert.ok(localcoop);
  assert.equal(localcoop.kind, "job");
  assert.equal(localcoop.source_id, "J5");
  assert.equal(localcoop.category, J5_COOP_CATEGORY);
  assert.equal(localcoop.title, "ローカルコープ水窪コーディネーター「地域おこし協力隊」募集");
  assert.equal(localcoop.organizer_name, "浜松市");
  assert.equal(localcoop.apply_deadline, "2026-10-31");
  assert.equal(localcoop.venue_name, "浜松市水窪地域");
  assert.equal(localcoop.url, LOCALCOOP_URL);
  assert.equal(localcoop.starts_at, "2026-10-02");
  assert.ok(!JSON.stringify(localcoop).includes("Local Coop水窪構想"));
});

test("returns null deadline when deadline is absent and supports title fallback and null venue", () => {
  const withoutDeadline = LOCALCOOP_HTML.replace(/応募期間/gu, "応募案内");
  const factNoDeadline = extractCommunityCoopPage(withoutDeadline, LOCALCOOP_URL, "J5", "2026-12-02T00:00:00.000Z");
  assert.ok(factNoDeadline);
  assert.equal(factNoDeadline.apply_deadline, null);
  assert.equal(factNoDeadline.category, J5_COOP_CATEGORY);

  const synthetic = `<!DOCTYPE html><html><head><title>テスト協力隊募集／浜松市</title></head><body><div id="tmp_contents"><p>応募締切：令和9年1月15日</p></div></body></html>`;
  const factSynthetic = extractCommunityCoopPage(synthetic, "https://www.city.hamamatsu.shizuoka.jp/test.html", "J5", "2026-12-02T00:00:00.000Z");
  assert.ok(factSynthetic);
  assert.equal(factSynthetic.title, "テスト協力隊募集");
  assert.equal(factSynthetic.apply_deadline, "2027-01-15");
  assert.equal(factSynthetic.venue_name, null);
});

test("J5 adapter fetches remaining seed URLs and tolerates fetch failures", async () => {
  assert.ok(SOURCE_ADAPTERS.J5);
  assert.equal(SOURCE_ADAPTERS.J5.url, YAMAIKI_URL);

  const fetched: string[] = [];
  const facts = await SOURCE_ADAPTERS.J5.extract(YAMAIKI_HTML, "J5", "2026-12-02T00:00:00.000Z", async (url) => {
    fetched.push(url);
    return url === LOCALCOOP_URL ? new Response(LOCALCOOP_HTML, { status: 200 }) : new Response("", { status: 404 });
  });
  assert.deepEqual(fetched, [LOCALCOOP_URL]);
  assert.equal(facts.length, 2);
  assert.equal(facts[0]!.url, YAMAIKI_URL);
  assert.equal(facts[1]!.url, LOCALCOOP_URL);

  const partial = await extractCommunityCoop(YAMAIKI_HTML, "J5", "2026-12-02T00:00:00.000Z", async () => {
    throw new Error("network");
  });
  assert.equal(partial.length, 1);
  assert.equal(partial[0]!.url, YAMAIKI_URL);
});

test("migration 0103 registers J5 in ext_sources", () => {
  const { sqlite } = migratedDb();
  const row = sqlite.prepare("SELECT source_id, name, operator, listing_url, method, terms_status, enabled FROM ext_sources WHERE source_id='J5'").get() as Record<string, unknown> | undefined;
  assert.ok(row);
  assert.equal(row.source_id, "J5");
  assert.equal(row.name, "地域おこし協力隊（浜松市）");
  assert.equal(row.operator, "浜松市");
  assert.equal(row.listing_url, YAMAIKI_URL);
  assert.equal(row.method, "selector");
  assert.equal(row.terms_status, "conditional");
  assert.equal(row.enabled, 1);
});
