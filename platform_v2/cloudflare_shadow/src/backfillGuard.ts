/**
 * Shared input-fingerprint guard for scheduled backfills.
 *
 * The fingerprint is stored in `backfill_state`. When the table (or the
 * `updated_at` column on an input table) is unavailable, callers fall back to
 * running the backfill exactly as before.
 */
export type BackfillGuardStatement = {
  bind(...values: unknown[]): BackfillGuardStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run?(): Promise<unknown>;
};

export type BackfillGuardDb = {
  prepare(query: string): BackfillGuardStatement;
};

type FingerprintRow = { c: number | string | null; m: string | null };

export async function computeInputFingerprint(
  db: BackfillGuardDb,
  tables: readonly string[],
): Promise<string> {
  const parts: string[] = [];
  for (const table of tables) {
    const row = await db
      .prepare(`SELECT COUNT(*) AS c, MAX(updated_at) AS m FROM ${table}`)
      .first<FingerprintRow>();
    const count = Number(row?.c ?? 0);
    const max = row?.m ?? null;
    parts.push(`${table}:${count}:${max ?? ""}`);
  }
  return parts.join("|");
}

export async function readBackfillFingerprint(
  db: BackfillGuardDb,
  key: string,
): Promise<string | null> {
  try {
    const row = await db
      .prepare("SELECT value FROM backfill_state WHERE key = ?")
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function writeBackfillFingerprint(
  db: BackfillGuardDb,
  key: string,
  value: string,
  nowIso: string,
): Promise<void> {
  try {
    await db
      .prepare(
        "INSERT INTO backfill_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .bind(key, value, nowIso)
      .run?.();
  } catch {
    // A guard write failure must never break the backfill itself.
  }
}

export async function backfillShouldRun(
  db: BackfillGuardDb,
  key: string,
  tables: readonly string[],
): Promise<{ run: boolean; fingerprint: string }> {
  let fingerprint: string;
  try {
    fingerprint = await computeInputFingerprint(db, tables);
  } catch {
    return { run: true, fingerprint: "" };
  }
  const stored = await readBackfillFingerprint(db, key);
  return { run: stored !== fingerprint, fingerprint };
}
