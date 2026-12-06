import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { blockedJobPattern } from "./jobSafetyScreen";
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
const GENERIC_ROLE = /正規職員|会計年度任用職員|任期付職員|臨時職員|嘱託職員|職員|募集|採用|試験|案内|令和\d*年度?|\d+年度?|第\d+回|追加|再募集|随時|について|のお知らせ|お知らせ/gu;

const stripBrackets = (t: string): string => t.replace(/[（(【\[][^）)】\]]*[）)】\]]/gu, "");
export const jobTitleCore = (title: string): string => stripBrackets(title.normalize("NFKC")).replace(GENERIC_ROLE, "").replace(/[\s\p{P}\p{S}]/gu, "");
const bracketKeys = (title: string): string[] => [...title.normalize("NFKC").matchAll(/[（(【\[]([^）)】\]]*)[）)】\]]/gu)]
  .flatMap(m => m[1]!.split(/[・、,\/／\s]+/u)).map(k => k.replace(GENERIC_ROLE, "").replace(/[\p{P}\p{S}]/gu, "")).filter(k => k.length >= 2);

export function jobTitlesMatch(a: string, b: string): boolean {
  if (normalizeName(a) === normalizeName(b)) return true;
  const ca = jobTitleCore(a);
  const cb = jobTitleCore(b);
  if (ca.length >= 3 && cb.length >= 3 && (ca.includes(cb) || cb.includes(ca))) return true;
  const ka = new Set([...bracketKeys(a), ...(ca.length >= 3 ? [ca] : [])]);
  const kb = [...bracketKeys(b), ...(cb.length >= 3 ? [cb] : [])];
  return kb.some(k => ka.has(k));
}

export const normalizeJobUrl = (url: string | null | undefined): string => {
  const trimmed = (url ?? "").trim();
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
};

export const jobDedupeKey = (fact: Pick<ExtractedFact, "title" | "organizer_name" | "venue_name" | "url">): Promise<string> =>
  sha256Hex(`${normalizeName(fact.title)}|${normalizeName(fact.organizer_name)}|${normalizeName(fact.venue_name)}|${normalizeJobUrl(fact.url)}`);

