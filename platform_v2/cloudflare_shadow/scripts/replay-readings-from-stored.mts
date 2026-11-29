import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { READING_REPLAY_SELECT_SQL, buildReadingReplay, replayTableCounts, type ReadingReplayRow } from "../src/readingReplay";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const out = outIndex >= 0 ? args[outIndex + 1] : null;
if (outIndex >= 0 && !out) throw new Error("usage: [--dry-run] [--out <file.sql>] [--env production]");
const envIndex = args.indexOf("--env");
const wranglerEnv = envIndex >= 0 ? args[envIndex + 1]! : "production";

function d1Select<T>(sql: string): T[] {
  if (!/^\s*SELECT\b/iu.test(sql)) throw new Error("only_select_allowed");
  const bin = path.join(path.dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin", "wrangler.js");
  const result = spawnSync(process.execPath, [bin, "d1", "execute", "OBS_DB", "--remote", "--env", wranglerEnv, "--json", "--command", sql.replace(/\s+/gu, " ")], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`wrangler_failed:${(result.stderr || result.stdout).slice(0, 400)}`);
  return (JSON.parse(result.stdout) as Array<{ results?: T[] }>)[0]?.results ?? [];
}

const rows = d1Select<ReadingReplayRow>(READING_REPLAY_SELECT_SQL);
const assets = new Map<string, string[]>();
for (let i = 0; i < rows.length; i += 40) {
  const ids = rows.slice(i, i + 40).map((row) => `'${row.observation_id.replace(/'/gu, "''")}'`).join(",");
  for (const asset of d1Select<{ observation_id: string; asset_id: string }>(
    `SELECT observation_id, asset_id FROM asset_ledger WHERE processing_state = 'uploaded' AND mime LIKE 'image/%' AND observation_id IN (${ids})`,
  )) assets.set(asset.observation_id, [...(assets.get(asset.observation_id) ?? []), asset.asset_id]);
}

const statements: string[] = [];
const skipped: Record<string, number> = {};
let records = 0;
for (const row of rows) {
  const result = await buildReadingReplay(row, assets.get(row.observation_id) ?? []);
  if (!result.ok) {
    skipped[result.reason] = (skipped[result.reason] ?? 0) + 1;
    continue;
  }
  records += 1;
  statements.push(...result.statements);
}
console.log(JSON.stringify({ candidates: rows.length, records, skipped, statements: statements.length, byTable: replayTableCounts(statements) }, null, 2));
if (out) {
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(path.resolve(out), `${statements.join("\n")}\n`);
  console.log(`wrote ${path.resolve(out)}`);
} else console.log(`dry-run sample:\n${statements.slice(0, 4).join("\n").slice(0, 1500)}`);
