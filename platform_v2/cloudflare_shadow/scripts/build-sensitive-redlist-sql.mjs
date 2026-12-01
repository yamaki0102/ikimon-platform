import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const BASE = "https://ikilog.biodic.go.jp/rdbdata/files/";
const SOURCES = [
  ["redlist2020/redlist2020_chiirui.csv", "e326dcb3cd769c5c1447780da6bd8e7fc5829852cba63af39ec6656311c68be5", "utf-8"],
  ["redlist2020/redlist2020_hachurui.csv", "2194bfe28fa413430ae970767a64db565e59750403b97b10485314696cad958b", "utf-8"],
  ["redlist2020/redlist2020_honyurui.csv", "7f1534a280da812102282204047663ccc04291a6943225a31712e89d5682f4ed", "utf-8"],
  ["redlist2020/redlist2020_ikansoku.csv", "4a8988bf15d24a1f159bc12bfb35ac448d1024979cd0deffdc9809f60c3f4b06", "utf-8"],
  ["redlist2020/redlist2020_invertebrate.csv", "cc7e19f24cfe6bbe991e5ba009cd7afacddb72607e4c2b3d07324c3104343885", "shift_jis"],
  ["redlist2020/redlist2020_kairui.csv", "0731ae4ed0340492aede7ae528acb8dc057cb880b6acc12cf1155888e3e9f8db", "shift_jis"],
  ["redlist2020/redlist2020_kinrui.csv", "6610b284901a8145024a8f40fdb78e447ea5062f42cb1fd24927b8ec36ddd4c6", "utf-8"],
  ["redlist2020/redlist2020_kontyurui.csv", "deec946b9fa414a9a0a9ae798eec6994cc6212d5dcc3283faa42432c68acdfc5", "utf-8"],
  ["redlist2020/redlist2020_ryouseirui.csv", "a10c9ed7a8fe80de9d0a6099a1bb91b0e9cb22c96ff3807c38faeff6d8dc63e4", "utf-8"],
  ["redlist2020/redlist2020_sentairui.csv", "a4211bb32188525f1ffe9dc0cad15f5a9aaf6e52c3ee79d38065ef999dab0b5a", "utf-8"],
  ["redlist2020/redlist2020_sorui.csv", "226509d245d41cf602c9ae9abb0bd27eda4f76374c47e9f87ab1971e1e0d826e", "shift_jis"],
  ["redlist2020/redlist2020_tansuigyorui.csv", "aa19808c8a6ea69237a18a61ca73ee0be4adbef2b67b403d38f1338aa8b8edef", "utf-8"],
  ["redlist2020/redlist2020_tyorui.csv", "d7b4f1ff5821c014f6de815803691398c7b11f214a42e8a4b19722828af27565", "utf-8"],
  ["redlist2017/kaiyo/redlist2017kaiyo_gyorui.csv", "0f779f9f607cb644cd5c51b2a52fbe649d1cfb38968fc1ce3ff668e9511c12fb", "shift_jis"],
  ["redlist2017/kaiyo/redlist2017kaiyo_koukakurui.csv", "a058c22b5a5edf7a7f045039738773af833b00a2cf45e18597b738e1f9610d0c", "shift_jis"],
  ["redlist2017/kaiyo/redlist2017kaiyo_nantai.csv", "550bc1d211ee5ee74ce98aa664e09c6cbd81b72832c122b08ec12c79fff978a6", "shift_jis"],
  ["redlist2017/kaiyo/redlist2017kaiyo_sangorui.csv", "ee4f5b5e322ba4a68a5b0613bb2a5f3b523bf65827f0b5cb7450195eba82b68c", "shift_jis"],
  ["redlist2017/kaiyo/redlist2017kaiyo_sonotamusekitsui.csv", "ffae3d8095905c1458ee11ba6f39b8b6675c0aec8e44d15d24b1c6deaa740db2", "shift_jis"],
];
const VERSION = "moe-redlist-2020-v1";
const SOURCE_NOTE = `MOE Japan Red List 2020 (+Marine Red List 2017) via ${BASE} fetched 2026-11-30; CR/EN/CR+EN=withhold, VU=coarse`;

