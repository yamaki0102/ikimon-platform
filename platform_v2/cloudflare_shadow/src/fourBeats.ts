// Four-beats assembly for the post-capture face (experience unit 1, 2026-12-17).
// Beat 1: the record itself. Beat 2: one fact from the place's past records (counted, no AI).
// Beat 3: the adopted scene-findings viewpoint (interpretation layer, stored in R2).
// Beat 4: navigation (last year's record at this place / take another).
// Missing material removes the beat silently; nothing is explained to the poster.
import { SCENE_FINDINGS_PREFIX, pickSceneBeat, type SceneFindings } from "./sceneFindings";
import type { Env } from "./core/env";
import { hasPendingPiiFlagForRecord, listReleasedQuestionIds } from "./photoFindingReleases";

interface Stmt {
  bind(...values: (string | number | null)[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
export interface FourBeatsDb { prepare(query: string): Stmt }
export interface FourBeatsBucket { get(key: string): Promise<{ text(): Promise<string> } | null> }

export type FourBeats = {
  recordId: string;
  observedDate: string;
  placeId: string | null;
  placeName: string | null;
  beat2: { text: string; pastRecordId: string | null; pastDate: string } | null;
  beat3: { text: string } | null;
  beat3Pending: boolean;
  timeline: { years: { year: number; count: number }[] } | null;
  pastRecordHref: string | null;
};

const fmtDate = (iso: string): string => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : iso.slice(0, 10);
};


async function loadSceneBeatGate(db: FourBeatsDb, recordId: string): Promise<{ releasedQuestions: ReadonlySet<string>; piiPending: boolean }> {
  const gateDb = db as unknown as Env["OBS_DB"];
  const released = await listReleasedQuestionIds(gateDb);
  const piiPending = await hasPendingPiiFlagForRecord(gateDb, recordId);
  return { releasedQuestions: new Set(released.map((q) => q.toLowerCase())), piiPending };
}

export async function loadFourBeats(db: FourBeatsDb, bucket: FourBeatsBucket, recordId: string, ownerUserId: string): Promise<FourBeats | null> {
  const rec = await db.prepare(
    "SELECT observation_id, owner_user_id, observed_at FROM observations WHERE observation_id = ?",
  ).bind(recordId).first<{ observation_id: string; owner_user_id: string; observed_at: string }>().catch(() => null);
  if (!rec || rec.owner_user_id !== ownerUserId) return null;
  const observedDate = String(rec.observed_at ?? "");

  let placeId: string | null = null;
  let placeName: string | null = null;
  const membership = await db.prepare(
    `SELECT m.place_id AS place_id, p.canonical_name AS name
       FROM record_place_memberships m JOIN places p ON p.place_id = m.place_id
      WHERE m.record_id = ? AND m.removed_at IS NULL AND m.membership_state IN ('candidate', 'confirmed')
      ORDER BY CASE m.membership_state WHEN 'confirmed' THEN 0 ELSE 1 END, m.created_at ASC LIMIT 1`,
  ).bind(recordId).first<{ place_id: string; name: string }>().catch(() => null);
  if (membership) { placeId = String(membership.place_id); placeName = String(membership.name); }

  let beat2: FourBeats["beat2"] = null;
  let timeline: FourBeats["timeline"] = null;
  let pastRecordHref: string | null = null;
  if (placeId) {
    const past = await db.prepare(
      `SELECT m.record_id AS record_id, r.observed_at AS observed_at, r.taxon_label AS taxon_label
         FROM record_place_memberships m
         JOIN readmodel_public_observations r ON r.observation_id = m.record_id
        WHERE m.place_id = ? AND m.membership_state = 'confirmed' AND m.removed_at IS NULL AND m.record_id <> ?
        ORDER BY r.observed_at DESC LIMIT 60`,
    ).bind(placeId, recordId).all<{ record_id: string; observed_at: string; taxon_label: string | null }>().catch(() => ({ results: [] as { record_id: string; observed_at: string; taxon_label: string | null }[] }));
    const rows = past.results ?? [];
    if (rows.length > 0) {
      const byYear = new Map<number, number>();
      for (const r of rows) {
        const y = Number(String(r.observed_at).slice(0, 4));
        if (Number.isFinite(y) && y > 0) byYear.set(y, (byYear.get(y) ?? 0) + 1);
      }
      const thisYear = Number(observedDate.slice(0, 4));
      if (Number.isFinite(thisYear) && thisYear > 0) byYear.set(thisYear, (byYear.get(thisYear) ?? 0) + 1);
      timeline = { years: [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count })) };
      const thisMonth = observedDate.slice(5, 7);
      const lastYearSameSeason = rows.find((r) => Number(String(r.observed_at).slice(0, 4)) === thisYear - 1 && String(r.observed_at).slice(5, 7) === thisMonth)
        ?? rows.find((r) => Number(String(r.observed_at).slice(0, 4)) === thisYear - 1)
        ?? rows[0];
      if (lastYearSameSeason) {
        const isLastYear = Number(String(lastYearSameSeason.observed_at).slice(0, 4)) === thisYear - 1;
        const taxon = lastYearSameSeason.taxon_label ? `（${String(lastYearSameSeason.taxon_label)}）` : "";
        beat2 = {
          text: isLastYear
            ? `去年の今ごろ、${fmtDate(String(lastYearSameSeason.observed_at))}にも、この場所で記録が残っています${taxon}。`
            : `${fmtDate(String(lastYearSameSeason.observed_at))}にも、この場所で記録が残っています${taxon}。`,
          pastRecordId: String(lastYearSameSeason.record_id),
          pastDate: String(lastYearSameSeason.observed_at),
        };
        pastRecordHref = `/observations/occ%3A${encodeURIComponent(String(lastYearSameSeason.record_id))}%3A0`;
      }
    }
  }

  let beat3: FourBeats["beat3"] = null;
  let beat3Pending = false;
  try {
    const obj = await bucket.get(`${SCENE_FINDINGS_PREFIX}${recordId}.json`);
    if (obj) {
      const findings = JSON.parse(await obj.text()) as SceneFindings;
      const adopted = (Array.isArray(findings?.adopted) ? findings.adopted : []).filter((f) => f !== null && typeof f === "object" && typeof f.q === "string");
      if (adopted.length > 0) {
        const gate = await loadSceneBeatGate(db, recordId).catch(() => null);
        if (gate && !gate.piiPending) {
          const beat = pickSceneBeat(adopted, gate.releasedQuestions);
          if (beat) beat3 = { text: beat.text };
        }
      }
    } else {
      beat3Pending = true;
    }
  } catch { beat3Pending = true; }

  return { recordId, observedDate, placeId, placeName, beat2, beat3, beat3Pending, timeline, pastRecordHref };
}

export async function loadPlaceSensitiveFlag(db: FourBeatsDb, placeId: string): Promise<{ hasSensitive: boolean; latestConfirmedAt: string | null }> {
  const row = await db.prepare(
    "SELECT has_sensitive_taxon, latest_confirmed_at FROM place_sensitive_flags WHERE place_id = ?",
  ).bind(placeId).first<{ has_sensitive_taxon: number; latest_confirmed_at: string | null }>().catch(() => null);
  return { hasSensitive: Number(row?.has_sensitive_taxon ?? 0) === 1, latestConfirmedAt: row?.latest_confirmed_at ?? null };
}
