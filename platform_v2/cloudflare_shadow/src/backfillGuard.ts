/**
 * Shared input-fingerprint guard for scheduled backfills.
 *
 * Each input table contributes one component that records which change signal
 * was used, so a change of method also changes the fingerprint:
 *   - `updated_at` column: `table:updated_at:<COUNT>:<MAX(updated_at)>`
 *   - no `updated_at`, rowid: `table:rowid:<COUNT>:<MAX(rowid)>`
 *   - no `updated_at`, no rowid: `table:count:<COUNT>`
 *
 * A table-level failure (missing table, unreadable column, ...) drops only that
 * table's component and keeps the rest, so one unsupported input does not
 * disable the guard for every backfill. Only a failure to reach the database
 * itself fails the whole computation, and callers fail open (run the backfill)
 * exactly as before.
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

type FingerprintRow = { c: number | string | null; m: string | number | null };

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

const countText = (row: FingerprintRow | null): string => {
  const count = Number(row?.c ?? 0);
  return Number.isFinite(count) ? String(count) : "0";
};

const maxText = (row: FingerprintRow | null): string => (row?.m === null || row?.m === undefined ? "" : String(row.m));

const isMissingColumn = (error: unknown, column: string): boolean => {
  const withMessage = error as { message?: unknown } | null;
  const message =
    error instanceof Error
      ? error.message
      : typeof withMessage?.message === "string"
        ? withMessage.message
        : String(error ?? "");
  return new RegExp(`no such column[:,]?\\s*["']?${column}["']?`, "i").test(message);
};

/** `undefined` means PRAGMA is unavailable, `null` means the table is not there. */
async function readColumns(db: BackfillGuardDb, table: string): Promise<string[] | null | undefined> {
  try {
    const rows = (await db.prepare(`PRAGMA table_info(${table})`).all<{ name?: unknown }>()).results ?? [];
    if (rows.length === 0) return null;
    return rows.map((row) => String(row.name ?? ""));
  } catch {
    return undefined;
  }
}

async function updatedAtPart(db: BackfillGuardDb, table: string): Promise<string> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS c, MAX(updated_at) AS m FROM ${table}`)
    .first<FingerprintRow>();
  return `${table}:updated_at:${countText(row)}:${maxText(row)}`;
}

async function rowidPart(db: BackfillGuardDb, table: string): Promise<string | null> {
  try {
    const row = await db
      .prepare(`SELECT COUNT(*) AS c, MAX(rowid) AS m FROM ${table}`)
      .first<FingerprintRow>();
    return `${table}:rowid:${countText(row)}:${maxText(row)}`;
  } catch {
    // A WITHOUT ROWID table has no rowid, so fall back to the count alone.
  }
  try {
    const row = await db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).first<FingerprintRow>();
    return `${table}:count:${countText(row)}`;
  } catch {
    return null;
  }
}

async function tableFingerprintPart(db: BackfillGuardDb, table: string): Promise<string | null> {
  if (!IDENTIFIER.test(table)) return null;
  const columns = await readColumns(db, table);
  if (columns === null) return null;
  if (columns) {
    try {
      return columns.includes("updated_at") ? await updatedAtPart(db, table) : await rowidPart(db, table);
    } catch {
      return null;
    }
  }
  // PRAGMA is unavailable. Probe the columns directly and only fall through
  // when the failure is specifically the missing `updated_at` column.
  try {
    return await updatedAtPart(db, table);
  } catch (error) {
    if (!isMissingColumn(error, "updated_at")) return null;
  }
  return await rowidPart(db, table);
}

export async function computeInputFingerprint(
  db: BackfillGuardDb,
  tables: readonly string[],
): Promise<string> {
  // A database that cannot even answer this is fatal; callers then fail open.
  await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
  const parts: string[] = [];
  for (const table of tables) {
    const part = await tableFingerprintPart(db, table);
    if (part !== null) parts.push(part);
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
