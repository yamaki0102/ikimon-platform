import { isIndoorVenueName } from "./eventFacts";
import type { ExtractedFact } from "./types";
import { clean, normalizeDateValue, resolveUrl } from "./util";

export const HAMAMATSU_ODPF_URL = "https://prd-hmpf-s3-odpf-01.s3.ap-northeast-1.amazonaws.com/opendata/v01/221309_hamamatsu_event/221309_hamamatsu_event.json";
export const HAMAMATSU_ODPF_EXTRACT_V = 2;
const EXCLUDED_CATEGORIES = new Set(["そうだん", "おしらせ", "職員募集"]);

const cell = (r: unknown[], i: number): string => (i >= 0 && r[i] !== null && r[i] !== undefined ? String(r[i]).trim() : "");
const stripWeekday = (s: string) => s.replace(/[(（][^)）]*[)）]\s*$/, "").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

function parseFeeFree(feeBasic: string | null, feeDetail: string | null): boolean | null {
  const b = (feeBasic ?? "").normalize("NFKC").replace(/\s+/g, "");
  const d = (feeDetail ?? "").normalize("NFKC").replace(/\s+/g, "");
  if (!b && !d) return null;
  if (b) {
    if (/^(?:0円?|無料)$/u.test(b) || (/無料/u.test(b) && !/[1-9]\d*円/u.test(b))) return true;
    return false;
  }
  if (/^0円?$/u.test(d) || (/無料/u.test(d) && !/[1-9]\d*円/u.test(d))) return true;
  if (/[1-9]\d*円|有料/u.test(d)) return false;
  return null;
}

function parseApplyRequired(rawMethod: string): boolean | null {
  const s = rawMethod.normalize("NFKC").trim();
  if (!s) return null;
  if (/^(?:申込不要|申し込み不要|事前申込不要|事前申し込み不要|予約不要|不要)/u.test(s)) return false;
  return true;
}

function normalizeCapacity(raw: string): string | null {
  const s = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const countMatch = /(\d+(?:\s*(?:〜|~|-|から)\s*\d+)?\s*(?:名|人|組|席|回|家族|世帯))/u.exec(s);
  const count = countMatch ? countMatch[1]!.replace(/\s+/g, "") : (/^\d+$/u.test(s) ? `${s}人` : "");
  const order = /先着順|先着/u.test(s) ? "先着順" : /抽選/u.test(s) ? "抽選" : "";
  if (count && order) return `${count}（${order}）`;
  return count || order || null;
}

export async function extractHamamatsuOdpf(body: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  let rows: unknown;
  try { rows = JSON.parse(body.replace(/^﻿/, "")); } catch { return []; }
  if (!Array.isArray(rows) || rows.length < 2 || !Array.isArray(rows[0])) return [];
  const header = (rows[0] as unknown[]).map(h => String(h ?? "").replace(/^﻿/, "").normalize("NFKC").trim());
  const ix = (name: string) => header.indexOf(name.normalize("NFKC"));
  const c = {
    no: ix("NO"), title: ix("イベント名"), start: ix("開始日"), end: ix("終了日"), st: ix("開始時間"), et: ix("終了時間"),
    venue: ix("場所名称"), addr: ix("住所"), lat: ix("緯度"), lng: ix("経度"), org: ix("主催者"), cat: ix("カテゴリー"), url: ix("URL"),
    feeBasic: ix("料金(基本)"), feeDetail: ix("料金(詳細)"), applyMethod: ix("参加申込方法"),
    applyDeadline: ix("参加申込終了日"), capacity: ix("定員"), access: ix("アクセス方法"),
  };
  if (c.no < 0 || c.title < 0 || c.start < 0) return [];
  const today = jstToday(fetchedAt);
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    if (!Array.isArray(r)) continue;
    const category = cell(r, c.cat);
    if (EXCLUDED_CATEGORIES.has(category)) continue;
    const title = clean(cell(r, c.title));
    const ref = clean(cell(r, c.no), 200);
    const startDate = stripWeekday(cell(r, c.start));
    const startTime = cell(r, c.st);
    if (title === null || ref === null || seen.has(ref) || normalizeDateValue(startDate) === null) continue;
    const start = normalizeDateValue(startTime ? `${startDate} ${startTime}` : startDate) ?? normalizeDateValue(startDate)!;
    const endDate = stripWeekday(cell(r, c.end));
    const endDay = endDate === "" ? null : normalizeDateValue(endDate);
    const endTime = cell(r, c.et);
    const end = endDay === null ? null : (endTime ? normalizeDateValue(`${endDate} ${endTime}`) : null) ?? endDay;
    if ((endDay?.value ?? normalizeDateValue(startDate)!.value) < today) continue;
    seen.add(ref);
    const latRaw = cell(r, c.lat);
    const lngRaw = cell(r, c.lng);
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    const geo = latRaw !== "" && lngRaw !== "" && Number.isFinite(lat) && Number.isFinite(lng);
    const venueName = clean(cell(r, c.venue));
    const feeBasic = clean(cell(r, c.feeBasic), 80);
    const feeDetail = clean(cell(r, c.feeDetail), 120);
    const applyDeadlineRaw = stripWeekday(cell(r, c.applyDeadline));
    facts.push({
      kind: "event", source_id: sourceId, external_ref: ref, url: resolveUrl(cell(r, c.url), HAMAMATSU_ODPF_URL) ?? HAMAMATSU_ODPF_URL,
      title, starts_at: start.value, ends_at: end?.value ?? null, all_day: start.allDay,
      venue_name: venueName, venue_address: clean(cell(r, c.addr)),
      lat: geo ? lat : null, lng: geo ? lng : null, organizer_name: clean(cell(r, c.org)), category: category || null,
      fee_basic: feeBasic,
      fee_free: parseFeeFree(feeBasic, feeDetail),
      apply_required: parseApplyRequired(cell(r, c.applyMethod)),
      apply_deadline: applyDeadlineRaw ? normalizeDateValue(applyDeadlineRaw)?.value ?? null : null,
      capacity_text: normalizeCapacity(cell(r, c.capacity)),
      kids: category === "こそだて",
      access_text: clean(cell(r, c.access), 120),
      indoor: isIndoorVenueName(venueName),
      extract_v: HAMAMATSU_ODPF_EXTRACT_V,
      fetched_at: fetchedAt,
    });
  }
  return facts;
}
