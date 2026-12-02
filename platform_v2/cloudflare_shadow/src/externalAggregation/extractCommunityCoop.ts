import { EXTERNAL_FETCH_UA, type FetchImpl } from "./fetchSource";
import { parseHamamatsuCityJobDetail } from "./extractHamamatsuCityJobsPage";
import type { ExtractedFact } from "./types";
import { clean, decodeEntities } from "./util";

export const J5_COOP_CATEGORY = "地域おこし協力隊";
export const J5_SEED_URLS: readonly string[] = [
  "https://www.city.hamamatsu.shizuoka.jp/chusankan/tyusankan/yamaikitai/bosyu.html",
  "https://www.city.hamamatsu.shizuoka.jp/mb-kyodo/ward/localcoop/bosyuu.html",
];

const ORG = "浜松市";
const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const stripTags = (html: string): string => decodeEntities(html.replace(/<[^>]+>/g, " "));

function contentRegion(html: string): string {
  const start = html.indexOf('id="tmp_contents"');
  const region = start >= 0 ? html.slice(start) : html;
  const end = region.search(/id="tmp_(?:footer|inquiry)|<\/main>/);
  return end >= 0 ? region.slice(0, end) : region;
}

function extractTitle(html: string): string | null {
  const region = contentRegion(html);
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/iu.exec(region) ?? /<h1[^>]*>([\s\S]*?)<\/h1>/iu.exec(html);
  if (h1) {
    const t = clean(stripTags(h1[1]!), 200);
    if (t) return t;
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  if (!titleTag) return null;
  const raw = stripTags(titleTag[1]!).replace(/[／/]\s*浜松市.*$/u, "");
  return clean(raw, 200);
}

function extractWorkLocation(html: string): string | null {
  const region = contentRegion(html);
  const patterns = [
    /<p[^>]*>(?:（\d+）|\(\d+\))?\s*(?:活動地域|勤務地|勤務場所|募集地区)\s*(?:[:：]|<br\s*\/?>)\s*([\s\S]*?)<\/p>/iu,
    /<h[2-5][^>]*>\s*(?:募集地区|活動地域|勤務地|勤務場所)\s*<\/h[2-5]>\s*(?:<ul[^>]*>\s*<li[^>]*>([\s\S]*?)<\/li>|<p[^>]*>([\s\S]*?)<\/p>)/iu,
    /<th[^>]*>\s*(?:活動地域|勤務地|勤務場所|活動地区|募集地区)\s*<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/iu,
  ];
  for (const re of patterns) {
    const m = re.exec(region);
    if (!m) continue;
    const raw = m[1] ?? m[2];
    if (!raw) continue;
    const val = clean(stripTags(raw), 100);
    if (val) return val;
  }
  const plain = clean(stripTags(region.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, " ")), 10_000);
  if (plain) {
    const m = /(?:活動地域|勤務地|勤務場所)\s*[:：]\s*([^\s。、,，]{2,40})/u.exec(plain);
    if (m?.[1]) return clean(m[1], 100);
  }
  return null;
}

export function extractCommunityCoopPage(html: string, url: string, sourceId: string, fetchedAt: string): ExtractedFact | null {
  const title = extractTitle(html);
  if (!title) return null;
  const { deadline, updated } = parseHamamatsuCityJobDetail(html);
  return {
    kind: "job",
    source_id: sourceId,
    external_ref: new URL(url).pathname,
    url,
    title,
    starts_at: updated ?? jstToday(fetchedAt),
    ends_at: null,
    all_day: true,
    venue_name: extractWorkLocation(html),
    venue_address: "静岡県浜松市",
    lat: null,
    lng: null,
    organizer_name: ORG,
    category: J5_COOP_CATEGORY,
    apply_required: true,
    apply_deadline: deadline,
    fetched_at: fetchedAt,
  };
}

export async function extractCommunityCoop(body: string, sourceId: string, fetchedAt: string, fetchImpl?: FetchImpl): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const first = extractCommunityCoopPage(body, J5_SEED_URLS[0]!, sourceId, fetchedAt);
  if (first) facts.push(first);
  if (!fetchImpl) return facts;
  for (const url of J5_SEED_URLS.slice(1)) {
    try {
      const res = await fetchImpl(url, {
        headers: { "user-agent": EXTERNAL_FETCH_UA, accept: "text/html" },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const html = (await res.text()).slice(0, 2_000_000);
      const fact = extractCommunityCoopPage(html, url, sourceId, fetchedAt);
      if (fact) facts.push(fact);
    } catch {
    }
  }
  return facts;
}
