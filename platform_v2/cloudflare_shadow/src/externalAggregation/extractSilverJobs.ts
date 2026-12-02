import type { ExtractedFact } from "./types";
import { clean, decodeEntities, jstInstant, normalizeDateValue, resolveUrl } from "./util";

export const J8_SILVER_URL = "https://hamamatu-sjc.com/?rest_route=/wp/v2/recruitment";
export const J8_SILVER_CATEGORY = "シルバー";
const ORG = "浜松市シルバー人材センター";

const DEADLINE_KEY_RE = /^(?:apply_deadline|deadline|closing_date|expires_at|limit_date|応募期限|募集期限|受付期限|申込期限|締切|期限)$/iu;
const DEADLINE_PARTIAL_RE = /deadline|closing|期限|締切/iu;
const LOCATION_KEY_RE = /^(?:work_location|location|place|venue|勤務地|勤務場所|就業場所|活動地域)$/iu;
const ERA_DATE_RE = /(?:令和|R)\s*(\d{1,2}|元)年\s*(\d{1,2})月\s*(\d{1,2})日/u;

const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const stripTags = (html: string): string => decodeEntities(html.replace(/<[^>]+>/g, " "));

function parseDeadlineValue(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = normalizeDateValue(trimmed);
  if (normalized) return normalized.value;
  const era = ERA_DATE_RE.exec(trimmed);
  if (!era) return null;
  const y = 2018 + (era[1] === "元" ? 1 : Number(era[1]));
  const mo = Number(era[2]);
  const d = Number(era[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return jstInstant(String(y), String(mo), String(d));
}

function extractDeadline(post: Record<string, unknown>): string | null {
  const containers = [post.acf, post.meta].filter(isRecord);
  for (const obj of containers) {
    for (const [key, val] of Object.entries(obj)) {
      if (!DEADLINE_KEY_RE.test(key)) continue;
      const parsed = parseDeadlineValue(val);
      if (parsed) return parsed;
    }
    for (const [key, val] of Object.entries(obj)) {
      if (!DEADLINE_PARTIAL_RE.test(key)) continue;
      const parsed = parseDeadlineValue(val);
      if (parsed) return parsed;
    }
  }
  return null;
}

function extractLocation(post: Record<string, unknown>): string | null {
  const containers = [post.acf, post.meta].filter(isRecord);
  for (const obj of containers) {
    for (const [key, val] of Object.entries(obj)) {
      if (!LOCATION_KEY_RE.test(key)) continue;
      const cleaned = clean(typeof val === "string" ? stripTags(val) : val, 100);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

export async function extractSilverJobs(body: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.replace(/^\uFEFF/, ""));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return [];

  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const fallbackDate = jstToday(fetchedAt);

  for (const item of parsed) {
    if (!isRecord(item)) continue;
    const rawTitle = isRecord(item.title) ? item.title.rendered : undefined;
    if (typeof rawTitle !== "string") continue;
    const title = clean(stripTags(rawTitle), 200);
    const url = resolveUrl(item.link, J8_SILVER_URL);
    if (title === null || url === null) continue;

    const externalRef =
      typeof item.id === "number" && Number.isFinite(item.id)
        ? String(item.id)
        : clean(item.id, 200) ?? clean(item.slug, 200) ?? url;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);

    const parsedDate = normalizeDateValue(item.date);
    const startsAt = parsedDate ? parsedDate.value : fallbackDate;

    facts.push({
      kind: "job",
      source_id: sourceId,
      external_ref: externalRef,
      url,
      title,
      starts_at: startsAt,
      ends_at: null,
      all_day: true,
      venue_name: extractLocation(item),
      venue_address: "静岡県浜松市",
      lat: null,
      lng: null,
      organizer_name: ORG,
      category: J8_SILVER_CATEGORY,
      apply_required: true,
      apply_deadline: extractDeadline(item),
      fetched_at: fetchedAt,
    });
  }

  return facts;
}
