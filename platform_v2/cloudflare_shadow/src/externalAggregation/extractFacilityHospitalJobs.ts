import type { SourceAdapter } from "./sourceAdapters";
import type { ExtractedFact } from "./types";
import { decodeEntities } from "./util";

const stripTags = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const absoluteUrl = (href: string, base: string): string => {
  try { return new URL(href, base).toString(); } catch { return href; }
};
const refOf = (href: string, base: string): string => {
  try {
    const url = new URL(href, base);
    return `${url.pathname}${url.hash}`;
  } catch { return href; }
};
const attr = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? decodeEntities(m[1]) : null;
};
const textOf = (html: string, re: RegExp): string | null => {
  const m = re.exec(html);
  return m?.[1] ? stripTags(m[1]) : null;
};

const toAsciiDigits = (text: string): string => text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

const EMPLOYMENT = /(会計年度任用職員|正社員|正職員|正規職員|臨時職員|嘱託職員|契約職員|契約社員|非常勤|常勤|パートタイム|パート|アルバイト)/u;
const employmentFrom = (text: string | null): string | null => {
  if (!text) return null;
  return EMPLOYMENT.exec(toAsciiDigits(text))?.[1] ?? null;
};

const ROHSAI_LISTING_URL = "https://hamamatsuh.johas.go.jp/recruit/application";
const ROHSAI_EMPLOYER = "浜松労災病院";
const ROHSAI_CITY = "静岡県浜松市";

interface RohsaiPosting { href: string; title: string; category: string | null; employmentText: string }

// Each <h3> opens a job category and its <ul class="application-list"> rows are
// the postings. Only rows that pair a title with the 募集形態 label become facts;
// the intern, volunteer and index links carry no 募集形態 and stay navigation.
function rohsaiPostings(html: string): RohsaiPosting[] {
  const out: RohsaiPosting[] = [];
  for (const part of html.split(/<h3\b[^>]*>/i).slice(1)) {
    const headingEnd = part.indexOf("</h3>");
    if (headingEnd < 0) continue;
    const category = stripTags(part.slice(0, headingEnd)) || null;
    const body = part.slice(headingEnd + "</h3>".length).split(/<\/section>/i)[0] ?? "";
    for (const chunk of body.split(/<li\b[^>]*class=["'][^"']*\bitem\b[^"']*["'][^>]*>/i).slice(1)) {
      const href = attr(chunk, /<a\b[^>]*href=["']([^"']+)["']/i);
      const title = textOf(chunk, /<p\b[^>]*class=["'][^"']*\bttl\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
      if (!href || !title) continue;
      const tags = textOf(chunk, /<li\b[^>]*class=["'][^"']*tag-ttl[^"']*["'][^>]*>\s*募集形態\s*<\/li>([\s\S]*)/i);
      if (!tags) continue;
      out.push({ href, title, category, employmentText: tags });
    }
  }
  return out;
}

export async function extractHamamatsuRohsaiJobs(html: string, sourceId: string, fetchedAt: string): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  for (const posting of rohsaiPostings(html)) {
    const url = absoluteUrl(posting.href, ROHSAI_LISTING_URL);
    const ref = refOf(url, ROHSAI_LISTING_URL);
    if (seen.has(ref)) continue;
    seen.add(ref);
    facts.push({
      kind: "job", source_id: sourceId, external_ref: ref, url, title: posting.title,
      starts_at: jstToday(fetchedAt), ends_at: null, all_day: true,
      venue_name: ROHSAI_EMPLOYER, venue_address: ROHSAI_CITY, lat: null, lng: null,
      organizer_name: ROHSAI_EMPLOYER, category: posting.category,
      employment_type: employmentFrom(posting.employmentText),
      apply_deadline: null, pay_text: null, apply_required: true, fetched_at: fetchedAt,
    });
  }
  return facts;
}

export const FACILITY_HOSPITAL_SOURCE_ADAPTERS: Record<string, SourceAdapter> = {
  "J11-01": { url: ROHSAI_LISTING_URL, extract: extractHamamatsuRohsaiJobs },
};