const nameKeyOf = (value) => (value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

const parseCsv = (text) => {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
};

const tierOfCategory = (category) => {
  const c = category.normalize("NFKC").replace(/\s+/gu, "");
  const code = /\((CR\+EN|CR|EN|VU)\)/u.exec(c)?.[1];
  if (code === "CR" || code === "EN" || code === "CR+EN") return "withhold";
  if (code === "VU") return "coarse";
  return null;
};

const RANK_MARKERS = new Set(["var.", "subsp.", "ssp.", "f.", "forma", "subvar.", "nothosubsp."]);
const stripAuthor = (sci) => {
  const tokens = sci.trim().split(/\s+/u);
  const out = [tokens[0]];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (RANK_MARKERS.has(t) && tokens[i + 1] && /^[a-z][a-z-]+$/u.test(tokens[i + 1])) { out.push(t); continue; }
    if (/^[a-z][a-z-]+$/u.test(t) && (i === 1 || RANK_MARKERS.has(tokens[i - 1]) || /^[a-z][a-z-]+$/u.test(tokens[i - 1]))) out.push(t);
    else break;
  }
  return out.join(" ");
};
const stripParen = (name) => name.replace(/[（(][^）)]*[）)]/gu, "").trim();

const [dir, outPath = path.join("migrations", "observations", "0095_sensitive_redlist_moe2020.sql")] = process.argv.slice(2);
if (!dir) throw new Error("usage: node build-sensitive-redlist-sql.mjs <dir with files at SOURCES relative paths> [out.sql]");

const keys = new Map();
const speciesSeen = new Set();
const add = (key, tier) => {
  if (!key) return;
  if (tier === "withhold" || !keys.has(key)) keys.set(key, tier);
};
for (const [rel, sha, enc] of SOURCES) {
  const buf = readFileSync(path.join(dir, rel));
  const digest = createHash("sha256").update(buf).digest("hex");
  if (digest !== sha) throw new Error(`sha256 mismatch ${rel}: ${digest}`);
  const rows = parseCsv(new TextDecoder(enc).decode(buf).replace(/^﻿/u, "")).slice(1);
  for (const r of rows) {
    const tier = tierOfCategory(r[0] ?? "");
    if (!tier) continue;
    const wa = (r[2] ?? "").trim();
    const sci = (r[3] ?? "").trim();
    speciesSeen.add(`${wa}|${sci}`);
    add(nameKeyOf(wa), tier);
    add(nameKeyOf(stripParen(wa)), tier);
    add(nameKeyOf(sci), tier);
    if (sci) add(nameKeyOf(stripAuthor(sci)), tier);
  }
}

const lit = (s) => `'${s.replace(/'/gu, "''")}'`;
const entries = [...keys.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const statements = [
  `INSERT OR IGNORE INTO gbif_sensitive_list_versions (list_version, source_note, status, activated_at) SELECT ${lit(VERSION)}, ${lit(SOURCE_NOTE)}, CASE WHEN EXISTS (SELECT 1 FROM gbif_sensitive_list_versions WHERE status = 'active') THEN 'draft' ELSE 'active' END, CASE WHEN EXISTS (SELECT 1 FROM gbif_sensitive_list_versions WHERE status = 'active') THEN NULL ELSE CURRENT_TIMESTAMP END;`,
];
let chunk = [], bytes = 0;
const flush = () => {
  if (!chunk.length) return;
  statements.push(`INSERT OR IGNORE INTO gbif_sensitive_taxa (list_version, name_key, tier) VALUES ${chunk.join(", ")};`);
  chunk = []; bytes = 0;
};
for (const [key, tier] of entries) {
  const v = `(${lit(VERSION)}, ${lit(key)}, '${tier}')`;
  const size = Buffer.byteLength(v) + 2;
  if (chunk.length >= 500 || bytes + size > 60000) flush();
  chunk.push(v); bytes += size;
}
flush();
writeFileSync(outPath, statements.join("\n") + "\n");
const count = (t) => entries.filter(([, x]) => x === t).length;
console.log(JSON.stringify({ species: speciesSeen.size, keys: entries.length, withhold: count("withhold"), coarse: count("coarse"), statements: statements.length }));
