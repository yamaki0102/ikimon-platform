import assert from "node:assert/strict";
import test from "node:test";
import { isBroadName, organismNames, taxonNoteFailures } from "./recordTaxonHighlight.js";

test("a taxon fact is one plain です/ます sentence without numbers, frequency, taste, use or hedging", () => {
  for (const ok of ["幼虫はシロツメクサなどマメ科の葉を食べます。", "空中で静止するホバリングが得意です。", "オスは飛ぶときにチキチキと音を立てます。"]) assert.deepEqual(taxonNoteFailures(ok), [], ok);
  for (const bad of [
    "成虫は夏から秋にかけて水田でよく見かけます。", "葉を閉じて眠るような動きをします。", "花の蜜は甘い味がします。", "サラダの彩りに利用されます。",
    "世界で最も珍しい種です。", "翅に3つの斑点があります。", "幼虫は葉を食べる", "草です。", "毒があるので危険です。", "幼虫は葉を食べます。成虫は花の蜜を吸います。",
  ]) assert.ok(taxonNoteFailures(bad).length > 0, bad);
});

test("names that are places, states or too broad never ask for a taxon fact", () => {
  for (const name of ["草地", "雑草類", "水草類", "広葉樹類", "双子葉植物", "シソ科の植物", "イネ科草本"]) assert.equal(isBroadName(name), true, name);
  for (const name of ["モンキチョウ", "アカトンボ類", "イネ科", "タンポポ属", "スズメの仲間", "ヒラタアブ類"]) assert.equal(isBroadName(name), false, name);
});

test("only the primary organism is asked for a taxon fact", () => {
  const item = (itemId: string, vernacular: string) => ({ itemId, kind: "organism" as const, state: "ai_read" as const, code: null, labelJa: null, observationId: itemId, name: { vernacular, scientific: null, rank: null }, locator: { kind: "full" as const } });
  const place = { place_type: null, contact_surface: null, surrounding_cover: null, environment_condition: null, human_change: null };
  const reading = { recordId: "r", analyzed: true, media: [], recordLevel: { found: [item("a", "ヒメハマキガ科"), item("b", "キク科")], place, placeRead: false } };
  assert.deepEqual(organismNames(reading), ["ヒメハマキガ科"]);
  assert.deepEqual(organismNames({ ...reading, primaryItemId: "b" }), ["キク科"]);
});
