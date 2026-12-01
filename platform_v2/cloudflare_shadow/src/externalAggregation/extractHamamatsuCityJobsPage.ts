import { EXTERNAL_FETCH_UA, type FetchImpl } from "./fetchSource";
import { EMPLOYMENT_PATTERN, HAMAMATSU_JOB_CATEGORY, HAMAMATSU_JOBS_FALLBACK_URL } from "./extractHamamatsuOdpfJobs";
import type { ExtractedFact } from "./types";
import { clean, decodeEntities, jstInstant, resolveUrl } from "./util";

export const HAMAMATSU_CITY_JOBS_URL = HAMAMATSU_JOBS_FALLBACK_URL;
export const MAX_DETAIL_FETCHES = 20;
const HOST = "www.city.hamamatsu.shizuoka.jp";
const ORG = "浜松市";
const DATE = /(?:令和|R)\s*(\d{1,2}|元)年\s*(\d{1,2})月\s*(\d{1,2})日|(20\d{2})年\s*(\d{1,2})月\s*(\d{1,2})日|(\d{1,2})月\s*(\d{1,2})日/gu;
const STRONG = /申込\s*締切|受付\s*締切|応募\s*締切|締切/gu;
const PERIOD = /受付期間|応募期間|登録期間|申込期間/gu;
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

const plainText = (html: string): string => {
  const i = html.indexOf('id="tmp_contents"');
  const body = i >= 0 ? html.slice(i) : html;
  return decodeEntities(body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
};

function datesIn(window: string): string[] {
  const out: string[] = [];
  let prevY = 0;
  let prevKey = "";
  for (const m of window.matchAll(DATE)) {
    let y: number;
    let mo: number;
    let d: number;
    if (m[3] !== undefined) { y = 2018 + (m[1] === "元" ? 1 : Number(m[1])); mo = Number(m[2]); d = Number(m[3]); }
    else if (m[6] !== undefined) { y = Number(m[4]); mo = Number(m[5]); d = Number(m[6]); }
    else {
      if (prevY === 0) continue;
      mo = Number(m[7]); d = Number(m[8]); y = prevY;
      if (`${String(mo).padStart(2, "0")}${String(d).padStart(2, "0")}` < prevKey) y++;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    prevY = y;
    prevKey = `${String(mo).padStart(2, "0")}${String(d).padStart(2, "0")}`;
    out.push(jstInstant(String(y), String(mo), String(d)));
  }
  return out;
}

function deadlineFrom(text: string): string | null {
  for (const re of [STRONG, PERIOD]) {
    for (const m of text.matchAll(re)) {
      const from = m.index! + m[0].length;
      const win = text.slice(from, from + 160);
      const cut = win.search(/まで|必着|※|。/u);
      const found = datesIn(cut >= 0 ? win.slice(0, cut) : win);
      if (found.length > 0) return found[found.length - 1]!;
    }
  }
  return null;
}

export function parseHamamatsuCityJobsList(html: string): { title: string; url: string }[] {
  const start = html.indexOf('id="tmp_contents"');
  const region = start >= 0 ? html.slice(start) : "";
  const end = region.search(/id="tmp_(?:footer|inquiry)|<\/main>/);
  const seen = new Set<string>();
  const items: { title: string; url: string }[] = [];
  for (const m of (end >= 0 ? region.slice(0, end) : region).matchAll(/<li[^>]*>\s*<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/giu)) {
    const url = resolveUrl(m[1], HAMAMATSU_CITY_JOBS_URL);
    const title = clean(decodeEntities(m[2]!.replace(/<[^>]+>/g, "")), 200);
    if (url === null || title === null || new URL(url).host !== HOST || seen.has(url)) continue;
    seen.add(url);
    items.push({ title, url });
  }
  return items;
}

export function parseHamamatsuCityJobDetail(html: string): { deadline: string | null; updated: string | null } {
  const text = plainText(html);
  const u = /更新日\s*[:：]\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/u.exec(text);
  return { deadline: deadlineFrom(text), updated: u ? jstInstant(u[1]!, u[2]!, u[3]!) : null };
}

export async function extractHamamatsuCityJobsPage(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const items = parseHamamatsuCityJobsList(body);
  const today = jstToday(fetchedAt);
  const facts: ExtractedFact[] = [];
  let fetches = 0;
  for (const item of items) {
    let deadline: string | null = null;
    let updated: string | null = null;
    if (fetchImpl && fetches < MAX_DETAIL_FETCHES) {
      fetches++;
      try {
        const res = await fetchImpl(item.url, { headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "text/html" }, signal: AbortSignal.timeout(10000) });
        if (res.ok) ({ deadline, updated } = parseHamamatsuCityJobDetail((await res.text()).slice(0, 2_000_000)));
      } catch { /* keep list-only fact */ }
    }
    if (deadline !== null && deadline < today) continue;
    facts.push({
      kind: "job", source_id: sourceId, external_ref: new URL(item.url).pathname, url: item.url, title: item.title,
      starts_at: updated ?? today, ends_at: null, all_day: true, venue_name: null, venue_address: "静岡県浜松市", lat: null, lng: null,
      organizer_name: ORG, category: HAMAMATSU_JOB_CATEGORY, apply_required: true, apply_deadline: deadline,
      employment_type: EMPLOYMENT_PATTERN.exec(item.title)?.[0] ?? null, fetched_at: fetchedAt,
    });
  }
  return facts;
}
