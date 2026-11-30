import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { loadAdminIndexForBbox } from "./adminLookup";
import { HIDDEN_VENUE_NAME, orgType } from "./canonicalize";
import type { ExtDb, ExtractedFact } from "./types";
import { sha256Hex } from "./util";
import { normalizeName, resolveVenue } from "./venueResolve";

interface RecordRow {
  record_id: string;
  source_id: string;
  raw_json: string;
  gone_at: string | null;
  name: string;
  operator: string | null;
}

const OFFICIAL_PATTERN = /市|県|財団|公社|協会|役所/;
const day = (iso: string): string => iso.slice(0, 10);

export const jobDedupeKey = (fact: Pick<ExtractedFact, "title" | "organizer_name" | "venue_name">): Promise<string> =>
  sha256Hex(`${normalizeName(fact.title)}|${normalizeName(fact.organizer_name)}|${normalizeName(fact.venue_name)}`);

const PENDING_SQL = `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,s.name,s.operator FROM ext_source_records r
  JOIN ext_sources s ON s.source_id=r.source_id
  WHERE r.kind='job' AND (
    NOT EXISTS (SELECT 1 FROM ext_item_sources i WHERE i.item_kind='job' AND i.record_id=r.record_id)
    OR (r.gone_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_jobs j ON j.job_id=i.item_id
      WHERE i.item_kind='job' AND i.record_id=r.record_id AND j.status!='hidden'
        AND NOT EXISTS (SELECT 1 FROM ext_item_sources i2 JOIN ext_source_records r2 ON r2.record_id=i2.record_id
          WHERE i2.item_kind='job' AND i2.item_id=i.item_id AND r2.gone_at IS NULL)))
    OR (r.gone_at IS NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_jobs j ON j.job_id=i.item_id
      WHERE i.item_kind='job' AND i.record_id=r.record_id AND j.status='hidden'))
  ) ORDER BY r.record_id LIMIT ?`;

