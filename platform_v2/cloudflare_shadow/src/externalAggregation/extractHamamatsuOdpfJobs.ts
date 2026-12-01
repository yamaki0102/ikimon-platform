import { HAMAMATSU_ODPF_URL } from "./extractHamamatsuOdpf";
import type { ExtractedFact } from "./types";
import { clean, normalizeDateValue, resolveUrl } from "./util";

export const HAMAMATSU_JOBS_FALLBACK_URL = "https://www.city.hamamatsu.shizuoka.jp/shise/shokuinsaiyo/hi_oshirase.html";
export const HAMAMATSU_JOB_CATEGORY = "職員募集";
export const EMPLOYMENT_PATTERN = /正規職員|会計年度任用職員|任期付職員|臨時職員|嘱託職員/u;

const cell = (r: unknown[], i: number): string => (i >= 0 && r[i] !== null && r[i] !== undefined ? String(r[i]).trim() : "");
const stripWeekday = (s: string) => s.replace(/[(（][^)）]*[)）]\s*$/, "").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

export async function extractHamamatsuOdpfJobs(body: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  let rows: unknown;
  try { rows = JSON.parse(body.replace(/^﻿/, "")); } catch { return []; }
  if (!Array.isArray(rows) || rows.length < 2 || !Array.isArray(rows[0])) return [];
  const header = (rows[0] as unknown[]).map(h => String(h ?? "").replace(/^﻿/, "").normalize("NFKC").trim());
  const ix = (name: string) => header.indexOf(name.normalize("NFKC"));
  const c = {
    no: ix("NO"), city: ix("市区町村名"), title: ix("イベント名"), start: ix("開始日"), contact: ix("連絡先名称"), org: ix("主催者"),
    venue: ix("場所名称"), addr: ix("住所"), lat: ix("緯度"), lng: ix("経度"), cat: ix("カテゴリー"), url: ix("URL"),
    deadline: ix("参加申込終了日"), published: ix("公開日"),
  };
  if (c.no < 0 || c.title < 0 || c.cat < 0) return [];
  const today = jstToday(fetchedAt);
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    if (!Array.isArray(r) || cell(r, c.cat) !== HAMAMATSU_JOB_CATEGORY) continue;
    const title = clean(cell(r, c.title));
    const ref = clean(cell(r, c.no), 200);
    if (title === null || ref === null || seen.has(ref)) continue;
    const deadlineRaw = stripWeekday(cell(r, c.deadline));
    const deadline = deadlineRaw ? normalizeDateValue(deadlineRaw)?.value ?? null : null;
    if (deadline !== null && deadline.slice(0, 10) < today) continue;
    const posted = normalizeDateValue(stripWeekday(cell(r, c.published))) ?? normalizeDateValue(stripWeekday(cell(r, c.start)));
    if (posted === null) continue;
    seen.add(ref);
    const latRaw = cell(r, c.lat);
    const lngRaw = cell(r, c.lng);
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    const geo = latRaw !== "" && lngRaw !== "" && Number.isFinite(lat) && Number.isFinite(lng);
    const city = clean(cell(r, c.city), 40) ?? "";
    const contact = clean(cell(r, c.contact), 60);
    const organizer = clean(cell(r, c.org), 80) ?? (contact ? `${city}${city ? " " : ""}${contact}` : city || null);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref,
      url: resolveUrl(cell(r, c.url), HAMAMATSU_ODPF_URL) ?? HAMAMATSU_JOBS_FALLBACK_URL,
      title, starts_at: posted.value, ends_at: null, all_day: true,
      venue_name: clean(cell(r, c.venue)), venue_address: clean(cell(r, c.addr)),
      lat: geo ? lat : null, lng: geo ? lng : null, organizer_name: organizer, category: HAMAMATSU_JOB_CATEGORY,
      apply_required: true, apply_deadline: deadline,
      employment_type: EMPLOYMENT_PATTERN.exec(title)?.[0] ?? null,
      fetched_at: fetchedAt,
    });
  }
  return facts;
}
