import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import {
  CORE_NULL_PLACE_PUBLICATIONS_SQL,
  buildObservationPublicationPlaceBackfillSql,
  decideObservationPublicationPlaceBackfill,
  isValidPlaceId,
  type ObservationPlaceEvidence,
  type PublicationNullPlaceRow,
} from "../src/zukanObservationPublicationPlaceBackfill";

type Args = {
  coreSnapshot: string | null;
  obsSnapshot: string | null;
  coreD1: string | null;
  obsD1: string | null;
  outDir: string;
};

type ObsEvidenceSnapshotRow = {
  observation_id: string;
  place_id: string;
  source: "civic" | "membership";
};

function parseArgs(argv: string[]): Args {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith("--")) {
      throw new Error("usage: (--core-snapshot <file> --obs-snapshot <file> | --core-d1 <db> --obs-d1 <db>) --out-dir <dir>");
    }
    const value = argv[i + 1];
    if (!value) throw new Error(`missing_value:${key}`);
    values.set(key, value);
    i += 1;
  }
  const outDir = values.get("--out-dir");
  const coreSnapshot = values.get("--core-snapshot") ?? null;
  const obsSnapshot = values.get("--obs-snapshot") ?? null;
  const coreD1 = values.get("--core-d1") ?? null;
  const obsD1 = values.get("--obs-d1") ?? null;
  if (!outDir || (!coreSnapshot && !coreD1) || (!obsSnapshot && !obsD1)) {
    throw new Error("invalid_arguments: --out-dir, core source, and obs source are required");
  }
  return {
    coreSnapshot: coreSnapshot ? path.resolve(coreSnapshot) : null,
    obsSnapshot: obsSnapshot ? path.resolve(obsSnapshot) : null,
    coreD1,
    obsD1,
    outDir: path.resolve(outDir),
  };
}

function d1Select<T>(database: string, sql: string): T[] {
  if (!/^\s*SELECT\b/iu.test(sql)) throw new Error("only_select_allowed");
  const wranglerBin = path.join(path.dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin", "wrangler.js");
  const result = spawnSync(
    process.execPath,
    [wranglerBin, "d1", "execute", database, "--remote", "--json", "--command", sql.replace(/\s+/gu, " ")],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error(`wrangler_failed:${result.stderr?.slice(0, 300)}`);
  const parsed = JSON.parse(result.stdout) as Array<{ results?: T[] }>;
  return parsed[0]?.results ?? [];
}

function sqlLiteralList(ids: readonly string[]): string {
  return ids.map((id) => `'${id.replace(/'/g, "''")}'`).join(", ");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(args.outDir, { recursive: true });

  const coreRows: PublicationNullPlaceRow[] = args.coreSnapshot
    ? JSON.parse(await readFile(args.coreSnapshot, "utf8"))
    : d1Select<PublicationNullPlaceRow>(args.coreD1!, CORE_NULL_PLACE_PUBLICATIONS_SQL);

  const evidenceMap = new Map<string, ObservationPlaceEvidence>();
  const ensure = (obsId: string): ObservationPlaceEvidence => {
    let entry = evidenceMap.get(obsId);
    if (!entry) {
      entry = { civicPlaceIds: [], membershipPlaceIds: [] };
      evidenceMap.set(obsId, entry);
    }
    return entry;
  };

  if (args.obsSnapshot) {
    const obsRows = JSON.parse(await readFile(args.obsSnapshot, "utf8")) as ObsEvidenceSnapshotRow[];
    for (const row of obsRows) {
      if (!row.observation_id || !isValidPlaceId(row.place_id)) continue;
      if (row.source === "membership") ensure(row.observation_id).membershipPlaceIds.push(row.place_id.trim());
      else ensure(row.observation_id).civicPlaceIds.push(row.place_id.trim());
    }
  } else if (coreRows.length > 0) {
    const obsIds = [...new Set(coreRows.map((r) => r.observation_id))];
    for (let offset = 0; offset < obsIds.length; offset += 80) {
      const chunk = obsIds.slice(offset, offset + 80);
      const list = sqlLiteralList(chunk);
      const civicRows = d1Select<{ observation_id: string; place_id: string }>(
        args.obsD1!,
        `SELECT c.visit_id AS observation_id, p.place_id AS place_id FROM civic_observation_contexts c JOIN places p ON p.place_id = c.field_id WHERE c.visit_id IN (${list}) AND p.valid_to IS NULL AND p.superseded_by_place_id IS NULL`,
      );
      for (const r of civicRows) {
        if (r.observation_id && isValidPlaceId(r.place_id)) ensure(r.observation_id).civicPlaceIds.push(r.place_id.trim());
      }
      try {
        const memRows = d1Select<{ observation_id: string; place_id: string }>(
          args.obsD1!,
          `SELECT m.record_id AS observation_id, p.place_id AS place_id FROM record_place_memberships m JOIN places p ON p.place_id = m.place_id WHERE m.record_id IN (${list}) AND m.membership_state = 'confirmed' AND m.is_primary = 1 AND m.removed_at IS NULL AND p.valid_to IS NULL AND p.superseded_by_place_id IS NULL`,
        );
        for (const r of memRows) {
          if (r.observation_id && isValidPlaceId(r.place_id)) ensure(r.observation_id).membershipPlaceIds.push(r.place_id.trim());
        }
      } catch {
      }
    }
  }

  const nowMs = Date.now();
  const { decisions, summary } = decideObservationPublicationPlaceBackfill(coreRows, evidenceMap);
  const sql = buildObservationPublicationPlaceBackfillSql(decisions, nowMs);

  await writeFile(path.join(args.outDir, "plan.json"), JSON.stringify({ generatedAt: new Date(nowMs).toISOString(), summary, decisions }, null, 2));
  await writeFile(path.join(args.outDir, "backfill.sql"), sql);
  console.log(JSON.stringify({ outDir: args.outDir, summary }));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
