type Stmt = { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> } };
export type PlaceWorkWindowDb = { prepare(sql: string): Stmt };

export type PlaceWorkWindowDeps = { readonly db: PlaceWorkWindowDb | null | undefined };
export type PlaceWorkWindowRecord = {
  recordId: string;
  observedAt: string;
  taxonLabel: string | null;
  membershipState: string;
};
export type PlaceWorkWindowRead = {
  placeId: string;
  startedAt: string;
  endedAt: string;
  after: PlaceWorkWindowRecord[];
  before: PlaceWorkWindowRecord[];
};
export type WorkWindow = {
  startedAt: string;
  endedAt: string;
  startedAtMs: number;
  endedAtMs: number;
};

const DAY_MS = 86_400_000;
const WINDOW_MS = 14 * DAY_MS;
const ROW_LIMIT = 200;

type MembershipRow = {
  record_id: string;
  observed_at: string;
  taxon_label: string | null;
  membership_state: string;
};

const rows = async <T>(db: PlaceWorkWindowDb | null | undefined, sql: string, ...binds: unknown[]): Promise<T[]> => {
  if (!db) return [];
  try { return ((await db.prepare(sql).bind(...binds).all<T>()).results ?? []) as T[]; } catch { return []; }
};

export function parseWorkWindow(startedAt: string | null | undefined, endedAt: string | null | undefined): WorkWindow | null {
  if (!startedAt || !endedAt) return null;
  const startedAtMs = Date.parse(startedAt);
  const endedAtMs = Date.parse(endedAt);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs <= startedAtMs) return null;
  return { startedAt, endedAt, startedAtMs, endedAtMs };
}

export type PlaceWorkWindowResponse = {
  status: number;
  body: Record<string, unknown>;
};

async function isPublicWorkWindowPlace(deps: PlaceWorkWindowDeps, placeId: string): Promise<boolean> {
  if (!placeId) return false;
  const found = await rows<{ place_id: string }>(
    deps.db,
    `SELECT place_id FROM places WHERE place_id = ?1 AND public_profile_status = 'published' LIMIT 1`,
    placeId,
  );
  return found.length > 0;
}

const RECORDS_SQL = `SELECT m.record_id AS record_id,
       o.observed_at AS observed_at,
       o.taxon_label AS taxon_label,
       m.membership_state AS membership_state
  FROM record_place_memberships m
  JOIN observations o ON o.observation_id = m.record_id
 WHERE m.place_id = ?1
   AND m.removed_at IS NULL
   AND m.membership_state IN ('confirmed', 'candidate')
   AND m.public_precision = 'place'
   AND o.visibility = 'public'
   AND o.emergency_hidden = 0
   AND o.observed_at >= ?2
   AND o.observed_at < ?3
   AND EXISTS (
     SELECT 1 FROM observation_data_rights rights
      WHERE rights.visit_id = o.observation_id
        AND rights.withdrawal_status = 'active'
        AND rights.record_consent IN ('public_summary', 'external_export')
   )
   AND EXISTS (
     SELECT 1 FROM readmodel_public_observations rm
      WHERE rm.observation_id = m.record_id
   )
 ORDER BY o.observed_at ASC, m.record_id ASC
 LIMIT ${ROW_LIMIT}`;

const toRecord = (row: MembershipRow): PlaceWorkWindowRecord => ({
  recordId: String(row.record_id),
  observedAt: String(row.observed_at),
  taxonLabel: row.taxon_label === null || row.taxon_label === undefined ? null : String(row.taxon_label),
  membershipState: String(row.membership_state),
});

export async function readPlaceWorkWindow(
  deps: PlaceWorkWindowDeps,
  placeId: string,
  window: WorkWindow,
): Promise<PlaceWorkWindowRead | null> {
  if (!placeId) return null;
  const db = deps.db;
  const after = await rows<MembershipRow>(
    db,
    RECORDS_SQL,
    placeId,
    new Date(window.endedAtMs).toISOString(),
    new Date(window.endedAtMs + WINDOW_MS).toISOString(),
  );
  const before = await rows<MembershipRow>(
    db,
    RECORDS_SQL,
    placeId,
    new Date(window.startedAtMs - WINDOW_MS).toISOString(),
    new Date(window.startedAtMs).toISOString(),
  );
  return {
    placeId,
    startedAt: window.startedAt,
    endedAt: window.endedAt,
    after: after.map(toRecord),
    before: before.map(toRecord),
  };
}

export async function handlePlaceWorkWindow(
  deps: PlaceWorkWindowDeps,
  placeId: string,
  startedAt: string | null | undefined,
  endedAt: string | null | undefined,
): Promise<PlaceWorkWindowResponse> {
  const window = parseWorkWindow(startedAt, endedAt);
  if (!window) return { status: 400, body: { ok: false, error: "invalid_window" } };
  if (!(await isPublicWorkWindowPlace(deps, placeId))) return { status: 404, body: { ok: false } };
  const read = await readPlaceWorkWindow(deps, placeId, window);
  if (!read) return { status: 404, body: { ok: false } };
  return { status: 200, body: { ok: true, ...read } };
}
