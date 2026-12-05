import { fetchSource, type FetchImpl } from "./fetchSource";
import type { ExtractedFact, ExtSourceRow, ExtDb } from "./types";

export const DETAIL_ENRICH_BUDGET = 10;
const DETAIL_SOURCES = new Set(["J2-07", "J2-05"]);

const LABELS = ["給与", "賃金", "基本給", "月給", "時給", "年収", "業務内容", "職務内容", "勤務時間", "就業時間", "勤務地", "勤務先", "所在地", "応募締切", "応募締め切り"];

function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function segments(text: string): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const re = new RegExp(`(${LABELS.join("|")})`, "g");
  const hits: { label: string; at: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) hits.push({ label: m[1]!, at: m.index, end: m.index + m[1]!.length });
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i]!;
    const stop = i + 1 < hits.length ? hits[i + 1]!.at : Math.min(text.length, h.end + 400);
    const value = text.slice(h.end, stop).replace(/^[\s:：、，・\-―]+/, "").replace(/\n/g, " ").trim();
    if (value) out.push({ label: h.label, value });
  }
  return out;
}

function parseDeadline(text: string): string | null {
  const reiwa = text.match(/令和\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日/);
  if (reiwa) return `${2018 + Number(reiwa[1])}-${String(reiwa[2]).padStart(2, "0")}-${String(reiwa[3]).padStart(2, "0")}`;
  const ymd = text.match(/(\d{4})\s*年\s*(\d+)\s*月\s*(\d+)\s*日/) ?? text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (ymd) return `${ymd[1]}-${String(ymd[2]).padStart(2, "0")}-${String(ymd[3]).padStart(2, "0")}`;
  return null;
}

export interface JobDetailFields {
  pay_text: string | null;
  work_hours: string | null;
  quote: string | null;
  venue_address: string | null;
  apply_deadline: string | null;
}

export function parseJobDetail(html: string): JobDetailFields {
  const segs = segments(textOf(html));
  const first = (labels: string[], pred: (v: string) => boolean = () => true): string | null => {
    for (const s of segs) if (labels.includes(s.label) && pred(s.value)) return s.value;
    return null;
  };
  const pay = first(["給与", "賃金", "基本給", "月給", "時給", "年収"], (v) => v.includes("円"));
  const hours = first(["勤務時間", "就業時間"]);
  const duties = first(["業務内容", "職務内容"]);
  const place = first(["勤務地", "勤務先", "所在地"], (v) => /(県|市|区|町)/.test(v));
  const deadlineText = first(["応募締切", "応募締め切り"]);
  return {
    pay_text: pay ? pay.slice(0, 120) : null,
    work_hours: hours ? hours.slice(0, 120) : null,
    quote: duties ? duties.slice(0, 300) : null,
    venue_address: place ? place.slice(0, 120) : null,
    apply_deadline: deadlineText ? parseDeadline(deadlineText) : null,
  };
}

function listingKey(f: ExtractedFact): string {
  return [f.title, f.category ?? "", f.employment_type ?? "", f.apply_deadline ?? "", f.url].join("|");
}

export async function enrichJobDetails(
  db: ExtDb,
  source: ExtSourceRow,
  facts: ExtractedFact[],
  fetchImpl: FetchImpl,
  nowIso: string,
  budget: number = DETAIL_ENRICH_BUDGET,
): Promise<ExtractedFact[]> {
  if (!DETAIL_SOURCES.has(source.source_id)) return facts;
  const stored = new Map<string, ExtractedFact>();
  try {
    const rows = (await db.prepare("SELECT external_ref, raw_json FROM ext_source_records WHERE source_id=? AND kind='job' AND gone_at IS NULL").bind(source.source_id).all<{ external_ref: string; raw_json: string }>()).results ?? [];
    for (const r of rows) {
      try { stored.set(r.external_ref, JSON.parse(r.raw_json) as ExtractedFact); } catch { }
    }
  } catch { }
  let attempts = 0;
  const out: ExtractedFact[] = [];
  for (const fact of facts) {
    if (fact.kind !== "job" || !fact.url) { out.push(fact); continue; }
    const key = listingKey(fact);
    const prev = stored.get(fact.external_ref);
    if (prev?.detail_fetched_at && prev.listing_key === key) {
      out.push({
        ...fact,
        pay_text: prev.pay_text ?? fact.pay_text ?? null,
        work_hours: prev.work_hours ?? fact.work_hours ?? null,
        quote: prev.quote ?? fact.quote ?? null,
        venue_address: prev.venue_address && prev.venue_address.length > (fact.venue_address ?? "").length ? prev.venue_address : fact.venue_address,
        detail_fetched_at: prev.detail_fetched_at,
        listing_key: key,
      });
      continue;
    }
    if (attempts >= budget) { out.push(fact); continue; }
    attempts++;
    try {
      const res = await fetchSource({ ...source, listing_url: fact.url, etag: null, last_modified: null }, fetchImpl);
      if (res.status !== "ok" || !res.body) { out.push(fact); continue; }
      const d = parseJobDetail(res.body);
      out.push({
        ...fact,
        pay_text: d.pay_text ?? fact.pay_text ?? null,
        work_hours: d.work_hours ?? fact.work_hours ?? null,
        quote: d.quote ?? fact.quote ?? null,
        venue_address: d.venue_address ?? fact.venue_address,
        apply_deadline: d.apply_deadline ?? fact.apply_deadline ?? null,
        detail_fetched_at: nowIso,
        listing_key: key,
      });
    } catch {
      out.push(fact);
    }
  }
  return out;
}

export async function enrichStoredJobDetails(
  db: ExtDb,
  source: ExtSourceRow,
  fetchImpl: FetchImpl,
  nowIso: string,
  budget: number = DETAIL_ENRICH_BUDGET,
): Promise<ExtractedFact[]> {
  if (!DETAIL_SOURCES.has(source.source_id)) return [];
  const rows = (await db.prepare("SELECT raw_json FROM ext_source_records WHERE source_id=? AND kind='job' AND gone_at IS NULL").bind(source.source_id).all<{ raw_json: string }>()).results ?? [];
  const facts: ExtractedFact[] = [];
  for (const r of rows) {
    try {
      const f = JSON.parse(r.raw_json) as ExtractedFact;
      if (!f.detail_fetched_at) facts.push(f);
    } catch { }
  }
  if (!facts.length) return [];
  const enriched = await enrichJobDetails(db, source, facts, fetchImpl, nowIso, budget);
  return enriched.filter((f) => f.detail_fetched_at);
}
