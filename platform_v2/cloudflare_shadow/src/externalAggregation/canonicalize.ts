import { PUBLIC_AREA_LABEL_SENSITIVE_PATTERN } from "../publicAreaLabel";
import { loadAdminIndexForBbox } from "./adminLookup";
import { dedupeKey } from "./dedupe";
import { resolveEventFeeText } from "./eventFacts";
import { classifyEventTopic } from "./eventTopics";
import type { ExtDb, ExtractedFact } from "./types";
import { sha256Hex } from "./util";
import { normalizeName, resolveVenue } from "./venueResolve";

export const HIDDEN_VENUE_NAME = "非公開の会場";

interface RecordRow {
  record_id: string;
  source_id: string;
  raw_json: string;
  gone_at: string | null;
  name: string;
  operator: string | null;
}

interface LinkedRow {
  record_id: string;
  source_id: string;
  raw_json: string;
  gone_at: string | null;
  url: string;
  first_seen_at: string;
  last_seen_at: string;
  role: string;
  source_name: string;
  terms_status: string;
}

interface ExistingEvent {
  title: string;
  category: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: number;
  fee_text: string | null;
  audience: string | null;
  status: string;
  city_unit_id: string | null;
  org_id: string | null;
  place_id: string | null;
}

const OFFICIAL_PATTERN = /市|県|財団|科学館|動物園|美術館|図書館|博物館|公社|ビューロー|協会|役所/;

export function orgType(name: string): string {
  if (/株式会社|有限会社|合同会社|（株）/.test(name.normalize("NFKC").replace(/\(株\)/g, "株式会社"))) return "company";
  if (/市役所|県庁|町村役場|町役場|村役場|市$|県$|区役所|教育委員会/.test(name)) return "government";
  if (/図書館|美術館|科学館|動物園|博物館|公民館|センター/.test(name)) return "facility";
  if (/NPO|法人|協会|財団|組合/.test(name)) return "nonprofit";
  return "unknown";
}

