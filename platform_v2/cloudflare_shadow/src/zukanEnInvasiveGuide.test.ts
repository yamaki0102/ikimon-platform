import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { listInvasiveSpecies } from "../../src/services/invasiveSpeciesCatalog";
import { renderInvasiveDetailDocument, renderInvasiveListDocument, renderInvasiveNotFoundDocument } from "../../src/ui/invasiveSpeciesPages";

const KANA = /[぀-ヿ]/;
const CAPTURE_SHEET_MARKER = '<input class="global-record-input"';
const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

const visibleText = (html: string): string => {
  const cut = html.indexOf(CAPTURE_SHEET_MARKER);
  assert.ok(cut > 0, "capture sheet marker present");
  let out = html.slice(0, cut).replace(/<style[\s\S]*?<\/style>/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const attrs = [...out.matchAll(/\b(?:aria-label|placeholder|title|alt)="([^"]*)"/g)].map((m) => m[1]).join(" ");
  out = out.replace(/<[^>]+>/g, " ");
  return `${out} ${attrs}`;
};

const assertNoJapanese = (html: string, label: string): void => {
  const text = visibleText(html);
  const m = KANA.exec(text);
  assert.equal(m, null, `${label}: kana near "${m ? text.slice(Math.max(0, m.index - 60), m.index + 40) : ""}"`);
  const k = /[㐀-鿿]/.exec(text);
  assert.equal(k, null, `${label}: kanji near "${k ? text.slice(Math.max(0, k.index - 60), k.index + 40) : ""}"`);
};

test("English invasive guide list and every detail page have no Japanese UI text", () => {
  for (const lang of ["en", "es", "pt-BR"] as const) {
    const list = renderInvasiveListDocument({ basePath: "", lang, currentPath: "/en/learn/invasive-species" });
    assertNoJapanese(list, `list ${lang}`);
    assert.match(list, /Safety notes for finding an invasive species/);
    assert.match(list, /Ministry of the Environment, List of Designated Invasive Alien Species \(Japanese\)/);
  }
  for (const item of listInvasiveSpecies()) {
    const detail = renderInvasiveDetailDocument({ basePath: "", lang: "en", item, currentPath: `/en/learn/invasive-species/${item.slug}` });
    assertNoJapanese(detail, `detail ${item.slug}`);
    assert.match(detail, new RegExp(`<h2>${item.scientificName}</h2>`));
    assert.match(detail, /Open the official source \(Japanese\)/);
    assert.match(detail, /Care when recording/);
    assert.match(detail, /Whom to follow/);
  }
  assertNoJapanese(renderInvasiveNotFoundDocument({ basePath: "", lang: "en", currentPath: "/en/learn/invasive-species/nope" }), "not found");
});

test("Japanese invasive guide output is byte-identical to the pre-change render", () => {
  const items = new Map(listInvasiveSpecies().map((i) => [i.slug, i]));
  const ja = (slug: string): string => renderInvasiveDetailDocument({ basePath: "", lang: "ja", item: items.get(slug)!, currentPath: `/learn/invasive-species/${slug}?lang=ja` });
  assert.equal(sha(renderInvasiveListDocument({ basePath: "", lang: "ja", currentPath: "/learn/invasive-species?lang=ja" })), "a2e1c8c208a46195e65f00720dd969b6228575eee479528037ca7d9f099ede18");
  assert.equal(sha(ja("bombus-terrestris")), "d57d657e1e2ea5cbfb23683f1a899dc605b6b5084ce69ab0b6ad1a26925f34aa");
  assert.equal(sha(ja("myocastor-coypus")), "bd7252ac422ae8f43934d9cfdf355a4b419e832f3624735cbd7e8c4f2448da62");
  assert.equal(sha(renderInvasiveNotFoundDocument({ basePath: "", lang: "ja", currentPath: "/learn/invasive-species/nope?lang=ja" })), "fc263d8addeed5a317aefa87bb69921d2711d6f5417c1cad76e5ac8506aa6766");
});