const PENDING_SQL = `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,s.name,s.operator FROM ext_source_records r
  JOIN ext_sources s ON s.source_id=r.source_id
  WHERE r.kind='job' AND (
    NOT EXISTS (SELECT 1 FROM ext_item_sources i WHERE i.item_kind='job' AND i.record_id=r.record_id)
    OR (r.gone_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_jobs j ON j.job_id=i.item_id
      WHERE i.item_kind='job' AND i.record_id=r.record_id AND j.status!='hidden'
        AND NOT EXISTS (SELECT 1 FROM ext_item_sources i2 JOIN ext_source_records r2 ON r2.record_id=i2.record_id
          WHERE i2.item_kind='job' AND i2.item_id=i.item_id AND r2.gone_at IS NULL)))
    OR (r.gone_at IS NULL AND json_valid(r.raw_json) AND json_extract(r.raw_json,'$.venue_address') IS NOT NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_jobs j ON j.job_id=i.item_id
      WHERE i.item_kind='job' AND i.record_id=r.record_id AND j.status!='hidden' AND j.city_unit_id IS NULL))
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
  const batch: { jobId: string; city: string; day: string; title: string; urls: string[] }[] = [];
  for (const row of pending) {
    let fact: ExtractedFact;
    try { fact = JSON.parse(row.raw_json) as ExtractedFact; } catch { continue; }
    parsedCount++;
    let jobId = `xj_${(await jobDedupeKey(fact)).slice(0, 32)}`;
    const prior = (await db.prepare("SELECT item_id FROM ext_item_sources WHERE item_kind='job' AND record_id=?").bind(row.record_id).all<{ item_id: string }>()).results;
    const dl = fact.apply_deadline?.trim() ? day(fact.apply_deadline.trim()) : null;
    const city = dl ? (await resolveVenue(db, fact, null)).city_unit_id : null;
    if (dl && city) {
      const factUrl = normalizeJobUrl(fact.url);
      const dbCands = (await db.prepare("SELECT job_id,title FROM ext_jobs WHERE city_unit_id=? AND substr(deadline_at,1,10)=? AND status!='hidden' ORDER BY job_id").bind(city, dl).all<{ job_id: string; title: string }>()).results;
      const cands: { jobId: string; title: string; urls: string[] }[] = [];
      for (const c of dbCands) {
        if (c.job_id !== jobId && !jobTitlesMatch(fact.title, c.title)) continue;
        const urls = (await db.prepare("SELECT r.url FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id WHERE i.item_kind='job' AND i.item_id=?").bind(c.job_id).all<{ url: string }>()).results.map(r => normalizeJobUrl(r.url));
        cands.push({ jobId: c.job_id, title: c.title, urls });
      }
      for (const b of batch.filter(b => b.city === city && b.day === dl)) {
        if (b.jobId !== jobId && !jobTitlesMatch(fact.title, b.title)) continue;
        cands.push({ jobId: b.jobId, title: b.title, urls: b.urls });
      }
      const eligible = cands.filter(c => c.jobId === jobId || c.urls.includes(factUrl));
      const hit = eligible.find(c => prior.some(p => p.item_id === c.jobId)) ?? eligible[0];
      if (hit) {
        jobId = hit.jobId;
        const entry = batch.find(b => b.jobId === jobId && b.city === city && b.day === dl);
        if (entry && !entry.urls.includes(factUrl)) entry.urls.push(factUrl);
      } else batch.push({ jobId, city, day: dl, title: fact.title, urls: [factUrl] });
    }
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
  const coords = loaded.flatMap(l => l.facts.filter((f): f is ExtractedFact => f !== null)).filter(f => typeof f.lat === "number" && typeof f.lng === "number");
  const index = coords.length
    ? await loadAdminIndexForBbox(db, [
      Math.min(...coords.map(f => f.lng!)), Math.min(...coords.map(f => f.lat!)),
      Math.max(...coords.map(f => f.lng!)), Math.max(...coords.map(f => f.lat!)),
    ])
    : null;

  let jobs = 0;
  for (const { jobId, linked, facts } of loaded) {
    const rep = linked[0]!;
    const live = facts.filter((f, i): f is ExtractedFact => f !== null && linked[i]!.gone_at === null);
    const fact = live.find(f => typeof f.lat === "number" && typeof f.lng === "number") ?? facts[0]!;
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
      const addr = hidden ? "" : (fact.venue_address?.trim() ?? "");
      if (addr) {
        await db.prepare("UPDATE ext_places SET address_text=? WHERE place_id=? AND (address_text IS NULL OR length(address_text) < length(?))")
          .bind(addr, placeId, addr).run();
      }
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

    const screenText = [fact.title, firstOf(f => f.category) ?? "", firstOf(f => f.quote) ?? ""].join(" ");
    const blocked = blockedJobPattern(screenText);
    const status = allGone || blocked !== null ? "hidden" : deadline !== null && deadline < today ? "expired" : "active";
    await db.prepare(
      `INSERT INTO ext_jobs (job_id,org_id,place_id,title,category,employment_type,pay_text,deadline_at,deadline_conflict,status,city_unit_id,updated_at,summary_short) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(job_id) DO UPDATE SET org_id=excluded.org_id,place_id=excluded.place_id,title=excluded.title,category=excluded.category,employment_type=excluded.employment_type,
         pay_text=excluded.pay_text,deadline_at=excluded.deadline_at,deadline_conflict=excluded.deadline_conflict,status=excluded.status,city_unit_id=excluded.city_unit_id,updated_at=excluded.updated_at,summary_short=excluded.summary_short`,
    ).bind(jobId, orgId, placeId, fact.title, firstOf(f => f.category) ?? "job", firstOf(f => f.employment_type), firstOf(f => f.pay_text), deadline, deadlines.length > 1 ? 1 : 0, status, venue.city_unit_id, nowIso, (firstOf(f => f.quote) ?? "").slice(0, 200) || null).run();
    try {
      for (const sourceId of new Set(linked.map(l => l.source_id))) {
        const source = await db.prepare("SELECT facility_id FROM ext_sources WHERE source_id=?").bind(sourceId).first<{ facility_id: string | null }>();
        if (source?.facility_id) {
          await db.prepare("INSERT OR IGNORE INTO ext_job_facilities (job_id,facility_id,match_basis,created_at) VALUES (?,?,'source_link',?)")
            .bind(jobId, source.facility_id, nowIso).run();
        }
      }
    } catch (e) {
      if (!(e instanceof Error && e.message.includes("no such table"))) throw e;
    }
    jobs++;
  }

  const active = (await db.prepare("SELECT job_id,deadline_at FROM ext_jobs WHERE status='active' AND deadline_at IS NOT NULL LIMIT 1000").all<{ job_id: string; deadline_at: string }>()).results;
  for (const j of active) {
    if (day(j.deadline_at) < today) await db.prepare("UPDATE ext_jobs SET status='expired',updated_at=? WHERE job_id=? AND status='active'").bind(nowIso, j.job_id).run();
  }
  return { records: parsedCount, jobs };
}