function endMs(raw: string): number {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59+09:00` : raw;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? Infinity : ms;
}

const SRC_VALID_SQL = `r.gone_at IS NULL AND s.terms_status<>'blocked' AND r.url LIKE 'http%' AND trim(s.name)<>''`;
const REP_SQL = `SELECT r.record_id FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id WHERE i.item_kind='event' AND i.item_id=e.event_id AND ${SRC_VALID_SQL} ORDER BY CASE i.role WHEN 'official' THEN 0 ELSE 1 END, r.record_id LIMIT 1`;

const PENDING_SQL = `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,s.name,s.operator FROM ext_source_records r
  JOIN ext_sources s ON s.source_id=r.source_id
  WHERE r.kind='event' AND (
    NOT EXISTS (SELECT 1 FROM ext_item_sources i WHERE i.item_kind='event' AND i.record_id=r.record_id)
    OR (r.gone_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_events e ON e.event_id=i.item_id
      WHERE i.item_kind='event' AND i.record_id=r.record_id AND e.status!='hidden'
        AND NOT EXISTS (SELECT 1 FROM ext_item_sources i2 JOIN ext_source_records r2 ON r2.record_id=i2.record_id
          WHERE i2.item_kind='event' AND i2.item_id=i.item_id AND r2.gone_at IS NULL)))
    OR (r.gone_at IS NULL AND EXISTS (
      SELECT 1 FROM ext_item_sources i JOIN ext_events e ON e.event_id=i.item_id
      WHERE i.item_kind='event' AND i.record_id=r.record_id AND e.status='hidden'))
  ) ORDER BY r.record_id LIMIT ?`;

const BACKFILL_SQL = `SELECT e.event_id FROM ext_events e WHERE
  (COALESCE(e.category,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND COALESCE(CASE WHEN json_valid(r.raw_json) THEN json_extract(r.raw_json,'$.category') END,'')<>''))
  OR (COALESCE(e.fee_text,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json)
       AND (COALESCE(json_extract(r.raw_json,'$.fee_basic'),'')<>'' OR json_extract(r.raw_json,'$.fee_free')=1)))
  OR (COALESCE(e.fee_text,'')<>'無料' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND json_extract(r.raw_json,'$.fee_free')=1 AND COALESCE(json_extract(r.raw_json,'$.fee_basic'),'') IN ('','0円','0','無料')))
  OR (COALESCE(e.audience,'')='' AND EXISTS (SELECT 1 FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id
     WHERE i.item_kind='event' AND i.item_id=e.event_id
       AND json_valid(r.raw_json) AND json_extract(r.raw_json,'$.kids')=1))
  OR e.place_id IN (SELECT p.place_id FROM ext_places p WHERE p.admin_unit_id IS NOT NULL
     AND p.admin_unit_id NOT IN (SELECT code FROM admin_units WHERE level IN ('city','ward') AND valid_to IS NULL))
  OR e.topic_ready=0
  OR e.derived_pending=1
  OR e.rep_record_id IS NULL
  OR COALESCE(e.rep_record_id,'') <> COALESCE((${REP_SQL}),'')
  ORDER BY e.event_id LIMIT ?`;

function selectRepresentative(linked: LinkedRow[]): LinkedRow {
  const valid = linked.filter((l) =>
    l.gone_at === null && l.terms_status !== "blocked" && /^http/i.test(l.url) && (l.source_name ?? "").trim() !== "");
  const officialFirst = (a: LinkedRow, b: LinkedRow) => {
    const ra = a.role === "official" ? 0 : 1;
    const rb = b.role === "official" ? 0 : 1;
    return ra - rb || a.record_id.localeCompare(b.record_id);
  };
  if (valid.length) return valid.sort(officialFirst)[0]!;
  return [...linked].sort((a, b) => {
    const ga = a.gone_at !== null ? 1 : 0;
    const gb = b.gone_at !== null ? 1 : 0;
    return ga - gb || a.record_id.localeCompare(b.record_id);
  })[0]!;
}

function parseFact(raw: string): ExtractedFact | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const fact = parsed as ExtractedFact;
    if (typeof fact.title !== "string" || !fact.title.trim()) return null;
    if (typeof fact.starts_at !== "string" || !fact.starts_at.trim()) return null;
    return fact;
  } catch {
    return null;
  }
}

export async function runCanonicalize(db: ExtDb, nowMs: number, limit = 200): Promise<{ records: number; events: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const pending = (await db.prepare(PENDING_SQL).bind(limit).all<RecordRow>()).results;
  const parsed: { row: RecordRow; fact: ExtractedFact }[] = [];
  for (const row of pending) {
    const fact = parseFact(row.raw_json);
    if (fact) parsed.push({ row, fact });
  }
  const touched = new Set<string>();
  for (const { row, fact } of parsed) {
    const eventId = `xe_${(await dedupeKey(fact)).slice(0, 32)}`;
    const prior = (await db.prepare("SELECT item_id FROM ext_item_sources WHERE item_kind='event' AND record_id=?").bind(row.record_id).all<{ item_id: string }>()).results;
    for (const p of prior) {
      if (p.item_id === eventId) continue;
      await db.prepare("DELETE FROM ext_item_sources WHERE item_kind='event' AND item_id=? AND record_id=?").bind(p.item_id, row.record_id).run();
      touched.add(p.item_id);
    }
    const role = OFFICIAL_PATTERN.test(`${row.operator ?? ""}${row.name}`) ? "official" : "listing";
    await db.prepare("INSERT INTO ext_item_sources (item_kind,item_id,record_id,role) VALUES ('event',?,?,?) ON CONFLICT(item_kind,item_id,record_id) DO UPDATE SET role=excluded.role")
      .bind(eventId, row.record_id, role).run();
    touched.add(eventId);
  }

  try {
    const stale = (await db.prepare(BACKFILL_SQL).bind(limit).all<{ event_id: string }>()).results;
    for (const e of stale) touched.add(e.event_id);
  } catch { /* backfill is best effort */ }

  const loaded: { eventId: string; linked: LinkedRow[]; rep: LinkedRow; fact: ExtractedFact | null; existing: ExistingEvent | null }[] = [];
  for (const eventId of touched) {
    const linked = (await db.prepare(
      `SELECT r.record_id,r.source_id,r.raw_json,r.gone_at,r.url,r.first_seen_at,r.last_seen_at,i.role,s.name AS source_name,s.terms_status
       FROM ext_item_sources i JOIN ext_source_records r ON r.record_id=i.record_id JOIN ext_sources s ON s.source_id=r.source_id
       WHERE i.item_kind='event' AND i.item_id=? ORDER BY (r.gone_at IS NOT NULL), r.record_id`,
    ).bind(eventId).all<LinkedRow>()).results;
    if (!linked.length) {
      await db.prepare("DELETE FROM ext_events WHERE event_id=?").bind(eventId).run();
      continue;
    }
    const rep = selectRepresentative(linked);
    const fact = parseFact(rep.raw_json);
    let existing: ExistingEvent | null = null;
    if (!fact) {
      existing = await db.prepare(
        "SELECT title,category,starts_at,ends_at,all_day,fee_text,audience,status,city_unit_id,org_id,place_id FROM ext_events WHERE event_id=?",
      ).bind(eventId).first<ExistingEvent>();
      if (!existing) continue;
    }
    loaded.push({ eventId, linked, rep, fact, existing });
  }
  const coords = loaded
    .filter((l) => l.fact)
    .map((l) => l.fact!)
    .filter((f) => typeof f.lat === "number" && typeof f.lng === "number");
  const index = coords.length
    ? await loadAdminIndexForBbox(db, [
      Math.min(...coords.map(f => f.lng!)), Math.min(...coords.map(f => f.lat!)),
      Math.max(...coords.map(f => f.lng!)), Math.max(...coords.map(f => f.lat!)),
    ])
    : null;

  let events = 0;
  for (const { eventId, linked, rep, fact, existing } of loaded) {
    const allGone = linked.every(l => l.gone_at !== null);
    if (!fact && existing) {
      const topic = classifyEventTopic({ title: existing.title, summary: null, category: existing.category, audience: existing.audience });
      const status = allGone ? "hidden" : endMs(existing.ends_at ?? existing.starts_at) < nowMs ? "expired" : existing.status === "hidden" ? "active" : existing.status;
      await db.prepare(
        `UPDATE ext_events SET status=?, updated_at=?, fee_basic=NULL, fee_free=NULL, kids=NULL, indoor=NULL, apply_required=NULL, capacity_text=NULL, topic=?, topic_ready=1, derived_pending=0 WHERE event_id=?`,
      ).bind(status, nowIso, topic, eventId).run();
      events++;
      continue;
    }
    if (!fact) continue;
    let category = fact.category?.trim() || null;
    if (!category) {
      for (const l of linked) {
        const other = parseFact(l.raw_json);
        category = other?.category?.trim() || null;
        if (category) break;
      }
    }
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

    const feeText = resolveEventFeeText({ feeBasic: fact.fee_basic, feeFree: fact.fee_free });
    const audience = fact.kids === true ? "子ども向け" : null;
    const status = allGone ? "hidden" : endMs(fact.ends_at ?? fact.starts_at) < nowMs ? "expired" : "active";
    const feeBasic = fact.fee_basic ?? null;
    const feeFree = typeof fact.fee_free === "boolean" ? (fact.fee_free ? 1 : 0) : null;
    const kids = typeof fact.kids === "boolean" ? (fact.kids ? 1 : 0) : null;
    const indoor = typeof fact.indoor === "boolean" ? (fact.indoor ? 1 : 0) : null;
    const applyRequired = typeof fact.apply_required === "boolean" ? (fact.apply_required ? 1 : 0) : null;
    const capacityText = fact.capacity_text ?? null;
    const topic = classifyEventTopic({ title: fact.title, summary: null, category, audience });
    await db.prepare(
      `INSERT INTO ext_events (event_id,org_id,place_id,title,category,starts_at,ends_at,all_day,fee_text,audience,status,city_unit_id,updated_at,fee_basic,fee_free,kids,indoor,apply_required,capacity_text,topic,topic_ready,derived_pending) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0)
       ON CONFLICT(event_id) DO UPDATE SET org_id=excluded.org_id,place_id=excluded.place_id,title=excluded.title,category=excluded.category,starts_at=excluded.starts_at,
         ends_at=excluded.ends_at,all_day=excluded.all_day,fee_text=excluded.fee_text,audience=excluded.audience,status=excluded.status,city_unit_id=excluded.city_unit_id,updated_at=excluded.updated_at,
         fee_basic=excluded.fee_basic,fee_free=excluded.fee_free,kids=excluded.kids,indoor=excluded.indoor,apply_required=excluded.apply_required,capacity_text=excluded.capacity_text,topic=excluded.topic,topic_ready=1,derived_pending=0`,
    ).bind(eventId, orgId, placeId, fact.title, category, fact.starts_at, fact.ends_at, fact.all_day ? 1 : 0, feeText, audience, status, venue.city_unit_id, nowIso, feeBasic, feeFree, kids, indoor, applyRequired, capacityText, topic).run();
    events++;
  }

  const active = (await db.prepare("SELECT event_id,starts_at,ends_at FROM ext_events WHERE status='active' LIMIT 1000").all<{ event_id: string; starts_at: string; ends_at: string | null }>()).results;
  for (const e of active) {
    if (endMs(e.ends_at ?? e.starts_at) < nowMs) {
      await db.prepare("UPDATE ext_events SET status='expired',updated_at=? WHERE event_id=? AND status='active'").bind(nowIso, e.event_id).run();
    }
  }
  return { records: parsed.length, events };
}