export async function runCanonicalizeJobs(db: ExtDb, nowMs: number, limit = 200): Promise<{ records: number; jobs: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const today = new Date(nowMs + 9 * 3600_000).toISOString().slice(0, 10);
  const pending = (await db.prepare(PENDING_SQL).bind(limit).all<RecordRow>()).results;
  const touched = new Set<string>();
  let parsedCount = 0;
  for (const row of pending) {
    let fact: ExtractedFact;
    try { fact = JSON.parse(row.raw_json) as ExtractedFact; } catch { continue; }
    parsedCount++;
    const jobId = `xj_${(await jobDedupeKey(fact)).slice(0, 32)}`;
    const prior = (await db.prepare("SELECT item_id FROM ext_item_sources WHERE item_kind='job' AND record_id=?").bind(row.record_id).all<{ item_id: string }>()).results;
    for (const p of prior) {
      if (p.item_id === jobId) continue;
      await db.prepare("DELETE FROM ext_item_sources WHERE item_kind='job' AND item_id=? AND record_id=?").bind(p.item_id, row.record_id).run();
      touched.add(p.item_id);
    }
    const role = OFFICIAL_PATTERN.test(`${row.operator ?? ""}${row.name}`) ? "official" : "listing";
    await db.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('job',?,?,?) ON CONFLICT(item_kind,item_id,record_id) DO UPDATE SET role=excluded.role")
      .bind(jobId, row.record_id, role).run();
    touched.add(jobId);
  }

  type Linked = { record_id: string; source_id: string; raw_json: string; gone_at: string | null };
  const loaded: { jobId: string; linked: Linked[]; facts: (ExtractedFact | null)[] }[] = [];
  for (const jobId of touched) {
    const linked = (await db.prepare(
      `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
       WHERE i.item_kind='job' AND i.item_id=? ORDER BY (r.gone_at IS NOT NULL), CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id`,
    ).bind(jobId).all<Linked>()).results;
    if (!linked.length) {
      await db.prepare("DELETE FROM ext_jobs WHERE job_id=?").bind(jobId).run();
      continue;
    }
    const facts = linked.map((l): ExtractedFact | null => { try { return JSON.parse(l.raw_json) as ExtractedFact; } catch { return null; } });
    if (!facts[0]) continue;
    loaded.push({ jobId, linked, facts });
  }
  const coords = loaded.map(l => l.facts[0]!).filter(f => typeof f.lat === "number" && typeof f.lng === "number");
  const index = coords.length
    ? await loadAdminIndexForBbox(db, [
      Math.min(...coords.map(f => f.lng!)), Math.min(...coords.map(f => f.lat!)),
      Math.max(...coords.map(f => f.lng!)), Math.max(...coords.map(f => f.lat!)),
    ])
    : null;

  let jobs = 0;
  for (const { jobId, linked, facts } of loaded) {
    const fact = facts[0]!;
    const rep = linked[0]!;
    const live = facts.filter((f, i): f is ExtractedFact => f !== null && linked[i]!.gone_at === null);
    const firstOf = (pick: (f: ExtractedFact) => string | null | undefined): string | null => {
      for (const f of live.length ? live : [fact]) { const v = pick(f)?.trim(); if (v) return v; }
      return null;
    };
    const deadlines = [...new Set(live.map(f => f.apply_deadline?.trim()).filter((v): v is string => Boolean(v)).map(day))].sort();
    const deadline = deadlines[0] ?? null;
    const allGone = linked.every(l => l.gone_at !== null);

    const venue = await resolveVenue(db, fact, index);
    let placeId: string | null = null;
    const venueName = fact.venue_name ? fact.venue_name.normalize("NFKC").trim() : "";
    if (venueName) {
      const hidden = PUBLIC_AREA_LABEL_SENSITIVE_PATTERN.test(venueName);
      const name = hidden ? HIDDEN_VENUE_NAME : venueName;
      const lat = hidden ? null : fact.lat;
      const lng = hidden ? null : fact.lng;
      placeId = `xp_${(await sha256Hex([name, lat ?? "", lng ?? "", venue.admin_unit_id ?? "", venue.city_unit_id ?? "", venue.zukan_place_id ?? ""].join("|"))).slice(0, 32)}`;
      await db.prepare("INSERT OR IGNORE INTO ext_places (place_id,zukan_place_id,name,lat,lng,admin_unit_id,city_unit_id,created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(placeId, venue.zukan_place_id, name, lat, lng, venue.admin_unit_id, venue.city_unit_id, nowIso).run();
    }

    let orgId: string | null = null;
    const orgName = fact.organizer_name ? fact.organizer_name.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
    if (orgName) {
      const norm = normalizeName(orgName);
      orgId = `xo_${(await sha256Hex(`${rep.source_id}|${norm}`)).slice(0, 32)}`;
      await db.prepare("INSERT OR IGNORE INTO ext_orgs (org_id,org_type,display_name,identity_level,created_at,updated_at) VALUES (?,?,?,'unresolved',?,?)")
        .bind(orgId, orgType(orgName), orgName, nowIso, nowIso).run();
      await db.prepare("INSERT OR IGNORE INTO ext_org_keys (org_id,key_type,key_value,source_record_id) VALUES (?,'name_locality',?,?)")
        .bind(orgId, `${norm}|${venue.city_unit_id ?? ""}`, rep.record_id).run();
    }

    const status = allGone ? "hidden" : deadline !== null && deadline < today ? "expired" : "active";
    await db.prepare(
      `INSERT INTO ext_jobs (job_id,org_id,place_id,title,category,employment_type,pay_text,deadline_at,deadline_conflict,status,city_unit_id,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(job_id) DO UPDATE SET org_id=excluded.org_id,place_id=excluded.place_id,title=excluded.title,category=excluded.category,employment_type=excluded.employment_type,
         pay_text=excluded.pay_text,deadline_at=excluded.deadline_at,deadline_conflict=excluded.deadline_conflict,status=excluded.status,city_unit_id=excluded.city_unit_id,updated_at=excluded.updated_at`,
    ).bind(jobId, orgId, placeId, fact.title, firstOf(f => f.category) ?? "job", firstOf(f => f.employment_type), firstOf(f => f.pay_text), deadline, deadlines.length > 1 ? 1 : 0, status, venue.city_unit_id, nowIso).run();
    jobs++;
  }

  const active = (await db.prepare("SELECT job_id,deadline_at FROM ext_jobs WHERE status='active' AND deadline_at IS NOT NULL LIMIT 1000").all<{ job_id: string; deadline_at: string }>()).results;
  for (const j of active) {
    if (day(j.deadline_at) < today) await db.prepare("UPDATE ext_jobs SET status='expired',updated_at=? WHERE job_id=? AND status='active'").bind(nowIso, j.job_id).run();
  }
  return { records: parsedCount, jobs };
}
